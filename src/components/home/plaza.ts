import type { Game } from "@/domain/types";

/**
 * Calculs de la place (`PadPlaza`) : quels jeux, où, et qui se promène autour. Purs et testés.
 * Coordonnées en fractions de la place (0 à 1).
 */
export interface Spot { x: number; y: number }

/** Huit emplacements, en deux arcs autour du centre (où se tient le joueur). */
export const PLAZA_SPOTS: readonly Spot[] = [
  { x: 0.36, y: 0.2 }, { x: 0.62, y: 0.2 }, { x: 0.14, y: 0.27 }, { x: 0.84, y: 0.27 },
  { x: 0.23, y: 0.6 }, { x: 0.71, y: 0.6 }, { x: 0.08, y: 0.68 }, { x: 0.87, y: 0.66 },
];
/** Place du joueur. */
export const PLAZA_CENTER: Spot = { x: 0.47, y: 0.62 };

/** Brassage d'un entier (finition de murmur3) : deux nombres voisins donnent des résultats sans rapport. */
function mix(n: number): number {
  let h = n | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Jeux de la place : huit au plus, tirés au hasard dans la bibliothèque. Un même tirage (`draw`) donne
 * toujours les mêmes, même si la bibliothèque bouge entre-temps (partie finie, jeu ajouté).
 */
export function plazaGames(games: Game[], draw: number, max = PLAZA_SPOTS.length): Game[] {
  return games
    .map((g) => ({ g, rank: mix(hash(`${g.id}`) ^ mix(draw + 1)) }))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, max)
    .map((x) => x.g);
}

/** Places des amis (leurs pieds), autour du joueur, sans alignement : les premières sont les plus proches de lui. */
export const PLAZA_FRIEND_SPOTS: readonly Spot[] = [
  { x: 0.56, y: 0.58 }, { x: 0.385, y: 0.71 }, { x: 0.505, y: 0.79 }, { x: 0.415, y: 0.52 },
  { x: 0.61, y: 0.73 }, { x: 0.33, y: 0.6 }, { x: 0.445, y: 0.87 }, { x: 0.525, y: 0.45 },
  { x: 0.575, y: 0.87 }, { x: 0.345, y: 0.83 }, { x: 0.64, y: 0.55 }, { x: 0.655, y: 0.86 },
];

export interface Person {
  /** place d'arrivée */
  tx: number;
  ty: number;
  x: number;
  y: number;
  shirt: string;
  hair: string;
  skin: string;
  /** décalage de son balancement */
  phase: number;
  /** le joueur : plus grand, pantalon de couleur */
  known?: boolean;
  /** tirage stable (0 à 1) : quelle image du pack, s'il donne ses personnages */
  look: number;
  /** se balade : rayon autour de son coin (`Infinity` : toute la place) ; absent : reste où il est */
  roam?: number;
  hx?: number;
  hy?: number;
  /** secondes avant de repartir, et allure de promenade (fraction de la place par seconde) */
  rest?: number;
  pace?: number;
}

const SHIRTS = ["#d9473c", "#ef7d1a", "#e0b21c", "#4fae43", "#2d8fd0", "#7459c2", "#dd6f9f", "#5b676f"];
const HAIRS = ["#2c2320", "#5a3a23", "#94673a", "#c39a58", "#45413f"];
const SKINS = ["#f3cfae", "#dfa97e", "#b5784f", "#79492f"];

function random(seed: number): () => number {
  let s = seed || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
const hash = (t: string) => [...t].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 2147483646, 7);

/** Un personnage reconnaissable d'une fois sur l'autre (couleurs tirées de son nom). */
export function known(name: string, at: Spot, index = 0): Person {
  const r = random(hash(name) + 1);
  r();
  const pick = (l: string[]) => l[Math.floor(r() * l.length)];
  return { tx: at.x + index * 0.035, ty: at.y, x: at.x + index * 0.035, y: -0.2, shirt: pick(SHIRTS), hair: pick(HAIRS), skin: pick(SKINS), phase: r() * 6, known: true, look: r() };
}

/** Un endroit quelconque du sol. */
const anywhere = (r: () => number): Spot => ({ x: 0.03 + r() * 0.94, y: 0.42 + r() * 0.52 });

/** La foule : `each` passants sous chaque cube et `strollers` promeneurs, arrivés des bords. Toujours la même pour un même nombre de cubes. */
export function crowd(cubes: number, each: number, strollers = 0): Person[] {
  const r = random(9173);
  const pick = (l: string[]) => l[Math.floor(r() * l.length)];
  const groups = PLAZA_SPOTS.slice(0, cubes).flatMap((s, c) =>
    Array.from({ length: each }, (_, i) => {
      const a = r() * Math.PI * 2;
      const d = 0.35 + r() * 0.65;
      const tx = Math.min(0.98, Math.max(0.02, s.x + Math.cos(a) * d * 0.085));
      const ty = s.y + 0.185 + Math.sin(a) * d * 0.045;
      return {
        tx, ty, hx: tx, hy: ty, roam: 0.05, rest: r() * 14, pace: 0.012 + r() * 0.014,
        x: r() < 0.5 ? -0.05 : 1.05,
        y: 0.35 + r() * 0.6,
        shirt: pick(SHIRTS), hair: pick(HAIRS), skin: pick(SKINS), phase: r() * 6,
        // nombre d'or : les voisins d'un même cube ne tombent pas sur la même image
        look: ((c * each + i) * 0.618034) % 1,
      };
    }),
  );
  const walkers = Array.from({ length: strollers }, (_, i): Person => {
    const at = anywhere(r);
    return {
      tx: at.x, ty: at.y, hx: at.x, hy: at.y, roam: Infinity, rest: r() * 5, pace: 0.02 + r() * 0.025,
      x: r() < 0.5 ? -0.05 : 1.05, y: 0.4 + r() * 0.5,
      shirt: pick(SHIRTS), hair: pick(HAIRS), skin: pick(SKINS), phase: r() * 6,
      look: ((groups.length + i) * 0.618034) % 1,
    };
  });
  return [...groups, ...walkers];
}

/** Avance une personne vers sa place ; `true` tant qu'elle marche. `dt` en secondes (borné : retour de veille). */
export function walk(p: Person, dt: number): boolean {
  const dx = p.tx - p.x;
  const dy = p.ty - p.y;
  const left = Math.hypot(dx, dy);
  if (left < 0.002) {
    p.x = p.tx;
    p.y = p.ty;
    return false;
  }
  const step = Math.min(left, (0.05 + left * 1.6) * Math.min(dt, 0.1));
  p.x += (dx / left) * step;
  p.y += (dy / left) * step;
  return true;
}

/**
 * Promenade, une fois arrivé : il attend, choisit un endroit (dans son coin, ou n'importe où), y va
 * tranquillement, et recommence. `dt` en secondes (borné : retour de veille).
 */
export function stroll(p: Person, dt: number, r: () => number = Math.random): void {
  if (!p.roam) return;
  const step = Math.min(dt, 0.1);
  const dx = p.tx - p.x;
  const dy = p.ty - p.y;
  const left = Math.hypot(dx, dy);
  if (left > 1e-6) {
    const go = Math.min(left, (p.pace ?? 0.02) * step);
    p.x += (dx / left) * go;
    p.y += (dy / left) * go;
    return;
  }
  p.rest = (p.rest ?? 0) - step;
  if (p.rest > 0) return;
  const far = p.roam === Infinity;
  p.rest = far ? 1 + r() * 5 : 4 + r() * 14;
  const at = anywhere(r);
  const a = r() * Math.PI * 2;
  const d = far ? 0 : r() * p.roam;
  p.tx = far ? at.x : Math.min(0.98, Math.max(0.02, (p.hx ?? p.x) + Math.cos(a) * d));
  p.ty = far ? at.y : Math.min(0.95, (p.hy ?? p.y) + Math.sin(a) * d * 0.6);
}

/** Place de chaque ami : chacun garde la sienne tant qu'il est là, un nouveau prend la première libre. */
export function keepSpots(before: ReadonlyMap<string, number>, ids: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const id of ids) if (before.has(id)) out.set(id, before.get(id)!);
  const taken = new Set(out.values());
  let free = 0;
  for (const id of ids) {
    if (out.has(id)) continue;
    while (taken.has(free)) free++;
    taken.add(free);
    out.set(id, free);
  }
  return out;
}
