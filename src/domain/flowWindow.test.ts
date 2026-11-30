import { describe, expect, it } from "vitest";
import { MAX_WINDOW, MIN_WINDOW, edgeSlot, flowFov, flowWindow, rowPoses, rowReach, rowReference, slotPose } from "./flowWindow";

// boîtier GameCube (référence de l'étagère) et cartouche Super Nintendo, plus large que haute
const GC = { bw: 1.36, bh: 1.91, bd: 0.14, share: 0.46 };
const SNES = { bw: 1.42, bh: 1.25, bd: 0.1, share: 0.46 };

describe("carrousel 3D selon le format de la vue", () => {
  it("place les boîtiers symétriquement, la sélection en avant", () => {
    expect(slotPose(0, 1, 0.1).z).toBeGreaterThan(0);
    expect(slotPose(3, 1, 0.1).x).toBeCloseTo(-slotPose(-3, 1, 0.1).x);
    expect(slotPose(2, 1, 0.1, true).x).toBeLessThan(slotPose(2, 1, 0.1).x);
  });

  it("garde le champ vertical : un boîtier occupe la même part de la hauteur", () => {
    const fov = flowFov(1.91, 7.5 * 1.36, 0.46);
    expect(fov).toBeGreaterThan(10);
    expect(fov).toBeLessThan(40);
  });

  it("en 16:9, la rangée touche le bord au dixième boîtier : rien ne change", () => {
    expect(edgeSlot({ ...GC, aspect: 2.4 })).toBe(10);
    expect(flowWindow({ ...GC, aspect: 2.4 })).toBe(MIN_WINDOW);
    expect(flowWindow({ ...GC, aspect: 1.9 })).toBe(MIN_WINDOW);
  });

  it("monte plus de boîtiers sur un écran large, jusqu'au plafond", () => {
    const wide = flowWindow({ ...GC, aspect: 3.3 });
    expect(wide).toBeGreaterThan(MIN_WINDOW);
    expect(wide).toBeLessThanOrEqual(MAX_WINDOW);
    expect(flowWindow({ ...GC, aspect: 6 })).toBe(MAX_WINDOW);
  });

  it("croît avec la largeur de la vue", () => {
    let last = 0;
    for (const aspect of [1.5, 2, 2.5, 3, 3.5, 4]) {
      const d = edgeSlot({ ...GC, aspect });
      expect(d).toBeGreaterThanOrEqual(last);
      last = d;
    }
    // cartouche plus basse : la caméra recule moins, moins de boîtiers pour le même format
    expect(edgeSlot({ ...SNES, aspect: 3.3 })).toBeLessThan(edgeSlot({ ...GC, aspect: 3.3 }));
  });

  it("rangée d'une seule taille : les places d'avant", () => {
    const sizes = Array.from({ length: 9 }, () => ({ width: GC.bw, depth: GC.bd }));
    const offsets = sizes.map((_, i) => i - 4);
    for (const tight of [false, true]) {
      const poses = rowPoses(sizes, offsets, GC.bw, GC.bd, tight);
      poses.forEach((p, i) => {
        const want = slotPose(offsets[i]!, GC.bw, GC.bd, tight);
        expect(p!.x).toBeCloseTo(want.x);
        expect(p!.z).toBeCloseTo(want.z);
        expect(p!.ry).toBeCloseTo(want.ry);
      });
    }
  });

  it("rangée mêlée : une grosse boîte n'écarte que ses voisins, et la rangée reste symétrique", () => {
    const dvd = { width: 1.35, depth: 0.14 }, n64 = { width: 1.8, depth: 0.37 };
    const sizes = [dvd, dvd, dvd, dvd, dvd, n64, dvd];
    const offsets = sizes.map((_, i) => i - 2);
    const poses = rowPoses(sizes, offsets, 1.35, 0.14);
    // les deux voisins de la sélection, identiques, à égale distance
    expect(poses[1]!.x).toBeCloseTo(-poses[3]!.x);
    // l'écart normal entre deux boîtiers de DVD, plus grand autour de la boîte
    const step = poses[4]!.x - poses[3]!.x;
    expect(poses[5]!.x - poses[4]!.x).toBeGreaterThan(step);
    expect(poses[6]!.x - poses[5]!.x).toBeGreaterThan(step);
  });

  it("rangée qui boucle : les places suivent les écarts, pas l'ordre de la liste", () => {
    const sizes = Array.from({ length: 6 }, () => ({ width: 1, depth: 0.1 }));
    const poses = rowPoses(sizes, [0, 1, 2, null, -2, -1], 1, 0.1, true);
    expect(poses[5]!.x).toBeCloseTo(-poses[1]!.x);
    expect(poses[4]!.x).toBeCloseTo(-poses[2]!.x);
    expect(poses[3]).toBeNull();
  });

  it("référence d'une rangée mêlée : la taille la plus courante, la plus grande hauteur", () => {
    const dvd = { width: 1.35, height: 1.9, depth: 0.14 }, n64 = { width: 1.8, height: 1.3, depth: 0.37 };
    const a = rowReference([n64, dvd, dvd]);
    const b = rowReference([dvd, dvd, n64]);
    expect(a).toEqual(b);
    expect(a.width).toBe(1.35);
    expect(a.height).toBe(1.9);
    expect(rowReference([n64, { ...dvd, height: 2 }]).height).toBe(2);
  });

  it("portée de la rangée : jusqu'au bord, sauf au-delà du plafond", () => {
    expect(rowReach({ ...GC, aspect: 2.4 }, flowWindow({ ...GC, aspect: 2.4 }))).toBe(1);
    const wide = { ...GC, aspect: 7, share: 0.66, tight: true };
    const reach = rowReach(wide, flowWindow(wide));
    expect(reach).toBeLessThan(1);
    expect(reach).toBeGreaterThan(0.5);
  });

  it("vue sans taille : la valeur d'avant", () => {
    expect(flowWindow({ ...GC, aspect: 0 })).toBe(MIN_WINDOW);
  });
});
