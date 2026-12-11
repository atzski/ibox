import { describe, expect, it } from "vitest";
import { defaultTarget, otherKinds, shapeOf, tabOf, typesFor, type CatalogHits } from "./artSearch";

describe("recherche d'images commune", () => {
  it("demande d'abord la famille utile, jamais les captures, les sons ni ce qui ne va pas à l'endroit", () => {
    expect(typesFor("game", "hero")).toEqual(["hero", "banner", "iisu_boxart", "boxart", "logo"]);
    expect(typesFor("game", "logo")).toEqual(["logo", "icon", "iisu_boxart", "boxart"]);
    expect(typesFor("game", "cover")[0]).toBe("iisu_boxart");
    // case Console : ni fonds de console ni fonds de jeu, les cadres restent
    expect(typesFor("platform", "platform")).toEqual(["platform_icon", "platform_logo", "platform_border"]);
    expect(typesFor("game", "platform")).not.toContain("hero");
    expect(typesFor("licence", "icon")).toEqual(["collection_icon"]);
  });

  it("ouvre d'abord une console pour une case Console, sinon le premier jeu", () => {
    const hits: CatalogHits = { games: [{ id: 1, name: "Wii Sports", assets: 3 }], platforms: [{ id: 7, name: "Wii", assets: 9 }], licences: [] };
    expect(defaultTarget(hits, "platform")).toEqual({ kind: "platform", id: 7, name: "Wii" });
    expect(defaultTarget(hits, "hero")).toEqual({ kind: "game", id: 1, name: "Wii Sports" });
    expect(defaultTarget({ games: [], platforms: [], licences: [{ id: 4, name: "Mario" }] }, "icon")).toEqual({ kind: "licence", id: 4, name: "Mario" });
    expect(defaultTarget({ games: [], platforms: [], licences: [] }, "logo")).toBeNull();
  });

  it("range les autres sources dans l'onglet de la même famille", () => {
    expect([otherKinds("logo")[0], otherKinds("hero")[0], otherKinds("cover")[0], otherKinds("avatar")[0]]).toEqual(["logo", "hero", "grid", "icon"]);
    expect(otherKinds("platform")).toEqual([]);
    expect([tabOf("grid"), tabOf("iisu_boxart"), tabOf("platform_icon"), tabOf("platform_border")]).toEqual(["cover", "cover", "icon", "platform_border"]);
    expect([shapeOf("hero"), shapeOf("platform_logo"), shapeOf("boxart"), shapeOf("platform_border")]).toEqual(["wide", "logo", "tall", "square"]);
  });
});
