import { create } from "zustand";
import { persist } from "zustand/middleware";
import { isTauri } from "./native";
import { hasDualProject } from "./dualProjects";

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) throw new Error("Disponible dans l'application Windows.");
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new Error(typeof e === "string" ? e : e instanceof Error ? e.message : "Erreur inattendue.");
  }
}

// ——— Statistiques ———

export interface Stats {
  totalSeconds: number;
  sessions: number;
  gamesPlayed: number;
  weekSeconds: number;
  streakDays: number;
  byPlatform: [string, number][];
  /** [identifiant du jeu en base, secondes] */
  topGames: [number, number][];
  days: [string, number][];
}

export const statsApi = { overview: () => call<Stats>("stats_overview") };

// ——— Journal de jeu ———

/** Tout ce qu'iBox sait des parties d'un jeu (et de ses autres versions). */
export interface Journal {
  totalSeconds: number;
  sessions: number;
  longestSeconds: number;
  /** Jours différents où le jeu a été lancé. */
  daysPlayed: number;
  firstPlayed: string | null;
  lastPlayed: string | null;
  /** 12 dernières semaines : [lundi AAAA-MM-JJ, secondes], de la plus ancienne à la plus récente. */
  weeks: [string, number][];
  /** Dernières parties : [début ISO, secondes], la plus récente d'abord. */
  recent: [string, number][];
}

export const journalApi = { get: (gameIds: number[]) => call<Journal>("game_journal", { gameIds }) };

// ——— Collections ———

export interface Collection {
  id: number;
  name: string;
  color: string;
  /** Identifiants des jeux en base, le plus récemment ajouté d'abord. */
  gameIds: number[];
}

export const COLLECTION_COLORS = ["#8CCDF1", "#B9A6E8", "#9ADBB8", "#F7B6A0", "#F6D37C", "#F2A6C8", "#2F86E8", "#7A5AE8", "#2E9A58", "#F2683F", "#E040A0", "#344459"];

/** Personnalisation d'une collection : logo d'un jeu (iiDB / SteamGridDB), fond d'un jeu, style de carte. */
export interface SmartRule { kind: "unplayed" | "multiplayer" | "genre" | "platform" | "dualScreen"; value: string; source?: string }
export function supportsMultiplayer(game: { players?: string }) {
  return (game.players?.match(/\d+/g) ?? []).some((n) => Number(n) >= 2);
}
export function matchesSmartRule(rule: SmartRule, game: import("@/domain/types").Game) {
  switch (rule.kind) {
    case "unplayed": return !game.lastPlayedAt && !game.playCount && !game.pcInstalls?.some((install) => (install.playtimeMinutes ?? 0) > 0);
    case "multiplayer": return supportsMultiplayer(game) || /coop/i.test(game.genre ?? "");
    case "genre": return !!rule.value.trim() && (game.genre ?? "").toLowerCase().includes(rule.value.trim().toLowerCase()) &&
      (!rule.source || game.pcInstalls?.some((install) => install.source === rule.source));
    case "platform": return game.platformId === rule.value || game.pcInstalls?.some((install) => install.source === rule.value);
    // projets « 2 écrans » utilisables sur cet appareil (services/dualProjects.ts)
    case "dualScreen": return hasDualProject(game);
  }
}
/**
 * Jeux d'une collection, dans son ordre : règle automatique ou liste, puis ordre choisi. Pure : la
 * carte de l'accueil, son étagère et l'écran du haut des deux écrans (`app/split.ts`) en partagent
 * le résultat.
 */
export function collectionGames<G extends import("@/domain/types").Game>(c: Pick<Collection, "gameIds">, games: G[], style: CollectionStyle | undefined): G[] {
  const byDb = new Map(games.map((g) => [g.dbId, g]));
  const items = style?.rule ? games.filter((g) => matchesSmartRule(style.rule!, g)) : c.gameIds.map((id) => byDb.get(id)).filter((g): g is G => !!g);
  const order = style?.gameOrder;
  if (!order?.length) return items;
  const positions = new Map(order.map((id, index) => [id, index]));
  return [...items].sort((a, b) => (positions.get(a.dbId!) ?? Infinity) - (positions.get(b.dbId!) ?? Infinity));
}
export interface CollectionStyle {
  rule?: SmartRule;
  hideName?: boolean;
  gameOrder?: number[];
  logoGameId?: number;
  heroGameId?: number;
  look?: "fan" | "hero" | "grid" | "plain";
  /** Image choisie dans une recherche iiDB / SteamGridDB (date d'enregistrement). */
  logoStamp?: number;
  /** Icône de licence iiDB : la carte n'affiche plus qu'elle. */
  iconStamp?: number;
  heroStamp?: number;
  logoSize?: "s" | "m" | "l";
  shade?: "none" | "light" | "medium" | "strong";
  /** Décoration : une image ou un GIF seul (icône iiDB, Pokémon animé, fichier du PC), sans jeux. */
  decor?: boolean;
  /** Taille de l'image d'une décoration dans sa case (moyenne par défaut). */
  decorSize?: "s" | "m" | "l";
  /** Décoration tournée : angle en degrés, sens des aiguilles d'une montre (0 à 359). */
  decorTurn?: number;
  /** Décoration en miroir : gauche ↔ droite, haut ↔ bas. */
  decorFlipX?: boolean;
  decorFlipY?: boolean;
  /**
   * « Sans couleur » : la carte n'a ni fond ni dégradé de couleur, l'accueil se voit derrière (une
   * image détourée s'y pose telle quelle). La couleur enregistrée reste celle d'avant, pour les
   * pastilles des listes.
   */
  noColor?: boolean;
  /** Case choisie dans la grille de l'accueil (lecture de gauche à droite, ligne après ligne). */
  slot?: number;
}
/** Les vraies collections (sans les décorations de l'accueil). */
export const isDecor = (id: number) => !!useCollectionStyles.getState().styles[id]?.decor;
export const useCollectionStyles = create<{
  styles: Record<number, CollectionStyle>;
  setStyle: (id: number, s: CollectionStyle) => void;
  /** Cases de plusieurs collections d'un coup (rangement de la grille). */
  setSlots: (slots: Record<number, number>) => void;
}>()(
  persist((set) => ({
    styles: {},
    setStyle: (id, s) => set((st) => ({ styles: { ...st.styles, [id]: s } })),
    setSlots: (slots) => set((st) => {
      const styles = { ...st.styles };
      for (const [id, slot] of Object.entries(slots)) styles[Number(id)] = { ...styles[Number(id)], slot };
      return { styles };
    }),
  }), { name: "ibox.collectionStyles" }),
);

interface CollectionsState {
  list: Collection[];
  loaded: boolean;
  load: () => Promise<void>;
  create: (name: string, color: string) => Promise<number>;
  update: (id: number, name: string, color: string) => Promise<void>;
  remove: (id: number) => Promise<void>;
  /** Nouvel ordre (identifiants) : affiché tout de suite, enregistré ensuite. */
  reorder: (ids: number[]) => Promise<void>;
  setGame: (id: number, gameId: number, member: boolean) => Promise<void>;
}

export const useCollections = create<CollectionsState>((set, get) => ({
  list: [],
  loaded: false,
  load: async () => {
    if (!isTauri()) return set({ loaded: true });
    set({ list: await call<Collection[]>("collections_list"), loaded: true });
  },
  create: async (name, color) => {
    const list = await call<Collection[]>("collection_create", { name, color });
    set({ list });
    return list[list.length - 1].id;
  },
  update: async (id, name, color) => set({ list: await call<Collection[]>("collection_update", { id, name, color }) }),
  remove: async (id) => set({ list: await call<Collection[]>("collection_delete", { id }) }),
  reorder: async (ids) => {
    const before = get().list;
    const pos = new Map(ids.map((id, i) => [id, i]));
    set({ list: [...before].sort((a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity)) });
    if (!isTauri()) return;
    try {
      set({ list: await call<Collection[]>("collections_reorder", { ids }) });
    } catch (e) {
      set({ list: before });
      throw e;
    }
  },
  setGame: async (id, gameId, member) => set({ list: await call<Collection[]>("collection_set_game", { id, gameId, member }) }),
}));

// ——— Sauvegardes de jeu (natif : src-tauri/src/saves, docs/SAUVEGARDES.md) ———

/** Fichier propre au jeu, carte mémoire partagée par plusieurs jeux, ou disque de toute la console. */
export type SaveShape = "game" | "card" | "disk";
export type CopyReason = "auto" | "manual" | "added" | "beforeRestore" | "legacy" | "otherDevice";

export interface SaveItem {
  path: string;
  folder: boolean;
  size: number;
  modified: string | null;
  source: string;
  shape: SaveShape;
}

export interface SaveCopy {
  id: string;
  date: string;
  device: string;
  size: number;
  reason: CopyReason;
  items: { stored: string; original: string; folder: boolean; shape: SaveShape; source: string }[];
}

export interface SaveCandidate {
  path: string;
  size: number;
  modified: string | null;
}

export interface SaveSettings {
  /** Copies gardées par jeu. */
  keep: number;
  /** Copie automatique à la fin d'une partie. */
  auto: boolean;
  /** Dossier de synchronisation choisi (Google Drive, OneDrive, Dropbox, Syncthing…), ou aucun. */
  syncDir: string | null;
  /** Synchronisation par Google Drive en direct (après connexion). */
  drive: boolean;
}

/** Copie d'un autre appareil, lue dans le dossier de synchronisation. */
export interface RemoteCopy extends SaveCopy {
  /** iBox sait où la remettre sur cet appareil. */
  ready: boolean;
}

/** Question posée avant de lancer un jeu (synchronisation). */
export interface SyncOffer {
  /**
   * `newer` : copie plus récente venue d'un autre appareil ; `conflict` : les deux ont changé,
   * ou la copie distante est datée du futur (`clockAhead`).
   */
  kind: "newer" | "conflict";
  remote: RemoteCopy;
  /** Image du jeu jointe à la copie distante (`data:` JPEG). */
  remoteCapture: string | null;
  local: { size: number; modified: string | null; capture: string | null } | null;
  /** Nom de cet appareil. */
  device: string;
  /** Copie distante datée du futur : une des deux horloges est fausse. */
  clockAhead: boolean;
}

/** Réponse à la question : garder celle d'ici, prendre l'autre, ou garder les deux. */
export type SyncChoice = "keep" | "take" | "both";

export interface SyncStatus {
  dir: string | null;
  /** Le dossier choisi n'existe plus. */
  missing: boolean;
  device: string;
  devices: { name: string; os: string; updated: string }[];
  drive: {
    /** Cette version d'iBox peut se connecter à Google Drive. */
    available: boolean;
    connected: boolean;
    lastSync: string | null;
    error: string | null;
  };
}

export interface SavesReport {
  items: SaveItem[];
  copies: SaveCopy[];
  candidates: SaveCandidate[];
  added: string[];
  settings: SaveSettings;
  /** Une partie est en cours : rien ne peut être remis. */
  playing: boolean;
  note: string | null;
  device: string;
  /** Copies des autres appareils (même émulateur). */
  remote: RemoteCopy[];
  syncDir: string | null;
  /** Copies en conflit laissées par l'outil de synchronisation (ignorées). */
  syncConflicts: number;
}

export const savesApi = {
  list: (gameId: number) => call<SavesReport>("saves_list", { gameId }),
  backup: (gameId: number) => call<SaveCopy>("saves_backup", { gameId }),
  restore: (gameId: number, copyId: string) => call<SavesReport>("saves_restore", { gameId, copyId }),
  remove: (gameId: number, copyId: string) => call<SavesReport>("saves_delete", { gameId, copyId }),
  add: (gameId: number, path: string) => call<SavesReport>("saves_add", { gameId, path }),
  candidate: (gameId: number, path: string, keep: boolean) => call<SavesReport>("saves_candidate", { gameId, path, keep }),
  forget: (gameId: number, path: string) => call<SavesReport>("saves_forget", { gameId, path }),
  reveal: (gameId: number, path?: string) => call<void>("saves_reveal", { gameId, path: path ?? null }),
  settings: (settings?: SaveSettings) => call<SaveSettings>("saves_settings", { settings: settings ?? null }),
  syncCheck: (gameId: number) => call<SyncOffer | null>("saves_sync_check", { gameId }),
  syncApply: (gameId: number, remoteId: string) => call<SavesReport>("saves_sync_apply", { gameId, remoteId }),
  syncKeep: (gameId: number, remoteId: string) => call<void>("saves_sync_keep", { gameId, remoteId }),
  /** Garde la sauvegarde d'ici et range la copie de l'autre appareil dans l'historique. */
  syncKeepBoth: (gameId: number, remoteId: string) => call<void>("saves_sync_keep_both", { gameId, remoteId }),
  syncStatus: () => call<SyncStatus>("saves_sync_status"),
  /** Toutes les sauvegardes trouvées, copiées d'un coup (seulement celles qui ont changé). */
  backupAll: () => call<{ found: number; copied: number }>("saves_backup_all"),
  driveConnect: () => call<SyncStatus>("saves_drive_connect"),
  driveCancel: () => call<void>("saves_drive_cancel"),
  driveSync: () => call<SyncStatus>("saves_drive_sync"),
  /** Première synchronisation avec Google Drive terminée (après la connexion). */
  onDrive: async (cb: () => void): Promise<() => void> => {
    if (!isTauri()) return () => {};
    const { listen } = await import("@tauri-apps/api/event");
    return listen("saves://drive", () => cb());
  },
  driveDisconnect: () => call<SyncStatus>("saves_drive_disconnect"),
  /** Copie automatique faite, ou fichiers à confirmer, pour ce jeu. */
  onChanged: async (cb: (gameId: number) => void): Promise<() => void> => {
    if (!isTauri()) return () => {};
    const { listen } = await import("@tauri-apps/api/event");
    return listen<number>("saves://changed", (e) => cb(e.payload));
  },
};

/** Taille lisible (o, Ko, Mo, Go). */
export function formatSize(n: number): string {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} Ko`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} Mo`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} Go`;
}

export function formatDuration(seconds: number): string {
  if (seconds > 0 && seconds < 60) return "< 1 min";
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h === 0) return `${m} min`;
  return m ? `${h} h ${m.toString().padStart(2, "0")}` : `${h} h`;
}
