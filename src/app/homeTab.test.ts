import { describe, expect, it, vi } from "vitest";

vi.mock("@/services/themePack", () => ({ playHomeTabSound: () => undefined }));
const { backToHomeTab, useHomeTab } = await import("./homeTab");

describe("B au bout de l'écran : l'onglet Accueil", () => {
  it("depuis Consoles, Community ou Succès", () => {
    for (const tab of ["consoles", "community", "achievements"] as const) {
      useHomeTab.setState({ tab, customizing: false });
      expect(backToHomeTab()).toBe(true);
      expect(useHomeTab.getState().tab).toBe("home");
    }
  });
  it("rien sur l'onglet Accueil, ni pendant la personnalisation", () => {
    useHomeTab.setState({ tab: "home" });
    expect(backToHomeTab()).toBe(false);
    useHomeTab.setState({ tab: "consoles", customizing: true });
    expect(backToHomeTab()).toBe(false);
    expect(useHomeTab.getState().tab).toBe("consoles");
  });
});
