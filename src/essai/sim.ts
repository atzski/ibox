/**
 * Version d'essai Android sur PC (docs/ANDROID.md §20), fenêtre principale = écran du haut.
 *
 * - Écran du bas : une seconde fenêtre (`essai-bas`) affiche la vraie page `?screen=second`.
 *   Les commandes `second_screen_*` sont répondues ici comme le ferait `SecondScreen.kt`, l'état
 *   part par l'événement `essai://second-state` et les touchers reviennent par `essai://second-cmd`.
 * - Événements du plugin Android (`addPluginListener`) : gardés ici, déclenchés par la simulation.
 * - Disposition : les pages ont la taille qu'elles auraient sur l'appareil (densité d'Android),
 *   agrandies (zoom de la WebView) pour tenir sur l'écran du PC.
 *
 * Ne doit pas importer `@tauri-apps/api/core` (remplacé par `core.ts`, qui importe ce module).
 */
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow, LogicalPosition, LogicalSize } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { BOTTOM_LABEL, ESSAI, essaiDevice, essaiPrefs, pageSizes, PANEL_LABEL } from "./devices";

type Listener = (payload: unknown) => void;
const listeners = new Map<string, Set<Listener>>();
const SIMULATED_PLUGINS = new Set(["ibox-android", "ibox-apps", "ibox-ingame"]);

let enabled = true;
let yielded = false;
/** Écran du bas éteint (bouton de la console) ou débranché, choisis dans le panneau. */
let screenOff = false;
let unplugged = false;

const isMain = () => ESSAI && getCurrentWindow().label === "main";

function fire(key: string, payload: unknown) {
  listeners.get(key)?.forEach((cb) => cb(payload));
}

function secondStatus() {
  const device = essaiDevice();
  if (!device.bottom || unplugged) return { available: false, displays: [], enabled, active: false, surface: null, bridge: false, displayId: null, on: false, opening: false };
  const active = enabled && !yielded;
  const display = { id: 2, name: "Écran du bas", width: device.bottom.width, height: device.bottom.height, density: essaiPrefs().density, presentation: true, target: true };
  return { available: true, displays: [display], enabled, active, surface: active ? "activity" : null, bridge: true, displayId: 2, on: !screenOff, opening: false };
}

/** Rideau de la fenêtre du bas, comme ce que l'on verrait sur la console. */
function curtainOf(status: ReturnType<typeof secondStatus>) {
  const reason = unplugged ? "unplugged" : screenOff ? "dark" : !enabled ? "off" : yielded ? "emulator" : null;
  void emitTo(BOTTOM_LABEL, "essai://second-active", { active: status.active && !screenOff && !unplugged, reason });
}

/** Réponse simulée à une commande du cœur, ou `null` : la commande part au vrai cœur. */
export function simulate(cmd: string, args: unknown): Promise<unknown> | null {
  if (!isMain()) return null;
  const a = (args ?? {}) as Record<string, unknown>;
  switch (cmd) {
    case "second_screen_status":
      return Promise.resolve(secondStatus());
    case "second_screen_configure": {
      enabled = a.enabled !== false;
      yielded = a.yielded === true;
      const status = secondStatus();
      curtainOf(status);
      return Promise.resolve(status);
    }
    case "second_screen_push":
      void emitTo(BOTTOM_LABEL, "essai://second-state", String(a.state ?? "null"));
      return Promise.resolve(undefined);
  }
  return null;
}

/** Abonnement à un événement du plugin Android, simulé ; `null` pour les autres plugins. */
export function simulatedListener(plugin: string, event: string, cb: Listener) {
  if (!ESSAI || !SIMULATED_PLUGINS.has(plugin)) return null;
  const key = `${plugin}:${event}`;
  const set = listeners.get(key) ?? new Set<Listener>();
  set.add(cb);
  listeners.set(key, set);
  return { plugin, event, channelId: 0, unregister: async () => void set.delete(cb) };
}

const TITLE_BAR = 32;
const GAP = 8;
const PANEL = { width: 380, height: 640 };

/** Zoom des pages : choisi dans le panneau, sinon le plus grand qui tient sur l'écran du PC. */
export function essaiZoom(): number {
  const prefs = essaiPrefs();
  if (prefs.zoom > 0) return prefs.zoom;
  const { top, bottom } = pageSizes(prefs);
  const h = window.screen.availHeight - GAP * 2 - TITLE_BAR * (bottom ? 2 : 1) - (bottom ? GAP : 0);
  const w = window.screen.availWidth - PANEL.width - GAP * 4;
  const fit = Math.min(h / (top.height + (bottom?.height ?? 0)), w / Math.max(top.width, bottom?.width ?? 0));
  return Math.max(0.5, Math.min(2, Math.floor(fit * 20) / 20));
}

/** Fenêtre principale : disposition, fenêtres de l'écran du bas et du panneau, ordres du panneau. */
export async function startEssaiMain() {
  const prefs = essaiPrefs();
  const device = essaiDevice(prefs);
  const { top, bottom } = pageSizes(prefs);
  const zoom = essaiZoom();
  localStorage.setItem("ibox.essai.zoom", String(zoom));

  void listen<string>("essai://second-cmd", (e) => {
    try {
      const command = JSON.parse(e.payload) as { type?: string };
      fire("ibox-android:second", { type: "command", command });
      // « Revenir à iBox » : sur la console, iBox repasse devant et la partie se termine
      if (command.type === "return") void (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string) => Promise<unknown> } }).__TAURI_INTERNALS__.invoke("essai_game_end");
    } catch {
      /* toucher illisible : ignoré */
    }
  });
  // seulement les rechargements adressés à cette fenêtre : sans cible, `listen` reçoit aussi celui
  // envoyé à l'écran du bas (plus bas) et la page se rechargeait en boucle dès que l'écran du bas existait
  void listen("essai://reload", () => window.location.reload(), { target: "main" });
  // écran du bas éteint ou débranché (panneau) : Android préviendrait par `second` `{type: "displays"}`
  void listen<{ off?: boolean; unplugged?: boolean }>("essai://second-power", (e) => {
    if (e.payload.off !== undefined) screenOff = e.payload.off;
    if (e.payload.unplugged !== undefined) unplugged = e.payload.unplugged;
    const status = secondStatus();
    curtainOf(status);
    fire("ibox-android:second", { type: "displays", status });
  });
  void listen("essai://setup", async () => {
    const { useSettings } = await import("@/services/settings");
    useSettings.getState().set("setupDone", false);
    window.setTimeout(() => window.location.reload(), 200);
  });

  const win = getCurrentWindow();
  const topSize = { width: Math.round(top.width * zoom), height: Math.round(top.height * zoom) };
  const x = GAP;
  await getCurrentWebview().setZoom(zoom).catch(() => undefined);
  await win.setTitle(`iBox - essai Android : ${device.name}${bottom ? " (écran du haut)" : ""}`).catch(() => undefined);
  await win.setSize(new LogicalSize(topSize.width, topSize.height)).catch(() => undefined);
  await win.setPosition(new LogicalPosition(x, GAP)).catch(() => undefined);

  const existingBottom = await WebviewWindow.getByLabel(BOTTOM_LABEL);
  if (!bottom) {
    await existingBottom?.close();
  } else {
    const size = { width: Math.round(bottom.width * zoom), height: Math.round(bottom.height * zoom) };
    const pos = { x: x + Math.round((topSize.width - size.width) / 2), y: GAP + TITLE_BAR + topSize.height + GAP };
    if (existingBottom) {
      await existingBottom.setSize(new LogicalSize(size.width, size.height));
      await existingBottom.setPosition(new LogicalPosition(pos.x, pos.y));
      await emitTo(BOTTOM_LABEL, "essai://reload", null);
    } else {
      new WebviewWindow(BOTTOM_LABEL, {
        url: "index.html?screen=second",
        title: `iBox - essai Android : ${device.name} (écran du bas)`,
        width: size.width,
        height: size.height,
        x: pos.x,
        y: pos.y,
        resizable: false,
        maximizable: false,
        focus: false,
      });
    }
  }

  const panelPos = { x: x + topSize.width + GAP * 2, y: GAP };
  const existingPanel = await WebviewWindow.getByLabel(PANEL_LABEL);
  if (existingPanel) await existingPanel.setPosition(new LogicalPosition(panelPos.x, panelPos.y));
  else
    new WebviewWindow(PANEL_LABEL, {
      url: "index.html?essai=panneau",
      title: "Simulation Android",
      width: PANEL.width,
      height: PANEL.height,
      x: panelPos.x,
      y: panelPos.y,
      focus: false,
    });
}

/** Fenêtres annexes : se ferment avec la fenêtre principale. */
export function closeWithMain() {
  window.setInterval(() => {
    void WebviewWindow.getByLabel("main").then((main) => {
      if (!main) void getCurrentWindow().close();
    });
  }, 2000);
}
