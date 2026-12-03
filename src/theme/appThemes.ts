/**
 * Palettes et thèmes d'iBox (règles : docs/DESIGN.md, « Thèmes »).
 *
 * - Une **palette** colore les touches et tout ce qui se manipule (accent, trait et tranche des
 *   touches, surfaces des touches, focus, tons d'action) et les teintes douces (ciel, lavande,
 *   menthe, pêche). Elle ne teinte **pas** le fond : fond neutre (`NEUTRAL`), sans décor de
 *   couleurs, pour que le fond choisi par l'utilisateur (image, motif, illustration) reste le sien.
 * - Un **thème complet** (`full`) remplace aussi la couleur d'action, l'encre, les formes (coins,
 *   trait et tranche des touches, ombres), les polices et la vitrine, jour et nuit. Ses règles CSS
 *   propres vivent dans `styles/themes/<id>.css`, sous `html[data-palette="<id>"]`.
 *
 * Un thème ne déclare que ce qu'il change : toute variable absente garde la valeur d'iBox
 * (`styles/tokens.css`), et changer de thème retire d'abord les variables du précédent.
 * Les couleurs propres à chaque console ne changent pas.
 */
import { compat } from "./cssCompat";

export interface AppTheme {
  id: string;
  name: string;
  note: string;
  /** fond, puis teintes principales (aperçu) */
  colors: string[];
  vars: Record<string, string>;
  /** Thème complet (formes, polices, vitrine) plutôt que simple palette. */
  full?: boolean;
  /**
   * Disposition de l'accueil hors personnalisation : `tiles` (cases de tailles libres, par défaut)
   * `channels` (grille régulière de 4 × 3 par page et socle avec l'heure, `ChannelHome`) ou `pad`
   * (icônes carrées, 5 × 3 par page, et rangée de touches en couleurs, `PadHome`) ou `xmb` (catégories en ligne,
   * éléments en colonne, `XmbHome` ; personnalisé sur la grille habituelle). Tous lisent la même disposition (`homeTiles`) : la personnalisation reste commune.
   */
  home?: "tiles" | "channels" | "pad" | "xmb";
  /**
   * Mode imposé : `light` = toujours clair, quel que soit le réglage Clair / Sombre (gardé tel
   * quel, il revient avec un autre thème). Pour un thème pensé pour un seul mode ; aucun thème
   * d'iBox ne l'utilise (le thème Wii a sa nuit, et c'est un pack sans images sombres qui garde
   * le clair : `forcedLightBy`, `app/shellState.ts`). `dark` = toujours sombre (thème PS3).
   */
  scheme?: "light" | "dark";
  /**
   * Réservé aux packs : absent des palettes, il ne s'applique que si le pack choisi est installé et le
   * demande (`"theme"` de son `pack.json`). Sinon, `effectiveTheme` rend la palette d'origine.
   */
  packOnly?: boolean;
}

/** `light-dark()` pour les variables d'un thème complet. */
const ld = (day: string, night: string) => `light-dark(${day}, ${night})`;

/**
 * Thème Wii : blanc et gris clair, fines rayures, une seule couleur d'action cyan, touches en pilule
 * sans tranche et au trait fin, police ronde et légère, vitrine claire. La nuit est un gris
 * anthracite. Ni logo, ni son, ni image de la console : seulement une ambiance.
 */
const WII: Record<string, string> = {
  "--brand": "#34BEED",
  "--brand-rim": "#7ED6F5",
  "--brand-lip": "#0E7FB1",
  "--brand-on": "#ffffff",
  "--brand-text": ld("#0E7FB1", "#7FD6F7"),
  "--brand-outline": ld("#8A949E", "#0E1113"),
  "--key-line": ld("#C6CDD4", "#0E1113"),
  "--key-line-soft": ld("#CDD4DA", "rgba(230, 236, 240, 0.28)"),
  "--icon-facet": ld("#A6E1F6", "#2B9FCB"),
  "--ibox-cream": ld("#F2F4F6", "#1B1F23"),
  "--ibox-cream-deep": ld("#E4E8EC", "#23282D"),
  "--ibox-tint": "#34BEED",
  "--ibox-night": "#262C32",
  "--ibox-white": ld("#FFFFFF", "#2B3238"),
  "--ibox-ink": ld("#3A434C", "#EEF2F5"),
  "--ibox-ink-soft": ld("#66717C", "#A9B4BE"),
  "--ibox-ink-faint": ld("#A9B2BB", "#6E7881"),
  "--ibox-line": ld("rgba(58, 67, 76, 0.12)", "rgba(238, 242, 245, 0.1)"),
  "--ibox-dots": ld("rgba(58, 67, 76, 0.06)", "rgba(238, 242, 245, 0.04)"),
  "--ibox-sky": "#8FD3F2",
  "--ibox-lavender": "#B8C4E8",
  "--ibox-mint": "#A8DCD0",
  "--ibox-peach": "#E6D6C8",
  "--ibox-sky-soft": ld("#E4F5FC", "#1E3440"),
  "--ibox-lavender-soft": ld("#EEF1FA", "#262C3E"),
  "--ibox-mint-soft": ld("#E8F6F2", "#1F3330"),
  "--ibox-peach-soft": ld("#F6F1EC", "#33302C"),
  "--accent": "#34BEED",
  "--accent-soft": ld("#DDF3FC", "#1E3A47"),
  "--accent-deep": "#0E7FB1",
  "--accent-text": ld("#0E7FB1", "#7FD6F7"),
  "--accent-glow": "rgba(52, 190, 237, 0.4)",
  // touche principale : un cyan assez soutenu pour un texte blanc lisible
  "--accent-key": "#0E7FB1",
  "--accent-key-on": "#ffffff",
  "--focus-ring": "#34BEED",
  "--theme-blend": "40%",
  "--theme-blend-soft": "20%",
  "--theme-veil": "30%",
  "--theme-deep": "#0E7FB1",
  "--theme-light": "#9EDDF4",
  // fond : fines rayures horizontales, sans décor de couleurs
  "--ibox-backdrop": `repeating-linear-gradient(0deg, ${ld("rgba(58, 67, 76, 0.045)", "rgba(255, 255, 255, 0.025)")} 0 2px, transparent 2px 6px)`,
  // formes : pilules au trait fin, sans tranche ; cases plus rondes, ombre diffuse et liseré
  "--radius-key": "999px",
  "--radius-key-lg": "999px",
  "--radius-tile": "2.25rem",
  "--key-stroke": "1.5px",
  "--key-lip": "0px",
  "--key-lip-hover": "0px",
  "--key-press": "1px",
  // `light-dark()` n'accepte que des couleurs : posé sur toute l'ombre, il rendait invalide le
  // `box-shadow` des touches (ni trait, ni reflet : touches sans contour)
  "--key-shine": `inset 0 -3px 6px ${ld("rgba(58, 67, 76, 0.06)", "rgba(0, 0, 0, 0.18)")}`,
  "--shadow-slab": `0 0 0 1px ${ld("rgba(58, 67, 76, 0.1)", "rgba(0, 0, 0, 0.45)")}, 0 4px 14px ${ld("rgba(58, 67, 76, 0.08)", "rgba(0, 0, 0, 0.35)")}`,
  "--shadow-slab-sm": `0 0 0 1px ${ld("rgba(58, 67, 76, 0.1)", "rgba(0, 0, 0, 0.45)")}, 0 2px 6px ${ld("rgba(58, 67, 76, 0.08)", "rgba(0, 0, 0, 0.3)")}`,
  // polices : la ronde de lecture partout, l'heure fine
  "--font-display": `"Nunito Variable", system-ui, sans-serif`,
  "--font-clock": `"Nunito Variable", system-ui, sans-serif`,
  // vitrine claire (la nuit : anthracite) ; base et brume sont lues par la scène 3D
  "--vitrine-glow": ld("#FFFFFF", "#3A4651"),
  "--vitrine-mid": ld("#EEF2F5", "#232A31"),
  "--vitrine-deep": ld("#D3DBE2", "#121518"),
  "--vitrine-base": ld("#E9EEF2", "#0E1114"),
  "--vitrine-fog": ld("#E9EEF2", "#0E1114"),
  "--vitrine-floor": ld("rgba(58, 67, 76, 0.16)", "rgba(0, 0, 0, 0.45)"),
  "--vitrine-veil": ld("238 242 245", "14 17 20"),
  "--vitrine-vignette": ld("rgba(58, 67, 76, 0.16)", "rgba(0, 0, 0, 0.5)"),
  "--vitrine-ledge": ld("rgba(58, 67, 76, 0.18)", "rgba(220, 235, 245, 0.2)"),
};

/**
 * Thème Wii U : gris-vert très pâle, verre blanc, cyan profond, touches arrondies au trait fin,
 * police neutre (Noto Sans JP). La nuit est un ardoise. Ni logo, ni son, ni image de la console.
 */
const WIIU: Record<string, string> = {
  ...WII,
  "--brand": "#00A5C8",
  "--brand-rim": "#4DD2E8",
  "--brand-lip": "#007D9B",
  "--brand-text": ld("#00708B", "#74D6EA"),
  "--brand-outline": ld("#87949A", "#0D1214"),
  "--key-line": ld("#C0CACC", "#0D1214"),
  "--key-line-soft": ld("#C9D2D3", "rgba(226, 238, 240, 0.28)"),
  "--icon-facet": ld("#8FDCEB", "#1F92AB"),
  "--ibox-cream": ld("#EEF2F0", "#1D2427"),
  "--ibox-cream-deep": ld("#DDE4E1", "#252E32"),
  "--ibox-tint": "#00A5C8",
  "--ibox-night": "#2A3438",
  "--ibox-white": ld("#FFFFFF", "#2F3A3F"),
  "--ibox-ink": ld("#3B444B", "#EBF1F3"),
  "--ibox-ink-soft": ld("#5F6A72", "#A6B4BA"),
  "--ibox-ink-faint": ld("#A2ADB4", "#6C7B82"),
  "--accent": "#00A5C8",
  "--accent-soft": ld("#D3F1F7", "#183D47"),
  "--accent-deep": "#007D9B",
  "--accent-text": ld("#00708B", "#74D6EA"),
  "--accent-glow": "rgba(0, 165, 200, 0.45)",
  "--accent-key": "#007D9B",
  "--focus-ring": "#00A5C8",
  "--theme-deep": "#007D9B",
  "--theme-light": "#8FDCEB",
  // fond : un dégradé doux, sans rayures ; les formes en relief sont celles de `PadHome`
  "--ibox-backdrop": `linear-gradient(to bottom, ${ld("#F4F7F5", "#222A2E")}, ${ld("#DAE2DE", "#171D20")})`,
  "--radius-key": "0.9rem",
  "--radius-key-lg": "1.1rem",
  "--radius-tile": "1.5rem",
  "--font-display": `"Noto Sans JP Variable", system-ui, sans-serif`,
  "--font-body": `"Noto Sans JP Variable", system-ui, sans-serif`,
  "--font-clock": `"Noto Sans JP Variable", system-ui, sans-serif`,
  // places en verre et flèches de l'accueil en icônes
  "--pad-glass-a": ld("rgba(255, 255, 255, 0.72)", "rgba(255, 255, 255, 0.10)"),
  "--pad-glass-b": ld("rgba(203, 215, 214, 0.62)", "rgba(0, 0, 0, 0.22)"),
  "--pad-rim": ld("rgba(255, 255, 255, 0.95)", "rgba(255, 255, 255, 0.20)"),
  "--pad-arrow": ld("#FFFFFF", "#55646B"),
};

/**
 * Thème PS3 : texte blanc sur une vague de la couleur du mois (`XmbBackdrop`), panneaux noirs
 * translucides, traits fins, coins presque droits. Toujours sombre. Ni logo, ni son, ni image de la console.
 */
const PS3: Record<string, string> = {
  ...WIIU,
  "--brand": "#4C8FD6",
  "--brand-rim": "#8FC0F0",
  "--brand-lip": "#2C62A0",
  "--brand-text": "#A9CFF5",
  "--brand-outline": "#0A0C10",
  "--key-line": "#0A0C10",
  "--key-line-soft": "rgba(255, 255, 255, 0.26)",
  "--icon-facet": "#5C87B5",
  "--ibox-cream": "#14171C",
  "--ibox-cream-deep": "#1D2127",
  "--ibox-tint": "#4C8FD6",
  "--ibox-night": "#22262D",
  "--ibox-white": "#252A31",
  "--ibox-ink": "#F5F7FA",
  "--ibox-ink-soft": "#B9C0CA",
  "--ibox-ink-faint": "#7C8592",
  "--accent": "#4C8FD6",
  "--accent-soft": "#213A55",
  "--accent-deep": "#2C62A0",
  "--accent-text": "#A9CFF5",
  "--accent-glow": "rgba(76, 143, 214, 0.45)",
  "--accent-key": "#2C62A0",
  "--focus-ring": "#FFFFFF",
  "--theme-deep": "#2C62A0",
  "--theme-light": "#8FC0F0",
  "--ibox-backdrop": "none",
  "--radius-key": "0.35rem",
  "--radius-key-lg": "0.45rem",
  "--radius-tile": "0.5rem",
  "--vitrine-glow": "#39424E",
  "--vitrine-mid": "#1E232A",
  "--vitrine-deep": "#0B0D10",
  "--vitrine-fog": "#0B0D10",
  "--vitrine-base": "#15181D",
  "--vitrine-veil": "11 13 16",
};

/**
 * Fond des palettes : un blanc cassé et un anthracite sans teinte. La couleur d'une palette va aux
 * touches ; le fond reste neutre, ou devient celui que l'utilisateur a choisi.
 */
export const NEUTRAL = {
  cream: "#F6F5F3",
  creamDeep: "#EAE8E5",
  dark: "#1D1C20",
  darkDeep: "#27262B",
  /** base des cartes la nuit */
  night: "#323137",
} as const;

/**
 * Variables d'une palette. `dark` et `darkDeep` (nuit de la palette) ne servent qu'aux touches et
 * aux teintes douces de nuit : jamais au fond.
 */
const v = (sky: string, lavender: string, mint: string, peach: string, dark: string, darkDeep: string, accent: string, vivid = false) => ({
  // boutons et icônes prennent la couleur du thème : doucement, sauf thème volontairement vif
  "--theme-blend": vivid ? "34%" : "40%",
  "--theme-blend-soft": vivid ? "16%" : "20%",
  "--theme-veil": vivid ? "6%" : "26%",
  "--theme-deep": vivid ? `color-mix(in srgb, ${accent} 84%, #000000)` : `color-mix(in srgb, ${accent} 72%, #334155)`,
  // fond neutre, jour et nuit : la palette ne le teinte pas
  "--ibox-cream": `light-dark(${NEUTRAL.cream}, ${NEUTRAL.dark})`,
  "--ibox-cream-deep": `light-dark(${NEUTRAL.creamDeep}, ${NEUTRAL.darkDeep})`,
  "--ibox-night": NEUTRAL.night,
  "--ibox-sky": sky,
  // cartes : à peine un souffle de la couleur du thème, pour s'accorder aux touches
  "--ibox-tint": accent,
  "--ibox-white": `light-dark(color-mix(in srgb, ${accent} 3%, #ffffff), color-mix(in srgb, ${accent} 5%, ${NEUTRAL.night}))`,
  "--ibox-lavender": lavender,
  "--ibox-mint": mint,
  "--ibox-peach": peach,
  "--ibox-sky-soft": `light-dark(color-mix(in srgb, ${sky} 26%, white), color-mix(in srgb, ${sky} 22%, ${dark}))`,
  "--ibox-lavender-soft": `light-dark(color-mix(in srgb, ${lavender} 26%, white), color-mix(in srgb, ${lavender} 22%, ${dark}))`,
  "--ibox-mint-soft": `light-dark(color-mix(in srgb, ${mint} 26%, white), color-mix(in srgb, ${mint} 22%, ${dark}))`,
  "--ibox-peach-soft": `light-dark(color-mix(in srgb, ${peach} 26%, white), color-mix(in srgb, ${peach} 22%, ${dark}))`,
  "--accent": accent,
  "--accent-soft": `light-dark(color-mix(in srgb, ${accent} 24%, white), color-mix(in srgb, ${accent} 26%, ${dark}))`,
  "--accent-deep": `color-mix(in srgb, ${accent} 70%, black)`,
  "--accent-text": `light-dark(color-mix(in srgb, ${accent} 62%, black), color-mix(in srgb, ${accent} 70%, white))`,
  "--accent-glow": `color-mix(in srgb, ${accent} 55%, transparent)`,
  "--accent-key": `color-mix(in srgb, ${accent} 70%, black)`,
  "--accent-key-on": "#ffffff",
  // toutes les touches dans la palette : trait et tranche dans l'encre du thème (au lieu du prune
  // d'iBox), surface et facette des icônes teintées, anneau de focus de la couleur du thème
  "--key-line": `light-dark(color-mix(in oklch, ${dark} 78%, ${accent}), color-mix(in oklch, ${dark} 55%, black))`,
  "--key-line-soft": `light-dark(color-mix(in oklch, ${dark} 78%, ${accent}), color-mix(in srgb, color-mix(in srgb, ${accent} 45%, white) 75%, transparent))`,
  "--brand-outline": `color-mix(in oklch, ${dark} 78%, ${accent})`,
  "--key-surface": `light-dark(color-mix(in srgb, ${accent} 11%, white), color-mix(in srgb, ${accent} 18%, ${darkDeep}))`,
  "--key-ink": `light-dark(color-mix(in oklch, ${dark} 82%, ${accent}), color-mix(in srgb, ${accent} 18%, #f6f2f2))`,
  "--icon-facet": `light-dark(color-mix(in srgb, ${accent} 42%, white), ${accent})`,
  "--focus-ring": accent,
  // pas de décor de couleurs derrière l'interface : le fond est celui de l'utilisateur
  "--ibox-backdrop": "none",
});

export const APP_THEMES: AppTheme[] = [
  { id: "ibox", name: "iBox", note: "Rose lait et fraise, la palette d'origine", colors: ["#FFF4F1", "#FF6A5C", "#FFC94A", "#6FD3AE", "#79C2F7"], vars: {} },
  { id: "lagon", name: "Lagon", note: "Turquoise éclatant et menthe", colors: [NEUTRAL.cream, "#1FC7CF", "#4FA8F0", "#3FD99A", "#FF9F7A"], vars: v("#1FC7CF", "#4FA8F0", "#3FD99A", "#FF9F7A", "#0E2226", "#15313A", "#13AEB6") },
  { id: "peche", name: "Pêche", note: "Corail vif et miel", colors: [NEUTRAL.cream, "#FF8A66", "#FF7FA8", "#FFC94D", "#FF6F61"], vars: v("#FF8A66", "#FF7FA8", "#FFC94D", "#FF6F61", "#2A1714", "#3A211C", "#F2683F") },
  { id: "lavande", name: "Lavande", note: "Violets profonds, ambiance rêveuse", colors: [NEUTRAL.cream, "#8A6CF0", "#B07CFF", "#6FA8FF", "#FF8FC8"], vars: v("#6FA8FF", "#8A6CF0", "#B07CFF", "#FF8FC8", "#1A1530", "#251E43", "#7A5AE8") },
  { id: "foret", name: "Forêt", note: "Vert sapin, mousse et sable", colors: [NEUTRAL.cream, "#3FAF6A", "#8CC152", "#2FBF8F", "#E8B25A"], vars: v("#3FAF6A", "#8CC152", "#2FBF8F", "#E8B25A", "#122019", "#1A2E23", "#2E9A58") },
  { id: "sakura", name: "Sakura", note: "Rose cerisier éclatant", colors: [NEUTRAL.cream, "#FF6FA0", "#D98CF2", "#7FD69A", "#FFA78A"], vars: v("#FF6FA0", "#D98CF2", "#7FD69A", "#FFA78A", "#2A1420", "#3A1C2D", "#F0508A") },
  { id: "ocean", name: "Océan", note: "Bleu profond et écume", colors: [NEUTRAL.cream, "#2F86E8", "#5B6CF0", "#2EC4C4", "#FF9F6E"], vars: v("#2F86E8", "#5B6CF0", "#2EC4C4", "#FF9F6E", "#0D1A2C", "#14263F", "#1F72D6") },
  { id: "agrume", name: "Agrume", note: "Citron, mandarine et menthe", colors: [NEUTRAL.cream, "#FFC21A", "#FF8A2A", "#7ED957", "#FF5E5B"], vars: v("#FFC21A", "#FF8A2A", "#7ED957", "#FF5E5B", "#261E0C", "#362B12", "#F08A0C", true) },
  { id: "brume", name: "Brume", note: "Gris bleutés, sobre mais présent", colors: [NEUTRAL.cream, "#7F98B8", "#9A92C8", "#88B8AA", "#D6A48C"], vars: v("#7F98B8", "#9A92C8", "#88B8AA", "#D6A48C", "#161B23", "#202733", "#5E7BA0") },
  { id: "bonbon", name: "Bonbon", note: "Couleurs acidulées, très joueuses", colors: [NEUTRAL.cream, "#29C2FF", "#C35CFF", "#33E39A", "#FF5FA2"], vars: v("#29C2FF", "#C35CFF", "#33E39A", "#FF5FA2", "#25132A", "#341B3B", "#E040A0", true) },
  { id: "sable", name: "Sable", note: "Désert doré et terre cuite", colors: [NEUTRAL.cream, "#E0A852", "#C98A6B", "#A8B866", "#D9694A"], vars: v("#E0A852", "#C98A6B", "#A8B866", "#D9694A", "#241B10", "#33271A", "#C8862E") },
  { id: "wii", name: "Wii", note: "", colors: ["#F2F4F6", "#34BEED", "#FFFFFF", "#C6CDD4", "#3A434C"], vars: WII, full: true, home: "channels", packOnly: true },
  { id: "wiiu", name: "Wii U", note: "", colors: ["#EEF2F0", "#00A5C8", "#FFFFFF", "#EF7D1A", "#3FA82F"], vars: WIIU, full: true, home: "pad", packOnly: true },
  { id: "ps3", name: "PS3", note: "", colors: ["#14171C", "#4C8FD6", "#FFFFFF", "#B9C0CA", "#A91A1F"], vars: PS3, full: true, home: "xmb", scheme: "dark", packOnly: true },
  { id: "aurore", name: "Aurore", note: "Rose, orange et ciel du matin", colors: [NEUTRAL.cream, "#FF7E9D", "#6FB6FF", "#FFB55C", "#FF8066"], vars: v("#6FB6FF", "#FF7E9D", "#FFB55C", "#FF8066", "#2A1618", "#3A2023", "#F2607F") },
];

/** Thèmes proposés dans « Palette de couleurs ». */
export const PALETTES: AppTheme[] = APP_THEMES.filter((t) => !t.packOnly);

/**
 * Thème vraiment appliqué. Un thème réservé aux packs demande un pack choisi (`themePack`) et installé
 * qui le déclare (`themePackTheme`, vérifié à chaque lecture du pack) ; sinon, la palette d'origine (pure, testée).
 */
export function effectiveTheme(s: { appTheme?: string; themePack?: string | null; themePackTheme?: string | null }): string {
  const id = s.appTheme ?? "ibox";
  // `undefined` : réglages d'avant cette règle, le pack n'a pas encore été relu ; on lui fait confiance ce court instant
  const granted = !!s.themePack && (s.themePackTheme === undefined || s.themePackTheme === id);
  return !granted && APP_THEMES.some((t) => t.id === id && t.packOnly) ? "ibox" : id;
}

/** Trait des touches d'iBox (`styles/tokens.css`), quand le thème n'en déclare pas. */
const DEFAULT_STROKE = 2.5;
let nominalStroke = DEFAULT_STROKE;
let dprQuery: MediaQueryList | null = null;

/**
 * Épaisseur arrondie au pixel de l'écran. Le trait (2,5 px, 1,5 px en Wii) est un `box-shadow`
 * inset, que le navigateur n'arrondit pas : sa dernière rangée de pixels tombait à moitié dans la
 * touche, d'où un bord intérieur flou sur toutes les touches et les cases.
 */
export function snapStroke(css: number, dpr: number): number {
  const d = dpr > 0 ? dpr : 1;
  return Math.max(1, Math.round(css * d)) / d;
}

/** `--key-stroke` et ses variantes plus épaisses (cadres des chaînes, tuiles bonbon), au pixel près. */
function applyStroke(): void {
  const root = document.documentElement;
  const dpr = window.devicePixelRatio || 1;
  root.style.setProperty("--key-stroke", `${snapStroke(nominalStroke, dpr)}px`);
  root.style.setProperty("--key-stroke-plus", `${snapStroke(nominalStroke + 0.5, dpr)}px`);
  root.style.setProperty("--key-stroke-bold", `${snapStroke(nominalStroke + 1.5, dpr)}px`);
  // la densité change (fenêtre déplacée sur un autre écran, zoom) : on recalcule
  dprQuery?.removeEventListener("change", applyStroke);
  dprQuery = typeof matchMedia === "function" ? matchMedia(`(resolution: ${dpr}dppx)`) : null;
  dprQuery?.addEventListener("change", applyStroke);
}

/** Applique une palette aux variables de l'interface. */
export function applyAppTheme(id: string): void {
  const root = document.documentElement;
  const all = new Set(APP_THEMES.flatMap((t) => Object.keys(t.vars)));
  all.forEach((k) => root.style.removeProperty(k));
  const t = APP_THEMES.find((x) => x.id === id);
  if (t) Object.entries(t.vars).forEach(([k, val]) => root.style.setProperty(k, compat(val)));
  root.dataset.palette = t?.id ?? "ibox";
  nominalStroke = parseFloat(t?.vars["--key-stroke"] ?? "") || DEFAULT_STROKE;
  applyStroke();
}
