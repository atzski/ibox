import { describe, expect, it } from "vitest";
import { deviceProfile, formOf, knownDevice, type ProfileSignals } from "./deviceProfile";

const thor = { id: "android", name: "AYN Thor", screen: null, gpu: "mid" as const };
const base = (o: Partial<ProfileSignals> = {}): ProfileSignals => ({
  platform: { android: true, device: thor },
  second: { available: true, active: true, enabled: true },
  width: 960,
  height: 540,
  tier: "handheld",
  ...o,
});

describe("formOf", () => {
  it("classe les formats courants", () => {
    expect(formOf(1920, 1080)).toBe("wide");
    expect(formOf(1280, 800)).toBe("wide");
    expect(formOf(960, 720)).toBe("classic");
    expect(formOf(720, 960)).toBe("classic");
    expect(formOf(1240, 1080)).toBe("square");
    expect(formOf(0, 0)).toBe("wide");
  });
});

describe("knownDevice", () => {
  it("reconnaît les consoles à deux écrans", () => {
    expect(knownDevice("AYN Thor")?.screens).toBe(2);
    expect(knownDevice("AYANEO Pocket DS")?.id).toBe("ayaneo-pocket-ds");
    expect(knownDevice("Retroid Pocket 5")).toBeNull();
    expect(knownDevice(null)).toBeNull();
  });
});

describe("deviceProfile", () => {
  it("Thor avec l'écran du bas actif : deux écrans, 16:9", () => {
    const p = deviceProfile(base());
    expect(p).toMatchObject({ android: true, screens: 2, secondIdle: false, form: "wide", known: { id: "ayn-thor" } });
  });

  it("Thor avec l'écran du bas éteint ou rendu : un écran, second écran au repos", () => {
    const p = deviceProfile(base({ second: { available: false, active: false, enabled: false } }));
    expect(p.screens).toBe(1);
    expect(p.secondIdle).toBe(true);
  });

  it("console à un écran 4:3", () => {
    const p = deviceProfile(base({ platform: { android: true, device: { ...thor, name: "Anbernic RG406H" } }, second: null, width: 960, height: 720 }));
    expect(p).toMatchObject({ screens: 1, secondIdle: false, form: "classic", known: null });
  });

  it("bureau : jamais de fiche Android, la simulation l'emporte", () => {
    const p = deviceProfile(base({ platform: { android: false, device: null }, second: null, simulate: { screens: 2, form: "square" } }));
    expect(p).toMatchObject({ android: false, screens: 2, form: "square", known: null });
  });
});
