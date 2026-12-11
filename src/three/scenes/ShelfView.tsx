import { compat } from "@/theme/cssCompat";
import { useCssVar } from "@/theme/useCssVar";
import { SPRING, TWEEN } from "@/motion/tokens";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { FrameCap } from "../FrameCap";
import { wakeScenes } from "../activity";
import { frameDrawn } from "../frameProbe";
import { useInterfaceSleep } from "@/services/performance";
import { useGraphics } from "@/services/budget";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ContactShadows, Environment, Lightformer } from "@react-three/drei";
import { AnimatePresence, motion } from "motion/react";
import { Object3D, Vector3, type Camera, type Group, type PerspectiveCamera, type SpotLight, type WebGLRenderer } from "three";
import type { Game, Platform } from "@/domain/types";
import { requirePlatform } from "@/domain/platforms";
import { CaseModel } from "../cases/CaseModel";
import { caseFor, type CaseSpec } from "../cases/caseSpecs";
import { pruneCaseTextures, useCaseTextures } from "../useCaseTextures";
import { onMemoryTrim } from "@/services/androidDevice";
import { createGlareMaterial } from "./flowGlare";
import { tuneRenderer } from "../rendererTuning";
import { sound } from "@/services/sound";
import { scenesHeld, useScenePause } from "@/services/scenePause";
import { markShelfHandoff, returnFlightPending, setFlightTarget, setViewerReady, startFlight, takeViewerPose, type ScreenPose } from "../handoff";
import { focusAmbientGame, useScreenActive } from "@/app/shellState";
import { input } from "@/input/InputController";
import { openOptions } from "@/input/options";
import { favoriteOption } from "@/components/game/gameOptions";
import { useLauncher } from "@/services/launcher";
import { usePlayState } from "@/components/library/PlayControls";
import { Icon, type IconName } from "@/components/ui/Icon";
import { relativeDay } from "@/domain/text";
import { getArtCanvas } from "@/art/covers";
import { loadAssets } from "@/art/assets";
import { metadataApi } from "@/services/metadata";
import { isTauri } from "@/services/native";
import { isInstalled } from "@/services/pc";
import { drawPath, pickDraw } from "@/domain/draw";
import { DRAW_EVENT, drawPending, takeDraw } from "@/app/draw";
import { MediaModal } from "@/components/library/MediaModal";
import { usePlatformArt } from "@/services/platformArt";
import { PERSPECTIVE, flowFov, flowWindow, rowPoses, rowReach, rowReference, type Pose } from "@/domain/flowWindow";

/** Android : un boîtier de plus tous les tant de pixels glissés. */
const SWIPE_STEP = 64;
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { shelfMove, shelfRows } from "./shelfKeys";

/*
 * Étagère 3D « coverflow » : une seule rangée par console. Le jeu choisi
 * avance au centre, légèrement tourné pour montrer sa tranche ; les autres
 * s'empilent de chaque côté, tournés à 60° vers le centre. Chaque boîtier
 * glisse vers sa place avec une courbe d'accélération douce (pas de ressort
 * qui rebondit), comme un vrai carrousel de console de salon.
 */

/** Durée de la sortie du boîtier avant d'afficher la fiche. */
const PULL_MS = 430;
/** Place sur l'écran du centre de la rangée (fraction de la hauteur). */
const TRACK_Y = 0.34;
/** Hauteur d'un boîtier rangé, en fraction de la hauteur de la vue. */
const CASE_SHARE = 0.46;
/**
 * Vitrine de l'accueil : sans titre ni actions dessous, la rangée se pose au milieu de la case
 * (les voisins restent sous le titre « Ma collection », le reflet tient dessous) et les boîtiers y
 * sont plus grands.
 */
const AMBIENT_TRACK_Y = 0.5;
const AMBIENT_SHARE = 0.66;
/**
 * Vitrine : fondu des boîtiers vers les bords gauche et droit (17 % de chaque côté). `reach` : la
 * rangée s'arrête avant le bord (case très large) ; le fondu se pose alors sur sa fin.
 */
const sideFade = (reach = 1) => {
  const a = Math.round(50 * (1 - reach) * 10) / 10;
  const b = Math.round((a + 17 * reach) * 10) / 10;
  return `linear-gradient(90deg, transparent ${a}%, #000 ${b}%, #000 ${100 - b}%, transparent ${100 - a}%)`;
};
/** Durée du tour que fait le boîtier tiré au hasard. */
const CHEER_MS = 820;
/** Figures de la vitrine de l'accueil, jouées par le boîtier du milieu. */
export type Trick =
  | "hop" | "frontflip" | "backflip" | "halfflip" | "flipflop" | "wiggle" | "spin" | "cartwheel" | "nod" | "peek"
  | "pop" | "heartbeat" | "drop" | "moonwalk" | "dizzy" | "shake"
  // figures de groupe : toute la rangée, en vague depuis la gauche
  | "wave" | "domino";
const TRICK_MS: Record<Trick, number> = {
  hop: 760, frontflip: 900, backflip: 950, halfflip: 1500, flipflop: 1400, wiggle: 700, spin: 950, cartwheel: 1000,
  nod: 900, peek: 1600, pop: 650, heartbeat: 900, drop: 900, moonwalk: 1300, dizzy: 1300, shake: 800, wave: 700, domino: 900,
};
/** Figures jouées par toute la rangée, chaque boîtier avec ce décalage (ms) par place. */
const GROUP_TRICKS: ReadonlySet<Trick> = new Set(["wave", "domino"]);
const GROUP_STEP_MS = 85;
/** Toutes les figures, pour le tirage de la vitrine. */
export const TRICKS = Object.keys(TRICK_MS) as Trick[];
/** Délai avant de charger le décor d'une sélection stabilisée. */
const DECOR_SETTLE_MS = 300;
const DEG = Math.PI / 180;

interface Shelf {
  id: string;
  platform: Platform;
  games: Game[];
  specs: CaseSpec[];
}

/**
 * Une rangée par console (la plus fournie d'abord). Pendant une recherche :
 * une seule rangée avec tous les résultats, toutes consoles confondues.
 */
function buildShelves(games: Game[], mixed = false): Shelf[] {
  if (mixed && games.length > 0) {
    const specs = games.map((g) => caseFor(g.platformId));
    return [{ id: "search", platform: requirePlatform(games[0].platformId), games, specs }];
  }
  const map = new Map<string, Game[]>();
  for (const g of games) {
    const list = map.get(g.platformId);
    if (list) list.push(g);
    else map.set(g.platformId, [g]);
  }
  return [...map.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([id, list]) => ({ id, platform: requirePlatform(id), games: list, specs: list.map((g) => caseFor(g.platformId)) }));
}

// ——— Courbes ———

/** Courbe de Bézier cubique (comme `cubic-bezier()` en CSS). */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const e = sx(t) - x;
      const s = dx(t);
      if (Math.abs(e) < 1e-5 || Math.abs(s) < 1e-6) break;
      t -= e / s;
    }
    return sy(Math.min(1, Math.max(0, t)));
  };
}
/** Glissement d'une place à l'autre : départ franc, arrivée très douce. */
const SLIDE = bezier(0.22, 0.9, 0.25, 1);
/** Retournement du boîtier. */
const TURN = bezier(0.3, 0.95, 0.25, 1);

/**
 * Transition d'une pose vers une autre : quand la cible change en cours de
 * route, on repart de la pose actuelle (aucun saut), comme une transition CSS.
 */
class PoseTween {
  from: Pose;
  to: Pose;
  now: Pose;
  t0 = 0;
  dur = 0.55;
  constructor(p: Pose) {
    this.from = { ...p };
    this.to = { ...p };
    this.now = { ...p };
  }
  aim(p: Pose, time: number, dur: number, delay = 0) {
    const t = this.to;
    if (Math.abs(t.x - p.x) + Math.abs(t.y - p.y) + Math.abs(t.z - p.z) + Math.abs(t.ry - p.ry) < 1e-5) return;
    this.from = { ...this.now };
    this.to = { ...p };
    this.t0 = time + delay;
    this.dur = dur;
  }
  step(time: number, ease: (x: number) => number): Pose {
    const k = ease((time - this.t0) / this.dur);
    const f = this.from;
    const t = this.to;
    const n = this.now;
    n.x = f.x + (t.x - f.x) * k;
    n.y = f.y + (t.y - f.y) * k;
    n.z = f.z + (t.z - f.z) * k;
    n.ry = f.ry + (t.ry - f.ry) * k;
    return n;
  }
  jump(p: Pose) {
    this.from = { ...p };
    this.to = { ...p };
    this.now = { ...p };
  }
}

/** Place d'un boîtier à l'écran : centre et hauteur projetés par la caméra. */
function screenPose(grp: Object3D, spec: CaseSpec, camera: Camera, canvas: HTMLCanvasElement, yaw: number, pitch: number): ScreenPose {
  const rect = canvas.getBoundingClientRect();
  const toScreen = (v: Vector3) => {
    const p = v.project(camera);
    return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
  };
  const top = toScreen(grp.localToWorld(new Vector3(0, spec.height / 2, 0)));
  const bottom = toScreen(grp.localToWorld(new Vector3(0, -spec.height / 2, 0)));
  const centre = toScreen(grp.localToWorld(new Vector3(0, 0, 0)));
  return { cx: centre.x, cy: centre.y, h: Math.abs(bottom.y - top.y), yaw, pitch };
}

const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));

// ——— Un boîtier de la rangée ———

function FlowCase({
  game,
  offset,
  pose,
  spec,
  bw,
  reduced,
  flipped,
  spin,
  bump,
  cheer,
  trick,
  leaving,
  flown,
  returning,
  entering,
  onClick,
  register,
  vitrine = false,
}: {
  game: Game;
  offset: number;
  /** Place au repos dans la rangée (`rowPoses`). */
  pose: Pose;
  spec: CaseSpec;
  bw: number;
  reduced: boolean;
  flipped: boolean;
  /** Rotation libre du boîtier choisi (stick droit), en radians. */
  spin: { current: number };
  /** Butée en bout de rangée (sens, instant). */
  bump: { current: { dir: number; at: number } };
  /** Instant où le tirage au hasard s'est posé sur le boîtier choisi : il fait un tour sur lui-même. */
  cheer: { current: number };
  /** Figure de la vitrine (saut, salto, demi-tour, dandinement, toupie) et son instant de départ. */
  trick?: { current: { kind: Trick; at: number } };
  leaving: boolean;
  flown: boolean;
  returning: boolean;
  /** Arrivée de la rangée : les boîtiers se posent en vague. */
  entering: boolean;
  onClick: () => void;
  register: (id: string, g: Group | null) => void;
  /** Vitrine de l'accueil : boîtiers plus petits, textures moins fines. */
  vitrine?: boolean;
}) {
  const slot = useRef<Group>(null);
  const box = useRef<Group>(null);
  // vitrine de l'accueil (case réduite) : faces deux fois moins fines, quatre fois moins de mémoire
  const textures = useCaseTextures(game, spec, vitrine ? "vitrine" : "shelf");
  const [hover, setHover] = useState(false);
  const selected = offset === 0;

  const rest = pose;
  const pulledPose: Pose = { x: 0, y: 0.32, z: rest.z + 2.1, ry: 0 };
  const tween = useRef<PoseTween | null>(null);
  if (!tween.current) {
    const start = returning ? pulledPose : entering && !reduced ? { ...rest, z: rest.z - bw * 1.6, y: -0.12, ry: rest.ry + Math.sign(offset || 1) * 0.5 } : rest;
    tween.current = new PoseTween(start);
  }
  const turn = useRef<PoseTween>(new PoseTween({ x: 0, y: 0, z: 0, ry: 0 }));
  const sheenAt = useRef(-1);
  const wasSelected = useRef(false);
  const born = useRef(true);
  // rendu à la demande : chaque changement d'état du boîtier (pose, survol, texture arrivée) redessine
  useEffect(wakeScenes);

  const glare = useMemo(
    () => createGlareMaterial(spec.width + 0.004, spec.height + 0.004, spec.model === "keep" ? Math.max(spec.radius, 0.035) : 0.012),
    [spec],
  );
  useEffect(() => () => glare.dispose(), [glare]);

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 1 / 30);
    const s = slot.current;
    const b = box.current;
    if (!s || !b) return;
    const time = state.clock.elapsedTime;
    // vol retour : le boîtier est encore porté par la couche de vol ; on publie sa
    // place d'arrivée et on attend qu'il s'y pose
    if (returning && returnFlightPending(game.id)) {
      s.visible = false;
      s.position.set(pulledPose.x, pulledPose.y, pulledPose.z);
      s.rotation.y = pulledPose.ry;
      s.updateWorldMatrix(true, true);
      setFlightTarget(screenPose(b, spec, state.camera, state.gl.domElement, 0, 0.14));
      if (textures) setViewerReady();
      return;
    }
    if (!textures || (leaving && selected && flown && !reduced)) {
      s.visible = false;
      return;
    }
    s.visible = true;

    // cible : sortie vers vous, recul des autres, place au repos
    let target = rest;
    if (leaving) target = selected ? pulledPose : { ...rest, z: rest.z - 0.35 };
    else if (hover && !selected) target = { ...rest, z: rest.z + bw * 0.08 };
    const t = tween.current!;
    if (reduced) t.jump(target);
    else if (born.current && entering) t.aim(target, time, 0.75, Math.min(Math.abs(offset), 8) * 0.045);
    else t.aim(target, time, leaving ? 0.42 : 0.55);
    born.current = false;
    const p = t.step(time, SLIDE);
    s.position.set(p.x, p.y, p.z);
    s.rotation.y = p.ry;

    // retournement (et rotation libre au stick) du boîtier choisi, avec un léger
    // décollement à mi-parcours
    const spinTarget = selected && !leaving ? (flipped ? Math.PI : 0) + spin.current : 0;
    const tr = turn.current;
    if (reduced) tr.jump({ x: 0, y: 0, z: 0, ry: spinTarget });
    else tr.aim({ x: 0, y: 0, z: 0, ry: spinTarget }, time, Math.abs(spinTarget - tr.to.ry) > 1 ? 0.75 : 0.18);
    const q = tr.step(time, TURN);
    b.rotation.y = q.ry;
    const mid = Math.abs(tr.to.ry - tr.from.ry) > 1 ? Math.sin(Math.PI * Math.min(1, Math.max(0, (time - tr.t0) / tr.dur))) : 0;
    b.position.z = mid * 0.12;
    const kb = selected && !reduced ? (performance.now() - bump.current.at) / 240 : 1;
    b.position.x = kb >= 0 && kb < 1 ? bump.current.dir * Math.sin(Math.PI * kb) * bw * 0.045 : 0;
    // tirage au hasard : le boîtier tiré se soulève et fait un tour complet, puis se repose de face
    const kc = selected && !reduced && cheer.current >= 0 ? (performance.now() - cheer.current) / CHEER_MS : 1;
    b.rotation.x = 0;
    b.rotation.z = 0;
    if (kc >= 0 && kc < 1) {
      b.rotation.y += SLIDE(kc) * Math.PI * 2;
      b.position.y = Math.sin(Math.PI * kc) * spec.height * 0.07;
    } else b.position.y = 0;
    // figures de la vitrine (le boîtier du milieu, ou toute la rangée en vague)
    b.scale.setScalar(1);
    const tk = trick?.current;
    if (tk && tk.at >= 0 && !reduced && (selected || GROUP_TRICKS.has(tk.kind))) {
      // vague : part du boîtier visible le plus à gauche (environ quatre places avant le milieu)
      const delay = GROUP_TRICKS.has(tk.kind) ? Math.max(0, offset + 4) * GROUP_STEP_MS : 0;
      const kt = (performance.now() - tk.at - delay) / TRICK_MS[tk.kind];
      if (kt >= 0 && kt < 1) {
        const h = spec.height;
        const arc = Math.sin(Math.PI * kt);
        switch (tk.kind) {
          case "hop": {
            // deux bonds, le second plus petit
            const bounce = kt < 0.6 ? Math.sin(Math.PI * (kt / 0.6)) : Math.sin(Math.PI * ((kt - 0.6) / 0.4)) * 0.45;
            b.position.y = bounce * h * 0.16;
            break;
          }
          case "frontflip":
            b.position.y = arc * h * 0.32;
            b.rotation.x = SLIDE(kt) * Math.PI * 2;
            break;
          case "backflip":
            b.position.y = arc * h * 0.34;
            b.rotation.x = -SLIDE(kt) * Math.PI * 2;
            break;
          case "halfflip": {
            // demi-tour en l'air : montre son dos, s'y attarde, puis revient de face
            const go = Math.min(1, kt / 0.35), back = Math.max(0, (kt - 0.65) / 0.35);
            b.rotation.y += (SLIDE(go) - SLIDE(back)) * Math.PI;
            b.position.y = (kt < 0.35 ? Math.sin(Math.PI * go) : kt > 0.65 ? Math.sin(Math.PI * back) : 0) * h * 0.06;
            break;
          }
          case "flipflop": {
            // deux demi-tours d'affilée, comme une page qu'on tourne et qu'on retourne
            const k1 = Math.min(1, kt / 0.45), k2 = Math.max(0, (kt - 0.55) / 0.45);
            b.rotation.y += (SLIDE(k1) + SLIDE(k2)) * Math.PI;
            b.position.y = (kt < 0.45 ? Math.sin(Math.PI * k1) : kt > 0.55 ? Math.sin(Math.PI * k2) : 0) * h * 0.08;
            break;
          }
          case "wiggle":
            b.rotation.z = Math.sin(kt * Math.PI * 4) * 0.16 * (1 - kt);
            break;
          case "spin":
            // toupie : deux tours rapides sur place
            b.rotation.y += SLIDE(kt) * Math.PI * 4;
            b.position.y = arc * h * 0.06;
            break;
          case "cartwheel":
            // roue sur le côté
            b.rotation.z = -SLIDE(kt) * Math.PI * 2;
            b.position.y = arc * h * 0.22;
            break;
          case "nod":
            // salut : deux petites révérences vers l'avant
            b.rotation.x = Math.abs(Math.sin(kt * Math.PI * 2)) * 0.32;
            break;
          case "peek": {
            // se hisse, regarde à gauche puis à droite, et redescend
            const up = Math.min(1, kt / 0.2) * Math.min(1, (1 - kt) / 0.2);
            b.position.y = SLIDE(up) * h * 0.1;
            b.rotation.y += Math.sin(Math.max(0, kt - 0.15) / 0.7 * Math.PI * 2) * 0.55 * up;
            break;
          }
          case "pop":
            // gonfle d'un coup puis reprend sa taille, avec un petit rebond
            b.scale.setScalar(1 + Math.sin(Math.PI * kt) * 0.16 * (1 - kt * 0.4));
            break;
          case "heartbeat": {
            // deux battements, le second plus fort
            const beat = (c: number, w: number) => Math.max(0, 1 - Math.abs(kt - c) / w);
            b.scale.setScalar(1 + beat(0.25, 0.14) * 0.08 + beat(0.55, 0.16) * 0.13);
            break;
          }
          case "drop":
            // s'enfonce, puis rebondit plus haut que sa place
            b.position.y = (kt < 0.3 ? -Math.sin((kt / 0.3) * Math.PI / 2) * 0.09 : Math.sin(((kt - 0.3) / 0.7) * Math.PI) * 0.22 - (1 - Math.min(1, (kt - 0.3) / 0.15)) * 0.09) * h;
            break;
          case "moonwalk":
            // glisse en arrière et en avant, penché
            b.position.x += Math.sin(kt * Math.PI * 2) * bw * 0.14;
            b.rotation.z = Math.sin(kt * Math.PI * 2) * -0.12;
            break;
          case "dizzy":
            // tourne lentement en titubant
            b.rotation.y += SLIDE(kt) * Math.PI * 2;
            b.rotation.z = Math.sin(kt * Math.PI * 6) * 0.14 * arc;
            b.position.y = arc * h * 0.04;
            break;
          case "shake":
            // fait « non » de la tête
            b.rotation.y += Math.sin(kt * Math.PI * 6) * 0.35 * (1 - kt);
            break;
          case "wave":
            // la ola : chaque boîtier saute à son tour
            b.position.y = arc * h * 0.12;
            break;
          case "domino":
            // chaque boîtier se penche à son tour puis se redresse
            b.rotation.z = -arc * 0.22;
            b.position.x += arc * bw * 0.06;
            break;
        }
      }
    }

    // reflet qui suit l'angle, voile sur les boîtiers de côté, éclat à l'arrivée
    if (selected && !wasSelected.current) sheenAt.current = time + 0.5;
    wasSelected.current = selected;
    const u = glare.uniforms;
    u.uShift.value = -(p.ry + q.ry) / (110 * DEG) - p.x / (bw * 7);
    u.uGlare.value = damp(u.uGlare.value as number, selected ? 1 : 0.55, 8, dt);
    u.uDim.value = reduced ? (selected ? 0 : 0.34) : damp(u.uDim.value as number, selected ? 0 : 0.34, 7, dt);
    const sh = sheenAt.current >= 0 && !reduced ? (time - sheenAt.current) / 0.85 : -1;
    u.uSheen.value = sh >= 0 && sh <= 1 ? -1.1 + SLIDE(sh) * 2.4 : -9;
  });

  return (
    <group
      ref={slot}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHover(true);
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        setHover(false);
        document.body.style.cursor = "";
      }}
    >
      <group
        ref={(g) => {
          box.current = g;
          register(game.id, g);
        }}
      >
        {textures && <CaseModel spec={spec} textures={textures} lite reduced={reduced} />}
        {textures && (
          <>
            <mesh position={[0, 0, spec.depth / 2 + 0.004]} material={glare} renderOrder={2}>
              <planeGeometry args={[spec.width + 0.004, spec.height + 0.004]} />
            </mesh>
            <mesh position={[0, 0, -spec.depth / 2 - 0.004]} rotation-y={Math.PI} material={glare} renderOrder={2}>
              <planeGeometry args={[spec.width + 0.004, spec.height + 0.004]} />
            </mesh>
          </>
        )}
      </group>
    </group>
  );
}

// ——— Scène ———

/**
 * Caméra du carrousel : à la hauteur de la rangée, distance fixe en largeurs
 * de boîtier ; le champ s'ajuste pour qu'un boîtier rangé occupe toujours la
 * même part de la hauteur, et le centre de la rangée est placé à 42 % du haut.
 */
function FlowCamera({ spec, reduced, trackY = TRACK_Y, share = CASE_SHARE }: { spec: CaseSpec; reduced: boolean; trackY?: number; share?: number }) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  const pointer = useThree((s) => s.pointer);
  const dist = PERSPECTIVE * spec.width;
  useLayoutEffect(() => {
    camera.fov = flowFov(spec.height, dist, share);
    camera.setViewOffset(size.width, size.height, 0, (0.5 - trackY) * size.height, size.width, size.height);
    camera.updateProjectionMatrix();
  }, [camera, size.width, size.height, spec.height, dist, trackY, share]);
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 1 / 30);
    // parallaxe très légère avec le pointeur
    camera.position.x = damp(camera.position.x, reduced ? 0 : pointer.x * 0.12 * spec.width, 2.2, dt);
    camera.position.y = damp(camera.position.y, reduced ? 0 : pointer.y * 0.05 * spec.height, 2.2, dt);
    camera.position.z = reduced ? dist : damp(camera.position.z, dist, 6, dt);
    camera.lookAt(0, 0, 0);
  });
  return null;
}

/** Éclairage de salon sombre : un projecteur sur le jeu choisi, des reflets nets sur le plastique. */
function FlowLights({ tint, on, spec }: { tint: string; on: boolean; spec: CaseSpec }) {
  const spot = useRef<SpotLight>(null);
  const target = useMemo(() => new Object3D(), []);
  useLayoutEffect(() => {
    target.position.set(0, 0, spec.width * 1.05);
  }, [target, spec.width]);
  useFrame((_, dt) => {
    if (spot.current) spot.current.intensity = damp(spot.current.intensity, on ? 2.2 : 0.6, 5, Math.min(dt, 1 / 30));
  });
  return (
    <>
      <ambientLight intensity={0.42} />
      <directionalLight position={[2.5, 3.5, 6]} intensity={0.95} color="#fff6ec" />
      <directionalLight position={[-5, 1, 2]} intensity={0.35} color="#dfe8ff" />
      <directionalLight position={[0, 2, -5]} intensity={0.8} color={tint} />
      <primitive object={target} />
      <spotLight ref={spot} position={[0.6, 4.5, 6.5]} angle={0.3} penumbra={0.9} decay={0} distance={0} intensity={0} color="#fff3e2" target={target} />
      <Environment resolution={128} frames={1}>
        <Lightformer form="rect" intensity={2.4} position={[0, 4, 4]} scale={[8, 1.2, 1]} color="#ffffff" />
        <Lightformer form="rect" intensity={0.9} position={[-6, 0.5, 2]} rotation-y={Math.PI / 2} scale={[6, 3, 1]} color="#cfdcff" />
        <Lightformer form="rect" intensity={0.8} position={[6, 0.5, 2]} rotation-y={-Math.PI / 2} scale={[6, 3, 1]} color="#ffe2d2" />
        <Lightformer form="ring" intensity={1.4} position={[0, 1, -5]} scale={3} color={tint} />
        <mesh scale={30}>
          <sphereGeometry />
          <meshBasicMaterial color="#0d0f17" side={1} />
        </mesh>
      </Environment>
    </>
  );
}

/** Garde la caméra et le rendu (pour projeter un boîtier à l'écran). */
function CaptureThree({ target }: { target: { current: { camera: Camera; gl: WebGLRenderer } | null } }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  // diagnostic de l'appareil : images réellement dessinées (rien sans relevé en cours)
  useFrame(frameDrawn);
  useEffect(() => {
    target.current = { camera, gl };
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__iboxShelf = { camera, gl, scene };
  }, [camera, gl, scene, target]);
  return null;
}

// ——— Fond : la jaquette du jeu choisi, très floue, qui se fond d'un jeu à l'autre ———

const backdropCache = new Map<string, Promise<{ url: string; wide: boolean }>>();
function backdropOf(game: Game): Promise<{ url: string; wide: boolean }> {
  // l'image « Fond » choisie (SteamGridDB, import…) passe avant la jaquette floutée
  const hero = (game.media ?? []).find((m) => m.kind === "hero" && m.slot === 0);
  const key = `${game.id}|${hero?.addedAt ?? ""}`;
  let p = backdropCache.get(key);
  if (!p) {
    const blurred = () => getArtCanvas(game, "front").then((src) => {
      // réduite à quelques pixels : le flou est gratuit et l'image ne pèse rien
      const c = document.createElement("canvas");
      c.width = 36;
      c.height = 48;
      const ctx = c.getContext("2d")!;
      ctx.filter = "saturate(1.25)";
      ctx.drawImage(src, 0, 0, c.width, c.height);
      return { url: c.toDataURL("image/png"), wide: false };
    });
    p =
      hero && game.dbId !== undefined && isTauri()
        ? metadataApi
            .read(game.dbId, "hero")
            .then((bytes) => ({ url: URL.createObjectURL(new Blob([bytes])), wide: true }))
            .catch(blurred)
        : blurred();
    backdropCache.set(key, p);
    if (backdropCache.size > 80) backdropCache.delete(backdropCache.keys().next().value!);
  }
  return p;
}

/**
 * Calque coloré qui passe d'une couleur à l'autre en fondu enchaîné : la nouvelle couleur se pose
 * par-dessus, l'ancienne s'efface ensuite. Seule l'opacité s'anime (composition, sans repeindre).
 */
function ColorFade({ color, reduced, paint, className = "" }: { color: string; reduced: boolean; paint: (color: string) => React.CSSProperties; className?: string }) {
  return (
    <AnimatePresence initial={false}>
      <motion.div
        key={color}
        className={`absolute inset-0 ${className}`}
        style={paint(color)}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: reduced ? 0 : 0.5, delay: reduced ? 0 : 0.35, ease: "easeIn" } }}
        transition={{ duration: reduced ? 0 : 0.6, ease: "easeOut" }}
      />
    </AnimatePresence>
  );
}

function Backdrop({ game, tint, trackY = TRACK_Y, base = "#07070c", veil = "5 6 12", vignette = "rgba(0,0,0,.55)" }: {
  game: Game;
  tint: string;
  trackY?: number;
  /** vitrine : couleurs du thème (fond sous les illustrations, voile en « r g b », vignette) */
  base?: string;
  veil?: string;
  vignette?: string;
}) {
  const [layer, setLayer] = useState<{ key: string; url: string; wide: boolean }>();
  useEffect(() => {
    let live = true;
    // on attend que la rangée se pose avant de changer de fond (défilement rapide)
    const t = window.setTimeout(() => {
      void backdropOf(game).then(({ url, wide }) => {
        if (live) setLayer({ key: game.id, url, wide });
      });
    }, DECOR_SETTLE_MS);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [game]);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" style={{ background: compat(`color-mix(in oklab, ${tint} 18%, ${base})`), transition: "background .6s" }}>
      {/* fondu enchaîné : la nouvelle illustration se pose par-dessus l'ancienne, qui ne s'efface
          qu'ensuite (« sortie puis entrée » faisait plonger le fond dans le noir à chaque jeu) */}
      <AnimatePresence initial={false}>
        {layer && (
          <motion.div
            key={layer.key}
            className="ibox-shelf-soft absolute -inset-[15%]"
            initial={{ opacity: 0 }}
            animate={{ opacity: layer.wide ? 0.9 : 0.7 }}
            exit={{ opacity: 0, transition: { duration: 0.45, delay: 0.4, ease: "easeIn" } }}
            transition={{ duration: 0.6, ease: "easeOut" }}
            style={{ backgroundImage: `url(${layer.url})`, backgroundSize: "cover", backgroundPosition: "center", filter: layer.wide ? "blur(3px) saturate(1.1)" : "blur(28px)" }}
          />
        )}
      </AnimatePresence>
      {/* voile teinté et vignette : les boîtiers et le texte restent lisibles */}
      <div className="absolute inset-0" style={{ background: `linear-gradient(to bottom, rgb(${veil} / .7), rgb(${veil} / .52) 30%, rgb(${veil} / .62) 62%, rgb(${veil} / .88))` }} />
      <div
        className="absolute inset-0"
        style={{ background: `radial-gradient(ellipse 80% 70% at 50% ${trackY * 100}%, transparent 35%, ${vignette} 100%)` }}
      />
    </div>
  );
}

// ——— Étagère ———

/**
 * Étagère 3D : une rangée par console (onglets en haut, ↑ ↓ ou molette avec
 * Maj), ← → pour parcourir, Entrée pour ouvrir, F pour retourner le boîtier,
 * X pour jouer, stick droit pour le faire tourner.
 */
export function ShelfView({
  games,
  returnGameId,
  reduced,
  onOpen,
  mixed = false,
  ambient = false,
  paused = false,
  idle = false,
  steer,
  bare = false,
  onExitDown,
}: {
  games: Game[];
  /**
   * Vitrine (case « Ma collection » de l'accueil) : ni clavier, ni onglets, ni titre ; la rangée
   * vit seule, avec de temps en temps une petite scène tirée au hasard.
   */
  ambient?: boolean;
  /**
   * Vitrine hors de vue (case sortie de l'écran, accueil en personnalisation) : ni figure ni
   * cadence d'images ; une image n'est redessinée que si la case change de taille ou qu'une
   * jaquette arrive (rendu « à la demande », sinon le canevas redimensionné resterait vide). Le
   * contexte WebGL est gardé pour repartir sans attente.
   */
  paused?: boolean;
  /** Étagère montrée mais sans la croix (deux écrans, §43.20) : dessinée au rythme de la vitrine. */
  idle?: boolean;
  /**
   * Vitrine pilotable (case « Ma collection » de l'accueil, §43.21) : son allure, mais la croix, le
   * doigt et la souris s'y promènent ; elle cesse de défiler seule tant qu'on la tient.
   */
  steer?: { label: string };
  /**
   * Deux écrans (docs/ANDROID.md §43) : les boîtiers et le nom du jeu, rien d'autre (ni fond, ni halo,
   * ni onglets, ni ligne d'informations, ni boutons). Le fond de la page passe dessous, le même que
   * sur l'écran du bas ; A ouvre la fiche, X lance toujours.
   */
  bare?: boolean;
  /** Bas sur la dernière rangée (étagère sans boutons) : la main revient ailleurs (écran du bas). */
  onExitDown?: () => void;
  /** Résultats d'une recherche : toutes les consoles sur une même rangée. */
  mixed?: boolean;
  returnGameId?: string;
  reduced: boolean;
  dark?: boolean;
  onOpen: (game: Game) => void;
}) {
  // session Remote Play d'invité : la scène s'arrête pour laisser le fil principal au décodage
  // et pendant la veille de l'interface (fenêtre masquée, jeu en cours au premier plan)
  const asleep = useInterfaceSleep((s) => s.asleep);
  const scenePaused = useScenePause(scenesHeld) || asleep;
  // profil graphique : définition et rythme d'images (Steam Deck, économie d'énergie)
  const budget = useGraphics();
  // vitrine : couleurs du thème (nuit cacao d'iBox par défaut), relues quand le thème change
  const vitrineBase = useCssVar("--vitrine-base", "#07070c");
  const vitrineFog = useCssVar("--vitrine-fog", "#090a12");
  const vitrineFloor = useCssVar("--vitrine-floor", "rgba(0,0,0,.45)");
  const vitrineVeil = useCssVar("--vitrine-veil", "5 6 12");
  const vitrineVignette = useCssVar("--vitrine-vignette", "rgba(0,0,0,.55)");
  // vitrine : dessinée seulement quand elle bouge (un pas toutes les 3 s environ), même au palier
  // fort où l'étagère principale dessine en continu
  // vitrine tenue (croix ou doigt dessus) : dessinée en continu, comme l'étagère
  const [held, setHeld] = useState(false);
  // case de l'accueil et étagère du haut de la Thor : Haut et Bas quittent, LT et RT changent de rangée
  const rows = shelfRows({ steer: !!steer, bare });
  const graphics = ((ambient && !held) || idle) && !budget.idle ? { ...budget, idle: true } : budget;
  // paliers modestes et consoles à 3 ou 4 Go : moins de boîtiers gardés hors de l'écran que le
  // plafond de `useCaseTextures` ; Android qui manque de mémoire (jeu lancé) : tout l'inutilisé part
  const keep = graphics.keep;
  useEffect(() => onMemoryTrim((level) => pruneCaseTextures(level >= 20 ? 0 : Math.min(keep, 4))), [keep]);
  const shelves = useMemo(() => buildShelves(games, mixed), [games, mixed]);
  // gardée en vie sous la fiche d'un jeu ouverte depuis elle : en pause, sans raccourcis
  const active = useScreenActive();
  const findReturn = (id: string | undefined) => {
    for (let r = 0; r < shelves.length; r++) {
      const i = shelves[r].games.findIndex((g) => g.id === id);
      if (i >= 0) return { row: r, index: i };
    }
    return null;
  };
  const [returnAt, setReturnAt] = useState(() => findReturn(returnGameId));
  /** Chaque retour d'une fiche (étagère gardée en vie) repose la rangée comme un montage. */
  const [visit, setVisit] = useState(0);
  const [shelfIndex, setShelfIndex] = useState(returnAt?.row ?? 0);
  const [picks, setPicks] = useState<Record<string, number>>(() => {
    if (returnAt) return { [shelves[returnAt.row].id]: returnAt.index };
    // vitrine : part d'un des premiers jeux de la rangée (leurs jaquettes arrivent tout de suite),
    // assez loin du bord pour avoir des boîtiers des deux côtés
    const first = shelves[0];
    if (ambient && first && first.games.length > 7) {
      const hi = Math.min(first.games.length - 4, 18);
      return { [first.id]: 4 + Math.floor(Math.random() * Math.max(1, hi - 4)) };
    }
    return {};
  });
  const [leaving, setLeaving] = useState(false);
  const [flown, setFlown] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [swap, setSwap] = useState<"out" | "in" | null>(null);
  const [banner, setBanner] = useState<{ key: number; platform: Platform } | null>(null);
  const [glow, setGlow] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // une rangée qui arrive (premier affichage, changement de console) se pose en vague
  const [entering, setEntering] = useState(!returnAt);
  const spin = useRef(0);
  const bump = useRef({ dir: 0, at: -1 });
  // tirage au hasard en cours : la rangée défile seule jusqu'au jeu tiré
  const [drawing, setDrawing] = useState(false);
  const cheer = useRef(-1);
  const trick = useRef<{ kind: Trick; at: number }>({ kind: "hop", at: -1 });
  const groups = useRef(new Map<string, Group>());
  const three = useRef<{ camera: Camera; gl: WebGLRenderer } | null>(null);
  const register = (id: string, g: Group | null) => {
    if (g) groups.current.set(id, g);
    else groups.current.delete(id);
  };
  const lastWheel = useRef(0);
  /** Doigt posé sur l'étagère (écran tactile des consoles portables). */
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const later = (fn: () => void, ms: number) => timers.current.push(window.setTimeout(fn, ms));
  // rendu à la demande : tout changement d'état de l'étagère la fait redessiner
  useEffect(wakeScenes);

  const shelf = shelves[Math.min(shelfIndex, shelves.length - 1)];
  const trackY = ambient ? AMBIENT_TRACK_Y : TRACK_Y;
  const pickOf = (s: Shelf) => Math.min(picks[s.id] ?? 0, s.games.length - 1);
  const index = shelf ? pickOf(shelf) : 0;
  const sel = shelf?.games[index];
  // au-delà du plafond du palier, les boîtiers les plus anciens hors de l'écran libèrent leurs textures
  // (ceux dont la peinture finit après leur démontage ne comptent qu'une fois prêts : relu à chaque pas)
  useEffect(() => {
    pruneCaseTextures(keep);
  }, [sel, keep]);
  const playState = usePlayState(sel ?? games[0]);
  const first = shelf?.specs[0] ?? caseFor("gamecube");
  // Mixed shelves must fit every case independently of insertion order.
  // rangée mêlée : espacée sur la taille la plus courante, cadrée sur la plus haute (même résultat
  // quel que soit l'ordre des jeux)
  const ref = mixed && shelf ? rowReference(shelf.specs) : first;

  useEffect(() => {
    if (shelfIndex > shelves.length - 1) setShelfIndex(Math.max(0, shelves.length - 1));
  }, [shelves.length, shelfIndex]);

  // format de la vue (largeur / hauteur) : sur un écran large (21:9, 32:9), le champ vertical fixe
  // voit plus loin sur les côtés, et la rangée monte assez de boîtiers pour aller jusqu'aux bords
  const view = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState(16 / 9);
  useLayoutEffect(() => {
    const el = view.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) setAspect(Math.round((el.clientWidth / el.clientHeight) * 20) / 20);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!shelf]);
  const frame = { aspect, bw: ref.width, bh: ref.height, bd: ref.depth, share: ambient ? AMBIENT_SHARE : CASE_SHARE, tight: ambient };
  const span = flowWindow(frame);
  const fade = ambient ? sideFade(rowReach(frame, span)) : "";
  // écart de chaque jeu à la sélection ; la vitrine défile en boucle (après le dernier jeu revient
  // le premier) : sa rangée boucle aussi, sinon elle se vidait d'un côté en fin de liste
  const count = shelf?.games.length ?? 0;
  const loop = ambient && count > 2 * span + 1;
  const offsets = useMemo(
    () => Array.from({ length: count }, (_, i) => {
      let d = i - index;
      if (loop) d = ((d % count) + count + Math.floor(count / 2)) % count - Math.floor(count / 2);
      return Math.abs(d) > span ? null : d;
    }),
    [count, index, loop, span],
  );
  const poses = useMemo(() => (shelf ? rowPoses(shelf.specs, offsets, ref.width, ref.depth, ambient) : []), [shelf, offsets, ref.width, ref.depth, ambient]);

  useEffect(() => {
    if (!entering) return;
    const t = window.setTimeout(() => setEntering(false), 1200);
    return () => window.clearTimeout(t);
  }, [entering, shelfIndex]);

  // Retour de la fiche : le boîtier quitte la visionneuse et revient se ranger
  const comeBack = (at: { row: number; index: number } | null) => {
    if (reduced || !at) return;
    const s = shelves[at.row];
    const g = s?.games[at.index];
    if (!g) return;
    const from = takeViewerPose(g.id);
    if (from) startFlight(g, s.specs[at.index], from, true);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => comeBack(returnAt), []);
  // Retour vers l'étagère gardée en vie : rien à reconstruire (scène, textures, shaders),
  // seulement l'état de départ remis et la rangée reposée sur le jeu quitté
  const wasActive = useRef(active);
  useLayoutEffect(() => {
    if (active === wasActive.current) return;
    wasActive.current = active;
    if (!active) return;
    const at = findReturn(returnGameId);
    setReturnAt(at);
    setLeaving(false);
    setFlown(false);
    setFlipped(false);
    setSwap(null);
    setEntering(false);
    if (at) {
      setShelfIndex(at.row);
      setPicks((p) => ({ ...p, [shelves[at.row].id]: at.index }));
    }
    comeBack(at);
    setVisit((v) => v + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    if (!sel || !active) return;
    setFlipped(false);
    spin.current = 0;
    // halo aux couleurs de la vraie jaquette
    let live = true;
    const timer = window.setTimeout(() => {
      if (!ambient) focusAmbientGame(sel);
      void loadAssets(sel).then((a) => live && setGlow(a.hasCover ? a.palette[1] : null));
    }, DECOR_SETTLE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [sel, active]);

  // stick droit : fait tourner le boîtier choisi ; relâché, il revient de face
  useEffect(() => {
    if (!active) return;
    const onAnalog = (e: Event) => {
      const { x } = (e as CustomEvent<{ x: number; y: number }>).detail;
      spin.current = Math.abs(x) < 0.12 ? 0 : x * 1.25;
      e.preventDefault();
    };
    window.addEventListener("ibox:analog", onAnalog);
    return () => window.removeEventListener("ibox:analog", onAnalog);
  }, [active]);

  const open = (g: Game) => {
    if (leaving || swap || drawing) return;
    if (reduced) {
      sound.play("select");
      onOpen(g);
      return;
    }
    sound.play("pull");
    markShelfHandoff(g.id);
    const grp = groups.current.get(g.id);
    const view = three.current;
    const spec = shelf.specs[shelf.games.indexOf(g)];
    if (grp && view && spec && !flipped) {
      const yaw = (grp.parent?.rotation.y ?? 0) + grp.rotation.y;
      startFlight(g, spec, screenPose(grp, spec, view.camera, view.gl.domElement, yaw, 0.04));
      setFlown(true);
      setLeaving(true);
      later(() => onOpen(g), 60);
      return;
    }
    setLeaving(true);
    later(() => onOpen(g), PULL_MS);
  };

  const select = (i: number) => {
    if (leaving || swap || drawing || !shelf) return;
    const n = shelf.games.length;
    // vitrine pilotée : sa rangée boucle, la croix aussi
    const next = steer && loop ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i));
    if (next === index) {
      // bout de la rangée : le boîtier choisi butte sur place
      bump.current = { dir: i < index ? -1 : 1, at: performance.now() };
      wakeScenes();
      return;
    }
    if (!ambient || steer) sound.play("move");
    setPicks((p) => ({ ...p, [shelf.id]: next }));
  };

  const changeShelf = (r: number, force = false) => {
    if (leaving || swap || (drawing && !force)) return false;
    const next = Math.max(0, Math.min(shelves.length - 1, r));
    if (next === shelfIndex) return false;
    sound.play("tab");
    if (reduced) {
      setShelfIndex(next);
      return true;
    }
    // la rangée s'efface, la nouvelle console s'annonce, puis ses boîtiers arrivent
    setSwap("out");
    setBanner({ key: Date.now(), platform: shelves[next].platform });
    later(() => {
      setShelfIndex(next);
      setEntering(true);
      setSwap("in");
    }, 260);
    later(() => setSwap(null), 560);
    later(() => setBanner(null), 1500);
    return true;
  };

  /**
   * Écran tactile (Android, consoles portables PC) : l'étagère se parcourt au doigt. Glisser de côté
   * fait défiler la rangée (un boîtier tous les SWIPE_STEP pixels, quelques-uns de plus si l'on lance
   * vite) ; glisser en hauteur change de console. Un glissé n'ouvre jamais le boîtier sous le doigt.
   * Souris, clavier et manette : inchangés.
   */
  const swipe = useRef<{ id: number; x: number; y: number; t: number; start: number; last: number; moved: boolean } | null>(null);
  const swiped = useRef(false);
  const onSwipeDown = (e: ReactPointerEvent) => {
    if (e.pointerType !== "touch") return;
    swiped.current = false;
    swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), start: index, last: index, moved: false };
  };
  const onSwipeMove = (e: ReactPointerEvent) => {
    const s = swipe.current;
    if (!s || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (!s.moved && Math.hypot(dx, dy) > 10) s.moved = swiped.current = true;
    if (!s.moved || Math.abs(dy) > Math.abs(dx)) return;
    const target = s.start - Math.round(dx / SWIPE_STEP);
    if (target !== s.last) {
      s.last = target;
      select(target);
    }
  };
  const onSwipeUp = (e: ReactPointerEvent) => {
    const s = swipe.current;
    if (!s || e.pointerId !== s.id) return;
    swipe.current = null;
    if (!s.moved || e.type === "pointercancel") return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (Math.abs(dy) > 56 && Math.abs(dy) > Math.abs(dx) * 1.3) {
      if (shelves.length > 1) changeShelf(shelfIndex + (dy < 0 ? 1 : -1));
      return;
    }
    // lancé : la rangée continue sur sa lancée (4 boîtiers au plus)
    const speed = dx / Math.max(1, performance.now() - s.t);
    if (Math.abs(speed) > 0.8) select(s.last - Math.sign(speed) * Math.min(4, Math.round(Math.abs(speed) * 2)));
  };

  /**
   * « Au hasard » : un jeu est tiré dans tout ce que l'étagère montre (toutes ses
   * rangées), puis la rangée défile jusqu'à lui en ralentissant, un cran sonore
   * par boîtier. À l'arrivée, le boîtier tiré fait un tour sur lui-même.
   */
  const draw = () => {
    if (leaving || swap || drawing || !shelf) return;
    const target = pickDraw(shelves.map((s) => s.games), { row: shelfIndex, index }, (g) => !g.missing && (g.platformId !== "pc" || g.isDemo || isInstalled(g)));
    if (!target) {
      // un seul jeu : rien à tirer, le boîtier butte sur place
      bump.current = { dir: 1, at: performance.now() };
      wakeScenes();
      sound.play("error");
      return;
    }
    const row = shelves[target.row];
    setFlipped(false);
    if (reduced) {
      sound.play("confirm");
      setShelfIndex(target.row);
      setPicks((p) => ({ ...p, [row.id]: target.index }));
      return;
    }
    setDrawing(true);
    let from = index;
    let wait = 0;
    if (target.row !== shelfIndex) {
      // autre console : sa rangée arrive d'abord, posée loin du jeu tiré pour avoir de quoi défiler
      const last = row.games.length - 1;
      from = target.index > last / 2 ? Math.max(0, target.index - 14) : Math.min(last, target.index + 14);
      setPicks((p) => ({ ...p, [row.id]: from }));
      changeShelf(target.row, true);
      wait = 760;
    }
    const path = drawPath(from, target.index, row.games.length);
    for (const step of path) {
      wait += step.delay;
      later(() => {
        sound.play("move");
        setPicks((p) => ({ ...p, [row.id]: step.index }));
      }, wait);
    }
    later(() => {
      cheer.current = performance.now();
      wakeScenes();
      sound.play("confirm");
    }, wait + 240);
    later(() => setDrawing(false), wait + 240 + CHEER_MS * 0.6);
  };
  // la demande peut venir d'ailleurs (accueil, menu rapide, recherche) : en attente à l'arrivée, ou en direct
  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => {
    // la vitrine de l'accueil ne joue pas le tirage : il revient à la vraie étagère
    if (!active || ambient) return;
    const run = () => drawRef.current();
    // la demande n'est consommée qu'au moment de tirer : un montage annulé (mode strict) ne la perd pas
    const waiting = drawPending() ? window.setTimeout(() => takeDraw() && run(), reduced ? 0 : 900) : undefined;
    window.addEventListener(DRAW_EVENT, run);
    return () => {
      window.clearTimeout(waiting);
      window.removeEventListener(DRAW_EVENT, run);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // vitrine : la rangée défile seule à un pas tranquille (un boîtier toutes les 2,8 à 3,6 s), avec
  // de temps en temps une courte course ; le boîtier qui arrive au milieu fait souvent une figure (saut,
  // salto, demi-tour, dandinement, toupie, coup d'épaule), jamais deux fois la même de suite
  const lastTrick = useRef<Trick | "bump" | null>(null);
  useEffect(() => {
    if (!ambient || held || reduced || paused || !active || !shelf || shelf.games.length < 2) return;
    let timer = 0;
    let at = pickOf(shelf);
    const n = shelf.games.length;
    const go = (to: number) => { at = ((to % n) + n) % n; setPicks((p) => ({ ...p, [shelf.id]: at })); wakeScenes(); };
    const play = () => {
      const kinds: (Trick | "bump")[] = [...TRICKS, "bump"];
      let kind = kinds[Math.floor(Math.random() * kinds.length)];
      if (kind === lastTrick.current) kind = kinds[(kinds.indexOf(kind) + 1) % kinds.length];
      lastTrick.current = kind;
      if (kind === "bump") bump.current = { dir: Math.random() < 0.5 ? -1 : 1, at: performance.now() };
      else trick.current = { kind, at: performance.now() };
      wakeScenes();
    };
    const next = () => {
      timer = window.setTimeout(() => {
        if (!document.hidden && !useInterfaceSleep.getState().asleep) {
          const roll = Math.random();
          if (roll < 0.1) {
            // course : deux à quatre boîtiers d'affilée, puis le dernier arrivé fait une figure
            const steps = 2 + Math.floor(Math.random() * 3);
            for (let s = 1; s <= steps; s++) later(() => go(at + 1), s * 260);
            later(play, steps * 260 + 450);
          } else {
            go(at + 1);
            // le boîtier vient de se poser au milieu : une figure, un peu plus d'une fois sur deux
            if (roll < 0.65) later(play, 600);
          }
        }
        next();
      }, 2800 + Math.random() * 800);
    };
    next();
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ambient, held, reduced, paused, active, shelf?.id, shelf?.games.length]);

  const flip = () => {
    if (leaving || drawing || !sel) return;
    // un petit son doux : on retourne le boîtier, on n'ouvre rien
    sound.play("tap");
    setFlipped((f) => !f);
  };

  const quickPlay = () => {
    if (drawing || !sel || playState.reason || sel.dbId === undefined) return;
    sound.play("select");
    void useLauncher.getState().play(sel.dbId, sel.title);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // une touche sur la vitrine pilotée la tient (au cas où le focus est arrivé sans événement)
    if (steer && !held) setHeld(true);
    // vitrine pilotée, au bout d'une rangée qui ne boucle pas : la croix passe à la case voisine
    const edge = steer && !loop && ((e.key === "ArrowLeft" && index === 0) || (e.key === "ArrowRight" && index === shelf.games.length - 1));
    const move = shelfMove(e.key, rows);
    if (edge) input.move(e.key === "ArrowLeft" ? "left" : "right");
    else if (e.key === "ArrowLeft") select(index - 1);
    else if (e.key === "ArrowRight") select(index + 1);
    else if (move) {
      // Haut / Bas : rangée voisine (bibliothèque) ou case voisine (accueil, Thor) ; LT / RT l'inverse
      const free = rows === "triggers";
      const exitDown = () => (onExitDown ? onExitDown() : input.move("down"));
      if (move === "leaveUp") input.move("up");
      else if (move === "leaveDown") exitDown();
      else if (move === "jumpBack" || move === "jumpForward") select(index + (move === "jumpBack" ? -8 : 8));
      else {
        const dir = move === "rowPrev" ? -1 : 1;
        if (!changeShelf(shelfIndex + dir)) {
          if (free) sound.play("limit");
          else if (dir < 0) input.move("up");
          else exitDown();
        }
      }
    } else if (e.key === "Home") select(0);
    else if (e.key === "End") select(shelf.games.length - 1);
    else if (e.key === "Enter" || e.key === " ") open(sel);
    // Y : options du jeu choisi (retourner, favori, au hasard), docs/design/touches-manette.md
    else if (e.key === "f" || e.key === "F") {
      if (sel) openOptions(e.currentTarget, sel.title, [
        { id: "flip", label: "Retourner", icon: "flip", run: flip },
        favoriteOption(sel),
        ...(shelves.reduce((n, s) => n + s.games.length, 0) > 1 ? [{ id: "draw", label: "Au hasard", icon: "shuffle" as const, run: draw }] : []),
      ]);
    } else if (e.key === "x" || e.key === "X") quickPlay();
    else if (e.key === "r" || e.key === "R") draw();
    else return;
    e.preventDefault();
  };

  if (!shelf || !sel) return null;
  // rangée de résultats : les couleurs suivent la console du jeu choisi
  const platform = mixed ? requirePlatform(sel.platformId) : shelf.platform;
  const theme = platform.theme;
  const halo = glow ?? theme.primary;
  const meta = [sel.year, sel.genre, sel.publisher].filter(Boolean).join(" · ");

  return (
    <div
      ref={view}
      className={`relative h-full overflow-hidden text-[#f3f5fb] select-none ${bare ? "" : "bg-[#07070c]"}`}
      // vitrine : nuit cacao d'iBox (ou fond du thème), éclairée doucement derrière le boîtier du milieu
      style={ambient && !bare ? { background: `radial-gradient(ellipse 55% 70% at 50% ${trackY * 100}%, var(--vitrine-glow) 0%, var(--vitrine-mid) 55%, var(--vitrine-deep) 100%)` } : undefined}
    >
      {!bare && <Backdrop game={sel} tint={theme.deep} trackY={trackY} {...(ambient ? { base: vitrineBase, veil: vitrineVeil, vignette: vitrineVignette } : {})} />}

      {/* halo qui respire derrière le jeu choisi, et lueur au sol : leur couleur change en fondu
          enchaîné (un dégradé CSS ne s'anime pas, la couleur sautait d'un coup à chaque jeu) */}
      {!bare && <div
        className="pointer-events-none absolute left-1/2 aspect-[4/3] w-[44%] -translate-x-1/2 -translate-y-1/2"
        style={{
          top: `${trackY * 100}%`,
          opacity: leaving ? 0 : 1,
          transition: "opacity .4s",
          animation: reduced ? undefined : "ibox-halo-breathe 3.4s ease-in-out infinite",
        }}
      >
        <ColorFade color={halo} reduced={reduced} className="ibox-shelf-soft" paint={(c) => ({ background: compat(`radial-gradient(closest-side, color-mix(in srgb, ${c} 55%, transparent), transparent)`), filter: "blur(26px)" })} />
      </div>}
      <div
        className="pointer-events-none absolute left-1/2 h-[18%] w-[min(1400px,140%)] -translate-x-1/2"
        style={{
          top: `calc(${trackY * 100}% + 26%)`,
          background: compat(`radial-gradient(ellipse 50% 30% at 50% 30%, ${ambient ? vitrineFloor : "rgba(0,0,0,.45)"}, transparent 70%)`),
        }}
      >
        <ColorFade color={halo} reduced={reduced} paint={(c) => ({ background: compat(`radial-gradient(ellipse 14% 22% at 50% 18%, color-mix(in srgb, ${c} 45%, transparent), transparent 75%)`) })} />
      </div>

      <div
        {...(ambient && !steer
          ? { "aria-hidden": true, tabIndex: -1 }
          : {
              "data-focusable": true,
              "data-nav-capture": "xy",
              "data-autofocus": steer ? "fallback" : true,
              "data-focus-id": steer ? "collection-tile" : "shelf",
              tabIndex: 0,
              role: "listbox",
              "aria-label": steer ? steer.label : bare ? "Étagère de jeux. Gauche et droite pour parcourir, gâchettes pour changer de console, Entrée pour ouvrir." : "Étagère de jeux. Gauche et droite pour parcourir, haut et bas pour changer de console, Entrée pour ouvrir, F pour retourner le boîtier.",
              ...(steer ? { onFocus: () => setHeld(true), onBlur: () => setHeld(false), onPointerEnter: () => setHeld(true), onPointerLeave: (e: { currentTarget: HTMLElement }) => setHeld(e.currentTarget === document.activeElement) } : {}),
              "aria-activedescendant": `shelf-${sel.id}`,
              onKeyDown,
              onPointerDown: onSwipeDown,
              onPointerMove: onSwipeMove,
              onPointerUp: onSwipeUp,
              onPointerCancel: onSwipeUp,
            })}
        onWheel={ambient && !steer ? undefined : (e) => {
          const now = performance.now();
          if (now - lastWheel.current < 140 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 4) return;
          lastWheel.current = now;
          if (e.shiftKey && shelves.length > 1) changeShelf(shelfIndex + (e.deltaY > 0 ? 1 : -1));
          else select(index + (e.deltaY > 0 || e.deltaX > 0 ? 1 : -1));
        }}
        className={`ibox-focusable absolute inset-0 touch-none outline-none ${steer ? "rounded-[inherit] [--ring-radius:var(--radius-tile)]" : "rounded-xl [--ring-radius:var(--radius-xl)]"} ${ambient && !steer ? "pointer-events-none" : ""}`}
        style={{
          opacity: swap === "out" ? 0 : 1,
          transform: swap === "out" ? "translateY(18px)" : "none",
          transition: swap === "out" ? "opacity .25s, transform .25s" : "opacity .3s, transform .6s cubic-bezier(.22,.9,.25,1)",
          // vitrine : les boîtiers s'effacent en douceur vers les bords de la case
          ...(ambient ? { maskImage: fade, WebkitMaskImage: fade } : {}),
        }}
      >
        <Canvas
          // l'anticrénelage se choisit à la création du contexte : un changement de palier remonte la scène
          key={graphics.antialias ? "msaa" : "no-msaa"}
          flat
          frameloop={scenePaused || !active ? "never" : paused || graphics.fps || graphics.idle ? "demand" : "always"}
          dpr={graphics.dpr}
          camera={{ fov: 32, position: [0, 0, PERSPECTIVE * ref.width], near: 0.1, far: 60 }}
          gl={{ antialias: graphics.antialias, alpha: true, powerPreference: "high-performance" }}
          style={{ borderRadius: "inherit" }}
          onCreated={({ gl }) => tuneRenderer(gl, "shelf")}
        >
          {(graphics.fps || graphics.idle) && !scenePaused && !paused && active && <FrameCap fps={graphics.fps} idle={graphics.idle} />}
          <fog attach="fog" args={[ambient ? vitrineFog : "#090a12", PERSPECTIVE * ref.width + 1.5, PERSPECTIVE * ref.width + 9]} />
          <FlowCamera spec={ref} reduced={reduced} trackY={trackY} share={ambient ? AMBIENT_SHARE : CASE_SHARE} />
          <FlowLights tint={theme.primary} on={!leaving} spec={ref} />
          <CaptureThree target={three} />
          <group key={`${shelf.id}:${visit}`}>
            {shelf.games.map((g, i) =>
              offsets[i] === null || !poses[i] ? null : (
                <FlowCase
                  key={g.id}
                  game={g}
                  offset={offsets[i]!}
                  pose={poses[i]!}
                  spec={shelf.specs[i]}
                  bw={ref.width}
                  reduced={reduced}
                  flipped={i === index && flipped}
                  spin={spin}
                  bump={bump}
                  cheer={cheer}
                  trick={trick}
                  leaving={leaving}
                  flown={flown}
                  returning={!!returnAt && shelfIndex === returnAt.row && i === returnAt.index && !reduced}
                  entering={entering}
                  register={register}
                  vitrine={ambient}
                  // vitrine de l'accueil : le clic revient à la case (elle ouvre la bibliothèque) ; ici, il
                  // lançait le vol vers une fiche qui ne s'ouvre jamais (boîtier resté en plan)
                  onClick={() => ((ambient && !steer) || swiped.current ? undefined : i === index ? open(g) : select(i))}
                />
              ),
            )}
          </group>
          <ContactShadows position={[0, -ref.height / 2 - 0.002, 0]} opacity={0.75} scale={[ref.width * 14, ref.width * 4]} blur={2.2} far={ref.height * 0.6} resolution={256} smooth={false} color="#000000" />
        </Canvas>
      </div>

      {!ambient && !bare && (<>
      {/* en-tête : la console et ses jeux, onglets des consoles, position */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-end gap-4 px-7 pt-4">
        <div className="flex flex-col items-end gap-2.5">
          {shelves.length > 1 && (
            <div className="pointer-events-auto flex gap-1 rounded-full border border-[rgba(255,255,255,.16)] bg-[rgba(8,10,20,.46)] p-1 backdrop-blur-md">
              {shelves.map((s, si) => {
                const on = si === shelfIndex;
                return (
                  <button
                    key={s.id}
                    tabIndex={-1}
                    onClick={() => changeShelf(si)}
                    className={`relative rounded-full px-3.5 py-1.5 text-[0.76rem] font-semibold transition-colors duration-300 ${on ? "text-[#10121a]" : "text-[rgba(243,245,251,.62)] hover:text-[#f3f5fb]"}`}
                  >
                    {on && (
                      <motion.span
                        layoutId={reduced ? undefined : "flow-tab"}
                        className="absolute inset-0 rounded-full bg-[#ebebf0]"
                        transition={SPRING.snappy}
                      />
                    )}
                    <span className="relative">{s.platform.shortName}</span>
                  </button>
                );
              })}
            </div>
          )}
          <div className="text-[0.85rem] font-medium tracking-[0.06em] text-[rgba(243,245,251,.62)] tabular-nums">
            <b className="font-bold text-[#f3f5fb]">{index + 1}</b> / {shelf.games.length}
          </div>
        </div>
      </div>
      </>)}

      {!ambient && (<>
      {/* logo de la console qui arrive en flottant au changement de rangée, puis repart vers le bas */}
      <AnimatePresence>
        {banner && <ConsoleLogoBanner key={banner.key} platform={banner.platform} />}
      </AnimatePresence>
      </>)}

      {/* vitrine tenue : le nom du jeu du milieu, en face de l'étiquette de la case */}
      {steer && held && (
        <div className="pointer-events-none absolute top-4 right-5 left-[45%] truncate text-right font-game text-[1.15rem] leading-tight [text-shadow:0_2px_14px_rgba(0,0,0,.6)]" style={{ color: "#fff" }} data-raw>
          {sel.title}
        </div>
      )}

      {/* images du jeu (jaquette, dos, tranche, fond) : sur le dos si le boîtier est retourné */}
      {editing && <MediaModal game={sel} initialKind={flipped ? "back" : "front"} onClose={() => setEditing(false)} />}

      {!ambient && (<>
      {/* titre du jeu choisi, sous la rangée */}
      <div
        // ibox-shelf-caption : ancré en bas sur les écrans bas d'Android (styles/android.css)
        className="ibox-shelf-caption pointer-events-none absolute inset-x-0 flex flex-col items-center px-6 text-center"
        style={{ top: "66%", opacity: leaving ? 0 : 1, transition: "opacity .3s" }}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={sel.id}
            id={`shelf-${sel.id}`}
            role="option"
            aria-selected
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4, transition: TWEEN.exit }}
            transition={{ duration: 0.45, ease: [0.22, 0.9, 0.25, 1] }}
            className="max-w-[min(64rem,90%)]"
          >
            <div className="font-game text-[length:clamp(1.2rem,calc(2*var(--vu)),1.9rem)] leading-tight text-balance [text-shadow:0_2px_20px_rgba(0,0,0,.45)]">{sel.title}</div>
            {!bare && (
              <div className="mt-1.5 truncate text-[0.9rem] font-medium text-[rgba(243,245,251,.62)]">
                {meta || platform.name}
                {sel.lastPlayedAt && <span> · joué {relativeDay(sel.lastPlayedAt)}</span>}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
        {!bare && <div className="ibox-shelf-actions pointer-events-auto mt-4 flex items-center gap-2">
          <FlowAction icon="play" label="Jouer" primary disabled={!!playState.reason || sel.dbId === undefined} title={playState.reason ?? undefined} onClick={quickPlay} />
          <FlowAction icon="open" label="Fiche" onClick={() => open(sel)} />
          <FlowAction icon="reset" label={flipped ? "Face" : "Dos"} onClick={flip} />
          {games.length > 1 && <FlowAction icon="dice" label="Au hasard" title="Laisser iBox choisir un jeu (R)" disabled={drawing} onClick={draw} />}
          {sel.dbId !== undefined && isTauri() && (
            <FlowAction icon="sparkle" label="Images" title="Personnaliser la jaquette, le dos, la tranche ou le fond" onClick={() => setEditing(true)} />
          )}
        </div>}
      </div>
      </>)}
    </div>
  );
}

function FlowAction({ icon, label, onClick, primary, disabled, title }: { icon: IconName; label: string; onClick: () => void; primary?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button
      // manette : bas depuis l'étagère mène à ces boutons (« Au hasard » n'a pas de bouton à lui)
      data-focusable
      tabIndex={-1}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={`ibox-focusable [--ring-radius:999px] flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-[0.86rem] font-semibold backdrop-blur-md transition-[transform,background-color] active:scale-95 disabled:opacity-40 ${
        primary ? "bg-[#ebebf0] text-[#10121a] hover:bg-[#ffffff]" : "border border-[rgba(255,255,255,.16)] bg-[rgba(8,10,20,.46)] text-[#f3f5fb] hover:bg-[rgba(255,255,255,.16)]"
      }`}
    >
      <Icon name={icon} size="1.05em" filled={icon === "play"} />
      {label}
    </button>
  );
}

/**
 * Annonce d'une console sur l'étagère : son logo descend en flottant au-dessus de la rangée,
 * avec un halo à ses couleurs, puis repart doucement vers le bas. Sans logo : pastille et nom.
 */
function ConsoleLogoBanner({ platform }: { platform: Platform }) {
  const logo = usePlatformArt(platform.id, "platform_logo");
  return (
    <motion.div
      className="pointer-events-none absolute inset-x-0 flex justify-center"
      style={{ top: `${TRACK_Y * 100}%` }}
      initial={{ opacity: 0, y: -90, scale: 0.85 }}
      animate={{ opacity: 1, y: -30, scale: 1 }}
      exit={{ opacity: 0, y: 60, scale: 0.92, transition: { duration: 0.24, ease: TWEEN.exit.ease } }}
      transition={SPRING.gentle}
    >
      <motion.div
        className="relative -translate-y-1/2"
        animate={{ y: [0, -6, 0] }}
        transition={{ duration: 1.6, ease: "easeInOut", repeat: Infinity }}
      >
        <span aria-hidden className="absolute inset-[-40%] rounded-full opacity-70 blur-3xl" style={{ background: `radial-gradient(circle, ${platform.theme.primary}, transparent 65%)` }} />
        {logo ? (
          <img src={logo} alt={platform.name} draggable={false} className="relative max-h-[7.5rem] max-w-[min(34rem,calc(60*var(--vu)))] object-contain drop-shadow-[0_10px_24px_rgba(0,0,0,0.45)]" />
        ) : (
          <span className="relative flex items-center gap-4 rounded-[1.8rem] bg-white/95 px-7 py-4 text-ink shadow-[0_18px_40px_-14px_rgba(0,0,0,0.55)]">
            <span className="grid size-14 place-items-center rounded-2xl text-white" style={{ background: platform.theme.primary }}>
              <PlatformGlyph glyph={platform.glyph} size={34} />
            </span>
            <span className="font-display text-[length:clamp(1.6rem,calc(3*var(--vu)),2.6rem)] font-semibold">{platform.shortName}</span>
          </span>
        )}
      </motion.div>
    </motion.div>
  );
}
