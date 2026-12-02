import { describe, expect, it } from "vitest";
import { loopEnd } from "./music";

describe("deux pistes d'un pack", () => {
  it("presque la même durée : une fin de boucle commune, elles restent calées", () => {
    expect(loopEnd(145.66, 146.23)).toBe(145.66);
    expect(loopEnd(90, 90)).toBe(90);
  });
  it("durées sans rapport : chacune boucle à sa fin", () => {
    expect(loopEnd(90, 140)).toBe(0);
  });
});
