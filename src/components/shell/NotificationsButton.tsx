import { SPRING } from "@/motion/tokens";
import { useEffect, useRef, useState } from "react";
import { listenBarPanel } from "@/input/barPanels";
import { AnimatePresence, motion } from "motion/react";
import { Icon } from "@/components/ui/Icon";
import { relativeDay } from "@/domain/text";
import { linkOf, liveSummary, useNotifications, useUnreadCount } from "@/services/notifications";
import { cancelTask, canCancel } from "@/services/noticeTasks";
import { ProgressLine } from "@/components/library/MetaStatus";
import { openLink } from "@/services/links";
import { useUpdater } from "@/services/updater";
import { input } from "@/input/InputController";
import { sound } from "@/services/sound";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { ACHIEVEMENT, glass, NOTICE_DEFAULT, NOTICE_TONE, RIM } from "@/components/social/noticeLook";
import type { Notice } from "@/services/notifications";

/** couleur du rond d'une notification : celle de sa carte en bas à droite */
const toneOf = (n: Notice) => (linkOf(n)?.kind === "achievements" ? ACHIEVEMENT : NOTICE_TONE[n.tone] ?? NOTICE_DEFAULT);

/** Cloche des notifications : pastille du nombre non lu, panneau déroulant (`initialOpen` : planches). */
export function NotificationsButton({ initialOpen = false }: { initialOpen?: boolean } = {}) {
  const [open, setOpen] = useState(initialOpen);
  const unread = useUnreadCount();
  const items = useNotifications((s) => s.items);
  // tâches en cours : en tête du centre, et pastille de progression sur la cloche
  const tasks = liveSummary(items);
  const ordered = [...items.filter((i) => i.live), ...items.filter((i) => !i.live)];
  const markAllRead = useNotifications((s) => s.markAllRead);
  const clear = useNotifications((s) => s.clear);
  const box = useRef<HTMLDivElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  // Start maintenu (manette) : comme un clic sur la cloche, sans monter dans la barre
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => listenBarPanel("notifications", () => bell.current, () => openRef.current, () => bell.current?.click()), []);

  const close = () => {
    setOpen(false);
    // la manette retrouve la cloche à la fermeture
    requestAnimationFrame(() => bell.current && input.focus(bell.current, { instant: true }));
  };

  // Ouvert, le panneau devient la zone de navigation (manette, clavier) : le focus y entre
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => {
      const first = panel.current?.querySelector<HTMLElement>("[data-focusable]");
      if (first) input.focus(first, { instant: true });
    });
    return () => cancelAnimationFrame(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const off = input.onBack(() => {
      close();
      return true;
    });
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    // lues dès l'ouverture
    const t = setTimeout(markAllRead, 600);
    return () => {
      off();
      window.removeEventListener("pointerdown", onDown);
      clearTimeout(t);
    };
  }, [open, markAllRead]);

  return (
    <div ref={box} className="relative">
      <button
        ref={bell}
        data-focusable
        aria-expanded={open}
        aria-label={unread ? `Notifications, ${unread} non lue${unread > 1 ? "s" : ""}` : tasks.count ? `Notifications, ${tasks.count} en cours` : "Notifications"}
        onClick={() => {
          sound.play(open ? "close" : "bell");
          setOpen((v) => !v);
        }}
        className="ibox-focusable ibox-key grid h-[3.125rem] w-[3.125rem] place-items-center relative"
      >
        {/* des notifications non lues : la cloche se balance et sonne */}
        <BrandIcon name={unread > 0 ? "bellRing" : "bell"} size="2.1rem" />
        {tasks.count > 0 && <TaskRing progress={tasks.progress} />}
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-[var(--brand)] px-1 text-[0.68rem] font-black text-[var(--brand-on)] ring-2 ring-[var(--ibox-cream)]">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={SPRING.snappy}
            ref={panel}
            role="dialog"
            aria-label="Notifications"
            // verre sombre prune, contour blanc épais : même famille que les cartes en bas à droite
            className="ibox-on-dark text-[#fff] absolute top-[3.8rem] right-0 z-50 w-[25rem] origin-top-right overflow-hidden rounded-[1.6rem] backdrop-blur-xl backdrop-saturate-150"
            style={{ background: glass({ top: "#5A4470", bottom: "#231A2E" }, [92, 96]), boxShadow: RIM }}
            data-nav-root
            data-nav-group="notifications"
          >
            <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-[#fff]/18 to-transparent" />
            <div className="relative flex items-center justify-between px-5 pt-4 pb-2.5">
              <span className="flex items-center gap-2 font-display text-[1.2rem] font-bold [text-shadow:0_1.5px_0_rgba(0,0,0,0.25)]">
                Notifications
                {unread > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#fff] px-1.5 text-[0.7rem] font-black text-[#3A2648]">{unread}</span>}
              </span>
              {items.some((i) => !i.live) && (
                <button data-focusable onClick={clear} className="ibox-focusable rounded-full px-3 py-1 text-[0.78rem] font-extrabold text-[#fff] shadow-[inset_0_0_0_2px_rgba(255,255,255,0.8)] transition-colors hover:bg-[#fff]/15 [--ring-radius:999px]">
                  Tout effacer
                </button>
              )}
            </div>
            <div className="relative grid max-h-[26rem] gap-1.5 overflow-y-auto px-3 pb-3">
              {items.length === 0 && (
                <p data-focusable tabIndex={0} className="ibox-focusable grid justify-items-center gap-2 rounded-2xl px-3 py-7 text-center text-[0.9rem] font-bold text-[#fff]/80 outline-none">
                  <span className="grid size-14 place-items-center rounded-full bg-[#fff]/10 shadow-[0_0_0_3px_#fff]"><Icon name="check" size="1.7rem" /></span>
                  Rien de nouveau pour l'instant.
                </p>
              )}
              {ordered.map((n) => {
                const link = linkOf(n);
                const toast = n.toast;
                const activate = () => {
                  useNotifications.getState().markRead(n.id);
                  if (!link && !toast) return;
                  sound.play("select");
                  close();
                  // nouvelle d'un ami : rouverte comme depuis sa carte (invitation, demande, message)
                  if (toast) void import("@/services/social").then(({ openToast }) => openToast(toast));
                  else if (link) openLink(link);
                };
                const tone = toneOf(n);
                return (
                <div
                  key={n.id}
                  data-focusable
                  tabIndex={0}
                  role="button"
                  aria-label={`${n.title}${n.body ? `. ${n.body}` : ""}`}
                  onClick={activate}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); activate(); }
                    if (!n.live && (event.key === "Delete" || event.key === "Backspace")) { event.preventDefault(); useNotifications.getState().remove(n.id); }
                  }}
                  // ligne en verre : plus claire et cernée de blanc tant qu'elle n'est pas lue
                  className={`ibox-focusable group relative flex items-center gap-3 rounded-[1.1rem] px-3 py-2.5 outline-none transition-colors [--ring-radius:1.1rem] ${link || toast ? "cursor-pointer hover:bg-[#fff]/16" : ""} ${n.read && !n.live ? "bg-[#fff]/6" : "bg-[#fff]/12 shadow-[inset_0_0_0_2px_rgba(255,255,255,0.55)]"}`}
                >
                  {n.image ? (
                    <img src={n.image} alt="" className="size-11 shrink-0 rounded-xl shadow-[0_0_0_2.5px_#fff]" />
                  ) : (
                    <span className="grid size-11 shrink-0 place-items-center rounded-full shadow-[0_0_0_2.5px_#fff,inset_0_2px_0_rgba(255,255,255,0.3)]" style={{ background: glass(tone, [100, 100]) }}>
                      <Icon name={n.icon} size="1.45rem" className={n.live ? "animate-pulse" : ""} />
                    </span>
                  )}
                  <div className="min-w-0 flex-1 pr-5">
                    <div className="text-[0.92rem] leading-tight font-extrabold">{n.title}</div>
                    {n.body && <div data-no-i18n={n.live || undefined} className="mt-0.5 line-clamp-2 text-[0.8rem] leading-snug font-bold text-[#fff]/75">{n.body}</div>}
                    {n.live ? (n.category !== "games" && <ProgressLine value={n.progress} />) : (
                    <div className="mt-1 flex items-center gap-1.5 text-[0.7rem] font-bold text-[#fff]/55">
                      {relativeDay(n.at)}
                      {(link || toast) && <span className="inline-flex items-center gap-0.5 font-extrabold text-[#fff]/90">· {toast ? "Ouvrir" : LINK_LABEL[link!.kind]} <Icon name="chevronRight" size="0.9em" /></span>}
                    </div>
                    )}
                  </div>
                  {n.live && canCancel(n.key) && (
                    <button
                      data-focusable
                      onClick={(event) => { event.stopPropagation(); sound.play("back"); cancelTask(n.key); }}
                      className="ibox-focusable relative shrink-0 rounded-full px-2.5 py-1 text-[0.72rem] font-extrabold shadow-[inset_0_0_0_2px_rgba(255,255,255,0.8)] hover:bg-[#fff]/15 [--ring-radius:999px]"
                    >
                      Annuler
                    </button>
                  )}
                  {!n.read && !n.live && <span aria-hidden className="absolute top-3 right-3 size-2.5 rounded-full bg-[#fff] shadow-[0_0_8px_rgba(255,255,255,0.8)] group-hover:opacity-0" />}
                  {!n.live && <button
                    aria-label="Retirer cette notification"
                    tabIndex={-1}
                    onClick={(event) => { event.stopPropagation(); sound.play("delete"); useNotifications.getState().remove(n.id); }}
                    className="absolute top-2 right-2 grid size-6 place-items-center rounded-full text-[#fff] opacity-0 transition-opacity group-hover:opacity-100 group-focus:opacity-100 hover:bg-[#fff]/20"
                  >
                    <Icon name="x" size="0.8em" />
                  </button>}
                </div>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Anneau de progression des tâches en cours autour de la cloche (arc tournant si l'avancement est inconnu). */
function TaskRing({ progress }: { progress?: number }) {
  const C = 2 * Math.PI * 23;
  return (
    <svg viewBox="0 0 50 50" aria-hidden className={`pointer-events-none absolute -inset-[6px] size-[calc(100%+12px)] -rotate-90 text-[var(--brand)] ${progress === undefined ? "animate-spin [animation-duration:1.6s]" : ""}`}>
      <circle cx="25" cy="25" r="23" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <circle cx="25" cy="25" r="23" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"
        strokeDasharray={`${Math.max(0.06, progress ?? 0.22) * C} ${C}`} className="transition-[stroke-dasharray] duration-500" />
    </svg>
  );
}

const LINK_LABEL: Record<NonNullable<ReturnType<typeof linkOf>>["kind"], string> = {
  game: "Voir le jeu",
  library: "Voir la bibliothèque",
  settings: "Ouvrir les réglages",
  duplicates: "Regrouper",
  update: "Installer",
  achievements: "Voir les succès",
  friends: "Ouvrir Amis",
  community: "Voir la publication",
};

/** Pastille « Mettre à jour » dans la barre du haut, tant qu'une version attend. */
export function UpdateChip() {
  const available = useUpdater((s) => s.available);
  const installing = useUpdater((s) => s.installing);
  const progress = useUpdater((s) => s.progress);
  if (!available) return null;
  const percent = progress?.stage === "downloading" && progress.total ? Math.floor((progress.received * 100) / progress.total) : undefined;
  return (
    <motion.button
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      data-focusable
      disabled={installing}
      title={`iBox ${available} : cliquez pour installer`}
      onClick={() => { sound.play("open"); openLink({ kind: "update" }); }}
      className="ibox-focusable ibox-btn ibox-btn-primary relative flex h-11 items-center gap-2 px-4 font-bold"
    >
      <Icon name="download" className={installing ? "animate-bounce" : ""} />
      {installing ? (percent !== undefined ? `${percent} %` : "Installation…") : `iBox ${available}`}
      {!installing && <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-[var(--brand-outline)] ring-2 ring-[var(--ibox-cream)]" />}
    </motion.button>
  );
}
