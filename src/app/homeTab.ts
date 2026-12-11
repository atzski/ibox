import { create } from "zustand";
import { playHomeTabSound } from "@/services/themePack";

/** Onglet de l'accueil : vos cases, toutes les consoles, iBox Community ou les Succès (LB / RB, icônes de la barre du haut). */
export type HomeTab = "home" | "consoles" | "community" | "achievements";

/** Ordre des onglets, de gauche à droite (pastille de la barre du haut, LB / RB, sens du glissement). */
export const HOME_TABS: readonly HomeTab[] = ["home", "consoles", "community", "achievements"];

export const useHomeTab = create<{
  tab: HomeTab;
  set: (tab: HomeTab) => void;
  /** l'accueil est en personnalisation (le crayon de la barre du haut s'efface) */
  customizing: boolean;
  /** la personnalisation est possible (collections chargées) */
  canCustomize: boolean;
}>((set) => ({
  tab: "home",
  set: (tab) => set({ tab }),
  customizing: false,
  canCustomize: false,
}));

/**
 * B sur Consoles, Community ou Succès (plus rien à fermer) : l'onglet Accueil, comme le premier
 * onglet d'une console (docs/design/touches-manette.md §3). Vrai si l'onglet a changé.
 */
export function backToHomeTab(): boolean {
  const { tab, customizing, set } = useHomeTab.getState();
  if (tab === "home" || customizing) return false;
  playHomeTabSound("home");
  set("home");
  return true;
}

/** Accueil en icônes (thème Wii U) : le menu, ou la place ; gardé le temps de la session. */
export const usePadView = create<{ view: "menu" | "plaza"; set: (view: "menu" | "plaza") => void }>((set) => ({
  view: "menu",
  set: (view) => set({ view }),
}));

/** Événement de `window` : ouvrir l'accueil en mode personnalisation (depuis les Paramètres). */
export const CUSTOMIZE_HOME = "ibox:customize-home";
