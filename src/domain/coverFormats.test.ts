import { describe, expect, it } from "vitest";
import { consoleTag, coverAspect, coverShaped, formatChoices, formatName, hasFormat, otherFormats } from "./coverFormats";

const iidb = (console: string | null) => ({ provider: "iidb", console });

describe("format des jaquettes", () => {
  it("propose la console du jeu, puis celles où iiDB a vraiment des jaquettes", () => {
    const items = [iidb("n64"), iidb("ds"), iidb("ds"), iidb(null), iidb("inconnue"), { provider: "steamgriddb", console: "pc" }];
    expect(formatChoices("pc", items, "pc")).toEqual(["pc", "n64", "ds"]);
  });

  it("les vraies boîtes LaunchBox comptent aussi, jamais les grilles PC", () => {
    const items = [{ provider: "launchbox", console: "3ds" }, { provider: "steam", console: "pc" }, { provider: "steamgriddb", console: "pc" }];
    expect(formatChoices("ds", items, "ds")).toEqual(["ds", "3ds"]);
  });

  it("garde le format choisi dans la liste même sans jaquette iiDB", () => {
    expect(formatChoices("pc", [], "3ds")).toEqual(["pc", "3ds"]);
    expect(formatChoices("ds", [iidb("ds")], "ds")).toEqual(["ds"]);
  });

  it("« Autre console » : tout le reste du registre", () => {
    const others = otherFormats(["pc", "ds"]);
    expect(others).toContain("3ds");
    expect(others).toContain("switch");
    expect(others).not.toContain("pc");
    expect(others).not.toContain("ds");
  });

  it("vignettes au format de la boîte choisie", () => {
    expect(coverAspect("pc")).toBeCloseTo(2 / 3);
    expect(coverAspect("ds")).toBeGreaterThan(1); // boîtier DS plus large que haut
    expect(coverAspect("switch")).toBeLessThan(coverAspect("pc"));
    expect(coverAspect("console-inconnue")).toBeCloseTo(3 / 4);
  });

  it("nomme la console d'une image seulement si elle diffère du format", () => {
    expect(consoleTag(iidb("ds"), "pc")).toBe(formatName("ds"));
    expect(consoleTag(iidb("ds"), "ds")).toBeNull();
    expect(consoleTag(iidb(null), "pc")).toBeNull();
  });

  it("le format ne concerne que les faces de la boîte", () => {
    expect(hasFormat("front") && hasFormat("back") && hasFormat("full") && hasFormat("spine") && hasFormat("disc")).toBe(true);
    expect(coverShaped("front") && coverShaped("back")).toBe(true);
    expect(coverShaped("spine") || coverShaped("disc")).toBe(false);
    expect(hasFormat("logo") || hasFormat("hero") || hasFormat("title")).toBe(false);
  });
});
