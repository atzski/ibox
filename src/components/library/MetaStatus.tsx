import { SPRING, TWEEN } from "@/motion/tokens";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { JobSummary } from "@/services/metadata";
import { Icon } from "@/components/ui/Icon";
import { sound } from "@/services/sound";
import { useSettings } from "@/services/settings";
import { useLauncher } from "@/services/launcher";
import { categoryOf, linkOf, routeNotice, useNotifications, type Notice } from "@/services/notifications";
import { attachNoticeTasks, cancelTask, canCancel } from "@/services/noticeTasks";
import { openLink } from "@/services/links";
import { input } from "@/input/InputController";
import { ACHIEVEMENT, glass, NOTICE_DEFAULT, NOTICE_TONE, RIM } from "@/components/social/noticeLook";

/** « 12 jaquettes · 9 fiches complétées · 2 à choisir ». */
export function summarizeMeta(s: JobSummary): string {
  const parts: string[] = [];
  const add = (n: number, one: string, many: string) => n > 0 && parts.push(`${n} ${n > 1 ? many : one}`);
  add(s.images, "image", "images");
  add(s.metadata, "fiche complétée", "fiches complétées");
  add(s.ambiguous, "jaquette à choisir", "jaquettes à choisir");
  return parts.length ? parts.join(" · ") : s.games === 0 ? "Tout est déjà à jour" : "Rien de nouveau trouvé";
}

/** Cartes à l'écran au plus : le reste attend dans le centre. */
const MAX_CARDS = 3;

/** Ce qui s'affiche à l'écran : tâches en cours de familles « à l'écran », bilans frais de ces tâches. */
export function screenCards(items: Notice[], prefs: Parameters<typeof routeNotice>[1] & { doNotDisturb?: boolean }, playing: boolean, now: number): Notice[] {
  if (prefs?.doNotDisturb) return [];
  return items
    .filter((n) => (n.live ? !n.hidden : (n.flashUntil ?? 0) > now))
    .filter((n) => routeNotice(categoryOf(n), prefs, { playing }) === "screen")
    .slice(0, MAX_CARDS);
}

/**
 * Tâches en cours à l'écran (en haut à droite, sous l'horloge). Tout vient du centre de
 * notifications : une carte par entrée vivante, réduite d'un geste (croix, B, glisser à droite) ;
 * elle continue alors dans le centre, avec une pastille de progression sur la cloche. Par défaut
 * les tâches de fond et la partie en cours ne viennent pas ici (Paramètres › Notifications).
 */
export function BackgroundJobs() {
  useEffect(() => attachNoticeTasks(), []);
  const items = useNotifications((s) => s.items);
  const noticeDisplay = useSettings((s) => s.noticeDisplay);
  const downloadPopups = useSettings((s) => s.downloadPopups);
  const doNotDisturb = useSettings((s) => s.doNotDisturb);
  const playing = useLauncher((s) => s.phase === "running");
  const [now, setNow] = useState(() => Date.now());
  const cards = useMemo(() => screenCards(items, { noticeDisplay, downloadPopups, doNotDisturb }, playing, now), [items, noticeDisplay, downloadPopups, doNotDisturb, playing, now]);
  const box = useRef<HTMLDivElement>(null);

  // un bilan quitte l'écran à l'heure dite (il reste dans le centre)
  useEffect(() => {
    const next = Math.min(...items.map((n) => (n.flashUntil && n.flashUntil > now ? n.flashUntil : Infinity)));
    if (!Number.isFinite(next)) return;
    const t = window.setTimeout(() => setNow(Date.now()), next - now + 20);
    return () => window.clearTimeout(t);
  }, [items, now]);
  useEffect(() => setNow(Date.now()), [items]);

  // B sur une carte (focus de la manette dessus) : elle se réduit dans le centre
  useEffect(() => {
    if (!cards.length) return;
    return input.onBack(() => {
      const card = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-notice-card]");
      if (!card || !box.current?.contains(card)) return false;
      reduce(card.dataset.noticeCard!);
      return true;
    });
  }, [cards.length]);

  return (
    <div ref={box} className="pointer-events-none fixed top-[5.75rem] right-[3rem] z-40 flex flex-col items-end gap-3" data-nav-group="tasks">
      <AnimatePresence initial={false}>
        {cards.map((n) => <NoticeCard key={n.key ?? n.id} notice={n} />)}
      </AnimatePresence>
    </div>
  );
}

const reduce = (id: string) => {
  sound.play("close");
  useNotifications.getState().hide(id);
};

const toneOf = (n: Notice) => (linkOf(n)?.kind === "achievements" ? ACHIEVEMENT : NOTICE_TONE[n.tone] ?? NOTICE_DEFAULT);

/** Carte d'une tâche (ou de son bilan) : même verre que le centre de notifications. */
function NoticeCard({ notice: n }: { notice: Notice }) {
  const link = linkOf(n);
  const cancellable = n.live && canCancel(n.key);
  return (
    <motion.div
      layout
      initial={{ opacity: 0, x: 40, scale: 0.96 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={{ opacity: 0, x: 70, transition: { duration: 0.2 } }}
      transition={SPRING.snappy}
      drag="x"
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={{ left: 0.05, right: 0.9 }}
      onDragEnd={(_, info) => { if (info.offset.x > 90 || info.velocity.x > 600) reduce(n.id); }}
      role="status"
      aria-live="polite"
      data-notice-card={n.id}
      className="ibox-on-dark pointer-events-auto relative flex w-[23rem] touch-pan-y items-center gap-3 overflow-hidden rounded-[1.4rem] py-3 pr-3 pl-3.5 text-[#fff] backdrop-blur-xl backdrop-saturate-150"
      style={{ background: glass({ top: "#5A4470", bottom: "#231A2E" }, [92, 96]), boxShadow: RIM }}
    >
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[55%] bg-gradient-to-b from-[#fff]/18 to-transparent" />
      <button
        data-focusable
        tabIndex={0}
        onClick={() => { if (link) { sound.play("select"); openLink(link); } }}
        aria-label={`${n.title}${n.body ? `. ${n.body}` : ""}`}
        className="ibox-focusable relative flex min-w-0 flex-1 items-center gap-3 rounded-[1rem] text-left [--ring-radius:1rem]"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-full shadow-[0_0_0_2.5px_#fff,inset_0_2px_0_rgba(255,255,255,0.3)]" style={{ background: glass(toneOf(n), [100, 100]) }}>
          <Icon name={n.icon} size="1.3rem" className={n.live ? "animate-pulse" : ""} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.92rem] leading-tight font-extrabold">{n.title}</span>
          {n.body && <span data-no-i18n={n.live || undefined} className="mt-0.5 block truncate text-[0.78rem] font-bold text-[#fff]/75">{n.body}</span>}
          {n.live && n.category !== "games" && <ProgressLine value={n.progress} />}
        </span>
      </button>
      {cancellable && (
        <button
          data-focusable
          onClick={() => { sound.play("back"); cancelTask(n.key); }}
          className="ibox-focusable relative shrink-0 rounded-full px-2.5 py-1 text-[0.75rem] font-extrabold shadow-[inset_0_0_0_2px_rgba(255,255,255,0.8)] hover:bg-[#fff]/15 [--ring-radius:999px]"
        >
          Annuler
        </button>
      )}
      <button
        data-focusable
        onClick={() => reduce(n.id)}
        aria-label={n.live ? "Réduire dans le centre" : "Fermer"}
        title={n.live ? "Réduire dans le centre" : "Fermer"}
        className="ibox-focusable relative grid size-7 shrink-0 place-items-center rounded-full hover:bg-[#fff]/20 [--ring-radius:999px]"
      >
        <Icon name={n.live ? "minus" : "x"} size="0.85em" />
      </button>
    </motion.div>
  );
}

/** Barre de progression blanche ; sans valeur connue, un reflet qui va et vient. */
export function ProgressLine({ value }: { value?: number }) {
  return (
    <span aria-hidden className="mt-1.5 block h-[5px] overflow-hidden rounded-full bg-[#fff]/20">
      {value !== undefined ? (
        <motion.span className="block h-full rounded-full bg-[#fff]" animate={{ width: `${Math.max(4, value * 100)}%` }} transition={TWEEN.base} />
      ) : (
        <motion.span className="block h-full w-1/3 rounded-full bg-[#fff]/85" animate={{ x: ["-100%", "300%"] }} transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }} />
      )}
    </span>
  );
}
