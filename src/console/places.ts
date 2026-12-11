import { create } from "zustand";
import type { ConsolePlace } from "@/components/second/model";
import type { IconName } from "@/components/ui/Icon";
import type { SoundCue } from "@/services/sound";

/** Les quatre lieux : icône, mot, son d'arrivée (docs/ANDROID-INTERFACE.md §2.2). */
export const PLACES: Record<ConsolePlace, { label: string; icon: IconName; cue: SoundCue }> = {
  home: { label: "Accueil", icon: "home", cue: "home" },
  library: { label: "Jeux", icon: "shelf", cue: "open" },
  search: { label: "Chercher", icon: "search", cue: "search" },
  settings: { label: "Réglages", icon: "gear", cue: "settings" },
};

/** Petite annonce en haut de l'écran (vue changée, tri, temps gagné au retour d'une partie). */
export interface ConsoleToast {
  id: number;
  icon: IconName;
  text: string;
}

export const useConsoleToast = create<{ toast: ConsoleToast | null }>(() => ({ toast: null }));

let toastSeq = 0;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function consoleToast(icon: IconName, text: string): void {
  const toast = { id: ++toastSeq, icon, text };
  useConsoleToast.setState({ toast });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => useConsoleToast.getState().toast?.id === toast.id && useConsoleToast.setState({ toast: null }), 2600);
}
