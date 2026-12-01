import { describe, expect, it } from "vitest";
import { HOME_BLUR, homeBlurPx } from "./homeBackgrounds";

describe("netteté de l'image de fond de l'accueil", () => {
  it("garde le réglage d'origine (2 px) quand rien n'est choisi", () => {
    expect(homeBlurPx(undefined)).toBe(2);
    expect(homeBlurPx("light")).toBe(2);
  });

  it("va du plus flou au plus net, en cinq niveaux", () => {
    expect(HOME_BLUR.map((b) => b.px)).toEqual([28, 14, 6, 2, 0]);
    expect(homeBlurPx("sharp")).toBe(0);
    expect(homeBlurPx("veryBlurred")).toBe(28);
  });
});
