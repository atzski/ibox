import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONSOLES, consoleHistory, localizeSpec } from "@/domain/platformCatalog";
import { DEMO_GAMES } from "@/domain/demoLibrary";
import { PC_DEMO_GAMES } from "@/domain/pcDemo";
import { tr } from "./index";
import { LANGUAGES, language } from "./languages";

/**
 * Textes qui ne passent pas par la traduction de la page (catalogue des consoles, jaquettes peintes
 * dans un canvas, fin de l'assistant) : ils doivent figurer dans `en.ts` (référence des autres
 * langues), et l'anglais de `en.ts` doit rester celui du catalogue.
 */
const EN = language("en")!.strings;
const others = LANGUAGES.filter((l) => l.code !== "en" && l.code !== "fr");

const catalogue = [
  ...CONSOLES.map((c) => c.history.fr),
  ...CONSOLES.flatMap((c) => c.specs.map((s) => s.value)).filter((v) => localizeSpec(v, "en") !== v || /[a-zà-ÿ]{4}/i.test(v)),
];
const covers = [...DEMO_GAMES, ...PC_DEMO_GAMES].flatMap((g) => [g.description, g.art.tagline]).filter((t): t is string => !!t);

describe("textes hors page", () => {
  it("catalogue des consoles : l'anglais d'en.ts est celui du catalogue", () => {
    for (const c of CONSOLES) expect(EN[c.history.fr], c.id).toBe(c.history.en);
    for (const v of CONSOLES.flatMap((c) => c.specs.map((s) => s.value))) if (EN[v]) expect(EN[v], v).toBe(localizeSpec(v, "en"));
  });

  it("catalogue, jaquettes de démonstration et fin de l'assistant ont leur anglais", () => {
    const wizard = readFileSync("src/components/start/SetupWizard.tsx", "utf8");
    const done = wizard.slice(wizard.indexOf("function Done()"));
    const finals = [...done.matchAll(/"((?:\\.|[^"\\])*)"/g)].map((m) => JSON.parse(m[0]) as string).filter((t) => t.startsWith("iBox va ") || t.startsWith("Ajoutez vos "));
    expect(finals).toHaveLength(2);
    for (const text of [...catalogue.filter((v) => localizeSpec(v, "en") !== v), ...covers, ...finals]) expect(EN[text], text).toBeTruthy();
  });

  it.each(others.map((l) => [l.code] as const))("%s : histoires des consoles traduites, anglais à défaut", (code) => {
    for (const c of CONSOLES) {
      const own = language(code)!.strings[c.history.fr];
      expect(consoleHistory(c, code)).toBe(own?.trim() ? own : c.history.en);
    }
    expect(consoleHistory(CONSOLES[0], "fr")).toBe(CONSOLES[0].history.fr);
  });

  it("générations, joueurs et valeurs techniques", () => {
    expect(tr("1re génération", "en")).toBe("Generation 1");
    expect(tr("6e génération", "en")).toBe("Generation 6");
    expect(tr("6e génération", "pt-BR")).toBe("6ª geração");
    expect(tr("6e génération", "ja")).toBe("第6世代");
    expect(tr("1 à 4 joueurs", "pt-BR")).toBe("1 a 4 jogadores");
    expect(localizeSpec("NEC VR4300, 93,75 MHz", "fr")).toBe("NEC VR4300, 93,75 MHz");
    expect(localizeSpec("NEC VR4300, 93,75 MHz", "en")).toBe("NEC VR4300, 93.75 MHz");
    expect(localizeSpec("4 Mo RDRAM (8 Mo avec l'Expansion Pak)", "pt-BR")).toBe("4 MB RDRAM (8 MB com o Expansion Pak)");
  });
});
