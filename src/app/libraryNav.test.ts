import { describe, expect, it } from "vitest";
import { neighborPlatform } from "./libraryNav";

describe("L1 / R1 dans la bibliothèque : console voisine", () => {
  const order = ["nes", "snes", "n64"];
  it("passe à la suivante et à la précédente, « Toutes les consoles » en tête, en boucle", () => {
    expect(neighborPlatform(order, "all", 1)).toBe("nes");
    expect(neighborPlatform(order, "nes", 1)).toBe("snes");
    expect(neighborPlatform(order, "n64", 1)).toBe("all");
    expect(neighborPlatform(order, "all", -1)).toBe("n64");
  });
  it("une seule console : rien à changer", () => {
    expect(neighborPlatform([], "all", 1)).toBeNull();
  });
});
