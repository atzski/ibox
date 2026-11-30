import { describe, expect, it } from "vitest";
import { APP_THEMES, NEUTRAL, snapStroke } from "./appThemes";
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

  it("les palettes colorent les touches, pas le fond : même fond neutre partout, sans décor", () => {
    const palettes = APP_THEMES.filter((t) => t.id !== "ibox" && !t.full);
    expect(palettes.length).toBeGreaterThan(5);
    for (const t of palettes) {
      expect(t.vars["--ibox-cream"], t.id).toBe(`light-dark(${NEUTRAL.cream}, ${NEUTRAL.dark})`);
      expect(t.vars["--ibox-cream-deep"], t.id).toBe(`light-dark(${NEUTRAL.creamDeep}, ${NEUTRAL.darkDeep})`);
      expect(t.vars["--ibox-night"], t.id).toBe(NEUTRAL.night);
      expect(t.vars["--ibox-backdrop"], t.id).toBe("none");
      // les touches, elles, prennent la couleur de la palette
      for (const k of ["--accent", "--accent-key", "--key-line", "--key-surface", "--key-ink", "--focus-ring"]) expect(t.vars[k], `${t.id} ${k}`).toBeTruthy();
      expect(t.colors[0], t.id).toBe(NEUTRAL.cream);
    }
    // le thème Wii garde son identité : gris clair et fines rayures
    const wii = APP_THEMES.find((t) => t.id === "wii")!;
    expect(wii.vars["--ibox-backdrop"]).toMatch(/^repeating-linear-gradient/);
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
