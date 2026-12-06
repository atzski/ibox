import type { CSSProperties, SVGProps } from "react";
import { artFamily, iconArt, type ArtName } from "./iconArt";

/**
 * Jeu d'icônes commun d'iBox, dans la DA de décembre 2026 (trait épais, dégradé, relief) : les dessins
 * sont dans `iconArt.tsx`. `filled` remplit l'intérieur de la couleur du trait (étoile des favoris,
 * cœur aimé), blanc sur un fond plein ; `strokeWidth` n'a plus d'effet.
 */
export type IconName = ArtName;

export function Icon({
  name,
  size = "1.25em",
  filled,
  strokeWidth: _w,
  className,
  style,
  ...rest
}: { name: IconName; size?: string | number; filled?: boolean } & SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" {...rest} style={filled ? ({ "--ico-fill": `var(--ico-face, url(#ibox-ico-${artFamily(name)}-f))`, ...style } as CSSProperties) : style} className={`ibox-ico ${className ?? ""}`}>
      {iconArt(name)}
    </svg>
  );
}
