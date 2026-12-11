import { attachAutoJingles } from "@/services/jingles";
import { PerfOverlay } from "@/components/extras/PerfOverlay";
import { attachPower } from "@/services/power";
import { perfTier, usePerfTier, usePerformanceMode } from "@/services/performance";
import { attachAttention, setWindowHidden } from "@/services/attention";
import { attachMemoryTrim } from "@/services/memoryTrim";
import { attachSocial } from "@/services/social";
import { attachRemotePlayOnline } from "@/services/remotePlayOnline";
import { RemotePlayLayer } from "@/components/remoteplay/RemotePlayOnline";
import { RemotePlayLanLayer } from "@/components/remoteplay/RemotePlayLan";
import { NetplayLayer } from "@/components/netplay/NetplayLayer";
import { attachNetplay } from "@/services/netplay";
import { MyPcLayer } from "@/components/mypc/MyPcLayer";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ErrorBoundary, ScreenFallback } from "@/components/shell/ErrorBoundary";
import { ProfileGate } from "@/components/start/ProfileGate";
import { SetupWizard } from "@/components/start/SetupWizard";
import { useSetupWizard } from "@/services/androidSetup";
import { useSession } from "@/services/profiles";
import { shellApi } from "@/services/shell";
import { startUpdateWatch } from "@/services/updater";
import { startRaWatch } from "@/services/retro";
import { DuplicatesHost } from "@/components/game/Versions";
import { DeviceDiagnosticHost } from "@/components/extras/DeviceDiagnostic";
import { FolderBrowserHost } from "@/components/android/FolderBrowser";
import { AndroidMusicHost } from "@/components/music/AndroidMusic";
import { IsoConsoleHost } from "@/components/library/IsoConsoleModal";
import { PlayerJoinedOverlay } from "@/components/shell/Players";
import { attachInetbox } from "@/services/inetbox";
import { InetboxModal } from "@/components/social/InetboxPanel";
import { CardSyncQuestion } from "@/components/social/CardSyncQuestion";
import { AnimatePresence, MotionConfig, motion, useIsPresent } from "motion/react";
import { EASE, SPRING, TWEEN } from "@/motion/tokens";
import { attachDiscord } from "@/services/discord";
import { rememberedFocus, rememberedPlace, routeKey, useNav, useRoute, type Route } from "./navigation";
import { releaseFocusedAmbient, ScreenActive, useForcedDark, useIsDark, useReducedMotion } from "./shellState";
import { useSettings } from "@/services/settings";
import { setPluginLook } from "@/services/plugins";
import { tr } from "@/i18n";
import { setFullscreen, syncWindowTheme } from "@/services/native";
import { music } from "@/services/music";
import { startNowPlaying } from "@/services/nowPlaying";
import { startSecondScreen } from "@/services/secondScreen";
import { startAndroidNotify } from "@/services/androidNotify";
import { sound } from "@/services/sound";
import { input } from "@/input/InputController";
import { attachGamepads } from "@/input/gamepad";
import { backToHomeTab } from "@/app/homeTab";
import { FlightLayer, preload3D } from "@/three/lazy";
import { threeDNow } from "@/services/render3d";
import { attachAndroidDevice } from "@/services/androidDevice";
import { attachConsoleState } from "@/services/consoleState";
import { attachLights, gameLightColor, setGameLight } from "@/services/lights";
import { PLATFORMS } from "@/domain/platforms";
import { useAndroidRefresh } from "@/services/budget";
import { useLibrary } from "@/services/library";
import { scheduleManualFetch } from "@/services/manuals";
import { useLauncher } from "@/services/launcher";
import { usePlatformArtStore } from "@/services/platformArt";
import { applyAppTheme, effectiveTheme } from "@/theme/appThemes";
import { backdropLevel, clearGlassAlpha, glassAlpha } from "@/theme/backdropMix";
import { loadThemePack } from "@/services/themePack";
import { useMenuMusicRuntime } from "@/services/menuMusic";
import { PackSwitch } from "@/components/shell/PackSwitch";
import { Backdrop } from "@/components/shell/Backdrop";
import { TopBar } from "@/components/shell/TopBar";
import { HintBar } from "@/components/shell/HintBar";
import { CommandsHost } from "@/components/shell/QuickMenu";
import { SaveSyncHost } from "@/components/extras/SaveSyncPrompt";
import { ControlCenterHost } from "@/components/shell/ControlCenter";
import { OptionsMenu } from "@/components/shell/OptionsMenu";
import { PlayerSheetHost } from "@/components/social/PlayerProfile";
import { BackgroundJobs } from "@/components/library/MetaStatus";
import { ParkedGame } from "@/components/library/ParkedGame";
import { LaunchOverlay } from "@/components/library/LaunchOverlay";
import { LaunchSplash } from "@/components/library/LaunchSplash";
import { NextgenWarningHost } from "@/components/library/NextgenNotes";
import { ScreenLayoutHost } from "@/components/library/ScreenLayoutPrompt";
import { HomeScreen } from "@/screens/HomeScreen";
import { useEmulators } from "@/services/emulators";
import { LibraryScreen } from "@/screens/LibraryScreen";
import { GameScreen } from "@/screens/GameScreen";
import { captures } from "@/services/community";
import { applyShortcuts, DEFAULT_KEYS } from "@/services/shortcuts";
import { isTauri } from "@/services/native";
import { usePlatform } from "@/services/platform";
import { capabilities, useCapability } from "@/services/capabilities";
import { forgetPcStoreNotices } from "@/services/notifications";
import { handheldTextScale } from "@/services/device";
import { applyInteractionMode, useConsoleMode } from "@/services/interactionMode";
import { preloadable } from "./preloadable";

// Écrans secondaires chargés à la demande (préchargés pendant un temps mort, voir
// `preloadScreens`) : le démarrage ne lit que l'accueil, la bibliothèque et la fiche.
// Une fois préchargés, ils se rendent sans suspendre (`preloadable`) : pas de fondu d'entrée sur du vide.
const Settings = preloadable(() => import("@/screens/SettingsScreen"), (m) => m.SettingsScreen);
const Community = preloadable(() => import("@/screens/CommunityScreen"), (m) => m.CommunityScreen);
const SmartConfig = preloadable(() => import("@/screens/SmartConfigScreen"), (m) => m.SmartConfigScreen);
const Platforms = preloadable(() => import("@/screens/PlatformsScreen"), (m) => m.PlatformsScreen);
const PlatformSheetLazy = preloadable(() => import("@/screens/PlatformSheet"), (m) => m.PlatformSheet);
const Achievements = preloadable(() => import("@/screens/AchievementsScreen"), (m) => m.AchievementsScreen);
const SettingsScreen = Settings.Component;
const CommunityScreen = Community.Component;
const SmartConfigScreen = SmartConfig.Component;
const PlatformsScreen = Platforms.Component;
const PlatformSheet = PlatformSheetLazy.Component;
const AchievementsScreen = Achievements.Component;
// Linux (Steam Deck) : notifications dans la fenêtre principale, pas dans une fenêtre à part
const NativeGuestBench = lazy(() => import("@/components/remoteplay/NativeGuestBench").then((m) => ({ default: m.NativeGuestBench })));
const NotifyAsk = lazy(() => import("@/components/android/NotifyAsk").then((m) => ({ default: m.NotifyAsk })));
const InlineToasts = lazy(() => import("@/components/social/ToastWindow").then((m) => ({ default: () => <m.ToastWindow inline /> })));
// Android : interface console à la place des écrans du bureau (docs/ANDROID-INTERFACE.md)
const ConsoleShell = lazy(() => import("@/console/ConsoleShell"));

function preloadScreens(): void {
  const run = () => void Promise.all([Settings, Platforms, PlatformSheetLazy, Achievements, Community, SmartConfig].map((s) => s.preload())).catch(() => undefined);
  if ("requestIdleCallback" in window) window.requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 2000);
}

function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case "home":
      return <HomeScreen />;
    case "platforms":
      return <PlatformsScreen />;
    case "platform":
      return <PlatformSheet platformId={route.platformId} />;
    case "library":
      return <LibraryScreen platformId={route.platformId} shelfGameId={route.shelfGameId} favorites={route.favorites} />;
    case "game":
      return <GameScreen gameId={route.gameId} siblings={route.siblings} />;
    case "settings":
      return <SettingsScreen category={route.category} tab={route.tab} />;
    case "achievements":
      return <AchievementsScreen gameId={route.gameId} />;
    case "community":
      return <CommunityScreen />;
    case "smartconfig":
      return <SmartConfigScreen tab={route.tab} />;
  }
}

/**
 * Place le focus une fois l'écran réellement affiché (après son chargement éventuel). Retour
 * (B, Échap) : l'élément quitté revient, au même endroit de l'écran, et l'appui suivant part de
 * lui. Sinon (écran ouvert, bouton Accueil) : focus initial, l'accueil en haut.
 */
function FocusOnShow({ route }: { route: Route }) {
  useEffect(() => {
    const { popped, direction } = useNav.getState();
    const place = popped && direction < 0 ? rememberedPlace(route) : undefined;
    const id = requestAnimationFrame(() => (place ? input.restore(place) : input.focusInitial(rememberedFocus(route), { top: route.name === "home" })));
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

/**
 * Monte un écran et place le focus (élément mémorisé au retour, sinon focus initial).
 * Une erreur d'affichage reste confinée à l'écran : barre du haut et navigation restent utilisables.
 */
function ScreenHost({ route, active = true }: { route: Route; active?: boolean }) {
  // le jeu survolé dans l'écran précédent ne reste pas en fond (une fiche retire elle-même le sien)
  useEffect(() => releaseFocusedAmbient(), []);
  return (
    <ErrorBoundary
      where={`écran ${route.name}`}
      fallback={(retry) => (
        <ScreenFallback onRetry={retry} onHome={route.name === "home" ? undefined : () => useNav.getState().go({ name: "home" })} />
      )}
    >
      <Suspense fallback={null}>
        <Screen route={route} />
        {/* écran gardé en vie : le focus revient à chaque retour au premier plan */}
        {active && <FocusOnShow route={route} />}
      </Suspense>
    </ErrorBoundary>
  );
}

// Transitions d'écran : une seule idée de profondeur. Avancer, c'est entrer dans l'écran
// suivant (il arrive de la droite, légèrement en retrait, et se pose) ; revenir, c'est
// reculer (l'écran précédent revient de la gauche, à peine agrandi). Fondu enchaîné : le
// nouvel écran arrive pendant que l'ancien s'efface (plus d'instant vide entre les deux, même
// quand l'écran qui arrive met un moment à se monter) ; l'ancien est inerte dès qu'il part,
// la manette et le clavier ne visent que le nouveau. L'entrée est un ressort, donc une
// nouvelle navigation l'interrompt sans à-coup. Uniquement opacité et transformations
// (calculées par la carte graphique) : pas de flou plein écran.
const screenVariants = {
  enter: (dir: number) => (dir < 0 ? { opacity: 0, x: -22, scale: 1.01 } : { opacity: 0, x: 34, scale: 0.985 }),
  // retour : fondu enchaîné plus long, l'écran quitté et le fond qui change se croisent en douceur
  center: (dir: number) => ({ opacity: 1, x: 0, scale: 1, transition: { ...SPRING.smooth, opacity: { duration: dir < 0 ? 0.36 : 0.24, ease: EASE.out } } }),
  exit: (dir: number) => ({
    opacity: 0,
    x: dir < 0 ? 16 : -22,
    scale: dir < 0 ? 0.99 : 1.008,
    transition: { duration: dir < 0 ? 0.34 : 0.2, ease: dir < 0 ? EASE.inOut : EASE.out },
  }),
};

/** Écran posé dans la pile des transitions : inerte et dessous dès qu'il commence à partir. */
function ScreenFrame({ direction, children }: { direction: number; children: React.ReactNode }) {
  const present = useIsPresent();
  return (
    <motion.div
      custom={direction}
      variants={screenVariants}
      initial="enter"
      animate="center"
      exit="exit"
      className="absolute inset-0"
      style={{ zIndex: present ? 1 : 0, pointerEvents: present ? undefined : "none" }}
      inert={!present}
      aria-hidden={present ? undefined : true}
    >
      <ScreenActive.Provider value={present}>{children}</ScreenActive.Provider>
    </motion.div>
  );
}

/**
 * Écran Bibliothèque à afficher : celui du dessus, ou l'étagère 3D gardée en vie
 * sous la fiche d'un jeu ouverte depuis elle. La reconstruire au retour (scène,
 * textures, shaders) figeait l'interface ~350 ms en plein milieu de la transition.
 * La grille de jaquettes, qui écoute clavier et stick sur toute la fenêtre, n'est
 * pas gardée.
 */
function libraryLayer(stack: Route[], shelf: boolean): { route: Extract<Route, { name: "library" }>; active: boolean } | null {
  const top = stack[stack.length - 1];
  if (top?.name === "library") return { route: top, active: true };
  const below = stack[stack.length - 2];
  if (shelf && top?.name === "game" && below?.name === "library" && below.platformId !== "pc") return { route: below, active: false };
  return null;
}

/**
 * Accueil à afficher : celui du dessus, ou l'accueil gardé en vie sous la fiche d'un jeu ou d'une
 * console ouverte depuis lui. Le reconstruire au retour (vitrine 3D, scène des jaquettes, shaders,
 * textures, cases) figeait l'interface une à deux secondes (1.0.45). Caché, il est inerte et ses
 * touches globales se taisent (`HomeScreen`, `useScreenActive`).
 */
function homeLayer(stack: Route[]): { route: Extract<Route, { name: "home" }>; active: boolean } | null {
  const top = stack[stack.length - 1];
  if (top?.name === "home") return { route: top, active: true };
  const below = stack[stack.length - 2];
  if ((top?.name === "game" || top?.name === "platform") && below?.name === "home") return { route: below, active: false };
  return null;
}

/** Couche gardée en vie (Bibliothèque, Accueil) : effacée et inerte (sans être démontée) tant qu'une fiche la recouvre. */
function LibraryLayer({ route, active, direction }: { route: Route; active: boolean; direction: number }) {
  const [gone, setGone] = useState(false);
  if (active && gone) setGone(false);
  const activeRef = useRef(active);
  activeRef.current = active;
  const present = useIsPresent();
  const live = active && present;
  return (
    <motion.div
      custom={direction}
      variants={screenVariants}
      initial="enter"
      animate={active ? "center" : "exit"}
      exit="exit"
      onAnimationComplete={(def) => def === "exit" && !activeRef.current && setGone(true)}
      className="absolute inset-0"
      style={gone ? { display: "none" } : { zIndex: live ? 1 : 0, pointerEvents: live ? undefined : "none" }}
      inert={!live}
      aria-hidden={live ? undefined : true}
    >
      <ScreenActive.Provider value={active}>
        <ScreenHost route={route} active={active} />
      </ScreenActive.Provider>
    </motion.div>
  );
}

export function App() {
  const singleWindow = usePlatform((p) => p.os === "linux");
  useEffect(() => attachInetbox(), []);
  useEffect(() => attachSocial(), []);
  // Android : pas de Remote Play (ni invitations reçues, ni fenêtres de partie)
  const remotePlay = useCapability("remotePlay");
  const myPc = useCapability("myPc");
  const systemNotifications = useCapability("systemNotifications");
  const consoleShell = useCapability("consoleShell");
  useEffect(() => (remotePlay ? attachRemotePlayOnline() : undefined), [remotePlay]);
  // Online Multiplayer (RetroArch) : salon en cours et invitations reçues
  useEffect(() => (isTauri() ? attachNetplay() : undefined), []);
  // Android : ni boutiques PC, ni leurs vieilles alertes dans l'historique
  const pcGames = useCapability("pcGames");
  useEffect(() => { if (!pcGames) forgetPcStoreNotices(); }, [pcGames]);
  useEffect(() => attachAutoJingles(), []);
  useEffect(() => attachDiscord(), []);
  // manuels : chaque boîte reçoit le sien, en arrière-plan
  useEffect(() => scheduleManualFetch(() => useLibrary.getState().realGames.length, (cb) => useLibrary.subscribe(cb)), []);

  // Démarrage : première configuration, puis « Qui joue ? »
  const setupDone = useSettings((s) => s.setupDone);
  const askProfile = useSettings((s) => s.askProfileOnStart);
  const profileChosen = useSession((s) => s.chosen);
  const gateForced = useSession((s) => s.forced);
  // assistant rouvert depuis les Paramètres (en entier ou une étape : docs/ANDROID.md §24)
  const wizard = useSetupWizard();

  // iBox dans Windows : arrière-plan et fenêtre masquée pendant le jeu
  const keepInTray = useSettings((s) => s.keepInTray);
  const hideOnLaunch = useSettings((s) => s.hideOnLaunch);
  useEffect(() => void shellApi.setBehavior(keepInTray, hideOnLaunch), [keepInTray, hideOnLaunch]);
  // Démarrage avec Windows : iBox attend en silence tant que sa fenêtre est cachée,
  // et il est activé par défaut une seule fois (le choix reste ensuite dans Paramètres)
  useEffect(() => {
    let off: () => void = () => undefined;
    let alive = true;
    const setBackground = (hidden: boolean) => { music.setBackground(hidden); sound.setBackground(hidden); setWindowHidden(hidden); };
    void shellApi.visible().then((v) => setBackground(v === false), () => undefined);
    void shellApi.onVisibility((v) => setBackground(!v)).then((f) => (alive ? (off = f) : f()));
    // Linux (Steam Deck) : jamais de démarrage automatique (il lancerait iBox à chaque Mode Bureau)
    // seul le vrai iBox (app.ibox.desktop) s'inscrit : une copie d'essai ou de vitrine réécrirait
    // sinon l'entrée « iBox » du démarrage de Windows vers elle
    if (!import.meta.env.DEV && capabilities().autostart && !useSettings.getState().autostartOffered) {
      void import("@tauri-apps/api/app").then((a) => a.getIdentifier()).then((id) => {
        if (id === "app.ibox.desktop") return shellApi.autostartSet(true).then(() => useSettings.getState().set("autostartOffered", true));
      }).catch(() => undefined);
    }
    return () => {
      alive = false;
      off();
    };
  }, []);
  // nouvelle version d'iBox : annoncée par une notification (installation dans Paramètres › Système)
  useEffect(() => startUpdateWatch(), []);
  // batterie et sortie de veille (Steam Deck) : veilles espacées, reprise au réveil
  useEffect(() => attachPower(), []);
  // Android : chaleur, batterie, écran (paliers de performance, docs/ANDROID.md §9)
  useEffect(() => attachAndroidDevice(), []);
  // Wi-Fi, Bluetooth, écran : onglet Console des Paramètres et barre du haut (Android)
  useEffect(() => attachConsoleState(), []);
  // lumières des sticks (consoles AYN) : choix de l'utilisateur, et couleur de la console du jeu en cours
  useEffect(() => attachLights(), []);
  useEffect(
    () =>
      useLauncher.subscribe((st, prev) => {
        if (st.current?.gameId === prev.current?.gameId) return;
        const game = st.current ? useLibrary.getState().games.find((g) => g.dbId === st.current!.gameId) : undefined;
        const platform = game && PLATFORMS.find((pl) => pl.id === game.platformId);
        setGameLight(platform ? gameLightColor(platform.manufacturer, platform.theme.primary) : null);
      }),
    [],
  );
  useAndroidRefresh();
  // qui regarde iBox (focus, fenêtre masquée, partie, Mode Jeu) : veille de l'interface et
  // lecture des manettes réglées en un seul endroit (services/attention.ts)
  useEffect(() => attachAttention(), []);
  // personne ne regarde : images des jeux oubliées, moteur web en cible mémoire basse
  useEffect(() => attachMemoryTrim(), []);
  // succès RetroAchievements débloqués pendant une partie : annoncés en direct
  useEffect(() => startRaWatch(
    () => useLauncher.getState().phase === "running",
    (fn) => useLauncher.subscribe((s, p) => { if ((s.phase === "running") !== (p.phase === "running")) fn(s.phase === "running"); }),
  ), []);
  // clips des dernières secondes (« Garder un clip » du menu en jeu)
  const captureClips = useSettings((s) => s.captureClips !== false);
  const clipQuality = useSettings((s) => s.clipQuality ?? "medium");
  const clipSeconds = useSettings((s) => s.clipSeconds ?? 15);
  const clipSystemAudio = useSettings((s) => s.clipSystemAudio !== false);
  const clipMicrophone = useSettings((s) => s.clipMicrophone === true);
  const clipSystemVolume = useSettings((s) => s.clipSystemVolume ?? 1);
  const clipMicVolume = useSettings((s) => s.clipMicVolume ?? 1);
  const clipTracks = useSettings((s) => s.clipTracks === true);
  const clipOutputDevice = useSettings((s) => s.clipOutputDevice ?? null);
  const clipMicDevice = useSettings((s) => s.clipMicDevice ?? null);
  useEffect(
    () => void captures.settings(captureClips, { quality: clipQuality, seconds: clipSeconds, systemAudio: clipSystemAudio, microphone: clipMicrophone, systemVolume: clipSystemVolume, micVolume: clipMicVolume, tracks: clipTracks, everywhere: false }, clipOutputDevice, clipMicDevice).catch(() => undefined),
    [captureClips, clipQuality, clipSeconds, clipSystemAudio, clipMicrophone, clipSystemVolume, clipMicVolume, clipTracks, clipOutputDevice, clipMicDevice],
  );
  // menu en jeu au bouton Guide et au raccourci clavier (ingame/)
  const ingameMenu = useSettings((s) => s.ingameMenu !== false);
  useEffect(() => {
    if (isTauri()) void import("@tauri-apps/api/core").then(({ invoke }) => invoke("ingame_settings", { enabled: ingameMenu })).catch(() => undefined);
  }, [ingameMenu]);
  // iClips Studio règle les clips à son tour : iBox garde ses choix
  useEffect(() => {
    if (!isTauri()) return;
    let off: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(({ listen }) => listen<Record<string, unknown>>("clip-settings", (e) => {
      const set = useSettings.getState().set as (k: string, v: unknown) => void;
      for (const [k, v] of Object.entries(e.payload)) {
        if (["captureClips", "clipQuality", "clipSeconds", "clipSystemAudio", "clipMicrophone", "clipSystemVolume", "clipMicVolume", "clipTracks", "clipEverywhere", "clipOutputDevice", "clipMicDevice"].includes(k)) set(k, v);
      }
    })).then((f) => { off = f; });
    return () => off?.();
  }, []);
  // raccourcis globaux : menu en jeu et Music in the Box (Paramètres › Système, › Plugins)
  const ingameKeys = useSettings((s) => s.ingameKeys ?? DEFAULT_KEYS.ingame);
  const musicKeys = useSettings((s) => s.musicKeys ?? DEFAULT_KEYS.music);
  useEffect(() => void applyShortcuts(ingameKeys, musicKeys), [ingameKeys, musicKeys]);
  useEffect(() => {
    if (!isTauri()) return;
    const off = import("@tauri-apps/api/event").then(({ listen }) => listen("open-community", () => useNav.getState().go({ name: "community" })));
    return () => void off.then((f) => f());
  }, []);
  // menu de l'icône de notification : Jeux ou Social
  useEffect(() => {
    const off = shellApi.onTrayNavigate((place) => {
      if (place === "games") useNav.getState().go({ name: "library", platformId: "all" });
      else if (place === "social") window.dispatchEvent(new Event("ibox:open-friends"));
    });
    return () => void off.then((f) => f());
  }, []);
  const libraryError = useLibrary((s) => s.status === "error" ? s.error : undefined);

  const route = useRoute();
  const direction = useNav((s) => s.direction);
  const stack = useNav((s) => s.stack);
  const shelfView = useSettings((s) => s.libraryView) === "shelf";
  const library = libraryLayer(stack, shelfView);
  const home = homeLayer(stack);
  const reduced = useReducedMotion();
  const load = useLibrary((s) => s.load);

  useEffect(() => {
    void load();
    void useLauncher.getState().load();
    void usePlatformArtStore.getState().refresh();
    const off = useLauncher.getState().attach();
    const offEmu = useEmulators.getState().attach();
    return () => {
      void off.then((f) => f());
      void offEmu.then((f) => f());
    };
  }, [load]);

  // Entrées : clavier, manettes + bouton « précédent » de la souris
  useEffect(() => {
    const detach = input.attachKeyboard();
    const detachPads = attachGamepads();
    // mode sans 3D (WebGL absent, palier minimal, réglage) : Three.js n'est pas préchargé
    preload3D(() => threeDNow(perfTier()));
    preloadScreens();
    // tableau des succès préchargé : l'écran Succès s'ouvre déjà rempli
    const warm = window.setTimeout(() => void import("@/services/achievementsCache").then((m) => m.prefetchAchievements()), 8000);
    // au bout de l'écran : l'onglet Accueil (Consoles, Community, Succès)
    const offBack = input.onBack(() => useNav.getState().back() || (useNav.getState().stack.length === 1 && backToHomeTab() ? "quiet" : false));
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        input.dispatch("back");
      }
    };
    const onContextMenu = (e: MouseEvent) => e.preventDefault();
    window.addEventListener("mouseup", onMouse);
    window.addEventListener("contextmenu", onContextMenu);
    return () => {
      window.clearTimeout(warm);
      detach();
      detachPads();
      offBack();
      window.removeEventListener("mouseup", onMouse);
      window.removeEventListener("contextmenu", onContextMenu);
    };
  }, []);

  // Ambiance sonore des menus (synthétisée, sans piste)
  useEffect(() => music.attach(), []);
  // musique des menus choisie dans Paramètres › Son (suit le profil)
  useMenuMusicRuntime();
  // Music in the Box : « En cours » dans la barre du haut, et l'ambiance des menus qui s'efface
  useEffect(() => startNowPlaying(), []);
  // Second écran des consoles Android (AYN Thor) : écran du bas tenu à jour, sans effet ailleurs
  useEffect(() => startSecondScreen(), []);
  // Android : notifications pendant les parties (succès, amis, « Partie en cours »), docs/ANDROID.md §17
  useEffect(() => startAndroidNotify(), []);

  // Thème : color-scheme pilote toutes les couleurs light-dark() des tokens
  const theme = useSettings((s) => s.theme);
  const dark = useIsDark();
  const alwaysDark = useForcedDark();
  // avant le premier affichage (useLayoutEffect) : pas d'image aux couleurs par défaut au chargement
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    // barre de titre de Windows : le mode réellement affiché (un thème peut imposer le clair)
    void syncWindowTheme(alwaysDark ? "dark" : dark ? theme : theme === "dark" || theme === "system" ? "light" : theme);
  }, [dark, alwaysDark, theme]);
  // les pages des plugins (panneau d'iClips…) s'ouvrent dans la langue et le thème d'iBox
  const language = useSettings((s) => s.language ?? "en");
  useEffect(() => void setPluginLook(language, dark).catch(() => undefined), [language, dark]);
  // menu de l'icône de la zone de notification (textes hors page)
  useEffect(() => {
    if (!isTauri()) return;
    void shellApi
      .trayLabels({ open: tr("Ouvrir iBox", language), games: tr("Jeux", language), social: tr("Social", language), quit: tr("Quitter iBox", language) })
      .catch(() => undefined);
  }, [language]);

  useEffect(() => {
    document.documentElement.dataset.motion = reduced ? "reduced" : "full";
  }, [reduced]);

  // mode performance (Steam Deck, petites machines) : allègements de `styles/performance.css`
  const lite = usePerformanceMode();
  useEffect(() => {
    if (lite) document.documentElement.dataset.perf = "lite";
    else delete document.documentElement.dataset.perf;
  }, [lite]);
  // paliers modestes (Android) : allègements de plus, sous `html[data-tier]` (`styles/performance.css`)
  const tier = usePerfTier();
  useEffect(() => {
    if (tier === "low" || tier === "minimal") document.documentElement.dataset.tier = tier;
    else delete document.documentElement.dataset.tier;
  }, [tier]);

  const animatedBg = useSettings((s) => s.animatedBackground !== false);
  useEffect(() => {
    document.documentElement.dataset.bg = animatedBg ? "live" : "still";
  }, [animatedBg]);

  // Visibilité des fonds : opacité du verre des fiches (`theme/backdropMix.ts`, `.ibox-glass` de global.css)
  const backdropVisibility = useSettings((s) => s.backdropVisibility);
  useEffect(() => {
    const level = backdropLevel(backdropVisibility);
    const root = document.documentElement.style;
    root.setProperty("--glass-alpha", String(glassAlpha(level)));
    root.setProperty("--glass-clear-alpha", String(clearGlassAlpha(level)));
  }, [backdropVisibility]);

  // Palette et taille de l'interface (Paramètres › Apparence, Thèmes)
  const appTheme = useSettings(effectiveTheme);
  const uiScale = useSettings((s) => s.uiScale ?? 1);
  // `dark` : sur une WebView ancienne, les light-dark() du thème sont résolus à l'application
  useLayoutEffect(() => applyAppTheme(appTheme), [appTheme, dark]);
  // pack de thème local (services/themePack.ts) : appliqué seulement avec le thème qu'il déclare
  const themePack = useSettings((s) => s.themePack ?? null);
  useEffect(() => void loadThemePack(), [appTheme, themePack]);
  // console portable : texte agrandi d'office selon l'écran (services/device.ts), en plus du réglage
  const device = usePlatform((p) => p.device);
  // mode Console (services/interactionMode.ts) : `--mode-scale` agrandit tout (styles/tokens.css),
  // l'agrandissement d'office de la console portable ne s'y ajoute pas
  const consoleMode = useConsoleMode();
  useEffect(() => applyInteractionMode(consoleMode ? "console" : "desktop"), [consoleMode]);
  useEffect(() => {
    const apply = () => {
      const dpr = window.devicePixelRatio || 1;
      // télévision ou moniteur (dock du Deck, Ally en HDMI) : pas d'agrandissement pour 7 pouces
      const k = consoleMode && !usePlatform.getState().android ? 1 : handheldTextScale(device, window.innerWidth, dpr, { width: Math.round(screen.width * dpr), height: Math.round(screen.height * dpr) });
      document.documentElement.style.setProperty("--ui-scale", String(Math.round(uiScale * k * 1000) / 1000));
    };
    apply();
    if (!device) return;
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, [uiScale, device, consoleMode]);

  // Plein écran : appliqué au démarrage et à chaque changement ; F11 bascule
  const fullscreen = useSettings((s) => s.fullscreen);
  // aperçu Steam Deck sur PC : fenêtre 1280×800, jamais plein écran
  const preview = usePlatform((p) => p.preview);
  // lancé par Windows avec « Ouvrir en plein écran au démarrage » : plein écran pour cette session, quel
  // que soit le réglage ; `null` tant qu'on ne sait pas (la fenêtre naît en plein écran, pas d'aller-retour)
  const [boot, setBoot] = useState<boolean | null>(null);
  const bootRef = useRef(boot);
  bootRef.current = boot;
  useEffect(() => void shellApi.startedFullscreen().then((v) => setBoot(!!v), () => setBoot(false)), []);
  useEffect(() => void (preview || boot === null ? undefined : setFullscreen(fullscreen || boot)), [fullscreen, preview, boot]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F11") return;
      e.preventDefault();
      const { fullscreen: on, set } = useSettings.getState();
      const full = on || !!bootRef.current;
      setBoot(false);
      set("fullscreen", !full);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <MotionConfig reducedMotion={reduced ? "always" : "never"}>
      <Backdrop home={route.name === "home"} />
      {consoleShell ? (
        <Suspense fallback={null}>
          <ConsoleShell />
        </Suspense>
      ) : (
      /* arrivée dans iBox : le décor d'abord, puis l'interface qui monte se poser */
      <motion.div
        data-nav-root
        data-nav-main
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...SPRING.gentle, delay: 0.12, opacity: { ...TWEEN.slow, delay: 0.12 } }}
        className="ibox-stage relative flex h-full flex-col"
      >
        <TopBar />
        {libraryError && route.name !== "settings" && (
          <div role="alert" className="mx-8 mb-2 flex items-center justify-between gap-4 rounded-lg bg-peach-soft p-3 text-ink">
            <div className="min-w-0">
              <p className="font-bold">La bibliothèque n’a pas pu être chargée.</p>
              <p className="max-h-20 overflow-auto text-sm">{libraryError}</p>
            </div>
            <button data-focusable className="ibox-focusable shrink-0 rounded-lg bg-white px-4 py-2 font-bold"
              onClick={() => useNav.getState().go({ name: "settings", category: "storage" })}>Paramètres</button>
          </div>
        )}
        <main className="relative min-h-0 flex-1">
          <AnimatePresence mode="wait" custom={direction} initial={false}>
            {library && <LibraryLayer key={routeKey(library.route)} route={library.route} active={library.active} direction={direction} />}
          </AnimatePresence>
          <AnimatePresence custom={direction} initial={false}>
            {home && <LibraryLayer key={routeKey(home.route)} route={home.route} active={home.active} direction={direction} />}
          </AnimatePresence>
          {/* les écrans se croisent en fondu ; la bibliothèque (scène 3D) garde « wait » au-dessus :
              deux étagères montées ensemble coûteraient trop cher */}
          <AnimatePresence custom={direction} initial={false}>
            {route.name !== "library" && route.name !== "home" && (
              <ScreenFrame key={routeKey(route)} direction={direction}>
                <ScreenHost route={route} />
              </ScreenFrame>
            )}
          </AnimatePresence>
        </main>
        <HintBar />
      </motion.div>
      )}
      <BackgroundJobs />
      <ParkedGame />
      <AnimatePresence>
        {!setupDone ? <SetupWizard key="setup" /> : wizard.open ? <SetupWizard key={`setup-${wizard.step ?? "all"}`} only={wizard.step} /> : (askProfile || gateForced) && !profileChosen ? <ProfileGate key="gate" /> : null}
      </AnimatePresence>
      <InetboxModal />
      <CardSyncQuestion />
      <DuplicatesHost />
      <IsoConsoleHost />
      <CommandsHost />
      <ControlCenterHost />
      {/* Y : options de l'élément choisi (input/options.ts) */}
      <OptionsMenu />
      <PlayerSheetHost />
      <DeviceDiagnosticHost />
      {/* Android : sélecteur de dossier à la manette (services/android.ts) */}
      <FolderBrowserHost />
      {/* Android : Music in the Box (docs/ANDROID.md §30) */}
      <AndroidMusicHost />
      <PlayerJoinedOverlay />
      <LaunchSplash />
      <LaunchOverlay />
      <NextgenWarningHost />
      <ScreenLayoutHost />
      <SaveSyncHost />
      {remotePlay && <RemotePlayLayer />}
      {remotePlay && <RemotePlayLanLayer />}
      <NetplayLayer />
      {myPc && <MyPcLayer />}
      <FlightLayer />
      <PackSwitch />
      <PerfOverlay />
      {singleWindow && (
        <Suspense fallback={null}>
          <InlineToasts />
        </Suspense>
      )}
      {systemNotifications && (
        <Suspense fallback={null}>
          <NotifyAsk />
        </Suspense>
      )}
      {preview && (
        <Suspense fallback={null}>
          <NativeGuestBench />
        </Suspense>
      )}
    </MotionConfig>
  );
}
