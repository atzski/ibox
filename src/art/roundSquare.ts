import type { SyntheticEvent } from "react";

/** Rayon commun des images carrées à coins pleins choisies par l'utilisateur. */
export const ART_RADIUS = "10%";
/** Rayon de prudence quand on ne peut pas lire les coins (image d'un autre site) : plus petit que celui des icônes déjà arrondies. */
const SAFE_RADIUS = "4%";

/**
 * Image presque carrée (icône, jaquette carrée) : coins légèrement arrondis, partout pareil, de la
 * grille de recherche à la collection ou à l'accueil. Un logo, un fond ou une jaquette haute restent
 * tels quels. Une icône déjà arrondie (coins transparents, comme celles d'iiDB) n'est jamais
 * retouchée : un second arrondi mangeait son liseré dans les coins (vu sur la Switch 2, 10/12/2026).
 * À poser en `onLoad` d'un `<img>` dont la boîte suit l'image (`max-w-full max-h-full` ou largeur auto).
 */
export function roundSquare(e: SyntheticEvent<HTMLImageElement>) {
  const img = e.currentTarget;
  const { naturalWidth: w, naturalHeight: h } = img;
  if (!isSquarish(w, h)) { img.style.borderRadius = ""; return; }
  const corner = cornerAlpha(img);
  img.style.borderRadius = corner === null ? SAFE_RADIUS : corner < 250 ? "" : ART_RADIUS;
}

export const isSquarish = (w: number, h: number) => w > 0 && h > 0 && w / h >= 0.85 && w / h <= 1.18;

/** Opacité du pixel en haut à gauche (0 à 255), `null` si l'image ne se laisse pas lire. */
function cornerAlpha(img: HTMLImageElement): number | null {
  try {
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 4;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g) return null;
    // le coin, ramené à 4 × 4 : quelques pixels du bord suffisent
    const side = Math.max(1, Math.round(img.naturalWidth * 0.02));
    g.drawImage(img, 0, 0, side, side, 0, 0, 4, 4);
    return g.getImageData(0, 0, 1, 1).data[3];
  } catch {
    return null;
  }
}
