/**
 * « Ajouter un jeu » (bibliothèque) : ce qu'iBox fait d'un fichier choisi par l'utilisateur, d'après
 * l'examen du natif (`game_probe`). Fonctions pures : la fenêtre (`AddGameModal`) ne fait qu'afficher.
 */
import type { GameProbe } from "@/services/nativeLibrary";

/**
 * - `add` : console sûre, le jeu s'ajoute sans question ;
 * - `ask` : format commun à plusieurs consoles, iBox demande ;
 * - `pc` : programme, ajouté comme jeu PC (son titre se confirme) ;
 * - `refresh` : le fichier est dans un dossier déjà suivi, c'est ce dossier qu'on actualise ;
 * - `known` : déjà dans la collection ;
 * - `unknown` : pas un jeu qu'iBox sait lire.
 */
export type AddPlan = "add" | "ask" | "pc" | "refresh" | "known" | "unknown";

export function planFor(probe: GameProbe): AddPlan {
  switch (probe.kind) {
    case "game":
      return probe.sure && probe.platformId ? "add" : "ask";
    case "pc":
      return "pc";
    case "included":
      return probe.folderId === null ? "unknown" : "refresh";
    case "known":
      return probe.gameId === null ? "unknown" : "known";
    default:
      return "unknown";
  }
}

/**
 * Console présélectionnée quand iBox demande : celle de la page d'où l'on vient si le format lui
 * convient (on ajoute un jeu depuis la page PlayStation 2 : c'est sans doute un jeu PS2), sinon la
 * plus probable d'après le fichier.
 */
export function preselect(probe: GameProbe, pagePlatformId?: string): string | null {
  if (pagePlatformId && probe.candidates.includes(pagePlatformId)) return pagePlatformId;
  return probe.platformId && probe.candidates.includes(probe.platformId) ? probe.platformId : null;
}

/** Consoles à mettre en avant dans le choix : la présélection d'abord, puis la plus probable. */
export function suggestions(probe: GameProbe, pagePlatformId?: string): string[] {
  const first = preselect(probe, pagePlatformId);
  return [...new Set([first, probe.platformId].filter((id): id is string => !!id && probe.candidates.includes(id)))];
}
