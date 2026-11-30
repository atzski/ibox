import { describe, expect, it } from "vitest";
import { isCutout, transparentShare } from "./alpha";
import { paletteOf } from "./assets";

/** Image RGBA de `w`×`h` : `inside(x, y)` donne la couleur, ou null pour un pixel transparent. */
function image(w: number, h: number, inside: (x: number, y: number) => [number, number, number] | null): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = inside(x, y);
      const i = (y * w + x) * 4;
      if (c) d.set([...c, 255], i);
      else d.set([0, 0, 0, 0], i);
    }
  return d;
}

// sprite jaune centré dans du vide (comme un Pokémon de Showdown)
const sprite = image(24, 32, (x, y) => (x > 7 && x < 16 && y > 9 && y < 22 ? [246, 206, 60] : null));
const photo = image(24, 32, () => [40, 90, 160]);

describe("images détourées", () => {
  it("reconnaît un fond transparent, pas une image opaque", () => {
    expect(transparentShare(sprite)).toBeGreaterThan(0.8);
    expect(isCutout(sprite)).toBe(true);
    expect(isCutout(photo)).toBe(false);
  });

  it("la palette d'un sprite ignore le vide transparent (lu comme du noir)", () => {
    const [top, bottom, accent] = paletteOf(sprite, 24, 32);
    // haut et bas de l'image sont vides : la couleur du sprite, pas du noir
    expect(top).toBe("#f6ce3c");
    expect(bottom).toBe("#f6ce3c");
    expect(accent).toBe("#f6ce3c");
  });

  it("une image entièrement transparente garde une palette neutre", () => {
    const empty = image(24, 32, () => null);
    expect(paletteOf(empty, 24, 32)[0]).toBe("#dddddd");
  });

  it("une image opaque garde sa palette d'avant", () => {
    expect(paletteOf(photo, 24, 32).slice(0, 2)).toEqual(["#285aa0", "#285aa0"]);
  });
});
