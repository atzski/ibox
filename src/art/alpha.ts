import { useEffect, useState } from "react";

/**
 * Images personnelles à fond transparent (sprites Pokémon, stickers, PNG ou WebP détourés) :
 * elles s'affichent seules, sans plaque de couleur dessous, et un petit sprite s'agrandit net.
 * Une image opaque (photo, capture) garde son cadre.
 */
export interface CutoutInfo {
  /** fond transparent, ou impossible à lire (image d'un autre site, sans CORS : sprites et stickers) */
  cutout: boolean;
  /** petit sprite (pixel art) : agrandi sans lissage */
  pixel: boolean;
}

/** Part des pixels (presque) transparents dans des données RGBA. */
export function transparentShare(data: ArrayLike<number>): number {
  let clear = 0;
  const n = Math.floor(data.length / 4);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) clear++;
  return n ? clear / n : 0;
}

/** Au moins 1 % de pixels transparents : l'image est détourée (un bord antialiasé seul n'y suffit pas). */
export const isCutout = (data: ArrayLike<number>) => transparentShare(data) >= 0.01;

/** Côté au-delà duquel une image n'est plus un sprite à agrandir net. */
export const PIXEL_MAX = 160;

const cache = new Map<string, Promise<CutoutInfo>>();

function probe(url: string): Promise<CutoutInfo> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      const pixel = Math.max(img.naturalWidth, img.naturalHeight) <= PIXEL_MAX;
      try {
        const w = Math.min(64, img.naturalWidth || 64);
        const h = Math.min(64, img.naturalHeight || 64);
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (!ctx) return resolve({ cutout: true, pixel });
        ctx.drawImage(img, 0, 0, w, h);
        resolve({ cutout: isCutout(ctx.getImageData(0, 0, w, h).data), pixel });
      } catch {
        // canevas « sali » par une image d'un autre site : on ne peut pas lire ses pixels ; ces
        // images-là viennent du sélecteur (sprites, stickers, icônes), faites pour être détourées
        resolve({ cutout: true, pixel });
      }
    };
    img.onerror = () => resolve({ cutout: false, pixel: false });
    img.src = url;
  });
}

export function cutoutInfo(url: string): Promise<CutoutInfo> {
  let p = cache.get(url);
  if (!p) {
    p = probe(url);
    cache.set(url, p);
    // les images importées sont gardées en data: (lourdes) : pas plus de 32 entrées
    if (cache.size > 32) cache.delete(cache.keys().next().value!);
  }
  return p;
}

/** `null` tant que l'image n'est pas analysée. */
export function useCutout(url: string | null | undefined): CutoutInfo | null {
  const [info, setInfo] = useState<{ url: string; info: CutoutInfo } | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    void cutoutInfo(url).then((i) => alive && setInfo({ url, info: i }));
    return () => {
      alive = false;
    };
  }, [url]);
  return url && info?.url === url ? info.info : null;
}
