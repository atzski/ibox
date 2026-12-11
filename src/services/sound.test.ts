import { describe, expect, it } from "vitest";
import { SOUND_CUES, type SoundCue } from "./sound";
import { GLASS_STEPS, GLASS_VOICES, glassOutput, playGlass } from "./glass";
import { lobbyCue, type LobbyView } from "./netplay";
import { batteryWentLow } from "./power";
import { measure, offlineContext } from "../test/offlineAudio";

const SR = 16000;
/** Rendu d'une cue seule, avec la salle et l'écho, au niveau de sortie maximal de l'application. */
async function render(cue: SoundCue, seconds = 4) {
  const ctx = offlineContext(seconds, SR);
  playGlass(ctx, cue, glassOutput(ctx, 0.9 * 0.36, cue), 0);
  return ctx.startRendering();
}
/** Fin du son direct : dernier instant au-dessus de -60 dB de la crête, salle comprise. */
function end(buf: AudioBuffer, peak: number): number {
  const x = buf.getChannelData(0), y = buf.getChannelData(1);
  for (let i = buf.length - 1; i >= 0; i--) if (Math.max(Math.abs(x[i]), Math.abs(y[i])) > peak * 0.001) return i / SR;
  return 0;
}

describe("sons d'interface : Verre aérien", () => {
  it("chaque cue a sa recette et son poids", () => {
    for (const cue of SOUND_CUES) expect(GLASS_VOICES[cue], cue).toBeDefined();
    expect(GLASS_VOICES.pageTurn).toBe(GLASS_VOICES.tab);
    expect(GLASS_VOICES.swap).toBe(GLASS_VOICES.view);
    // les gestes répétés restent presque secs
    for (const cue of ["move", "tap", "tab", "toggle", "typeKey", "sliderTick", "hoverCard"] as const) expect(GLASS_VOICES[cue][0], cue).toBe("leger");
  });

  it("chaque cue sonne, sans saturer, et s'éteint en moins de quatre secondes, salle comprise", async () => {
    for (const cue of SOUND_CUES) {
      const buf = await render(cue);
      const m = measure(buf);
      expect(m.peak, cue).toBeGreaterThan(0.005);
      expect(m.peak, cue).toBeLessThan(0.9);
      expect(end(buf, m.peak), cue).toBeLessThan(3.9);
    }
  }, 120000);

  it("hiérarchie : le déplacement est le plus discret, la confirmation et le lancement plus présents", async () => {
    const level = async (cue: SoundCue) => measure(await render(cue, 2), 0, 1).rms;
    const move = await level("move");
    expect(move).toBeLessThan(await level("select"));
    expect(move).toBeLessThan(await level("confirm"));
    expect(await level("tap")).toBeLessThan(await level("launch"));
  }, 60000);

  it("les sons en escalier suivent leur marche", async () => {
    expect(GLASS_STEPS.length).toBeGreaterThan(4);
    // hauteur estimée au passage par zéro, sur les 50 premières millisecondes
    const crossings = async (step: number) => {
      const ctx = offlineContext(0.06, SR);
      playGlass(ctx, "sliderTick", ctx.destination, 0, 0, step);
      const x = (await ctx.startRendering()).getChannelData(0);
      let n = 0;
      for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 !== x[i] < 0) n++;
      return n;
    };
    expect(await crossings(GLASS_STEPS.length - 1)).toBeGreaterThan((await crossings(0)) * 2);
  });
});

describe("sons des nouveaux moments", () => {
  const member = (accountId: string, isMe = false) => ({ accountId, isMe }) as LobbyView["members"][number];
  const view = (state: LobbyView["state"], ids: string[], lobbyId = "a") => ({ lobbyId, state, members: [member("moi", true), ...ids.map((id) => member(id))] }) as LobbyView;

  it("salon Netplay : arrivée, départ, début de partie ; rien à l'ouverture ni d'un salon à l'autre", () => {
    expect(lobbyCue(null, view("waiting", []))).toBeNull();
    expect(lobbyCue(view("waiting", []), view("waiting", ["b"]))).toBe("lobbyJoin");
    expect(lobbyCue(view("waiting", ["b"]), view("waiting", []))).toBe("lobbyLeave");
    expect(lobbyCue(view("waiting", ["b"]), view("playing", ["b"]))).toBe("lobbyStart");
    expect(lobbyCue(view("waiting", ["b"]), view("waiting", ["b"]))).toBeNull();
    expect(lobbyCue(view("waiting", []), view("waiting", ["b"], "autre"))).toBeNull();
    expect(lobbyCue(view("playing", ["b"]), null)).toBeNull();
  });

  it("batterie faible : une fois au passage sous 20 %, sur batterie seulement", () => {
    expect(batteryWentLow({ onBattery: true, percent: 21 }, { onBattery: true, percent: 20 })).toBe(true);
    expect(batteryWentLow({ onBattery: true, percent: 20 }, { onBattery: true, percent: 19 })).toBe(false);
    expect(batteryWentLow({ onBattery: false, percent: 15 }, { onBattery: true, percent: 15 })).toBe(true);
    expect(batteryWentLow({ onBattery: true, percent: 30 }, { onBattery: false, percent: 15 })).toBe(false);
    // première mesure au démarrage : pas de son
    expect(batteryWentLow({ onBattery: false, percent: null }, { onBattery: true, percent: 10 })).toBe(false);
  });
});
