/**
 * Partage de l'accueil : un fichier `.ibxhome` (docs/HOME-SHARE.md) décrit l'accueil d'un joueur
 * sans rien qui soit propre à son PC. Une disposition enregistrée ne contient que des numéros
 * locaux (collection en base, jeu de la bibliothèque) ; ici chaque collection est décrite (nom,
 * couleur, style, jeux, images) et chaque jeu désigné par sa console et son titre.
 *
 * Données seules et fonctions pures : la lecture des réglages, les fichiers et l'archive sont dans
 * `homeShareIO.ts`. Tout fichier reçu passe par `parseShare` (rien n'en est repris tel quel), puis
 * la disposition obtenue par `normalizeLayout` comme n'importe quelle disposition enregistrée.
 */
import type { Game } from "@/domain/types";
import type { Collection, CollectionStyle, SmartRule } from "./extras";
import { MAX_IMAGE, TILE_SIZES, type GameVisual, type HomeLayout, type ImageScale, type Tile, type TileConfig, type TileSize, type TileType } from "./homeTiles";
import type { HomeBackground, HomeBlur } from "./settings";

export const HOME_SHARE_EXT = "ibxhome";
export const HOME_SHARE_FORMAT = 1;

/** Un jeu, tel qu'un autre PC peut le reconnaître : sa console et son titre. */
export interface GameRef { platform: string; title: string }

export type ShareArt = "logo" | "hero" | "icon";
const ARTS: ShareArt[] = ["logo", "hero", "icon"];

/** Style d'une collection qui a un sens ailleurs (ni numéros de jeux, ni dates de fichiers). */
export type ShareStyle = Pick<CollectionStyle, "rule" | "hideName" | "look" | "logoSize" | "shade" | "decor" | "decorSize" | "decorTurn" | "decorFlipX" | "decorFlipY" | "noColor">;

export interface ShareCollection {
  /** numéro de la collection chez l'auteur : relie les cases et les images du fichier (`art/<key>-<type>`) */
  key: number;
  name: string;
  color: string;
  style: ShareStyle;
  /** jeux de la collection, dans l'ordre affiché */
  games: GameRef[];
  /** l'auteur avait rangé ses jeux à la main : l'ordre est repris */
  ordered?: boolean;
  logoGame?: GameRef;
  heroGame?: GameRef;
  /** images de la collection présentes dans le fichier */
  art: ShareArt[];
}

export interface ShareTileConfig {
  collection?: number;
  game?: GameRef;
  visual?: GameVisual;
  image?: string;
  showName?: boolean;
  text?: string;
  scale?: ImageScale;
}

export interface ShareTile {
  id: string;
  type: TileType;
  size: TileSize;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  config?: ShareTileConfig;
}

export type ShareBackground =
  | { type: "random" }
  | { type: "platform"; platformId: string }
  | { type: "game"; game: GameRef }
  | { type: "preset"; id: string }
  /** image du fichier (`wallpaper`) */
  | { type: "file"; label?: string };

export interface HomeShare {
  format: 1;
  name: string;
  author?: string;
  createdAt: number;
  tiles: ShareTile[];
  channels?: string[];
  collections: ShareCollection[];
  /** absent : le fond d'origine d'iBox ; `null` : le fond général */
  background?: ShareBackground | null;
  blur?: HomeBlur;
  /** case « Ma collection » : vitrine ou étagères */
  showcase?: "vitrine" | "shelves";
}

// ——— reconnaître un jeu d'un PC à l'autre ———

// accents latins retirés, puis recomposition : les signes d'autres écritures (dakuten japonais) restent
const fold = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").normalize("NFC").toLowerCase();

/**
 * Titre réduit à ce qui le distingue : sans accents ni majuscules, sans mentions entre parenthèses
 * ou crochets (« (Europe) », « [!] »), sans ponctuation. Deux fichiers du même jeu donnent la même clé.
 */
export function titleKey(title: string): string {
  const base = fold(title);
  const bare = base.replace(/[([{][^)\]}]*[)\]}]/g, " ").replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return bare || base.replace(/\s+/g, " ").trim();
}

export const refOf = (g: Pick<Game, "platformId" | "title">): GameRef => ({ platform: g.platformId, title: g.title });
const refKey = (r: GameRef): string => `${r.platform}|${titleKey(r.title)}`;

const indexes = new WeakMap<readonly Game[], Map<string, Game>>();
/** Jeux de la bibliothèque par console et titre (calculé une fois par liste). Une version masquée renvoie à sa fiche. */
function gameIndex(games: readonly Game[]): Map<string, Game> {
  let index = indexes.get(games);
  if (!index) {
    index = new Map();
    for (const g of games) {
      const k = refKey(refOf(g));
      if (!index.has(k)) index.set(k, g);
    }
    for (const g of games) {
      for (const v of g.variants ?? []) {
        const k = refKey(refOf(v));
        if (!index.has(k)) index.set(k, g);
      }
    }
    indexes.set(games, index);
  }
  return index;
}

export const findGame = (games: readonly Game[], ref: GameRef): Game | undefined => gameIndex(games).get(refKey(ref));

const ABSENT = "absent|";
/**
 * Identifiant d'une case Jeu dont le jeu n'est pas dans la bibliothèque : la case reste à sa place,
 * vide, et se remplit d'elle-même le jour où le jeu est ajouté (`tileGame`).
 */
export const absentGameId = (r: GameRef): string => `${ABSENT}${r.platform}|${r.title}`;
export function absentRef(gameId: string | undefined): GameRef | null {
  if (!gameId?.startsWith(ABSENT)) return null;
  const rest = gameId.slice(ABSENT.length);
  const cut = rest.indexOf("|");
  return cut > 0 && cut < rest.length - 1 ? { platform: rest.slice(0, cut), title: rest.slice(cut + 1) } : null;
}

/** Le jeu d'une case Jeu : par son identifiant, ou par console et titre pour une case venue d'un accueil partagé. */
export function tileGame(games: readonly Game[], gameId: string | undefined): Game | undefined {
  if (!gameId) return undefined;
  const ref = absentRef(gameId);
  return ref ? findGame(games, ref) : games.find((g) => g.id === gameId);
}

// ——— exporter ———

export interface ShareSource {
  name: string;
  author?: string;
  now: number;
  layout: HomeLayout;
  collections: Collection[];
  styles: Record<number, CollectionStyle>;
  games: readonly Game[];
  background?: HomeBackground | null;
  blur?: HomeBlur;
  showcase?: "vitrine" | "shelves";
}

function shareStyle(s: CollectionStyle): ShareStyle {
  const out: ShareStyle = {};
  if (s.rule) out.rule = s.rule;
  if (s.hideName !== undefined) out.hideName = s.hideName;
  if (s.look) out.look = s.look;
  if (s.logoSize) out.logoSize = s.logoSize;
  if (s.shade) out.shade = s.shade;
  if (s.decor) out.decor = true;
  if (s.decorSize) out.decorSize = s.decorSize;
  if (s.decorTurn) out.decorTurn = s.decorTurn;
  if (s.decorFlipX) out.decorFlipX = true;
  if (s.decorFlipY) out.decorFlipY = true;
  if (s.noColor) out.noColor = true;
  return out;
}

/** L'accueil affiché → sa description partageable. Seules les collections posées sur l'accueil sont décrites. */
export function buildShare(src: ShareSource): HomeShare {
  const byId = new Map(src.games.map((g) => [g.id, g]));
  const byDb = new Map<number, Game>();
  for (const g of src.games) {
    if (g.dbId !== undefined) byDb.set(g.dbId, g);
    for (const v of g.variants ?? []) if (v.dbId !== undefined && !byDb.has(v.dbId)) byDb.set(v.dbId, v);
  }
  const gameRef = (id: string | undefined): GameRef | undefined => {
    const game = id ? byId.get(id) : undefined;
    return game ? refOf(game) : absentRef(id) ?? undefined;
  };
  const dbRef = (id: number | undefined): GameRef | undefined => {
    const game = id === undefined ? undefined : byDb.get(id);
    return game ? refOf(game) : undefined;
  };
  const local = new Map(src.collections.map((c) => [c.id, c]));
  const described = new Map<number, ShareCollection>();
  const describe = (c: Collection): void => {
    if (described.has(c.id)) return;
    const style = src.styles[c.id] ?? {};
    const members = new Set(c.gameIds);
    const first = (style.gameOrder ?? []).filter((id) => members.has(id));
    const placed = new Set(first);
    const games = [...first, ...c.gameIds.filter((id) => !placed.has(id))].map(dbRef).filter((r): r is GameRef => !!r);
    const out: ShareCollection = { key: c.id, name: c.name, color: c.color, style: shareStyle(style), games, art: [] };
    if (first.length) out.ordered = true;
    const logoGame = dbRef(style.logoGameId);
    const heroGame = dbRef(style.heroGameId);
    if (logoGame) out.logoGame = logoGame;
    if (heroGame) out.heroGame = heroGame;
    if (style.logoStamp) out.art.push("logo");
    if (style.heroStamp) out.art.push("hero");
    if (style.iconStamp) out.art.push("icon");
    described.set(c.id, out);
  };

  const tiles: ShareTile[] = [];
  for (const t of src.layout.tiles) {
    const out: ShareTile = { id: t.id, type: t.type, size: t.size };
    if (t.x !== undefined && t.y !== undefined) { out.x = t.x; out.y = t.y; }
    if (t.w !== undefined && t.h !== undefined) { out.w = t.w; out.h = t.h; }
    const config: ShareTileConfig = {};
    if (t.type === "collection" || t.type === "image") {
      const c = t.config?.collectionId === undefined ? undefined : local.get(t.config.collectionId);
      if (!c) continue;
      describe(c);
      config.collection = c.id;
      if (t.config?.scale) config.scale = t.config.scale;
    } else if (t.type === "game") {
      const game = gameRef(t.config?.gameId);
      if (!game) continue;
      config.game = game;
      if (t.config?.visual) config.visual = t.config.visual;
      if (t.config?.image) config.image = t.config.image;
      if (t.config?.showName !== undefined) config.showName = t.config.showName;
    } else if (t.type === "title" && t.config?.text) {
      config.text = t.config.text;
    }
    if (Object.keys(config).length) out.config = config;
    tiles.push(out);
  }

  const kept = new Set(tiles.map((t) => t.id));
  const channels = src.layout.channels?.filter((id) => kept.has(id));
  const share: HomeShare = {
    format: HOME_SHARE_FORMAT,
    name: src.name.trim().slice(0, 60) || "Accueil",
    createdAt: src.now,
    tiles,
    collections: [...described.values()],
  };
  if (src.author?.trim()) share.author = src.author.trim().slice(0, 40);
  if (channels?.length) share.channels = channels;
  const bg = src.background;
  if (bg === null) share.background = null;
  else if (bg?.type === "game") {
    const game = gameRef(bg.gameId);
    share.background = game ? { type: "game", game } : { type: "random" };
  } else if (bg?.type === "file") share.background = bg.label ? { type: "file", label: bg.label } : { type: "file" };
  else if (bg) share.background = bg;
  if (src.blur) share.blur = src.blur;
  if (src.showcase) share.showcase = src.showcase;
  return share;
}

// ——— lire un fichier reçu ———

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const whole = (v: unknown, min: number, max: number): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined);
const oneOf = <T extends string>(v: unknown, values: readonly T[]): T | undefined => (values.includes(v as T) ? (v as T) : undefined);

const MAX_TILES = 200;
const MAX_COLLECTIONS = 200;
const MAX_GAMES = 5000;
const PLATFORM = /^[a-z0-9_-]{1,40}$/i;
/** Image d'une case Jeu : embarquée (PNG, JPEG, WebP, GIF) ou adresse https. Rien d'autre. */
const IMAGE = /^(data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$|https:\/\/)/i;

function parseRef(v: unknown): GameRef | undefined {
  if (!isObject(v)) return undefined;
  const title = text(v.title, 200);
  return typeof v.platform === "string" && PLATFORM.test(v.platform) && title ? { platform: v.platform, title } : undefined;
}

function parseRule(v: unknown): SmartRule | undefined {
  if (!isObject(v)) return undefined;
  const kind = oneOf(v.kind, ["unplayed", "multiplayer", "genre", "platform"] as const);
  if (!kind) return undefined;
  const rule: SmartRule = { kind, value: typeof v.value === "string" ? v.value.slice(0, 80) : "" };
  const source = text(v.source, 40);
  if (source) rule.source = source;
  return rule;
}

function parseStyle(v: unknown): ShareStyle {
  const out: ShareStyle = {};
  if (!isObject(v)) return out;
  const rule = parseRule(v.rule);
  if (rule) out.rule = rule;
  if (typeof v.hideName === "boolean") out.hideName = v.hideName;
  const look = oneOf(v.look, ["fan", "hero", "grid", "plain"] as const);
  if (look) out.look = look;
  const sizes = ["s", "m", "l"] as const;
  const logoSize = oneOf(v.logoSize, sizes);
  if (logoSize) out.logoSize = logoSize;
  const shade = oneOf(v.shade, ["none", "light", "medium", "strong"] as const);
  if (shade) out.shade = shade;
  if (v.decor === true) out.decor = true;
  const decorSize = oneOf(v.decorSize, sizes);
  if (decorSize) out.decorSize = decorSize;
  const turn = whole(v.decorTurn, 0, 359);
  if (turn) out.decorTurn = turn;
  if (v.decorFlipX === true) out.decorFlipX = true;
  if (v.decorFlipY === true) out.decorFlipY = true;
  if (v.noColor === true) out.noColor = true;
  return out;
}

function parseCollection(v: unknown): ShareCollection | undefined {
  if (!isObject(v)) return undefined;
  const key = whole(v.key, 0, Number.MAX_SAFE_INTEGER);
  if (key === undefined) return undefined;
  const out: ShareCollection = {
    key,
    name: text(v.name, 60) ?? "Collection",
    color: typeof v.color === "string" && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : "#8CCDF1",
    style: parseStyle(v.style),
    games: (Array.isArray(v.games) ? v.games : []).slice(0, MAX_GAMES).map(parseRef).filter((r): r is GameRef => !!r),
    art: ARTS.filter((kind) => Array.isArray(v.art) && v.art.includes(kind)),
  };
  if (v.ordered === true) out.ordered = true;
  const logoGame = parseRef(v.logoGame);
  const heroGame = parseRef(v.heroGame);
  if (logoGame) out.logoGame = logoGame;
  if (heroGame) out.heroGame = heroGame;
  return out;
}

function parseTile(v: unknown, keys: Set<number>): ShareTile | undefined {
  if (!isObject(v) || typeof v.type !== "string" || !(v.type in TILE_SIZES)) return undefined;
  const type = v.type as TileType;
  const id = text(v.id, 40);
  if (!id) return undefined;
  const out: ShareTile = { id, type, size: oneOf(v.size, ["S", "M", "L", "XL"] as const) ?? "M" };
  const x = whole(v.x, 0, 11);
  const y = whole(v.y, 0, 999);
  if (x !== undefined && y !== undefined) { out.x = x; out.y = y; }
  const w = whole(v.w, 1, 12);
  const h = whole(v.h, 1, 100);
  if (w !== undefined && h !== undefined) { out.w = w; out.h = h; }
  const raw = isObject(v.config) ? v.config : {};
  const config: ShareTileConfig = {};
  if (type === "collection" || type === "image") {
    const key = whole(raw.collection, 0, Number.MAX_SAFE_INTEGER);
    if (key === undefined || !keys.has(key)) return undefined;
    config.collection = key;
    const scale = oneOf(raw.scale, ["s", "m", "l"] as const);
    if (scale) config.scale = scale;
  } else if (type === "game") {
    const game = parseRef(raw.game);
    if (!game) return undefined;
    config.game = game;
    const visual = oneOf(raw.visual, ["cover", "jacket", "logo", "hero", "image"] as const);
    if (visual) config.visual = visual;
    if (typeof raw.image === "string" && raw.image.length < MAX_IMAGE && IMAGE.test(raw.image)) config.image = raw.image;
    if (typeof raw.showName === "boolean") config.showName = raw.showName;
  } else if (type === "title") {
    const label = text(raw.text, 60);
    if (label) config.text = label;
  }
  if (Object.keys(config).length) out.config = config;
  return out;
}

function parseBackground(v: unknown): ShareBackground | null | undefined {
  if (v === null) return null;
  if (!isObject(v)) return undefined;
  if (v.type === "random") return { type: "random" };
  if (v.type === "platform" && typeof v.platformId === "string" && PLATFORM.test(v.platformId)) return { type: "platform", platformId: v.platformId };
  if (v.type === "preset" && typeof v.id === "string" && /^[a-z0-9_-]{1,60}$/i.test(v.id)) return { type: "preset", id: v.id };
  if (v.type === "game") {
    const game = parseRef(v.game);
    return game ? { type: "game", game } : { type: "random" };
  }
  if (v.type === "file") {
    const label = text(v.label, 80);
    return label ? { type: "file", label } : { type: "file" };
  }
  return undefined;
}

/**
 * Contenu d'un fichier reçu → description sûre. Tout champ est relu un par un : ce qui est inconnu
 * ou mal formé est ignoré, et le fichier entier est refusé s'il n'est pas un accueil iBox.
 */
export function parseShare(source: string): HomeShare {
  let raw: unknown;
  try { raw = JSON.parse(source); } catch { raw = null; }
  if (!isObject(raw) || typeof raw.format !== "number" || !Array.isArray(raw.tiles)) throw new Error("Ce fichier n'est pas un accueil iBox.");
  if (raw.format > HOME_SHARE_FORMAT) throw new Error("Cet accueil vient d'une version plus récente d'iBox. Mettez iBox à jour pour l'importer.");
  const collections = (Array.isArray(raw.collections) ? raw.collections : []).slice(0, MAX_COLLECTIONS).map(parseCollection).filter((c): c is ShareCollection => !!c);
  const keys = new Set(collections.map((c) => c.key));
  const seen = new Set<string>();
  const tiles: ShareTile[] = [];
  for (const item of raw.tiles.slice(0, MAX_TILES)) {
    const tile = parseTile(item, keys);
    if (!tile || seen.has(tile.id)) continue;
    seen.add(tile.id);
    tiles.push(tile);
  }
  if (!tiles.length) throw new Error("Cet accueil est vide.");
  const share: HomeShare = {
    format: HOME_SHARE_FORMAT,
    name: text(raw.name, 60) ?? "Accueil",
    createdAt: typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
    tiles,
    // une collection que plus aucune case ne montre n'est pas créée
    collections: collections.filter((c) => tiles.some((t) => t.config?.collection === c.key)),
  };
  const author = text(raw.author, 40);
  if (author) share.author = author;
  if (Array.isArray(raw.channels)) {
    const channels = [...new Set(raw.channels.filter((id): id is string => typeof id === "string" && seen.has(id)))];
    if (channels.length) share.channels = channels;
  }
  const background = parseBackground(raw.background);
  if (background !== undefined) share.background = background;
  const blur = oneOf(raw.blur, ["veryBlurred", "blurred", "soft", "light", "sharp"] as const);
  if (blur) share.blur = blur;
  const showcase = oneOf(raw.showcase, ["vitrine", "shelves"] as const);
  if (showcase) share.showcase = showcase;
  return share;
}

// ——— appliquer chez soi ———

export interface ImportTarget {
  games: readonly Game[];
  collections: Collection[];
  styles: Record<number, CollectionStyle>;
}

export interface PlannedCollection {
  source: ShareCollection;
  /** une collection du même nom existe déjà ici : elle est reprise telle qu'elle est */
  reuse?: number;
  /** jeux de la collection retrouvés ici (numéros en base), dans l'ordre de l'auteur */
  gameIds: number[];
  logoGameId?: number;
  heroGameId?: number;
}

export interface ImportSummary {
  tiles: number;
  media: number;
  collections: number;
  /** collections déjà présentes ici sous le même nom */
  reused: number;
  /** cases Jeu, et celles dont le jeu est dans la bibliothèque */
  games: number;
  gamesFound: number;
  /** titres des jeux absents (cases qui resteront vides) */
  missing: string[];
  background: boolean;
}

export interface ImportPlan {
  share: HomeShare;
  collections: PlannedCollection[];
  summary: ImportSummary;
}

/** Ce que donnera un accueil reçu sur ce PC, sans rien changer encore. */
export function planImport(share: HomeShare, target: ImportTarget): ImportPlan {
  const dbId = (ref: GameRef | undefined): number | undefined => (ref ? findGame(target.games, ref)?.dbId : undefined);
  const byName = new Map<string, number>();
  for (const c of target.collections) {
    const name = fold(c.name).trim();
    if (!target.styles[c.id]?.decor && !byName.has(name)) byName.set(name, c.id);
  }
  const collections = share.collections.map((source): PlannedCollection => {
    const reuse = source.style.decor ? undefined : byName.get(fold(source.name).trim());
    const gameIds = [...new Set(source.games.map(dbId).filter((id): id is number => id !== undefined))];
    const planned: PlannedCollection = { source, gameIds };
    if (reuse !== undefined) planned.reuse = reuse;
    const logoGameId = dbId(source.logoGame);
    const heroGameId = dbId(source.heroGame);
    if (logoGameId !== undefined) planned.logoGameId = logoGameId;
    if (heroGameId !== undefined) planned.heroGameId = heroGameId;
    return planned;
  });
  const gameTiles = share.tiles.filter((t) => t.type === "game" && t.config?.game);
  const missing = gameTiles.filter((t) => !findGame(target.games, t.config!.game!)).map((t) => t.config!.game!.title);
  return {
    share,
    collections,
    summary: {
      tiles: share.tiles.length,
      media: collections.filter((c) => c.source.style.decor).length,
      collections: collections.filter((c) => !c.source.style.decor).length,
      reused: collections.filter((c) => c.reuse !== undefined).length,
      games: gameTiles.length,
      gamesFound: gameTiles.length - missing.length,
      missing: [...new Set(missing)],
      background: share.background !== undefined && share.background !== null,
    },
  };
}

/** Style d'une collection créée depuis un accueil reçu ; `art` : ses images réellement présentes dans le fichier. */
export function importedStyle(planned: PlannedCollection, art: readonly ShareArt[], now: number): CollectionStyle {
  const style: CollectionStyle = { ...planned.source.style };
  if (planned.source.ordered && planned.gameIds.length) style.gameOrder = planned.gameIds;
  if (planned.logoGameId !== undefined) style.logoGameId = planned.logoGameId;
  if (planned.heroGameId !== undefined) style.heroGameId = planned.heroGameId;
  if (art.includes("logo")) style.logoStamp = now;
  if (art.includes("hero")) style.heroStamp = now;
  if (art.includes("icon")) style.iconStamp = now;
  return style;
}

/**
 * Disposition d'un accueil reçu, avec les numéros de ce PC. `ids` : collection du fichier →
 * collection d'ici (créée ou reprise). Un jeu absent garde sa case, vide. Les collections déjà
 * présentes ici et que l'accueil reçu ne montre pas sont notées comme retirées : elles ne
 * s'invitent pas dans la composition, et restent à portée par « Ajouter ».
 */
export function importedLayout(share: HomeShare, ids: ReadonlyMap<number, number>, games: readonly Game[], existing: readonly number[]): HomeLayout {
  const tiles: Tile[] = [];
  for (const t of share.tiles) {
    const config: TileConfig = {};
    if (t.type === "collection" || t.type === "image") {
      const id = t.config?.collection === undefined ? undefined : ids.get(t.config.collection);
      if (id === undefined) continue;
      config.collectionId = id;
      if (t.config?.scale) config.scale = t.config.scale;
    } else if (t.type === "game") {
      const ref = t.config?.game;
      if (!ref) continue;
      config.gameId = findGame(games, ref)?.id ?? absentGameId(ref);
      if (t.config?.visual) config.visual = t.config.visual;
      if (t.config?.image) config.image = t.config.image;
      if (t.config?.showName !== undefined) config.showName = t.config.showName;
    } else if (t.type === "title" && t.config?.text) {
      config.text = t.config.text;
    }
    const tile: Tile = { id: t.id, type: t.type, size: t.size };
    if (Object.keys(config).length) tile.config = config;
    if (t.x !== undefined && t.y !== undefined) { tile.x = t.x; tile.y = t.y; }
    if (t.w !== undefined && t.h !== undefined) { tile.w = t.w; tile.h = t.h; }
    tiles.push(tile);
  }
  const shown = new Set(tiles.map((t) => t.config?.collectionId));
  const kept = new Set(tiles.map((t) => t.id));
  const channels = share.channels?.filter((id) => kept.has(id));
  return {
    version: 1,
    tiles,
    hiddenCollections: existing.filter((id) => !shown.has(id)),
    ...(channels?.length ? { channels } : {}),
  };
}

/** Fond d'un accueil reçu, pour ce PC ; `stamp` date l'image du fichier une fois copiée. */
export function importedBackground(share: HomeShare, games: readonly Game[], stamp: number, wallpaper: boolean): HomeBackground | null | undefined {
  const bg = share.background;
  if (bg === undefined || bg === null) return bg;
  if (bg.type === "game") {
    const game = findGame(games, bg.game);
    return game ? { type: "game", gameId: game.id } : { type: "random" };
  }
  if (bg.type === "file") {
    if (!wallpaper) return { type: "random" };
    return bg.label ? { type: "file", stamp, label: bg.label } : { type: "file", stamp };
  }
  return bg;
}

/** Ce qu'il faut pour revenir à l'accueil d'avant un import (gardé côté natif, `homeShareIO.ts`). */
export interface HomeBefore {
  at: number;
  /** nom de l'accueil importé */
  name: string;
  layout?: HomeLayout;
  background?: HomeBackground | null;
  blur?: HomeBlur;
  showcase?: "vitrine" | "shelves";
  /** collections et médias créés par l'import : retirés au retour */
  created: number[];
}
