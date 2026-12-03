import { describe, expect, it } from "vitest";
import type { HomeLayout } from "@/services/homeTiles";
import { columnKey, xmbColor, xmbSlot, xmbTiles, xmbWindow } from "./xmb";

describe("accueil en croix", () => {
  it("ne dessine que les lignes proches de la ligne choisie", () => {
    expect(xmbWindow(0, 3)).toEqual([0, 3]);
    expect(xmbWindow(500, 2000)).toEqual([495, 510]);
    expect(xmbWindow(1999, 2000)).toEqual([1994, 2000]);
  });

  it("les lignes déjà passées sautent par-dessus la barre des catégories", () => {
    expect(xmbSlot(4, 4)).toBe(0);
    expect(xmbSlot(6, 4)).toBe(2);
    expect(xmbSlot(3, 4)).toBeLessThan(-2);
  });

  it("une colonne par catégorie et par dossier", () => {
    expect(columnKey("games", null)).not.toBe(columnKey("games", "favorites"));
  });

  it("suit l'ordre de lecture de la grille, sans titres ni images", () => {
    const layout = {
      version: 1,
      hiddenCollections: [],
      tiles: [
        { id: "b", type: "recent", size: "XL", x: 0, y: 4 },
        { id: "t", type: "title", size: "S", x: 0, y: 0 },
        { id: "c", type: "favorites", size: "XL", x: 6, y: 1 },
        { id: "a", type: "showcase", size: "L", x: 0, y: 1 },
      ],
    } as unknown as HomeLayout;
    expect(xmbTiles(layout).map((t) => t.id)).toEqual(["a", "c", "b"]);
  });

  it("couleur du mois, plus sombre la nuit", () => {
    const noon = xmbColor(new Date(2026, 11, 3, 13));
    const night = xmbColor(new Date(2026, 11, 3, 1));
    expect(noon[0]).toBeGreaterThan(night[0]);
    expect(xmbColor(new Date(2026, 7, 3, 13))).not.toEqual(noon);
    for (let m = 0; m < 12; m++) for (const v of xmbColor(new Date(2026, m, 1, 13))) expect(v).toBeLessThanOrEqual(1);
  });
});
