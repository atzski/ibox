import { create } from "zustand";
import type { SettingsCategoryId, SettingsTabId } from "@/screens/settings/categories";
import { mainFocus, placeOf, type FocusPlace } from "@/input/focusMemory";

/**
 * Navigation applicative sous forme de pile d'écrans.
 * Un routeur URL n'apporte rien dans une application desktop pilotée à la
 * manette : une pile explicite rend le « Retour » (B / Échap) trivial et
 * permet des transitions orientées (avancer → droite, reculer → gauche).
 */
export type Route =
  | { name: "home" }
  | { name: "platforms"; focusId?: string }
  /** Fiche iBox Platforms d'une console. */
  | { name: "platform"; platformId: string }
  | { name: "library"; platformId: string | "all"; shelfGameId?: string; favorites?: boolean }
  /** `siblings` : jeux feuilletés avec LB / RB, dans l'ordre (ex. ceux d'une collection) ; sinon ceux de la console. */
  | { name: "game"; gameId: string; siblings?: string[] }
  /** `tab` : onglet à ouvrir (menu rapide, recherche : « Console »), quand aucune page n'est demandée. */
  | { name: "settings"; category?: SettingsCategoryId; tab?: SettingsTabId }
  /** Univers RetroAchievements : tableau de bord, ou la page d'un jeu. */
  | { name: "achievements"; gameId?: string }
  /** Hub de la communauté : captures et clips partagés. */
  | { name: "community" }
  /** Univers iBox SmartConfig : matériel détecté, jeux optimisés, historique. */
  | { name: "smartconfig"; tab?: "hardware" | "games" | "history" };

interface NavState {
  stack: Route[];
  /** +1 quand on avance, -1 quand on recule : oriente les transitions. */
  direction: 1 | -1;
  /** Écran quitté par le dernier « Retour » (aucun après go, replace ou home). */
  popped?: Route;
  go: (route: Route, shelfGameId?: string) => void;
  replace: (route: Route) => void;
  back: () => boolean;
  home: () => void;
}

/**
 * Élément choisi de chaque écran quitté, et sa place à l'écran : au retour, le même élément
 * revient au même endroit (et non le haut de la page). Une fenêtre ouverte par-dessus l'écran
 * (collection, recherche) ne compte pas : c'est l'élément qui l'a ouverte qui est retenu.
 */
const focusMemory = new Map<string, FocusPlace>();

function rememberFocus(route: Route | undefined) {
  if (!route) return;
  const el = mainFocus();
  if (el) focusMemory.set(routeKey(route), placeOf(el));
}

/** `data-focus-id` de l'élément retenu pour cet écran (s'il en a un). */
export function rememberedFocus(route: Route): string | undefined {
  const key = focusMemory.get(routeKey(route))?.key;
  return key && !key.startsWith("@") ? key : undefined;
}

/** Élément retenu et sa place à l'écran. */
export function rememberedPlace(route: Route): FocusPlace | undefined {
  return focusMemory.get(routeKey(route));
}

export const useNav = create<NavState>((set, get) => ({
  stack: [{ name: "home" }],
  direction: 1,
  go: (route, shelfGameId) => {
    const { stack } = get();
    const current = stack[stack.length - 1];
    rememberFocus(current);
    const history = current?.name === "library"
      ? [...stack.slice(0, -1), { ...current, shelfGameId }]
      : stack;
    set({ stack: [...history, route], direction: 1, popped: undefined });
  },
  replace: (route) => set((s) => ({ stack: [...s.stack.slice(0, -1), route], direction: 1, popped: undefined })),
  back: () => {
    const { stack } = get();
    if (stack.length <= 1) return false;
    set({ stack: stack.slice(0, -1), direction: -1, popped: stack[stack.length - 1] });
    return true;
  },
  home: () => set({ stack: [{ name: "home" }], direction: -1, popped: undefined }),
}));

export const useRoute = () => useNav((s) => s.stack[s.stack.length - 1]);

/** Clé stable d'un écran (utilisée pour les transitions et la mémoire du focus). */
export function routeKey(r: Route): string {
  switch (r.name) {
    case "library":
      return `library:${r.platformId}`;
    case "game":
      return `game:${r.gameId}`;
    case "platform":
      return `platform:${r.platformId}`;
    case "achievements":
      return "achievements";
    default:
      return r.name;
  }
}
