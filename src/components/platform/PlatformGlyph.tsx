import type { GlyphId } from "@/domain/types";
import { F, paintArt, S, type Draw, type Family } from "@/components/ui/iconArt";

/**
 * Pictogrammes de consoles : formes abstraites et originales évoquant le format de chaque machine
 * (aucun logo officiel), dans la DA iBox (trait épais, intérieur blanc, dégradé et relief, phase 7).
 * Une couleur par forme ; sur une tuile de la couleur de la console (texte blanc), ils passent en blanc.
 */
const GLYPHS: Record<GlyphId, readonly [Family, Draw]> = {
  // écran d'ordinateur sur son pied
  computer: ["nav", (st, fi) => (
    <>
      <rect x="6" y="8" width="36" height="24" rx="5" style={S(st, 4.2, fi)} />
      <rect x="11.5" y="13.5" width="25" height="13" rx="2" style={S(st, 3)} />
      <path d="M24 32v5.5M16 40.5h16" style={S(st, 4.2)} />
    </>
  )],
  cube: ["violet", (st, fi) => (
    <>
      <path d="M24 6 39 14.5v19L24 42 9 33.5v-19z" style={S(st, 4.2, fi)} />
      <path d="M9 14.5 24 23l15-8.5M24 23v19" style={S(st, 3.4)} />
      <circle cx="31.5" cy="29" r="3" style={F(st)} />
    </>
  )],
  "slim-tower": ["green", (st, fi) => (
    <>
      <rect x="16.5" y="5" width="15" height="38" rx="4.5" style={S(st, 4.2, fi)} />
      <path d="M21 11h6" style={S(st, 3.4)} />
      <circle cx="24" cy="36" r="2.2" style={F(st)} />
    </>
  )],
  "dual-screen": ["pink", (st, fi) => (
    <>
      <rect x="9" y="5" width="30" height="17" rx="4" style={S(st, 4.2, fi)} />
      <rect x="9" y="26" width="30" height="17" rx="4" style={S(st, 4.2, fi)} />
      <rect x="15" y="9.5" width="18" height="8" rx="1.5" style={S(st, 3)} />
      <rect x="18" y="30.5" width="12" height="8" rx="1.5" style={S(st, 3)} />
    </>
  )],
  "dual-screen-3d": ["play", (st, fi) => (
    <>
      <rect x="7" y="5" width="34" height="17" rx="4" style={S(st, 4.2, fi)} />
      <rect x="10" y="26" width="28" height="17" rx="4" style={S(st, 4.2, fi)} />
      <rect x="13" y="9.5" width="22" height="8" rx="1.5" style={S(st, 3)} />
      <circle cx="16.5" cy="34.5" r="2.4" style={F(st)} />
      <path d="M26 33h6M26 37h4" style={S(st, 2.6)} />
    </>
  )],
  "cartridge-wide": ["gold", (st, fi) => (
    <>
      <path d="M8 13h32v23a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4z" style={S(st, 4.2, fi)} />
      <path d="M8 13l3-4.5h26L40 13" style={S(st, 4.2)} />
      <rect x="14" y="19" width="20" height="13" rx="2.5" style={S(st, 3)} />
    </>
  )],
  "handheld-portrait": ["green", (st, fi) => (
    <>
      <rect x="12" y="4" width="24" height="40" rx="5" style={S(st, 4.2, fi)} />
      <rect x="16.5" y="9" width="15" height="12" rx="2" style={S(st, 3)} />
      <path d="M18.5 29v6M15.5 32h6" style={S(st, 3)} />
      <circle cx="30.5" cy="30.5" r="2" style={F(st)} />
      <circle cx="27.5" cy="34.5" r="2" style={F(st)} />
    </>
  )],
  "handheld-wide": ["play", (st, fi) => (
    <>
      <rect x="4" y="13" width="40" height="22" rx="10" style={S(st, 4.2, fi)} />
      <rect x="15.5" y="17.5" width="17" height="13" rx="2" style={S(st, 3)} />
      <path d="M10 21v6M7 24h6" style={S(st, 3)} />
      <circle cx="38.5" cy="21.5" r="1.9" style={F(st)} />
      <circle cx="36.5" cy="27" r="1.9" style={F(st)} />
    </>
  )],
  // tablette et deux manettes pleines de part et d'autre
  hybrid: ["red", (st, fi) => (
    <>
      <path d="M13 11H9.5A4.5 4.5 0 0 0 5 15.5v17A4.5 4.5 0 0 0 9.5 37H13zM35 11h3.5a4.5 4.5 0 0 1 4.5 4.5v17a4.5 4.5 0 0 1-4.5 4.5H35z" style={S(st, 4, st)} />
      <rect x="13" y="11" width="22" height="26" rx="2.5" style={S(st, 4.2, fi)} />
      <rect x="17" y="15.5" width="14" height="17" rx="1.5" style={S(st, 2.6)} />
      <circle cx="9" cy="19" r="1.7" style={F(fi)} />
      <circle cx="39" cy="29" r="1.7" style={F(fi)} />
    </>
  )],
  "disc-square": ["blue", (st, fi) => (
    <>
      <rect x="6" y="8" width="36" height="32" rx="5" style={S(st, 4.2, fi)} />
      <circle cx="24" cy="24" r="10" style={S(st, 3.4)} />
      <circle cx="24" cy="24" r="2.8" style={F(st)} />
    </>
  )],
  "tower-stripes": ["blue", (st, fi) => (
    <>
      <rect x="14" y="4" width="20" height="40" rx="4" style={S(st, 4.2, fi)} />
      <path d="M14 13.5h20M14 22h20" style={S(st, 3.4)} />
      <circle cx="24" cy="34" r="2.4" style={F(st)} />
    </>
  )],
  "handheld-oval": ["nav", (st, fi) => (
    <>
      <path d="M13 13h22a9 11 0 0 1 0 22H13a9 11 0 0 1 0-22z" style={S(st, 4.2, fi)} />
      <rect x="15.5" y="17.5" width="17" height="13" rx="2" style={S(st, 3)} />
      <circle cx="8" cy="24" r="2" style={F(st)} />
      <circle cx="40" cy="24" r="2" style={F(st)} />
    </>
  )],
};

/** `strokeWidth` est gardé pour les appels existants mais n'a plus d'effet : chaque dessin fixe son trait. */
export function PlatformGlyph({ glyph, size = 48 }: { glyph: GlyphId; size?: number | string; strokeWidth?: number }) {
  const [fam, draw] = GLYPHS[glyph];
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" className="ibox-ico">
      {paintArt(fam, draw)}
    </svg>
  );
}
