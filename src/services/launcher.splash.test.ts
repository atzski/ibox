import { describe, expect, it } from "vitest";
import { splashWanted } from "./launcher";

describe("écran de lancement du jeu", () => {
  it("activé sur Android, pas ailleurs, tant que le réglage n'a pas été touché", () => {
    expect(splashWanted({}, true)).toBe(true);
    expect(splashWanted({}, false)).toBe(false);
  });
  it("le réglage l'emporte", () => {
    expect(splashWanted({ launchSplash: false }, true)).toBe(false);
    expect(splashWanted({ launchSplash: true }, false)).toBe(true);
  });
});
