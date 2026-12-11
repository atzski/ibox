/**
 * Projets « 2 écrans » de la communauté (docs/ANDROID.md §50, `src-tauri/src/dual_projects`).
 *
 * - Thor (Android, deux écrans) : compagnons Eden Duo des jeux Switch, reconnus par l'identifiant
 *   de titre (`Game.serial`) ; émulateurs qui sortent le second écran pour la DS, la 3DS, la Wii U.
 * - PC avec un second moniteur : écran tactile DS, écran du bas 3DS, GamePad Wii U sur le second
 *   moniteur (disposition « two », `dual_screen.rs`).
 * - Un seul écran : rien à proposer.
 */
import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import type { Game } from "@/domain/types";
import { usePlatform } from "./platform";
import { capabilities } from "./capabilities";

export interface DualSource {
  project: string;
  author: string;
  repo: string;
  license: string;
  emulator: string;
  package: string;
  emulatorRepo: string;
  emulatorLicense: string;
}

export interface DualNative {
  platform: string;
  project: string;
  author: string;
  repo: string;
  license: string;
  android: string;
  pc: string;
}

export interface DualCatalog {
  version: number;
  verified: string;
  rule: string;
  companions: DualSource;
  native: DualNative[];
}

export interface Companion {
  titleId: string;
  name: string;
  title: string;
  version: string;
  gameVersion: string | null;
  minEmulator: string | null;
  tag: string;
  file: string;
  url: string;
  sha256: string | null;
  size: number;
  published: string;
}

export interface DualOverview {
  catalog: DualCatalog;
  companions: Companion[];
  offline: boolean;
  /** Compagnons installés dans Eden Duo (dit par le joueur) : titre → `nom-version`. */
  installed: Record<string, string>;
  /** Fichiers déjà dans Download/iBox/Compagnons. */
  downloaded: string[];
}

export const dualApi = {
  overview: (refresh = false) => invoke<DualOverview>("dual_projects", { refresh }),
  download: (file: string) => invoke<string>("dual_companion_download", { file }),
  mark: (titleId: string, value: string | null) => invoke<void>("dual_companion_mark", { titleId, value }),
  openEmulator: () => invoke<void>("dual_emulator_open"),
  monitors: () => invoke<number>("dual_monitor_count"),
};

/** Ce qu'un jeu peut faire en 2 écrans sur cet appareil. */
export type DualMatch =
  | { kind: "companion"; companions: Companion[]; source: DualSource }
  | { kind: "native"; entry: DualNative; where: "android" | "pc" };

interface DualStore {
  overview: DualOverview | null;
  monitors: number;
  loading: boolean;
  load: (refresh?: boolean) => Promise<void>;
}

export const useDualProjects = create<DualStore>((set, get) => ({
  overview: null,
  monitors: 1,
  loading: false,
  load: async (refresh = false) => {
    if (get().loading) return;
    set({ loading: true });
    try {
      const [overview, monitors] = await Promise.all([dualApi.overview(refresh), dualApi.monitors().catch(() => 1)]);
      set({ overview, monitors });
      // la collection automatique « 2 écrans » se recalcule avec les jeux : on la relance une fois
      const { useLibrary } = await import("./library");
      useLibrary.setState((s) => ({ games: [...s.games] }));
    } catch {
      // hors ligne sans cache, ou commande absente : rien à proposer
    } finally {
      set({ loading: false });
    }
  },
}));

/** Appareil à deux écrans (Thor) ou PC avec un second moniteur. */
export function dualPlace(android: boolean, secondScreen: boolean, monitors: number): "android" | "pc" | null {
  if (android) return secondScreen ? "android" : null;
  return monitors > 1 ? "pc" : null;
}

/** Pure : ce que `game` peut faire en 2 écrans, d'après le catalogue. */
export function matchGame(
  game: Pick<Game, "platformId" | "serial">,
  overview: Pick<DualOverview, "catalog" | "companions"> | null,
  place: "android" | "pc" | null,
): DualMatch | null {
  if (!overview || !place) return null;
  if (game.platformId === "switch") {
    if (place !== "android") return null;
    const id = game.serial?.trim().toUpperCase();
    const companions = id ? overview.companions.filter((c) => c.titleId === id) : [];
    return companions.length ? { kind: "companion", companions, source: overview.catalog.companions } : null;
  }
  const entry = overview.catalog.native.find((n) => n.platform === game.platformId);
  return entry ? { kind: "native", entry, where: place } : null;
}

function currentPlace(): "android" | "pc" | null {
  const android = !!usePlatform.getState().android;
  // le second écran de la Thor : capacité de l'appareil (l'état allumé se lit au lancement)
  return dualPlace(android, android && capabilities().secondScreen, useDualProjects.getState().monitors);
}

/** Règle de la collection automatique « 2 écrans » (`services/extras.ts`). */
export function hasDualProject(game: Pick<Game, "platformId" | "serial">): boolean {
  const s = useDualProjects.getState();
  if (!s.overview && !s.loading) void s.load();
  return matchGame(game, s.overview, currentPlace()) !== null;
}

export function useDualMatch(game: Pick<Game, "platformId" | "serial">): DualMatch | null {
  const overview = useDualProjects((s) => s.overview);
  const monitors = useDualProjects((s) => s.monitors);
  const android = usePlatform((p) => !!p.android);
  return matchGame(game, overview, dualPlace(android, android && capabilities().secondScreen, monitors));
}

/** Compagnon installé pour ce titre (dit par le joueur dans iBox). */
export function companionInstalled(overview: DualOverview | null, titleId: string | undefined): boolean {
  return !!titleId && !!overview?.installed[titleId.trim().toUpperCase()];
}

/**
 * Partie Switch avec un compagnon installé, lancée par Eden Duo : l'écran du bas est au compagnon
 * (iBox le cède, comme pour la DS et la 3DS : `services/secondScreen.ts`).
 */
export function companionPlaying(game: Pick<Game, "platformId" | "serial"> | undefined, emulatorKey: string | undefined): boolean {
  if (!game || game.platformId !== "switch") return false;
  const overview = useDualProjects.getState().overview;
  return emulatorKey === (overview?.catalog.companions.emulator ?? "EDEN-DUO") && companionInstalled(overview, game.serial);
}

/**
 * Pendant une partie : l'écran du bas revient-il au compagnon Eden Duo ? Une ligne à ajouter au
 * calcul de `yielded` (`services/secondScreen.ts`, `applyConfig`), à côté de `yieldsScreen`.
 */
export async function companionYieldsScreen(game: (Pick<Game, "platformId" | "serial"> & { dbId?: number }) | undefined): Promise<boolean> {
  if (!game || game.platformId !== "switch") return false;
  const { androidOptionOf, useAndroidEmulators } = await import("./androidEmulators");
  const emulator = androidOptionOf(useAndroidEmulators.getState(), game.dbId, "switch")?.emulator;
  return companionPlaying(game, emulator);
}
