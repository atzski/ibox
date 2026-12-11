import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/i18n";
import {
  attachNetplay,
  isBlocking,
  netplayApi,
  NetplayFailure,
  openNetplayInvite,
  runNetplay,
  setNetplayBackend,
  toFailure,
  useNetplay,
  type Code,
  type Invite,
  type LobbyView,
  type NetplayBackend,
} from "@/services/netplay";
import { lobbyActions, runAction } from "./actions";
import { ACTION_LABEL, dolphinGuide, emuGuide, memberStatus, ppssppGuide, problemAction, problemHint, problemText, routeText, stepLabel } from "./messages";
import { ENGINE_NAME, engineGuide, requirements } from "./engines";
import { onlineEngine } from "./NetplayButton";
import { modeHint } from "./Opening";
import { LobbyPanel, type LobbyHandlers } from "./NetplayLobby";

const fixture = <T>(name: string): T => JSON.parse(readFileSync(join(__dirname, "../../../docs/online-multiplayer/fixtures", name), "utf8")) as T;

const ALL_CODES: Code[] = [
  "RA_MISSING", "RA_TOO_OLD", "CORE_MISSING", "GAME_NOT_FOUND", "GAME_DIFFERENT", "NETPLAY_UNSUPPORTED", "LOBBY_FULL", "LOBBY_GONE",
  "CORE_VERSION_DIFFERS", "RA_VERSION_DIFFERS", "NETPLAY_DISCOURAGED", "NO_ROUTE", "HOST_UNREACHABLE", "HOST_LAUNCH_FAILED",
  "GUEST_LAUNCH_FAILED", "CONNECT_TIMEOUT", "CORE_REFUSED", "PLATFORM_REFUSED", "KEY_CHANGED", "TICKET_INVALID", "HOST_LEFT",
  "DESYNC", "INETBOX_DOWN", "DOLPHIN_MISSING", "DOLPHIN_VERSION_DIFFERS", "TUNNEL_LOST",
  "PPSSPP_MISSING", "PPSSPP_TOO_OLD", "PPSSPP_VERSION_DIFFERS", "PPSSPP_PORTS_BUSY",
  "LAN_PORT_BUSY", "EMU_MISSING", "EMU_VERSION_DIFFERS", "EMU_PORT_BUSY",
];
const LANGS = ["en", "ja", "pt-BR"] as const;

/** Natif simulé : enregistre les commandes, répond selon `replies`, émet les événements à la demande. */
function fakeBackend(replies: Record<string, unknown | ((args?: Record<string, unknown>) => unknown)> = {}) {
  const calls: [string, Record<string, unknown> | undefined][] = [];
  const listeners = new Map<string, (p: unknown) => void>();
  const backend: NetplayBackend = {
    async invoke(cmd, args) {
      calls.push([cmd, args]);
      const r = replies[cmd];
      const out = typeof r === "function" ? (r as (a?: Record<string, unknown>) => unknown)(args) : r;
      if (out instanceof Error) throw out.message;
      return out ?? null;
    },
    async listen(event, cb) {
      listeners.set(event, cb as (p: unknown) => void);
      return () => listeners.delete(event);
    },
  };
  return { backend, calls, emit: (event: string, payload: unknown) => listeners.get(event)?.(payload) };
}

const handlers = (): LobbyHandlers & { calls: string[] } => {
  const calls: string[] = [];
  const h = (name: string) => () => void calls.push(name);
  return { calls, invite: h("invite"), start: h("start"), setRole: h("setRole"), rejoin: h("rejoin"), trySolo: h("trySolo"), kick: h("kick"), leave: h("leave"), action: h("action") };
};

/** Balise ouvrante du bouton qui porte ce libellé. */
function buttonTag(html: string, label: string) {
  const at = html.indexOf(`${label}</`);
  expect(at, label).toBeGreaterThan(0);
  const start = html.lastIndexOf("<button", at);
  return html.slice(start, html.indexOf(">", start) + 1);
}

beforeEach(() => useNetplay.setState({ view: null, invites: [], shown: false, invite: null, failure: null, busy: false }));
afterEach(() => setNetplayBackend());

describe("salon rendu depuis la fixture", () => {
  const view = fixture<LobbyView>("lobby-view.json");

  it("montre le jeu, les places, les statuts, la route et les étapes", () => {
    const html = renderToStaticMarkup(createElement(LobbyPanel, { view, handlers: handlers() }));
    expect(html).toContain("Super Bomberman");
    expect(html).toContain("Salon de Léa");
    expect(html).toContain("2 sur 4 joueurs");
    expect(html).toContain("Partie en cours");
    // hôte en place 1, invité en 2, places 3 et 4 libres
    expect(html).toMatch(/data-slot="1" data-account="0d9e8f7a[^"]*"/);
    expect(html).toMatch(/data-slot="2" data-account="3f2e1d0c[^"]*"/);
    expect(html.match(/Place libre/g)).toHaveLength(2);
    expect(html).toContain("En jeu");
    expect(html).toContain("Connexion à la partie…");
    expect(html).toContain("Par le relais public de libretro (Madrid)");
    expect(html).toContain('data-step="probe" data-state="done"');
    expect(html).toContain("Recherche de la partie de Léa");
    expect(html).toContain('data-step="launch" data-state="running"');
    // avertissement de l'invité (moi) : versions de RetroArch différentes
    expect(html).toContain('data-code="RA_VERSION_DIFFERS"');
    expect(html).toContain("Vos versions de RetroArch diffèrent (1.22.2 et 1.21.0).");
    // invité : ni Lancer ni Retirer, mais Jouer / Regarder et Quitter le salon
    expect(html).not.toContain(">Lancer<");
    expect(html).not.toContain("Retirer");
    expect(html).toContain("Regarder");
    expect(html).toContain("Quitter le salon");
  });

  it("hôte : Lancer actif dès qu'un invité est prêt, Retirer sur les invités", () => {
    const host: LobbyView = {
      ...view,
      role: "host",
      state: "waiting",
      route: null,
      steps: [],
      members: view.members.map((m) => ({ ...m, isMe: m.isHost, phase: m.isHost ? "ready" : "ready", problems: [] })),
    };
    const html = renderToStaticMarkup(createElement(LobbyPanel, { view: host, handlers: handlers() }));
    expect(html).toContain("Votre salon");
    expect(html).toContain("Inviter des amis");
    expect(html).toContain("Fermer le salon");
    console.log(html);
    expect(buttonTag(html, "Lancer")).not.toContain(" disabled=\"\"");
    expect(html.match(/>Retirer</g)).toHaveLength(1);
    // personne de prêt : Lancer grisé
    const blocked = { ...host, members: host.members.map((m) => (m.isHost ? m : { ...m, phase: "joined" as const })) };
    expect(buttonTag(renderToStaticMarkup(createElement(LobbyPanel, { view: blocked, handlers: handlers() })), "Lancer")).toContain(" disabled=\"\"");
  });

  it("fin de partie et erreur du salon avec son action", () => {
    const ended: LobbyView = { ...view, state: "closed", error: { code: "HOST_LEFT" } };
    const html = renderToStaticMarkup(createElement(LobbyPanel, { view: ended, handlers: handlers() }));
    expect(html).toContain("Léa a terminé la partie.");
    expect(html).toContain('data-code="HOST_LEFT"');
    expect(html).toContain("Fermer");
    expect(renderToStaticMarkup(createElement(LobbyPanel, { view: { ...view, state: "closed" }, handlers: handlers() }))).toContain("Partie terminée");
  });
});

describe("chaque code a son texte dans chaque langue", () => {
  const ctx = { host: "Léa", game: "Super Bomberman", maxPlayers: 4 };
  const variants = (code: Code) => [
    { code, expected: "1.17.0", actual: "1.15.0" },
    { code },
  ];

  it.each(ALL_CODES)("%s", (code) => {
    for (const p of variants(code)) {
      const fr = problemText(p, ctx);
      expect(fr.length).toBeGreaterThan(5);
      for (const lang of LANGS) expect(translate(fr, lang), `${code} ${lang} : ${fr}`).not.toBeNull();
      // sans nom d'hôte ni titre connus : « l'hôte », « ce jeu »
      const bare = problemText(p);
      for (const lang of LANGS) expect(translate(bare, lang), `${code} ${lang} : ${bare}`).not.toBeNull();
    }
    const hint = problemHint(code);
    if (hint) for (const lang of LANGS) expect(translate(hint, lang), hint).not.toBeNull();
    for (const role of ["host", "guest"] as const) {
      const action = problemAction(code, role);
      if (action) for (const lang of LANGS) expect(translate(ACTION_LABEL[action], lang), ACTION_LABEL[action]).not.toBeNull();
    }
  });

  it("cœur manquant chez l'hôte : aucun cœur choisi, ou cœur choisi absent, traduits", () => {
    const own = { ...ctx, asHost: true };
    const none = problemText({ code: "CORE_MISSING" }, own);
    const gone = problemText({ code: "CORE_MISSING", expected: "snes9x_libretro.dll" }, own);
    expect(none).toBe("Aucun cœur n’est choisi pour cette console dans RetroArch.");
    expect(gone).toBe("Le cœur snes9x choisi pour cette console n’est pas installé dans RetroArch.");
    const hint = problemHint("CORE_MISSING", own)!;
    expect(hint).toContain("libretro");
    expect(problemAction("CORE_MISSING", "host")).toBe("installCore");
    expect(problemAction("CORE_MISSING", "guest")).toBeNull();
    for (const text of [none, gone, hint]) for (const lang of LANGS) expect(translate(text, lang), `${lang} : ${text}`).not.toBeNull();
  });

  it("messages du §10 en français", () => {
    expect(problemText({ code: "CORE_MISSING", expected: "snes9x_libretro" }, ctx)).toBe("Il vous manque le cœur snes9x utilisé par Léa.");
    expect(problemText({ code: "RA_TOO_OLD", expected: "1.17.0", actual: "1.15.0" }, ctx)).toBe("RetroArch 1.17.0 ou plus récent est nécessaire pour jouer en ligne (vous avez 1.15.0).");
    expect(problemText({ code: "LOBBY_FULL" }, ctx)).toBe("La partie est complète (4 joueurs).");
    // hôte inconnu : « l'hôte » déjà dans la langue de la page, puis la phrase entière traduite
    expect(translate(problemText({ code: "HOST_LEFT" }), "en")).toBe("The host ended the game.");
    expect(translate("Il vous manque le cœur snes9x utilisé par Léa.", "en")).toBe("You're missing the snes9x core used by Léa.");
  });

  it("actions proposées (§10)", () => {
    expect(problemAction("GAME_NOT_FOUND", "guest")).toBe("chooseGame");
    expect(problemAction("GAME_NOT_FOUND", "host")).toBeNull();
    expect(problemAction("NO_ROUTE", "host")).toBe("retryStart");
    expect(problemAction("CONNECT_TIMEOUT", "guest")).toBe("rejoin");
    expect(problemAction("HOST_LAUNCH_FAILED", "host")).toBe("trySolo");
    expect(problemAction("LOBBY_FULL", "guest")).toBe("watch");
    expect(problemAction("RA_MISSING", null)).toBe("installRetroarch");
    expect(problemAction("DESYNC", "guest")).toBeNull();
  });

  it("statuts, étapes et routes traduits", () => {
    const view = fixture<LobbyView>("lobby-view.json");
    const texts = [
      ...view.members.map((m) => memberStatus(m).label),
      memberStatus({ ...view.members[1], phase: "ready", status: "blocked", problems: [{ code: "CORE_MISSING" }] }).label,
      memberStatus({ ...view.members[1], phase: "ready", status: "blocked", problems: [{ code: "GAME_NOT_FOUND" }] }).label,
      memberStatus({ ...view.members[1], phase: "ready", status: "warning" }).label,
      ...(["open", "probe", "launch", "connect"] as const).flatMap((id) => [stepLabel(id, { role: "host" }, "Léa"), stepLabel(id, { role: "guest" }, "Léa")]),
      routeText({ kind: "relay", relayServer: "madrid", rttMs: null })!,
      routeText({ kind: "direct", relayServer: null, rttMs: 24 })!,
      routeText({ kind: "lan", relayServer: null, rttMs: 3 })!,
      routeText({ kind: "udp", relayServer: null, rttMs: null, udp: "lan" })!,
      routeText({ kind: "udp", relayServer: null, rttMs: 4, udp: "lan" })!,
      routeText({ kind: "udp", relayServer: null, rttMs: null, udp: "ipv6" })!,
      routeText({ kind: "udp", relayServer: null, rttMs: 24, udp: "ipv6" })!,
      routeText({ kind: "udp", relayServer: null, rttMs: null, udp: "ipv4" })!,
      routeText({ kind: "udp", relayServer: null, rttMs: 31, udp: "ipv4" })!,
      problemText({ code: "HOST_UNREACHABLE", actual: "nat" }, { host: "Léa", game: "Jeu", maxPlayers: 2, engine: "retroarch" })!,
    ];
    expect(texts).toContain("Cœur manquant");
    expect(texts).toContain("Jeu introuvable");
    expect(texts).toContain("Version différente");
    expect(texts).toContain("Connexion directe, 24 ms");
    expect(texts).toContain("Connexion directe UDP (IPv6), 24 ms");
    expect(texts).toContain("Connexion directe UDP, NAT percé, 31 ms");
    for (const t of texts) for (const lang of LANGS) expect(translate(t, lang), `${lang} : ${t}`).not.toBeNull();
  });
});

describe("salons Dolphin", () => {
  const view = fixture<LobbyView>("lobby-view.json");
  const dolphin: LobbyView = { ...view, engine: "dolphin", route: { kind: "tunnel", relayServer: null, rttMs: null } };

  it("Dolphin joue en ligne la GameCube et la Wii seulement ; RetroArch toutes les consoles", () => {
    expect(onlineEngine({ profileId: "dolphin" }, "gamecube")).toBe("dolphin");
    expect(onlineEngine({ profileId: "dolphin" }, "wii")).toBe("dolphin");
    expect(onlineEngine({ profileId: "dolphin" }, "snes")).toBeNull();
    expect(onlineEngine({ profileId: "retroarch" }, "gamecube")).toBe("retroarch");
    expect(onlineEngine({ profileId: "pcsx2" }, "ps2")).toBeNull();
    expect(onlineEngine(null, "gamecube")).toBeNull();
  });

  it("messages, étapes et route du tunnel, traduits", () => {
    const ctx = { host: "Léa", game: "Mario Party 4", engine: "dolphin" as const };
    const texts = [
      problemText({ code: "DOLPHIN_VERSION_DIFFERS", expected: "2512", actual: "2506" }, ctx),
      problemText({ code: "NETPLAY_DISCOURAGED" }, ctx),
      problemText({ code: "NETPLAY_UNSUPPORTED" }, ctx),
      ...(["open", "probe", "launch", "connect"] as const).flatMap((id) => [stepLabel(id, { role: "host", engine: "dolphin" }, "Léa"), stepLabel(id, { role: "guest", engine: "dolphin" }, "Léa")]),
      routeText(dolphin.route)!,
    ];
    expect(texts[0]).toBe("Dolphin exige la même version chez tous les joueurs : Léa a la 2512, vous la 2506.");
    expect(texts).toContain("Par iNetbox : votre adresse n’est montrée à personne");
    expect(problemAction("DOLPHIN_MISSING", "guest")).toBe("installDolphin");
    expect(problemAction("TUNNEL_LOST", "guest")).toBe("rejoin");
    expect(problemAction("TUNNEL_LOST", "host")).toBe("retryStart");
    for (const t of texts) for (const lang of LANGS) expect(translate(t, lang), `${lang} : ${t}`).not.toBeNull();
  });

  it("ce qu'il reste à faire dans Dolphin, hôte puis invité", () => {
    const meHost = dolphin.members.map((m) => ({ ...m, isMe: m.isHost }));
    const host: LobbyView = { ...dolphin, role: "host", state: "playing", members: meHost, steps: [{ id: "open", state: "done" }, { id: "launch", state: "done" }] };
    const hostGuide = dolphinGuide(host)!;
    expect(hostGuide).toContain("Héberger avec NetPlay");
    expect(dolphinGuide({ ...host, steps: [{ id: "launch", state: "running" }] })).toBeNull();
    expect(dolphinGuide({ ...host, state: "waiting" })).toBeNull();
    expect(dolphinGuide({ ...host, engine: "retroarch" })).toBeNull();
    const guestMembers = dolphin.members.map((m) => (m.isMe ? { ...m, phase: "launched" as const, connected: false } : m));
    const guest: LobbyView = { ...dolphin, role: "guest", state: "playing", members: guestMembers };
    const guestGuide = dolphinGuide(guest)!;
    expect(guestGuide).toContain("Connecter");
    // déjà dans la partie : plus rien à faire
    expect(dolphinGuide({ ...guest, members: guestMembers.map((m) => (m.isMe ? { ...m, connected: true } : m)) })).toBeNull();
    for (const t of [hostGuide, guestGuide]) for (const lang of LANGS) expect(translate(t, lang), `${lang} : ${t}`).not.toBeNull();
  });

  it("réseau local : mode LAN à choisir dans le jeu, textes traduits", () => {
    const meHost = dolphin.members.map((m) => ({ ...m, isMe: m.isHost }));
    const host: LobbyView = { ...dolphin, lan: true, role: "host", state: "playing", members: meHost, steps: [{ id: "open", state: "done" }, { id: "launch", state: "done" }] };
    const guide = dolphinGuide(host)!;
    expect(guide).toContain("mode LAN");
    expect(dolphinGuide({ ...host, steps: [{ id: "launch", state: "running" }] })).toBeNull();
    // invité déjà joint : le rappel reste, il faut toujours choisir le mode LAN dans le jeu
    const guest: LobbyView = { ...dolphin, lan: true, role: "guest", state: "playing", members: dolphin.members.map((m) => (m.isMe ? { ...m, phase: "playing" as const, connected: true } : m)) };
    expect(dolphinGuide(guest)).toBe(guide);
    const texts = [
      guide,
      stepLabel("open", { role: "host", engine: "dolphin", lan: true }, "Léa"),
      problemText({ code: "LAN_PORT_BUSY" }, { engine: "dolphin" }),
      problemHint("LAN_PORT_BUSY")!,
      modeHint("netplay", 8),
      "Mode de jeu", "Réseau local", "Avec Dolphin, en réseau local · Online Multiplayer",
    ];
    expect(modeHint("lan", 8)).toContain("8 consoles");
    expect(translate(modeHint("lan", 8), "en")).toBe("Everyone starts their own game; in the game, choose LAN mode. Up to 8 consoles, linked through iNetbox.");
    expect(problemAction("LAN_PORT_BUSY", "guest")).toBe("rejoin");
    for (const t of texts) for (const lang of LANGS) expect(translate(t, lang), `${lang} : ${t}`).not.toBeNull();
  });
});

describe("salons PPSSPP", () => {
  const view = fixture<LobbyView>("lobby-view.json");
  const psp: LobbyView = { ...view, engine: "ppsspp", route: { kind: "tunnel", relayServer: null, rttMs: null } };

  it("PPSSPP joue en ligne la PSP seulement", () => {
    expect(onlineEngine({ profileId: "ppsspp" }, "psp")).toBe("ppsspp");
    expect(onlineEngine({ profileId: "ppsspp" }, "snes")).toBeNull();
    expect(onlineEngine({ profileId: "retroarch" }, "psp")).toBe("retroarch");
  });

  it("messages, actions et étapes par le tunnel, traduits", () => {
    const ctx = { host: "Léa", game: "Monster Hunter Freedom Unite", engine: "ppsspp" as const };
    const texts = [
      problemText({ code: "PPSSPP_MISSING" }, ctx),
      problemText({ code: "PPSSPP_TOO_OLD", expected: "1.20.1", actual: "1.19.3" }, ctx),
      problemText({ code: "PPSSPP_TOO_OLD", expected: "1.20.1" }, ctx),
      problemText({ code: "PPSSPP_VERSION_DIFFERS", expected: "1.20.4", actual: "1.21.0" }, ctx),
      problemText({ code: "PPSSPP_VERSION_DIFFERS" }, ctx),
      problemText({ code: "PPSSPP_PORTS_BUSY" }, ctx),
      problemText({ code: "TUNNEL_LOST" }, ctx),
      problemText({ code: "NETPLAY_DISCOURAGED" }, ctx),
      problemText({ code: "NETPLAY_UNSUPPORTED" }, ctx),
      problemHint("PPSSPP_VERSION_DIFFERS")!,
      ACTION_LABEL.installPpsspp,
      ACTION_LABEL.updatePpsspp,
      memberStatus({ ...view.members[0], phase: "ready", status: "blocked", problems: [{ code: "PPSSPP_PORTS_BUSY" }] }).label,
      ...(["open", "probe"] as const).map((id) => stepLabel(id, { role: "guest", engine: "ppsspp" }, "Léa")),
    ];
    expect(texts[1]).toBe("PPSSPP 1.20.1 ou plus récent est nécessaire pour jouer en ligne (vous avez 1.19.3).");
    expect(texts[6]).toContain("PPSSPP");
    expect(texts).toContain("Connexion par iNetbox");
    expect(problemAction("PPSSPP_MISSING", "guest")).toBe("installPpsspp");
    expect(problemAction("PPSSPP_TOO_OLD", "host")).toBe("updatePpsspp");
    expect(problemAction("PPSSPP_VERSION_DIFFERS", "guest")).toBe("updatePpsspp");
    expect(problemAction("PPSSPP_PORTS_BUSY", "host")).toBe("retryStart");
    expect(isBlocking("PPSSPP_VERSION_DIFFERS")).toBe(true);
    for (const t of texts) for (const lang of LANGS) expect(translate(t, lang), `${lang} : ${t}`).not.toBeNull();
  });

  it("le geste dans le jeu, une fois le jeu lancé", () => {
    const meHost = psp.members.map((m) => ({ ...m, isMe: m.isHost }));
    const host: LobbyView = { ...psp, role: "host", state: "playing", members: meHost, steps: [{ id: "open", state: "done" }, { id: "launch", state: "done" }] };
    const guide = ppssppGuide(host)!;
    expect(guide).toContain("multijoueur local");
    expect(ppssppGuide({ ...host, steps: [{ id: "launch", state: "running" }] })).toBeNull();
    expect(ppssppGuide({ ...host, state: "waiting" })).toBeNull();
    expect(ppssppGuide({ ...host, engine: "dolphin" })).toBeNull();
    expect(dolphinGuide(host)).toBeNull();
    const guest: LobbyView = { ...psp, role: "guest", state: "playing", members: psp.members.map((m) => (m.isMe ? { ...m, phase: "launched" as const } : m)) };
    expect(ppssppGuide(guest)).toBe(guide);
    expect(ppssppGuide({ ...guest, members: psp.members.map((m) => (m.isMe ? { ...m, phase: "ready" as const } : m)) })).toBeNull();
    for (const lang of LANGS) expect(translate(guide, lang), `${lang} : ${guide}`).not.toBeNull();
  });
});

describe("service simulé, sans Tauri", () => {
  it("chaque commande part avec les bons arguments", async () => {
    const f = fakeBackend();
    setNetplayBackend(f.backend);
    await netplayApi.state();
    await netplayApi.hostCreate(42);
    await netplayApi.invite("friend-1");
    await netplayApi.invites();
    await netplayApi.decline("inv-1");
    await netplayApi.join("inv-2");
    await netplayApi.chooseGame(7);
    await netplayApi.setRole("watch");
    await netplayApi.start();
    await netplayApi.rejoin();
    await netplayApi.trySolo();
    await netplayApi.kick("acc-1");
    await netplayApi.leave();
    expect(f.calls).toEqual([
      ["netplay_state", undefined],
      ["netplay_host_create", { gameId: 42 }],
      ["netplay_invite", { friendId: "friend-1" }],
      ["netplay_invites", undefined],
      ["netplay_decline", { inviteId: "inv-1" }],
      ["netplay_join", { inviteId: "inv-2" }],
      ["netplay_choose_game", { gameId: 7 }],
      ["netplay_set_role", { role: "watch" }],
      ["netplay_start", undefined],
      ["netplay_rejoin", undefined],
      ["netplay_try_solo", undefined],
      ["netplay_kick", { accountId: "acc-1" }],
      ["netplay_leave", undefined],
    ]);
  });

  it("erreurs : Problem en JSON, sauf invite / decline / kick en texte", async () => {
    expect(toFailure("netplay_start", '{"code":"NO_ROUTE"}').problem).toEqual({ code: "NO_ROUTE" });
    expect(toFailure("netplay_join", "panne inattendue").text).toBe("panne inattendue");
    expect(toFailure("netplay_invite", '{"code":"LOBBY_FULL"}').text).toBe('{"code":"LOBBY_FULL"}');
    const f = fakeBackend({ netplay_kick: new Error("Ce joueur a déjà quitté le salon."), netplay_host_create: new Error('{"code":"CORE_MISSING","expected":"snes9x_libretro"}') });
    setNetplayBackend(f.backend);
    await expect(netplayApi.kick("x")).rejects.toMatchObject({ text: "Ce joueur a déjà quitté le salon.", problem: null });
    const err = await netplayApi.hostCreate(1).catch((e) => e);
    expect(err).toBeInstanceOf(NetplayFailure);
    expect(err.problem).toEqual({ code: "CORE_MISSING", expected: "snes9x_libretro" });
  });

  it("un échec va dans la fenêtre de message, Réessayer relance la même commande", async () => {
    let fail = true;
    const f = fakeBackend({ netplay_start: () => (fail ? new Error('{"code":"NO_ROUTE"}') : null) });
    setNetplayBackend(f.backend);
    await lobbyActions.start();
    expect(useNetplay.getState().failure?.failure.problem?.code).toBe("NO_ROUTE");
    fail = false;
    runAction("retry", { chooseGame: () => undefined }, null);
    await vi.waitFor(() => expect(f.calls.filter(([c]) => c === "netplay_start")).toHaveLength(2));
    expect(useNetplay.getState().failure).toBeNull();
  });

  it("actions des messages : bonnes commandes, choix du jeu par l'écran", async () => {
    const f = fakeBackend();
    setNetplayBackend(f.backend);
    const chooseGame = vi.fn();
    const view = fixture<LobbyView>("lobby-view.json");
    runAction("watch", { chooseGame }, view);
    runAction("retryStart", { chooseGame }, view);
    runAction("rejoin", { chooseGame }, view);
    runAction("trySolo", { chooseGame }, view);
    runAction("chooseGame", { chooseGame }, view);
    await vi.waitFor(() => expect(f.calls).toHaveLength(4));
    expect(f.calls).toEqual([["netplay_set_role", { role: "watch" }], ["netplay_start", undefined], ["netplay_rejoin", undefined], ["netplay_try_solo", undefined]]);
    expect(chooseGame).toHaveBeenCalledOnce();
    await lobbyActions.chooseGame(9);
    await lobbyActions.kick("acc-2");
    expect(f.calls.slice(-2)).toEqual([["netplay_choose_game", { gameId: 9 }], ["netplay_kick", { accountId: "acc-2" }]]);
  });

  it("vue reçue : la commande et l'événement netplay://state mettent le salon à jour", async () => {
    const view = fixture<LobbyView>("lobby-view.json");
    const f = fakeBackend({ netplay_state: null, netplay_invites: [], netplay_join: view });
    setNetplayBackend(f.backend);
    const off = attachNetplay();
    await vi.waitFor(() => expect(f.calls.map(([c]) => c)).toEqual(["netplay_state", "netplay_invites", "netplay_join_requests"]));
    await runNetplay(() => netplayApi.join("inv"));
    expect(useNetplay.getState().view?.lobbyId).toBe(view.lobbyId);
    expect(useNetplay.getState().shown).toBe(true);
    await vi.waitFor(() => expect(f.emit).toBeDefined());
    f.emit("netplay://state", { ...view, state: "closed" });
    expect(useNetplay.getState().view?.state).toBe("closed");
    f.emit("netplay://state", null);
    expect(useNetplay.getState().view).toBeNull();
    lobbyActions.leave();
    off();
  });

  it("notification d'invitation : ouvre l'invitation Online Multiplayer", async () => {
    const invite = fixture<Invite>("invite.json");
    const f = fakeBackend({ netplay_state: null, netplay_invites: [invite] });
    setNetplayBackend(f.backend);
    attachNetplay();
    f.emit("netplay://invite", invite);
    await vi.waitFor(() => expect(useNetplay.getState().invites).toHaveLength(1));
    await openNetplayInvite(invite.id);
    expect(useNetplay.getState().invite?.id).toBe(invite.id);
    // invitation inconnue : relue, puis « Ce salon n'existe plus »
    useNetplay.setState({ invite: null, invites: [] });
    await openNetplayInvite("absente");
    expect(useNetplay.getState().invite).toBeNull();
    expect(useNetplay.getState().failure?.failure.problem?.code).toBe("LOBBY_GONE");
  });
});

describe("salons Flycast, xemu, Azahar, Eden et melonDS", () => {
  const view = fixture<LobbyView>("lobby-view.json");
  const engines = ["flycast", "xemu", "azahar", "eden", "melonds"] as const;

  it("chaque émulateur porte ses consoles, avec son propre profil seulement", () => {
    expect(onlineEngine({ profileId: "flycast" }, "dreamcast")).toBe("flycast");
    expect(onlineEngine({ profileId: "flycast" }, "arcade")).toBe("flycast");
    expect(onlineEngine({ profileId: "xemu" }, "xbox")).toBe("xemu");
    expect(onlineEngine({ profileId: "azahar" }, "3ds")).toBe("azahar");
    expect(onlineEngine({ profileId: "eden" }, "switch")).toBe("eden");
    expect(onlineEngine({ profileId: "melonds" }, "ds")).toBe("melonds");
    expect(onlineEngine({ profileId: "melonds" }, "3ds")).toBeNull();
    expect(onlineEngine({ profileId: "retroarch" }, "dreamcast")).toBe("retroarch");
  });

  it("messages, étapes, exigences et gestes, traduits", () => {
    const texts: string[] = [];
    for (const engine of engines) {
      const ctx = { host: "Léa", game: "Soulcalibur", engine };
      texts.push(
        problemText({ code: "EMU_MISSING", expected: ENGINE_NAME[engine] }, ctx),
        problemText({ code: "EMU_VERSION_DIFFERS", expected: "2.5", actual: "2.4" }, ctx),
        problemText({ code: "TUNNEL_LOST" }, ctx),
        problemText({ code: "NETPLAY_UNSUPPORTED" }, ctx),
        problemText({ code: "NETPLAY_DISCOURAGED" }, ctx),
        problemHint("EMU_VERSION_DIFFERS", ctx)!,
        ...requirements(engine),
        ...(["open", "probe"] as const).map((id) => stepLabel(id, { role: "guest", engine }, "Léa")),
      );
      for (const role of ["host", "guest"] as const) {
        const g = engineGuide(engine, role, 24873);
        if (g) texts.push(g);
      }
    }
    expect(texts).toContain("Flycast exige la même version chez tous les joueurs : Léa a la 2.5, vous la 2.4.");
    expect(texts).toContain("Ouverture du réseau local par iNetbox");
    expect(engineGuide("flycast", "guest", null)).toBeNull();
    expect(engineGuide("azahar", "guest", 24873)).toContain("port 24873");
    expect(problemText({ code: "EMU_PORT_BUSY", expected: "7064", actual: "melonDS" }, { engine: "melonds" })).toContain("7064");
    expect(problemAction("EMU_MISSING", "guest")).toBe("installEmu");
    expect(problemAction("EMU_VERSION_DIFFERS", "host")).toBe("updateEmu");
    expect(problemAction("EMU_PORT_BUSY", "guest")).toBe("rejoin");
    for (const t of texts) for (const lang of LANGS) expect(translate(t, lang), `${lang} : ${t}`).not.toBeNull();
  });

  it("le geste n'apparaît qu'une fois le jeu lancé, avec le port de la salle", () => {
    const meHost = view.members.map((m) => ({ ...m, isMe: m.isHost }));
    const host: LobbyView = { ...view, engine: "azahar", joinPort: 24873, role: "host", state: "playing", members: meHost, steps: [{ id: "launch", state: "done" }] };
    expect(emuGuide(host)).toContain("24873");
    expect(emuGuide({ ...host, state: "waiting" })).toBeNull();
    expect(emuGuide({ ...host, engine: "flycast" })).toBeNull();
    expect(emuGuide({ ...host, engine: "ppsspp" })).toBeNull();
    expect(emuGuide({ ...host, engine: "retroarch" })).toBeNull();
  });
});

describe("serveurs recréés (mode infrastructure de PPSSPP)", () => {
  it("explication et problèmes, traduits", async () => {
    const { serversHint, serversProblem, modeHint } = await import("./Opening");
    const texts = [
      serversHint({ service: "ppsspp-infra", listedAs: "WipEout Pulse", credits: "The AG Racing Foundation" }),
      serversHint({ service: "ppsspp-infra" }),
      serversProblem({ service: "ppsspp-infra", problem: { code: "EMU_TOO_OLD", expected: "1.19", actual: "1.18.1" } })!,
      serversProblem({ service: "ppsspp-infra", problem: { code: "EMU_TOO_OLD", expected: "1.19" } })!,
      serversProblem({ service: "ppsspp-infra", problem: { code: "EMU_MISSING" } })!,
      modeHint("netplay", 4, "psp"),
      serversHint({ service: "rpcn", listedAs: "Lea42", credits: "RPCN" }),
      serversHint({ service: "rpcn" }),
      serversProblem({ service: "rpcn", problem: { code: "RPCN_ACCOUNT" } })!,
      serversProblem({ service: "rpcn", problem: { code: "CONFIG_MISSING" } })!,
      serversProblem({ service: "rpcn", problem: { code: "EMU_MISSING" } })!,
      "Sur les serveurs RPCN, par RPCS3",
      "Sur les serveurs de PS Rewired, par PCSX2",
      serversHint({ service: "wiimmfi", listedAs: "Mario Kart Wii", firstTime: true }),
      serversHint({ service: "wiimmfi", listedAs: "Mario Kart Wii" }),
      serversProblem({ service: "wiimmfi", problem: { code: "TOOL_MISSING" } })!,
      serversProblem({ service: "wiimmfi", problem: { code: "EMU_MISSING" } })!,
      "Pas assez d’espace libre pour la copie Wiimmfi du jeu.",
      "Image RVZ : DolphinTool est introuvable à côté de Dolphin.",
      "Le patch Wiimmfi a échoué.",
      serversHint({ service: "dcnet", credits: "DCNet" }),
      serversHint({ service: "ds-wfc", credits: "WiiLink WFC" }),
      serversHint({ service: "xbox-insignia", credits: "Insignia" }),
      serversProblem({ service: "xbox-insignia", problem: { code: "CONFIG_MISSING" } })!,
      serversProblem({ service: "xbox-insignia", problem: { code: "EMU_MISSING" } })!,
      "Réglages de xemu illisibles.",
      "Réglages de xemu impossibles à écrire.",
      serversProblem({ service: "ds-wfc", problem: { code: "EXTERNAL_FIRMWARE" } })!,
      serversProblem({ service: "ds-wfc", problem: { code: "CONFIG_MISSING" } })!,
      serversProblem({ service: "ds-wfc", problem: { code: "EMU_MISSING" } })!,
      "Réglages Wi-Fi de melonDS dans une forme inattendue : non modifiés.",
      "Réglages Wi-Fi de melonDS impossibles à écrire.",
      serversProblem({ service: "dcnet", problem: { code: "EMU_TOO_OLD", expected: "2.5", actual: "2.4" } })!,
      serversProblem({ service: "dcnet", problem: { code: "EMU_MISSING" } })!,
      "La décompression de l’image RVZ a échoué.",
      serversHint({ service: "ps2-rewired", credits: "PS Rewired" }),
      serversProblem({ service: "ps2-rewired", problem: { code: "CONFIG_MISSING" } })!,
      serversProblem({ service: "ps2-rewired", problem: { code: "EMU_MISSING" } })!,
      "Réglages de RPCS3 dans une forme inattendue : non modifiés.",
    ];
    expect(texts[0]).toContain("The AG Racing Foundation");
    expect(texts[2]).toContain("1.18.1");
    expect(serversProblem({ service: "ppsspp-infra" })).toBeNull();
    for (const t of texts) for (const lang of LANGS) expect(translate(t, lang), `${lang} : ${t}`).not.toBeNull();
  });
});
