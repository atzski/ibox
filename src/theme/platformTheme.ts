import type { CSSProperties } from "react";
import type { Platform } from "@/domain/types";
import { alpha } from "@/art/paint";
import { compat, compatStyle } from "./cssCompat";

/** Variables CSS d'accent dérivées du thème d'une console. */
export function themeVars(platform?: Platform): CSSProperties {
  if (!platform) return {};
  const t = platform.theme;
  return compatStyle({
    "--accent": t.primary,
    // fonds teintés : pastel clair le jour, teinte profonde la nuit
    "--accent-soft": `light-dark(${t.soft}, color-mix(in oklab, ${t.primary} 20%, #2a2429))`,
    "--accent-deep": t.deep,
    "--accent-text": `light-dark(${t.deep}, color-mix(in oklab, ${t.primary} 75%, #ffffff))`,
    "--accent-glow": alpha(t.primary, 0.45),
    // touche principale aux couleurs de la console (le focus reste à la marque)
    "--accent-key": t.deep,
    "--accent-key-on": "#ffffff",
    "--accent-key-gradient": `linear-gradient(180deg, color-mix(in oklab, ${t.deep} 68%, #ffffff) 0%, ${t.deep} 60%, color-mix(in oklab, ${t.deep} 86%, #000000) 100%)`,
  } as CSSProperties);
}

/** Ressorts Motion selon la personnalité de mouvement de la console. */
export const SPRINGS = {
  bouncy: { type: "spring", stiffness: 420, damping: 22, mass: 0.9 },
  airy: { type: "spring", stiffness: 220, damping: 26, mass: 1 },
  snappy: { type: "spring", stiffness: 520, damping: 34, mass: 0.8 },
  calm: { type: "spring", stiffness: 260, damping: 32, mass: 1 },
  floaty: { type: "spring", stiffness: 180, damping: 18, mass: 1.1 },
} as const;

/** Fond « carte de console » : dégradé pastel le jour, teinte profonde la nuit. */
export function platformCardBackground(platform: Platform): string {
  const t = platform.theme;
  return compat(`linear-gradient(145deg, light-dark(${t.soft}, color-mix(in oklab, ${t.primary} 24%, #2a2429)) 0%, light-dark(${t.primary}, color-mix(in oklab, ${t.primary} 62%, #2a2429)) 135%)`);
}

/** Mélange une couleur avec la surface courante (blanc le jour, ardoise la nuit). */
export function onSurface(color: string, lightAmount: number, darkAmount = 0.18): string {
  return compat(`light-dark(color-mix(in oklab, ${color} ${Math.round((1 - lightAmount) * 100)}%, #ffffff), color-mix(in oklab, ${color} ${Math.round(darkAmount * 100)}%, #2a2429))`);
}
