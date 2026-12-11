import { describe, expect, it } from "vitest";
import type { Game } from "@/domain/types";
import type { Collection, CollectionStyle } from "./extras";
import {
  absentGameId, absentRef, buildShare, findGame, importedBackground, importedLayout, importedShelf, importedStyle, lookOf, missingArt, parseShare, withArt, withoutArt, type PlannedCollection, planGameChoices, planImport, tileGame, titleKey, wallShare, withCovers, detachTileImages,
} from "./homeShare";
import { normalizeLayout, type HomeLayout } from "./homeTiles";

const game = (id: string, dbId: number, platformId: string, title: string, extra: Partial<Game> = {}): Game =>
  ({ id, dbId, platformId, title, sortTitle: title.toLowerCase(), filePath: "", addedAt: "", art: {}, ...extra }) as unknown as Game;

// le PC de l'auteur
const zelda = game("g1", 1, "n64", "The Legend of Zelda: Ocarina of Time (Europe)");
const mario = game("g2", 2, "n64", "Super Mario 64");
const halo = game("g3", 3, "xbox", "Halo");
const authorGames = [zelda, mario, halo];
const authorCollections: Collection[] = [
  { id: 4, name: "Nintendo", color: "#2F86E8", gameIds: [2, 1] },
  { id: 7, name: "Décoration", color: "#F2A6C8", gameIds: [] },
  { id: 9, name: "Pas sur l'accueil", color: "#344459", gameIds: [3] },
];
const authorStyles: Record<number, CollectionStyle> = {
  4: { look: "fan", gameOrder: [1, 2], logoGameId: 1, logoStamp: 111, slot: 3 },
  7: { decor: true, iconStamp: 222, decorSize: "l", decorTurn: 90, decorFlipX: true },
};
const authorLayout: HomeLayout = {
  version: 1,
  hiddenCollections: [9],
  channels: ["zelda", "c4"],
  tiles: [
    { id: "showcase", type: "showcase", size: "L", x: 0, y: 0 },
    { id: "c4", type: "collection", size: "M", x: 8, y: 0, w: 4, h: 5, config: { collectionId: 4 } },
    { id: "c7", type: "image", size: "S", x: 0, y: 4, w: 1, h: 1, config: { collectionId: 7, scale: "l" } },
    { id: "zelda", type: "game", size: "M", x: 2, y: 4, config: { gameId: "g1", visual: "logo", showName: false } },
    { id: "halo", type: "game", size: "S", x: 5, y: 4, config: { gameId: "g3" } },
    { id: "gone", type: "game", size: "S", x: 7, y: 4, config: { gameId: "plus-la" } },
    { id: "t", type: "title", size: "XL", x: 0, y: 8, config: { text: "Mes jeux" } },
  ],
};
const share = () => buildShare({
  name: "  Mon accueil  ", author: "X", now: 1000, layout: authorLayout, collections: authorCollections, styles: authorStyles, games: authorGames,
  background: { type: "game", gameId: "g1" }, blur: "soft", showcase: "shelves",
});

describe("titleKey", () => {
  it("ignore accents, casse, ponctuation et mentions de région", () => {
    expect(titleKey("Pokémon Émeraude (France) [!]")).toBe(titleKey("pokemon emeraude"));
    expect(titleKey("The Legend of Zelda: Ocarina of Time")).toBe(titleKey("The Legend of Zelda - Ocarina of Time (USA) (Rev 2)"));
    expect(titleKey("Ratchet & Clank")).toBe(titleKey("Ratchet and Clank"));
  });
  it("garde les titres sans lettres latines", () => {
    expect(titleKey("ゼルダの伝説")).toBe("ゼルダの伝説");
    expect(titleKey("(???)")).not.toBe("");
  });
});

describe("buildShare", () => {
  it("décrit les cases sans numéro local", () => {
    const s = share();
    expect(s.name).toBe("Mon accueil");
    expect(s.tiles.map((t) => t.id)).toEqual(["showcase", "c4", "c7", "zelda", "halo", "t"]);
    expect(s.tiles[3].config).toEqual({ game: { platform: "n64", title: zelda.title }, visual: "logo", showName: false });
    expect(s.tiles[1]).toMatchObject({ x: 8, y: 0, w: 4, h: 5, config: { collection: 4 } });
    expect(JSON.stringify(s)).not.toContain("gameId");
    expect(JSON.stringify(s)).not.toContain("collectionId");
  });
  it("ne décrit que les collections posées sur l'accueil, avec jeux ordonnés et images", () => {
    const s = share();
    expect(s.collections.map((c) => c.key)).toEqual([4, 7]);
    const nintendo = s.collections[0];
    expect(nintendo.games.map((g) => g.title)).toEqual([zelda.title, "Super Mario 64"]);
    expect(nintendo.ordered).toBe(true);
    expect(nintendo.logoGame?.title).toBe(zelda.title);
    expect(nintendo.art).toEqual(["logo"]);
    expect(nintendo.style).toEqual({ look: "fan" });
    expect(s.collections[1].style).toEqual({ decor: true, decorSize: "l", decorTurn: 90, decorFlipX: true });
    expect(s.collections[1].art).toEqual(["icon"]);
  });
  it("reprend le fond, la netteté, la vitrine et l'ordre des chaînes", () => {
    const s = share();
    expect(s.background).toEqual({ type: "game", game: { platform: "n64", title: zelda.title } });
    expect(s.blur).toBe("soft");
    expect(s.showcase).toBe("shelves");
    expect(s.channels).toEqual(["zelda", "c4"]);
  });
});

describe("parseShare", () => {
  it("relit ce que buildShare écrit", () => {
    const s = share();
    expect(parseShare(JSON.stringify(s))).toEqual(s);
  });
  it("refuse ce qui n'est pas un accueil, et une version plus récente", () => {
    expect(() => parseShare("pas du json")).toThrow(/n'est pas un accueil/);
    expect(() => parseShare(JSON.stringify({ id: "pack", name: "Wii" }))).toThrow(/n'est pas un accueil/);
    expect(() => parseShare(JSON.stringify({ format: 1, tiles: [] }))).toThrow(/vide/);
    expect(() => parseShare(JSON.stringify({ ...share(), format: 2 }))).toThrow(/plus récente/);
  });
  it("écarte les champs dangereux ou inconnus", () => {
    const s = parseShare(JSON.stringify({
      format: 1,
      name: "x".repeat(500),
      tiles: [
        { id: "a", type: "game", size: "M", config: { game: { platform: "n64", title: "Zelda" }, image: "javascript:alert(1)", gameId: "g1" } },
        { id: "b", type: "game", size: "M", config: { game: { platform: "../etc", title: "Zelda" } } },
        { id: "c", type: "collection", size: "M", config: { collection: 99 } },
        { id: "d", type: "inconnu", size: "M" },
        { id: "e", type: "game", size: "ENORME", x: 40, y: 2, config: { game: { platform: "gc", title: "Pikmin" }, image: "data:image/svg+xml;base64,AAAA" } },
        { id: "a", type: "spacer", size: "S" },
      ],
      collections: [{ key: 5, name: "Orpheline", style: { look: "<script>", decorTurn: 9999 } }],
      background: { type: "file", stamp: 5, label: "Fond" },
    }));
    expect(s.name).toHaveLength(60);
    expect(s.tiles.map((t) => t.id)).toEqual(["a", "e"]);
    expect(s.tiles[0].config).toEqual({ game: { platform: "n64", title: "Zelda" } });
    expect(s.tiles[1]).toEqual({ id: "e", type: "game", size: "M", config: { game: { platform: "gc", title: "Pikmin" } } });
    expect(s.collections).toEqual([]);
    expect(s.background).toEqual({ type: "file", label: "Fond" });
  });
});

describe("importer chez un autre joueur", () => {
  // le PC de celui qui reçoit : Zelda sous un autre nom de fichier, pas de Halo
  const ocarina = game("y9", 40, "n64", "Legend of Zelda, The - Ocarina of Time (USA)");
  const kart = game("y8", 41, "n64", "Mario Kart 64", { variants: [game("y7", 42, "n64", "Super Mario 64 (Japan)")] });
  const games = [ocarina, kart];
  const target = {
    games,
    collections: [{ id: 2, name: "nintendo", color: "#000000", gameIds: [41] }, { id: 3, name: "RPG", color: "#000000", gameIds: [] }] as Collection[],
    styles: {} as Record<number, CollectionStyle>,
  };

  it("retrouve les jeux par console et titre, version masquée comprise", () => {
    expect(findGame(games, { platform: "n64", title: "Super Mario 64" })).toBe(kart);
    expect(findGame(games, { platform: "gc", title: "Super Mario 64" })).toBeUndefined();
  });

  it("le titre « Zelda, The » ne correspond pas à « The Legend of Zelda » : la case reste vide", () => {
    const plan = planImport(parseShare(JSON.stringify(share())), target);
    expect(plan.summary).toMatchObject({ tiles: 6, media: 1, collections: 1, reused: 1, games: 2, gamesFound: 0, background: true });
    expect(plan.summary.missing).toEqual([zelda.title, "Halo"]);
  });

  it("prépare les collections : reprise par le nom, médias toujours créés, jeux retrouvés", () => {
    const plan = planImport(parseShare(JSON.stringify(share())), { ...target, games: [...games, game("y1", 50, "n64", "The Legend of Zelda - Ocarina of Time")] });
    const [nintendo, decor] = plan.collections;
    expect(nintendo.reuse).toBe(2);
    expect(nintendo.gameIds).toEqual([50, 41]);
    expect(nintendo.logoGameId).toBe(50);
    expect(decor.reuse).toBeUndefined();
    expect(plan.summary.gamesFound).toBe(1);
    expect(importedStyle(nintendo, ["logo"], 5)).toEqual({ look: "fan", gameOrder: [50, 41], logoGameId: 50, logoStamp: 5 });
    expect(importedStyle(decor, [], 5)).toEqual({ decor: true, decorSize: "l", decorTurn: 90, decorFlipX: true });
  });

  it("donne une disposition valide : places et tailles gardées, jeu absent en case vide", () => {
    const s = parseShare(JSON.stringify(share()));
    const withZelda = [...games, game("y1", 50, "n64", "The Legend of Zelda - Ocarina of Time")];
    const layout = importedLayout(s, new Map([[4, 2], [7, 12]]), withZelda, [2, 3]);
    expect(layout.hiddenCollections).toEqual([3]);
    expect(layout.channels).toEqual(["zelda", "c4"]);
    const safe = normalizeLayout(layout, [{ id: 2, decor: false }, { id: 3, decor: false }, { id: 12, decor: true }]);
    expect(safe.tiles.map((t) => t.id)).toEqual(layout.tiles.map((t) => t.id));
    const byId = new Map(safe.tiles.map((t) => [t.id, t]));
    expect(byId.get("c4")).toMatchObject({ type: "collection", x: 8, y: 0, w: 4, h: 5, config: { collectionId: 2 } });
    expect(byId.get("c7")).toMatchObject({ type: "image", w: 1, h: 1, config: { collectionId: 12, scale: "l" } });
    expect(byId.get("zelda")?.config).toEqual({ gameId: "y1", visual: "logo", showName: false });
    const halo = byId.get("halo")!;
    expect(absentRef(halo.config?.gameId)).toEqual({ platform: "xbox", title: "Halo" });
    expect(tileGame(withZelda, halo.config?.gameId)).toBeUndefined();
    // le jeu arrive plus tard dans la bibliothèque : la case se remplit
    const later = game("y5", 60, "xbox", "Halo (Europe)");
    expect(tileGame([...withZelda, later], halo.config?.gameId)).toBe(later);
  });

  it("un accueil reçu puis réexporté garde ses jeux absents", () => {
    const layout = importedLayout(parseShare(JSON.stringify(share())), new Map(), games, []);
    const again = buildShare({ name: "Encore", now: 2, layout, collections: [], styles: {}, games });
    expect(again.tiles.find((t) => t.id === "halo")?.config?.game).toEqual({ platform: "xbox", title: "Halo" });
    expect(absentRef(absentGameId({ platform: "pc", title: "A|B" }))).toEqual({ platform: "pc", title: "A|B" });
  });

  it("adapte le fond : jeu retrouvé, image du fichier, sinon fond au hasard", () => {
    const s = parseShare(JSON.stringify(share()));
    expect(importedBackground(s, games, 9, false)).toEqual({ type: "random" });
    expect(importedBackground(s, [game("y1", 50, "n64", "The Legend of Zelda: Ocarina of Time")], 9, false)).toEqual({ type: "game", gameId: "y1" });
    expect(importedBackground({ ...s, background: { type: "file", label: "Plage" } }, games, 9, true)).toEqual({ type: "file", stamp: 9, label: "Plage" });
    expect(importedBackground({ ...s, background: { type: "file" } }, games, 9, false)).toEqual({ type: "random" });
    expect(importedBackground({ ...s, background: null }, games, 9, false)).toBeNull();
    expect(importedBackground({ ...s, background: { type: "preset", id: "candy" } }, games, 9, false)).toEqual({ type: "preset", id: "candy" });
  });
});

describe("apparence, pack et musique", () => {
  const settings = {
    theme: "dark" as const, appTheme: "wii", themePack: "wii-perso", paletteBeforePack: "neutral", uiScale: 1.1,
    backgroundStyle: "image" as const, backdropVisibility: 0.4, clearSheet: true, consoleFrames: false, classicCases: undefined, animatedBackground: true,
    libraryView: "grid" as const, coverZoom: 2, librarySort: "played" as const,
  };
  const withLook = () => buildShare({
    name: "Look", now: 1, layout: authorLayout, collections: authorCollections, styles: authorStyles, games: authorGames,
    look: lookOf(settings), pack: { id: "wii-perso", name: "Wii maison" }, music: { name: "Air du soir.mp3" },
  });

  it("garde la palette à soi, jamais un thème de pack ni un fond qui tient au PC", () => {
    const look = lookOf(settings);
    expect(look.palette).toBe("neutral");
    expect(look.backgroundStyle).toBeUndefined();
    expect(look).toMatchObject({ theme: "dark", uiScale: 1.1, backdropVisibility: 0.4, clearSheet: true, animatedBackground: true });
    expect(lookOf({ ...settings, themePack: null, appTheme: "ps3" }).palette).toBeUndefined();
    expect(look).toMatchObject({ libraryView: "grid", coverZoom: 2, librarySort: "played" });
  });

  it("emporte l'image des étagères : un jeu retrouvé par son titre, ou l'image du fichier", () => {
    const base = { name: "É", now: 1, layout: authorLayout, collections: authorCollections, styles: authorStyles, games: authorGames };
    const byGame = parseShare(JSON.stringify(buildShare({ ...base, shelf: { type: "game", gameId: "g2" } })));
    expect(byGame.shelf).toEqual({ type: "game", game: { platform: "n64", title: "Super Mario 64" } });
    const here = [game("x9", 90, "n64", "Super Mario 64")];
    expect(importedShelf(byGame, here, 5, false)).toEqual({ type: "game", gameId: "x9" });
    expect(importedShelf(byGame, [], 5, false)).toEqual({ type: "random" });
    const byFile = parseShare(JSON.stringify(buildShare({ ...base, shelf: { type: "file", stamp: 3, label: "Salon" } })));
    expect(importedShelf(byFile, [], 7, true)).toEqual({ type: "file", stamp: 7, label: "Salon" });
    expect(importedShelf(byFile, [], 7, false)).toEqual({ type: "random" });
    expect(buildShare({ ...base, shelf: { type: "random" } }).shelf).toBeUndefined();
    expect(planImport(byFile, { games: [], collections: [], styles: {} }).summary.shelf).toBe(true);
    expect(parseShare(JSON.stringify({ ...byFile, look: { coverZoom: 12, libraryView: "liste" } })).look).toEqual({ coverZoom: 4 });
  });

  it("fait l'aller-retour et relit chaque champ", () => {
    const back = parseShare(JSON.stringify(withLook()));
    expect(back.look?.palette).toBe("neutral");
    expect(back.pack).toEqual({ id: "wii-perso", name: "Wii maison" });
    expect(back.music).toEqual({ name: "Air du soir.mp3" });
    const raw = { ...withLook(), look: { theme: "violet", palette: "wii", uiScale: 9, backdropVisibility: -2, clearSheet: "oui" }, pack: { id: "../x", name: "Piège" } };
    const bad = parseShare(JSON.stringify(raw));
    expect(bad.look).toEqual({ uiScale: 1.25, backdropVisibility: 0 });
    expect(bad.pack).toBeUndefined();
  });

  it("dit si le pack est installé ici (même identifiant, sinon même nom)", () => {
    const target = { games: authorGames, collections: [], styles: {} };
    expect(planImport(withLook(), { ...target, packs: [{ id: "autre", name: "WII MAISON" }] }).summary.pack).toEqual({ name: "Wii maison", installed: "autre" });
    expect(planImport(withLook(), { ...target, packs: [] }).summary.pack).toEqual({ name: "Wii maison" });
    expect(planImport(withLook(), target).summary).toMatchObject({ look: true, music: "Air du soir.mp3" });
    expect(planImport(share(), target).summary).toMatchObject({ look: false });
    expect(planImport(share(), target).summary.music).toBeUndefined();
  });
});

describe("choix des jeux joints à un accueil", () => {
  const games = [
    game("a", 1, "3ds", "Pokémon Y"),
    game("b", 2, "n64", "The Legend of Zelda: Majora's Mask", { variants: [game("c", 3, "n64", "Majora's Mask (USA)")] }),
  ];
  it("retrouve les jeux par console et titre, une seule fois chacun", () => {
    const plan = planGameChoices([
      { platform: "3ds", title: "Pokemon Y (Europe)", media: [{ kind: "front", source: "user" }, { kind: "back", source: "iidb", url: "https://x" }], manual: { type: "file" } },
      { platform: "3ds", title: "Pokémon Y", media: [{ kind: "disc", source: "user" }] },
      { platform: "snes", title: "Mario", media: [{ kind: "front", source: "user" }] },
      { platform: "n64", title: "Majora's Mask (USA)", media: [], manual: { type: "none" } },
      { platform: "", title: "", media: [] },
    ], games);
    expect(plan.targets).toEqual([{ key: 0, gameId: 1 }, { key: 3, gameId: 2 }]);
    expect(plan.total).toBe(4);
    expect(plan.images).toBe(2);
    expect(plan.manuals).toBe(1);
  });
});

describe("art of collections reused by name", () => {
  const source = { key: 3, name: "Pokémon", color: "#F6D37C", style: {}, games: [], art: ["icon", "logo"] } as PlannedCollection["source"];
  it("takes only the images the local collection lacks, and gives them back on return", () => {
    const planned: PlannedCollection = { source, gameIds: [], reuse: 12 };
    expect(missingArt(planned, { logoStamp: 5 })).toEqual(["icon"]);
    expect(missingArt({ source, gameIds: [] }, undefined)).toEqual([]);
    const style = withArt({ logoStamp: 5, look: "fan" }, ["icon"], 9);
    expect(style).toEqual({ logoStamp: 5, look: "fan", iconStamp: 9 });
    expect(withoutArt(style, ["icon"])).toEqual({ logoStamp: 5, look: "fan" });
  });
});

describe("jaquettes des cases Jeu", () => {
  const JPG = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
  const covers = async (g: Game) => (g.id === "g1" ? JPG : g.id === "g3" ? "https://exemple.org/x.jpg" : null);

  it("part avec les jaquettes des jeux de l'auteur, dans la limite donnée", async () => {
    const s = await withCovers(share(), authorGames, covers);
    expect(s.tiles.find((t) => t.id === "zelda")?.config?.cover).toBe(JPG);
    // une adresse n'est jamais jointe : seulement une image embarquée
    expect(s.tiles.find((t) => t.id === "halo")?.config?.cover).toBeUndefined();
    const none = await withCovers(share(), authorGames, covers, 10);
    expect(none.tiles.find((t) => t.id === "zelda")?.config?.cover).toBeUndefined();
  });

  it("chez qui n'a pas le jeu, la jaquette tient la case ; chez qui l'a, elle n'est pas gardée", async () => {
    const s = parseShare(JSON.stringify(await withCovers(share(), authorGames, covers)));
    expect(s.tiles.find((t) => t.id === "zelda")?.config?.cover).toBe(JPG);
    const absent = importedLayout(s, new Map(), [], []);
    const tile = absent.tiles.find((t) => t.id === "zelda");
    expect(tile?.config?.cover).toBe(JPG);
    // survit à l'enregistrement de la disposition, et repart si l'accueil est réexporté
    expect(normalizeLayout(absent, []).tiles.find((t) => t.id === "zelda")?.config?.cover).toBe(JPG);
    expect(buildShare({ name: "Encore", now: 2, layout: absent, collections: [], styles: {}, games: [] }).tiles.find((t) => t.id === "zelda")?.config?.cover).toBe(JPG);
    const owned = importedLayout(s, new Map(), [game("y1", 50, "n64", "The Legend of Zelda: Ocarina of Time")], []);
    expect(owned.tiles.find((t) => t.id === "zelda")?.config?.cover).toBeUndefined();
  });

  it("refuse une jaquette qui n'est pas une petite image embarquée", () => {
    const raw = JSON.parse(JSON.stringify(share()));
    raw.tiles.find((t: { id: string }) => t.id === "zelda").config.cover = "https://pistage.example/pixel.gif";
    expect(parseShare(JSON.stringify(raw)).tiles.find((t) => t.id === "zelda")?.config?.cover).toBeUndefined();
  });
});

describe("accueil du mur", () => {
  it("garde les images et le fond (joints à part), jamais la musique", () => {
    const s = { ...share(), background: { type: "file" as const, label: "Plage" }, music: { name: "x.mp3" } };
    const wall = wallShare(s);
    expect(wall.music).toBeUndefined();
    expect(wall.background).toEqual({ type: "file", label: "Plage" });
    expect(wall.collections.find((c) => c.key === 7)?.art).toEqual(["icon"]);
  });
});

describe("images des cases Jeu dans le mur", () => {
  it("sort les images embarquées de la description, garde les adresses", () => {
    const big = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
    const s = share();
    const tiles = s.tiles.map((t) => (t.id === "zelda" ? { ...t, config: { ...t.config, visual: "image" as const, image: big } } : t.id === "halo" ? { ...t, config: { ...t.config, image: "https://exemple.org/a.png" } } : t));
    const { share: out, images } = detachTileImages({ ...s, tiles });
    expect(images).toEqual([{ id: "zelda", data: big }]);
    const zelda = out.tiles.find((t) => t.id === "zelda")?.config;
    expect(zelda?.image).toBeUndefined();
    expect(zelda?.imageFile).toBe(true);
    expect(out.tiles.find((t) => t.id === "halo")?.config?.image).toBe("https://exemple.org/a.png");
  });
});
