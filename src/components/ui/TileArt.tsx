import type { CSSProperties } from "react";
import discordSymbol from "@/assets/brands/discord-symbol-white.svg";
import musicLogo from "@/assets/music/logo.png";
import { Icon } from "./Icon";
import type { ArtName } from "./iconArt";

/**
 * Visuels des cases d'applications de l'accueil (version Android surtout) : une case carrée en
 * bonbon iBox (coin à 22 %, trait prune, tranche dessous, comme les touches) et, au centre, une
 * icône du jeu commun (`iconArt.tsx`), le logo de Music in the Box ou l'icône réelle d'une
 * application. Discord : case aux couleurs de Discord, symbole officiel blanc posé tel quel
 * (sa charte interdit de le redessiner), copié sans retouche du kit de marque dans `assets/brands`.
 * Planche : `docs/design/icones-cases.html`.
 */
export type AppTileId =
  | "discord" | "browser" | "settings" | "quick" | "maker" | "music"
  | "gallery" | "files" | "video" | "pcStream" | "store" | "app";

type TileLook = { icon: ArtName } | { logo: "music" } | { brand: "discord" };

export const APP_TILES: Record<AppTileId, TileLook> = {
  discord: { brand: "discord" },
  browser: { icon: "globe" },
  settings: { icon: "gear" },
  quick: { icon: "tune" },
  maker: { icon: "fan" },
  music: { logo: "music" },
  gallery: { icon: "camera" },
  files: { icon: "folder" },
  video: { icon: "tv" },
  pcStream: { icon: "remote" },
  store: { icon: "store" },
  app: { icon: "apps" },
};

/** Bleu de Discord (charte de marque). */
const DISCORD = "#5865F2";

/**
 * `size` : côté de la case. `image` : icône réelle de l'application (case « app ») ; sans image,
 * la case montre l'icône du cadre.
 */
export function TileArt({ tile, size = 96, image, fill, className }: {
  tile: AppTileId; size?: number | string; image?: string;
  /** l'image est un logo choisi (catalogue d'illustrations) : elle remplit la case sous le trait du cadre */
  fill?: boolean; className?: string;
}) {
  const look = APP_TILES[tile];
  const brand = "brand" in look;
  const box: CSSProperties = {
    width: size,
    height: size,
    fontSize: size,
    borderRadius: "22%",
    display: "grid",
    placeItems: "center",
    position: "relative",
    overflow: "hidden",
    background: brand
      ? `linear-gradient(160deg, #7983F5, ${DISCORD} 55%, #4752C4)`
      : "linear-gradient(light-dark(#ffffff, #3a3034), light-dark(#fbf4f2, #2b2326))",
    boxShadow:
      "inset 0 0 0 max(2px, 0.03em) var(--key-line, #4a2e37), inset 0 0.05em 0 rgba(255, 255, 255, 0.35), 0 max(2px, 0.045em) 0 var(--key-line, #4a2e37)",
  };
  let inner;
  if (image && fill) {
    return (
      <div aria-hidden="true" className={className} style={{ ...box, boxShadow: "0 max(2px, 0.045em) 0 var(--key-line, #4a2e37)" }}>
        <img src={image} alt="" draggable={false} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        <span style={{ position: "absolute", inset: 0, borderRadius: "inherit", boxShadow: "inset 0 0 0 max(2px, 0.03em) var(--key-line, #4a2e37), inset 0 0.05em 0 rgba(255, 255, 255, 0.35)" }} />
      </div>
    );
  }
  if (brand) inner = <img src={discordSymbol} alt="" draggable={false} style={{ width: "60%", height: "60%", objectFit: "contain" }} />;
  else if (image) inner = <img src={image} alt="" draggable={false} style={{ width: "66%", height: "66%", objectFit: "contain", borderRadius: "22%" }} />;
  else if ("icon" in look) inner = <Icon name={look.icon} size="0.66em" />;
  // le cube du logo n'est pas centré dans son image (x de 3 à 117 sur 128) : décalé de 4 px sur 128
  else if ("logo" in look) inner = <img src={musicLogo} alt="" draggable={false} style={{ width: "78%", height: "78%", objectFit: "contain", transform: "translateX(3.125%)" }} />;
  return (
    <div aria-hidden="true" className={className} style={box}>
      {inner}
    </div>
  );
}
