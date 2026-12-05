import { describe, expect, it } from "vitest";
import { isWheelNotch, rowMask } from "./useScrollRow";

describe("molette sur les rangées", () => {
  it("cran de souris : la rangée défile ; pavé tactile : la page défile", () => {
    expect(isWheelNotch({ deltaMode: 0, deltaY: 100 })).toBe(true);
    expect(isWheelNotch({ deltaMode: 1, deltaY: 3 })).toBe(true);
    expect(isWheelNotch({ deltaMode: 0, deltaY: -120 })).toBe(true);
    expect(isWheelNotch({ deltaMode: 0, deltaY: 4 })).toBe(false);
    expect(isWheelNotch({ deltaMode: 0, deltaY: -18 })).toBe(false);
  });
});

describe("fondu des rangées de l'accueil", () => {
  it("aucun fondu quand tout tient", () => {
    expect(rowMask(false, false)).toBe("");
  });

  it("fondu seulement du côté où la rangée continue", () => {
    expect(rowMask(false, true)).toBe("linear-gradient(to right, black 0, black calc(100% - min(5rem, 10%)), transparent 100%)");
    expect(rowMask(true, false)).toBe("linear-gradient(to right, transparent 0, black min(5rem, 10%), black 100%)");
    expect(rowMask(true, true)).toContain("transparent 0, black min(5rem, 10%), black calc(100% - min(5rem, 10%)), transparent 100%");
  });
});
