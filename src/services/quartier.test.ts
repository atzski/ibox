import { describe, expect, it, vi } from "vitest";

vi.mock("./inetbox", () => ({ call: vi.fn(), useInetbox: { getState: () => ({ user: null }) } }));

import { freshAchievements, raTime } from "./achievementFeed";
import type { SharedCapture } from "./community";
import { lightShare, ownedGames, parseShare, sharedGames, type HomeShare } from "./homeShare";
import { friendFacts, happenings, houseOrder, houseState, momentOfTheWeek, spread } from "./quartier";
import type { InetFriend } from "./inetbox";
import type { Game } from "@/domain/types";

const NOW = Date.UTC(2026, 11, 6, 20);
const H = 3600_000;
const share = (id: string, extra: Partial<SharedCapture> = {}): SharedCapture => ({
  id, kind: "screenshot", game: null, platformId: null, caption: "", size: 1, createdAt: NOW - H, authorId: "a", authorName: "Lumi", avatar: null, mine: false, ...extra,
});

describe("le quartier", () => {
  it("colore chaque maison selon l'état et range en jeu, en ligne, puis hors ligne", () => {
    expect(houseState({ status: "online", gameTitle: "Halo" })).toBe("game");
    expect(houseState({ status: "away", gameTitle: null })).toBe("online");
    expect(houseState({ status: "offline", gameTitle: "Halo" })).toBe("offline");
    const friends = [
      { displayName: "Zoé", status: "offline" as const, gameTitle: null },
      { displayName: "Bob", status: "online" as const, gameTitle: null },
      { displayName: "Ana", status: "online" as const, gameTitle: null, favorite: true },
      { displayName: "Kai", status: "online" as const, gameTitle: "Melee" },
    ];
    expect(houseOrder(friends).map((f) => f.displayName)).toEqual(["Kai", "Ana", "Bob", "Zoé"]);
  });

  it("raconte la semaine du quartier, une partie par ami et par jeu, sans les inconnus", () => {
    const activity = {
      items: [
        { friendId: "a", displayName: "Lumi", avatar: null, gameTitle: "Mario Kart 8", platformId: "switch", startedAt: NOW - 2 * H },
        { friendId: "a", displayName: "Lumi", avatar: null, gameTitle: "Mario Kart 8", platformId: "switch", startedAt: NOW - 5 * H },
        { friendId: "b", displayName: "Kai", avatar: null, gameTitle: "Vieux jeu", platformId: null, startedAt: NOW - 9 * 24 * H },
      ],
      achievements: [{ friendId: "b", displayName: "Kai", avatar: null, source: "ra" as const, gameTitle: "Super Mario 64", platformId: "n64", title: "Les 120 étoiles", unlockedAt: NOW - 30 * 60_000 }],
    };
    const wall = [
      share("s1", { kind: "layout", caption: "Minuit rétro", authorId: "a", createdAt: NOW - 3 * H }),
      share("s2", { authorId: "inconnu", authorName: "Quelqu'un" }),
      share("s3", { mine: true, authorId: "moi", authorName: "Moi", game: "Halo", createdAt: NOW - 4 * H }),
      share("s4", { authorId: "a", hidden: "reports" }),
    ];
    const list = happenings(activity, wall, new Set(["a", "b"]), NOW);
    // Lumi ne revient pas juste après sa partie : son accueil passe après le moment de Moi
    expect(list.map((h) => h.kind)).toEqual(["achievement", "play", "moment", "home"]);
    expect(list[3]).toMatchObject({ kind: "home", game: "Minuit rétro", shareId: "s1" });
    expect(list[2]).toMatchObject({ kind: "moment", who: "Moi", game: "Halo" });
  });

  it("choisit le moment de la semaine parmi les images aimées", () => {
    const wall = [
      share("a", { reactions: { love: 2 } }),
      share("b", { reactions: { love: 1, fire: 1 }, commentCount: 2 }),
      share("c", { kind: "layout", reactions: { love: 9 } }),
      share("d", { reactions: { love: 9 }, createdAt: NOW - 8 * 24 * H }),
    ];
    expect(momentOfTheWeek(wall, NOW)).toBe("b");
    expect(momentOfTheWeek([share("e")], NOW)).toBeNull();
  });
});

describe("succès envoyés à Ça bouge", () => {
  it("garde les succès récents, une fois chacun, aux longueurs du serveur", () => {
    const long = "x".repeat(200);
    const list = freshAchievements([
      { source: "ra", game: "Super Mario 64", title: "Les 120 étoiles", unlockedAt: NOW - H },
      { source: "ra", game: "Super Mario 64", title: "Les 120 étoiles", unlockedAt: NOW - H },
      { source: "steam", game: long, title: "Futur", unlockedAt: NOW + H },
      { source: "steam", game: "Halo", title: "Ancien", unlockedAt: NOW - 8 * 24 * H },
      { source: "steam", game: "Halo", title: "Déjà parti", unlockedAt: NOW - H },
    ], new Set(["steam|Halo|Déjà parti"]), NOW);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ source: "steam", unlockedAt: NOW, game: "x".repeat(160) });
    expect(list[1].title).toBe("Les 120 étoiles");
  });

  it("lit l'heure RetroAchievements en UTC", () => {
    expect(raTime("2026-12-05 21:04:11")).toBe(Date.UTC(2026, 11, 5, 21, 4, 11));
  });
});

describe("accueils du mur", () => {
  const home: HomeShare = {
    format: 1, name: "Minuit rétro", createdAt: 0,
    tiles: [
      { id: "z", type: "game", size: "M", config: { game: { platform: "n64", title: "Super Mario 64 (Europe)" } } },
      { id: "c", type: "collection", size: "M", config: { collection: 4 } },
    ],
    collections: [{ key: 4, name: "Nintendo", color: "#2F86E8", style: {}, games: [{ platform: "n64", title: "Super Mario 64" }, { platform: "n64", title: "Mario Kart 64" }], heroGame: { platform: "gc", title: "Melee" }, art: ["logo", "hero"] }],
    background: { type: "file", label: "fond.png" }, shelf: { type: "file" }, music: { name: "menu.mp3" },
  };

  it("part sans fichiers du PC (fond, étagères, musique, images des collections)", () => {
    const light = lightShare(home);
    expect(light.music).toBeUndefined();
    expect(light.background).toBeUndefined();
    expect(light.shelf).toBeUndefined();
    expect(light.collections[0].art).toEqual([]);
    expect(home.collections[0].art).toEqual(["logo", "hero"]);
    // reste un accueil iBox valide, importable comme un fichier
    expect(parseShare(JSON.stringify(light)).tiles).toHaveLength(2);
  });

  it("compte les jeux de l'accueil présents dans la bibliothèque", () => {
    expect(sharedGames(home)).toHaveLength(3);
    const games = [{ id: "1", platformId: "n64", title: "Super Mario 64", variants: [] }] as unknown as Game[];
    expect(ownedGames(home, games)).toEqual({ owned: 1, total: 3 });
  });
});

describe("Ça bouge varié", () => {
  const friend = (id: string, extra: Partial<InetFriend> = {}): InetFriend => ({ id, displayName: id.toUpperCase(), status: "online", gameTitle: null, platformId: null, ...extra });

  it("ne laisse pas un ami prendre toute la place ni revenir deux fois de suite", () => {
    const wall = [
      ...Array.from({ length: 15 }, (_, k) => share(`l${k}`, { authorId: "a", authorName: "Lumi", createdAt: NOW - (k + 1) * 60_000 })),
      share("k1", { authorId: "b", authorName: "Kai", createdAt: NOW - 3 * H }),
      share("n1", { authorId: "c", authorName: "Nova", createdAt: NOW - 4 * H }),
    ];
    const list = happenings({ items: [], achievements: [] }, wall, new Set(["a", "b", "c"]), NOW);
    expect(list.filter((h) => h.whoId === "a")).toHaveLength(2);
    list.forEach((h, i) => { if (i) expect(h.whoId).not.toBe(list[i - 1].whoId); });
  });

  it("tire une info par ami et la glisse entre les événements", () => {
    const friends = [friend("a", { houseLine: "Pause café" }), friend("b", { status: "offline" }), friend("c")];
    const profiles = { b: { games: 128, featuredGames: [{ title: "Melee", platformId: "gc" }] } };
    const facts = friendFacts(friends, profiles, { items: [], achievements: [] }, NOW, () => 0);
    expect(facts.map((f) => f.kind === "fact" && f.icon)).toEqual(["quote", "shelf", "online"]);
    const last = friendFacts(friends, profiles, { items: [], achievements: [] }, NOW, () => 0.99);
    expect(last[1]).toMatchObject({ icon: "star", what: "met en avant", subject: "Melee" });
    const wall = [share("x", { authorId: "a", createdAt: NOW - H }), share("y", { authorId: "b", createdAt: NOW - 2 * H })];
    const list = happenings({ items: [], achievements: [] }, wall, new Set(["a", "b", "c"]), NOW, 24, facts);
    expect(list).toHaveLength(5);
    expect(list.filter((h) => h.kind === "fact")).toHaveLength(3);
  });

  it("répartit les personnes sans en perdre", () => {
    const items = ["a", "a", "a", "b", "c"].map((whoId, i) => ({ whoId, i }));
    const out = spread(items);
    expect(out.map((x) => x.whoId)).toEqual(["a", "b", "a", "c", "a"]);
  });
});
