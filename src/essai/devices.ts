/**
 * Version d'essai Android sur PC (docs/ANDROID.md §20) : appareils simulés et réglages de la
 * simulation, gardés dans le stockage local (partagé par les fenêtres de l'essai).
 */

export const ESSAI = import.meta.env.VITE_IBOX_ESSAI === "1";

export interface EssaiDevice {
  /** Identifiant de `simulatedPlatform` (services/device.ts). */
  id: string;
  name: string;
  /** Écran du haut, en pixels physiques. */
  top: { width: number; height: number };
  /** Écran du bas (deux écrans), en pixels physiques. */
  bottom?: { width: number; height: number };
}

export const DEVICES: EssaiDevice[] = [
  { id: "thor", name: "AYN Thor (deux écrans)", top: { width: 1920, height: 1080 }, bottom: { width: 1240, height: 1080 } },
  { id: "rp5", name: "Retroid Pocket 5", top: { width: 1920, height: 1080 } },
  { id: "rp4-pro", name: "Retroid Pocket 4 Pro", top: { width: 1334, height: 750 } },
  { id: "t618", name: "Anbernic RG405M (4:3)", top: { width: 640, height: 480 } },
  { id: "rp-mini", name: "Retroid Pocket Mini", top: { width: 1240, height: 1080 } },
  { id: "rg-cube", name: "Anbernic RG Cube (1:1)", top: { width: 720, height: 720 } },
  { id: "odin2", name: "AYN Odin 2", top: { width: 1920, height: 1080 } },
  { id: "phone", name: "Téléphone (20:9)", top: { width: 2400, height: 1080 } },
];

/**
 * Densité d'Android (pixels physiques par pixel de page). 2 : 1920 × 1080 donne une page de
 * 960 × 540 ; 2,625 : réglage d'usine courant des écrans 1080p de 6 pouces (731 × 411).
 */
export const DENSITIES = [
  { value: 2, label: "Normale (960 × 540 sur la Thor)" },
  { value: 2.625, label: "Android par défaut (731 × 411 sur la Thor)" },
];

export interface EssaiPrefs {
  device: string;
  density: number;
  /** 0 : ajusté à l'écran du PC. */
  zoom: number;
}

const KEY = "ibox.essai";

export function essaiPrefs(): EssaiPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<EssaiPrefs>;
    return { device: saved.device && DEVICES.some((d) => d.id === saved.device) ? saved.device : "thor", density: saved.density ?? 2, zoom: saved.zoom ?? 0 };
  } catch {
    return { device: "thor", density: 2, zoom: 0 };
  }
}

export function saveEssaiPrefs(p: EssaiPrefs) {
  localStorage.setItem(KEY, JSON.stringify(p));
}

export function essaiDevice(p: EssaiPrefs = essaiPrefs()): EssaiDevice {
  return DEVICES.find((d) => d.id === p.device) ?? DEVICES[0];
}

/** Taille des pages (pixels CSS) : écran du haut, et du bas s'il existe. Les petits écrans gardent une densité de 1. */
export function pageSizes(p: EssaiPrefs = essaiPrefs()) {
  const d = essaiDevice(p);
  const density = d.top.height <= 480 ? 1 : d.top.width < 1920 ? Math.min(p.density, 1.5) : p.density;
  const css = (s: { width: number; height: number }) => ({ width: Math.round(s.width / density), height: Math.round(s.height / density) });
  return { top: css(d.top), bottom: d.bottom ? css(d.bottom) : null };
}

/** Noms des fenêtres de l'essai. */
export const BOTTOM_LABEL = "essai-bas";
export const PANEL_LABEL = "essai-panneau";
