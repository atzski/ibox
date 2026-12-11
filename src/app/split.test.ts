import { describe, expect, it } from "vitest";
import { consoleEntries, consolePhoto, consoleRows, moveInGrid, splitEntries } from "./split";
import { useInetbox } from "@/services/inetbox";
import { useSettings } from "@/services/settings";
import { useLibrary } from "@/services/library";
import { writeCache } from "@/services/achievementsCache";
import type { Game } from "@/domain/types";

describe("menu du bas : croix dans la grille", () => {
  it("avance d'une case, d'une rangée, et s'arrête aux bords", () => {
    expect(moveInGrid(0, 7, "right", 3)).toBe(1);
    expect(moveInGrid(1, 7, "down", 3)).toBe(4);
    expect(moveInGrid(4, 7, "down", 3)).toBe(4); // rien sous la case 4 (7 cases)
    expect(moveInGrid(0, 7, "left", 3)).toBe(0);
    expect(moveInGrid(0, 7, "up", 3)).toBe(0);
  });
  it("gauche et droite ne changent pas de rangée", () => {
    expect(moveInGrid(2, 7, "right", 3)).toBe(2);
    expect(moveInGrid(3, 7, "left", 3)).toBe(3);
    expect(moveInGrid(6, 7, "right", 3)).toBe(6);
  });
  it("quatre colonnes par défaut, comme l'écran du bas", () => {
    expect(moveInGrid(1, 9, "down")).toBe(5);
    expect(moveInGrid(3, 9, "right")).toBe(3);
  });
});

describe("menu du bas (deux écrans)", () => {
  it("photo de la console, pas pour le PC", () => {
    expect(consolePhoto("snes")).toBe("/platforms/snes.webp");
    expect(consolePhoto("pc")).toBeUndefined();
  });

  it("iBox Community : quartier, amis, puis les amis en ligne (en jeu d'abord)", () => {
    useInetbox.setState({
      status: "online",
      friends: [
        { id: "a", displayName: "Alix", status: "online", gameTitle: null, platformId: null },
        { id: "b", displayName: "Bo", status: "offline", gameTitle: null, platformId: null },
        { id: "c", displayName: "Cy", status: "online", gameTitle: "Pong", platformId: "snes" },
      ],
    });
    const e = splitEntries("community");
    expect(e.map((x) => x.kind).filter((k) => k !== "communityTab")).toEqual(["friends", "friend", "friend"]);
    expect(e.find((x) => x.kind === "friends")?.sub).toBe("2 en ligne");
    expect(e.filter((x) => x.kind === "friend").map((x) => x.friendId)).toEqual(["c", "a"]);
  });

  it("iBox Community hors ligne : la case Amis le dit", () => {
    useInetbox.setState({ status: "offline", friends: [] });
    const friends = splitEntries("community").find((x) => x.kind === "friends");
    expect(friends?.sub).toBe("Hors ligne");
    expect(friends?.net).toBe("offline");
  });

  it("Succès : tous les jeux à succès, RetroAchievements et Steam mélangés, du plus récent au plus ancien", () => {
    useSettings.setState({ raUsername: "ana" });
    writeCache("ra-progress:ana", [
      { id: 1, title: "Vieux", consoleId: 3, console: "SNES", earned: 2, earnedHardcore: 2, total: 10, lastAt: "2026-01-01T00:00:00Z" },
      { id: 2, title: "Récent", consoleId: 3, console: "SNES", earned: 5, earnedHardcore: 5, total: 5, lastAt: "2026-12-01T00:00:00Z" },
      { id: 3, title: "Sans succès", consoleId: 3, console: "SNES", earned: 0, earnedHardcore: 0, total: 0 },
    ]);
    const steam = { id: "s", title: "Jeu Steam", platformId: "pc", media: [], pcInstalls: [{ source: "steam", externalId: "70" }] } as unknown as Game;
    useLibrary.setState({ realGames: [steam], games: [steam] });
    writeCache("steam-summary", [{ appid: 70, earned: 1, total: 4, lastAt: Date.parse("2026-06-01T00:00:00Z") / 1000 }]);
    const e = splitEntries("achievements");
    expect(e.map((x) => x.label)).toEqual(["Salle des trophées", "Récent", "Jeu Steam", "Vieux"]);
    expect(e[1].progress).toBe(1);
    expect(e[1].raId).toBe(2);
    expect(e[2].gameId).toBe("s");
    expect(e[1].color).toBe(e[3].color); // couleur de la console (SNES), pas le jaune des trophées
    useLibrary.setState({ games: [], realGames: [] });
  });

  it("Succès sans compte RetroAchievements : la salle des trophées seule", () => {
    useSettings.setState({ raUsername: "" });
    expect(splitEntries("achievements").map((x) => x.kind)).toEqual(["raHub"]);
  });

  it("accueil : les cases Application et Système passent dans le menu du bas, avec leur dessin", () => {
    useSettings.setState({
      homeLayout: {
        version: 1, hiddenCollections: [],
        tiles: [
          { id: "s", type: "system", size: "S", config: { system: "discord" } },
          { id: "a", type: "app", size: "S", config: { pkg: "org.videolan.vlc", label: "VLC" } },
        ],
      },
    });
    const e = splitEntries("home");
    expect(e.map((x) => [x.kind, x.label, x.art])).toEqual([["shortcut", "Discord", "discord"], ["shortcut", "VLC", "app"]]);
    expect(e[1].pkg).toBe("org.videolan.vlc");
    expect(e[0].color).toBe("#5865F2");
  });
});

describe("onglet Consoles : marques puis consoles (§46)", () => {
  const game = (id: string, platformId: string) => ({ id, platformId, title: id }) as unknown as import("@/domain/types").Game;
  it("consoles avec des jeux seulement, rangées par marque, iBox Platforms à part en dernier", () => {
    const games = [game("a", "ps2"), game("b", "snes"), game("c", "snes"), game("d", "megadrive"), game("e", "gamecube")];
    const entries = consoleEntries(games);
    const rows = consoleRows(entries);
    expect(rows.map((r) => r.name)).toEqual(["Nintendo", "Sony", "Sega", "iBox Platforms"]);
    expect(rows[0].items.map((e) => e.platformId)).toEqual(["snes", "gamecube"]);
    expect(rows[0].items[0].sub).toBe("2 jeux");
    expect(rows.at(-1)).toMatchObject({ direct: true });
    expect(entries.some((e) => e.platformId === "n64")).toBe(false);
  });
});
