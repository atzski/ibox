import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { sound } from "@/services/sound";
import { IngameMenu, type IngameState } from "./IngameMenu";

interface OverlayState { ingame?: IngameState | null; hasShot: boolean; clipSeconds: number; clipMax?: number; clips: boolean }

/**
 * Fenêtre `overlay` par-dessus le jeu : le menu en jeu (bouton Guide, PS, Home, ou Alt+X), seul
 * overlay en jeu d'iBox. L'image du jeu est déjà figée à l'ouverture. Sans partie en cours,
 * rien à montrer : la fenêtre se referme.
 */
export function OverlayWindow() {
  const [state, setState] = useState<OverlayState | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [opened, setOpened] = useState(0);

  const refresh = useCallback(async () => {
    setOpened((n) => n + 1);
    const s = await invoke<OverlayState>("overlay_state").catch(() => null);
    setState(s);
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
    if (!s?.ingame) {
      void invoke("overlay_close").catch(() => undefined);
      return;
    }
    if (s.hasShot) {
      const bytes = await invoke<ArrayBuffer>("overlay_preview").catch(() => null);
      if (bytes) setPreview(URL.createObjectURL(new Blob([bytes], { type: "image/png" })));
    }
    sound.play("open");
  }, []);

  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    // iBox ne montre la fenêtre qu'après ce signal : jamais de calque invisible qui prend les clics
    const off = listen("overlay-open", () => void refresh());
    void off.then(() => invoke("overlay_ready")).catch(() => undefined);
    return () => void off.then((f) => f());
  }, [refresh]);

  // Ouverture dessinée : iBox rend la souris à la fenêtre (sans ce signal, il la retire)
  useEffect(() => {
    if (!opened) return;
    const id = requestAnimationFrame(() => void invoke("overlay_shown").catch(() => undefined));
    return () => cancelAnimationFrame(id);
  }, [opened]);

  if (!state?.ingame) return null;
  const clip = state.clips ? { seconds: Math.max(0, Math.min(state.clipMax ?? 30, state.clipSeconds)) } : null;
  return <IngameMenu key={opened} game={state.ingame} preview={preview} hasShot={state.hasShot} clip={clip} />;
}
