import { describe, expect, it } from "vitest";
import { filterPlatforms } from "./library";
import type { Game } from "@/domain/types";

const g = (id: string, platformId: string) => ({ id, platformId }) as unknown as Game;

describe("consoles masquées", () => {
  const games = [g("a", "wii"), g("b", "xbox360"), g("c", "pc"), g("d", "ps2")];
  it("garde tout sans réglage", () => {
    expect(filterPlatforms(games, undefined)).toBe(games);
    expect(filterPlatforms(games, [])).toBe(games);
  });
  it("retire les jeux des consoles masquées, PC compris", () => {
    expect(filterPlatforms(games, ["pc", "ps2"]).map((x) => x.id)).toEqual(["a", "b"]);
  });
});
