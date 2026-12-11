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
    // icône posée sur la touche principale (audit 10/12) : l'encre de la touche, pas un blanc fixe ;
    // la nuit du défaut neutre, la touche est perle et une icône blanche y disparaissait.
    // Les palettes qui déclarent leurs icônes (`iconVars`) remplacent ces trois valeurs.
    "--ico-on-solid": L("on"),
    "--ico-on-solid-fill": ld("rgba(255, 255, 255, 0.18)", "rgba(0, 0, 0, 0.08)"),
    "--ico-on-solid-depth": ld("rgba(120, 20, 40, 0.35)", "rgba(0, 0, 0, 0.3)"),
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

/**
 * Couleurs des icônes d'une palette (`iconArt.tsx`, `BrandIcon.tsx`) : pour chacune des huit familles,
 * dégradé de la face (trois teintes) et du relief (deux), jour puis nuit, et l'intérieur des icônes.
 * Une palette qui ne les déclare pas garde les icônes en couleur d'iBox (valeurs par défaut des dégradés).
 */
interface IconFamily { face: readonly string[]; depth: readonly string[]; night: readonly string[]; nightDepth: readonly string[] }
interface IconPalette {
  families: Record<IconFamilyName, IconFamily>;
  /** intérieur des icônes, du haut gauche au bas droit : jour, puis nuit */
  fill: readonly [string, string];
  nightFill: readonly [string, string];
  /** icône posée sur la touche principale (fond plein de la couleur d'action) : face et relief */
  onSolid: readonly [string, string];
  onSolidDepth: string;
}
type IconFamilyName = "nav" | "red" | "green" | "blue" | "play" | "gold" | "violet" | "pink";

/** Variables `--ico-<famille>-f0..2` / `-d0..1`, `--ico-fill-0..1`, lues par les dégradés partagés des icônes. */
export function iconVars(ic: IconPalette): Record<string, string> {
  const v: Record<string, string> = {};
  for (const [fam, f] of Object.entries(ic.families)) {
    f.face.forEach((c, i) => (v[`--ico-${fam}-f${i}`] = ld(c, f.night[i])));
    f.depth.forEach((c, i) => (v[`--ico-${fam}-d${i}`] = ld(c, f.nightDepth[i])));
  }
  ic.fill.forEach((c, i) => (v[`--ico-fill-${i}`] = ld(c, ic.nightFill[i])));
  v["--ico-on-solid"] = ld(ic.onSolid[0], ic.onSolid[1]);
  v["--ico-on-solid-depth"] = ic.onSolidDepth;
  v["--ico-on-solid-fill"] = ld("rgba(255, 255, 255, 0.18)", "rgba(0, 0, 0, 0.08)");
  return v;
}

/**
 * Neutral (décembre 2026, maquette `docs/design/palettes/neutral.html`) : noir, blanc et gris, les
 * icônes recolorées sans être redessinées. Chaque famille garde un reflet de métal à peine visible
 * (argent, fumée, sauge, acier, perle, champagne, lilas gris, quartz) pour que « fermer » et
 * « valider » se distinguent encore. Le jour : traits graphite et intérieur blanc ; la nuit,
 * l'ambiance principale : traits argentés, intérieur graphite, relief presque noir.
 */
const NEUTRAL_ICONS: IconPalette = {
  families: {
    nav: { face: ["#9A9AA2", "#53535B", "#202022"], depth: ["#BBBBBF", "#96969C"], night: ["#FAFAFA", "#CACACE", "#808089"], nightDepth: ["#404044", "#1E1E1F"] },
    red: { face: ["#AA9692", "#634E4B", "#251E1D"], depth: ["#C2B9B7", "#A29390"], night: ["#FBF9F9", "#D3C7C5", "#937A76"], nightDepth: ["#483E3D", "#211D1C"] },
    green: { face: ["#96A69E", "#4F5F57", "#1E2421"], depth: ["#B9C0BD", "#939F99"], night: ["#F9FAFA", "#C7D1CC", "#7B8E85"], nightDepth: ["#3F4642", "#1D201F"] },
    blue: { face: ["#919CAC", "#495565", "#1D2126"], depth: ["#B6BCC3", "#8F98A3"], night: ["#F9FAFB", "#C4CBD4", "#738296"], nightDepth: ["#3C4149", "#1C1E22"] },
    play: { face: ["#5C5650", "#2C2926", "#0C0B0A"], depth: ["#C1BDB8", "#A09992"], night: ["#FFFFFF", "#EAE6E1", "#B5AEA6"], nightDepth: ["#47423E", "#211F1C"] },
    gold: { face: ["#B7A585", "#715E3D", "#2A2319"], depth: ["#C9C0B1", "#AC9E86"], night: ["#FBFAF9", "#DBD0BD", "#A48D65"], nightDepth: ["#4E4636", "#242019"] },
    violet: { face: ["#9C94A8", "#554D61", "#211E24"], depth: ["#BCB8C1", "#9892A0"], night: ["#FAF9FA", "#CBC6D2", "#837891"], nightDepth: ["#423E47", "#1E1C21"] },
    pink: { face: ["#A89499", "#614D52", "#241E1F"], depth: ["#C1B8BA", "#A09295"], night: ["#FAF9FA", "#D2C6C9", "#91787E"], nightDepth: ["#473E40", "#211C1E"] },
  },
  fill: ["#FFFFFF", "#ECEBE8"],
  nightFill: ["#2E2E31", "#161617"],
  // touche principale graphite le jour (icône blanche), perle la nuit (icône graphite)
  onSolid: ["#FFFFFF", "#1C1C1E"],
  onSolidDepth: "rgba(0, 0, 0, 0.3)",
};

const NEUTRAL_PAL = {
  ...p(
    { bg: "#F5F4F2", bg2: "#E8E7E4", surf: "#FFFFFF", ink: "#1D1C1B", ink2: "#6B6966", line: "#161514", a: "#232221", a2: "#5A5754", on: "#FFFFFF", soft: "#ECEBE8" },
    { bg: "#161617", bg2: "#0C0C0D", surf: "#1E1E20", ink: "#EEEDEB", ink2: "#A3A19D", line: "#040404", a: "#E9E6E1", a2: "#FFFFFF", on: "#141413", soft: "#2A2A2C" },
    0,
  ),
  ...iconVars(NEUTRAL_ICONS),
};

/** Famille de bonbon : mêmes teintes jour et nuit (seul l'intérieur des icônes change la nuit). */
const candy = (face: readonly string[], depth: readonly string[]): IconFamily => ({ face, depth, night: face, nightDepth: depth });

/**
 * The Cutest (décembre 2026, maquette `docs/design/palettes/the-cutest.html`) : la palette girly et
 * mignonne, sans rose bébé. Bonbons pastel autour du rose et du lilas, chaque famille garde sa
 * confiserie pour rester reconnaissable (barbe à papa, framboise, menthe sucrée, pervenche, pêche
 * rosée, orchidée, lilas, bonbon). Fond blanc rosé vers le lilas le jour, prune profond la nuit ;
 * touches glossy (reflet blanc sur le haut).
 */
const CUTEST_ICONS: IconPalette = {
  families: {
    nav: candy(["#F3E8FF", "#C9AEF7", "#8A68DA"], ["#B79AF0", "#7A5CCB"]),
    red: candy(["#FFD0DE", "#FF7FA6", "#E33D7B"], ["#F2709A", "#BE2F68"]),
    green: candy(["#E2FFF4", "#9DEBD0", "#45BBA8"], ["#7CD8BF", "#3BA7A2"]),
    blue: candy(["#E6EEFF", "#B3C6FF", "#7380EE"], ["#98A6F5", "#6466D2"]),
    play: candy(["#FFE0EE", "#FF9BC9", "#F0529E"], ["#F47FB6", "#C93E86"]),
    gold: candy(["#FFF1DC", "#FFC8A8", "#F7868F"], ["#F6AE8E", "#DC6E7C"]),
    violet: candy(["#F8DFFF", "#DA9BFF", "#9F55EC"], ["#C27EF2", "#8441C9"]),
    pink: candy(["#FFE6F3", "#FFB0D8", "#F665AC"], ["#F98BC1", "#D04C93"]),
  },
  fill: ["#FFFFFF", "#FFF0F7"],
  // la nuit, intérieur prune : les bonbons ressortent sans éblouir
  nightFill: ["#5A4468", "#3E2C4C"],
  onSolid: ["#FFFFFF", "#5A1A3E"],
  onSolidDepth: "rgba(160, 30, 90, 0.3)",
};

// plus clair depuis la version glossy : nacre blanche le jour, crépuscule lilas la nuit (au lieu du prune)
const CUTEST_PAL = {
  ...p(
    { bg: "#FFFAFC", bg2: "#FFF1F8", bg3: "#F6F0FF", surf: "#FFFFFF", ink: "#4A2B45", ink2: "#946A88", line: "#C98AAE", a: "#F98CC0", a2: "#FFB6D8", on: "#FFFFFF", soft: "#FFE3F0" },
    { bg: "#4A3762", bg2: "#3B2A50", bg3: "#4A2F54", surf: "#5A4472", ink: "#FFF0F8", ink2: "#DCC6E6", line: "#2A1C38", a: "#FFAED4", a2: "#FFD2E8", on: "#4A1C3C", soft: "#6A5284" },
  ),
  "--ibox-backdrop": `radial-gradient(60% 70% at 0% 0%, ${ld("#FFE4F1", "#6A4A84")} 0%, transparent 70%), radial-gradient(55% 65% at 100% 10%, ${ld("#F0E6FF", "#7E4A78")} 0%, transparent 70%), radial-gradient(60% 60% at 60% 110%, ${ld("#FFEFE8", "#4A2F54")} 0%, transparent 70%), linear-gradient(170deg, ${ld("#FFFAFC", "#4A3762")}, ${ld("#FFF6FB", "#3B2A50")})`,
  ...iconVars(CUTEST_ICONS),
};

/**
 * Nature (décembre 2026, maquette `docs/design/palettes/nature.html`) : une forêt un matin d'été.
 * Quatre verts portent tout (feuille, sapin, sauge, eucalyptus), du pastel au foncé ; le soleil, le
 * miel, la rouille d'automne et la fleur de pommier réchauffent. Valider reste vert, fermer devient
 * rouille. Fond crème du vert tendre au jaune soleil le jour, vert forêt profond la nuit.
 */
const NATURE_ICONS: IconPalette = {
  families: {
    nav: candy(["#F1F7E8", "#B3CDA2", "#62895C"], ["#8DB283", "#456F49"]),
    red: candy(["#FFE0C2", "#EE8A4E", "#BE4E2A"], ["#D2693A", "#8C3A20"]),
    green: candy(["#EBFFCF", "#93D85E", "#2F9C4E"], ["#62B64A", "#1F773D"]),
    blue: candy(["#E0F6EE", "#82CCB5", "#2E8C80"], ["#5FB09D", "#1F6A64"]),
    play: candy(["#FFF5B8", "#FFCB4C", "#F0892C"], ["#E6A231", "#B8621E"]),
    gold: candy(["#FFF1C6", "#F2BE58", "#C4862A"], ["#D7A143", "#96621F"]),
    violet: candy(["#DDF2D2", "#5FAA6A", "#22603F"], ["#3F8A55", "#18442D"]),
    pink: candy(["#FFEAE0", "#F5AE92", "#D86E5C"], ["#E38E76", "#A9483D"]),
  },
  fill: ["#FFFFFF", "#F2F8E8"],
  // la nuit, intérieur sous-bois
  nightFill: ["#2C4634", "#16261C"],
  // touche principale vert sapin le jour (icône blanche), vert pousse la nuit (icône sapin)
  onSolid: ["#FFFFFF", "#1E4A2C"],
  onSolidDepth: "rgba(10, 50, 25, 0.35)",
};

const NATURE_PAL = {
  ...p(
    { bg: "#FBFCF4", bg2: "#EEF6E2", bg3: "#FFF6DE", surf: "#FFFFFF", ink: "#22382A", ink2: "#5F7A63", line: "#3E6A48", a: "#2D7A45", a2: "#5FB55A", on: "#FFFFFF", soft: "#E3F0D6" },
    { bg: "#1D3024", bg2: "#15241B", bg3: "#22281A", surf: "#243A2C", ink: "#EAF2E2", ink2: "#B4C9AA", line: "#0E1A12", a: "#8FD65A", a2: "#C6EC9A", on: "#13281A", soft: "#2E4A37" },
  ),
  "--ibox-backdrop": `radial-gradient(45% 55% at 100% 0%, ${ld("#FFF0B8", "#3E5A3A")} 0%, transparent 70%), radial-gradient(70% 60% at 0% 100%, ${ld("#D6EBC2", "#1C3A2A")} 0%, transparent 70%), linear-gradient(165deg, ${ld("#FBFCF2", "#243B2C")} 0%, ${ld("#EFF6E2", "#1A2D21")} 55%, ${ld("#F7F3DE", "#24301E")} 100%)`,
  ...iconVars(NATURE_ICONS),
};

export const APP_THEMES: AppTheme[] = [
  { id: "ibox", name: "iBox", note: "Neutre, en noir et blanc", colors: ["#EEF0F3", "#2F3339", "#5E646E", "#FFFFFF"], vars: GRAPHITE },
  { id: "neutral", name: "Neutral", note: "Noir, blanc et gris, icônes en métal", colors: ["#161617", "#E9E6E1", "#53535B", "#F5F4F2"], vars: NEUTRAL_PAL },
  { id: "cutest", name: "The Cutest", note: "Bonbons pastel, rose et lilas, touches glossy", colors: ["#FFF6FA", "#FF7EB6", "#C9AEF7", "#9DEBD0"], vars: CUTEST_PAL },
  { id: "nature", name: "Nature", note: "Verts de forêt, touches de soleil et de miel", colors: ["#FBFCF4", "#2D7A45", "#93D85E", "#FFCB4C"], vars: NATURE_PAL },
  { id: "wii", name: "Wii", note: "", colors: ["#F2F4F6", "#34BEED", "#FFFFFF", "#C6CDD4", "#3A434C"], vars: WII, full: true, home: "channels", packOnly: true },
  { id: "wiiu", name: "Wii U", note: "", colors: ["#EEF2F0", "#00A5C8", "#FFFFFF", "#EF7D1A", "#3FA82F"], vars: WIIU, full: true, home: "pad", packOnly: true },
  { id: "ps3", name: "PS3", note: "", colors: ["#14171C", "#4C8FD6", "#FFFFFF", "#B9C0CA", "#A91A1F"], vars: PS3, full: true, home: "xmb", scheme: "dark", packOnly: true },
];

/** Thèmes proposés dans « Palette de couleurs ». */
export const PALETTES: AppTheme[] = APP_THEMES.filter((t) => !t.packOnly);

/**
 * Palettes retirées en décembre 2026 (les quatorze, puis les six pastel le 10/12) : chacune mène au défaut iBox.
 * Lu à chaque usage, pour les réglages, les profils et les accueils partagés.
 */
export const RETIRED_PALETTES: Record<string, string> = {
  // palettes disparues (anciennes, puis pastel retirées le 10/12/2026 pour les palettes faites main) :
  // l'utilisateur retombe sur Neutral
  sakura: "neutral", agrume: "neutral", sable: "neutral", lagon: "neutral", foret: "neutral", ocean: "neutral", brume: "neutral", bonbon: "neutral",
  fraise: "neutral", peche: "neutral", menthe: "neutral", ciel: "neutral", lavande: "neutral", aurore: "neutral",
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
