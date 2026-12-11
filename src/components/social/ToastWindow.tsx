import { SPRING } from "@/motion/tokens";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Avatar } from "@/components/profile/Avatar";
import { Icon, type IconName } from "@/components/ui/Icon";
import { useLibrary } from "@/services/library";
import { getArtUrl } from "@/art/covers";
import { getPlatform } from "@/domain/platforms";
import { sound, type SoundCue } from "@/services/sound";
import { isTauri } from "@/services/native";
import { useIsDark } from "@/app/shellState";
import type { ToastPayload } from "@/services/social";
import { ACHIEVEMENT, glass, NOTICE_TONE, RIM } from "./noticeLook";

const DURATION = { game: 6500, request: 9000, message: 7500, invite: 9000, update: 14000, notice: 8000, clip: 4500 } as const;
/**
 * Allure des cartes : verre sombre teinté selon le genre (dégradé `top` → `bottom`), contour blanc
 * épais et net, textes et pictogrammes blancs. La fenêtre est transparente : le verre reste assez
 * opaque pour se lire sur n'importe quel fond (le flou ne prend que dans la fenêtre d'iBox).
 */
const LOOK: Record<ToastPayload["kind"], { label: string; icon: IconName; top: string; bottom: string }> = {
  update: { label: "Mise à jour disponible", icon: "update", top: "#3C95E6", bottom: "#1B3F86" },
  game: { label: "En jeu", icon: "gamepad", top: "#35B57A", bottom: "#145440" },
  request: { label: "Demande d'ami", icon: "friends", top: "#EF6A55", bottom: "#8E2338" },
  message: { label: "Message", icon: "chat", top: "#2DB3C2", bottom: "#135563" },
  invite: { label: "Invitation à jouer", icon: "play", top: "#8F68EC", bottom: "#3B2690" },
  notice: { label: "iBox", icon: "sparkle", top: "#F0A93A", bottom: "#8C4A10" },
  clip: { label: "iClips", icon: "video", top: "#C45ADF", bottom: "#56207F" },
};
/** Son d'arrivée de chaque toast : un signal à lui pour chaque sorte d'événement. */
const TOAST_CUE = (toast: ToastPayload): SoundCue =>
  toast.kind === "clip" ? "clip"
  : toast.kind === "message" ? "message"
  : toast.kind === "invite" ? "invite"
  : toast.kind === "game" || toast.kind === "request" ? "friendOnline"
  : toast.kind === "update" ? "update"
  : toast.link?.kind === "achievements" ? "achievement"
  : toast.kind === "notice" && toast.tone === "warn" ? "warn"
  : "notify";

/** Jaquette du jeu s'il est dans la bibliothèque de l'utilisateur. */
function useCover(title?: string, platformId?: string, gameId?: string) {
  const games = useLibrary((s) => s.realGames);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    setUrl(undefined);
    if (!title && !gameId) return;
    const t = title?.toLowerCase();
    const game = gameId
      ? games.find((g) => g.id === gameId || g.variants?.some((v) => v.id === gameId))
      : games.find((g) => g.title.toLowerCase() === t && (!platformId || g.platformId === platformId)) ?? games.find((g) => g.title.toLowerCase() === t);
    if (!game) return;
    let live = true;
    getArtUrl(game, "front").then((u) => live && setUrl(u)).catch(() => undefined);
    return () => { live = false; };
  }, [games, title, platformId, gameId]);
  return url;
}

/**
 * Fenêtre « toast » : une carte iBox à la fois, en bas à droite de l'écran.
 * `inline` : rendue dans la fenêtre principale (Linux / Steam Deck, une seule fenêtre).
 */
export function ToastWindow({ inline = false }: { inline?: boolean }) {
  const [queue, setQueue] = useState<(ToastPayload & { key: number })[]>([]);
  const counter = useRef(0);
  const current = queue[0];

  const pull = useCallback(async () => {
    const items = await invoke<ToastPayload[]>("toast_pull").catch(() => []);
    if (items.length) setQueue((q) => [...q, ...items.map((p) => ({ ...p, key: ++counter.current }))]);
  }, []);

  // même thème que la fenêtre principale (réglages partagés)
  const dark = useIsDark();
  useEffect(() => {
    if (!inline) document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark, inline]);

  useEffect(() => {
    // aperçu navigateur (simulation Steam Deck) : aucune notification native à écouter
    if (!isTauri()) return;
    if (!inline) {
      document.documentElement.classList.add("ibox-toast-window");
      void useLibrary.getState().reload().catch(() => undefined);
    }
    void pull();
    const un = listen("toast-push", () => void pull());
    const onVisible = () => document.visibilityState === "visible" && void pull();
    document.addEventListener("visibilitychange", onVisible);
    return () => { void un.then((f) => f()); document.removeEventListener("visibilitychange", onVisible); };
  }, [pull, inline]);

  const next = useCallback(() => setQueue((q) => q.slice(1)), []);

  return (
    <div className={inline ? "pointer-events-none fixed right-5 bottom-5 z-[90] flex items-end justify-end [&>*]:pointer-events-auto" : "fixed inset-0 flex items-end justify-end px-5 pt-3 pb-5"}>
      <AnimatePresence onExitComplete={() => !inline && queue.length === 0 && void invoke("toast_done")}>
        {current && <Toast key={current.key} toast={current} dark={dark} onDone={next} />}
      </AnimatePresence>
    </div>
  );
}

export function Toast({ toast, onDone }: { toast: ToastPayload; dark?: boolean; onDone: () => void }) {
  const achievement = toast.kind === "notice" && toast.link?.kind === "achievements";
  const look = toast.kind === "notice"
    ? { ...LOOK.notice, ...(achievement ? ACHIEVEMENT : toast.tone ? NOTICE_TONE[toast.tone] : {}), icon: toast.icon ?? LOOK.notice.icon, label: achievement ? "Succès" : "iBox" }
    : LOOK[toast.kind];
  const linkedGame = toast.link && "gameId" in toast.link ? toast.link.gameId : undefined;
  const cover = useCover(toast.kind === "game" || toast.kind === "invite" || toast.kind === "clip" ? toast.gameTitle : undefined, toast.platformId, linkedGame);
  const [paused, setPaused] = useState(false);
  const duration = DURATION[toast.kind];
  const left = useRef(duration);
  const platform = toast.platformId ? getPlatform(toast.platformId)?.shortName : undefined;

  // message d'ami : deux petits coups ; succès débloqué : l'arpège ; le reste : le carillon
  useEffect(() => { sound.play(TOAST_CUE(toast)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (paused) return;
    const start = performance.now();
    const t = window.setTimeout(onDone, left.current);
    return () => { window.clearTimeout(t); left.current -= performance.now() - start; };
  }, [paused, onDone]);

  const click = (accept?: boolean) => {
    void invoke("toast_click", { payload: { ...toast, accept } });
    onDone();
  };

  const line =
    toast.kind === "game" ? <>lance <b className="font-bold text-white">{toast.gameTitle}</b></>
    : toast.kind === "invite" && toast.netplay && toast.joinRequest ? <>demande à rejoindre votre partie de <b className="font-bold text-white">{toast.gameTitle}</b>. Cliquez pour répondre.</>
    : toast.kind === "invite" && toast.netplay ? <>vous invite à jouer à <b className="font-bold text-white">{toast.gameTitle}</b> en ligne. Cliquez pour répondre.</>
    : toast.kind === "invite" && toast.remotePlay ? <>{toast.mode === "play" ? "vous invite à jouer sur son PC (Remote Play)." : "vous invite à regarder son écran (Remote Play)."} Cliquez pour répondre.</>
    : toast.kind === "invite" ? <>vous invite à <b className="font-bold text-white">{toast.gameTitle}</b></>
    : toast.kind === "request" ? <>vous a ajouté en ami. Cliquez pour accepter.</>
    : toast.kind === "notice" || toast.kind === "update" || toast.kind === "clip" ? <>{toast.body}</>
    : <span className="italic">« {toast.body} »</span>;

  return (
    <motion.div
      role="status"
      initial={{ x: 60, y: 8, opacity: 0, scale: 0.94 }}
      animate={{ x: 0, y: 0, opacity: 1, scale: 1 }}
      exit={{ x: 70, opacity: 0, scale: 0.96, transition: { duration: 0.22, ease: [0.4, 0, 1, 1] } }}
      transition={SPRING.snappy}
      whileHover={{ y: -2 }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onClick={() => click(toast.kind === "request")}
      // verre sombre teinté, contour blanc épais (voir RIM)
      className="ibox-toast-card ibox-on-dark group relative flex min-h-[6.4rem] w-[24rem] cursor-pointer items-center gap-3.5 overflow-hidden rounded-[1.6rem] p-3 pr-5 pb-4 text-white backdrop-blur-xl backdrop-saturate-150"
      style={{ background: glass(look), boxShadow: RIM }}
    >
      {/* reflet du verre : haut éclairci, bord intérieur clair */}
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[55%] bg-gradient-to-b from-white/25 via-white/8 to-transparent" />
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_2px_0_rgba(255,255,255,0.35),inset_0_-10px_22px_-12px_rgba(0,0,0,0.45)]" />
      <span className="relative shrink-0">
        {toast.kind === "notice" && toast.image ? (
          <span className="relative grid size-[4.6rem] place-items-center rounded-[1.2rem] bg-white/15 shadow-[0_0_0_3px_#fff]">
            <img src={toast.image} alt="" draggable={false} className="ibox-badge-pop size-[3.8rem] rounded-xl" />
          </span>
        ) : cover ? (
          <img src={cover} alt="" draggable={false} className="h-[5.2rem] w-[3.9rem] rounded-xl object-cover shadow-[0_0_0_3px_#fff,0_8px_16px_-8px_rgba(0,0,0,0.6)]" />
        ) : toast.kind === "notice" || toast.kind === "update" || toast.kind === "clip" ? (
          // pastille cerclée de blanc, pictogramme blanc (comme une touche de manette)
          <span className="text-white relative grid size-[4.2rem] place-items-center rounded-full bg-white/14 shadow-[0_0_0_3px_#fff,inset_0_0_14px_rgba(255,255,255,0.18)]">
            <motion.span
              className="relative grid place-items-center"
              initial={{ y: -6, opacity: 0 }}
              animate={toast.kind === "update" ? { y: [0, 3, 0], opacity: 1 } : { y: 0, opacity: 1 }}
              transition={toast.kind === "update" ? { y: { duration: 1.6, repeat: Infinity, ease: "easeInOut", delay: 0.4 }, opacity: { duration: 0.3 } } : SPRING.pop}
            >
              <Icon name={look.icon} size="2.3rem" />
            </motion.span>
          </span>
        ) : (
          <span className="grid size-[4.6rem] place-items-center rounded-full bg-white/14 shadow-[0_0_0_3px_#fff]">
            <Avatar size={60} choice={toast.avatar ?? null} name={toast.name} />
          </span>
        )}
        {cover && toast.kind !== "notice" && toast.kind !== "clip" && (
          <span className="absolute -right-2 -bottom-2 rounded-full shadow-[0_0_0_2.5px_#fff]">
            <Avatar size={30} choice={toast.avatar ?? null} name={toast.name} />
          </span>
        )}
      </span>
      <span className="relative min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[0.7rem] font-extrabold">
          <span className="text-white inline-flex items-center gap-1 rounded-full px-2 py-0.5 shadow-[inset_0_0_0_1.5px_rgba(255,255,255,0.75)]">
            <Icon name={look.icon} size="1.1em" />
            {look.label}
          </span>
          {platform && <span className="rounded-full bg-white/18 px-1.5 py-px tracking-normal normal-case text-white/90">{platform}</span>}
        </span>
        <span data-no-i18n className="mt-1 block truncate font-display text-[1.25rem] leading-tight font-bold text-white [text-shadow:0_1.5px_0_rgba(0,0,0,0.22)]">{toast.name}</span>
        <span className="mt-0.5 line-clamp-2 text-[0.84rem] leading-snug font-bold text-white/85">{line}</span>
      </span>
      <button
        aria-label="Fermer"
        onClick={(e) => { e.stopPropagation(); onDone(); }}
        className="text-white absolute top-2.5 right-2.5 grid size-6 place-items-center rounded-full opacity-0 transition-opacity group-hover:opacity-100 hover:bg-white/20"
      >
        <Icon name="x" size="0.8em" />
      </button>
      {/* temps restant : jauge blanche arrondie */}
      <span aria-hidden className="absolute inset-x-5 bottom-2 h-[4px] overflow-hidden rounded-full bg-white/20">
        <motion.span
          className="block h-full origin-left rounded-full bg-white"
          initial={{ scaleX: 1 }}
          animate={{ scaleX: paused ? undefined : 0 }}
          transition={{ duration: duration / 1000, ease: "linear" }}
        />
      </span>
    </motion.div>
  );
}
