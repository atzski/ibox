import type { CSSProperties, SVGProps } from "react";
import { Icon, type IconName } from "./Icon";

export type WifiLevel = 0 | 1 | 2 | 3 | 4;

/** Dessin selon le niveau de signal d'Android (0 à 4) ; null = Wi-Fi éteint ou non connecté. */
const BY_LEVEL: Record<WifiLevel, IconName> = { 0: "wifi0", 1: "wifi1", 2: "wifi2", 3: "wifi3", 4: "wifi" };

/** Encre du texte (`currentColor`), sans relief : pour la barre du haut, où le dégradé s'efface à petite taille. */
const INK = { "--ico-face": "currentColor", "--ico-fill": "currentColor", "--ico-depth": "transparent" } as CSSProperties;

/**
 * Icône Wi-Fi qui suit le signal : point seul au niveau 0, un arc de plus par niveau (arcs non atteints
 * pâles), plein aux niveaux 3 et 4 ; barrée quand le Wi-Fi est éteint (`null`). `ink` : couleur du texte.
 */
export function WifiIcon({ level, ink, style, ...rest }: { level: WifiLevel | null; ink?: boolean; size?: string | number } & Omit<SVGProps<SVGSVGElement>, "name">) {
  return <Icon name={level === null ? "wifiOff" : BY_LEVEL[level]} style={ink ? { ...INK, ...style } : style} {...rest} />;
}
