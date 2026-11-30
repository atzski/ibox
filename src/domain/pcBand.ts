import type { Game } from "./types";

/**
 * Bandeau noir en haut de la jaquette d'un boîtier PC : « PC », le support (« DVD-ROM ») et la
 * boutique (« STEAM »). Réglable par jeu dans « Images du jeu » (réglage `pcBands`, par identifiant
 * de jeu) : retiré, autre support, autre boutique ou aucune. Fonctions pures, testées.
 */
export type PcBandMedia = "dvd" | "cd" | "bluray" | "none";

export interface PcBand {
  /** bandeau retiré : la jaquette occupe toute la face */
  hidden?: boolean;
  /** support affiché au milieu (absent : DVD-ROM) */
  media?: PcBandMedia;
  /** boutique affichée à droite : « auto » ou absent = celle du jeu, « none » = aucune, sinon un identifiant de `PC_STORE_NAMES` */
  store?: string;
}

export const PC_BAND_MEDIA: Record<PcBandMedia, string | null> = { dvd: "DVD-ROM", cd: "CD-ROM", bluray: "Blu-ray", none: null };

/** Boutiques PC (identifiant de source → nom affiché). */
export const PC_STORE_NAMES: Record<string, string> = {
  steam: "Steam", "steam-family": "Steam", epic: "Epic Games", gog: "GOG", ubisoft: "Ubisoft Connect", ea: "EA app",
  xbox: "Xbox", battlenet: "Battle.net", rockstar: "Rockstar", riot: "Riot Games", rsi: "RSI", itch: "itch.io",
};

/** Boutiques proposées dans le réglage (sans doublon de nom). */
export const PC_BAND_STORES = Object.keys(PC_STORE_NAMES).filter((id) => id !== "steam-family");

/** Boutiques du jeu, la préférée d'abord. */
export function pcStores(game: Pick<Game, "pcInstalls">): string[] {
  const list = [...(game.pcInstalls ?? [])].sort((a, b) => Number(b.preferred) - Number(a.preferred));
  return [...new Set(list.map((i) => PC_STORE_NAMES[i.source]).filter((n): n is string => !!n))];
}

/** Ce que le bandeau affiche, ou `null` s'il est retiré. Application Android : bandeau fixe. */
export function bandLabels(game: Pick<Game, "platformId" | "pcInstalls" | "pcBand">): { mark: string; media: string | null; store: string | null } | null {
  if (game.platformId === "android") return { mark: "ANDROID", media: "APPLICATION", store: pcStores(game)[0] ?? null };
  const b = game.pcBand ?? {};
  if (b.hidden) return null;
  const store = !b.store || b.store === "auto" ? (pcStores(game)[0] ?? null) : b.store === "none" ? null : (PC_STORE_NAMES[b.store] ?? null);
  return { mark: "PC", media: PC_BAND_MEDIA[b.media ?? "dvd"], store };
}

/** Mention du support au dos et sur le disque (« PC DVD-ROM », « PC » sans support). */
export function mediaMention(game: Pick<Game, "platformId" | "pcBand">): string {
  if (game.platformId === "android") return "ANDROID";
  const media = PC_BAND_MEDIA[game.pcBand?.media ?? "dvd"];
  return media ? `PC ${media.toUpperCase()}` : "PC";
}

/** Réglage par défaut (rien à mémoriser) ? */
export function isDefaultBand(b: PcBand | undefined): boolean {
  return !b || (!b.hidden && (b.media ?? "dvd") === "dvd" && (b.store ?? "auto") === "auto");
}

/** Morceau de la clé de cache des jaquettes : change avec le réglage. */
export function bandStamp(b: PcBand | undefined): string {
  return isDefaultBand(b) ? "" : `${b!.hidden ? "x" : ""}${b!.media ?? "dvd"}:${b!.store ?? "auto"}`;
}
