/**
 * Premières phrases d'un texte (description d'un jeu sur la fiche de l'écran du bas, docs/ANDROID.md
 * §43.17) : coupé net après la dernière phrase gardée, jamais au milieu d'un mot, sans « … ».
 *
 * Une phrase finit sur . ! ? … (ou 。 ！ ？ en japonais et en chinois), suivis des guillemets ou
 * parenthèses qui la ferment, puis d'une espace (ou de rien en japonais). Ne finissent pas une phrase :
 * les abréviations courantes (« M. », « Dr. », « etc. », « e.g. »), les initiales (« J. R. R. »),
 * les nombres (« 3.5 ») et un point suivi d'une minuscule.
 */

/** Abréviations suivies d'un point qui ne terminent pas une phrase (en minuscules, sans le point). */
const ABBREVIATIONS = new Set([
  // français
  "m", "mm", "mme", "mmes", "mlle", "mlles", "dr", "pr", "me", "st", "ste", "etc", "cf", "env", "av", "apr", "vol", "chap", "p", "pp", "n°", "no", "hab", "min", "max",
  // anglais
  "mr", "mrs", "ms", "messrs", "jr", "sr", "prof", "vs", "inc", "ltd", "co", "corp", "dept", "approx", "fig", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
]);

const ENDS = /[.!?…。！？]/;
const CJK_ENDS = /[。！？]/;
/** Signes qui collent à la fin de phrase : ponctuation répétée, guillemets et parenthèses fermants. */
const TRAIL = /[.!?…。！？"'»”’」』）)\]]/;

export function firstSentences(text: string | undefined | null, max = 3): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t || max <= 0) return "";
  let count = 0;
  for (let i = 0; i < t.length; i++) {
    if (!ENDS.test(t[i])) continue;
    let j = i + 1;
    while (j < t.length && TRAIL.test(t[j])) j++;
    // typographie française : « Allez ! » — l'espace avant le guillemet fermant
    while (t[j] === " " && /[»”]/.test(t[j + 1] ?? "")) {
      j += 2;
      while (j < t.length && TRAIL.test(t[j])) j++;
    }
    const run = t.slice(i, j);
    const cjk = CJK_ENDS.test(run);
    // au milieu d'un mot ou d'un nombre (« 3.5 », « U.S.A ») : pas une fin
    if (!cjk && j < t.length && t[j] !== " ") {
      i = j - 1;
      continue;
    }
    // japonais : « 「行くぞ！」と叫んだ » : la citation se ferme, la phrase continue
    if (cjk && /[」』）)]$/.test(run) && j < t.length && t[j] !== " ") {
      i = j - 1;
      continue;
    }
    if (!cjk) {
      // la suite commence par une minuscule (« Allez ! » puis…) : la phrase continue
      const continues = /^ \p{Ll}/u.test(t.slice(j, j + 2));
      const word = run === "." ? (/(\S+)$/.exec(t.slice(0, i))?.[1] ?? "").replace(/^[«"“'(\[]+/, "") : "";
      const abbreviation = !!word && (ABBREVIATIONS.has(word.toLowerCase()) || /^\p{L}$/u.test(word) || word.includes("."));
      if (abbreviation || continues) {
        i = j - 1;
        continue;
      }
    }
    count++;
    if (count >= max) return t.slice(0, j).trim();
    i = j - 1;
  }
  return t;
}
