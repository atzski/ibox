import { useEffect, useRef } from "react";
import { useIsPresent } from "motion/react";
import { input } from "./InputController";

type BackResult = boolean | "quiet";

/**
 * Retour (B, Échap, bouton « précédent » de la souris) pour un composant. Le gestionnaire est
 * enregistré une seule fois tant que `enabled` reste vrai et lit toujours la dernière version de
 * `handler` : il garde sa place dans la pile. Réenregistré à chaque rendu (effet sans
 * dépendances, ou dépendant d'une fonction recréée), il passait au-dessus des fenêtres ouvertes
 * après lui : le Retour fermait la personnalisation de l'accueil au lieu de la fenêtre « Ajouter ».
 */
export function useBack(handler: () => BackResult, enabled = true): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => (enabled ? input.onBack(() => ref.current()) : undefined), [enabled]);
}

/** LB / RB (Q / E), même règle que `useBack`. */
export function useTab(handler: (delta: -1 | 1) => void | "quiet", enabled = true): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => (enabled ? input.onTab((d) => ref.current(d)) : undefined), [enabled]);
}

/**
 * Attributs d'une racine de navigation qui se retire par une animation de sortie
 * (`AnimatePresence`) : pendant la sortie elle n'est plus une racine et devient inerte. La manette
 * et le clavier reviennent aussitôt à l'écran dessous, et le focus à l'élément qui l'avait ouverte
 * (au lieu de rester dans une fenêtre qui s'efface, puis de repartir du haut de l'écran).
 */
export function useNavRoot(): { "data-nav-root"?: ""; inert?: true } {
  const present = useIsPresent();
  return present ? { "data-nav-root": "" } : { inert: true };
}
