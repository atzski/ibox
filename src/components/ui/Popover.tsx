import { SPRING, TWEEN, DUR } from "@/motion/tokens";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { input } from "@/input/InputController";
import { useReducedMotion } from "@/app/shellState";
import { sound } from "@/services/sound";

/**
 * Petite fenêtre posée contre la touche qui l'ouvre (fiche de jeu : versions, détails…), au lieu
 * d'un contenu qui s'ajoute au panneau et le fait défiler. Elle s'ouvre du côté où il y a la place
 * (au-dessus de la touche de préférence : les touches sont en bas du panneau), grandit depuis la
 * touche et se retire en douceur. Comme une fenêtre modale : racine de navigation (manette et
 * clavier restent dedans), Retour ou clic à côté la ferme, le focus revient à la touche.
 */
export function Popover({ anchor, title, onClose, children, width = "26rem", returnTo }: {
  anchor: RefObject<HTMLElement | null>;
  /** Élément qui reprend le focus à la fermeture, quand `anchor` n'est qu'un repère de placement (menu Y). */
  returnTo?: HTMLElement;
  title: string;
  onClose: () => void;
  children: ReactNode;
  width?: string;
}) {
  const reduced = useReducedMotion();
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number; above: boolean } | null>(null);
  const [closing, setClosing] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const timer = useRef<number | undefined>(undefined);

  const requestClose = useCallback(() => {
    if (timer.current !== undefined) return;
    setClosing(true);
    sound.play("close");
    timer.current = window.setTimeout(() => closeRef.current(), DUR.exit * 1000);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // place : contre la touche, du côté le plus dégagé, jamais hors de la fenêtre
  useLayoutEffect(() => {
    const measure = () => {
      const a = anchor.current?.getBoundingClientRect();
      const p = panel.current;
      if (!a || !p) return;
      const margin = 12;
      const gap = 8;
      // la barre d'aide (3,25rem) reste visible sous la fenêtre
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const floor = window.innerHeight - 3.25 * rem;
      const spaceAbove = a.top - gap - margin;
      const spaceBelow = floor - a.bottom - gap;
      const above = spaceAbove >= Math.min(p.scrollHeight, 320) || spaceAbove > spaceBelow;
      const w = p.offsetWidth;
      const left = Math.max(margin, Math.min(a.left, window.innerWidth - w - margin));
      setPlace(above
        ? { left, bottom: window.innerHeight - a.top + gap, maxHeight: spaceAbove, above }
        : { left, top: a.bottom + gap, maxHeight: spaceBelow, above });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [anchor]);

  useEffect(() => {
    const previous = (returnTo ?? anchor.current ?? document.activeElement) as HTMLElement | null;
    sound.play("popup");
    const off = input.onBack(() => {
      requestClose();
      return "quiet";
    });
    const id = requestAnimationFrame(() => input.focusInitial());
    return () => {
      off();
      cancelAnimationFrame(id);
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (previous?.isConnected && (!active || active === document.body)) input.focus(previous, { scroll: false });
      });
    };
  }, [anchor, requestClose]);

  const shift = reduced ? 0 : place?.above === false ? -6 : 6;
  return createPortal(
    <div
      className="fixed inset-0 z-40"
      style={closing ? { pointerEvents: "none" } : undefined}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <motion.div
        ref={panel}
        role="dialog"
        aria-label={title}
        data-nav-root={closing ? undefined : ""}
        inert={closing || undefined}
        initial={{ opacity: 0, y: shift, scale: reduced ? 1 : 0.96 }}
        animate={closing || !place ? { opacity: 0, y: shift / 2, scale: reduced ? 1 : 0.98 } : { opacity: 1, y: 0, scale: 1 }}
        transition={closing ? TWEEN.exit : { ...SPRING.snappy, opacity: TWEEN.fast }}
        className="ibox-popover fixed flex flex-col overflow-hidden rounded-[1.4rem] bg-white shadow-[0_18px_44px_-14px_rgba(40,20,30,0.45),0_0_0_1px_var(--ibox-line)]"
        style={{
          width: `min(${width}, calc(100vw - 24px))`,
          left: place?.left ?? -9999,
          top: place?.top,
          bottom: place?.bottom,
          maxHeight: place?.maxHeight,
          transformOrigin: place?.above === false ? "top left" : "bottom left",
        }}
      >
        <div className="px-5 pt-4 pb-1 font-display text-[1.05rem] font-semibold text-ink">{title}</div>
        <div className="min-h-0 overflow-y-auto px-5 pb-4">{children}</div>
      </motion.div>
    </div>,
    document.body,
  );
}
