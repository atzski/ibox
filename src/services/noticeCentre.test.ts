import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./sound", () => ({ sound: { play: () => undefined } }));
// réglages lus par le routage (`ibox.settings`) : petit stockage en mémoire
const memory = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, v),
  removeItem: (k: string) => void memory.delete(k),
});

import { categoryOf, endLive, finishTask, liveSummary, routeNotice, upsertLive, useNotifications, type Notice } from "./notifications";
import { followTask } from "./noticeTasks";
import { noticeFromToast } from "./toastLog";
import { screenCards } from "@/components/library/MetaStatus";
import { create } from "zustand";

const base = { icon: "front" as const, tone: "info" as const, category: "tasks" as const };

describe("entrées vivantes", () => {
  it("une tâche = une seule entrée, mise à jour sur place (même identifiant, même rang)", () => {
    let items: Notice[] = [{ id: "old", at: "", read: false, icon: "check", tone: "ok", title: "Ancienne" }];
    items = upsertLive(items, "meta", { ...base, title: "Jaquettes", progress: 0.1 }, 1000);
    const id = items[0].id;
    items = upsertLive(items, "meta", { ...base, title: "Jaquettes", progress: 0.5, body: "40 / 80" }, 2000);
    items = upsertLive(items, "meta", { ...base, title: "Jaquettes", progress: 0.9 }, 3000);
    expect(items.filter((i) => i.key === "meta")).toHaveLength(1);
    expect(items[0]).toMatchObject({ id, live: true, progress: 0.9, read: true });
    expect(items[1].id).toBe("old");
  });

  it("deux tâches différentes restent deux entrées", () => {
    let items: Notice[] = [];
    items = upsertLive(items, "meta", { ...base, title: "Jaquettes" });
    items = upsertLive(items, "jingles", { ...base, title: "Jingles" });
    expect(items.map((i) => i.key)).toEqual(["jingles", "meta"]);
  });

  it("à la fin, l'entrée vivante laisse la place au bilan, sans doublon", () => {
    let items = upsertLive([], "scan", { ...base, title: "Actualisation" });
    const final: Notice = { id: "f", at: "", read: false, key: "scan", icon: "check", tone: "ok", title: "Collection actualisée" };
    items = endLive(items, "scan", final);
    expect(items).toEqual([final]);
    // la tâche reprend : le bilan précédent laisse la place à la nouvelle entrée vivante
    items = upsertLive(items, "scan", { ...base, title: "Actualisation" });
    expect(items).toHaveLength(1);
    expect(items[0].live).toBe(true);
    expect(endLive(items, "scan", null)).toEqual([]);
  });

  it("les tâches ne comptent pas comme non lues ; la cloche montre leur avancement moyen", () => {
    let items = upsertLive([], "a", { ...base, title: "A", progress: 0.2 });
    items = upsertLive(items, "b", { ...base, title: "B", progress: 0.6 });
    items = upsertLive(items, "c", { ...base, title: "C" });
    expect(liveSummary(items).count).toBe(3);
    expect(liveSummary(items).progress).toBeCloseTo(0.4);
    expect(liveSummary([])).toEqual({ count: 0, progress: undefined });
  });
});

describe("store : tâches, bilans et effacement", () => {
  beforeEach(() => { useNotifications.setState({ items: [], states: {} }); localStorage.removeItem("ibox.settings"); });

  it("« Tout effacer » garde les tâches en cours", () => {
    useNotifications.getState().push({ icon: "check", tone: "ok", title: "Lu" });
    useNotifications.getState().task("meta", { ...base, title: "Jaquettes" });
    useNotifications.getState().clear();
    expect(useNotifications.getState().items.map((i) => i.key)).toEqual(["meta"]);
  });

  it("une tâche réduite à l'écran finit sans carte ; affichée, son bilan reste à l'écran un moment", () => {
    localStorage.setItem("ibox.settings", JSON.stringify({ state: { noticeDisplay: { tasks: "screen" } } }));
    const s = useNotifications.getState();
    s.task("a", { ...base, title: "A" });
    s.task("b", { ...base, title: "B" });
    s.hide(useNotifications.getState().items.find((i) => i.key === "b")!.id);
    finishTask("a", { ...base, tone: "ok", title: "A fini" });
    finishTask("b", { ...base, tone: "ok", title: "B fini" });
    const items = useNotifications.getState().items;
    expect(items.every((i) => !i.live)).toBe(true);
    expect(items.find((i) => i.title === "A fini")?.flashUntil).toBeGreaterThan(Date.now());
    expect(items.find((i) => i.title === "B fini")?.flashUntil).toBeUndefined();
  });

  it("followTask : une entrée pendant la tâche, mise à jour, puis retirée à la fin", () => {
    vi.useFakeTimers();
    const job = create<{ running: boolean; done: number }>(() => ({ running: false, done: 0 }));
    const off = followTask(job, "job", (s) => (s.running ? { ...base, title: "Job", progress: s.done / 10 } : null), () => null);
    job.setState({ running: true, done: 1 });
    for (let d = 2; d <= 9; d++) job.setState({ done: d });
    vi.advanceTimersByTime(400);
    let live = useNotifications.getState().items.filter((i) => i.key === "job");
    expect(live).toHaveLength(1);
    expect(live[0].progress).toBeCloseTo(0.9);
    job.setState({ running: false });
    live = useNotifications.getState().items.filter((i) => i.key === "job");
    expect(live).toHaveLength(0);
    off();
    vi.useRealTimers();
  });
});

describe("routage par famille", () => {
  it("tâches de fond et parties : centre par défaut ; le reste à l'écran", () => {
    expect(routeNotice("tasks", null)).toBe("center");
    expect(routeNotice("games", null)).toBe("center");
    expect(routeNotice("friends", null)).toBe("screen");
    expect(routeNotice("system", {})).toBe("screen");
  });

  it("l'ancien interrupteur « Téléchargements » coupé coupe les tâches tant qu'elles n'ont pas de réglage", () => {
    expect(routeNotice("tasks", { downloadPopups: false })).toBe("off");
    expect(routeNotice("tasks", { downloadPopups: false, noticeDisplay: { tasks: "screen" } })).toBe("screen");
  });

  it("pendant une partie, seuls les amis et les succès passent à l'écran", () => {
    const prefs = { noticeDisplay: { tasks: "screen" as const } };
    expect(routeNotice("tasks", prefs, { playing: true })).toBe("center");
    expect(routeNotice("system", prefs, { playing: true })).toBe("center");
    expect(routeNotice("friends", prefs, { playing: true })).toBe("screen");
    expect(routeNotice("achievements", prefs, { playing: true })).toBe("screen");
    expect(routeNotice("friends", { noticeDisplay: { friends: "off" } }, { playing: true })).toBe("off");
  });

  it("famille déduite des anciennes notifications", () => {
    expect(categoryOf({ icon: "sound", title: "3 jingles téléchargés", link: { kind: "settings", category: "sound" } })).toBe("tasks");
    expect(categoryOf({ icon: "trophy" as never, title: "Succès", link: { kind: "achievements" } })).toBe("achievements");
    expect(categoryOf({ icon: "copy", title: "2 jeux en plusieurs versions", link: { kind: "duplicates" } })).toBe("library");
    expect(categoryOf({ icon: "update", title: "Mise à jour non installée", link: { kind: "update" } })).toBe("system");
  });

  it("à l'écran : tâches non réduites et bilans frais des familles « Écran », rien en Ne pas déranger", () => {
    const now = 10_000;
    const items: Notice[] = [
      { id: "1", at: "", read: true, live: true, key: "a", ...base, title: "A" },
      { id: "2", at: "", read: true, live: true, hidden: true, key: "b", ...base, title: "B" },
      { id: "3", at: "", read: false, ...base, title: "Bilan", flashUntil: now + 1 },
      { id: "4", at: "", read: false, ...base, title: "Vieux bilan", flashUntil: now - 1 },
    ];
    const screen = { noticeDisplay: { tasks: "screen" as const } };
    expect(screenCards(items, screen, false, now).map((n) => n.id)).toEqual(["1", "3"]);
    expect(screenCards(items, {}, false, now)).toEqual([]);
    expect(screenCards(items, { ...screen, doNotDisturb: true }, false, now)).toEqual([]);
  });
});

describe("nouvelles des amis dans le centre", () => {
  it("une entrée par ami et par genre, une par invitation ; ce que le centre a déjà est ignoré", () => {
    expect(noticeFromToast({ kind: "request", friendId: "f1", name: "Léa" })).toMatchObject({ category: "friends", key: "friend:f1:request" });
    // déjà annoncés par inetbox.ts : ami qui lance un jeu, invitation classique
    expect(noticeFromToast({ kind: "game", friendId: "f1", name: "Léa", gameTitle: "Celeste" })).toBeNull();
    expect(noticeFromToast({ kind: "invite", friendId: "f1", name: "Léa", gameTitle: "Celeste" })).toBeNull();
    expect(noticeFromToast({ kind: "invite", friendId: "f1", name: "Léa", netplay: true, inviteId: "i9", gameTitle: "Tetris" })?.key).toBe("invite:i9");
    expect(noticeFromToast({ kind: "update", friendId: "", name: "iBox 1.0.66" })).toBeNull();
    expect(noticeFromToast({ kind: "notice", friendId: "", name: "Jaquettes", fromCenter: true })).toBeNull();
    expect(noticeFromToast({ kind: "notice", friendId: "", name: "Clip", body: "vous écoute" })).toMatchObject({ category: "system", toast: undefined });
  });

  it("deux nouvelles du même ami et du même genre ne s'empilent pas", () => {
    useNotifications.setState({ items: [] });
    useNotifications.getState().push(noticeFromToast({ kind: "message", friendId: "f1", name: "Léa", body: "Salut" })!);
    useNotifications.getState().push(noticeFromToast({ kind: "message", friendId: "f1", name: "Léa", body: "On joue ?" })!);
    expect(useNotifications.getState().items).toHaveLength(1);
    expect(useNotifications.getState().items[0].body).toBe("« On joue ? »");
  });
});
