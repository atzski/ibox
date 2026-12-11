/**
 * Accueil de l'écran du bas (deux écrans, accueil en bas, docs/ANDROID.md §34) : la vraie grille
 * de l'accueil d'iBox tourne dans la page du bas, qui n'a pas d'IPC (§10.3). Ce module lui donne
 * ce qui lui manque, par le chemin de l'écran du bas (`IboxSecond.send` vers le haut, messages de
 * passage `__ipc` / `__key` vers le bas) :
 *
 * - appels à iBox (`invoke`) relayés par la fenêtre du haut, qui garde la base et Rust ;
 * - pages et parties ouvertes en haut (fiche, bibliothèque, Jouer) : rien ne s'ouvre en bas ;
 * - réglages changés ici, relus en haut ;
 * - manette : elle reste sur l'écran du haut (la fenêtre du bas ne prend jamais le focus), qui
 *   rejoue ses touches ici ; l'élément choisi est marqué à la main (`data-remote-focus`), puisque
 *   `:focus` ne s'applique pas dans une page sans focus, et annoncé en haut.
 *
 * Version d'essai sur PC : la fenêtre du bas a déjà l'IPC de Tauri, le relais des appels se retire.
 */
import type { SecondCommand, SecondTransient } from "./model";
import { CUSTOMIZE_HOME } from "@/app/homeTab";

interface Internals {
  invoke: (cmd: string, args?: unknown, options?: unknown) => Promise<unknown>;
  transformCallback: (cb?: (r: unknown) => void, once?: boolean) => number;
  unregisterCallback: (id: number) => void;
  convertFileSrc: (path: string, protocol?: string) => string;
  metadata: { currentWindow: { label: string }; currentWebview: { label: string; windowLabel: string } };
  plugins: Record<string, unknown>;
}

/** Événement de `window` : la recherche s'ouvre sur l'accueil du bas (Select, menu rapide, §43). */
export const BOTTOM_SEARCH = "ibox:bottom-search";

export function remoteSend(cmd: SecondCommand): void {
  window.IboxSecond?.send(JSON.stringify(cmd));
}

// ——— Appels relayés ———

const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void; timer: number }>();
let nextId = 1;

/** Appels qui n'ont pas de sens ici : événements de Tauri (aucun n'arrive en bas). */
function localAnswer(cmd: string): { value: unknown } | null {
  if (cmd.startsWith("plugin:event|")) return { value: 0 };
  if (cmd.startsWith("plugin:window|") || cmd.startsWith("plugin:webview|")) return { value: null };
  return null;
}

/** Installe le relais des appels (une fois) ; sans effet si la page a déjà l'IPC de Tauri. */
export function installRemoteIpc(): void {
  if ("__TAURI_INTERNALS__" in window) return;
  const callbacks = new Map<number, (r: unknown) => void>();
  const internals: Internals = {
    invoke(cmd, args) {
      const local = localAnswer(cmd);
      if (local) return Promise.resolve(local.value);
      return new Promise((resolve, reject) => {
        const id = nextId++;
        // une réponse qui n'arrive pas (haut occupé, écran rebranché) ne bloque pas l'accueil
        const timer = window.setTimeout(() => {
          if (waiting.delete(id)) reject(new Error(`second screen: no reply to ${cmd}`));
        }, 30_000);
        waiting.set(id, { resolve, reject, timer });
        remoteSend({ type: "ipc", id, cmd, args: (args ?? undefined) as Record<string, unknown> | undefined });
      });
    },
    transformCallback(cb) {
      const id = nextId++;
      if (cb) callbacks.set(id, cb);
      return id;
    },
    unregisterCallback(id) {
      callbacks.delete(id);
    },
    // mêmes adresses que la fenêtre du haut (Android : http://asset.localhost/…), servies par le
    // même gestionnaire de Tauri (`AssetBridge` de `SecondScreen.kt`)
    convertFileSrc(path, protocol = "asset") {
      return `${location.protocol}//${protocol}.localhost/${encodeURIComponent(path)}`;
    },
    metadata: { currentWindow: { label: "second" }, currentWebview: { label: "second", windowLabel: "second" } },
    plugins: {},
  };
  (window as unknown as { __TAURI_INTERNALS__: Internals }).__TAURI_INTERNALS__ = internals;
}

// ——— Messages de passage (haut → bas) ———

/** Touche de la manette rejouée ici, comme `perform` de `input/gamepad.ts` sur l'écran du haut. */
function replayKey(key: string): void {
  let target = (document.activeElement as HTMLElement | null) ?? document.body;
  document.documentElement.dataset.input = "keyboard";
  // plus rien de choisi (fenêtre refermée, élément retiré) : la croix revient sur la dernière case,
  // sinon sur le premier élément de l'accueil ; ce premier appui la montre seulement
  if ((target === document.body || !target.isConnected) && (key === "Enter" || key.startsWith("Arrow"))) {
    const back = lastChoice();
    if (!back) return;
    back.focus({ preventScroll: false });
    if (key !== "Enter") return;
    target = back;
  }
  if (key === "Enter") {
    if (target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement) return target.click();
    if (target instanceof HTMLInputElement && (target.type === "checkbox" || target.type === "radio")) return target.click();
    if (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && !["button", "range", "checkbox", "radio"].includes(target.type))) {
      window.dispatchEvent(new CustomEvent("ibox:pad-keyboard", { detail: target }));
      return;
    }
  }
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

/** Un fichier relayé arrive en base64 (`runRemoteIpc`) : il redevient un ArrayBuffer. */
function decodeBytes(value: unknown): unknown {
  if (!value || typeof value !== "object" || !("__bytes" in value)) return value;
  const bin = atob(String((value as { __bytes: unknown }).__bytes));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** Traite un message de passage ; `true` s'il en était un. */
export function handleTransient(msg: SecondTransient): boolean {
  if ("__ipc" in msg) {
    const w = waiting.get(msg.__ipc);
    if (!w) return true;
    waiting.delete(msg.__ipc);
    window.clearTimeout(w.timer);
    if (msg.ok) w.resolve(decodeBytes(msg.value));
    else w.reject(msg.error ?? "erreur");
    return true;
  }
  if ("__key" in msg) {
    replayKey(msg.__key);
    return true;
  }
  if ("__shot" in msg) {
    void shootForTop(msg.__shot);
    return true;
  }
  if ("__search" in msg) {
    // Select ou menu rapide en haut : la recherche de l'accueil du bas s'ouvre (§43)
    window.dispatchEvent(new CustomEvent(BOTTOM_SEARCH));
    return true;
  }
  if ("__edit" in msg) {
    // l'accueil du bas (`NavView`) ouvre sa personnalisation
    window.dispatchEvent(new CustomEvent(CUSTOMIZE_HOME));
    return true;
  }
  return false;
}

/** Photo de l'accueil du bas, demandée par la fenêtre du haut (partage sur le mur, §39). */
async function shootForTop(id: number) {
  try {
    const { photographPage, toBase64 } = await import("@/services/homePhoto");
    const { preview, thumb } = await photographPage();
    remoteSend({ type: "shot", id, preview: toBase64(preview), thumb: toBase64(thumb) });
  } catch (e) {
    remoteSend({ type: "shot", id, error: String((e as { message?: string })?.message ?? e).slice(0, 300) });
  }
}

// ——— Élément choisi (focus sans focus) ———

/** Case de l'accueil où est l'élément choisi (d'où part une étagère ouverte en haut). */
export function markedTile(): string | undefined {
  return marked?.closest<HTMLElement>("[data-tile-box]")?.dataset.tileBox;
}

let marked: HTMLElement | null = null;
/** Case de l'accueil du dernier élément choisi (il peut avoir disparu depuis). */
let lastTile: string | undefined;

function lastChoice(): HTMLElement | null {
  if (marked?.isConnected && !marked.closest('[aria-modal="true"]')) return marked;
  const box = lastTile ? Array.from(document.querySelectorAll<HTMLElement>("[data-tile-box]")).find((el) => el.dataset.tileBox === lastTile) : null;
  return box?.querySelector<HTMLElement>("[data-focusable], button") ?? document.querySelector<HTMLElement>("[data-nav-main] [data-focusable]");
}
let reportTimer: number | undefined;
let lastReport = "";

function report(el: HTMLElement) {
  window.clearTimeout(reportTimer);
  reportTimer = window.setTimeout(() => {
    const tileId = el.closest<HTMLElement>("[data-tile-box]")?.dataset.tileBox;
    const focusId = el.closest<HTMLElement>("[data-focus-id]")?.dataset.focusId ?? "";
    const gameId = focusId.startsWith("game:") ? focusId.slice(5) : undefined;
    const key = `${tileId ?? ""}|${gameId ?? ""}`;
    if (key === lastReport) return;
    lastReport = key;
    remoteSend({ type: "split", action: "focus", tileId, gameId });
  }, 60);
}

function mark(el: HTMLElement) {
  if (marked === el) return;
  marked?.removeAttribute("data-remote-focus");
  marked = el;
  lastTile = el.closest<HTMLElement>("[data-tile-box]")?.dataset.tileBox ?? lastTile;
  el.setAttribute("data-remote-focus", "");
  report(el);
}

/**
 * Suit l'élément choisi : `focus()` (moteur de navigation, autofocus) et toucher. Une page sans
 * focus ne reçoit pas toujours `focusin` : `focus()` lui-même est suivi.
 */
export function trackRemoteFocus(): () => void {
  const proto = HTMLElement.prototype;
  const original = proto.focus;
  proto.focus = function (this: HTMLElement, options?: FocusOptions) {
    original.call(this, options);
    if (this.matches("[data-focusable], button, a, input, textarea, select, [tabindex]")) mark(this);
  };
  const onFocusIn = (e: FocusEvent) => e.target instanceof HTMLElement && mark(e.target);
  // toucher : l'élément touché devient le choisi (la croix repart de lui) ; un champ de texte
  // ouvre le clavier d'iBox (la fenêtre du bas n'a pas le clavier du système). Au toucher bref
  // seulement (`click`) : faire défiler l'accueil du doigt ne change pas ce que montre le haut (§43)
  const onPointer = (e: MouseEvent) => {
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-focusable], button, a, input, textarea");
    if (!el) return;
    mark(el);
    if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !["button", "range", "checkbox", "radio"].includes(el.type))) {
      window.setTimeout(() => window.dispatchEvent(new CustomEvent("ibox:pad-keyboard", { detail: el })), 0);
    }
  };
  window.addEventListener("focusin", onFocusIn);
  window.addEventListener("click", onPointer, true);
  return () => {
    proto.focus = original;
    window.removeEventListener("focusin", onFocusIn);
    window.removeEventListener("click", onPointer, true);
  };
}

// ——— Couches ouvertes (personnalisation, fenêtres) ———

let lastLayer = "";
/**
 * Annonce en haut la personnalisation et les fenêtres ouvertes (ou la recherche, `open`) : B et
 * Échap viennent alors ici.
 */
export function reportLayer(editing: boolean, searching = false): void {
  const open = searching || !!document.querySelector('[aria-modal="true"]');
  const key = `${editing}|${open}`;
  if (key === lastLayer) return;
  lastLayer = key;
  remoteSend({ type: "split", action: "layer", editing, open });
}

/** Oublie ce qui a déjà été annoncé (page du haut rechargée, accueil remonté). */
export function resetRemoteReports(): void {
  lastLayer = "";
  lastReport = "";
}
