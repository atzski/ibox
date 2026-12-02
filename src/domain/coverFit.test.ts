import { describe, expect, it } from "vitest";
import { PLATFORMS } from "./platforms";
import { expectedAspects, fitsBox, hasDisc, ratioOf, rightConsole, splitByFit } from "./coverFit";

const img = (url: string, width: number | null = null, height: number | null = null) => ({ url, width, height });

describe("proportions des images et de la boîte", () => {
  it("chaque console a des proportions attendues pour la face, le dos, la tranche et le scan complet", () => {
    for (const p of PLATFORMS) {
      for (const kind of ["front", "back", "spine", "full"]) {
        const e = expectedAspects(p.id, kind);
        expect(e.length, `${p.id} ${kind}`).toBeGreaterThan(0);
        for (const a of e) expect(a, `${p.id} ${kind}`).toBeGreaterThan(0);
      }
      // la jaquette à plat de la console convient toujours à sa propre boîte
      expect(fitsBox(p.layout.coverAspect, p.id, "front"), p.id).toBe(true);
      expect(fitsBox(p.layout.coverAspect, p.id, "back"), p.id).toBe(true);
    }
  });

  it("une grille PC (600 × 900) va aux boîtiers DVD, pas aux boîtes larges ou carrées", () => {
    const grid = 600 / 900;
    for (const id of ["pc", "ps2", "xbox", "xbox360", "gamecube", "wii", "switch", "nes", "megadrive"]) expect(fitsBox(grid, id, "front"), id).toBe(true);
    for (const id of ["ds", "3ds", "n64", "snes", "gb", "gbc", "ps1", "dreamcast", "ps4", "ps5", "xboxseries"]) expect(fitsBox(grid, id, "front"), id).toBe(false);
  });

  it("une grille carrée va aux boîtes presque carrées", () => {
    for (const id of ["ds", "3ds", "gb", "gbc", "gba"]) expect(fitsBox(1, id, "front"), id).toBe(true);
    for (const id of ["pc", "switch", "n64", "psp"]) expect(fitsBox(1, id, "front"), id).toBe(false);
    // boîtier cristal : le livret carré est la vraie face ; le dos, lui, est plus large
    for (const id of ["ps1", "dreamcast"]) {
      expect(fitsBox(1, id, "front"), id).toBe(true);
      expect(fitsBox(1, id, "back"), id).toBe(false);
      expect(fitsBox(1.17, id, "back"), id).toBe(true);
    }
  });

  // proportions médianes de vraies faces LaunchBox (8 par région et par console, 02/12/2026)
  it("les vraies boîtes européennes et américaines de chaque console vont à sa boîte", () => {
    const real: Record<string, [number, number]> = {
      gamecube: [0.71, 0.71], wii: [0.71, 0.71], wiiu: [0.71, 0.71], ds: [1.12, 1.13], "3ds": [1.13, 1.12], n64: [1.42, 1.43], snes: [1.42, 1.37], nes: [0.71, 0.73],
      gb: [1, 1], gbc: [1.02, 1], gba: [1.01, 1.12], switch: [0.62, 0.62], switch2: [0.61, 0.61], ps1: [1, 1], ps2: [0.7, 0.71], psp: [0.59, 0.58], ps3: [0.87, 0.87],
      ps4: [0.8, 0.81], ps5: [0.8, 0.8], xbox: [0.71, 0.71], xbox360: [0.71, 0.73], xboxseries: [0.77, 0.78], mastersystem: [0.71, 0.72], megadrive: [0.71, 0.73],
      gamegear: [0.72, 0.71], saturn: [0.65, 0.6], dreamcast: [1.01, 1], atari2600: [0.73, 0.73], jaguar: [0.73, 0.72], pc: [0.77, 0.71],
    };
    for (const p of PLATFORMS) if (p.id !== "android") expect(real[p.id], p.id).toBeDefined();
    for (const [id, ratios] of Object.entries(real)) for (const r of ratios) expect(fitsBox(r, id, "front"), `${id} ${r}`).toBe(true);
  });

  it("recommandée : bonne console et bon format ; le reste suit, au bon format d'abord", () => {
    const c = (url: string, w: number, console: string | null, provider = "launchbox") => ({ ...img(url, w, 1000), console, provider });
    const { fit, other, near } = splitByFit([c("wii", 710, "wii"), c("grille", 667, "pc", "steamgriddb"), c("large", 1400, "ps2"), c("ps2", 705, "ps2"), c("iidb?", 700, null, "iidb"), c("libre", 700, null, "libretro")], "ps2", "front", {});
    expect(fit.map((x) => x.url)).toEqual(["ps2", "libre"]);
    expect(other.map((x) => x.url)).toEqual(["wii", "grille", "iidb?", "large"]);
    expect(near).toBe(3);
    expect(rightConsole({ console: "pc" }, "android")).toBe(true);
    expect(rightConsole({ console: "xboxone" }, "xboxseries")).toBe(true);
    expect(rightConsole({ console: "xboxone" }, "xbox")).toBe(false);
  });

  it("tranche debout, galette ronde, scan complet à la largeur de deux faces", () => {
    expect(fitsBox(0.08, "ps2", "spine")).toBe(true);
    expect(fitsBox(0.2, "n64", "spine")).toBe(true);
    expect(fitsBox(8, "ps2", "spine")).toBe(false); // tranche scannée couchée
    expect(fitsBox(1, "ps2", "disc")).toBe(true);
    expect(fitsBox(1.5, "ps2", "disc")).toBe(false);
    expect(fitsBox((2 * 136 + 14) / 191, "wii", "full")).toBe(true);
    expect(fitsBox(136 / 191, "wii", "full")).toBe(false); // une face seule n'est pas un scan complet
  });

  it("les types sans boîte (logo, fond) ne sont jamais écartés", () => {
    expect(expectedAspects("pc", "logo")).toEqual([]);
    expect(fitsBox(3.1, "pc", "hero")).toBe(true);
    expect(fitsBox(0, "pc", "front")).toBe(false);
  });

  it("disque : seulement les consoles dont le boîtier en contient un", () => {
    for (const id of ["gamecube", "wii", "ps1", "ps2", "psp", "xbox", "saturn", "dreamcast", "pc"]) expect(hasDisc(id), id).toBe(true);
    for (const id of ["nes", "snes", "n64", "gb", "gba", "megadrive", "ds", "3ds", "switch"]) expect(hasDisc(id), id).toBe(false);
  });

  it("range d'abord ce qui va à la boîte, en gardant l'ordre des sources", () => {
    const items = [img("grille", 600, 900), img("ds-eu"), img("pas-mesuree"), img("carree", 1024, 1024), img("ds-us")];
    const measured = { "ds-eu": 137 / 125, "ds-us": 0.7 };
    const { fit, other } = splitByFit(items, "ds", "front", measured);
    expect(fit.map((c) => c.url)).toEqual(["ds-eu", "pas-mesuree", "carree"]);
    expect(other.map((c) => c.url)).toEqual(["grille", "ds-us"]);
    expect(ratioOf(items[0], measured)).toBeCloseTo(2 / 3);
    expect(ratioOf(items[2], measured)).toBeNull();
  });

  it("repli : rien au format, tout part dans « autres formats »", () => {
    const { fit, other } = splitByFit([img("a", 600, 900), img("b", 660, 930)], "n64", "front", {});
    expect(fit).toEqual([]);
    expect(other).toHaveLength(2);
  });
});
