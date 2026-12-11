import type { PadKey } from "@/components/shell/PadGlyph";

/** Une commande : la touche de la manette du joueur et ce qu'elle fait sur la console. */
export interface ControlRow {
  key: PadKey;
  /** Bouton de la console (laissé tel quel) ou rôle (traduit). */
  label: string;
}

const PS: ControlRow[] = [
  { key: "south", label: "✕" },
  { key: "east", label: "○" },
  { key: "west", label: "□" },
  { key: "north", label: "△" },
  { key: "lb", label: "L1" },
  { key: "rb", label: "R1" },
  { key: "lt", label: "L2" },
  { key: "rt", label: "R2" },
  { key: "ls", label: "Stick gauche" },
  { key: "rs", label: "Stick droit" },
  { key: "start", label: "Start" },
  { key: "select", label: "Select" },
];

const XBOX: ControlRow[] = [
  { key: "south", label: "A" },
  { key: "east", label: "B" },
  { key: "west", label: "X" },
  { key: "north", label: "Y" },
  { key: "lb", label: "LB" },
  { key: "rb", label: "RB" },
  { key: "lt", label: "LT" },
  { key: "rt", label: "RT" },
  { key: "ls", label: "Stick gauche" },
  { key: "rs", label: "Stick droit" },
  { key: "start", label: "Start" },
  { key: "select", label: "Back" },
];

const SWITCH: ControlRow[] = [
  { key: "east", label: "A" },
  { key: "south", label: "B" },
  { key: "north", label: "X" },
  { key: "west", label: "Y" },
  { key: "lb", label: "L" },
  { key: "rb", label: "R" },
  { key: "lt", label: "ZL" },
  { key: "rt", label: "ZR" },
  { key: "ls", label: "Stick gauche" },
  { key: "rs", label: "Stick droit" },
  { key: "start", label: "+" },
  { key: "select", label: "−" },
];

const GB: ControlRow[] = [
  { key: "dpad", label: "Croix directionnelle" },
  { key: "east", label: "A" },
  { key: "south", label: "B" },
  { key: "start", label: "Start" },
  { key: "select", label: "Select" },
];

const DS: ControlRow[] = [
  { key: "dpad", label: "Croix directionnelle" },
  { key: "east", label: "A" },
  { key: "south", label: "B" },
  { key: "north", label: "X" },
  { key: "west", label: "Y" },
  { key: "lb", label: "L" },
  { key: "rb", label: "R" },
  { key: "start", label: "Start" },
  { key: "select", label: "Select" },
];

/**
 * Commandes de chaque console sur une manette moderne, par position, comme les émulateurs les
 * associent par défaut (RetroArch, Dolphin tel qu'iBox le prépare, PCSX2, DuckStation, Cemu…).
 * Les réglages changés par le joueur dans son émulateur priment : l'écran le dit.
 */
const CONTROLS: Record<string, ControlRow[]> = {
  nes: GB,
  gb: GB,
  gbc: GB,
  gba: [...GB, { key: "lb", label: "L" }, { key: "rb", label: "R" }],
  snes: [...DS],
  n64: [
    { key: "ls", label: "Stick" },
    { key: "dpad", label: "Croix directionnelle" },
    { key: "south", label: "A" },
    { key: "west", label: "B" },
    { key: "rs", label: "Boutons C" },
    { key: "lt", label: "Z" },
    { key: "lb", label: "L" },
    { key: "rb", label: "R" },
    { key: "start", label: "Start" },
  ],
  gamecube: [
    { key: "ls", label: "Stick" },
    { key: "rs", label: "Stick C" },
    { key: "dpad", label: "Croix directionnelle" },
    { key: "south", label: "A" },
    { key: "west", label: "B" },
    { key: "east", label: "X" },
    { key: "north", label: "Y" },
    { key: "rb", label: "Z" },
    { key: "lt", label: "L" },
    { key: "rt", label: "R" },
    { key: "start", label: "Start" },
  ],
  wii: [
    { key: "south", label: "A" },
    { key: "rt", label: "B" },
    { key: "west", label: "1" },
    { key: "north", label: "2" },
    { key: "start", label: "+" },
    { key: "select", label: "−" },
    { key: "rs", label: "Pointeur" },
    { key: "east", label: "Secouer" },
    { key: "ls", label: "Stick du Nunchuk" },
    { key: "lb", label: "C" },
    { key: "lt", label: "Z" },
  ],
  wiiu: [...SWITCH, { key: "dpad", label: "Croix directionnelle" }],
  ds: DS,
  "3ds": [...DS, { key: "ls", label: "Pad circulaire" }, { key: "rs", label: "Stick C" }, { key: "lt", label: "ZL" }, { key: "rt", label: "ZR" }],
  switch: SWITCH,
  switch2: SWITCH,
  ps1: PS,
  ps2: PS,
  ps3: PS,
  ps4: PS.map((r) => (r.key === "select" ? { ...r, label: "Share" } : r.key === "start" ? { ...r, label: "Options" } : r)),
  ps5: PS.map((r) => (r.key === "select" ? { ...r, label: "Create" } : r.key === "start" ? { ...r, label: "Options" } : r)),
  psp: [
    { key: "ls", label: "Stick" },
    { key: "dpad", label: "Croix directionnelle" },
    { key: "south", label: "✕" },
    { key: "east", label: "○" },
    { key: "west", label: "□" },
    { key: "north", label: "△" },
    { key: "lb", label: "L" },
    { key: "rb", label: "R" },
    { key: "start", label: "Start" },
    { key: "select", label: "Select" },
  ],
  xbox: XBOX,
  xbox360: XBOX,
  xboxseries: XBOX,
  megadrive: [
    { key: "dpad", label: "Croix directionnelle" },
    { key: "west", label: "A" },
    { key: "south", label: "B" },
    { key: "east", label: "C" },
    { key: "lb", label: "X" },
    { key: "north", label: "Y" },
    { key: "rb", label: "Z" },
    { key: "start", label: "Start" },
    { key: "select", label: "Mode" },
  ],
  mastersystem: [
    { key: "dpad", label: "Croix directionnelle" },
    { key: "south", label: "1" },
    { key: "east", label: "2" },
    { key: "start", label: "Pause" },
  ],
  gamegear: [
    { key: "dpad", label: "Croix directionnelle" },
    { key: "south", label: "1" },
    { key: "east", label: "2" },
    { key: "start", label: "Start" },
  ],
  saturn: [
    { key: "dpad", label: "Croix directionnelle" },
    { key: "west", label: "A" },
    { key: "south", label: "B" },
    { key: "east", label: "C" },
    { key: "lb", label: "X" },
    { key: "north", label: "Y" },
    { key: "rb", label: "Z" },
    { key: "lt", label: "L" },
    { key: "rt", label: "R" },
    { key: "start", label: "Start" },
  ],
  dreamcast: [
    { key: "ls", label: "Stick" },
    { key: "dpad", label: "Croix directionnelle" },
    { key: "south", label: "A" },
    { key: "east", label: "B" },
    { key: "west", label: "X" },
    { key: "north", label: "Y" },
    { key: "lt", label: "L" },
    { key: "rt", label: "R" },
    { key: "start", label: "Start" },
  ],
  atari2600: [
    { key: "dpad", label: "Joystick" },
    { key: "south", label: "Bouton" },
    { key: "start", label: "Reset" },
    { key: "select", label: "Select" },
  ],
};

/** Commandes d'une console, ou null si iBox ne les connaît pas (PC, arcade, Jaguar…). */
export function consoleControls(platformId: string): ControlRow[] | null {
  return CONTROLS[platformId] ?? null;
}

/** Consoles à écran tactile : la souris le remplace (melonDS, Azahar, Cemu). */
export function hasTouchScreen(platformId: string): boolean {
  return platformId === "ds" || platformId === "3ds" || platformId === "wiiu";
}
