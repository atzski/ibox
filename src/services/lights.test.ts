import { describe, expect, it } from "vitest";
import { DEFAULT_LIGHTS, gameLightColor, lightRgb, lightTarget } from "./lights";

describe("lumières des sticks", () => {
  it("met la couleur à l'intensité voulue", () => {
    expect(lightRgb("#FF8000", 100)).toEqual([255, 128, 0]);
    expect(lightRgb("#FF8000", 50)).toEqual([128, 64, 0]);
    expect(lightRgb("pas une couleur", 100)).toEqual([255, 255, 255]);
  });

  it("suit la console du jeu seulement si demandé, et s'éteint", () => {
    const p = { ...DEFAULT_LIGHTS, color: "#3D8BFF" };
    expect(lightTarget(p, "#E60012")).toBe("#3D8BFF");
    expect(lightTarget({ ...p, follow: true }, "#E60012")).toBe("#E60012");
    expect(lightTarget({ ...p, follow: true }, null)).toBe("#3D8BFF");
    expect(lightTarget({ ...p, on: false }, "#E60012")).toBeNull();
  });

  it("donne sa couleur au fabricant de la console", () => {
    expect(gameLightColor("Nintendo", "#000000")).toBe("#E60012");
    expect(gameLightColor("Sony", "#000000")).toBe("#0070D1");
    expect(gameLightColor("SNK", "#123456")).toBe("#123456");
  });
});
