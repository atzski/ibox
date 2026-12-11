/**
 * Ce qui existe sur l'appareil, en un seul endroit : l'interface masque proprement ce qui manque
 * (pas de bouton mort, pas de « non disponible » au milieu d'un écran), et la recherche
 * universelle ne le propose pas. Déduit de la plateforme (`services/platform.ts`).
 *
 * Windows : tout. Steam Deck (Linux) : comme avant ce module (pas de démarrage automatique, de
 * captures ni d'hôte Remote Play, mais le menu en jeu ; « Ajouter iBox à Steam »). Android (docs/ANDROID.md,
 * « Interface Android ») : une application parmi d'autres, sans jeux PC ni fenêtres annexes.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { usePlatform, type PlatformInfo } from "./platform";
import { ANDROID_MUSIC } from "./musicAndroid";
import type { Engine } from "./netplay/types";

export interface Capabilities {
  /** Jeux PC : boutiques (Steam, Epic, GOG…), ajout d'un exécutable, synchronisation, fiches PC. */
  pcGames: boolean;
  /** Désinstaller un jeu PC depuis iBox. */
  uninstall: boolean;
  /** Émulateurs pour PC : réglages des exécutables, téléchargement et installation (iBox Platforms). */
  pcEmulators: boolean;
  /** iBox Platforms : galerie des consoles et leurs émulateurs (pour PC, ou Android : docs/ANDROID.md §9). */
  platforms: boolean;
  /** SmartConfig : réglages d'émulateurs pour PC adaptés au matériel. */
  smartConfig: boolean;
  /** Fenêtre de bureau : réduire, plein écran (F11), s'effacer pendant le jeu. */
  desktopWindow: boolean;
  /** Zone de notification (« Rester en arrière-plan »). */
  tray: boolean;
  /** Démarrage avec le système. */
  autostart: boolean;
  /** Mises à jour d'iBox téléchargées par iBox (Android : APK ouvert avec l'installeur d'Android). */
  autoUpdate: boolean;
  /** Jeux et applications Android installés, dans la console « Android » de la bibliothèque. */
  androidApps: boolean;
  /**
   * Onglet Console des Paramètres : Wi-Fi, Bluetooth, écran et son, batterie, écran d'accueil,
   * appareil (docs/ANDROID.md §51). Android seulement : sur PC et Steam Deck, le système s'en charge.
   */
  consoleSettings: boolean;
  /** Captures et clips d'iBox (overlay en jeu). Android : capture du système (docs/ANDROID.md §17.2). */
  capture: boolean;
  /**
   * Menu en jeu par-dessus le jeu (bouton Guide : pause, états RetroArch, retour à iBox, quitter).
   * Linux : sans capture ni clip, et aussi L3 + R3 (le bouton Steam reste à Steam ; docs/LINUX.md).
   */
  ingameMenu: boolean;
  /**
   * Notifications du système pendant une partie (Android : succès, amis, « Partie en cours »,
   * retour à iBox ; docs/ANDROID.md §17). Le bureau garde sa fenêtre en bas à droite (`toast.rs`).
   */
  systemNotifications: boolean;
  /**
   * « Mes captures » : captures gardées sur l'appareil (overlay d'iBox, ou Steam sur le Deck ;
   * Android : captures du système prises pendant la partie, rapatriées au retour, §32).
   */
  localCaptures: boolean;
  /** Raccourcis clavier globaux (hors de la fenêtre d'iBox). */
  globalShortcuts: boolean;
  /** Remote Play : partager sa partie (hôte). */
  remotePlayHost: boolean;
  /**
   * Remote Play : jouer à distance avec ses amis (recevoir les invitations, rejoindre). Inviter sur
   * sa propre partie demande en plus `remotePlayHost` (Android, Steam Deck : invité seulement,
   * docs/ANDROID.md §37).
   */
  remotePlay: boolean;
  /**
   * Jeu en ligne (iBox Online Multiplayer) : Salons de Community, « Jouer en ligne » sur la fiche,
   * invitations, « Demander à rejoindre ». Vrai partout ; ce que chaque émulateur permet (ouvrir,
   * rejoindre) est dans `onlineEnginesOf` (Android : moteur par moteur, docs/ANDROID.md §40).
   */
  netplay: boolean;
  /** « Depuis mon PC » : jouer aux jeux de ses PC sur le réseau local (Android : appareil seulement, §31). */
  myPc: boolean;
  /** Plugins à fenêtre (Music in the Box, iClips). */
  pluginWindows: boolean;
  /**
   * Page Paramètres › Plugins. Android : Music in the Box intégré, sans catalogue (docs/ANDROID.md
   * §38), seulement s'il est livré (`ANDROID_MUSIC`).
   */
  plugins: boolean;
  /** « Ajouter iBox à Steam » (Steam Deck). */
  steamShortcut: boolean;
  /** Fichiers montrés dans l'explorateur du système (rapport de problème, dossiers ouverts). */
  fileManager: boolean;
  /** Clavier et souris supposés : touches rappelées dans la barre d'aide et l'aide-mémoire. */
  keyboard: boolean;
  /** Second écran tactile (AYN Thor) : écran du bas piloté par iBox, s'il est branché. */
  secondScreen: boolean;
  /**
   * Le système ouvre son propre clavier quand on touche un champ (Windows, Android). Faux en
   * Mode Jeu du Steam Deck : iBox ouvre alors son clavier virtuel au toucher (`PadKeyboard`).
   */
  systemTouchKeyboard: boolean;
  /**
   * Interface console (`src/console/`, docs/ANDROID-INTERFACE.md) à la place des écrans du bureau :
   * seulement l'aperçu de développement avec `?console=1`. Android garde les écrans du bureau, en
   * mise en page compacte (décision du 09/12/2026, docs/ANDROID.md §19.3).
   */
  consoleShell: boolean;
}

export type Capability = keyof Capabilities;

/** Émulateurs du jeu en ligne sur un appareil : ceux qui ouvrent un salon, ceux qui en rejoignent un. */
export interface OnlineEngines {
  host: readonly Engine[];
  join: readonly Engine[];
}

const ALL_ENGINES: readonly Engine[] = ["retroarch", "dolphin", "ppsspp", "flycast", "xemu", "azahar", "eden", "melonds"];

/**
 * Android (docs/ANDROID.md §40, docs/online-multiplayer/ANDROID.md) : PPSSPP ouvre et rejoint
 * (iBox tient le serveur ad hoc). RetroArch Android ne reçoit aucun argument de connexion
 * (§35.2) et Dolphin Android n'a pas de jeu en ligne. Même table que `netplay::android::support`.
 */
export const ANDROID_ONLINE: OnlineEngines = { host: ["retroarch", "ppsspp", "flycast", "azahar"], join: ["ppsspp", "azahar", "eden", "flycast"] };
const DESKTOP_ONLINE: OnlineEngines = { host: ALL_ENGINES, join: ALL_ENGINES };

/** Invité RetroArch par la découverte LAN (docs/ANDROID.md §40.7) : seulement quand le fichier témoin est posé. */
const ANDROID_RA_GUEST: OnlineEngines = { host: ANDROID_ONLINE.host, join: [...ANDROID_ONLINE.join, "retroarch"] };

/** Essais du jeu en ligne activés sur la console par fichier témoin (`netplay_android_experiments`). */
export const useNetplayExperiments = create<{ raGuest: boolean }>(() => ({ raGuest: false }));
let experimentsAsked = false;
function askExperiments() {
  if (experimentsAsked) return;
  experimentsAsked = true;
  void import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke<{ raGuest: boolean }>("netplay_android_experiments"))
    .then((e) => useNetplayExperiments.setState({ raGuest: e.raGuest === true }))
    .catch(() => undefined);
}

export const onlineEnginesOf = (p: PlatformInfo, raGuest = false): OnlineEngines => (p.android ? (raGuest ? ANDROID_RA_GUEST : ANDROID_ONLINE) : DESKTOP_ONLINE);
export const useOnlineEngines = (): OnlineEngines => {
  const android = usePlatform((p) => p.android);
  const raGuest = useNetplayExperiments((s) => s.raGuest);
  useEffect(() => {
    if (android) askExperiments();
  }, [android]);
  return android ? (raGuest ? ANDROID_RA_GUEST : ANDROID_ONLINE) : DESKTOP_ONLINE;
};

const ANDROID: Capabilities = {
  pcGames: false,
  uninstall: false,
  pcEmulators: false,
  platforms: true,
  smartConfig: true,
  desktopWindow: false,
  tray: false,
  autostart: false,
  autoUpdate: true,
  androidApps: true,
  consoleSettings: true,
  capture: false,
  ingameMenu: false,
  systemNotifications: true,
  localCaptures: true,
  globalShortcuts: false,
  remotePlayHost: false,
  remotePlay: true,
  netplay: true,
  myPc: true,
  pluginWindows: false,
  // vraie valeur dans `capabilitiesOf` : lue à l'appel, l'import circulaire avec musicAndroid.ts
  // (qui lit la plateforme) ne la voit jamais avant son initialisation
  plugins: false,
  steamShortcut: false,
  fileManager: false,
  keyboard: false,
  secondScreen: true,
  systemTouchKeyboard: true,
  consoleShell: false,
};

const cache = new WeakMap<PlatformInfo, Capabilities>();

/** Capacités d'une plateforme (même objet tant que la plateforme ne change pas). */
export function capabilitiesOf(p: PlatformInfo): Capabilities {
  let caps = cache.get(p);
  if (caps) return caps;
  const linux = p.os === "linux";
  caps = p.android
    ? { ...ANDROID, plugins: ANDROID_MUSIC }
    : {
        pcGames: true,
        uninstall: true,
        pcEmulators: true,
        smartConfig: true,
        platforms: true,
        desktopWindow: true,
        tray: !p.gameMode,
        autostart: !linux,
        autoUpdate: true,
        androidApps: false,
        consoleSettings: false,
        capture: !linux,
        ingameMenu: true,
        systemNotifications: false,
        localCaptures: true,
        globalShortcuts: !linux,
        remotePlayHost: !linux,
        remotePlay: true,
        netplay: true,
        myPc: true,
        pluginWindows: true,
        plugins: true,
        steamShortcut: linux,
        fileManager: true,
        keyboard: true,
        secondScreen: false,
        systemTouchKeyboard: !linux,
        consoleShell: !!p.console,
      };
  cache.set(p, caps);
  return caps;
}

/** Capacités de l'appareil, hors React. */
export const capabilities = (): Capabilities => capabilitiesOf(usePlatform.getState());

/** Capacités de l'appareil (composants). */
export const useCapabilities = (): Capabilities => usePlatform(capabilitiesOf);

/** Une capacité (composants). */
export const useCapability = (c: Capability): boolean => usePlatform((p) => capabilitiesOf(p)[c]);

/**
 * La plateforme existe-t-elle sur l'appareil ? (Android : pas de « PC », faute de jeux PC ;
 * ailleurs, pas de console « Android ».)
 */
export const platformOnDevice = (platformId: string, caps: Capabilities = capabilities()): boolean =>
  platformId === "pc" ? caps.pcGames : platformId === "android" ? caps.androidApps : true;
