import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listenBarPanel, requestBarPanel } from "./barPanels";

// pas de DOM sous Node : une fenêtre qui relaie les événements suffit
beforeEach(() => vi.stubGlobal("window", new EventTarget()));
const offs: (() => void)[] = [];
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  vi.unstubAllGlobals();
});

/** Touche de la barre : affichée (une boîte) ou cachée (aucune). */
function barButton(shown = true): HTMLElement {
  return { isConnected: true, getClientRects: () => (shown ? [{}] : []) } as unknown as HTMLElement;
}

describe("panneaux de la barre du haut à la manette (Start / Select maintenus)", () => {
  it("sans barre à l'écran : personne ne répond", () => {
    expect(requestBarPanel("friends", true)).toBe(false);
  });

  it("ouvre le bon panneau sur l'écran principal, pas l'autre", () => {
    const friends = vi.fn();
    const notifs = vi.fn();
    const fb = barButton();
    const nb = barButton();
    offs.push(listenBarPanel("friends", () => fb, () => false, friends));
    offs.push(listenBarPanel("notifications", () => nb, () => false, notifs));
    expect(requestBarPanel("notifications", true)).toBe(true);
    expect(notifs).toHaveBeenCalledTimes(1);
    expect(friends).not.toHaveBeenCalled();
  });

  it("fenêtre ouverte par-dessus : n'ouvre pas, mais un panneau ouvert se referme", () => {
    const toggle = vi.fn();
    let open = false;
    const b = barButton();
    offs.push(listenBarPanel("friends", () => b, () => open, toggle));
    expect(requestBarPanel("friends", false)).toBe(false);
    open = true;
    expect(requestBarPanel("friends", false)).toBe(true);
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("touche cachée ou retirée : ne répond pas", () => {
    const toggle = vi.fn();
    const b = barButton(false);
    offs.push(listenBarPanel("friends", () => b, () => false, toggle));
    expect(requestBarPanel("friends", true)).toBe(false);
    expect(toggle).not.toHaveBeenCalled();
  });

  it("deux barres (planches) : une seule répond", () => {
    const a = vi.fn();
    const c = vi.fn();
    const b1 = barButton();
    const b2 = barButton();
    offs.push(listenBarPanel("friends", () => b1, () => false, a));
    offs.push(listenBarPanel("friends", () => b2, () => false, c));
    requestBarPanel("friends", true);
    expect(a.mock.calls.length + c.mock.calls.length).toBe(1);
  });
});
