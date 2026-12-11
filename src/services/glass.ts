import type { SoundCue } from "./sound";

/**
 * « Verre aérien » : la famille des sons d'interface d'iBox (direction Wii U, composition originale).
 *
 * Tout est synthétisé (Web Audio, aucun fichier) en ré majeur pentatonique : notes de verre douces,
 * nappes en triangle, flûte, bulles, étincelles, souffles filtrés, et un choc feutré à la place des
 * bruits de matière. Chaque son passe dans un espace commun : une salle de 1,9 s et un écho
 * gauche-droite lointain, plus ou moins envoyés selon le poids du son (presque sec pour les gestes
 * répétés, ample pour les signatures). Source et page d'écoute : `docs/design/sons/verre-aerien*`.
 */

type Ctx = BaseAudioContext;
type Recipe = (c: Ctx, o: AudioNode, t: number) => void;
/** Poids d'un son : règle la part de salle et d'écho. */
export type GlassWeight = "leger" | "moyen" | "plein" | "ample";

/** Hauteur de tout le son en cours (variation des sons répétés), appliquée par `tone`. */
let pitch = 1;
/** Note imposée aux sons « en escalier » (curseurs, gamme), en demi-tons au-dessus de ré 4. */
let stepSemis: number | null = null;

const n = (semis: number): number => 293.66 * 2 ** (semis / 12) * pitch;
// D4=0 E4=2 F#4=4 A4=7 B4=9 D5=12 E5=14 F#5=16 A5=19 B5=21 D6=24 E6=26 F#6=28 A6=31 B6=33 D7=36

/** Enveloppe sans claquement : 0 → crête en a, puis extinction exponentielle en d. */
function env(p: AudioParam, t: number, peak: number, a: number, d: number): void {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + a);
  p.exponentialRampToValueAtTime(0.0001, t + a + d);
  p.linearRampToValueAtTime(0, t + a + d + 0.01);
}
export function panner(c: Ctx, out: AudioNode, pan: number): AudioNode {
  if (!pan || typeof c.createStereoPanner !== "function") return out;
  const p = c.createStereoPanner();
  p.pan.value = pan;
  p.connect(out);
  return p;
}
type Partials = readonly (readonly [number, number, number])[];
interface ToneOpts { f: number; t: number; type?: OscillatorType; peak?: number; a?: number; d?: number; from?: number; glide?: number; pan?: number; partials?: Partials }
export function tone(c: Ctx, out: AudioNode, { f, t, type = "sine", peak = 0.3, a = 0.005, d = 0.15, from = 1, glide = 0.03, pan = 0, partials = [[1, 1, 1]] }: ToneOpts): void {
  const dest = panner(c, out, pan);
  for (const [ratio, rel, dr] of partials) {
    const fr = f * ratio;
    if (fr > 12000) continue;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(fr * from, t);
    if (from !== 1) o.frequency.exponentialRampToValueAtTime(fr, t + glide);
    const g = c.createGain();
    g.gain.value = 0;
    env(g.gain, t, peak * rel, a, d * dr);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + a + d * dr + 0.05);
  }
}

/** Le bruit filtré ne garde qu'une bande étroite : +12 dB pour que les souffles s'entendent à ~10 dB sous le verre. */
const AIR_GAIN = 4;
const noises = new WeakMap<Ctx, AudioBuffer>();
function whiteNoise(c: Ctx): AudioBuffer {
  let b = noises.get(c);
  if (!b) {
    b = c.createBuffer(1, Math.floor(c.sampleRate * 2), c.sampleRate);
    const x = b.getChannelData(0);
    for (let i = 0; i < x.length; i++) x[i] = Math.random() * 2 - 1;
    noises.set(c, b);
  }
  return b;
}
interface AirOpts { t: number; dur?: number; f0?: number; f1?: number; q?: number; peak?: number; a?: number | null; type?: BiquadFilterType; pan?: number }
/** Souffle filtré qui balaie (ouvertures, glissements, papier, déclics). */
export function air(c: Ctx, out: AudioNode, { t, dur = 0.2, f0 = 500, f1 = 3000, q = 1.2, peak = 0.06, a = null, type = "bandpass", pan = 0 }: AirOpts): void {
  const s = c.createBufferSource();
  s.buffer = whiteNoise(c);
  s.loop = true;
  const fl = c.createBiquadFilter();
  fl.type = type;
  fl.Q.value = q;
  fl.frequency.setValueAtTime(f0, t);
  fl.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = c.createGain();
  g.gain.value = 0;
  env(g.gain, t, peak * AIR_GAIN, a ?? dur * 0.4, dur * 0.6);
  s.connect(fl).connect(g).connect(panner(c, out, pan));
  s.start(t, Math.random() * Math.max(0, 1.9 - dur));
  s.stop(t + dur + 0.05);
}

// ——— Instruments ———
const GLASS: Partials = [[1, 1, 1], [2.0, 0.1, 0.45], [2.76, 0.05, 0.3], [1.002, 0.35, 1]];
const FLUTE: Partials = [[1, 1, 1], [2, 0.12, 0.6], [1.003, 0.6, 1]];
const LOW: Partials = [[1, 1, 1], [1.006, 0.7, 1], [2, 0.15, 0.5]];
/** Note de verre : le timbre signature. */
const gl = (c: Ctx, o: AudioNode, f: number, t: number, p = 0.16, d = 0.4, a = 0.012, pan = 0) => tone(c, o, { f, t, peak: p, a, d, partials: GLASS, pan });
/** Nappe chaude (triangle légèrement désaccordé). */
const pad = (c: Ctx, o: AudioNode, f: number, t: number, p = 0.05, a = 0.08, d = 0.7) => tone(c, o, { f, t, type: "triangle", peak: p, a, d, partials: [[1, 1, 1], [1.004, 0.8, 1]] });
/** Flûte douce : triangle avec un peu d'octave, attaque soufflée. */
const flute = (c: Ctx, o: AudioNode, f: number, t: number, p = 0.06, d = 0.45, pan = 0) => tone(c, o, { f, t, type: "triangle", peak: p, a: 0.045, d, pan, partials: FLUTE });
/** Bulle : sinus qui glisse vers sa note. */
const bub = (c: Ctx, o: AudioNode, f: number, t: number, p = 0.12, up = true, d = 0.14, pan = 0) => tone(c, o, { f, t, peak: p, a: 0.006, d, from: up ? 0.72 : 1.35, glide: 0.05, pan, partials: [[1, 1, 1], [2, 0.08, 0.4]] });
/** Étincelle : verre très aigu et très bas. */
const spark = (c: Ctx, o: AudioNode, f: number, t: number, p = 0.04, pan = 0) => gl(c, o, f, t, p, 0.25, 0.004, pan);
function lowpass(c: Ctx, o: AudioNode, cut: number): AudioNode {
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = cut;
  lp.connect(o);
  return lp;
}
/** Choc feutré : un sinus grave qui tombe derrière un passe-bas (à la place des « clac » de matière). */
const thud = (c: Ctx, o: AudioNode, t: number, p = 0.16, f = n(-17)) => tone(c, lowpass(c, o, 520), { f, t, peak: p, a: 0.004, d: 0.12, from: 1.6, glide: 0.05 });
/** Déclic : un souffle aigu de 25 ms, à peine audible. */
const tick = (c: Ctx, o: AudioNode, t: number, p = 0.02, f = 5200) => air(c, o, { t, dur: 0.025, f0: f, f1: f * 0.8, q: 1.4, peak: p, a: 0.002 });
/** Note ronde et grave (erreurs, refus, avertissements). */
const low = (c: Ctx, o: AudioNode, f: number, t: number, p = 0.28, d = 0.15, cut = 900) => tone(c, lowpass(c, o, cut), { f, t, peak: p, a: 0.01, d, partials: LOW });
/** Arpège de verre, alterné gauche-droite ; la dernière note sonne plus longtemps. */
function arp(c: Ctx, o: AudioNode, semis: number[], t: number, step = 0.05, p = 0.11, d = 0.35, last = 0.6): void {
  semis.forEach((s, i) => gl(c, o, n(s), t + i * step, p, i === semis.length - 1 ? last : d, 0.01, semis.length > 1 ? (i % 2 ? 0.28 : -0.28) : 0));
}
/** Papier : souffle étroit dans le médium. */
const paper = (c: Ctx, o: AudioNode, t: number, p = 0.06, dur = 0.09) => air(c, o, { t, dur, f0: 1600, f1: 950, q: 0.7, peak: p, a: dur * 0.25 });
/** Glissement : souffle large et lent (plateau, panneau). */
const slide = (c: Ctx, o: AudioNode, t: number, f0: number, f1: number, dur = 0.28, p = 0.03) => air(c, o, { t, dur, f0, f1, q: 0.6, peak: p, a: dur * 0.5 });
/** Note des sons « en escalier » : celle imposée par la position, sinon `semis`. */
const stepNote = (semis: number): number => n(stepSemis ?? semis);

type Entry = readonly [GlassWeight, Recipe];
const OWN: Record<Exclude<SoundCue, "pageTurn" | "swap">, Entry> = {
  // ——— navigation ———
  move: ["leger", (c, o, t) => { gl(c, o, n(26), t, 0.1, 0.07, 0.006); air(c, o, { t, dur: 0.05, f0: 4000, f1: 6000, peak: 0.008, type: "highpass" }); }],
  tap: ["leger", (c, o, t) => { gl(c, o, n(14), t, 0.12, 0.09, 0.005); tone(c, o, { f: n(2), t, peak: 0.05, a: 0.004, d: 0.06 }); }],
  select: ["moyen", (c, o, t) => { gl(c, o, n(21), t, 0.12, 0.12, 0.008, -0.15); gl(c, o, n(26), t + 0.06, 0.15, 0.3, 0.01, 0.15); }],
  confirm: ["plein", (c, o, t) => { [14, 18, 21].forEach((s, i) => gl(c, o, n(s), t + i * 0.04, 0.11, 0.35, 0.012, (i - 1) * 0.3)); gl(c, o, n(26), t + 0.12, 0.13, 0.6); pad(c, o, n(2), t, 0.05, 0.05, 0.6); }],
  save: ["plein", (c, o, t) => { thud(c, o, t, 0.13); gl(c, o, n(19), t + 0.05, 0.12, 0.2); gl(c, o, n(12), t + 0.12, 0.13, 0.5); pad(c, o, n(0), t + 0.05, 0.04, 0.06, 0.5); }],
  back: ["moyen", (c, o, t) => { air(c, o, { t, dur: 0.18, f0: 2400, f1: 600, peak: 0.025 }); gl(c, o, n(21), t, 0.11, 0.12); gl(c, o, n(14), t + 0.07, 0.13, 0.3); }],
  open: ["plein", (c, o, t) => { air(c, o, { t, dur: 0.3, f0: 400, f1: 2600, q: 0.9, peak: 0.045 }); [2, 9, 14].forEach((s) => pad(c, o, n(s), t + 0.02, 0.045, 0.12, 0.45)); gl(c, o, n(26), t + 0.14, 0.12, 0.45); }],
  close: ["plein", (c, o, t) => { air(c, o, { t, dur: 0.24, f0: 2400, f1: 450, q: 0.9, peak: 0.04 }); gl(c, o, n(21), t + 0.02, 0.1, 0.15); gl(c, o, n(14), t + 0.09, 0.12, 0.3); }],
  tab: ["leger", (c, o, t) => { air(c, o, { t, dur: 0.1, f0: 1500, f1: 4000, peak: 0.02 }); gl(c, o, n(33), t + 0.01, 0.1, 0.1, 0.006); gl(c, o, n(26), t + 0.05, 0.1, 0.18, 0.006); }],
  view: ["moyen", (c, o, t) => { air(c, o, { t, dur: 0.22, f0: 700, f1: 3200, q: 0.8, peak: 0.03 }); gl(c, o, n(19), t + 0.06, 0.1, 0.2, 0.01, -0.3); gl(c, o, n(26), t + 0.11, 0.11, 0.35, 0.01, 0.3); }],
  // ——— destinations ———
  home: ["plein", (c, o, t) => { arp(c, o, [26, 21, 12], t, 0.07, 0.12, 0.3, 0.7); pad(c, o, n(0), t + 0.12, 0.045, 0.1, 0.7); }],
  settings: ["moyen", (c, o, t) => { gl(c, o, n(19), t, 0.07, 0.05, 0.004, -0.2); gl(c, o, n(19), t + 0.07, 0.07, 0.05, 0.004, 0.2); gl(c, o, n(24), t + 0.14, 0.12, 0.45); }],
  friends: ["plein", (c, o, t) => { gl(c, o, n(19), t, 0.11, 0.2, 0.01, 0.2); gl(c, o, n(16), t, 0.08, 0.2, 0.01, -0.2); gl(c, o, n(16), t + 0.13, 0.11, 0.45, 0.01, 0.2); gl(c, o, n(12), t + 0.13, 0.08, 0.45, 0.01, -0.2); }],
  bell: ["plein", (c, o, t) => { gl(c, o, n(28), t, 0.12, 0.2, 0.004); gl(c, o, n(28), t + 0.09, 0.09, 0.6, 0.004); }],
  profile: ["plein", (c, o, t) => { [-12, -5, 0].forEach((s) => pad(c, o, n(s), t, 0.04, 0.1, 0.8)); arp(c, o, [12, 16, 19, 24], t + 0.02, 0.035, 0.09, 0.5, 0.7); }],
  search: ["plein", (c, o, t) => { air(c, o, { t, dur: 0.28, f0: 500, f1: 3500, q: 0.9, peak: 0.035 }); gl(c, o, n(26), t + 0.12, 0.13, 0.55, 0.04); }],
  menu: ["plein", (c, o, t) => { gl(c, o, n(14), t, 0.1, 0.07, 0.005); arp(c, o, [14, 19, 21, 26], t + 0.06, 0.03, 0.09, 0.35, 0.5); }],
  enter: ["plein", (c, o, t) => { air(c, o, { t, dur: 0.22, f0: 400, f1: 2800, q: 0.9, peak: 0.04 }); arp(c, o, [14, 19, 26], t + 0.1, 0.06, 0.11, 0.3, 0.55); }],
  power: ["ample", (c, o, t) => { gl(c, o, n(7), t, 0.11, 0.6, 0.02); gl(c, o, n(0), t + 0.18, 0.12, 1.1, 0.02); pad(c, o, n(-12), t + 0.18, 0.05, 0.15, 1.1); }],
  minimize: ["moyen", (c, o, t) => { air(c, o, { t, dur: 0.2, f0: 2200, f1: 500, q: 0.9, peak: 0.03 }); tone(c, o, { f: n(14), t, peak: 0.12, a: 0.01, d: 0.35, from: 1.12, glide: 0.18, partials: GLASS }); }],
  // ——— états ———
  toggle: ["leger", (c, o, t) => { bub(c, o, n(26), t, 0.11); }],
  on: ["moyen", (c, o, t) => { tick(c, o, t); gl(c, o, n(19), t + 0.01, 0.1, 0.1, 0.006); gl(c, o, n(24), t + 0.07, 0.12, 0.3, 0.008); }],
  off: ["moyen", (c, o, t) => { tick(c, o, t, 0.015); gl(c, o, n(24), t + 0.01, 0.08, 0.1, 0.006); gl(c, o, n(19), t + 0.07, 0.09, 0.25, 0.008); }],
  favorite: ["plein", (c, o, t) => { [26, 28, 31, 33].forEach((s, i) => spark(c, o, n(s), t + i * 0.035, 0.05, i % 2 ? 0.3 : -0.3)); gl(c, o, n(24), t + 0.15, 0.12, 0.6); pad(c, o, n(0), t + 0.1, 0.045, 0.08, 0.6); }],
  unfavorite: ["moyen", (c, o, t) => { gl(c, o, n(21), t, 0.09, 0.15); gl(c, o, n(14), t + 0.08, 0.1, 0.3); }],
  delete: ["moyen", (c, o, t) => { low(c, o, n(0), t, 0.13, 0.12, 1100); low(c, o, n(-3), t + 0.11, 0.14, 0.2, 1000); thud(c, o, t + 0.11, 0.1); }],
  error: ["moyen", (c, o, t) => { const lp = lowpass(c, o, 900); tone(c, lp, { f: n(-3), t, peak: 0.17, a: 0.01, d: 0.13, partials: LOW }); tone(c, lp, { f: n(-4), t: t + 0.14, peak: 0.17, a: 0.01, d: 0.22, partials: LOW }); }],
  // ——— événements ———
  notify: ["plein", (c, o, t) => { gl(c, o, n(21), t, 0.14, 0.6, 0.008); gl(c, o, n(28), t + 0.12, 0.14, 0.8, 0.008); pad(c, o, n(9), t, 0.03, 0.1, 0.8); }],
  message: ["plein", (c, o, t) => { gl(c, o, n(26), t, 0.11, 0.12, 0.005, -0.2); gl(c, o, n(26), t + 0.1, 0.12, 0.4, 0.005, 0.2); }],
  success: ["ample", (c, o, t) => { [-12, -5, 0].forEach((s) => pad(c, o, n(s), t, 0.04, 0.1, 1)); arp(c, o, [12, 16, 19, 24, 28], t + 0.03, 0.06, 0.11, 0.4, 0.9); }],
  launch: ["ample", (c, o, t) => { air(c, o, { t, dur: 0.55, f0: 250, f1: 3000, q: 0.8, peak: 0.05 }); [-10, -3, 2, 9].forEach((s) => pad(c, o, n(s), t, 0.045, 0.3, 0.9)); [14, 18, 21, 26, 30].forEach((s, i) => gl(c, o, n(s), t + 0.25 + i * 0.06, 0.1, 0.7, 0.01, i % 2 ? 0.35 : -0.35)); }],
  clip: ["plein", (c, o, t) => { tick(c, o, t, 0.03, 4200); tick(c, o, t + 0.05, 0.025, 3600); gl(c, o, n(19), t + 0.1, 0.11, 0.3); gl(c, o, n(26), t + 0.16, 0.12, 0.55); }],
  // ——— objets : la matière devient de l'air et du verre ———
  caseOpen: ["moyen", (c, o, t) => { bub(c, o, n(14), t, 0.1, true, 0.08); air(c, o, { t: t + 0.02, dur: 0.2, f0: 600, f1: 2400, q: 0.8, peak: 0.028 }); gl(c, o, n(26), t + 0.1, 0.1, 0.4); }],
  caseClose: ["moyen", (c, o, t) => { air(c, o, { t, dur: 0.18, f0: 2200, f1: 500, q: 0.8, peak: 0.03 }); thud(c, o, t + 0.15, 0.15); gl(c, o, n(12), t + 0.15, 0.06, 0.2); }],
  trayOpen: ["moyen", (c, o, t) => { slide(c, o, t, 300, 1400, 0.3, 0.06); gl(c, o, n(19), t + 0.27, 0.08, 0.25); thud(c, o, t + 0.27, 0.08, n(-12)); }],
  trayClose: ["moyen", (c, o, t) => { slide(c, o, t, 1400, 300, 0.28, 0.06); thud(c, o, t + 0.26, 0.15); }],
  mediaOut: ["moyen", (c, o, t) => { tick(c, o, t); air(c, o, { t: t + 0.02, dur: 0.18, f0: 800, f1: 2600, q: 0.9, peak: 0.025 }); tone(c, o, { f: n(21), t: t + 0.1, peak: 0.11, a: 0.01, d: 0.35, from: 0.9, glide: 0.08, partials: GLASS }); }],
  mediaIn: ["moyen", (c, o, t) => { air(c, o, { t, dur: 0.16, f0: 2000, f1: 700, q: 0.9, peak: 0.025 }); tick(c, o, t + 0.15, 0.025); gl(c, o, n(14), t + 0.16, 0.08, 0.06, 0.004); gl(c, o, n(12), t + 0.21, 0.09, 0.2, 0.004); }],
  pull: ["leger", (c, o, t) => { slide(c, o, t, 600, 1500, 0.14, 0.05); }],
  page: ["leger", (c, o, t) => { paper(c, o, t); }],
  bookOpen: ["moyen", (c, o, t) => { tick(c, o, t); paper(c, o, t + 0.03, 0.05, 0.14); gl(c, o, n(21), t + 0.1, 0.1, 0.45); }],
  bookClose: ["moyen", (c, o, t) => { paper(c, o, t, 0.05, 0.12); thud(c, o, t + 0.11, 0.15); gl(c, o, n(9), t + 0.11, 0.05, 0.2); }],
  // ——— gestes fins ———
  limit: ["leger", (c, o, t) => { gl(c, o, n(16), t, 0.09, 0.06, 0.005); gl(c, o, n(14), t + 0.05, 0.08, 0.12, 0.005); }],
  grab: ["leger", (c, o, t) => { bub(c, o, n(19), t, 0.12, true, 0.16); }],
  drop: ["moyen", (c, o, t) => { bub(c, o, n(14), t, 0.12, false, 0.14); thud(c, o, t + 0.05, 0.08, n(-12)); }],
  cancel: ["moyen", (c, o, t) => { gl(c, o, n(16), t, 0.08, 0.12); gl(c, o, n(12), t + 0.08, 0.09, 0.3); }],
  check: ["leger", (c, o, t) => { gl(c, o, n(12), t, 0.09, 0.08, 0.005); gl(c, o, n(19), t + 0.05, 0.11, 0.2, 0.005); }],
  sliderTick: ["leger", (c, o, t) => { gl(c, o, stepNote(19), t, 0.09, 0.06, 0.004); }],
  hoverCard: ["leger", (c, o, t) => { spark(c, o, n(33), t, 0.035); }],
  scrollFast: ["leger", (c, o, t) => { air(c, o, { t, dur: 0.03, f0: 5000, f1: 4200, q: 0.8, peak: 0.03, a: 0.004 }); }],
  typeKey: ["leger", (c, o, t) => { air(c, o, { t, dur: 0.03, f0: 1400, f1: 1150, q: 1.2, peak: 0.05, a: 0.003 }); }],
  // ——— styles « bulles » et « gamme » ———
  moveDrop: ["leger", (c, o, t) => { bub(c, o, n(24), t, 0.1, false, 0.08); }],
  moveScale: ["leger", (c, o, t) => { gl(c, o, stepNote(14), t, 0.1, 0.09, 0.006); }],
  tabSwap: ["leger", (c, o, t) => { air(c, o, { t, dur: 0.09, f0: 1200, f1: 3000, peak: 0.02 }); gl(c, o, n(21), t + 0.01, 0.1, 0.08, 0.006); gl(c, o, n(14), t + 0.05, 0.1, 0.16, 0.006); }],
  selectBubble: ["moyen", (c, o, t) => { bub(c, o, n(19), t, 0.1, true, 0.1, -0.2); bub(c, o, n(26), t + 0.06, 0.11, true, 0.16, 0.2); }],
  confirmBell: ["plein", (c, o, t) => { gl(c, o, n(14), t, 0.08, 0.06, 0.005); gl(c, o, n(21), t + 0.05, 0.12, 0.3, 0.004); gl(c, o, n(28), t + 0.11, 0.12, 0.6, 0.004); }],
  backBubble: ["moyen", (c, o, t) => { bub(c, o, n(26), t, 0.1, false, 0.1, 0.2); bub(c, o, n(19), t + 0.06, 0.11, false, 0.16, -0.2); }],
  oops: ["moyen", (c, o, t) => { low(c, o, n(9), t, 0.12, 0.1, 1400); low(c, o, n(7), t + 0.12, 0.13, 0.18, 1300); }],
  // ——— fiches et fenêtres ———
  sheetOpen: ["plein", (c, o, t) => { air(c, o, { t, dur: 0.26, f0: 400, f1: 2600, q: 0.9, peak: 0.04 }); arp(c, o, [14, 19, 21], t + 0.08, 0.05, 0.1, 0.3, 0.35); gl(c, o, n(28), t + 0.24, 0.1, 0.6, 0.004); }],
  sheetClose: ["plein", (c, o, t) => { air(c, o, { t, dur: 0.24, f0: 2400, f1: 450, q: 0.9, peak: 0.035 }); arp(c, o, [21, 19, 12], t + 0.04, 0.06, 0.1, 0.25, 0.45); }],
  panelSlide: ["moyen", (c, o, t) => { slide(c, o, t, 500, 2000, 0.22, 0.05); flute(c, o, n(19), t + 0.08, 0.08, 0.4); }],
  popup: ["moyen", (c, o, t) => { bub(c, o, n(21), t, 0.1); spark(c, o, n(33), t + 0.06, 0.05, 0.3); }],
  ask: ["plein", (c, o, t) => { gl(c, o, n(7), t, 0.11, 0.3); gl(c, o, n(14), t + 0.12, 0.12, 0.7); pad(c, o, n(7), t + 0.1, 0.035, 0.1, 0.7); }],
  // ——— lancer, revenir, allumer, éteindre ———
  launchStar: ["ample", (c, o, t) => { [36, 33, 31, 28, 26, 24].forEach((s, i) => spark(c, o, n(s), t + i * 0.04, 0.06, i % 2 ? 0.35 : -0.35)); arp(c, o, [12, 16, 19, 24], t + 0.28, 0.02, 0.1, 0.8, 0.9); pad(c, o, n(0), t + 0.25, 0.04, 0.1, 0.9); }],
  launchChannel: ["ample", (c, o, t) => { [0, 7, 12].forEach((s, i) => tone(c, o, { f: n(s), t: t + i * 0.05, type: "triangle", peak: 0.05, a: 0.25, d: 0.9, from: 0.9, glide: 0.4, partials: FLUTE })); air(c, o, { t, dur: 0.45, f0: 300, f1: 2400, q: 0.8, peak: 0.035 }); gl(c, o, n(26), t + 0.4, 0.13, 0.9); }],
  gameExit: ["ample", (c, o, t) => { air(c, o, { t, dur: 0.4, f0: 2600, f1: 350, q: 0.8, peak: 0.04 }); arp(c, o, [26, 21, 19, 12], t + 0.12, 0.08, 0.1, 0.35, 0.9); pad(c, o, n(0), t + 0.3, 0.045, 0.15, 0.9); }],
  startup: ["ample", (c, o, t) => {
    ([[12, 0], [16, 0.12], [19, 0.24], [21, 0.42], [19, 0.54], [24, 0.7]] as const).forEach(([s, at], i) => gl(c, o, n(s), t + at, 0.11, i === 5 ? 1.1 : 0.3, 0.01, i % 2 ? 0.25 : -0.25));
    [-12, -5, 0, 4].forEach((s) => pad(c, o, n(s), t + 0.68, 0.035, 0.2, 1.3));
    [31, 33, 36].forEach((s, i) => spark(c, o, n(s), t + 0.95 + i * 0.07, 0.04, i % 2 ? 0.4 : -0.4));
  }],
  shutdown: ["ample", (c, o, t) => { arp(c, o, [24, 19, 16, 12, 7, 0], t, 0.11, 0.1, 0.45, 1.2); air(c, o, { t: t + 0.3, dur: 0.6, f0: 1800, f1: 250, q: 0.7, peak: 0.03 }); pad(c, o, n(-12), t + 0.5, 0.04, 0.2, 1.2); }],
  wake: ["ample", (c, o, t) => { [0, 7, 12].forEach((s, i) => pad(c, o, n(s), t + i * 0.06, 0.04, 0.35, 0.9)); air(c, o, { t, dur: 0.6, f0: 250, f1: 1200, q: 0.6, peak: 0.025 }); gl(c, o, n(21), t + 0.35, 0.09, 0.5, 0.03); gl(c, o, n(26), t + 0.5, 0.1, 0.8, 0.03); }],
  // ——— amis et communauté ———
  friendOnline: ["plein", (c, o, t) => { gl(c, o, n(21), t, 0.12, 0.3); gl(c, o, n(28), t + 0.1, 0.11, 0.6, 0.004); }],
  friendOffline: ["moyen", (c, o, t) => { gl(c, o, n(19), t, 0.08, 0.2); gl(c, o, n(12), t + 0.12, 0.07, 0.4); }],
  invite: ["plein", (c, o, t) => { arp(c, o, [12, 16, 19], t, 0.05, 0.1, 0.25, 0.3); gl(c, o, n(26), t + 0.17, 0.12, 0.6, 0.004); }],
  messageSent: ["moyen", (c, o, t) => { air(c, o, { t, dur: 0.2, f0: 800, f1: 4000, q: 0.9, peak: 0.03 }); bub(c, o, n(21), t + 0.08, 0.09, true, 0.1, -0.2); bub(c, o, n(26), t + 0.14, 0.1, true, 0.16, 0.2); }],
  messageBubble: ["plein", (c, o, t) => { bub(c, o, n(19), t, 0.1); gl(c, o, n(26), t + 0.08, 0.12, 0.5, 0.004); }],
  reaction: ["moyen", (c, o, t) => { bub(c, o, n(21), t, 0.1); spark(c, o, n(31), t + 0.06, 0.05, -0.3); spark(c, o, n(36), t + 0.11, 0.045, 0.3); }],
  remoteJoin: ["plein", (c, o, t) => { air(c, o, { t, dur: 0.25, f0: 400, f1: 2400, q: 0.9, peak: 0.035 }); flute(c, o, n(14), t + 0.08, 0.07, 0.3, -0.2); flute(c, o, n(19), t + 0.2, 0.07, 0.4, 0.2); gl(c, o, n(24), t + 0.3, 0.1, 0.5, 0.004); gl(c, o, n(28), t + 0.36, 0.1, 0.7, 0.004); }],
  remoteLeave: ["plein", (c, o, t) => { air(c, o, { t, dur: 0.25, f0: 2400, f1: 450, q: 0.9, peak: 0.03 }); flute(c, o, n(19), t + 0.04, 0.07, 0.3, 0.2); flute(c, o, n(12), t + 0.18, 0.07, 0.45, -0.2); gl(c, o, n(24), t + 0.3, 0.06, 0.7, 0.004); }],
  lobbyJoin: ["plein", (c, o, t) => { bub(c, o, n(16), t, 0.09, true, 0.1, -0.25); gl(c, o, n(19), t + 0.07, 0.1, 0.25, 0.01, 0.1); gl(c, o, n(23), t + 0.14, 0.1, 0.45, 0.01, 0.3); }],
  lobbyLeave: ["moyen", (c, o, t) => { gl(c, o, n(23), t, 0.08, 0.15, 0.01, 0.3); gl(c, o, n(16), t + 0.09, 0.08, 0.35, 0.01, -0.2); }],
  lobbyStart: ["ample", (c, o, t) => { air(c, o, { t, dur: 0.4, f0: 300, f1: 2800, q: 0.8, peak: 0.04 }); [19, 19, 26].forEach((s, i) => gl(c, o, n(s), t + i * 0.16, i === 2 ? 0.13 : 0.09, i === 2 ? 0.8 : 0.12, 0.006, i === 0 ? -0.3 : i === 1 ? 0.3 : 0)); [0, 7, 12, 16].forEach((s) => pad(c, o, n(s), t + 0.32, 0.035, 0.1, 0.9)); }],
  myPcEnd: ["plein", (c, o, t) => { air(c, o, { t, dur: 0.3, f0: 2200, f1: 400, q: 0.8, peak: 0.035 }); gl(c, o, n(19), t + 0.08, 0.1, 0.2); gl(c, o, n(12), t + 0.18, 0.11, 0.6); pad(c, o, n(0), t + 0.18, 0.035, 0.1, 0.6); }],
  // ——— succès et tâches ———
  achievement: ["ample", (c, o, t) => { arp(c, o, [12, 16, 19, 24], t, 0.06, 0.11, 0.3, 0.4); gl(c, o, n(28), t + 0.26, 0.12, 0.8, 0.004); pad(c, o, n(0), t, 0.035, 0.1, 0.8); }],
  achievementRare: ["ample", (c, o, t) => { arp(c, o, [12, 16, 19, 24, 28, 31], t, 0.06, 0.11, 0.3, 0.9); [-12, -5, 0, 4].forEach((s) => pad(c, o, n(s), t + 0.3, 0.035, 0.15, 1.2)); [33, 36, 40].forEach((s, i) => spark(c, o, n(s), t + 0.45 + i * 0.07, 0.04, i % 2 ? 0.4 : -0.4)); }],
  mastery: ["ample", (c, o, t) => { arp(c, o, [0, 4, 7, 12, 16, 19, 24], t, 0.07, 0.1, 0.3, 0.6); [0, 7, 12].forEach((s) => flute(c, o, n(s), t + 0.45, 0.045, 1.2)); arp(c, o, [24, 28, 31], t + 0.5, 0.02, 0.1, 1, 1.2); [33, 36, 38, 40].forEach((s, i) => spark(c, o, n(s), t + 0.75 + i * 0.08, 0.04, i % 2 ? 0.4 : -0.4)); }],
  downloadDone: ["plein", (c, o, t) => { arp(c, o, [19, 21, 24], t, 0.07, 0.1, 0.25, 0.3); gl(c, o, n(31), t + 0.22, 0.09, 0.6, 0.004); }],
  installDone: ["plein", (c, o, t) => { arp(c, o, [12, 14, 16, 19, 21], t, 0.045, 0.09, 0.22, 0.3); gl(c, o, n(28), t + 0.25, 0.11, 0.6, 0.004); }],
  syncDone: ["plein", (c, o, t) => { air(c, o, { t, dur: 0.22, f0: 500, f1: 2200, q: 0.9, peak: 0.03 }); gl(c, o, n(19), t + 0.1, 0.1, 0.3); gl(c, o, n(26), t + 0.2, 0.11, 0.6, 0.004); }],
  rating: ["moyen", (c, o, t) => { spark(c, o, n(33), t, 0.05); gl(c, o, n(26), t + 0.06, 0.11, 0.45, 0.004); }],
  collectAdd: ["moyen", (c, o, t) => { air(c, o, { t, dur: 0.18, f0: 2000, f1: 600, q: 0.9, peak: 0.028 }); thud(c, o, t + 0.15, 0.1); bub(c, o, n(21), t + 0.2, 0.1); }],
  snapshot: ["plein", (c, o, t) => { tick(c, o, t, 0.03, 4200); tick(c, o, t + 0.06, 0.025, 3600); gl(c, o, n(28), t + 0.12, 0.11, 0.6, 0.004); }],
  // ——— alertes ———
  notifySoft: ["plein", (c, o, t) => { gl(c, o, n(19), t, 0.11, 0.5, 0.004); gl(c, o, n(26), t + 0.14, 0.11, 0.7, 0.004); flute(c, o, n(12), t + 0.05, 0.04, 0.8); }],
  reminder: ["plein", (c, o, t) => { gl(c, o, n(21), t, 0.1, 0.15, 0.005); gl(c, o, n(21), t + 0.12, 0.1, 0.15, 0.005); gl(c, o, n(28), t + 0.24, 0.11, 0.6, 0.004); }],
  update: ["plein", (c, o, t) => { air(c, o, { t, dur: 0.24, f0: 500, f1: 2400, q: 0.9, peak: 0.03 }); flute(c, o, n(14), t + 0.06, 0.07, 0.3, -0.2); flute(c, o, n(21), t + 0.18, 0.07, 0.4, 0.2); gl(c, o, n(26), t + 0.3, 0.11, 0.6, 0.004); }],
  warn: ["moyen", (c, o, t) => { low(c, o, n(-5), t, 0.12, 0.08, 1000); gl(c, o, n(9), t + 0.08, 0.1, 0.12); gl(c, o, n(9), t + 0.2, 0.1, 0.25); }],
  denied: ["leger", (c, o, t) => { low(c, o, n(-5), t, 0.15, 0.1, 700); }],
  batteryLow: ["plein", (c, o, t) => { low(c, o, n(7), t, 0.13, 0.22, 1300); low(c, o, n(0), t + 0.22, 0.14, 0.45, 1200); pad(c, o, n(-12), t + 0.22, 0.03, 0.1, 0.6); }],
  // ——— manettes ———
  padOn: ["plein", (c, o, t) => { tick(c, o, t); arp(c, o, [12, 16, 19], t + 0.03, 0.06, 0.1, 0.25, 0.3); gl(c, o, n(24), t + 0.22, 0.12, 0.6, 0.004); }],
  padOff: ["moyen", (c, o, t) => { arp(c, o, [19, 16, 12], t, 0.07, 0.09, 0.2, 0.35); thud(c, o, t + 0.16, 0.1); }],
  // ——— connexions de la console (onglet Console, docs/ANDROID.md §51) ———
  // recherche du Wi-Fi : trois vagues de notes de flûte qui montent et s'effacent, comme une attente
  netSearch: ["moyen", (c, o, t) => { [0, 0.42, 0.84].forEach((w, k) => { [12, 16, 19].forEach((s, i) => flute(c, o, n(s), t + w + i * 0.08, 0.035 + 0.01 * i - 0.008 * k, 0.32, -0.3 + i * 0.3)); }); air(c, o, { t, dur: 1.1, f0: 600, f1: 1600, q: 0.5, peak: 0.012 }); }],
  // connecté : accord de verre posé, puis une étincelle aiguë (validation)
  netOn: ["plein", (c, o, t) => { [7, 12, 16].forEach((s, i) => gl(c, o, n(s), t + i * 0.015, 0.07, 0.7, 0.008, -0.2 + i * 0.2)); pad(c, o, n(-5), t, 0.03, 0.05, 0.6); gl(c, o, n(24), t + 0.14, 0.1, 0.9, 0.004, 0.2); spark(c, o, n(31), t + 0.26, 0.03, 0.3); }],
  // perdu : deux notes qui descendent, discrètes
  netOff: ["moyen", (c, o, t) => { gl(c, o, n(16), t, 0.08, 0.25, 0.008, 0.15); gl(c, o, n(9), t + 0.15, 0.08, 0.45, 0.008, -0.15); pad(c, o, n(-10), t + 0.15, 0.025, 0.05, 0.4); }],
  // casque ou enceinte Bluetooth : cousin aigu de `padOn`, avec une bulle
  btOn: ["plein", (c, o, t) => { bub(c, o, n(19), t, 0.08, true, 0.12, -0.2); arp(c, o, [21, 24, 28], t + 0.06, 0.055, 0.09, 0.22, 0.55); }],
  btOff: ["moyen", (c, o, t) => { arp(c, o, [28, 24, 21], t, 0.06, 0.08, 0.18, 0.3); bub(c, o, n(14), t + 0.18, 0.06, false, 0.14, 0.2); }],
  player2: ["plein", (c, o, t) => { gl(c, o, n(12), t, 0.08, 0.2, 0.01, -0.3); gl(c, o, n(16), t, 0.07, 0.2, 0.01, -0.3); gl(c, o, n(19), t + 0.12, 0.08, 0.25, 0.01, 0.3); gl(c, o, n(24), t + 0.12, 0.07, 0.25, 0.01, 0.3); gl(c, o, n(28), t + 0.26, 0.11, 0.6, 0.004); }],
};
/** Recette et poids de chaque son ; « page d'accueil changée » et « échange » partagent ceux de l'onglet et du changement de vue. */
export const GLASS_VOICES: Record<SoundCue, Entry> = { ...OWN, pageTurn: OWN.tab, swap: OWN.view };

/** Marches des sons « en escalier » (curseurs, déplacement en gamme) : ré 5 à la 6, en pentatonique. */
export const GLASS_STEPS = [12, 14, 16, 19, 21, 24, 26, 28, 31] as const;

// ——— Espace commun : salle de 1,9 s et écho gauche-droite (0,19 / 0,29 s), partagés par contexte ———
const ROOM: Record<GlassWeight, number> = { leger: 0.2, moyen: 0.3, plein: 0.3, ample: 0.3 };
const ECHO: Record<GlassWeight, number> = { leger: 0.07, moyen: 0.18, plein: 0.32, ample: 0.38 };
interface Space { hall: AudioNode; echo: AudioNode }
const spaces = new WeakMap<Ctx, Space>();
function space(c: Ctx): Space {
  let s = spaces.get(c);
  if (s) return s;
  const len = Math.floor(c.sampleRate * 1.9);
  const ir = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const x = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / c.sampleRate;
      lp += (Math.random() * 2 - 1 - lp) * 0.22;
      x[i] = lp * Math.min(1, t / 0.01) * Math.exp((-6.9 * t) / 1.9);
    }
  }
  const hall = c.createConvolver();
  hall.normalize = true;
  hall.buffer = ir;
  hall.connect(c.destination);
  const echo = c.createBiquadFilter();
  echo.type = "highpass";
  echo.frequency.value = 400;
  const L = c.createDelay(1), R = c.createDelay(1);
  L.delayTime.value = 0.19;
  R.delayTime.value = 0.29;
  echo.connect(L);
  for (const [d, pan, next] of [[L, -0.6, R], [R, 0.6, L]] as const) {
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2800;
    const fb = c.createGain();
    fb.gain.value = 0.38;
    d.connect(lp);
    lp.connect(fb).connect(next);
    lp.connect(panner(c, c.destination, pan));
  }
  spaces.set(c, (s = { hall, echo }));
  return s;
}

/** Sortie d'un son : voie directe au niveau `level`, plus ses envois vers la salle et l'écho communs. */
export function glassOutput(c: Ctx, level: number, cue: SoundCue): AudioNode {
  const weight = GLASS_VOICES[cue][0];
  const { hall, echo } = space(c);
  const input = c.createGain();
  input.gain.value = level;
  input.connect(c.destination);
  const room = c.createGain();
  room.gain.value = ROOM[weight];
  input.connect(room).connect(hall);
  const send = c.createGain();
  send.gain.value = ECHO[weight];
  input.connect(send).connect(echo);
  return input;
}

/**
 * Programme la recette d'une cue sur `out` à partir de `t0` (en direct comme hors ligne).
 * `detune` en centièmes de demi-ton ; `step` impose la marche des sons en escalier.
 */
export function playGlass(c: Ctx, cue: SoundCue, out: AudioNode, t0: number, detune = 0, step: number | null = null): void {
  pitch = 2 ** (detune / 1200);
  stepSemis = step === null ? null : GLASS_STEPS[Math.max(0, Math.min(GLASS_STEPS.length - 1, Math.round(step)))];
  try {
    GLASS_VOICES[cue][1](c, out, t0);
  } finally {
    pitch = 1;
    stepSemis = null;
  }
}
