/**
 * Lumières des sticks (onglet Console › Écran et son, docs/ANDROID.md §51.7 ; recherche :
 * docs/design/parametres-console.md, « Lumières »). Seules les consoles AYN dont iBox peut écrire
 * les fichiers du pilote (`Lights.kt`) sont réglables ; ailleurs, l'onglet ouvre les réglages du
 * fabricant. iBox n'applique une couleur qu'après un choix de l'utilisateur : sinon la console
 * garde la sienne.
 */
import { create } from "zustand";
import { makerBrand, useConsoleState } from "./consoleState";
import { isTauri } from "./native";
import { usePlatform } from "./platform";

export interface LightsPrefs {
  /** Choix fait dans iBox : sans lui, iBox ne touche pas aux lumières. */
  touched: boolean;
  on: boolean;
  /** Couleur choisie (`#RRGGBB`) ; `theme` : la couleur d'accent du thème d'iBox. */
  color: string;
  /** 10 à 100 %. */
  intensity: number;
  /** Pendant une partie : la couleur du fabricant de la console du jeu. */
  follow: boolean;
}

export const DEFAULT_LIGHTS: LightsPrefs = { touched: false, on: true, color: "#3D8BFF", intensity: 70, follow: false };

/** Palette d'iBox (couleurs vives des icônes), puis blanc. */
export const LIGHT_COLORS: { hex: string; label: string }[] = [
  { hex: "#FF4D6D", label: "Rouge" },
  { hex: "#FF8A3D", label: "Orange" },
  { hex: "#FFC83D", label: "Jaune" },
  { hex: "#2DD08E", label: "Vert" },
  { hex: "#22C3C9", label: "Turquoise" },
  { hex: "#3D8BFF", label: "Bleu" },
  { hex: "#8B6CFF", label: "Violet" },
  { hex: "#FF6CC4", label: "Rose" },
  { hex: "#FFFFFF", label: "Blanc" },
];

/** Couleur d'un fabricant de consoles (« Suivre la console du jeu ») : rouge Nintendo, bleu PlayStation… */
const MAKER_COLORS: Record<string, string> = {
  Nintendo: "#E60012",
  Sony: "#0070D1",
  Microsoft: "#107C10",
  Sega: "#1E6BFF",
  Atari: "#FF4D1A",
};

export function gameLightColor(manufacturer: string | null | undefined, fallback: string): string {
  return (manufacturer && MAKER_COLORS[manufacturer]) ?? fallback;
}

/** `#RRGGBB` × intensité → canaux 0 à 255. */
export function lightRgb(hex: string, intensity: number): [number, number, number] {
  const n = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const v = n ? parseInt(n[1], 16) : 0xffffff;
  const k = Math.max(0, Math.min(100, intensity)) / 100;
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => Math.round(c * k)) as [number, number, number];
}

/** Couleur visée, ou `null` : éteint. */
export function lightTarget(p: LightsPrefs, gameColor: string | null): string | null {
  if (!p.on) return null;
  return p.follow && gameColor ? gameColor : p.color;
}

const KEY = "ibox.console.lights";

function loadPrefs(): LightsPrefs {
  try {
    return { ...DEFAULT_LIGHTS, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<LightsPrefs>) };
  } catch {
    return DEFAULT_LIGHTS;
  }
}

interface LightsState {
  /** `null` : pas encore sondé. */
  available: boolean | null;
  prefs: LightsPrefs;
  /** Couleur de la console du jeu en cours (« Suivre la console du jeu »). */
  gameColor: string | null;
}

export const useLights = create<LightsState>(() => ({ available: null, prefs: loadPrefs(), gameColor: null }));

/** Aperçu du navigateur et version d'essai : réglables sur les consoles AYN simulées. */
const simulated = (): boolean => !isTauri() || import.meta.env.VITE_IBOX_ESSAI === "1";

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export async function probeLights(): Promise<boolean> {
  if (!usePlatform.getState().android) return false;
  let available = false;
  if (simulated()) {
    const brand = makerBrand(usePlatform.getState().device?.name);
    available = brand === "AYN" || brand === "Odin";
  } else {
    available = await call<{ available: boolean }>("android_lights_probe").then((r) => !!r.available).catch(() => false);
  }
  useLights.setState({ available });
  return available;
}

/** Envoie la couleur voulue à la console (rien tant que l'utilisateur n'a rien choisi). */
export function applyLights(): void {
  const { available, prefs, gameColor } = useLights.getState();
  if (!available || !prefs.touched || !isTauri()) return;
  const target = lightTarget(prefs, gameColor);
  const [r, g, b] = target ? lightRgb(target, prefs.intensity) : [0, 0, 0];
  void call("android_lights_set", { r, g, b }).catch(() => undefined);
}

export function setLights(patch: Partial<LightsPrefs>): void {
  const prefs = { ...useLights.getState().prefs, ...patch, touched: true };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* stockage plein ou bloqué : le réglage vaut pour cette session */
  }
  useLights.setState({ prefs });
  applyLights();
}

/** La console du jeu en cours change (lanceur) : couleur suivie, ou retour au choix de l'utilisateur. */
export function setGameLight(color: string | null): void {
  if (useLights.getState().gameColor === color) return;
  useLights.setState({ gameColor: color });
  if (useLights.getState().prefs.follow) applyLights();
}

/** Au démarrage (Android) : sonde, puis réapplique le choix de l'utilisateur (la console l'oublie au redémarrage). */
export function attachLights(): () => void {
  if (!usePlatform.getState().android) return () => undefined;
  let stopped = false;
  void probeLights().then((ok) => { if (ok && !stopped) applyLights(); });
  // retour dans iBox : le réglage du fabricant a pu changer la couleur entre-temps
  const unsub = useConsoleState.subscribe((s, prev) => { if (s && !prev) applyLights(); });
  return () => {
    stopped = true;
    unsub();
  };
}
