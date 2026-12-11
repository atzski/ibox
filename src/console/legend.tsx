import { useEffect } from "react";
import { create } from "zustand";
import { PadGlyph, type PadKey } from "@/components/shell/PadGlyph";
import { useSettings } from "@/services/settings";
import { useGamepad } from "@/input/gamepad";

/**
 * Légende des boutons, en bas à droite de l'écran du haut (docs/ANDROID-INTERFACE.md §2.3) :
 * trois ou quatre entrées au plus, un mot chacune. Les boutons portent les lettres de la manette en
 * main ; sans manette, ils sont dessinés par position (losange générique de `PadGlyph`).
 */
export interface LegendItem {
  /** Bouton, ou paire (L1 et R1). */
  k: PadKey | [PadKey, PadKey];
  label: string;
}

const useLegendStore = create<{ items: LegendItem[] | null }>(() => ({ items: null }));

/** Légende de l'écran affiché (remplace celle du lieu tant qu'il est monté). */
export function useLegend(items: LegendItem[] | null): void {
  const key = JSON.stringify(items);
  useEffect(() => {
    if (!items) return;
    useLegendStore.setState({ items });
    return () => {
      if (useLegendStore.getState().items === items) useLegendStore.setState({ items: null });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

export const MAX_LEGEND = 4;

export function Legend({ fallback }: { fallback: LegendItem[] }) {
  const own = useLegendStore((s) => s.items);
  const side = useSettings((s) => s.gamepadConfirm);
  // lettres de la manette en main (manette intégrée comprise) ; sans manette, losange par position
  const family = useGamepad((s) => (s.connected ? s.family : "generic"));
  const items = (own ?? fallback).slice(0, MAX_LEGEND);
  return (
    <div className="ibx-c-legend" aria-hidden>
      {items.map((it) => (
        <span key={it.label} className="ibx-c-legend-item">
          {(Array.isArray(it.k) ? it.k : [it.k]).map((k) => (
            <PadGlyph key={k} k={k} family={family} side={side} size={22} />
          ))}
          {it.label}
        </span>
      ))}
    </div>
  );
}
