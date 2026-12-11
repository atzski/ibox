import { create } from "zustand";
import { CONSOLE_PLACES, type ConsolePlace } from "@/components/second/model";

/**
 * Navigation de l'interface console (docs/ANDROID-INTERFACE.md §2.2) : une pile propre, à côté de
 * celle du bureau (`app/navigation.ts`), qui reste sur l'accueil et n'est jamais affichée ici.
 * Quatre lieux ; la fiche d'un jeu appartient au lieu « Jeux ».
 */
export type ConsoleRoute =
  | { name: "home" }
  | { name: "library"; platformId?: string }
  | { name: "game"; gameId: string }
  | { name: "search" }
  | { name: "settings"; group?: string };

export const placeOf = (r: ConsoleRoute): ConsolePlace => (r.name === "game" ? "library" : r.name);

/** Clé stable d'un écran (mémoire du focus, transitions). */
export const consoleRouteKey = (r: ConsoleRoute): string =>
  r.name === "library" ? `library:${r.platformId ?? ""}` : r.name === "game" ? `game:${r.gameId}` : r.name === "settings" ? `settings:${r.group ?? ""}` : r.name;

interface ConsoleNavState {
  stack: ConsoleRoute[];
  /** +1 en avançant, -1 en reculant : oriente les transitions. */
  direction: 1 | -1;
  /** Ouvre un écran par-dessus le courant. */
  go: (route: ConsoleRoute) => void;
  /** Revient à l'écran précédent ; faux à la racine d'un lieu. */
  back: () => boolean;
  /** Change de lieu : la pile repart de sa racine. */
  place: (place: ConsolePlace) => void;
}

/** Élément visé mémorisé par écran (`data-focus-id`), rendu au retour. */
const focusMemory = new Map<string, string>();

function remember(route: ConsoleRoute | undefined): void {
  if (!route || typeof document === "undefined") return;
  const id = (document.activeElement as HTMLElement | null)?.dataset?.focusId;
  if (id) focusMemory.set(consoleRouteKey(route), id);
}

export const rememberedConsoleFocus = (route: ConsoleRoute): string | undefined => focusMemory.get(consoleRouteKey(route));

const rootOf = (place: ConsolePlace): ConsoleRoute => ({ name: place });

export const useConsoleNav = create<ConsoleNavState>((set, get) => ({
  stack: [{ name: "home" }],
  direction: 1,
  go: (route) => {
    const { stack } = get();
    const top = stack[stack.length - 1];
    if (top && consoleRouteKey(top) === consoleRouteKey(route)) return;
    remember(top);
    set({ stack: [...stack, route], direction: 1 });
  },
  back: () => {
    const { stack } = get();
    if (stack.length <= 1) return false;
    remember(stack[stack.length - 1]);
    set({ stack: stack.slice(0, -1), direction: -1 });
    return true;
  },
  place: (place) => {
    const { stack } = get();
    const top = stack[stack.length - 1];
    if (stack.length === 1 && top.name === place) return;
    remember(top);
    const from = placeOf(top);
    set({ stack: [rootOf(place)], direction: CONSOLE_PLACES.indexOf(place) < CONSOLE_PLACES.indexOf(from) ? -1 : 1 });
  },
}));

export const useConsoleRoute = (): ConsoleRoute => useConsoleNav((s) => s.stack[s.stack.length - 1]);

/** Lieu suivant ou précédent (L1 / R1 hors des écrans qui s'en servent eux-mêmes). */
export function nextPlace(from: ConsolePlace, delta: -1 | 1): ConsolePlace {
  const n = CONSOLE_PLACES.length;
  return CONSOLE_PLACES[(CONSOLE_PLACES.indexOf(from) + delta + n) % n];
}
