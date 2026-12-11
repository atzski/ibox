import { describe, expect, it } from "vitest";
import { consoleControls, hasTouchScreen } from "./consoleControls";
import { getPlatform } from "./platforms";

const KNOWN = ["nes", "snes", "n64", "gamecube", "wii", "wiiu", "gb", "gbc", "gba", "ds", "3ds", "switch", "switch2", "ps1", "ps2", "ps3", "ps4", "ps5", "psp", "xbox", "xbox360", "xboxseries", "megadrive", "mastersystem", "gamegear", "saturn", "dreamcast", "atari2600"];

describe("commandes des consoles", () => {
  it("chaque console connue existe dans iBox et n'utilise chaque touche qu'une fois", () => {
    for (const id of KNOWN) {
      expect(getPlatform(id), id).toBeTruthy();
      const rows = consoleControls(id)!;
      expect(rows.length, id).toBeGreaterThan(2);
      expect(new Set(rows.map((r) => r.key)).size, id).toBe(rows.length);
    }
  });

  it("position des boutons comme sur la console", () => {
    const snes = consoleControls("snes")!;
    expect(snes.find((r) => r.label === "A")?.key).toBe("east");
    expect(snes.find((r) => r.label === "B")?.key).toBe("south");
    const gc = consoleControls("gamecube")!;
    expect(gc.find((r) => r.label === "A")?.key).toBe("south");
    expect(consoleControls("ps5")!.find((r) => r.key === "select")?.label).toBe("Create");
  });

  it("rien d'inventé pour le PC ni l'arcade", () => {
    expect(consoleControls("pc")).toBeNull();
    expect(consoleControls("arcade")).toBeNull();
    expect(hasTouchScreen("3ds")).toBe(true);
    expect(hasTouchScreen("snes")).toBe(false);
  });
});
