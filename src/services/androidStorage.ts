/**
 * Stockage sur Android (src-tauri/src/android_storage, docs/ANDROID.md §23) : place des volumes,
 * déplacement de la bibliothèque entre mémoire interne et carte SD, reprise d'une installation
 * existante (ES-DE, dossiers déjà rangés).
 *
 * Pour l'assistant du premier démarrage : `androidStorageApi.existingScan()` (lecture seule) puis
 * `existingApply(dossiers, bios)` (ajout tel quel, rien n'est déplacé), puis le scan de la
 * bibliothèque, puis `existingMedia(dossier)` pour les images d'ES-DE. Voir `takeOverExisting`.
 */
import { getPlatform } from "@/domain/platforms";
import type { PlatformId } from "@/domain/types";

export type SpaceLevel = "ok" | "low" | "critical";

export interface ConsoleUsage {
  platform: string;
  games: number;
  bytes: number;
}

export interface SaveUsage {
  emulator: string;
  path: string;
  bytes: number;
}

export interface VolumeInfo {
  path: string;
  label: string;
  primary: boolean;
  removable: boolean;
  total: number | null;
  free: number | null;
  level: SpaceLevel;
  consoles: ConsoleUsage[];
  gamesBytes: number;
  mediaBytes: number;
  saves: SaveUsage[];
  savesBytes: number;
  /** Volume des nouveaux jeux. */
  newGames: boolean;
}

export type MovePhase = "copy" | "switch" | "clean";

export interface PendingMove {
  from: string;
  to: string;
  phase: MovePhase;
  bytes: number;
  items: number;
}

export interface StorageOverview {
  volumes: VolumeInfo[];
  newGamesDir: string | null;
  pending: PendingMove | null;
  running: boolean;
}

export interface MoveKinds {
  games: boolean;
  media: boolean;
  saves: boolean;
}

export interface MoveItem {
  kind: "games" | "media" | "saves";
  label: string;
  from: string;
  to: string;
  owned: boolean;
  bytes: number;
  files: number;
  blocked?: string;
}

export interface ConfigChange {
  emulator: string;
  path: string;
}

export interface MovePlan {
  from: string;
  to: string;
  items: MoveItem[];
  bytes: number;
  needed: number;
  free: number | null;
  enough: boolean;
  configs: ConfigChange[];
  resume: boolean;
}

export interface MoveProgress {
  phase: MovePhase;
  done: number;
  total: number;
  file: string;
}

export interface MoveResult {
  items: number;
  bytes: number;
  configs: ConfigChange[];
  configsFailed: ConfigChange[];
  left: number;
  safNeeded: string[];
  blocked: MoveItem[];
}

export interface FoundFolder {
  path: string;
  platform: string;
  games: number;
  known: boolean;
}

export interface Existing {
  esde: { dir: string; settings: string; romDir: string | null; mediaDir: string | null }[];
  roots: string[];
  folders: FoundFolder[];
  bios: { path: string; files: number }[];
  media: { path: string; systems: Record<string, number>; images: number }[];
}

export interface Applied {
  added: string[];
  bios: string | null;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new Error(typeof e === "string" ? e : e instanceof Error ? e.message : "Erreur inattendue.");
  }
}

export const androidStorageApi = {
  overview: () => call<StorageOverview>("android_storage_overview"),
  /** Volume des nouveaux jeux ; renvoie le dossier (`<volume>/ROMs`). */
  setNewGames: (volume: string) => call<string>("android_storage_new_games_set", { volume }),
  plan: (from: string, to: string, kinds: MoveKinds) => call<MovePlan>("android_move_plan", { from, to, kinds }),
  /** Déplace, ou reprend un déplacement interrompu entre les mêmes stockages. */
  run: (from: string, to: string, kinds: MoveKinds) => call<MoveResult>("android_move_run", { from, to, kinds }),
  /** Pause : le déplacement s'arrête au prochain bloc et se reprendra. */
  cancel: () => call<void>("android_move_cancel"),
  /** Abandon pendant la copie : les copies sont effacées, l'original n'a pas bougé. */
  abandon: () => call<void>("android_move_abandon"),
  async onProgress(fn: (p: MoveProgress) => void): Promise<() => void> {
    const { listen } = await import("@tauri-apps/api/event");
    return listen<MoveProgress>("android-move://progress", (e) => fn(e.payload));
  },
  existingScan: () => call<Existing>("android_existing_scan"),
  existingApply: (folders: { path: string; platform: string }[], bios: string | null) => call<Applied>("android_existing_apply", { folders, bios }),
  existingMedia: (mediaDir: string) => call<{ games: number; images: number }>("android_existing_media", { mediaDir }),
};

/**
 * Reprend une installation existante d'un coup : dossiers nouveaux ajoutés tels quels, BIOS,
 * scan, puis images d'ES-DE. Pour l'assistant du premier démarrage (`scan` : `startScan` de la
 * bibliothèque).
 */
export async function takeOverExisting(found: Existing, scan: () => Promise<unknown>, folders = found.folders.filter((f) => !f.known)): Promise<{ added: number; images: number }> {
  const applied = await androidStorageApi.existingApply(
    folders.map((f) => ({ path: f.path, platform: f.platform })),
    found.bios[0]?.path ?? null,
  );
  if (applied.added.length) await scan();
  let images = 0;
  for (const m of found.media) images += (await androidStorageApi.existingMedia(m.path)).images;
  return { added: applied.added.length, images };
}

/** Nom de la console (identifiant iBox). */
export const consoleName = (id: string) => getPlatform(id as PlatformId)?.name ?? id;

/** Part d'un volume occupée (0 à 1). */
export const usedRatio = (v: Pick<VolumeInfo, "total" | "free">) => (v.total && v.free !== null ? Math.min(1, Math.max(0, 1 - v.free / v.total)) : 0);

/** Stockage vers lequel déplacer par défaut : l'autre volume qui a le plus de place. */
export function defaultTarget(volumes: VolumeInfo[], from: string): VolumeInfo | undefined {
  return volumes.filter((v) => v.path !== from).sort((a, b) => (b.free ?? 0) - (a.free ?? 0))[0];
}
