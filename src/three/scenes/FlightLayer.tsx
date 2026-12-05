import { useEffect, useLayoutEffect, useRef } from "react";
import { useGraphics } from "@/services/budget";
import { tuneRenderer } from "../rendererTuning";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import type { Group } from "three";
import type { Game } from "@/domain/types";
import { CaseModel } from "../cases/CaseModel";
import type { CaseSpec } from "../cases/caseSpecs";
import { useCaseTextures } from "../useCaseTextures";
import { landFlight, useFlight, type ScreenPose } from "../handoff";
import { InspectController } from "../inspectController";
import { StudioLights } from "./StudioLights";
import { useIsDark } from "@/app/shellState";

const FOV = 26;
const CAMERA_Z = 10;
/** Durée du vol (s). */
const DURATION = 0.78;
/** Au-delà (textures lentes, shaders à compiler, machine chargée), la jaquette se pose directement (ms). */
export const MAX_FLIGHT_MS = 2200;

/** Écart d'angle ramené dans ]-π, π] : le plus court chemin d'une orientation à l'autre. */
export const shortest = (d: number) => d - 2 * Math.PI * Math.round(d / (2 * Math.PI));
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * Couche du vol étagère → fiche : un canevas transparent par-dessus tout
 * l'écran, le temps que le boîtier glisse jusqu'à la visionneuse.
 */
export function FlightLayer() {
  const game = useFlight((s) => s.game);
  const spec = useFlight((s) => s.spec);
  const dark = useIsDark();
  const graphics = useGraphics();
  // entre deux vols : canevas gardé (contexte, shaders), caché et sans rendu
  const lastSpec = useRef(spec);
  if (spec) lastSpec.current = spec;
  const lights = spec ?? lastSpec.current;
  const flying = !!game && !!spec;
  // durée maximale : quoi qu'il arrive au rendu, la fiche reprend la main
  useEffect(() => {
    if (!flying) return;
    const id = window.setTimeout(() => {
      if (!useFlight.getState().landed) landFlight();
    }, MAX_FLIGHT_MS);
    return () => window.clearTimeout(id);
  }, [flying, game]);
  if (!lights) return null;
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[60]" style={flying ? undefined : { visibility: "hidden" }}>
      {/* r3f pose `pointer-events: auto` sur son conteneur : sans ce style, l'écran entier
          avalait les clics pendant le vol (Retour, Paramètres, Jouer) */}
      <Canvas
        key={graphics.antialias ? "msaa" : "no-msaa"}
        style={{ pointerEvents: "none" }}
        frameloop={flying ? "always" : "never"}
        flat
        dpr={graphics.profile === "quality" ? [1, 2] : graphics.dpr}
        camera={{ fov: FOV, position: [0, 0, CAMERA_Z], near: 0.1, far: 50 }}
        gl={{ antialias: graphics.antialias, alpha: true, powerPreference: "high-performance" }}
        onCreated={({ gl }) => tuneRenderer(gl, "flight")}
      >
        <StudioLights tint={lights.model === "box" ? lights.cardboard : lights.plastic} dark={dark} />
        {flying && <Flyer key={game.id} game={game} spec={spec} />}
        <ClearWhenIdle idle={!flying} />
      </Canvas>
    </div>
  );
}

/** Vol terminé : le canevas gardé est vidé (sinon le boîtier posé réapparaîtrait une image au vol suivant). */
function ClearWhenIdle({ idle }: { idle: boolean }) {
  const gl = useThree((s) => s.gl);
  useLayoutEffect(() => {
    if (idle) gl.clear();
  }, [idle, gl]);
  return null;
}

/** Place d'arrivée estimée tant que la visionneuse n'a pas publié la sienne. */
function estimate(): ScreenPose {
  const f = useFlight.getState();
  if (f.back && f.from) return f.from;
  // toutes les fiches (consoles et PC) : la visionneuse est à droite
  return {
    cx: window.innerWidth * 0.66,
    cy: window.innerHeight * 0.5,
    h: window.innerHeight * 0.55,
    yaw: InspectController.REST_YAW,
    pitch: InspectController.REST_PITCH + 0.06,
  };
}

function Flyer({ game, spec }: { game: Game; spec: CaseSpec }) {
  const textures = useCaseTextures(game, spec);
  const group = useRef<Group>(null);
  const t = useRef(0);
  /** Début du trajet (horloge réelle) : une image lente ne rallonge plus le vol. */
  const started = useRef<number | null>(null);
  const waited = useRef(0);
  const waitedTarget = useRef(0);

  useFrame((_, rawDt) => {
    // première image après la pause du canevas gardé : son `dt` couvre toute l'attente
    const dt = Math.min(rawDt, 1 / 30);
    const g = group.current;
    if (!g) return;
    // pas de vol sans textures (sinon un boîtier nu apparaîtrait une image)
    if (!textures) {
      g.visible = false;
      return;
    }
    g.visible = true;
    const { from, to, viewerReady, back } = useFlight.getState();
    if (!from) return;
    // vol retour : la place sur l'étagère arrive une ou deux images plus tard
    if (back && !to && waitedTarget.current < 0.6) waitedTarget.current += dt;
    else {
      const now = performance.now();
      started.current ??= now - dt * 1000;
      t.current = Math.min(1, (now - started.current) / 1000 / (back ? DURATION * 1.05 : DURATION));
    }
    const e = easeInOut(t.current);
    const target = to ?? estimate();
    const mix = (a: number, b: number) => a + (b - a) * e;

    // léger arc vers le haut et vers l'avant pendant le trajet
    const lift = Math.sin(Math.PI * t.current);
    const cx = mix(from.cx, target.cx);
    const cy = mix(from.cy, target.cy) - lift * window.innerHeight * 0.035;
    const h = mix(from.h, target.h) * (1 + lift * 0.06);

    // pixels → monde (caméra fixe, plan z = 0)
    const visibleH = 2 * CAMERA_Z * Math.tan((FOV * Math.PI) / 360);
    const k = visibleH / window.innerHeight;
    g.position.set((cx - window.innerWidth / 2) * k, -(cy - window.innerHeight / 2) * k, 0);
    g.scale.setScalar((h * k) / spec.height);
    // par le plus court chemin : la visionneuse tourne sur elle-même (et une figure de la case peut
    // faire deux tours), l'angle de départ cumulait tous ses tours et le vol les rejouait en une
    // demi-seconde (le boîtier tourbillonnait au retour sur l'accueil)
    g.rotation.set(mix(target.pitch + shortest(from.pitch - target.pitch), target.pitch), mix(target.yaw + shortest(from.yaw - target.yaw), target.yaw) + lift * 0.12, 0);

    // arrivé : la visionneuse reprend la main dès qu'elle est prête (2 s au plus)
    if (t.current >= 1) {
      waited.current += dt;
      if (viewerReady || waited.current > 2) landFlight();
    }
  });

  return (
    <group ref={group} visible={false}>
      <CaseModel spec={spec} textures={textures} lite />
    </group>
  );
}
