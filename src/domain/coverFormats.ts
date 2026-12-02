import type { PlatformId } from "./types";
import { getPlatform, PLATFORMS } from "./platforms";

/**
 * Format des jaquettes proposées dans « Images du jeu » : la console dont on veut la
 * boîte. Celle du jeu par défaut ; une autre au choix (un portage PC habillé de sa
 * jaquette DS, un jeu Switch de sa jaquette 3DS…). Le choix des sources selon le
 * format se fait côté Rust (`metadata/formats.rs`).
 */

/** Types d'image qui dépendent de la boîte (les autres n'ont pas de format). */
export const FORMAT_KINDS = ["front", "back", "spine", "full", "disc"] as const;

export function hasFormat(kind: string): boolean {
  return (FORMAT_KINDS as readonly string[]).includes(kind);
}

interface WithConsole {
  provider: string;
  console: string | null;
}

/** Grilles au format d'un boîtier PC, proposées pour toute console : elles ne disent pas où le jeu existe. */
const GRIDS = ["steam", "steamgriddb"];

/**
 * Formats proposés d'emblée : la console du jeu, celles des vraies boîtes trouvées pour ce
 * jeu (iiDB, LaunchBox, image trouvée par iBox : les consoles où il existe vraiment), puis
 * le format choisi s'il n'y est pas.
 */
export function formatChoices(gamePlatform: PlatformId, items: readonly WithConsole[], current: PlatformId): PlatformId[] {
  const out: PlatformId[] = [gamePlatform];
  const add = (id: string | null) => {
    if (id && !out.includes(id) && getPlatform(id)) out.push(id);
  };
  for (const c of items) if (!GRIDS.includes(c.provider)) add(c.console);
  add(current);
  return out;
}

/** Les types d'image dont la vignette a la forme de la jaquette (face et dos de la boîte). */
export function coverShaped(kind: string): boolean {
  return kind === "front" || kind === "back";
}

/** Les autres consoles, pour « Autre console… » (ordre du registre). */
export function otherFormats(shown: readonly PlatformId[]): PlatformId[] {
  return PLATFORMS.map((p) => p.id).filter((id) => !shown.includes(id));
}

/** Rapport largeur/hauteur d'une jaquette de ce format (vignettes des propositions). */
export function coverAspect(format: PlatformId): number {
  return getPlatform(format)?.layout.coverAspect ?? 3 / 4;
}

/** Nom court d'une console (« DS », « PC »…). */
export function formatName(id: PlatformId): string {
  return getPlatform(id)?.shortName ?? id.toUpperCase();
}

/**
 * Mention de console sous une proposition : seulement quand elle ne va pas d'elle-même,
 * c'est-à-dire quand l'image habille une autre console que le format choisi.
 */
export function consoleTag(c: WithConsole, format: PlatformId): string | null {
  return c.console && c.console !== format ? formatName(c.console) : null;
}

/**
 * Consoles dont une source libre publie le scan complet (dos | tranche | face) : GameTDB,
 * par l'identifiant du jeu (`gametdb::art_root`). Ailleurs, la face, le dos et la tranche
 * se choisissent séparément.
 */
const FULL_SCANS: readonly PlatformId[] = ["gamecube", "wii", "3ds", "switch"];

export function hasFullScans(format: PlatformId): boolean {
  return FULL_SCANS.includes(format);
}
