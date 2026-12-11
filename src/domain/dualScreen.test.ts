import { describe, expect, it } from "vitest";
import { SCREEN_LAYOUTS, hasScreenChoice, isScreenLayout, layoutRects, type Rect } from "./dualScreen";

const inside = (r: Rect) => r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.w <= 1 + 1e-9 && r.y + r.h <= 1 + 1e-9;
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9 && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9;

describe("disposition des deux écrans", () => {
  it("ne concerne que melonDS et Azahar", () => {
    expect(hasScreenChoice("melonds")).toBe(true);
    expect(hasScreenChoice("azahar")).toBe(true);
    expect(hasScreenChoice("retroarch")).toBe(false);
    expect(hasScreenChoice(undefined)).toBe(false);
    expect(isScreenLayout("large")).toBe(true);
    expect(isScreenLayout("hybride")).toBe(false);
  });

  it.each(["ds", "3ds"])("aperçus dans le cadre, sans chevauchement, aux bonnes proportions (%s)", (platform) => {
    for (const { id } of SCREEN_LAYOUTS) {
      const { top, bottom } = layoutRects(id, platform);
      expect(inside(top), `${id} haut`).toBe(true);
      // proportions réelles : 4:3 (DS), 5:3 (haut de la 3DS), dans un cadre 16:9
      expect((top.w * 16) / (top.h * 9)).toBeCloseTo(platform === "3ds" ? 5 / 3 : 4 / 3);
      if (id === "single" || id === "two") {
        expect(bottom).toBeUndefined();
        continue;
      }
      expect(bottom && inside(bottom), `${id} bas`).toBe(true);
      expect(overlap(top, bottom!), id).toBe(false);
      expect((bottom!.w * 16) / (bottom!.h * 9)).toBeCloseTo(4 / 3);
    }
  });

  it("le grand écran de jeu est bien le plus grand", () => {
    const { top, bottom } = layoutRects("large", "ds");
    expect(top.h).toBeGreaterThan(bottom!.h * 2);
  });
});
