/**
 * Accueil en cases : une disposition est une liste de cases (type, taille, réglages) posées sur une
 * grille de 12 colonnes, chacune à sa place (colonne, rangée), sans position au pixel : ça tient à
 * toutes les résolutions. Une case reste où on la pose (les rangées entièrement vides se referment)
 * et les cases ne se chevauchent jamais ; la liste suit l'ordre de lecture.
 *
 * Données seules et fonctions pures : l'écran (`screens/HomeScreen.tsx`) ne connaît les cases que
 * par ce registre, et toute disposition enregistrée passe par `normalizeLayout` avant affichage
 * (type inconnu, taille interdite, collection supprimée : corrigés, jamais d'écran cassé).
 */
import type { HomeBlock } from "./homeLayout";

export type TileType =
  | "showcase" // Ma collection : l'étagère 3D
  | "lastPlayed" // Lancé récemment
  | "recent" // Ajoutés récemment
  | "favorites" // Favoris
  | "collection" // une collection (référence)
  | "image" // une image ou un GIF (décoration, enregistrée comme une collection « décor »)
  | "game" // un jeu seul
  | "consoles" // la rangée des consoles
  | "title" // une ligne de texte
  | "spacer" // un espace vide
  | "app" // une application installée (Android) : son icône dans le cadre d'iBox
  | "system" // un raccourci du système (Android) : Paramètres, navigateur, Discord… (`services/homeShortcuts.ts`)
  | "platform"; // une console ou un émulateur, avec son image (`components/home/PlatformTile.tsx`)

/**
 * Raccourcis du système (case « system »), dessinés par `components/ui/TileArt.tsx` (`AppTileId`
 * sans « app ») ; ce qu'ils ouvrent : `services/homeShortcuts.ts`.
 */
export const SYSTEM_TILES = [
  "discord", "browser", "settings", "quick", "maker", "music", "gallery", "files", "video", "pcStream", "store",
] as const;
export type SystemTileId = (typeof SYSTEM_TILES)[number];
export const isSystemTileId = (v: unknown): v is SystemTileId => typeof v === "string" && (SYSTEM_TILES as readonly string[]).includes(v);

/**
 * Chemin d'un logiciel du PC pour une case Application : absolu (Windows `C:\…` ou Linux `/…`),
 * 1024 caractères au plus, d'une extension que le natif sait ouvrir (`pc/apps.rs`).
 */
export const PC_APP_PATH = /^(?:[A-Za-z]:\\|\/)[^\n\r\0]{1,1020}\.(?:lnk|url|exe|desktop|appimage)$/i;

/** Ce qui rend une case Application unique : le paquet Android ou le chemin du logiciel. */
export const appKey = (c: Pick<TileConfig, "pkg" | "path"> | undefined): string | undefined => c?.pkg ?? c?.path;

/** Nom de paquet Android plausible (`com.exemple.jeu`). */
export const PACKAGE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/;

export type TileSize = "S" | "M" | "L" | "XL";

/**
 * Apparence d'une case jeu : jaquette, carte (fond et logo, comme une collection), icône, ou image
 * choisie. « logo » et « hero » : apparences d'avant 1.0.65, toujours lues (une carte sans fond ou sans logo).
 */
export type GameVisual = "cover" | "jacket" | "card" | "icon" | "logo" | "hero" | "image";
export const GAME_VISUALS: GameVisual[] = ["cover", "jacket", "card", "icon", "logo", "hero", "image"];

/**
 * Image de la personnalisation d'une case Jeu : une adresse https (catalogue d'illustrations, autres
 * sources) ou un mot-clé (`TileArt`). Les images du PC passent par l'apparence « Image ».
 */
export const isTileArt = (v: unknown, words: readonly string[] = []): v is string =>
  typeof v === "string" && (words.includes(v) || (v.length < 2048 && /^https:\/\/[^\s"']+$/.test(v)));

export interface TileConfig {
  collectionId?: number;
  gameId?: string;
  visual?: GameVisual;
  /** image choisie pour une case jeu : adresse, ou image du PC en data URL (1,5 Mo au plus) */
  image?: string;
  showName?: boolean;
  /** case Jeu, carte : fond (adresse, image du PC réduite ; « color » : couleur de la console ; absent : illustration du jeu) */
  bg?: string;
  /** case Jeu, carte : logo (adresse, image du PC réduite ; « none » : sans logo ; absent : logo du jeu) */
  logo?: string;
  /** case Jeu, carte : taille du logo */
  logoSize?: ImageScale;
  /** case Jeu, icône : adresse de l'icône choisie */
  icon?: string;
  /** case Jeu, jaquette : autre jaquette choisie (absent : celle du jeu) */
  jacket?: string;
  /**
   * case Jeu venue d'un accueil partagé dont le jeu n'est pas ici : sa jaquette, jointe par l'auteur
   * (petit JPEG en data URL), montrée éteinte jusqu'à ce que le jeu soit ajouté.
   */
  cover?: string;
  text?: string;
  /**
   * case Média : taille de l'image dans la case (Petit, Moyen, Grand), la case restant à sa place.
   * Absente (dispositions d'avant) : la taille choisie à la création de la décoration (`decorSize`).
   */
  scale?: ImageScale;
  /** case Application : nom du paquet Android et nom affiché (gardé pour l'application absente) */
  pkg?: string;
  /**
   * case Application sur PC : raccourci du menu Démarrer (`.lnk`, `.url`), programme (`.exe`) ou
   * application du bureau Linux (`.desktop`, `.AppImage`), au chemin absolu (`src-tauri/src/pc/apps.rs`)
   */
  path?: string;
  label?: string;
  /** case Système : le raccourci */
  system?: SystemTileId;
  /** case Console : la console iBox (`PLATFORMS`), ou l'émulateur (Windows, Linux) */
  platformId?: string;
  emulatorId?: number;
}

export type ImageScale = "s" | "m" | "l";
export const IMAGE_SCALES: ImageScale[] = ["s", "m", "l"];
/** Part de la case occupée par l'image d'une case Média, selon sa taille. */
/** Part de la case occupée par l'image d'une case Média : une incrustation, jamais envahissante. */
export const IMAGE_FILL: Record<ImageScale, number> = { s: 0.4, m: 0.56, l: 0.72 };

/**
 * Même réglage dans une case plus petite que celle d'origine (moins de 2 colonnes ou de 3 rangées,
 * jusqu'à 1 × 1) : l'image prend presque toute la case, sinon elle y serait minuscule.
 */
export const IMAGE_FILL_SMALL: Record<ImageScale, number> = { s: 0.6, m: 0.8, l: 1 };

/** La case est-elle plus petite que la case Média d'origine (2 colonnes × 3 rangées) ? */
export function smallCell(tile: Pick<Tile, "type" | "size"> & Partial<Pick<Tile, "w" | "h" | "config">>): boolean {
  const [w, h] = spanOf(tile);
  return w < 2 || h < 3;
}

/** Part de la case occupée par l'image d'une case Média, selon son réglage et la taille de la case. */
export const imageFill = (scale: ImageScale, small = false): number => (small ? IMAGE_FILL_SMALL : IMAGE_FILL)[scale];

/** Orientation de l'image d'une case Média : angle en degrés (sens des aiguilles) et miroirs. */
export interface ImageTurn { turn?: number; flipX?: boolean; flipY?: boolean }

/** Pas de rotation des touches de la fenêtre « Modifier le média ». */
export const TURN_STEP = 15;

/** Angle ramené entre 0 et 359 degrés. */
export const normalizeTurn = (deg: number): number => (((Math.round(deg) % 360) + 360) % 360);

/** L'image est-elle tournée ou retournée ? */
export const isTurned = (o: ImageTurn | undefined): boolean => !!o && (normalizeTurn(o.turn ?? 0) !== 0 || !!o.flipX || !!o.flipY);

/**
 * Plus grande image de rapport largeur / hauteur `ratio` qui, tournée de `deg`, tient dans une
 * zone : sa largeur en fraction de la largeur de la zone (`byW`) et de sa hauteur (`byH`), la plus
 * petite des deux gagnant. À 0°, c'est l'image entière dans la zone ; à 90°, la même couchée. Une
 * image penchée rapetisse donc juste assez pour ne jamais dépasser de sa case.
 */
export function turnedFit(deg: number, ratio: number): { byW: number; byH: number } {
  const a = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  const r = ratio > 0 && Number.isFinite(ratio) ? ratio : 1;
  // boîte englobante d'une image l × l/r tournée : (l·c + l/r·s) de large, (l·s + l/r·c) de haut
  return { byW: 1 / (c + s / r), byH: 1 / (s + c / r) };
}

/**
 * Largeur CSS d'une image tournée, en unités de conteneur (`cqw`, `cqh` : sa case) : elle tient
 * dans la part `partW` × `partH` de la case, quel que soit l'angle.
 */
export function turnedWidth(deg: number, ratio: number, partW: number, partH: number): string {
  const f = turnedFit(deg, ratio);
  return `min(${(partW * 100 * f.byW).toFixed(2)}cqw, ${(partH * 100 * f.byH).toFixed(2)}cqh)`;
}

/** Taille de l'image d'une case Média : la sienne, sinon celle de la décoration, sinon moyenne. */
export function scaleOf(tile: Pick<Tile, "config"> | undefined, decorSize?: ImageScale): ImageScale {
  return tile?.config?.scale ?? decorSize ?? "m";
}

/**
 * Taille choisie dans la fenêtre « Modifier le média » : posée sur chaque case Média de cette
 * décoration, car la taille d'une case passe avant celle de la décoration (`scaleOf`).
 */
export function scaleDecorTiles(layout: HomeLayout, collectionId: number, scale: ImageScale): HomeLayout {
  if (!layout.tiles.some((t) => t.type === "image" && t.config?.collectionId === collectionId && t.config.scale !== scale)) return layout;
  return { ...layout, tiles: layout.tiles.map((t) => (t.type === "image" && t.config?.collectionId === collectionId ? { ...t, config: { ...t.config, scale } } : t)) };
}

/** Événement : taille d'une décoration changée dans sa fenêtre (`{ id, scale }`), pour la personnalisation en cours. */
export const DECOR_SCALE_EVENT = "ibox:decor-scale";

/** Taille de l'image d'une décoration telle que l'accueil la montre (sa case, sinon la décoration). */
export function decorScale(layout: HomeLayout | undefined, collectionId: number, decorSize?: ImageScale): ImageScale {
  return scaleOf(layout?.tiles.find((t) => t.type === "image" && t.config?.collectionId === collectionId), decorSize);
}

/** Règle la taille de l'image d'une case Média, sans toucher à la case ni à sa place. */
export function scaleTile(layout: HomeLayout, id: string, scale: ImageScale): HomeLayout {
  return { ...layout, tiles: layout.tiles.map((t) => (t.id === id && t.type === "image" ? { ...t, config: { ...t.config, scale } } : t)) };
}

export interface Tile {
  id: string;
  type: TileType;
  size: TileSize;
  config?: TileConfig;
  /** place sur la grille de 12 colonnes : colonne (0 à 11) et rangée ; donnée par `arrange` si absente */
  x?: number;
  y?: number;
  /**
   * Taille libre, tirée par les bords de la case (colonnes, rangées) : elle remplace `size` tant
   * qu'elle est là. Choisir Petit, Moyen ou Grand l'efface (case Média : ces touches règlent
   * l'image, la taille libre reste). Jamais pour une jaquette (`freeSizable`).
   */
  w?: number;
  h?: number;
}

export interface HomeLayout {
  version: 1;
  tiles: Tile[];
  /** collections retirées de l'accueil (elles existent toujours) : ne reviennent pas toutes seules */
  hiddenCollections: number[];
  /**
   * Ordre propre à l'accueil en chaînes (thème complet `home: "channels"`) : identifiants de cases.
   * Il ne touche pas aux places de la grille ; les cases absentes suivent, dans l'ordre de lecture.
   */
  channels?: string[];
}

/**
 * Tailles permises de chaque type : [colonnes sur 12, lignes]. La première est celle par défaut.
 * Règle commune, pour que tout reste cohérent d'une case à l'autre : la taille est une HAUTEUR
 * (Petit = 2 lignes, Moyen = 3, Grand = 4) ; seule la largeur dépend du contenu (une collection
 * est plus large qu'un jeu). « Toute la largeur » (XL) garde la hauteur de Moyen ou de Grand.
 * Exception, les cases carrées (une icône, une image, un jeu, un espace) : une rangée (5rem) est
 * bien moins haute qu'une colonne n'est large, donc elles prennent une rangée de plus que de
 * colonnes en moins pour rester carrées (2 × 3, 3 × 4, 4 × 6 : carrés à 1080p). Deux icônes
 * côte à côte se touchent presque, sans grand vide de part et d'autre.
 */
export const TILE_SIZES: Record<TileType, Partial<Record<TileSize, [number, number]>>> = {
  showcase: { L: [8, 4], M: [6, 3], XL: [12, 4] },
  lastPlayed: { L: [4, 4], M: [4, 3] },
  recent: { XL: [12, 3], M: [6, 3] },
  favorites: { XL: [12, 3], M: [6, 3] },
  collection: { M: [6, 3], S: [2, 3], L: [8, 4], XL: [12, 3] },
  // Petit, Moyen, Grand règlent l'image (scaleTile), pas la case ; la case se tire par ses bords,
  // de 1 × 1 (une vignette) à plusieurs colonnes (FREE_SIZE)
  image: { S: [2, 3] },
  game: { M: [3, 4], S: [2, 3], L: [4, 6] },
  consoles: { XL: [12, 3] },
  title: { XL: [12, 1] },
  spacer: { S: [2, 3], M: [3, 4], L: [4, 6] },
  // une icône carrée, comme un jeu : Petit par défaut
  app: { S: [2, 3], M: [3, 4] },
  system: { S: [2, 3], M: [3, 4] },
  platform: { S: [2, 3], M: [3, 4], L: [4, 6] },
};

export const TILE_TYPES = Object.keys(TILE_SIZES) as TileType[];
export const defaultSize = (type: TileType): TileSize => Object.keys(TILE_SIZES[type])[0] as TileSize;
export const sizesOf = (type: TileType): TileSize[] => {
  const order: TileSize[] = ["S", "M", "L", "XL"];
  return order.filter((z) => TILE_SIZES[type][z]);
};
export const spanOf = (tile: Pick<Tile, "type" | "size"> & Partial<Pick<Tile, "w" | "h" | "config">>): [number, number] => {
  const free = tile.w !== undefined && tile.h !== undefined ? freeLimits(tile) : null;
  if (free) return [clampInt(tile.w!, free.minW, COLUMNS), clampInt(tile.h!, free.minH, free.maxH)];
  return TILE_SIZES[tile.type][tile.size] ?? TILE_SIZES[tile.type][defaultSize(tile.type)]!;
};

/** Bornes de la taille libre d'une case, en colonnes et en rangées (largeur au plus : toute la grille). */
export interface FreeLimits { minW: number; minH: number; maxH: number }

/**
 * Cases qu'on peut agrandir en tirant leurs bords, et jusqu'où : assez grandes pour leur contenu
 * (une rangée de jaquettes garde la hauteur d'une jaquette), jamais démesurées. La case Média
 * descend à 1 × 1 (1 × 2, 2 × 1… : une vignette, son image suit avec `imageFill`) ; la jaquette
 * d'un jeu (animée, en 3D) garde ses tailles.
 */
export const FREE_SIZE: Partial<Record<TileType, FreeLimits>> = {
  image: { minW: 1, minH: 1, maxH: 8 },
  showcase: { minW: 4, minH: 3, maxH: 8 },
  lastPlayed: { minW: 3, minH: 3, maxH: 8 },
  recent: { minW: 4, minH: 3, maxH: 6 },
  favorites: { minW: 4, minH: 3, maxH: 6 },
  collection: { minW: 2, minH: 3, maxH: 8 },
  game: { minW: 2, minH: 2, maxH: 8 },
  consoles: { minW: 4, minH: 3, maxH: 5 },
  title: { minW: 2, minH: 1, maxH: 2 },
  spacer: { minW: 1, minH: 1, maxH: 10 },
};

/** Une case Jeu montre-t-elle sa jaquette (animée, en 3D) ? C'est l'apparence par défaut. */
export const showsJacket = (visual: GameVisual | undefined): boolean => !visual || visual === "cover" || visual === "jacket";

/** Bornes de la taille libre de cette case, ou `null` si elle n'en a pas. */
export function freeLimits(tile: Pick<Tile, "type"> & Partial<Pick<Tile, "config">>): FreeLimits | null {
  if (tile.type === "game" && showsJacket(tile.config?.visual)) return null;
  return FREE_SIZE[tile.type] ?? null;
}
export const freeSizable = (tile: Pick<Tile, "type"> & Partial<Pick<Tile, "config">>): boolean => freeLimits(tile) !== null;

const clampInt = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(v)));

/**
 * Plus haute rangée que le bord haut de la case `id` peut atteindre en la tirant vers le haut : il
 * s'arrête sous la première case du dessus, dans ses colonnes, au lieu de la faire passer dessous
 * (toute la rangée du dessus se retrouvait sous la case agrandie).
 */
export function topLimit(tiles: Tile[], id: string): number {
  const me = tiles.find((t) => t.id === id);
  if (!me) return 0;
  const c = cellOf(me);
  return tiles.reduce((top, t) => {
    if (t.id === id) return top;
    const o = cellOf(t);
    const sameCols = o.x < c.x + c.w && c.x < o.x + o.w;
    return sameCols && o.y + o.h <= c.y ? Math.max(top, o.y + o.h) : top;
  }, 0);
}

/** Bords qu'on tire : gauche, droite, haut, bas (un coin en tire deux). */
export interface Edges { l?: boolean; r?: boolean; t?: boolean; b?: boolean }

/**
 * Place visée en tirant les bords `edges` de la case `start` de `dx` colonnes et `dy` rangées :
 * le bord opposé reste où il est, la case reste dans ses bornes et dans la grille (pure, testée).
 */
export function stretchCell(start: Cell, edges: Edges, dx: number, dy: number, lim: FreeLimits, minTop = 0): Cell {
  let { x, y, w, h } = start;
  if (edges.r) w = clampInt(start.w + dx, lim.minW, COLUMNS - start.x);
  if (edges.l) {
    const right = start.x + start.w;
    w = clampInt(start.w - dx, lim.minW, right);
    x = right - w;
  }
  if (edges.b) h = clampInt(start.h + dy, lim.minH, lim.maxH);
  if (edges.t) {
    const bottom = start.y + start.h;
    h = clampInt(start.h - dy, lim.minH, Math.min(lim.maxH, bottom - Math.min(minTop, start.y)));
    y = bottom - h;
  }
  return { x, y, w, h };
}

/** Cases dont il ne peut y avoir qu'une (elles montrent toute la bibliothèque). */
export const SINGLE: ReadonlySet<TileType> = new Set(["showcase", "lastPlayed", "recent", "favorites", "consoles"]);

let counter = 0;
export const newTileId = (): string => `t${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Accueil d'origine : Ma collection en grand, Lancé récemment à côté, puis Ajoutés récemment et Favoris. */
export function defaultLayout(collections: CollectionRef[] = []): HomeLayout {
  return arranged(withCollections({
    version: 1,
    tiles: [
      { id: "showcase", type: "showcase", size: "L" },
      { id: "lastPlayed", type: "lastPlayed", size: "L" },
      { id: "recent", type: "recent", size: "XL" },
      { id: "favorites", type: "favorites", size: "XL" },
    ],
    hiddenCollections: [],
  }, collections, "recent"));
}

export interface CollectionRef {
  id: number;
  decor: boolean;
  /** ancienne grille : 1 case (icône, décoration) ou 2 */
  wide?: boolean;
  /** taille d'une décoration dans l'ancienne grille */
  decorSize?: "s" | "m" | "l";
}

const collectionTile = (c: CollectionRef): Tile =>
  c.decor
    // décoration : petite case ; sa taille d'origine (petite, moyenne, grande) reste l'échelle de
    // l'image dans la case (`DecorCard`), comme dans l'ancienne rangée, au lieu d'agrandir la case
    ? { id: `c${c.id}`, type: "image", size: "S", config: { collectionId: c.id } }
    : { id: `c${c.id}`, type: "collection", size: c.wide === false ? "S" : "M", config: { collectionId: c.id } };

/**
 * Ajoute les collections absentes de l'accueil (créées depuis la fiche d'un jeu, par exemple),
 * sauf celles qu'on en a retirées. Elles se placent après la case `after` si elle existe.
 */
function withCollections(layout: HomeLayout, collections: CollectionRef[], after?: TileType): HomeLayout {
  const present = new Set(layout.tiles.map((t) => t.config?.collectionId).filter((id) => id !== undefined));
  const hidden = new Set(layout.hiddenCollections);
  const missing = collections.filter((c) => !present.has(c.id) && !hidden.has(c.id)).map(collectionTile);
  if (!missing.length) return layout;
  const tiles = [...layout.tiles];
  const lastCollection = tiles.map((t) => t.type === "collection" || t.type === "image").lastIndexOf(true);
  const anchor = lastCollection >= 0 ? lastCollection : after ? tiles.findIndex((t) => t.type === after) : -1;
  tiles.splice(anchor >= 0 ? anchor + 1 : tiles.length, 0, ...missing);
  return { ...layout, tiles };
}

/**
 * Ancien accueil (sections ordonnées et masquables) → cases. La vitrine devient Ma collection et
 * Lancé récemment ; la rangée des collections, une case par collection (dans l'ordre enregistré) ;
 * les consoles passent dans leur onglet. Les sections masquées ne deviennent pas des cases.
 */
export function migrateBlocks(blocks: HomeBlock[], collections: CollectionRef[]): HomeLayout {
  const tiles: Tile[] = [];
  let collectionsShown = false;
  for (const b of blocks) {
    if (!b.visible) continue;
    if (b.id === "hero") tiles.push({ id: "showcase", type: "showcase", size: "L" }, { id: "lastPlayed", type: "lastPlayed", size: "L" });
    else if (b.id === "recent") tiles.push({ id: "recent", type: "recent", size: "XL" });
    else if (b.id === "favorites") tiles.push({ id: "favorites", type: "favorites", size: "XL" });
    else if (b.id === "collections") {
      collectionsShown = true;
      tiles.push(...collections.map(collectionTile));
    }
  }
  return {
    version: 1,
    tiles,
    // rangée des collections masquée : ses collections ne s'invitent pas sur l'accueil
    hiddenCollections: collectionsShown ? [] : collections.map((c) => c.id),
  };
}

/** Image du PC gardée dans la disposition : ~1,1 Mo de fichier une fois en base64. */
export const MAX_IMAGE = 1_500_000;
/** Jaquette d'une case Jeu absente (`TileConfig.cover`) : petite image embarquée, jamais une adresse. */
export const MAX_COVER = 120_000;
export const COVER = /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Fond ou logo d'une case Jeu venu du PC : réduit à l'import (`fitPcImage`), gardé dans la disposition. */
export const MAX_TILE_ART = 700_000;
const PC_ART = /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i;
const isPcArt = (v: unknown): v is string => typeof v === "string" && v.length < MAX_TILE_ART && PC_ART.test(v);

/**
 * Personnalisation d'une case Jeu (carte, icône, autre jaquette), commune à la disposition et au
 * partage. `pc` : fond et logo du PC acceptés (disposition) ; un accueil partagé ne les emporte pas.
 */
export function cleanGameArt(raw: Record<string, unknown>, pc = false): Pick<TileConfig, "bg" | "logo" | "logoSize" | "icon" | "jacket"> {
  const c: Pick<TileConfig, "bg" | "logo" | "logoSize" | "icon" | "jacket"> = {};
  if (isTileArt(raw.bg, ["color"]) || (pc && isPcArt(raw.bg))) c.bg = raw.bg;
  if (isTileArt(raw.logo, ["none"]) || (pc && isPcArt(raw.logo))) c.logo = raw.logo;
  if (raw.logoSize === "s" || raw.logoSize === "m" || raw.logoSize === "l") c.logoSize = raw.logoSize;
  if (isTileArt(raw.icon)) c.icon = raw.icon;
  if (isTileArt(raw.jacket)) c.jacket = raw.jacket;
  return c;
}

function cleanConfig(type: TileType, raw: unknown): TileConfig | undefined {
  if (!isObject(raw)) return undefined;
  const c: TileConfig = {};
  if ((type === "collection" || type === "image") && typeof raw.collectionId === "number") c.collectionId = raw.collectionId;
  if (type === "image" && (raw.scale === "s" || raw.scale === "m" || raw.scale === "l")) c.scale = raw.scale;
  if (type === "game") {
    if (typeof raw.gameId === "string") c.gameId = raw.gameId;
    if (GAME_VISUALS.includes(raw.visual as GameVisual)) c.visual = raw.visual as GameVisual;
    Object.assign(c, cleanGameArt(raw, true));
    if (typeof raw.image === "string" && raw.image.length < MAX_IMAGE) c.image = raw.image;
    if (typeof raw.showName === "boolean") c.showName = raw.showName;
    if (typeof raw.cover === "string" && raw.cover.length < MAX_COVER && COVER.test(raw.cover)) c.cover = raw.cover;
  }
  if (type === "title" && typeof raw.text === "string") c.text = raw.text.slice(0, 60);
  if (type === "app") {
    if (typeof raw.pkg === "string" && raw.pkg.length <= 255 && PACKAGE.test(raw.pkg)) c.pkg = raw.pkg;
    else if (typeof raw.path === "string" && PC_APP_PATH.test(raw.path)) c.path = raw.path;
    if ((c.pkg || c.path) && typeof raw.label === "string" && raw.label.trim()) c.label = raw.label.trim().slice(0, 80);
    // logo choisi (catalogue d'illustrations) : une adresse https seulement
    if ((c.pkg || c.path) && typeof raw.image === "string" && raw.image.length < 2048 && /^https:\/\/[^\s"']+$/.test(raw.image)) c.image = raw.image;
  }
  if (type === "system" && isSystemTileId(raw.system)) c.system = raw.system;
  if (type === "platform") {
    if (typeof raw.platformId === "string" && /^[a-z0-9_-]{1,40}$/.test(raw.platformId)) c.platformId = raw.platformId;
    else if (typeof raw.emulatorId === "number" && Number.isInteger(raw.emulatorId)) c.emulatorId = raw.emulatorId;
    if (typeof raw.image === "string" && raw.image.length < MAX_IMAGE) c.image = raw.image;
    if (typeof raw.showName === "boolean") c.showName = raw.showName;
    if (typeof raw.label === "string" && raw.label.trim()) c.label = raw.label.trim().slice(0, 80);
  }
  return Object.keys(c).length ? c : undefined;
}

/**
 * Disposition enregistrée → disposition sûre. Sans disposition, l'ancien accueil est migré (ou,
 * sans lui non plus, l'accueil d'origine). Les cases inconnues ou en double sont retirées, les
 * tailles interdites remplacées, les collections supprimées oubliées, les nouvelles ajoutées.
 */
export function normalizeLayout(saved: unknown, collections: CollectionRef[], blocks?: HomeBlock[]): HomeLayout {
  if (!isObject(saved) || saved.version !== 1 || !Array.isArray(saved.tiles)) {
    return blocks ? arranged(withCollections(migrateBlocks(blocks, collections), collections)) : defaultLayout(collections);
  }
  const known = new Set(collections.map((c) => c.id));
  const decor = new Map(collections.map((c) => [c.id, c.decor]));
  const seenIds = new Set<string>();
  const seenSingles = new Set<TileType>();
  const seenCollections = new Set<number>();
  const seenShortcuts = new Set<string>();
  const tiles: Tile[] = [];
  for (const raw of saved.tiles as unknown[]) {
    if (!isObject(raw) || typeof raw.type !== "string" || !(raw.type in TILE_SIZES)) continue;
    let type = raw.type as TileType;
    const config = cleanConfig(type, raw.config);
    if (type === "collection" || type === "image") {
      const id = config?.collectionId;
      if (id === undefined || !known.has(id) || seenCollections.has(id)) continue;
      seenCollections.add(id);
      // une décoration s'affiche toujours en case image, une collection en case collection
      type = decor.get(id) ? "image" : "collection";
    }
    if (type === "game" && !config?.gameId) continue;
    // une application ou un raccourci n'a qu'une case
    if (type === "app" || type === "system") {
      const key = type === "app" ? appKey(config) : config?.system;
      if (!key || seenShortcuts.has(`${type}:${key}`)) continue;
      seenShortcuts.add(`${type}:${key}`);
    }
    if (SINGLE.has(type)) {
      if (seenSingles.has(type)) continue;
      seenSingles.add(type);
    }
    let id = typeof raw.id === "string" && raw.id ? raw.id : newTileId();
    if (seenIds.has(id)) id = newTileId();
    seenIds.add(id);
    const size = typeof raw.size === "string" && TILE_SIZES[type][raw.size as TileSize] ? (raw.size as TileSize) : defaultSize(type);
    const tile: Tile = config ? { id, type, size, config } : { id, type, size };
    const lim = freeLimits(tile);
    if (lim && typeof raw.w === "number" && typeof raw.h === "number" && Number.isFinite(raw.w) && Number.isFinite(raw.h)) {
      tile.w = clampInt(raw.w, lim.minW, COLUMNS);
      tile.h = clampInt(raw.h, lim.minH, lim.maxH);
    }
    const { x, y } = raw;
    if (typeof x === "number" && typeof y === "number" && Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < COLUMNS && y >= 0 && y < 1000) {
      tile.x = x;
      tile.y = y;
    }
    tiles.push(tile);
  }
  const hiddenCollections = Array.isArray(saved.hiddenCollections)
    ? (saved.hiddenCollections as unknown[]).filter((x): x is number => typeof x === "number" && known.has(x))
    : [];
  const channels = Array.isArray(saved.channels)
    ? [...new Set((saved.channels as unknown[]).filter((x): x is string => typeof x === "string" && seenIds.has(x)))]
    : undefined;
  return arranged(withCollections({ version: 1, tiles, hiddenCollections, ...(channels?.length ? { channels } : {}) }, collections));
}

/** Retire une case ; une collection retirée est notée pour ne pas revenir d'elle-même. */
export function removeTile(layout: HomeLayout, id: string): HomeLayout {
  const tile = layout.tiles.find((t) => t.id === id);
  if (!tile) return layout;
  const cid = tile.config?.collectionId;
  return {
    ...layout,
    tiles: compact(layout.tiles.filter((t) => t.id !== id)),
    hiddenCollections: cid !== undefined && !layout.hiddenCollections.includes(cid) ? [...layout.hiddenCollections, cid] : layout.hiddenCollections,
  };
}

/**
 * Ajoute une case à la première place libre après `afterId` (ou en bas).
 * Une collection ajoutée n'est plus « cachée ».
 */
export function insertTile(layout: HomeLayout, tile: Tile, afterId?: string | null): HomeLayout {
  const tiles = arrange(layout.tiles);
  const anchor = afterId ? tiles.find((t) => t.id === afterId) : undefined;
  const { w, h } = cellOf(tile);
  const a = anchor ? cellOf(anchor) : null;
  const at = a ? firstFit(tiles, w, h, a.x + a.w, a.y) : { x: 0, y: gridRows(tiles) };
  const cid = tile.config?.collectionId;
  return {
    ...layout,
    tiles: compact([...tiles, { ...tile, ...at }]),
    hiddenCollections: cid === undefined ? layout.hiddenCollections : layout.hiddenCollections.filter((x) => x !== cid),
  };
}

/** Change la taille d'une case sur place : ce qu'elle touche s'écarte. */
export function resizeTile(layout: HomeLayout, id: string, size: TileSize): HomeLayout {
  const t = layout.tiles.find((o) => o.id === id);
  const span = t ? TILE_SIZES[t.type][size] : undefined;
  const custom = t?.w !== undefined || t?.h !== undefined;
  if (!t || !span || (t.size === size && !custom)) return layout;
  const w = Math.min(COLUMNS, span[0]);
  // une taille toute faite remplace la taille libre
  const tiles = arrange(layout.tiles).map((o) => (o.id === id ? { ...withoutFree(o), size, x: Math.min(o.x ?? 0, COLUMNS - w) } : o));
  return { ...layout, tiles: compact(pushAway(tiles, id, false)) };
}

/** La case sans taille libre. */
export function withoutFree<T extends Tile>(t: T): T {
  if (t.w === undefined && t.h === undefined) return t;
  const { w: _w, h: _h, ...rest } = t;
  return rest as T;
}

/**
 * Taille libre : la case prend la place `cell` (bornée), ce qu'elle touche s'écarte, les rangées
 * vides se referment. Même disposition (même objet) si rien ne change ou si la case n'en a pas.
 */
export function resizeTileTo(layout: HomeLayout, id: string, cell: Cell): HomeLayout {
  const base = arrange(layout.tiles);
  const t = base.find((o) => o.id === id);
  const lim = t ? freeLimits(t) : null;
  if (!t || !lim) return layout;
  const w = clampInt(cell.w, lim.minW, COLUMNS);
  const h = clampInt(cell.h, lim.minH, lim.maxH);
  const x = clampInt(cell.x, 0, COLUMNS - w);
  const y = Math.max(0, Math.round(cell.y));
  const tiles = compact(pushAway(base.map((o) => (o.id === id ? { ...o, x, y, w, h } : o)), id, false));
  return samePlaces(tiles, layout.tiles) ? layout : { ...layout, tiles };
}

/** Remplace une case (réglages, taille) : si elle a grandi, ce qu'elle touche s'écarte. */
export function updateTile(layout: HomeLayout, tile: Tile): HomeLayout {
  if (!layout.tiles.some((t) => t.id === tile.id)) return layout;
  const tiles = arrange(layout.tiles.map((t) => (t.id === tile.id ? tile : t)));
  return { ...layout, tiles: compact(pushAway(tiles, tile.id, false)) };
}

/**
 * Range les cases en rangées de 12 colonnes, dans l'ordre (pas de trou comblé à la main : l'ordre
 * affiché reste celui de la liste, pour la souris comme pour la manette). Chaque rangée prend la
 * hauteur de sa plus grande case, et toutes ses cases s'étirent à cette hauteur : une ligne a
 * toujours une seule hauteur. Les colonnes restantes d'une rangée incomplète se partagent entre
 * ses cases, au prorata de leur largeur. `maxPerRow` : au plus tant de cases par rangée (mode
 * Console : deux, pour des cases assez grandes sur l'écran d'une console portable).
 */
export function packRows(tiles: Tile[], columns = 12, maxPerRow = Infinity): { tiles: { tile: Tile; cols: number }[]; rows: number }[] {
  const out: { tiles: { tile: Tile; cols: number }[]; rows: number }[] = [];
  let row: { tile: Tile; cols: number }[] = [];
  let used = 0;
  const flush = () => {
    if (!row.length) return;
    out.push({ tiles: row, rows: Math.max(...row.map((r) => spanOf(r.tile)[1])) });
    row = [];
    used = 0;
  };
  for (const tile of tiles) {
    const cols = Math.min(columns, spanOf(tile)[0]);
    if (used + cols > columns || row.length >= maxPerRow) flush();
    row.push({ tile, cols });
    used += cols;
  }
  flush();
  return out;
}

// ——— la grille : chaque case a sa place (colonne, rangée) ———

export const COLUMNS = 12;

/** Place d'une case sur la grille, en colonnes et en rangées (une rangée = 5rem). */
export interface Cell { x: number; y: number; w: number; h: number }

export const cellOf = (t: Tile): Cell => {
  const [w, h] = spanOf(t);
  return { x: t.x ?? 0, y: t.y ?? 0, w: Math.min(w, COLUMNS), h };
};
const overlaps = (a: Cell, b: Cell) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const byPosition = (a: Tile, b: Tile) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0);
const hasPlace = (t: Tile) => Number.isInteger(t.x) && Number.isInteger(t.y);
/** Nombre de rangées occupées. */
export const gridRows = (tiles: Tile[]): number => tiles.reduce((n, t) => Math.max(n, cellOf(t).y + cellOf(t).h), 0);

/**
 * Range la grille sans rien déplacer d'autorité : chaque case reste à la rangée où on l'a posée
 * (trous permis, à côté comme au-dessus), une case qui en chevauche une autre passe dessous, et
 * seules les rangées entièrement vides se referment (pas de grand vide entre deux cases). La liste
 * reprend l'ordre de lecture (haut en bas, gauche à droite), celui de la manette et du mode Console.
 */
export function compact(tiles: Tile[]): Tile[] {
  const out: Tile[] = [];
  for (const t of [...tiles].sort(byPosition)) {
    const c = cellOf(t);
    const x = Math.max(0, Math.min(COLUMNS - c.w, c.x));
    let y = Math.max(0, c.y);
    while (out.some((o) => overlaps({ ...c, x, y }, cellOf(o)))) y++;
    out.push(t.x === x && t.y === y ? t : { ...t, x, y });
  }
  // rangées vides refermées : chaque case remonte d'autant de rangées vides qu'il y en a au-dessus d'elle
  const used = new Set<number>();
  for (const t of out) { const c = cellOf(t); for (let r = c.y; r < c.y + c.h; r++) used.add(r); }
  const emptyAbove = (y: number) => { let n = 0; for (let r = 0; r < y; r++) if (!used.has(r)) n++; return n; };
  return out.map((t) => { const k = emptyAbove(t.y ?? 0); return k ? { ...t, y: (t.y ?? 0) - k } : t; }).sort(byPosition);
}

/** Cases sans place (ancienne disposition, nouvelles collections) : rangées à la suite, dans l'ordre. */
function flow(tiles: Tile[], startY: number): Tile[] {
  let x = 0;
  let y = startY;
  let rowH = 0;
  return tiles.map((t) => {
    const { w, h } = cellOf(t);
    if (x + w > COLUMNS) { y += rowH; x = 0; rowH = 0; }
    const placed = { ...t, x, y };
    x += w;
    rowH = Math.max(rowH, h);
    return placed;
  });
}

/** Donne une place à toutes les cases et range la grille (aucun chevauchement). */
export function arrange(tiles: Tile[]): Tile[] {
  const fixed = tiles.filter(hasPlace);
  const loose = tiles.filter((t) => !hasPlace(t));
  return compact([...fixed, ...flow(loose, gridRows(fixed))]);
}
function arranged(layout: HomeLayout): HomeLayout {
  return { ...layout, tiles: arrange(layout.tiles) };
}

/**
 * Écarte les cases que `moverId` chevauche. Pour la case déplacée par l'utilisateur, une case
 * touchée passe d'abord AU-DESSUS d'elle si la place est libre (c'est ainsi qu'on descend une case
 * sous sa voisine : la voisine remonte dans la place laissée) ; sinon elle passe dessous, et
 * écarte à son tour ce qu'elle touche.
 */
function pushAway(tiles: Tile[], moverId: string, user: boolean, depth = 0): Tile[] {
  if (depth > 80) return tiles;
  let list = tiles;
  const get = (id: string) => list.find((t) => t.id === id)!;
  const hit = list.filter((o) => o.id !== moverId && overlaps(cellOf(o), cellOf(get(moverId)))).sort(byPosition);
  for (const h0 of hit) {
    const m = cellOf(get(moverId));
    const c = cellOf(get(h0.id));
    if (!overlaps(m, c)) continue;
    if (user && m.y - c.h >= 0) {
      const up = { ...c, y: m.y - c.h };
      if (!list.some((o) => o.id !== h0.id && overlaps(up, cellOf(o)))) {
        list = list.map((o) => (o.id === h0.id ? { ...o, y: up.y } : o));
        continue;
      }
    }
    list = list.map((o) => (o.id === h0.id ? { ...o, y: m.y + m.h } : o));
    list = pushAway(list, h0.id, false, depth + 1);
  }
  return list;
}

function samePlaces(a: Tile[], b: Tile[]): boolean {
  return a.length === b.length && a.every((t) => {
    const o = b.find((x) => x.id === t.id);
    return !!o && o.x === t.x && o.y === t.y && o.size === t.size && o.w === t.w && o.h === t.h;
  });
}

/**
 * Pose la case `id` à la colonne `x`, rangée `y` (bornées à la grille) : les cases touchées
 * s'écartent, les rangées vides se referment. Même disposition (même objet) si rien ne bouge.
 */
export function moveTileTo(layout: HomeLayout, id: string, x: number, y: number): HomeLayout {
  const base = arrange(layout.tiles);
  const t = base.find((o) => o.id === id);
  if (!t) return layout;
  const c = cellOf(t);
  const nx = Math.max(0, Math.min(COLUMNS - c.w, Math.round(x)));
  const ny = Math.max(0, Math.round(y));
  const tiles = compact(pushAway(base.map((o) => (o.id === id ? { ...o, x: nx, y: ny } : o)), id, true));
  return samePlaces(tiles, layout.tiles) ? layout : { ...layout, tiles };
}

/**
 * Case saisie au clavier ou à la manette : gauche / droite avancent d'une colonne s'il y a de la
 * place, sinon échangent avec la case voisine ; haut / bas passent au-dessus ou au-dessous de la
 * case voisine dans ces colonnes. Même disposition (même objet) si la case ne peut pas aller par là.
 */
export function nudgeTile(layout: HomeLayout, id: string, dir: "left" | "right" | "up" | "down"): HomeLayout {
  const base = arrange(layout.tiles);
  const t = base.find((o) => o.id === id);
  if (!t) return layout;
  const c = cellOf(t);
  const others = base.filter((o) => o.id !== id).map((o) => ({ t: o, c: cellOf(o) }));
  const sameRows = (o: Cell) => o.y < c.y + c.h && c.y < o.y + o.h;
  const sameCols = (o: Cell) => o.x < c.x + c.w && c.x < o.x + o.w;
  if (dir === "left" || dir === "right") {
    const n = dir === "left"
      ? others.filter((o) => sameRows(o.c) && o.c.x + o.c.w <= c.x).sort((a, b) => b.c.x - a.c.x)[0]
      : others.filter((o) => sameRows(o.c) && o.c.x >= c.x + c.w).sort((a, b) => a.c.x - b.c.x)[0];
    const room = n
      ? (dir === "left" ? c.x - (n.c.x + n.c.w) : n.c.x - (c.x + c.w))
      : (dir === "left" ? c.x : COLUMNS - c.x - c.w);
    if (room > 0) return moveTileTo(layout, id, c.x + (dir === "left" ? -1 : 1), c.y);
    if (!n) return layout;
    // échange avec la voisine : chacune garde sa taille
    const tiles = base.map((o) => {
      if (o.id === id) return { ...o, x: dir === "left" ? n.c.x : n.c.x + n.c.w - c.w };
      if (o.id === n.t.id) return { ...o, x: dir === "left" ? c.x + c.w - n.c.w : c.x };
      return o;
    });
    const out = compact(pushAway(tiles, id, false));
    return samePlaces(out, layout.tiles) ? layout : { ...layout, tiles: out };
  }
  if (dir === "up") {
    const above = others.filter((o) => sameCols(o.c) && o.c.y + o.c.h <= c.y).sort((a, b) => b.c.y + b.c.h - (a.c.y + a.c.h))[0];
    return above ? moveTileTo(layout, id, c.x, above.c.y) : layout;
  }
  const below = others.filter((o) => sameCols(o.c) && o.c.y >= c.y + c.h).sort((a, b) => a.c.y - b.c.y)[0];
  // descendre = faire monter la voisine du dessous à notre rangée : elle passe devant, nous dessous
  return below ? moveTileTo(layout, below.t.id, below.c.x, c.y) : layout;
}

/** Première place libre pour une case de `w` × `h`, en ordre de lecture à partir de (`fromX`, `fromY`). */
function firstFit(tiles: Tile[], w: number, h: number, fromX: number, fromY: number): { x: number; y: number } {
  const limit = gridRows(tiles);
  for (let y = fromY; y <= limit; y++) {
    for (let x = y === fromY ? fromX : 0; x + w <= COLUMNS; x++) {
      const cell = { x, y, w, h };
      if (!tiles.some((o) => overlaps(cell, cellOf(o)))) return { x, y };
    }
  }
  return { x: 0, y: limit };
}

// ——— accueil en chaînes : un ordre à part, sans toucher à la grille ———

/** Une chaîne : toutes les cases sauf les titres et les espaces. */
export const isChannel = (t: Tile): boolean => t.type !== "title" && t.type !== "spacer";

/** Chaînes dans leur ordre : celui enregistré, puis les autres cases dans l'ordre de lecture (pure). */
export function channelTiles(layout: HomeLayout): Tile[] {
  const list = layout.tiles.filter(isChannel);
  const byId = new Map(list.map((t) => [t.id, t]));
  const ordered = (layout.channels ?? []).map((id) => byId.get(id)).filter((t): t is Tile => !!t);
  const seen = new Set(ordered.map((t) => t.id));
  return [...ordered, ...list.filter((t) => !seen.has(t.id))];
}

/** Case Application ou Système (Android) : elle ouvre autre chose qu'iBox. */
export const isShortcutTile = (t: Pick<Tile, "type">): boolean => t.type === "app" || t.type === "system";

/** Applications et raccourcis déjà sur l'accueil (`app:<paquet>`, `system:<id>`), pour ne pas les proposer deux fois. */
export function shortcutKeys(layout: HomeLayout): Set<string> {
  const out = new Set<string>();
  for (const t of layout.tiles) {
    if (t.type === "app" && appKey(t.config)) out.add(`app:${appKey(t.config)}`);
    if (t.type === "system" && t.config?.system) out.add(`system:${t.config.system}`);
  }
  return out;
}

/** Pose la chaîne `id` à la place `to` (bornée) ; même disposition (même objet) si rien ne bouge. */
export function moveChannel(layout: HomeLayout, id: string, to: number): HomeLayout {
  const ids = channelTiles(layout).map((t) => t.id);
  const from = ids.indexOf(id);
  const at = Math.max(0, Math.min(ids.length - 1, to));
  if (from < 0 || from === at) return layout;
  ids.splice(from, 1);
  ids.splice(at, 0, id);
  return { ...layout, channels: ids };
}

/** Glisser-déposer : avant la chaîne survolée (moitié gauche) ou après (moitié droite). */
export function dropChannel(layout: HomeLayout, id: string, overId: string, after: boolean): HomeLayout {
  if (id === overId) return layout;
  const ids = channelTiles(layout).map((t) => t.id);
  const from = ids.indexOf(id);
  const over = ids.indexOf(overId);
  if (from < 0 || over < 0) return layout;
  const to = over + (after ? 1 : 0) - (from < over ? 1 : 0);
  return moveChannel(layout, id, to);
}

/**
 * Chaîne saisie à la manette : gauche / droite d'une place, haut / bas d'une rangée de `perRow`
 * (bornée à la dernière chaîne). Même disposition si elle ne peut pas aller par là.
 */
export function nudgeChannel(layout: HomeLayout, id: string, dir: "left" | "right" | "up" | "down", perRow = 4): HomeLayout {
  const ids = channelTiles(layout).map((t) => t.id);
  const i = ids.indexOf(id);
  if (i < 0) return layout;
  const step = dir === "left" ? -1 : dir === "right" ? 1 : dir === "up" ? -perRow : perRow;
  const to = i + step;
  if (to < 0 || (to >= ids.length && dir !== "down") || (dir === "down" && i + 1 >= ids.length)) return layout;
  return moveChannel(layout, id, Math.min(to, ids.length - 1));
}

/** Jaquettes montées d'un coup dans la liste des jeux de « Ajouter un jeu ». */
export const GAME_PAGE = 60;
/** Première page : assez pour montrer le jeu déjà choisi (rang `index`, -1 s'il n'y en a pas). */
export const firstPage = (index: number): number => Math.max(GAME_PAGE, Math.ceil((index + 1) / GAME_PAGE) * GAME_PAGE);
/** Page suivante, sans dépasser la liste. */
export const nextPage = (limit: number, total: number): number => (limit >= total ? limit : Math.min(total, limit + GAME_PAGE));

/**
 * Hauteur d'une rangée de la grille de l'accueil (px), selon l'écran et non selon la taille du
 * texte : sur un 1920×1080 elle vaut les 5rem d'avant (rien ne change), ailleurs la grille garde
 * les mêmes proportions. Sur une console portable ou une TV, le texte agrandi faisait grandir les
 * rangées sans élargir les colonnes : une rangée et demie à l'écran au lieu de trois.
 * - largeur : 0,76 colonne (le rapport des 5rem d'un 1920×1080) ;
 * - hauteur : au plus 8,75 % de l'écran (un écran large mais pas plus haut garde ses rangées) ;
 * - jamais sous 3rem, pour que le texte des cases tienne.
 */
export function homeRowHeight(m: { width: number; padL: number; padR: number; gapX: number; viewportH: number; rem: number }): number {
  const col = (m.width - m.padL - m.padR - 11 * m.gapX) / 12;
  return Math.round(Math.max(3 * m.rem, Math.min(col * 0.76, m.viewportH * 0.0875)));
}
