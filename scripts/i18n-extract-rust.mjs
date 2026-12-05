// Extrait les textes français des fichiers Rust (src-tauri/src) : chaînes "…" et r"…",
// hors modules de test. Les gabarits format!("… {e}") deviennent « … {0} ».
// Usage : node scripts/i18n-extract-rust.mjs > rust-strings.json
// Chaque entrée : { text, file, line, macro, context } (macro : format!, log, … ou "").
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith(".rs") && !/(^|_)tests?\.rs$/.test(f)) files.push(p);
  }
})(join(root, "src-tauri", "src"));

const FRENCH =
  /[àâçéèêëîïôûùüœ’«»]|\b(le|la|les|des|du|une|un|vos|votre|pour|avec|dans|sur|est|pas|aucun|aucune|jeux?|et|ou|ce|cette|ces|au|aux|vous|nous|plus|sans|par|qui|que|introuvable|impossible|fichier|dossier)\b/i;

/** Retire les blocs `#[cfg(test)]` (module ou fonction) en comptant les accolades. */
function stripTests(src) {
  let out = src;
  for (;;) {
    const i = out.indexOf("#[cfg(test)]");
    if (i < 0) return out;
    const open = out.indexOf("{", i);
    const semi = out.indexOf(";", i);
    if (open < 0 || (semi >= 0 && semi < open)) {
      out = out.slice(0, i) + " ".repeat(semi + 1 - i).replace(/ /g, " ") + out.slice(semi + 1);
      continue;
    }
    let depth = 0;
    let j = open;
    for (; j < out.length; j++) {
      if (out[j] === "{") depth++;
      else if (out[j] === "}" && --depth === 0) break;
    }
    // garder les sauts de ligne pour les numéros de ligne
    out = out.slice(0, i) + out.slice(i, j + 1).replace(/[^\n]/g, " ") + out.slice(j + 1);
  }
}

/** Remplace les marqueurs de format Rust par {0}, {1}… ; {{ et }} deviennent { et }. */
function template(s) {
  let n = 0;
  return s
    .replace(/\{\{|\}\}|\{[^{}]*\}/g, (m) => (m === "{{" ? "\u0001" : m === "}}" ? "\u0002" : `{${n++}}`))
    .replace(/\u0001/g, "{")
    .replace(/\u0002/g, "}");
}

// Blanchit les commentaires (ligne et bloc) sans toucher aux chaînes ni aux caractères ('"').
function blankComments(src) {
  const out = src.split("");
  const blank = (from, to) => { for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " "; };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") {
      const end = src.indexOf("\n", i);
      const stop = end < 0 ? src.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === "/" && src[i + 1] === "*") {
      let depth = 1;
      let j = i + 2;
      while (j < src.length && depth > 0) {
        if (src[j] === "/" && src[j + 1] === "*") { depth++; j += 2; }
        else if (src[j] === "*" && src[j + 1] === "/") { depth--; j += 2; }
        else j++;
      }
      blank(i, j);
      i = j;
    } else if (c === "r" && /^r#*"/.test(src.slice(i, i + 8)) && !/[A-Za-z0-9_]/.test(src[i - 1] ?? "")) {
      const hashes = /^r(#*)"/.exec(src.slice(i))[1];
      const end = src.indexOf(`"${hashes}`, i + 2 + hashes.length);
      i = end < 0 ? src.length : end + 1 + hashes.length;
    } else if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === "\\" ? 2 : 1;
      i = j + 1;
    } else if (c === "'" && (/^'\\.[^']*'/.test(src.slice(i, i + 12)) || /^'[^\\']'/u.test(src.slice(i, i + 4)))) {
      // caractère ('"', '\n', '\u{2019}') ; une durée de vie ('a) ne se referme pas
      i = src.indexOf("'", i + 2) + 1;
    } else i++;
  }
  return out.join("");
}

const out = [];
for (const file of files) {
  const src = stripTests(readFileSync(file, "utf8"));
  const lineAt = (i) => src.slice(0, i).split("\n").length;
  const re = /(?<![A-Za-z0-9_'])(?:r(#*)"([\s\S]*?)"\1|b?"((?:[^"\\]|\\[\s\S])*)")/g;
  const clean = blankComments(src);
  for (const m of clean.matchAll(re)) {
    let raw = m[2] ?? m[3];
    if (m[3] !== undefined) {
      raw = raw
        .replace(/\\\r?\n\s*/g, "")
        .replace(/\\n/g, "\n")
        .replace(/\\t/g, "\t")
        .replace(/\\u\{([0-9a-fA-F]+)\}/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/\\(.)/g, "$1");
    }
    if (!FRENCH.test(raw) || !/[a-zà-ÿ]{2}/i.test(raw)) continue;
    const before = clean.slice(Math.max(0, m.index - 160), m.index);
    const mac = /([a-z_]+!)\s*\(\s*$/.exec(before.replace(/\s+$/, ""))?.[1] ?? /([a-z_]+!)\s*\([^()]*$/.exec(before)?.[1] ?? "";
    const isAttr = /#\[error\(\s*$/.test(before);
    const isFormat = isAttr || /^(format|anyhow|bail|println|eprintln|log|info|warn|error|debug|trace|write|writeln|panic|ensure)!$/.test(mac);
    const text = (isFormat ? template(raw) : raw).replace(/\s+/g, " ").trim();
    const line = lineAt(m.index);
    out.push({ text, file: relative(root, file).replace(/\\/g, "/"), line, macro: mac, context: src.split("\n")[line - 1].trim().slice(0, 200) });
  }
}
process.stdout.write(JSON.stringify(out, null, 1));
