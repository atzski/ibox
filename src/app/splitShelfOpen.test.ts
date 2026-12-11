import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { activateSplit, leaveShelf, openShelf, SPLIT_SHELF, takeShelf, splitEntries, useSplit } from "./split";
import { useLibrary } from "@/services/library";
import { useCollectionStyles, useCollections } from "@/services/extras";
import type { Game } from "@/domain/types";

/**
 * Deux écrans : Ma collection, puis un jeu de l'étagère du haut, puis sa fiche (docs/ANDROID.md §43.12).
 * Le clic sur un boîtier passe par la scène 3D : sous Android, la zone d'appui élargie des boutons
 * (`::after` de `.ibox-focusable`) recouvrait la scène et avalait le clic et le doigt.
 */
describe("deux écrans : collection, jeu, fiche", () => {
  const game = (id: string, platformId: string) => ({ id, platformId, title: id, media: [] }) as unknown as Game;

  it("la case Ma collection ouvre l'étagère du haut et lui donne la main", () => {
    const games = [game("a", "snes"), game("b", "snes"), game("c", "gamecube")];
    useLibrary.setState({ games, realGames: games });
    const index = splitEntries("home").findIndex((e) => e.kind === "showcase");
    expect(index).toBeGreaterThanOrEqual(0);
    // tests sous Node : l'étagère est appelée par un événement de la fenêtre
    const target = new EventTarget();
    const g = globalThis as { window?: unknown };
    const had = g.window;
    g.window = target;
    let shelf = 0;
    target.addEventListener(SPLIT_SHELF, () => shelf++);
    try {
      expect(activateSplit("home", index)).toBe(true);
    } finally {
      g.window = had;
    }
    expect(shelf).toBe(1);
    expect(useSplit.getState().focus).toBe("shelf");
    useLibrary.setState({ games: [], realGames: [] });
  });

  it("Haut depuis le bas prend l'étagère ; une autre collection, puis B, rend la précédente (§43.20)", () => {
    const games = [game("a", "snes"), game("b", "snes"), game("c", "gamecube")];
    useLibrary.setState({ games, realGames: games });
    useCollections.setState({ list: [{ id: 9, name: "Deux", color: "", gameIds: [] }] } as never);
    const g = globalThis as { window?: unknown };
    const had = g.window;
    g.window = new EventTarget();
    try {
      const showcase = splitEntries("home").findIndex((e) => e.kind === "showcase");
      useSplit.setState((s) => ({ focus: "menu", open: null, sel: { ...s.sel, home: showcase } }));
      expect(takeShelf()).toBe(true);
      expect(useSplit.getState().focus).toBe("shelf");
      // déjà sur l'étagère : rien à faire
      expect(takeShelf()).toBe(false);
      useSplit.setState({ focus: "menu" });
      expect(openShelf({ kind: "collection", id: 9 })).toBe(true);
      expect(useSplit.getState().open?.back).toBe(showcase);
      leaveShelf();
      expect(useSplit.getState().focus).toBe("menu");
      expect(useSplit.getState().open).toBeNull();
      expect(useSplit.getState().sel.home).toBe(showcase);
    } finally {
      g.window = had;
    }
    useLibrary.setState({ games: [], realGames: [] });
    useCollections.setState({ list: [] } as never);
  });

  it("une collection vide s'ouvre quand même (à la main ou automatique), §43.16", () => {
    useCollections.setState({ list: [{ id: 7, name: "Vide", color: "", gameIds: [] }, { id: 8, name: "Auto", color: "", gameIds: [] }] } as never);
    useCollectionStyles.setState((s) => ({ styles: { ...s.styles, 8: { rule: { kind: "genre", value: "aucun" } } } }) as never);
    const target = new EventTarget();
    const g = globalThis as { window?: unknown };
    const had = g.window;
    g.window = target;
    let shelf = 0;
    target.addEventListener(SPLIT_SHELF, () => shelf++);
    try {
      for (const id of [7, 8]) {
        useSplit.setState({ focus: "menu", open: null });
        expect(openShelf({ kind: "collection", id })).toBe(true);
        expect(useSplit.getState().focus).toBe("shelf");
        expect(useSplit.getState().open?.entry.collectionId).toBe(id);
      }
    } finally {
      g.window = had;
    }
    expect(shelf).toBe(2);
    useCollections.setState({ list: [] } as never);
    useSplit.setState({ focus: "menu", open: null });
  });

  it("sous Android, la zone d'appui élargie ne recouvre jamais la scène de l'étagère", () => {
    const css = readFileSync("src/styles/android.css", "utf8");
    const rule = css.match(/html\[data-platform="android"\] \.ibox-focusable:not\(([^)]*)\)::after/);
    expect(rule?.[1]).toContain('[data-nav-capture="xy"]');
    // l'étagère (et son canevas 3D) porte bien cette marque
    const shelf = readFileSync("src/three/scenes/ShelfView.tsx", "utf8");
    expect(shelf).toContain('"data-nav-capture": "xy"');
  });
});
