/**
 * Online Multiplayer (RetroArch) : appels des commandes Tauri et écoute des événements du contrat
 * (`./types.ts`). L'interface n'affiche que la `LobbyView` reçue du natif : rien n'est recalculé ici.
 *
 * Le transport est remplaçable (`setNetplayBackend`) : les essais simulent le natif sans Tauri.
 */
import { create } from "zustand";
import { sound, type SoundCue } from "../sound";
import { capabilities } from "../capabilities";
import type { Code, FriendLobby, Invite, JoinRequest, JoinRequests, LobbyView, Opening, Problem, QuickPhrase, Role, Room, RoomSettings, ServersInfo } from "./types";

export * from "./types";

export interface NetplayBackend {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
  listen<T>(event: string, cb: (payload: T) => void): Promise<() => void>;
}

const tauriBackend: NetplayBackend = {
  async invoke(cmd, args) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke(cmd, args);
  },
  async listen(event, cb) {
    const { listen } = await import("@tauri-apps/api/event");
    return listen(event, (e) => cb(e.payload as never));
  },
};

let backend: NetplayBackend = tauriBackend;

/** Remplace le transport (essais). Sans argument : revient à Tauri. */
export function setNetplayBackend(b?: NetplayBackend) {
  backend = b ?? tauriBackend;
}

/** Commandes dont l'erreur est un texte français à montrer tel quel (et non un `Problem`). */
const TEXT_ERRORS = new Set(["netplay_invite", "netplay_decline", "netplay_kick", "netplay_rooms", "netplay_report", "netplay_room_settings", "netplay_chat_send", "netplay_chat_delete", "netplay_friend_lobbies", "netplay_ask_join", "netplay_answer_request", "netplay_servers_play"]);

/** Échec d'une commande : un `Problem` (message traduit par l'interface) ou un texte déjà rédigé. */
export class NetplayFailure extends Error {
  constructor(
    readonly problem: Problem | null,
    readonly text: string | null,
  ) {
    super(problem ? problem.code : (text ?? ""));
  }
}

const CODES = new Set<string>([
  "RA_MISSING", "RA_TOO_OLD", "CORE_MISSING", "GAME_NOT_FOUND", "GAME_DIFFERENT", "NETPLAY_UNSUPPORTED", "LOBBY_FULL", "LOBBY_GONE",
  "CORE_VERSION_DIFFERS", "RA_VERSION_DIFFERS", "NETPLAY_DISCOURAGED", "NO_ROUTE", "HOST_UNREACHABLE", "HOST_LAUNCH_FAILED",
  "GUEST_LAUNCH_FAILED", "CONNECT_TIMEOUT", "CORE_REFUSED", "PLATFORM_REFUSED", "KEY_CHANGED", "TICKET_INVALID", "HOST_LEFT",
  "DESYNC", "INETBOX_DOWN",
] satisfies Code[]);

/** Erreur brute d'une commande → `NetplayFailure`. */
export function toFailure(cmd: string, e: unknown): NetplayFailure {
  if (e instanceof NetplayFailure) return e;
  const raw = typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
  if (!TEXT_ERRORS.has(cmd)) {
    try {
      const p = JSON.parse(raw) as Problem;
      if (p && typeof p === "object" && CODES.has(p.code)) return new NetplayFailure(p, null);
    } catch {
      // pas du JSON : texte rendu tel quel
    }
  }
  return new NetplayFailure(null, raw);
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return (await backend.invoke(cmd, args)) as T;
  } catch (e) {
    throw toFailure(cmd, e);
  }
}

export const netplayApi = {
  state: () => call<LobbyView | null>("netplay_state"),
  hostCreate: (gameId: number, opening?: Opening) => call<LobbyView>("netplay_host_create", opening ? { gameId, opening } : { gameId }),
  /** Jeu GameCube jouable en réseau local par Dolphin : consoles reliées au plus, sinon `null`. */
  lanSupport: (gameId: number) => call<number | null>("netplay_lan_support", { gameId }),
  /** Serveurs recréés du jeu (mode infrastructure de PPSSPP…), sinon `null`. */
  serversSupport: (gameId: number) => call<ServersInfo | null>("netplay_servers_support", { gameId }),
  /** Lance le jeu sur ses serveurs recréés (réglages de l'émulateur posés pour la partie, puis remis). */
  serversPlay: (gameId: number) => call<number>("netplay_servers_play", { gameId }),
  rooms: () => call<Room[]>("netplay_rooms"),
  joinRoom: (lobbyId: string, password?: string) => call<LobbyView>("netplay_join_room", { lobbyId, password: password ?? null }),
  report: (lobbyId: string, reason: string, accountId?: string) => call<void>("netplay_report", { lobbyId, reason, accountId: accountId ?? null }),
  roomSettings: (settings: RoomSettings) => call<LobbyView>("netplay_room_settings", { settings }),
  chatSend: (message: { text: string } | { quick: QuickPhrase }) => call<void>("netplay_chat_send", { message }),
  chatDelete: (messageId: string) => call<void>("netplay_chat_delete", { messageId }),
  invite: (friendId: string) => call<void>("netplay_invite", { friendId }),
  invites: () => call<Invite[]>("netplay_invites"),
  decline: (inviteId: string) => call<void>("netplay_decline", { inviteId }),
  join: (inviteId: string) => call<LobbyView>("netplay_join", { inviteId }),
  chooseGame: (gameId: number) => call<LobbyView>("netplay_choose_game", { gameId }),
  setRole: (role: Role) => call<LobbyView>("netplay_set_role", { role }),
  start: () => call<void>("netplay_start"),
  rejoin: () => call<void>("netplay_rejoin"),
  trySolo: () => call<void>("netplay_try_solo"),
  kick: (accountId: string) => call<void>("netplay_kick", { accountId }),
  leave: () => call<void>("netplay_leave"),
  friendLobbies: () => call<FriendLobby[]>("netplay_friend_lobbies"),
  askJoin: (lobbyId: string) => call<void>("netplay_ask_join", { lobbyId }),
  joinRequests: () => call<JoinRequests>("netplay_join_requests"),
  answerRequest: (requestId: string, accept: boolean) => call<void>("netplay_answer_request", { requestId, accept }),
};

/** Échec à montrer hors du salon (création refusée, invitation impossible…), avec de quoi réessayer. */
export interface ShownFailure {
  failure: NetplayFailure;
  /** Titre du jeu et nom de l'hôte connus au moment de l'échec (pour le message). */
  game?: string;
  host?: string;
  platformId?: string;
  /** Jeu de la bibliothèque concerné (hôte : installer le cœur qui lui manque). */
  gameId?: number;
  /** Échec en créant son propre salon (messages tournés vers l'hôte). */
  asHost?: boolean;
  retry?: () => Promise<unknown>;
}

interface NetplayStore {
  view: LobbyView | null;
  invites: Invite[];
  /** Salon affiché en plein écran (sinon réduit en pastille). */
  shown: boolean;
  /** Invitation ouverte dans la fenêtre Rejoindre / Refuser. */
  invite: Invite | null;
  failure: ShownFailure | null;
  /** Une commande est en cours (boutons désactivés). */
  busy: boolean;
  /** Demandes à rejoindre reçues (hôte) et envoyées (docs/ONLINE-MULTIPLAYER.md). */
  requests: JoinRequests;
  /** Salons des amis visibles, relus tant qu'un écran les montre (`watchFriendLobbies`). */
  friendLobbies: FriendLobby[];
}

export const useNetplay = create<NetplayStore>(() => ({
  view: null, invites: [], shown: false, invite: null, failure: null, busy: false,
  requests: { incoming: [], outgoing: [] }, friendLobbies: [],
}));

/**
 * Son d'un changement dans le même salon : la partie démarre, un autre joueur arrive ou repart.
 * Rien à l'ouverture d'un salon ni à sa fermeture (leurs écrans ont déjà leur son).
 */
export function lobbyCue(prev: LobbyView | null, view: LobbyView | null): SoundCue | null {
  if (!prev || !view || prev.lobbyId !== view.lobbyId) return null;
  if (prev.state === "waiting" && view.state === "playing") return "lobbyStart";
  const others = (v: LobbyView) => new Set(v.members.filter((m) => !m.isMe).map((m) => m.accountId));
  const before = others(prev), after = others(view);
  if ([...after].some((id) => !before.has(id))) return "lobbyJoin";
  if ([...before].some((id) => !after.has(id))) return "lobbyLeave";
  return null;
}

function setView(view: LobbyView | null) {
  const prev = useNetplay.getState().view;
  const cue = lobbyCue(prev, view);
  if (cue) sound.play(cue);
  // un nouveau salon s'ouvre en grand ; la fin d'un salon le montre aussi (bandeau de fin)
  const opened = !!view && (!prev || prev.lobbyId !== view.lobbyId);
  useNetplay.setState((s) => ({ view, shown: view ? s.shown || opened : false }));
}

/**
 * Lance une commande depuis l'interface : `busy` pendant l'appel, échec rangé dans `failure`
 * (fenêtre de message) avec de quoi réessayer. Renvoie le résultat, ou `undefined` en cas d'échec.
 */
export async function runNetplay<T>(fn: () => Promise<T>, context: Omit<ShownFailure, "failure" | "retry"> = {}): Promise<T | undefined> {
  useNetplay.setState({ busy: true, failure: null });
  try {
    const out = await fn();
    // les commandes qui renvoient la vue la donnent tout de suite (l'événement suit)
    if (out && typeof out === "object" && "lobbyId" in (out as object)) setView(out as unknown as LobbyView);
    return out;
  } catch (e) {
    useNetplay.setState({ failure: { ...context, failure: toFailure("", e), retry: fn } });
    return undefined;
  } finally {
    useNetplay.setState({ busy: false });
  }
}

/** Fiche d'un jeu › Jouer en ligne : crée le salon (entre amis par défaut) et l'ouvre. */
export function hostGame(gameId: number, title: string, platformId: string, opening?: Opening) {
  // cœur RetroArch de la console absent : installé tout seul (serveur officiel de libretro), puis le
  // salon est créé ; le message « cœur manquant » ne reste que si l'installation échoue
  const create = async () => {
    try {
      return await netplayApi.hostCreate(gameId, opening);
    } catch (e) {
      if (toFailure("", e).problem?.code !== "CORE_MISSING") throw e;
      const { launcherApi } = await import("../launcher");
      await launcherApi.coreInstall(gameId);
      return netplayApi.hostCreate(gameId, opening);
    }
  };
  return runNetplay(create, { game: title, platformId, asHost: true, gameId }).then((v) => {
    if (v) useNetplay.setState({ shown: true });
    return v;
  });
}

/** Rejoindre : entre dans le salon de l'invitation et l'ouvre. */
export function joinInvite(invite: Invite) {
  useNetplay.setState({ invite: null });
  return runNetplay(() => netplayApi.join(invite.id), { game: invite.game.title, host: invite.fromName, platformId: invite.game.platformId }).then((v) => {
    if (v) useNetplay.setState({ shown: true });
    return v;
  });
}

/**
 * Salons › Rejoindre : entre sans invitation. Un refus en texte (mot de passe incorrect, renvoyé par
 * l'hôte, trop d'essais) est rendu à l'appelant pour l'afficher dans sa fenêtre ; un problème connu
 * (salon complet ou disparu) passe par la fenêtre de message habituelle.
 */
export async function joinRoom(room: Room, password?: string): Promise<{ ok: true } | { ok: false; text: string | null }> {
  useNetplay.setState({ busy: true, failure: null });
  try {
    setView(await netplayApi.joinRoom(room.id, password));
    useNetplay.setState({ shown: true });
    return { ok: true };
  } catch (e) {
    const failure = toFailure("netplay_join_room", e);
    if (failure.problem) {
      useNetplay.setState({ failure: { failure, game: room.game.title, host: room.hostName, platformId: room.game.platformId } });
      return { ok: false, text: null };
    }
    return { ok: false, text: failure.text };
  } finally {
    useNetplay.setState({ busy: false });
  }
}

export function declineInvite(invite: Invite) {
  useNetplay.setState((s) => ({ invite: null, invites: s.invites.filter((i) => i.id !== invite.id) }));
  return netplayApi.decline(invite.id).catch(() => undefined);
}

/** Clic sur la notification d'invitation : ouvre la fenêtre Rejoindre / Refuser. */
export function openNetplayInvite(inviteId: string) {
  const found = useNetplay.getState().invites.find((i) => i.id === inviteId);
  if (found) {
    useNetplay.setState({ invite: found });
    return Promise.resolve(found);
  }
  return netplayApi.invites().then(
    (invites) => {
      const invite = invites.find((i) => i.id === inviteId) ?? null;
      useNetplay.setState({ invites, invite });
      // invitation déjà expirée ou retirée
      if (!invite) useNetplay.setState({ failure: { failure: new NetplayFailure({ code: "LOBBY_GONE" }, null) } });
      return invite;
    },
    () => null,
  );
}

// ---- Demander à rejoindre (docs/ONLINE-MULTIPLAYER.md)

/** Salon d'un ami où il joue en ligne (celui qu'il héberge d'abord). */
export function friendLobbyOf(lobbies: FriendLobby[], friendId: string): FriendLobby | null {
  return lobbies.find((l) => l.hostId === friendId) ?? lobbies.find((l) => l.friendIds.includes(friendId)) ?? null;
}

export function refreshFriendLobbies() {
  return netplayApi.friendLobbies().then(
    (friendLobbies) => useNetplay.setState({ friendLobbies }),
    () => undefined,
  );
}

let watchers = 0;
let watchTimer: number | undefined;
/** Relit les salons des amis tant qu'au moins un écran les montre (toutes les 15 s). */
export function watchFriendLobbies(): () => void {
  watchers += 1;
  if (watchers === 1) {
    void refreshFriendLobbies();
    watchTimer = window.setInterval(() => void refreshFriendLobbies(), 15_000);
  }
  return () => {
    watchers -= 1;
    if (watchers === 0) window.clearInterval(watchTimer);
  };
}

/** Demandeur : demande à entrer. Refus d'iNetbox (complet, renvoyé, trop de demandes) rendu en texte. */
export async function askToJoin(lobby: FriendLobby): Promise<string | null> {
  try {
    await netplayApi.askJoin(lobby.lobbyId);
    sound.play("select");
    await refreshFriendLobbies();
    return null;
  } catch (e) {
    sound.play("error");
    return toFailure("netplay_ask_join", e).text;
  }
}

/** Hôte : accepte ou refuse ; demandeur : retire sa demande (`accept` faux). */
export async function answerRequest(requestId: string, accept: boolean): Promise<string | null> {
  useNetplay.setState((s) => ({
    requests: { incoming: s.requests.incoming.filter((q) => q.id !== requestId), outgoing: s.requests.outgoing.filter((q) => q.id !== requestId) },
  }));
  try {
    await netplayApi.answerRequest(requestId, accept);
    sound.play(accept ? "select" : "back");
    return null;
  } catch (e) {
    return toFailure("netplay_answer_request", e).text;
  } finally {
    void refreshFriendLobbies();
  }
}

/** Réponses reçues à traiter une seule fois : entrer (acceptée), prévenir (refusée). */
export function requestActions(list: JoinRequests, handled: Set<string>): { join: JoinRequest[]; refused: JoinRequest[] } {
  const join: JoinRequest[] = [];
  const refused: JoinRequest[] = [];
  for (const q of list.outgoing) {
    if (q.status === "pending" || handled.has(q.id)) continue;
    if (q.status === "accepted" && !q.inviteId) continue;
    handled.add(q.id);
    (q.status === "accepted" ? join : refused).push(q);
  }
  return { join, refused };
}

const handledRequests = new Set<string>();
function applyRequests(requests: JoinRequests | null) {
  if (!requests) return;
  useNetplay.setState({ requests });
  const { join, refused } = requestActions(requests, handledRequests);
  for (const q of join) {
    // l'hôte a dit oui : on entre comme par son invitation (vérification, ticket, lancement)
    void runNetplay(() => netplayApi.join(q.inviteId!), { game: q.game.title, host: q.hostName, platformId: q.game.platformId }).then((v) => {
      if (v) useNetplay.setState({ shown: true });
    });
  }
  for (const q of refused) {
    sound.play("back");
    useNetplay.setState({ failure: { failure: new NetplayFailure(null, `${q.hostName} n’a pas accepté votre demande pour le moment.`), game: q.game.title, host: q.hostName } });
  }
  if (join.length || refused.length) void refreshFriendLobbies();
}

/** Abonnement aux événements natifs (fenêtre principale). */
export function attachNetplay(): () => void {
  // pas de jeu en ligne sur l'appareil (Android pour l'instant, docs/ANDROID.md §35)
  if (!capabilities().netplay) return () => undefined;
  const offs: Promise<() => void>[] = [];
  void netplayApi.state().then((v) => setView(v), () => undefined);
  void netplayApi.invites().then((invites) => useNetplay.setState({ invites }), () => undefined);
  void netplayApi.joinRequests().then(applyRequests, () => undefined);
  offs.push(backend.listen<JoinRequests>("netplay://requests", applyRequests));
  offs.push(backend.listen<LobbyView | null>("netplay://state", (v) => setView(v)));
  offs.push(
    backend.listen<Invite>("netplay://invite", (i) =>
      useNetplay.setState((s) => ({ invites: [...s.invites.filter((x) => x.id !== i.id), i] })),
    ),
  );
  return () => offs.forEach((p) => void p.then((off) => off(), () => undefined));
}
