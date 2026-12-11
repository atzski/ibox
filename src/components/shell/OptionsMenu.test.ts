import { describe, expect, it } from "vitest";
import { menuPin } from "./OptionsMenu";

const screen = { width: 960, height: 540 };

describe("menu Y : où il se pose", () => {
  it("contre un élément de taille ordinaire (jaquette), tel quel", () => {
    expect(menuPin({ left: 100, top: 200, width: 80, height: 88 }, screen, 288)).toEqual({ left: 100, top: 200, width: 80, height: 88 });
  });

  it("au milieu d'un élément qui couvre l'écran (scène du haut de la Thor) : jamais hors de l'écran", () => {
    const pin = menuPin({ left: 0, top: 0, width: 960, height: 540 }, screen, 288);
    expect(pin.height).toBe(0);
    expect(pin.top).toBeGreaterThan(150);
    expect(pin.top).toBeLessThan(390);
    expect(pin.left).toBe(336);
  });

  it("un élément qui déborde de l'écran est d'abord ramené dedans", () => {
    const pin = menuPin({ left: -200, top: 300, width: 400, height: 900 }, screen, 288);
    expect(pin.top).toBeGreaterThanOrEqual(0);
    expect(pin.top).toBeLessThan(540);
    expect(pin.left).toBeGreaterThanOrEqual(0);
  });
});
