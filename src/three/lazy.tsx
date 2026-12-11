import { Component, lazy, Suspense, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { input } from "@/input/InputController";
import { holdFlightHost, useFlight } from "./handoff";
import { usePerfTier, usePerformanceMode } from "@/services/performance";
import { useSettings } from "@/services/settings";
import { reportContextLost, useRender3D, useThreeD } from "@/services/render3d";
import { FlatShelf } from "@/components/library/FlatShelf";
import { FlatCase } from "@/components/game/FlatCase";
import { markCoverCaseReady, useCoverFlightHold } from "@/components/game/CoverFlight";
import { useAppTheme } from "@/theme/useAppTheme";
import { AmbientShelf } from "@/components/home/AmbientShelf";
import { preloadable } from "@/app/preloadable";
import { SceneLoadingArt } from "./SceneLoading";
import { useJacketStage } from "./jacketStage";

/**
 * Chargement différé des scènes 3D : Three.js (le plus gros module) n'est plus
 * dans le démarrage de l'application. Les modules sont préchargés pendant un
 * temps mort, donc en pratique déjà prêts quand on ouvre une fiche.
 *
 * Mode sans 3D (`services/render3d.ts`) : chaque scène laisse sa place à sa version 2D (étagère →
 * `FlatShelf`, visionneuse → `FlatCase`, vol → rien), et Three.js n'est même pas chargé. Une
 * scène qui perd son contexte WebGL est remontée (clé `generation`), ou passe en 2D.
 *
 * Vitrine de l'accueil (`ambient`) : en mode performance comme sans 3D, une rangée de jaquettes
 * qui glisse seule (`AmbientShelf`) remplace l'étagère, sans contexte WebGL.
 */
// préchargées, elles se rendent sans suspendre (`preloadable`) : l'emplacement d'attente ne
// clignote plus une image à chaque ouverture de fiche ou d'étagère
const Inspect = preloadable(() => import("./scenes/InspectViewer"), (m) => m.InspectViewer);
const Shelf = preloadable(() => import("./scenes/ShelfView"), (m) => m.ShelfView);
const InspectViewerImpl = Inspect.Component;
const ShelfViewImpl = Shelf.Component;
const loadFlight = () => import("./scenes/FlightLayer");
const FlightLayerImpl = lazy(() => loadFlight().then((m) => ({ default: m.FlightLayer })));

/** La 3D est-elle montrée ? (réglage, WebGL, palier, pertes de contexte) */
export function use3D(): boolean {
  return useThreeD(usePerfTier()).enabled;
}

/**
 * Une scène qui ne peut pas créer son contexte (WebGL refusé, GPU saturé) lève une erreur au
 * montage : comptée comme une perte, elle laisse place à la vue 2D au lieu d'un écran vide.
 */
class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    reportContextLost();
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * Couche du vol étagère → fiche : montée au premier vol, puis gardée (cachée, sans
 * rendu) : créer son contexte 3D à chaque vol coûtait une image d'environ 100 ms.
 */
export function FlightLayer() {
  const active = useFlight((s) => !!s.game);
  const [warm, setWarm] = useState(false);
  // un vol ne part que d'une étagère 3D : seuls le réglage et les pertes de contexte la démontent
  // (sans essayer WebGL au démarrage, cette couche étant montée par `App`)
  const chosenOff = useSettings((s) => s.threeD === "off");
  const lost = useRender3D((s) => s.lost);
  const off = chosenOff || lost;
  const generation = useRender3D((s) => s.generation);
  // cette page peut porter un vol (sans couche, `startFlight` ne lance rien : écran du bas)
  useEffect(() => (off ? undefined : holdFlightHost()), [off]);
  if (active && !warm) setWarm(true);
  if ((!active && !warm) || off) return null;
  return (
    <SceneBoundary key={generation} fallback={null}>
      <Suspense fallback={null}>
        <FlightLayerImpl />
      </Suspense>
    </SceneBoundary>
  );
}

const loadJacketStage = () => import("./scenes/JacketStage");
const JacketStageImpl = lazy(() => loadJacketStage().then((m) => ({ default: m.JacketStage })));

/**
 * Jaquettes 3D des cases Jeu de l'accueil (`scenes/JacketStage`) : un seul canevas, monté tant
 * qu'une case en a inscrit une (`jacketStage.ts`). Mêmes conditions que les cases elles-mêmes
 * (`useJacket3D`) : sans 3D, en mode allégé ou après une perte de contexte, rien n'est monté et
 * les cases gardent leur jaquette animée.
 */
export function JacketStageLayer() {
  const any = useJacketStage((s) => s.jackets.length > 0);
  const on = useJacket3D();
  const generation = useRender3D((s) => s.generation);
  if (!any || !on) return null;
  return (
    <SceneBoundary key={generation} fallback={null}>
      <Suspense fallback={null}>
        <JacketStageImpl />
      </Suspense>
    </SceneBoundary>
  );
}

/** Les cases Jeu montrent-elles leur vrai boîtier ? (3D montrée et pas de mode allégé) */
export function useJacket3D(): boolean {
  // les deux hooks à chaque rendu : `use3D() && !usePerformanceMode()` sautait le second quand la
  // 3D était coupée, et rallumer la 3D faisait planter l'accueil (« Rendered more hooks… »)
  const on = use3D();
  const light = usePerformanceMode();
  return on && !light;
}

/**
 * Précharge les scènes 3D quand le navigateur est inactif, sauf en mode sans 3D (`enabled`, lu à ce
 * moment-là : WebGL n'est pas essayé au démarrage).
 */
export function preload3D(enabled: () => boolean = () => true): void {
  const run = () =>
    void (enabled() ? Promise.all([Inspect.preload(), Shelf.preload(), loadFlight(), loadJacketStage()]) : Promise.reject(new Error("sans 3D")))
      // modèles physiques des boîtiers (Blender → GLB), chargés une fois pour tous les jeux
      .then(() => Promise.all([import("./cases/GltfCase"), import("./cases/caseSpecs")]))
      .then(([m, specs]) => m.preloadCaseModels(specs.CASE_MODELS))
      .catch(() => undefined);
  if ("requestIdleCallback" in window) window.requestIdleCallback(run, { timeout: 2500 });
  else setTimeout(run, 1200);
}

/** Emplacement affiché pendant le chargement (focalisable pour garder la navigation). */
function SceneLoading({ label, quiet = false }: { label: string; quiet?: boolean }) {
  return (
    <div
      data-focusable
      data-autofocus
      tabIndex={0}
      role="status"
      aria-label={label}
      className="ibox-focusable absolute inset-0 grid place-items-center outline-none [--ring-radius:1.25rem]"
    >
      {/* `quiet` : la jaquette en vol occupe déjà la place, pas d'illustration d'attente dessous */}
      {!quiet && <SceneLoadingArt label={label} />}
    </div>
  );
}

/** Replace le focus sur la scène si l'emplacement de chargement l'avait. */
function RestoreFocus() {
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) {
      const id = requestAnimationFrame(() => input.focusInitial());
      return () => cancelAnimationFrame(id);
    }
    return undefined;
  }, []);
  return null;
}

export function InspectViewer(props: ComponentProps<typeof InspectViewerImpl>) {
  const enabled = use3D();
  const generation = useRender3D((s) => s.generation);
  // jaquette en vol vers ce boîtier : il ne se crée qu'une fois la jaquette posée (components/game/CoverFlight)
  const held = useCoverFlightHold(props.game.id);
  const quiet = useAppTheme().home === "xmb";
  // sans 3D, rien à attendre : la jaquette posée se fond tout de suite dans la vue à plat
  useEffect(() => {
    if (!enabled) markCoverCaseReady(props.game.id);
  }, [enabled, props.game.id]);
  const flat = <FlatCase {...props} />;
  if (!enabled) return flat;
  if (held) return <SceneLoading label="Préparation du boîtier…" quiet />;
  return (
    <SceneBoundary key={generation} fallback={flat}>
      <Suspense fallback={<SceneLoading label="Préparation du boîtier…" quiet={quiet} />}>
        <InspectViewerImpl {...props} />
        <RestoreFocus />
      </Suspense>
    </SceneBoundary>
  );
}

export function ShelfView(props: ComponentProps<typeof ShelfViewImpl>) {
  const enabled = use3D();
  const light = usePerformanceMode();
  const generation = useRender3D((s) => s.generation);
  if (props.ambient && (!enabled || light)) return <AmbientShelf games={props.games} reduced={props.reduced} paused={props.paused} bare={props.bare} />;
  const flat = (
    <>
      <FlatShelf {...props} />
      <RestoreFocus />
    </>
  );
  if (!enabled) return flat;
  return (
    <SceneBoundary key={generation} fallback={flat}>
      <Suspense fallback={<SceneLoading label="Préparation de l'étagère…" />}>
        <ShelfViewImpl {...props} />
        <RestoreFocus />
      </Suspense>
    </SceneBoundary>
  );
}
