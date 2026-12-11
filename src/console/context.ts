import { create } from "zustand";
import type { ConsolePlace, SecondContext } from "@/components/second/model";

/**
 * Ce que vise l'écran du haut de l'interface console (règle du miroir, docs/ANDROID-INTERFACE.md
 * §2.1). Les écrans le déclarent sur leurs éléments (`{...cx({ kind: "game", gameId })}`) ; la
 * coquille le lit au focus, ou retombe sur le lieu courant. L'écran du bas le recevra au lot 3.
 */
export const useConsoleContext = create<{ ctx: SecondContext }>(() => ({ ctx: { kind: "place", place: "home" } }));

export function setConsoleContext(ctx: SecondContext): void {
  const prev = useConsoleContext.getState().ctx;
  if (JSON.stringify(prev) !== JSON.stringify(ctx)) useConsoleContext.setState({ ctx });
}

/** Attribut à poser sur un élément visable : son contexte pour l'écran du bas. */
export const cx = (ctx: SecondContext): { "data-cx": string } => ({ "data-cx": JSON.stringify(ctx) });

/** Contexte porté par un élément (ou son plus proche parent qui en déclare un). */
export function contextOf(el: Element | null, place: ConsolePlace): SecondContext {
  const raw = el?.closest<HTMLElement>("[data-cx]")?.dataset.cx;
  if (raw) {
    try {
      return JSON.parse(raw) as SecondContext;
    } catch {
      /* contexte illisible : celui du lieu */
    }
  }
  return { kind: "place", place };
}
