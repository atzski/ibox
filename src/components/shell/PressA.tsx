import { useEffect, useState } from "react";
import { calibrateA, detectFamily, padProbe, useGamepad } from "@/input/gamepad";
import { NATIVE_INDEX_BASE } from "@/input/nativePad";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";
import { PadGlyph } from "./PadGlyph";

/**
 * « Appuyez sur A » (docs/design/touches-manette.md §3.1) : deux appuis du même bouton disent à iBox
 * où est le bouton marqué A, quel que soit le réglage du fabricant (codes par lettre ou par position).
 * Les appuis écoutés ne valident rien. `listening` : écoute tant qu'il est vrai.
 */
export function usePressA(listening: boolean): { done: boolean; again: boolean; restart: () => void } {
  const [done, setDone] = useState(false);
  const [again, setAgain] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!listening || done) return;
    // deux appuis du même bouton : un B pressé par réflexe (« revenir ») ne fait pas de B le bouton qui valide
    let first: number | null = null;
    const onFace: NonNullable<typeof padProbe.onFace> = (pressed, pad) => {
      if (first !== pressed) {
        first = pressed;
        sound.play("move");
        setAgain(true);
        padProbe.onFace = onFace;
        return;
      }
      const relayedGeneric = pad.index >= NATIVE_INDEX_BASE && detectFamily(pad.id) === "generic";
      const next = calibrateA(pad.family, pressed, relayedGeneric);
      const { set } = useSettings.getState();
      if (next.padCodes) set("padCodes", next.padCodes);
      set("gamepadConfirm", next.gamepadConfirm);
      sound.play("select");
      setAgain(false);
      setDone(true);
    };
    padProbe.onFace = onFace;
    return () => {
      if (padProbe.onFace === onFace) padProbe.onFace = null;
    };
  }, [listening, round, done]);
  return { done, again, restart: () => { setDone(false); setAgain(false); setRound((r) => r + 1); } };
}

/** Invite et réponse : le bouton A de la manette, puis « A valide, B revient ». */
export function PressAPrompt({ done, again = false }: { done: boolean; again?: boolean }) {
  const { family, connected } = useGamepad();
  const side = useSettings((s) => s.gamepadConfirm);
  return (
    <div className="flex items-center gap-4" aria-live="polite">
      <span className={`grid size-14 shrink-0 place-items-center rounded-2xl ${done ? "bg-mint" : "bg-cream-deep animate-pulse"}`}>
        {done ? <PadGlyph k="confirm" family={family} side={side} /> : <span className="text-[1.5rem] font-extrabold text-ink">A</span>}
      </span>
      <div className="min-w-0">
        <p className="font-bold text-ink">{done ? "C'est noté" : again ? "Encore une fois" : "Appuyez sur A"}</p>
        <p className="text-[0.85rem] font-semibold text-ink-soft">
          {done ? (
            <span className="inline-flex items-center gap-1.5">
              <PadGlyph k="confirm" family={family} side={side} /> valide, <PadGlyph k="back" family={family} side={side} /> revient
            </span>
          ) : connected ? (
            "Le bouton marqué A sur votre console"
          ) : (
            "Appuyez sur le bouton marqué A de la manette"
          )}
        </p>
      </div>
    </div>
  );
}
