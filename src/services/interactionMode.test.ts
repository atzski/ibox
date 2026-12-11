import { describe, expect, it } from "vitest";
import { consoleByDefault, isHandheld, resolveInteractionMode } from "./interactionMode";

describe("mode d'interaction", () => {
  it("Automatique : Console sur une console portable, sinon Bureau", () => {
    expect(resolveInteractionMode(undefined, { handheld: true })).toBe("console");
    expect(resolveInteractionMode("auto", { handheld: false })).toBe("desktop");
  });

  it("un choix explicite l'emporte", () => {
    expect(resolveInteractionMode("desktop", { handheld: true })).toBe("desktop");
    expect(resolveInteractionMode("console", { handheld: false })).toBe("console");
  });

  it("jamais déduit du seul système : un Linux de bureau reste Bureau", () => {
    const linux = { steamDeck: null };
    expect(isHandheld(linux)).toBe(false);
    expect(isHandheld({ ...linux, steamDeck: "Steam Deck OLED" })).toBe(true);
    expect(isHandheld({ ...linux, device: { id: "rog-ally", name: "ROG Ally", screen: null, gpu: "mid" } })).toBe(true);
    expect(isHandheld({ ...linux, handheld: true, android: true })).toBe(false);
  });
});

describe("consoleByDefault", () => {
  it("Android (Thor) est Console d'office, un PC de bureau reste Bureau", () => {
    expect(consoleByDefault({ steamDeck: null, handheld: false, device: null, android: true })).toBe(true);
    expect(consoleByDefault({ steamDeck: "Steam Deck OLED", device: null })).toBe(true);
    expect(consoleByDefault({ steamDeck: null, handheld: false, device: null, android: false })).toBe(false);
  });
});
