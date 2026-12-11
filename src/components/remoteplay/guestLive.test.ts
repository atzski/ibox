import { afterEach, describe, expect, it, vi } from "vitest";
import { CHAT_KEEP, mergeChat, remoteSecond, runRemoteCommand, useGuestLive, type ChatLine, type GuestLive } from "./guestLive";
import { DEFAULT_SECOND_PREFS, parseCommand, viewOf, type SecondRemote } from "@/components/second/model";

const live: GuestLive = {
  host: "Alex",
  mypc: false,
  play: true,
  latencyMs: 42,
  quality: "Excellente connexion",
  color: "#4FD88A",
  fps: 60,
  bitrateKbps: 20000,
  pad: "Thor",
  menu: false,
  ended: false,
};
const line = (id: string, at: number, mine = false): ChatLine => ({ id, mine, body: id, at });

afterEach(() => useGuestLive.setState({ live: null, actions: null, friendId: null, chat: null }));

describe("Remote Play invité : écran du bas (§37)", () => {
  it("fusionne la discussion sans doublon, dans l'ordre, en gardant les derniers", () => {
    expect(mergeChat(null, [line("b", 2), line("a", 1)]).map((m) => m.id)).toEqual(["a", "b"]);
    // message envoyé en bas puis confirmé : remplacé, pas doublé
    expect(mergeChat([line("a", 1), line("b", 2)], [{ ...line("b", 2), body: "ok" }]).map((m) => m.body)).toEqual(["a", "ok"]);
    const many = Array.from({ length: CHAT_KEEP + 5 }, (_, i) => line(`m${i}`, i));
    const kept = mergeChat(null, many);
    expect(kept).toHaveLength(CHAT_KEEP);
    expect(kept.at(-1)?.id).toBe(`m${CHAT_KEEP + 4}`);
  });

  it("donne l'état du bas, sans discussion pour Depuis mon PC", () => {
    expect(remoteSecond()).toBeNull();
    useGuestLive.setState({ live, chat: [line("a", 1)] });
    expect(remoteSecond()?.chat).toHaveLength(1);
    useGuestLive.setState({ live: { ...live, mypc: true } });
    expect(remoteSecond()?.chat).toBeNull();
  });

  it("la session prend l'écran du bas, quelle que soit la phase", () => {
    const remote = remoteSecond() ?? ({ ...live, chat: null } as SecondRemote);
    const prefs = DEFAULT_SECOND_PREFS;
    expect(viewOf({ phase: "menu", game: null, prefs, achievements: null, music: null, remote })).toEqual({ kind: "remote", remote });
    expect(viewOf({ phase: "menu", game: null, prefs, achievements: null, music: null, remote: null }).kind).toBe("shortcuts");
  });

  it("vérifie les commandes venues du bas", () => {
    expect(parseCommand({ type: "remote", action: "menu" })).toEqual({ type: "remote", action: "menu" });
    expect(parseCommand({ type: "remote", action: "leave" })).toEqual({ type: "remote", action: "leave" });
    expect(parseCommand({ type: "remote", action: "say", text: "Salut" })).toEqual({ type: "remote", action: "say", text: "Salut" });
    expect(parseCommand({ type: "remote", action: "say", text: "   " })).toBeNull();
    expect(parseCommand({ type: "remote", action: "say", text: "x".repeat(5000) })).toMatchObject({ text: "x".repeat(1000) });
    expect(parseCommand({ type: "remote", action: "kick" })).toBeNull();
  });

  it("relaie menu et départ à la vue de l'invité", () => {
    const menu = vi.fn();
    const leave = vi.fn();
    runRemoteCommand("menu");
    useGuestLive.setState({ actions: { menu, leave } });
    runRemoteCommand("menu");
    runRemoteCommand("leave");
    expect(menu).toHaveBeenCalledOnce();
    expect(leave).toHaveBeenCalledOnce();
  });
});
