import { create } from "zustand";
import type { Game } from "@/domain/types";
import { cellOf, type HomeLayout, type Tile } from "@/services/homeTiles";

/** Accueil en croix (thème PS3) : place choisie, gardée le temps de la session, et jeu montré en fond. */
export const useXmb = create<{
  cat: string;
  /** dossier ouvert dans la catégorie (une console, une collection…) */
  folder: string | null;
  /** ligne choisie dans chaque colonne (`columnKey`) */
  rows: Record<string, number>;
  /** jeu choisi : son illustration passe derrière la croix (`XmbBackdrop`) */
  game: Game | null;
}>(() => ({ cat: "home", folder: null, rows: {}, game: null }));

export const columnKey = (cat: string, folder: string | null): string => (folder ? `${cat}/${folder}` : cat);

/** Lignes dessinées autour de la ligne choisie : le reste d'une longue colonne n'existe pas (pure). */
export function xmbWindow(row: number, total: number, before = 5, after = 9): [number, number] {
  return [Math.max(0, row - before), Math.min(total, row + after + 1)];
}

/**
 * Place d'une ligne, en rangs sous la barre des catégories : la ligne choisie juste dessous, les
 * suivantes plus bas, les précédentes au-dessus de la barre (pure).
 */
export const xmbSlot = (index: number, row: number): number => (index >= row ? index - row : index - row - XMB_GAP);
/** hauteur de la barre des catégories, en rangs : sautée par les lignes qui passent au-dessus */
const XMB_GAP = 1.5;

/** Cases de la disposition de l'accueil, dans l'ordre de lecture de la grille (pure). */
export function xmbTiles(layout: HomeLayout): Tile[] {
  return layout.tiles
    // applications et raccourcis d'Android (`ShortcutTile`) : pas dans la croix
    .filter((t) => t.type !== "title" && t.type !== "spacer" && t.type !== "image" && t.type !== "app" && t.type !== "system")
    .sort((a, b) => cellOf(a).y - cellOf(b).y || cellOf(a).x - cellOf(b).x);
}

/** Une couleur de fond par mois (janvier en premier), en rouge, vert, bleu de 0 à 1. */
const MONTHS: [number, number, number][] = [
  [0.55, 0.58, 0.62], [0.72, 0.57, 0.12], [0.36, 0.56, 0.12], [0.74, 0.36, 0.5],
  [0.08, 0.45, 0.2], [0.47, 0.36, 0.66], [0.05, 0.5, 0.54], [0.06, 0.3, 0.66],
  [0.4, 0.14, 0.56], [0.72, 0.4, 0.06], [0.42, 0.26, 0.14], [0.66, 0.1, 0.12],
];

/** Couleur de la vague : celle du mois, plus profonde la nuit (pure). */
export function xmbColor(date: Date): [number, number, number] {
  const hour = date.getHours() + date.getMinutes() / 60;
  // 1 à 13 h, 0 à 1 h du matin
  const day = 0.5 + 0.5 * Math.cos(((hour - 13) / 24) * 2 * Math.PI);
  const k = 0.45 + 0.45 * day;
  const [r, g, b] = MONTHS[date.getMonth()];
  return [r * k, g * k, b * k];
}
