/**
 * Fond des cases de l'onglet Consoles (docs/ANDROID.md §46.8), choisi au crayon comme
 * l'accueil se personnalise : automatique (blanc derrière un logo foncé, teinté derrière un logo
 * clair), verre, couleur de la console, sombre ou clair. Sur un fond sombre ou coloré, un logo
 * foncé passe en silhouette blanche ; sur un fond clair, un logo clair en silhouette foncée.
 */
export type ConsoleTileLook = "auto" | "glass" | "color" | "dark" | "light";

export const TILE_LOOKS: { id: ConsoleTileLook; label: string }[] = [
  { id: "auto", label: "Automatique" },
  { id: "glass", label: "Verre" },
  { id: "color", label: "Couleur" },
  { id: "dark", label: "Sombre" },
  { id: "light", label: "Clair" },
];

export const isTileLook = (v: unknown): v is ConsoleTileLook => TILE_LOOKS.some((l) => l.id === v);

/** Fond suivant ou précédent (gauche / droite dans le choix). */
export function stepLook(look: ConsoleTileLook, delta: 1 | -1): ConsoleTileLook {
  const i = TILE_LOOKS.findIndex((l) => l.id === look);
  return TILE_LOOKS[Math.max(0, Math.min(TILE_LOOKS.length - 1, i + delta))].id;
}

/** Crayon de la barre du haut sur l'onglet Consoles (un écran) : ouvre le choix du fond des cases. */
export const CUSTOMIZE_CONSOLES = "ibox:customize-consoles";
