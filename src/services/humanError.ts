import { logUiError } from "./crashLog";

/**
 * Présentation des erreurs : une seule fonction pour tout ce qui s'affiche au joueur.
 *
 * - les causes connues (pas d'application Windows, réseau, clé refusée, coffre de Windows,
 *   erreurs système courantes) deviennent une phrase française, traduite par `src/i18n` ;
 * - les messages du natif, déjà écrits en français, passent tels quels (traduits par gabarits) ;
 * - une erreur technique brute (« TypeError: Cannot read properties… ») n'est jamais montrée :
 *   texte générique, et le détail part dans le journal repris par le rapport de problème.
 */

export const ERR_WEB_ONLY = "Disponible dans l'application Windows.";
export const ERR_NETWORK = "Connexion impossible. Vérifiez l'accès à Internet, puis réessayez.";
export const ERR_REFUSED = "Clé ou identifiant refusé. Vérifiez-les, puis réessayez.";
export const ERR_VAULT = "Le coffre de Windows est indisponible : la clé n'a pas pu être lue ou enregistrée.";
export const ERR_DENIED = "Accès refusé par Windows.";
export const ERR_NOT_FOUND = "Fichier ou dossier introuvable.";
export const ERR_BUSY = "Fichier utilisé par un autre programme. Fermez-le, puis réessayez.";
export const ERR_DISK_FULL = "Espace disque insuffisant.";
export const ERR_GENERIC = "Une erreur inattendue s'est produite. Le détail figure dans le rapport de problème (Paramètres › Système › Aide).";

/** Texte brut d'une erreur, quelle qu'en soit la forme (Error, chaîne du natif, objet). */
export function rawError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error && typeof (error as { message: unknown }).message === "string") {
    return (error as { message: string }).message;
  }
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

const RULES: [RegExp, string][] = [
  // aperçu web : pas de Tauri
  [/reading 'invoke'|__TAURI|tauri.*not (available|found)|window\.__TAURI/i, ERR_WEB_ONLY],
  [/failed to fetch|networkerror|network error|fetch failed|error sending request|dns error|timed? ?out|connection (refused|reset|closed)|ECONN|ENOTFOUND|ETIMEDOUT|os error 10060|os error 10061|os error 11001/i, ERR_NETWORK],
  [/\b40[13]\b|unauthori[sz]ed|forbidden|invalid (api )?key|api key (is )?(invalid|refused)/i, ERR_REFUSED],
  [/credential manager|keyring|no matching entry|platform secure storage|wincred/i, ERR_VAULT],
  [/os error 5\b|access is denied|permission denied/i, ERR_DENIED],
  [/os error [23]\b|cannot find the (file|path)|no such file/i, ERR_NOT_FOUND],
  [/os error 32\b|being used by another process/i, ERR_BUSY],
  [/os error 112\b|not enough space|no space left/i, ERR_DISK_FULL],
];

/** Erreur de programmation ou message système en anglais : jamais montré tel quel. */
const TECHNICAL =
  /^(\w+)?(Type|Reference|Syntax|Range|Internal|Eval|URI|Aggregate)?Error\b|cannot read propert|is not a function|is not defined|undefined|\bnull\b|panicked|unwrap|\bos error\b|^\[object |^\{/i;

/**
 * Phrase à afficher pour une erreur. `where` situe l'erreur dans le journal quand
 * elle est technique (le joueur ne voit que le texte générique).
 */
export function humanError(error: unknown, where = "interface"): string {
  const raw = rawError(error).trim();
  for (const [re, text] of RULES) if (re.test(raw)) return text;
  // TypeError, RangeError… : toujours une erreur de programmation, jamais un message pour le joueur
  const jsError = error instanceof Error && error.name !== "Error";
  if (!raw || jsError || TECHNICAL.test(raw)) {
    logUiError(where, error);
    return ERR_GENERIC;
  }
  return raw;
}
