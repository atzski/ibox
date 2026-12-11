import { describe, expect, it } from "vitest";
import { capabilitiesOf } from "./capabilities";
import { makerLabel, nearestTimeout, timeoutLabel, transitionCues, wifiIconLevel, wifiSummary, type ConsoleState, type WifiState } from "./consoleState";
import { visibleSettingsCategories, visibleSettingsTabs } from "@/screens/settings/categories";
import type { PlatformInfo } from "./platform";

const wifi = (w: Partial<WifiState>): WifiState => ({ enabled: true, connected: false, connecting: false, internet: false, level: 0, nameAllowed: false, ...w });
const state = (w: Partial<WifiState>, audio: string[] = []): ConsoleState => ({
  wifi: wifi(w),
  airplane: false,
  bluetooth: { available: true, enabled: true, allowed: false, bonded: [], audio },
  pads: [],
  volume: 5,
  volumeMax: 15,
  brightness: 128,
  brightnessAuto: false,
  screenTimeout: 60_000,
  canWrite: false,
  autoTime: true,
  timeZone: "Europe/Paris",
  dnd: false,
  home: false,
  model: "AYN Thor",
  android: "13",
  sdk: 33,
});

describe("onglet Console", () => {
  it("sons de connexion : recherche, connecté, perdu, casque", () => {
    const off = state({});
    const searching = state({ connecting: true });
    const on = state({ connected: true, internet: true, level: 4 });
    expect(transitionCues(null, on)).toEqual([]);
    expect(transitionCues(off, searching)).toEqual(["netSearch"]);
    expect(transitionCues(searching, on)).toEqual(["netOn"]);
    // internet joignable après coup (portail captif) : le son vient à ce moment
    expect(transitionCues(state({ connected: true }), on)).toEqual(["netOn"]);
    expect(transitionCues(on, off)).toEqual(["netOff"]);
    expect(transitionCues(on, on)).toEqual([]);
    expect(transitionCues(on, state({ connected: true, internet: true, level: 4 }, ["Casque"]))).toEqual(["btOn"]);
    expect(transitionCues(state({}, ["Casque"]), off)).toEqual(["btOff"]);
  });

  it("résumé et icône du Wi-Fi", () => {
    expect(wifiSummary(wifi({ connected: true, internet: true, level: 4, band: "5" }), false)).toBe("Internet · Excellent signal · 5 GHz");
    expect(wifiSummary(wifi({ enabled: false }), true)).toBe("Mode avion");
    expect(wifiSummary(wifi({ connecting: true }), false)).toBe("Connexion…");
    expect(wifiIconLevel(wifi({ enabled: false }))).toBeNull();
    expect(wifiIconLevel(wifi({}))).toBe(0);
    expect(wifiIconLevel(wifi({ connected: true, level: 0 }))).toBe(1);
  });

  it("veille de l'écran : valeur d'Android ramenée aux choix proposés", () => {
    expect(nearestTimeout(15_000)).toBe(30_000);
    expect(nearestTimeout(100_000)).toBe(120_000);
    expect(nearestTimeout(2_147_483_647)).toBe(1_800_000);
    expect(timeoutLabel(30_000)).toBe("30 s");
    expect(timeoutLabel(600_000)).toBe("10 min");
  });

  it("onglet et pages présents sur Android seulement", () => {
    const android = capabilitiesOf({ os: "linux", android: true } as PlatformInfo);
    const windows = capabilitiesOf({ os: "windows" } as PlatformInfo);
    expect(visibleSettingsTabs(android).map((t) => t.id)).toEqual(["you", "display", "games", "console", "system"]);
    expect(visibleSettingsTabs(windows).map((t) => t.id)).not.toContain("console");
    expect(visibleSettingsCategories(windows).some((c) => c.tab === "console")).toBe(false);
    expect(visibleSettingsCategories(android).filter((c) => c.tab === "console").map((c) => c.id)).toEqual(["wifi", "bluetooth", "deviceScreen", "battery", "launcher", "device"]);
  });
});

describe("réglages du fabricant", () => {
  it("suit la marque de l'appareil simulé", () => {
    expect(makerLabel("AYN Thor", null, true)).toBe("Réglages AYN");
    expect(makerLabel("AYN Odin 2", null, true)).toBe("Réglages Odin");
    expect(makerLabel("Retroid Pocket Mini", null, true)).toBe("Réglages Retroid");
    expect(makerLabel("Anbernic RG Cube", null, true)).toBe("Réglages Anbernic");
    expect(makerLabel("Téléphone", "Réglages AYN", true)).toBeNull();
  });
  it("sur une vraie console, demande l'application trouvée par le natif", () => {
    expect(makerLabel("Retroid Pocket 5", null, false)).toBeNull();
    expect(makerLabel("Retroid Pocket 5", "Handheld Settings", false)).toBe("Réglages Retroid");
    expect(makerLabel("Pixel 8", "Outils", false)).toBe("Outils");
  });
});

