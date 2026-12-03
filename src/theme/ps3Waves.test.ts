import { describe, expect, it } from "vitest";
import { nightPart, WAVE_COLORS, waveField } from "./ps3Waves";

const at = (h: number, m = 0, month = 11) => new Date(2026, month, 3, h, m);

describe("vague dynamique (thème PS3)", () => {
  it("nuit noire, plein jour, et passage progressif", () => {
    expect([nightPart(at(1)), nightPart(at(12)), nightPart(at(18)), nightPart(at(23))]).toEqual([1, 0, 0, 1]);
    expect(nightPart(at(19, 25))).toBeGreaterThan(0.2);
    expect(nightPart(at(19, 25))).toBeLessThan(0.8);
  });
  it("couleur du mois ou coloris choisi", () => {
    expect(WAVE_COLORS).toHaveLength(13);
    expect(waveField(0, at(12))).toEqual(waveField(12, at(12)));
    expect(waveField(0, at(12, 0, 0))).toEqual(waveField(1, at(12)));
    expect(waveField(8, at(12))).toHaveLength(15);
  });
});
