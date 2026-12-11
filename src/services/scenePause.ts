/**
 * Pause des scènes 3D (étagère, jaquettes de l'accueil).
 *
 * - `paused` : session Remote Play d'invité. WebCodecs rend ses images sur le fil principal, que la
 *   scène 3D affame (3 im/s dans l'aperçu Steam Deck, voir docs/STEAMDECK.md §12 D3). Sous Windows,
 *   cela libère aussi le GPU pour le décodage WebRTC.
 * - `covers` : fenêtres (`ui/Modal`) ouvertes par-dessus. Sous le voile, la scène garde sa dernière
 *   image au lieu de se redessiner pour rien (docs/design/fluidite-android.md).
 */
import { create } from "zustand";

export const useScenePause = create<{ paused: boolean; covers: number }>(() => ({ paused: false, covers: 0 }));

/** Les scènes doivent-elles s'arrêter (Remote Play, ou une fenêtre par-dessus) ? Sélecteur. */
export const scenesHeld = (s: { paused: boolean; covers: number }): boolean => s.paused || s.covers > 0;

/** Une fenêtre couvre l'écran : les scènes s'arrêtent jusqu'à l'appel de la fonction rendue. */
export function coverScenes(): () => void {
  useScenePause.setState((s) => ({ covers: s.covers + 1 }));
  let done = false;
  return () => {
    if (done) return;
    done = true;
    useScenePause.setState((s) => ({ covers: Math.max(0, s.covers - 1) }));
  };
}
