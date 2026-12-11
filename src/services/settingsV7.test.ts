import { describe, expect, it } from "vitest";
import { retireSettingsV7 } from "./settings";

describe("réglages v7 (refonte des Paramètres)", () => {
  it("le mode TV devient le mode Console, la taille d'avant revient", () => {
    const p: Record<string, unknown> = { tvMode: true, tvPrevScale: 1.1, uiScale: 1.3, interactionMode: "auto" };
    retireSettingsV7(p);
    expect(p).toEqual({ interactionMode: "console", uiScale: 1.1 });
  });

  it("un choix Bureau explicite est gardé", () => {
    const p: Record<string, unknown> = { tvMode: true, interactionMode: "desktop", uiScale: 1.3 };
    retireSettingsV7(p);
    expect(p.interactionMode).toBe("desktop");
    expect(p.tvMode).toBeUndefined();
  });

  it("taille des jaquettes : Compacte devient le premier recul, le reste l'affichage d'origine", () => {
    const compact: Record<string, unknown> = { gridDensity: "compact" };
    retireSettingsV7(compact);
    expect(compact).toEqual({ coverZoom: 1 });
    const zoomed: Record<string, unknown> = { gridDensity: "compact", coverZoom: 3 };
    retireSettingsV7(zoomed);
    expect(zoomed).toEqual({ coverZoom: 3 });
    const comfortable: Record<string, unknown> = { gridDensity: "comfortable" };
    retireSettingsV7(comfortable);
    expect(comfortable).toEqual({});
  });

  it("retire les anciens interrupteurs de l'accueil", () => {
    const p: Record<string, unknown> = { homeRecent: false, homeFavorites: true, theme: "dark" };
    retireSettingsV7(p);
    expect(p).toEqual({ theme: "dark" });
  });
});

describe("v9 : menu d'iBox en bas", () => {
  it("l'ancienne fiche par défaut cède la place au menu, les raccourcis restent", async () => {
    const { secondMenuToNav } = await import("./settings");
    const fiche: Record<string, unknown> = { secondScreen: { enabled: true, menu: "game" } };
    secondMenuToNav(fiche);
    expect(fiche.secondScreen).toEqual({ enabled: true, menu: "nav" });
    const raccourcis: Record<string, unknown> = { secondScreen: { menu: "shortcuts" } };
    secondMenuToNav(raccourcis);
    expect(raccourcis.secondScreen).toEqual({ menu: "shortcuts" });
    const rien: Record<string, unknown> = {};
    secondMenuToNav(rien);
    expect(rien).toEqual({});
  });
});
