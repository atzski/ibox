import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from "react";
import { Canvas, useFrame, useThree, type RootState } from "@react-three/fiber";
import { Box3, type Group, type PerspectiveCamera, type Vector3 } from "three";
import type { Game } from "@/domain/types";
import { createCaseAnim, type KeepCaseAnim } from "../cases/KeepCase";
import { CaseModel, openShift } from "../cases/CaseModel";
import { caseExtent, type CaseSpec } from "../cases/caseSpecs";
import { useCaseTextures } from "../useCaseTextures";
import { useManualTexture } from "../useManualTexture";
import { InspectController } from "../inspectController";
import { PointerGesture, pickObject, pickOwner } from "../pointerIntent";
import { fitDistance, orientedCorners } from "../caseFraming";
import { InspectStudio } from "./InspectStudio";
import { FrameCap } from "../FrameCap";
import { useGraphics } from "@/services/budget";
import { useInterfaceSleep } from "@/services/performance";
import { cachedRect, tuneRenderer } from "../rendererTuning";
import { AnimatePresence, motion } from "motion/react";
import { SceneLoadingArt } from "../SceneLoading";
import { damp } from "../springs";
import { cameFromShelf, flightPending, rememberViewerPose, setFlightTarget, setViewerReady } from "../handoff";
import { markCoverCaseReady, useCoverFlight } from "@/components/game/CoverFlight";
import { useAppTheme } from "@/theme/useAppTheme";

interface ViewerProps {
  game: Game;
  spec: CaseSpec;
  controller: InspectController;
  open: boolean;
  discOut: boolean;
  reduced: boolean;
  tint: string;
  dark?: boolean;
  onToggleOpen: () => void;
  onActivity?: () => void;
  /** Lecteur du manuel ouvert (le carnet est sorti de ses clips). */
  manualOut?: boolean;
  /** Clic sur le carnet du boîtier ouvert. */
  onOpenManual?: () => void;
  /**
   * Sans barre des faces (fiche Android) : un toucher bref sur le boîtier (sans le faire tourner)
   * fait l'action d'Entrée ; le double-clic n'ouvre plus rien (deux touchers feraient deux pas).
   */
  onTap?: () => void;
  /** Y (touche « f ») sur le boîtier : le retourner, ou le recentrer. */
  onFlip?: () => void;
}

const BASE_DISTANCE = 6.4;
/** Part du champ que le boîtier tourné peut occuper (le reste : marge contre le bord du canevas). */
const FIT_MARGIN = 0.96;

function Rig({
  game,
  spec,
  controller,
  open,
  discOut,
  reduced,
  tint,
  dark = false,
  onCompiled,
  manualOut = false,
  withManual = false,
  stateRef,
}: Omit<ViewerProps, "onToggleOpen" | "onOpenManual" | "onTap" | "onFlip"> & {
  onCompiled?: () => void;
  /** Un carnet est rangé dans le boîtier (le cliquer ouvre le manuel). */
  withManual?: boolean;
  /** Accès à la scène pour reconnaître l'objet cliqué (three/pointerIntent). */
  stateRef?: { current: (() => RootState) | null };
}) {
  const textures = useCaseTextures(game, spec, "inspect");
  const manualTexture = useManualTexture(game);
  // Comme dans une vraie boîte, il y a toujours un livret : le vrai manuel quand
  // il existe, sinon un livret à la jaquette du jeu (le cliquer propose d'en trouver un).
  const bookletTexture = manualTexture ?? textures?.front ?? null;
  const manual = useMemo(
    () => (bookletTexture && withManual ? { texture: bookletTexture, out: manualOut } : null),
    [bookletTexture, withManual, manualOut],
  );
  const getState = useThree((s) => s.get);
  useEffect(() => {
    if (!stateRef) return;
    stateRef.current = getState;
    return () => {
      stateRef.current = null;
    };
  }, [stateRef, getState]);
  const anim = useRef<KeepCaseAnim>(createCaseAnim());
  const outer = useRef<Group>(null);
  const inner = useRef<Group>(null);
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const bounds = useMemo(() => new Box3(), []);
  const corners = useMemo<Vector3[]>(() => [], []);
  const lift = useRef(0);
  const rectOf = useMemo(() => cachedRect(8), []);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);

  // Le rendu ne démarre qu'une fois les shaders compilés en arrière-plan
  // (compilation parallèle du navigateur) : plus de gel à l'ouverture de la
  // fiche pendant que le boîtier vole depuis l'étagère.
  useEffect(() => {
    if (!textures) return;
    let alive = true;
    const start = () => {
      if (alive) onCompiled?.();
    };
    const t = window.setTimeout(start, 700); // filet de sécurité
    requestAnimationFrame(() => {
      gl.compileAsync(scene, camera).then(start, start);
    });
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [textures, gl, scene, camera, onCompiled]);
  // Arrivée en vol depuis l'étagère : pas d'entrée propre, le boîtier se pose
  const flying = useRef(!reduced && flightPending(game.id));
  const intro = useRef(reduced || flying.current ? 1 : 0);
  // Tiré de l'étagère : le boîtier arrive tout près puis se pose (continuité)
  const fromShelf = useRef(!reduced && cameFromShelf(game.id));

  useFrame((state, dt) => {
    controller.update(dt, reduced);
    const p = Math.max(0, anim.current.open.x);

    // Vol en cours : on publie la place exacte du boîtier à l'écran, et on
    // n'affiche le nôtre qu'une fois l'autre posé dessus.
    if (flying.current) {
      // même cadrage qu'au repos (boîtier fermé), visionneuse étroite comprise :
      // sinon le boîtier posé « saute » de taille quand la caméra recule (fiche PC)
      const fit0 = caseExtent(spec) / 1.91;
      const halfTan0 = Math.tan((camera.fov * Math.PI) / 360);
      const dist = Math.max(
        BASE_DISTANCE * fit0 * controller.zoom,
        ((spec.width * 1.14) / 2 / (halfTan0 * Math.max(0.3, camera.aspect))) * controller.zoom,
      );
      camera.position.z = dist;
      const rect = rectOf(gl.domElement);
      const visibleH = 2 * dist * Math.tan((camera.fov * Math.PI) / 360);
      setFlightTarget({
        cx: rect.left + rect.width / 2,
        cy: rect.top + rect.height / 2,
        h: (spec.height / visibleH) * rect.height,
        yaw: controller.yaw,
        pitch: controller.pitch + 0.04 + Math.atan2(camera.position.y, dist),
      });
      if (textures) setViewerReady();
      if (flightPending(game.id)) {
        if (outer.current) outer.current.visible = false;
        return;
      }
      flying.current = false;
      if (outer.current) outer.current.visible = true;
    }

    // Entrée : le boîtier avance doucement en tournant légèrement
    intro.current = reduced ? 1 : damp(intro.current, 1, fromShelf.current ? 4 : 3.2, dt);
    const enter = intro.current;
    const rest = 1 - enter;

    // Balancement d'attente discret
    const idle = !reduced && controller.idleSeconds() > 2.5 && !controller.dragging;
    const sway = idle ? Math.sin(state.clock.elapsedTime * 0.6) * 0.07 : 0;
    const bob = reduced ? 0 : Math.sin(state.clock.elapsedTime * 0.9) * 0.02;

    if (outer.current) {
      if (fromShelf.current) {
        outer.current.rotation.set(controller.pitch + 0.04 - rest * 0.12, controller.yaw + sway - rest * 0.3, 0);
        outer.current.position.set(0, bob + rest * 0.18, rest * 1.5);
      } else {
        outer.current.rotation.set(controller.pitch + 0.04, controller.yaw + sway - rest * 0.6, 0);
        outer.current.position.set(0, bob + rest * -0.25, rest * -1.6);
      }
    }
    // Ouvert, l'ensemble se recentre : la face avant pivote vers la gauche
    if (inner.current) inner.current.position.x = openShift(spec) * p;

    // Le boîtier ne traverse jamais le sol : penché vers le bas ou sur le côté,
    // son coin le plus bas reste posé au-dessus du sol (il se soulève d'autant).
    if (outer.current) {
      outer.current.updateMatrixWorld(true);
      bounds.setFromObject(outer.current);
      const floorY = -spec.height / 2 - 0.14;
      const need = bounds.isEmpty() ? 0 : Math.max(0, floorY + 0.025 - bounds.min.y);
      lift.current = reduced ? need : need > lift.current ? need : damp(lift.current, need, 6, dt);
      outer.current.position.y += lift.current;
    }

    // cadrage selon la taille du boîtier (référence : GameCube, 1,91 de haut)
    const fit = caseExtent(spec) / 1.91;
    let targetDist = BASE_DISTANCE * fit * controller.zoom * (1 + (spec.model === "box" ? 0.85 : 0.24) * p);
    // visionneuse étroite (fiche PC) : le boîtier ouvert, deux fois plus large, doit tenir en largeur
    const halfTan = Math.tan((camera.fov * Math.PI) / 360);
    const wide = spec.width * (1 + (spec.model === "box" ? 0.5 : 1) * p) * 1.14;
    targetDist = Math.max(targetDist, (wide / 2 / (halfTan * Math.max(0.3, camera.aspect))) * controller.zoom);
    // tourné ou penché, un coin s'avance ou dépasse : la caméra recule juste assez pour que le
    // boîtier entier reste dans le canevas (huit coins réels, three/caseFraming) ; au repos, rien
    // ne change tant que le cadrage habituel suffit
    if (outer.current?.visible) {
      const fit = fitDistance(orientedCorners(outer.current, corners), halfTan, camera.aspect, camera.position.y, FIT_MARGIN);
      targetDist = Math.max(targetDist, fit);
    }
    // reculer vite (jamais coupé pendant la rotation), revenir en douceur
    camera.position.z = reduced ? targetDist : damp(camera.position.z, targetDist, targetDist > camera.position.z ? 16 : 5, dt);
    camera.lookAt(0, 0, 0);

    // place actuelle du boîtier à l'écran : point de départ d'un éventuel vol retour
    if (!reduced && outer.current) {
      const rect = rectOf(gl.domElement);
      const depth = Math.max(0.5, camera.position.z - outer.current.position.z);
      const visibleH = 2 * depth * Math.tan((camera.fov * Math.PI) / 360);
      const ppu = rect.height / visibleH;
      rememberViewerPose(game.id, {
        cx: rect.left + rect.width / 2 + (outer.current.position.x + (inner.current?.position.x ?? 0)) * ppu,
        cy: rect.top + rect.height / 2 - outer.current.position.y * ppu,
        h: spec.height * ppu,
        yaw: outer.current.rotation.y,
        pitch: outer.current.rotation.x + Math.atan2(camera.position.y, depth),
      });
    }
  });

  return (
    <>
      <InspectStudio tint={tint} dark={dark} reduced={reduced} floorY={-spec.height / 2 - 0.14} subject={outer} />
      <group ref={outer}>
        <group ref={inner}>
          <CaseModel spec={spec} textures={textures} open={open} mediaOut={discOut} reduced={reduced} anim={anim} manual={manual} />
        </group>
      </group>
    </>
  );
}

/**
 * Visionneuse d'inspection : glisser pour tourner (avec inertie), molette
 * pour zoomer, ← → pour pivoter au clavier, Entrée pour ouvrir/fermer.
 */
export function InspectViewer(props: ViewerProps) {
  const { controller, onToggleOpen, tint, onOpenManual, onTap, onFlip, ...rig } = props;
  const last = useRef<{ x: number; y: number; t: number } | null>(null);
  // Clic ou glisser (three/pointerIntent) : rien ne tourne avant le seuil de mouvement ; un clic
  // demande à la scène quel objet est sous le pointeur (carnet : le manuel s'ouvre)
  const gesture = useRef(new PointerGesture());
  const sceneState = useRef<(() => RootState) | null>(null);
  const [live, setLive] = useState(false);
  const markLive = useCallback(() => setLive(true), []);
  // boîtier qui arrive en vol depuis l'étagère 3D : il occupe déjà la place, pas d'attente dessous
  const [flownIn] = useState(() => flightPending(props.game.id));
  // jaquette posée par-dessus (vol depuis une grille, components/game/CoverFlight) : pas d'attente
  // dessous non plus ; elle se fond dans le boîtier une fois ses premières images dessinées
  // (textures envoyées à la carte graphique), pas avant : sinon ce travail figeait son fondu
  const [coverIn] = useState(() => useCoverFlight.getState().gameId === props.game.id);
  // thème PS3 : pas d'attente non plus, le boîtier apparaît en fondu une fois prêt
  const xmb = useAppTheme().home === "xmb";
  const fade = xmb && !flownIn && !coverIn;
  useEffect(() => {
    if (!live) return;
    let id = requestAnimationFrame(() => { id = requestAnimationFrame(() => markCoverCaseReady(props.game.id)); });
    return () => cancelAnimationFrame(id);
  }, [live, props.game.id]);
  // profil graphique (définition, plafond d'images) et veille de l'interface, comme l'étagère ;
  // le boîtier garde son balancement d'attente : pas de mise au repos ici
  const graphics = useGraphics();
  const asleep = useInterfaceSleep((s) => s.asleep);

  // Outil de vérification en développement uniquement
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as Record<string, unknown>;
    w.__iboxViewer = controller;
    // objet sous un point de l'écran : « manual », « disc », « case » ou null
    w.__iboxPick = (x: number, y: number) => {
      const get = sceneState.current?.();
      return get ? pickOwner(get.scene, get.camera, get.gl.domElement.getBoundingClientRect(), x, y) : null;
    };
    w.__iboxPickPath = (x: number, y: number) => {
      const get = sceneState.current?.();
      const names: string[] = [];
      for (let o = get ? pickObject(get.scene, get.camera, get.gl.domElement.getBoundingClientRect(), x, y) : null; o; o = o.parent) names.push(o.name || o.type);
      return names;
    };
  }, [controller]);

  // Manette : stick droit pour tourner, gâchettes pour zoomer
  useEffect(() => {
    const onAnalog = (e: Event) => {
      const { x, y } = (e as CustomEvent<{ x: number; y: number }>).detail;
      controller.nudge(x * 0.05, y * 0.03);
      e.preventDefault();
    };
    const onZoom = (e: Event) => {
      controller.zoomBy(1 - (e as CustomEvent<{ value: number }>).detail.value * 0.015);
      // consommées ici : les gâchettes ne font pas en plus sauter le focus d'une page
      e.preventDefault();
    };
    window.addEventListener("ibox:analog", onAnalog);
    window.addEventListener("ibox:zoom", onZoom);
    return () => {
      window.removeEventListener("ibox:analog", onAnalog);
      window.removeEventListener("ibox:zoom", onZoom);
    };
  }, [controller]);

  // la visionneuse capture le pointeur : tout le geste lui revient, même sorti du cadre
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || gesture.current.active) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // pointeur déjà relâché (rare) : le geste se suit sans capture
    }
    const now = performance.now();
    last.current = { x: e.clientX, y: e.clientY, t: now };
    gesture.current.down(e.clientX, e.clientY, now, e.pointerType);
    props.onActivity?.();
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!last.current || !gesture.current.active) return;
    const wasDragging = gesture.current.isDragging;
    if (gesture.current.move(e.clientX, e.clientY) !== "drag") return;
    const now = performance.now();
    // seuil franchi : le glisser commence ici, sans saut (le chemin sous le seuil est compté)
    if (!wasDragging) controller.dragStart();
    controller.dragMove(e.clientX - last.current.x, e.clientY - last.current.y, (now - last.current.t) / 1000);
    last.current = { x: e.clientX, y: e.clientY, t: now };
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!last.current || !gesture.current.active) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const wasDragging = gesture.current.isDragging;
    const ended = gesture.current.up(e.clientX, e.clientY, performance.now());
    // geste interrompu par le système : jamais un clic
    const kind = e.type === "pointercancel" ? "drag" : ended;
    if (kind === "tap") {
      const get = sceneState.current?.();
      const owner = get ? pickOwner(get.scene, get.camera, get.gl.domElement.getBoundingClientRect(), e.clientX, e.clientY) : null;
      if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__iboxLastTap = owner;
      if (owner === "manual" && onOpenManual) onOpenManual();
      else onTap?.();
    } else if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__iboxLastTap = kind;
    if (wasDragging) {
      // un mouvement arrêté avant le relâchement ne relance pas d'inertie
      if (performance.now() - last.current.t > 90) controller.dragMove(0, 0, 1);
      controller.dragEnd();
    }
    last.current = null;
  };
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    controller.zoomBy(e.deltaY > 0 ? 1.08 : 1 / 1.08);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // sans barre des faces, ← → quittent le boîtier vers le panneau (Jouer…) : sinon la manette
    // n'avait plus de sortie ; il tourne au stick droit, au doigt, et Y le retourne
    if (e.key === "ArrowLeft" && !onTap) controller.nudge(-Math.PI / 4);
    else if (e.key === "ArrowRight" && !onTap) controller.nudge(Math.PI / 4);
    else if (e.key === "Enter" || e.key === " ") onToggleOpen();
    else if (onFlip && (e.key === "f" || e.key === "F")) onFlip();
    else if (e.key === "+" || e.key === "=") controller.zoomBy(1 / 1.12);
    else if (e.key === "-") controller.zoomBy(1.12);
    else return;
    e.preventDefault();
    props.onActivity?.();
  };

  return (
    <div
      data-focusable
      data-nav-capture={onTap ? undefined : "x"}
      data-autofocus
      data-viewer
      tabIndex={0}
      role="application"
      aria-label={`Boîtier 3D de ${props.game.title}. Glisser ou flèches gauche et droite pour tourner, Entrée pour ouvrir.`}
      className="ibox-focusable absolute inset-0 cursor-grab touch-none rounded-xl outline-none active:cursor-grabbing [--ring-radius:var(--radius-xl)]"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={onWheel}
      onKeyDown={onKeyDown}
      onDoubleClick={onTap ? undefined : onToggleOpen}
    >
      <Canvas
        flat
        shadows
        frameloop={!live || asleep ? "never" : graphics.fps ? "demand" : "always"}
        onCreated={({ gl }) => tuneRenderer(gl, "inspect")}
        dpr={graphics.profile === "quality" ? [1, 2] : graphics.dpr}
        camera={{ fov: 26, position: [0, 0.15, BASE_DISTANCE], near: 0.1, far: 50 }}
        gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
        style={{ borderRadius: "inherit", touchAction: "none", ...(fade ? { opacity: live ? 1 : 0, transition: props.reduced ? undefined : "opacity 0.7s ease-in-out 0.1s" } : undefined) }}
      >
        {live && !asleep && graphics.fps && <FrameCap fps={graphics.fps} />}
        <Rig {...rig} controller={controller} tint={tint} onCompiled={markLive} withManual={!!onOpenManual} stateRef={sceneState} />
      </Canvas>
      {/* l'attente reste jusqu'à la première image du boîtier (shaders compilés) : avant, elle
          disparaissait au montage du canevas et la fiche restait vide un moment */}
      <AnimatePresence>
        {!live && !flownIn && !coverIn && !fade && (
          <motion.div
            key="attente"
            aria-hidden
            initial={false}
            exit={{ opacity: 0, transition: { duration: 0.18 } }}
            className="pointer-events-none absolute inset-0 grid place-items-center"
          >
            <SceneLoadingArt label="Préparation du boîtier…" />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
