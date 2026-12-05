import { useEffect, type RefObject } from "react";
import { useReducedMotion } from "@/app/shellState";

/**
 * Largeur du fondu sur un bord. 48 px fixes se voyaient comme une bande coupée sur la console du
 * bord (case Consoles de l'accueil) : un fondu plus long, borné à un dixième de la rangée.
 */
const FADE = "min(5rem, 10%)";

/** Masque d'une rangée : fondu seulement du côté où il reste du contenu caché. */
export function rowMask(left: boolean, right: boolean): string {
  if (!left && !right) return "";
  const a = left ? `transparent 0, black ${FADE}` : "black 0";
  const b = right ? `black calc(100% - ${FADE}), transparent 100%` : "black 100%";
  return `linear-gradient(to right, ${a}, ${b})`;
}

/** Cran de molette (lignes ou pages, ou un grand pas d'un coup) plutôt que glissement au pavé tactile. */
export function isWheelNotch(e: Pick<WheelEvent, "deltaMode" | "deltaY">): boolean {
  return e.deltaMode !== 0 || Math.abs(e.deltaY) >= 50;
}

/**
 * Rangée horizontale de l'accueil (consoles, Ajoutés récemment, Favoris) :
 * - fondu sur les bords, seulement du côté où la rangée continue (rien au début, rien à la fin,
 *   rien si tout tient) : la ligne ne se coupe plus net ;
 * - molette au survol : la rangée défile en douceur ; arrivée au bout, la molette rend la main à
 *   la page (l'accueil continue de défiler en hauteur).
 * Rien ne passe par React : style et défilement sont écrits directement sur l'élément.
 */
export function useScrollRow(ref: RefObject<HTMLElement | null>, enabled = true): void {
  const reduced = useReducedMotion();
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let frame = 0;
    const paint = () => {
      frame = 0;
      const max = el.scrollWidth - el.clientWidth;
      const mask = rowMask(el.scrollLeft > 1, max > 1 && el.scrollLeft < max - 1);
      if (el.style.maskImage !== mask) {
        el.style.maskImage = mask;
        el.style.setProperty("-webkit-mask-image", mask);
      }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };

    // défilement doux vers une cible, cumulée d'un cran de molette à l'autre. Le défilement se pose
    // au pixel près : une cible à moins d'un pixel n'était jamais atteinte (119 pour 120), la boucle
    // tournait sans fin et ramenait la rangée en arrière à chaque glissé au pavé tactile ou au doigt.
    // Elle s'arrête donc dès que la rangée ne bouge plus, et tout geste de l'utilisateur l'interrompt.
    let target: number | null = null;
    let glide = 0;
    const stop = () => {
      target = null;
      cancelAnimationFrame(glide);
      glide = 0;
    };
    const step = () => {
      glide = 0;
      if (target === null) return;
      const d = target - el.scrollLeft;
      const before = el.scrollLeft;
      if (Math.abs(d) < 1) { el.scrollLeft = target; target = null; return; }
      el.scrollLeft += Math.sign(d) * Math.max(1, Math.abs(d) * 0.28);
      if (el.scrollLeft === before) { target = null; return; }
      glide = requestAnimationFrame(step);
    };
    const onWheel = (e: WheelEvent) => {
      // geste déjà horizontal (pavé tactile) : le navigateur s'en charge
      if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) { stop(); return; }
      // seulement les crans de molette : un glissement vertical au pavé tactile (petits pas
      // continus) fait défiler la page, jamais la rangée sous le curseur
      if (!isWheelNotch(e)) return;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 1) return;
      const from = target ?? el.scrollLeft;
      const delta = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientWidth : 1);
      // au bout de la rangée dans ce sens : la page défile normalement
      if ((delta < 0 && from <= 0) || (delta > 0 && from >= max - 1)) return;
      e.preventDefault();
      const next = Math.max(0, Math.min(max, from + delta * 1.2));
      if (reduced) { el.scrollLeft = next; target = null; return; }
      target = next;
      if (!glide) glide = requestAnimationFrame(step);
    };

    paint();
    el.addEventListener("scroll", schedule, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("pointerdown", stop);
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    // contenu qui change (consoles ajoutées, jaquettes chargées) : la largeur à défiler change aussi
    const mo = new MutationObserver(schedule);
    mo.observe(el, { childList: true });
    return () => {
      el.removeEventListener("scroll", schedule);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("pointerdown", stop);
      ro.disconnect();
      mo.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(glide);
      el.style.maskImage = "";
      el.style.removeProperty("-webkit-mask-image");
    };
  }, [ref, enabled, reduced]);
}
