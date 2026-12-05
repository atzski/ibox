import type { Game } from "@/domain/types";

/**
 * Touche pressée dans le champ : Entrée ouvre le meilleur résultat ; Échap ferme la recherche
 * dès le premier appui (avant, il ne faisait que quitter le champ, et il en fallait un second).
 */
export function fieldKeyAction(key: string, hasResult: boolean): "open" | "close" | null {
  if (key === "Escape") return "close";
  if (key === "Enter" && hasResult) return "open";
  return null;
}

/** Recherche par fiche : genre, studio, éditeur, année. */
export const gameFacts = (g: Game): string[] =>
  [g.genre, g.developer, g.publisher, g.year ? String(g.year) : undefined].filter((v): v is string => !!v);
