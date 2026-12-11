/**
 * Paramètres console (Android, docs/ANDROID.md §51) : état de l'appareil en direct pour l'onglet
 * Console des Paramètres, la bande d'état et la barre du haut. Source : `ConsoleState.kt` (plugin
 * `ibox-android`), commande `android_console_state` puis événement `console` à chaque changement
 * (Wi-Fi, Bluetooth, manettes, sorties audio, luminosité, veille, son, heure).
 *
 * Les changements du Wi-Fi et des casques Bluetooth s'entendent (famille « Verre aérien ») :
 * recherche du réseau, connecté, perdu ; casque connecté ou déconnecté. Les manettes ont déjà
 * leurs sons (`padOn`, `padOff`, `input/gamepad.ts`).
 *
 * Hors d'Android : `null`. Aperçu du navigateur (`?device=thor`) : une Thor simulée.
 */
import { create } from "zustand";
import type { WifiLevel } from "@/components/ui/WifiIcon";
import { isTauri } from "./native";
import { usePlatform } from "./platform";
import { sound } from "./sound";

export interface WifiState {
  /** Wi-Fi allumé. */
  enabled: boolean;
  /** Associé à un réseau (internet ou non). */
  connected: boolean;
  /** Connexion en cours (association, mot de passe, adresse). */
  connecting: boolean;
  /** Internet joignable (`NET_CAPABILITY_VALIDATED`). */
  internet: boolean;
  /** Signal de 0 à 4. */
  level: number;
  /** Bande : « 2.4 », « 5 » ou « 6 » (GHz). */
  band?: string;
  /** Nom du réseau, donné par Android seulement si iBox a accès à la position. */
  ssid?: string;
  /** Accès à la position accordé (sinon le nom reste masqué). */
  nameAllowed: boolean;
}

export interface BluetoothDeviceInfo {
  name: string;
  kind: "audio" | "pad" | "phone" | "computer" | "other";
  connected: boolean;
}

export interface BluetoothState {
  available: boolean;
  enabled: boolean;
  /** `BLUETOOTH_CONNECT` accordé (Android 12+) : liste des appareils appairés. */
  allowed: boolean;
  bonded: BluetoothDeviceInfo[];
  /** Casques et enceintes actifs (sorties audio du système). */
  audio: string[];
}

export interface ConsoleState {
  wifi: WifiState;
  airplane: boolean;
  bluetooth: BluetoothState;
  pads: { name: string; builtIn: boolean }[];
  volume: number;
  volumeMax: number;
  /** 0 à 255. */
  brightness: number;
  brightnessAuto: boolean;
  /** Veille de l'écran, en millisecondes. */
  screenTimeout: number;
  /** « Modifier les paramètres système » accordé (luminosité, veille). */
  canWrite: boolean;
  autoTime: boolean;
  timeZone: string;
  /** Ne pas déranger actif. */
  dnd: boolean;
  /** iBox est l'écran d'accueil de la console. */
  home: boolean;
  model: string;
  android: string;
  sdk: number;
}

export const useConsoleState = create<ConsoleState | null>(() => null);

/** Veilles proposées (ms) : celles des réglages d'Android. */
export const SCREEN_TIMEOUTS = [30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000] as const;

/** Veille proposée la plus proche de la valeur d'Android. */
export const nearestTimeout = (ms: number): number =>
  SCREEN_TIMEOUTS.reduce((best, t) => (Math.abs(t - ms) < Math.abs(best - ms) ? t : best), SCREEN_TIMEOUTS[0]);

/** « 30 s », « 2 min ». */
export const timeoutLabel = (ms: number): string => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);

/** Signal du Wi-Fi en un mot. */
export function signalLabel(level: number): string {
  if (level >= 4) return "Excellent signal";
  if (level === 3) return "Bon signal";
  if (level === 2) return "Signal moyen";
  return "Signal faible";
}

/** Niveau de l'icône Wi-Fi : `null` éteint, 0 à 4 sinon (0 : allumé sans réseau). */
export function wifiIconLevel(w: WifiState | undefined | null): WifiLevel | null {
  if (!w || !w.enabled) return null;
  if (!w.connected) return 0;
  return Math.max(1, Math.min(4, Math.round(w.level))) as WifiLevel;
}

/** Une ligne d'état du Wi-Fi : « Internet · Excellent signal · 5 GHz », « Connexion… ». */
export function wifiSummary(w: WifiState, airplane: boolean): string {
  if (!w.enabled) return airplane ? "Mode avion" : "Désactivé";
  if (w.connecting) return "Connexion…";
  if (!w.connected) return "Aucun réseau";
  const parts = [w.internet ? "Internet" : "Sans internet", signalLabel(w.level)];
  if (w.band) parts.push(`${w.band} GHz`);
  return parts.join(" · ");
}

/** Sons de la transition `prev` → `next` (sons de connexion coupés : aucun). Pure, testée. */
export function transitionCues(prev: ConsoleState | null, next: ConsoleState): ("netSearch" | "netOn" | "netOff" | "btOn" | "btOff")[] {
  if (!prev) return [];
  const cues: ("netSearch" | "netOn" | "netOff" | "btOn" | "btOff")[] = [];
  const a = prev.wifi, b = next.wifi;
  if (b.connecting && !a.connecting && !b.connected) cues.push("netSearch");
  else if (b.connected && b.internet && !(a.connected && a.internet)) cues.push("netOn");
  else if (a.connected && !b.connected && !b.connecting) cues.push("netOff");
  const before = new Set(prev.bluetooth.audio), after = new Set(next.bluetooth.audio);
  if ([...after].some((n) => !before.has(n))) cues.push("btOn");
  else if ([...before].some((n) => !after.has(n))) cues.push("btOff");
  return cues;
}

const SOUNDS_KEY = "ibox.console.sounds";

/** Sons de connexion (Wi-Fi, Bluetooth) : réglage local de la console, actifs par défaut. */
export function connectionSounds(): boolean {
  try {
    return localStorage.getItem(SOUNDS_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setConnectionSounds(on: boolean): void {
  try {
    localStorage.setItem(SOUNDS_KEY, on ? "on" : "off");
  } catch {
    // stockage indisponible : le réglage vaut le temps de la session
  }
}

function apply(next: ConsoleState): void {
  const prev = useConsoleState.getState();
  useConsoleState.setState(next, true);
  if (!connectionSounds() || document.visibilityState !== "visible") return;
  for (const cue of transitionCues(prev, next)) sound.play(cue);
}

/** Aperçu du navigateur : une Thor connectée, deux manettes et un casque. */
let preview: ConsoleState = {
  wifi: { enabled: true, connected: true, connecting: false, internet: true, level: 4, band: "5", ssid: "Maison", nameAllowed: true },
  airplane: false,
  bluetooth: {
    available: true,
    enabled: true,
    allowed: true,
    bonded: [
      { name: "Casque", kind: "audio", connected: true },
      { name: "DualSense Wireless Controller", kind: "pad", connected: false },
      { name: "Xbox Wireless Controller", kind: "pad", connected: true },
    ],
    audio: ["Casque"],
  },
  pads: [{ name: "AYN Thor Controller", builtIn: true }, { name: "Xbox Wireless Controller", builtIn: false }],
  volume: 9,
  volumeMax: 15,
  brightness: 170,
  brightnessAuto: false,
  screenTimeout: 120_000,
  canWrite: true,
  autoTime: true,
  timeZone: "Europe/Paris",
  dnd: false,
  home: false,
  model: "AYN Thor",
  android: "13",
  sdk: 33,
};

const inPreview = () => !isTauri() && !!usePlatform.getState().android;

/** Aperçu : change l'état simulé (réglages écrits par iBox, rôle d'accueil). */
export function patchPreview(patch: Partial<ConsoleState>): void {
  if (!inPreview()) return;
  preview = { ...preview, ...patch };
  apply(preview);
}

async function read(): Promise<void> {
  if (inPreview()) return apply(preview);
  const { invoke } = await import("@tauri-apps/api/core");
  const s = await invoke<ConsoleState>("android_console_state").catch(() => null);
  if (s && s.wifi) apply(s);
}

/** Relit l'état (retour d'un panneau d'Android, autorisation accordée). */
export const refreshConsoleState = (): Promise<void> => read();

/** Autorisation facultative : `location` (nom du Wi-Fi) ou `bluetooth` (appareils appairés). */
export async function askConsolePermission(kind: "location" | "bluetooth"): Promise<void> {
  if (inPreview()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  const s = await invoke<ConsoleState>("android_console_permission", { kind });
  if (s && s.wifi) apply(s);
}

/** Suit l'état de la console (Android seulement) ; renvoie la fonction d'arrêt. */
export function attachConsoleState(): () => void {
  if (!usePlatform.getState().android) return () => undefined;
  let stopped = false;
  let unlisten: (() => void) | undefined;
  const onVisible = () => { if (document.visibilityState === "visible") void read(); };
  document.addEventListener("visibilitychange", onVisible);
  void (async () => {
    await read();
    if (stopped || !isTauri()) return;
    const { addPluginListener } = await import("@tauri-apps/api/core");
    const listener = await addPluginListener<ConsoleState>("ibox-android", "console", (e) => { if (e && e.wifi) apply(e); }).catch(() => null);
    if (stopped) void listener?.unregister();
    else unlisten = () => void listener?.unregister();
  })();
  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", onVisible);
    unlisten?.();
  };
}

/**
 * Marque des réglages du fabricant, d'après le nom de l'appareil (« AYN Thor », « Retroid Pocket 5 »…).
 * Odin : l'application d'AYN s'y appelle « Odin Settings ». `null` : marque sans réglages connus.
 */
export function makerBrand(device: string | null | undefined): string | null {
  const n = (device ?? "").toLowerCase();
  if (n.includes("odin")) return "Odin";
  if (/\bayn\b|thor/.test(n)) return "AYN";
  if (n.includes("retroid")) return "Retroid";
  if (n.includes("anbernic") || /\brg ?\d/.test(n)) return "Anbernic";
  if (n.includes("ayaneo")) return "AYANEO";
  return null;
}

/**
 * Libellé des réglages du fabricant, ou `null` (entrée cachée). Appareil simulé (aperçu, version
 * d'essai) : la marque seule décide. Vraie console : le natif doit avoir trouvé l'application ; la
 * marque nomme l'entrée, sinon le nom de l'application.
 */
export function makerLabel(device: string | null | undefined, found: string | null, simulated: boolean): string | null {
  const brand = makerBrand(device);
  if (simulated) return brand ? `Réglages ${brand}` : null;
  if (!found) return null;
  return brand ? `Réglages ${brand}` : found;
}
