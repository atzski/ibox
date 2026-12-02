import { useRef, type WheelEvent } from "react";

/** Durée d'une page qui glisse : un pavé tactile envoie des dizaines d'évènements pour un seul geste. */
const TURN_MS = 380;

/** Molette sur un accueil en pages : une page par geste, pas une par évènement. */
export function useWheelTurn(turn: (delta: 1 | -1) => void): (e: WheelEvent) => void {
  const last = useRef(0);
  return (e) => {
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(d) <= 30 || e.timeStamp - last.current < TURN_MS) return;
    last.current = e.timeStamp;
    turn(d > 0 ? 1 : -1);
  };
}
