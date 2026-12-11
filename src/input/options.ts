import { useEffect, useRef } from "react";
import { create } from "zustand";
import type { IconName } from "@/components/ui/Icon";

/**
 * Y (△, X sur une manette Nintendo ; touche F au clavier) : les options de l'élément choisi, toujours
 * dans le même petit menu (docs/design/touches-manette.md §3). L'élément donne les siennes (favori,
 * retourner le boîtier, taille, retirer) ; l'écran ajoute les siennes (vue de la bibliothèque, au
 * hasard, la place), présentes quel que soit l'élément choisi. Une option qui détruit (`danger`)
 * demande un second appui.
 */
export interface OptionItem {
  id: string;
  label: string;
  icon?: IconName;
  run: () => void;
  danger?: boolean;
}

interface OpenMenu {
  anchor: HTMLElement;
  title: string;
  items: OptionItem[];
}

export const useOptions = create<{ open: OpenMenu | null }>(() => ({ open: null }));

type ScreenOptions = () => OptionItem[];
const screens: ScreenOptions[] = [];

/** Options de l'écran : la dernière inscrite a la main (comme `onBack`). */
export function registerScreenOptions(fn: ScreenOptions): () => void {
  screens.push(fn);
  return () => {
    const i = screens.lastIndexOf(fn);
    if (i >= 0) screens.splice(i, 1);
  };
}

export function screenOptions(): OptionItem[] {
  return screens.at(-1)?.() ?? [];
}

/** Ce que montre le menu : les options de l'élément, puis celles de l'écran (sans doublon). */
export function mergeOptions(own: OptionItem[], screen: OptionItem[]): OptionItem[] {
  const ids = new Set(own.map((o) => o.id));
  return [...own, ...screen.filter((o) => !ids.has(o.id))];
}

/** Ouvre le menu contre `anchor`. Rien à proposer : renvoie faux (l'appel joue le son de butée). */
export function openOptions(anchor: HTMLElement | null, title: string, own: OptionItem[] = []): boolean {
  const items = mergeOptions(own, screenOptions());
  if (!anchor || !items.length) return false;
  useOptions.setState({ open: { anchor, title, items } });
  return true;
}

export function closeOptions(): void {
  useOptions.setState({ open: null });
}

/** Options d'un écran, tant que `enabled` (lit toujours la dernière version de `fn`). */
export function useScreenOptions(fn: ScreenOptions, enabled = true): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => (enabled ? registerScreenOptions(() => ref.current()) : undefined), [enabled]);
}
