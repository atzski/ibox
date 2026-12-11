/**
 * Mode d'interaction : Bureau (souris, fenêtre) ou Console (manette, écran de console portable
 * ou télévision). Réglage dans Paramètres › Système › Manette ; Automatique choisit Console quand
 * le cœur natif reconnaît une console portable (`platform.rs` : Steam Deck, Ally, Legion Go, Claw),
 * sinon Bureau. Jamais déduit du seul système : un Linux de bureau reste Bureau. En Console, le
 * curseur de la souris se masque quand il ne bouge plus (il a remplacé l'ancien mode TV).
 *
 * Posé sur `<html data-mode="console">` : texte et zones d'appui agrandis (`--mode-scale` dans
 * `styles/tokens.css`), barre du haut sans Réduire ni Éteindre, accueil à deux cases par rangée,
 * centre de contrôle sur l'avatar et la touche Menu.
 */
import { useSettings } from "./settings";
import { usePlatform, type PlatformInfo } from "./platform";

export type InteractionPreference = "auto" | "desktop" | "console";
export type InteractionMode = "desktop" | "console";

/** Console portable reconnue par le cœur natif (pas Android : sa mise en page tactile est à part). */
export const isHandheld = (p: Pick<PlatformInfo, "steamDeck" | "handheld" | "device" | "android">): boolean =>
  !p.android && (p.steamDeck != null || p.handheld === true || !!p.device);

/**
 * Automatique choisit Console : console portable PC, ou appareil Android (Thor : manette d'abord).
 * Sur Android, la mise en page des petits écrans reste la sienne (`styles/android.css`) : ni
 * agrandissement `--mode-scale`, ni accueil à deux cases par rangée ; Console y apporte les aides de
 * touches, la touche Menu vers le centre de contrôle et le curseur masqué.
 */
export const consoleByDefault = (p: Pick<PlatformInfo, "steamDeck" | "handheld" | "device" | "android">): boolean =>
  isHandheld(p) || p.android === true;

export function resolveInteractionMode(pref: InteractionPreference | undefined, signals: { handheld: boolean }): InteractionMode {
  if (pref === "desktop" || pref === "console") return pref;
  return signals.handheld ? "console" : "desktop";
}

export function useInteractionMode(): InteractionMode {
  const pref = useSettings((s) => s.interactionMode);
  const handheld = usePlatform(consoleByDefault);
  return resolveInteractionMode(pref, { handheld });
}

export const useConsoleMode = (): boolean => useInteractionMode() === "console";

/** Mode courant hors React (InputController). */
export const isConsoleMode = (): boolean => document.documentElement.dataset.mode === "console";

let hideTimer: number | undefined;
/** Curseur visible tant qu'il bouge, masqué après 2,5 s d'immobilité (mode Console). */
function onMouse() {
  document.documentElement.classList.remove("ibox-cursor-hidden");
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => document.documentElement.classList.add("ibox-cursor-hidden"), 2500);
}

/** Pose `data-mode` sur `<html>` (App) ; en Console, le curseur immobile se masque. */
export function applyInteractionMode(mode: InteractionMode): void {
  document.documentElement.dataset.mode = mode;
  window.removeEventListener("mousemove", onMouse);
  window.clearTimeout(hideTimer);
  document.documentElement.classList.remove("ibox-cursor-hidden");
  if (mode === "console") {
    window.addEventListener("mousemove", onMouse);
    onMouse();
    // En Console, l'anneau se voit dès l'arrivée (« Qui joue ? », accueil) : sans lui, rien ne disait
    // où était la croix avant le premier appui. Un toucher ou la souris le retire (InputController).
    document.documentElement.dataset.input = "keyboard";
  }
}
