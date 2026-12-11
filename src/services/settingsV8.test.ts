import { describe, expect, it } from "vitest";
import { overlayToIngame } from "./settings";

describe("réglages v8 (un seul overlay en jeu)", () => {
  it("la combinaison de l'overlay de capture devient celle du menu en jeu", () => {
    const p: Record<string, unknown> = { captureKeys: "Ctrl+F9", captureHotkey: false };
    overlayToIngame(p);
    expect(p).toEqual({ ingameKeys: "Ctrl+F9" });
  });

  it("une combinaison du menu en jeu déjà réglée est gardée", () => {
    const p: Record<string, unknown> = { captureKeys: "Ctrl+F9", ingameKeys: "Alt+M" };
    overlayToIngame(p);
    expect(p).toEqual({ ingameKeys: "Alt+M" });
  });

  it("sans réglage d'overlay, rien n'est ajouté", () => {
    const p: Record<string, unknown> = { ingameMenu: true };
    overlayToIngame(p);
    expect(p).toEqual({ ingameMenu: true });
  });
});
