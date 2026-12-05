import { describe, expect, it } from "vitest";
import { fieldKeyAction, gameFacts } from "./quickSearchKeys";
import type { Game } from "@/domain/types";

describe("recherche globale : touches du champ", () => {
  it("un seul Échap ferme la recherche, même avec du texte tapé ou sans résultat", () => {
    expect(fieldKeyAction("Escape", true)).toBe("close");
    expect(fieldKeyAction("Escape", false)).toBe("close");
  });

  it("Entrée ouvre le meilleur résultat, rien sans résultat ; les autres touches écrivent", () => {
    expect(fieldKeyAction("Enter", true)).toBe("open");
    expect(fieldKeyAction("Enter", false)).toBeNull();
    expect(fieldKeyAction("c", true)).toBeNull();
  });
});

describe("recherche globale : fiche d'un jeu", () => {
  it("genre, studio, éditeur et année sont cherchables", () => {
    const game = { genre: "Plates-formes", developer: "Nintendo EAD", publisher: "Nintendo", year: 2001 } as Game;
    expect(gameFacts(game)).toEqual(["Plates-formes", "Nintendo EAD", "Nintendo", "2001"]);
    expect(gameFacts({} as Game)).toEqual([]);
  });
});
