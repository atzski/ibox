/** Rouge, vert, bleu de 0 à 255. */
type Rgb = readonly [number, number, number];
/** Coins haut gauche, haut droit, bas gauche, bas droit, puis le centre. */
type Field = readonly [Rgb, Rgb, Rgb, Rgb, Rgb];

export interface WaveColor { name: string; day: Field; night: Field }

const flat = (c: Rgb): Field => [c, c, c, c, c];

/** Coloris de la vague dynamique (thème PS3) : un par mois, janvier en premier, puis le noir. */
export const WAVE_COLORS: WaveColor[] = [
  { name: "Argent", day: [[232, 232, 232], [209, 209, 209], [221, 221, 221], [181, 183, 184], [185, 185, 185]], night: [[183, 183, 183], [179, 179, 179], [22, 22, 22], [22, 22, 22], [89, 89, 89]] },
  { name: "Or", day: [[208, 193, 35], [213, 198, 45], [213, 225, 47], [214, 221, 53], [205, 161, 12]], night: [[183, 176, 114], [205, 200, 153], [22, 22, 14], [22, 22, 14], [92, 86, 54]] },
  { name: "Vert tendre", day: [[129, 190, 41], [166, 185, 36], [128, 170, 31], [89, 159, 24], [108, 169, 27]], night: [[146, 165, 107], [145, 165, 106], [17, 19, 13], [18, 19, 12], [75, 84, 56]] },
  { name: "Rose", day: [[224, 121, 146], [219, 158, 171], [231, 73, 122], [220, 117, 133], [223, 126, 152]], night: [[202, 165, 172], [201, 167, 174], [16, 15, 15], [16, 15, 15], [115, 93, 98]] },
  { name: "Émeraude", day: [[19, 108, 19], [24, 154, 24], [19, 114, 19], [23, 150, 23], [22, 132, 22]], night: [[35, 77, 35], [51, 134, 51], [17, 28, 17], [18, 34, 18], [27, 50, 27]] },
  { name: "Lavande", day: [[141, 83, 156], [198, 128, 218], [105, 85, 162], [132, 93, 217], [156, 101, 208]], night: [[202, 155, 214], [210, 163, 222], [9, 9, 10], [9, 9, 10], [96, 79, 110]] },
  { name: "Turquoise", day: [[0, 170, 143], [2, 221, 206], [0, 186, 189], [16, 231, 226], [2, 204, 193]], night: [[12, 76, 72], [20, 141, 138], [17, 19, 19], [16, 18, 18], [17, 56, 56]] },
  { name: "Océan", day: [[0, 5, 78], [4, 80, 175], [61, 157, 211], [6, 177, 222], [9, 97, 182]], night: [[0, 139, 158], [69, 124, 149], [0, 37, 91], [0, 0, 33], [0, 58, 102]] },
  { name: "Violet", day: [[202, 92, 221], [145, 54, 156], [207, 95, 227], [174, 65, 196], [179, 66, 189]], night: [[107, 0, 144], [63, 0, 91], [53, 0, 76], [25, 0, 32], [64, 0, 78]] },
  { name: "Ambre", day: [[226, 177, 15], [229, 152, 5], [216, 197, 0], [225, 179, 17], [225, 163, 9]], night: [[216, 146, 0], [217, 139, 0], [5, 0, 0], [5, 0, 0], [96, 59, 0]] },
  { name: "Bronze", day: [[119, 74, 24], [119, 74, 24], [152, 116, 46], [152, 116, 46], [132, 90, 31]], night: [[127, 85, 37], [127, 85, 37], [17, 17, 16], [17, 17, 16], [79, 56, 25]] },
  { name: "Rouge", day: [[215, 65, 45], [230, 67, 45], [209, 61, 42], [229, 67, 45], [227, 65, 44]], night: [[64, 33, 28], [189, 63, 44], [14, 13, 13], [18, 16, 16], [49, 26, 23]] },
  { name: "Noir", day: flat([10, 10, 12]), night: flat([4, 4, 5]) },
];

const smooth = (a: number, b: number, x: number): number => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/** Part de nuit, de 0 à 1 : elle tombe entre 18 h 30 et 20 h 20, et se lève avant 5 h 10 (pure). */
export function nightPart(date: Date): number {
  const h = date.getHours() + date.getMinutes() / 60;
  return h < 12 ? 1 - smooth(2, 5.17, h) : smooth(18.5, 20.33, h);
}

/** Les cinq couleurs du fond à cet instant, de 0 à 1 à la suite (`wave` : 0 = couleur du mois, sinon 1 à 13) (pure). */
export function waveField(wave: number, date: Date): number[] {
  const c = WAVE_COLORS[wave > 0 ? wave - 1 : date.getMonth()] ?? WAVE_COLORS[0];
  const n = nightPart(date);
  return c.day.flatMap((rgb, i) => rgb.map((v, k) => (v * (1 - n) + c.night[i][k] * n) / 255));
}

const css = ([r, g, b]: Rgb) => `rgb(${r}, ${g}, ${b})`;
/** Vignette d'un coloris dans la fenêtre des fonds (valeur CSS `background`). */
export const waveSwatch = ({ day: [a, , , d, m] }: WaveColor): string =>
  `radial-gradient(120% 22% at 60% 58%, rgba(255, 255, 255, 0.55), transparent 70%), linear-gradient(150deg, ${css(a)}, ${css(m)}, ${css(d)})`;
