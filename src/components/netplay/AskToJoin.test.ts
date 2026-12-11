import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/i18n";
import {
  attachNetplay,
  friendLobbyOf,
  requestActions,
  setNetplayBackend,
  useNetplay,
  type FriendLobby,
  type JoinRequest,
  type LobbyView,
  type NetplayBackend,
} from "@/services/netplay";
import { askState, JoinRequestsView } from "./AskToJoin";
import { LobbyPanel, type LobbyHandlers } from "./NetplayLobby";

/** « Demander à rejoindre » (docs/ONLINE-MULTIPLAYER.md, section du même nom). */
const fixture = <T>(name: string): T => JSON.parse(readFileSync(join(__dirname, "../../../docs/online-multiplayer/fixtures", name), "utf8")) as T;
const lobby = fixture<FriendLobby>("friend-lobby.json");
const accepted = fixture<JoinRequest>("join-request.json");
const req = (over: Partial<JoinRequest>): JoinRequest => ({ ...accepted, ...over });

function fakeBackend(replies: Record<string, unknown> = {}) {
  const calls: [string, Record<string, unknown> | undefined][] = [];
  const listeners = new Map<string, (p: unknown) => void>();
  const backend: NetplayBackend = {
    async invoke(cmd, args) {
      calls.push([cmd, args]);
      return replies[cmd] ?? null;
    },
    async listen(event, cb) {
      listeners.set(event, cb as (p: unknown) => void);
      return () => listeners.delete(event);
    },
  };
  return { backend, calls, emit: (event: string, payload: unknown) => listeners.get(event)?.(payload) };
}

beforeEach(() => useNetplay.setState({ view: null, invites: [], shown: false, invite: null, failure: null, busy: false, requests: { incoming: [], outgoing: [] }, friendLobbies: [] }));
afterEach(() => setNetplayBackend());

describe("demander à rejoindre", () => {
  it("salon d'un ami : celui qu'il héberge d'abord, sinon celui où il joue", () => {
    const hosted = { ...lobby, lobbyId: "b", hostId: "tom", friendIds: ["tom", "lea"] };
    expect(friendLobbyOf([lobby, hosted], "tom")?.lobbyId).toBe("b");
    expect(friendLobbyOf([hosted, lobby], lobby.hostId)?.lobbyId).toBe(lobby.lobbyId);
    expect(friendLobbyOf([hosted], "lea")?.lobbyId).toBe("b");
    expect(friendLobbyOf([hosted], "personne")).toBeNull();
  });

  it("bouton : demander, annuler, ouvrir, complet", () => {
    const act = vi.fn();
    const ask = askState({ ...lobby, request: null }, false, act);
    expect(ask.label).toBe("Demander à rejoindre");
    ask.onClick();
    expect(act).toHaveBeenCalledTimes(1);
    expect(askState(lobby, false, act).label).toBe("Annuler la demande");
    expect(askState(lobby, true, act).disabled).toBe(true);
    expect(askState({ ...lobby, member: true }, false, act).label).toBe("Ouvrir le salon");
    const full = askState({ ...lobby, request: null, players: 4 }, false, act);
    expect([full.label, full.disabled]).toEqual(["Partie complète", true]);
    for (const lang of ["en", "ja", "pt-BR"] as const) {
      for (const text of ["Demander à rejoindre", "Annuler la demande", "Partie complète", "Amis en partie", "Laisser entrer Tom", "Léa n’a pas accepté votre demande pour le moment."]) {
        expect(translate(text, lang), `${lang} : ${text}`).not.toBe(text);
      }
    }
  });

  it("réponses traitées une seule fois : acceptée (avec invitation), refusée ; en attente ignorée", () => {
    const handled = new Set<string>();
    const list = { incoming: [], outgoing: [accepted, req({ id: "r2", status: "refused", inviteId: null }), req({ id: "r3", status: "pending", inviteId: null })] };
    const first = requestActions(list, handled);
    expect(first.join.map((q) => q.id)).toEqual([accepted.id]);
    expect(first.refused.map((q) => q.id)).toEqual(["r2"]);
    expect(requestActions(list, handled)).toEqual({ join: [], refused: [] });
  });

  it("acceptée : on entre avec l'invitation et le salon s'ouvre ; refusée : message", async () => {
    const view = fixture<LobbyView>("lobby-view.json");
    const f = fakeBackend({ netplay_join: view });
    setNetplayBackend(f.backend);
    const off = attachNetplay();
    await vi.waitFor(() => expect(f.calls.some(([c]) => c === "netplay_join_requests")).toBe(true));
    await vi.waitFor(() => expect(f.emit).toBeDefined());
    f.emit("netplay://requests", { incoming: [], outgoing: [accepted] });
    await vi.waitFor(() => expect(useNetplay.getState().shown).toBe(true));
    expect(f.calls.find(([c]) => c === "netplay_join")?.[1]).toEqual({ inviteId: accepted.inviteId });
    f.emit("netplay://requests", { incoming: [], outgoing: [req({ id: "refus", status: "refused", inviteId: null })] });
    expect(useNetplay.getState().failure?.failure.text).toBe("Léa n’a pas accepté votre demande pour le moment.");
    off();
  });

  it("hôte : la demande s'affiche avec Accepter et Refuser ; le salon de l'hôte se rend", () => {
    const view = { ...fixture<LobbyView>("lobby-view.json"), role: "host" as const, state: "waiting" as const };
    const onAnswer = vi.fn();
    const html = renderToStaticMarkup(createElement(JoinRequestsView, { incoming: [req({ status: "pending", inviteId: null })], error: null, onAnswer }));
    expect(html).toContain("data-join-requests");
    expect(html).toContain("Tom");
    expect(html).toContain("Accepter");
    expect(html).toContain("Refuser");
    expect(renderToStaticMarkup(createElement(JoinRequestsView, { incoming: [], error: null, onAnswer }))).toBe("");
    const handlers = { invite() {}, start() {}, setRole() {}, rejoin() {}, trySolo() {}, kick() {}, leave() {}, action() {} } as LobbyHandlers;
    expect(renderToStaticMarkup(createElement(LobbyPanel, { view, handlers }))).toContain("data-lobby");
    for (const lang of ["en", "ja", "pt-BR"] as const) expect(translate("demande à rejoindre la partie.", lang)).not.toBe("demande à rejoindre la partie.");
  });
});
