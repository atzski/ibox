import type { PlatformId } from "./types";
import { getPlatform } from "./platforms";
import { caseFor } from "@/three/cases/caseSpecs";

/**
 * Une image proposée dans « Images du jeu » a-t-elle les proportions de la boîte ?
 *
 * Une source ne dit presque jamais la taille de ses images : la fenêtre les mesure au
 * chargement, puis range d'abord celles qui vont à la boîte choisie, et à part celles d'un
 * autre format (grille PC sur un boîtier DS, boîte américaine plus haute, tranche couchée…).
 * Une image d'un autre format n'est jamais déformée : iBox la pose entière, avec des bandes.
 * Tableau console par console : docs/PROVIDERS.md.
 */

/**
 * Écart toléré entre les proportions d'une image et celles de la face : c'est ce que la
 * peinture d'une face rogne sans laisser de bandes (`drawFit`, art/painters.ts).
 */
export const FIT_TOLERANCE = 0.12;

/** Une tranche scannée debout est une bande étroite, quelle que soit l'épaisseur du boîtier. */
const SPINE_MAX = 0.35;

/** Le boîtier de cette console contient-il un disque (sinon : cartouche ou carte, dessinée par iBox) ? */
export function hasDisc(format: PlatformId): boolean {
  const spec = caseFor(format);
  return spec.model === "keep" && spec.media.type === "disc";
}

/**
 * Proportions (largeur / hauteur) attendues d'une image de ce type pour la boîte de cette
 * console ; vide quand le type n'a pas de format (logo, fond, écran-titre). Face et dos : la
 * jaquette à plat (`layout.coverAspect`) et la face du boîtier 3D quand elle en diffère
 * (PC, PS4…).
 */
export function expectedAspects(format: PlatformId, kind: string): number[] {
  const spec = caseFor(format);
  const face = spec.width / spec.height;
  switch (kind) {
    case "front":
    case "back": {
      const flat = getPlatform(format)?.layout.coverAspect ?? face;
      const out = Math.abs(flat / face - 1) < 0.02 ? [flat] : [flat, face];
      // boîtier cristal (PS1, Dreamcast) : la vraie face est le livret carré, la
      // charnière occupe le reste ; mesuré sur LaunchBox, la plupart des faces y sont carrées
      if (kind === "front" && spec.model === "keep" && spec.kind === "ps1") out.push(1);
      return out;
    }
    case "spine":
      return [spec.depth / spec.height];
    case "full":
      return [(2 * spec.width + spec.depth) / spec.height];
    case "disc":
      return [1];
    default:
      return [];
  }
}

/** `ratio` (largeur / hauteur d'une image) convient-il à ce type d'image sur cette boîte ? */
export function fitsBox(ratio: number, format: PlatformId, kind: string): boolean {
  if (!(ratio > 0)) return false;
  if (kind === "spine") return ratio <= SPINE_MAX;
  const expected = expectedAspects(format, kind);
  if (expected.length === 0) return true;
  // même mesure que `drawFit` : écart logarithmique des proportions
  return expected.some((e) => Math.abs(Math.log(ratio / e)) <= FIT_TOLERANCE);
}

interface Sized {
  url: string;
  width: number | null;
  height: number | null;
}

/** Proportions connues d'une proposition : annoncées par la source, sinon mesurées. */
export function ratioOf(c: Sized, measured: Readonly<Record<string, number>>): number | null {
  if (c.width && c.height) return c.width / c.height;
  return measured[c.url] ?? null;
}

/** D'où vient une image : sa source, et la console dont elle habille la boîte. */
interface Origin {
  provider?: string;
  console?: string | null;
}

/** L'image vient-elle de la console demandée ? Sans console connue, une image d'iiDB n'est pas sûre. */
export function rightConsole(c: Origin, format: PlatformId): boolean {
  if (!c.console) return c.provider !== "iidb";
  if (c.console === format) return true;
  const pc = (id: string) => id === "pc" || id === "android";
  // Xbox Series sans boîte à elle : celle du même jeu sur Xbox One, de même format
  return (pc(c.console) && pc(format)) || (c.console === "xboxone" && format === "xboxseries");
}

/**
 * Sépare les propositions : d'abord les recommandées (image de la bonne console, aux proportions
 * de la boîte ; celles pas encore mesurées gardent leur place), puis toutes les autres, en
 * commençant par celles d'une autre origine qui ont quand même les bonnes proportions (`near`).
 * L'ordre des sources (de la plus adaptée à la moins adaptée, `metadata/formats.rs`) est gardé
 * dans chaque groupe.
 */
export function splitByFit<T extends Sized & Origin>(items: readonly T[], format: PlatformId, kind: string, measured: Readonly<Record<string, number>>): { fit: T[]; other: T[]; near: number } {
  const fit: T[] = [];
  const near: T[] = [];
  const far: T[] = [];
  for (const c of items) {
    const r = ratioOf(c, measured);
    const shaped = r === null || fitsBox(r, format, kind);
    (!shaped ? far : rightConsole(c, format) ? fit : near).push(c);
  }
  return { fit, other: [...near, ...far], near: near.length };
}
