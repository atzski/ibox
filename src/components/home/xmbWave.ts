import { waveField } from "@/theme/ps3Waves";

/** Fond : cinq couleurs fondues (quatre coins et le centre). */
const BACK_V = "attribute vec2 p;varying vec2 u;void main(){u=p*.5+.5;gl_Position=vec4(p,0.,1.);}";
const BACK_F = `precision mediump float;
varying vec2 u;uniform vec3 c[5];
void main(){
  vec3 k=mix(mix(c[2],c[3],u.x),mix(c[0],c[1],u.x),u.y);
  vec2 d=u-.5;
  k=mix(k,c[4],exp(-dot(d,d)*7.));
  // texte blanc par-dessus : les coloris clairs sont un peu assombris
  k*=.8;
  k+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.99,78.23)))*43758.5)-.5)/200.;
  gl_FragColor=vec4(k,1.);
}`;

/**
 * Un voile de soie vu par la tranche : une grille (u le long de l'écran, v en travers) ondule, et
 * l'éclat monte là où elle se resserre, donc dans ses plis.
 */
const VEIL_V = `attribute vec2 p;uniform float t;varying float a;
void main(){
  float u=p.x,v=p.y;
  float mid=-.08+.17*sin(u*1.5+t*.21)+.06*sin(u*3.7-t*.17);
  float wide=.1+.05*sin(u*1.1-t*.13);
  float f1=v*2.6+u*2.1+t*.27,f2=v*5.2-u*2.9+t*.19;
  float y=mid+wide*v+.11*sin(f1)+.028*sin(f2);
  float dy=wide+.286*cos(f1)+.1456*cos(f2);
  a=.016/(abs(dy)+.035)*(.75+.45*sin(u*2.3+t*.31+v))*smoothstep(1.,.75,abs(v));
  gl_Position=vec4(u*1.02,y,0.,1.);
}`;
const VEIL_F = "precision mediump float;varying float a;void main(){gl_FragColor=vec4(vec3(a),1.);}";

/** Poussières brillantes qui dérivent avec le voile et scintillent en tournant. */
const DUST_V = `attribute vec4 p;uniform float t;uniform float px;varying float a;
void main(){
  float x=fract(p.x+t*(.004+.01*p.z))*2.2-1.1;
  float mid=-.08+.17*sin(x*1.5+t*.21)+.06*sin(x*3.7-t*.17);
  float s=p.y*2.-1.;
  float y=mid+s*abs(s)*.62+.03*sin(t*(.2+p.w*.3)+p.z*40.);
  float spin=sin(t*(.5+1.6*p.w)+p.z*60.);
  a=(.22+.9*pow(max(0.,spin),6.))*(.35+.65*p.w);
  gl_PointSize=(1.6+3.4*p.z*p.z*p.z)*px;
  gl_Position=vec4(x,y,0.,1.);
}`;
const DUST_F = "precision mediump float;varying float a;void main(){float d=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(vec3(a*smoothstep(1.,.1,d)),1.);}";

const COLS = 140;
const ROWS = 90;
const DUST = 190;
/** 30 images par seconde suffisent à un mouvement aussi lent. */
const FRAME_MS = 33;
const MAX_WIDTH = 1600;

/** Suite qui a l'air tirée au hasard, toujours la même (pas de saut quand le fond est remonté). */
const hash = (n: number): number => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };

/**
 * Temps des vagues, en ms : il n'avance que lorsqu'une vague bouge. Figée sous une fiche, elle reprend
 * donc au retour là où elle en était, sans saut.
 */
let clock = 8000;
let ticked = 0;
export function waveTime(now?: number): number {
  if (now === undefined) return clock;
  const step = now - ticked;
  clock += step >= 0 && step < 200 ? step : FRAME_MS;
  ticked = now;
  return clock;
}

/** Couleurs montrées : elles glissent vers celles du coloris choisi. */
let shown: number[] | null = null;
let shownAt = 0;
/** Constante de temps du glissement, en ms (environ deux secondes pour y être). */
const COLOR_MS = 650;

/** Vague dynamique du thème PS3 (`wave` : coloris de `theme/ps3Waves`, relu à chaque image). Renvoie l'arrêt. */
export function startWave(canvas: HTMLCanvasElement, moving: boolean, wave: () => number): () => void {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: true, depth: false, powerPreference: "low-power" });
  if (!gl) return () => undefined;
  const made: (() => void)[] = [];
  const program = (vertex: string, fragment: string): WebGLProgram | null => {
    const p = gl.createProgram()!;
    made.push(() => gl.deleteProgram(p));
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      gl.attachShader(p, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(p);
    return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
  };
  const buffer = (target: number, data: Float32Array | Uint16Array): WebGLBuffer => {
    const b = gl.createBuffer()!;
    made.push(() => gl.deleteBuffer(b));
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return b;
  };
  const stop = () => made.forEach((f) => f());

  const back = program(BACK_V, BACK_F);
  const veil = program(VEIL_V, VEIL_F);
  const dust = program(DUST_V, DUST_F);
  // pilote récalcitrant ou contexte perdu : la couleur unie posée dessous reste
  if (!back || !veil || !dust) { stop(); return () => undefined; }

  const full = buffer(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]));
  const points: number[] = [];
  const index: number[] = [];
  for (let r = 0; r <= ROWS; r++) for (let c = 0; c <= COLS; c++) {
    points.push((c / COLS) * 2 - 1, (r / ROWS) * 2 - 1);
    if (r === ROWS || c === COLS) continue;
    const i = r * (COLS + 1) + c;
    index.push(i, i + 1, i + COLS + 1, i + 1, i + COLS + 2, i + COLS + 1);
  }
  const grid = buffer(gl.ARRAY_BUFFER, new Float32Array(points));
  const faces = buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index));
  const specks = buffer(gl.ARRAY_BUFFER, new Float32Array(Array.from({ length: DUST * 4 }, (_, i) => hash(i + 1))));

  const use = (p: WebGLProgram, b: WebGLBuffer, size: number) => {
    gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    const at = gl.getAttribLocation(p, "p");
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
  };
  const uniforms = {
    c: gl.getUniformLocation(back, "c"),
    veilT: gl.getUniformLocation(veil, "t"),
    dustT: gl.getUniformLocation(dust, "t"),
    px: gl.getUniformLocation(dust, "px"),
  };

  const draw = (now: number) => {
    const w = Math.min(MAX_WIDTH, window.innerWidth);
    const h = Math.max(1, Math.round((w * window.innerHeight) / Math.max(1, window.innerWidth)));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const t = (now / 1000) % 36000;
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    use(back, full, 2);
    const target = waveField(wave(), new Date());
    const from = moving ? shown : null;
    const at = performance.now();
    const step = 1 - Math.exp(-Math.min(200, at - shownAt) / COLOR_MS);
    shownAt = at;
    shown = from ? target.map((v, i) => from[i] + (v - from[i]) * step) : target;
    gl.uniform3fv(uniforms.c, shown);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    use(veil, grid, 2);
    gl.uniform1f(uniforms.veilT, t);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, faces);
    gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0);
    use(dust, specks, 4);
    gl.uniform1f(uniforms.dustT, t);
    gl.uniform1f(uniforms.px, h / 640);
    gl.drawArrays(gl.POINTS, 0, DUST);
  };

  let frame = 0;
  let last = 0;
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    // veille (fenêtre masquée, jeu en cours) : plus rien à dessiner
    if (now - last < FRAME_MS || document.documentElement.dataset.asleep !== undefined) return;
    last = now;
    draw(waveTime(now));
  };
  // figée, elle garde la forme qu'elle avait à cet instant
  const still = () => draw(waveTime());
  still();
  if (moving) frame = requestAnimationFrame(loop);
  else window.addEventListener("resize", still);
  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", still);
    stop();
  };
}
