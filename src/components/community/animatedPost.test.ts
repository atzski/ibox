import { describe, expect, it } from "vitest";
import { animatedRegion, MAX_FRAMES, MAX_LOOP_MS, timeline } from "./animatedPost";
import type { Sticker, StickerSource } from "./drawing";

const gif = (n: number, delay: number): StickerSource => ({ frames: Array.from({ length: n }, () => ({}) as CanvasImageSource), width: 100, height: 50, delays: Array(n).fill(delay) });
const still: StickerSource = { frames: [{} as CanvasImageSource], width: 100, height: 100 };
const sticker = (src: number, x = 200, y = 100, rotation = 0): Sticker => ({ id: src, src, x, y, width: 100, frame: 0, rotation });

describe("publication avec GIF animés", () => {
  it("sans GIF animé : rien à animer", () => {
    expect(timeline([sticker(1)], new Map([[1, still]]))).toEqual([]);
    expect(animatedRegion([sticker(1)], new Map([[1, still]]), { width: 800, height: 600 })).toBeNull();
  });

  it("une boucle du GIF, une image par pose", () => {
    const moments = timeline([sticker(1)], new Map([[1, gif(4, 100)]]));
    expect(moments.map((m) => m.at)).toEqual([0, 100, 200, 300]);
    expect(moments.reduce((n, m) => n + m.delay, 0)).toBe(400);
  });

  it("images identiques fusionnées, boucle et nombre d'images bornés", () => {
    // pas de 40 ms, GIF à 200 ms : une image tous les 200 ms seulement
    const merged = timeline([sticker(1), sticker(2)], new Map([[1, gif(2, 200)], [2, gif(10, 40)]]));
    expect(merged.reduce((n, m) => n + m.delay, 0)).toBe(400);
    const long = timeline([sticker(1)], new Map([[1, gif(500, 40)]]));
    expect(long.length).toBeLessThanOrEqual(MAX_FRAMES);
    expect(Math.round(long.reduce((n, m) => n + m.delay, 0))).toBe(MAX_LOOP_MS);
    expect(timeline([sticker(1)], new Map([[1, gif(8, 50)]]), 2).length).toBe(4);
  });

  it("zone des GIF animés, rotation comprise, dans la toile", () => {
    const sources = new Map([[1, gif(3, 80)], [2, still]]);
    expect(animatedRegion([sticker(1), sticker(2, 700, 500)], sources, { width: 800, height: 600 })).toEqual({ x: 148, y: 73, w: 104, h: 54 });
    const turned = animatedRegion([sticker(1, 200, 100, 90)], sources, { width: 800, height: 600 })!;
    expect([turned.w, turned.h]).toEqual([54, 104]);
    expect(animatedRegion([sticker(1, 10, 10)], sources, { width: 800, height: 600 })).toEqual({ x: 0, y: 0, w: 62, h: 37 });
  });
});
