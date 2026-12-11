import { describe, expect, it } from "vitest";
import type { Game } from "@/domain/types";
import { gameKey } from "@/services/profileSync";
import { onlineCandidates } from "./InviteOnline";

const game = (id: string, title: string, platformId: string, extra: Partial<Game> = {}) => ({ id, dbId: 1, title, platformId, ...extra }) as Game;

describe("onlineCandidates", () => {
  const games = [
    game("a", "Zelda", "snes"),
    game("b", "Mario", "snes"),
    game("c", "Halo", "pc"),
    game("d", "Sonic", "md", { missing: true }),
    game("e", "Metroid", "snes", { dbId: undefined }),
    game("f", "Tetris", "gb"),
  ];
  const keys = new Set(["Zelda", "Mario", "Halo", "Sonic", "Metroid"].map((t, i) => gameKey(["snes", "snes", "pc", "md", "snes"][i], t)));

  it("garde les jeux en commun lancés par RetroArch, présents et enregistrés, triés", () => {
    const found = onlineCandidates(games, keys, (g) => g.platformId !== "pc");
    expect(found.map((g) => g.title)).toEqual(["Mario", "Zelda"]);
  });
});
