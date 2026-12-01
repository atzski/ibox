/**
 * Recommandation d'émulateur par jeu (pastille « ! » de la fiche). Logique pure, testée dans
 * `recommend.test.ts` ; l'interface est dans `components/library/Recommend*.tsx`.
 *
 * Sources, par ordre de priorité (docs/NEXTGEN.md §3.3) :
 * 1. version spécialisée du catalogue pour ce jeu (champ `games`) : Fritchii, VIctory-NVIDIA… ;
 * 2. listes de compatibilité publiques (KytyPS5, SharpEmu) pour le système actuel.
 *
 * La pastille doit rester rare : seulement pour une vraie raison (version spécialisée, ou un autre
 * émulateur mieux noté d'au moins un niveau), jamais quand le jeu n'a pas de rapport pour
 * l'émulateur actuel, jamais quand l'utilisateur a choisi lui-même un autre émulateur pour ce jeu.
 * Elle ne change rien d'elle-même : elle propose, l'utilisateur décide.
 */

/** 0 Ne démarre pas, 1 Logo, 2 Menu, 3 En jeu, 4 Jouable. */
export type Level = 0 | 1 | 2 | 3 | 4;

export const LEVEL_LABEL: Record<Level, string> = {
  0: "Ne démarre pas",
  1: "Logo",
  2: "Menu",
  3: "En jeu",
  4: "Jouable",
};

export interface CompatReport {
  level: Level;
  reports: number;
  tested?: string | null;
  date?: string | null;
}

export interface GameCompat {
  windows?: CompatReport | null;
  linux?: CompatReport | null;
  any?: CompatReport | null;
}

export interface CompatList {
  /** Paquet du catalogue : kytyps5 | sharpemu. */
  source: string;
  fetchedAt: string | null;
  page: string;
  games: Record<string, GameCompat>;
}

export type HostOs = "windows" | "linux";

/** État d'un jeu dans une liste, pour ce système ; à défaut, tous systèmes confondus. */
export interface FoundReport extends CompatReport {
  source: string;
  /** Le rapport vient d'un autre système (aucun pour celui-ci). */
  otherOs: boolean;
  /** Date de la liste (repli quand le rapport n'en a pas). */
  listDate: string | null;
}

export function reportFor(lists: readonly CompatList[], source: string, titleId: string | null | undefined, os: HostOs): FoundReport | null {
  const id = titleId?.trim().toUpperCase();
  const list = lists.find((l) => l.source === source);
  const g = id ? list?.games[id] : undefined;
  if (!list || !g) return null;
  const mine = g[os];
  const r = mine ?? g.any;
  return r ? { ...r, source, otherOs: !mine, listDate: list.fetchedAt } : null;
}

/** Paquets du catalogue que la recommandation connaît (sous-ensemble de `EmulatorPackage`). */
export interface RecPackage {
  id: string;
  name: string;
  platforms: string[];
  games: string[];
  automatic: boolean;
  windowsOnly?: boolean;
}

export interface Gpu {
  vendor?: string | null;
  rtx?: boolean;
}

/** Versions réservées aux cartes NVIDIA RTX (README des projets). */
const RTX_ONLY: Record<string, "required" | "unknown-ok"> = {
  foxhound: "required",
  // VIctory-NVIDIA : RTX demandée ; proposée aussi quand la carte n'a pas pu être lue
  "victory-nvidia": "unknown-ok",
};

export function hardwareAllows(pkgId: string, gpu: Gpu | null): boolean {
  const rule = RTX_ONLY[pkgId];
  if (!rule) return true;
  if (gpu?.rtx) return true;
  return rule === "unknown-ok" && (!gpu || !gpu.vendor);
}

/** Émulateurs qui ont une liste de compatibilité, par console. */
export const LISTED: Record<string, string[]> = {
  ps5: ["kytyps5", "sharpemu"],
  ps4: ["sharpemu"],
};

export interface RecommendInput {
  platformId: string;
  serial: string | null | undefined;
  /** Paquet de l'émulateur utilisé pour ce jeu (installation gérée, ou profil reconnu). */
  currentPackage: string | null;
  /** L'émulateur actuel a été choisi exprès pour ce jeu. */
  perGame: boolean;
  packages: readonly RecPackage[];
  lists: readonly CompatList[];
  os: HostOs;
  gpu: Gpu | null;
  /** Paquets dont une nouvelle version est connue (version spécialisée en usage : « mettre à jour »). */
  updates?: Record<string, string>;
  /** Identifiant de recommandation écarté pour ce jeu (« Ne plus proposer »). */
  dismissed?: string | null;
}

export interface Candidate {
  packageId: string;
  kind: "special" | "better" | "update";
  /** État du jeu avec ce paquet, s'il est connu. */
  report: FoundReport | null;
}

export interface Recommendation {
  /** Identifiant stable (« Ne plus proposer » le retient). */
  id: string;
  current: { packageId: string | null; report: FoundReport | null };
  items: Candidate[];
}

/** Clé d'un jeu pour les réglages durables : console + identifiant de titre (sinon identifiant iBox). */
export function gameKey(platformId: string, serial: string | null | undefined, dbId: number | undefined): string {
  const s = serial?.trim().toUpperCase();
  return `${platformId}:${s || `#${dbId ?? "?"}`}`;
}

export function recommend(input: RecommendInput): Recommendation | null {
  const { platformId, currentPackage, packages, lists, os, gpu } = input;
  const serial = input.serial?.trim().toUpperCase() || null;
  const usable = (p: RecPackage) => p.automatic && p.platforms.includes(platformId) && (os === "windows" || !p.windowsOnly);
  const currentReport = currentPackage ? reportFor(lists, currentPackage, serial, os) : null;
  const current = { packageId: currentPackage, report: currentReport };
  const done = (r: Recommendation | null) => (r && r.id === input.dismissed ? null : r);

  // 1. versions spécialisées pour ce jeu
  const special = serial ? packages.filter((p) => usable(p) && p.games.includes(serial) && hardwareAllows(p.id, gpu)) : [];
  if (special.some((p) => p.id === currentPackage)) {
    // déjà utilisée : seulement sa mise à jour
    const v = currentPackage ? input.updates?.[currentPackage] : undefined;
    return v && currentPackage ? done({ id: `update:${currentPackage}:${v}`, current, items: [{ packageId: currentPackage, kind: "update", report: currentReport }] }) : null;
  }
  // un autre émulateur choisi exprès pour ce jeu : son choix est respecté
  if (input.perGame) return null;
  if (special.length) {
    return done({ id: `special:${special.map((p) => p.id).join("+")}`, current, items: special.map((p) => ({ packageId: p.id, kind: "special", report: reportFor(lists, p.id, serial, os) })) });
  }

  // 2. listes de compatibilité : un autre émulateur mieux noté d'au moins un niveau
  const listed = LISTED[platformId] ?? [];
  // comparaison sur le système actuel seulement
  if (!serial || !currentPackage || !currentReport || currentReport.otherOs || !listed.length) return null;
  const others = listed
    .filter((id) => id !== currentPackage)
    .filter((id) => packages.some((p) => p.id === id && usable(p)))
    .map((id) => ({ id, report: reportFor(lists, id, serial, os) }))
    .filter((o): o is { id: string; report: FoundReport } => !!o.report && !o.report.otherOs);
  if (!others.length) return null;
  // égalité : KytyPS5 (plus de rapports)
  others.sort((a, b) => b.report.level - a.report.level || (a.id === "kytyps5" ? -1 : b.id === "kytyps5" ? 1 : 0));
  const best = others[0];
  if (best.report.level < currentReport.level + 1) return null;
  return done({ id: `better:${best.id}:${best.report.level}`, current, items: [{ packageId: best.id, kind: "better", report: best.report }] });
}

/** Profil de lancement → paquet du catalogue (émulateur ajouté à la main ou détecté). */
export function packageOfProfile(profileId: string | null | undefined): string | null {
  return profileId && ["kytyps5", "sharpemu", "shadps4", "xsemu"].includes(profileId) ? profileId : null;
}

/** « novembre 2026 » dans la langue demandée (locale `Intl`). */
export function monthOf(date: string | null | undefined, locale = "fr-FR"): string | null {
  const m = date?.match(/^(\d{4})-(\d{2})/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 15));
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
}
