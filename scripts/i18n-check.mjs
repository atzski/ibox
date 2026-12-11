// Contrôle des traductions : liste les textes français de l'interface qui n'ont pas de
// traduction, pour qu'aucun manque ne revienne. Tourne dans `npm test`
// (src/i18n/check.test.ts) ; à la main :
//   node scripts/i18n-check.mjs          liste des manques (code de sortie 1 s'il y en a)
//
// Sources :
//   - textes des fichiers TS et TSX (scripts/i18n-extract.mjs), dès qu'ils ont l'air français
//     (accent, guillemets, ou un mot courant : « les », « vos », « jeu »…), pas seulement accentués ;
//   - messages du natif Android (Kotlin) qui arrivent à l'écran : refus des commandes
//     (`invoke.reject("…")`), notifications et toasts ;
//   - clés d'en.ts absentes ou vides dans les autres langues (ja.ts, pt-BR.ts).
// Les exceptions (journaux, mots-clés, noms propres) sont dans src/i18n/check.known.json.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");

/** Texte d'allure française : accent, guillemets ou mot courant. */
export const FRENCH =
  /[àâçéèêëîïôûùüœ«»’]|\b(le|la|les|des|du|une|un|vos|votre|pour|avec|dans|sur|est|pas|aucun|aucune|jeux?|et|ou|ce|cette|ces|au|aux|vous|nous|plus|tous|toutes?|sans|par|qui|que|mes|mon|ma|son|sa|ses|leur|encore|ici|choisir|ouvrir|fermer|ajouter|joueurs?|manettes?|partie|compte|réglages|introuvable|invalide|indisponible|refuse)\b/i;

/** Morceaux de code pris pour du texte par l'analyse lexicale. */
const CODE = /[<>=;\\]|\{(?!\d+\})|(?<!\{\d+)\}/;

/** Textes des fichiers TS et TSX qui ont l'air français (hors dictionnaires et notes de version). */
export function tsStrings() {
  const json = execFileSync(process.execPath, [join(root, "scripts/i18n-extract.mjs")], { encoding: "utf8", maxBuffer: 64 << 20 });
  return JSON.parse(json)
    .filter((f) => FRENCH.test(f.text) && !CODE.test(f.text))
    .filter((f) => !f.files.every((p) => /^src\/(i18n|content|essai)\//.test(p)))
    .map((f) => ({ text: f.text, where: f.files[0] }));
}

/** Messages du Kotlin qui arrivent à l'écran ; `$x` et `${…}` deviennent {0}, {1}… */
/** Le natif Android n'est pas dans le dépôt public : ses textes ne sont alors pas contrôlés. */
export function hasKotlin() {
  return existsSync(join(root, "src-tauri/plugins/ibox-android/android/src/main/java"));
}

export function kotlinStrings() {
  const dir = join(root, "src-tauri/plugins/ibox-android/android/src/main/java");
  if (!existsSync(dir)) return [];
  const files = [];
  (function walk(d) {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith(".kt")) files.push(p);
    }
  })(dir);
  const out = [];
  const shown = /(?:invoke\.reject|makeText|setContentTitle|setContentText|return)\(?\s*"((?:[^"\\]|\\.)*)"/g;
  for (const file of files) {
    const s = readFileSync(file, "utf8");
    for (const m of s.matchAll(shown)) {
      let k = 0;
      const text = m[1].replace(/\$\{[^}]*\}|\$[a-zA-Z_][\w.]*/g, () => `{${k++}}`).replace(/\\(.)/g, "$1");
      if (FRENCH.test(text) && /[a-zà-ÿ]{3}/i.test(text)) out.push({ text, where: relative(root, file).replace(/\\/g, "/") });
    }
  }
  return out;
}

/** Clés d'en.ts lues sans exécuter le TypeScript : `"clé": …` en début de ligne. */
export function dictionaryKeys(lang) {
  const s = readFileSync(join(root, `src/i18n/${lang}.ts`), "utf8");
  const keys = new Map();
  for (const m of s.matchAll(/^ {2}("(?:[^"\\]|\\.)*")\s*:\s*\n?\s*("(?:[^"\\]|\\.)*")/gm)) keys.set(JSON.parse(m[1]), JSON.parse(m[2]));
  return keys;
}

/** Clés de l'anglais absentes ou vides dans une autre langue. */
export function missingKeys(lang) {
  const en = dictionaryKeys("en");
  const other = dictionaryKeys(lang);
  return [...en.keys()].filter((k) => !(other.get(k) ?? "").trim());
}

/** Ce que le contrôle signale, avant la traduction (le test vérifie ensuite chaque texte). */
export function candidates() {
  return [...tsStrings(), ...kotlinStrings()];
}

export function knownExceptions() {
  return new Set(JSON.parse(readFileSync(join(root, "src/i18n/check.known.json"), "utf8")));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // la traduction des gabarits vit dans src/i18n/index.ts : le test fait la vérification complète
  try {
    execFileSync(process.platform === "win32" ? "npx.cmd" : "npx", ["vitest", "run", "src/i18n/check.test.ts"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  } catch {
    process.exit(1);
  }
}
