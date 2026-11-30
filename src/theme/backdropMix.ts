/**
 * Dosage entre le fond (illustration du jeu, image ou motif choisi) et ce qui est posé dessus
 * (voile crème, surfaces en verre des fiches). Un seul réglage, Paramètres › Apparence ›
 * « Visibilité des fonds » (`backdropVisibility`, de 0 à 1) : plus il est haut, plus l'image
 * ressort et plus le verre s'éclaircit. Aucun flou : seulement des opacités, calculées ici une
 * fois par changement de réglage (rien ne s'anime).
 */

/** Niveau par défaut : fond bien visible, verre encore très lisible. */
export const DEFAULT_BACKDROP = 0.7;

/** Paliers proposés dans les Paramètres (de « discrets » à « en grand »). */
export const BACKDROP_STEPS = [0.25, 0.5, 0.7, 1] as const;

export function backdropLevel(value: number | undefined | null): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_BACKDROP;
  return Math.min(1, Math.max(0, value));
}

/** Palier le plus proche (pour la touche choisie dans les Paramètres). */
export function nearestStep(value: number | undefined | null): number {
  const v = backdropLevel(value);
  return BACKDROP_STEPS.reduce((best, s) => (Math.abs(s - v) < Math.abs(best - v) ? s : best), BACKDROP_STEPS[0]);
}

/**
 * Où le fond est montré :
 * - `sheet` : illustration large sur la fiche d'un jeu (nette, le décor principal) ;
 * - `fixed` : image choisie par l'utilisateur, ou fond choisi pour l'accueil ;
 * - `ambient` : illustration du jeu survolé dans une bibliothèque (adoucie, en retrait) ;
 * - `cover` : simple halo coloré tiré de la jaquette, quand le jeu n'a pas d'illustration ;
 * - `pattern` : motif iBox de l'accueil.
 */
export type BackdropKind = "sheet" | "fixed" | "ambient" | "cover" | "pattern";

const RANGE: Record<BackdropKind, [number, number]> = {
  sheet: [0.4, 1],
  fixed: [0.45, 1],
  ambient: [0.2, 0.6],
  cover: [0.3, 0.6],
  pattern: [0.55, 1],
};

/** Opacité du calque d'image. La nuit, un peu moins : l'image ne doit pas éblouir. */
export function backdropOpacity(kind: BackdropKind, level: number, dark: boolean): number {
  const [lo, hi] = RANGE[kind];
  const v = lo + (hi - lo) * backdropLevel(level);
  return round(v * (dark ? 0.85 : 1));
}

/**
 * Opacité des surfaces en verre (panneaux et touches des fiches) : 0,82 quand les fonds sont
 * discrets, 0,56 quand ils sont en grand. Jamais en dessous : le texte reste lisible sans flou.
 */
export function glassAlpha(level: number): number {
  return round(0.9 - 0.34 * backdropLevel(level));
}

/** Verre « clair » (option de la fiche : zone des touches transparente) : nettement plus léger. */
export function clearGlassAlpha(level: number): number {
  return round(glassAlpha(level) * 0.42);
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}
