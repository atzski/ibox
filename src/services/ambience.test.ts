import { afterEach, describe, expect, it, vi } from "vitest";
import { AMBIENCE_FADE, BAR, CHORDS, LOOP_GAIN, LOOP_SECONDS, TEMPO, ambienceLevel, ambienceOutput, composeAmbience, renderAmbienceLoop } from "./ambience";
import { musicToAmbience, useSettings } from "./settings";
import { FakeOfflineAudioContext, dB, measure, offlineContext, seeded } from "../test/offlineAudio";

const SR = 16000;
const render = () => renderAmbienceLoop(SR, (channels, length, rate) => new FakeOfflineAudioContext(channels, length, rate) as unknown as BaseAudioContext & { startRendering(): Promise<AudioBuffer> });

describe("ambiance des menus : la boucle Verre aérien", () => {
  it("en ré majeur, lente : seize mesures à 72 noires par minute, quatre accords de deux mesures", () => {
    const major = new Set([0, 2, 4, 5, 7, 9, 11]);
    const degree = (s: number) => ((s % 12) + 12) % 12;
    for (const ch of CHORDS) for (const s of [ch.root, ...ch.pad, ...ch.mel]) expect(major.has(degree(s)), `${s}`).toBe(true);
    expect(TEMPO).toBe(72);
    expect(LOOP_SECONDS).toBeCloseTo(BAR * 16, 6);
    expect(LOOP_SECONDS).toBeGreaterThan(50);
  });

  it("clairsemée et toujours la même : deux ou trois notes de verre par accord, au plus", () => {
    const a = composeAmbience(new FakeOfflineAudioContext(2, 16, SR) as unknown as BaseAudioContext);
    const b = composeAmbience(new FakeOfflineAudioContext(2, 16, SR) as unknown as BaseAudioContext);
    expect(a).toBe(b);
    expect(a).toBeGreaterThanOrEqual(8);
    expect(a).toBeLessThanOrEqual(4 * 2 + 4 * 3);
  });

  it("douce, sans saturation, et le raccord de la boucle ne s'entend pas", async () => {
    vi.spyOn(Math, "random").mockImplementation(seeded(5));
    const loop = await render();
    vi.restoreAllMocks();
    expect(loop.duration).toBeCloseTo(LOOP_SECONDS, 2);
    const all = measure(loop);
    // à plein volume, piste et gain général compris : jamais de saturation
    expect(all.peak * LOOP_GAIN * ambienceLevel(1), "crête").toBeLessThan(0.6);
    // au volume par défaut : niveau moyen entre -50 et -34 dB
    const byDefault = LOOP_GAIN * ambienceLevel(useSettings.getInitialState().ambienceVolume);
    expect(dB(all.rms * byDefault)).toBeLessThan(-34);
    expect(dB(all.rms * byDefault)).toBeGreaterThan(-50);
    // raccord : de la dernière à la première image, pas plus d'écart qu'à l'intérieur de la boucle
    let seam = 0;
    for (let c = 0; c < 2; c++) {
      const x = loop.getChannelData(c);
      seam = Math.max(seam, Math.abs(x[0] - x[x.length - 1]));
    }
    expect(seam).toBeLessThanOrEqual(all.step);
  }, 120000);

  it("le volume suit une courbe perceptive, muette à zéro ; le gain général part de zéro", () => {
    expect(ambienceLevel(0)).toBe(0);
    expect(ambienceLevel(-1)).toBe(0);
    expect(ambienceLevel(0.5)).toBeLessThan(ambienceLevel(1) / 3);
    expect(ambienceLevel(2)).toBe(ambienceLevel(1));
    expect(ambienceOutput(offlineContext(0.1)).master.gain.value).toBe(0);
    expect(AMBIENCE_FADE.in).toBeGreaterThan(AMBIENCE_FADE.out);
  });
});

describe("ambiance des menus : une seule à la fois", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.resetModules();
    vi.doUnmock("./ambience");
  });

  it("couper, remettre, céder la place, changer de volume : un seul moteur, une seule boucle en lecture", async () => {
    vi.useFakeTimers();
    const contexts: LiveContext[] = [];
    /** Contexte « en direct » de test : le temps avance avec l'horloge simulée tant qu'il n'est pas en veille. */
    class LiveContext extends FakeOfflineAudioContext {
      state: "running" | "suspended" = "running";
      private elapsed = 0;
      private since = Date.now();
      constructor() {
        super(2, 128, SR);
        contexts.push(this);
      }
      override get currentTime(): number {
        return this.elapsed + (this.state === "running" ? (Date.now() - this.since) / 1000 : 0);
      }
      resume(): Promise<void> {
        if (this.state === "suspended") this.since = Date.now();
        this.state = "running";
        return Promise.resolve();
      }
      suspend(): Promise<void> {
        if (this.state === "running") this.elapsed += (Date.now() - this.since) / 1000;
        this.state = "suspended";
        return Promise.resolve();
      }
    }
    const intervals = new Set<unknown>();
    vi.stubGlobal("document", { hidden: false, addEventListener: () => undefined, removeEventListener: () => undefined });
    vi.stubGlobal("AudioContext", LiveContext);
    vi.stubGlobal("window", {
      AudioContext: LiveContext,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
      clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
      setInterval: (fn: () => void, ms: number) => {
        const id = setInterval(fn, ms);
        intervals.add(id);
        return id;
      },
      clearInterval: (id: ReturnType<typeof setInterval>) => {
        intervals.delete(id);
        clearInterval(id);
      },
    });
    // la boucle elle-même est éprouvée plus haut : ici, une seconde de silence suffit
    vi.doMock("./ambience", async (orig) => ({ ...(await orig<typeof import("./ambience")>()), renderAmbienceLoop: async () => new FakeOfflineAudioContext(2, SR, SR).createBuffer(2, SR, SR) }));
    const { music } = await import("./music");
    const settings = (await import("./settings")).useSettings;
    const set = settings.getState().set;
    set("ambienceEnabled", true);
    set("ambienceVolume", 0.5);

    const detach = music.attach();
    const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);
    await wait(8);
    set("ambienceEnabled", false); await wait(0.4);
    set("ambienceEnabled", true); await wait(5);
    set("ambienceEnabled", false); await wait(6);
    expect(contexts[0].state, "veille après le fondu").toBe("suspended");
    set("ambienceEnabled", true); await wait(7);
    music.setYielding(true); await wait(3);
    music.setYielding(false); await wait(4);
    music.setSuspended(true); music.setBackground(true); await wait(5);
    music.setBackground(false); await wait(2);
    expect(intervals.size, "toujours en pause : un jeu tourne").toBe(0);
    music.setSuspended(false); await wait(6);
    for (const volume of [0.2, 0.9, 0.5]) { set("ambienceVolume", volume); await wait(1.5); }
    const restore = music.duck(); await wait(1); restore(); await wait(9);

    expect(contexts.length, "moteurs audio créés").toBe(1);
    expect(intervals.size, "aucune minuterie de composition").toBe(0);
    // une seule boucle en lecture, jamais deux superposées
    const sources = contexts[0].nodes.filter((n) => "loop" in n) as unknown as { loop: boolean; startedAt: number; to: number }[];
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.filter((src) => src.to === Infinity).length, "boucles en lecture").toBe(1);
    detach();
    await wait(3);
    expect(intervals.size, "arrêt").toBe(0);
  });
});

describe("ambiance des menus : reprise des réglages", () => {
  it("musique coupée : ambiance coupée ; même volume ; anciens réglages retirés", () => {
    const off: Record<string, unknown> = { musicEnabled: false, musicVolume: 0.3, menuPlaylist: ["a.mp3"], menuShuffle: true, soundVolume: 0.6 };
    musicToAmbience(off);
    expect(off).toEqual({ ambienceEnabled: false, ambienceVolume: 0.3, soundVolume: 0.6 });

    const on: Record<string, unknown> = { musicEnabled: true, musicVolume: 0 };
    musicToAmbience(on);
    expect(on).toEqual({ ambienceEnabled: true, ambienceVolume: 0 });
  });

  it("rien à reprendre : les valeurs d'une installation neuve s'appliquent ; un choix déjà fait est gardé, sans la variante des essais", () => {
    const empty: Record<string, unknown> = {};
    musicToAmbience(empty);
    expect(empty).toEqual({});

    const chosen: Record<string, unknown> = { ambienceEnabled: true, ambienceVolume: 0.8, ambienceVariant: "brume", musicEnabled: false, musicVolume: 0.1 };
    musicToAmbience(chosen);
    expect(chosen).toEqual({ ambienceEnabled: true, ambienceVolume: 0.8 });

    const fresh = useSettings.getInitialState();
    expect(fresh.ambienceEnabled).toBe(true);
    expect("ambienceVariant" in fresh).toBe(false);
  });
});
