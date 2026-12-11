import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const layout = { value: "bottom" as "off" | "bottom" | "top" };
const openShelf = vi.fn(() => true);
const split = { open: null as null | { entry: { kind: string } } };
const nav = { stack: [{ name: "home" }, { name: "game" }] as { name: string; platformId?: string }[], home: vi.fn(), go: vi.fn() };
const settingsSet = vi.fn();
const tab = { tab: "consoles", set: vi.fn() };

vi.mock("@/services/secondScreen", () => ({ currentSplitLayout: () => layout.value }));
vi.mock("./split", () => ({ openShelf: (...a: unknown[]) => openShelf(...(a as [])), useSplit: { getState: () => split } }));
vi.mock("./homeTab", () => ({ useHomeTab: { getState: () => tab } }));
vi.mock("./navigation", () => ({ useNav: { getState: () => nav } }));
vi.mock("@/services/library", () => ({ useLibrary: { getState: () => ({ games: [{ id: "a" }, { id: "b" }] }) } }));
vi.mock("@/services/settings", () => ({ useSettings: { getState: () => ({ libraryView: "grid", set: settingsSet }) } }));
vi.mock("@/services/sound", () => ({ sound: { play: vi.fn() } }));

const events: string[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  events.length = 0;
  vi.stubGlobal("window", { setTimeout, dispatchEvent: (e: Event) => events.push(e.type) });
  openShelf.mockClear();
  nav.home.mockClear();
  nav.go.mockClear();
  tab.set.mockClear();
  settingsSet.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Au hasard à deux écrans (accueil en bas)", () => {
  it("ouvre Ma collection en haut au lieu de la bibliothèque plein écran", async () => {
    const { requestDraw } = await import("./draw");
    layout.value = "bottom";
    split.open = null;
    requestDraw();
    expect(nav.home).toHaveBeenCalled();
    expect(tab.set).toHaveBeenCalledWith("home");
    expect(openShelf).toHaveBeenCalledWith({ kind: "all" });
    expect(nav.go).not.toHaveBeenCalled();
    expect(settingsSet).not.toHaveBeenCalled();
    // l'étagère déjà montée n'a pas pris la demande : l'événement part
    vi.advanceTimersByTime(1200);
    expect(events).toEqual(["ibox:draw"]);
  });

  it("une étagère qui a pris la demande en arrivant ne tire pas deux fois", async () => {
    const { requestDraw, takeDraw } = await import("./draw");
    layout.value = "bottom";
    split.open = null;
    requestDraw();
    expect(takeDraw()).toBe(true);
    vi.advanceTimersByTime(1200);
    expect(events).toEqual([]);
  });

  it("un seul écran : la bibliothèque s'ouvre comme avant", async () => {
    const { requestDraw } = await import("./draw");
    layout.value = "off";
    requestDraw();
    expect(openShelf).not.toHaveBeenCalled();
    expect(nav.go).toHaveBeenCalledWith({ name: "library", platformId: "all" });
  });
});
