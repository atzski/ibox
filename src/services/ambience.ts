import { air, panner, tone } from "./glass";

/**
 * Ambiance sonore des menus d'iBox, famille « Verre aérien » (version douce) : une boucle de
 * 16 mesures à 72 noires par minute, en ré majeur comme les sons d'interface. Composition
 * originale, entièrement synthétisée (Web Audio, aucun fichier).
 *
 * - Accords : ré maj7, si min7, sol maj7, la (quarte ajoutée), deux mesures chacun.
 * - Nappe lente et sombre (triangle filtré sous 1,1 kHz, 2,4 s d'attaque), basse ronde.
 * - Deux ou trois notes de verre feutré par accord (attaque soufflée, filtrées sous 1,9 kHz),
 *   un écho discret calé sur le tempo, une grande salle sombre de 3,4 s.
 *
 * La boucle est calculée une seule fois, hors ligne (`renderAmbienceLoop`), puis jouée en boucle
 * par `music.ts` : la traîne de la fin est repliée sur le début, le raccord ne s'entend pas.
 */

/** Tempo, en noires par minute : lent et régulier. */
export const TEMPO = 72;
/** Durée d'une croche et d'une mesure à quatre temps (s). */
export const STEP = 60 / TEMPO / 2;
export const BAR = STEP * 8;
/** Longueur de la boucle, en mesures. */
export const BARS = 16;
export const LOOP_SECONDS = BAR * BARS;
/** Traîne rendue après la boucle puis repliée sur son début (s). */
const TAIL = 6;

/** Fréquence d'une note, en demi-tons au-dessus de ré 4. */
const n = (semis: number): number => 293.66 * 2 ** (semis / 12);

/** Accords : fondamentale de la basse, notes de la nappe, notes possibles de la mélodie (demi-tons). */
export const CHORDS = [
  { root: -12, pad: [0, 4, 7, 11], mel: [12, 16, 19, 23, 24, 28] },
  { root: -15, pad: [-3, 0, 4, 7], mel: [9, 12, 16, 19, 21, 24] },
  { root: -19, pad: [-7, -3, 0, 4], mel: [11, 12, 16, 19, 23, 24] },
  { root: -17, pad: [-5, 0, 2, 7], mel: [9, 12, 14, 19, 21, 26] },
] as const;

/** Tirage pseudo-aléatoire reproductible : la boucle est toujours la même. */
function seeded(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hall(ctx: BaseAudioContext, seconds: number, damping: number): ConvolverNode {
  const len = Math.floor(ctx.sampleRate * seconds);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  const rand = seeded(7);
  for (let c = 0; c < 2; c++) {
    const x = ir.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / ctx.sampleRate;
      lp += (rand() * 2 - 1 - lp) * damping;
      x[i] = lp * Math.min(1, t / 0.01) * Math.exp((-6.9 * t) / seconds);
    }
  }
  const cv = ctx.createConvolver();
  cv.buffer = ir;
  return cv;
}
function lowpass(ctx: BaseAudioContext, cut: number): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.value = cut;
  f.Q.value = 0.5;
  return f;
}

/** Espace de l'ambiance : voie « clavier » (verre, avec écho) et voie « nappe » (sombre, sans écho). */
function ambienceSpace(ctx: BaseAudioContext, out: AudioNode): { keys: AudioNode; soft: AudioNode } {
  const r = hall(ctx, 3.4, 0.12);
  const rg = ctx.createGain();
  rg.gain.value = 0.36;
  r.connect(rg).connect(out);
  const keys = ctx.createGain();
  const klp = lowpass(ctx, 1900);
  keys.connect(klp);
  klp.connect(out);
  klp.connect(r);
  const soft = ctx.createGain();
  const slp = lowpass(ctx, 1100);
  soft.connect(slp);
  slp.connect(out);
  const sr = ctx.createGain();
  sr.gain.value = 0.6;
  slp.connect(sr).connect(r);
  // écho en ping-pong : croche pointée à gauche, noire pointée à droite, assombri à chaque passage
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 350;
  const L = ctx.createDelay(2), R = ctx.createDelay(2);
  L.delayTime.value = STEP * 1.5;
  R.delayTime.value = STEP * 3;
  const send = ctx.createGain();
  send.gain.value = 0.2;
  klp.connect(send).connect(hp).connect(L);
  for (const [d, pan, next] of [[L, -0.55, R], [R, 0.55, L]] as const) {
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1600;
    const fb = ctx.createGain();
    fb.gain.value = 0.26;
    d.connect(lp);
    lp.connect(fb).connect(next);
    lp.connect(panner(ctx, out, pan));
  }
  return { keys, soft };
}

/** Programme les 16 mesures de la boucle sur `out`, à partir de 0 (pur pour un même contexte, testable). */
export function composeAmbience(ctx: BaseAudioContext, out: AudioNode = ctx.destination): number {
  const { keys, soft } = ambienceSpace(ctx, out);
  const rand = seeded(1064);
  let notes = 0;
  for (let bar = 0; bar < BARS; bar += 2) {
    const ch = CHORDS[(bar / 2) % CHORDS.length], t0 = bar * BAR, second = bar >= BARS / 2;
    // nappe : quatre notes qui gonflent lentement sur deux mesures
    ch.pad.forEach((s, i) => tone(ctx, soft, { f: n(s), t: t0 + i * 0.04, type: "triangle", peak: 0.016, a: 2.4, d: BAR * 2 + 1.2, partials: [[1, 1, 1], [1.004, 0.8, 1]] }));
    // basse ronde au premier temps de chaque mesure, un rappel très doux à l'octave
    for (let b = 0; b < 2; b++) {
      tone(ctx, soft, { f: n(ch.root), t: t0 + b * BAR, peak: 0.045, a: 0.18, d: 2.2, partials: [[1, 1, 1], [2, 0.1, 0.5]] });
      if (b === 1) tone(ctx, soft, { f: n(ch.root + 12), t: t0 + b * BAR + STEP * 4, peak: 0.014, a: 0.2, d: 1.4 });
    }
    // mélodie de verre feutré : deux ou trois notes par accord, jamais deux fois la même de suite
    let last = -1;
    for (const st of second ? [0, 6, 11] : [3, 11]) {
      if (rand() < 0.25) continue;
      let k: number;
      do k = Math.floor(rand() * ch.mel.length); while (k === last);
      last = k;
      const semis = ch.mel[k] > 21 ? ch.mel[k] - 12 : ch.mel[k];
      tone(ctx, keys, { f: n(semis), t: t0 + st * STEP, peak: 0.032 + rand() * 0.012, a: 0.06, d: 1.8 + rand() * 0.8, partials: [[1, 1, 1], [2, 0.05, 0.4], [1.002, 0.4, 1]], pan: (rand() - 0.5) * 0.6 });
      notes++;
    }
    // un souffle très bas à chaque reprise
    if (bar % 8 === 0) air(ctx, soft, { t: t0 + 0.1, dur: 4, f0: 250, f1: 700, q: 0.5, peak: 0.004 });
  }
  return notes;
}

type OfflineCtx = BaseAudioContext & { startRendering(): Promise<AudioBuffer> };
const defaultOffline = (channels: number, length: number, rate: number): OfflineCtx => new OfflineAudioContext(channels, length, rate);

/** Calcule la boucle (16 mesures, environ 53 s) et replie sa traîne sur le début : prête à jouer en boucle. */
export async function renderAmbienceLoop(sampleRate = 44100, make: (channels: number, length: number, rate: number) => OfflineCtx = defaultOffline): Promise<AudioBuffer> {
  const len = Math.round(LOOP_SECONDS * sampleRate), tail = Math.round(TAIL * sampleRate);
  const ctx = make(2, len + tail, sampleRate);
  composeAmbience(ctx);
  const full = await ctx.startRendering();
  const loop = ctx.createBuffer(2, len, sampleRate);
  for (let c = 0; c < 2; c++) {
    const x = full.getChannelData(c), y = loop.getChannelData(c);
    y.set(x.subarray(0, len));
    for (let i = 0; i < tail; i++) y[i] += x[len + i];
  }
  return loop;
}

/** Sortie de l'ambiance : un gain général, muet au départ (les fondus partent de zéro). */
export interface AmbienceBus {
  master: GainNode;
}
export function ambienceOutput(ctx: BaseAudioContext): AmbienceBus {
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  return { master };
}

/** Niveau de la boucle intégrée, pour que l'ambiance garde la sonie de l'ancienne (mesuré). */
export const LOOP_GAIN = 1.3;

/** Constantes de temps des fondus du gain général (s) : l'ambiance arrive en deux à trois secondes, s'efface en une. */
export const AMBIENCE_FADE = { in: 0.8, out: 0.28, level: 0.12 } as const;

/** Niveau général pour un volume de 0 à 1 (courbe perceptive : le curseur paraît linéaire à l'oreille). */
export const ambienceLevel = (volume: number): number => Math.min(1, Math.max(0, volume)) ** 2 * 1.4;
