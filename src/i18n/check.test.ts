import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error script Node sans types
import { candidates, dictionaryKeys, hasKotlin, knownExceptions, missingKeys } from "../../scripts/i18n-check.mjs";
import { translate } from "./index";

/**
 * Contrôle des traductions (scripts/i18n-check.mjs) : tout texte d'allure française de
 * l'interface, du natif Android compris, a sa traduction, et chaque clé de l'anglais existe
 * dans les autres langues. Exceptions assumées (journaux, mots-clés) : check.known.json.
 * I18N_KNOWN_UPDATE=1 npx vitest run src/i18n/check.test.ts réécrit la liste (à relire).
 */
interface Found { text: string; where: string }

/** Un gabarit se vérifie avec des valeurs à la place des marqueurs ; collé à un mot, c'est un pluriel. */
function translated(text: string): boolean {
  const fill = (plural: string) => text.replace(/(?<=[A-Za-zÀ-ÿ])\{\d+\}/g, plural).replace(/\{\d+\}/g, "3");
  return translate(fill(""), "en") !== null || translate(fill("s"), "en") !== null;
}

describe("contrôle des traductions", () => {
  const known = knownExceptions() as Set<string>;
  const all = (candidates() as Found[]).filter((f) => !translated(f.text));
  const seen = new Set<string>();
  const untranslated = all.filter((f) => !seen.has(f.text) && seen.add(f.text));
  if (process.env.I18N_KNOWN_UPDATE) {
    writeFileSync("src/i18n/check.known.json", JSON.stringify(untranslated.map((f) => f.text).sort((a, b) => a.localeCompare(b, "fr")), null, 2) + "\n");
  }

  it("aucun texte français de l'interface sans traduction", () => {
    expect(untranslated.filter((f) => !known.has(f.text)).map((f) => `${f.text}  ← ${f.where}`)).toEqual([]);
  });

  // sans le natif Android (dépôt public), ses exceptions ne peuvent pas être retrouvées
  it.skipIf(!hasKotlin())("la liste des exceptions ne garde que des textes encore là", () => {
    const still = new Set(untranslated.map((f) => f.text));
    expect([...known].filter((t) => !still.has(t))).toEqual([]);
  });

  it.each(["ja", "pt-BR"])("chaque clé de l'anglais est traduite en %s", (lang) => {
    expect(missingKeys(lang)).toEqual([]);
  });

  it("le dictionnaire anglais se lit entièrement", () => {
    expect((dictionaryKeys("en") as Map<string, string>).size).toBeGreaterThan(7000);
  });
});
