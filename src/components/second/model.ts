/**
 * Écran du bas (second écran des consoles Android, AYN Thor) : ce qui passe entre les deux
 * écrans. Données seules, sans dépendance au reste d'iBox (la page du bas n'a pas d'IPC).
 *
 * - Haut → bas : `SecondState`, poussé par `services/secondScreen.ts` à chaque changement.
 * - Bas → haut : `SecondCommand`, relayé par le plugin (événement `second`).
 *
 * Conception : docs/ANDROID.md, « Second écran ».
 */

/**
 * Panneaux de l'écran du bas pendant une partie. « menu » : le menu en jeu du PC (pause, états de
 * RetroArch, capture, retour, quitter), joué en natif (`GameControl.kt`, docs/ANDROID.md §36).
 */
export type PlayPanel = "menu" | "achievements" | "manual" | "notes" | "music" | "perf";
export const PLAY_PANELS: PlayPanel[] = ["menu", "achievements", "manual", "notes", "music", "perf"];

export interface SecondScreenPrefs {
  /** Écran du bas utilisé (s'il existe). */
  enabled: boolean;
  /**
   * Dans les menus : le menu d'iBox (onglets et accueil en bas, jeux en haut : `app/split.ts`), la
   * fiche du jeu choisi (raccourcis faute de jeu) ou les raccourcis seuls.
   */
  menu: "nav" | "game" | "shortcuts";
  /**
   * Menu d'iBox (« nav ») : l'accueil (onglets, cases, collections) sur l'écran du haut, comme sur un
   * seul écran, et la fiche du jeu choisi en bas (docs/ANDROID.md §34). Faux par défaut : l'accueil
   * est en bas et l'écran du haut montre les jeux de la case choisie. Nom gardé de l'ancien réglage
   * « écrans inversés » (§26), qu'il remplace.
   */
  menuOnTop: boolean;
  /** Panneaux proposés pendant une partie, dans cet ordre. */
  play: Record<PlayPanel, boolean>;
  /** Jeux DS et 3DS : l'écran du bas est laissé à l'émulateur. */
  yieldDualScreen: boolean;
  /** Surface native (essais, sans interface) : auto = activité dès Android 10, sinon présentation. */
  surface?: "auto" | "activity" | "presentation";
}

export const DEFAULT_SECOND_PREFS: SecondScreenPrefs = {
  enabled: true,
  menu: "nav",
  menuOnTop: false,
  play: { menu: true, achievements: true, manual: true, notes: true, music: true, perf: true },
  yieldDualScreen: true,
};

/** Réglages complets à partir de ce qui est enregistré (champs absents : valeurs par défaut). */
export function secondPrefs(saved: Partial<SecondScreenPrefs> | undefined): SecondScreenPrefs {
  return {
    ...DEFAULT_SECOND_PREFS,
    ...saved,
    play: { ...DEFAULT_SECOND_PREFS.play, ...saved?.play },
  };
}

/** Consoles dont les émulateurs se servent eux-mêmes du second écran. */
export const DUAL_SCREEN_PLATFORMS = ["ds", "3ds", "wiiu"];

/** L'écran du bas doit-il se retirer pour ce jeu en cours ? */
export function yieldsScreen(platformId: string | undefined, prefs: SecondScreenPrefs): boolean {
  return !!platformId && prefs.yieldDualScreen && DUAL_SCREEN_PLATFORMS.includes(platformId);
}

export interface SecondGame {
  /** Identifiant du jeu dans l'interface (`Game.id`). */
  id: string;
  title: string;
  platformId: string;
  platform: string;
  /** Couleurs de la console (dégradé de la fiche). */
  tint: [string, string];
  year?: number;
  developer?: string;
  genre?: string;
  players?: string;
  summary?: string;
  playSeconds?: number;
  playCount?: number;
  lastPlayedAt?: string;
  favorite?: boolean;
  /** Jaquette réduite (adresse `data:`), envoyée une fois par jeu. */
  cover?: string;
  /** Pages du manuel, s'il est téléchargé. */
  manualPages?: number | null;
  hasManual?: boolean;
}

export interface SecondAchievement {
  id: number;
  title: string;
  description: string;
  points: number;
  badge?: string;
  earned: boolean;
  /** Débloqué pendant cette partie (annonce en direct). */
  fresh?: boolean;
}

export interface SecondAchievements {
  /** Pseudo RetroAchievements relié. */
  linked: boolean;
  earned: number;
  total: number;
  points: number;
  list: SecondAchievement[];
}

export interface SecondMusic {
  title: string;
  artist: string;
  playing: boolean;
  artwork?: string | null;
}

export interface SecondCollection {
  id: number;
  name: string;
  color: string;
  count: number;
}

/** Onglets du menu du bas (mêmes que ceux de l'accueil, `app/homeTab.ts`). */
export type SplitTabId = "home" | "consoles" | "community" | "achievements";
export const SPLIT_TABS: SplitTabId[] = ["home", "consoles", "community", "achievements"];

/** Une case du menu du bas. */
export interface SecondSplitEntry {
  key: string;
  label: string;
  sub: string;
  color: string;
  icon: string;
  /** Case de l'accueil : se déplace et se retire en personnalisant. */
  tile: boolean;
  /** Jaquette du premier jeu de la case (adresse `data:`), quand elle est déjà prête. */
  cover?: string;
  /** Photo détourée de la console (onglet Consoles), montrée entière sur la couleur de la case. */
  photo?: string;
  /** Case Application ou Système (Android) : son dessin (`TileArt`) et l'icône réelle d'une application. */
  art?: string;
  appIcon?: string;
  /** `appIcon` est un logo choisi, qui remplit la case */
  appFill?: boolean;
  /** Community et Succès (docs/ANDROID.md §47) : sorte de case, pour leur propre mise en page. */
  kind?: string;
  /** Succès : part des succès obtenus (0 à 1) ; `logo` : l'image porte le logo du jeu. */
  progress?: number;
  logo?: boolean;
  /** Ami en ligne : sa photo (image, ou dégradé et pictogramme d'iBox) et ce qu'il fait. */
  avatar?: { image?: string; from?: string; to?: string; icon?: string };
  presence?: "playing" | "online" | "away";
  /** Case Amis : iNetbox hors ligne, ou pas de compte. */
  net?: "offline" | "signedOut";
  /** Onglet Consoles (§46, §55) : marque, icône iiDB de la console (`data:`, rognée et centrée), nombre de jeux et nom court. */
  brand?: string;
  consoleIcon?: string;
  count?: number;
  short?: string;
}

/** Onglet Consoles (§46) : une rangée de la colonne des marques. */
export interface SecondBrand {
  name: string;
  /** Nombre de consoles (et de jeux) de la marque ; iBox Platforms : `direct`. */
  consoles: number;
  games: number;
  direct?: boolean;
  /** Icônes de ses consoles (dossier de la case, §55), les plus fournies d'abord, quatre au plus. */
  icons?: string[];
}

/** Menu du bas (préférence « nav ») : ce que la fenêtre principale a choisi. */
export interface SecondSplit {
  tab: SplitTabId;
  entries: SecondSplitEntry[];
  sel: number;
  /** La croix est sur l'étagère du haut : la case choisie reste marquée, en retrait. */
  focus: "menu" | "shelf";
  editing: boolean;
  /** Onglet Consoles (§46) : marques, marque choisie et colonne qui a la croix. */
  brands?: SecondBrand[];
  brand?: number;
  column?: "brands" | "consoles";
  /** Fond des cases des consoles (§46.8). */
  look?: import("@/components/consoles/tileLook").ConsoleTileLook;
  /**
   * Accueil du bas (§43) : case dont l'étagère est ouverte en haut, tant que la croix y est. L'accueil
   * du bas s'efface un peu autour d'elle : on voit d'un coup d'œil où est la croix.
   */
  shown?: string | null;
  /** Recherche menée en bas (§43) : texte tapé ; les jeux trouvés sont sur l'étagère du haut. */
  search?: { query: string; count: number } | null;
}

/**
 * Versions des données de l'accueil (bibliothèque, collections, réglages) : l'accueil du bas relit
 * ce qui a changé quand l'une d'elles avance (docs/ANDROID.md §34).
 */
export interface SecondRevs {
  library: number;
  collections: number;
  settings: number;
}

export interface SecondState {
  v: 1;
  lang: string;
  dark: boolean;
  reduced: boolean;
  sound: { enabled: boolean; volume: number };
  prefs: SecondScreenPrefs;
  /** menus, lancement (animation, démarrage) ou partie en cours sur l'écran du haut. */
  phase: "menu" | "launching" | "playing";
  /** Assistant de premier lancement ouvert en haut : rien à montrer ni à toucher en bas. */
  setup?: boolean;
  /**
   * Intro ou « Qui joue ? » sur l'écran du haut (§43) : le bas reste sobre (le logo), l'accueil n'y
   * arrive qu'une fois le profil choisi.
   */
  gate?: boolean;
  /** Jeu choisi dans les menus, ou jeu en cours. */
  game: SecondGame | null;
  session: { startedAt?: number; emulator?: string } | null;
  achievements: SecondAchievements | null;
  music: SecondMusic | null;
  collections: SecondCollection[];
  /** Note du jeu (écrite en bas, gardée par la fenêtre principale). */
  note: string;
  /** Page du manuel demandée par l'écran du bas. */
  manualPage: { index: number; count: number; src: string } | null;
  /** Nombre de jeux de la bibliothèque (accroche des raccourcis). */
  libraryCount: number;
  /** Amis en ligne (iNetbox). */
  friendsOnline: number;
  /** Menu du bas (préférence « nav », hors partie) ; absent : fiche ou raccourcis. */
  split?: SecondSplit | null;
  /** Données de l'accueil du bas (onglet Accueil du menu du bas). */
  revs?: SecondRevs;
  /** Session d'invité (Remote Play, Depuis mon PC) sur l'écran du haut : elle prend l'écran du bas. */
  remote?: SecondRemote | null;
  /**
   * Fiche d'un jeu ouverte en haut, deux écrans avec l'accueil en bas (§43.13) : le haut garde le
   * fond, le logo, le boîtier 3D, Jouer et Favori ; le reste de la fiche passe en bas. `focus` : la
   * croix est en bas (sinon elle est en haut et le bas reste en retrait).
   */
  sheet?: SecondSheet | null;
  /** iBox Platforms ouvert en haut, deux écrans avec l'accueil en bas (§54) : la frise et les infos en bas. */
  platforms?: SecondPlatforms | null;
}

/**
 * iBox Platforms sur les deux écrans (docs/ANDROID.md §54) : le haut montre les consoles, le bas la
 * frise (`detail` faux) puis les infos de la console choisie. Tout l'état vit en haut ; le bas le
 * dessine et renvoie ses touchers (`platforms`).
 */
export interface SecondPlatforms {
  /** Consoles de la frise, dans l'ordre (filtre appliqué). */
  ids: string[];
  active: string;
  detail: boolean;
  /** Où est la croix : en haut, sur les filtres du bas, ou sur les boutons des infos du bas. */
  hand: "top" | "tools" | "bottom";
  /** Filtre choisi (index de `PLATFORM_FILTERS`) et élément choisi au bas. */
  filter: number;
  focus: number;
  /** Infos de la console choisie. */
  count: number;
  status: string;
  emulator: string | null;
  /** Installation proposée (« Installer … ? Oui / Non ») ; progression de 0 à 1 pendant l'installation. */
  ask: boolean;
  progress: number | null;
  /** Boutons des infos, dans l'ordre de la croix. */
  buttons: PlatformsButton[];
}

export type PlatformsButton = "yes" | "no" | "collection" | "sheet";
export const PLATFORMS_BUTTONS: readonly PlatformsButton[] = ["yes", "no", "collection", "sheet"];

/** Fiche du jeu partagée entre les deux écrans (§43.13). */
export interface SecondSheet {
  gameId: string;
  focus: boolean;
}

/**
 * Session d'invité en cours en haut (docs/ANDROID.md §37) : latence et qualité de la connexion,
 * menu de la session, discussion avec l'ami qui héberge.
 */
export interface SecondRemote {
  host: string;
  /** Depuis mon PC (ses propres PC) : pas de discussion. */
  mypc: boolean;
  /** Joueur (sa manette part chez l'hôte) ou spectateur. */
  play: boolean;
  latencyMs: number | null;
  /** Qualité en mots (« Excellente connexion ») et sa couleur. */
  quality: string;
  color: string;
  fps: number | null;
  bitrateKbps: number | null;
  /** Manette envoyée à l'hôte. */
  pad: string | null;
  /** Menu de la session ouvert en haut. */
  menu: boolean;
  ended: boolean;
  /** Derniers messages avec l'hôte ; `null` : pas de discussion. */
  chat: { id: string; mine: boolean; body: string; at: number; pending?: boolean; failed?: boolean }[] | null;
}

/**
 * Messages de passage, poussés par le même chemin que l'état mais jamais gardés comme état
 * (`SecondScreen.kt` ne retient que ce qui ne commence pas par `{"__`) :
 * - `__ipc` : réponse à un appel relayé par la fenêtre du haut (l'accueil du bas n'a pas d'IPC) ;
 * - `__key` : touche de la manette, arrivée en haut et rejouée dans l'accueil du bas ;
 * - `__shot` : photo de l'accueil du bas demandée (« Partager mon accueil », §39), rendue en `shot` ;
 * - `__edit` : ouvrir la personnalisation de l'accueil du bas (menu rapide, Paramètres, §39).
 */
export type SecondTransient =
  | { __ipc: number; ok: boolean; value?: unknown; error?: string }
  | { __key: string }
  | { __ingame: IngameReply }
  | { __shot: number }
  | { __edit: true }
  /** Recherche (Select, menu rapide) : elle s'ouvre sur l'accueil du bas, clavier compris (§43). */
  | { __search: true };

export function isTransient(msg: unknown): msg is SecondTransient {
  return !!msg && typeof msg === "object" && ("__ipc" in msg || "__key" in msg || "__ingame" in msg || "__shot" in msg || "__edit" in msg || "__search" in msg);
}

// ——— Menu en jeu (docs/ANDROID.md §36) ———

/** Actions du menu en jeu de l'écran du bas, jouées par le natif (`SecondScreen.kt` → `GameControl.kt`). */
export type IngameAction = "pause" | "save" | "load" | "slotPlus" | "slotMinus" | "screenshot" | "quit";

/** Réponse du natif à une action (message de passage `__ingame`). */
export interface IngameReply {
  action: IngameAction;
  ok: boolean;
  /** `noAnswer` (RetroArch muet), `noGame`, `noRetroArch`… */
  error?: string;
}

/** Ce que le natif sait de la partie (`IboxSecond.control()`). */
export interface IngameControl {
  playing: boolean;
  /** Commandes réseau de RetroArch ouvertes pour cette partie. */
  retroarch: boolean;
}

/** Lecture tolérante de `IboxSecond.control()` (absent des anciens ponts). */
export function parseControl(raw: string | undefined | null): IngameControl {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<IngameControl> | null;
    return { playing: v?.playing === true, retroarch: v?.retroarch === true };
  } catch {
    return { playing: false, retroarch: false };
  }
}

/**
 * Boutons du menu en jeu, dans l'ordre du menu du PC (`overlay/IngameMenu.tsx`) : ce que RetroArch
 * sait faire, puis quitter. Le retour à iBox n'y est pas : il est déjà dans la barre du haut de
 * l'écran du bas (« Revenir à iBox »). Sans commandes de RetroArch : quitter seul.
 */
export function ingameActions(control: IngameControl): IngameAction[] {
  const out: IngameAction[] = [];
  if (control.retroarch) out.push("pause", "save", "load", "screenshot", "slotMinus", "slotPlus");
  if (control.playing) out.push("quit");
  return out;
}

/**
 * Interface console (`src/console/`, docs/ANDROID-INTERFACE.md §2.1) : les quatre lieux, mêmes
 * icônes et même ordre en haut (L1 / R1) et dans le dock du bas.
 */
export type ConsolePlace = "home" | "library" | "search" | "settings";
export const CONSOLE_PLACES: ConsolePlace[] = ["home", "library", "search", "settings"];

/**
 * Ce que vise l'écran du haut de l'interface console, que l'écran du bas détaille (règle du
 * miroir, docs/ANDROID-INTERFACE.md §2.1). Publié par `src/console/context.ts` ; envoyé à
 * l'écran du bas au lot 3.
 */
export type SecondContext =
  | { kind: "place"; place: ConsolePlace }
  | { kind: "game"; gameId: string }
  | { kind: "console"; platformId: string }
  | { kind: "list"; list: "favorites" | "collection" | "recent"; id?: number }
  | { kind: "setting"; group: string; row?: string }
  | { kind: "search"; query: string }
  | { kind: "boot"; step: number }
  | { kind: "profiles" };

export type ShortcutTarget = "search" | "collections" | "friends" | "library" | "achievements" | "settings";

/** Étagère ouverte sur l'écran du haut depuis l'accueil du bas (§43). */
export type ShelfTarget =
  | { kind: "tile"; tileId: string }
  | { kind: "collection"; id: number }
  | { kind: "console"; platformId: string }
  | { kind: "all" };

function parseShelfTarget(t: unknown): ShelfTarget | null {
  if (!t || typeof t !== "object") return null;
  const o = t as Record<string, unknown>;
  switch (o.kind) {
    case "tile":
      return typeof o.tileId === "string" && o.tileId ? { kind: "tile", tileId: o.tileId.slice(0, 80) } : null;
    case "collection":
      return typeof o.id === "number" && Number.isInteger(o.id) ? { kind: "collection", id: o.id } : null;
    case "console":
      return typeof o.platformId === "string" && /^[\w-]{1,40}$/.test(o.platformId) ? { kind: "console", platformId: o.platformId } : null;
    case "all":
      return { kind: "all" };
    default:
      return null;
  }
}

export type SecondCommand =
  | { type: "ready" }
  | { type: "open"; target: ShortcutTarget }
  | { type: "collection"; id: number }
  | { type: "game"; action: "open" | "play" | "favorite" }
  | { type: "return" }
  | { type: "manual"; index: number }
  | { type: "note"; gameId: string; text: string }
  | { type: "music"; action: "toggle" | "next" | "prev" }
  /** Menu en jeu : action jouée par le natif, jamais relayée à la fenêtre du haut (§36). */
  | { type: "ingame"; action: IngameAction }
  | { type: "split"; action: "tab"; tab: SplitTabId }
  | { type: "split"; action: "select" | "activate" | "remove" | "brand"; index: number }
  | { type: "split"; action: "look"; look: import("@/components/consoles/tileLook").ConsoleTileLook }
  | { type: "split"; action: "move"; index: number; delta: -1 | 1 }
  | { type: "split"; action: "edit"; on: boolean }
  | { type: "split"; action: "add" }
  /** Haut depuis le haut de l'accueil du bas : la croix passe sur l'étagère du haut (§43.20). */
  | { type: "split"; action: "up" }
  /**
   * Accueil du bas (§43) : ouvre en haut l'étagère 3D d'une case (collection, Ma collection, console),
   * la croix passe en haut. `from` : case de l'accueil d'où elle part (marquée en bas tant qu'elle est
   * montrée en haut).
   */
  | { type: "split"; action: "open"; target: ShelfTarget; from?: string }
  /** Recherche menée en bas (§43) : texte tapé (`null` : fermée) ; `submit` passe la croix en haut. */
  | { type: "split"; action: "search"; query: string | null; submit?: boolean }
  /** Accueil du bas : élément choisi (case, jeu d'une rangée) ; l'écran du haut le montre. */
  | { type: "split"; action: "focus"; tileId?: string; gameId?: string }
  /** Accueil du bas : personnalisation ou fenêtre ouverte (B et Échap y vont alors). */
  | { type: "split"; action: "layer"; editing: boolean; open: boolean }
  /** Accueil du bas : appel à iBox (Rust) relayé par la fenêtre du haut ; réponse en `__ipc`. */
  | { type: "ipc"; id: number; cmd: string; args?: Record<string, unknown> }
  /** Accueil du bas : page à ouvrir en haut (fiche, bibliothèque…) ou retour à l'accueil. */
  | { type: "nav"; op: "go" | "home"; route?: { name: string } & Record<string, unknown>; focusId?: string }
  /** Accueil du bas : jouer à un jeu (bouton Reprendre, X sur une jaquette). */
  | { type: "play"; dbId: number; title: string }
  /** Accueil du bas : réglages, styles ou collections changés ici, à relire en haut. */
  | { type: "sync"; what: "settings" | "collections" | "library" }
  /** Session d'invité (§37) : menu de la session en haut, quitter, message à l'hôte. */
  | { type: "remote"; action: "menu" | "leave" }
  | { type: "remote"; action: "say"; text: string }
  /** Accueil du bas : sa photo (JPEG en base64), ou ce qui l'a empêchée. */
  | { type: "shot"; id: number; preview?: string; thumb?: string; error?: string }
  /** Fiche partagée (§43.13) : haut depuis le haut de la fiche du bas, la croix remonte sur Jouer. */
  | { type: "sheet"; action: "up" | "close" }
  /**
   * iBox Platforms (§54) : console touchée sur la frise (`select`, une seconde fois : ses infos),
   * bouton des infos, filtre, retour à la frise.
   */
  | { type: "platforms"; action: "select"; id: string }
  | { type: "platforms"; action: "press"; button: PlatformsButton }
  | { type: "platforms"; action: "filter"; index: number }
  | { type: "platforms"; action: "back" };

const SHORTCUTS: ShortcutTarget[] = ["search", "collections", "friends", "library", "achievements", "settings"];

/** Commande reçue du bas, vérifiée (la page du bas est la nôtre, mais rien n'est supposé). */
export function parseCommand(raw: unknown): SecondCommand | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  switch (c.type) {
    case "ready":
    case "return":
      return { type: c.type };
    case "open":
      return SHORTCUTS.includes(c.target as ShortcutTarget) ? { type: "open", target: c.target as ShortcutTarget } : null;
    case "collection":
      return typeof c.id === "number" ? { type: "collection", id: c.id } : null;
    case "game":
      return c.action === "open" || c.action === "play" || c.action === "favorite" ? { type: "game", action: c.action } : null;
    case "manual":
      return typeof c.index === "number" && c.index >= 0 ? { type: "manual", index: Math.floor(c.index) } : null;
    case "note":
      return typeof c.gameId === "string" && typeof c.text === "string" ? { type: "note", gameId: c.gameId, text: c.text.slice(0, 4000) } : null;
    case "music":
      return c.action === "toggle" || c.action === "next" || c.action === "prev" ? { type: "music", action: c.action } : null;
    case "split":
      return parseSplit(c);
    case "ipc":
      return typeof c.id === "number" && typeof c.cmd === "string" && c.cmd.length < 120 && (c.args === undefined || (typeof c.args === "object" && c.args !== null))
        ? { type: "ipc", id: c.id, cmd: c.cmd, args: c.args as Record<string, unknown> | undefined }
        : null;
    case "nav":
      if (c.op === "home") return { type: "nav", op: "home" };
      return c.op === "go" && !!c.route && typeof c.route === "object" && typeof (c.route as { name?: unknown }).name === "string"
        ? { type: "nav", op: "go", route: c.route as { name: string }, focusId: typeof c.focusId === "string" ? c.focusId : undefined }
        : null;
    case "play":
      return typeof c.dbId === "number" && typeof c.title === "string" ? { type: "play", dbId: c.dbId, title: c.title } : null;
    case "sync":
      return c.what === "settings" || c.what === "collections" || c.what === "library" ? { type: "sync", what: c.what } : null;
    case "remote":
      if (c.action === "menu" || c.action === "leave") return { type: "remote", action: c.action };
      return c.action === "say" && typeof c.text === "string" && c.text.trim() ? { type: "remote", action: "say", text: c.text.slice(0, 1000) } : null;
    case "sheet":
      return c.action === "up" || c.action === "close" ? { type: "sheet", action: c.action } : null;
    case "platforms":
      if (c.action === "back") return { type: "platforms", action: "back" };
      if (c.action === "select") return typeof c.id === "string" && /^[\w-]{1,40}$/.test(c.id) ? { type: "platforms", action: "select", id: c.id } : null;
      if (c.action === "press") return PLATFORMS_BUTTONS.includes(c.button as PlatformsButton) ? { type: "platforms", action: "press", button: c.button as PlatformsButton } : null;
      if (c.action === "filter") {
        const i = index(c.index);
        return i === null ? null : { type: "platforms", action: "filter", index: i };
      }
      return null;
    case "shot": {
      if (typeof c.id !== "number") return null;
      const text = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? v : undefined);
      // base64 de 400 et 200 Ko au plus (`homePhoto.ts`), avec de la marge
      return { type: "shot", id: c.id, preview: text(c.preview, 700_000), thumb: text(c.thumb, 350_000), error: text(c.error, 300) };
    }
    default:
      return null;
  }
}

const index = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 500 ? v : null);

function parseSplit(c: Record<string, unknown>): SecondCommand | null {
  switch (c.action) {
    case "tab":
      return SPLIT_TABS.includes(c.tab as SplitTabId) ? { type: "split", action: "tab", tab: c.tab as SplitTabId } : null;
    case "select":
    case "activate":
    case "remove":
    case "brand": {
      const i = index(c.index);
      return i === null ? null : { type: "split", action: c.action, index: i };
    }
    case "move": {
      const i = index(c.index);
      return i === null || (c.delta !== 1 && c.delta !== -1) ? null : { type: "split", action: "move", index: i, delta: c.delta };
    }
    case "edit":
      return typeof c.on === "boolean" ? { type: "split", action: "edit", on: c.on } : null;
    case "look":
      return isTileLook(c.look) ? { type: "split", action: "look", look: c.look } : null;
    case "add":
      return { type: "split", action: "add" };
    case "up":
      return { type: "split", action: "up" };
    case "focus":
      return {
        type: "split", action: "focus",
        tileId: typeof c.tileId === "string" ? c.tileId.slice(0, 80) : undefined,
        gameId: typeof c.gameId === "string" ? c.gameId.slice(0, 200) : undefined,
      };
    case "layer":
      return { type: "split", action: "layer", editing: c.editing === true, open: c.open === true };
    case "open": {
      const target = parseShelfTarget(c.target);
      return target ? { type: "split", action: "open", target, from: typeof c.from === "string" && c.from ? c.from.slice(0, 80) : undefined } : null;
    }
    case "search":
      if (c.query !== null && typeof c.query !== "string") return null;
      return { type: "split", action: "search", query: c.query === null ? null : c.query.slice(0, 120), ...(c.submit === true ? { submit: true } : {}) };
    default:
      return null;
  }
}

/** Ce que montre l'écran du bas. */
export type SecondView =
  | { kind: "nav"; split: SecondSplit }
  | { kind: "card" }
  | { kind: "sheet"; sheet: SecondSheet }
  | { kind: "platforms"; platforms: SecondPlatforms }
  | { kind: "shortcuts" }
  | { kind: "play"; panels: PlayPanel[] }
  | { kind: "remote"; remote: SecondRemote };

/** Vue de l'écran du bas selon le contexte de l'écran du haut et les réglages. */
export function viewOf(state: Pick<SecondState, "phase" | "game" | "prefs" | "achievements" | "music" | "split" | "remote" | "sheet" | "platforms">): SecondView {
  // session d'invité : l'image de l'hôte occupe le haut, ses commandes le bas
  if (state.remote) return { kind: "remote", remote: state.remote };
  if (state.phase !== "menu") {
    const panels = PLAY_PANELS.filter((p) => {
      if (!state.prefs.play[p]) return false;
      if (p === "manual") return !!state.game?.hasManual;
      if (p === "music") return !!state.music;
      return true;
    });
    return { kind: "play", panels };
  }
  // fiche ouverte en haut : le reste de la fiche en bas (§43.13)
  if (state.sheet) return { kind: "sheet", sheet: state.sheet };
  // iBox Platforms en haut : la frise et les infos en bas (§54)
  if (state.platforms) return { kind: "platforms", platforms: state.platforms };
  if (state.prefs.menu === "nav" && state.split) return { kind: "nav", split: state.split };
  return state.prefs.menu !== "shortcuts" && state.game ? { kind: "card" } : { kind: "shortcuts" };
}

/** Temps de jeu lisible (« 3 h 20 », « 12 min », « Pas encore joué » comme sur les fiches). */
export function playTime(seconds: number | undefined): string {
  if (!seconds || seconds < 60) return seconds ? "Moins d'une minute" : "Pas encore joué";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}

/** Durée de la partie en cours (« 5 min »), d'après son heure de début. */
export function sessionTime(startedAt: number | undefined, now: number): string {
  if (!startedAt) return "";
  const min = Math.max(0, Math.floor((now - startedAt) / 60_000));
  return min < 1 ? "Moins d'une minute" : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;
}

/**
 * État de la console lu par l'écran du bas (`IboxSecond.device()`, `DeviceState.kt`) pour le
 * panneau des performances (docs/ANDROID.md §32).
 */
export interface SecondDevice {
  thermal?: number;
  headroom?: number;
  battery?: number;
  charging?: boolean;
  saver?: boolean;
  batteryTemp?: number;
  cpuTemp?: number;
  refresh?: number;
}

export type PerfTone = "ok" | "warm" | "hot";
/** `note` : précision affichée à part (traduite seule : « en charge », « marge 25 % »). */
export interface PerfItem { key: "battery" | "batteryTemp" | "cpuTemp" | "thermal" | "refresh"; label: string; value: string; note?: string; tone: PerfTone }

/** Statut thermique d'Android (`THERMAL_STATUS_*`) en mots. */
export function thermalLabel(status: number): string {
  return ["Normale", "Légère", "Modérée", "Forte", "Critique", "Urgence", "Arrêt"][Math.max(0, Math.min(6, Math.round(status)))];
}

/** Lignes du panneau des performances : seulement ce que la console a pu lire. */
export function perfItems(d: SecondDevice | null): PerfItem[] {
  if (!d) return [];
  const items: PerfItem[] = [];
  if (d.battery !== undefined && d.battery >= 0) {
    const note = d.charging ? "En charge" : d.saver ? "Économie d'énergie" : undefined;
    items.push({ key: "battery", label: "Batterie", value: `${d.battery} %`, note, tone: d.charging || d.battery > 20 ? "ok" : d.battery > 10 ? "warm" : "hot" });
  }
  if (d.batteryTemp !== undefined && d.batteryTemp > 0) {
    items.push({ key: "batteryTemp", label: "Température de la batterie", value: `${d.batteryTemp.toFixed(1)} °C`, tone: d.batteryTemp < 40 ? "ok" : d.batteryTemp < 45 ? "warm" : "hot" });
  }
  if (d.cpuTemp !== undefined && d.cpuTemp > 0) {
    items.push({ key: "cpuTemp", label: "Température du processeur", value: `${Math.round(d.cpuTemp)} °C`, tone: d.cpuTemp < 70 ? "ok" : d.cpuTemp < 85 ? "warm" : "hot" });
  }
  if (d.thermal !== undefined) {
    // marge (Android 11+) : 1 = la console commence à brider le processeur
    const note = d.headroom !== undefined && d.headroom > 0 ? `Marge ${Math.max(0, Math.round((1 - d.headroom) * 100))} %` : undefined;
    items.push({ key: "thermal", label: "Chauffe", value: thermalLabel(d.thermal), note, tone: d.thermal <= 1 ? "ok" : d.thermal === 2 ? "warm" : "hot" });
  }
  if (d.refresh !== undefined && d.refresh > 0) {
    items.push({ key: "refresh", label: "Écran", value: `${Math.round(d.refresh)} Hz`, tone: "ok" });
  }
  return items;
}

/** Clavier tactile des notes (la fenêtre du bas ne prend jamais le focus : pas de clavier du système). */
export function keyboardRows(lang: string): string[][] {
  const letters = lang === "fr" ? ["azertyuiop", "qsdfghjklm", "wxcvbn'-?"] : ["qwertyuiop", "asdfghjkl'", "zxcvbnm-?"];
  return [["1234567890"], ...letters.map((r) => [r])].map(([r]) => [...r]);
}

/** Touche appliquée au texte (`⇧` et la casse sont gérés par l'appelant). */
export function applyKey(text: string, key: string): string {
  if (key === "backspace") return [...text].slice(0, -1).join("");
  if (key === "enter") return `${text}\n`;
  if (key === "space") return `${text} `;
  return text + key;
}import { isTileLook } from "@/components/consoles/tileLook";

