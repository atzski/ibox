import { afterEach, describe, expect, it } from "vitest";
import { capabilitiesOf, onlineEnginesOf } from "@/services/capabilities";
import { androidEngine, androidOptionOf, type AndroidOption } from "@/services/androidEmulators";
import { usePlatform, WINDOWS, type PlatformInfo } from "@/services/platform";
import { setNetplayBackend } from "@/services/netplay";
import { roomFit } from "./RoomsTab";
import { problemText } from "./messages";
import { engineGuide } from "./engines";
import type { Game } from "@/domain/types";
import type { Room } from "@/services/netplay";

/** Jeu en ligne sur Android moteur par moteur (docs/ANDROID.md §40). */
const ANDROID: PlatformInfo = { ...WINDOWS, android: true };

afterEach(() => {
  usePlatform.setState(WINDOWS, true);
  setNetplayBackend();
});

const option = (label: string, emulator: string, standalone: boolean, component: string | null = "pkg/.A"): AndroidOption => ({ label, name: label, emulator, component, command: "", standalone });

describe("capacité netplay", () => {
  it("vraie partout ; Android : RetroArch pour ouvrir, PPSSPP pour les deux, Azahar et Eden pour rejoindre", () => {
    expect(capabilitiesOf(WINDOWS).netplay).toBe(true);
    expect(capabilitiesOf({ ...WINDOWS, os: "linux", steamDeck: "Steam Deck OLED", gameMode: true }).netplay).toBe(true);
    expect(capabilitiesOf(ANDROID).netplay).toBe(true);
    expect(onlineEnginesOf(WINDOWS).host).toEqual(["retroarch", "dolphin", "ppsspp", "flycast", "xemu", "azahar", "eden", "melonds"]);
    expect(onlineEnginesOf(ANDROID)).toEqual({ host: ["retroarch", "ppsspp", "flycast", "azahar"], join: ["ppsspp", "azahar", "eden", "flycast"] });
    // invité RetroArch : fichier témoin posé sur la console (§40.7)
    expect(onlineEnginesOf(ANDROID, true).join).toEqual(["ppsspp", "azahar", "eden", "flycast", "retroarch"]);
    expect(onlineEnginesOf(WINDOWS, true).join).toHaveLength(8);
  });

  it("émulateur Android → moteur, comme `netplay::android::engine_of`", () => {
    expect(androidEngine(option("PPSSPP (Standalone)", "PPSSPP", true), "psp")).toBe("ppsspp");
    expect(androidEngine(option("PPSSPP", "RETROARCH", false), "psp")).toBe("retroarch");
    expect(androidEngine(option("Dolphin", "DOLPHIN", true), "gamecube")).toBe("dolphin");
    expect(androidEngine(option("Azahar", "AZAHAR", true), "n3ds")).toBe("azahar");
    expect(androidEngine(option("Eden", "EDEN-DUO", true), "switch")).toBe("eden");
    expect(androidEngine(option("Kenji-NX", "KENJI-NX", true), "switch")).toBeNull();
    expect(androidEngine(option("Flycast", "FLYCAST", true), "dreamcast")).toBe("flycast");
  });

  it("émulateur du jeu : le sien s'il est installé, sinon celui de la console", () => {
    const s = {
      options: { psp: [option("PPSSPP", "RETROARCH", false), option("PPSSPP (Standalone)", "PPSSPP", true), option("Absent", "PPSSPP", true, null)] },
      effectiveLabels: { psp: "PPSSPP" },
      gameLabels: { "7": "PPSSPP (Standalone)", "8": "Absent" },
    };
    expect(androidOptionOf(s, 7, "psp")?.emulator).toBe("PPSSPP");
    expect(androidOptionOf(s, 8, "psp")?.emulator).toBe("RETROARCH");
    expect(androidOptionOf(s, 9, "psp")?.emulator).toBe("RETROARCH");
  });

  it("salon RetroArch vu d'Android : « Pas encore sur Android »", () => {
    const game = { dbId: 1, platformId: "snes", title: "F-Zero", missing: false } as unknown as Game;
    const room = { id: "r", engine: "retroarch", game: { platformId: "snes", title: "F-Zero" } } as unknown as Room;
    expect(roomFit(room, [game], () => true, onlineEnginesOf(ANDROID).join).status).toBe("notOnAndroid");
    expect(roomFit(room, [game], () => true).status).toBe("ready");
  });

  it("Azahar et Eden sur Android : adresse à entrer à la main", () => {
    expect(engineGuide("azahar", "guest", 24872)).toContain("déjà rempli");
    usePlatform.setState(ANDROID, true);
    expect(engineGuide("azahar", "guest", 24872)).toContain("pendant la partie");
    expect(engineGuide("eden", "guest", 24873)).toContain("24873");
    expect(engineGuide("azahar", "host", 24872)).toContain("Créer une salle");
  });

  it("refus Android : texte propre à la console", () => {
    expect(problemText({ code: "PLATFORM_REFUSED", expected: "android" }, { engine: "retroarch" })).toContain("RetroArch pour Android");
    expect(problemText({ code: "PLATFORM_REFUSED", expected: "android" }, { asHost: true })).toContain("PPSSPP");
    expect(problemText({ code: "PLATFORM_REFUSED", expected: "android" }, { engine: "melonds" })).toContain("Cet émulateur");
    expect(problemText({ code: "PLATFORM_REFUSED", expected: "android", actual: "flycast-private" }, { engine: "flycast" })).toContain("stockage interne");
    expect(problemText({ code: "PLATFORM_REFUSED" })).toContain("Windows et Steam Deck");
  });
});
