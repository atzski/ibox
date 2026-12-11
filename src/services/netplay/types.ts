/**
 * Online Multiplayer (RetroArch) : types communs. Conception : `docs/ONLINE-MULTIPLAYER.md`.
 * Formes JSON de référence : `docs/online-multiplayer/fixtures/*.json` (mêmes noms côté Rust,
 * `src-tauri/src/netplay/types.rs`, et côté iNetbox, `services/inetbox/src/netplay.ts`).
 *
 * Contrat des commandes Tauri (écrites par le lot « Orchestration », `src-tauri/src/netplay/commands.rs`) :
 * - `netplay_state()` → `LobbyView | null` : salon en cours de cet iBox.
 * - `netplay_host_create({ gameId })` → `LobbyView` : crée le salon.
 * - `netplay_invite({ friendId })` → `void`.
 * - `netplay_invites()` → `Invite[]` : invitations reçues valables.
 * - `netplay_decline({ inviteId })` → `void`.
 * - `netplay_join({ inviteId })` → `LobbyView`.
 * - `netplay_choose_game({ gameId })` → `LobbyView` : invité, jeu de sa bibliothèque choisi à la main (empreinte vérifiée).
 * - `netplay_set_role({ role })` → `LobbyView` : `play` ou `watch`.
 * - `netplay_start()` → `void` : hôte, lance la partie.
 * - `netplay_rejoin()` → `void` : invité, revient dans la partie.
 * - `netplay_try_solo()` → `void` : lance le jeu seul avec le même cœur, sans réseau.
 * - `netplay_kick({ accountId })` → `void` : hôte.
 * - `netplay_leave()` → `void` : quitte le salon (hôte : le ferme).
 * - `netplay_host_create({ gameId, opening })` : `opening` (facultatif) donne la visibilité, le mot de passe et le nom.
 * - `netplay_rooms()` → `Room[]` : salons publics et privés ouverts (erreur en texte).
 * - `netplay_join_room({ lobbyId, password })` → `LobbyView` : entrée sans invitation ; erreur `Problem`
 *   (salon complet ou disparu) ou texte d'iNetbox (mot de passe incorrect, renvoyé par l'hôte…).
 * - `netplay_report({ lobbyId, reason, accountId })` → `void` : signale le salon (son hôte) ou un joueur.
 * Événements : `netplay://state` (`LobbyView | null`) à chaque changement, `netplay://invite` (`Invite`)
 * pour chaque nouvelle invitation. Les erreurs des commandes sont des `Problem` sérialisés en JSON,
 * sauf `netplay_invite`, `netplay_decline` et `netplay_kick` (texte déjà en français, à afficher tel quel).
 */

export type Code =
  | 'RA_MISSING' | 'RA_TOO_OLD' | 'CORE_MISSING' | 'GAME_NOT_FOUND' | 'GAME_DIFFERENT'
  | 'NETPLAY_UNSUPPORTED' | 'LOBBY_FULL' | 'LOBBY_GONE'
  | 'CORE_VERSION_DIFFERS' | 'RA_VERSION_DIFFERS' | 'NETPLAY_DISCOURAGED'
  | 'NO_ROUTE' | 'HOST_UNREACHABLE' | 'HOST_LAUNCH_FAILED' | 'GUEST_LAUNCH_FAILED' | 'CONNECT_TIMEOUT'
  | 'CORE_REFUSED' | 'PLATFORM_REFUSED' | 'KEY_CHANGED' | 'TICKET_INVALID' | 'HOST_LEFT' | 'DESYNC'
  | 'INETBOX_DOWN'
  | 'DOLPHIN_MISSING' | 'DOLPHIN_VERSION_DIFFERS' | 'TUNNEL_LOST'
  | 'PPSSPP_MISSING' | 'PPSSPP_TOO_OLD' | 'PPSSPP_VERSION_DIFFERS' | 'PPSSPP_PORTS_BUSY' | 'LAN_PORT_BUSY'
  | 'EMU_MISSING' | 'EMU_VERSION_DIFFERS' | 'EMU_PORT_BUSY';

/**
 * Émulateur qui porte la partie : RetroArch (son netplay, relais de libretro) ou Dolphin (GameCube, Wii :
 * son netplay, par le tunnel d'iNetbox) ou PPSSPP (PSP : son mode ad hoc, par le même tunnel).
 * Flycast (GGPO), Azahar, Eden et melonDS passent aussi par ce tunnel ; xemu par le réseau local virtuel. Absent des formats
 * d'avant Dolphin : RetroArch.
 */
export type Engine = 'retroarch' | 'dolphin' | 'ppsspp' | 'flycast' | 'xemu' | 'azahar' | 'eden' | 'melonds';

export const WARNING_CODES: readonly Code[] = ['CORE_VERSION_DIFFERS', 'RA_VERSION_DIFFERS', 'NETPLAY_DISCOURAGED', 'DESYNC'];

export function isBlocking(code: Code) {
  return !WARNING_CODES.includes(code);
}

export interface Problem { code: Code; expected?: string; actual?: string }

export interface Fingerprint { crc: string; size: number; data: string | null; patch: string | null }
export interface CoreInfo { file: string; name: string | null; version: string | null; installed: boolean }
export type Os = 'windows' | 'linux' | 'other';
export type Status = 'ready' | 'warning' | 'blocked';

export interface Manifest {
  v: 1;
  os: Os;
  engine?: Engine;
  retroarch: string | null;
  /** Version de Dolphin, salons Dolphin seulement. */
  dolphin?: string | null;
  /** Version de PPSSPP, salons PPSSPP seulement. */
  ppsspp?: string | null;
  /** Version de l'émulateur des autres moteurs (Flycast, xemu, Azahar, Eden, melonDS). */
  emu?: string | null;
  /** Hôte d'un salon Dolphin en réseau local. */
  lan?: boolean;
  core: CoreInfo;
  game: { found: boolean; fingerprint: Fingerprint | null };
  status: Status;
  problems: Problem[];
}

export type Role = 'play' | 'watch';
export type Phase = 'joined' | 'ready' | 'probing' | 'launched' | 'playing' | 'failed' | 'left';
export type LobbyStateKind = 'waiting' | 'playing' | 'closed';
export interface GameRef { platformId: string; title: string }

export interface RelayInfo { server: string; addr: string; port: number; session: string }

export interface Ticket {
  v: 1;
  kind: 'ibox-netplay-ticket';
  lobbyId: string;
  hostAccountId: string;
  hostDeviceId: string;
  issuedAt: number;
  expiresAt: number;
  engine?: Engine;
  dolphin?: string | null;
  ppsspp?: string | null;
  emu?: string | null;
  /** Salon Dolphin en réseau local. */
  lan?: boolean;
  game: GameRef & { fingerprint: Fingerprint };
  core: { file: string; name: string | null; version: string | null };
  retroarch: string;
  maxPlayers: number;
  password: string;
  probeToken: string;
  direct: string[];
  relay: RelayInfo | null;
}

export interface SignedTicket { deviceId: string; body: string; signature: string }

export interface Member {
  accountId: string;
  name: string;
  joinedAt: number;
  role: Role;
  phase: Phase;
  problem: Code | null;
  connected: boolean;
  manifest: Manifest | null;
}

/**
 * `friends` : sur invitation. `public` : listé, ouvert à tous. `private` : listé avec un cadenas, mot de
 * passe. Hors `friends`, le ticket ne porte que le relais (jamais l'adresse de l'hôte).
 */
export type Visibility = 'friends' | 'public' | 'private';

/** Ouverture d'un salon (création). */
export interface Opening {
  visibility: Visibility;
  password?: string;
  name?: string;
  /** Salon Dolphin en réseau local (jeux GameCube à mode LAN) ; sinon netplay de Dolphin. */
  lan?: boolean;
}

/** Ligne de la liste des salons. */
/** Serveurs recréés d'un jeu (`netplay_servers_support`, `src-tauri/src/netplay/servers.rs`). */
export type ServersService = 'ppsspp-infra' | 'rpcn' | 'ps2-rewired' | 'wiimmfi' | 'dcnet' | 'ds-wfc' | 'xbox-insignia';
export interface ServersInfo {
  service: ServersService;
  /** Nom du jeu dans la liste du service. */
  listedAs?: string;
  /** Groupe qui tient le serveur recréé. */
  credits?: string;
  problem?: { code: 'EMU_TOO_OLD' | 'EMU_MISSING' | 'RPCN_ACCOUNT' | 'CONFIG_MISSING' | 'TOOL_MISSING' | 'EXTERNAL_FIRMWARE'; expected?: string; actual?: string };
  /** iBox doit d'abord préparer quelque chose (copie Wiimmfi de l'image). */
  firstTime?: boolean;
}

export interface Room {
  id: string;
  name: string | null;
  game: GameRef;
  /** Jaquette de l'hôte (adresse d'une source d'images connue, vérifiée par iNetbox). */
  cover?: string | null;
  hostId: string;
  hostName: string;
  players: number;
  maxPlayers: number;
  state: 'waiting' | 'playing';
  locked: boolean;
  member: boolean;
  createdAt: number;
  /** Émulateur du salon (absent d'un iNetbox plus ancien : RetroArch). */
  engine?: Engine;
  /** Salon Dolphin en réseau local. */
  lan?: boolean;
}

export interface LobbyState {
  id: string;
  rev: number;
  hostId: string;
  game: GameRef;
  visibility: Visibility;
  name: string | null;
  maxPlayers: number;
  state: LobbyStateKind;
  createdAt: number;
  members: Member[];
  ticket: SignedTicket | null;
}

export interface Invite {
  id: string;
  lobbyId: string;
  fromId: string;
  fromName: string;
  game: GameRef;
  maxPlayers: number;
  players: number;
  createdAt: number;
  expiresAt: number;
}

/** « Demander à rejoindre » (docs/ONLINE-MULTIPLAYER.md) : réponse de l'hôte à une demande. */
export type RequestStatus = 'pending' | 'accepted' | 'refused';

/** Salon d'un ami vu depuis sa présence (`netplay_friend_lobbies`). */
export interface FriendLobby {
  lobbyId: string;
  hostId: string;
  hostName: string;
  game: GameRef;
  engine: Engine;
  players: number;
  maxPlayers: number;
  state: Exclude<LobbyStateKind, 'closed'>;
  /** Amis présents (l'hôte compris) qui partagent leur jeu. */
  friendIds: string[];
  member: boolean;
  request: { id: string; status: RequestStatus } | null;
}

/** Demande reçue (hôte, en attente) ou envoyée (avec sa réponse). */
export interface JoinRequest {
  id: string;
  lobbyId: string;
  fromId: string;
  fromName: string;
  hostId: string;
  hostName: string;
  game: GameRef;
  status: RequestStatus;
  /** Invitation créée par l'acceptation : l'invité entre avec elle. */
  inviteId: string | null;
  createdAt: number;
  expiresAt: number;
}

export interface JoinRequests {
  incoming: JoinRequest[];
  outgoing: JoinRequest[];
}

// ---- Vue de l'interface ----

export type StepId = 'open' | 'launch' | 'probe' | 'connect';
export type StepState = 'pending' | 'running' | 'done' | 'failed';
export type RouteKind = 'lan' | 'direct' | 'relay' | 'tunnel' | 'udp';
/** Route `udp` (connexion directe en UDP, §18) : chemin retenu par ICE. */
export type UdpKind = 'lan' | 'ipv6' | 'ipv4';

export interface ViewMember {
  accountId: string;
  name: string;
  slot: number;
  isHost: boolean;
  isMe: boolean;
  role: Role;
  phase: Phase;
  status: Status;
  problems: Problem[];
  connected: boolean;
}

/** Phrases toutes faites du tchat (mêmes clés qu'iNetbox, `QUICK`). */
export const QUICK_PHRASES = ["ready", "again", "gg", "coming", "wait", "thanks"] as const;
export type QuickPhrase = (typeof QUICK_PHRASES)[number];

/** Message du tchat d'un salon. */
export interface ChatMessage {
  id: string;
  accountId: string;
  name: string;
  at: number;
  text: string | null;
  quick: string | null;
}

/** Réglages d'un salon ouvert, changés par l'hôte. Absent : inchangé ; `name: null` retire le nom. */
export interface RoomSettings {
  visibility?: Visibility;
  password?: string;
  name?: string | null;
  maxPlayers?: number;
}

export interface LobbyView {
  lobbyId: string;
  /** Émulateur du salon (d'après le manifeste de l'hôte). */
  engine: Engine;
  /** Salon Dolphin en réseau local (chacun lance son jeu, puis choisit le mode LAN dedans). */
  lan?: boolean;
  role: 'host' | 'guest';
  state: LobbyStateKind;
  game: GameRef & { gameId: number | null };
  visibility: Visibility;
  name: string | null;
  maxPlayers: number;
  /** Places possibles pour ce jeu (l'hôte peut en retirer, puis les rendre). */
  capacity?: number;
  myRole: Role;
  members: ViewMember[];
  route: { kind: RouteKind; relayServer: string | null; rttMs: number | null; udp?: UdpKind | null } | null;
  steps: { id: StepId; state: StepState }[];
  error: Problem | null;
  chat?: ChatMessage[];
  /** Salle Azahar ou Eden : port local à saisir dans « Connexion directe » (déjà prérempli par iBox). */
  joinPort?: number;
  /** Invité : cœur de l'hôte en cours d'installation (nom lisible). */
  installing?: string | null;
}
