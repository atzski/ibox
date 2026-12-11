import { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { CanvasTexture, SRGBColorSpace, type Group, type Mesh, type MeshBasicMaterial } from "three";
import { useGraphics } from "@/services/budget";
import { useInterfaceSleep } from "@/services/performance";
import { scenesHeld, useScenePause } from "@/services/scenePause";
import { useIsDark, useReducedMotion, useScreenActive } from "@/app/shellState";
import { nextTrick, type JacketTrick } from "@/components/home/AnimatedJacket";
import { CaseModel } from "../cases/CaseModel";
import { caseFor, type CaseSpec } from "../cases/caseSpecs";
import { useCaseTextures } from "../useCaseTextures";
import { tuneRenderer } from "../rendererTuning";
import { StudioLights } from "./StudioLights";
import { damp } from "../springs";
import { flightPending, returnFlightPending, setFlightTarget, setViewerReady, startFlight, takeViewerPose } from "../handoff";
import { useJacketStage, type StageJacket } from "../jacketStage";

/**
 * Scène des jaquettes 3D de l'accueil : un seul canevas transparent par-dessus la grille, où chaque
 * case Jeu a son vrai boîtier (modèle physique, jaquette, dos et tranche du jeu). Le boîtier est
 * cadré sur l'emplacement de la case à chaque image (il suit le défilement, le survol, les cases qui
 * bougent), tourné vers la caméra où qu'il soit à l'écran, et vit comme la jaquette animée : il
 * flotte, se balance, et fait de temps en temps une figure (tour complet où l'on voit le vrai dos,
 * saut, salto, dandinement, coup d'œil, toupie). On ne le fait pas tourner à la main.
 *
 * Rendu arrêté quand l'accueil n'est pas à l'écran ou qu'iBox dort ; plafond d'images du profil
 * graphique respecté. Ouvrir la fiche : le boîtier s'envole jusqu'à la visionneuse (`flyJacket`), et
 * revient à sa case au retour.
 */
const FOV = 26;
const CAMERA_Z = 10;
/** Orientation au repos : un peu de trois quarts, on devine la tranche. */
const REST_YAW = -0.2;
/** Part de l'emplacement occupée par le boîtier au repos (place pour les figures). */
const FIT = 1;

export function JacketStage() {
  const jackets = useJacketStage((s) => s.jackets);
  const dark = useIsDark();
  const graphics = useGraphics();
  const active = useScreenActive();
  const asleep = useInterfaceSleep((s) => s.asleep);
  // Remote Play, ou une fenêtre par-dessus (recherche, menu rapide…) : la dernière image reste
  const paused = useScenePause(scenesHeld);
  const onScreen = useJacketStage((s) => s.onScreen > 0);
  // rien à dessiner : accueil caché, iBox endormi, Remote Play (comme l'étagère), ou aucune
  // jaquette à l'écran (accueil défilé plus bas)
  const run = active && !asleep && !paused && onScreen && jackets.length > 0;
  return (
    <Canvas
      key={graphics.antialias ? "msaa" : "no-msaa"}
      flat
      // sans plafond du profil graphique, 60 images/s suffisent au balancement des jaquettes : sur un
      // écran à 144-240 Hz, un canevas de toute la largeur redessiné à chaque image coûtait cher
      frameloop={!run ? "never" : "demand"}
      // même densité que l'étagère : un canevas de toute la largeur, à 2x, coûte cher à composer
      dpr={graphics.dpr}
      camera={{ fov: FOV, position: [0, 0, CAMERA_Z], near: 0.1, far: 50 }}
      gl={{ antialias: graphics.antialias, alpha: true, powerPreference: "high-performance" }}
      onCreated={({ gl }) => {
        tuneRenderer(gl, "jackets");
        hideCanvas(gl.domElement);
      }}
      style={{ pointerEvents: "none" }}
      // sans clics et dans la zone qui défile : inutile de remesurer le canevas à chaque défilement
      resize={{ scroll: false }}
    >
      {run && <JacketClock fps={graphics.fps ?? 60} />}
      {/* vidé seulement quand aucune jaquette n'est à l'écran : endormi ou en pause, la dernière image reste */}
      <ClearWhenStopped stopped={!onScreen} />
      {/* avant les boîtiers : le calque est recalé dans la même image que leur dessin */}
      <Anchor />
      <StudioLights dark={dark} />
      {jackets.map((j) => (
        <Suspense key={j.key} fallback={null}>
          <StageCase j={j} active={active} dark={dark} />
        </Suspense>
      ))}
    </Canvas>
  );
}

/**
 * Canevas invisible tant qu'aucun boîtier n'y est dessiné, et de nouveau dès que la scène s'arrête :
 * sous WebView2, un canevas qui n'a encore rien dessiné (création, chargement des modèles) pouvait
 * s'afficher en grand rectangle noir sur tout l'accueil (1.0.45-1.0.46). Il apparaît en fondu,
 * pendant que les images des cases s'effacent (fondu enchaîné image → boîtier).
 */
function hideCanvas(c: HTMLCanvasElement): void {
  c.style.transition = "opacity 0.45s ease-out";
  c.style.opacity = "0";
  c.style.visibility = "hidden";
}
/** `fade` : premier dessin d'un boîtier (fondu enchaîné avec l'image de sa case) ; sinon, retour
 *  d'un boîtier déjà vu (accueil remonté) : sa case est déjà vide, il revient tout de suite. */
function showCanvas(c: HTMLCanvasElement, fade: boolean): void {
  if (c.style.visibility !== "hidden") return;
  c.style.transition = fade ? "opacity 0.45s ease-out" : "none";
  c.style.visibility = "";
  c.style.opacity = "1";
}

/**
 * Cadence de la scène (docs/design/fluidite-android.md §4.1) : pleine (plafond du profil graphique)
 * tant qu'un boîtier bouge vraiment — figure, survol, arrivée, vol, case déplacée ou défilée —, 30
 * images par seconde au repos. Le flottement lent ne se distingue pas à 30 im/s (moins d'un tiers de
 * pixel d'une image à l'autre), et une scène de toute la largeur redessinée à 60 ou 120 im/s occupait
 * le fil principal de l'accueil immobile (85-90 % sur la Thor simulée).
 */
const REST_FPS = 30;
/** Plafond pendant une figure ou un geste : 60 im/s suffisent à un tour de boîtier, même à 120 Hz. */
const BUSY_FPS = 60;
/** Boîtier qui fait sa figure (une seule à la fois sur l'accueil), et fin du temps calme qui suit. */
let trickOwner: number | null = null;
let trickCalmUntil = 0;
/** Un boîtier a bougé pour de bon : pleine cadence jusqu'à cet instant (ms, `performance.now`). */
let busyUntil = 0;
const markBusy = (now: number) => {
  busyUntil = now + 250;
};

function JacketClock({ fps }: { fps: number }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      const step = 1000 / Math.min(fps, now < busyUntil ? BUSY_FPS : REST_FPS);
      if (now - last >= step - 1) {
        last = now;
        invalidate();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [fps, invalidate]);
  return null;
}

/** Rendu arrêté : le canevas est vidé et masqué (sinon la dernière image resterait figée par-dessus l'accueil qui défile). */
function ClearWhenStopped({ stopped }: { stopped: boolean }) {
  const gl = useThree((s) => s.gl);
  useLayoutEffect(() => {
    if (!stopped) return;
    gl.clear();
    hideCanvas(gl.domElement);
    // calque ramené à un écran en haut de l'accueil : recalé par `Anchor` au retour des boîtiers,
    // il ne peut pas allonger la page si le contenu raccourcit entre-temps
    const wrap = gl.domElement.closest<HTMLElement>("[data-jacket-wrap]");
    if (wrap) { wrap.style.top = ""; wrap.style.height = ""; }
  }, [stopped, gl]);
  return null;
}

/** Hauteur du calque des boîtiers, en hauteurs d'écran : l'écran plus une marge au-dessus et en dessous. */
const SPAN = 1.8;

/**
 * Le calque des boîtiers est dans la zone qui défile (`HomeScreen`, `data-jacket-wrap`) : le navigateur
 * le fait glisser avec les cases, au pixel près, sans attendre la scène. Il couvre l'écran plus une
 * marge ; quand le défilement approche d'un bord, il est recalé ici, avant le dessin de la même
 * image, donc sans saut. (Posé par-dessus la zone, le boîtier traînait d'une image ou deux derrière
 * sa case et sautait au défilement.)
 */
function Anchor() {
  const gl = useThree((s) => s.gl);
  const content = useRef({ h: 0, n: 0 });
  useFrame(() => {
    const wrap = gl.domElement.closest<HTMLElement>("[data-jacket-wrap]");
    const sc = wrap?.parentElement;
    if (!wrap || !sc) return;
    const ch = sc.clientHeight;
    // hauteur du contenu (sans le calque, qui ne doit jamais l'allonger), relue de temps en temps
    const c = content.current;
    if (c.n++ % 20 === 0 || !c.h) {
      let h = 0;
      for (const el of Array.from(sc.children)) if (el !== wrap && el instanceof HTMLElement) h = Math.max(h, el.offsetTop + el.offsetHeight);
      c.h = h;
    }
    const total = Math.max(ch, c.h);
    const h = Math.round(Math.max(1, Math.min(ch * SPAN, total)));
    const top = parseFloat(wrap.style.top) || 0;
    const view = sc.scrollTop;
    const margin = (h - ch) / 2;
    const fits = view >= top + margin * 0.3 - 1 && view + ch <= top + h - margin * 0.3 + 1;
    if (wrap.style.height !== `${h}px`) wrap.style.height = `${h}px`;
    if (!fits || top + h > total + 1) {
      const next = Math.round(Math.max(0, Math.min(total - h, view - margin)));
      if (next !== top) wrap.style.top = `${next}px`;
    }
  });
  return null;
}

// ——— figures (les mêmes que la jaquette animée, `jacket.css`) ———

/** Durée de chaque figure (s). */
const TRICK_TIME: Record<JacketTrick, number> = { spin: 1.2, hop: 0.8, flip: 1.1, waddle: 1, peek: 1.4, top: 1.6 };

interface Pose { dy: number; dx: number; rx: number; ry: number; rz: number; sx: number; sy: number; s: number }
const REST: Pose = { dy: 0, dx: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, s: 1 };

const inOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const out = (p: number) => 1 - Math.pow(1 - p, 3);
const smooth = (p: number) => p * p * (3 - 2 * p);
/** Valeur à l'instant `p` d'une suite de clés [instant, valeur], adoucie entre deux clés. */
function keys(p: number, k: [number, number][]): number {
  for (let i = 1; i < k.length; i++) {
    if (p <= k[i][0]) {
      const [t0, v0] = k[i - 1];
      const [t1, v1] = k[i];
      return v0 + (v1 - v0) * smooth((p - t0) / Math.max(1e-6, t1 - t0));
    }
  }
  return k[k.length - 1][1];
}
const DEG = Math.PI / 180;

/** Pose d'une figure à l'instant `p` (0 à 1). Hauteurs en part de la hauteur du boîtier. */
export function trickPose(kind: JacketTrick, p: number): Pose {
  switch (kind) {
    case "spin":
      return { ...REST, ry: Math.PI * 2 * inOut(p) };
    case "hop": {
      const air = p > 0.15 && p < 0.75 ? Math.sin((Math.PI * (p - 0.15)) / 0.6) : 0;
      return {
        ...REST,
        dy: 0.16 * air,
        sx: keys(p, [[0, 1], [0.15, 1.06], [0.45, 0.97], [0.75, 1.04], [1, 1]]),
        sy: keys(p, [[0, 1], [0.15, 0.92], [0.45, 1.04], [0.75, 0.95], [1, 1]]),
      };
    }
    case "flip": {
      const e = inOut(p);
      return { ...REST, rx: Math.PI * 2 * e, dy: 0.12 * Math.sin(Math.PI * e) };
    }
    case "waddle":
      return { ...REST, rz: keys(p, [[0, 0], [0.15, -8 * DEG], [0.35, 7 * DEG], [0.55, -5 * DEG], [0.75, 3 * DEG], [1, 0]]) };
    case "peek":
      return {
        ...REST,
        ry: keys(p, [[0, 0], [0.3, -32 * DEG], [0.65, 28 * DEG], [1, 0]]),
        dx: keys(p, [[0, 0], [0.3, -0.04], [0.65, 0.04], [1, 0]]),
      };
    case "top":
      return { ...REST, ry: Math.PI * 4 * out(p), s: keys(p, [[0, 1], [0.2, 0.94], [1, 1]]) };
  }
}

// ——— ombre au sol : une tache douce, dessinée une fois ———

let shadowTexture: CanvasTexture | null = null;
function shadowMap(): CanvasTexture {
  if (shadowTexture) return shadowTexture;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 32;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 16, 0, 64, 16, 64);
  grad.addColorStop(0, "rgba(30,24,30,0.42)");
  grad.addColorStop(0.55, "rgba(30,24,30,0.16)");
  grad.addColorStop(1, "rgba(30,24,30,0)");
  g.setTransform(1, 0, 0, 0.25, 0, 12);
  g.fillStyle = grad;
  g.fillRect(0, -48, 128, 128);
  shadowTexture = new CanvasTexture(c);
  shadowTexture.colorSpace = SRGBColorSpace;
  return shadowTexture;
}

// ——— un boîtier ———

function StageCase({ j, active, dark }: { j: StageJacket; active: boolean; dark: boolean }) {
  const spec = useMemo<CaseSpec>(() => caseFor(j.game.platformId), [j.game.platformId]);
  const textures = useCaseTextures(j.game, spec, "shelf");
  const reduced = useReducedMotion();
  const outer = useRef<Group>(null);
  const body = useRef<Group>(null);
  const shadow = useRef<Mesh>(null);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const st = useRef({
    ready: false,
    shown: false,
    intro: 0,
    hover: 0,
    trick: null as { kind: JacketTrick; t0: number } | null,
    last: null as JacketTrick | null,
    next: 1.5 + Math.random() * 5,
    seed: Math.random() * 10,
    /**
     * horloge propre au boîtier (s), qui ne revient jamais en arrière : celle de React Three Fiber
     * repart de zéro à chaque arrêt et reprise de la scène (`setFrameloop`), et une figure datée
     * avant se retrouvait « dans le passé » : son angle partait à toute vitesse pendant des minutes
     */
    clock: 0,
    /** retour de la fiche à guetter (montage, ou accueil revenu au premier plan) */
    comeBack: true,
    /** place de l'emplacement à l'image précédente : case déplacée ou défilée → pleine cadence */
    lastX: NaN,
    lastY: NaN,
  });

  useEffect(() => {
    j.spec = spec;
  }, [j, spec]);
  // accueil revenu au premier plan (gardé en vie sous la fiche) : guetter le vol retour
  useEffect(() => {
    if (active) st.current.comeBack = true;
  }, [active]);

  // shaders compilés en arrière-plan avant la première image : pas d'à-coup à l'arrivée
  useEffect(() => {
    if (!textures) return;
    let alive = true;
    const ready = () => {
      if (alive) st.current.ready = true;
    };
    const t = window.setTimeout(ready, 700);
    requestAnimationFrame(() => gl.compileAsync(scene, camera).then(ready, ready));
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [textures, gl, scene, camera]);

  useEffect(() => () => {
    j.setLive(false);
    if (trickOwner === j.key) trickOwner = null;
  }, [j]);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 1 / 20);
    const o = outer.current;
    const b = body.current;
    const sh = shadow.current;
    const s = st.current;
    if (!o || !b || !sh) return;
    const r = j.el.isConnected ? j.el.getBoundingClientRect() : null;
    // relue à chaque image : le calque peut avoir été recalé juste avant (`Anchor`)
    const c = gl.domElement.getBoundingClientRect();
    if (!textures || !s.ready || !r || r.width < 4 || r.height < 4 || c.height < 4) {
      o.visible = false;
      return;
    }

    // place de l'emplacement → monde (caméra fixe, plan z = 0)
    const k = (2 * CAMERA_Z * Math.tan((FOV * Math.PI) / 360)) / c.height;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const wx = (cx - c.left - c.width / 2) * k;
    const wy = -(cy - c.top - c.height / 2) * k;
    const scale = (Math.min(r.height / spec.height, r.width / spec.width) * k) * FIT;

    // tourné vers la caméra : le même boîtier au bord de l'écran qu'au centre
    // (sa face avant pointe vers la caméra : rotation inverse de sa direction vue de la caméra)
    const faceYaw = -Math.atan2(wx, CAMERA_Z);
    const facePitch = Math.atan2(wy, CAMERA_Z);

    // animation : intro (on part de face, exactement sur l'image de la case), flottement, balancement
    s.clock += dt;
    const t = s.clock + s.seed;
    const hoverOn = !!j.host && (j.host.matches(":hover") || j.host.matches(":focus-visible"));
    s.hover = damp(s.hover, hoverOn ? 1 : 0, 9, dt);
    s.intro = Math.min(1, s.intro + dt / 0.9);
    const life = reduced ? 0 : smooth(s.intro);
    const float = life * Math.sin((t * Math.PI * 2) / 5.6);
    const sway = life * Math.sin((t * Math.PI * 2) / 7.4);

    // figure au hasard, toutes les 4 à 9 s ; pas pendant un survol, ni en mouvement réduit
    let p = REST;
    if (!reduced) {
      const now = s.clock;
      // une figure à la fois sur tout l'accueil, et un temps calme entre deux : plusieurs boîtiers
      // n'en font plus ensemble (plus sobre), et la scène reste au repos la plupart du temps
      const wall = performance.now();
      if (!s.trick && now >= s.next && s.intro >= 1 && !hoverOn && !document.hidden) {
        if (trickOwner === null && wall >= trickCalmUntil) {
          const kind = nextTrick(s.last, Math.random());
          s.last = kind;
          s.trick = { kind, t0: now };
          trickOwner = j.key;
        } else s.next = now + 0.5 + Math.random() * 2;
      }
      if (s.trick) {
        const q = (now - s.trick.t0) / TRICK_TIME[s.trick.kind];
        if (q >= 1 || q < 0) {
          s.trick = null;
          s.next = now + 4 + Math.random() * 5;
          if (trickOwner === j.key) {
            trickOwner = null;
            trickCalmUntil = wall + 1500;
          }
        } else p = trickPose(s.trick.kind, q);
      }
    }

    // pleine cadence : figure, survol (ou son retour), arrivée, case qui bouge à l'écran
    const now = performance.now();
    if (s.trick || s.intro < 1 || Math.abs(s.hover - (hoverOn ? 1 : 0)) > 0.002 || Math.abs(cx - s.lastX) > 0.5 || Math.abs(cy - s.lastY) > 0.5) markBusy(now);
    s.lastX = cx;
    s.lastY = cy;

    const h = s.hover;
    const H = spec.height;
    const lift = (0.035 * float + p.dy + 0.03 * h) * H;
    const size = scale * p.s * (1 + 0.06 * h);
    o.position.set(wx, wy, 0);
    o.rotation.set(facePitch, faceYaw, 0);
    o.scale.setScalar(size);
    // le dandinement pivote sur le coin bas, le saut s'écrase sur sa base
    b.position.set(p.dx * spec.width - Math.sin(p.rz) * H * 0.5, lift + (p.sy - 1) * H * 0.5 - (1 - Math.cos(p.rz)) * H * 0.5, 0);
    b.rotation.set(0.02 * life + 0.03 * sway * life - 0.06 * h + p.rx, (REST_YAW * life + 0.12 * sway) * (1 - 0.7 * h) + p.ry, p.rz);
    b.scale.set(p.sx, p.sy, 1);
    // ombre : elle se resserre et pâlit quand le boîtier monte
    const up = Math.max(0, lift / H);
    sh.position.set(0, -H * 0.5 - H * 0.05, 0);
    sh.scale.set(spec.width * 1.25 * (1 - up * 1.2), spec.width * 0.3, 1);
    (sh.material as MeshBasicMaterial).opacity = (dark ? 0.9 : 0.75) * Math.max(0.35, 1 - up * 2.2);

    // pose publiée (fenêtre entière) : point de départ du vol vers la fiche
    j.pose = { cx: cx + (b.position.x * size) / k, cy: cy - (b.position.y * size) / k, h: (H * size) / k, yaw: faceYaw + b.rotation.y, pitch: facePitch + b.rotation.x };

    // vol aller en cours : c'est la couche de vol qui porte le boîtier
    if (flightPending(j.game.id) && !returnFlightPending(j.game.id)) {
      markBusy(now);
      o.visible = false;
      return;
    }
    // retour de la fiche : le boîtier part de la visionneuse et revient se poser ici
    if (s.comeBack) {
      s.comeBack = false;
      const from = reduced ? null : takeViewerPose(j.game.id);
      if (from) startFlight(j.game, spec, from, true);
    }
    if (returnFlightPending(j.game.id)) {
      markBusy(now);
      setFlightTarget(j.pose);
      setViewerReady();
      o.visible = false;
      return;
    }

    const onCanvas = r.bottom > c.top - r.height && r.top < c.bottom + r.height && r.right > c.left && r.left < c.right;
    o.visible = onCanvas;
    if (onCanvas) showCanvas(gl.domElement, !s.shown);
    if (!s.shown && onCanvas) {
      s.shown = true;
      // l'image de la case s'efface une image plus tard, quand le boîtier est dessiné dessous
      requestAnimationFrame(() => j.setLive(true));
    }
  });

  return (
    <group ref={outer} visible={false}>
      <group ref={body}>
        <CaseModel spec={spec} textures={textures} lite />
      </group>
      <mesh ref={shadow} renderOrder={-1}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={shadowMap()} transparent depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}
