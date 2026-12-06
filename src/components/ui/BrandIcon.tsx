import { useId, type ReactNode } from "react";

/**
 * Icônes de la DA iBox (décembre 2026) : trait épais d'une seule couleur façon iiSU, intérieur blanc,
 * dégradé prononcé en diagonale (la teinte glisse du haut gauche au bas droit) et épaisseur plus
 * foncée en relief, décalée vers le bas à droite. Grille de 48. Maquette et pistes écartées :
 * `docs/design/icones-onglets/index.html`.
 *
 * `tone` : `color` (dégradé), `white` (sur la pastille corail de l'onglet choisi).
 */
export type BrandIconName = "home" | "consoles" | "community" | "achievements" | "edit" | "bell" | "bellRing" | "settings" | "minimize" | "power";

type Stops = readonly (readonly [number, string])[];

// barre du haut : cloche en rose, Paramètres et Réduire en lavande (la paire « système »), Éteindre en rouge corail
const BELL_FACE: Stops = [[0, "#FFB3D0"], [0.5, "#FF5F8F"], [1, "#E2355B"]];
const BELL_DEPTH: Stops = [[0, "#D64F88"], [1, "#AD1E43"]];
const SYSTEM_FACE: Stops = [[0, "#DCD8F5"], [0.5, "#A29CD6"], [1, "#6B64A3"]];
const SYSTEM_DEPTH: Stops = [[0, "#827CB4"], [1, "#4A4478"]];

const PALETTE: Record<BrandIconName, { face: Stops; depth: Stops }> = {
  home: { face: [[0, "#FFC63F"], [0.5, "#FF6B45"], [1, "#E8306E"]], depth: [[0, "#E0802A"], [1, "#B21F55"]] },
  consoles: { face: [[0, "#52F0E2"], [0.5, "#22AEF2"], [1, "#3B5BEF"]], depth: [[0, "#1B9FC0"], [1, "#2838B0"]] },
  community: { face: [[0, "#B6EE5A"], [0.5, "#2DD08E"], [1, "#0FA0A6"]], depth: [[0, "#5FAE2E"], [1, "#0B6F7A"]] },
  achievements: { face: [[0, "#FFE95C"], [0.5, "#FFB521"], [1, "#F5701E"]], depth: [[0, "#D99A16"], [1, "#BF4B17"]] },
  edit: { face: [[0, "#E0A6FF"], [0.5, "#9E6CFF"], [1, "#5A48EA"]], depth: [[0, "#9358DA"], [1, "#3A2CAE"]] },
  bell: { face: BELL_FACE, depth: BELL_DEPTH },
  bellRing: { face: BELL_FACE, depth: BELL_DEPTH },
  settings: { face: SYSTEM_FACE, depth: SYSTEM_DEPTH },
  minimize: { face: SYSTEM_FACE, depth: SYSTEM_DEPTH },
  power: { face: [[0, "#FF9F7A"], [0.5, "#F2484F"], [1, "#C21F45"]], depth: [[0, "#C9452F"], [1, "#8E1530"]] },
};

const HOUSE = "M12.6 21.6 24 12.2l11.4 9.4V36a4 4 0 0 1-4 4H16.6a4 4 0 0 1-4-4z";
const BELL = "M24 8.6c-6.4 0-10.6 4.8-10.6 11v6.2l-3.3 5.3c-.6 1 .1 2.3 1.3 2.3h25.2c1.2 0 1.9-1.3 1.3-2.3l-3.3-5.3v-6.2c0-6.2-4.2-11-10.6-11z";
/** engrenage à 8 dents d'une seule silhouette (dents de 12,6 à 16,4 de rayon) */
const GEAR = "M20.95 11.77 L21.58 7.78 L26.42 7.78 L27.05 11.77 L30.49 13.20 L33.76 10.82 L37.18 14.24 L34.80 17.51 L36.23 20.95 L40.22 21.58 L40.22 26.42 L36.23 27.05 L34.80 30.49 L37.18 33.76 L33.76 37.18 L30.49 34.80 L27.05 36.23 L26.42 40.22 L21.58 40.22 L20.95 36.23 L17.51 34.80 L14.24 37.18 L10.82 33.76 L13.20 30.49 L11.77 27.05 L7.78 26.42 L7.78 21.58 L11.77 20.95 L13.20 17.51 L10.82 14.24 L14.24 10.82 L17.51 13.20Z";
const PAD = "M14 15.5h20a9.5 9.5 0 0 1 9.1 12.3l-2 6.6a5 5 0 0 1-8.6 1.8L29.8 33H18.2l-2.7 3.2a5 5 0 0 1-8.6-1.8l-2-6.6A9.5 9.5 0 0 1 14 15.5z";

/** Dessin d'une icône : `st` couleur du trait et des détails, `fi` intérieur. */
function shape(name: BrandIconName, st: string, fi: string): ReactNode {
  const line = { stroke: st, strokeLinejoin: "round", strokeLinecap: "round" } as const;
  switch (name) {
    case "home":
      return (
        <g {...line} strokeWidth={4.4}>
          <path d={HOUSE} fill={fi} />
          <path d="M7.4 23.6 24 9.8l16.6 13.8" fill="none" />
          <path d="M20.8 40v-5.8a3.2 3.2 0 0 1 6.4 0V40z" fill={st} strokeWidth={2.2} />
        </g>
      );
    case "consoles":
      // croix fine dans la poignée gauche, deux petits boutons en diagonale à droite
      return (
        <g {...line} strokeWidth={4.2}>
          <path d={PAD} fill={fi} />
          <path d="M15 21.9v5.4M12.3 24.6h5.4" fill="none" strokeWidth={2.5} />
          <circle cx="31.4" cy="26.1" r="1.75" fill={st} stroke="none" />
          <circle cx="35" cy="22.7" r="1.75" fill={st} stroke="none" />
        </g>
      );
    case "community":
      // deux copains, l'un rond, l'autre carré, qui se tournent l'un vers l'autre
      return (
        <g {...line} strokeWidth={4.2}>
          <g transform="rotate(10 31 16)">
            <rect x="21.6" y="6.8" width="18.8" height="18" rx="6.6" fill={fi} />
            <circle cx="27.7" cy="15.6" r="1.4" fill={st} stroke="none" />
            <circle cx="32.1" cy="15.6" r="1.4" fill={st} stroke="none" />
            <path d="M28.6 18.6q1.3 1.2 2.6 0" fill="none" strokeWidth={2.1} />
          </g>
          <circle cx="18" cy="29.4" r="11.4" fill={fi} />
          <circle cx="17.7" cy="27.6" r="1.7" fill={st} stroke="none" />
          <circle cx="23.3" cy="27.6" r="1.7" fill={st} stroke="none" />
          <path d="M18.9 31.1q1.6 1.5 3.2 0" fill="none" strokeWidth={2.5} />
        </g>
      );
    case "achievements":
      // trophée : coupe ronde, anses, socle, une étoile pleine dans la coupe
      return (
        <g {...line} strokeWidth={4.2}>
          <path d="M15 9h18v9.5a9 9 0 0 1-18 0z" fill={fi} />
          <path d="M15 12.6h-3a3 3 0 0 0-3 3v.6a6 6 0 0 0 6 6h.6M33 12.6h3a3 3 0 0 1 3 3v.6a6 6 0 0 1-6 6h-.6M24 27.6v5.2" fill="none" />
          <rect x="16" y="33" width="16" height="6.4" rx="2.6" fill={fi} />
          <path d="M24 12.4l1.4 2.8 3.1.45-2.25 2.2.53 3.1L24 19.5l-2.78 1.46.53-3.1-2.25-2.2 3.1-.45z" fill={st} strokeWidth={1.2} />
        </g>
      );
    case "bell":
    case "bellRing": {
      const body = (
        <>
          <path d="M24 5.6v3" fill="none" />
          <path d={BELL} fill={fi} />
          <path d="M20 37.6h8a4 4 0 0 1-8 0z" fill={st} strokeWidth={2.2} />
        </>
      );
      if (name === "bell") return <g {...line} strokeWidth={4.2}>{body}</g>;
      // notification : la cloche se balance de droite à gauche (accrochée en haut), les traits de son restent
      return (
        <g {...line} strokeWidth={4.2}>
          <g className="ibox-bell-swing" style={{ transformOrigin: "24px 6px" }}>{body}</g>
          <path d="M40.6 13.6a10 10 0 0 1 2.2 6.4M6 16.8a10 10 0 0 1 2.6-5.6" fill="none" strokeWidth={3} />
        </g>
      );
    }
    case "settings":
      return (
        <g {...line} strokeWidth={4}>
          <path d={GEAR} fill={fi} />
          <circle cx="24" cy="24" r="4.6" fill="none" strokeWidth={3.6} />
        </g>
      );
    case "minimize":
      return <path d="M13 25h22" stroke={st} strokeWidth={5} strokeLinecap="round" fill="none" />;
    case "power":
      return (
        <g {...line} strokeWidth={4.6} fill="none">
          <path d="M15.6 14.8a13 13 0 1 0 16.8 0" />
          <path d="M24 7.6v14.2" />
        </g>
      );
    case "edit":
      // crayon en diagonale, gomme et mine pleines
      return (
        <g {...line} strokeWidth={4}>
          <g transform="rotate(-45 24 24)">
            <path d="M12 18.5h22.5v11H12l-7-4.1a1.6 1.6 0 0 1 0-2.8z" fill={fi} />
            <path d="M34.5 18.5h4.5a4.5 4.5 0 0 1 4.5 4.5v2a4.5 4.5 0 0 1-4.5 4.5h-4.5z" fill={st} />
            <path d="M12 18.5v11" fill="none" />
            <path d="M8.3 21.9 5 23.4a.7.7 0 0 0 0 1.2l3.3 1.5z" fill={st} strokeWidth={1} />
          </g>
        </g>
      );
  }
}

const gradient = (id: string, stops: Stops) => (
  <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="10" y1="6" x2="38" y2="44">
    {stops.map(([at, color]) => <stop key={at} offset={at} stopColor={color} />)}
  </linearGradient>
);

export function BrandIcon({ name, size = "1em", tone = "color", className }: {
  name: BrandIconName;
  size?: string | number;
  tone?: "color" | "white";
  className?: string;
}) {
  // identifiants de dégradés propres à chaque icône (plusieurs icônes par page)
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const white = tone === "white";
  const pal = PALETTE[name];
  const face = white ? "#FFFFFF" : `url(#${id}f)`;
  const depth = white ? "rgba(120,20,40,0.35)" : `url(#${id}d)`;
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden className={className}>
      {!white && <defs>{gradient(`${id}f`, pal.face)}{gradient(`${id}d`, pal.depth)}</defs>}
      <g transform="translate(1 2)">{shape(name, depth, depth)}</g>
      {shape(name, face, white ? "rgba(255,255,255,0.18)" : "#FFFFFF")}
    </svg>
  );
}
