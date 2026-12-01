import { describe, expect, it } from "vitest";
import { shortest } from "./FlightLayer";

describe("vol du boîtier : rotation par le plus court chemin", () => {
  it("ne rejoue pas les tours accumulés par la visionneuse (tourbillon au retour sur l'accueil)", () => {
    // 7 tours et un peu plus : il reste moins d'un demi-tour à faire
    expect(shortest(7 * 2 * Math.PI + 0.3)).toBeCloseTo(0.3);
    expect(shortest(-5 * 2 * Math.PI - 0.4)).toBeCloseTo(-0.4);
    expect(Math.abs(shortest(123.456))).toBeLessThanOrEqual(Math.PI);
  });

  it("garde les petits écarts tels quels", () => {
    expect(shortest(0.2)).toBeCloseTo(0.2);
    expect(shortest(-1.2)).toBeCloseTo(-1.2);
  });
});
