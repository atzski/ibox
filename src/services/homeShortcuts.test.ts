import { describe, expect, it } from "vitest";
import { SYSTEM_TILES, channelTiles, normalizeLayout, shortcutKeys } from "./homeTiles";
import { APP_CATEGORIES, PKG, SETTINGS_PANELS, appSteps, commonFolder, shortcutLabel, systemShortcut } from "./homeShortcuts";

describe("cases Application et Système de l'accueil", () => {
  it("garde une case par application et par raccourci, refuse ce qui est invalide", () => {
    const l = normalizeLayout({
      version: 1,
      hiddenCollections: [],
      tiles: [
        { id: "a", type: "app", size: "S", config: { pkg: "com.discord", label: "Discord" } },
        { id: "b", type: "app", size: "S", config: { pkg: "com.discord" } },
        { id: "c", type: "app", size: "S", config: { pkg: "pas un paquet" } },
        { id: "d", type: "system", size: "M", config: { system: "settings" } },
        { id: "e", type: "system", size: "S", config: { system: "settings" } },
        { id: "f", type: "system", size: "XL", config: { system: "inconnu" } },
        { id: "g", type: "system", size: "XL", config: { system: "quick" } },
      ],
    }, []);
    expect(l.tiles.map((t) => t.id)).toEqual(["a", "d", "g"]);
    expect(l.tiles.find((t) => t.id === "g")?.size).toBe("S");
    expect(channelTiles(l).map((t) => t.id)).toEqual(["a", "d", "g"]);
    expect([...shortcutKeys(l)]).toEqual(["app:com.discord", "system:settings", "system:quick"]);
  });

  it("chaque raccourci a un nom et des étapes que le natif accepte", () => {
    for (const id of SYSTEM_TILES) {
      const s = systemShortcut(id, "/storage/emulated/0/ROMs");
      expect(s.label).not.toBe("");
      // les réglages rapides ouvrent le panneau d'iBox, Jouer au PC un écran d'iBox ; Music in the Box n'a rien sur Android
      if (!s.panel && !s.screen && id !== "music") expect(s.steps.length).toBeGreaterThan(0);
      for (const step of [...s.steps, ...(s.more ?? []).flatMap((m) => m.steps)]) {
        if (step.kind === "settings") expect(SETTINGS_PANELS).toContain(step.value);
        if (step.kind === "category") expect(APP_CATEGORIES).toContain(step.value);
        if (step.kind === "web") expect(step.value.startsWith("https://")).toBe(true);
      }
    }
  });

  it("Jouer au PC : les PC dans iBox, Moonlight et Steam Link à l'appui long", () => {
    const s = systemShortcut("pcStream");
    expect(s.screen).toBe("mypc");
    expect(s.more?.map((m) => m.label)).toEqual(["Moonlight", "Steam Link"]);
    expect(s.more?.[0].steps).toEqual([{ kind: "app", value: PKG.moonlight }, { kind: "market", value: PKG.moonlight }]);
  });

  it("Discord : l'application, sinon sa page ; Fichiers : le dossier des jeux d'abord", () => {
    expect(systemShortcut("discord").steps).toEqual([{ kind: "app", value: "com.discord" }, { kind: "market", value: "com.discord" }]);
    expect(systemShortcut("files", "/x/y/ROMs").steps[0]).toEqual({ kind: "folder", value: "/x/y/ROMs" });
    expect(systemShortcut("files").steps[0].kind).toBe("category");
    expect(appSteps("org.videolan.vlc")).toHaveLength(2);
    expect(shortcutLabel({ type: "app", config: { pkg: "org.videolan.vlc" } })).toBe("org.videolan.vlc");
    expect(shortcutLabel({ type: "system", config: { system: "pcStream" } })).toBe("Jouer au PC");
  });

  it("dossier commun des dossiers de jeux", () => {
    expect(commonFolder(["/storage/emulated/0/ROMs/snes", "/storage/emulated/0/ROMs/gba"])).toBe("/storage/emulated/0/ROMs");
    // deux volumes : rien de commun d'utile, le premier dossier
    expect(commonFolder(["/storage/emulated/0/ROMs/snes", "/storage/1234-5678/psx"])).toBe("/storage/emulated/0/ROMs/snes");
    expect(commonFolder([])).toBeUndefined();
  });
});
