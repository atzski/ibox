/**
 * Moteur de l'outil de publication de la Communauté : dessin (feutre, crayon, gomme) et GIF
 * posés sur une capture, avec annuler et rétablir. Tout est en points de l'image finale ; le
 * rendu à l'écran et l'image publiée passent par la même fonction (ce qu'on voit est ce qui part).
 */

export type Tool = "marker" | "pencil" | "eraser" | "move";
export type Point = { x: number; y: number };
export type Stroke = { tool: "marker" | "pencil" | "eraser"; color: string; size: number; points: Point[] };
/** GIF posé : centre, largeur en points de l'image, et pose (image du GIF) gardée à la publication. */
/** `rotation` : en degrés, autour du centre du GIF. */
export type Sticker = { id: number; src: number; x: number; y: number; width: number; frame: number; rotation?: number };
export type Doc = { strokes: Stroke[]; stickers: Sticker[] };

export const EMPTY_DOC: Doc = { strokes: [], stickers: [] };

/** Largeur maximale de l'image publiée (la même réduction que les captures partagées telles quelles). */
export const MAX_WIDTH = 1600;
/** Épaisseurs proposées, en points d'une image de 1600 de large. */
export const SIZE_MIN = 2;
export const SIZE_MAX = 64;

/** Couleurs proposées d'un geste ; la pipette de couleur libre donne toutes les autres. */
export const PALETTE = [
  "#ffffff", "#1d2230", "#ff4d5e", "#ff9f1c", "#ffd23f", "#7bdc4b",
  "#18c7a8", "#3ba2ff", "#5b5ff0", "#b15cf0", "#ff6fb5", "#8a5a3c",
] as const;

/** Taille de l'image publiée : l'originale, réduite à 1600 points de large au plus. */
export function fitSize(width: number, height: number, max = MAX_WIDTH): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 1, height: 1 };
  if (width <= max) return { width: Math.round(width), height: Math.round(height) };
  return { width: max, height: Math.max(1, Math.round((height * max) / width)) };
}

/**
 * Historique : une pile d'états (immuables) et la position courante. Un changement continu
 * (curseur de taille, déplacement d'un GIF) passe une clé `merge` : tant qu'elle ne change pas,
 * il remplace la dernière étape au lieu d'en ajouter une.
 */
export type History = { past: Doc[]; index: number; mergeKey: string | null };

export const newHistory = (doc: Doc = EMPTY_DOC): History => ({ past: [doc], index: 0, mergeKey: null });
export const current = (h: History): Doc => h.past[h.index];
export const canUndo = (h: History) => h.index > 0;
export const canRedo = (h: History) => h.index < h.past.length - 1;

/** Étapes gardées : au-delà, les plus anciennes disparaissent. */
const MAX_STEPS = 120;

export function commit(h: History, doc: Doc, merge: string | null = null): History {
  if (merge !== null && merge === h.mergeKey && h.index > 0) {
    const past = h.past.slice(0, h.index + 1);
    past[h.index] = doc;
    return { past, index: h.index, mergeKey: merge };
  }
  const past = [...h.past.slice(0, h.index + 1), doc];
  const drop = Math.max(0, past.length - MAX_STEPS);
  return { past: past.slice(drop), index: past.length - 1 - drop, mergeKey: merge };
}
export const undo = (h: History): History => (canUndo(h) ? { ...h, index: h.index - 1, mergeKey: null } : h);
export const redo = (h: History): History => (canRedo(h) ? { ...h, index: h.index + 1, mergeKey: null } : h);

/** GIF sous le point (le plus haut d'abord), pour le saisir à la souris ou à la manette. */
export function stickerAt(doc: Doc, p: Point, sizes: Map<number, { width: number; height: number }>): Sticker | null {
  for (let i = doc.stickers.length - 1; i >= 0; i--) {
    const s = doc.stickers[i];
    const box = stickerBox(s, sizes.get(s.src));
    // point ramené dans le repère du GIF tourné
    const a = -((s.rotation ?? 0) * Math.PI) / 180;
    const dx = p.x - s.x, dy = p.y - s.y;
    const q = { x: s.x + dx * Math.cos(a) - dy * Math.sin(a), y: s.y + dx * Math.sin(a) + dy * Math.cos(a) };
    if (q.x >= box.x && q.x <= box.x + box.w && q.y >= box.y && q.y <= box.y + box.h) return s;
  }
  return null;
}

export function stickerBox(s: Sticker, natural?: { width: number; height: number }) {
  const ratio = natural && natural.width > 0 ? natural.height / natural.width : 1;
  const w = s.width;
  const h = w * ratio;
  return { x: s.x - w / 2, y: s.y - h / 2, w, h };
}

/** Lissage léger d'un tracé : un point trop proche du précédent est ignoré. */
export function addPoint(points: Point[], p: Point, min = 1.2): Point[] {
  const last = points[points.length - 1];
  if (last && Math.hypot(last.x - p.x, last.y - p.y) < min) return points;
  return [...points, p];
}

/** Images d'un GIF (ou d'une image fixe) déjà décodées, prêtes à dessiner. */
/** `delays` : durée de chaque image en millisecondes (GIF animé), pour l'animer dans l'éditeur. */
export type StickerSource = { frames: CanvasImageSource[]; width: number; height: number; delays?: number[] };

/** Image d'un GIF à montrer à l'instant `ms` (l'animation tourne en boucle). */
export function frameAt(src: StickerSource, ms: number): number {
  const n = src.frames.length;
  if (n < 2) return 0;
  const delays = src.frames.map((_, i) => Math.max(20, src.delays?.[i] ?? 80));
  const total = delays.reduce((a, b) => a + b, 0);
  let t = ((ms % total) + total) % total;
  for (let i = 0; i < n; i++) {
    if (t < delays[i]) return i;
    t -= delays[i];
  }
  return n - 1;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Motifs du crayon, par contexte de dessin puis par couleur. */
const grains = new WeakMap<object, Map<string, CanvasPattern | null>>();
/** Grain du crayon : la couleur posée en points irréguliers, comme une mine sur du papier. */
function pencilPattern(ctx: Ctx, color: string): CanvasPattern | string {
  let grain = grains.get(ctx);
  if (!grain) grains.set(ctx, (grain = new Map()));
  const key = color;
  if (!grain.has(key)) {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 24;
    const t = tile.getContext("2d");
    if (!t) return color;
    t.fillStyle = color;
    // pseudo-hasard fixe : le même grain à chaque rendu (pas de scintillement)
    let seed = 7;
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 24; x++) {
        seed = (seed * 16807) % 2147483647;
        const a = 0.35 + ((seed % 1000) / 1000) * 0.65;
        t.globalAlpha = a;
        t.fillRect(x, y, 1, 1);
      }
    }
    grain.set(key, ctx.createPattern(tile, "repeat"));
  }
  return grain.get(key) ?? color;
}

function strokePath(ctx: Ctx, s: Stroke) {
  const pts = s.points;
  if (!pts.length) return;
  const width = s.tool === "pencil" ? Math.max(1, s.size * 0.5) : s.size;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = width;
  if (s.tool === "eraser") {
    ctx.globalCompositeOperation = "destination-out";
    ctx.strokeStyle = "#000";
    ctx.fillStyle = "#000";
  } else if (s.tool === "pencil") {
    const style = pencilPattern(ctx, s.color);
    ctx.strokeStyle = style;
    ctx.fillStyle = style;
    ctx.globalAlpha = 0.92;
  } else {
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
  }
  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, width / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    // courbes passant par le milieu de chaque segment : un tracé souple, sans angles
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2;
      const my = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }
  ctx.restore();
}

/** Calque de dessin (traits et gomme) : séparé de la capture, la gomme n'efface que l'encre. */
export function drawStrokes(ctx: Ctx, strokes: Stroke[]) {
  for (const s of strokes) strokePath(ctx, s);
}

/**
 * Compose l'image : capture, GIF (à leur pose), puis le calque de dessin par-dessus.
 * `ink` : calque de dessin déjà rendu (même taille que l'image).
 */
export function compose(ctx: Ctx, size: { width: number; height: number }, base: CanvasImageSource, doc: Doc, sources: Map<number, StickerSource>, ink: CanvasImageSource,
  /** Pose montrée (éditeur : animation) ; sans elle, la pose choisie, celle de l'image publiée. */
  frameOf?: (s: Sticker, src: StickerSource) => number) {
  ctx.clearRect(0, 0, size.width, size.height);
  ctx.drawImage(base, 0, 0, size.width, size.height);
  for (const s of doc.stickers) {
    const src = sources.get(s.src);
    if (!src || !src.frames.length) continue;
    const frame = src.frames[Math.min(src.frames.length - 1, Math.max(0, frameOf ? frameOf(s, src) : s.frame))];
    const box = stickerBox(s, src);
    ctx.save();
    ctx.translate(s.x, s.y);
    if (s.rotation) ctx.rotate((s.rotation * Math.PI) / 180);
    ctx.drawImage(frame, -box.w / 2, -box.h / 2, box.w, box.h);
    ctx.restore();
  }
  ctx.drawImage(ink, 0, 0, size.width, size.height);
}
