import { create } from "zustand";
import type { Game } from "@/domain/types";
import { getPlatform, PLATFORMS, platformsByBrand } from "@/domain/platforms";
import { brandLabel, CONSOLE_GRID_COLS, currentItem, placeOf, placeOnBrand, START_PLACE, stepConsoles, type ConsoleKey, type ConsolePlace, type ConsoleRow } from "@/app/consoleNav";
import { useLibrary, countByPlatform, isFavorite, orderFavorites, recentlyAdded } from "@/services/library";
import { useSettings } from "@/services/settings";
import { collectionGames, useCollections, useCollectionStyles } from "@/services/extras";
import { rank } from "@/domain/search";
import { gameFacts } from "@/components/extras/quickSearchKeys";
import { channelTiles, moveChannel, normalizeLayout, removeTile, type CollectionRef, type HomeLayout, type Tile } from "@/services/homeTiles";
import { capabilities, platformOnDevice } from "@/services/capabilities";
import { useHomeTab, type HomeTab } from "@/app/homeTab";
import { useNav } from "@/app/navigation";
import { consoleInfo } from "@/domain/platformCatalog";
import { useInetbox } from "@/services/inetbox";
import { RA_SYSTEM } from "@/services/achievementProgress";
import { readCache } from "@/services/achievementsCache";
import { libraryGameFor, type RaGameProgress } from "@/services/retro";
import { steamAppId, type SteamProgress } from "@/services/steamAchievements";
import { isTauri } from "@/services/native";
import { askMore, openTile, shortcutLabel, systemShortcut } from "@/services/homeShortcuts";
import type { AppTileId } from "@/components/ui/TileArt";
import type { ShelfTarget } from "@/components/second/model";
import type { AvatarChoice } from "@/services/settings";

/**
 * Deux écrans, menu en bas (AYN Thor, décision du 09/12/2026, docs/ANDROID.md §21) : l'écran du
 * bas porte les onglets et l'accueil en cases ; l'écran du haut montre les jeux de la case choisie
 * (`components/home/SplitStage.tsx`). L'état vit ici, en haut : la manette y arrive, l'écran du bas
 * ne fait que le dessiner (`services/secondScreen.ts`) et renvoyer ses touchers.
 */

/** Une case du menu du bas. */
export interface SplitEntry {
  key: string;
  kind:
    | "lastPlayed" | "recent" | "favorites" | "showcase" | "collection" | "game" | "consoles" | "platforms" | "console"
    // onglets iBox Community et Succès : la page reste en haut, les cases du bas la pilotent
    | "communityTab" | "friends" | "friend" | "raHub" | "raGame"
    // case Application ou Système (Android, docs/ANDROID.md §25) : elle ouvre une autre application
    | "shortcut"
    // recherche menée sur l'accueil du bas (§43) : les jeux trouvés, sur l'étagère du haut
    | "search";
  label: string;
  /** Petit texte sous le nom (nombre de jeux, titre du dernier jeu…). */
  sub: string;
  /** Couleur de la case. */
  color: string;
  icon: "history" | "clock" | "star" | "shelf" | "grid" | "disc" | "gamepad" | "chip" | "homes" | "globe" | "friends" | "user" | "trophy" | "apps" | "search";
  /** Recherche : le texte tapé en bas. */
  query?: string;
  /** Case de l'accueil (personnalisation). */
  tileId?: string;
  collectionId?: number;
  gameId?: string;
  platformId?: string;
  /** Photo de la console (catalogue d'iBox, `public/platforms`) : image de la case à la place d'une jaquette. */
  photo?: string;
  /** Onglet Consoles : marque de la console (colonne des marques, docs/ANDROID.md §46). */
  brand?: string;
  /** Section d'iBox Community ouverte en haut. */
  communityTab?: "feed" | "rooms";
  friendId?: string;
  /** Jeu RetroAchievements (Succès) qui n'est pas dans la bibliothèque. */
  raId?: number;
  /** Succès : part des succès obtenus (0 à 1). */
  progress?: number;
  /** Ami en ligne : sa photo de profil et ce qu'il fait. */
  avatar?: AvatarChoice | null;
  presence?: "playing" | "online" | "away";
  /** Case Amis : iNetbox hors ligne, ou pas de compte. */
  net?: "offline" | "signedOut";
  /** Case Application ou Système : la case elle-même (ouverture), son dessin (`TileArt`), son paquet. */
  shortcut?: Pick<Tile, "type" | "config">;
  art?: AppTileId;
  pkg?: string;
  /** logo choisi pour une case Application (catalogue d'illustrations) */
  logo?: string;
}

/**
 * Onglets dont l'écran du haut suit la case choisie (`SplitStage`). Community et Succès gardent leur
 * page en haut : leurs cases du bas l'ouvrent au premier toucher.
 */
export const SPLIT_GRID_TABS: readonly HomeTab[] = ["home", "consoles"];

/** Colonnes de la grille du bas (navigation à la croix). */
export const SPLIT_COLUMNS = 4;

export const useSplit = create<{
  /** Case choisie dans chaque onglet. */
  sel: Partial<Record<HomeTab, number>>;
  /** La croix pilote le menu du bas, ou l'étagère du haut (après A). */
  focus: "menu" | "shelf";
  /** Accueil du bas en personnalisation. */
  editing: boolean;
  /**
   * Accueil du bas (§34) : personnalisation ou fenêtre ouverte en bas ; B et Échap de la manette y
   * vont alors, au lieu de revenir en arrière en haut.
   */
  remote: { editing: boolean; open: boolean };
  /** Accueil du bas : jeu choisi dans une rangée (Ajoutés récemment, Favoris…), montré en haut. */
  picked: string | null;
  /**
   * Accueil du bas (§43) : étagère ouverte en haut (collection, Ma collection, console, recherche),
   * montrée tant que la croix est en haut (`focus` = "shelf"). `from` : case du bas d'où elle part.
   */
  /** `back` : la case montrée avant (B la remet en haut, §43.20). */
  open: { entry: SplitEntry; from?: string; back?: number } | null;
  /** Recherche menée en bas (§43) : texte tapé, ou `null` (fermée). */
  search: string | null;
  /** Onglet Consoles : colonne, marque et console retenue par marque (§46). */
  consoles: ConsolePlace;
  /** Fiche du jeu partagée (§43.13) : la croix est sur la partie du bas de la fiche. */
  sheetBottom: boolean;
}>(() => ({ sel: {}, focus: "menu", editing: false, remote: { editing: false, open: false }, picked: null, open: null, search: null, consoles: START_PLACE, sheetBottom: false }));

/** Événement de `window` : la croix remonte de la fiche du bas sur Jouer, en haut (§43.13). */
export const SHEET_UP = "ibox:sheet-up";

/** Couleurs des cases (tons d'iBox). */
const TONES = ["#B79CF2", "#FFB08A", "#F49AC1", "#79C2F7", "#6FD3AE", "#FFC94A"];

/** Disposition de l'accueil, comme `useHomeLayout` (hors React). */
export function currentLayout(): HomeLayout {
  const s = useSettings.getState();
  const { list, loaded } = useCollections.getState();
  const styles = useCollectionStyles.getState().styles;
  const refs: CollectionRef[] = loaded
    ? list.map((c) => ({ id: c.id, decor: !!styles[c.id]?.decor, wide: !(styles[c.id]?.decor || styles[c.id]?.iconStamp), decorSize: styles[c.id]?.decorSize }))
    : (s.homeLayout?.tiles ?? []).filter((t) => t.config?.collectionId !== undefined).map((t) => ({ id: t.config!.collectionId!, decor: t.type === "image" }));
  return normalizeLayout(s.homeLayout, refs, s.homeLayout ? undefined : s.homeBlocks);
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("{0}", String(n)));
const gamesCount = (n: number) => plural(n, "1 jeu", "{0} jeux");

/** Jeux joués, du plus récent au plus ancien. */
export function recentlyPlayed(games: Game[], limit = 24): Game[] {
  return games.filter((g) => g.lastPlayedAt).sort((a, b) => (b.lastPlayedAt! > a.lastPlayedAt! ? 1 : -1)).slice(0, limit);
}

function favoritesOf(games: Game[]): Game[] {
  const s = useSettings.getState();
  return orderFavorites(games.filter((g) => isFavorite(g, s.favorites)), s.favoriteOrder);
}

function entryOfTile(tile: Tile, i: number, games: Game[]): SplitEntry | null {
  const tone = TONES[i % TONES.length];
  const base = { key: `tile:${tile.id}`, tileId: tile.id, color: tone };
  switch (tile.type) {
    case "lastPlayed": {
      const played = recentlyPlayed(games, 1)[0];
      return { ...base, kind: "lastPlayed", label: "Reprendre", sub: played?.title ?? "Aucune partie", icon: "history", color: "#B79CF2" };
    }
    case "recent":
      return { ...base, kind: "recent", label: "Ajoutés récemment", sub: gamesCount(Math.min(games.length, 24)), icon: "clock", color: "#FFB08A" };
    case "favorites":
      return { ...base, kind: "favorites", label: "Favoris", sub: gamesCount(favoritesOf(games).length), icon: "star", color: "#F49AC1" };
    case "showcase":
      return { ...base, kind: "showcase", label: "Ma collection", sub: gamesCount(games.length), icon: "shelf", color: "#79C2F7" };
    case "consoles":
      return { ...base, kind: "consoles", label: "Consoles", sub: "Toutes vos consoles", icon: "gamepad", color: "#6FD3AE" };
    case "collection": {
      const c = useCollections.getState().list.find((x) => x.id === tile.config?.collectionId);
      if (!c) return null;
      return { ...base, kind: "collection", label: c.name, sub: gamesCount(c.gameIds.length), icon: "grid", color: c.color || tone, collectionId: c.id };
    }
    case "game": {
      const g = games.find((x) => x.id === tile.config?.gameId);
      if (!g) return null;
      return { ...base, kind: "game", label: g.title, sub: getPlatform(g.platformId)?.name ?? "", icon: "disc", color: getPlatform(g.platformId)?.theme.primary ?? tone, gameId: g.id };
    }
    case "platform": {
      // case Console : comme une console de l'onglet Consoles ; un émulateur n'a pas de place ici
      const p = tile.config?.platformId ? getPlatform(tile.config.platformId) : undefined;
      if (!p) return null;
      return { ...base, kind: "console", label: p.name, sub: p.manufacturer, icon: "gamepad", color: p.theme.primary, platformId: p.id, photo: consolePhoto(p.id) };
    }
    case "app":
    case "system": {
      const sys = tile.type === "system" ? tile.config?.system : undefined;
      return {
        ...base, kind: "shortcut", label: shortcutLabel(tile), sub: sys ? systemShortcut(sys).hint : "Application", icon: "apps",
        color: sys === "discord" ? "#5865F2" : tone, shortcut: { type: tile.type, config: tile.config }, art: sys ?? "app", pkg: tile.config?.pkg, logo: tile.type === "app" ? tile.config?.image : undefined,
      };
    }
    default:
      // titres, espaces et images : décor de la grille, sans place dans le menu
      return null;
  }
}

/** Cases de l'onglet (pure, d'après la bibliothèque et l'accueil enregistrés). */
export function splitEntries(tab: HomeTab): SplitEntry[] {
  const games = useLibrary.getState().games;
  if (tab === "home") {
    return channelTiles(currentLayout())
      .map((t, i) => entryOfTile(t, i, games))
      .filter((e): e is SplitEntry => !!e);
  }
  if (tab === "consoles") return consoleEntries(games);
  if (tab === "community") return communityEntries();
  if (tab === "achievements") return achievementEntries(useLibrary.getState().realGames);
  return [];
}

/**
 * Onglet Consoles (§46) : les consoles qui ont des jeux, marque par marque (ordre fixe des marques,
 * comme sur Windows : Nintendo, Sony, Microsoft, Sega, Atari, puis « Autres » pour le PC et
 * Android), puis iBox Platforms, qui a sa propre rangée en bas de la colonne des marques. Une
 * console sans jeu n'a rien à montrer : elle n'apparaît pas (iBox Platforms les liste toutes).
 */
export function consoleEntries(games: Game[]): SplitEntry[] {
  const counts = countByPlatform(games);
  const withGames = PLATFORMS.filter((p) => platformOnDevice(p.id) && (counts.get(p.id) ?? 0) > 0)
    // le PC et Android vont ensemble dans « Autres » : même rang que leur marque d'origine
    .map((p) => ({ ...p, manufacturer: brandLabel(p.manufacturer) }));
  const consoles = platformsByBrand(withGames).flatMap((b) => b.list.map<SplitEntry>((p) => ({
    key: `console:${p.id}`, kind: "console", label: p.name, sub: gamesCount(counts.get(p.id) ?? 0), icon: "gamepad",
    color: p.theme.primary, platformId: p.id, brand: b.name,
  })));
  return [...consoles, { key: "platforms", kind: "platforms", label: "iBox Platforms", sub: "Émulateurs et BIOS", icon: "chip", color: "#FF6A5C" }];
}

/** Rangées de la colonne des marques (dans l'ordre des cases) ; iBox Platforms en dernier, seul. */
export function consoleRows(entries: SplitEntry[]): ConsoleRow<SplitEntry>[] {
  const rows: ConsoleRow<SplitEntry>[] = [];
  for (const e of entries) {
    if (e.kind === "platforms") {
      rows.push({ name: e.label, items: [e], direct: true });
      continue;
    }
    const name = e.brand ?? "Autres";
    const row = rows.find((r) => r.name === name && !r.direct);
    if (row) row.items.push(e);
    else rows.push({ name, items: [e] });
  }
  return rows;
}

/**
 * Onglet Consoles : la place change, la case choisie (`sel`) suit l'élément montré. La même place
 * sert à la page d'un seul écran (`ConsolesPage`) : on retrouve sa console d'un mode à l'autre.
 */
export function setConsolePlace(place: ConsolePlace, entries = splitEntries("consoles")): void {
  const item = currentItem(consoleRows(entries), place);
  const index = item ? entries.indexOf(item) : 0;
  useSplit.setState((s) => ({ consoles: place, sel: { ...s.sel, consoles: Math.max(0, index) }, focus: "menu" }));
}

/**
 * Croix, A et B dans les colonnes de l'onglet Consoles (deux écrans, en haut). Renvoie le son à
 * jouer, ou `null` si la touche n'est pas pour les colonnes (B dans la colonne des marques).
 */
export function stepSplitConsoles(key: ConsoleKey): "move" | "enter" | "back" | "open" | "error" | "limit" | null {
  const entries = splitEntries("consoles");
  const rows = consoleRows(entries);
  const step = stepConsoles(rows, useSplit.getState().consoles, key, CONSOLE_GRID_COLS);
  switch (step.type) {
    case "pass":
      return null;
    case "limit":
      return "limit";
    case "move":
      setConsolePlace(step.place, entries);
      return step.sound;
    case "open": {
      const item = currentItem(rows, useSplit.getState().consoles);
      return item && activateSplit("consoles", entries.indexOf(item)) ? "open" : "error";
    }
  }
}

/** Toucher d'une marque en bas : elle est choisie, sa colonne de consoles apparaît. */
export function touchConsoleBrand(brand: number): void {
  const entries = splitEntries("consoles");
  setConsolePlace(placeOnBrand(consoleRows(entries), useSplit.getState().consoles, brand), entries);
}

/** Toucher d'une console en bas (ou case choisie autrement) : sa marque et sa colonne suivent. */
export function selectConsoleEntry(index: number): void {
  const entries = splitEntries("consoles");
  const target = entries[index];
  if (!target) return;
  const place = placeOf(consoleRows(entries), useSplit.getState().consoles, (e) => e === target);
  if (place) setConsolePlace(place, entries);
}

/** Consoles d'une marque, les plus fournies d'abord (dossier de sa case, §55). */
export function brandPlatformIds(items: SplitEntry[]): string[] {
  return items
    .map((e) => ({ id: e.platformId, n: entryGames(e).length }))
    .sort((a, b) => b.n - a.n)
    .flatMap((c) => (c.id ? [c.id] : []));
}

/** Photo détourée de la console (pas de tour pour le PC, comme le carrousel des consoles). */
export function consolePhoto(platformId: string): string | undefined {
  return platformId === "pc" ? undefined : consoleInfo(platformId)?.photo;
}

/** iBox Community : le quartier, les salons, les amis, puis les amis en ligne (8 au plus). */
function communityEntries(): SplitEntry[] {
  const { status, friends } = useInetbox.getState();
  const online = status === "online" ? friends.filter((f) => f.status !== "offline") : [];
  const out: SplitEntry[] = [
    { key: "community:feed", kind: "communityTab", communityTab: "feed", label: "Le quartier", sub: "Les nouvelles de vos amis", icon: "homes", color: "#6FD3AE" },
  ];
  if (isTauri() && capabilities().netplay) out.push({ key: "community:rooms", kind: "communityTab", communityTab: "rooms", label: "Salons", sub: "Jouer en ligne", icon: "globe", color: "#79C2F7" });
  // hors ligne ou sans compte : la case le dit, l'écran du bas explique quoi faire (§47)
  const net = status === "online" ? undefined : status === "signedOut" ? "signedOut" : "offline";
  const friendsSub = net === "offline" ? "Hors ligne" : net === "signedOut" ? "Non connecté" : online.length ? plural(online.length, "1 en ligne", "{0} en ligne") : "Personne en ligne";
  out.push({ key: "community:friends", kind: "friends", label: "Amis", sub: friendsSub, icon: "friends", color: "#F49AC1", net });
  online
    .sort((a, b) => Number(!!b.gameTitle) - Number(!!a.gameTitle) || Number(!!b.favorite) - Number(!!a.favorite))
    .slice(0, 8)
    .forEach((f, i) => out.push({
      key: `friend:${f.id}`, kind: "friend", friendId: f.id, label: f.displayName, sub: f.gameTitle ?? (f.status === "away" ? "Absent" : "En ligne"),
      icon: "user", color: (f.platformId && getPlatform(f.platformId)?.theme.primary) || TONES[i % TONES.length],
      avatar: f.avatar, presence: f.gameTitle ? "playing" : f.status === "away" ? "away" : "online",
    }));
  return out;
}

/** Jeux du bas, au plus : de quoi descendre loin sans alourdir l'état envoyé à l'écran du bas. */
const ACHIEVEMENT_ROWS = 60;

/**
 * Succès : la salle des trophées, puis tous les jeux qui ont des succès, RetroAchievements et Steam
 * mélangés, du plus récent au plus ancien (docs/ANDROID.md §47). D'après le dernier tableau connu de
 * l'écran Succès (`achievementsCache`) ; avant la première visite, les jeux joués des consoles suivies.
 */
/** Console d'iBox d'un numéro de console RetroAchievements. */
const raPlatform = (consoleId: number) => Object.entries(RA_SYSTEM).find(([, id]) => id === consoleId)?.[0];
/** Couleur d'une case de jeu sans image : celle de sa console (jamais un mur de jaune). */
const consoleTone = (platformId: string | undefined) => (platformId && getPlatform(platformId)?.theme.primary) || "#8E7CC3";

let memo: { games: Game[]; user: string; ra: unknown; steam: unknown; out: SplitEntry[] } | null = null;

function achievementEntries(games: Game[]): SplitEntry[] {
  // relu à chaque envoi vers l'écran du bas : rien n'est refait tant que rien n'a changé
  const u = useSettings.getState().raUsername ?? "";
  const raData = u ? readCache<unknown>(`ra-progress:${u}`) : undefined;
  const steamData = readCache<unknown>("steam-summary");
  if (memo && memo.games === games && memo.user === u && memo.ra === raData && memo.steam === steamData) return memo.out;
  const out = buildAchievementEntries(games);
  memo = { games, user: u, ra: raData, steam: steamData, out };
  return out;
}

function buildAchievementEntries(games: Game[]): SplitEntry[] {
  const user = useSettings.getState().raUsername;
  const steamGames = games.filter((g) => g.platformId === "pc" && steamAppId(g));
  const linked = !!user || steamGames.length > 0;
  const hub: SplitEntry = { key: "ra:hub", kind: "raHub", label: "Salle des trophées", sub: linked ? "" : "Relier RetroAchievements", icon: "trophy", color: "#FFC94A" };
  if (!linked) return [hub];
  type Row = SplitEntry & { at: string };
  const rows: Row[] = [];
  const ra = user ? readCache<RaGameProgress[]>(`ra-progress:${user}`) : undefined;
  for (const g of ra ?? []) {
    if (!g.total) continue;
    const lib = libraryGameFor(games, g.id, g.title, g.consoleId);
    rows.push({
      key: `ra:${g.id}`, kind: "raGame", label: lib?.title ?? g.title, sub: `${g.earned} / ${g.total} · ${g.console}`, icon: "trophy", progress: g.earned / g.total,
      color: consoleTone(lib?.platformId ?? raPlatform(g.consoleId)), gameId: lib?.id, raId: g.id, at: g.lastAt ?? "",
    });
  }
  const steam = steamGames.length ? readCache<SteamProgress[]>("steam-summary") : undefined;
  for (const p of steam ?? []) {
    if (!p.total) continue;
    const lib = steamGames.find((g) => steamAppId(g) === p.appid);
    if (!lib) continue;
    rows.push({
      key: `steam:${p.appid}`, kind: "raGame", label: lib.title, sub: `${p.earned} / ${p.total} · Steam`, icon: "trophy", progress: p.earned / p.total,
      color: "#2A475E", gameId: lib.id, at: p.lastAt ? new Date(p.lastAt * 1000).toISOString() : "",
    });
  }
  if (!ra && !steam) {
    // Succès jamais ouvert : les jeux joués des consoles suivies (et les jeux Steam), sans les chiffres
    const played = recentlyPlayed(games.filter((g) => (user && RA_SYSTEM[g.platformId] !== undefined) || steamAppId(g)), ACHIEVEMENT_ROWS);
    return [hub, ...played.map<SplitEntry>((g) => ({
      key: `ra:${g.id}`, kind: "raGame", label: g.title, sub: getPlatform(g.platformId)?.name ?? "", icon: "trophy",
      color: consoleTone(g.platformId), gameId: g.id,
    }))];
  }
  rows.sort((a, b) => b.at.localeCompare(a.at));
  return [hub, ...rows.slice(0, ACHIEVEMENT_ROWS).map(({ at: _at, ...e }) => e)];
}

/** Jeux montrés en haut pour une case (vide : la case ouvre autre chose). */
export function entryGames(entry: SplitEntry | undefined): Game[] {
  if (!entry) return [];
  const games = useLibrary.getState().games;
  switch (entry.kind) {
    case "lastPlayed": {
      const played = recentlyPlayed(games);
      return played.length ? played : recentlyAdded(games, 24);
    }
    case "recent":
      return recentlyAdded(games, 24);
    case "favorites":
      return favoritesOf(games);
    case "showcase":
      return [...games].sort((a, b) => a.title.localeCompare(b.title));
    case "collection": {
      // même ordre que la carte et l'étagère de la collection (règle automatique, ordre choisi)
      const c = useCollections.getState().list.find((x) => x.id === entry.collectionId);
      return c ? collectionGames(c, useLibrary.getState().realGames, useCollectionStyles.getState().styles[c.id]) : [];
    }
    case "search":
      return searchGames(games, entry.query ?? "");
    case "game":
    case "raGame":
      return games.filter((g) => g.id === entry.gameId);
    case "console":
      return games.filter((g) => g.platformId === entry.platformId).sort((a, b) => a.title.localeCompare(b.title));
    default:
      return [];
  }
}

/** Jeux trouvés par la recherche du bas : par le titre d'abord, puis genre, studio, année (§43). */
export function searchGames(games: Game[], query: string): Game[] {
  const q = query.trim();
  if (!q) return [];
  const titled = rank(games, q, (g) => g.title, 40);
  const seen = new Set(titled.map((r) => r.item.id));
  const facts = rank(games.filter((g) => !seen.has(g.id)), q, gameFacts, 20).filter((r) => r.score >= 40);
  return [...titled, ...facts].map((r) => r.item);
}

/** Case choisie de l'onglet (bornée). */
export function selectedIndex(tab: HomeTab, count: number): number {
  const at = useSplit.getState().sel[tab] ?? 0;
  return Math.max(0, Math.min(count - 1, at));
}

export function setSelected(tab: HomeTab, index: number): void {
  useSplit.setState((s) => ({ sel: { ...s.sel, [tab]: index }, focus: "menu" }));
}

/** Croix dans la grille du bas : nouvel indice (borné), ou le même au bord. */
export function moveInGrid(index: number, count: number, dir: "left" | "right" | "up" | "down", columns = SPLIT_COLUMNS): number {
  const step = dir === "left" ? -1 : dir === "right" ? 1 : dir === "up" ? -columns : columns;
  const next = index + step;
  if (next < 0 || next >= count) return index;
  // gauche / droite ne changent pas de rangée
  if ((dir === "left" || dir === "right") && Math.floor(next / columns) !== Math.floor(index / columns)) return index;
  return next;
}

// ——— actions (croix du haut et touchers du bas) ———

/** Événement de `window` : la croix passe sur l'étagère du haut (première jaquette). */
export const SPLIT_SHELF = "ibox:split-shelf";
/** Événement de `window` : la croix revient au menu du bas. */
export const SPLIT_MENU = "ibox:split-menu";
/** Événement de `window` : section d'iBox Community à montrer (`detail` : "feed" ou "rooms"). */
export const COMMUNITY_SECTION = "ibox:community-section";

/** Onglet du menu ; ramène à l'accueil si une autre page est ouverte en haut. */
export function splitTab(tab: HomeTab): void {
  const nav = useNav.getState();
  if (nav.stack.length > 1) nav.home();
  useHomeTab.getState().set(tab);
  useSplit.setState({ focus: "menu", editing: false });
  window.dispatchEvent(new CustomEvent(SPLIT_MENU));
}

/**
 * Ouvre la case : ses jeux passent sur l'étagère du haut, ou la page qu'elle désigne s'ouvre
 * (Consoles, iBox Platforms). `false` : rien à ouvrir (case vide).
 */
export function activateSplit(tab: HomeTab, index: number): boolean {
  const entry = splitEntries(tab)[index];
  if (!entry) return false;
  useSplit.setState((s) => ({ sel: { ...s.sel, [tab]: index }, open: null }));
  // Community et Succès : la page du haut s'ouvre sur la section ou le jeu de la case
  switch (entry.kind) {
    case "communityTab":
      window.dispatchEvent(new CustomEvent(COMMUNITY_SECTION, { detail: entry.communityTab }));
      return true;
    case "friends":
      // bascule : un second toucher sur « Amis » referme le panneau
      window.dispatchEvent(new Event("ibox:toggle-friends"));
      return true;
    case "friend":
      window.dispatchEvent(new CustomEvent("ibox:open-friends", { detail: { view: "profile", friendId: entry.friendId } }));
      return true;
    case "raHub":
      window.dispatchEvent(new CustomEvent("ibox:achievements-game"));
      return true;
    case "raGame":
      // un jeu RetroAchievements hors de la bibliothèque s'ouvre par son numéro
      window.dispatchEvent(new CustomEvent("ibox:achievements-game", { detail: entry.gameId ?? (entry.raId ? `ra-${entry.raId}` : undefined) }));
      return true;
  }
  if (entry.kind === "shortcut" && entry.shortcut) {
    openTile(entry.shortcut);
    return true;
  }
  if (entry.kind === "consoles") {
    splitTab("consoles");
    return true;
  }
  if (entry.kind === "platforms") {
    useNav.getState().go({ name: "platforms" });
    return true;
  }
  const list = entryGames(entry);
  // collection vide : elle s'ouvre quand même, sur « Ajouter des jeux » (§43.16)
  if (!list.length && entry.kind !== "collection") return false;
  // un seul jeu (Reprendre, case Jeu) : sa fiche, comme partout dans iBox (vol du boîtier compris)
  if (isSingleEntry(entry)) {
    useNav.getState().go({ name: "game", gameId: list[0].id }, list[0].id);
    return true;
  }
  useSplit.setState({ focus: "shelf" });
  window.dispatchEvent(new CustomEvent(SPLIT_SHELF));
  return true;
}

// ——— accueil du bas : étagères ouvertes en haut (§43) ———

// la croix revenue au menu du bas : l'étagère ouverte se referme (le haut remontre la case choisie)
useSplit.subscribe((s) => {
  if (s.focus === "menu" && s.open) useSplit.setState({ open: null });
});

/** Case du menu pour une étagère demandée par l'accueil du bas (`null` : rien à montrer). */
/**
 * Haut depuis l'écran du bas (§43.20) : l'étagère montrée en haut (Ma collection, une collection, une
 * recherche) prend la croix, telle qu'elle est. `false` : rien à piloter en haut (jeu seul, raccourci).
 */
export function takeShelf(): boolean {
  const { sel, focus } = useSplit.getState();
  if (focus === "shelf") return false;
  const entry = splitEntries("home")[sel.home ?? 0];
  if (!showsShelfOnMenu(entry, entryGames(entry).length)) return false;
  useSplit.setState({ focus: "shelf", open: null, picked: null });
  window.dispatchEvent(new CustomEvent(SPLIT_SHELF));
  return true;
}

export function shelfEntry(target: ShelfTarget): SplitEntry | null {
  const home = splitEntries("home");
  const games = useLibrary.getState().games;
  switch (target.kind) {
    case "tile":
      return home.find((e) => e.tileId === target.tileId) ?? null;
    case "collection": {
      const found = home.find((e) => e.kind === "collection" && e.collectionId === target.id);
      if (found) return found;
      const c = useCollections.getState().list.find((x) => x.id === target.id);
      return c ? { key: `collection:${c.id}`, kind: "collection", label: c.name, sub: gamesCount(c.gameIds.length), icon: "grid", color: c.color || TONES[0], collectionId: c.id } : null;
    }
    case "console": {
      const found = home.find((e) => e.kind === "console" && e.platformId === target.platformId);
      if (found) return found;
      const p = getPlatform(target.platformId);
      if (!p) return null;
      const n = games.filter((g) => g.platformId === p.id).length;
      return { key: `console:${p.id}`, kind: "console", label: p.name, sub: gamesCount(n), icon: "gamepad", color: p.theme.primary, platformId: p.id, photo: consolePhoto(p.id) };
    }
    case "all":
      return home.find((e) => e.kind === "showcase") ?? { key: "showcase", kind: "showcase", label: "Ma collection", sub: gamesCount(games.length), icon: "shelf", color: "#79C2F7" };
  }
}

/**
 * Accueil du bas : ouvre en haut l'étagère 3D d'une case, la croix passe en haut (A ouvre la fiche
 * du jeu, X le lance, B ou bas revient au menu du bas). Une case d'un seul jeu ouvre sa fiche ;
 * une autre case (Consoles, application…) fait ce que fait A. `false` : rien à ouvrir.
 */
export function openShelf(target: ShelfTarget, from?: string): boolean {
  const entry = shelfEntry(target);
  if (!entry) return false;
  const home = splitEntries("home");
  const at = home.findIndex((e) => e.key === entry.key);
  const before = useSplit.getState().sel.home ?? 0;
  if (at >= 0) useSplit.setState((s) => ({ sel: { ...s.sel, home: at } }));
  if (isSingleEntry(entry) || !["collection", "showcase", "console", "recent", "favorites", "search"].includes(entry.kind)) {
    return at >= 0 ? activateSplit("home", at) : false;
  }
  if (!entryGames(entry).length && entry.kind !== "collection") return false;
  // une autre étagère que celle montrée : B remettra la précédente (Ma collection…)
  const back = at !== before && home[before] && !isSingleEntry(home[before]) ? before : undefined;
  useSplit.setState({ open: { entry, from, back }, focus: "shelf", picked: null });
  window.dispatchEvent(new CustomEvent(SPLIT_SHELF));
  return true;
}

/** La croix quitte l'étagère du haut (B, Bas sous la dernière rangée) : l'étagère d'avant revient. */
export function leaveShelf(): void {
  const { open } = useSplit.getState();
  const back = open?.back;
  useSplit.setState((s) => ({ focus: "menu", open: null, ...(back !== undefined ? { sel: { ...s.sel, home: back } } : {}) }));
}

/** Case de la recherche du bas (`null` : rien de tapé). */
export function searchEntry(query: string | null): SplitEntry | null {
  const q = query?.trim();
  if (!q) return null;
  const n = searchGames(useLibrary.getState().games, q).length;
  return { key: "search", kind: "search", label: `« ${q} »`, sub: n ? gamesCount(n) : "Aucun jeu trouvé", icon: "search", color: "#79C2F7", query: q };
}

/**
 * Recherche menée en bas : le texte tapé (les jeux trouvés s'affichent en haut au fur et à mesure) ;
 * `submit` passe la croix sur l'étagère des résultats. `null` : recherche fermée.
 */
export function searchFromBottom(query: string | null, submit = false): boolean {
  // Taper une recherche montre ses résultats à jour en haut : l'étagère ouverte avant (collection, ancienne recherche) cède la place.
  useSplit.setState(query !== null && !submit && useSplit.getState().open ? { search: query, focus: "menu" } : { search: query });
  const entry = searchEntry(query);
  if (!entry) {
    if (useSplit.getState().open?.entry.kind === "search") useSplit.setState({ focus: "menu" });
    return !submit;
  }
  if (!submit) return true;
  if (!entryGames(entry).length) return false;
  useSplit.setState({ open: { entry }, focus: "shelf", picked: null });
  window.dispatchEvent(new CustomEvent(SPLIT_SHELF));
  return true;
}

/** Y sur une case Application ou Système : ses autres choix (Paramètres : Wi-Fi, Bluetooth…). */
export function moreSplit(tab: HomeTab, index: number): boolean {
  const entry = splitEntries(tab)[index];
  if (entry?.kind !== "shortcut" || !entry.shortcut || entry.shortcut.type !== "system" || !entry.shortcut.config?.system) return false;
  if (!systemShortcut(entry.shortcut.config.system).more?.length) return false;
  askMore(entry.shortcut);
  return true;
}

/** Ce que fait A sur une case (aide de l'écran qui montre les jeux). */
export function entryAction(entry: SplitEntry | undefined): "games" | "single" | "open" | "none" {
  if (!entry) return "none";
  if (entry.kind === "consoles" || entry.kind === "platforms") return "open";
  if (isSingleEntry(entry)) return entryGames(entry).length ? "single" : "none";
  return entryGames(entry).length ? "games" : "none";
}

/** Case d'un seul jeu : en haut, son boîtier 3D ; A ouvre sa fiche. Les autres montrent une étagère. */
/**
 * Au menu du bas, l'écran du haut montre-t-il l'étagère de la case ? Dès un jeu (§43.23) : une
 * collection d'un seul jeu (Cyberpunk, Alien…) restait vide en haut, le seuil était de deux jeux.
 * Pas pour un jeu seul, une console (son logo) ni une recherche d'un seul résultat (son boîtier).
 */
export function showsShelfOnMenu(entry: SplitEntry | undefined, count: number, picked = false): boolean {
  if (!entry || picked || isSingleEntry(entry) || entry.kind === "console") return false;
  if (entry.kind === "search" && count === 1) return false;
  return count > 0;
}

export function isSingleEntry(entry: SplitEntry | undefined): boolean {
  return entry?.kind === "lastPlayed" || entry?.kind === "game";
}

/** Déplace une case de l'accueil d'une place (vers la case voisine du menu). */
export function moveSplitTile(index: number, delta: -1 | 1): void {
  const entries = splitEntries("home");
  const entry = entries[index];
  const neighbour = entries[index + delta];
  if (!entry?.tileId || !neighbour?.tileId) return;
  const layout = currentLayout();
  const to = channelTiles(layout).findIndex((t) => t.id === neighbour.tileId);
  useSettings.getState().set("homeLayout", moveChannel(layout, entry.tileId, to));
  useSplit.setState((s) => ({ sel: { ...s.sel, home: index + delta } }));
}

/** Retire une case de l'accueil (une collection retirée existe toujours). */
export function removeSplitTile(index: number): void {
  const entry = splitEntries("home")[index];
  if (!entry?.tileId) return;
  useSettings.getState().set("homeLayout", removeTile(currentLayout(), entry.tileId));
  useSplit.setState((s) => ({ sel: { ...s.sel, home: Math.max(0, index - 1) } }));
}
