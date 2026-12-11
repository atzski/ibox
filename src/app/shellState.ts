import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import { create } from "zustand";
import { useIsPresent } from "motion/react";
import type { Game, Platform } from "@/domain/types";
import { useSettings, type SettingsState } from "@/services/settings";
import { APP_THEMES, effectiveTheme } from "@/theme/appThemes";

/** Indication de commande affichée dans la barre du bas. */
export interface Hint {
  keys: string[];
  label: string;
}

interface ShellState {
  hints: Hint[];
  /** Console dont le thème colore l'arrière-plan (null = palette d'accueil). */
  ambientPlatform: Platform | null;
  /** Teintes d'ambiance optionnelles (ex. palette d'une jaquette). */
  ambientTint: [string, string] | null;
  /** Jeu dont le fond (ou la jaquette floutée) remplit l'arrière-plan. */
  ambientGame: Game | null;
  /** Fiche du jeu : fond net en haut de l'écran plutôt que flou. */
  ambientStage: boolean;
  /** Deux écrans, menu en bas : jeu dont l'illustration remplit l'écran du haut, nette (`SplitStage`). */
  splitArt: Game | null;
  /** Fond d'une collection choisie sur l'accueil (son image de fond), sur tout l'écran (§43.24). */
  ambientArt: string | null;
  title: string | null;
  /** Lecture immersive (grille de jaquettes) : le haut de l'écran se replie. */
  immersive: boolean;
  set: (patch: Partial<Omit<ShellState, "set">>) => void;
}

export const useShell = create<ShellState>((set) => ({
  hints: [],
  ambientPlatform: null,
  ambientTint: null,
  ambientGame: null,
  ambientStage: false,
  splitArt: null,
  ambientArt: null,
  title: null,
  immersive: false,
  set: (patch) => set(patch),
}));

/**
 * Écran au premier plan. Faux pour l'étagère 3D gardée en vie (en pause, cachée)
 * sous la fiche d'un jeu ouverte depuis elle : le retour est alors instantané. Un
 * écran inactif ne touche pas à l'habillage partagé ni aux raccourcis globaux.
 */
export const ScreenActive = createContext(true);
export const useScreenActive = () => useContext(ScreenActive);

/**
 * Déclare l'habillage du shell pour l'écran courant (réappliqué quand il revient au premier plan).
 * `null` : l'écran le laisse à un composant enfant (iBox Platforms sur deux écrans).
 */
export function useScreenChrome(opts: {
  hints: Hint[];
  platform?: Platform | null;
  tint?: [string, string] | null;
  title?: string | null;
} | null) {
  const set = useShell((s) => s.set);
  // un écran qui s'efface (sortie animée) ne réécrit plus l'habillage de celui qui arrive
  const screenActive = useScreenActive();
  const present = useIsPresent();
  const active = screenActive && present;
  const key = opts ? JSON.stringify(opts.hints) + (opts.platform?.id ?? "") + (opts.tint?.join() ?? "") + (opts.title ?? "") : null;
  useEffect(() => {
    if (!active || !opts) return;
    set({
      hints: opts.hints,
      ambientPlatform: opts.platform ?? null,
      ambientTint: opts.tint ?? null,
      title: opts.title ?? null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, set, active]);
}

const darkMq = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
function subscribeDark(cb: () => void) {
  darkMq?.addEventListener("change", cb);
  return () => darkMq?.removeEventListener("change", cb);
}

/**
 * Qu'est-ce qui garde iBox en clair, quel que soit le réglage Clair / Sombre (laissé tel quel) ?
 * `pack` : le pack de thème actif n'a pas d'images pour le mode sombre (`themePackDark`), et ses
 * textures claires jureraient sur une interface sombre. `theme` : un thème pensé pour le clair seul.
 */
export function forcedLightBy(s: Pick<SettingsState, "appTheme" | "themePack" | "themePackDark"> & Partial<Pick<SettingsState, "themePackTheme">>): "pack" | "theme" | null {
  const scheme = APP_THEMES.find((t) => t.id === effectiveTheme(s))?.scheme;
  // thème toujours sombre : ses images sont faites pour le sombre, le pack n'a rien à prouver
  if (scheme === "dark") return null;
  if (s.themePack && s.themePackDark !== true) return "pack";
  return scheme === "light" ? "theme" : null;
}

/** Le thème est-il toujours sombre, quel que soit le réglage Clair / Sombre (laissé tel quel) ? */
export function forcedDark(s: Parameters<typeof effectiveTheme>[0]): boolean {
  return APP_THEMES.find((t) => t.id === effectiveTheme(s))?.scheme === "dark";
}
export const useForcedDark = (): boolean => useSettings(forcedDark);

/** true si l'interface est actuellement en mode sombre (réglage ou thème Windows). */
export function useIsDark(): boolean {
  const pref = useSettings((s) => s.theme);
  const system = useSyncExternalStore(subscribeDark, () => darkMq?.matches ?? false);
  const forcedLight = useSettings((s) => forcedLightBy(s) !== null);
  const always = useForcedDark();
  return always || (!forcedLight && (pref === "dark" || (pref === "system" && system)));
}

/** Ce qui impose le mode clair, s'il y a lieu (Paramètres : le réglage Clair / Sombre attend). */
export function useForcedLight(): "pack" | "theme" | null {
  return useSettings(forcedLightBy);
}

const mq = typeof window !== "undefined" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
function subscribeMq(cb: () => void) {
  mq?.addEventListener("change", cb);
  return () => mq?.removeEventListener("change", cb);
}

/** true si les animations doivent être réduites (réglage ou préférence système). */
export function useReducedMotion(): boolean {
  const pref = useSettings((s) => s.motion);
  const system = useSyncExternalStore(subscribeMq, () => mq?.matches ?? false);
  return pref === "reduced" || (pref === "system" && system);
}

let focusTimer: ReturnType<typeof setTimeout> | undefined;

let stageSeq = 0;

/**
 * Arrivée d'un écran : le jeu simplement survolé dans l'écran précédent ne reste pas en fond.
 * Le fond posé par une fiche (`stageAmbientGame`) est gardé : la fiche se monte avant son hôte,
 * et c'est elle qui le retire en partant.
 */
export function releaseFocusedAmbient(): void {
  if (!useShell.getState().ambientStage) useShell.setState({ ambientGame: null });
}

/**
 * Fiche d'un jeu : son fond s'affiche net, sans attendre. Renvoie le nettoyage, à appeler quand la
 * fiche part : il ne retire le fond que si aucune autre fiche ne l'a remplacé entre-temps (les
 * écrans se croisent en fondu, l'ancien part après l'arrivée du nouveau).
 */
export function stageAmbientGame(game: Game): () => void {
  clearTimeout(focusTimer);
  const mine = ++stageSeq;
  useShell.setState({ ambientGame: game, ambientStage: true });
  // différé : la même fiche qui se met à jour (favori…) repose aussitôt son fond, sans clignoter
  return () =>
    queueMicrotask(() => {
      if (stageSeq === mine && useShell.getState().ambientStage) useShell.setState({ ambientGame: null, ambientStage: false });
    });
}

/**
 * Jeu sélectionné (jaquette focalisée ou survolée) : l'arrière-plan suit, avec
 * un court délai pour ne pas clignoter quand on fait défiler une rangée.
 */
let artTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * Fond d'une collection sur l'accueil (§43.24). Posé après un court délai : passer d'une collection à
 * la suivante (perte puis prise du focus) ne laisse jamais voir le fond d'accueil entre les deux.
 */
export function showAmbientArt(url: string | null): void {
  clearTimeout(artTimer);
  artTimer = setTimeout(() => {
    if (useShell.getState().ambientArt !== url) useShell.setState({ ambientArt: url });
  }, 120);
}

export function focusAmbientGame(game: Game | null): void {
  clearTimeout(focusTimer);
  focusTimer = setTimeout(() => {
    if (useShell.getState().ambientGame?.id !== game?.id) useShell.setState({ ambientGame: game, ambientStage: false });
  }, 140);
}
