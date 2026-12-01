import { create } from "zustand";
import { isTauri } from "./native";
import type { CompatList, Gpu } from "@/domain/recommend";

/**
 * PS5, Xbox Series X|S et PS4 en dossier (docs/NEXTGEN.md) : listes de compatibilité, carte
 * graphique, profil Series S/X de XSEmu, formats non lisibles. Tout se charge en arrière-plan :
 * une fiche n'attend jamais le réseau ni la carte graphique.
 */

export interface GpuReport extends Gpu {
  name: string | null;
  vramMb: number | null;
  shaderModel: string | null;
  meshShaders: boolean | null;
  vulkan: string | null;
  windows10: boolean;
}

export interface Unreadable {
  platformId: string;
  ext: string;
  count: number;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

interface NextgenState {
  lists: CompatList[];
  listsLoaded: boolean;
  gpu: GpuReport | null;
  gpuLoaded: boolean;
  unreadable: Unreadable[];
  /** Charge les listes (une fois par session ; le natif ne retélécharge qu'une fois par jour). */
  loadLists: () => void;
  loadGpu: () => void;
  loadUnreadable: () => void;
}

let listsStarted = false;
let gpuStarted = false;

export const useNextgen = create<NextgenState>((set) => ({
  lists: [],
  listsLoaded: false,
  gpu: null,
  gpuLoaded: false,
  unreadable: [],
  loadLists: () => {
    if (listsStarted || !isTauri()) return;
    listsStarted = true;
    void call<CompatList[]>("compat_lists").then(
      (lists) => set({ lists, listsLoaded: true }),
      () => set({ listsLoaded: true }),
    );
  },
  loadGpu: () => {
    if (gpuStarted || !isTauri()) return;
    gpuStarted = true;
    void call<GpuReport>("nextgen_gpu").then(
      (gpu) => set({ gpu, gpuLoaded: true }),
      () => set({ gpuLoaded: true }),
    );
  },
  loadUnreadable: () => {
    if (!isTauri()) return;
    void call<Unreadable[]>("library_unreadable").then((unreadable) => set({ unreadable }), () => undefined);
  },
}));

export interface XboxDevice {
  seriesS: boolean | null;
  defaultSeriesS: boolean;
}

export const nextgenApi = {
  xboxDevice: (gameId: number) => call<XboxDevice>("xbox_device", { gameId }),
  setXboxDevice: (gameId: number, seriesS: boolean) => call<void>("xbox_set_device", { gameId, seriesS }),
};

/** Consoles qui demandent l'avertissement du premier lancement (code du jeu exécuté sur le PC). */
export const WARN_PLATFORMS = ["ps5", "xboxseries"];

/** Résumé d'une liste pour la fiche console : « 329 jeux "En jeu" sur 526 testés ». */
export function listSummary(list: CompatList | undefined, os: "windows" | "linux", platformPrefix: string): { tested: number; inGame: number } | null {
  if (!list) return null;
  let tested = 0;
  let inGame = 0;
  for (const [id, g] of Object.entries(list.games)) {
    if (!id.startsWith(platformPrefix)) continue;
    const r = g[os] ?? g.any;
    if (!r) continue;
    tested++;
    if (r.level >= 3) inGame++;
  }
  return tested ? { tested, inGame } : null;
}
