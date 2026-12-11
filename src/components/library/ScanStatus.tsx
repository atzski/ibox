import type { ScanSummary } from "@/services/nativeLibrary";

/** Résumé lisible : « 12 ajoutés · 1 déplacé · 2 introuvables ». */
export function summarize(s: ScanSummary): string {
  const parts: string[] = [];
  const add = (n: number, one: string, many: string) => n > 0 && parts.push(`${n} ${n > 1 ? many : one}`);
  add(s.added, "ajouté", "ajoutés");
  add(s.updated, "mis à jour", "mis à jour");
  add(s.moved, "déplacé", "déplacés");
  add(s.reappeared, "retrouvé", "retrouvés");
  add(s.removed, "retiré", "retirés");
  add(s.missing, "introuvable", "introuvables");
  add(s.duplicates, "doublon", "doublons");
  add(s.needsReview, "à vérifier", "à vérifier");
  add(s.isoNew, ".iso à classer", ".iso à classer");
  return parts.length ? parts.join(" · ") : "Aucun changement";
}
