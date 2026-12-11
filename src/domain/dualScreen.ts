/**
 * Disposition des deux écrans (Nintendo DS, 3DS), choisie par jeu avant le premier lancement.
 * Mêmes identifiants que `src-tauri/src/dual_screen.rs`, qui l'écrit dans melonDS ou Azahar.
 */

export type ScreenLayoutId = "stacked" | "side" | "large" | "single" | "two";

export interface ScreenLayoutOption {
  id: ScreenLayoutId;
  label: string;
  hint: string;
}

export const SCREEN_LAYOUTS: ScreenLayoutOption[] = [
  { id: "large", label: "Grand écran de jeu", hint: "L'écran tactile en petit à côté" },
  { id: "stacked", label: "L'un sur l'autre", hint: "Comme sur la console" },
  { id: "side", label: "Côte à côte", hint: "Les deux à la même taille" },
  { id: "single", label: "Écran du jeu seul", hint: "Sans l'écran tactile" },
  // PC avec un second moniteur seulement (`useDualProjects().monitors`) : deux fenêtres (`dual_screen.rs`)
  { id: "two", label: "Second écran", hint: "L'écran tactile sur l'autre moniteur" },
];

/** Choix mis en avant quand le jeu n'en a pas encore : le plus lisible sur une télé. */
export const DEFAULT_SCREEN_LAYOUT: ScreenLayoutId = "large";

/** Émulateurs dont iBox sait régler la disposition (profil de lancement). */
export function hasScreenChoice(profileId: string | undefined): boolean {
  return profileId === "melonds" || profileId === "azahar";
}

export function isScreenLayout(id: string | undefined): id is ScreenLayoutId {
  return SCREEN_LAYOUTS.some((l) => l.id === id);
}

/** Un rectangle en fractions du cadre 16:9 de l'aperçu. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const FRAME = 16 / 9;

/**
 * Place l'écran du jeu (`top`) et l'écran tactile (`bottom`, absent si seul) dans un cadre 16:9,
 * aux vraies proportions : 4:3 pour les deux écrans de la DS, 5:3 pour l'écran du haut de la 3DS.
 */
export function layoutRects(id: ScreenLayoutId, platformId: string): { top: Rect; bottom?: Rect } {
  const topRatio = platformId === "3ds" ? 5 / 3 : 4 / 3;
  const botRatio = 4 / 3;
  // tout est calculé en unités de hauteur du cadre (largeur = FRAME), puis ramené en fractions
  const box = (x: number, y: number, h: number, ratio: number): Rect => ({ x: x / FRAME, y, w: (h * ratio) / FRAME, h });
  switch (id) {
    case "stacked": {
      const h = 0.5;
      return { top: box((FRAME - h * topRatio) / 2, 0, h, topRatio), bottom: box((FRAME - h * botRatio) / 2, 0.5, h, botRatio) };
    }
    case "side": {
      const h = Math.min(1, FRAME / (topRatio + botRatio));
      const left = (FRAME - h * (topRatio + botRatio)) / 2;
      const y = (1 - h) / 2;
      return { top: box(left, y, h, topRatio), bottom: box(left + h * topRatio, y, h, botRatio) };
    }
    case "large": {
      // petit écran à 40 % de la hauteur du grand, au milieu à droite (Azahar : MiddleRight)
      const small = 0.4;
      const h = Math.min(1, FRAME / (topRatio + small * botRatio));
      const left = (FRAME - h * (topRatio + small * botRatio)) / 2;
      const y = (1 - h) / 2;
      return { top: box(left, y, h, topRatio), bottom: box(left + h * topRatio, y + (h - h * small) / 2, h * small, botRatio) };
    }
    case "single":
    case "two": {
      const h = Math.min(1, FRAME / topRatio);
      return { top: box((FRAME - h * topRatio) / 2, (1 - h) / 2, h, topRatio) };
    }
  }
}
