import { describe, expect, it } from "vitest";
import { APP_THEMES, effectiveTheme, PALETTES, paletteId, RETIRED_PALETTES, snapStroke } from "./appThemes";
import { forcedDark, forcedLightBy } from "@/app/shellState";
import { resolveLightDark } from "./useCssVar";

describe("thèmes", () => {
  it("identifiants uniques, palette d'origine en premier", () => {
    expect(APP_THEMES[0].id).toBe("ibox");
    expect(new Set(APP_THEMES.map((t) => t.id)).size).toBe(APP_THEMES.length);
  });

  it("thème Wii : complet, il remplace la couleur d'action, les formes, les polices et la vitrine", () => {
    const wii = APP_THEMES.find((t) => t.id === "wii")!;
    expect(wii.full).toBe(true);
    for (const k of ["--brand", "--accent-key", "--focus-ring", "--ibox-ink", "--key-lip", "--key-stroke", "--radius-key", "--radius-tile", "--font-display", "--font-clock", "--vitrine-base", "--vitrine-fog"]) {
      expect(wii.vars[k], k).toBeTruthy();
    }
    // light-dark() ne prend que des couleurs : jamais autour d'une ombre entière (box-shadow invalide)
    for (const [k, val] of Object.entries(wii.vars)) expect(val, k).not.toMatch(/light-dark\(\s*inset/);
    // sans tranche : la touche ne s'enfonce pas d'un cran entier
    expect(wii.vars["--key-lip"]).toBe("0px");
  });

  it("thème Wii U : complet, accueil en icônes, verre et couleurs utilisables jour et nuit", () => {
    const wiiu = APP_THEMES.find((t) => t.id === "wiiu")!;
    expect(wiiu.full).toBe(true);
    expect(wiiu.home).toBe("pad");
    for (const k of ["--pad-glass-a", "--pad-glass-b", "--pad-rim", "--pad-arrow", "--font-body"]) expect(wiiu.vars[k], k).toBeTruthy();
    for (const [k, val] of Object.entries(wiiu.vars)) expect(val, k).not.toMatch(/light-dark\(\s*(inset|linear)/);
    for (const k of ["--vitrine-base", "--ibox-white", "--ibox-ink"]) for (const dark of [false, true]) expect(resolveLightDark(wiiu.vars[k], dark)).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  it("thème PS3 : complet, accueil en croix, toujours sombre même avec un pack sans images sombres", () => {
    const ps3 = APP_THEMES.find((t) => t.id === "ps3")!;
    expect([ps3.full, ps3.home, ps3.scheme, ps3.packOnly]).toEqual([true, "xmb", "dark", true]);
    const on = { appTheme: "ps3", themePack: "mon-pack", themePackTheme: "ps3", themePackDark: false };
    expect(forcedDark(on)).toBe(true);
    expect(forcedLightBy(on)).toBe(null);
    expect(forcedDark({ ...on, themePack: null })).toBe(false);
    for (const k of ["--vitrine-base", "--vitrine-fog", "--ibox-white", "--ibox-ink"]) expect(ps3.vars[k], k).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  it("thèmes Wii et Wii U réservés aux packs : absent des palettes, sans effet sans pack", () => {
    expect(PALETTES.some((t) => t.full)).toBe(false);
    expect(PALETTES[0].id).toBe("ibox");
    expect(effectiveTheme({ appTheme: "wiiu", themePack: null })).toBe("ibox");
    expect(effectiveTheme({ appTheme: "wiiu", themePack: "mon-pack", themePackTheme: "wiiu" })).toBe("wiiu");
    // pack choisi mais désinstallé, ou qui demande un autre thème
    expect(effectiveTheme({ appTheme: "wiiu", themePack: "mon-pack", themePackTheme: null })).toBe("ibox");
    expect(effectiveTheme({ appTheme: "wiiu", themePack: "autre", themePackTheme: "wii" })).toBe("ibox");
    expect(effectiveTheme({ appTheme: "wii", themePack: null })).toBe("ibox");
    expect(effectiveTheme({ appTheme: "wii", themePack: "wii", themePackTheme: "wii" })).toBe("wii");
    // mise à jour d'iBox, pack déjà choisi mais pas encore relu : pas un instant sans son thème
    expect(effectiveTheme({ appTheme: "wii", themePack: "wii" })).toBe("wii");
    expect(effectiveTheme({ appTheme: "neutral", themePack: null })).toBe("neutral");
    expect(effectiveTheme({})).toBe("ibox");
  });

  it("palettes pastel : défaut neutre en graphite, couleurs et léger dégradé jour et nuit, sans motif", () => {
    expect(PALETTES.map((t) => t.id)).toEqual(["ibox", "neutral", "cutest", "nature"]);
    for (const t of PALETTES) {
      // des dégradés de couleurs seulement : ni image, ni motif (le décor des palettes glossy vit dans leur CSS)
      expect(t.vars["--ibox-backdrop"], t.id).toMatch(/^(linear|radial)-gradient\(/);
      expect(t.vars["--ibox-backdrop"], t.id).not.toMatch(/url\(|repeating/);
      for (const k of ["--brand", "--accent", "--accent-key", "--accent-key-gradient", "--key-line", "--key-surface", "--key-ink", "--focus-ring", "--ibox-ink", "--ibox-white", "--ibox-cream"]) expect(t.vars[k], `${t.id} ${k}`).toBeTruthy();
      // light-dark() ne prend que des couleurs : jamais autour d'une ombre ou d'un dégradé entiers
      for (const [k, val] of Object.entries(t.vars)) expect(val, `${t.id} ${k}`).not.toMatch(/light-dark\(\s*(inset|linear|\d+px)/);
      for (const dark of [false, true]) expect(resolveLightDark(t.vars["--ibox-white"], dark), t.id).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
    // plus de corail ni de rose lait par défaut : noir et blanc, sans teinte de palette dans les tons d'action
    const ibox = APP_THEMES[0];
    expect(resolveLightDark(ibox.vars["--accent-key"], false)).toBe("#2F3339");
    expect(resolveLightDark(ibox.vars["--ibox-cream"], true)).toBe("#191A1D");
    expect(ibox.vars["--theme-blend"]).toBe("0%");
  });

  it("palettes retirées : chacune mène à la plus proche, les thèmes des packs restent", () => {
    for (const [old, now] of Object.entries(RETIRED_PALETTES)) {
      expect(PALETTES.some((t) => t.id === old), old).toBe(false);
      expect(PALETTES.some((t) => t.id === now), now).toBe(true);
    }
    expect(effectiveTheme({ appTheme: "sakura" })).toBe("neutral");
    expect(effectiveTheme({ appTheme: "fraise" })).toBe("neutral");
    expect(effectiveTheme({ appTheme: "aurore", themePack: null })).toBe("neutral");
    expect(paletteId("wii")).toBe("wii");
    expect(APP_THEMES.filter((t) => t.packOnly).map((t) => t.id)).toEqual(["wii", "wiiu", "ps3"]);
  });

  it("les couleurs lues par la scène 3D se résolvent en couleur simple, jour comme nuit", () => {
    const wii = APP_THEMES.find((t) => t.id === "wii")!;
    for (const k of ["--vitrine-base", "--vitrine-fog"]) {
      expect(resolveLightDark(wii.vars[k], false)).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(resolveLightDark(wii.vars[k], true)).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
    // voile : trois composantes séparées par des espaces (une virgule couperait light-dark en deux)
    expect(resolveLightDark(wii.vars["--vitrine-veil"], true)).toBe("14 17 20");
  });
});

describe("light-dark()", () => {
  it("choisit la valeur du mode, parenthèses imbriquées comprises", () => {
    expect(resolveLightDark("light-dark(#fff, #000)", false)).toBe("#fff");
    expect(resolveLightDark("light-dark(#fff, #000)", true)).toBe("#000");
    expect(resolveLightDark("light-dark(rgba(1, 2, 3, 0.5), rgba(4, 5, 6, 0.5))", true)).toBe("rgba(4, 5, 6, 0.5)");
    expect(resolveLightDark("#123456", true)).toBe("#123456");
  });
});

describe("trait des touches", () => {
  it("arrondi au pixel de l'écran, jamais sous un pixel", () => {
    expect(snapStroke(2.5, 1)).toBe(3);
    expect(snapStroke(2.5, 2)).toBe(2.5);
    expect(snapStroke(1.5, 1)).toBe(2);
    expect(snapStroke(2.5, 1.25)).toBeCloseTo(3 / 1.25);
    expect(snapStroke(0.2, 1)).toBe(1);
    // chaque valeur tombe sur un nombre entier de pixels physiques
    for (const dpr of [1, 1.25, 1.5, 1.75, 2, 2.625]) for (const s of [1.5, 2.5, 3, 4]) {
      const px = snapStroke(s, dpr) * dpr;
      expect(Math.abs(px - Math.round(px))).toBeLessThan(1e-9);
    }
  });
});
