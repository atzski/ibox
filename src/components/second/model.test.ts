import { describe, expect, it } from "vitest";
import { applyKey, DEFAULT_SECOND_PREFS, ingameActions, isTransient, keyboardRows, parseCommand, parseControl, perfItems, playTime, secondPrefs, sessionTime, viewOf, yieldsScreen, type SecondGame } from "./model";

const game: SecondGame = { id: "g1", title: "µCity", platformId: "gbc", platform: "Game Boy Color", tint: ["#fff", "#000"] };

describe("écran du bas : modèle", () => {
  it("complète les réglages enregistrés", () => {
    expect(secondPrefs(undefined)).toEqual(DEFAULT_SECOND_PREFS);
    const p = secondPrefs({ menu: "shortcuts", play: { notes: false } as never });
    expect(p.menu).toBe("shortcuts");
    expect(p.play).toEqual({ menu: true, achievements: true, manual: true, notes: false, music: true, perf: true });
  });

  it("choisit la vue selon le contexte", () => {
    const prefs = DEFAULT_SECOND_PREFS;
    expect(viewOf({ phase: "menu", game, prefs, achievements: null, music: null })).toEqual({ kind: "card" });
    expect(viewOf({ phase: "menu", game: null, prefs, achievements: null, music: null })).toEqual({ kind: "shortcuts" });
    expect(viewOf({ phase: "menu", game, prefs: { ...prefs, menu: "shortcuts" }, achievements: null, music: null })).toEqual({ kind: "shortcuts" });
    // en jeu : pas de manuel sans manuel, pas de musique sans plugin
    expect(viewOf({ phase: "playing", game, prefs, achievements: null, music: null })).toEqual({ kind: "play", panels: ["menu", "achievements", "notes", "perf"] });
    expect(
      viewOf({ phase: "playing", game: { ...game, hasManual: true }, prefs, achievements: null, music: { title: "t", artist: "a", playing: true } }),
    ).toEqual({ kind: "play", panels: ["menu", "achievements", "manual", "notes", "music", "perf"] });
  });

  it("panneau des performances : ce que la console a pu lire", () => {
    expect(perfItems(null)).toEqual([]);
    const items = perfItems({ battery: 8, charging: false, batteryTemp: 46.2, thermal: 2, headroom: 0.75, refresh: 120 });
    expect(items.map((i) => i.key)).toEqual(["battery", "batteryTemp", "thermal", "refresh"]);
    expect(items[0]).toMatchObject({ value: "8 %", tone: "hot" });
    expect(items[1]).toMatchObject({ value: "46.2 °C", tone: "hot" });
    expect(items[2]).toMatchObject({ value: "Modérée", note: "Marge 25 %", tone: "warm" });
    // batterie inconnue, processeur lisible
    expect(perfItems({ battery: -1, cpuTemp: 61.4, thermal: 0 }).map((i) => [i.key, i.value])).toEqual([["cpuTemp", "61 °C"], ["thermal", "Normale"]]);
    expect(perfItems({ battery: 55, charging: true })[0]).toMatchObject({ value: "55 %", note: "En charge", tone: "ok" });
  });

  it("laisse l'écran aux jeux à deux écrans", () => {
    expect(yieldsScreen("ds", DEFAULT_SECOND_PREFS)).toBe(true);
    expect(yieldsScreen("3ds", DEFAULT_SECOND_PREFS)).toBe(true);
    expect(yieldsScreen("gbc", DEFAULT_SECOND_PREFS)).toBe(false);
    expect(yieldsScreen("ds", { ...DEFAULT_SECOND_PREFS, yieldDualScreen: false })).toBe(false);
  });

  it("vérifie les commandes reçues du bas", () => {
    expect(parseCommand({ type: "open", target: "search" })).toEqual({ type: "open", target: "search" });
    expect(parseCommand({ type: "open", target: "ailleurs" })).toBeNull();
    expect(parseCommand({ type: "manual", index: 2.7 })).toEqual({ type: "manual", index: 2 });
    expect(parseCommand({ type: "manual", index: -1 })).toBeNull();
    expect(parseCommand({ type: "note", gameId: "g1", text: "x".repeat(5000) })).toMatchObject({ text: "x".repeat(4000) });
    expect(parseCommand({ type: "music", action: "seek" })).toBeNull();
    expect(parseCommand("return")).toBeNull();
    expect(parseCommand({ type: "return" })).toEqual({ type: "return" });
  });

  it("écrit les durées", () => {
    expect(playTime(undefined)).toBe("Pas encore joué");
    expect(playTime(30)).toBe("Moins d'une minute");
    expect(playTime(12 * 60)).toBe("12 min");
    expect(playTime(3 * 3600 + 20 * 60)).toBe("3 h 20");
    expect(playTime(2 * 3600)).toBe("2 h");
    expect(sessionTime(1_000, 1_000 + 5 * 60_000)).toBe("5 min");
    expect(sessionTime(undefined, 0)).toBe("");
  });

  it("tape au clavier tactile", () => {
    expect(keyboardRows("fr")[1].slice(0, 6).join("")).toBe("azerty");
    expect(keyboardRows("en")[1].slice(0, 6).join("")).toBe("qwerty");
    expect(applyKey("ab", "backspace")).toBe("a");
    expect(applyKey("été", "backspace")).toBe("ét");
    expect(applyKey("a", "space")).toBe("a ");
    expect(applyKey("a", "enter")).toBe("a\n");
    expect(applyKey("", "é")).toBe("é");
  });
});

describe("menu du bas (préférence nav)", () => {
  const split = { tab: "home" as const, entries: [], sel: 0, focus: "menu" as const, editing: false };
  it("est la vue par défaut dans les menus, pas pendant une partie", () => {
    expect(DEFAULT_SECOND_PREFS.menu).toBe("nav");
    expect(viewOf({ phase: "menu", game: null, prefs: DEFAULT_SECOND_PREFS, achievements: null, music: null, split })).toEqual({ kind: "nav", split });
    expect(viewOf({ phase: "playing", game: null, prefs: DEFAULT_SECOND_PREFS, achievements: null, music: null, split }).kind).toBe("play");
  });
  it("vérifie les commandes du menu", () => {
    expect(parseCommand({ type: "split", action: "tab", tab: "consoles" })).toEqual({ type: "split", action: "tab", tab: "consoles" });
    expect(parseCommand({ type: "split", action: "tab", tab: "ailleurs" })).toBeNull();
    expect(parseCommand({ type: "split", action: "activate", index: 2 })).toEqual({ type: "split", action: "activate", index: 2 });
    expect(parseCommand({ type: "split", action: "select", index: -1 })).toBeNull();
    expect(parseCommand({ type: "split", action: "move", index: 1, delta: 2 })).toBeNull();
    expect(parseCommand({ type: "split", action: "move", index: 1, delta: -1 })).toEqual({ type: "split", action: "move", index: 1, delta: -1 });
    expect(parseCommand({ type: "split", action: "edit", on: true })).toEqual({ type: "split", action: "edit", on: true });
  });
});

describe("accueil en haut : la fiche du jeu en bas", () => {
  it("montre la fiche du jeu choisi, jamais pendant une partie", () => {
    const prefs = { ...DEFAULT_SECOND_PREFS, menuOnTop: true };
    expect(DEFAULT_SECOND_PREFS.menuOnTop).toBe(false);
    // accueil en haut : pas de menu envoyé en bas
    expect(viewOf({ phase: "menu", game, prefs, achievements: null, music: null, split: null })).toEqual({ kind: "card" });
    expect(viewOf({ phase: "launching", game, prefs, achievements: null, music: null, split: null }).kind).toBe("play");
  });
});

describe("accueil du bas : appels et messages de passage", () => {
  it("vérifie les commandes de l'accueil du bas", () => {
    expect(parseCommand({ type: "ipc", id: 3, cmd: "collections_list" })).toEqual({ type: "ipc", id: 3, cmd: "collections_list", args: undefined });
    expect(parseCommand({ type: "ipc", id: 3, cmd: "x", args: "non" })).toBeNull();
    expect(parseCommand({ type: "nav", op: "go", route: { name: "game", gameId: "g1" }, focusId: "g1" })).toEqual({ type: "nav", op: "go", route: { name: "game", gameId: "g1" }, focusId: "g1" });
    expect(parseCommand({ type: "nav", op: "go", route: "game" })).toBeNull();
    expect(parseCommand({ type: "play", dbId: 4, title: "Zelda" })).toEqual({ type: "play", dbId: 4, title: "Zelda" });
    expect(parseCommand({ type: "sync", what: "settings" })).toEqual({ type: "sync", what: "settings" });
    expect(parseCommand({ type: "sync", what: "tout" })).toBeNull();
    expect(parseCommand({ type: "split", action: "focus", tileId: "t1" })).toEqual({ type: "split", action: "focus", tileId: "t1", gameId: undefined });
    expect(parseCommand({ type: "split", action: "layer", editing: true, open: false })).toEqual({ type: "split", action: "layer", editing: true, open: false });
  });
  it("vérifie l'ouverture en haut et la recherche du bas (§43)", () => {
    expect(parseCommand({ type: "split", action: "open", target: { kind: "collection", id: 7 }, from: "c7" })).toEqual({ type: "split", action: "open", target: { kind: "collection", id: 7 }, from: "c7" });
    expect(parseCommand({ type: "split", action: "open", target: { kind: "console", platformId: "psp" } })).toEqual({ type: "split", action: "open", target: { kind: "console", platformId: "psp" }, from: undefined });
    expect(parseCommand({ type: "split", action: "open", target: { kind: "all" } })).toMatchObject({ target: { kind: "all" } });
    expect(parseCommand({ type: "split", action: "open", target: { kind: "collection", id: "7" } })).toBeNull();
    expect(parseCommand({ type: "split", action: "open", target: { kind: "console", platformId: "../x" } })).toBeNull();
    expect(parseCommand({ type: "split", action: "open", target: { kind: "ailleurs" } })).toBeNull();
    expect(parseCommand({ type: "split", action: "search", query: "zelda" })).toEqual({ type: "split", action: "search", query: "zelda" });
    expect(parseCommand({ type: "split", action: "search", query: "zelda", submit: true })).toEqual({ type: "split", action: "search", query: "zelda", submit: true });
    expect(parseCommand({ type: "split", action: "search", query: null })).toEqual({ type: "split", action: "search", query: null });
    expect(parseCommand({ type: "split", action: "search", query: 3 })).toBeNull();
    expect((parseCommand({ type: "split", action: "search", query: "a".repeat(500) }) as { query: string }).query).toHaveLength(120);
  });
  it("reconnaît les messages de passage", () => {
    expect(isTransient({ __search: true })).toBe(true);
    expect(isTransient({ __ipc: 1, ok: true })).toBe(true);
    expect(isTransient({ __key: "ArrowUp" })).toBe(true);
    expect(isTransient({ v: 1 })).toBe(false);
    expect(isTransient(null)).toBe(false);
  });

  it("menu en jeu : boutons selon l'émulateur", () => {
    expect(parseControl(undefined)).toEqual({ playing: false, retroarch: false });
    expect(parseControl("pas du json")).toEqual({ playing: false, retroarch: false });
    expect(parseControl('{"playing":true,"retroarch":true}')).toEqual({ playing: true, retroarch: true });
    // RetroArch : tout le menu du PC, quitter en dernier (le retour est dans la barre du haut)
    expect(ingameActions({ playing: true, retroarch: true })).toEqual(["pause", "save", "load", "screenshot", "slotMinus", "slotPlus", "quit"]);
    // émulateur autonome : quitter
    expect(ingameActions({ playing: true, retroarch: false })).toEqual(["quit"]);
    // rien de connu (lancement en cours) : rien
    expect(ingameActions({ playing: false, retroarch: false })).toEqual([]);
    expect(isTransient({ __ingame: { action: "save", ok: true } })).toBe(true);
  });
});

describe("fiche du jeu sur les deux écrans (§43.13)", () => {
  const split = { tab: "home" as const, entries: [], sel: 0, focus: "menu" as const, editing: false };
  const sheet = { gameId: "a", focus: false };
  it("fiche ouverte en haut : le reste de la fiche en bas, à la place du menu", () => {
    expect(viewOf({ phase: "menu", game: null, prefs: DEFAULT_SECOND_PREFS, achievements: null, music: null, split, sheet })).toEqual({ kind: "sheet", sheet });
    expect(viewOf({ phase: "menu", game: null, prefs: DEFAULT_SECOND_PREFS, achievements: null, music: null, split, sheet: null })).toEqual({ kind: "nav", split });
  });
  it("jamais pendant une partie", () => {
    expect(viewOf({ phase: "playing", game: null, prefs: DEFAULT_SECOND_PREFS, achievements: null, music: null, split, sheet }).kind).toBe("play");
  });
  it("haut depuis le haut de la fiche du bas : la croix remonte", () => {
    expect(parseCommand({ type: "sheet", action: "up" })).toEqual({ type: "sheet", action: "up" });
    // application retirée depuis le bas : la fiche du haut se referme (§43.19)
    expect(parseCommand({ type: "sheet", action: "close" })).toEqual({ type: "sheet", action: "close" });
    expect(parseCommand({ type: "sheet", action: "down" })).toBeNull();
  });
});
