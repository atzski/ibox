import { describe, expect, it } from "vitest";
import { wallReportLines } from "./homeShareIO";

describe("bilan avant l'envoi dans le mur", () => {
  it("ne dit rien quand tout part", () => {
    expect(wallReportLines(null)).toEqual([]);
    expect(wallReportLines({ art: 0, wallpaper: false, shelf: false, tiles: [] })).toEqual([]);
  });
  it("dit ce qui reste et comment y remédier", () => {
    const lines = wallReportLines({ art: 2, wallpaper: true, shelf: false, tiles: ["a"] });
    expect(lines).toEqual([
      "Le fond est trop lourd : il ne partira pas avec l’accueil.",
      "2 images de décoration ou de collection sont trop lourdes : elles ne partiront pas.",
      "1 image de case Jeu est trop lourde : la case montrera sa jaquette.",
      "Le mur accepte 12 Mo d’images au plus pour tout l’accueil : allégez-les pour qu’elles partent toutes.",
    ]);
  });
});
