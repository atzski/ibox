import { describe, expect, it } from "vitest";
import { BACKDROP_STEPS, DEFAULT_BACKDROP, backdropLevel, backdropOpacity, clearGlassAlpha, glassAlpha, nearestStep } from "./backdropMix";

describe("visibilité des fonds", () => {
  it("niveau : défaut si absent, borné entre 0 et 1", () => {
    expect(backdropLevel(undefined)).toBe(DEFAULT_BACKDROP);
    expect(backdropLevel(Number.NaN)).toBe(DEFAULT_BACKDROP);
    expect(backdropLevel(-1)).toBe(0);
    expect(backdropLevel(3)).toBe(1);
    expect(BACKDROP_STEPS).toContain(DEFAULT_BACKDROP);
  });

  it("palier le plus proche pour la touche des Paramètres", () => {
    expect(nearestStep(undefined)).toBe(DEFAULT_BACKDROP);
    expect(nearestStep(0.05)).toBe(BACKDROP_STEPS[0]);
    expect(nearestStep(0.95)).toBe(1);
  });

  it("plus le réglage monte, plus l'image ressort et plus le verre s'éclaircit", () => {
    for (const kind of ["sheet", "fixed", "ambient", "cover", "pattern"] as const) {
      expect(backdropOpacity(kind, 1, false)).toBeGreaterThan(backdropOpacity(kind, 0.25, false));
      // la nuit, un peu moins lumineux
      expect(backdropOpacity(kind, 0.7, true)).toBeLessThan(backdropOpacity(kind, 0.7, false));
    }
    expect(glassAlpha(1)).toBeLessThan(glassAlpha(0));
  });

  it("fiche : l'illustration est nettement plus visible qu'avant la refonte (0,5)", () => {
    expect(backdropOpacity("sheet", DEFAULT_BACKDROP, false)).toBeGreaterThanOrEqual(0.75);
    expect(backdropOpacity("sheet", 1, false)).toBe(1);
  });

  it("verre : toujours assez dense pour lire sans flou, verre clair nettement plus léger", () => {
    for (const s of BACKDROP_STEPS) {
      expect(glassAlpha(s)).toBeGreaterThanOrEqual(0.55);
      expect(glassAlpha(s)).toBeLessThanOrEqual(0.9);
      expect(clearGlassAlpha(s)).toBeLessThan(glassAlpha(s) / 2);
    }
  });
});
