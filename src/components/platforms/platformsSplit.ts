import { create } from "zustand";
import type { ConsoleInfo } from "@/domain/platformCatalog";
import type { ConsoleStatus } from "@/services/emulators";
import type { PlatformsButton, SecondCommand, SecondPlatforms } from "@/components/second/model";

/** Filtre de la galerie iBox Platforms. */
export type PlatformFilter =
  | { kind: "all" }
  | { kind: "maker"; value: string }
  | { kind: "type"; value: "home" | "handheld" | "arcade" }
  | { kind: "state"; value: "ready" | "discover" };

export const PLATFORM_MAKERS = ["Nintendo", "Sony", "Microsoft", "Sega", "Atari"];

/** Filtres, dans l'ordre de la galerie (un seul écran) et de l'écran du bas (deux écrans). */
export const PLATFORM_FILTERS: { label: string; f: PlatformFilter }[] = [
  { label: "Toutes", f: { kind: "all" } },
  ...PLATFORM_MAKERS.map((m) => ({ label: m, f: { kind: "maker", value: m } as PlatformFilter })),
  { label: "Arcade", f: { kind: "type", value: "arcade" } },
  { label: "Salon", f: { kind: "type", value: "home" } },
  { label: "Portables", f: { kind: "type", value: "handheld" } },
  { label: "Prêtes à jouer", f: { kind: "state", value: "ready" } },
  { label: "À découvrir", f: { kind: "state", value: "discover" } },
];

/** Index du filtre après un toucher : un filtre déjà choisi se retire (retour à « Toutes »). */
export function toggleFilter(current: number, touched: number): number {
  return current === touched && touched !== 0 ? 0 : touched;
}

/** Une console passe-t-elle le filtre ? */
export function passesFilter(c: ConsoleInfo, f: PlatformFilter, status: () => ConsoleStatus): boolean {
  switch (f.kind) {
    case "maker":
      return c.manufacturer === f.value;
    case "type":
      return f.value === "home" ? c.kind === "home" || c.kind === "hybrid" : f.value === "handheld" ? c.kind === "handheld" || c.kind === "hybrid" : c.kind === "arcade";
    case "state":
      return f.value === "ready" ? status() === "ready" : status() !== "ready";
    default:
      return true;
  }
}

/**
 * Boutons des infos de la console sur l'écran du bas (deux écrans, docs/ANDROID.md §54), dans
 * l'ordre de la croix : « Installer … ? Oui / Non » quand une installation est proposée, puis la
 * collection (s'il y a des jeux) et la fiche complète, qui garde tout le reste (matériel, BIOS,
 * autres émulateurs, dossiers).
 */
export function platformsButtons(o: { ask: boolean; count: number }): PlatformsButton[] {
  return [...(o.ask ? (["yes", "no"] as const) : []), ...(o.count > 0 ? (["collection"] as const) : []), "sheet"];
}

/**
 * Ligne de la croix d'un bouton des infos : la question (Oui, Non) puis les accès. Haut depuis la
 * première ligne rend la main à l'écran du haut.
 */
export function buttonRow(b: PlatformsButton): number {
  return b === "yes" || b === "no" ? 0 : 1;
}

/**
 * Pas de la croix sur les infos du bas : ← → dans la ligne, ↓ ↑ d'une ligne à l'autre. `null` : la
 * croix sort par le haut (la main revient à l'écran du haut).
 */
export function stepButtons(buttons: PlatformsButton[], focus: number, dir: "left" | "right" | "up" | "down"): number | null {
  const at = Math.min(Math.max(0, focus), buttons.length - 1);
  const row = buttonRow(buttons[at]);
  if (dir === "left" || dir === "right") {
    const next = at + (dir === "left" ? -1 : 1);
    return next >= 0 && next < buttons.length && buttonRow(buttons[next]) === row ? next : at;
  }
  if (dir === "down") {
    const next = buttons.findIndex((b) => buttonRow(b) > row);
    return next === -1 ? at : next;
  }
  const prev = buttons.findIndex((b) => buttonRow(b) === row - 1);
  return prev === -1 ? null : prev;
}

/**
 * Pont entre l'écran du haut (iBox Platforms, `SplitPlatforms`) et l'écran du bas : l'état publié
 * pour le bas, et la fonction qui exécute ses touchers. Vide quand iBox Platforms n'est pas ouvert
 * sur deux écrans.
 */
export const usePlatformsSplit = create<{
  state: SecondPlatforms | null;
  run: ((cmd: Extract<SecondCommand, { type: "platforms" }>) => void) | null;
}>(() => ({ state: null, run: null }));
