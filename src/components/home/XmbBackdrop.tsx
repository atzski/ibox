import { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "motion/react";
import { EASE } from "@/motion/tokens";
import { usePackImage } from "@/services/themePack";
import { usePerformanceMode } from "@/services/performance";
import { xmbColor } from "./xmb";
import { startWave, waveTime } from "./xmbWave";

const VERTEX = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
/** Un dégradé de la couleur du mois et trois rubans de lumière qui ondulent. */
const FRAGMENT = `precision mediump float;
uniform vec2 size;uniform float t;uniform vec3 tone;
void main(){
  vec2 u=gl_FragCoord.xy/size;
  vec3 c=tone*mix(.5,1.3,smoothstep(0.,1.25,u.x*.35+u.y*.75));
  for(int i=0;i<3;i++){
    float k=float(i);
    float y=.46+.075*sin(u.x*2.6+t*.22+k*.55)+.04*sin(u.x*5.3-t*.16+k*1.3);
    float d=u.y-y;
    float edge=exp(-abs(d)*mix(150.,60.,u.x));
    float veil=d<0.?exp(d*(8.+k*3.)):exp(-d*40.);
    float shine=.55+.45*sin(u.x*3.1+t*.3+k*2.1);
    c+=vec3(1.)*(edge*.2*shine+veil*.07);
  }
  // grain : sans lui, le dégradé se voit par bandes
  c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.99,78.23)))*43758.5)-.5)/200.;
  gl_FragColor=vec4(c,1.);
}`;

/** 30 images par seconde suffisent à un mouvement aussi lent. */
const FRAME_MS = 33;
const MAX_WIDTH = 960;

function start(canvas: HTMLCanvasElement, moving: boolean): () => void {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl) return () => undefined;
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  // contexte perdu ou pilote récalcitrant : la couleur unie posée dessous reste
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return () => undefined;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(p);
  gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
  const size = gl.getUniformLocation(program, "size");
  const time = gl.getUniformLocation(program, "t");
  const tone = gl.getUniformLocation(program, "tone");

  let frame = 0;
  let last = 0;
  const draw = (now: number) => {
    const w = Math.min(MAX_WIDTH, window.innerWidth);
    const h = Math.max(1, Math.round((w * window.innerHeight) / Math.max(1, window.innerWidth)));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.uniform2f(size, w, h);
    gl.uniform1f(time, (now / 1000) % 3600);
    gl.uniform3fv(tone, xmbColor(new Date()));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    // veille (fenêtre masquée, jeu en cours) : plus rien à dessiner
    if (now - last < FRAME_MS || document.documentElement.dataset.asleep !== undefined) return;
    last = now;
    draw(waveTime(now));
  };
  const still = () => draw(waveTime());
  // sans `preserveDrawingBuffer`, changer la taille efface l'image : on la redessine
  still();
  if (moving) frame = requestAnimationFrame(loop);
  else window.addEventListener("resize", still);
  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", still);
  };
}

/**
 * Fond du thème PS3, tout l'écran : la vague d'iBox, celle du pack, ou la vague dynamique choisie dans
 * « Fond de l'accueil » (`wave`, `xmbWave.ts`). Hors de l'accueil, elle se fige : les fiches ont déjà
 * leur scène 3D. L'illustration du jeu choisi est posée par-dessus, dans `Backdrop`.
 */
export function XmbBackdrop({ home, reduced, wave }: { home: boolean; reduced: boolean; wave?: number }) {
  const pack = usePackImage("background");
  const lite = usePerformanceMode();
  const moving = home && !reduced && !lite;
  const kind = wave !== undefined ? "live" : pack ? "image" : "calm";
  return (
    <AnimatePresence initial={false}>
      <motion.div
        key={kind}
        className="absolute inset-0"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        // la nouvelle couvre l'ancienne, qui ne part qu'après
        exit={{ opacity: 0, transition: { duration: reduced ? 0 : 0.2, delay: reduced ? 0 : 1.4 } }}
        transition={{ duration: reduced ? 0 : 1.4, ease: EASE.inOut }}
      >
        {kind === "image" ? (
          <img src={pack} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
        ) : (
          <WaveCanvas moving={moving} wave={wave} />
        )}
      </motion.div>
    </AnimatePresence>
  );
}

function WaveCanvas({ moving, wave }: { moving: boolean; wave?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const color = useRef(wave ?? 0);
  color.current = wave ?? 0;
  const live = wave !== undefined;
  // en mouvement, changer de coloris ne relance rien : la couleur glisse ; figée, on redessine
  const redraw = moving ? -1 : wave;
  useEffect(() => {
    if (!canvas.current) return;
    return live ? startWave(canvas.current, moving, () => color.current) : start(canvas.current, moving);
  }, [live, moving, redraw]);
  return <canvas ref={canvas} className="absolute inset-0 size-full" />;
}
