import "./services/polyfills";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/nunito";
import "@fontsource-variable/fredoka";
import "./styles/global.css";
import { useSettings } from "./services/settings";
import { defaultLang, startTranslation } from "./i18n";
import { restorePortableSettings } from "./services/portableBackup";
import { attachCrashLog } from "./services/crashLog";
import { loadPlatform } from "./services/platform";
import { sound } from "./services/sound";
import { attachSaved } from "./services/saved";
import { ErrorBoundary, RootFallback } from "./components/shell/ErrorBoundary";
import { INTRO_CLASS, playIntro } from "./intro/intro";
import "./components/game/CoverFlight"; // note la place de la jaquette cliquée (ouverture d'une fiche)
import { installRemoteIpc } from "./components/second/remote";

// Écran du bas (Android) : ses appels à iBox passent par la fenêtre du haut (docs/ANDROID.md §34),
// installés avant que la bibliothèque ne regarde si l'IPC de Tauri est là. Seulement avec le pont
// natif (`IboxSecond`, présent dès le chargement) : sans lui, aucun haut pour répondre.
if (new URLSearchParams(window.location.search).get("screen") === "second" && "IboxSecond" in window) installRemoteIpc();

// erreurs non rattrapées de cette fenêtre : notées dans logs/crash.log
attachCrashLog();
// tout ce qui se clique a un son, même sans cue dédiée (voir services/sound.ts)
sound.attachClicks();
// et tout enregistrement réussi sa pastille « Enregistré » (voir services/saved.ts)
attachSaved();

// Outils de vérification en développement, et dans le build de mesure (`VITE_IBOX_BENCH=1`,
// docs/HANDHELD.md) ; absents du build publié
if (import.meta.env.DEV || import.meta.env.VITE_IBOX_BENCH === "1") {
  void Promise.all([import("./services/library"), import("./app/navigation"), import("./domain/demoLibrary"), import("./services/sound"), import("./art/covers"), import("./app/homeTab"), import("./services/settings"), import("./services/render3d"), import("./services/attention"), import("./services/launcher"), import("./input/commands")]).then(
    ([lib, nav, demo, snd, art, home, settings, r3d, attention, launcher, commands]) => {
      // art : comparer les faces peintes par le worker et sur le fil principal (docs/HANDHELD.md §4) ;
      // onglets de l'accueil et réglages : scénarios du nouveau design (scripts/bench-design.mjs) ;
      // useLauncher : écran de conflit de sauvegarde avec des données factices (docs/SAUVEGARDES.md)
      (window as unknown as Record<string, unknown>).__ibox = { useLibrary: lib.useLibrary, useNav: nav.useNav, DEMO_GAMES: demo.DEMO_GAMES, sound: snd.sound, art, useHomeTab: home.useHomeTab, useSettings: settings.useSettings, useRender3D: r3d.useRender3D, useAttention: attention.useAttention, setWindowHidden: attention.setWindowHidden, useLauncher: launcher.useLauncher, useCommands: commands.useCommands };
    },
  );
}

// La fenêtre des notifications (en bas à droite) n'affiche que les notifications.
const windowLabel = (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
const isToast = windowLabel === "toast";
// L'overlay en jeu (Alt+X par défaut) : captures et clips par-dessus la partie.
const isOverlay = windowLabel === "overlay";
// Remote Play : bandeau de l'hôte, toujours visible pendant un partage.
const isIndicator = windowLabel === "remote-play-indicator";
// Depuis mon PC : cache noir sur l'écran du PC pendant une partie (exclu de la capture).
const isMyPcScreen = windowLabel === "mypc-screen";
// Music in the Box (Alt+C, réveillé par son plugin) : panneau de musique par-dessus la partie.
const isMusic = windowLabel === "music";
// les fenêtres d’overlay restent ouvertes en arrière-plan : elles relisent les réglages
// changés dans la fenêtre principale (raccourcis, position du mini-lecteur, thème)
if (isToast || isOverlay || isMusic) {
  window.addEventListener("storage", (e) => {
    if (e.key === "ibox.settings") void useSettings.persist.rehydrate();
  });
}
// fenêtres transparentes : jamais de décor plein écran derrière leur contenu
if (isToast || isOverlay || isIndicator || isMusic) document.documentElement.classList.add("ibox-transparent-window");
const root = createRoot(document.getElementById("root")!);
// Écran du bas des consoles à deux écrans (Android, `SecondScreen.kt`) : page sans IPC, réglages
// relus dans le stockage local partagé avec la fenêtre principale (docs/ANDROID.md, « Second écran »)
const isSecond = new URLSearchParams(window.location.search).get("screen") === "second";
if (isSecond) {
  window.addEventListener("storage", (e) => {
    if (e.key === "ibox.settings") void useSettings.persist.rehydrate();
  });
}
const initialize = async () => {
  await loadPlatform();
  if (!isToast && !isOverlay && !isIndicator && !isMusic && !isMyPcScreen) await restorePortableSettings().catch((error) => console.error("Sauvegarde iBox", error));
  const settings = useSettings.getState();
  if (!settings.language) settings.set("language", defaultLang());
  startTranslation(useSettings.getState().language ?? defaultLang());
};
// Version d'essai Android sur PC (`VITE_IBOX_ESSAI=1`, docs/ANDROID.md §20) : panneau de la
// simulation, pont de l'écran du bas, disposition des fenêtres. Absent du build publié.
const ESSAI = import.meta.env.VITE_IBOX_ESSAI === "1";
if (ESSAI && windowLabel === "essai-panneau") {
  void import("./essai/Panel").then(({ EssaiPanel }) => root.render(<EssaiPanel />));
} else if (isSecond) {
  startTranslation(useSettings.getState().language ?? defaultLang());
  void (ESSAI ? import("./essai/bottom").then((m) => m.startEssaiBottom()) : Promise.resolve())
    .then(() => import("./components/second/SecondScreen"))
    .then(({ SecondScreen }) => root.render(<SecondScreen />));
} else if (isIndicator) {
  void initialize().then(() => import("./components/remoteplay/RemotePlayIndicator")).then(({ RemotePlayIndicator }) => root.render(<RemotePlayIndicator />));
} else if (isMyPcScreen) {
  void initialize().then(() => import("./components/mypc/MyPcScreen")).then(({ MyPcScreen }) => root.render(<MyPcScreen />));
} else if (isMusic) {
  void initialize().then(() => import("./components/music/MusicWindow")).then(({ MusicWindow }) => root.render(<MusicWindow />));
} else if (isOverlay) {
  void initialize().then(() => import("./components/overlay/OverlayWindow")).then(({ OverlayWindow }) => root.render(<OverlayWindow />));
} else if (isToast) {
  void initialize().then(() => import("./components/social/ToastWindow")).then(({ ToastWindow }) => root.render(<ToastWindow />));
} else {
  if (ESSAI && windowLabel === "main") void import("./essai/sim").then((m) => m.startEssaiMain()).catch((e) => console.error("Essai Android", e));
  // intro au lancement (src/intro/intro.ts), pendant que la bibliothèque se prépare derrière
  if ((window as { __iboxWebViewTooOld?: unknown }).__iboxWebViewTooOld) document.documentElement.classList.remove(INTRO_CLASS);
  else void playIntro();
  void initialize().then(async () => {
    // Android : WebView trop ancienne, le message de `public/webview-check.js` reste affiché
    if ((window as { __iboxWebViewTooOld?: unknown }).__iboxWebViewTooOld) return;
    const { usePlatform } = await import("./services/platform");
    if (!usePlatform.getState().bench) return renderApp();
    // banc d'essai Remote Play de l'aperçu Steam Deck : mesures sans la scène 3D derrière
    const { NativeGuestBench } = await import("./components/remoteplay/NativeGuestBench");
    root.render(<NativeGuestBench />);
  });
}

function renderApp() {
  void import("./app/App").then(({ App }) =>
    root.render(
      <StrictMode>
        <ErrorBoundary where="application" fallback={() => <RootFallback />}>
          <App />
        </ErrorBoundary>
      </StrictMode>,
    ),
  );
}
