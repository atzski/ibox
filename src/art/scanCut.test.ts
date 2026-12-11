import { describe, expect, it } from "vitest";
import { findSpine, spineNeedsRotation, trimMargins, type Pixels } from "./scanCut";

type RGB = [number, number, number];

/** Image synthétique : `paint(x, y)` donne la couleur de chaque pixel. */
function image(width: number, height: number, paint: (x: number, y: number) => RGB): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  return { data, width, height };
}

/** Illustration bruitée (pas une marge) : dégradé + grain pseudo-aléatoire. */
const art = (base: RGB) => (x: number, y: number): RGB => {
  const n = ((x * 73856093) ^ (y * 19349663)) & 15;
  return [base[0] + n - 8 + Math.round(20 * Math.sin(y / 9)), base[1] + n - 8, base[2] + Math.round(12 * Math.sin(x / 7))];
};

// scan GameCube : dos 136 | tranche 14 | face 136 (mm) → 286 px de large, 191 de haut
const EXPECTED = { backEnd: 136 / 286, frontStart: 150 / 286 };

/** Scan complet dos | tranche | face avec la tranche entre `s0` et `s1` (px). */
function scan(width: number, height: number, s0: number, s1: number): Pixels {
  const back = art([60, 90, 150]);
  const spine = art([200, 40, 40]);
  const front = art([40, 150, 80]);
  return image(width, height, (x, y) => (x < s0 ? back(x, y) : x < s1 ? spine(x, y) : front(x, y)));
}

describe("trimMargins : marges de numérisation", () => {
  it("scan propre : rien n'est retiré", () => {
    const crop = trimMargins(scan(286, 191, 136, 150));
    expect(crop).toEqual({ x0: 0, x1: 1, y0: 0, y1: 1 });
  });

  it("marges blanches et noires retirées, l'illustration intacte", () => {
    const inner = scan(286, 191, 136, 150);
    // 10 px de blanc à gauche et en haut, 6 px de noir à droite et en bas
    const framed = image(302, 207, (x, y) => {
      if (x < 10 || y < 10) return [255, 255, 255];
      if (x >= 296 || y >= 201) return [0, 0, 0];
      const i = ((y - 10) * 286 + (x - 10)) * 4;
      return [inner.data[i], inner.data[i + 1], inner.data[i + 2]];
    });
    const crop = trimMargins(framed);
    expect(crop.x0 * 302).toBeCloseTo(10, 0);
    expect(crop.x1 * 302).toBeCloseTo(296, 0);
    expect(crop.y0 * 207).toBeCloseTo(10, 0);
    expect(crop.y1 * 207).toBeCloseTo(201, 0);
  });

  it("une illustration à fond noir n'est pas mangée au-delà de la limite", () => {
    const dark = image(200, 200, (x, y) => (x < 60 ? [5, 5, 5] : art([90, 90, 160])(x, y)));
    expect(trimMargins(dark).x0).toBeLessThanOrEqual(0.08);
  });
});

describe("findSpine : bords de la tranche", () => {
  it("scan propre : les deux bords trouvés là où on les attend", () => {
    const cut = findSpine(scan(286, 191, 136, 150), EXPECTED);
    expect(cut.detected).toBe(true);
    expect(cut.backEnd * 286).toBeCloseTo(136, 0);
    expect(cut.frontStart * 286).toBeCloseTo(150, 0);
  });

  it("tranche décentrée et plus large que prévu : la découpe suit l'image", () => {
    const cut = findSpine(scan(286, 191, 129, 151), EXPECTED);
    expect(cut.detected).toBe(true);
    expect(cut.backEnd * 286).toBeCloseTo(129, 0);
    expect(cut.frontStart * 286).toBeCloseTo(151, 0);
  });

  it("avec des marges : les bords sont trouvés dans la zone utile", () => {
    const inner = scan(286, 191, 140, 154);
    const framed = image(306, 191, (x, y) => {
      if (x < 12 || x >= 298) return [250, 250, 250];
      const i = (y * 286 + (x - 12)) * 4;
      return [inner.data[i], inner.data[i + 1], inner.data[i + 2]];
    });
    const crop = trimMargins(framed);
    const cut = findSpine(framed, EXPECTED, crop);
    expect(cut.detected).toBe(true);
    expect(cut.backEnd * 306).toBeCloseTo(152, 0);
    expect(cut.frontStart * 306).toBeCloseTo(166, 0);
  });

  it("illustration continue (pas de bord net) : découpe attendue en repli", () => {
    const flat = image(286, 191, art([120, 120, 120]));
    const cut = findSpine(flat, EXPECTED);
    expect(cut.detected).toBe(false);
    expect(cut.backEnd).toBeCloseTo(EXPECTED.backEnd, 5);
    expect(cut.frontStart).toBeCloseTo(EXPECTED.frontStart, 5);
  });
});

describe("tranche couchée", () => {
  it("plus large que haute : tournée", () => {
    expect(spineNeedsRotation(1124, 96)).toBe(true);
    expect(spineNeedsRotation(96, 1124)).toBe(false);
  });
});
