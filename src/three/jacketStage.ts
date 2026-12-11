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

/** `onScreen` : jaquettes à l'écran (ou presque) ; aucune, la scène ne dessine plus rien. */
export const useJacketStage = create<{ jackets: StageJacket[]; onScreen: number }>(() => ({ jackets: [], onScreen: 0 }));

let next = 1;
const seen = new Set<Element>();
const watch: IntersectionObserver | null = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (e.isIntersecting) seen.add(e.target);
    else seen.delete(e.target);
  }
  useJacketStage.setState({ onScreen: seen.size });
}, { rootMargin: "25% 0px" });

/** Inscription d'une jaquette : la retirer, ou lui passer la version relue de son jeu. */
export interface JacketHandle {
  release: () => void;
  /**
   * Même jeu, objet relu (bibliothèque rechargée : synchro, jaquettes, écran du bas qui suit le
   * haut). Le boîtier reste celui de la scène, sans être recréé : il garde sa pose, sa vie et ses
   * textures (repeintes seulement si les images du jeu ont changé).
   */
  update: (game: Game) => void;
}

/** Inscrit une jaquette. */
export function registerJacket(j: Omit<StageJacket, "key" | "pose" | "spec">): JacketHandle {
  const entry: StageJacket = { ...j, key: next++, pose: null, spec: null };
  useJacketStage.setState((s) => ({ jackets: [...s.jackets, entry] }));
  // sans IntersectionObserver (tests), la jaquette compte comme visible
  if (watch) watch.observe(j.el);
  else useJacketStage.setState((s) => ({ onScreen: s.onScreen + 1 }));
  return {
    release: () => {
      entry.setLive(false);
      if (watch) {
        watch.unobserve(j.el);
        seen.delete(j.el);
      }
      useJacketStage.setState((s) => ({ jackets: s.jackets.filter((o) => o !== entry), onScreen: watch ? seen.size : Math.max(0, s.onScreen - 1) }));
    },
    update: (game) => {
      if (entry.game === game) return;
      entry.game = game;
      // même entrée (même clé, rien n'est remonté) ; la scène se redessine avec le jeu relu
      useJacketStage.setState((s) => ({ jackets: [...s.jackets] }));
    },
  };
}

/**
 * Ouverture de la fiche depuis une case : son boîtier s'envole jusqu'à la visionneuse (couche
 * `FlightLayer`, comme depuis l'étagère). Faux si la scène ne le montre pas encore.
 */
export function flyJacket(gameId: string): boolean {
  const j = useJacketStage.getState().jackets.find((o) => o.game.id === gameId && o.pose && o.spec);
  if (!j?.pose || !j.spec) return false;
  return startFlight(j.game, j.spec, j.pose);
}

/** Vrai sous un accueil qui monte la scène des jaquettes (la grille en cases). */
export const JacketStageContext = createContext(false);
