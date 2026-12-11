import type { CSSProperties, ReactNode } from "react";

/**
 * Dessins des icônes communes passées dans la DA iBox (phases 2 à 8, décembre 2026) : trait épais arrondi,
 * intérieur blanc, dégradé prononcé et relief, comme `BrandIcon`. Grille de 48. Une couleur par famille
 * d'action. Choix retenu : couleur partout ; sur un fond plein (bouton principal, texte blanc),
 * les variables CSS `--ico-face`, `--ico-fill` et `--ico-depth` passent l'icône en blanc (global.css).
 * Planches : `docs/design/icones-onglets/phase2.html`, `phase3.html`.
 */
export type Family = "nav" | "red" | "green" | "blue" | "play" | "gold" | "violet" | "pink";

const FAMILIES: Record<Family, { face: readonly string[]; depth: readonly string[] }> = {
  nav: { face: ["#DCD8F5", "#A29CD6", "#6B64A3"], depth: ["#827CB4", "#4A4478"] },
  red: { face: ["#FF9F7A", "#F2484F", "#C21F45"], depth: ["#C9452F", "#8E1530"] },
  green: { face: ["#B6EE5A", "#2DD08E", "#0FA0A6"], depth: ["#5FAE2E", "#0B6F7A"] },
  blue: { face: ["#52F0E2", "#22AEF2", "#3B5BEF"], depth: ["#1B9FC0", "#2838B0"] },
  play: { face: ["#FFC63F", "#FF6B45", "#E8306E"], depth: ["#E0802A", "#B21F55"] },
  gold: { face: ["#FFE95C", "#FFB521", "#F5701E"], depth: ["#D99A16", "#BF4B17"] },
  violet: { face: ["#E0A6FF", "#9E6CFF", "#5A48EA"], depth: ["#9358DA", "#3A2CAE"] },
  pink: { face: ["#FFB3D0", "#FF5F8F", "#E2355B"], depth: ["#D64F88", "#AD1E43"] },
};

/** Couleurs d'une famille : dégradé de la face (trois teintes) et du relief (deux), en `var()` suivant la palette (pour du CSS, `style={{ stopColor }}`). */
export const familyColors = (fam: Family): { face: readonly string[]; depth: readonly string[] } => ({
  face: FAMILIES[fam].face.map((c, i) => `var(--ico-${fam}-f${i}, ${c})`),
  depth: FAMILIES[fam].depth.map((c, i) => `var(--ico-${fam}-d${i}, ${c})`),
});

/** manette : la même que l'onglet Consoles */
const PAD = "M14 15.5h20a9.5 9.5 0 0 1 9.1 12.3l-2 6.6a5 5 0 0 1-8.6 1.8L29.8 33H18.2l-2.7 3.2a5 5 0 0 1-8.6-1.8l-2-6.6A9.5 9.5 0 0 1 14 15.5z";
/** boîtier de jeu debout (faces du boîtier 3D) */
const CASE = { x: 12, y: 7, width: 24, height: 34, rx: 4.5 };
/** maison et engrenage : les mêmes que l'onglet Accueil et la touche Paramètres (BrandIcon) */
const HOUSE = "M12.6 21.6 24 12.2l11.4 9.4V36a4 4 0 0 1-4 4H16.6a4 4 0 0 1-4-4z";
const GEAR = "M20.95 11.77 L21.58 7.78 L26.42 7.78 L27.05 11.77 L30.49 13.20 L33.76 10.82 L37.18 14.24 L34.80 17.51 L36.23 20.95 L40.22 21.58 L40.22 26.42 L36.23 27.05 L34.80 30.49 L37.18 33.76 L33.76 37.18 L30.49 34.80 L27.05 36.23 L26.42 40.22 L21.58 40.22 L20.95 36.23 L17.51 34.80 L14.24 37.18 L10.82 33.76 L13.20 30.49 L11.77 27.05 L7.78 26.42 L7.78 21.58 L11.77 20.95 L13.20 17.51 L10.82 14.24 L14.24 10.82 L17.51 13.20Z";
const pad: Draw = (st, fi) => (
  <>
    <path d={PAD} style={S(st, 4.2, fi)} />
    <path d="M15 21.9v5.4M12.3 24.6h5.4" style={S(st, 2.6)} />
    <circle cx="31.4" cy="26.1" r="1.9" style={F(st)} />
    <circle cx="35" cy="22.7" r="1.9" style={F(st)} />
  </>
);
const house: Draw = (st, fi) => (
  <>
    <path d={HOUSE} style={S(st, 4.4, fi)} />
    <path d="M7.4 23.6 24 9.8l16.6 13.8" style={S(st, 4.4)} />
    <path d="M20.8 40v-5.8a3.2 3.2 0 0 1 6.4 0V40z" style={S(st, 2.2, st)} />
  </>
);

/** trait arrondi d'épaisseur `w` ; `fill` : intérieur (none par défaut) */
export const S = (st: string, w: number, fill = "none"): CSSProperties => ({
  stroke: st, strokeWidth: w, strokeLinecap: "round", strokeLinejoin: "round", fill,
});
export const F = (st: string): CSSProperties => ({ fill: st, stroke: "none" });

export type Draw = (st: string, fi: string) => ReactNode;

/** Wi-Fi : point et trois arcs concentriques (centre 24,36 ; rayons 8, 15,5 et 23 ; ouverture de 90°).
 *  `lv` : arcs atteints (0 à 3), les autres pâles ; `off` : tout pâle et barré. */
const WIFI_ARCS = [
  "M18.34 30.34A8 8 0 0 1 29.66 30.34",
  "M13.04 25.04A15.5 15.5 0 0 1 34.96 25.04",
  "M7.74 19.74A23 23 0 0 1 40.26 19.74",
];
const PALE = 0.22;
const wifi = (lv: number, off = false): Draw => (st) => (
  <>
    <circle cx="24" cy="36" r="3.4" style={{ ...F(st), opacity: off ? PALE : 1 }} />
    {WIFI_ARCS.map((d, i) => (
      <path key={i} d={d} style={{ ...S(st, 4.6), opacity: !off && i < lv ? 1 : PALE }} />
    ))}
    {off && <path d="M10 9.5 38.5 40" style={S(st, 4.6)} />}
  </>
);
/** batterie couchée : corps, plot à droite ; `inner` dessine le contenu (niveau ou éclair) */
const battery = (inner: Draw): Draw => (st, fi) => (
  <>
    <rect x="5" y="14" width="33" height="20" rx="6" style={S(st, 4.2, fi)} />
    <rect x="40" y="19.5" width="3.8" height="9" rx="1.9" style={F(st)} />
    {inner(st, fi)}
  </>
);

const ART = {
  back: ["nav", (st) => (
    <>
      <path d="M18.5 12.5 10 21l8.5 8.5" style={S(st, 4.8)} />
      <path d="M10.8 21H28.5a9.5 9.5 0 0 1 0 19H21" style={S(st, 4.8)} />
    </>
  )],
  chevronLeft: ["nav", (st) => <path d="M28.5 10.5 15 24l13.5 13.5" style={S(st, 5.2)} />],
  chevronRight: ["nav", (st) => <path d="M19.5 10.5 33 24 19.5 37.5" style={S(st, 5.2)} />],
  chevronUp: ["nav", (st) => <path d="M10.5 30.5 24 17l13.5 13.5" style={S(st, 5.2)} />],
  x: ["red", (st) => <path d="M14 14l20 20M34 14 14 34" style={S(st, 5.4)} />],
  check: ["green", (st) => <path d="M10.5 25.5l8.5 8.5L37.5 15" style={S(st, 5.4)} />],
  plus: ["green", (st) => <path d="M24 11v26M11 24h26" style={S(st, 5.4)} />],
  minus: ["green", (st) => <path d="M11 24h26" style={S(st, 5.4)} />],
  search: ["blue", (st, fi) => (
    <>
      <circle cx="21" cy="21" r="11" style={S(st, 4.4, fi)} />
      <path d="M29.6 29.6 38 38" style={S(st, 6)} />
      <path d="M15.6 19.2a6 6 0 0 1 3.8-3.8" style={S(st, 2.6)} />
    </>
  )],
  play: ["play", (st, fi) => <path d="M17 10.5v27L38 24z" style={S(st, 4.4, fi)} />],
  reset: ["blue", (st) => (
    <>
      <path d="M9 24a15 15 0 1 0 4.4-10.6" style={S(st, 4.6)} />
      <path d="M9.5 8.5v8h8" style={S(st, 4.6)} />
    </>
  )],
  trash: ["red", (st, fi) => (
    <>
      <path d="M13.5 14l1.8 21.6a3.6 3.6 0 0 0 3.6 3.4h10.2a3.6 3.6 0 0 0 3.6-3.4L34.5 14z" style={S(st, 4.2, fi)} />
      <path d="M9.5 14h29M19 14v-2.6a2.6 2.6 0 0 1 2.6-2.6h4.8a2.6 2.6 0 0 1 2.6 2.6V14" style={S(st, 4.2)} />
      <path d="M21 21v11M27 21v11" style={S(st, 3)} />
    </>
  )],
  copy: ["blue", (st, fi) => (
    <>
      <rect x="19" y="8.5" width="19.5" height="19.5" rx="5" style={S(st, 4.2, fi)} />
      <rect x="9.5" y="19" width="19.5" height="20.5" rx="5" style={S(st, 4.2, fi)} />
    </>
  )],
  download: ["green", (st) => (
    <>
      <path d="M24 8.5v20M15.5 20.5 24 29l8.5-8.5" style={S(st, 4.8)} />
      <path d="M9.5 31v3a5 5 0 0 0 5 5h19a5 5 0 0 0 5-5v-3" style={S(st, 4.8)} />
    </>
  )],
  // même crayon que la touche de personnalisation de l'accueil
  edit: ["violet", (st, fi) => (
    <g transform="rotate(-45 24 24)">
      <path d="M12 18.5h22.5v11H12l-7-4.1a1.6 1.6 0 0 1 0-2.8z" style={S(st, 4, fi)} />
      <path d="M34.5 18.5h4.5a4.5 4.5 0 0 1 4.5 4.5v2a4.5 4.5 0 0 1-4.5 4.5h-4.5z" style={S(st, 4, st)} />
      <path d="M12 18.5v11" style={S(st, 4)} />
      <path d="M8.3 21.9 5 23.4a.7.7 0 0 0 0 1.2l3.3 1.5z" style={S(st, 1, st)} />
    </g>
  )],
  sortAlpha: ["nav", (st) => (
    <>
      <path d="M7.5 37 15 12l7.5 25M10.2 29h9.6" style={S(st, 4.4)} />
      <path d="M27 12h12.5L27 37h12.5" style={S(st, 4.4)} />
    </>
  )],
  grip: ["nav", (st) => (
    <>
      {[13, 24, 35].map((y) => (
        <g key={y}>
          <circle cx="18" cy={y} r="3.4" style={F(st)} />
          <circle cx="30" cy={y} r="3.4" style={F(st)} />
        </g>
      ))}
    </>
  )],
  lock: ["gold", (st, fi) => (
    <>
      <path d="M16.5 21v-4.5a7.5 7.5 0 0 1 15 0V21" style={S(st, 4.4)} />
      <rect x="11" y="21" width="26" height="19" rx="5.5" style={S(st, 4.2, fi)} />
      <circle cx="24" cy="29" r="2.6" style={F(st)} />
      <path d="M24 30v4" style={S(st, 3)} />
    </>
  )],
  key: ["gold", (st, fi) => (
    <>
      <path d="M23.5 24H39.5M33.5 24v6M39.5 24v4.5" style={S(st, 4.4)} />
      <circle cx="15.5" cy="24" r="8" style={S(st, 4.2, fi)} />
      <circle cx="14" cy="24" r="2.4" style={F(st)} />
    </>
  )],
  alert: ["gold", (st, fi) => (
    <>
      <path d="M24 8.5 40.5 37.5h-33z" style={S(st, 4.4, fi)} />
      <path d="M24 18.5v8.5" style={S(st, 4.4)} />
      <circle cx="24" cy="32.4" r="2.5" style={F(st)} />
    </>
  )],

  // phase 3 : bibliothèque et jeux
  gamepad: ["blue", pad],
  disc: ["blue", (st, fi) => (
    <>
      <circle cx="24" cy="24" r="16" style={S(st, 4.2, fi)} />
      <circle cx="24" cy="24" r="4.4" style={S(st, 3.6)} />
      <path d="M24 13.4a10.6 10.6 0 0 1 10.6 10.6" style={S(st, 3)} />
    </>
  )],
  grid: ["nav", (st, fi) => (
    <>
      {[[8, 8], [27, 8], [8, 27], [27, 27]].map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="13" height="13" rx="4" style={S(st, 4, fi)} />
      ))}
    </>
  )],
  shelf: ["nav", (st, fi) => (
    <>
      <rect x="8" y="9" width="7.5" height="26" rx="2.2" style={S(st, 3.8, fi)} />
      <rect x="19" y="9" width="7.5" height="26" rx="2.2" style={S(st, 3.8, fi)} />
      <rect x="29.5" y="12" width="9.5" height="23" rx="2.4" transform="rotate(-9 34 23.5)" style={S(st, 3.8, fi)} />
      <path d="M5 40.5h38" style={S(st, 4.4)} />
    </>
  )],
  front: ["pink", (st, fi) => (
    <>
      <rect {...CASE} style={S(st, 4.2, fi)} />
      <circle cx="24" cy="19.5" r="4.6" style={F(st)} />
      <path d="M18.5 32h11" style={S(st, 3.4)} />
    </>
  )],
  backFace: ["pink", (st, fi) => (
    <>
      <rect {...CASE} style={S(st, 4.2, fi)} />
      <path d="M18.5 16h11M18.5 22.5h11M18.5 29h6.5" style={S(st, 3.4)} />
    </>
  )],
  spine: ["pink", (st, fi) => (
    <>
      <rect x="17.5" y="7" width="13" height="34" rx="3.2" style={S(st, 4.2, fi)} />
      <path d="M24 14v14" style={S(st, 3.4)} />
    </>
  )],
  open: ["pink", (st, fi) => (
    <>
      <path d="M24 13C19 10 13 9.6 7 11v26c6-1.4 12-1 17 2 5-3 11-3.4 17-2V11c-6-1.4-12-1-17 2z" style={S(st, 4.2, fi)} />
      <path d="M24 13v25.5" style={S(st, 3.6)} />
    </>
  )],
  close: ["pink", (st, fi) => (
    <>
      <rect x="10" y="7" width="28" height="34" rx="5" style={S(st, 4.2, fi)} />
      <path d="M16.5 7v34" style={S(st, 3.8)} />
    </>
  )],
  flip: ["pink", (st, fi) => (
    <>
      <path d="M24 6.5v35" style={{ ...S(st, 3), strokeDasharray: "2.5 6" }} />
      <path d="M17 15 7.5 33H17z" style={S(st, 4, fi)} />
      <path d="M31 15l9.5 18H31z" style={S(st, 4, st)} />
    </>
  )],
  turnLeft: ["pink", (st) => (
    <>
      <path d="M10 26a14 14 0 1 0 4.8-10.6" style={S(st, 4.6)} />
      <path d="M10 8v8.5h8.5" style={S(st, 4.6)} />
      <circle cx="24" cy="26" r="2.8" style={F(st)} />
    </>
  )],
  turnRight: ["pink", (st) => (
    <>
      <path d="M38 26a14 14 0 1 1-4.8-10.6" style={S(st, 4.6)} />
      <path d="M38 8v8.5h-8.5" style={S(st, 4.6)} />
      <circle cx="24" cy="26" r="2.8" style={F(st)} />
    </>
  )],
  manual: ["play", (st, fi) => (
    <>
      <path d="M12 39V9.5A3.5 3.5 0 0 1 15.5 6H37v30H15.5a3.5 3.5 0 0 0-3.5 3.5 3.5 3.5 0 0 0 3.5 3.5H37v-7" style={S(st, 4.2, fi)} />
      <path d="M19.5 14h10M19.5 20.5h10" style={S(st, 3.4)} />
    </>
  )],
  star: ["gold", (st, fi) => (
    <path d="M24 6.5l5.4 10.9 12 1.75-8.7 8.5 2.05 12L24 34l-10.75 5.65 2.05-12-8.7-8.5 12-1.75z" style={S(st, 4.2, fi)} />
  )],
  sparkle: ["gold", (st, fi) => (
    <>
      <path d="M21 6c1.2 9.2 4.8 12.8 14 14-9.2 1.2-12.8 4.8-14 14-1.2-9.2-4.8-12.8-14-14 9.2-1.2 12.8-4.8 14-14z" style={S(st, 4, fi)} />
      <path d="M36.5 30c.4 3 1.6 4.2 4.6 4.6-3 .4-4.2 1.6-4.6 4.6-.4-3-1.6-4.2-4.6-4.6 3-.4 4.2-1.6 4.6-4.6z" style={S(st, 2, st)} />
    </>
  )],
  clock: ["blue", (st, fi) => (
    <>
      <circle cx="24" cy="24" r="16" style={S(st, 4.2, fi)} />
      <path d="M24 15v9.5l6 3.8" style={S(st, 4)} />
    </>
  )],
  history: ["blue", (st) => (
    <>
      <path d="M9 24a15 15 0 1 0 4.4-10.6" style={S(st, 4.4)} />
      <path d="M9.5 8.5v7.5H17" style={S(st, 4.4)} />
      <path d="M24 16.5v8l5 3.6" style={S(st, 4)} />
    </>
  )],
  dice: ["play", (st, fi) => (
    <>
      <rect x="8" y="8" width="32" height="32" rx="8" style={S(st, 4.2, fi)} />
      {[[16.5, 16.5], [31.5, 16.5], [24, 24], [16.5, 31.5], [31.5, 31.5]].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="2.9" style={F(st)} />
      ))}
    </>
  )],
  folder: ["gold", (st, fi) => (
    <>
      <path d="M6.5 15a4 4 0 0 1 4-4h8.2l4 4h14.8a4 4 0 0 1 4 4v15.5a4 4 0 0 1-4 4h-27a4 4 0 0 1-4-4z" style={S(st, 4.2, fi)} />
      <path d="M6.5 21h35" style={S(st, 3.4)} />
    </>
  )],
  image: ["green", (st, fi) => (
    <>
      <rect x="8" y="8" width="32" height="32" rx="7" style={S(st, 4.2, fi)} />
      <circle cx="18.5" cy="18.5" r="3.4" style={F(st)} />
      <path d="M10 34.5l9.5-9.5 7.5 7.5 4-4 7.5 7.5" style={S(st, 4)} />
    </>
  )],
  database: ["nav", (st, fi) => (
    <>
      <path d="M10 12v24c0 2.8 6.3 5 14 5s14-2.2 14-5V12" style={S(st, 4.2, fi)} />
      <path d="M10 24c0 2.8 6.3 5 14 5s14-2.2 14-5" style={S(st, 3.6)} />
      <ellipse cx="24" cy="12" rx="14" ry="5" style={S(st, 4.2, fi)} />
    </>
  )],

  // phase 4 : joueurs et communauté (communauté et trophée : les dessins des onglets de l'accueil)
  user: ["green", (st, fi) => (
    <>
      <circle cx="24" cy="17" r="8" style={S(st, 4.2, fi)} />
      <path d="M9.5 40.5c1.6-8 7.4-12.5 14.5-12.5s12.9 4.5 14.5 12.5z" style={S(st, 4.2, fi)} />
    </>
  )],
  chat: ["green", (st, fi) => (
    <>
      <path d="M12 9h24a5 5 0 0 1 5 5v14a5 5 0 0 1-5 5H21.5L13 40v-7h-1a5 5 0 0 1-5-5V14a5 5 0 0 1 5-5z" style={S(st, 4.2, fi)} />
      {[17, 24, 31].map((x) => <circle key={x} cx={x} cy="21" r="2.4" style={F(st)} />)}
    </>
  )],
  community: ["green", (st, fi) => (
    <>
      <g transform="rotate(10 31 16)">
        <rect x="21.6" y="6.8" width="18.8" height="18" rx="6.6" style={S(st, 4.2, fi)} />
        <circle cx="27.7" cy="15.6" r="1.4" style={F(st)} />
        <circle cx="32.1" cy="15.6" r="1.4" style={F(st)} />
        <path d="M28.6 18.6q1.3 1.2 2.6 0" style={S(st, 2.1)} />
      </g>
      <circle cx="18" cy="29.4" r="11.4" style={S(st, 4.2, fi)} />
      <circle cx="17.7" cy="27.6" r="1.7" style={F(st)} />
      <circle cx="23.3" cy="27.6" r="1.7" style={F(st)} />
      <path d="M18.9 31.1q1.6 1.5 3.2 0" style={S(st, 2.5)} />
    </>
  )],
  smile: ["gold", (st, fi) => (
    <>
      <circle cx="24" cy="24" r="16" style={S(st, 4.2, fi)} />
      <circle cx="18.5" cy="21" r="2.4" style={F(st)} />
      <circle cx="29.5" cy="21" r="2.4" style={F(st)} />
      <path d="M19.5 28.5q4.5 4.4 9 0" style={S(st, 3.6)} />
    </>
  )],
  globe: ["blue", (st, fi) => (
    <>
      <circle cx="24" cy="24" r="16" style={S(st, 4.2, fi)} />
      <path d="M8.5 24h31M24 8.5c5 5.2 5 25.8 0 31M24 8.5c-5 5.2-5 25.8 0 31" style={S(st, 3.2)} />
    </>
  )],
  trophy: ["gold", (st, fi) => (
    <>
      <path d="M15 9h18v9.5a9 9 0 0 1-18 0z" style={S(st, 4.2, fi)} />
      <path d="M15 12.6h-3a3 3 0 0 0-3 3v.6a6 6 0 0 0 6 6h.6M33 12.6h3a3 3 0 0 1 3 3v.6a6 6 0 0 1-6 6h-.6M24 27.6v5.2" style={S(st, 4.2)} />
      <rect x="16" y="33" width="16" height="6.4" rx="2.6" style={S(st, 4.2, fi)} />
      <path d="M24 12.4l1.4 2.8 3.1.45-2.25 2.2.53 3.1L24 19.5l-2.78 1.46.53-3.1-2.25-2.2 3.1-.45z" style={S(st, 1.2, st)} />
    </>
  )],
  // tasse fumante (Soutenir iBox)
  cup: ["pink", (st, fi) => (
    <>
      <path d="M9 20h22v7a11 11 0 0 1-22 0z" style={S(st, 4.2, fi)} />
      <path d="M31 22.5h2.5a4.8 4.8 0 0 1 0 9.6H30" style={S(st, 4)} />
      <path d="M16.5 14c-1.8-2 1.8-3.8 0-6M23.5 14c-1.8-2 1.8-3.8 0-6" style={S(st, 3.2)} />
      <path d="M8 42h24" style={S(st, 4.2)} />
    </>
  )],
  // phase 5 : système et réglages (engrenage, éteindre, maison et manette : les dessins de la barre du haut et des onglets)
  gear: ["nav", (st, fi) => (
    <>
      <path d={GEAR} style={S(st, 4, fi)} />
      <circle cx="24" cy="24" r="4.6" style={S(st, 3.6)} />
    </>
  )],
  tune: ["nav", (st, fi) => (
    <>
      <path d="M8.5 15h17M38 15h1.5M8.5 33h2M23 33h16.5" style={S(st, 4.4)} />
      <circle cx="31.5" cy="15" r="5" style={S(st, 4.2, fi)} />
      <circle cx="16.5" cy="33" r="5" style={S(st, 4.2, fi)} />
    </>
  )],
  chip: ["blue", (st, fi) => (
    <>
      <path d="M19 7.5V13M29 7.5V13M19 35v5.5M29 35v5.5M7.5 19H13M7.5 29H13M35 19h5.5M35 29h5.5" style={S(st, 3.8)} />
      <rect x="13" y="13" width="22" height="22" rx="5" style={S(st, 4.2, fi)} />
      <rect x="20" y="20" width="8" height="8" rx="2" style={F(st)} />
    </>
  )],
  sound: ["pink", (st, fi) => (
    <>
      <path d="M8.5 18.5h6.5l9.5-8v27l-9.5-8H8.5z" style={S(st, 4.2, fi)} />
      <path d="M31 18a8.5 8.5 0 0 1 0 12M36.5 12.5a16 16 0 0 1 0 23" style={S(st, 4.2)} />
    </>
  )],
  motion: ["violet", (st) => <path d="M7 24c5.5-12 11-12 17 0s11.5 12 17 0" style={S(st, 4.8)} />],
  power: ["red", (st) => (
    <>
      <path d="M15.6 14.8a13 13 0 1 0 16.8 0" style={S(st, 4.6)} />
      <path d="M24 7.6v14.2" style={S(st, 4.6)} />
    </>
  )],
  home: ["play", house],
  homeTab: ["play", house],
  consoles: ["blue", pad],
  // phase 6 : outils de dessin (iBox Community)
  marker: ["pink", (st, fi) => (
    <g transform="rotate(-45 24 24)">
      <path d="M14 17h19v14H14z" style={S(st, 4, fi)} />
      <path d="M33 17h4.5a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4H33z" style={S(st, 4, st)} />
      <path d="M14 20 7.4 22.2a1.9 1.9 0 0 0 0 3.6L14 28z" style={S(st, 3, st)} />
    </g>
  )],
  eraser: ["blue", (st, fi) => (
    <>
      <g transform="rotate(-45 24 22)">
        <rect x="8" y="14" width="32" height="16" rx="4.5" style={S(st, 4.2, fi)} />
        <path d="M12.5 14H20v16h-7.5A4.5 4.5 0 0 1 8 25.5v-7a4.5 4.5 0 0 1 4.5-4.5z" style={S(st, 4.2, st)} />
      </g>
      <path d="M26 41.5h15" style={S(st, 4.2)} />
    </>
  )],
  redo: ["blue", (st) => (
    <>
      <path d="M39 24a15 15 0 1 1-4.4-10.6" style={S(st, 4.6)} />
      <path d="M38.5 8.5v8h-8" style={S(st, 4.6)} />
    </>
  )],
  // phase 8 : dessins qui étaient faits à part dans les écrans
  eye: ["blue", (st, fi) => (
    <>
      <path d="M5 24s7-11.5 19-11.5S43 24 43 24s-7 11.5-19 11.5S5 24 5 24z" style={S(st, 4.2, fi)} />
      <circle cx="24" cy="24" r="6" style={F(st)} />
    </>
  )],
  eyeOff: ["blue", (st, fi) => (
    <>
      <path d="M5 24s7-11.5 19-11.5S43 24 43 24s-7 11.5-19 11.5S5 24 5 24z" style={S(st, 4.2, fi)} />
      <circle cx="24" cy="24" r="6" style={F(st)} />
      <path d="M9 9l30 30" style={S(st, 4.6)} />
    </>
  )],
  // deux amis côte à côte (pastille des amis)
  friends: ["green", (st, fi) => (
    <>
      <circle cx="31.5" cy="15.5" r="6" style={S(st, 3.8, fi)} />
      <path d="M24.5 37c.8-7.5 4.2-11 9-11s8.4 3.5 9 11z" style={S(st, 3.8, fi)} />
      <circle cx="17.5" cy="18" r="7" style={S(st, 4.2, fi)} />
      <path d="M5 41c1-8.6 5.6-12.8 12.5-12.8S29 32.4 30 41z" style={S(st, 4.2, fi)} />
    </>
  )],
  pause: ["play", (st, fi) => (
    <>
      <rect x="12" y="10" width="8.5" height="28" rx="3" style={S(st, 4.2, fi)} />
      <rect x="27.5" y="10" width="8.5" height="28" rx="3" style={S(st, 4.2, fi)} />
    </>
  )],
  next: ["play", (st, fi) => (
    <>
      <path d="M11 11.5v25L29.5 24z" style={S(st, 4.2, fi)} />
      <path d="M36 11.5v25" style={S(st, 4.6)} />
    </>
  )],
  prev: ["play", (st, fi) => (
    <>
      <path d="M37 11.5v25L18.5 24z" style={S(st, 4.2, fi)} />
      <path d="M12 11.5v25" style={S(st, 4.6)} />
    </>
  )],
  note: ["pink", (st, fi) => (
    <>
      <path d="M18.5 35V11l20-4v24" style={S(st, 4.2)} />
      <path d="M18.5 17.5l20-4" style={S(st, 4.2)} />
      <circle cx="12.5" cy="35.5" r="6" style={S(st, 4, fi)} />
      <circle cx="32.5" cy="31.5" r="6" style={S(st, 4, fi)} />
    </>
  )],
  // Music in the Box
  expand: ["nav", (st) => <path d="M28 20l10-10M29 9.5h9.5V19M20 28 10 38M9.5 29v9.5H19" style={S(st, 4.6)} />],
  shrink: ["nav", (st) => <path d="M38 10 28 20M28.5 11v8.5H37M10 38l10-10M19.5 37v-8.5H11" style={S(st, 4.6)} />],
  playlists: ["pink", (st, fi) => (
    <>
      <rect x="6" y="6" width="14" height="14" rx="4" style={S(st, 4, fi)} />
      <rect x="27" y="6" width="14" height="14" rx="4" style={S(st, 4, fi)} />
      <rect x="6" y="27" width="14" height="14" rx="4" style={S(st, 4, fi)} />
      <path d="M34 39V27.5l7-2" style={S(st, 3.6)} />
      <circle cx="30.5" cy="39.5" r="3.8" style={F(st)} />
    </>
  )],
  queue: ["play", (st, fi) => (
    <>
      <path d="M7 12h26M7 22h26M7 32h12" style={S(st, 4.4)} />
      <path d="M27 27.5v13l11-6.5z" style={S(st, 3.8, fi)} />
    </>
  )],
  mic: ["violet", (st, fi) => (
    <>
      <rect x="17" y="5" width="14" height="23" rx="7" style={S(st, 4.2, fi)} />
      <path d="M10 22a14 14 0 0 0 28 0M24 36v5.5M17 42.5h14" style={S(st, 4.2)} />
    </>
  )],
  playlistAdd: ["green", (st) => (
    <>
      <path d="M7 12h25M7 21h25M7 30h13" style={S(st, 4.4)} />
      <path d="M35 26v15M27.5 33.5h15" style={S(st, 4.8)} />
    </>
  )],
  shuffle: ["blue", (st) => <path d="M31 8h9v9M8 40 40 8M40 31v9h-9M29 29l11 11M8 8l9.5 9.5" style={S(st, 4.4)} />],
  repeat: ["blue", (st) => <path d="M33 5l6 6-6 6M8 23v-3a9 9 0 0 1 9-9h22M15 43l-6-6 6-6M40 25v3a9 9 0 0 1-9 9H9" style={S(st, 4.4)} />],
  heart: ["pink", (st, fi) => <path d="M24 40S7 30 7 18.5a9 9 0 0 1 17-4.2 9 9 0 0 1 17 4.2C41 30 24 40 24 40z" style={S(st, 4.2, fi)} />],
  heartFull: ["pink", (st, fi) => (
    <>
      <path d="M24 40S7 30 7 18.5a9 9 0 0 1 17-4.2 9 9 0 0 1 17 4.2C41 30 24 40 24 40z" style={S(st, 4.2, st)} />
      <path d="M13 17.5a4.5 4.5 0 0 1 4-3.5" style={S(fi, 3)} />
    </>
  )],
  autoplay: ["play", (st) => (
    <>
      <path d="M8 24a16 16 0 0 1 28.6-9.8" style={S(st, 4.4)} />
      <path d="M38.5 6v9h-9" style={S(st, 4.4)} />
      <path d="M40 24a16 16 0 0 1-28.6 9.8" style={{ ...S(st, 4.4), opacity: 0.4 }} />
      <path d="M20 18.5v11l9-5.5z" style={S(st, 3, st)} />
    </>
  )],
  fade: ["violet", (st) => (
    <>
      <path d="M6 12c14 0 22 24 36 24" style={{ ...S(st, 4.4), opacity: 0.4 }} />
      <path d="M6 36c14 0 22-24 36-24" style={S(st, 4.6)} />
    </>
  )],
  radio: ["pink", (st) => (
    <>
      <circle cx="24" cy="24" r="4.4" style={F(st)} />
      <path d="M15.5 32.5a12 12 0 0 1 0-17M32.5 15.5a12 12 0 0 1 0 17M9.5 38.5a20.5 20.5 0 0 1 0-29M38.5 9.5a20.5 20.5 0 0 1 0 29" style={S(st, 4)} />
    </>
  )],
  arrowDown: ["blue", (st) => <path d="M24 8.5v30M12 27l12 12 12-12" style={S(st, 4.8)} />],
  video: ["red", (st, fi) => (
    <>
      <rect x="5" y="10" width="38" height="28" rx="8" style={S(st, 4.2, fi)} />
      <path d="M20 18v12l10-6z" style={S(st, 3, st)} />
    </>
  )],
  // Communauté : réactions, émojis à insérer, pluie du partage
  flame: ["play", (st, fi) => (
    <>
      <path d="M24 5c1.5 7.5 13 11 13 23a13 13 0 0 1-26 0c0-6.5 3.5-10 6-13 .5 4 2 6.5 4.5 7.5C20 15 22.5 10 24 5z" style={S(st, 4.2, fi)} />
      <path d="M24 39a5.6 5.6 0 0 1-5.6-5.6c0-3.4 3-5.6 5.6-9.2 2.6 3.6 5.6 5.8 5.6 9.2A5.6 5.6 0 0 1 24 39z" style={S(st, 2, st)} />
    </>
  )],
  laugh: ["gold", (st, fi) => (
    <>
      <circle cx="24" cy="24" r="16" style={S(st, 4.2, fi)} />
      <path d="M15.5 21q3-4 6 0M26.5 21q3-4 6 0" style={S(st, 3.4)} />
      <path d="M16.5 26.5h15a7.5 7.5 0 0 1-15 0z" style={S(st, 3, st)} />
    </>
  )],
  wow: ["gold", (st, fi) => (
    <>
      <circle cx="24" cy="24" r="16" style={S(st, 4.2, fi)} />
      <path d="M15.5 15.5q3-1.8 6 0M26.5 15.5q3-1.8 6 0" style={S(st, 2.8)} />
      <circle cx="18.5" cy="21" r="2.4" style={F(st)} />
      <circle cx="29.5" cy="21" r="2.4" style={F(st)} />
      <ellipse cx="24" cy="30.5" rx="3.6" ry="4.4" style={S(st, 3, st)} />
    </>
  )],
  // main levée (« Bravo »), petits traits d'éclat
  clap: ["gold", (st, fi) => (
    <>
      <path d="M11 30V17.5a3.5 3.5 0 0 1 7 0V24V12.5a3.5 3.5 0 0 1 7 0V23V14.5a3.5 3.5 0 0 1 7 0V24V19.5a3.5 3.5 0 0 1 7 0V31a11 11 0 0 1-11 11h-3a12 12 0 0 1-10-5.3L5.6 30a3.2 3.2 0 0 1 5-3.9L11 27z" style={S(st, 4, fi)} />
      <path d="M41.5 7.5 39.5 11M45 14h-3.6" style={S(st, 3)} />
    </>
  )],
  // Notifications (phase 3) : un dessin par sujet
  // mise à jour d'iBox : flèche qui monte dans un rond
  update: ["blue", (st, fi) => (
    <>
      <circle cx="24" cy="24" r="17" style={S(st, 4.2, fi)} />
      <path d="M24 33V16M16.5 23 24 15.5l7.5 7.5" style={S(st, 4.4)} />
    </>
  )],
  // collection actualisée : deux flèches qui tournent
  sync: ["green", (st) => (
    <>
      <path d="M36.5 19.5A13.5 13.5 0 0 0 12.4 15.6M11.5 28.5a13.5 13.5 0 0 0 24.1 3.9" style={S(st, 4.6)} />
      <path d="M37 11.5v8.2h-8.2M11 36.5v-8.2h8.2" style={S(st, 4.6)} />
    </>
  )],
  // Remote Play et Depuis mon PC : écran qui diffuse
  remote: ["violet", (st, fi) => (
    <>
      <rect x="4.5" y="15" width="30" height="21" rx="4.5" style={S(st, 4.2, fi)} />
      <path d="M19.5 36v4.5M13 41.5h13" style={S(st, 4.2)} />
      <path d="M16.5 21.5v8l7-4z" style={S(st, 2.6, st)} />
      <path d="M38 13.5a5 5 0 0 0-5-5M43.5 13.5a10.5 10.5 0 0 0-10.5-10.5" style={S(st, 3.6)} />
    </>
  )],
  // sauvegardes synchronisées : nuage et flèche
  cloud: ["blue", (st, fi) => (
    <>
      <path d="M14 37a8.5 8.5 0 0 1-1.2-16.9A11.5 11.5 0 0 1 35 17.6 9.7 9.7 0 0 1 35 37z" style={S(st, 4.2, fi)} />
      <path d="M24 32v-10M19 26.5l5-5 5 5" style={S(st, 3.8)} />
    </>
  )],
  // boutique PC : sac
  store: ["gold", (st, fi) => (
    <>
      <path d="M9 17h30l-2.2 20.6a4.5 4.5 0 0 1-4.5 4H15.7a4.5 4.5 0 0 1-4.5-4z" style={S(st, 4.2, fi)} />
      <path d="M17 21v-5.5a7 7 0 0 1 14 0V21" style={S(st, 4)} />
    </>
  )],
  // cotillon : cône et confettis
  party: ["violet", (st, fi) => (
    <>
      <path d="M8 41 17 17l14 14z" style={S(st, 4.2, fi)} />
      <path d="M12.5 29.5 20 36.5" style={S(st, 2.8)} />
      <path d="M24 15c1-3.5 4-5 7-4M33 6.5v4M37 17.5h4M38 10l2.5-2.5" style={S(st, 3.2)} />
      <circle cx="28" cy="22" r="2.2" style={F(st)} />
      <circle cx="40" cy="26" r="2.2" style={F(st)} />
    </>
  )],
  // iBox Community (planche docs/design/communaute) : un moment partagé, un accueil partagé, l'essayer,
  // le mur et « Ça bouge »
  camera: ["play", (st, fi) => (
    <>
      <path d="M17.5 14.5l2.6-4.4h7.8l2.6 4.4H35a5 5 0 0 1 5 5V34a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5V19.5a5 5 0 0 1 5-5z" style={S(st, 4.2, fi)} />
      <circle cx="24" cy="26.6" r="6.4" style={S(st, 3.8)} />
      <circle cx="34" cy="20.4" r="1.7" style={F(st)} />
    </>
  )],
  homes: ["blue", (st, fi) => (
    <>
      <path d="M10 22 24 10l14 12v15a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4z" style={S(st, 4.2, fi)} />
      <path d="M6 24.5 24 9l18 15.5" style={S(st, 4.2)} />
      <rect x="17" y="24" width="7" height="6" rx="1.6" style={F(st)} />
      <rect x="26" y="24" width="5" height="6" rx="1.6" style={F(st)} />
      <rect x="17" y="32" width="14" height="4.2" rx="1.6" style={F(st)} />
    </>
  )],
  tryHome: ["green", (st, fi) => (
    <>
      <path d={HOUSE} style={S(st, 4.2, fi)} />
      <path d="M7.4 23.6 24 9.8l16.6 13.8" style={S(st, 4.2)} />
      <path d="M24 20.5v11M19.2 26.8 24 31.6l4.8-4.8" style={S(st, 3.4)} />
    </>
  )],
  wall: ["play", (st, fi) => (
    <>
      <g transform="rotate(-7 24 26)">
        <rect x="9" y="10" width="30" height="31" rx="4" style={S(st, 4, fi)} />
        <rect x="14" y="15" width="20" height="15" rx="2" style={S(st, 3)} />
        <path d="M15 29l5.5-5.5 4 4 3-3 5.5 4.5" style={S(st, 2.6)} />
      </g>
      <circle cx="24" cy="8.5" r="4.4" style={S(st, 3.4, st)} />
    </>
  )],
  megaphone: ["pink", (st, fi) => (
    <>
      <path d="M9 20v8a3 3 0 0 0 3 3h4l13 8V9L16 17h-4a3 3 0 0 0-3 3z" style={S(st, 4, fi)} />
      <path d="M16 31l2.5 8M35 18.5a7 7 0 0 1 0 11" style={S(st, 3.8)} />
    </>
  )],
  // Cases de l'accueil Android (planche docs/design/icones-cases.html)
  // Réglages du fabricant (AYN, Retroid, Anbernic) : ventilateur dans un boîtier de puce, pattes sur les côtés
  fan: ["blue", (st, fi) => (
    <>
      <path d="M3.5 17h4.5M3.5 24h4.5M3.5 31h4.5M40 17h4.5M40 24h4.5M40 31h4.5" style={S(st, 3.6)} />
      <rect x="8" y="8" width="32" height="32" rx="8" style={S(st, 4.2, fi)} />
      {[0, 90, 180, 270].map((a) => (
        <path key={a} transform={`rotate(${a} 24 24)`} d="M24 20.6C22.6 16.4 24.6 13 28.6 12.4c2.4 2.6 1.6 6.4-2 9.2z" style={S(st, 1.4, st)} />
      ))}
      <circle cx="24" cy="24" r="2.4" style={F(st)} />
    </>
  )],
  // YouTube et vidéo : téléviseur à antennes, bouton lecture
  tv: ["red", (st, fi) => (
    <>
      <path d="M17 5.5l7 7.5 7-7.5M14 38.5v3.5M34 38.5v3.5" style={S(st, 3.8)} />
      <rect x="5.5" y="13" width="37" height="25.5" rx="7" style={S(st, 4.2, fi)} />
      <path d="M20.5 20.5v10.5l9-5.25z" style={S(st, 3, st)} />
    </>
  )],
  // n'importe quelle application : une icône d'application dans le cadre iBox
  apps: ["nav", (st, fi) => (
    <>
      <rect x="6" y="6" width="36" height="36" rx="11" style={S(st, 4.2, fi)} />
      <rect x="15" y="15" width="18" height="18" rx="5.5" style={S(st, 3, st)} />
      <path d="M19.2 22.4a3.6 3.6 0 0 1 3.2-3.2" style={S(fi, 2.6)} />
    </>
  )],
  // Paramètres console (Android) : planche docs/design/icones-console.html
  // Wi-Fi : `wifi` plein ; `wifi0` à `wifi3` = nombre d'arcs atteints (wifi3 a le même dessin que wifi) ;
  // `wifiOff` éteint. Choix selon le niveau : composant `WifiIcon`.
  wifi: ["blue", wifi(3)],
  wifi0: ["blue", wifi(0)],
  wifi1: ["blue", wifi(1)],
  wifi2: ["blue", wifi(2)],
  wifi3: ["blue", wifi(3)],
  wifiOff: ["blue", wifi(0, true)],
  bluetooth: ["blue", (st) => <path d="M14 16.5 33.5 32 24 40.5v-33l9.5 8.5L14 31.5" style={S(st, 4.4)} />],
  battery: ["green", battery((st) => <rect x="10" y="19" width="17" height="10" rx="2.5" style={F(st)} />)],
  batteryCharge: ["green", battery((st) => <path d="M22 17.5 15.5 25h6L20 30.5l8-8h-6z" style={S(st, 2.4, st)} />)],
  batteryLow: ["red", battery((st) => <rect x="10" y="19" width="5" height="10" rx="2.5" style={F(st)} />)],
  // luminosité : soleil à huit rayons
  brightness: ["gold", (st, fi) => (
    <>
      <circle cx="24" cy="24" r="7.5" style={S(st, 4.2, fi)} />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
        <path key={a} transform={`rotate(${a} 24 24)`} d="M24 7v3.6" style={S(st, 4.2)} />
      ))}
    </>
  )],
  airplane: ["blue", (st, fi) => (
    <path d="M24 5.5c1.9 0 3 2 3 4.5v8.5l13.5 7.5v4.2L27 26.5v8l4 3v3.5l-7-2-7 2v-3.5l4-3v-8L7.5 30.2V26L21 18.5V10c0-2.5 1.1-4.5 3-4.5z" style={S(st, 3.8, fi)} />
  )],
  headphones: ["violet", (st, fi) => (
    <>
      <path d="M9 30v-5a15 15 0 0 1 30 0v5" style={S(st, 4.4)} />
      <rect x="7" y="27" width="9" height="13.5" rx="4.5" style={S(st, 4, fi)} />
      <rect x="32" y="27" width="9" height="13.5" rx="4.5" style={S(st, 4, fi)} />
    </>
  )],
  // ne pas déranger : croissant de lune
  moon: ["violet", (st, fi) => <path d="M30.5 7.5A17 17 0 1 0 40.5 31 13.5 13.5 0 0 1 30.5 7.5z" style={S(st, 4.2, fi)} />],
  // onglet Console : console portable vue de face (écran, croix, deux boutons)
  handheld: ["play", (st, fi) => (
    <>
      <rect x="4" y="11.5" width="40" height="25" rx="9" style={S(st, 4.2, fi)} />
      <rect x="15.5" y="16.5" width="17" height="15" rx="3" style={S(st, 3, st)} />
      <path d="M19.2 22.2a3 3 0 0 1 2.6-2.4" style={S(fi, 2.2)} />
      <path d="M10 21.4v5.2M7.4 24h5.2" style={S(st, 2.6)} />
      <circle cx="39.4" cy="22" r="1.9" style={F(st)} />
      <circle cx="36.4" cy="26" r="1.9" style={F(st)} />
    </>
  )],
} satisfies Record<string, readonly [Family, Draw]>;

export type ArtName = keyof typeof ART;

const DEFS_ID = "ibox-ico-defs";
/** Dégradés partagés, posés une fois par document (chaque fenêtre a le sien). */
export function ensureDefs() {
  if (typeof document === "undefined" || document.getElementById(DEFS_ID)) return;
  // chaque teinte passe par une variable (`--ico-<famille>-f0`…) : une palette recolore toutes les icônes
  // sans les redessiner (Neutral, `theme/appThemes.ts`) ; sans palette, la couleur d'origine
  const grad = (id: string, v: string, stops: readonly string[]) =>
    `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="10" y1="6" x2="38" y2="44">${stops
      .map((c, i) => `<stop offset="${i / (stops.length - 1)}" style="stop-color:var(--ico-${v}${i}, ${c})"/>`)
      .join("")}</linearGradient>`;
  const host = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  host.id = DEFS_ID;
  host.setAttribute("aria-hidden", "true");
  host.setAttribute("width", "0");
  host.setAttribute("height", "0");
  host.style.position = "absolute";
  host.innerHTML = `<defs>${Object.entries(FAMILIES)
    .map(([k, f]) => grad(`ibox-ico-${k}-f`, `${k}-f`, f.face) + grad(`ibox-ico-${k}-d`, `${k}-d`, f.depth))
    .join("")}${grad("ibox-ico-fill", "fill-", ["#FFFFFF", "#FFFFFF"])}</defs>`;
  document.body.appendChild(host);
}

/** Peint un dessin de la DA : relief décalé, puis face en dégradé de la famille (blanche sur fond plein). */
export function paintArt(fam: Family, draw: Draw): ReactNode {
  ensureDefs();
  const depth = `var(--ico-depth, url(#ibox-ico-${fam}-d))`;
  return (
    <>
      <g transform="translate(1 2)">{draw(depth, depth)}</g>
      {draw(`var(--ico-face, url(#ibox-ico-${fam}-f))`, "var(--ico-fill, url(#ibox-ico-fill))")}
    </>
  );
}

/** Famille de couleur d'une icône (dégradé `#ibox-ico-<famille>-f`). */
export function artFamily(name: ArtName): Family {
  return (ART[name] as readonly [Family, Draw])[0];
}

/** Contenu de l'icône (relief puis face) ; le `<svg>` qui l'entoure est posé par `Icon`. */
export function iconArt(name: ArtName): ReactNode {
  const [fam, draw] = ART[name] as readonly [Family, Draw];
  return paintArt(fam, draw);
}
