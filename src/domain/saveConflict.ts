import type { SyncChoice, SyncOffer } from "@/services/extras";

/**
 * Écran de conflit de sauvegarde (docs/SAUVEGARDES.md §5) : quels choix montrer, lequel a le
 * focus, et quelle colonne marquer « la plus récente ».
 */
export interface ConflictView {
  /** Choix complet (les deux ont changé, ou horloge suspecte). */
  conflict: boolean;
  /** Choix proposés ; aucun quand iBox ne sait pas où ranger la copie ici (seul « Jouer »). */
  choices: SyncChoice[];
  /** Bouton qui a le focus à l'ouverture (manette) : le choix qui ne perd rien. */
  focus: SyncChoice | "play";
  /** Colonne la plus récente d'après les dates ; aucune si les horloges ne s'accordent pas. */
  newest: "local" | "remote" | null;
}

export function conflictView(offer: SyncOffer): ConflictView {
  const conflict = offer.kind === "conflict" || offer.clockAhead;
  const localDate = offer.local?.modified ?? null;
  const newest = offer.clockAhead ? null : !localDate || Date.parse(offer.remote.date) >= Date.parse(localDate) ? "remote" : "local";
  if (!offer.remote.ready) return { conflict, choices: [], focus: "play", newest };
  // conflit : « Garder les deux » ne remplace rien et garde l'autre copie dans l'historique
  if (conflict) return { conflict, choices: ["keep", "take", "both"], focus: "both", newest };
  return { conflict, choices: ["keep", "take"], focus: "take", newest };
}
