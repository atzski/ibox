import { frameAt, stickerBox, type Sticker, type StickerSource } from "./drawing";

/**
 * Publication où des GIF animés sont posés : elle part en PNG animé (`apng.ts`). Ici, les
 * calculs purs : les instants à dessiner (une boucle, comme dans l'éditeur) et la zone de
 * l'image qui bouge.
 */

/** Durée de la boucle publiée au plus (le GIF le plus long fixe sa durée). */
export const MAX_LOOP_MS = 6000;
/** Nombre d'images au plus. */
export const MAX_FRAMES = 90;

export interface Moment { at: number; delay: number }

const delaysOf = (src: StickerSource) => src.frames.map((_, i) => Math.max(20, src.delays?.[i] ?? 80));

function animatedSources(stickers: readonly Sticker[], sources: Map<number, StickerSource>) {
  return stickers.flatMap((s) => {
    const src = sources.get(s.src);
    return src && src.frames.length > 1 ? [{ s, src }] : [];
  });
}

/**
 * Instants à dessiner pour une boucle, avec la durée de chacun. Deux instants où tous les GIF
 * montrent la même image n'en font qu'un. `slower` (1, 2, 4…) espace les instants pour
 * alléger le fichier. Vide sans GIF animé.
 */
export function timeline(stickers: readonly Sticker[], sources: Map<number, StickerSource>, slower = 1): Moment[] {
  const anim = animatedSources(stickers, sources).map((a) => a.src);
  if (!anim.length) return [];
  const totals = anim.map((src) => delaysOf(src).reduce((a, b) => a + b, 0));
  const duration = Math.min(MAX_LOOP_MS, Math.max(...totals));
  const shortest = Math.min(...anim.flatMap(delaysOf));
  const step = Math.max(Math.min(100, Math.max(40, shortest)) * slower, duration / MAX_FRAMES);
  const out: Moment[] = [];
  let last = "";
  for (let at = 0; at < duration - 0.5; at += step) {
    const key = anim.map((src) => frameAt(src, at)).join(",");
    const delay = Math.min(step, duration - at);
    if (key === last) out[out.length - 1].delay += delay;
    else { out.push({ at, delay }); last = key; }
  }
  return out;
}

/** Zone de la toile couverte par les GIF animés (rotation comprise), en pixels entiers. */
export function animatedRegion(stickers: readonly Sticker[], sources: Map<number, StickerSource>, size: { width: number; height: number }) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { s, src } of animatedSources(stickers, sources)) {
    const b = stickerBox(s, src);
    const r = ((s.rotation ?? 0) * Math.PI) / 180;
    const hw = (Math.abs(b.w * Math.cos(r)) + Math.abs(b.h * Math.sin(r))) / 2;
    const hh = (Math.abs(b.w * Math.sin(r)) + Math.abs(b.h * Math.cos(r))) / 2;
    x0 = Math.min(x0, s.x - hw); x1 = Math.max(x1, s.x + hw);
    y0 = Math.min(y0, s.y - hh); y1 = Math.max(y1, s.y + hh);
  }
  const x = Math.max(0, Math.floor(x0) - 2);
  const y = Math.max(0, Math.floor(y0) - 2);
  const w = Math.min(size.width, Math.ceil(x1) + 2) - x;
  const h = Math.min(size.height, Math.ceil(y1) + 2) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
