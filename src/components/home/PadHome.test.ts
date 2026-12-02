import { describe, expect, it } from "vitest";
import type { Tile } from "@/services/homeTiles";
import { channelPages } from "./ChannelHome";
import { PAD_PAGE, padEntry } from "./PadHome";

const game = (id: string): Tile => ({ id, type: "game", size: "M", config: { gameId: id } });
const page = (...filled: number[]) => Array.from({ length: PAD_PAGE }, (_, i) => (filled.includes(i) ? "case" : null));

describe("accueil en icônes", () => {
  it("quinze icônes par page, complétées par des places vides", () => {
    const pages = channelPages(Array.from({ length: 17 }, (_, i) => game(`g${i}`)), PAD_PAGE);
    expect(pages.map((p) => p.length)).toEqual([15, 15]);
    expect(pages[1].filter(Boolean).map((t) => t!.id)).toEqual(["g15", "g16"]);
  });

  it("page tournée au clavier : on entre par le bord, sur la même rangée", () => {
    expect(padEntry(page(0, 4, 5, 9, 10), 1, 1)).toBe(5);
    expect(padEntry(page(0, 4, 5, 9, 10), 1, -1)).toBe(9);
  });

  it("rangée vide : l'icône de la rangée la plus proche ; page vide : rien", () => {
    expect(padEntry(page(0, 1), 2, 1)).toBe(0);
    expect(padEntry(page(0, 1), 2, -1)).toBe(1);
    expect(padEntry(page(), 0, 1)).toBe(-1);
  });
});
