import { create } from "zustand";
import { isTauri } from "./native";
import { usePlatform } from "./platform";
import { useSettings, type SettingsState } from "./settings";
import { perfTier } from "./performance";
import { isLightTier } from "./device";
import { music } from "./music";
import { sound } from "./sound";
import { useGamepad } from "@/input/gamepad";

/**
 * Émulateurs et lancement des jeux (Rust › launcher::commands).
 * iBox ne télécharge aucun émulateur : l'utilisateur désigne ceux qu'il a installés.
 */
export interface Emulator {
  id: number;
  profileId: string;
  profileName: string;
  name: string;
  exePath: string;
  args: string[];
  fullscreen: boolean;
  cores: Record<string, string>;
  needsCore: boolean;
  platforms: string[];
  suggestedPlatforms: string[];
  available: boolean;
  /** managed : installé par iBox Platforms ; detected : trouvé sur Windows ; manual : ajouté à la main. */
  origin: "managed" | "detected" | "manual";
  packageId: string | null;
  version: string | null;
}

export interface Suggestion {
  exePath: string;
  profileId: string;
  name: string;
  platforms: string[];
}

export interface LaunchPlan {
  gameId: number;
  title: string;
  emulatorId: number | null;
  emulatorName: string;
  exe: string;
  args: string[];
  perGame: boolean;
  display: string;
  /** Profil de l'émulateur (melonds, azahar…) et console du jeu. */
  profileId?: string;
  platformId?: string;
}

export interface Running {
  gameId: number;
  title: string;
  emulatorName: string;
  startedAt: string;
  pid: number;
}

export interface Ended {
  gameId: number;
  title: string;
  seconds: number;
  exitCode: number | null;
  error: string | null;
  /** Lancé par une boutique : la boutique suit la partie. */
  detached?: boolean;
  /** Ce qui a lancé le jeu (« Steam », « Riot Games »…), noté par l'interface à la fin du lancement. */
  by?: string;
}

/** Jeu lancé par une boutique qui rend la main aussitôt : seule Steam suit aussi le temps de jeu
 * (un jeu Riot Games, Epic Games… n'annonçait plus « Steam a pris le relais »). */
export function handOff(by: string | undefined): string {
  if (by === "Steam") return "Steam a pris le relais : il suit la partie et le temps de jeu";
  if (by && by !== "Ajout manuel" && by !== "Autre") return `${by} a pris le relais : le jeu continue hors d’iBox`;
  return "Le jeu continue hors d’iBox";
}

/** Jeu de boutique (Steam) que la boutique fait tourner et qu'iBox suit (`launch://store-game`). */
export interface StoreGame {
  gameId: number;
  title: string;
  /** Numéro du suivi natif : un arrêt ne vaut que pour le suivi qui l'a annoncé. */
  follow: number;
}

export interface StoreGameEvent extends StoreGame {
  running: boolean;
}

/**
 * Jeu de boutique suivi après un événement natif. Un arrêt sans numéro (`follow` 0, nouveau
 * lancement) efface tout ; l'arrêt d'un ancien suivi ne touche pas au jeu suivi depuis.
 */
export function nextStoreGame(current: StoreGame | null, e: StoreGameEvent): StoreGame | null {
  if (e.running) return { gameId: e.gameId, title: e.title, follow: e.follow };
  return current && e.follow !== 0 && e.follow !== current.follow ? current : null;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) throw new Error("Disponible uniquement dans l'application Windows.");
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new Error(typeof e === "string" ? e : e instanceof Error ? e.message : "Erreur inattendue.");
  }
}

/** Le jeu est-il une application Android de la bibliothèque ? */
async function isAndroidAppId(gameId: number): Promise<boolean> {
  const { useLibrary } = await import("./library");
  return useLibrary.getState().realGames.some((g) => g.dbId === gameId && g.platformId === "android");
}

export const launcherApi = {
  list: () => call<Emulator[]>("emulators_list"),
  add: (exePath: string) => call<Emulator>("emulator_add", { exePath }),
  update: (id: number, patch: { name: string; args: string[]; fullscreen: boolean; cores: Record<string, string> }) =>
    call<Emulator>("emulator_update", { id, ...patch }),
  remove: (id: number) => call<void>("emulator_remove", { id }),
  cores: (id: number) => call<string[]>("emulator_cores", { id }),
  /** Cœur RetroArch qui manque pour lancer ce jeu (nom lisible, ex. « Snes9x »), ou null. */
  coreNeed: (gameId: number) => call<string | null>("launcher_core_need", { gameId }),
  /** Installe ce cœur (serveur officiel de libretro) et le choisit pour la console ; renvoie son nom. */
  coreInstall: (gameId: number) => call<string>("launcher_core_install", { gameId }),
  platformMap: () => call<Record<string, number>>("platform_emulators"),
  setPlatform: (platformId: string, emulatorId: number | null) => call<void>("platform_emulator_set", { platformId, emulatorId }),
  setGame: (gameId: number, emulatorId: number | null) => call<void>("game_emulator_set", { gameId, emulatorId }),
  splitArgs: (text: string) => call<string[]>("args_split", { text }),
  // applications Android (console « android ») : ouvertes par leur intent de lancement
  plan: async (gameId: number) => call<LaunchPlan>((await isAndroidAppId(gameId)) ? "android_app_plan" : "launch_plan", { gameId }),
  detect: () => call<Suggestion[]>("emulators_detect"),
  status: () => call<Running | null>("launch_status"),
  // `pads` : manettes connectées, pour qu'iBox les associe dans l'émulateur (docs/MANETTES.md)
  // `screens` : disposition des deux écrans choisie pour ce jeu (DS, 3DS : domain/dualScreen.ts)
  // Android : `confirm` (bouton de validation, côté de la manette du joueur 1) et `screens` à
  // `dual` pour un jeu DS/3DS joué sur les deux écrans (android_emu_config.rs)
  launch: async (gameId: number) => {
    const settings = useSettings.getState();
    let screens = settings.screenLayouts?.[String(gameId)] ?? null;
    let confirm: string | null = null;
    let fps = false;
    if (usePlatform.getState().android) {
      const { ingamePrefs } = await import("./androidNotify");
      fps = ingamePrefs(settings.androidIngame).fps;
      const { confirmButton, detectFamily } = await import("@/input/gamepad");
      const first = useGamepad.getState().players[0];
      confirm = confirmButton(first?.family ?? detectFamily(first?.name ?? ""), settings.gamepadConfirm);
      const { useLibrary } = await import("./library");
      const platformId = useLibrary.getState().games.find((g) => g.dbId === gameId)?.platformId;
      const { playsOnBothScreens } = await import("./secondScreen");
      if (playsOnBothScreens(platformId)) screens = "dual";
    }
    return call<Running>((await isAndroidAppId(gameId)) ? "android_app_launch" : "game_launch", {
      gameId,
      pads: useGamepad.getState().players.length,
      screens,
      confirm,
      confirmSet: (settings.gamepadConfirm) !== "auto",
      fps,
      // menu en jeu : commandes réseau de RetroArch ouvertes pour la partie (Android, docs/ANDROID.md §36)
      ingameMenu: settings.ingameMenu !== false,
    });
  },
  adoptRunning: () => call<Running | null>("game_adopt_running"),

  async pickExe(): Promise<string | null> {
    if (!isTauri()) return null;
    const { open } = await import("@tauri-apps/plugin-dialog");
    // Linux (Steam Deck) : AppImage, ou tout fichier pour un lanceur Flatpak ou un programme sans
    // extension (le natif vérifie qu'il est exécutable). Windows : les .exe seulement.
    const linux = usePlatform.getState().os === "linux";
    const picked = await open({
      multiple: false,
      title: "Choisir le programme de l'émulateur",
      filters: linux
        ? [{ name: "AppImage", extensions: ["AppImage", "appimage"] }, { name: "Tous les fichiers", extensions: ["*"] }]
        : [{ name: "Programmes", extensions: ["exe"] }],
    });
    return typeof picked === "string" ? picked : null;
  },
};

/** Écran de lancement du jeu voulu : réglage, sinon activé sur Android seulement (docs/ANDROID.md §27). */
export function splashWanted(s: Pick<SettingsState, "launchSplash">, android: boolean): boolean {
  return s.launchSplash ?? android;
}

/** Étapes d'un lancement, pour l'animation et les messages. */
export type LaunchPhase = "idle" | "animating" | "starting" | "running" | "error";

interface LauncherState {
  emulators: Emulator[];
  platformMap: Record<string, number>;
  loaded: boolean;
  phase: LaunchPhase;
  /** Lancement montré par l'écran de lancement du jeu (`LaunchSplash`), sans l'animation du boîtier. */
  splash: boolean;
  /** Jeu en cours de lancement ou en cours de partie. */
  current: { gameId: number; title: string; emulatorName?: string; startedAt?: number } | null;
  /**
   * Jeu Steam en cours, lancé depuis iBox et tenu par Steam (Linux). Il met l'interface au repos
   * derrière le jeu mais ne bloque pas « Jouer » : `phase` est déjà revenue à « idle ».
   */
  storeGame: StoreGame | null;
  error: string | null;
  lastEnded: Ended | null;
  /** PS5, Xbox Series : avertissement à accepter avant le premier lancement (une fois par console). */
  pendingWarning: { gameId: number; title: string; platformId: string } | null;
  /** Avertissement accepté : console notée, lancement repris. */
  acceptWarning: () => void;
  cancelWarning: () => void;
  /** Sauvegarde venue d'un autre appareil (dossier de synchronisation) : question avant de jouer. */
  pendingSync: { gameId: number; title: string; offer: import("./extras").SyncOffer } | null;
  /**
   * Réponse à la question, puis le jeu démarre : `take` remet la copie distante (celle d'ici
   * part d'abord dans les copies « Avant restauration »), `keep` garde celle d'ici, `both` garde
   * celle d'ici et range l'autre dans l'historique.
   */
  answerSync: (choice: import("./extras").SyncChoice) => Promise<void>;
  cancelSync: () => void;
  /** Jeu DS ou 3DS lancé pour la première fois : disposition des deux écrans à choisir avant de jouer. */
  pendingScreens: { gameId: number; title: string; platformId: string } | null;
  /** Disposition choisie : gardée pour ce jeu, puis le jeu démarre. */
  answerScreens: (layout: import("@/domain/dualScreen").ScreenLayoutId) => void;
  cancelScreens: () => void;

  load: () => Promise<void>;
  /** Demande de lancement : animation éventuelle, puis démarrage natif. */
  play: (gameId: number, title: string, syncChecked?: boolean) => Promise<void>;
  dismiss: () => void;
  attach: () => Promise<() => void>;
  /** Jeu PC ajouté alors qu'il tourne déjà : suivi comme s'il avait été lancé par iBox. */
  adoptRunning: () => Promise<void>;
}

export const useLauncher = create<LauncherState>((set, get) => ({
  emulators: [],
  platformMap: {},
  loaded: false,
  phase: "idle",
  splash: false,
  current: null,
  storeGame: null,
  error: null,
  lastEnded: null,
  pendingWarning: null,
  pendingSync: null,
  pendingScreens: null,

  answerScreens: (layout) => {
    const p = get().pendingScreens;
    if (!p) return;
    const s = useSettings.getState();
    s.set("screenLayouts", { ...(s.screenLayouts ?? {}), [String(p.gameId)]: layout });
    set({ pendingScreens: null });
    void get().play(p.gameId, p.title);
  },
  cancelScreens: () => set({ pendingScreens: null }),

  acceptWarning: () => {
    const w = get().pendingWarning;
    if (!w) return;
    const s = useSettings.getState();
    s.set("nextgenWarned", [...new Set([...(s.nextgenWarned ?? []), w.platformId])]);
    set({ pendingWarning: null });
    void get().play(w.gameId, w.title);
  },
  cancelWarning: () => set({ pendingWarning: null }),

  answerSync: async (choice) => {
    const p = get().pendingSync;
    if (!p) return;
    const { savesApi } = await import("./extras");
    // une erreur (remise impossible) reste affichée dans la question : rien n'est lancé
    if (choice === "take") await savesApi.syncApply(p.gameId, p.offer.remote.id);
    else if (choice === "both") await savesApi.syncKeepBoth(p.gameId, p.offer.remote.id);
    else await savesApi.syncKeep(p.gameId, p.offer.remote.id);
    set({ pendingSync: null });
    void get().play(p.gameId, p.title, true);
  },
  cancelSync: () => set({ pendingSync: null }),

  load: async () => {
    if (!isTauri()) return;
    const [emulators, platformMap, running] = await Promise.all([launcherApi.list(), launcherApi.platformMap(), launcherApi.status()]);
    set({ emulators, platformMap, loaded: true });
    if (running) {
      set({ phase: "running", current: { gameId: running.gameId, title: running.title, emulatorName: running.emulatorName, startedAt: Date.parse(running.startedAt) } });
      music.setSuspended(true);
    }
  },

  play: async (gameId, title, syncChecked = false) => {
    if (get().phase === "animating" || get().phase === "starting" || get().phase === "running") return;
    // premier jeu PS5 ou Xbox Series : l'avertissement passe d'abord (NextgenWarningHost)
    const { useLibrary } = await import("./library");
    const platformId = useLibrary.getState().games.find((g) => g.dbId === gameId)?.platformId;
    if (platformId && ["ps5", "xboxseries"].includes(platformId) && !(useSettings.getState().nextgenWarned ?? []).includes(platformId)) {
      set({ pendingWarning: { gameId, title, platformId } });
      return;
    }
    // Vérification préalable : une erreur s'affiche tout de suite, sans animation
    let plan: LaunchPlan;
    try {
      plan = await launcherApi.plan(gameId);
    } catch (e) {
      sound.play("error");
      set({ phase: "error", current: { gameId, title }, error: e instanceof Error ? e.message : String(e), lastEnded: null });
      return;
    }
    // premier lancement d'un jeu DS ou 3DS : disposition des deux écrans (ScreenLayoutHost)
    const { hasScreenChoice } = await import("@/domain/dualScreen");
    // Android, deux écrans : l'écran du bas est donné au jeu, rien à demander
    const both = usePlatform.getState().android && (await import("./secondScreen")).playsOnBothScreens(plan.platformId ?? platformId);
    if (hasScreenChoice(plan.profileId) && !both && !useSettings.getState().screenLayouts?.[String(gameId)]) {
      set({ pendingScreens: { gameId, title, platformId: plan.platformId ?? platformId ?? "ds" } });
      return;
    }
    const settings = useSettings.getState();
    const reduced = settings.motion === "reduced" || (settings.motion === "system" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    // écran de lancement du jeu : montré pendant le vrai démarrage, sans rien attendre ; il remplace
    // l'animation du boîtier (1,5 s d'attente). Coupé avec les animations réduites et en mode allégé
    const splash = !reduced && splashWanted(settings, usePlatform.getState().android === true) && !isLightTier(perfTier());
    const launchAnimation = settings.launchAnimation && !reduced && !splash;
    // l'animation part tout de suite : la recherche de la sauvegarde se fait pendant qu'elle joue
    // (sans elle, Jouer semblait ne rien faire le temps d'interroger Google Drive)
    set({ phase: launchAnimation ? "animating" : "starting", splash, current: { gameId, title }, error: null, lastEnded: null });
    sound.play("launch");
    // sauvegarde plus récente venue d'un autre appareil (dossier de synchronisation, Google
    // Drive) : la question passe d'abord (SaveSyncHost). Lecture bornée : un Drive lent ne
    // bloque pas le jeu.
    const offerCheck =
      !syncChecked && isTauri()
        ? import("./extras").then(({ savesApi }) => Promise.race([savesApi.syncCheck(gameId).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 6000))]))
        : Promise.resolve(null);
    // L'animation (boîtier qui se ferme, disque mis en valeur) précède le démarrage
    const [offer] = await Promise.all([offerCheck, launchAnimation ? new Promise((r) => setTimeout(r, 1500)) : null]);
    if (offer) {
      set({ phase: "idle", current: null, pendingSync: { gameId, title, offer } });
      return;
    }
    set({ phase: "starting" });
    try {
      const running = await launcherApi.launch(gameId);
      // lancement confié à une boutique (Steam déjà ouvert, Epic…) : sa fin (`launch://ended`)
      // peut arriver avant la réponse de la commande. La repasser à « running » laissait iBox
      // « en jeu » pour toujours, bouton Jouer bloqué (retour de zay, 1.0.33).
      if (get().phase !== "starting") return;
      music.setSuspended(true);
      set({ phase: "running", current: { gameId, title, emulatorName: running.emulatorName, startedAt: Date.now() } });
    } catch (e) {
      sound.play("error");
      set({ phase: "error", error: e instanceof Error ? e.message : String(e) });
    }
  },

  adoptRunning: async () => {
    if (!isTauri() || get().phase !== "idle") return;
    const running = await launcherApi.adoptRunning().catch(() => null);
    if (!running) return;
    music.setSuspended(true);
    set({ phase: "running", current: { gameId: running.gameId, title: running.title, emulatorName: running.emulatorName, startedAt: Date.parse(running.startedAt) }, error: null, lastEnded: null });
  },

  dismiss: () => set({ phase: get().phase === "running" ? "running" : "idle", error: null, lastEnded: null }),

  /** Écoute la fin des sessions (à appeler une fois au démarrage). */
  attach: async () => {
    if (!isTauri()) return () => undefined;
    const { listen } = await import("@tauri-apps/api/event");
    // jeu Steam suivi par le natif : la musique se tait et l'interface se repose pendant la partie
    const offStore = await listen<StoreGameEvent>("launch://store-game", (e) => {
      const before = get().storeGame;
      const storeGame = nextStoreGame(before, e.payload);
      if (storeGame === before) return;
      set({ storeGame });
      // partie suivie finie : sa session a pris sa vraie durée (temps de jeu, dernière partie)
      if (before && !storeGame) void import("./library").then(({ useLibrary }) => useLibrary.getState().reload());
      music.setSuspended(storeGame !== null || get().phase === "running");
    });
    const offEnded = await listen<Ended>("launch://ended", (e) => {
      music.setSuspended(get().storeGame !== null);
      const ended: Ended = { ...e.payload, by: get().current?.emulatorName };
      if (ended.error) {
        sound.play("error");
        set({ phase: "error", error: ended.error, current: null, lastEnded: ended });
      } else {
        sound.play("gameExit");
        set({ phase: "idle", current: null, lastEnded: ended });
      }
      // l'historique de jeu (dernière partie, temps de jeu) a changé
      void import("./library").then(({ useLibrary }) => useLibrary.getState().reload());
    });
    // filet de sécurité : le natif ne suit plus aucune partie, l'interface non plus
    const reconcile = window.setInterval(() => {
      if (get().phase !== "running") return;
      void launcherApi.status().then((running) => {
        if (running || get().phase !== "running") return;
        music.setSuspended(get().storeGame !== null);
        set({ phase: "idle", current: null });
      }, () => undefined);
    }, 5000);
    return () => {
      offStore();
      offEnded();
      window.clearInterval(reconcile);
    };
  },
}));

/** « 1 h 25 », « 12 min », « quelques secondes ». */
export function formatPlayTime(seconds: number): string {
  if (seconds < 60) return "quelques secondes";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}
