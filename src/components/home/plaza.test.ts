import { describe, expect, it } from "vitest";
import type { Game } from "@/domain/types";
import { crowd, keepSpots, known, PLAZA_CENTER, PLAZA_FRIEND_SPOTS, PLAZA_SPOTS, plazaGames, stroll, walk } from "./plaza";

const game = (id: string, more: Partial<Game> = {}) => ({ id, title: id, platformId: "wiiu", addedAt: "2026-01-01", ...more }) as Game;

describe("la place", () => {
  it("jeux tirés au hasard : huit au plus, sans doublon, stables pour un même tirage", () => {
    const list = Array.from({ length: 60 }, (_, i) => game(`g${i}`));
    const ids = (draw: number, l = list) => plazaGames(l, draw).map((g) => g.id);
    expect(new Set(ids(1234)).size).toBe(PLAZA_SPOTS.length);
    expect(ids(1234)).toEqual(ids(1234, [...list].reverse()));
    expect(ids(1234)).not.toEqual(ids(987654));
    // des identifiants qui se suivent ne sortent pas ensemble
    const spread = Array.from({ length: 40 }, (_, i) => ids(i * 7919 + 13).map((id) => Number(id.slice(1)))).map((l) => Math.max(...l) - Math.min(...l));
    expect(spread.reduce((a, b) => a + b) / spread.length).toBeGreaterThan(38);
    // sur beaucoup de tirages, presque toute la bibliothèque finit par passer
    expect(new Set(Array.from({ length: 60 }, (_, i) => ids(i * 7919 + 13)).flat()).size).toBeGreaterThan(50);
    expect(plazaGames([], 5)).toEqual([]);
  });

  it("les amis ont chacun leur place, sans se marcher dessus ni couvrir le joueur", () => {
    const all = [PLAZA_CENTER, ...PLAZA_FRIEND_SPOTS];
    for (const a of all) for (const b of all) if (a !== b) expect(Math.abs(a.x - b.x) >= 0.05 || Math.abs(a.y - b.y) >= 0.11).toBe(true);
  });

  it("un ami garde sa place quand l'ordre change, un nouveau prend la première libre", () => {
    const one = keepSpots(new Map(), ["a", "b", "c"]);
    expect([...one]).toEqual([["a", 0], ["b", 1], ["c", 2]]);
    const two = keepSpots(one, ["c", "d", "a"]);
    expect(Object.fromEntries(two)).toEqual({ a: 0, c: 2, d: 1 });
  });

  it("foule toujours la même, et qui tient dans la place", () => {
    expect(crowd(8, 8)).toEqual(crowd(8, 8));
    expect(crowd(8, 8)).toHaveLength(64);
    for (const p of crowd(8, 8)) {
      expect(p.tx).toBeGreaterThan(0);
      expect(p.tx).toBeLessThan(1);
      expect(p.ty).toBeLessThan(0.98);
    }
    expect(known("Camille", { x: 0.5, y: 0.5 }).shirt).toBe(known("Camille", { x: 0.1, y: 0.2 }).shirt);
  });

  it("la foule se balade : promeneurs partout, les autres dans leur coin, toujours sur la place", () => {
    const people = crowd(8, 8, 40);
    expect(people).toHaveLength(104);
    for (const p of people) { p.x = p.tx; p.y = p.ty; }
    const before = people.map((p) => p.x);
    let seed = 1;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let t = 0; t < 120; t += 0.1) for (const p of people) stroll(p, 0.1, r);
    expect(people.filter((p, i) => Math.abs(p.x - before[i]) > 0.001).length).toBeGreaterThan(90);
    for (const p of people) {
      expect(p.x).toBeGreaterThan(0.01);
      expect(p.x).toBeLessThan(0.99);
      expect(p.y).toBeLessThan(0.96);
      if (p.roam !== Infinity) expect(Math.hypot(p.x - p.hx!, p.y - p.hy!)).toBeLessThanOrEqual(0.0501);
    }
  });

  it("tout le monde arrive en quelques secondes, sans dépasser sa place", () => {
    const people = crowd(8, 8);
    let t = 0;
    for (; t < 10 && people.map((p) => walk(p, 1 / 60)).some(Boolean); t += 1 / 60);
    expect(t).toBeLessThan(7);
    for (const p of people) expect([p.x, p.y]).toEqual([p.tx, p.ty]);
  });
});
