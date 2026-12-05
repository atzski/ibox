import { describe, expect, it } from "vitest";
import { EMPTY_DOC, addPoint, frameAt, canRedo, canUndo, commit, current, fitSize, newHistory, redo, stickerAt, undo, type Doc } from "./drawing";
import { sniffType } from "./gifFrames";
import { asciiJson } from "@/services/community";

const stroke = (n: number): Doc["strokes"][number] => ({ tool: "marker", color: "#fff", size: 4, points: [{ x: n, y: n }] });

describe("outil de publication : historique", () => {
  it("annule, rétablit, et un nouveau geste efface ce qui pouvait être rétabli", () => {
    let h = newHistory();
    expect(canUndo(h)).toBe(false);
    h = commit(h, { ...EMPTY_DOC, strokes: [stroke(1)] });
    h = commit(h, { ...EMPTY_DOC, strokes: [stroke(1), stroke(2)] });
    expect(current(h).strokes).toHaveLength(2);
    h = undo(h);
    expect(current(h).strokes).toHaveLength(1);
    expect(canRedo(h)).toBe(true);
    h = redo(h);
    expect(current(h).strokes).toHaveLength(2);
    h = undo(undo(h));
    h = commit(h, { ...EMPTY_DOC, strokes: [stroke(9)] });
    expect(canRedo(h)).toBe(false);
    expect(current(undo(h)).strokes).toHaveLength(0);
  });

  it("un geste continu (même clé) ne compte que pour une étape", () => {
    let h = newHistory();
    const at = (x: number): Doc => ({ strokes: [], stickers: [{ id: 1, src: 1, x, y: 0, width: 10, frame: 0 }] });
    h = commit(h, at(0));
    for (let x = 1; x <= 20; x++) h = commit(h, at(x), "move:1");
    expect(h.past).toHaveLength(3);
    expect(current(h).stickers[0].x).toBe(20);
    expect(current(undo(h)).stickers[0].x).toBe(0);
    // après une annulation, la même clé ouvre une nouvelle étape
    h = commit(undo(h), at(5), "move:1");
    expect(current(undo(h)).stickers[0].x).toBe(0);
  });

  it("garde au plus 120 étapes", () => {
    let h = newHistory();
    for (let i = 0; i < 300; i++) h = commit(h, { ...EMPTY_DOC, strokes: [stroke(i)] });
    expect(h.past.length).toBeLessThanOrEqual(120);
    expect(current(h).strokes[0].points[0].x).toBe(299);
  });
});

describe("outil de publication : image et GIF", () => {
  it("réduit l'image publiée à 1600 points de large", () => {
    expect(fitSize(2560, 1440)).toEqual({ width: 1600, height: 900 });
    expect(fitSize(1280, 720)).toEqual({ width: 1280, height: 720 });
    expect(fitSize(0, 10)).toEqual({ width: 1, height: 1 });
  });

  it("trouve le GIF sous le curseur (le plus haut d'abord)", () => {
    const doc: Doc = { strokes: [], stickers: [
      { id: 1, src: 1, x: 100, y: 100, width: 100, frame: 0 },
      { id: 2, src: 2, x: 120, y: 100, width: 100, frame: 0 },
    ] };
    const sizes = new Map([[1, { width: 100, height: 50 }], [2, { width: 100, height: 100 }]]);
    expect(stickerAt(doc, { x: 110, y: 100 }, sizes)?.id).toBe(2);
    expect(stickerAt(doc, { x: 60, y: 100 }, sizes)?.id).toBe(1);
    // GIF 1 plus bas que large : 50 de haut, centré en 100
    expect(stickerAt(doc, { x: 60, y: 130 }, sizes)).toBeNull();
  });

  it("anime un GIF dans l'éditeur selon la durée de chaque image, en boucle", () => {
    const src = { frames: [{}, {}, {}] as unknown as CanvasImageSource[], width: 10, height: 10, delays: [100, 200, 100] };
    expect(frameAt(src, 0)).toBe(0);
    expect(frameAt(src, 150)).toBe(1);
    expect(frameAt(src, 350)).toBe(2);
    expect(frameAt(src, 400)).toBe(0);
    expect(frameAt({ ...src, frames: [src.frames[0]] }, 999)).toBe(0);
  });

  it("ignore les points trop proches d'un tracé", () => {
    const pts = addPoint(addPoint([], { x: 0, y: 0 }), { x: 0.5, y: 0.5 });
    expect(pts).toHaveLength(1);
    expect(addPoint(pts, { x: 3, y: 0 })).toHaveLength(2);
  });

  it("reconnaît le type d'une image à ses premiers octets", () => {
    const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(12).fill(0)]).buffer;
    expect(sniffType(bytes(0x47, 0x49, 0x46, 0x38))).toBe("image/gif");
    expect(sniffType(bytes(0x89, 0x50, 0x4e, 0x47))).toBe("image/png");
    expect(sniffType(bytes(0xff, 0xd8, 0xff))).toBe("image/jpeg");
    expect(sniffType(bytes(1, 2, 3))).toBeNull();
  });

  it("écrit la légende en JSON lisible dans un en-tête HTTP (ASCII seul)", () => {
    const caption = "Quel moment épique 🔥";
    const header = asciiJson({ caption, mentions: [] });
    expect([...header].every((c) => c.charCodeAt(0) >= 0x20 && c.charCodeAt(0) <= 0x7e)).toBe(true);
    expect(JSON.parse(header).caption).toBe(caption);
  });
});
