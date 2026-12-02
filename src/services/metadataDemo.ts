import { coverAspect, formatName } from "@/domain/coverFormats";
import { expectedAspects, hasDisc } from "@/domain/coverFit";
import type { Candidate, CandidatesPage, MediaKind } from "./metadata";

/**
 * Propositions simulées de « Images du jeu » pour l'aperçu web de développement (`npm run dev`
 * hors Tauri) : aucune source n'est appelée, les images sont des rectangles dessinés ici, aux
 * proportions qu'auraient de vraies images (boîte de la console, boîte d'une autre région,
 * grille PC, tranche couchée…). Sert à vérifier le classement et les replis, console par
 * console. Jamais chargé dans l'application (import dynamique sous `import.meta.env.DEV`).
 */

let serial = 0;

/** Rectangle coloré de `w` × `h` portant un court texte (image SVG en adresse `data:`). */
function art(w: number, h: number, hue: number, text: string): string {
  const s = Math.max(10, Math.min(w, h) / 7);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<rect width="100%" height="100%" fill="hsl(${hue} 52% 60%)"/>` +
    `<rect x="${w * 0.06}" y="${h * 0.06}" width="${w * 0.88}" height="${h * 0.88}" fill="none" stroke="rgba(255,255,255,.7)" stroke-width="${Math.max(w, h) / 70}"/>` +
    `<text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" font-weight="700" font-size="${s}" fill="#fff">${text}</text>` +
    `<!-- ${serial++} --></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Dimensions d'une image de proportions `ratio` (grand côté de 600 px). */
function size(ratio: number): [number, number] {
  return ratio >= 1 ? [600, Math.round(600 / ratio)] : [Math.round(600 * ratio), 600];
}

interface Spec {
  provider: Candidate["provider"];
  ratio: number;
  label: string;
  console: string | null;
  variant?: Candidate["variant"];
  /** Dimensions annoncées par la source (SteamGridDB) ; sinon la fenêtre mesure l'image. */
  known?: [number, number];
  hue: number;
}

function candidate(kind: MediaKind, s: Spec): Candidate {
  const [w, h] = s.known ?? size(s.ratio);
  const url = art(w, h, s.hue, `${w}×${h}`);
  return { provider: s.provider, kind, url, thumb: url, label: s.label, width: s.known ? w : null, height: s.known ? h : null, score: 1, sourceGame: null, console: s.console, variant: s.variant ?? null };
}

export async function demoCandidates(kind: MediaKind, format: string, query?: string): Promise<CandidatesPage> {
  await new Promise((r) => setTimeout(r, 350));
  const name = query?.trim() || "Jeu de démonstration";
  const box = coverAspect(format);
  // boîte d'une autre région : plus haute si la boîte est large ou carrée, plus large sinon
  const foreign = box > 0.8 ? 0.62 : 1.12;
  const other = format === "ps2" ? "wii" : "ps2";
  const grid: Spec = { provider: "steamgriddb", ratio: 2 / 3, label: name, console: "pc", known: [600, 900], hue: 262 };
  const lb = (label: string, ratio: number, extra: Partial<Spec> = {}): Spec => ({ provider: "launchbox", ratio, label: `${name} · ${label}`, console: format, hue: 205, ...extra });
  let specs: Spec[] = [];
  if (query?.trim().toLowerCase() === "grilles") {
    // recherche « grilles » : seulement des grilles PC, pour voir le repli d'une boîte qui n'en veut pas
    specs = [grid, { ...grid, known: [660, 930], hue: 280 }];
  } else if (kind === "front") {
    specs = [
      { provider: "libretro", ratio: box, label: `${name} (Europe)`, console: format, hue: 150 },
      lb("Europe", box),
      lb("North America", foreign),
      lb("Europe", box, { variant: "reconstructed", hue: 190 }),
      lb("World", box, { variant: "fanart", hue: 330 }),
      grid,
      { ...grid, known: [660, 930], hue: 280 },
      ...(box >= 0.85 && box <= 1.2 ? [{ ...grid, known: [1024, 1024] as [number, number], hue: 300 }] : []),
      { provider: "launchbox", ratio: coverAspect(other), label: `${name} · ${formatName(other)} · Europe`, console: other, hue: 30 },
    ];
  } else if (kind === "back") {
    specs = [lb("Europe", box), lb("North America", foreign), lb("Europe", box, { variant: "reconstructed", hue: 190 }), lb("World", box, { variant: "fanart", hue: 330 }), grid];
  } else if (kind === "spine") {
    const spine = expectedAspects(format, "spine")[0] ?? 0.08;
    specs = [lb("Europe", spine), lb("North America", spine * 1.3), lb("Japan", 7)];
  } else if (kind === "disc") {
    specs = hasDisc(format) ? [lb("Europe", 1), lb("North America", 1), lb("World", 1, { variant: "fanart", hue: 330 })] : [];
  } else if (kind === "full") {
    const full = expectedAspects(format, "full")[0] ?? 1.5;
    specs = ["gamecube", "wii", "3ds", "switch"].includes(format) ? [{ provider: "gametdb", ratio: full, label: "GameTDB · FR · HD", console: format, hue: 20 }, { provider: "gametdb", ratio: full, label: "GameTDB · EN", console: format, hue: 40 }] : [];
  } else if (kind === "logo") {
    specs = [{ ...grid, known: [800, 310], hue: 220 }, { ...grid, known: [640, 360], hue: 240 }];
  } else if (kind === "hero") {
    specs = [{ ...grid, known: [1920, 620], hue: 220 }, { ...grid, known: [3840, 1240], hue: 240 }];
  } else {
    specs = [{ provider: "libretro", ratio: 4 / 3, label: `${name} (Europe)`, console: format, hue: 150 }];
  }
  const items = specs.map((s) => candidate(kind, s));
  return { items, format, autoUrl: kind === "front" && !query ? (items[0]?.url ?? null) : null, currentUrl: null, notes: [], pending: false };
}
