// Le « natif » de la page : les commandes netplay qu'appelle l'onglet Salons, refaites contre
// l'iNetbox local avec le jeton du joueur de la page (même routes et mêmes messages qu'`api.rs`).
// Le reste d'iBox n'a pas de natif ici : ses commandes échouent sans bruit.
type Handler = (e: { payload: unknown }) => void;
const handlers = new Map<string, Set<Handler>>();
export async function listen<T>(event: string, handler: (e: { payload: T }) => void): Promise<() => void> {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event)!.add(handler as Handler);
  return () => void handlers.get(event)!.delete(handler as Handler);
}
export async function emit() {}
function fire(event: string, payload: unknown) {
  for (const h of handlers.get(event) ?? []) h({ payload });
}

let token = "";
export function useToken(t: string) {
  token = t;
}

/** Message fixe par code, comme `NetApi::call` (jamais le texte reçu). */
const TEXT: Record<string, string> = {
  WRONG_PASSWORD: "Mot de passe incorrect.",
  BANNED: "L'hôte vous a retiré de ce salon.",
  COMMUNITY_SUSPENDED: "Votre accès à la Communauté est suspendu.",
  REPORT_LIMIT: "Limite de signalements atteinte pour aujourd'hui.",
  RATE_LIMITED: "Trop d'essais : patientez avant de réessayer.",
  TEXT_REFUSED: "Bibox a refusé ce texte : insultes, numéros, e-mails et liens ne passent pas.",
  TOO_MANY_PLAYERS: "Ce jeu n'a pas autant de places.",
  NOT_HOST: "Réservé à l'hôte du salon.",
  PASSWORD_REQUIRED: "Un salon privé demande un mot de passe.",
  TOO_FEW_PLACES: "Il y a déjà plus de joueurs que de places.",
  PLAYING: "La visibilité se change entre deux parties.",
  ALREADY_MEMBER: "Déjà dans le salon.",
};

export async function api(method: string, path: string, body?: unknown, as = token) {
  const res = await fetch(path, {
    method,
    headers: { authorization: `Bearer ${as}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const value = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const code: string = value?.error?.code ?? "";
    if (code === "NOT_FOUND" || code === "LOBBY_GONE") throw JSON.stringify({ code: "LOBBY_GONE" });
    if (code === "LOBBY_FULL") throw JSON.stringify({ code: "LOBBY_FULL" });
    throw TEXT[code] ?? "iNetbox est injoignable.";
  }
  return value;
}

/** Vue minimale d'un salon rejoint, comme `view::build` (l'onglet n'en lit que l'identifiant). */
type State = { id: string; rev: number; hostId: string; game: { platformId: string; title: string }; visibility: string; name: string | null; maxPlayers: number; capacity: number; state: string; members: { accountId: string; name: string; joinedAt: number; role: string; phase: string }[]; chat: unknown[] };
function view(state: State, me: string) {
  return {
    lobbyId: state.id, role: state.hostId === me ? "host" : "guest", state: state.state, game: { ...state.game, gameId: null },
    visibility: state.visibility, name: state.name, maxPlayers: state.maxPlayers, capacity: state.capacity, myRole: "play",
    members: state.members.map((m, i) => ({ accountId: m.accountId, name: m.name, slot: i + 1, isHost: m.accountId === state.hostId, isMe: m.accountId === me, role: m.role, phase: m.phase, status: "ready", problems: [], connected: false })),
    route: null, steps: [], error: null, chat: state.chat,
  };
}

/** Salon en cours de la page, relu par long-poll comme `session::poll_loop`. */
let current: State | null = null;
let generation = 0;
function follow(state: State) {
  current = state;
  fire("netplay://state", view(state, me));
  const mine = ++generation;
  void (async () => {
    while (mine === generation && current) {
      try {
        const next: State = await api("GET", `/v1/netplay/lobbies/${current.id}?since=${current.rev}&wait=20`);
        if (mine !== generation) return;
        current = next;
        fire("netplay://state", view(next, me));
      } catch {
        if (mine === generation) { current = null; fire("netplay://state", null); }
        return;
      }
    }
  })();
  return view(state, me);
}
const games = new Map<number, { platformId: string; title: string }>();
export function setGames(list: { dbId?: number; platformId: string; title: string }[]) {
  for (const g of list) if (g.dbId !== undefined) games.set(g.dbId, { platformId: g.platformId, title: g.title });
}
let manifest: unknown = null;
export function setManifest(m: unknown) {
  manifest = m;
}

let me = "";
export function setMe(id: string) {
  me = id;
}

export async function invoke(cmd: string, args: Record<string, unknown> = {}): Promise<unknown> {
  switch (cmd) {
    case "netplay_state":
      return current ? view(current, me) : null;
    case "netplay_host_create": {
      const game = games.get(args.gameId as number);
      return follow(await api("POST", "/v1/netplay/lobbies", { game, maxPlayers: 4, manifest, ...((args.opening as object) ?? {}) }));
    }
    case "netplay_room_settings":
      return follow(await api("PATCH", `/v1/netplay/lobbies/${current!.id}`, args.settings));
    case "netplay_chat_send":
      follow(await api("POST", `/v1/netplay/lobbies/${current!.id}/chat`, args.message));
      return null;
    case "netplay_chat_delete":
      await api("DELETE", `/v1/netplay/lobbies/${current!.id}/chat/${args.messageId}`);
      return null;
    case "netplay_leave": {
      const s = current;
      current = null; generation++;
      fire("netplay://state", null);
      if (s) await api("DELETE", s.hostId === me ? `/v1/netplay/lobbies/${s.id}` : `/v1/netplay/lobbies/${s.id}/members/me`).catch(() => null);
      return null;
    }
    case "netplay_invites":
      return [];
    case "netplay_rooms":
      return (await api("GET", "/v1/netplay/rooms")).items;
    case "netplay_join_room": {
      const body: Record<string, unknown> = { manifest: null, role: "play" };
      if (args.password) body.password = args.password;
      return follow(await api("POST", `/v1/netplay/lobbies/${args.lobbyId}/join`, body));
    }
    // « Demander à rejoindre » : relève des réponses toutes les 2 s tant qu'une demande attend (le natif : 10 s)
    case "netplay_friend_lobbies":
      return (await api("GET", "/v1/netplay/friends")).items;
    case "netplay_ask_join":
      await api("POST", `/v1/netplay/lobbies/${args.lobbyId}/requests`);
      void watchRequests();
      return null;
    case "netplay_join_requests":
      return api("GET", "/v1/netplay/requests");
    case "netplay_answer_request":
      if (args.accept) await api("POST", `/v1/netplay/requests/${args.requestId}/accept`);
      else await api("DELETE", `/v1/netplay/requests/${args.requestId}`);
      return null;
    case "netplay_join": {
      const invite = (await api("GET", "/v1/netplay/invites")).items.find((i: { id: string }) => i.id === args.inviteId);
      if (!invite) throw JSON.stringify({ code: "LOBBY_GONE" });
      return follow(await api("POST", `/v1/netplay/lobbies/${invite.lobbyId}/join`, { manifest: null, role: "play" }));
    }
    case "netplay_report":
      return api("POST", `/v1/netplay/lobbies/${args.lobbyId}/report`, { reason: args.reason, ...(args.accountId ? { accountId: args.accountId } : {}) });
    default:
      throw `Commande ${cmd} absente de la page de développement.`;
  }
}

let watching = false;
async function watchRequests() {
  if (watching) return;
  watching = true;
  try {
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const list = await api("GET", "/v1/netplay/requests");
      fire("netplay://requests", list);
      if (!list.outgoing.some((q: { status: string }) => q.status === "pending")) return;
    }
  } finally {
    watching = false;
  }
}
