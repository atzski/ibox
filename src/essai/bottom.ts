/**
 * Version d'essai Android sur PC : fenêtre de l'écran du bas (`essai-bas`). Remplace le pont
 * natif `IboxSecond` de `SecondScreen.kt` par des événements Tauri vers la fenêtre principale.
 */
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { closeWithMain } from "./sim";
import { BOTTOM_LABEL } from "./devices";

const REASONS: Record<string, string> = {
  off: "Écran du bas éteint (réglage d'iBox).",
  emulator: "Écran du bas laissé à l'émulateur (jeu DS ou 3DS).",
  dark: "Écran du bas éteint (bouton de la console) : le menu revient en haut.",
  unplugged: "Écran du bas débranché : le menu revient en haut.",
};

function curtain(active: boolean, reason: string | null) {
  let el = document.getElementById("essai-rideau");
  if (active) return el?.remove();
  if (!el) {
    el = document.createElement("div");
    el.id = "essai-rideau";
    el.style.cssText = "position:fixed;inset:0;z-index:99999;background:#000;color:#8a8f98;display:flex;align-items:center;justify-content:center;text-align:center;padding:24px;font:14px system-ui,sans-serif";
    document.body.appendChild(el);
  }
  el.textContent = (reason && REASONS[reason]) || "Écran du bas inactif.";
}

export function startEssaiBottom() {
  // menu en jeu (§36) : sur PC, une partie RetroArch simulée ; les actions répondent comme le natif
  let playing = false;
  window.IboxSecond = {
    send: (json: string) => {
      const cmd = JSON.parse(json) as { type?: string; action?: string };
      if (cmd.type === "ingame") {
        if (cmd.action === "quit") return void emitTo("main", "essai://second-cmd", JSON.stringify({ type: "return" }));
        return void window.setTimeout(() => window.__iboxSecond?.({ __ingame: { action: cmd.action, ok: true } } as never), 300);
      }
      void emitTo("main", "essai://second-cmd", json);
    },
    state: () => "null",
    control: () => JSON.stringify({ playing, retroarch: playing }),
  };
  void listen<string>("essai://second-state", (e) => {
    try {
      const state = JSON.parse(e.payload);
      if (state && typeof state === "object" && "phase" in state) playing = state.phase === "playing";
      window.__iboxSecond?.(state);
    } catch {
      /* état illisible : ignoré */
    }
  });
  void listen<{ active: boolean; reason: string | null }>("essai://second-active", (e) => curtain(e.payload.active, e.payload.reason));
  void listen("essai://reload", () => window.location.reload(), { target: BOTTOM_LABEL });
  const zoom = Number(localStorage.getItem("ibox.essai.zoom")) || 1;
  void getCurrentWebview().setZoom(zoom).catch(() => undefined);
  closeWithMain();
}
