import { describe, expect, it } from "vitest";
import { handOff } from "./launcher";

describe("jeu lancé par une boutique", () => {
  it("nomme la boutique qui a vraiment lancé le jeu", () => {
    expect(handOff("Steam")).toBe("Steam a pris le relais : il suit la partie et le temps de jeu");
    expect(handOff("Riot Games")).toBe("Riot Games a pris le relais : le jeu continue hors d’iBox");
    expect(handOff("Ajout manuel")).toBe("Le jeu continue hors d’iBox");
    expect(handOff(undefined)).toBe("Le jeu continue hors d’iBox");
  });
});
