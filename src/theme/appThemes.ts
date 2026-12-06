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
 * Couleurs d'une palette pour un mode (jour ou nuit) : fond en léger dégradé (`bg` vers `bg2`, et
 * `bg3` éventuel), cartes (`surf`), encres, trait des touches (`line`), action (`a`) et haut de son
 * dégradé (`a2`), texte posé dessus (`on`), teinte douce (`soft`).
 */
interface Mode { bg: string; bg2: string; bg3?: string; surf: string; ink: string; ink2: string; line: string; a: string; a2: string; on: string; soft: string }

/**
 * Fond des palettes, réduit au défaut neutre : blanc légèrement froid le jour, gris charbon la nuit.
 * La couleur d'une palette va aux touches et à un très léger dégradé du fond ; le fond choisi par
 * l'utilisateur (image, illustration) passe toujours par-dessus.
 */
export const NEUTRAL = {
  cream: "#F4F5F7",
  dark: "#141518",
  /** base des cartes la nuit */
  night: "#202226",
} as const;

/**
 * Variables d'une palette (choix de décembre 2026 : couleurs pastel propres et légers
 * dégradés, ni dessin ni motif). Tout passe par `light-dark()`, couleur par couleur.
 * `blend` : part de la couleur d'action dans les tons d'action (0 pour le défaut neutre).
 */
const p = (d: Mode, n: Mode, blend = 30) => {
  const L = (k: keyof Mode) => ld(d[k] ?? d.bg2, n[k] ?? n.bg2);
  const mix = (a: string, pct: number, b: string) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;
  const both = (f: (m: Mode) => string) => ld(f(d), f(n));
  const stops = [L("bg"), d.bg3 ? `${L("bg2")} 50%` : null, d.bg3 ? L("bg3") : L("bg2")].filter(Boolean);
  return {
    "--ibox-cream": L("bg"),
    "--ibox-cream-deep": ld(`color-mix(in oklab, ${d.bg} 93%, ${d.ink})`, `color-mix(in oklab, ${n.surf} 82%, white)`),
    "--ibox-night": n.surf,
    "--ibox-white": L("surf"),
    "--ibox-tint": d.a,
    "--ibox-ink": L("ink"),
    "--ibox-ink-soft": L("ink2"),
    // la nuit, plus près de l'encre douce : il sert aussi à de petits textes (versions, dates), illisibles à 55 %
    "--ibox-ink-faint": ld(`color-mix(in oklab, ${d.ink2} 55%, ${d.bg})`, `color-mix(in oklab, ${n.ink2} 78%, ${n.bg})`),
    "--ibox-line": both((m) => mix(m.ink, 10, "transparent")),
    "--ibox-dots": both((m) => mix(m.ink, 6, "transparent")),
    "--ibox-backdrop": `linear-gradient(160deg, ${stops.join(", ")})`,
    // marque et action : la couleur de la palette, plus jamais le corail d'origine
    "--brand": L("a"),
    "--brand-rim": L("a2"),
    "--brand-lip": both((m) => mix(m.a, 80, "black")),
    "--brand-on": L("on"),
    "--brand-text": both((m) => `color-mix(in oklab, ${m.a} 62%, ${m.ink})`),
    "--brand-outline": L("line"),
    "--accent": L("a"),
    "--accent-soft": L("soft"),
    "--accent-deep": both((m) => mix(m.a, 78, "black")),
    "--accent-text": both((m) => `color-mix(in oklab, ${m.a} 62%, ${m.ink})`),
    "--accent-glow": both((m) => mix(m.a, 45, "transparent")),
    "--accent-key": L("a"),
    "--accent-key-on": L("on"),
    // texte posé sur l'accent (pastilles, badges, options choisies) : blanc le jour comme avant ;
    // la nuit, l'accent est un pastel clair (blanc pour le défaut neutre), il lui faut l'encre foncée
    "--ibox-on-accent": ld("#ffffff", n.on),
    // dégradé de la touche principale et des bascules : du haut clair vers la couleur d'action
    "--accent-key-gradient": `linear-gradient(180deg, ${L("a2")} 0%, ${L("a")} 60%, ${both((m) => mix(m.a, 86, "black"))} 100%)`,
    "--focus-ring": L("a"),
    "--icon-facet": L("a2"),
    "--key-line": L("line"),
    "--key-line-soft": ld(d.line, mix(n.ink, 80, "transparent")),
    "--key-surface": both((m) => mix(m.soft, 35, m.surf)),
    "--key-ink": L("ink"),
    "--theme-blend": `${blend}%`,
    "--theme-blend-soft": `${blend / 2}%`,
    "--theme-veil": "24%",
    "--theme-deep": mix(d.a, 72, "#334155"),
    "--theme-light": mix(d.a, 65, "#ffffff"),
    // ombres et verre teintés de l'encre de la palette (au lieu du prune)
    "--shadow-xs": `0 1px 2px ${ld(mix(d.ink, 6, "transparent"), "rgba(0, 0, 0, 0.3)")}`,
    "--shadow-sm": `0 2px 6px ${ld(mix(d.ink, 6, "transparent"), "rgba(0, 0, 0, 0.25)")}, 0 8px 18px -6px ${ld(mix(d.ink, 10, "transparent"), "rgba(0, 0, 0, 0.35)")}`,
    "--shadow-md": `0 4px 10px ${ld(mix(d.ink, 5, "transparent"), "rgba(0, 0, 0, 0.25)")}, 0 18px 40px -12px ${ld(mix(d.ink, 18, "transparent"), "rgba(0, 0, 0, 0.5)")}`,
    "--shadow-lg": `0 8px 20px ${ld(mix(d.ink, 6, "transparent"), "rgba(0, 0, 0, 0.3)")}, 0 34px 70px -20px ${ld(mix(d.ink, 26, "transparent"), "rgba(0, 0, 0, 0.6)")}`,
    "--shadow-slab": `0 6px 0 ${ld(mix(d.ink, 8, "transparent"), "rgba(0, 0, 0, 0.3)")}`,
    "--shadow-slab-sm": `0 4px 0 ${ld(mix(d.ink, 12, "transparent"), "rgba(0, 0, 0, 0.35)")}`,
    "--glass-drop": ld(mix(d.ink, 40, "transparent"), "rgba(0, 0, 0, 0.65)"),
    "--glass-halo": ld(mix(d.bg, 95, "transparent"), mix(n.bg, 90, "transparent")),
    // vitrine « Ma collection » : nuit à peine teintée de la palette (au lieu du cacao)
    "--vitrine-glow": mix(n.a, 14, "#3A3D44"),
    "--vitrine-mid": mix(n.a, 8, "#222428"),
    "--vitrine-deep": "#121316",
    "--vitrine-ledge": "rgba(255, 255, 255, 0.2)",
  };
};

/** Défaut neutre, variante Graphite : noir et blanc, aucune couleur hors des icônes et des jaquettes. */
const GRAPHITE = p(
  { bg: "#FAFBFC", bg2: "#EEF0F3", surf: "#FFFFFF", ink: "#23262C", ink2: "#69707B", line: "#1C1F24", a: "#2F3339", a2: "#5E646E", on: "#FFFFFF", soft: "#ECEEF1" },
  { bg: "#191A1D", bg2: "#111214", surf: "#202226", ink: "#EEF0F3", ink2: "#A0A6B0", line: "#060708", a: "#E6E8EC", a2: "#FFFFFF", on: "#16181C", soft: "#2C2F35" },
  0,
);

export const APP_THEMES: AppTheme[] = [
  { id: "ibox", name: "iBox", note: "Neutre, en noir et blanc", colors: ["#EEF0F3", "#2F3339", "#5E646E", "#FFFFFF"], vars: GRAPHITE },
  { id: "fraise", name: "Fraise", note: "Rose poudré et fraise douce", colors: ["#FFE9EC", "#EE6F7E", "#FFB8BF", "#FFE4E7"], vars: p(
    { bg: "#FFF7F5", bg2: "#FFE9EC", surf: "#FFFFFF", ink: "#3E2A31", ink2: "#7D6068", line: "#3E2A31", a: "#EE6F7E", a2: "#FFB8BF", on: "#FFFFFF", soft: "#FFE4E7" },
    { bg: "#211A1C", bg2: "#171214", surf: "#2A2124", ink: "#F8EEEF", ink2: "#C4AEB3", line: "#0C0809", a: "#FF8E9A", a2: "#FFC4CA", on: "#2A0E14", soft: "#3A2A2E" },
  ) },
  { id: "peche", name: "Pêche", note: "Abricot et miel pastel", colors: ["#FFEBDC", "#F2915E", "#FFD2A6", "#FFE9DA"], vars: p(
    { bg: "#FFF9F3", bg2: "#FFEBDC", surf: "#FFFFFF", ink: "#3D2A1E", ink2: "#7E6352", line: "#3D2A1E", a: "#F2915E", a2: "#FFD2A6", on: "#3A1D0E", soft: "#FFE9DA" },
    { bg: "#211C18", bg2: "#161310", surf: "#2A2420", ink: "#FAF0E8", ink2: "#C8B5A6", line: "#0B0806", a: "#FFAA7A", a2: "#FFD8B5", on: "#2E1608", soft: "#3A2F27" },
  ) },
  { id: "menthe", name: "Menthe", note: "Vert d'eau et menthe fraîche", colors: ["#E2F5EE", "#45C29A", "#AEEBD3", "#DDF4EA"], vars: p(
    { bg: "#F6FCF9", bg2: "#E2F5EE", surf: "#FFFFFF", ink: "#1E3730", ink2: "#587269", line: "#1E3730", a: "#45C29A", a2: "#AEEBD3", on: "#0D3326", soft: "#DDF4EA" },
    { bg: "#18201D", bg2: "#101513", surf: "#1E2724", ink: "#EAF6F1", ink2: "#A2BAB1", line: "#050807", a: "#6FD8B2", a2: "#BDF1DC", on: "#0A2A1E", soft: "#24352F" },
  ) },
  { id: "ciel", name: "Ciel", note: "Bleu ciel pastel", colors: ["#E2EEFC", "#4A93E0", "#B2D6FA", "#E0ECFB"], vars: p(
    { bg: "#F7FAFF", bg2: "#E2EEFC", surf: "#FFFFFF", ink: "#1E2C3E", ink2: "#5A6B80", line: "#1E2C3E", a: "#4A93E0", a2: "#B2D6FA", on: "#FFFFFF", soft: "#E0ECFB" },
    { bg: "#181C24", bg2: "#101318", surf: "#1E232C", ink: "#EAF1FA", ink2: "#A0AEC0", line: "#05070A", a: "#7DB6F2", a2: "#C6E0FC", on: "#0B1C30", soft: "#243142" },
  ) },
  { id: "lavande", name: "Lavande", note: "Lilas et pervenche pastel", colors: ["#ECE6FB", "#8B76E3", "#D2C6FF", "#ECE6FC"], vars: p(
    { bg: "#FAF8FF", bg2: "#ECE6FB", surf: "#FFFFFF", ink: "#2C2645", ink2: "#686282", line: "#2C2645", a: "#8B76E3", a2: "#D2C6FF", on: "#FFFFFF", soft: "#ECE6FC" },
    { bg: "#1C1924", bg2: "#121017", surf: "#23202D", ink: "#F0EDFA", ink2: "#ABA5C2", line: "#06050A", a: "#AE9CF5", a2: "#DCD3FF", on: "#1A1235", soft: "#2E2A40" },
  ) },
  { id: "aurore", name: "Aurore", note: "Dégradé rose, lilas et bleu pastel", colors: ["#F3EEFE", "#B57BE0", "#FFB3CC", "#F1E7FA"], vars: p(
    { bg: "#FFF1F5", bg2: "#F3EEFE", bg3: "#E9F3FF", surf: "#FFFFFF", ink: "#2F2840", ink2: "#6E6682", line: "#2F2840", a: "#B57BE0", a2: "#FFB3CC", on: "#FFFFFF", soft: "#F1E7FA" },
    { bg: "#201820", bg2: "#191722", bg3: "#141A22", surf: "#24212D", ink: "#F4EEFA", ink2: "#ADA5C0", line: "#06050A", a: "#CDA0F2", a2: "#FFC2D6", on: "#24103A", soft: "#30293F" },
  ) },
  { id: "wii", name: "Wii", note: "", colors: ["#F2F4F6", "#34BEED", "#FFFFFF", "#C6CDD4", "#3A434C"], vars: WII, full: true, home: "channels", packOnly: true },
  { id: "wiiu", name: "Wii U", note: "", colors: ["#EEF2F0", "#00A5C8", "#FFFFFF", "#EF7D1A", "#3FA82F"], vars: WIIU, full: true, home: "pad", packOnly: true },
  { id: "ps3", name: "PS3", note: "", colors: ["#14171C", "#4C8FD6", "#FFFFFF", "#B9C0CA", "#A91A1F"], vars: PS3, full: true, home: "xmb", scheme: "dark", packOnly: true },
];

/** Thèmes proposés dans « Palette de couleurs ». */
export const PALETTES: AppTheme[] = APP_THEMES.filter((t) => !t.packOnly);

/**
 * Palettes retirées en décembre 2026 (sept palettes pastel au lieu de quatorze) : chacune mène à la
 * plus proche. Lu à chaque usage, pour les réglages, les profils et les accueils partagés.
 */
export const RETIRED_PALETTES: Record<string, string> = {
  sakura: "fraise", agrume: "peche", sable: "peche", lagon: "menthe", foret: "menthe", ocean: "ciel", brume: "ciel", bonbon: "aurore",
};
export const paletteId = (id: string): string => RETIRED_PALETTES[id] ?? id;

/**
 * Thème vraiment appliqué. Un thème réservé aux packs demande un pack choisi (`themePack`) et installé
 * qui le déclare (`themePackTheme`, vérifié à chaque lecture du pack) ; sinon, la palette d'origine (pure, testée).
 */
export function effectiveTheme(s: { appTheme?: string; themePack?: string | null; themePackTheme?: string | null }): string {
  const id = paletteId(s.appTheme ?? "ibox");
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
