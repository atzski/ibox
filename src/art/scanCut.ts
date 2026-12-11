/**
 * Découpe guidée par l'image des scans de boîtiers (LaunchBox « Box - Full », GameTDB coverfull…).
 * Module pur, sans DOM : il travaille sur des pixels RGBA (`ImageData` ou tableau synthétique).
 *
 *  1. `trimMargins` : retire les bandes uniformes très claires ou très sombres des bords (marges de
 *     numérisation, fond perdu), colonne par colonne et ligne par ligne.
 *  2. `findSpine` : dans un scan complet (dos | tranche | face), cherche les deux bords verticaux de la
 *     tranche autour de la position attendue, là où une rupture nette court sur presque toute la
 *     hauteur. Pas de rupture assez nette : la découpe attendue (proportions du boîtier) est gardée.
 */

export interface Pixels {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

/** Zone utile en fractions de l'image : [x0, x1] × [y0, y1]. */
export interface Crop {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export const FULL_CROP: Crop = { x0: 0, x1: 1, y0: 0, y1: 1 };

/** Part maximale retirée de chaque bord : au-delà, ce n'est plus une marge mais l'illustration. */
export const MAX_MARGIN = 0.08;

const lum = (d: ArrayLike<number>, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

/** Moyenne et écart-type de la luminance d'une colonne (`x`) ou d'une ligne (`y`) entre deux bornes. */
function lineStats(p: Pixels, axis: "x" | "y", at: number, from: number, to: number): { mean: number; std: number } {
  let sum = 0;
  let sq = 0;
  let n = 0;
  for (let k = from; k < to; k++) {
    const i = axis === "x" ? (k * p.width + at) * 4 : (at * p.width + k) * 4;
    const l = lum(p.data, i);
    sum += l;
    sq += l * l;
    n++;
  }
  const mean = n ? sum / n : 0;
  return { mean, std: n ? Math.sqrt(Math.max(0, sq / n - mean * mean)) : 0 };
}

/** Une marge : bande presque uniforme, et blanche ou noire (le papier ou le fond du scanner). */
function isMargin(s: { mean: number; std: number }): boolean {
  return s.std < 6 && (s.mean > 232 || s.mean < 24);
}

/** Bandes uniformes claires ou sombres retirées des quatre bords (au plus `MAX_MARGIN` chacun). */
export function trimMargins(p: Pixels): Crop {
  const { width: w, height: h } = p;
  if (w < 8 || h < 8) return { ...FULL_CROP };
  const maxX = Math.floor(w * MAX_MARGIN);
  const maxY = Math.floor(h * MAX_MARGIN);
  let x0 = 0;
  let x1 = w;
  let y0 = 0;
  let y1 = h;
  // les coins (où deux marges de couleurs différentes se croisent) ne comptent pas
  while (y0 < maxY && isMargin(lineStats(p, "y", y0, maxX, w - maxX))) y0++;
  while (h - y1 < maxY && isMargin(lineStats(p, "y", y1 - 1, maxX, w - maxX))) y1--;
  while (x0 < maxX && isMargin(lineStats(p, "x", x0, Math.max(y0, maxY), Math.min(y1, h - maxY)))) x0++;
  while (w - x1 < maxX && isMargin(lineStats(p, "x", x1 - 1, Math.max(y0, maxY), Math.min(y1, h - maxY)))) x1--;
  return { x0: x0 / w, x1: x1 / w, y0: y0 / h, y1: y1 / h };
}

/**
 * Part de la hauteur (entre y0 et y1) où la colonne x et la x + 2 diffèrent nettement : une vraie
 * limite de tranche court sur presque toute la hauteur, un détail de l'illustration non.
 */
export function edgeProfile(p: Pixels, crop: Crop = FULL_CROP, threshold = 22): Float32Array {
  const { width: w, height: h, data } = p;
  const ya = Math.floor(crop.y0 * h);
  const yb = Math.ceil(crop.y1 * h);
  const rows = Math.max(1, yb - ya);
  const out = new Float32Array(w);
  // colonnes x et x + 2 : sur une image réduite, un bord net s'étale sur deux colonnes
  for (let x = 0; x < w - 2; x++) {
    let hits = 0;
    for (let y = ya; y < yb; y++) {
      const i = (y * w + x) * 4;
      const j = i + 8;
      const diff = Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]);
      if (diff > threshold * 3 * 0.6) hits++;
    }
    out[x] = hits / rows;
  }
  return out;
}

/** Découpe d'un scan complet, en fractions de l'image entière. */
export interface SpineCut {
  backEnd: number;
  frontStart: number;
  /** Les deux bords ont été trouvés dans l'image (sinon : découpe attendue, éventuellement recalée). */
  detected: boolean;
}

/**
 * Ruptures franches d'une fenêtre : maxima locaux assez hauts (presque toute la hauteur) et bien
 * au-dessus du niveau ordinaire de la fenêtre (le grain de l'illustration).
 */
function peaksIn(profile: Float32Array, from: number, to: number): number[] {
  const a = Math.max(1, Math.floor(from));
  const b = Math.min(profile.length - 2, Math.ceil(to));
  if (b - a < 3) return [];
  const values: number[] = [];
  for (let x = a; x <= b; x++) values.push(profile[x]);
  values.sort((u, v) => u - v);
  const median = values[Math.floor(values.length / 2)];
  const out: number[] = [];
  for (let x = a; x <= b; x++) {
    const v = profile[x];
    if (v >= 0.45 && v - median >= 0.3 && v >= profile[x - 1] && v > profile[x + 1]) out.push(x);
  }
  return out;
}

/**
 * Bords de la tranche d'un scan complet. `expected` : découpe d'après les proportions du boîtier
 * (`fullScanSplit`), en fractions de la zone utile `crop` (marges retirées).
 */
export function findSpine(p: Pixels, expected: { backEnd: number; frontStart: number }, crop: Crop = FULL_CROP): SpineCut {
  const w = p.width;
  const cx0 = crop.x0 * w;
  const cw = (crop.x1 - crop.x0) * w;
  const toImage = (f: number) => (crop.x0 + f * (crop.x1 - crop.x0));
  const fallback: SpineCut = { backEnd: toImage(expected.backEnd), frontStart: toImage(expected.frontStart), detected: false };
  if (cw < 40) return fallback;
  const profile = edgeProfile(p, crop);
  const spineW = (expected.frontStart - expected.backEnd) * cw;
  const expL = cx0 + expected.backEnd * cw;
  const expR = cx0 + expected.frontStart * cw;
  // fenêtre de recherche : la tranche peut être décentrée ou plus large que prévu
  const reach = spineW * 0.9 + cw * 0.03;
  const peaks = peaksIn(profile, expL - reach, expR + reach);
  const ok = (l: number, r: number) => {
    const width = r - l;
    // une tranche réelle reste proche de l'épaisseur du boîtier (scans un peu plus larges compris)
    return width > Math.max(2, spineW * 0.5) && width < spineW * 1.6 + cw * 0.005;
  };
  // la rupture est juste après la colonne x ; la paire la plus nette et la plus proche de l'attendu
  let best: { l: number; r: number; score: number } | null = null;
  for (const l of peaks)
    for (const r of peaks) {
      if (r <= l || !ok(l, r)) continue;
      const score = profile[l] + profile[r] - ((Math.abs(l + 1 - expL) + Math.abs(r + 1 - expR)) / cw) * 6;
      if (!best || score > best.score) best = { l, r, score };
    }
  if (best) return { backEnd: (best.l + 1) / w, frontStart: (best.r + 1) / w, detected: true };
  // un seul bord franc près de l'attendu : la tranche garde sa largeur attendue, recalée sur ce bord
  let single: { at: number; edge: "l" | "r"; dist: number } | null = null;
  for (const x of peaks) {
    const dl = Math.abs(x + 1 - expL);
    const dr = Math.abs(x + 1 - expR);
    const edge = dl <= dr ? "l" : "r";
    const dist = Math.min(dl, dr);
    if (dist <= spineW * 0.6 + cw * 0.01 && (!single || dist < single.dist)) single = { at: x + 1, edge, dist };
  }
  if (single) {
    const l = single.edge === "l" ? single.at : single.at - spineW;
    return { backEnd: l / w, frontStart: (l + spineW) / w, detected: false };
  }
  return fallback;
}

/**
 * Proportions de la tranche (largeur / hauteur) : couchée (plus large que haute), elle est tournée
 * d'un quart de tour pour se lire de haut en bas, comme sur un vrai boîtier.
 */
export function spineNeedsRotation(width: number, height: number): boolean {
  return width > height * 1.2;
}
