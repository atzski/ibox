import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./sound", () => ({ sound: { play: () => undefined } }));

import { nextStates, sameNotice, useNotifications } from "./notifications";
import { notifyPcWarnings } from "./library";

const FAMILY_1 = "Famille Steam : 1 membre sur 4 n'a pas pu être lu (bibliothèque privée) ; ses jeux ne sont pas listés.";
const FAMILY_2 = "Famille Steam : 2 membres sur 4 n'a pas pu être lu (bibliothèque privée) ; ses jeux ne sont pas listés.";
const warnings = () => useNotifications.getState().items.filter((i) => i.title === "Boutique PC");

describe("nextStates", () => {
  it("dit un état nouveau, puis se tait tant qu'il ne change pas", () => {
    const a = nextStates({}, "k", "x");
    expect(a.changed).toBe(true);
    const b = nextStates(a.states, "k", "x");
    expect(b.changed).toBe(false);
    expect(b.states).toBe(a.states);
    expect(nextStates(b.states, "k", "y").changed).toBe(true);
  });

  it("oublie un sujet disparu, qui sera redit s'il revient", () => {
    const gone = nextStates({ k: "x" }, "k", null);
    expect(gone).toEqual({ states: {}, changed: false });
    expect(nextStates(gone.states, "k", "x").changed).toBe(true);
  });
});

describe("sameNotice", () => {
  it("compare par sujet quand il y en a un, sinon par texte", () => {
    expect(sameNotice({ title: "A", body: "1", key: "k" }, { title: "A", body: "2", key: "k" })).toBe(true);
    expect(sameNotice({ title: "A", body: "1", key: "k" }, { title: "A", body: "1" })).toBe(false);
    expect(sameNotice({ title: "A", body: "1" }, { title: "A", body: "1" })).toBe(true);
  });
});

describe("avertissements des boutiques PC", () => {
  beforeEach(() => useNotifications.setState({ items: [], states: {} }));

  it("ne notifie la famille Steam en partie privée qu'une fois, synchronisation après synchronisation", () => {
    for (let i = 0; i < 5; i++) notifyPcWarnings([{ source: "steam", warning: FAMILY_1 }, { source: "epic", warning: null }]);
    expect(warnings()).toHaveLength(1);
    useNotifications.getState().markAllRead();
    notifyPcWarnings([{ source: "steam", warning: FAMILY_1 }]);
    // pas redite : elle reste lue
    expect(warnings()[0].read).toBe(true);
  });

  it("renotifie quand le nombre de membres illisibles change, sans empiler", () => {
    notifyPcWarnings([{ source: "steam", warning: FAMILY_1 }]);
    notifyPcWarnings([{ source: "steam", warning: FAMILY_2 }]);
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0].body).toBe(FAMILY_2);
    expect(warnings()[0].read).toBe(false);
  });

  it("redit l'avertissement s'il revient après avoir disparu", () => {
    notifyPcWarnings([{ source: "steam", warning: FAMILY_1 }]);
    useNotifications.getState().clear();
    notifyPcWarnings([{ source: "steam", warning: FAMILY_1 }]);
    // « Tout effacer » ne fait pas revenir un avertissement inchangé
    expect(warnings()).toHaveLength(0);
    notifyPcWarnings([{ source: "steam", warning: null }]);
    notifyPcWarnings([{ source: "steam", warning: FAMILY_1 }]);
    expect(warnings()).toHaveLength(1);
  });

  it("retient chaque boutique à part", () => {
    notifyPcWarnings([{ source: "steam", warning: FAMILY_1 }, { source: "gog", warning: "La base de GOG Galaxy n'a pas pu être lue (x)." }]);
    notifyPcWarnings([{ source: "steam", warning: FAMILY_1 }, { source: "gog", warning: "La base de GOG Galaxy n'a pas pu être lue (x)." }]);
    expect(warnings()).toHaveLength(2);
  });
});
