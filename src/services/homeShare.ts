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
import { COVER, GAME_VISUALS, MAX_COVER, MAX_IMAGE, TILE_SIZES, cleanGameArt, type GameVisual, type HomeLayout, type ImageScale, type Tile, type TileConfig, type TileSize, type TileType } from "./homeTiles";
import type { CollectionBackground, HomeBackground, HomeBlur, SettingsState } from "./settings";
import { PALETTES, paletteId } from "@/theme/appThemes";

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
  /** jaquette du jeu (petit JPEG embarqué), pour qui ne l'a pas */
  cover?: string;
  /** mur d'iBox Community : l'image choisie est dans le zip joint (`tile/<id>`), remise dans `image` à la réception */
  imageFile?: true;
  text?: string;
  scale?: ImageScale;
  /** case Jeu personnalisée (carte, icône, autre jaquette) : adresses https ou mots-clés */
  bg?: string;
  logo?: string;
  logoSize?: ImageScale;
  icon?: string;
  jacket?: string;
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

/** Apparence d'iBox qui part avec l'accueil (Paramètres › Apparence), sans ce qui tient à l'appareil. */
export interface ShareLook {
  theme?: "light" | "dark" | "system";
  /** palette à soi (celle d'avant le pack s'il y en a un) */
  palette?: string;
  uiScale?: number;
  backgroundStyle?: "ambient" | "calm";
  backdropVisibility?: number;
  clearSheet?: boolean;
  consoleFrames?: boolean;
  classicCases?: boolean;
  animatedBackground?: boolean;
  /** bibliothèque : vue, recul de la grille, tri */
  libraryView?: "grid" | "shelf";
  coverZoom?: number;
  librarySort?: "alpha" | "added" | "played";
}

/** Pack de thème actif à l'export : son nom seulement, le pack lui-même ne voyage pas. */
export interface SharePack {
  id: string;
  name: string;
}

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
  /** image derrière les étagères de Ma collection (`shelf` dans l'archive pour une image du PC) ; absente : au hasard */
  shelf?: Exclude<ShareBackground, { type: "preset" }>;
  /** apparence (absente des fichiers d'avant la 1.0.60) */
  look?: ShareLook;
  /** pack de thème ; `null` : thème par défaut ; absent : non précisé */
  pack?: SharePack | null;
  /** musique des menus jointe au fichier (`music.<ext>`), avec le nom de son fichier d'origine */
  music?: { name?: string };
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
  look?: ShareLook;
  pack?: SharePack | null;
  music?: { name?: string } | null;
  shelf?: CollectionBackground;
}

/** Apparence de ce PC telle qu'elle part dans un accueil exporté. */
export function lookOf(s: Pick<SettingsState, "theme" | "appTheme" | "themePack" | "paletteBeforePack" | "uiScale" | "backgroundStyle" | "backdropVisibility" | "clearSheet" | "consoleFrames" | "classicCases" | "animatedBackground" | "libraryView" | "coverZoom" | "librarySort">): ShareLook {
  const look: ShareLook = { theme: s.theme, uiScale: s.uiScale, consoleFrames: s.consoleFrames, animatedBackground: s.animatedBackground, libraryView: s.libraryView, librarySort: s.librarySort };
  if (s.coverZoom !== undefined) look.coverZoom = s.coverZoom;
  const saved = s.themePack ? s.paletteBeforePack : s.appTheme;
  const palette = saved ? paletteId(saved) : saved;
  if (palette && PALETTES.some((t) => t.id === palette)) look.palette = palette;
  // un fond « image » tient à une image de ce PC : il ne part pas
  if (s.backgroundStyle !== "image") look.backgroundStyle = s.backgroundStyle;
  if (s.backdropVisibility !== undefined) look.backdropVisibility = s.backdropVisibility;
  if (s.clearSheet !== undefined) look.clearSheet = s.clearSheet;
  if (s.classicCases !== undefined) look.classicCases = s.classicCases;
  return look;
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
      if (t.config) Object.assign(config, cleanGameArt({ ...t.config }));
      // jeu absent ici aussi : la jaquette reçue repart avec lui
      if (t.config?.cover) config.cover = t.config.cover;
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
  const shelf = src.shelf;
  if (shelf && shelf.type !== "random") {
    if (shelf.type === "game") {
      const game = gameRef(shelf.gameId);
      if (game) share.shelf = { type: "game", game };
    } else if (shelf.type === "file") share.shelf = shelf.label ? { type: "file", label: shelf.label } : { type: "file" };
    else share.shelf = shelf;
  }
  if (src.look) share.look = src.look;
  if (src.pack !== undefined) share.pack = src.pack ? { id: src.pack.id.slice(0, 80), name: src.pack.name.trim().slice(0, 60) || src.pack.id.slice(0, 60) } : null;
  if (src.music) share.music = src.music.name ? { name: src.music.name.slice(0, 120) } : {};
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
  const kind = oneOf(v.kind, ["unplayed", "multiplayer", "genre", "platform", "dualScreen"] as const);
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
    const visual = oneOf(raw.visual, GAME_VISUALS);
    if (visual) config.visual = visual;
    Object.assign(config, cleanGameArt(raw));
    if (typeof raw.image === "string" && raw.image.length < MAX_IMAGE && IMAGE.test(raw.image)) config.image = raw.image;
    if (typeof raw.showName === "boolean") config.showName = raw.showName;
    if (typeof raw.cover === "string" && raw.cover.length < MAX_COVER && COVER.test(raw.cover)) config.cover = raw.cover;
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

const flag = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);
const within = (v: unknown, min: number, max: number): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined);

function parseLook(v: unknown): ShareLook | undefined {
  if (!isObject(v)) return undefined;
  const look: ShareLook = {};
  const theme = oneOf(v.theme, ["light", "dark", "system"] as const);
  if (theme) look.theme = theme;
  // accueil partagé avant décembre 2026 : une palette retirée mène à la plus proche
  if (typeof v.palette === "string" && PALETTES.some((t) => t.id === paletteId(v.palette as string))) look.palette = paletteId(v.palette);
  const scale = within(v.uiScale, 0.9, 1.25);
  if (scale !== undefined) look.uiScale = scale;
  const bg = oneOf(v.backgroundStyle, ["ambient", "calm"] as const);
  if (bg) look.backgroundStyle = bg;
  const veil = within(v.backdropVisibility, 0, 1);
  if (veil !== undefined) look.backdropVisibility = veil;
  for (const key of ["clearSheet", "consoleFrames", "classicCases", "animatedBackground"] as const) {
    const b = flag(v[key]);
    if (b !== undefined) look[key] = b;
  }
  const view = oneOf(v.libraryView, ["grid", "shelf"] as const);
  if (view) look.libraryView = view;
  if (typeof v.coverZoom === "number" && Number.isFinite(v.coverZoom)) look.coverZoom = Math.round(Math.min(4, Math.max(0, v.coverZoom)));
  const sort = oneOf(v.librarySort, ["alpha", "added", "played"] as const);
  if (sort) look.librarySort = sort;
  return Object.keys(look).length ? look : undefined;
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
  const shelf = parseBackground(raw.shelf);
  if (shelf && shelf.type !== "preset" && shelf.type !== "random") share.shelf = shelf;
  const look = parseLook(raw.look);
  if (look) share.look = look;
  if (raw.pack === null) share.pack = null;
  else if (isObject(raw.pack)) {
    const id = text(raw.pack.id, 80);
    if (id && !/[\\/:]/.test(id)) share.pack = { id, name: text(raw.pack.name, 60) ?? id };
  }
  if (isObject(raw.music)) {
    const name = text(raw.music.name, 120);
    share.music = name ? { name } : {};
  }
  return share;
}

// ——— mur d'iBox Community ———

/**
 * Accueil tel qu'il part dans le mur avec ses fichiers joints (images des collections et des cases
 * Décoration, fond, étagères : zip lu sur le disque par iBox) : seule la musique reste sur le PC.
 */
export function wallShare(share: HomeShare): HomeShare {
  const out: HomeShare = { ...share };
  delete out.music;
  return out;
}

/**
 * Images de PC posées sur des cases Jeu (data URL, jusqu'à 1,5 Mo chacune) sorties de la description
 * d'un accueil du mur, qui fait 256 Ko au plus : elles partent dans le zip joint (`tile/<id>`).
 */
export function detachTileImages(share: HomeShare): { share: HomeShare; images: { id: string; data: string }[] } {
  const images: { id: string; data: string }[] = [];
  const tiles = share.tiles.map((t): ShareTile => {
    const image = t.config?.image;
    if (t.type !== "game" || !image?.startsWith("data:image/") || !/^[A-Za-z0-9_-]{1,40}$/.test(t.id)) return t;
    images.push({ id: t.id, data: image });
    const config: ShareTileConfig = { ...t.config, imageFile: true };
    delete config.image;
    return { ...t, config };
  });
  return { share: { ...share, tiles }, images };
}

/** Jaquettes jointes aux cases Jeu : leur poids total reste sous cette limite (la description du mur fait 256 Ko au plus). */
export const COVERS_BUDGET = 150_000;

/**
 * Pose sur chaque case Jeu la jaquette de son jeu (`cover(game)` : petit JPEG en data URL, ou null), dans
 * l'ordre de lecture et dans la limite de `budget` octets. Une case qui a déjà la sienne la garde.
 */
export async function withCovers(share: HomeShare, games: readonly Game[], cover: (game: Game) => Promise<string | null>, budget = COVERS_BUDGET): Promise<HomeShare> {
  let left = budget;
  const tiles: ShareTile[] = [];
  for (const t of share.tiles) {
    const ref = t.type === "game" ? t.config?.game : undefined;
    const game = ref && !t.config?.cover ? findGame(games, ref) : undefined;
    const url = game ? await cover(game).catch(() => null) : null;
    if (url && COVER.test(url) && url.length < MAX_COVER && url.length <= left) {
      left -= url.length;
      tiles.push({ ...t, config: { ...t.config, cover: url } });
    } else tiles.push(t);
  }
  return { ...share, tiles };
}

/**
 * Accueil tel qu'il part dans le mur d'iBox Community : sans rien de lourd ni rien qui renvoie à un
 * fichier du PC (fond ou étagères en image, musique, images des collections). iNetbox applique la même règle.
 */
export function lightShare(share: HomeShare): HomeShare {
  const light: HomeShare = { ...share, collections: share.collections.map((c) => ({ ...c, art: [] })) };
  delete light.music;
  if (light.background?.type === "file") delete light.background;
  if (light.shelf?.type === "file") delete light.shelf;
  return light;
}

/** Jeux posés sur un accueil (cases Jeu, collections, logos et images de collection), chacun une fois. */
export function sharedGames(share: Pick<HomeShare, "tiles" | "collections">): GameRef[] {
  const seen = new Map<string, GameRef>();
  const add = (r?: GameRef) => { if (r && !seen.has(refKey(r))) seen.set(refKey(r), r); };
  for (const t of share.tiles) add(t.config?.game);
  for (const c of share.collections) { c.games.forEach(add); add(c.logoGame); add(c.heroGame); }
  return [...seen.values()];
}

/** « X de vos jeux sur Y » : combien des jeux d'un accueil partagé sont dans la bibliothèque. */
export function ownedGames(share: Pick<HomeShare, "tiles" | "collections">, games: readonly Game[]): { owned: number; total: number } {
  const refs = sharedGames(share);
  return { owned: refs.filter((r) => findGame(games, r)).length, total: refs.length };
}

// ——— appliquer chez soi ———

export interface ImportTarget {
  games: readonly Game[];
  collections: Collection[];
  styles: Record<number, CollectionStyle>;
  /** packs de thème installés ici */
  packs?: readonly SharePack[];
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
  /** image des étagères de Ma collection */
  shelf: boolean;
  /** l'apparence d'iBox est dans le fichier */
  look: boolean;
  /** pack de l'accueil : son nom et, s'il est installé ici, son identifiant d'ici ; `null` : thème par défaut */
  pack?: { name: string; installed?: string } | null;
  /** musique des menus jointe (nom de son fichier d'origine, ou chaîne vide) ; absente : pas de musique */
  music?: string;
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
      shelf: !!share.shelf,
      look: !!share.look,
      ...(share.pack === undefined ? {} : { pack: share.pack === null ? null : { name: share.pack.name, ...installedPack(share.pack, target.packs ?? []) } }),
      ...(share.music ? { music: share.music.name ?? "" } : {}),
    },
  };
}

/** Le même pack, installé ici : même identifiant, sinon même nom. */
function installedPack(pack: SharePack, here: readonly SharePack[]): { installed?: string } {
  const hit = here.find((p) => p.id === pack.id) ?? here.find((p) => fold(p.name).trim() === fold(pack.name).trim());
  return hit ? { installed: hit.id } : {};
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
      const here = findGame(games, ref);
      config.gameId = here?.id ?? absentGameId(ref);
      // jaquette de l'auteur gardée seulement pour un jeu absent : elle tient sa place en attendant
      if (!here && t.config?.cover) config.cover = t.config.cover;
      if (t.config?.visual) config.visual = t.config.visual;
      if (t.config?.image) config.image = t.config.image;
      if (t.config?.showName !== undefined) config.showName = t.config.showName;
      if (t.config) Object.assign(config, cleanGameArt({ ...t.config }));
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

/** Image des étagères de Ma collection d'un accueil reçu, pour ce PC ; `shelf` : l'image du fichier a été copiée. */
export function importedShelf(share: HomeShare, games: readonly Game[], stamp: number, shelf: boolean): CollectionBackground | undefined {
  const bg = share.shelf;
  if (!bg) return undefined;
  if (bg.type === "game") {
    const game = findGame(games, bg.game);
    return game ? { type: "game", gameId: game.id } : { type: "random" };
  }
  if (bg.type === "file") {
    if (!shelf) return { type: "random" };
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
  /** image des étagères de Ma collection d'avant (absente : elle n'a pas été remplacée) */
  shelf?: CollectionBackground | null;
  /** apparence, pack et musique d'avant, quand l'import les a remplacés */
  look?: ShareLook;
  pack?: string | null;
  menuMusic?: { file: string | null; name: string | null };
  /** musique copiée par l'import : oubliée au retour */
  importedMusic?: string;
  /** collections et médias créés par l'import : retirés au retour */
  created: number[];
  /** images posées par l'import sur des collections d'ici reprises par leur nom : retirées au retour */
  reusedArt?: { id: number; kinds: ShareArt[] }[];
}

const STAMP = { logo: "logoStamp", hero: "heroStamp", icon: "iconStamp" } as const;

/**
 * Collection d'ici reprise par son nom (« Pokémon ») : elle prend les images du fichier qui lui manquent
 * (une icône iiDB choisie là-bas, par exemple) et garde celles qu'elle a déjà.
 */
export function missingArt(planned: PlannedCollection, style: CollectionStyle | undefined): ShareArt[] {
  if (planned.reuse === undefined) return [];
  return planned.source.art.filter((kind) => !style?.[STAMP[kind]]);
}

/** Style d'une collection reprise, avec les images reçues (`art`) datées de `now`. */
export function withArt(style: CollectionStyle | undefined, art: readonly ShareArt[], now: number): CollectionStyle {
  const out: CollectionStyle = { ...style };
  for (const kind of art) out[STAMP[kind]] = now;
  return out;
}

/** Retire d'un style les images posées par un import (retour à l'accueil d'avant). */
export function withoutArt(style: CollectionStyle | undefined, art: readonly ShareArt[]): CollectionStyle {
  const out: CollectionStyle = { ...style };
  for (const kind of art) delete out[STAMP[kind]];
  return out;
}

// ——— choix des jeux (images et manuels choisis à la main, `game_choices.rs`) ———

/** Un jeu de `games.json`, tel que le natif l'a relu et vérifié. */
export interface SharedGameChoice {
  platform: string;
  title: string;
  media: { kind: string; source: string; url?: string }[];
  manual?: { type: "file" | "source" | "none" };
}

/** Ce que les choix des jeux d'un fichier donneront ici. */
export interface GameChoicesPlan {
  /** jeu du fichier (sa place dans la liste) → jeu de la bibliothèque */
  targets: { key: number; gameId: number }[];
  /** jeux du fichier qui ont des choix */
  total: number;
  /** images et manuels pour les jeux retrouvés */
  images: number;
  manuals: number;
}

/** Retrouve ici les jeux d'un `games.json` reçu (console et titre, comme les cases Jeu). Un jeu d'ici ne reçoit qu'une fois. */
export function planGameChoices(choices: readonly SharedGameChoice[], games: readonly Game[]): GameChoicesPlan {
  const plan: GameChoicesPlan = { targets: [], total: 0, images: 0, manuals: 0 };
  const taken = new Set<number>();
  choices.forEach((c, key) => {
    if (!c.platform || !c.title) return;
    plan.total += 1;
    const dbId = findGame(games, { platform: c.platform, title: c.title })?.dbId;
    if (dbId === undefined || taken.has(dbId)) return;
    taken.add(dbId);
    plan.targets.push({ key, gameId: dbId });
    plan.images += c.media.length;
    if (c.manual && c.manual.type !== "none") plan.manuals += 1;
  });
  return plan;
}
