import { describe, expect, it } from "vitest";
import { firstSentences } from "./sentences";

describe("premières phrases d'une description (§43.17)", () => {
  it("français : trois phrases au plus, coupées au bon signe", () => {
    const text = "Une boulangerie céleste. Pétrissez les étoiles ! Les clients viennent de loin ? Quatrième phrase de trop. Et une cinquième.";
    expect(firstSentences(text)).toBe("Une boulangerie céleste. Pétrissez les étoiles ! Les clients viennent de loin ?");
  });

  it("français : les abréviations et les initiales ne coupent pas", () => {
    const text = "M. Dupont rencontre le Dr. Martin. Ils partent avec Mme Leroy, etc. et d'autres amis. J. R. R. Tolkien aurait aimé. Fin.";
    expect(firstSentences(text)).toBe("M. Dupont rencontre le Dr. Martin. Ils partent avec Mme Leroy, etc. et d'autres amis. J. R. R. Tolkien aurait aimé.");
  });

  it("français : guillemets, points de suspension et nombres", () => {
    const text = "Il dit « Allez ! » puis s'en va… La version 2.5 sort en 1998. Tout change. Encore une.";
    expect(firstSentences(text)).toBe("Il dit « Allez ! » puis s'en va… La version 2.5 sort en 1998. Tout change.");
  });

  it("anglais : Mr., Dr., e.g. et U.S. ne coupent pas", () => {
    const text = "Mr. Smith and Dr. Jones explore the U.S. coast. They race, e.g. on boats. \"Go!\" shouts the crowd. The end comes later.";
    expect(firstSentences(text)).toBe("Mr. Smith and Dr. Jones explore the U.S. coast. They race, e.g. on boats. \"Go!\" shouts the crowd.");
  });

  it("japonais : coupe après 。, sans espace", () => {
    const text = "星を集めよう。パンを焼こう！お客さんが来る？四つ目の文。五つ目。";
    expect(firstSentences(text)).toBe("星を集めよう。パンを焼こう！お客さんが来る？");
    expect(firstSentences("「行くぞ！」と叫んだ。次の文。三つ目。四つ目。")).toBe("「行くぞ！」と叫んだ。次の文。三つ目。");
  });

  it("texte court, sans ponctuation finale, vide : rendu tel quel", () => {
    expect(firstSentences("Deux phrases. Pas plus.")).toBe("Deux phrases. Pas plus.");
    expect(firstSentences("Pas de point final")).toBe("Pas de point final");
    expect(firstSentences("  Des   espaces\n\nen trop.  ")).toBe("Des espaces en trop.");
    expect(firstSentences(undefined)).toBe("");
    expect(firstSentences("Une. Deux.", 1)).toBe("Une.");
  });
});
