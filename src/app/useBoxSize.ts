import { useEffect, useRef, useState, type RefObject } from "react";

/**
 * Taille d'un élément (boîte de contenu, en pixels), suivie par un `ResizeObserver` : les cases de
 * l'accueil s'en servent pour adapter leur contenu à la taille que l'utilisateur leur donne.
 * `{ w: 0, h: 0 }` tant qu'il n'est pas mesuré.
 */
export function useBoxSize<T extends HTMLElement>(): [RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width);
      const h = Math.round(e.contentRect.height);
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/** Taille de la police racine (rem), en pixels. */
export const rootRem = (): number => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
