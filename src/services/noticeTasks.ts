import type { Notice } from "./notifications";
import { currentRoute, finishTask, setPlaying, useNotifications } from "./notifications";
import { useLibrary } from "./library";
import { useJingleSync } from "./jingles";
import { useGameArtSync, usePlatformArtStore, gameArtApi } from "./platformArt";
import { useManualJob } from "./manuals";
import { useEmulators, type Progress } from "./emulators";
import { useUpdater } from "./updater";
import { formatPlayTime, useLauncher } from "./launcher";

/**
 * Tâches de fond → centre de notifications. Chaque tâche longue (jaquettes, actualisation,
 * jingles, images, manuels, émulateurs, mise à jour, partie en cours) y devient une seule entrée
 * vivante, mise à jour sur place, puis remplacée par son bilan. Les services gardent leur état ;
 * ce pont ne fait que le lire. Branché une fois (`attachNoticeTasks`).
 */
export type LiveView = Omit<Notice, "id" | "at" | "read" | "key" | "live">;
type Final = Omit<Notice, "id" | "at" | "read" | "key"> | null;

/** Annulation des tâches qui le permettent (bouton du centre et de la carte). */
const cancels = new Map<string, () => void>();
export const canCancel = (key?: string) => !!key && cancels.has(key);
export const cancelTask = (key?: string) => { if (key) cancels.get(key)?.(); };

/** Une mise à jour de l'entrée vivante au plus toutes les 300 ms (progressions très bavardes). */
const THROTTLE_MS = 300;

/**
 * Suit une tâche : `view` dit si elle tourne (et ce qu'il faut afficher), `end` donne son bilan
 * quand elle s'arrête (`null` : le service annonce déjà le sien, ou rien à dire).
 */
export function followTask<S>(
  store: { getState: () => S; subscribe: (fn: (s: S) => void) => () => void },
  key: string,
  view: (s: S) => LiveView | null,
  end: (s: S) => Final,
  cancel?: () => void,
): () => void {
  let active = false;
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const write = (v: LiveView) => {
    last = Date.now();
    useNotifications.getState().task(key, v);
  };
  const apply = (s: S) => {
    const v = view(s);
    if (v) {
      if (currentRoute(v.category ?? "tasks") === "off") return;
      if (cancel) cancels.set(key, cancel);
      if (!active) { active = true; clearTimeout(timer); write(v); return; }
      const wait = THROTTLE_MS - (Date.now() - last);
      clearTimeout(timer);
      if (wait <= 0) write(v);
      else timer = setTimeout(() => { const now = view(store.getState()); if (active && now) write(now); }, wait);
    } else if (active) {
      active = false;
      clearTimeout(timer);
      cancels.delete(key);
      finishTask(key, end(s));
    }
  };
  apply(store.getState());
  const off = store.subscribe(apply);
  return () => { off(); clearTimeout(timer); };
}

const ratio = (done?: number, total?: number | null) => (total && total > 0 ? Math.min(1, Math.max(0, (done ?? 0) / total)) : undefined);
const counted = (done: number, total: number, current?: string | null) =>
  [total > 0 ? `${done} / ${total}` : "", current ?? ""].filter(Boolean).join(" · ") || undefined;

const SCAN_PHASES = { walk: "Exploration des dossiers", identify: "Analyse des jeux", save: "Enregistrement" } as const;
const EMU_STAGES: Partial<Record<Progress["stage"], string>> = {
  resolving: "Préparation", downloading: "Téléchargement", verifying: "Vérification", extracting: "Extraction", installing: "Installation",
};

/** Bilan d'erreur d'une tâche : il s'affiche comme une erreur d'iBox, pas comme un téléchargement. */
const failed = (icon: Notice["icon"], title: string, body: string): Final => ({ icon, title, body, tone: "warn", category: "system" });

function followEmulators(): () => void {
  const seen = new Map<string, string>();
  const nameOf = (id: string) => useEmulators.getState().overview?.packages.find((p) => p.id === id)?.name ?? id;
  const apply = (s: ReturnType<typeof useEmulators.getState>) => {
    for (const [id, p] of Object.entries(s.progress)) {
      const key = `emu:${id}`;
      const running = p.stage !== "done" && p.stage !== "error" && p.stage !== "cancelled";
      if (running) {
        if (currentRoute("tasks") === "off") continue;
        seen.set(key, p.stage);
        cancels.set(key, () => void useEmulators.getState().cancel(id));
        useNotifications.getState().task(key, {
          icon: "download", tone: "info", category: "tasks", title: nameOf(id),
          body: EMU_STAGES[p.stage], progress: p.stage === "downloading" ? ratio(p.received, p.total) : undefined,
          link: { kind: "settings", category: "consoles" },
        });
      } else if (seen.has(key)) {
        seen.delete(key);
        cancels.delete(key);
        finishTask(key, p.stage === "done"
          ? { icon: "check", tone: "ok", category: "tasks", title: `${nameOf(id)} installé`, link: { kind: "settings", category: "consoles" } }
          : p.stage === "error" ? failed("download", `${nameOf(id)} non installé`, p.message ?? "") : null);
      }
    }
    // paquet retiré de la liste pendant son installation : son entrée part avec lui
    for (const key of [...seen.keys()]) if (!(key.slice(4) in s.progress)) { seen.delete(key); cancels.delete(key); finishTask(key, null); }
  };
  apply(useEmulators.getState());
  return useEmulators.subscribe(apply);
}

/** Partie en cours : entrée vivante « En jeu », puis bilan « Session terminée ». */
function followSession(): () => void {
  const sessionView = (s: ReturnType<typeof useLauncher.getState>): LiveView | null => {
    if (s.phase !== "running" || !s.current) return null;
    const minutes = s.current.startedAt ? formatPlayTime((Date.now() - s.current.startedAt) / 1000) : undefined;
    return {
      icon: "play", tone: "info", category: "games", title: `En jeu : ${s.current.title}`,
      body: [s.current.emulatorName, minutes].filter(Boolean).join(" · ") || undefined,
      link: s.current.gameId ? { kind: "game", gameId: `lib-${s.current.gameId}` } : undefined,
    };
  };
  const off = followTask(useLauncher, "session", sessionView, (s) => {
    const e = s.lastEnded;
    if (!e || e.error) return null;
    return {
      icon: "play", tone: "ok", category: "games",
      title: e.detached ? `Lancé : ${e.title}` : `Session terminée : ${e.title}`,
      body: e.detached ? undefined : `Temps de jeu : ${formatPlayTime(e.seconds)}`,
      link: { kind: "game", gameId: `lib-${e.gameId}` },
    };
  });
  // partie en cours : seules les nouvelles importantes passent à l'écran (`routeNotice`)
  const offPlaying = useLauncher.subscribe((s) => setPlaying(s.phase === "running"));
  setPlaying(useLauncher.getState().phase === "running");
  // temps de jeu de l'entrée vivante, une fois par minute
  const tick = setInterval(() => {
    const v = sessionView(useLauncher.getState());
    if (v && useNotifications.getState().items.some((i) => i.live && i.key === "session")) useNotifications.getState().task("session", v);
  }, 60_000);
  return () => { off(); offPlaying(); clearInterval(tick); };
}

export function attachNoticeTasks(): () => void {
  const offs = [
    followTask(useLibrary, "meta", (s) => {
      if (!s.meta.running) return null;
      const p = s.meta.progress;
      return {
        icon: "front", tone: "info", category: "tasks",
        title: p?.phase === "refs" ? "Mise à jour des bases" : "Jaquettes et informations",
        body: p ? counted(p.phase === "games" ? p.done : 0, p.phase === "games" ? p.total : 0, p.current) : undefined,
        progress: p?.phase === "games" ? ratio(p.done, p.total) : undefined,
      };
    }, (s) => (s.meta.error ? failed("front", "Récupération interrompue", s.meta.error) : null), () => void useLibrary.getState().cancelMetadata()),

    followTask(useLibrary, "scan", (s) => {
      if (!s.scan.running) return null;
      const p = s.scan.progress;
      return {
        icon: "sync", tone: "info", category: "tasks",
        title: p ? SCAN_PHASES[p.phase] ?? "Actualisation de la collection" : "Actualisation de la collection",
        body: p ? (p.phase === "identify" ? counted(p.done, p.total, p.current) : p.current ?? undefined) : undefined,
        progress: p?.phase === "identify" ? ratio(p.done, p.total) : undefined,
      };
    }, (s) => (s.scan.error ? failed("sync", "Actualisation interrompue", s.scan.error) : null), () => void useLibrary.getState().cancelScan()),

    followTask(useJingleSync, "jingles", (s) => (s.running ? {
      icon: "sound", tone: "info", category: "tasks", title: "Jingles des jeux",
      body: s.total > 0 ? `${s.done} / ${s.total}` : undefined, progress: ratio(s.done, s.total),
      link: { kind: "settings", category: "sound" },
    } : null), () => null),

    followTask(useGameArtSync, "game-art", (s) => (s.running ? {
      icon: "image", tone: "info", category: "tasks", title: "Images des jeux",
      body: s.progress ? counted(s.progress.done, s.progress.total, s.progress.current) : undefined,
      progress: ratio(s.progress?.done, s.progress?.total),
    } : null), () => null, () => void gameArtApi.cancel().catch(() => undefined)),

    followTask(usePlatformArtStore, "platform-art", (s) => (s.sync.running ? {
      icon: "sparkle", tone: "info", category: "tasks", title: "Illustrations des consoles",
      body: s.sync.progress ? counted(s.sync.progress.done, s.sync.progress.total, s.sync.progress.current) : undefined,
      progress: ratio(s.sync.progress?.done, s.sync.progress?.total),
    } : null), () => null),

    followTask(useManualJob, "manuals", (s) => (s.progress?.running ? {
      icon: "manual", tone: "info", category: "tasks", title: "Manuels des jeux",
      body: counted(s.progress.done, s.progress.total, s.progress.current), progress: ratio(s.progress.done, s.progress.total),
    } : null), () => null),

    followTask(useUpdater, "update", (s) => {
      if (!s.installing) return null;
      const p = s.progress;
      return {
        icon: "update", tone: "info", category: "tasks", title: s.available ? `iBox ${s.available}` : "Mise à jour d'iBox",
        body: p?.stage === "downloading" ? "Téléchargement" : "Installation",
        progress: p?.stage === "downloading" ? ratio(p.received, p.total) : undefined,
        link: { kind: "update" },
      };
    }, () => null),

    followEmulators(),
    followSession(),
  ];
  return () => offs.forEach((off) => off());
}
