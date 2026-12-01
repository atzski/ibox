import { createContext } from "react";
import { create } from "zustand";
import type { Game } from "@/domain/types";
import type { CaseSpec } from "./cases/caseSpecs";
import { startFlight, type ScreenPose } from "./handoff";

/**
 * Jaquettes 3D des cases Jeu de l'accueil : le vrai boîtier du jeu, dans une seule scène WebGL
 * partagée (`scenes/JacketStage.tsx`) posée par-dessus la grille, au lieu d'un contexte par case
 * (le navigateur n'en garde qu'une poignée ; au-delà il coupe les plus anciens).
 *
 * Chaque case inscrit ici son emplacement (`el`, un élément du DOM à la taille de la face avant) ;
 * la scène y place le boîtier à chaque image, d'après sa place à l'écran, et y publie sa pose
 * (`pose`) pour le vol jusqu'à la fiche. Rien de Three.js ici : l'accueil l'importe sans charger
 * la 3D.
 */
export interface StageJacket {
  key: number;
  game: Game;
  /** emplacement de la face avant (le boîtier y est cadré au repos) */
  el: HTMLElement;
  /** élément survolé ou focalisé qui fait s'avancer le boîtier (la case) */
  host: HTMLElement | null;
  /** la scène montre ce boîtier (vrai) ou ne le montre plus (faux) : la case retire ou remet son image */
  setLive: (live: boolean) => void;
  /** dernière pose à l'écran, écrite par la scène à chaque image */
  pose: ScreenPose | null;
  spec: CaseSpec | null;
}

/**
 * `onScreen` : jaquettes à l'écran (ou presque) ; aucune, la scène ne dessine plus rien.
 * `scrolling` : l'accueil défile ; les cases montrent leur jaquette à plat, la scène ne dessine rien.
 */
export const useJacketStage = create<{ jackets: StageJacket[]; onScreen: number; scrolling: boolean }>(() => ({ jackets: [], onScreen: 0, scrolling: false }));

/**
 * Défilement de l'accueil : le navigateur fait glisser les cases sur le compositeur, à la fréquence de
 * l'écran, alors que la scène replace ses boîtiers au mieux une image plus tard (et au plafond du
 * profil graphique) : ils traînaient derrière leur case et saccadaient (1.0.45). Pendant le
 * défilement, chaque case reprend donc sa jaquette à plat (qui défile avec elle) et la scène se
 * vide ; à l'arrêt, le boîtier repart de face exactement sur l'image, sans saut.
 */
const SCROLL_SETTLE_MS = 180;
let scrollTimer = 0;
function onScroll(e: Event): void {
  const t = e.target;
  const box = t instanceof Document ? t.documentElement : t instanceof Element ? t : null;
  if (!box) return;
  const { jackets, scrolling } = useJacketStage.getState();
  if (!jackets.some((j) => box.contains(j.el))) return;
  if (!scrolling) {
    // tout de suite (avant la prochaine image) : l'image de chaque case revient sans fondu
    for (const j of jackets) j.setLive(false);
    useJacketStage.setState({ scrolling: true });
  }
  window.clearTimeout(scrollTimer);
  scrollTimer = window.setTimeout(() => useJacketStage.setState({ scrolling: false }), SCROLL_SETTLE_MS);
}
let listening = false;
function listenScroll(on: boolean): void {
  if (on === listening || typeof document === "undefined") return;
  listening = on;
  if (on) document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  else {
    document.removeEventListener("scroll", onScroll, { capture: true });
    window.clearTimeout(scrollTimer);
    useJacketStage.setState({ scrolling: false });
  }
}

let next = 1;
const seen = new Set<Element>();
const watch: IntersectionObserver | null = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (e.isIntersecting) seen.add(e.target);
    else seen.delete(e.target);
  }
  useJacketStage.setState({ onScreen: seen.size });
}, { rootMargin: "25% 0px" });

/** Inscrit une jaquette ; renvoie de quoi la retirer. */
export function registerJacket(j: Omit<StageJacket, "key" | "pose" | "spec">): () => void {
  const entry: StageJacket = { ...j, key: next++, pose: null, spec: null };
  useJacketStage.setState((s) => ({ jackets: [...s.jackets, entry] }));
  listenScroll(true);
  // sans IntersectionObserver (tests), la jaquette compte comme visible
  if (watch) watch.observe(j.el);
  else useJacketStage.setState((s) => ({ onScreen: s.onScreen + 1 }));
  return () => {
    entry.setLive(false);
    if (watch) {
      watch.unobserve(j.el);
      seen.delete(j.el);
    }
    useJacketStage.setState((s) => ({ jackets: s.jackets.filter((o) => o !== entry), onScreen: watch ? seen.size : Math.max(0, s.onScreen - 1) }));
    if (useJacketStage.getState().jackets.length === 0) listenScroll(false);
  };
}

/**
 * Ouverture de la fiche depuis une case : son boîtier s'envole jusqu'à la visionneuse (couche
 * `FlightLayer`, comme depuis l'étagère). Faux si la scène ne le montre pas encore.
 */
export function flyJacket(gameId: string): boolean {
  const j = useJacketStage.getState().jackets.find((o) => o.game.id === gameId && o.pose && o.spec);
  if (!j?.pose || !j.spec) return false;
  startFlight(j.game, j.spec, j.pose);
  return true;
}

/** Vrai sous un accueil qui monte la scène des jaquettes (la grille en cases). */
export const JacketStageContext = createContext(false);
