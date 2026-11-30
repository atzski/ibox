import { describe, expect, it } from "vitest";
import { bandLabels, bandStamp, isDefaultBand, mediaMention, type PcBand } from "./pcBand";
import { withBands } from "@/services/library";
import type { Game } from "./types";

const steam = { id: 1, source: "steam", externalId: "1", launchKind: "protocol", preferred: true } as NonNullable<Game["pcInstalls"]>[number];
const pc = (pcBand?: PcBand) => ({ platformId: "pc", pcInstalls: [steam], pcBand });

describe("bandeau des boîtiers PC", () => {
  it("par défaut : PC, DVD-ROM et la boutique du jeu", () => {
    expect(bandLabels(pc())).toEqual({ mark: "PC", media: "DVD-ROM", store: "Steam" });
    expect(mediaMention(pc())).toBe("PC DVD-ROM");
  });

  it("retiré : rien à dessiner, la jaquette prend toute la face", () => {
    expect(bandLabels(pc({ hidden: true }))).toBeNull();
  });

  it("support et boutique au choix, ou aucun", () => {
    expect(bandLabels(pc({ media: "bluray", store: "gog" }))).toEqual({ mark: "PC", media: "Blu-ray", store: "GOG" });
    expect(bandLabels(pc({ media: "none", store: "none" }))).toEqual({ mark: "PC", media: null, store: null });
    expect(mediaMention(pc({ media: "cd" }))).toBe("PC CD-ROM");
    expect(mediaMention(pc({ media: "none" }))).toBe("PC");
  });

  it("une application Android garde son bandeau", () => {
    expect(bandLabels({ platformId: "android", pcInstalls: [], pcBand: { hidden: true } })?.mark).toBe("ANDROID");
  });

  it("clé de cache : vide par défaut, change avec le réglage", () => {
    expect(isDefaultBand({ media: "dvd", store: "auto" })).toBe(true);
    expect(bandStamp(undefined)).toBe("");
    expect(bandStamp({ hidden: true })).not.toBe(bandStamp({ media: "cd" }));
  });

  it("la bibliothèque pose le réglage sur les seuls jeux PC concernés", () => {
    const games = [{ id: "a", platformId: "pc" }, { id: "b", platformId: "pc" }, { id: "c", platformId: "ds" }] as Game[];
    const out = withBands(games, { a: { hidden: true }, c: { hidden: true } });
    expect(out[0].pcBand).toEqual({ hidden: true });
    expect(out[1]).toBe(games[1]);
    expect(out[2]).toBe(games[2]);
  });
});
