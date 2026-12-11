import { describe, expect, it } from "vitest";
import { cleanGameArt, isTileArt } from "./homeTiles";

describe("personnalisation d'une case Jeu", () => {
  it("garde les adresses https et les mots-clés prévus", () => {
    expect(cleanGameArt({ bg: "color", logo: "none", logoSize: "l", icon: "https://a.b/i.png", jacket: "https://a.b/j.png" }))
      .toEqual({ bg: "color", logo: "none", logoSize: "l", icon: "https://a.b/i.png", jacket: "https://a.b/j.png" });
  });
  it("refuse le reste (http, data, script, mot-clé d'un autre champ)", () => {
    expect(cleanGameArt({ bg: "none", logo: "color", icon: "http://a.b/i.png", jacket: "data:image/png;base64,AA", logoSize: "xl" })).toEqual({});
    expect(isTileArt("javascript:alert(1)")).toBe(false);
    expect(isTileArt(`https://a.b/${"x".repeat(3000)}`)).toBe(false);
  });
  it("fond et logo du PC : gardés dans la disposition, pas dans un partage", () => {
    const pc = "data:image/webp;base64,AAAA";
    expect(cleanGameArt({ bg: pc, logo: pc }, true)).toEqual({ bg: pc, logo: pc });
    expect(cleanGameArt({ bg: pc, logo: pc })).toEqual({});
    expect(cleanGameArt({ icon: pc, jacket: pc }, true)).toEqual({});
  });
});
