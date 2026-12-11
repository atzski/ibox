/**
 * Second écran des consoles Android (AYN Thor), côté fenêtre principale.
 *
 * L'écran du bas (`components/second/SecondScreen.tsx`) est une simple vue : cette fenêtre lui
 * pousse ce qu'il affiche (`SecondState`, plugin `ibox-android`, `second_screen_push`) et
 * exécute ses commandes tactiles (événement `second`). Base, Rust et réglages restent uniques.
 * Sans second écran, ou réglage coupé, rien n'est envoyé et rien ne change.
 *
 * Conception : docs/ANDROID.md, « Second écran ».
 */
import { usePlatformsSplit } from "@/components/platforms/platformsSplit";
import { companionYieldsScreen } from "./dualProjects";
import { appIcon } from "./homeShortcuts";
import { achievementArt, type AchievementArt } from "./achievementArt";
import { AVATAR_PRESETS } from "@/components/profile/Avatar";
import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import type { Game } from "@/domain/types";
import { getPlatform } from "@/domain/platforms";
import { useShell } from "@/app/shellState";
import { useNav } from "@/app/navigation";
import { useCommands } from "@/input/commands";
import { capabilities } from "./capabilities";
import { useSettings } from "./settings";
import { isFavorite, useLibrary } from "./library";
import { useLauncher } from "./launcher";
import { useCollections } from "./extras";
import { useManuals } from "./manuals";
import { useNowPlaying } from "./nowPlaying";
import { useInetbox } from "./inetbox";
import { raApi, raBadge, resolveRaId, useRaLive } from "./retro";
import { normalizeBlocks } from "./homeLayout";
import { sound } from "./sound";
import { brandIndex } from "@/app/consoleNav";
import { consoleIconThumb } from "@/components/consoles/logoThumb";
import { usePlatformArtStore } from "./platformArt";
import { type SplitEntry, brandPlatformIds, recentlyPlayed, activateSplit, consoleRows, entryGames, moveSplitTile, openShelf, removeSplitTile, searchEntry, searchFromBottom, selectConsoleEntry, selectedIndex, takeShelf, splitEntries, splitTab, touchConsoleBrand, useSplit, SPLIT_MENU, SHEET_UP } from "@/app/split";
import { useSession } from "./profiles";
import { INTRO_CLASS } from "@/intro/intro";
import { CUSTOMIZE_HOME, useHomeTab } from "@/app/homeTab";
import { useCollectionStyles } from "./extras";
import type { Route } from "@/app/navigation";
import { remoteSecond, runRemoteCommand, useGuestLive } from "@/components/remoteplay/guestLive";
import {
  parseCommand,
  secondPrefs,
  yieldsScreen,
  type SecondAchievements,
  type SecondBrand,
  type SecondCommand,
  type SecondGame,
  type SecondRevs,
  type SecondScreenPrefs,
  type SecondSheet,
  type SecondSplit,
  type SecondSplitEntry,
  type SecondState,
  type SecondTransient,
} from "@/components/second/model";

export interface SecondDisplay {
  id: number;
  name: string;
  width: number;
  height: number;
  density: number;
  presentation: boolean;
  target: boolean;
}

export interface SecondStatus {
  available: boolean;
  displays: SecondDisplay[];
  enabled: boolean;
  active: boolean;
  surface?: "activity" | "presentation" | null;
  bridge: boolean;
  displayId?: number | null;
  /** Écran du bas allumé (absent des anciennes versions du plugin : allumé). */
  on?: boolean;
  /** Surface demandée à Android, pas encore créée. */
  opening?: boolean;
}

interface SecondStore {
  status: SecondStatus | null;
  /** Écran laissé par iBox (jeu DS ou 3DS, iBox en arrière-plan) : sa surface est fermée exprès. */
  yielded: boolean;
}

/** État du second écran vu par Android (Paramètres › Second écran). */
export const useSecondScreen = create<SecondStore>(() => ({ status: null, yielded: false }));

/**
 * Le menu peut-il être en bas ? Il faut un écran du bas présent et allumé, dont la surface est
 * ouverte, en train de s'ouvrir, ou fermée exprès le temps d'une partie DS ou d'un passage en
 * arrière-plan (sinon l'accueil du haut basculerait à chaque retour). Écran débranché, éteint ou
 * refusé par Android : le menu revient en haut, sinon on ne pourrait plus rien choisir.
 */
export function bottomUsable(status: SecondStatus | null, yielded: boolean): boolean {
  if (!status?.available || status.on === false) return false;
  return status.active || !!status.opening || yielded;
}

export const secondScreenApi = {
  status: () => invoke<SecondStatus>("second_screen_status"),
  configure: (enabled: boolean, yielded: boolean, mode = "auto") => invoke<SecondStatus>("second_screen_configure", { enabled, mode, yielded }),
  push: (state: string) => invoke<void>("second_screen_push", { state }),
};

/**
 * Jeu DS ou 3DS joué sur les deux écrans de la console : écran du bas présent, allumé et laissé
 * au jeu (Paramètres › Second écran). iBox prépare alors l'émulateur pour deux écrans
 * (`android_emu_config.rs`, disposition `dual`).
 */
export function playsOnBothScreens(platformId: string | undefined): boolean {
  const status = useSecondScreen.getState().status;
  return !!status?.available && status.on !== false && yieldsScreen(platformId, secondPrefs(useSettings.getState().secondScreen));
}

/**
 * Où est l'accueil d'iBox sur deux écrans (préférence « nav ») : en bas (`bottom`, la vraie grille
 * de l'accueil en bas et les jeux de ce qui y est choisi en haut, docs/ANDROID.md §21 et §34), en
 * haut (`top` : l'accueil habituel en haut, la fiche du jeu choisi en bas, §34), ou un seul écran
 * (`off`). Il faut un écran du bas utilisable (`bottomUsable`) et l'assistant terminé ; sinon
 * l'accueil revient toujours en haut.
 */
export type SplitLayout = "off" | "bottom" | "top";
export function splitLayout(o: { capable: boolean; prefs: SecondScreenPrefs; usable: boolean; setupDone: boolean }): SplitLayout {
  if (!o.capable || !o.prefs.enabled || o.prefs.menu !== "nav" || !o.usable || !o.setupDone) return "off";
  return o.prefs.menuOnTop ? "top" : "bottom";
}

export function useSplitLayout(): SplitLayout {
  const prefs = useSecondPrefs();
  const usable = useSecondScreen((s) => bottomUsable(s.status, s.yielded));
  const setupDone = useSettings((s) => !!s.setupDone);
  return splitLayout({ capable: capabilities().secondScreen, prefs, usable, setupDone });
}

/** Même décision, hors React. */
export function currentSplitLayout(): SplitLayout {
  const s = useSettings.getState();
  const { status, yielded } = useSecondScreen.getState();
  return splitLayout({ capable: capabilities().secondScreen, prefs: secondPrefs(s.secondScreen), usable: bottomUsable(status, yielded), setupDone: !!s.setupDone });
}

/** Accueil sur l'écran du bas (les jeux de ce qui y est choisi en haut). */
export const useSplitActive = (): boolean => useSplitLayout() === "bottom";

/** Passe l'accueil sur l'autre écran (haut ou bas) : Paramètres, menu rapide. */
export function swapScreens(): void {
  const prefs = secondPrefs(useSettings.getState().secondScreen);
  useSplit.setState({ focus: "menu", editing: false, remote: { editing: false, open: false } });
  setSecondPrefs({ menuOnTop: !prefs.menuOnTop });
}

export const useSecondPrefs = (): SecondScreenPrefs => secondPrefs(useSettings((s) => s.secondScreen));
export function setSecondPrefs(patch: Partial<SecondScreenPrefs>): void {
  const s = useSettings.getState();
  s.set("secondScreen", { ...secondPrefs(s.secondScreen), ...patch });
}

// ——— Notes des jeux (écrites en bas, gardées ici) ———

const NOTES_KEY = "ibox.gameNotes";
function readNotes(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(NOTES_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
export function gameNote(gameId: string): string {
  return readNotes()[gameId] ?? "";
}
function saveNote(gameId: string, text: string) {
  const all = readNotes();
  if (text.trim()) all[gameId] = text;
  else delete all[gameId];
  try { localStorage.setItem(NOTES_KEY, JSON.stringify(all)); } catch { /* stockage plein */ }
}

// ——— Construction de l'état ———

const covers = new Map<string, Promise<string | undefined>>();

/** Jaquette réduite pour l'écran du bas (JPEG en `data:`, environ 40 Ko). */
function coverOf(game: Game, w = 420): Promise<string | undefined> {
  const key = `${game.id}|${w}|${game.media?.find((m) => m.kind === "front")?.addedAt ?? ""}`;
  let p = covers.get(key);
  if (!p) {
    p = import("@/art/covers")
      .then(({ getArtCanvas }) => getArtCanvas(game, "front"))
      .then((canvas) => {
        const h = Math.round((canvas.height / canvas.width) * w) || w;
        const out = document.createElement("canvas");
        out.width = w;
        out.height = h;
        out.getContext("2d")?.drawImage(canvas, 0, 0, w, h);
        return out.toDataURL("image/jpeg", 0.86);
      })
      .catch(() => undefined);
    covers.set(key, p);
    if (covers.size > 80) covers.delete(covers.keys().next().value as string);
  }
  return p;
}

function gameOf(game: Game, cover: string | undefined): SecondGame {
  const platform = getPlatform(game.platformId);
  const manual = game.dbId !== undefined ? useManuals.getState().byGame[game.dbId] : undefined;
  return {
    id: game.id,
    title: game.title,
    platformId: game.platformId,
    platform: platform?.name ?? game.platformId,
    tint: platform ? [platform.theme.primary, platform.theme.deep] : ["#B9A6E8", "#6A54B4"],
    year: game.year,
    developer: game.developer ?? game.publisher,
    genre: game.genre,
    players: game.players,
    summary: game.description,
    playSeconds: game.playSeconds,
    playCount: game.playCount,
    lastPlayedAt: game.lastPlayedAt,
    favorite: isFavorite(game, useSettings.getState().favorites),
    cover,
    hasManual: !!manual,
    manualPages: manual?.pages ?? null,
  };
}

/** Jeu concerné : celui en cours, sinon celui choisi dans les menus. */
function currentGame(): Game | null {
  const { current } = useLauncher.getState();
  const games = useLibrary.getState().games;
  if (current) return games.find((g) => g.dbId === current.gameId) ?? null;
  if (currentSplitLayout() === "top") return chosenOnTopHome(games);
  return useShell.getState().ambientGame;
}

/** Case de l'accueil du haut qui a la croix (accueil en haut, §43.11) ; null hors d'une case. */
let topTile: string | null = null;

/**
 * Accueil en haut : le « Jeu choisi » du bas suit la case choisie en haut (le jeu montré si c'est un
 * des siens, sinon le premier de la case : collection, console, derniers lancés…), et à défaut le
 * dernier jeu lancé (§43.11) ; plus le premier jeu de la liste, figé.
 */
function chosenOnTopHome(games: Game[]): Game | null {
  const ambient = useShell.getState().ambientGame;
  const entry = topTile && useNav.getState().stack.length <= 1 ? splitEntries("home").find((e) => e.tileId === topTile) : undefined;
  if (entry) {
    const inTile = entryGames(entry);
    if (ambient && inTile.some((g) => g.id === ambient.id)) return ambient;
    if (inTile[0]) return inTile[0];
  }
  // hors de l'accueil (fiche, bibliothèque) : le jeu montré
  if (useNav.getState().stack.length > 1 && ambient) return ambient;
  return recentlyPlayed(games, 1)[0] ?? ambient;
}

function phase(): SecondState["phase"] {
  const p = useLauncher.getState().phase;
  return p === "running" ? "playing" : p === "animating" || p === "starting" ? "launching" : "menu";
}

// ——— Menu du bas ———

/** Menu : onglet, cases (avec la petite jaquette de leur premier jeu), choix et croix. */
/**
 * Fiche d'un jeu ouverte en haut, accueil en bas (§43.13) : le reste de la fiche va en bas
 * (consoles, PC et applications Android, §43.19).
 */
function sharedSheet(): SecondSheet | null {
  if (currentSplitLayout() !== "bottom") return null;
  const top = useNav.getState().stack.at(-1);
  if (top?.name !== "game") return null;
  const game = useLibrary.getState().games.find((g) => g.id === top.gameId);
  if (!game || !sheetSplits(game)) return null;
  return { gameId: game.id, focus: useSplit.getState().sheetBottom };
}

/** Fiches partagées entre les deux écrans : consoles (§43.13), PC et applications Android (§43.19). */
export function sheetSplits(game: Pick<Game, "platformId">): boolean {
  return !!game.platformId;
}

async function splitState(): Promise<SecondSplit> {
  const tab = useHomeTab.getState().tab;
  const entries = splitEntries(tab);
  const { focus, editing, open, search } = useSplit.getState();
  const covers = await Promise.all(entries.map((e): Promise<string | AchievementArt | undefined> => {
    // une console : sa photo (adresse de l'application), pas la jaquette de son premier jeu
    if (e.photo || e.art) return Promise.resolve(undefined);
    const first = entryGames(e)[0];
    // Succès : le fond de la fiche, flouté, et son logo (pas la jaquette, docs/ANDROID.md §47)
    if (first && e.kind === "raGame") return achievementArt(first).then((art): Promise<string | AchievementArt | undefined> | AchievementArt => art ?? coverOf(first, 180));
    return first ? coverOf(first, 180) : Promise.resolve(undefined);
  }));
  // case Application : l'icône réelle de l'application, dans le cadre d'iBox
  const icons = await Promise.all(entries.map((e) => (e.logo ? Promise.resolve(e.logo) : e.pkg ? appIcon(e.pkg) : Promise.resolve(null))));
  // Consoles (§46) : les marques, et le logo des seules consoles de la marque choisie (la colonne visible)
  const consoles = tab === "consoles" ? consoleColumns(entries) : null;
  const consoleIcons = consoles ? await Promise.all(entries.map((e) => (e.platformId && e.brand === consoles.name ? consoleIconThumb(e.platformId, ICON_PX) : Promise.resolve(null)))) : [];
  return {
    tab,
    entries: entries.map((e, i) => ({
      key: e.key, label: e.label, sub: e.sub, color: e.color, icon: e.icon, tile: !!e.tileId, photo: e.photo && new URL(e.photo, location.href).href,
      ...coverField(covers[i]), ...directFields(e),
      ...(e.art ? { art: e.art } : {}), ...(icons[i] ? { appIcon: icons[i]! } : {}), ...(e.logo ? { appFill: true } : {}),
      ...(e.brand ? { brand: e.brand, count: entryGames(e).length, ...(e.platformId ? { short: getPlatform(e.platformId)?.shortName } : {}) } : {}),
      ...(consoleIcons[i] ? { consoleIcon: consoleIcons[i]! } : {}),
    })),
    ...(consoles ? { brands: await brandIcons(consoles.brands), brand: consoles.brand, column: consoles.column, look: useSettings.getState().consoleTiles ?? "auto" } : {}),
    sel: entries.length ? selectedIndex(tab, entries.length) : 0,
    // une fiche (ou une autre page) en haut, au retour d'une partie aussi : le haut a la main, le
    // bas se met en retrait (§43.11)
    focus: useNav.getState().stack.length > 1 ? "shelf" : focus,
    editing,
    shown: focus === "shelf" ? (open?.from ?? null) : null,
    search: tab === "home" && search !== null ? { query: search, count: searchEntry(search) ? entryGames(searchEntry(search)!).length : 0 } : null,
  };
}

/** Taille des icônes envoyées au bas (cases jusqu'à 200 px, écran dense). */
const ICON_PX = 192;

/** Les marques pour le bas : les icônes de leur dossier, déjà préparées (en cache après le premier envoi). */
async function brandIcons(brands: ReturnType<typeof consoleColumns>["brands"]): Promise<SecondBrand[]> {
  return Promise.all(brands.map(async ({ platformIds, ...b }) => {
    const icons = (await Promise.all(platformIds.map((id) => consoleIconThumb(id, 96)))).filter((s): s is string => !!s);
    return icons.length ? { ...b, icons } : b;
  }));
}

/** Colonne des marques de l'onglet Consoles : rangées, marque choisie et colonne qui a la croix. */
function consoleColumns(entries: ReturnType<typeof splitEntries>) {
  const rows = consoleRows(entries);
  const place = useSplit.getState().consoles;
  const brand = brandIndex(rows, place);
  const brands = rows.map((r) => ({
    name: r.name, consoles: r.direct ? 0 : r.items.length, games: r.items.reduce((n, e) => n + entryGames(e).length, 0), ...(r.direct ? { direct: true } : {}),
    platformIds: r.direct ? [] : brandPlatformIds(r.items).slice(0, 4),
  }));
  return { brands, brand, name: rows[brand]?.name, column: rows[brand]?.direct ? ("brands" as const) : place.column };
}

/**
 * Intro, assistant ou « Qui joue ? » sur l'écran du haut (§43) : l'écran du bas reste sobre, le
 * logo seul, et l'accueil n'y arrive qu'une fois le profil choisi.
 */
export function gateShown(): boolean {
  const s = useSettings.getState();
  if (!s.setupDone) return true;
  if (document.documentElement.classList.contains(INTRO_CLASS)) return true;
  const { chosen, forced } = useSession.getState();
  return (!!s.askProfileOnStart || forced) && !chosen;
}

/** Image de la case : jaquette, ou fond et logo d'un jeu de Succès. */
function coverField(c: string | AchievementArt | undefined): Pick<SecondSplitEntry, "cover" | "logo"> {
  if (!c) return {};
  return typeof c === "string" ? { cover: c } : { cover: c.url, ...(c.logo ? { logo: true } : {}) };
}

/** Community et Succès (§47) : ce qu'il faut à l'écran du bas pour leur mise en page. */
function directFields(e: SplitEntry): Partial<SecondSplitEntry> {
  if (!["communityTab", "friends", "friend", "raHub", "raGame"].includes(e.kind)) return {};
  const out: Partial<SecondSplitEntry> = { kind: e.kind };
  if (e.progress !== undefined) out.progress = e.progress;
  if (e.presence) out.presence = e.presence;
  if (e.net) out.net = e.net;
  const a = e.avatar;
  if (a?.type === "image" && a.dataUrl.length < 120_000) out.avatar = { image: a.dataUrl };
  else if (a?.type === "preset") {
    const p = AVATAR_PRESETS.find((x) => x.id === a.id);
    if (p) out.avatar = { from: p.from, to: p.to, icon: p.icon };
  }
  return out;
}

// ——— Versions des données de l'accueil du bas ———

const revs: SecondRevs = { library: 0, collections: 0, settings: 0 };

// ——— Messages de passage (réponses aux appels relayés, touches) ———

function pushTransient(msg: SecondTransient) {
  if (!running) return;
  void secondScreenApi.push(JSON.stringify(msg)).catch(() => undefined);
}

/**
 * Touche de la manette pour l'accueil du bas (deux écrans, accueil en bas) : la manette reste en
 * haut, l'accueil du bas la rejoue (`components/second/remote.ts`).
 */
export function pushKeyToBottom(key: string): void {
  pushTransient({ __key: key });
}

// ——— Personnaliser l'accueil du bas (§39) ———

/**
 * Deux écrans, accueil en bas : la personnalisation s'ouvre en bas (onglet Accueil), là où est
 * l'accueil, jamais sur l'écran du haut. Rien si l'accueil n'est pas en bas.
 */
export function customizeBottomHome(): boolean {
  if (currentSplitLayout() !== "bottom" || !running) return false;
  if (useHomeTab.getState().tab !== "home") runSplitCommand({ type: "split", action: "tab", tab: "home" });
  pushTransient({ __edit: true });
  return true;
}

// ——— Photo de l'accueil du bas (« Partager mon accueil », §39) ———

let shotSeq = 0;
const shots = new Map<number, { resolve: (s: { preview: string; thumb: string }) => void; reject: (e: Error) => void; timer: number }>();

/**
 * Photo de l'accueil affiché sur l'écran du bas (deux écrans, accueil en bas) : la page du bas se
 * repeint elle-même (`services/homePhoto.ts`) et renvoie ses JPEG en base64.
 */
export function requestBottomShot(): Promise<{ preview: string; thumb: string }> {
  if (!running) return Promise.reject(new Error("Écran du bas éteint."));
  const id = ++shotSeq;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      if (shots.delete(id)) reject(new Error("La photo de l’accueil a échoué."));
    }, 15_000);
    shots.set(id, { resolve, reject, timer });
    pushTransient({ __shot: id });
  });
}

function receiveShot(cmd: Extract<SecondCommand, { type: "shot" }>) {
  const wait = shots.get(cmd.id);
  if (!wait) return;
  shots.delete(cmd.id);
  window.clearTimeout(wait.timer);
  if (cmd.preview && cmd.thumb) wait.resolve({ preview: cmd.preview, thumb: cmd.thumb });
  else wait.reject(new Error(cmd.error || "La photo de l’accueil a échoué."));
}

/** Appels relayés qui ne font que lire : ils ne demandent pas de relire la bibliothèque en haut. */
const READ_ONLY = /(^plugin:|(^|_)(list|get|info|status|read|browse|load|exists|art|media|cover|covers|stats|count|search|query|find|icon|icons|path|paths|palette|thumbnail|thumb|url|state)(_|$))/;
let resyncTimer: number | undefined;
/** Un appel relayé a pu changer la base (favori, collection…) : bibliothèque et collections relues. */
function resyncAfterRemoteWrite() {
  window.clearTimeout(resyncTimer);
  resyncTimer = window.setTimeout(() => {
    void useLibrary.getState().reload();
    void useCollections.getState().load();
  }, 400);
}

/** Octets en base64, par tranches (pas de dépassement de pile sur un gros fichier). */
function bytesToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function runRemoteIpc(cmd: Extract<SecondCommand, { type: "ipc" }>) {
  try {
    const value = await invoke(cmd.cmd, cmd.args);
    // un fichier (icône d'une console…) ne passe pas tel quel dans le relais JSON : en base64
    pushTransient({ __ipc: cmd.id, ok: true, value: value instanceof ArrayBuffer ? { __bytes: bytesToBase64(value) } : value });
    if (!READ_ONLY.test(cmd.cmd)) resyncAfterRemoteWrite();
  } catch (e) {
    pushTransient({ __ipc: cmd.id, ok: false, error: String(e) });
  }
}

/** Réglages changés par l'accueil du bas (stockage partagé) : relus ici. */
async function rereadSettings() {
  await Promise.all([useSettings.persist.rehydrate(), useCollectionStyles.persist.rehydrate()]);
}

/** Élément choisi dans l'accueil du bas : sa case devient celle que montre l'écran du haut. */
function focusFromBottom(tileId: string | undefined, gameId: string | undefined) {
  // la case dont l'étagère vient de s'ouvrir en haut (toucher : l'annonce arrive juste après) :
  // la croix reste en haut
  const { open, focus } = useSplit.getState();
  if (focus === "shelf" && open?.from && open.from === tileId && !gameId) return;
  // une fiche en haut (au retour d'une partie, le bas réannonce son élément) : elle garde la main et
  // son fond ; l'accueil n'est pas réveillé derrière elle (§43.11)
  if (useNav.getState().stack.length > 1) return;
  const entries = splitEntries("home");
  const at = tileId ? entries.findIndex((e) => e.tileId === tileId) : -1;
  if (at >= 0) useSplit.setState((s) => ({ sel: { ...s.sel, home: at }, focus: "menu", picked: gameId ?? null }));
  else useSplit.setState({ picked: gameId ?? null });
}

// ——— Succès de la partie en cours ———

let achievements: { gameId: string; data: SecondAchievements } | null = null;
let achievementsFor: string | null = null;

async function loadAchievements(game: Game, force: boolean) {
  const user = useSettings.getState().raUsername;
  achievementsFor = game.id;
  if (!user) {
    achievements = { gameId: game.id, data: { linked: false, earned: 0, total: 0, points: 0, list: [] } };
    return schedule();
  }
  try {
    const raId = await resolveRaId(game);
    if (!raId) {
      achievements = { gameId: game.id, data: { linked: true, earned: 0, total: 0, points: 0, list: [] } };
      return schedule();
    }
    const detail = await raApi.game(raId, user, force);
    const fresh = new Set(useRaLive.getState().unlocked.filter((a) => a.gameId === raId).map((a) => a.id));
    const list = detail.achievements.map((a) => ({
      id: a.id,
      title: a.title,
      description: a.description,
      points: a.points,
      badge: raBadge(a.badge, !(a.earnedAt || fresh.has(a.id))),
      earned: !!(a.earnedAt || fresh.has(a.id)),
      fresh: fresh.has(a.id),
    }));
    // fraîchement débloqués d'abord, puis à obtenir, puis obtenus
    list.sort((a, b) => Number(!!b.fresh) - Number(!!a.fresh) || Number(a.earned) - Number(b.earned));
    if (achievementsFor !== game.id) return;
    achievements = {
      gameId: game.id,
      data: { linked: true, earned: list.filter((a) => a.earned).length, total: list.length, points: list.filter((a) => a.earned).reduce((n, a) => n + a.points, 0), list: list.slice(0, 60) },
    };
    schedule();
  } catch {
    /* hors ligne : la liste reviendra à la prochaine annonce */
  }
}

// ——— Manuel ———

let manualPage: SecondState["manualPage"] = null;

async function showManualPage(index: number) {
  const game = currentGame();
  const manual = game?.dbId !== undefined ? useManuals.getState().byGame[game.dbId] : undefined;
  if (!game || !manual) return;
  try {
    const { pageRatios, renderPage } = await import("./manualPdf");
    const count = (await pageRatios(manual.gameId, manual.addedAt)).length;
    const n = Math.min(Math.max(0, index), Math.max(0, count - 1));
    const page = await renderPage(manual.gameId, manual.addedAt, n, 1000);
    const src = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(page.blob);
    });
    manualPage = { index: n, count, src };
    schedule();
  } catch (e) {
    console.warn("iBox : page du manuel pour l'écran du bas", e);
  }
}

// ——— Envoi ———

let timer: number | undefined;
let lastSent = "";
let running = false;

/** Envoi groupé (120 ms) ; `delay` plus court pour ce qui doit suivre la croix (frise d'iBox Platforms). */
function schedule(delay?: unknown) {
  if (!running) return;
  window.clearTimeout(timer);
  // appelée aussi comme écouteur (`subscribe(schedule)`) : un argument qui n'est pas un nombre vaut 120 ms
  timer = window.setTimeout(() => void send(), typeof delay === "number" ? delay : 120);
}

async function send() {
  const s = useSettings.getState();
  const prefs = secondPrefs(s.secondScreen);
  const status = useSecondScreen.getState().status;
  if (!prefs.enabled || !status?.available) return;
  // assistant ouvert : l'accueil derrière lui choisit déjà un jeu, qui n'a rien à faire en bas (D15)
  const setup = !s.setupDone;
  // intro et « Qui joue ? » : le bas attend, sobre (§43)
  const gate = gateShown();
  // session d'invité Remote Play en haut : l'écran du bas lui est donné (docs/ANDROID.md §37)
  const remote = setup ? null : remoteSecond();
  const game = gate || remote ? null : currentGame();
  const cover = game ? await coverOf(game) : undefined;
  const music = useNowPlaying.getState();
  const now = music.enabled ? music.state?.now : null;
  const launcher = useLauncher.getState();
  const layout = currentSplitLayout();
  // accueil en haut : la fiche du jeu choisi en bas, pas de menu
  const menu = prefs.menu === "nav" && !gate && !remote && phase() === "menu" && layout !== "top";
  const split = menu ? await splitState() : null;
  const sheet = menu ? sharedSheet() : null;
  // iBox Platforms en haut : la frise et les infos en bas (docs/ANDROID.md §54)
  const platforms = menu && useNav.getState().stack.at(-1)?.name === "platforms" ? usePlatformsSplit.getState().state : null;
  const dark = document.documentElement.dataset.theme === "dark";
  const state: SecondState = {
    v: 1,
    lang: s.language ?? "en",
    dark,
    reduced: document.documentElement.dataset.motion === "reduced",
    sound: { enabled: s.soundEnabled, volume: s.soundVolume },
    prefs,
    phase: phase(),
    setup,
    gate,
    game: game ? gameOf(game, cover) : null,
    session: launcher.current ? { startedAt: launcher.current.startedAt, emulator: launcher.current.emulatorName } : null,
    achievements: game && achievements?.gameId === game.id ? achievements.data : null,
    music: now ? { title: now.title, artist: now.artist, playing: now.playing, artwork: now.artwork } : null,
    collections: useCollections.getState().list.map((c) => ({ id: c.id, name: c.name, color: c.color, count: c.gameIds.length })),
    note: game ? gameNote(game.id) : "",
    manualPage: game && manualPage ? manualPage : null,
    libraryCount: useLibrary.getState().games.length,
    friendsOnline: useInetbox.getState().status === "online" ? useInetbox.getState().friends.filter((f) => f.status !== "offline").length : 0,
    split,
    revs: { ...revs },
    remote,
    sheet,
    platforms,
  };
  const json = JSON.stringify(state);
  if (json === lastSent) return;
  lastSent = json;
  await secondScreenApi.push(json).catch(() => undefined);
}

// ——— Commandes du bas ———

function openCollection(id: number) {
  const s = useSettings.getState();
  s.set("homeBlocks", normalizeBlocks(s.homeBlocks).map((b) => (b.id === "collections" ? { ...b, visible: true } : b)));
  const nav = useNav.getState();
  const away = nav.stack.length > 1;
  if (away) nav.home();
  window.setTimeout(() => window.dispatchEvent(new CustomEvent("ibox:open-collection", { detail: id })), away ? 650 : 16);
}

/** Exécute un toucher de l'écran du bas sur l'écran du haut. */
export function runSecondCommand(cmd: SecondCommand): void {
  const nav = useNav.getState();
  const playing = useLauncher.getState().phase === "running";
  switch (cmd.type) {
    case "ready":
      lastSent = "";
      return schedule();
    case "open":
      // pendant une partie, iBox est derrière l'émulateur : rien à ouvrir en haut
      if (playing) return;
      if (cmd.target === "search") useCommands.getState().setSearch(true);
      else if (cmd.target === "friends") window.dispatchEvent(new CustomEvent("ibox:open-friends"));
      else if (cmd.target === "library" || cmd.target === "collections") nav.go({ name: "library", platformId: "all" });
      else if (cmd.target === "achievements") nav.go({ name: "achievements" });
      else if (cmd.target === "settings") nav.go({ name: "settings" });
      return;
    case "collection":
      if (!playing) openCollection(cmd.id);
      return;
    case "game": {
      const game = currentGame();
      if (!game || playing) return;
      if (cmd.action === "open") nav.go({ name: "game", gameId: game.id });
      else if (cmd.action === "play" && game.dbId !== undefined) void useLauncher.getState().play(game.dbId, game.title);
      else if (cmd.action === "favorite") void useLibrary.getState().toggleFavorite(game).then(schedule);
      return;
    }
    case "return":
      // iBox revient déjà au premier plan (Kotlin) ; la session se clôt comme au retour habituel
      sound.play("home");
      return;
    case "manual":
      return void showManualPage(cmd.index);
    case "note":
      saveNote(cmd.gameId, cmd.text);
      return schedule();
    case "music":
      return void useNowPlaying.getState().control(cmd.action).then(schedule, () => undefined);
    case "split":
      if (playing) return;
      return runSplitCommand(cmd);
    // accueil du bas (§34) : appels, pages, parties et réglages passent par ici
    case "ipc":
      return void runRemoteIpc(cmd);
    case "nav":
      if (playing) return;
      if (cmd.op === "home") return nav.home();
      return nav.go(cmd.route as unknown as Route, cmd.focusId);
    case "play":
      if (!playing) void useLauncher.getState().play(cmd.dbId, cmd.title);
      return;
    case "remote":
      return runRemoteCommand(cmd.action, cmd.action === "say" ? cmd.text : undefined);
    case "shot":
      return receiveShot(cmd);
    case "platforms":
      if (!playing) usePlatformsSplit.getState().run?.(cmd);
      return;
    case "sheet":
      // application retirée de la bibliothèque depuis le bas (§43.19) : la fiche du haut se referme
      if (cmd.action === "close") {
        const { stack, back } = useNav.getState();
        if (stack[stack.length - 1]?.name === "game") back();
        useSplit.setState({ focus: "menu", sheetBottom: false });
        window.setTimeout(() => window.dispatchEvent(new CustomEvent(SPLIT_MENU)), 60);
        return;
      }
      useSplit.setState({ sheetBottom: false });
      window.dispatchEvent(new Event(SHEET_UP));
      return;
    case "sync":
      if (cmd.what === "settings") void rereadSettings();
      else if (cmd.what === "collections") void useCollections.getState().load();
      else void useLibrary.getState().reload();
      return;
  }
}

/** Touchers du menu du bas. */
function runSplitCommand(cmd: Extract<SecondCommand, { type: "split" }>) {
  const tab = useHomeTab.getState().tab;
  switch (cmd.action) {
    case "tab":
      if (cmd.tab !== tab) sound.play("tab");
      return splitTab(cmd.tab);
    case "select":
      // Consoles : la marque et la colonne suivent la console touchée (§46)
      if (tab === "consoles") selectConsoleEntry(cmd.index);
      else useSplit.setState((s) => ({ sel: { ...s.sel, [tab]: cmd.index }, focus: "menu", shelfSel: 0 }));
      window.dispatchEvent(new CustomEvent(SPLIT_MENU));
      return sound.play("move");
    case "look":
      // crayon des consoles, en bas (§46.8) : le réglage est gardé ici
      useSettings.getState().set("consoleTiles", cmd.look);
      return sound.play("move");
    case "brand":
      if (tab !== "consoles") return;
      touchConsoleBrand(cmd.index);
      window.dispatchEvent(new CustomEvent(SPLIT_MENU));
      return sound.play("move");
    case "focus":
      return focusFromBottom(cmd.tileId, cmd.gameId);
    case "layer":
      useSplit.setState({ remote: { editing: cmd.editing, open: cmd.open } });
      return;
    case "activate":
      if (tab === "consoles") selectConsoleEntry(cmd.index);
      return sound.play(activateSplit(tab, cmd.index) ? "open" : "error");
    case "edit":
      useSplit.setState({ editing: cmd.on, focus: "menu" });
      return;
    case "move":
      moveSplitTile(cmd.index, cmd.delta);
      return sound.play("move");
    case "remove":
      removeSplitTile(cmd.index);
      return sound.play("back");
    case "up":
      return sound.play(takeShelf() ? "move" : "limit");
    case "add":
      // la grille du haut s'ouvre en personnalisation, avec ses outils d'ajout
      useSplit.setState({ editing: false });
      window.dispatchEvent(new CustomEvent(CUSTOMIZE_HOME));
      return sound.play("open");
    case "open": {
      // l'étagère de la case s'ouvre en haut, l'accueil reste en bas (§43)
      const nav = useNav.getState();
      if (nav.stack.length > 1) nav.home();
      if (tab !== "home") useHomeTab.getState().set("home");
      return sound.play(openShelf(cmd.target, cmd.from) ? "open" : "error");
    }
    case "search":
      if (cmd.submit) return sound.play(searchFromBottom(cmd.query, true) ? "open" : "error");
      searchFromBottom(cmd.query);
      return;
  }
}

// ——— Démarrage ———

/** Réglages envoyés l'un après l'autre (deux appels concurrents pourraient arriver dans le désordre). */
let configuring: Promise<void> = Promise.resolve();
function configure(): Promise<void> {
  configuring = configuring.then(applyConfig, applyConfig);
  return configuring;
}

async function applyConfig() {
  const s = useSettings.getState();
  const prefs = secondPrefs(s.secondScreen);
  const game = currentGame();
  const { phase: launch } = useLauncher.getState();
  // iBox quitté (accueil d'Android, autre application) hors d'une partie : l'écran du bas est rendu
  // au système ; pendant une partie, il reste (sauf jeux DS et 3DS)
  const away = document.hidden && (launch === "idle" || launch === "error");
  const yielded = away || (launch === "running" && (yieldsScreen(game?.platformId, prefs) || (prefs.yieldDualScreen && (await companionYieldsScreen(game ?? undefined)))));
  const status = await secondScreenApi.configure(prefs.enabled, yielded, prefs.surface ?? "auto").catch(() => null);
  useSecondScreen.setState(status ? { status, yielded } : { yielded });
  lastSent = "";
  schedule();
}

/**
 * Écran du bas (Android). Appelé une fois au démarrage (App) ; sans capacité `secondScreen`
 * (bureau, Steam Deck), ne fait rien.
 */
export function startSecondScreen(): () => void {
  if (!capabilities().secondScreen) return () => undefined;
  running = true;
  const offs: Array<() => void> = [];
  let stopped = false;

  void (async () => {
    const { addPluginListener } = await import("@tauri-apps/api/core");
    const listener = await addPluginListener<{ type: string; status?: SecondStatus; command?: unknown }>("ibox-android", "second", (e) => {
      if (e.type === "displays" && e.status) {
        const had = useSecondScreen.getState().status?.active;
        useSecondScreen.setState({ status: e.status });
        if (e.status.active && !had) lastSent = "";
        schedule();
      } else if (e.type === "command") {
        const cmd = parseCommand(e.command);
        if (cmd) runSecondCommand(cmd);
      }
    });
    if (stopped) return void listener.unregister();
    offs.push(() => void listener.unregister());
    await configure();
  })().catch((e) => console.warn("iBox : second écran indisponible", e));

  // ce qui change l'écran du bas
  let lastPrefs = JSON.stringify(secondPrefs(useSettings.getState().secondScreen));
  offs.push(
    useSettings.subscribe((s) => {
      const p = JSON.stringify(secondPrefs(s.secondScreen));
      revs.settings++;
      if (p !== lastPrefs) {
        lastPrefs = p;
        void configure();
      } else schedule();
    }),
  );
  offs.push(useShell.subscribe((s, prev) => s.ambientGame !== prev.ambientGame && schedule()));
  // accueil en haut : la case qui reçoit la croix décide du jeu montré en bas (§43.11)
  const onFocus = (e: FocusEvent) => {
    const box = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-tile-box]");
    const tile = box?.dataset.tileBox ?? null;
    if (tile === topTile) return;
    topTile = tile;
    if (currentSplitLayout() === "top") schedule();
  };
  document.addEventListener("focusin", onFocus);
  offs.push(() => document.removeEventListener("focusin", onFocus));
  offs.push(useNav.subscribe((s, prev) => s.stack !== prev.stack && currentSplitLayout() !== "off" && schedule()));
  offs.push(useHomeTab.subscribe((s, prev) => s.tab !== prev.tab && schedule()));
  offs.push(useSplit.subscribe(schedule));
  offs.push(usePlatformsSplit.subscribe((st, prev) => st.state !== prev.state && schedule(16)));
  // logos des consoles arrivés (iiDB) : l'onglet Consoles du bas les reçoit
  offs.push(usePlatformArtStore.subscribe((s, prev) => s.rows !== prev.rows && schedule()));
  // profil choisi, intro finie : l'accueil arrive en bas (§43)
  offs.push(useSession.subscribe(schedule));
  const intro = new MutationObserver(() => schedule());
  intro.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  offs.push(() => intro.disconnect());
  // recherche (Select, menu rapide, centre de contrôle) avec l'accueil en bas : elle s'ouvre en bas,
  // les jeux trouvés s'affichent en haut (§43)
  offs.push(useCommands.subscribe((c, prev) => {
    if (!c.search || prev.search || currentSplitLayout() !== "bottom" || phase() !== "menu" || gateShown()) return;
    useCommands.getState().setSearch(false);
    if (useNav.getState().stack.length > 1) useNav.getState().home();
    if (useHomeTab.getState().tab !== "home") splitTab("home");
    useSplit.setState({ focus: "menu" });
    window.dispatchEvent(new CustomEvent(SPLIT_MENU));
    pushTransient({ __search: true });
  }));
  // accueil du bas : il relit ce qui a changé (versions envoyées avec l'état)
  offs.push(useLibrary.subscribe((s, prev) => {
    if (s.games === prev.games) return;
    revs.library++;
    schedule();
  }));
  offs.push(useCollections.subscribe((s, prev) => {
    if (s.list !== prev.list) revs.collections++;
    schedule();
  }));
  offs.push(useCollectionStyles.subscribe(() => {
    revs.settings++;
    schedule();
  }));
  offs.push(useManuals.subscribe(schedule));
  offs.push(useNowPlaying.subscribe(schedule));
  offs.push(useGuestLive.subscribe((s, prev) => (s.live !== prev.live || s.chat !== prev.chat) && schedule()));
  offs.push(useInetbox.subscribe((s, prev) => s.friends !== prev.friends && schedule()));
  offs.push(
    useLauncher.subscribe((s, prev) => {
      if (s.phase === prev.phase && s.current === prev.current) return;
      manualPage = null;
      const game = currentGame();
      if (s.phase === "running" && game) void loadAchievements(game, false);
      if (s.phase === "running" || prev.phase === "running") void configure();
      else schedule();
    }),
  );
  // visibilité stable seulement : une pause brève (iBox ramené devant son écran) ne ferme rien
  let visibilityTimer: number | undefined;
  const onVisibility = () => {
    window.clearTimeout(visibilityTimer);
    visibilityTimer = window.setTimeout(() => void configure(), 800);
  };
  document.addEventListener("visibilitychange", onVisibility);
  offs.push(() => {
    window.clearTimeout(visibilityTimer);
    document.removeEventListener("visibilitychange", onVisibility);
  });
  // un succès annoncé en direct : la liste est relue
  offs.push(
    useRaLive.subscribe((s, prev) => {
      const game = currentGame();
      if (s.last !== prev.last && game) void loadAchievements(game, true);
    }),
  );
  return () => {
    stopped = true;
    running = false;
    window.clearTimeout(timer);
    offs.forEach((off) => off());
  };
}
