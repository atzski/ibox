import { create } from "zustand";

/**
 * Saisie de la recherche de l'interface console, partagée entre l'écran du haut (lot 4 : champ,
 * résultats, clavier dessiné sans second écran) et le clavier tactile de l'écran du bas (lot 3 :
 * commande `key` relayée par `services/secondScreen.ts`). docs/ANDROID-INTERFACE.md §4.2.
 */
interface ConsoleSearchState {
  query: string;
  /** Appelé par Entrée (clavier du bas, ou clavier dessiné) : l'écran de recherche ouvre le meilleur résultat. */
  submitted: number;
  setQuery: (query: string) => void;
  /** Une touche du clavier : lettre, espace, `backspace` ou `enter`. */
  key: (key: string) => void;
}

export const useConsoleSearch = create<ConsoleSearchState>((set, get) => ({
  query: "",
  submitted: 0,
  setQuery: (query) => set({ query }),
  key: (key) => {
    const { query } = get();
    if (key === "backspace") set({ query: query.slice(0, -1) });
    else if (key === "enter") set({ submitted: get().submitted + 1 });
    else if (key === "space") set({ query: query + " " });
    else if (key.length === 1) set({ query: query + key });
  },
}));
