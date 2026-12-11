import { describe, expect, it } from "vitest";
import { cellOf, firstPage, nextPage, channelTiles, defaultLayout, dropChannel, moveChannel, nudgeChannel, insertTile, migrateBlocks, moveTileTo, normalizeLayout, nudgeTile, packRows, removeTile, resizeTile, resizeTileTo, stretchCell, topLimit, freeSizable, imageFill, smallCell, normalizeTurn, isTurned, turnedFit, turnedWidth, scaleOf, scaleTile, scaleDecorTiles, decorScale, homeRowHeight, spanOf, type HomeLayout, type Tile } from "./homeTiles";
import { DEFAULT_BLOCKS } from "./homeLayout";

const cols = [
  { id: 1, decor: false },
  { id: 2, decor: true },
  { id: 3, decor: false, wide: false },
];

describe("accueil en cases", () => {
  it("accueil d'origine : Ma collection, Lancé récemment, Ajoutés récemment, Favoris", () => {
    expect(defaultLayout().tiles.map((t) => t.type)).toEqual(["showcase", "lastPlayed", "recent", "favorites"]);
  });

  it("migre l'ancien accueil sans perdre les collections ni l'ordre", () => {
    const blocks = [
      { id: "recent", visible: true },
      { id: "hero", visible: true },
      { id: "consoles", visible: true },
      { id: "collections", visible: true },
      { id: "favorites", visible: false },
    ] as const;
    const l = migrateBlocks([...blocks], cols);
    expect(l.tiles.map((t) => t.type)).toEqual(["recent", "showcase", "lastPlayed", "collection", "image", "collection"]);
    expect(l.tiles.map((t) => t.config?.collectionId).filter(Boolean)).toEqual([1, 2, 3]);
    // ancienne carte d'une case : petite ; décoration : case image
    expect(l.tiles[5].size).toBe("S");
    expect(l.hiddenCollections).toEqual([]);
  });

  it("rangée des collections masquée : ses collections ne reviennent pas toutes seules", () => {
    const l = normalizeLayout(undefined, cols, DEFAULT_BLOCKS.map((b) => ({ ...b, visible: b.id !== "collections" })));
    expect(l.tiles.some((t) => t.type === "collection")).toBe(false);
    expect(l.hiddenCollections).toEqual([1, 2, 3]);
  });

  it("une disposition abîmée reste utilisable", () => {
    const saved = {
      version: 1,
      tiles: [
        { id: "a", type: "showcase", size: "S" }, // taille interdite → par défaut
        { id: "a", type: "recent", size: "XL" }, // identifiant en double → renommé
        { id: "b", type: "showcase", size: "L" }, // deuxième vitrine → retirée
        { id: "c", type: "inconnu", size: "M" },
        { id: "d", type: "collection", size: "M", config: { collectionId: 99 } }, // supprimée
        { id: "e", type: "collection", size: "M", config: { collectionId: 2 } }, // décoration → image
        { id: "f", type: "game", size: "M" }, // sans jeu → retirée
        { id: "g", type: "title", size: "XL", config: { text: "x".repeat(200) } },
        null,
      ],
      hiddenCollections: [3, 99, "x"],
    };
    const l = normalizeLayout(saved, cols);
    expect(l.tiles.map((t) => t.type)).toEqual(["showcase", "recent", "image", "collection", "title"]);
    expect(l.tiles[0].size).toBe("L");
    expect(new Set(l.tiles.map((t) => t.id)).size).toBe(l.tiles.length);
    expect(l.tiles[2].size).toBe("S");
    expect(l.tiles[4].config?.text).toHaveLength(60);
    // la collection 1, absente, rejoint les autres collections ; la 3 reste cachée
    expect(l.tiles[3].config?.collectionId).toBe(1);
    expect(l.hiddenCollections).toEqual([3]);
  });

  it("retirer une collection la cache, l'ajouter la montre de nouveau", () => {
    let l: HomeLayout = normalizeLayout({ version: 1, tiles: [], hiddenCollections: [] }, [{ id: 1, decor: false }]);
    const id = l.tiles[0].id;
    l = removeTile(l, id);
    expect(l.tiles).toHaveLength(0);
    expect(normalizeLayout(l, [{ id: 1, decor: false }]).tiles).toHaveLength(0);
    l = insertTile(l, { id: "x", type: "collection", size: "M", config: { collectionId: 1 } });
    expect(l.hiddenCollections).toEqual([]);
  });

  it("redimensionne sans sortir des tailles permises", () => {
    const l = resizeTile(defaultLayout(), "recent", "S"); // interdit pour une rangée
    expect(l.tiles.find((t) => t.id === "recent")!.size).toBe("XL");
    expect(spanOf({ type: "showcase", size: "L" })).toEqual([8, 4]);
  });
});

describe("rangées de l'accueil", () => {
  it("une rangée prend la hauteur de sa plus grande case, dans l'ordre de la liste", async () => {
    const { packRows } = await import("./homeTiles");
    const rows = packRows([
      { id: "a", type: "showcase", size: "L" }, // 8 × 4
      { id: "b", type: "game", size: "M" }, // 3 × 4
      { id: "c", type: "game", size: "S" }, // 2 × 3 : ne tient plus, nouvelle rangée
      { id: "d", type: "recent", size: "XL" },
    ]);
    expect(rows.map((r) => r.tiles.map((t) => t.tile.id))).toEqual([["a", "b"], ["c"], ["d"]]);
    expect(rows.map((r) => r.rows)).toEqual([4, 3, 3]);
  });

  it("mode Console : au plus deux cases par rangée", async () => {
    const { packRows } = await import("./homeTiles");
    const small = (id: string) => ({ id, type: "game" as const, size: "S" as const }); // 2 × 3
    const rows = packRows([small("a"), small("b"), small("c"), small("d"), small("e")], 12, 2);
    expect(rows.map((r) => r.tiles.map((t) => t.tile.id))).toEqual([["a", "b"], ["c", "d"], ["e"]]);
  });
});

describe("migration complète de l'ancien accueil", () => {
  const all = [
    { id: 1, decor: false },
    { id: 2, decor: true, decorSize: "l" as const },
    { id: 3, decor: true, decorSize: "m" as const },
    { id: 4, decor: true }, // sans taille : petite
    { id: 5, decor: false, wide: false },
  ];

  it("profil sans disposition : l'ancien accueil devient des cases, collections et décorations comprises", () => {
    const l = normalizeLayout(undefined, all, DEFAULT_BLOCKS);
    expect(l.tiles.map((t) => t.type)).toEqual(["showcase", "lastPlayed", "collection", "image", "image", "image", "collection", "recent", "favorites"]);
    // décorations : petites cases (leur ancienne taille reste l'échelle de l'image, pas celle de la case)
    expect(l.tiles.filter((t) => t.type === "image").map((t) => [t.config?.collectionId, t.size])).toEqual([[2, "S"], [3, "S"], [4, "S"]]);
    // ancienne carte d'une case : petite ; carte large : moyenne
    expect(l.tiles.filter((t) => t.type === "collection").map((t) => t.size)).toEqual(["M", "S"]);
    // les consoles passent dans leur onglet
    expect(l.tiles.some((t) => t.type === "consoles")).toBe(false);
    expect(l.hiddenCollections).toEqual([]);
  });

  it("profil sans disposition ni ancien accueil : accueil d'origine, collections après Ajoutés récemment", () => {
    const l = normalizeLayout(undefined, all);
    expect(l.tiles.map((t) => t.type)).toEqual(["showcase", "lastPlayed", "recent", "collection", "image", "image", "image", "collection", "favorites"]);
  });

  it("collections cachées : elles le restent une fois enregistrées, les nouvelles arrivent", () => {
    const hidden = normalizeLayout(undefined, all, DEFAULT_BLOCKS.map((b) => ({ ...b, visible: b.id !== "collections" })));
    expect(hidden.hiddenCollections).toEqual([1, 2, 3, 4, 5]);
    // relue telle qu'enregistrée, avec une collection créée depuis : seule la nouvelle s'invite
    const again = normalizeLayout(JSON.parse(JSON.stringify(hidden)), [...all, { id: 6, decor: false }]);
    expect(again.tiles.filter((t) => t.config?.collectionId !== undefined).map((t) => t.config?.collectionId)).toEqual([6]);
    expect(again.hiddenCollections).toEqual([1, 2, 3, 4, 5]);
  });

  it("une collection devenue décoration (ou l'inverse) change de type de case", () => {
    const saved = {
      version: 1,
      tiles: [
        { id: "x", type: "collection", size: "M", config: { collectionId: 3 } },
        { id: "y", type: "image", size: "S", config: { collectionId: 1 } },
      ],
      hiddenCollections: [],
    };
    const l = normalizeLayout(saved, [{ id: 1, decor: false }, { id: 3, decor: true, decorSize: "m" }]);
    expect(l.tiles.map((t) => [t.id, t.type, t.size])).toEqual([["x", "image", "S"], ["y", "collection", "S"]]);
  });
});

describe("rangées en mode Console", () => {
  it("deux cases au plus par rangée, même quand une troisième tiendrait dans les 12 colonnes", () => {
    const extra: Tile[] = [
      { id: "g1", type: "game", size: "S" },
      { id: "g2", type: "game", size: "S" },
      { id: "g3", type: "game", size: "S" },
    ];
    const rows = packRows([...defaultLayout().tiles, ...extra], 12, 2);
    expect(rows.map((r) => r.tiles.map((t) => t.tile.id))).toEqual([["showcase", "lastPlayed"], ["recent"], ["favorites"], ["g1", "g2"], ["g3"]]);
    expect(rows.map((r) => r.rows)).toEqual([4, 3, 3, 3, 3]);
  });

  it("la limite de colonnes s'applique toujours : une case large passe seule à la ligne", () => {
    const rows = packRows([
      { id: "a", type: "game", size: "M" }, // 3
      { id: "b", type: "collection", size: "XL" }, // 12
      { id: "c", type: "game", size: "M" },
    ], 12, 2);
    expect(rows.map((r) => r.tiles.map((t) => t.tile.id))).toEqual([["a"], ["b"], ["c"]]);
  });

  it("une rangée a la hauteur de sa plus grande case (jeu : Petit 3, Moyen 4, Grand 6)", () => {
    const rows = packRows([
      { id: "s", type: "game", size: "S" },
      { id: "l", type: "game", size: "L" },
      { id: "m", type: "game", size: "M" },
    ], 12, 2);
    expect(rows.map((r) => r.rows)).toEqual([6, 4]);
  });
});

describe("grille de l'accueil", () => {
  const t = (id: string, type: Tile["type"] = "game", size: Tile["size"] = "M", x?: number, y?: number): Tile =>
    x === undefined ? { id, type, size } : { id, type, size, x, y };
  const L = (...tiles: Tile[]): HomeLayout => ({ version: 1, tiles, hiddenCollections: [] });
  const at = (l: HomeLayout, id: string) => { const c = cellOf(l.tiles.find((x) => x.id === id)!); return [c.x, c.y]; };
  const overlapFree = (l: HomeLayout) =>
    l.tiles.every((a, i) => l.tiles.every((b, j) => {
      if (i === j) return true;
      const p = cellOf(a), q = cellOf(b);
      return !(p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h);
    }));

  it("accueil d'origine : chaque case a sa place, Ma collection et Lancé récemment côte à côte", () => {
    const l = defaultLayout();
    expect(at(l, "showcase")).toEqual([0, 0]);
    expect(at(l, "lastPlayed")).toEqual([8, 0]);
    expect(at(l, "recent")).toEqual([0, 4]);
    expect(at(l, "favorites")).toEqual([0, 7]);
  });

  it("une place enregistrée est gardée, sans chevauchement", () => {
    const l = normalizeLayout({ version: 1, tiles: [t("a", "spacer", "S", 10, 6), t("b", "spacer", "M", 0, 0), t("c", "spacer", "M", 1, 1)], hiddenCollections: [] }, []);
    expect(at(l, "b")).toEqual([0, 0]);
    expect(at(l, "c")).toEqual([1, 4]); // chevauchait b : passe dessous
    expect(at(l, "a")).toEqual([10, 6]); // reste où elle était posée
    expect(overlapFree(l)).toBe(true);
    expect(l.tiles.map((x) => x.id)).toEqual(["b", "c", "a"]); // ordre de lecture
  });

  it("une case se pose où on veut, même à côté d'une plus grande (deux petites empilées)", () => {
    let l = L(t("big", "game", "L", 0, 0), t("s1", "game", "S", 4, 0), t("s2", "game", "S", 6, 0));
    l = moveTileTo(l, "s2", 4, 3);
    expect(at(l, "s1")).toEqual([4, 0]);
    expect(at(l, "s2")).toEqual([4, 3]);
    // vers la droite, dans le vide : elle y reste
    l = moveTileTo(l, "s1", 10, 0);
    expect(at(l, "s1")).toEqual([10, 0]);
    expect(at(l, "s2")).toEqual([4, 3]); // ne bouge pas : rien ne remonte d'autorité
    expect(overlapFree(l)).toBe(true);
  });

  it("poser sur une case l'écarte ; descendre d'une hauteur passe sous la voisine", () => {
    const l = L(t("a", "game", "M", 0, 0), t("b", "game", "M", 0, 4));
    const down = moveTileTo(l, "a", 0, 4);
    expect(at(down, "b")).toEqual([0, 0]);
    expect(at(down, "a")).toEqual([0, 4]);
    const up = moveTileTo(l, "b", 0, 0);
    expect(at(up, "b")).toEqual([0, 0]);
    expect(at(up, "a")).toEqual([0, 4]);
  });

  it("bornée à la grille, et même objet si rien ne bouge", () => {
    const l = L(t("a", "game", "M", 0, 0), t("b", "game", "M", 3, 0));
    expect(at(moveTileTo(l, "a", 40, 0), "a")).toEqual([9, 0]);
    expect(moveTileTo(l, "a", 0, 0)).toBe(l);
    expect(at(moveTileTo(l, "a", 0, 9), "a")).toEqual([0, 4]); // les rangées vides se referment
    expect(moveTileTo(l, "inconnue", 1, 1)).toBe(l);
  });

  it("manette : gauche / droite d'une colonne ou échange, haut / bas passent la voisine", () => {
    const l = L(t("a", "game", "M", 0, 0), t("b", "game", "S", 3, 0), t("c", "recent", "XL", 0, 4));
    expect(at(nudgeTile(l, "b", "right"), "b")).toEqual([4, 0]); // place libre : une colonne
    const swapped = nudgeTile(l, "b", "left"); // collée à a : échange
    expect(at(swapped, "b")).toEqual([0, 0]);
    expect(at(swapped, "a")).toEqual([2, 0]);
    expect(nudgeTile(l, "a", "left")).toBe(l);
    const down = nudgeTile(l, "a", "down");
    expect(at(down, "c")).toEqual([0, 0]);
    expect(at(down, "a")).toEqual([0, 3]);
    const up = nudgeTile(l, "c", "up");
    expect(at(up, "c")).toEqual([0, 0]);
    expect(overlapFree(up)).toBe(true);
    expect(nudgeTile(l, "a", "up")).toBe(l);
  });

  it("ajouter : première place libre après la case choisie, sinon en bas", () => {
    const l = L(t("a", "game", "M", 0, 0), t("b", "recent", "XL", 0, 4));
    expect(at(insertTile(l, t("x", "game", "S"), "a"), "x")).toEqual([3, 0]);
    expect(at(insertTile(l, t("x", "recent", "M")), "x")).toEqual([0, 7]);
  });

  it("agrandir écarte ce qui gêne ; retirer laisse la place, sauf rangées vides", () => {
    const l = L(t("a", "game", "M", 0, 0), t("b", "game", "M", 3, 0), t("c", "game", "M", 0, 4));
    const big = resizeTile(l, "a", "L"); // 4 × 6 : chevauche b et c
    expect(overlapFree(big)).toBe(true);
    expect(at(big, "a")).toEqual([0, 0]);
    const gone = removeTile(l, "a");
    expect(at(gone, "c")).toEqual([0, 4]); // b tient encore la rangée du haut
    expect(at(removeTile(L(t("a", "game", "M", 0, 0), t("c", "game", "M", 0, 3)), "a"), "c")).toEqual([0, 0]);
  });
});

describe("ordre des chaînes", () => {
  const t = (id: string, type: Tile["type"] = "game"): Tile => ({ id, type, size: "M", config: type === "game" ? { gameId: id } : undefined });
  const base: HomeLayout = { version: 1, tiles: [t("a"), t("titre", "title"), t("b"), t("c"), t("d"), t("e")], hiddenCollections: [] };
  const ids = (l: HomeLayout) => channelTiles(l).map((x) => x.id);

  it("sans ordre enregistré : l'ordre de lecture, sans titres ni espaces", () => {
    expect(ids(base)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("un ordre enregistré passe d'abord ; les cases inconnues sont ignorées, les nouvelles suivent", () => {
    expect(ids({ ...base, channels: ["c", "zz", "a"] })).toEqual(["c", "a", "b", "d", "e"]);
  });

  it("déplacer une chaîne ne touche pas aux places de la grille", () => {
    const l = moveChannel(base, "a", 2);
    expect(ids(l)).toEqual(["b", "c", "a", "d", "e"]);
    expect(l.tiles).toBe(base.tiles);
    expect(moveChannel(base, "a", 0)).toBe(base);
    expect(moveChannel(base, "inconnue", 1)).toBe(base);
  });

  it("glisser-déposer : avant ou après la chaîne survolée", () => {
    expect(ids(dropChannel(base, "a", "c", false))).toEqual(["b", "a", "c", "d", "e"]);
    expect(ids(dropChannel(base, "a", "c", true))).toEqual(["b", "c", "a", "d", "e"]);
    expect(ids(dropChannel(base, "e", "a", false))).toEqual(["e", "a", "b", "c", "d"]);
    expect(dropChannel(base, "a", "b", false)).toBe(base);
  });

  it("manette : une place à gauche ou à droite, une rangée de quatre en haut ou en bas", () => {
    expect(ids(nudgeChannel(base, "b", "right"))).toEqual(["a", "c", "b", "d", "e"]);
    expect(ids(nudgeChannel(base, "e", "up"))).toEqual(["e", "a", "b", "c", "d"]);
    expect(ids(nudgeChannel(base, "b", "down"))).toEqual(["a", "c", "d", "e", "b"]);
    expect(nudgeChannel(base, "a", "left")).toBe(base);
    expect(nudgeChannel(base, "e", "right")).toBe(base);
    expect(nudgeChannel(base, "a", "up")).toBe(base);
  });

  it("l'ordre des chaînes est gardé à l'enregistrement, nettoyé des cases disparues", () => {
    const saved = JSON.parse(JSON.stringify({ ...base, channels: ["e", "fantome", "e", "b"] }));
    expect(normalizeLayout(saved, []).channels).toEqual(["e", "b"]);
    expect(normalizeLayout({ ...saved, channels: "x" }, []).channels).toBeUndefined();
  });
});

describe("case Jeu « Jaquette seule »", () => {
  it("l'apparence est gardée à l'enregistrement, une apparence inconnue est oubliée", () => {
    const saved = { version: 1, tiles: [
      { id: "j", type: "game", size: "M", config: { gameId: "g1", visual: "jacket" } },
      { id: "k", type: "game", size: "M", config: { gameId: "g2", visual: "hologramme" } },
    ], hiddenCollections: [] };
    const l = normalizeLayout(saved, []);
    expect(l.tiles.find((t) => t.id === "j")?.config?.visual).toBe("jacket");
    expect(l.tiles.find((t) => t.id === "k")?.config?.visual).toBeUndefined();
  });
});

describe("case Média : taille de l'image", () => {
  const media: Tile = { id: "m", type: "image", size: "S", config: { collectionId: 4 } };
  const layout: HomeLayout = { version: 1, tiles: [media, { id: "g", type: "game", size: "M", config: { gameId: "x" } }], hiddenCollections: [] };

  it("Petit, Moyen, Grand règlent l'image, la case garde sa taille et sa place", () => {
    const next = scaleTile(layout, "m", "l");
    expect(next.tiles[0]).toEqual({ ...media, config: { collectionId: 4, scale: "l" } });
    expect(scaleTile(layout, "g", "l").tiles[1]).toBe(layout.tiles[1]);
  });

  it("fenêtre Modifier le média : la taille va sur les cases de la décoration", () => {
    const grand = scaleTile(layout, "m", "l");
    expect(decorScale(grand, 4, "s")).toBe("l");
    const petit = scaleDecorTiles(grand, 4, "s");
    expect(petit.tiles[0].config?.scale).toBe("s");
    expect(petit.tiles[1]).toBe(grand.tiles[1]);
    expect(scaleDecorTiles(petit, 4, "s")).toBe(petit);
    expect(scaleDecorTiles(petit, 9, "l")).toBe(petit);
    expect(decorScale(undefined, 4, "s")).toBe("s");
  });

  it("disposition d'avant : la taille de la décoration, sinon moyenne", () => {
    expect(scaleOf(media, "s")).toBe("s");
    expect(scaleOf(media)).toBe("m");
    expect(scaleOf({ config: { scale: "l" } }, "s")).toBe("l");
  });

  it("la taille de l'image survit à l'enregistrement", () => {
    const saved = normalizeLayout({ version: 1, tiles: [{ ...media, config: { collectionId: 4, scale: "l" } }], hiddenCollections: [] }, [{ id: 4, decor: true }]);
    expect(saved.tiles.find((t) => t.type === "image")?.config?.scale).toBe("l");
    const junk = normalizeLayout({ version: 1, tiles: [{ ...media, config: { collectionId: 4, scale: "xxl" } }], hiddenCollections: [] }, [{ id: 4, decor: true }]);
    expect(junk.tiles.find((t) => t.type === "image")?.config?.scale).toBeUndefined();
  });
});

describe("case Média : petites cases (1 × 1, 1 × 2) et image tournée", () => {
  const media: Tile = { id: "m", type: "image", size: "S", config: { collectionId: 4 } };

  it("se tire par ses bords jusqu'à 1 × 1, et garde sa taille à l'enregistrement", () => {
    expect(spanOf(media)).toEqual([2, 3]);
    expect(spanOf({ ...media, w: 1, h: 1 })).toEqual([1, 1]);
    expect(spanOf({ ...media, w: 1, h: 2 })).toEqual([1, 2]);
    expect(spanOf({ ...media, w: 0, h: 20 })).toEqual([1, 8]);
    const layout = normalizeLayout({ version: 1, hiddenCollections: [], tiles: [{ ...media, x: 0, y: 0 }] }, [{ id: 4, decor: true }]);
    const small = resizeTileTo(layout, "m", { x: 0, y: 0, w: 1, h: 2 });
    expect(cellOf(small.tiles[0])).toEqual({ x: 0, y: 0, w: 1, h: 2 });
    const again = normalizeLayout(JSON.parse(JSON.stringify(small)), [{ id: 4, decor: true }]);
    expect(cellOf(again.tiles[0])).toEqual({ x: 0, y: 0, w: 1, h: 2 });
  });

  it("dans une petite case, l'image prend plus de place ; ailleurs rien ne change", () => {
    expect(smallCell(media)).toBe(false);
    expect(smallCell({ ...media, w: 4, h: 3 })).toBe(false);
    expect(smallCell({ ...media, w: 1, h: 1 })).toBe(true);
    expect(smallCell({ ...media, w: 1, h: 2 })).toBe(true);
    expect(smallCell({ ...media, w: 2, h: 1 })).toBe(true);
    expect(imageFill("m")).toBe(0.56);
    expect(imageFill("m", true)).toBe(0.8);
    expect(imageFill("l", true)).toBe(1);
  });

  it("angle ramené entre 0 et 359, image tournée ou non", () => {
    expect(normalizeTurn(-15)).toBe(345);
    expect(normalizeTurn(720)).toBe(0);
    expect(normalizeTurn(375)).toBe(15);
    expect(isTurned(undefined)).toBe(false);
    expect(isTurned({ turn: 360 })).toBe(false);
    expect(isTurned({ turn: 90 })).toBe(true);
    expect(isTurned({ flipX: true })).toBe(true);
  });

  it("une image tournée tient toujours dans sa zone", () => {
    // droite : l'image entière dans la zone (largeur de la zone, ou sa hauteur × le rapport)
    expect(turnedFit(0, 2).byW).toBeCloseTo(1);
    expect(turnedFit(0, 2).byH).toBeCloseTo(2);
    // couchée : sa largeur suit la hauteur de la zone
    expect(turnedFit(90, 2).byW).toBeCloseTo(2);
    expect(turnedFit(90, 2).byH).toBeCloseTo(1);
    // demi-tour et sens inverse : même place
    expect(turnedFit(180, 2).byH).toBeCloseTo(2);
    expect(turnedFit(-30, 1.5).byW).toBeCloseTo(turnedFit(30, 1.5).byW);
    // carrée, à 45° : sa diagonale tient dans la zone
    expect(turnedFit(45, 1).byW).toBeCloseTo(1 / Math.SQRT2);
    // quel que soit l'angle, la boîte englobante ne dépasse pas une zone carrée de côté 1
    for (const deg of [0, 15, 30, 45, 75, 90, 135, 200, 345]) for (const ratio of [0.4, 1, 2.5]) {
      const f = turnedFit(deg, ratio);
      const w = Math.min(f.byW, f.byH);
      const a = (deg * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
      expect(w * c + (w / ratio) * s).toBeLessThanOrEqual(1 + 1e-9);
      expect(w * s + (w / ratio) * c).toBeLessThanOrEqual(1 + 1e-9);
    }
    expect(turnedFit(30, 0)).toEqual(turnedFit(30, 1));
    expect(turnedWidth(90, 2, 0.5, 0.5)).toBe("min(100.00cqw, 50.00cqh)");
  });
});

describe("« Ajouter un jeu » : liste par pages", () => {
  it("première page, et assez pour montrer le jeu déjà choisi", () => {
    expect(firstPage(-1)).toBe(60);
    expect(firstPage(59)).toBe(60);
    expect(firstPage(60)).toBe(120);
    expect(firstPage(401)).toBe(420);
  });
  it("page suivante jusqu'au bout de la bibliothèque, sans dépasser", () => {
    expect(nextPage(60, 450)).toBe(120);
    expect(nextPage(420, 450)).toBe(450);
    expect(nextPage(450, 450)).toBe(450);
  });
});

describe("taille libre (bords tirés)", () => {
  const lim = { minW: 2, minH: 2, maxH: 6 };
  const start = { x: 4, y: 2, w: 3, h: 3 };

  it("tirer un bord garde le bord opposé en place, dans les bornes et la grille", () => {
    expect(stretchCell(start, { r: true }, 2, 0, lim)).toEqual({ x: 4, y: 2, w: 5, h: 3 });
    expect(stretchCell(start, { r: true }, 20, 0, lim)).toEqual({ x: 4, y: 2, w: 8, h: 3 });
    expect(stretchCell(start, { l: true }, -2, 0, lim)).toEqual({ x: 2, y: 2, w: 5, h: 3 });
    expect(stretchCell(start, { l: true }, -9, 0, lim)).toEqual({ x: 0, y: 2, w: 7, h: 3 });
    expect(stretchCell(start, { l: true }, 5, 0, lim)).toEqual({ x: 5, y: 2, w: 2, h: 3 });
    expect(stretchCell(start, { b: true }, 0, 9, lim)).toEqual({ x: 4, y: 2, w: 3, h: 6 });
    expect(stretchCell(start, { t: true }, 0, -9, lim)).toEqual({ x: 4, y: 0, w: 3, h: 5 });
    expect(stretchCell(start, { r: true, b: true }, 1, -4, lim)).toEqual({ x: 4, y: 2, w: 4, h: 2 });
  });

  it("pas la jaquette ; case Média, logo d'un jeu, collection et rangées oui", () => {
    expect(freeSizable({ type: "image" })).toBe(true);
    expect(freeSizable({ type: "game" })).toBe(false);
    expect(freeSizable({ type: "game", config: { visual: "jacket" } })).toBe(false);
    expect(freeSizable({ type: "game", config: { visual: "logo" } })).toBe(true);
    expect(freeSizable({ type: "collection" })).toBe(true);
    expect(freeSizable({ type: "recent" })).toBe(true);
    expect(spanOf({ type: "game", size: "M", w: 7, h: 7 })).toEqual([3, 4]);
    expect(spanOf({ type: "recent", size: "XL", w: 7, h: 4 })).toEqual([7, 4]);
  });

  it("la case grandit sur place, ce qu'elle touche s'écarte, sans chevauchement", () => {
    const layout = normalizeLayout({ version: 1, hiddenCollections: [], tiles: [
      { id: "a", type: "spacer", size: "S", x: 0, y: 0 },
      { id: "b", type: "spacer", size: "S", x: 2, y: 0 },
    ] }, []);
    const next = resizeTileTo(layout, "a", { x: 0, y: 0, w: 4, h: 3 });
    const a = next.tiles.find((t) => t.id === "a")!;
    const b = next.tiles.find((t) => t.id === "b")!;
    expect(cellOf(a)).toEqual({ x: 0, y: 0, w: 4, h: 3 });
    expect(cellOf(b).y).toBeGreaterThanOrEqual(3);
    // même place : même disposition
    expect(resizeTileTo(next, "a", { x: 0, y: 0, w: 4, h: 3 })).toBe(next);
    // une taille toute faite efface la taille libre
    const preset = resizeTile(next, "a", "L");
    expect(preset.tiles.find((t) => t.id === "a")).not.toHaveProperty("w");
  });

  it("la taille libre est gardée (bornée) à la relecture, oubliée pour une jaquette", () => {
    const layout = normalizeLayout({ version: 1, hiddenCollections: [], tiles: [
      { id: "r", type: "recent", size: "XL", w: 99, h: 1, x: 0, y: 0 },
      { id: "g", type: "game", size: "M", w: 5, h: 5, config: { gameId: "x" }, x: 0, y: 3 },
    ] }, []);
    expect(cellOf(layout.tiles.find((t) => t.id === "r")!)).toMatchObject({ w: 12, h: 3 });
    expect(layout.tiles.find((t) => t.id === "g")).not.toHaveProperty("w");
  });
});

describe("bord haut tiré vers le haut", () => {
  it("s'arrête sous la case du dessus, dans ses colonnes seulement", () => {
    const tiles: Tile[] = [
      { id: "haut", type: "spacer", size: "S", x: 0, y: 0, w: 4, h: 3 },
      { id: "voisin", type: "spacer", size: "S", x: 8, y: 0, w: 2, h: 5 },
      { id: "moi", type: "collection", size: "M", x: 2, y: 6, config: { collectionId: 1 } },
    ];
    expect(topLimit(tiles, "moi")).toBe(3);
    const lim = { minW: 2, minH: 3, maxH: 8 };
    expect(stretchCell(cellOf(tiles[2]), { t: true }, 0, -9, lim, 3)).toEqual({ x: 2, y: 3, w: 6, h: 6 });
  });
});

describe("rangées de l'accueil à la mesure de l'écran", () => {
  const rem = 18.904; // 1920×1080, taille de texte normale
  const at = (width: number, viewportH: number, r = rem) => homeRowHeight({ width, padL: 3 * r, padR: 3 * r, gapX: 1.5 * r, viewportH, rem: r });
  it("1920×1080 : les 5rem d'avant", () => {
    expect(Math.abs(at(1920, 1080) - 5 * rem)).toBeLessThan(1.5);
  });
  it("texte agrandi (console portable, TV) : les rangées ne grandissent plus avec lui", () => {
    expect(at(1280, 720, 22.3)).toBeLessThan(5 * 22.3 * 0.65);
    expect(at(1280, 720, 22.3)).toBeGreaterThanOrEqual(3 * 22.3);
  });
  it("écran large mais pas plus haut : bornées par la hauteur", () => {
    expect(at(2560, 1080)).toBeLessThanOrEqual(Math.round(1080 * 0.0875));
  });
});

describe("case Console (1.0.65)", () => {
  it("garde une console ou un émulateur, son image et son nom ; refuse le reste", () => {
    const l = normalizeLayout({ version: 1, hiddenCollections: [], tiles: [
      { id: "a", type: "platform", size: "S", config: { platformId: "wii", image: "data:image/webp;base64,AAAA", showName: false, label: "Nintendo Wii" } },
      { id: "b", type: "platform", size: "M", config: { emulatorId: 3, platformId: "../x" } },
      { id: "c", type: "platform", size: "XL", config: { platformId: 5 } },
    ] }, []);
    const [a, b, c] = l.tiles;
    expect(a.config).toEqual({ platformId: "wii", image: "data:image/webp;base64,AAAA", showName: false, label: "Nintendo Wii" });
    expect(b.config).toEqual({ emulatorId: 3 });
    expect(c.size).toBe("S");
    expect(c.config).toBeUndefined();
  });
});
