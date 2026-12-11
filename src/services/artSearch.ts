import { invoke } from "@tauri-apps/api/core";

/**
 * Recherche d'images commune à tous les sélecteurs d'iBox (logo et fond de collection, icône,
 * médias et fonds de l'accueil, bannière et photo de profil, case Console de l'accueil…).
 *
 * Règle (1.0.65) : un seul champ cherche partout à la fois. Le catalogue d'illustrations iiDB
 * passe toujours en tête, toutes ses familles d'images utiles à l'endroit (jamais les captures
 * d'écran ni les sons) ; les images des autres sources (SteamGridDB) suivent dans la même grille.
 * À l'écran : une rangée de résultats, des onglets de famille, une grille. Jamais le nom d'un service.
 */

/** Ce que cherche l'endroit qui ouvre la recherche. */
export type ArtWant = "logo" | "hero" | "icon" | "cover" | "avatar" | "platform";

/** Image choisie : adresse d'origine et aperçu léger. */
export interface ArtPic {
  url: string;
  thumb: string;
  /** type d'image (catalogue) ou famille (autres sources), pour la mise en forme */
  type?: string;
}

export interface CatalogGame { id: number; name: string; year?: number | null; platform?: string | null; thumb?: string | null; assets: number }
export interface CatalogPlatform { id: number; name: string; consoleId?: string | null; thumb?: string | null; assets: number }
export interface CatalogLicence { id: number; name: string; iconUrl?: string | null; games?: number | null }
export interface CatalogHits { games: CatalogGame[]; platforms: CatalogPlatform[]; licences: CatalogLicence[] }

/** Cible dont on montre les images : un jeu, une console ou une licence du catalogue. */
export type CatalogTarget =
  | { kind: "game"; id: number; name: string }
  | { kind: "platform"; id: number; name: string }
  | { kind: "licence"; id: number; name: string };

interface RawArtwork { id: number; type: string; url: string; thumbnailUrl?: string | null; resolution?: string | null; displayName?: string | null; region?: string | null }
export interface ArtGroup { type: string; items: RawArtwork[]; total: number }

/** Jeu d'une autre source (SteamGridDB). */
export interface OtherHit { id: number; name: string }

/** Familles d'images de chaque cible, comme le catalogue les range (jamais captures ni sons). */
const TYPES: Record<CatalogTarget["kind"], string[]> = {
  game: ["iisu_boxart", "boxart", "icon", "logo", "banner", "hero"],
  platform: ["platform_icon", "platform_logo", "platform_hero", "platform_border"],
  licence: ["collection_icon"],
};

/** Familles dans l'ordre préféré pour chaque usage. */
const ORDER: Record<ArtWant, string[]> = {
  logo: ["logo", "platform_logo", "icon", "collection_icon", "platform_icon", "iisu_boxart"],
  hero: ["hero", "banner", "platform_hero", "platform_border"],
  icon: ["icon", "collection_icon", "platform_icon", "iisu_boxart", "logo", "platform_logo"],
  cover: ["iisu_boxart", "boxart", "icon"],
  avatar: ["icon", "iisu_boxart", "collection_icon", "platform_icon", "boxart"],
  platform: ["platform_icon", "platform_logo", "platform_border", "icon", "logo", "iisu_boxart", "collection_icon"],
};

/** Familles qui n'ont rien à faire à cet endroit (un fond large dans une case carrée…). */
const UNFIT: Record<ArtWant, string[]> = {
  logo: ["banner", "hero", "platform_hero", "platform_border"],
  hero: ["icon", "collection_icon", "platform_icon"],
  icon: ["banner", "hero", "platform_hero"],
  cover: ["banner", "hero", "platform_hero"],
  avatar: ["banner", "hero", "platform_hero", "platform_border"],
  platform: ["banner", "hero", "platform_hero"],
};

/** Familles jamais proposées comme image. */
export const EXCLUDED_TYPES = new Set(["screenshot", "soundbite"]);

/** Familles à demander pour une cible, la plus utile d'abord. */
export function typesFor(kind: CatalogTarget["kind"], want: ArtWant): string[] {
  const pref = ORDER[want];
  const rank = (t: string) => (pref.includes(t) ? pref.indexOf(t) : pref.length);
  return TYPES[kind]
    .filter((t) => !EXCLUDED_TYPES.has(t) && !UNFIT[want].includes(t))
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i)
    .map(({ t }) => t);
}

/** Première cible à ouvrir : une console pour une case Console, sinon un jeu, une console, une licence. */
export function defaultTarget(hits: CatalogHits, want: ArtWant): CatalogTarget | null {
  const g = hits.games[0];
  const p = hits.platforms[0];
  const l = hits.licences[0];
  const game = g && ({ kind: "game", id: g.id, name: g.name } as const);
  const platform = p && ({ kind: "platform", id: p.id, name: p.name } as const);
  const licence = l && ({ kind: "licence", id: l.id, name: l.name } as const);
  const order = want === "platform" ? [platform, game, licence] : want === "icon" ? [game, licence, platform] : [game, platform, licence];
  return order.find(Boolean) ?? null;
}

/** Familles demandées aux autres sources pour cet usage, la plus utile d'abord ; vide : rien de pertinent. */
export function otherKinds(want: ArtWant): ("logo" | "hero" | "icon" | "grid")[] {
  switch (want) {
    case "logo": return ["logo", "icon"];
    case "hero": return ["hero"];
    case "icon": return ["icon", "logo", "grid"];
    case "avatar": return ["icon", "grid"];
    case "cover": return ["grid", "icon"];
    case "platform": return [];
  }
}

/** Onglet où rangent les images des autres sources : celui de la même famille du catalogue. */
export function tabOf(type: string): string {
  switch (type) {
    case "iisu_boxart": case "boxart": case "grid": return "cover";
    case "icon": case "platform_icon": case "collection_icon": return "icon";
    case "logo": case "platform_logo": return "logo";
    case "hero": case "platform_hero": return "hero";
    default: return type;
  }
}

/** Nom court d'un onglet. */
export const TAB_LABEL: Record<string, string> = {
  icon: "Icônes",
  logo: "Logos",
  cover: "Jaquettes",
  hero: "Fonds",
  banner: "Bannières",
  platform_border: "Cadres",
};

/** Forme de l'aperçu : large (fonds), logo, haute (jaquettes) ou carrée. */
export function shapeOf(type: string | undefined): "wide" | "logo" | "square" | "tall" {
  if (!type) return "square";
  if (["hero", "banner", "platform_hero"].includes(type)) return "wide";
  if (type === "logo" || type === "platform_logo") return "logo";
  if (type === "boxart" || type === "grid" || type === "iisu_boxart") return "tall";
  return "square";
}

export const toPic = (a: RawArtwork): ArtPic => ({ url: a.url, thumb: a.thumbnailUrl ?? a.url, type: a.type });

export interface IconPage { icons: { url: string; thumb: string }[]; nextOffset: number | null }

export const artSearchApi = {
  catalog: (q: string) => invoke<CatalogHits>("art_iidb_search", { q }),
  /** Une famille à la fois : chaque onglet apparaît dès qu'il est prêt. */
  images: async (t: CatalogTarget, type: string) => (await invoke<ArtGroup[]>("art_iidb_images", { kind: t.kind, id: t.id, types: [type] }))[0] ?? null,
  others: (q: string) => invoke<OtherHit[]>("avatar_steam_search", { query: q }),
  otherImages: (id: number, kind: string) => invoke<{ url: string; thumb: string }[]>("collection_sgdb_images", { id, kind }),
  /** Toutes les icônes de licence, page par page. */
  browseIcons: (offset: number) => invoke<IconPage>("collection_iidb_browse", { offset }),
};

/** L'erreur vient-elle d'une clé du catalogue absente ? (le reste de la recherche continue) */
export const isMissingKey = (e: unknown) => /clé des illustrations/.test(String(e));

// ——— Images récentes : les dernières choisies, partout dans iBox, pour les reprendre d'un geste ———
const RECENT_KEY = "ibox.art.recent";
const RECENT_MAX = 24;

export const recentArt = {
  list(): ArtPic[] {
    try {
      const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
      return Array.isArray(raw) ? raw.filter((p): p is ArtPic => !!p && typeof p.url === "string" && typeof p.thumb === "string").slice(0, RECENT_MAX) : [];
    } catch { return []; }
  },
  push(pic: ArtPic) {
    if (!/^https:\/\//.test(pic.url)) return;
    const next = [{ url: pic.url, thumb: pic.thumb, type: pic.type }, ...recentArt.list().filter((p) => p.url !== pic.url)].slice(0, RECENT_MAX);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* stockage plein : sans importance */ }
  },
};
