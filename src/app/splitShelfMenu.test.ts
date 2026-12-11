import { describe, expect, it } from "vitest";
import { entryGames, showsShelfOnMenu, splitEntries, takeShelf, useSplit } from "./split";
import { useLibrary } from "@/services/library";
import { useCollectionStyles, useCollections } from "@/services/extras";
import type { Game } from "@/domain/types";

/**
 * Accueil du bas, curseur sur une collection : l'écran du haut montre ses jeux (docs/ANDROID.md §43.23).
 * Cas de la vraie bibliothèque de atzski : Cyberpunk, Alien (PC), Zelda MM (3DS), Zelda OOT (Switch 2)
 * n'ont qu'un jeu et restaient vides en haut ; Super Mario Galaxy (2 jeux) s'affichait.
 */
describe("deux écrans : étagère du haut au menu, collections d'un seul jeu", () => {
  const game = (dbId: number, platformId: string, title: string) => ({ id: `g${dbId}`, dbId, platformId, title, media: [] }) as unknown as Game;
  const games = [
    game(1, "pc", "Cyberpunk 2077"),
    game(2, "pc", "Alien: Isolation"),
    game(3, "3ds", "The Legend of Zelda: Majora's Mask 3D"),
    game(4, "switch2", "The Legend of Zelda: Ocarina of Time Remake"),
    game(5, "wii", "Super Mario Galaxy"),
    game(6, "wii", "Super Mario Galaxy 2"),
  ];
  const lists = [
    { id: 7, name: "Cyberpunk", color: "", gameIds: [1] },
    { id: 42, name: "alien", color: "", gameIds: [2] },
    { id: 26, name: "Zelda MM", color: "", gameIds: [3] },
    { id: 30, name: "Zelda OOT", color: "", gameIds: [4] },
    { id: 27, name: "Super Mario Galaxy", color: "", gameIds: [5, 6] },
    { id: 47, name: "Stray", color: "", gameIds: [] },
  ];
  const setup = () => {
    useLibrary.setState({ games, realGames: games });
    useCollections.setState({ loaded: true, list: lists } as never);
    useCollectionStyles.setState((s) => ({ styles: { ...s.styles } }) as never);
  };
  const entryOf = (id: number) => splitEntries("home").find((e) => e.kind === "collection" && e.collectionId === id);

  it.each([7, 42, 26, 30])("la collection %i, d'un seul jeu, montre ce jeu en haut", (id) => {
    setup();
    const entry = entryOf(id);
    expect(entry).toBeDefined();
    expect(entryGames(entry)).toHaveLength(1);
    expect(showsShelfOnMenu(entry, entryGames(entry).length)).toBe(true);
  });

  it("deux jeux : montrée ; vide : rien (ses boutons viennent avec A)", () => {
    setup();
    expect(showsShelfOnMenu(entryOf(27), entryGames(entryOf(27)).length)).toBe(true);
    expect(showsShelfOnMenu(entryOf(47), entryGames(entryOf(47)).length)).toBe(false);
  });

  it("jeu seul, console, recherche d'un résultat et jeu choisi : pas d'étagère", () => {
    expect(showsShelfOnMenu({ kind: "game" } as never, 1)).toBe(false);
    expect(showsShelfOnMenu({ kind: "console" } as never, 5)).toBe(false);
    expect(showsShelfOnMenu({ kind: "search" } as never, 1)).toBe(false);
    expect(showsShelfOnMenu({ kind: "search" } as never, 2)).toBe(true);
    expect(showsShelfOnMenu({ kind: "collection" } as never, 3, true)).toBe(false);
  });

  it("Haut depuis le bas prend aussi l'étagère d'un seul jeu", () => {
    setup();
    const at = splitEntries("home").findIndex((e) => e.kind === "collection" && e.collectionId === 7);
    const g = globalThis as { window?: unknown };
    const had = g.window;
    g.window = new EventTarget();
    try {
      useSplit.setState((s) => ({ focus: "menu", open: null, sel: { ...s.sel, home: at } }));
      expect(takeShelf()).toBe(true);
    } finally {
      g.window = had;
      useSplit.setState({ focus: "menu", open: null });
      useLibrary.setState({ games: [], realGames: [] });
      useCollections.setState({ list: [] } as never);
    }
  });
});
