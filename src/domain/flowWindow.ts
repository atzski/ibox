/*
 * Géométrie du carrousel 3D (étagère, vitrine de l'accueil, étagère d'une collection) : place
 * des boîtiers et nombre de boîtiers à monter de chaque côté selon le format de la vue.
 *
 * La caméra garde un champ vertical fixe (un boîtier rangé occupe toujours la même part de la
 * hauteur) : sur un écran plus large que haut (21:9, 32:9), elle voit donc plus loin sur les
 * côtés, et il faut plus de boîtiers pour remplir la rangée jusqu'aux bords.
 */

export type Pose = { x: number; y: number; z: number; ry: number };

const DEG = Math.PI / 180;

/** Distance de la caméra, en largeurs de boîtier (perspective du carrousel). */
export const PERSPECTIVE = 7.5;
/** Boîtiers montés de chaque côté au minimum (format 16:9 et plus étroit). */
export const MIN_WINDOW = 10;
/** Plafond : au-delà, le bout de la rangée s'efface dans le fondu des bords. */
export const MAX_WINDOW = 18;

/** Place d'un boîtier selon son écart à la sélection (bw, bd : largeur et épaisseur de référence). */
export function slotPose(d: number, bw: number, bd: number, tight = false): Pose {
  if (d === 0) return { x: 0, y: 0, z: bw * 1.05, ry: 22 * DEG };
  const ad = Math.abs(d);
  const sg = Math.sign(d);
  // vitrine de l'accueil (`tight`) : voisins collés au boîtier du milieu, rangée plus serrée
  if (tight) return { x: sg * (bw * 0.94 + (ad - 1) * (bw * 0.16 + bd * 0.75)), y: 0, z: -bw * 0.55 - ad * bw * 0.025, ry: -sg * 62 * DEG };
  return { x: sg * (bw * 1.22 + (ad - 1) * (bw * 0.22 + bd * 0.9)), y: 0, z: -bw * 0.7 - ad * bw * 0.025, ry: -sg * 60 * DEG };
}

/** Taille utile d'un boîtier pour sa place dans la rangée. */
export type CaseSize = { width: number; depth: number };

/**
 * Places d'une rangée de boîtiers de tailles différentes (recherche, collection, vitrine) : chaque
 * écart tient compte des deux boîtiers voisins (largeur vue de biais, épaisseur), au lieu d'espacer
 * toute la rangée sur le plus gros boîtier (une boîte de N64 écartait tous les boîtiers de DVD).
 * Rangée d'une seule taille : exactement `slotPose`. `offsets` : écart de chaque boîtier à la
 * sélection, dans l'ordre de `sizes` (positions absentes : `null`).
 */
export function rowPoses(sizes: CaseSize[], offsets: (number | null)[], bw: number, bd: number, tight = false): (Pose | null)[] {
  const out: (Pose | null)[] = offsets.map(() => null);
  const at = offsets.indexOf(0);
  if (at < 0) return offsets.map((d) => (d === null ? null : slotPose(d, bw, bd, tight)));
  const first = tight ? 0.94 : 1.22;
  const gap = tight ? 0.16 : 0.22;
  const thick = tight ? 0.75 : 0.9;
  const extra = (w: number) => 0.25 * (w - bw);
  out[at] = slotPose(0, bw, bd, tight);
  // de proche en proche, de chaque côté de la sélection (indices voisins dans `sizes`, la rangée
  // pouvant boucler : on suit l'ordre des écarts)
  const byOffset = new Map<number, number>();
  offsets.forEach((d, i) => { if (d !== null) byOffset.set(d, i); });
  for (const sg of [1, -1]) {
    let x = 0;
    let prev = at;
    for (let ad = 1; byOffset.has(sg * ad); ad++) {
      const i = byOffset.get(sg * ad)!;
      const a = sizes[prev], b = sizes[i];
      x += ad === 1
        ? bw * first + 0.46 * (a.width - bw) + extra(b.width)
        : bw * gap + thick * 0.5 * (a.depth + b.depth) + extra(a.width) + extra(b.width);
      const base = slotPose(sg * ad, bw, bd, tight);
      out[i] = { ...base, x: sg * x };
      prev = i;
    }
  }
  return out;
}

/**
 * Boîtier de référence d'une rangée mêlée : la taille la plus courante pour l'espacement et la
 * distance de la caméra, la plus grande hauteur pour le cadrage (aucun boîtier ne dépasse).
 */
export function rowReference<T extends { width: number; height: number; depth: number }>(specs: T[]): T {
  const count = new Map<string, { spec: T; n: number }>();
  let height = 0;
  for (const s of specs) {
    const key = `${s.width}:${s.depth}`;
    const c = count.get(key);
    if (c) c.n++;
    else count.set(key, { spec: s, n: 1 });
    height = Math.max(height, s.height);
  }
  let best: { spec: T; n: number } | null = null;
  for (const c of count.values()) if (!best || c.n > best.n || (c.n === best.n && c.spec.width > best.spec.width)) best = c;
  return best ? { ...best.spec, height } : specs[0];
}

/** Champ vertical (degrés) pour qu'un boîtier de hauteur `bh` occupe `share` de la hauteur, vu de `dist`. */
export function flowFov(bh: number, dist: number, share: number): number {
  return (2 * Math.atan(bh / (share * 2 * dist))) / DEG;
}

export interface WindowInput {
  /** Largeur / hauteur de la vue. */
  aspect: number;
  /** Largeur, hauteur et épaisseur du boîtier de référence. */
  bw: number;
  bh: number;
  bd: number;
  /** Part de la hauteur occupée par un boîtier rangé. */
  share: number;
  tight?: boolean;
}

/**
 * Écart à la sélection du boîtier qui atteint le bord de la vue (vers la droite ; la rangée est
 * symétrique). Les boîtiers se recouvrent comme des livres : chacun cache l'arrière du suivant, et
 * la rangée paraît pleine jusqu'au bord dès qu'un boîtier y touche. Les coins du boîtier tourné
 * sont projetés ; une petite marge couvre la parallaxe du pointeur.
 */
export function edgeSlot({ aspect, bw, bh, bd, share, tight = false }: WindowInput, limit = 64): number {
  const dist = PERSPECTIVE * bw;
  const halfTan = (bh / (share * 2 * dist)) * aspect;
  const slack = bw * 0.1;
  for (let d = 1; d <= limit; d++) {
    const p = slotPose(d, bw, bd, tight);
    const c = Math.cos(p.ry), s = Math.sin(p.ry);
    let farthest = -Infinity;
    for (const lx of [-bw / 2, bw / 2]) {
      for (const lz of [-bd / 2, bd / 2]) {
        const x = p.x + lx * c + lz * s;
        const z = p.z - lx * s + lz * c;
        farthest = Math.max(farthest, (x - slack) / (dist - z));
      }
    }
    if (farthest >= halfTan) return d;
  }
  return limit;
}

/**
 * Portée de la rangée de `span` boîtiers de chaque côté, en fraction de la demi-largeur de la vue
 * (1 : elle atteint le bord). Au-delà du plafond, sur une vue très large (case « Toute la largeur »
 * en 21:9), le fondu des bords se pose là où la rangée s'arrête au lieu de laisser du vide.
 */
export function rowReach({ aspect, bw, bh, bd, share, tight = false }: WindowInput, span: number): number {
  if (!(aspect > 0) || !(bw > 0) || !(bh > 0)) return 1;
  const dist = PERSPECTIVE * bw;
  const halfTan = (bh / (share * 2 * dist)) * aspect;
  const p = slotPose(span, bw, bd, tight);
  const c = Math.cos(p.ry), s = Math.sin(p.ry);
  let farthest = -Infinity;
  for (const lx of [-bw / 2, bw / 2]) {
    for (const lz of [-bd / 2, bd / 2]) farthest = Math.max(farthest, (p.x + lx * c + lz * s) / (dist - (p.z - lx * s + lz * c)));
  }
  return Math.max(0.2, Math.min(1, farthest / halfTan));
}

/**
 * Boîtiers à monter de chaque côté de la sélection : la rangée remplit la vue jusqu'aux bords.
 * Jamais moins qu'avant (le 16:9 touche le bord au dixième boîtier), jamais plus que le plafond.
 */
export function flowWindow(input: WindowInput): number {
  if (!(input.aspect > 0) || !(input.bw > 0) || !(input.bh > 0)) return MIN_WINDOW;
  return Math.max(MIN_WINDOW, Math.min(MAX_WINDOW, edgeSlot(input)));
}
