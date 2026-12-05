import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { assembleApng, chunks, crc32, isApng } from "./apng";

/** Petit PNG RGBA uni (comme ceux de canvas.toBlob). */
function png(width: number, height: number, rgba = [255, 0, 0, 255], colorType = 6): Uint8Array {
  const row = [0, ...Array.from({ length: width }, () => rgba).flat()];
  const raw = Uint8Array.from(Array.from({ length: height }, () => row).flat());
  const part = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width); v.setUint32(4, height);
  ihdr.set([8, colorType, 0, 0, 0], 8);
  const parts = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), part("IHDR", ihdr), part("IDAT", deflateSync(raw)), part("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

describe("PNG animé des publications", () => {
  it("somme de contrôle PNG standard", () => {
    // valeur de référence : le morceau IEND de tout PNG
    expect(crc32(new TextEncoder().encode("IEND"))).toBe(0xae426082);
  });

  it("assemble une image complète puis des zones, numérotées dans l'ordre", () => {
    const out = assembleApng([
      { png: png(8, 6), x: 0, y: 0, delay: 100 },
      { png: png(3, 2, [0, 255, 0, 255]), x: 4, y: 3, delay: 60 },
      { png: png(3, 2, [0, 0, 255, 255]), x: 4, y: 3, delay: 60 },
    ]);
    expect(isApng(out)).toBe(true);
    const list = chunks(out);
    expect(list.map((c) => c.type)).toEqual(["IHDR", "acTL", "fcTL", "IDAT", "fcTL", "fdAT", "fcTL", "fdAT", "IEND"]);
    const seq = list.filter((c) => c.type === "fcTL" || c.type === "fdAT").map((c) => new DataView(c.data.buffer, c.data.byteOffset).getUint32(0));
    expect(seq).toEqual([0, 1, 2, 3, 4]);
    const actl = list[1].data;
    expect(new DataView(actl.buffer, actl.byteOffset).getUint32(0)).toBe(3);
    expect(new DataView(actl.buffer, actl.byteOffset).getUint32(4)).toBe(0); // boucle sans fin
    // chaque morceau garde un CRC juste
    const view = new DataView(out.buffer);
    for (let at = 8; at < out.length;) {
      const length = view.getUint32(at);
      expect(view.getUint32(at + 8 + length)).toBe(crc32(out.subarray(at + 4, at + 8 + length)));
      at += 12 + length;
    }
  });

  it("un PNG ordinaire n'est pas animé", () => {
    expect(isApng(png(4, 4))).toBe(false);
    expect(isApng(new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it("refuse une zone hors de la toile ou un format différent", () => {
    expect(() => assembleApng([{ png: png(8, 6), x: 0, y: 0, delay: 100 }, { png: png(4, 4), x: 6, y: 0, delay: 50 }])).toThrow();
    expect(() => assembleApng([{ png: png(8, 6), x: 0, y: 0, delay: 100 }, { png: png(2, 2, [0, 0, 0], 2), x: 0, y: 0, delay: 50 }])).toThrow();
  });
});
