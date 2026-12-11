import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { IconName } from "@/components/ui/Icon";
import type { AppLink } from "./links";
import type { SoundCue } from "./sound";

/**
 * Centre de notifications d'iBox : la seule source de tout ce qui s'annonce (nouveaux jeux,
 * tâches de fond, parties, amis, succès, erreurs). Gardé sur cet appareil, 40 au plus ; les
 * tâches en cours (`live`) n'y sont qu'une entrée vivante, mise à jour sur place.
 */
/** Famille d'une notification : chacune a son réglage d'affichage (Paramètres › Notifications). */
export type NoticeCategory = "tasks" | "games" | "friends" | "achievements" | "library" | "system";
/** Où une notification s'affiche : carte à l'écran (et centre), centre seulement, ou coupée. */
export type NoticeDisplay = "screen" | "center" | "off";
export const NOTICE_CATEGORIES: NoticeCategory[] = ["tasks", "games", "friends", "achievements", "library", "system"];
/** Tâches de fond et parties : dans le centre par défaut, rien ne couvre l'écran. */
export const DEFAULT_DISPLAY: Record<NoticeCategory, NoticeDisplay> = {
  tasks: "center", games: "center", friends: "screen", achievements: "screen", library: "screen", system: "screen",
};

export interface Notice {
  id: string;
  at: string;
  icon: IconName;
  title: string;
  body?: string;
  tone: "info" | "ok" | "warn";
  read: boolean;
  /** Ancien format : remplacé par `link`. */
  action?: "update";
  /** Où mène un clic sur la notification. */
  link?: AppLink;
  /** Image (badge d'un succès RetroAchievements). */
  image?: string;
  /** Sujet durable (avertissement d'une boutique…) : une seule notification par sujet, remplacée quand il change. */
  key?: string;
  /** Son d'arrivée, quand la notification a le sien (succès rare…). */
  cue?: SoundCue;
  /** Famille (réglage d'affichage) ; absente : déduite par `categoryOf`. */
  category?: NoticeCategory;
  /** Tâche en cours : entrée vivante (une par `key`), jamais gardée après un redémarrage. */
  live?: boolean;
  /** Avancement d'une tâche en cours, de 0 à 1 ; absent : indéterminé. */
  progress?: number;
  /** Carte de la tâche réduite par l'utilisateur : elle ne reste que dans le centre. */
  hidden?: boolean;
  /** Bilan d'une tâche montré à l'écran jusqu'à cette date (ms), à la place de sa carte. */
  flashUntil?: number;
  /** Nouvelle d'un ami (fenêtre en bas à droite) : rouverte telle quelle depuis le centre. */
  toast?: import("./social").ToastPayload;
}

/** Famille d'une notification, déduite de sa destination et de son texte quand elle n'est pas dite. */
export function categoryOf(n: Pick<Notice, "category" | "link" | "action" | "title" | "body" | "icon" | "toast">): NoticeCategory {
  if (n.category) return n.category;
  if (n.toast) return "friends";
  const link = linkOf(n);
  if (link?.kind === "achievements") return "achievements";
  if (link?.kind === "friends" || link?.kind === "community") return "friends";
  if (/télécharg|récupér|jingle|illustration|jaquette|image|manuel/i.test(`${n.title} ${n.body ?? ""}`)) return "tasks";
  if (link?.kind === "library" || link?.kind === "duplicates" || link?.kind === "game") return "library";
  return "system";
}

/** Réglages lus par le routage (sans dépendance au service des réglages). */
export interface DisplayPrefs {
  noticeDisplay?: Partial<Record<NoticeCategory, NoticeDisplay>>;
  /** Ancien interrupteur « Téléchargements » : coupé = tâches coupées. */
  downloadPopups?: boolean;
}

/** Réglage d'une famille (ancien interrupteur repris tant que la famille n'a pas le sien). */
export function displayOf(category: NoticeCategory, prefs: DisplayPrefs | null | undefined): NoticeDisplay {
  const own = prefs?.noticeDisplay?.[category];
  if (own) return own;
  if (category === "tasks" && prefs?.downloadPopups === false) return "off";
  return DEFAULT_DISPLAY[category];
}

/** Pendant une partie, seules les nouvelles importantes passent à l'écran (amis, succès). */
const IN_GAME_SCREEN = new Set<NoticeCategory>(["friends", "achievements"]);

/** Affichage effectif d'une notification : son réglage, puis la règle « en jeu ». */
export function routeNotice(category: NoticeCategory, prefs: DisplayPrefs | null | undefined, ctx: { playing?: boolean } = {}): NoticeDisplay {
  const d = displayOf(category, prefs);
  if (d === "screen" && ctx.playing && !IN_GAME_SCREEN.has(category)) return "center";
  return d;
}

/**
 * Entrée vivante d'une tâche : mise à jour sur place (même identifiant, même rang, ni son ni
 * nouvelle carte) ; créée en tête si la tâche commence. Fonction pure (testée).
 */
export function upsertLive(items: Notice[], key: string, patch: Omit<Notice, "id" | "at" | "read" | "key" | "live">, now = Date.now()): Notice[] {
  const i = items.findIndex((n) => n.live && n.key === key);
  if (i >= 0) {
    const next = items.slice();
    next[i] = { ...items[i], ...patch, key, live: true };
    return next;
  }
  const item: Notice = { ...patch, key, live: true, id: `${now}-${Math.random().toString(36).slice(2, 7)}`, at: new Date(now).toISOString(), read: true };
  // un ancien bilan du même sujet laisse sa place à la tâche qui reprend
  return [item, ...items.filter((n) => n.key !== key)].slice(0, MAX);
}

/** Fin d'une tâche : son entrée vivante est retirée, remplacée par le bilan s'il y en a un. */
export function endLive(items: Notice[], key: string, final: Notice | null): Notice[] {
  const rest = items.filter((n) => !(n.live && n.key === key));
  if (!final) return rest;
  return [final, ...rest.filter((n) => !sameNotice(n, final))].slice(0, MAX);
}

/** Destination d'une notification (anciennes notifications « update » comprises). */
export function linkOf(n: Pick<Notice, "action" | "link">): AppLink | undefined {
  return n.link ?? (n.action === "update" ? { kind: "update" } : undefined);
}

interface NotifState {
  items: Notice[];
  /** Dernier état notifié de chaque sujet durable (voir `notifyState`). Survit à « Tout effacer ». */
  states: Record<string, string>;
  push: (n: Omit<Notice, "id" | "at" | "read">) => void;
  /** Tâche en cours : crée ou met à jour son entrée vivante (une par `key`). */
  task: (key: string, patch: Omit<Notice, "id" | "at" | "read" | "key" | "live">) => void;
  /** Tâche finie : retire son entrée vivante (et pose le bilan, voir `finishTask`). */
  endTask: (key: string, final?: Notice | null) => void;
  /** Réduit la carte d'une tâche : elle ne reste que dans le centre. */
  hide: (id: string) => void;
  /** Retient l'état d'un sujet ; `true` s'il diffère du dernier retenu (il faut le dire). */
  remember: (key: string, state: string | null) => boolean;
  markAllRead: () => void;
  markRead: (id: string) => void;
  remove: (id: string) => void;
  clear: () => void;
}

const MAX = 40;

/** Même sujet (`key`), ou même message répété : l'ancienne notification est remplacée. */
export const sameNotice = (a: Pick<Notice, "title" | "body" | "key">, b: Pick<Notice, "title" | "body" | "key">) =>
  a.key || b.key ? a.key === b.key : a.title === b.title && a.body === b.body;

/** Nouvel état des sujets retenus, et s'il faut notifier (`null` : le sujet disparaît, il sera redit s'il revient). */
export function nextStates(states: Record<string, string>, key: string, state: string | null): { states: Record<string, string>; changed: boolean } {
  if (state === null) {
    if (!(key in states)) return { states, changed: false };
    const { [key]: _gone, ...rest } = states;
    return { states: rest, changed: false };
  }
  if (states[key] === state) return { states, changed: false };
  return { states: { ...states, [key]: state }, changed: true };
}

export const useNotifications = create<NotifState>()(
  persist(
    (set, get) => ({
      items: [],
      states: {},
      push: (n) =>
        set((s) => {
          // même message répété, ou même sujet : on rafraîchit l'ancien plutôt que d'empiler
          const rest = s.items.filter((i) => !sameNotice(i, n));
          const item: Notice = { ...n, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at: new Date().toISOString(), read: false };
          return { items: [item, ...rest].slice(0, MAX) };
        }),
      task: (key, patch) => set((s) => ({ items: upsertLive(s.items, key, patch) })),
      endTask: (key, final = null) => set((s) => ({ items: endLive(s.items, key, final) })),
      hide: (id) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, hidden: true, flashUntil: undefined } : i)) })),
      markAllRead: () => set((s) => ({ items: s.items.map((i) => ({ ...i, read: true })) })),
      markRead: (id) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, read: true } : i)) })),
      remove: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
      remember: (key, state) => {
        const next = nextStates(get().states, key, state);
        if (next.states !== get().states) set({ states: next.states });
        return next.changed;
      },
      // les tâches en cours restent : elles disparaissent seules à leur fin
      clear: () => set((s) => ({ items: s.items.filter((i) => i.live) })),
    }),
    {
      name: "ibox.notifications",
      version: 1,
      // une tâche en cours ne survit pas à iBox : seul l'historique est gardé
      partialize: (s) => ({ items: s.items.filter((i) => !i.live).map(({ flashUntil: _f, ...i }) => i), states: s.states }) as unknown as NotifState,
      migrate: (state) => ({
        states: (state as Partial<NotifState>).states ?? {},
        items: (state as Partial<NotifState>).items?.filter((item) =>
          !(item.title === "Boutique PC" && item.body === "Aucune installation ni aucun raccourci compatible trouvé."),
        ) ?? [],
      }),
    },
  ),
);

/**
 * Android : les alertes « Boutique PC » gardées par une version précédente (la phase 0 lisait
 * encore les boutiques PC) n'ont plus de sens sur l'appareil. Appelé une fois au démarrage.
 */
export const forgetPcStoreNotices = () =>
  useNotifications.setState((s) => ({ items: s.items.filter((i) => i.title !== "Boutique PC") }));

/** Réglages d'affichage et « Ne pas déranger », lus sans dépendance circulaire (`ibox.settings`). */
function readPrefs(): (DisplayPrefs & { notificationsEnabled?: boolean; doNotDisturb?: boolean }) | null {
  try {
    const raw = localStorage.getItem("ibox.settings");
    return raw ? JSON.parse(raw)?.state ?? null : null;
  } catch {
    return null; // réglages illisibles : on notifie
  }
}

/** Une partie est en cours (posé par le lanceur, voir `services/noticeTasks`). */
let playing = false;
export const setPlaying = (on: boolean) => { playing = on; };

/** Affichage effectif d'une famille maintenant (réglages, partie en cours). */
export const currentRoute = (category: NoticeCategory): NoticeDisplay => routeNotice(category, readPrefs(), { playing });

export const notify = (n: Omit<Notice, "id" | "at" | "read">) => {
  const st = readPrefs();
  if (st?.notificationsEnabled === false) return;
  const route = routeNotice(categoryOf(n), st, { playing });
  if (route === "off") return;
  useNotifications.getState().push(n);
  // Ne pas déranger, ou famille « centre seulement » : gardée dans le centre, sans son ni carte
  if (st?.doNotDisturb || route !== "screen") return;
  // un signal discret dans iBox (fenêtre cachée : la carte en bas à droite joue le sien). Android,
  // iBox derrière un émulateur : rien par-dessus le jeu, la notification d'Android a son propre son
  if (!hiddenOnAndroid()) void import("./sound").then(({ sound }) => sound.play(n.cue ?? (linkOf(n)?.kind === "achievements" ? "achievement" : n.tone === "warn" ? "warn" : "notify"))).catch(() => undefined);
  forwardToScreen(n);
};

/**
 * Fin d'une tâche suivie par `task` : l'entrée vivante devient son bilan (`final`), qui suit le
 * réglage de sa famille ; si la carte de la tâche était à l'écran, le bilan y reste quelques secondes.
 */
export function finishTask(key: string, final: Omit<Notice, "id" | "at" | "read" | "key"> | null, flashMs = 7000) {
  const st = useNotifications.getState();
  const live = st.items.find((i) => i.live && i.key === key);
  const route = final ? routeNotice(categoryOf(final), readPrefs(), { playing }) : "off";
  if (!final || route === "off" || readPrefs()?.notificationsEnabled === false) { st.endTask(key, null); return; }
  const shown = !!live && !live.hidden && route === "screen";
  const item: Notice = { ...final, key, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at: new Date().toISOString(), read: false, flashUntil: shown ? Date.now() + flashMs : undefined };
  st.endTask(key, item);
}

/**
 * Sujet durable, relu à chaque synchronisation (avertissement d'une boutique PC…) : notifié une
 * seule fois pour un état donné, puis de nouveau seulement quand cet état change. `state` null :
 * le sujet a disparu (oublié, il sera redit s'il revient). La notification du sujet remplace
 * la précédente au lieu de s'empiler.
 */
export function notifyState(key: string, state: string | null, n: Omit<Notice, "id" | "at" | "read" | "key">) {
  if (useNotifications.getState().remember(key, state)) notify({ ...n, key });
}

/** Android, iBox en arrière-plan (partie en cours) : `data-platform` posé par `services/platform`. */
const hiddenOnAndroid = () =>
  typeof document !== "undefined" && document.visibilityState !== "visible" && document.documentElement.dataset.platform === "android";

/**
 * iBox n'est pas au premier plan (partie en cours, autre fenêtre) : la notification s'affiche
 * aussi en bas à droite de l'écran, par-dessus le jeu. Les amis ont déjà leurs propres fenêtres.
 */
function forwardToScreen(n: Omit<Notice, "id" | "at" | "read">) {
  const link = linkOf(n);
  if (link?.kind === "friends" || link?.kind === "update") return;
  if (typeof document === "undefined" || (document.visibilityState === "visible" && document.hasFocus())) return;
  void import("./native").then(({ isTauri }) => {
    if (!isTauri()) return;
    return import("@tauri-apps/api/core").then(({ invoke }) =>
      invoke("toast_notice", { title: n.title, body: n.body ?? null, icon: n.icon, tone: n.tone, link: link ?? null, image: n.image ?? null }));
  }).catch(() => undefined);
}
export const useUnreadCount = () => useNotifications((s) => s.items.filter((i) => !i.read && !i.live).length);

/** Tâches en cours (pastille de la cloche) : leur nombre et l'avancement moyen de celles qui le disent. */
export function liveSummary(items: Notice[]): { count: number; progress?: number } {
  const live = items.filter((i) => i.live);
  const known = live.filter((i) => typeof i.progress === "number");
  return { count: live.length, progress: known.length ? known.reduce((a, i) => a + (i.progress ?? 0), 0) / known.length : undefined };
}
