import { describe, expect, it, vi } from "vitest";

vi.mock("./sound", () => ({ sound: { registerSoundFile: vi.fn(), clearSoundFiles: vi.fn() }, SOUND_CUES: ["move", "select", "launch"] }));
vi.mock("./settings", () => ({ useSettings: { getState: () => ({ appTheme: "wii" }) } }));
vi.mock("./native", () => ({ isTauri: () => false }));
vi.mock("./music", () => ({ music: { setTrack: vi.fn(async () => undefined), duck: () => () => undefined } }));

const { parseManifest, packSupportsDark } = await import("./themePack");

describe("pack de thème local", () => {
  it("lit un pack.json complet", () => {
    const m = parseManifest(JSON.stringify({
      name: "Essai",
      theme: "wii",
      images: { clock0: "images/0.png", channelEmpty: ["a.png", "b.png"] },
      sounds: { move: "sounds/m.wav" },
      cursor: { default: { file: "cursor/hand.png", x: 9, y: 0 } },
    }))!;
    expect(m.name).toBe("Essai");
    expect(m.theme).toBe("wii");
    expect(m.images).toEqual({ clock0: "images/0.png", channelEmpty: ["a.png", "b.png"] });
    expect(m.sounds).toEqual({ move: "sounds/m.wav" });
    expect(m.cursor?.default).toEqual({ file: "cursor/hand.png", x: 9, y: 0 });
  });

  it("ignore ce qu'il ne connaît pas, sans casser", () => {
    const m = parseManifest(JSON.stringify({
      images: { inconnu: "x.png", clock1: 42, arrowLeft: "" },
      sounds: { klaxon: "k.wav", select: "s.wav" },
      cursor: { default: { file: "c.png", x: 9999 } },
    }))!;
    expect(m.name).toBe("Pack de thème");
    expect(m.theme).toBeUndefined();
    expect(m.images).toEqual({});
    expect(m.sounds).toEqual({ select: "s.wav" });
    expect(m.cursor?.default).toEqual({ file: "c.png", x: 0, y: 0 });
  });

  it("lit les moments de l'accueil (arrivée, onglets)", () => {
    const m = parseManifest(JSON.stringify({ events: { arrive: "a.wav", tabHome: "Home Button/0.wav", tabConsoles: "Home Button/1.wav", inconnu: "x.wav" } }))!;
    expect(m.events).toEqual({ arrive: "a.wav", tabHome: "Home Button/0.wav", tabConsoles: "Home Button/1.wav" });
  });

  it("lit les jingles d'écran, en ignorant les clés douteuses", () => {
    const m = parseManifest(JSON.stringify({ jingles: { settings: "music/t.mp3", friends: "music/m.mp3", "../x": "y.mp3", vide: "" } }))!;
    expect(m.jingles).toEqual({ settings: "music/t.mp3", friends: "music/m.mp3" });
  });

  it("lit les images du mode sombre, mêmes emplacements et mêmes règles que les images", () => {
    const m = parseManifest(JSON.stringify({
      images: { background: "images/fond.png", buttonMain: "images/touche.png" },
      imagesDark: { background: "images/dark/fond.png", channelEmpty: ["a.png", "b.png"], inconnu: "x.png", clock1: 42 },
    }))!;
    expect(m.imagesDark).toEqual({ background: "images/dark/fond.png", channelEmpty: ["a.png", "b.png"] });
    expect(parseManifest("{}")!.imagesDark).toEqual({});
  });

  it("un pack suit le mode sombre seulement si ses images montrées telles quelles ont leur version sombre", () => {
    const pack = (o: object) => parseManifest(JSON.stringify(o))!;
    // sons, pochoirs, chaînes vides : rien à redessiner
    expect(packSupportsDark(pack({ sounds: { move: "m.wav" } }))).toBe(true);
    expect(packSupportsDark(pack({ images: { clock0: "0.png", channelEmpty: "e.png", channelShape: "s.png", arrowLeft: "g.png" } }))).toBe(true);
    // fond ou touche ronde clairs, sans version sombre : le pack reste en clair
    expect(packSupportsDark(pack({ images: { background: "fond.png" } }))).toBe(false);
    expect(packSupportsDark(pack({ images: { background: "fond.png", buttonMain: "t.png" }, imagesDark: { background: "d/fond.png" } }))).toBe(false);
    expect(packSupportsDark(pack({ images: { background: "fond.png", buttonMain: "t.png", buttonRound: "r.png" }, imagesDark: { background: "d/fond.png", buttonMain: "d/t.png", buttonRound: "d/r.png" } }))).toBe(true);
  });

  it("refuse un pack.json illisible", () => {
    expect(parseManifest("pas du json")).toBeNull();
    expect(parseManifest("42")).toBeNull();
  });
});
