import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { translate } from "./index";

/**
 * Filet contre les textes français du moteur natif (src-tauri/src) affichés sans traduction :
 * erreurs renvoyées aux commandes, notes, notifications. Chaque littéral français du Rust
 * (hors tests et journaux `log::…`) doit avoir sa traduction anglaise, sauf ceux listés dans
 * `rust-coverage.known.json` (journaux internes, mots-clés de recherche, données). Un texte
 * nouveau fait échouer ce test : l'ajouter aux dictionnaires (en, ja, pt-BR) ou, s'il ne
 * s'affiche jamais, à la liste. Un gabarit `format!("… {e}")` se traduit par une clé `… {0}`.
 * Un texte « traduit » qui garde du français vient d'un gabarit trop large (« {0} de {1} »
 * remplaçait seulement « de ») : il lui faut sa propre clé.
 */
const KNOWN = "src/i18n/rust-coverage.known.json";
const LOG = /^(log|info|warn|error|debug|trace|println|eprintln|panic|assert|assert_eq|debug_assert|unreachable|expect)!$/;
const ACCENT = /[àâçéèêëîïôûùüœ«»]/;

interface Found { text: string; file: string; line: number; macro: string; context: string }

function untranslated(): Found[] {
  const json = execFileSync(process.execPath, ["scripts/i18n-extract-rust.mjs"], { encoding: "utf8", maxBuffer: 64 << 20 });
  const seen = new Set<string>();
  return (JSON.parse(json) as Found[]).filter((f) => {
    if (seen.has(f.text)) return false;
    seen.add(f.text);
    if (LOG.test(f.macro) || /\b(log::|eprintln!|println!|\.expect\()/.test(f.context)) return false;
    if (f.text.length > 600) return false; // scripts embarqués (PowerShell…)
    if (/\b(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER)\b/.test(f.text)) return false;
    // les deux formes d'un marqueur collé à un mot (pluriel vide ou « s »)
    const fill = (plural: string) => f.text.replace(/(?<=[A-Za-zÀ-ÿ])\{\d+\}/g, plural).replace(/\{\d+\}/g, "3");
    const out = translate(fill(""), "en") ?? translate(fill("s"), "en");
    return out === null || (ACCENT.test(out) && ACCENT.test(f.text));
  });
}

describe("couverture de la traduction du moteur natif", () => {
  const missing = untranslated();
  // I18N_KNOWN_UPDATE=1 npx vitest run src/i18n/rust-coverage.test.ts : réécrit la liste (à relire avant de commiter)
  if (process.env.I18N_KNOWN_UPDATE) {
    writeFileSync(KNOWN, JSON.stringify([...new Set(missing.map((f) => f.text))].sort((a, b) => a.localeCompare(b, "fr")), null, 2) + "\n");
  }
  const known = new Set(JSON.parse(readFileSync(KNOWN, "utf8")) as string[]);

  it("aucun nouveau texte natif français sans traduction", () => {
    const fresh = missing.filter((f) => !known.has(f.text)).map((f) => `${f.text}  ← ${f.file}:${f.line}`);
    expect(fresh).toEqual([]);
  });

  it("la liste des textes natifs écartés ne garde rien de déjà traduit", () => {
    const still = new Set(missing.map((f) => f.text));
    expect([...known].filter((text) => !still.has(text))).toEqual([]);
  });
});
