import { create } from "zustand";

/** Onglet de l'accueil : vos cases, ou toutes les consoles (LB / RB, icônes de la barre du haut). */
export type HomeTab = "home" | "consoles";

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

/** Accueil en icônes (thème Wii U) : le menu, ou la place ; gardé le temps de la session. */
export const usePadView = create<{ view: "menu" | "plaza"; set: (view: "menu" | "plaza") => void }>((set) => ({
  view: "menu",
  set: (view) => set({ view }),
}));

/** Événement de `window` : ouvrir l'accueil en mode personnalisation (depuis les Paramètres). */
export const CUSTOMIZE_HOME = "ibox:customize-home";

/**
 * Onglet Consoles : marque et console choisies, gardées le temps de la session. Quitter l'onglet
 * (une console ouverte, puis Retour) démonte le carrousel : il revient là où on l'avait laissé.
 */
export const useConsolesPlace = create<{
  /** Marque choisie, retenue par son nom (l'ordre change quand la bibliothèque finit de charger). */
  brand: string | null;
  /** Console choisie dans chaque marque. */
  picked: Record<string, number>;
  setBrand: (brand: string) => void;
  setPicked: (brand: string, index: number) => void;
}>((set) => ({
  brand: null,
  picked: {},
  setBrand: (brand) => set({ brand }),
  setPicked: (brand, index) => set((s) => (s.picked[brand] === index ? s : { picked: { ...s.picked, [brand]: index } })),
}));
