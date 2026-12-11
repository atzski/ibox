import { describe, expect, it } from "vitest";
import { HELD_KEYS, MAX_PAD_HINTS, padHints, padKeysOf } from "./HintBar";

describe("aide des touches à la manette (docs/design/touches-manette.md §3.2)", () => {
  it("retire la croix, A « Valider » et B « Retour » : la règle, pas une information", () => {
    const hints = padHints([
      { keys: ["↑", "↓", "←", "→"], label: "Naviguer" },
      { keys: ["Entrée"], label: "Valider" },
      { keys: ["X"], label: "Jouer" },
      { keys: ["Échap"], label: "Retour" },
    ]);
    expect(hints.map((h) => h.label)).toEqual(["Jouer"]);
  });

  it("garde un A ou un B qui fait autre chose que d'habitude", () => {
    const hints = padHints([
      { keys: ["Entrée"], label: "Saisir, poser" },
      { keys: ["Échap"], label: "Terminé" },
    ]);
    expect(hints.map((h) => h.label)).toEqual(["Saisir, poser", "Terminé"]);
  });

  it("ne montre pas les touches du clavier seul, et trois indications au plus", () => {
    const hints = padHints([
      { keys: ["R"], label: "Au hasard" },
      { keys: ["X"], label: "Jouer" },
      { keys: ["F"], label: "Options" },
      { keys: ["Q", "E"], label: "Console" },
      { keys: ["Pg↑", "Pg↓"], label: "Défiler vite" },
    ]);
    expect(hints.map((h) => h.label)).toEqual(["Jouer", "Options", "Console"]);
    expect(hints.length).toBeLessThanOrEqual(MAX_PAD_HINTS);
  });
});

describe("Select et Start maintenus dans l'aide", () => {
  it("F2 (Amis) et F3 (Notifications) se dessinent avec Select et Start, et restent à la manette", () => {
    expect(padKeysOf(["F2"])).toEqual(["select"]);
    expect(padKeysOf(["F3"])).toEqual(["start"]);
    expect(HELD_KEYS.has("F2") && HELD_KEYS.has("F3")).toBe(true);
    expect(padHints([{ keys: ["/"], label: "Recherche" }, { keys: ["F2"], label: "Amis" }]).map((h) => h.label)).toEqual(["Recherche", "Amis"]);
  });
});
