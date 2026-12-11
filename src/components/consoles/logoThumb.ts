import { useEffect, useState } from "react";
import { platformArtUrl, usePlatformArtStore } from "@/services/platformArt";

/**
 * Logo d'une console pour l'écran du bas (onglet Consoles, docs/ANDROID.md §46) : la page du bas
 * ne lit pas les images de la base (les octets ne passent pas par le relais), l'écran du haut lui
 * envoie donc chaque logo en `data:`, rogné (marges transparentes retirées) et réduit, avec sa
 * tonalité (logo clair ou foncé : la case prend le voile qui le garde lisible). Logo d'abord, sinon
 * l'icône de la console ; sans l'une ni l'autre, la case garde le nom.
 */
export interface LogoThumb {
  src: string;
  tone: "light" | "dark";
}

/** Taille du logo : `small` pour les cases du bas, `large` pour l'écran du logo en haut. */
const SIZES = { small: [300, 104], large: [720, 260] } as const;
export type LogoSize = keyof typeof SIZES;
const cache = new Map<string, Promise<LogoThumb | null>>();

export function consoleLogoThumb(platformId: string, size: LogoSize = "small"): Promise<LogoThumb | null> {
  const rows = usePlatformArtStore.getState().rows;
  const stamp = (slot: string) => rows.find((r) => r.platformId === platformId && r.slot === slot)?.addedAt ?? "";
  const key = `${platformId}|${size}|${stamp("platform_logo")}|${stamp("platform_icon")}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const url = (await platformArtUrl(platformId, "platform_logo")) ?? (await platformArtUrl(platformId, "platform_icon"));
      return url ? shrink(url, SIZES[size]) : null;
    })().catch(() => null);
    cache.set(key, p);
  }
  return p;
}

function load(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

async function shrink(url: string, [maxW, maxH]: readonly [number, number]): Promise<LogoThumb | null> {
  const img = await load(url);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) return null;
  // zone utile et tonalité, lues sur une petite copie
  const sw = 160;
  const sh = Math.max(8, Math.round((sw * h) / w));
  const probe = document.createElement("canvas");
  probe.width = sw;
  probe.height = sh;
  const pctx = probe.getContext("2d", { willReadFrequently: true });
  if (!pctx) return null;
  pctx.drawImage(img, 0, 0, sw, sh);
  const box = contentBox(pctx.getImageData(0, 0, sw, sh).data, sw, sh);
  if (!box) return null;
  const { minX, minY, maxX, maxY, tone } = box;
  // rognage dans l'image d'origine (un pixel de marge), puis réduction
  const k = w / sw;
  const cx = Math.max(0, Math.floor((minX - 1) * k));
  const cy = Math.max(0, Math.floor((minY - 1) * (h / sh)));
  const cw = Math.min(w - cx, Math.ceil((maxX - minX + 3) * k));
  const ch = Math.min(h - cy, Math.ceil((maxY - minY + 3) * (h / sh)));
  const scale = Math.min(1, maxW / cw, maxH / ch);
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(cw * scale));
  out.height = Math.max(1, Math.round(ch * scale));
  const ctx = out.getContext("2d");
  if (!ctx) return null;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, cx, cy, cw, ch, 0, 0, out.width, out.height);
  const webp = out.toDataURL("image/webp", 0.9);
  return { src: webp.startsWith("data:image/webp") ? webp : out.toDataURL("image/png"), tone };
}

/**
 * Boîte réelle du dessin d'un logo (pixels RGBA d'une petite copie), pour le centrer à l'œil : le
 * fond est la transparence, ou la couleur des quatre coins quand ils sont pleins et pareils (logo
 * posé sur un aplat) ; chaque bord est ensuite rogné tant que la bande retirée pèse moins de 1,5 %
 * du dessin (®, lueur, ombre portée, reflet : ils décalaient le logo, comme celui de la Switch 2).
 */
export function contentBox(d: ArrayLike<number>, w: number, h: number): { minX: number; minY: number; maxX: number; maxY: number; tone: "light" | "dark" } | null {
  const at = (x: number, y: number) => (y * w + x) * 4;
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  const near = (i: number, j: number) => Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]) < 40;
  const flat = corners.every((i) => d[i + 3] > 230 && near(i, corners[0]));
  const rows = new Float64Array(h);
  const cols = new Float64Array(w);
  let total = 0, sum = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = at(x, y);
      const a = d[i + 3];
      if (a < 24 || (flat && near(i, corners[0]))) continue;
      rows[y] += a;
      cols[x] += a;
      total += a;
      sum += ((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255) * a;
    }
  }
  if (!total) return null;
  const cut = total * 0.015;
  // Seules les marques séparées du dessin par une bande vide sont retirées : un bord fin mais
  // continu (haut arrondi d'une Joy-Con, sphère de la Xbox 360) appartient au logo. L'ancienne
  // règle rognait tout bord léger : logos de la Switch 2 et de la Xbox 360 coupés en haut.
  const edge = (m: Float64Array, from: number, step: number) => {
    const inside = (k: number) => k >= 0 && k < m.length;
    let i = from;
    while (inside(i) && m[i] === 0) i += step;
    let skipped = 0;
    for (;;) {
      let j = i, acc = 0;
      while (inside(j) && m[j] > 0) { acc += m[j]; j += step; }
      if (skipped + acc >= cut || !inside(j)) return i;
      let k = j;
      while (inside(k) && m[k] === 0) k += step;
      if (!inside(k)) return i;
      skipped += acc;
      i = k;
    }
  };
  return { minX: edge(cols, 0, 1), maxX: edge(cols, w - 1, -1), minY: edge(rows, 0, 1), maxY: edge(rows, h - 1, -1), tone: sum / total > 0.62 ? "light" : "dark" };
}

/**
 * Icône iiDB d'une console, prête à poser dans une case (docs/ANDROID.md §55) : rognée à sa boîte
 * réelle (ombre et marges transparentes retirées), puis contenue et centrée dans un carré de `px`
 * pixels. Toutes les icônes ont ainsi la même taille à l'œil, quelle que soit leur image d'origine.
 * Sans icône, le logo de la console ; sans l'un ni l'autre, null.
 */
const iconCache = new Map<string, Promise<string | null>>();

export function consoleIconThumb(platformId: string, px = 160): Promise<string | null> {
  const rows = usePlatformArtStore.getState().rows;
  const stamp = (slot: string) => rows.find((r) => r.platformId === platformId && r.slot === slot)?.addedAt ?? "";
  const key = `${platformId}|${px}|${stamp("platform_icon")}|${stamp("platform_logo")}`;
  let p = iconCache.get(key);
  if (!p) {
    p = (async () => {
      const url = (await platformArtUrl(platformId, "platform_icon")) ?? (await platformArtUrl(platformId, "platform_logo"));
      return url ? square(url, px) : null;
    })().catch(() => null);
    iconCache.set(key, p);
  }
  return p;
}

async function square(url: string, px: number): Promise<string | null> {
  const img = await load(url);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) return null;
  const sw = 160;
  const sh = Math.max(8, Math.round((sw * h) / w));
  const probe = document.createElement("canvas");
  probe.width = sw;
  probe.height = sh;
  const pctx = probe.getContext("2d", { willReadFrequently: true });
  if (!pctx) return null;
  pctx.drawImage(img, 0, 0, sw, sh);
  const box = contentBox(pctx.getImageData(0, 0, sw, sh).data, sw, sh);
  if (!box) return null;
  const kx = w / sw;
  const ky = h / sh;
  const cx = Math.max(0, Math.floor(box.minX * kx));
  const cy = Math.max(0, Math.floor(box.minY * ky));
  const cw = Math.min(w - cx, Math.ceil((box.maxX - box.minX + 1) * kx));
  const ch = Math.min(h - cy, Math.ceil((box.maxY - box.minY + 1) * ky));
  const out = document.createElement("canvas");
  out.width = px;
  out.height = px;
  const ctx = out.getContext("2d");
  if (!ctx) return null;
  const scale = Math.min(px / cw, px / ch);
  const dw = cw * scale;
  const dh = ch * scale;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, cx, cy, cw, ch, (px - dw) / 2, (px - dh) / 2, dw, dh);
  const webp = out.toDataURL("image/webp", 0.88);
  return webp.startsWith("data:image/webp") ? webp : out.toDataURL("image/png");
}

/** Icône d'une console pour une case (composants) ; null tant qu'elle se prépare ou s'il n'y en a pas. */
export function useConsoleIcon(platformId: string | undefined, px = 160): string | null {
  const stamp = usePlatformArtStore((s) => (platformId ? s.rows.filter((r) => r.platformId === platformId).map((r) => r.addedAt).join("|") : ""));
  const [icon, setIcon] = useState<{ id: string; src: string | null } | null>(null);
  useEffect(() => {
    if (!platformId) return;
    let alive = true;
    void consoleIconThumb(platformId, px).then((src) => alive && setIcon({ id: platformId, src }));
    return () => { alive = false; };
  }, [platformId, stamp, px]);
  return icon && icon.id === platformId ? icon.src : null;
}

/** Logo rogné d'une console (composants) ; null tant qu'il se prépare ou s'il n'existe pas. */
export function useConsoleLogo(platformId: string | undefined, size: LogoSize = "large"): LogoThumb | null {
  const stamp = usePlatformArtStore((s) => (platformId ? s.rows.filter((r) => r.platformId === platformId).map((r) => r.addedAt).join("|") : ""));
  const [thumb, setThumb] = useState<{ id: string; thumb: LogoThumb | null } | null>(null);
  useEffect(() => {
    if (!platformId) return;
    let alive = true;
    void consoleLogoThumb(platformId, size).then((t) => alive && setThumb({ id: platformId, thumb: t }));
    return () => { alive = false; };
  }, [platformId, stamp, size]);
  return thumb && thumb.id === platformId ? thumb.thumb : null;
}
