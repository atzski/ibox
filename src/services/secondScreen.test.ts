import { describe, expect, it } from "vitest";
import { bottomUsable, splitLayout, type SecondStatus } from "./secondScreen";
import { DEFAULT_SECOND_PREFS } from "@/components/second/model";

const status = (patch: Partial<SecondStatus>): SecondStatus => ({
  available: true, displays: [], enabled: true, active: true, bridge: true, ...patch,
});

describe("bottomUsable : le menu peut-il rester en bas ?", () => {
  it("écran présent, surface ouverte", () => {
    expect(bottomUsable(status({}), false)).toBe(true);
  });
  it("surface en cours d'ouverture (démarrage, retour d'une partie DS)", () => {
    expect(bottomUsable(status({ active: false, opening: true }), false)).toBe(true);
  });
  it("écran laissé exprès (jeu DS, iBox en arrière-plan) : le menu reste en bas", () => {
    expect(bottomUsable(status({ active: false }), true)).toBe(true);
  });
  it("surface refusée ou fermée par Android : le menu revient en haut", () => {
    expect(bottomUsable(status({ active: false }), false)).toBe(false);
  });
  it("écran éteint par le bouton de la console : le menu revient en haut", () => {
    expect(bottomUsable(status({ on: false }), false)).toBe(false);
    expect(bottomUsable(status({ on: false, active: false }), true)).toBe(false);
  });
  it("écran débranché, ou pas encore d'état", () => {
    expect(bottomUsable(status({ available: false, active: false }), true)).toBe(false);
    expect(bottomUsable(null, false)).toBe(false);
  });
  it("plugin plus ancien, sans « on » : écran allumé", () => {
    expect(bottomUsable(status({ on: undefined }), false)).toBe(true);
  });
});

describe("splitLayout : où est le menu sur deux écrans", () => {
  const base = { capable: true, prefs: DEFAULT_SECOND_PREFS, usable: true, setupDone: true };
  it("en bas par défaut, en haut une fois les écrans inversés", () => {
    expect(splitLayout(base)).toBe("bottom");
    expect(splitLayout({ ...base, prefs: { ...DEFAULT_SECOND_PREFS, menuOnTop: true } })).toBe("top");
  });
  it("écran du bas absent, éteint ou refusé : l'accueil habituel, inversé ou non", () => {
    expect(splitLayout({ ...base, usable: false })).toBe("off");
    expect(splitLayout({ ...base, usable: false, prefs: { ...DEFAULT_SECOND_PREFS, menuOnTop: true } })).toBe("off");
  });
  it("assistant, réglage coupé, fiche ou raccourcis en bas, un seul écran : rien à part", () => {
    expect(splitLayout({ ...base, setupDone: false })).toBe("off");
    expect(splitLayout({ ...base, capable: false })).toBe("off");
    expect(splitLayout({ ...base, prefs: { ...DEFAULT_SECOND_PREFS, enabled: false } })).toBe("off");
    expect(splitLayout({ ...base, prefs: { ...DEFAULT_SECOND_PREFS, menu: "game", menuOnTop: true } })).toBe("off");
  });
});
