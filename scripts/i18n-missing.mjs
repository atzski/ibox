// Textes d'en.ts absents des autres langues (règle : chaque texte ajouté l'est dans toutes les
// langues de src/i18n/, voir docs/TRANSLATING.md).
//   node scripts/i18n-missing.mjs            toutes les clés d'en.ts absentes d'une langue
//   node scripts/i18n-missing.mjs ef625b9    seulement celles ajoutées depuis ce commit
// Code de sortie 1 s'il en manque.
import fs from "node:fs";
import { execSync } from "node:child_process";

const base = process.argv[2];
const keyRe = /^ {2}"((?:[^"\\]|\\.)*)":\s*"((?:[^"\\]|\\.)*)",?\s*$/;
const keys = (text) => {
  const m = new Map();
  for (const l of text.split(/\r?\n/)) {
    const r = keyRe.exec(l);
    if (r) m.set(JSON.parse(`"${r[1]}"`), JSON.parse(`"${r[2]}"`));
  }
  return m;
};
const en = keys(fs.readFileSync("src/i18n/en.ts", "utf8"));
const before = base ? keys(execSync(`git show ${base}:src/i18n/en.ts`, { encoding: "utf8", maxBuffer: 1 << 26 })) : new Map();
const wanted = [...en.keys()].filter((k) => !before.has(k));
const langs = fs.readdirSync("src/i18n").filter((f) => /^[a-z]{2,3}(-[A-Z][A-Za-z0-9]+)?\.ts$/.test(f) && f !== "en.ts");
let missing = 0;
for (const f of langs) {
  const l = keys(fs.readFileSync(`src/i18n/${f}`, "utf8"));
  const gaps = wanted.filter((k) => !l.get(k));
  missing += gaps.length;
  console.log(`${f} : ${gaps.length} texte(s) manquant(s)`);
  for (const k of gaps.slice(0, 80)) console.log(`  ${JSON.stringify(k)} → ${JSON.stringify(en.get(k))}`);
  if (gaps.length > 80) console.log(`  … et ${gaps.length - 80} autres`);
}
process.exit(missing ? 1 : 0);
