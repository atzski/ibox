import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { useReducedMotion } from "@/app/shellState";
import { usePerfBudget } from "@/services/budget";
import { useInterfaceSleep } from "@/services/performance";
import { Avatar } from "@/components/profile/Avatar";
import { PlayerCard } from "@/components/profile/PlayerCard";
import { friendState, STATUS_COLOR } from "@/components/social/Presence";
import { Button } from "@/components/ui/Button";
import { input } from "@/input/InputController";
import { useBack, useNavRoot } from "@/input/useInput";
import { call, useInetbox, type FeaturedGame, type InetFriend } from "@/services/inetbox";
import type { AvatarChoice } from "@/services/settings";
import { sound } from "@/services/sound";
import { usePackFrames } from "@/services/themePack";
import { keepSpots, known, PLAZA_FRIEND_SPOTS } from "./plaza";

/**
 * Les amis sur la place : un personnage chacun, autour du joueur, avec sa photo de profil ronde en
 * guise de tête. L'appuyer montre sa carte de profil au-dessus de lui.
 */
export function PlazaFriends({ friends, shown }: { friends: InetFriend[]; shown: boolean }) {
  const connected = useInetbox((s) => s.status === "online");
  const bodies = usePackFrames("plazaBodies");
  const [open, setOpen] = useState<{ id: string; at: DOMRect } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const reduced = useReducedMotion();
  const light = usePerfBudget().light;
  const asleep = useInterfaceSleep((s) => s.asleep);
  const list = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    setOpen(null);
    requestAnimationFrame(() => opener.current?.isConnected && input.focus(opener.current, { instant: true }));
  }, []);
  const spots = useRef(new Map<string, number>());
  spots.current = keepSpots(spots.current, friends.map((f) => f.id));
  // l'ordre ne compte pas : seul un ami arrivé ou parti relance la promenade
  const ids = friends.map((f) => f.id).sort().join("|");
  const held = open?.id ?? null;
  const heldRef = useRef(held);
  heldRef.current = held;
  useEffect(() => {
    if (!shown || reduced || light || asleep) return;
    const stops = [...(list.current?.querySelectorAll<HTMLElement>(".ibox-plaza-friend") ?? [])].map((el) => wander(el, () => heldRef.current === el.dataset.friend));
    return () => stops.forEach((stop) => stop());
  }, [ids, shown, reduced, light, asleep]);
  const chosen = shown && open ? friends.find((f) => f.id === open.id) : undefined;

  return (
    <div ref={list} className="contents">
      {friends.map((f) => {
        const spot = PLAZA_FRIEND_SPOTS[spots.current.get(f.id)!];
        const who = known(f.displayName, spot);
        const state = friendState(f, connected);
        const body = bodies?.length ? bodies[Math.floor(who.look * bodies.length)] : undefined;
        return (
          <button
            key={f.id}
            data-focusable
            data-friend={f.id}
            data-open={held === f.id ? "" : undefined}
            data-off={state.key === "offline" ? "" : undefined}
            aria-label={`${f.displayName}, ${state.label}`}
            aria-haspopup="dialog"
            className="ibox-focusable ibox-plaza-friend"
            style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, zIndex: Math.round(spot.y * 10), "--wait": `${-who.phase}s`, "--shirt": who.shirt } as CSSProperties}
            onClick={(e) => {
              sound.play("profile");
              opener.current = e.currentTarget;
              setOpen({ id: f.id, at: e.currentTarget.getBoundingClientRect() });
            }}
          >
            <span className="ibox-plaza-friend-move" aria-hidden>
              {body ? <img src={body} alt="" draggable={false} className="ibox-plaza-friend-body" /> : (
                <svg viewBox="0 0 40 44" className="ibox-plaza-friend-body">
                  <path d="M12 24h7v19h-7zM21 24h7v19h-7z" fill="#58646c" />
                  <rect x="8" y="0" width="24" height="28" rx="9" fill="var(--shirt)" />
                </svg>
              )}
              <span className="ibox-plaza-friend-head">
                <Avatar size={96} choice={f.avatar ?? null} name={f.displayName} className="ibox-plaza-friend-face" />
                <i style={{ background: STATUS_COLOR[state.key] }} />
              </span>
            </span>
            <span className="ibox-pad-balloon" aria-hidden>
              <span data-no-i18n className="block truncate">{f.displayName}</span>
              <span className="block truncate text-[0.8em] text-ink-soft" data-no-i18n={f.gameTitle ? "" : undefined}>{state.label}</span>
            </span>
          </button>
        );
      })}
      {createPortal(<AnimatePresence>{chosen && open && <FriendCard key={chosen.id} friend={chosen} at={open.at} onClose={close} />}</AnimatePresence>, document.body)}
    </div>
  );
}

/**
 * Un ami flâne autour de sa place : quelques pas, une pause, et ainsi de suite (animation confiée au
 * navigateur). Il s'arrête dès qu'on le vise ou que sa carte est ouverte. Renvoie l'arrêt.
 */
function wander(el: HTMLElement, held: () => boolean): () => void {
  // il repart d'où il était (relance après une veille, un ami arrivé)
  let [x, y] = (el.dataset.at ?? "0 0").split(" ").map(Number);
  let fromX = x;
  let fromY = y;
  let timer = 0;
  let step: Animation | undefined;
  const still = () => held() || el.matches(":hover, :focus-visible");
  const at = () => `calc(-50% + ${x.toFixed(1)}px) calc(-100% + ${y.toFixed(1)}px)`;
  const next = () => {
    timer = window.setTimeout(() => {
      if (still()) return next();
      const from = at();
      fromX = x;
      fromY = y;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random());
      x = Math.cos(a) * r * 30;
      y = Math.sin(a) * r * 16;
      step = el.animate([{ translate: from }, { translate: at() }], { duration: 700 + Math.hypot(x - fromX, y - fromY) * 70, easing: "ease-in-out", fill: "forwards" });
      step.onfinish = () => {
        el.style.translate = at();
        step?.cancel();
        next();
      };
      if (still()) step.pause();
    }, 900 + Math.random() * 4200);
  };
  const check = () => requestAnimationFrame(() => {
    if (!step || step.playState === "finished" || step.playState === "idle") return;
    if (still()) step.pause();
    else step.play();
  });
  // la carte qui se ferme rend le focus à l'ami : un dernier `blur` le relance
  const events = ["pointerenter", "pointerleave", "focus", "blur"] as const;
  events.forEach((e) => el.addEventListener(e, check));
  next();
  return () => {
    window.clearTimeout(timer);
    const done = step?.playState === "running" || step?.playState === "paused" ? (step.effect?.getComputedTiming().progress ?? 1) : 1;
    x = fromX + (x - fromX) * done;
    y = fromY + (y - fromY) * done;
    if (step) step.onfinish = null;
    step?.cancel();
    el.style.translate = at();
    el.dataset.at = `${x.toFixed(1)} ${y.toFixed(1)}`;
    events.forEach((e) => el.removeEventListener(e, check));
  };
}

interface Profile { displayName: string; avatar: AvatarChoice | null; bio?: string; accent?: string | null; banner?: string | null; featuredGames?: FeaturedGame[] }

/** Marge gardée avec les bords de l'écran, en pixels. */
const EDGE = 12;

function FriendCard({ friend, at, onClose }: { friend: InetFriend; at: DOMRect; onClose: () => void }) {
  const connected = useInetbox((s) => s.status === "online");
  const reduced = useReducedMotion();
  const [p, setP] = useState<Profile | null>(null);
  const box = useRef<HTMLDivElement>(null);
  /** `beside` : pas assez de place au-dessus de lui (petit écran), la carte se pose à côté */
  const [place, setPlace] = useState<{ left: number; top?: number; beside: boolean } | null>(null);
  const root = useNavRoot();
  useBack(() => { sound.play("close"); onClose(); return "quiet"; });

  useEffect(() => {
    let alive = true;
    // sans réponse (ami hors ligne, réseau coupé), la carte garde le nom et la photo déjà connus
    call<Profile>("friendProfile", undefined, friend.id).then((r) => alive && setP(r), () => undefined);
    return () => { alive = false; };
  }, [friend.id]);
  useEffect(() => {
    window.addEventListener("resize", onClose);
    return () => window.removeEventListener("resize", onClose);
  }, [onClose]);

  const middle = at.left + at.width / 2;
  useLayoutEffect(() => {
    const w = box.current?.offsetWidth ?? 0;
    const h = box.current?.firstElementChild?.scrollHeight ?? 0;
    if (h <= at.top - EDGE * 2) return setPlace({ left: Math.min(window.innerWidth - w - EDGE, Math.max(EDGE, middle - w / 2)), beside: false });
    const right = at.right + EDGE + w < window.innerWidth - EDGE;
    setPlace({
      left: right ? at.right + EDGE : Math.max(EDGE, at.left - EDGE - w),
      top: Math.max(EDGE, Math.min(window.innerHeight - h - EDGE, at.top + at.height / 2 - h / 2)),
      beside: true,
    });
    // le profil complet (bio) agrandit la carte : elle est replacée
  }, [middle, at, p]);
  // une fois placée (un élément invisible ne prend pas le focus)
  const placed = place !== null;
  useEffect(() => {
    const first = placed && box.current?.querySelector<HTMLElement>("[data-focusable], button");
    if (first) input.focus(first, { instant: true });
  }, [placed]);

  const go = (view: "chat" | "profile") => {
    onClose();
    window.dispatchEvent(new CustomEvent("ibox:open-friends", { detail: { view, friendId: friend.id } }));
  };
  const tip = middle - (place?.left ?? 0);
  return (
    <div {...root} className="fixed inset-0 z-[80]" onPointerDown={(e) => { if (e.target === e.currentTarget) { sound.play("close"); onClose(); } }}>
      <motion.div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={friend.displayName}
        className="ibox-plaza-card"
        data-beside={place?.beside ? "" : undefined}
        style={{ left: place?.left ?? 0, top: place?.top, bottom: place?.beside ? undefined : window.innerHeight - at.top + EDGE, visibility: place ? undefined : "hidden", transformOrigin: place?.beside ? "50% 50%" : `${tip}px 100%`, "--tip": `${tip}px` } as CSSProperties}
        initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.7, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.85, y: 8 }}
        transition={reduced ? { duration: 0.12 } : { type: "spring", stiffness: 420, damping: 30 }}
      >
        <div className="ibox-plaza-card-in" style={{ maxHeight: window.innerHeight - EDGE * 2 }}>
          <PlayerCard
            name={p?.displayName ?? friend.displayName}
            avatar={p?.avatar ?? friend.avatar ?? null}
            accent={p?.accent}
            banner={p?.banner}
            bio={p?.bio}
            status={friendState(friend, connected).label}
            actions={(
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button variant="primary" icon="user" onClick={() => go("profile")}>Voir le profil</Button>
                <Button icon="sparkle" onClick={() => go("chat")}>Message</Button>
              </div>
            )}
          />
        </div>
      </motion.div>
    </div>
  );
}
