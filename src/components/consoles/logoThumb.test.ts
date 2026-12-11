import { describe, expect, it } from "vitest";
import { contentBox } from "./logoThumb";

/** Image RGBA w×h, transparente ou d'un aplat, où l'on peint des rectangles. */
function canvas(w: number, h: number, bg: [number, number, number, number] = [0, 0, 0, 0]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set(bg, i * 4);
  const fill = (x0: number, y0: number, x1: number, y1: number, c: [number, number, number, number]) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) d.set(c, (y * w + x) * 4);
  };
  return { d, fill };
}

describe("contentBox (logos centrés à l'œil)", () => {
  it("rogne les marges transparentes", () => {
    const { d, fill } = canvas(40, 20);
    fill(10, 8, 29, 15, [20, 20, 20, 255]);
    expect(contentBox(d, 40, 20)).toMatchObject({ minX: 10, maxX: 29, minY: 8, maxY: 15, tone: "dark" });
  });

  it("ignore une petite marque isolée (®) et une lueur pâle", () => {
    const { d, fill } = canvas(40, 30);
    fill(5, 12, 34, 25, [250, 250, 250, 255]);
    fill(36, 1, 36, 1, [250, 250, 250, 255]); // ® minuscule en haut à droite
    fill(5, 3, 34, 3, [250, 250, 250, 30]); // lueur presque transparente au-dessus
    expect(contentBox(d, 40, 30)).toMatchObject({ minX: 5, maxX: 34, minY: 12, maxY: 25, tone: "light" });
  });

  it("garde un bord fin mais attaché au logo (haut arrondi, jamais coupé)", () => {
    const { d, fill } = canvas(40, 30);
    fill(5, 10, 34, 25, [20, 20, 20, 255]);
    fill(18, 8, 21, 9, [20, 20, 20, 255]); // dôme étroit et léger, collé au corps du logo
    expect(contentBox(d, 40, 30)).toMatchObject({ minX: 5, maxX: 34, minY: 8, maxY: 25 });
  });

  it("logo posé sur un aplat : l'aplat compte comme fond", () => {
    const { d, fill } = canvas(30, 30, [255, 255, 255, 255]);
    fill(8, 4, 21, 13, [200, 0, 20, 255]);
    expect(contentBox(d, 30, 30)).toMatchObject({ minX: 8, maxX: 21, minY: 4, maxY: 13 });
  });

  it("image vide : rien", () => {
    expect(contentBox(canvas(8, 8).d, 8, 8)).toBeNull();
  });
});
