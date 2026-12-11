import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { edgeProfile, findSpine, spineBounds, spineNeedsRotation, spineSource, trimMargins, type Pixels } from "./scanCut";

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

// ——— Scans réels (retour d'essai 1.0.65 : tranches de Pokémon Y et Super Mario Galaxy 2) ———

/** Image réelle de `testdata/` : RVB brut compressé, dimensions dans le nom (`nom.LxH.rgb.gz`). */
function real(name: string): Pixels {
  const [width, height] = name.match(/\.(\d+)x(\d+)\.rgb\.gz$/)!.slice(1).map(Number);
  const rgb = gunzipSync(readFileSync(fileURLToPath(new URL(`./testdata/${name}`, import.meta.url))));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += 3) {
    data[i * 4] = rgb[j];
    data[i * 4 + 1] = rgb[j + 1];
    data[i * 4 + 2] = rgb[j + 2];
    data[i * 4 + 3] = 255;
  }
  return { data, width, height };
}

/** Bords de la tranche du scan GameTDB réduit à 480 px (profil des ruptures : pics en 225 et 251). */
const EXPECTED_SMG2 = { backEnd: 226, frontStart: 252 };

/** Face de tranche du boîtier 3D (`ART_SIZE.spine`). */
const SPINE_FACE = 96 / 1124;

describe("tranches réelles", () => {
  it("Pokémon Y (3DS, LaunchBox) : rien n'est retiré, ni le logo 3DS en haut ni les bords blancs", () => {
    const p = real("pokemon-y-3ds-spine.77x800.rgb.gz");
    expect(spineBounds(p)).toEqual({ x0: 0, x1: 1, y0: 0, y1: 1 });
    // toute la largeur sur la face (l'ancienne découpe en gardait 75 %, centrée)
    const r = spineSource(77, 800, SPINE_FACE);
    expect(r).toMatchObject({ x: 0, w: 77 });
    expect(r.h).toBeGreaterThan(800 * 0.97);
  });

  it("Super Mario Galaxy 2 (Wii, LaunchBox) : la bande du dos collée à gauche est retirée, rien d'autre", () => {
    const p = real("mario-galaxy-2-wii-spine.163x2147.rgb.gz");
    const b = spineBounds(p);
    // bande du dos : colonnes 0 à 6 ; le fond blanc et le titre commencent juste après
    expect(b.x0 * 163).toBeGreaterThanOrEqual(6);
    expect(b.x0 * 163).toBeLessThanOrEqual(9);
    expect(b.x1).toBe(1);
    expect(b.y0).toBe(0);
    expect(b.y1).toBe(1);
    // plus aucune rupture franche dans la tranche gardée près du bord gauche
    const profile = edgeProfile(p, b);
    const from = Math.ceil(b.x0 * 163);
    expect(Math.max(...profile.slice(from, from + 20))).toBeLessThan(0.05);
    // la largeur gardée va entière sur la face, la hauteur à peine étirée
    const sw = 163 * (b.x1 - b.x0);
    expect(spineSource(sw, 2147, SPINE_FACE)).toMatchObject({ x: 0, y: 0, w: sw, h: 2147 });
  });

  it("Super Mario Galaxy 2 (Wii, scan complet GameTDB) : tranche trouvée entre le dos et la face", () => {
    const p = real("mario-galaxy-2-wii-full.480x319.rgb.gz");
    const crop = trimMargins(p);
    // proportions du boîtier Wii (fullScanSplit) : 14 mm sur 135 + 14 + 135
    const spine = 14 / 284;
    const cut = findSpine(p, { backEnd: (1 - spine) / 2, frontStart: (1 + spine) / 2 }, crop);
    expect(cut.detected).toBe(true);
    const px = (f: number) => f * 480;
    // bords mesurés sur l'image, à ±2 px
    expect(Math.abs(px(cut.backEnd) - EXPECTED_SMG2.backEnd)).toBeLessThanOrEqual(2);
    expect(Math.abs(px(cut.frontStart) - EXPECTED_SMG2.frontStart)).toBeLessThanOrEqual(2);
  });
});

describe("spineSource", () => {
  it("étire légèrement plutôt que de rogner les côtés, coupe le haut et le bas au-delà", () => {
    expect(spineSource(100, 1000, 0.1)).toEqual({ x: 0, y: 0, w: 100, h: 1000 });
    expect(spineSource(100, 1200, 0.1)).toEqual({ x: 0, y: 0, w: 100, h: 1200 });
    const tall = spineSource(100, 2000, 0.1);
    expect(tall.w).toBe(100);
    expect(tall.h).toBeCloseTo(1300);
    expect(tall.y).toBeCloseTo(350);
    const wide = spineSource(300, 1000, 0.1);
    expect(wide.h).toBe(1000);
    expect(wide.w).toBeCloseTo(130);
  });
});
