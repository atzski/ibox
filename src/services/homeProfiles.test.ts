import { describe, expect, it } from "vitest";
import { sameFile, sortProfiles, type HomeProfile } from "./homeProfiles";

const p = (name: string, path: string): HomeProfile => ({ name, path, createdAt: 0 });

describe("profils d'accueil", () => {
  it("reconnaît le même fichier quelle que soit l'écriture du chemin", () => {
    expect(sameFile("C:\\Users\\a\\home-profiles\\Mon accueil.ibxhome", "c:/users/a/home-profiles/mon accueil.ibxhome")).toBe(true);
    expect(sameFile("C:\\a.ibxhome", "C:\\b.ibxhome")).toBe(false);
    expect(sameFile(undefined, "C:\\a.ibxhome")).toBe(false);
  });

  it("met le profil affiché en tête, puis range par nom", () => {
    const list = [p("Zelda", "C:\\z.ibxhome"), p("Accueil de Léo", "C:\\l.ibxhome"), p("Mon accueil", "C:\\m.ibxhome")];
    expect(sortProfiles(list, "C:\\m.ibxhome").map((x) => x.name)).toEqual(["Mon accueil", "Accueil de Léo", "Zelda"]);
    expect(sortProfiles(list, undefined).map((x) => x.name)).toEqual(["Accueil de Léo", "Mon accueil", "Zelda"]);
  });
});
