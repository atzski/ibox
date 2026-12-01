import { describe, expect, it } from "vitest";
import type { Game } from "@/domain/types";
import { orderFavorites } from "./library";

const g = (id: string) => ({ id }) as Game;

describe("ordre des favoris", () => {
  it("suit l'ordre choisi, les favoris absents de l'ordre à la fin dans leur ordre", () => {
    const games = [g("a"), g("b"), g("c"), g("d")];
    expect(orderFavorites(games, ["c", "a"]).map((x) => x.id)).toEqual(["c", "a", "b", "d"]);
  });

  it("sans ordre choisi, ne change rien ; un jeu retiré des favoris est simplement ignoré", () => {
    const games = [g("a"), g("b")];
    expect(orderFavorites(games, undefined)).toBe(games);
    expect(orderFavorites(games, ["z", "b"]).map((x) => x.id)).toEqual(["b", "a"]);
  });
});
