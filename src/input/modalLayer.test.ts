import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTabStop, syncMainInert, trapTab } from "./modalLayer";

/** Élément minimal (pas de DOM sous Node) : ce que lisent `tabStops` et `syncMainInert`. */
interface Fake {
  tabIndex: number;
  disabled?: boolean;
  attrs: Map<string, string>;
  children: Fake[];
  parent?: Fake;
  focus(): void;
  closest(sel: string): Fake | null;
  contains(el: unknown): boolean;
  querySelectorAll(): Fake[];
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

let active: Fake | null = null;

function el(attrs: Record<string, string> = {}, children: Fake[] = [], extra: Partial<Fake> = {}): Fake {
  const self: Fake = {
    tabIndex: 0,
    attrs: new Map(Object.entries(attrs)),
    children,
    focus: () => {
      active = self;
    },
    closest: (sel) => {
      for (let n: Fake | undefined = self; n; n = n.parent) {
        if ((sel.includes("[hidden]") && n.attrs.has("hidden")) || (sel.includes("[inert]") && n.attrs.has("inert"))) return n;
      }
      return null;
    },
    contains: (other) => {
      for (let n = other as Fake | undefined; n; n = n.parent) if (n === self) return true;
      return false;
    },
    querySelectorAll: () => {
      const out: Fake[] = [];
      const walk = (n: Fake) => n.children.forEach((c) => (out.push(c), walk(c)));
      walk(self);
      return out;
    },
    hasAttribute: (name) => self.attrs.has(name),
    setAttribute: (name, value) => void self.attrs.set(name, value),
    removeAttribute: (name) => void self.attrs.delete(name),
    ...extra,
  };
  children.forEach((c) => (c.parent = self));
  return self;
}

const tab = (root: Fake, shiftKey = false) => {
  const e = { key: "Tab", shiftKey, preventDefault: vi.fn() };
  const handled = trapTab(root as unknown as HTMLElement, e);
  return { handled, prevented: e.preventDefault.mock.calls.length > 0 };
};

let main: Fake;
let topBarSettings: Fake;
let layer: Fake;
let first: Fake, middle: Fake, last: Fake;

beforeEach(() => {
  active = null;
  topBarSettings = el();
  main = el({ "data-nav-main": "", "data-nav-root": "" }, [topBarSettings]);
  first = el();
  middle = el();
  last = el();
  const hidden = el({ hidden: "" }, [el()]);
  const disabled = el({}, [], { disabled: true });
  const skipped = el({}, [], { tabIndex: -1 });
  layer = el({ "data-nav-root": "", role: "dialog" }, [first, hidden, middle, disabled, skipped, last]);
  vi.stubGlobal("document", {
    get activeElement() {
      return active;
    },
    querySelector: () => main,
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("couche modale : Tab ne quitte jamais la couche ouverte", () => {
  it("Tab avance d'un arrêt à l'autre en sautant les éléments cachés, désactivés ou hors tabulation", () => {
    expect(nextTabStop(layer as unknown as HTMLElement, first as unknown as Element, false)).toBe(middle);
    expect(nextTabStop(layer as unknown as HTMLElement, middle as unknown as Element, false)).toBe(last);
  });

  it("au dernier élément, Tab revient au premier ; au premier, Maj+Tab va au dernier", () => {
    last.focus();
    expect(tab(layer)).toEqual({ handled: true, prevented: true });
    expect(active).toBe(first);
    expect(tab(layer, true).handled).toBe(true);
    expect(active).toBe(last);
  });

  it("aucune suite de Tab n'atteint la barre du haut cachée derrière l'assistant", () => {
    first.focus();
    for (let n = 0; n < 12; n++) {
      tab(layer, n % 3 === 0);
      expect(layer.contains(active)).toBe(true);
      expect(active).not.toBe(topBarSettings);
    }
  });

  it("focus resté dehors (sur l'interface principale) : Tab le ramène dans la couche", () => {
    topBarSettings.focus();
    tab(layer);
    expect(active).toBe(first);
  });

  it("l'interface principale seule à l'écran : Tab reste au navigateur", () => {
    expect(tab(main)).toEqual({ handled: false, prevented: false });
  });
});

describe("couche modale : l'interface principale est inerte dessous", () => {
  it("inert posé quand une couche couvre l'interface, retiré à sa fermeture", () => {
    syncMainInert(layer as unknown as HTMLElement);
    expect(main.hasAttribute("inert")).toBe(true);
    syncMainInert(main as unknown as HTMLElement);
    expect(main.hasAttribute("inert")).toBe(false);
  });

  it("un panneau posé dans l'interface (notifications) ne la rend pas inerte", () => {
    const panel = el({ "data-nav-root": "" });
    main.children.push(panel);
    panel.parent = main;
    syncMainInert(panel as unknown as HTMLElement);
    expect(main.hasAttribute("inert")).toBe(false);
  });

  it("un inert posé par quelqu'un d'autre n'est pas retiré", () => {
    main.setAttribute("inert", "");
    syncMainInert(main as unknown as HTMLElement);
    expect(main.hasAttribute("inert")).toBe(true);
  });
});
