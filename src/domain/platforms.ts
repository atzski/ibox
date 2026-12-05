import type { Platform, PlatformId } from "./types";
import formats from "../../shared/platform-formats.json";

type FormatTable = Record<string, { extensions: string[]; folderHints: string[] }>;
const FORMATS = formats.platforms as FormatTable;

/** Extensions d'une console, lues dans la table partagée avec le scanner Rust. */
function extensionsOf(id: string): string[] {
  const f = FORMATS[id];
  if (!f) throw new Error(`Formats manquants pour la console « ${id} » (shared/platform-formats.json)`);
  return f.extensions;
}

export function folderHintsOf(id: string): string[] {
  return FORMATS[id]?.folderHints ?? [];
}

/**
 * Registre des consoles.
 *
 * Ajouter une console = ajouter une entrée ici (puis, si besoin, un modèle de
 * boîtier dans `three/cases`). Aucune autre partie de l'application n'a à être
 * réécrite : écrans, thèmes, filtres et scan lisent tous ce registre.
 *
 * Note : certaines extensions sont ambiguës (.iso, .chd, .cso…). Le scanner
 * (phase 2) départagera grâce aux en-têtes des fichiers et au dossier associé.
 */
export const PLATFORMS: Platform[] = [
  {
    id: "gamecube",
    name: "Nintendo GameCube",
    shortName: "GameCube",
    manufacturer: "Nintendo",
    year: 2001,
    theme: {
      primary: "#B9A6E8",
      soft: "#EFEAFB",
      deep: "#6A54B4",
      gradient: ["#F3EFFC", "#E4DBF8"],
      mood: "light",
      motion: "bouncy",
    },
    glyph: "cube",
    caseKind: "gamecube",
    media: "mini-disc",
    extensions: extensionsOf("gamecube"),
    emulatorHints: ["dolphin"],
    layout: { coverAspect: 136 / 191, gridCardWidth: 11.5 },
  },
  {
    id: "wii",
    name: "Nintendo Wii",
    shortName: "Wii",
    manufacturer: "Nintendo",
    year: 2006,
    theme: {
      primary: "#8CCDF1",
      soft: "#EAF6FD",
      deep: "#2F7FB0",
      gradient: ["#FBFDFF", "#E3F2FC"],
      mood: "light",
      motion: "airy",
    },
    glyph: "slim-tower",
    caseKind: "wii",
    media: "disc",
    extensions: extensionsOf("wii"),
    emulatorHints: ["dolphin"],
    layout: { coverAspect: 136 / 191, gridCardWidth: 11.5 },
  },
  {
    id: "wiiu",
    name: "Nintendo Wii U",
    shortName: "Wii U",
    manufacturer: "Nintendo",
    year: 2012,
    theme: {
      primary: "#3FB6E8",
      soft: "#E3F5FD",
      deep: "#0A7FB5",
      gradient: ["#F4FBFF", "#DDF1FB"],
      mood: "light",
      motion: "airy",
    },
    glyph: "hybrid",
    caseKind: "wiiu",
    media: "disc",
    extensions: extensionsOf("wiiu"),
    emulatorHints: ["cemu"],
    layout: { coverAspect: 135 / 191, gridCardWidth: 11.5 },
  },
  {
    id: "ds",
    name: "Nintendo DS",
    shortName: "DS",
    manufacturer: "Nintendo",
    year: 2004,
    theme: {
      primary: "#9DBEF0",
      soft: "#E9F0FC",
      deep: "#3D68AE",
      gradient: ["#F2F6FD", "#DFE9FA"],
      mood: "light",
      motion: "snappy",
    },
    glyph: "dual-screen",
    caseKind: "ds",
    media: "card",
    extensions: extensionsOf("ds"),
    emulatorHints: ["melonds"],
    layout: { coverAspect: 137 / 125, gridCardWidth: 13 },
  },
  {
    id: "3ds",
    name: "Nintendo 3DS",
    shortName: "3DS",
    manufacturer: "Nintendo",
    year: 2011,
    theme: {
      primary: "#F2A9BA",
      soft: "#FCEBEF",
      deep: "#B24D68",
      gradient: ["#FDF3F5", "#F7E0E6"],
      mood: "light",
      motion: "floaty",
    },
    glyph: "dual-screen-3d",
    caseKind: "3ds",
    media: "card",
    extensions: extensionsOf("3ds"),
    emulatorHints: ["azahar"],
    layout: { coverAspect: 137 / 125, gridCardWidth: 13 },
  },
  {
    id: "n64",
    name: "Nintendo 64",
    shortName: "N64",
    manufacturer: "Nintendo",
    year: 1996,
    theme: {
      primary: "#A9DFC8",
      soft: "#E7F6EF",
      deep: "#2F7D5E",
      gradient: ["#F1FAF6", "#DDF1E7"],
      mood: "light",
      motion: "bouncy",
    },
    glyph: "cartridge-wide",
    caseKind: "retro-box",
    media: "cartridge",
    extensions: extensionsOf("n64"),
    emulatorHints: ["simple64", "retroarch"],
    layout: { coverAspect: 1.38, gridCardWidth: 16 },
  },
  {
    id: "gb",
    name: "Game Boy",
    shortName: "Game Boy",
    manufacturer: "Nintendo",
    family: "gameboy",
    year: 1989,
    theme: {
      primary: "#C3D78E",
      soft: "#F2F7E3",
      deep: "#5F7A26",
      gradient: ["#F7FAEE", "#E8F0D2"],
      mood: "light",
      motion: "snappy",
    },
    glyph: "handheld-portrait",
    caseKind: "cartridge",
    media: "cartridge",
    extensions: extensionsOf("gb"),
    emulatorHints: ["mgba", "retroarch"],
    layout: { coverAspect: 127 / 129, gridCardWidth: 12 },
  },
  {
    id: "gbc",
    name: "Game Boy Color",
    shortName: "GB Color",
    manufacturer: "Nintendo",
    family: "gameboy",
    year: 1998,
    theme: {
      primary: "#8FD6CF",
      soft: "#E4F6F4",
      deep: "#237F78",
      gradient: ["#F0FAF9", "#D9F1EE"],
      mood: "light",
      motion: "snappy",
    },
    glyph: "handheld-portrait",
    caseKind: "cartridge",
    media: "cartridge",
    extensions: extensionsOf("gbc"),
    emulatorHints: ["mgba", "retroarch"],
    layout: { coverAspect: 127 / 129, gridCardWidth: 12 },
  },
  {
    id: "gba",
    name: "Game Boy Advance",
    shortName: "GB Advance",
    manufacturer: "Nintendo",
    family: "gameboy",
    year: 2001,
    theme: {
      primary: "#A9AAF0",
      soft: "#ECECFC",
      deep: "#4E50B0",
      gradient: ["#F4F4FE", "#E2E2FA"],
      mood: "light",
      motion: "snappy",
    },
    glyph: "handheld-wide",
    caseKind: "cartridge",
    media: "cartridge",
    extensions: extensionsOf("gba"),
    emulatorHints: ["mgba", "retroarch"],
    layout: { coverAspect: 131 / 126, gridCardWidth: 12 },
  },
  {
    id: "snes",
    name: "Super Nintendo",
    shortName: "Super NES",
    manufacturer: "Nintendo",
    year: 1990,
    theme: {
      primary: "#C7C0DC",
      soft: "#F1EFF7",
      deep: "#5E5680",
      gradient: ["#F7F6FA", "#E8E4F1"],
      mood: "light",
      motion: "calm",
    },
    glyph: "cartridge-wide",
    caseKind: "retro-box",
    media: "cartridge",
    extensions: extensionsOf("snes"),
    emulatorHints: ["snes9x", "bsnes", "retroarch"],
    layout: { coverAspect: 1.38, gridCardWidth: 16 },
  },
  {
    id: "switch",
    name: "Nintendo Switch",
    shortName: "Switch",
    manufacturer: "Nintendo",
    year: 2017,
    theme: {
      primary: "#F5B3A3",
      soft: "#FDEDE8",
      deep: "#B4513A",
      gradient: ["#FEF5F2", "#F9E1DA"],
      mood: "light",
      motion: "snappy",
    },
    glyph: "hybrid",
    caseKind: "switch",
    media: "card",
    extensions: extensionsOf("switch"),
    emulatorHints: ["eden", "lichii"],
    layout: { coverAspect: 105 / 170, gridCardWidth: 10.5 },
  },
  {
    id: "switch2",
    name: "Nintendo Switch 2",
    shortName: "Switch 2",
    manufacturer: "Nintendo",
    year: 2025,
    theme: {
      primary: "#E8A0AB",
      soft: "#FCEEF0",
      deep: "#A23B4C",
      gradient: ["#FEF4F5", "#F8DEE2"],
      mood: "light",
      motion: "snappy",
    },
    glyph: "hybrid",
    caseKind: "switch",
    media: "card",
    extensions: extensionsOf("switch2"),
    emulatorHints: ["lichii"],
    layout: { coverAspect: 105 / 170, gridCardWidth: 10.5 },
  },
  {
    id: "pc",
    name: "PC",
    shortName: "PC",
    manufacturer: "Windows",
    year: 1995,
    // bleu ciel très clair, accents turquoise et menthe, blanc crème
    theme: {
      primary: "#8FD9D6",
      soft: "#EEF9F8",
      deep: "#2C8A8E",
      gradient: ["#F4FBFC", "#E1F4F2"],
      mood: "light",
      motion: "calm",
    },
    glyph: "computer",
    caseKind: "pc",
    media: "disc",
    extensions: extensionsOf("pc"),
    emulatorHints: [],
    layout: { coverAspect: 2 / 3, gridCardWidth: 12 },
  },
  {
    // jeux et applications Android installés (Android seulement, src/services/androidApps.ts) :
    // pas de fichier à scanner, même boîtier DVD que le PC, bandeau « ANDROID »
    id: "android",
    name: "Android",
    shortName: "Android",
    manufacturer: "Google",
    year: 2008,
    // vert tendre, accents menthe, blanc crème
    theme: {
      primary: "#A6DCAF",
      soft: "#EEF8EF",
      deep: "#2E7A45",
      gradient: ["#F5FBF5", "#E1F2E3"],
      mood: "light",
      motion: "snappy",
    },
    glyph: "handheld-wide",
    caseKind: "pc",
    media: "disc",
    extensions: [],
    emulatorHints: [],
    layout: { coverAspect: 2 / 3, gridCardWidth: 12 },
  },
  {
    id: "ps1",
    name: "PlayStation",
    shortName: "PS1",
    manufacturer: "Sony",
    year: 1994,
    theme: {
      primary: "#C3CAD4",
      soft: "#F0F2F5",
      deep: "#4F5A6B",
      gradient: ["#F7F8FA", "#E5E9EE"],
      mood: "light",
      motion: "calm",
    },
    glyph: "disc-square",
    caseKind: "ps1",
    media: "disc",
    extensions: extensionsOf("ps1"),
    emulatorHints: ["duckstation", "retroarch"],
    layout: { coverAspect: 142 / 125, gridCardWidth: 14 },
  },
  {
    id: "ps2",
    name: "PlayStation 2",
    shortName: "PS2",
    manufacturer: "Sony",
    year: 2000,
    theme: {
      primary: "#7E8FC4",
      soft: "#E5E9F6",
      deep: "#2C3A66",
      gradient: ["#2A3458", "#1B2240"],
      mood: "dark",
      motion: "calm",
    },
    glyph: "tower-stripes",
    caseKind: "ps2",
    media: "disc",
    extensions: extensionsOf("ps2"),
    emulatorHints: ["pcsx2"],
    layout: { coverAspect: 135 / 190, gridCardWidth: 11.5 },
  },
  {
    id: "psp",
    name: "PlayStation Portable",
    shortName: "PSP",
    manufacturer: "Sony",
    year: 2004,
    theme: {
      primary: "#B3C2D3",
      soft: "#EEF2F7",
      deep: "#46596F",
      gradient: ["#F5F7FA", "#E1E8F0"],
      mood: "light",
      motion: "calm",
    },
    glyph: "handheld-oval",
    caseKind: "psp",
    media: "umd",
    extensions: extensionsOf("psp"),
    emulatorHints: ["ppsspp"],
    layout: { coverAspect: 104 / 180, gridCardWidth: 10 },
  },
  // — Ajoutées avec iBox Platforms (0.1.61) —
  {
    id: "ps3",
    name: "PlayStation 3",
    shortName: "PS3",
    manufacturer: "Sony",
    year: 2006,
    theme: { primary: "#9AA6BC", soft: "#ECEFF4", deep: "#3A4A6B", gradient: ["#272C38", "#171A22"], mood: "dark", motion: "calm" },
    glyph: "tower-stripes",
    caseKind: "ps2",
    media: "disc",
    extensions: extensionsOf("ps3"),
    emulatorHints: ["rpcs3"],
    layout: { coverAspect: 135 / 170, gridCardWidth: 12 },
  },
  // — PS4, PS5 et Xbox Series X|S (1.0.45) : jeux en dossier, boîtiers Blu-ray (≈ 135 × 171 mm,
  // jaquette visible ≈ 130 × 170 mm, gabarit d'impression des jaquettes PS4/PS5/Xbox One) —
  {
    id: "ps4",
    name: "PlayStation 4",
    shortName: "PS4",
    manufacturer: "Sony",
    year: 2013,
    theme: { primary: "#7FA3E6", soft: "#EAF0FB", deep: "#1F4FA8", gradient: ["#1B2334", "#10151F"], mood: "dark", motion: "calm" },
    glyph: "tower-stripes",
    caseKind: "ps4",
    media: "disc",
    extensions: extensionsOf("ps4"),
    emulatorHints: ["shadps4", "sharpemu"],
    layout: { coverAspect: 130 / 170, gridCardWidth: 12 },
  },
  {
    id: "ps5",
    name: "PlayStation 5",
    shortName: "PS5",
    manufacturer: "Sony",
    year: 2020,
    theme: { primary: "#8FA8F0", soft: "#EEF2FD", deep: "#2D4FB8", gradient: ["#F6F8FD", "#E3E9F8"], mood: "light", motion: "airy" },
    glyph: "slim-tower",
    caseKind: "ps5",
    media: "disc",
    extensions: extensionsOf("ps5"),
    emulatorHints: ["kytyps5", "sharpemu"],
    layout: { coverAspect: 130 / 170, gridCardWidth: 12 },
  },
  {
    id: "xboxseries",
    name: "Xbox Series X|S",
    shortName: "Xbox Series",
    manufacturer: "Microsoft",
    year: 2020,
    theme: { primary: "#7BD46A", soft: "#ECF8E8", deep: "#107C10", gradient: ["#18211A", "#0F140F"], mood: "dark", motion: "calm" },
    glyph: "tower-stripes",
    caseKind: "xbox-series",
    media: "disc",
    extensions: extensionsOf("xboxseries"),
    emulatorHints: ["xsemu"],
    layout: { coverAspect: 130 / 170, gridCardWidth: 12 },
  },
  {
    id: "nes",
    name: "Nintendo Entertainment System",
    shortName: "NES",
    manufacturer: "Nintendo",
    year: 1983,
    theme: { primary: "#E0898E", soft: "#FBECED", deep: "#A3343C", gradient: ["#FAF4F4", "#EEE3E4"], mood: "light", motion: "snappy" },
    glyph: "cartridge-wide",
    caseKind: "retro-box",
    media: "cartridge",
    extensions: extensionsOf("nes"),
    emulatorHints: ["mesen", "retroarch"],
    layout: { coverAspect: 0.72, gridCardWidth: 11.5 },
  },
  {
    id: "xbox",
    name: "Xbox",
    shortName: "Xbox",
    manufacturer: "Microsoft",
    year: 2001,
    theme: { primary: "#8CCB6A", soft: "#EDF7E7", deep: "#2E7D32", gradient: ["#1E2A1E", "#121912"], mood: "dark", motion: "calm" },
    glyph: "tower-stripes",
    caseKind: "ps2",
    media: "disc",
    extensions: extensionsOf("xbox"),
    emulatorHints: ["xemu"],
    layout: { coverAspect: 135 / 190, gridCardWidth: 11.5 },
  },
  {
    id: "xbox360",
    name: "Xbox 360",
    shortName: "Xbox 360",
    manufacturer: "Microsoft",
    year: 2005,
    theme: { primary: "#9BD86A", soft: "#F0F8E8", deep: "#3E8E1A", gradient: ["#F6FAF2", "#E3F0D8"], mood: "light", motion: "airy" },
    glyph: "tower-stripes",
    caseKind: "ps2",
    media: "disc",
    extensions: extensionsOf("xbox360"),
    emulatorHints: ["xenia"],
    layout: { coverAspect: 135 / 190, gridCardWidth: 11.5 },
  },
  {
    id: "mastersystem",
    name: "Sega Master System",
    shortName: "Master System",
    manufacturer: "Sega",
    year: 1985,
    theme: { primary: "#E58A8F", soft: "#FCEDEE", deep: "#A8262E", gradient: ["#FBF4F4", "#F0E2E3"], mood: "light", motion: "snappy" },
    glyph: "cartridge-wide",
    caseKind: "retro-box",
    media: "cartridge",
    extensions: extensionsOf("mastersystem"),
    emulatorHints: ["retroarch"],
    layout: { coverAspect: 0.72, gridCardWidth: 11.5 },
  },
  {
    id: "megadrive",
    name: "Sega Mega Drive",
    shortName: "Mega Drive",
    manufacturer: "Sega",
    year: 1988,
    theme: { primary: "#8FA9E6", soft: "#EBF0FB", deep: "#24479E", gradient: ["#232838", "#141722"], mood: "dark", motion: "snappy" },
    glyph: "cartridge-wide",
    caseKind: "retro-box",
    media: "cartridge",
    extensions: extensionsOf("megadrive"),
    emulatorHints: ["retroarch"],
    layout: { coverAspect: 0.72, gridCardWidth: 11.5 },
  },
  {
    id: "gamegear",
    name: "Sega Game Gear",
    shortName: "Game Gear",
    manufacturer: "Sega",
    year: 1990,
    theme: { primary: "#8EB8E8", soft: "#EBF3FC", deep: "#245E9E", gradient: ["#F3F7FC", "#E0EAF6"], mood: "light", motion: "snappy" },
    glyph: "handheld-wide",
    caseKind: "cartridge",
    media: "cartridge",
    extensions: extensionsOf("gamegear"),
    emulatorHints: ["retroarch"],
    layout: { coverAspect: 0.72, gridCardWidth: 11 },
  },
  {
    id: "saturn",
    name: "Sega Saturn",
    shortName: "Saturn",
    manufacturer: "Sega",
    year: 1994,
    theme: { primary: "#A5ADD6", soft: "#EEF0F9", deep: "#3E4A8C", gradient: ["#232536", "#151622"], mood: "dark", motion: "calm" },
    glyph: "disc-square",
    caseKind: "ps2",
    media: "disc",
    extensions: extensionsOf("saturn"),
    emulatorHints: ["retroarch"],
    layout: { coverAspect: 127 / 195, gridCardWidth: 11 },
  },
  {
    id: "dreamcast",
    name: "Sega Dreamcast",
    shortName: "Dreamcast",
    manufacturer: "Sega",
    year: 1998,
    theme: { primary: "#F2A46B", soft: "#FDF0E6", deep: "#C2541A", gradient: ["#FEF8F3", "#F8E8DA"], mood: "light", motion: "floaty" },
    glyph: "disc-square",
    caseKind: "ps1",
    media: "disc",
    extensions: extensionsOf("dreamcast"),
    emulatorHints: ["flycast"],
    layout: { coverAspect: 142 / 125, gridCardWidth: 14 },
  },
  {
    id: "atari2600",
    name: "Atari 2600",
    shortName: "Atari 2600",
    manufacturer: "Atari",
    year: 1977,
    theme: { primary: "#D9A374", soft: "#F8EEE5", deep: "#8A4E1F", gradient: ["#FAF5EF", "#EEE1D2"], mood: "light", motion: "calm" },
    glyph: "cartridge-wide",
    caseKind: "retro-box",
    media: "cartridge",
    extensions: extensionsOf("atari2600"),
    emulatorHints: ["stella"],
    layout: { coverAspect: 0.72, gridCardWidth: 11.5 },
  },
  {
    id: "jaguar",
    name: "Atari Jaguar",
    shortName: "Jaguar",
    manufacturer: "Atari",
    year: 1993,
    theme: { primary: "#E0868A", soft: "#FBECED", deep: "#9E1F26", gradient: ["#241B1C", "#161112"], mood: "dark", motion: "snappy" },
    glyph: "cartridge-wide",
    caseKind: "retro-box",
    media: "cartridge",
    extensions: extensionsOf("jaguar"),
    emulatorHints: ["bigpemu"],
    layout: { coverAspect: 0.75, gridCardWidth: 11.5 },
  },
];

const BY_ID = new Map(PLATFORMS.map((p) => [p.id, p]));

/** Consoles dont les jeux sont des dossiers (eboot.bin, MicrosoftGame.config) plutôt que des fichiers. */
export const FOLDER_PLATFORMS: readonly PlatformId[] = ["ps4", "ps5", "xboxseries"];

/** Consoles sans émulateur : jeux PC et applications Android, lancés directement. */
export const isEmulatedPlatform = (id: PlatformId): boolean => id !== "pc" && id !== "android";

export function getPlatform(id: PlatformId): Platform | undefined {
  return BY_ID.get(id);
}

export function requirePlatform(id: PlatformId): Platform {
  const p = BY_ID.get(id);
  if (!p) throw new Error(`Console inconnue : ${id}`);
  return p;
}

/** Consoles candidates pour une extension (peut en renvoyer plusieurs : ambiguïté gérée au scan). */
export function platformsForExtension(ext: string): Platform[] {
  const e = ext.toLowerCase().startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  return PLATFORMS.filter((p) => p.extensions.includes(e));
}

/** Ordre des marques : les grandes maisons de consoles, puis l'ordinateur et le téléphone. */
export const BRAND_ORDER = ["Nintendo", "Sony", "Microsoft", "Sega", "Atari", "Windows", "Google"];
/** Portable : à écran intégré (les hybrides comme la Switch restent avec les consoles de salon). */
export const isHandheld = (p: Platform) => p.glyph.startsWith("handheld") || p.glyph.startsWith("dual-screen");

/**
 * Consoles groupées par constructeur (ordre fixe des marques), et dans une marque les
 * consoles de salon par année de sortie, puis les portables par année : l'ordre de l'onglet
 * Consoles, repris partout où les consoles sont listées.
 */
export function platformsByBrand(platforms: readonly Platform[]): { name: string; list: Platform[] }[] {
  const map = new Map<string, Platform[]>();
  for (const p of platforms) {
    const key = p.manufacturer || "Autres";
    map.set(key, [...(map.get(key) ?? []), p]);
  }
  const rank = (name: string) => {
    const i = BRAND_ORDER.indexOf(name);
    return i < 0 ? BRAND_ORDER.length : i;
  };
  return [...map.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([name, list]) => ({ name, list: [...list].sort((a, b) => Number(isHandheld(a)) - Number(isHandheld(b)) || a.year - b.year) }));
}

/** Les mêmes consoles, à plat, dans l'ordre de l'onglet Consoles. */
export const sortPlatformsByBrand = (platforms: readonly Platform[]): Platform[] => platformsByBrand(platforms).flatMap((b) => b.list);
