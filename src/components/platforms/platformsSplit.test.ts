import { describe, expect, it } from "vitest";
import { PLATFORM_FILTERS, platformsButtons, stepButtons, toggleFilter } from "./platformsSplit";
import { parseCommand, viewOf, type SecondPlatforms } from "@/components/second/model";

describe("iBox Platforms sur deux écrans (§54)", () => {
  it("boutons des infos : la question d'abord, puis la collection et la fiche", () => {
    expect(platformsButtons({ ask: true, count: 3 })).toEqual(["yes", "no", "collection", "sheet"]);
    expect(platformsButtons({ ask: false, count: 0 })).toEqual(["sheet"]);
  });

  it("la croix : ← → dans la ligne, ↓ ↑ entre les lignes, ↑ en haut rend la main au haut", () => {
    const b = platformsButtons({ ask: true, count: 2 });
    expect(stepButtons(b, 0, "right")).toBe(1);
    expect(stepButtons(b, 1, "right")).toBe(1);
    expect(stepButtons(b, 1, "down")).toBe(2);
    expect(stepButtons(b, 3, "up")).toBe(0);
    expect(stepButtons(b, 0, "up")).toBeNull();
    // sans question : la seule ligne est la première, ↑ sort
    expect(stepButtons(["collection", "sheet"], 1, "up")).toBeNull();
  });

  it("un filtre touché deux fois revient à « Toutes »", () => {
    expect(toggleFilter(0, 2)).toBe(2);
    expect(toggleFilter(2, 2)).toBe(0);
    expect(toggleFilter(0, 0)).toBe(0);
    expect(PLATFORM_FILTERS[0].f.kind).toBe("all");
  });

  it("commandes du bas vérifiées", () => {
    expect(parseCommand({ type: "platforms", action: "select", id: "gamecube" })).toEqual({ type: "platforms", action: "select", id: "gamecube" });
    expect(parseCommand({ type: "platforms", action: "select", id: "../x" })).toBeNull();
    expect(parseCommand({ type: "platforms", action: "press", button: "yes" })).toEqual({ type: "platforms", action: "press", button: "yes" });
    expect(parseCommand({ type: "platforms", action: "press", button: "rm" })).toBeNull();
    expect(parseCommand({ type: "platforms", action: "filter", index: 3 })).toEqual({ type: "platforms", action: "filter", index: 3 });
    expect(parseCommand({ type: "platforms", action: "back" })).toEqual({ type: "platforms", action: "back" });
  });

  it("le bas montre iBox Platforms quand le haut l'a ouvert, pas pendant une partie", () => {
    const platforms: SecondPlatforms = { ids: ["gamecube"], active: "gamecube", detail: false, hand: "top", filter: 0, focus: 0, count: 0, status: "ready", emulator: null, ask: false, progress: null, buttons: ["sheet"] };
    const prefs = { enabled: true, menu: "nav", play: {} } as never;
    expect(viewOf({ phase: "menu", game: null, prefs, achievements: null, music: null, split: null, remote: null, sheet: null, platforms }).kind).toBe("platforms");
    expect(viewOf({ phase: "playing", game: null, prefs, achievements: null, music: null, split: null, remote: null, sheet: null, platforms }).kind).toBe("play");
  });
});
