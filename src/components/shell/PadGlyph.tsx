import type React from "react";
import { confirmButton, type ConfirmSide, type PadFamily } from "@/input/gamepad";

/**
 * Boutons de manette dessinés comme sur la manette elle-même : lettres colorées
 * Xbox, symboles PlayStation, lettres Nintendo, croix directionnelle dont les
 * branches utiles s'allument. Sert à la barre d'aide, au menu rapide et aux
 * Paramètres › Manette.
 */
export type PadKey =
  | "confirm" | "back" | "south" | "east" | "west" | "north"
  | "lb" | "rb" | "lt" | "rt"
  | "dpad" | "dpadV" | "dpadH"
  | "ls" | "rs" | "rsH" | "l3" | "r3"
  | "start" | "select" | "guide";

type Face = "south" | "east" | "west" | "north";

const FACES: Record<PadFamily, Record<Face, { label: string; color: string }>> = {
  xbox: {
    south: { label: "A", color: "#6BCB2E" },
    east: { label: "B", color: "#F0504A" },
    west: { label: "X", color: "#3BA2FF" },
    north: { label: "Y", color: "#F7C631" },
  },
  playstation: {
    south: { label: "✕", color: "#8FB0FF" },
    east: { label: "○", color: "#FF7A80" },
    west: { label: "□", color: "#F29AD8" },
    north: { label: "△", color: "#4FD8BE" },
  },
  nintendo: {
    south: { label: "B", color: "#FFFFFF" },
    east: { label: "A", color: "#FFFFFF" },
    west: { label: "Y", color: "#FFFFFF" },
    north: { label: "X", color: "#FFFFFF" },
  },
  deck: {
    south: { label: "A", color: "#FFFFFF" },
    east: { label: "B", color: "#FFFFFF" },
    west: { label: "X", color: "#FFFFFF" },
    north: { label: "Y", color: "#FFFFFF" },
  },
  // manette intégrée d'une console Android : lettres imprimées (A valide), sans couleurs de marque
  handheld: {
    south: { label: "A", color: "#FFFFFF" },
    east: { label: "B", color: "#FFFFFF" },
    west: { label: "X", color: "#FFFFFF" },
    north: { label: "Y", color: "#FFFFFF" },
  },
  generic: {
    south: { label: "", color: "#FFFFFF" },
    east: { label: "", color: "#FFFFFF" },
    west: { label: "", color: "#FFFFFF" },
    north: { label: "", color: "#FFFFFF" },
  },
};

const SHOULDERS: Record<PadFamily, { lb: string; rb: string; lt: string; rt: string; ls: string; rs: string; l3: string; r3: string }> = {
  xbox: { lb: "LB", rb: "RB", lt: "LT", rt: "RT", ls: "LS", rs: "RS", l3: "LS", r3: "RS" },
  playstation: { lb: "L1", rb: "R1", lt: "L2", rt: "R2", ls: "LS", rs: "RS", l3: "L3", r3: "R3" },
  nintendo: { lb: "L", rb: "R", lt: "ZL", rt: "ZR", ls: "LS", rs: "RS", l3: "LS", r3: "RS" },
  deck: { lb: "L1", rb: "R1", lt: "L2", rt: "R2", ls: "LS", rs: "RS", l3: "L3", r3: "R3" },
  handheld: { lb: "L1", rb: "R1", lt: "L2", rt: "R2", ls: "LS", rs: "RS", l3: "L3", r3: "R3" },
  generic: { lb: "L1", rb: "R1", lt: "L2", rt: "R2", ls: "LS", rs: "RS", l3: "L3", r3: "R3" },
};

/** Libellé texte d'un bouton (lecteurs d'écran, Paramètres). */
export function padKeyName(key: PadKey, family: PadFamily, side: ConfirmSide): string {
  const face = resolveFace(key, family, side);
  if (face) return FACES[family][face].label || { south: "Bas", east: "Droite", west: "Gauche", north: "Haut" }[face];
  if (key in SHOULDERS[family]) return SHOULDERS[family][key as keyof (typeof SHOULDERS)["xbox"]];
  return {
    dpad: "Croix", dpadV: "Croix ↑↓", dpadH: "Croix ←→",
    start: family === "playstation" ? "Options" : family === "nintendo" ? "+" : "Menu",
    select: family === "playstation" ? "Create" : family === "nintendo" ? "−" : "Vue",
    guide: "Bouton central",
    rsH: `${SHOULDERS[family].rs} ←→`,
  }[key as "dpad"] ?? key;
}

function resolveFace(key: PadKey, family: PadFamily, side: ConfirmSide): Face | null {
  if (key === "confirm") return confirmButton(family, side);
  if (key === "back") return confirmButton(family, side) === "east" ? "south" : "east";
  return key === "south" || key === "east" || key === "west" || key === "north" ? key : null;
}

/**
 * Gabarit commun : toutes les touches ont la hauteur `size` ; rondes (faces, sticks, Start, Select,
 * bouton central) et croix en carré, gâchettes et tranches en 1,5 × size. Chaque contenu est dessiné
 * dans un SVG qui couvre toute la touche (repère de 24 de haut), donc centré au point près, quelle que
 * soit la police : lettres en Fredoka posées sur leur hauteur de capitale, symboles PlayStation tracés.
 */
const KEY_BG = "linear-gradient(#454B58, #1F232B)";
const KEY_MID = "#31353F";
const keyShadow = (ring = "inset 0 0 0 1.5px rgba(255,255,255,0.22)") =>
  `${ring}, inset 0 1.5px 0 rgba(255,255,255,0.18), 0 2.5px 0 #0D0F14`;
const FONT = "'Fredoka Variable', 'Fredoka', 'Nunito Variable', system-ui, sans-serif";

/** texte centré dans un repère de `w` × 24 : ligne de base = milieu + demi-hauteur de capitale */
const Label = ({ text, w, fs, color = "#fff" }: { text: string; w: number; fs: number; color?: string }) => (
  <text x={w / 2} y={12 + fs * 0.35} textAnchor="middle" fontSize={fs} fontWeight={700} fontFamily={FONT} fill={color}>{text}</text>
);

/** symboles PlayStation tracés (les caractères ✕ ○ □ △ n'ont ni la même taille ni la même ligne dans les polices) */
const PS: Record<Face, (c: string) => React.ReactNode> = {
  south: (c) => <path d="M8.2 8.2l7.6 7.6M15.8 8.2l-7.6 7.6" stroke={c} strokeWidth={2.4} strokeLinecap="round" fill="none" />,
  east: (c) => <circle cx="12" cy="12" r="4.6" stroke={c} strokeWidth={2.2} fill="none" />,
  west: (c) => <rect x="7.8" y="7.8" width="8.4" height="8.4" rx="1.2" stroke={c} strokeWidth={2.2} fill="none" />,
  north: (c) => <path d="M12 7.2l5.2 9H6.8z" stroke={c} strokeWidth={2.2} strokeLinejoin="round" fill="none" />,
};

export function PadGlyph({ k, family, side, size = 28 }: { k: PadKey; family: PadFamily; side: ConfirmSide; size?: number }) {
  const name = padKeyName(k, family, side);
  const face = resolveFace(k, family, side);

  /** touche : `wide` pour les gâchettes, `radius` en fraction de la hauteur ou en CSS */
  const keyShell = (label: string, content: React.ReactNode, opts: { wide?: boolean; radius?: string; ring?: string } = {}) => {
    const w = opts.wide ? 36 : 24;
    return (
      <span role="img" aria-label={label} className="inline-grid shrink-0 place-items-center"
        style={{ width: (size * w) / 24, height: size, borderRadius: opts.radius ?? "999px", background: KEY_BG, boxShadow: keyShadow(opts.ring) }}>
        <svg viewBox={`0 0 ${w} 24`} width={(size * w) / 24} height={size} aria-hidden style={{ display: "block" }}>{content}</svg>
      </span>
    );
  };
  // contenu réduit autour du centre (dessins faits pour un repère de 24)
  const shrink = (k2: number, node: React.ReactNode) => <g transform={`translate(${12 - 12 * k2} ${12 - 12 * k2}) scale(${k2})`}>{node}</g>;

  if (face) {
    if (family === "generic") {
      // position du bouton parmi les quatre : celui à presser est plein
      const pos: Record<Face, [number, number]> = { north: [12, 5], east: [19, 12], south: [12, 19], west: [5, 12] };
      return keyShell(name, shrink(0.74, (Object.keys(pos) as Face[]).map((f) => (
        <circle key={f} cx={pos[f][0]} cy={pos[f][1]} r={3.6} fill={f === face ? "#fff" : "none"} stroke="#fff" strokeOpacity={f === face ? 1 : 0.45} strokeWidth={1.6} />
      ))));
    }
    const f = FACES[family][face];
    return keyShell(name, family === "playstation" ? PS[face](f.color) : <Label text={f.label} w={24} fs={12.5} color={f.color} />);
  }

  if (k === "dpad" || k === "dpadV" || k === "dpadH") {
    const v = k !== "dpadH";
    const h = k !== "dpadV";
    return keyShell(name, shrink(0.78, (
      <>
        <path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" fill="#5A6170" />
        {v && <path d="M9.6 3.6h4.8v5.4H9.6zM9.6 15h4.8v5.4H9.6z" fill="#fff" />}
        {h && <path d="M3.6 9.6H9v4.8H3.6zM15 9.6h5.4v4.8H15z" fill="#fff" />}
      </>
    )), { radius: `${size * 0.3}px` });
  }

  if (k === "lb" || k === "rb" || k === "lt" || k === "rt") {
    const trigger = k === "lt" || k === "rt";
    const left = k === "lb" || k === "lt";
    const big = `${size * 0.42}px`;
    const small = `${size * 0.2}px`;
    // tranche : arrondie du côté extérieur ; gâchette : bombée en haut du côté extérieur
    const radius = trigger ? (left ? `${big} ${small} ${small} ${small}` : `${small} ${big} ${small} ${small}`) : left ? `${big} ${small} ${small} ${big}` : `${small} ${big} ${big} ${small}`;
    return keyShell(name, <Label text={name} w={36} fs={name.length > 1 ? 10.5 : 12.5} />, { wide: true, radius });
  }

  if (k === "ls" || k === "rs" || k === "rsH" || k === "l3" || k === "r3") {
    const click = k === "l3" || k === "r3";
    // stick droit poussé à gauche ou à droite (recul de la grille de jaquettes) : deux flèches sur ses bords
    const sideways = k === "rsH";
    const text = SHOULDERS[family][sideways ? "rs" : k];
    return keyShell(click ? `${name} (appuyer)` : name, (
      <>
        <Label text={text} w={24} fs={sideways ? 7.5 : 9} />
        {sideways && <path d="M3.4 12 6.4 9.6v4.8zM20.6 12l-3 -2.4v4.8z" fill="#fff" />}
      </>
    ), { ring: `inset 0 0 0 ${click ? 3 : 2}px #6A7282` });
  }

  // Start, Select, bouton central
  const icon =
    k === "start" ? (
      family === "nintendo" ? <path d="M12 6v12M6 12h12" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" />
        : <path d="M6 8h12M6 12h12M6 16h12" stroke="#fff" strokeWidth={2} strokeLinecap="round" />
    ) : k === "select" ? (
      family === "nintendo" ? <path d="M6 12h12" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" />
        : <g fill="none" stroke="#fff" strokeWidth={1.8}><rect x="5" y="5" width="9" height="9" rx="1.5" /><rect x="10" y="10" width="9" height="9" rx="1.5" fill={KEY_MID} /></g>
    ) : (
      <path d="M5 11.5 12 5.5l7 6M7.5 10v8h9v-8" fill="none" stroke="#fff" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    );
  return keyShell(name, shrink(0.66, icon));
}
