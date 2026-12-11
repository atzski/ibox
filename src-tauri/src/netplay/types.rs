//! Types échangés par Online Multiplayer (`docs/ONLINE-MULTIPLAYER.md` §5 à §7, §10).
//!
//! Formes JSON de référence : `docs/online-multiplayer/fixtures/*.json`, lues aussi par les tests
//! du serveur iNetbox et de TypeScript. Toute modification de forme passe par ces fichiers.

use serde::{Deserialize, Serialize};

/// Version des formats (manifeste, ticket).
pub const FORMAT_VERSION: u8 = 1;
/// Valeur du champ `kind` d'un ticket.
pub const TICKET_KIND: &str = "ibox-netplay-ticket";
/// RetroArch le plus ancien pris en charge (`--mitm-session` apparaît en 1.17.0).
pub const MIN_RETROARCH: (u32, u32, u32) = (1, 17, 0);
/// Bornes des tailles côté serveur (§5).
pub const MANIFEST_MAX_BYTES: usize = 1024;
pub const TICKET_MAX_BYTES: usize = 4096;
pub const MAX_PLAYERS_LIMIT: u8 = 16;

/// Empreinte d'un jeu alignée sur le CRC de RetroArch (§7.2). CRC en hexadécimal majuscule, 8 chiffres.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fingerprint {
    /// CRC32 que RetroArch calculera pour ce contenu.
    pub crc: String,
    /// Taille des données (décompressées pour une archive).
    pub size: u64,
    /// `.cue`, `.gdi`, `.m3u` : CRC32 des 64 premiers Mio du premier fichier de données.
    pub data: Option<String>,
    /// CRC32 du patch `.ips`/`.bps`/`.ups` voisin, s'il existe.
    pub patch: Option<String>,
}

impl Fingerprint {
    /// Même jeu au sens d'Online Multiplayer : tous les champs égaux (les `None` compris).
    pub fn same_game(&self, other: &Fingerprint) -> bool {
        self == other
    }
}

/// Cœur libretro désigné par son nom de fichier sans extension (`snes9x_libretro`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreInfo {
    pub file: String,
    /// Nom lisible (`corename` du fichier `.info`), si connu.
    pub name: Option<String>,
    /// `display_version` du fichier `.info`, si connu.
    pub version: Option<String>,
    pub installed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameMatch {
    pub found: bool,
    pub fingerprint: Option<Fingerprint>,
}

/// Émulateur qui porte la partie en ligne : RetroArch (son netplay, relais de libretro), Dolphin
/// (son netplay GameCube et Wii, par le tunnel d'iNetbox) ou PPSSPP (mode ad hoc de la PSP, par le
/// même tunnel). Absent des formats d'avant Dolphin : RetroArch.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    #[default]
    Retroarch,
    Dolphin,
    Ppsspp,
    /// Flycast autonome : GGPO (Dreamcast, Naomi, Atomiswave), deux joueurs, par le tunnel.
    Flycast,
    /// xemu : System Link de la Xbox, trames Ethernet par le commutateur `/lan`.
    Xemu,
    /// Azahar : salle de jeu local 3DS tenue chez l'hôte, par le tunnel.
    Azahar,
    /// Eden : salle de jeu local sans fil Switch (LDN) tenue chez l'hôte, par le tunnel.
    Eden,
    /// melonDS : réseau local de la DS (ENet, port 7064), par le tunnel.
    Melonds,
}

impl Engine {
    pub fn is_retroarch(&self) -> bool {
        *self == Engine::Retroarch
    }
    /// Moteurs de `engines.rs` (version dans le champ `emu` du manifeste et du ticket).
    pub fn is_extra(&self) -> bool {
        matches!(self, Engine::Flycast | Engine::Xemu | Engine::Azahar | Engine::Eden | Engine::Melonds)
    }
    /// La partie passe par le tunnel d'iNetbox (ni porte, ni relais de libretro).
    pub fn uses_tunnel(&self) -> bool {
        !self.is_retroarch()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Os {
    Windows,
    Linux,
    Other,
}

impl Os {
    pub fn current() -> Os {
        if cfg!(windows) {
            Os::Windows
        } else if cfg!(target_os = "linux") {
            Os::Linux
        } else {
            Os::Other
        }
    }
}

/// Statut d'un membre : prêt, prêt avec avertissements, ou bloqué.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Ready,
    Warning,
    Blocked,
}

/// Codes du §10. Les mêmes chaînes circulent dans iNetbox, Rust et TypeScript.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Code {
    // compatibilité (bloquants)
    RaMissing,
    RaTooOld,
    CoreMissing,
    GameNotFound,
    GameDifferent,
    NetplayUnsupported,
    LobbyFull,
    LobbyGone,
    // compatibilité (avertissements)
    CoreVersionDiffers,
    RaVersionDiffers,
    NetplayDiscouraged,
    // lancement et partie
    NoRoute,
    HostUnreachable,
    HostLaunchFailed,
    GuestLaunchFailed,
    ConnectTimeout,
    CoreRefused,
    PlatformRefused,
    KeyChanged,
    TicketInvalid,
    HostLeft,
    Desync,
    InetboxDown,
    // Dolphin
    DolphinMissing,
    DolphinVersionDiffers,
    /// Tunnel d'iNetbox coupé pendant une partie Dolphin ou PPSSPP.
    TunnelLost,
    // PPSSPP
    PpssppMissing,
    /// Version sans relais ad hoc (avant 1.20.1).
    PpssppTooOld,
    /// Autre série de versions que l'hôte (1.20 face à 1.21) : bloquant.
    PpssppVersionDiffers,
    /// Ports 27312/27313 de cet ordinateur déjà pris (serveur ad hoc intégré de PPSSPP, autre logiciel).
    PpssppPortsBusy,
    /// Réseau local : le port du client XLink Kai (34523) est déjà pris sur ce PC.
    LanPortBusy,
    // autres moteurs (`engines.rs`) : `expected` porte le nom de l'émulateur
    /// L'émulateur du salon (Flycast, xemu, Azahar, Eden, melonDS) n'est pas installé ici.
    EmuMissing,
    /// Autre version de l'émulateur que l'hôte : bloquant (protocole ou état différent).
    EmuVersionDiffers,
    /// Port fixe de l'émulateur déjà pris sur ce PC (melonDS : 7064).
    EmuPortBusy,
}

fn is_false(b: &bool) -> bool {
    !*b
}

impl Code {
    /// Bloque la partie de ce membre (sinon simple avertissement ou information).
    pub fn is_blocking(self) -> bool {
        !matches!(self, Code::CoreVersionDiffers | Code::RaVersionDiffers | Code::NetplayDiscouraged | Code::Desync)
    }
}

/// Un problème, avec ce qui était attendu et ce qui a été trouvé quand c'est utile au message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    pub code: Code,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub actual: Option<String>,
}

impl Problem {
    pub fn new(code: Code) -> Self {
        Problem { code, expected: None, actual: None }
    }
    pub fn diff(code: Code, expected: impl Into<String>, actual: impl Into<String>) -> Self {
        Problem { code, expected: Some(expected.into()), actual: Some(actual.into()) }
    }
}

/// Statut déduit d'une liste de problèmes.
pub fn status_of(problems: &[Problem]) -> Status {
    if problems.iter().any(|p| p.code.is_blocking()) {
        Status::Blocked
    } else if problems.is_empty() {
        Status::Ready
    } else {
        Status::Warning
    }
}

/// Manifeste de compatibilité publié par chaque membre (§7.1). Aucun chemin local.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub v: u8,
    pub os: Os,
    #[serde(default, skip_serializing_if = "Engine::is_retroarch")]
    pub engine: Engine,
    /// Version de RetroArch (`1.22.2`), absente si RetroArch n'est pas configuré.
    pub retroarch: Option<String>,
    /// Version de Dolphin (`2512`), salons Dolphin seulement ; absente si Dolphin n'est pas configuré.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dolphin: Option<String>,
    /// Version de PPSSPP (`1.20.4`), salons PPSSPP seulement ; absente si PPSSPP n'est pas configuré.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ppsspp: Option<String>,
    /// Version de l'émulateur des autres moteurs (`engines.rs`) : Flycast, xemu, Azahar, Eden, melonDS.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emu: Option<String>,
    /// Hôte d'un salon Dolphin en réseau local (`lan.rs`) ; absent : netplay de Dolphin.
    #[serde(default, skip_serializing_if = "is_false")]
    pub lan: bool,
    pub core: CoreInfo,
    pub game: GameMatch,
    pub status: Status,
    pub problems: Vec<Problem>,
}

/// Jouer ou regarder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Play,
    Watch,
}

/// Étape d'un membre, publiée dans le salon.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Joined,
    Ready,
    Probing,
    Launched,
    Playing,
    Failed,
    Left,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LobbyStateKind {
    Waiting,
    Playing,
    Closed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameRef {
    pub platform_id: String,
    pub title: String,
}

/// Relais public de libretro (§1.6). `session` : base64 standard des 12 octets d'identifiant.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayInfo {
    /// `nyc`, `madrid`, `saopaulo`, `singapore`.
    pub server: String,
    pub addr: String,
    pub port: u16,
    pub session: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TicketGame {
    pub platform_id: String,
    pub title: String,
    pub fingerprint: Fingerprint,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TicketCore {
    pub file: String,
    pub name: Option<String>,
    pub version: Option<String>,
}

/// Ticket de session (§6), corps signé par la clé d'appareil de l'hôte.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ticket {
    pub v: u8,
    pub kind: String,
    pub lobby_id: String,
    pub host_account_id: String,
    pub host_device_id: String,
    pub issued_at: u64,
    pub expires_at: u64,
    /// Dolphin : ni mot de passe, ni porte, ni relais ; tout passe par le tunnel d'iNetbox.
    #[serde(default, skip_serializing_if = "Engine::is_retroarch")]
    pub engine: Engine,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dolphin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ppsspp: Option<String>,
    /// Version de l'émulateur des autres moteurs (`engines.rs`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emu: Option<String>,
    /// Salon Dolphin en réseau local : chacun lance son jeu, les trames passent par `/lan`.
    #[serde(default, skip_serializing_if = "is_false")]
    pub lan: bool,
    pub game: TicketGame,
    pub core: TicketCore,
    pub retroarch: String,
    pub max_players: u8,
    /// Mot de passe RetroArch (`netplay_password`), base64url.
    pub password: String,
    /// Jeton de sondage de la porte, base64url de 16 octets.
    pub probe_token: String,
    /// Adresses de la porte, `ip:port` ou `[ipv6]:port`.
    pub direct: Vec<String>,
    pub relay: Option<RelayInfo>,
    /// Connexion directe en UDP proposée par l'hôte (§18) : l'invité envoie son offre par iNetbox.
    /// Absent chez un hôte d'avant, ignoré par un invité d'avant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ice: Option<TicketIce>,
}

/// Annonce de la connexion directe en UDP dans le ticket.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TicketIce {
    pub v: u8,
}

/// Ticket tel qu'il circule : corps JSON exact (signé tel quel) et signature Ed25519 base64url.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignedTicket {
    pub device_id: String,
    pub body: String,
    pub signature: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    pub account_id: String,
    pub name: String,
    pub joined_at: u64,
    pub role: Role,
    pub phase: Phase,
    pub problem: Option<Code>,
    pub connected: bool,
    pub manifest: Option<Manifest>,
}

/// Visibilité d'un salon : entre amis (sur invitation), public (listé), privé (listé, mot de passe).
/// Hors `Friends`, le ticket ne contient que le relais : l'adresse de l'hôte n'est jamais donnée.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Visibility {
    #[default]
    Friends,
    Public,
    Private,
}

impl Visibility {
    /// Ouvert à des inconnus : relais seulement, jamais d'adresse directe.
    pub fn relay_only(self) -> bool {
        self != Visibility::Friends
    }
}

/// Ligne de la liste des salons publics et privés (`GET /v1/netplay/rooms`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Room {
    pub id: String,
    pub name: Option<String>,
    pub game: GameRef,
    /// Jaquette de l'hôte (source d'images connue), absente d'un iNetbox plus ancien.
    #[serde(default)]
    pub cover: Option<String>,
    pub host_id: String,
    pub host_name: String,
    pub players: u8,
    pub max_players: u8,
    pub state: LobbyStateKind,
    pub locked: bool,
    pub member: bool,
    pub created_at: u64,
    /// Émulateur du salon, absent d'un iNetbox plus ancien (RetroArch).
    #[serde(default)]
    pub engine: Engine,
    /// Salon Dolphin en réseau local.
    #[serde(default, skip_serializing_if = "is_false")]
    pub lan: bool,
}

/// État d'un salon renvoyé par iNetbox (`GET /v1/netplay/lobbies/:id`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LobbyState {
    pub id: String,
    pub rev: u64,
    pub host_id: String,
    pub game: GameRef,
    #[serde(default)]
    pub visibility: Visibility,
    #[serde(default)]
    pub name: Option<String>,
    pub max_players: u8,
    /// Places possibles pour ce jeu ; 0 d'un iNetbox d'avant les réglages du salon.
    #[serde(default)]
    pub capacity: u8,
    pub state: LobbyStateKind,
    pub created_at: u64,
    pub members: Vec<Member>,
    pub ticket: Option<SignedTicket>,
    /// Tchat du salon (derniers messages, gardés par iNetbox avec le salon).
    #[serde(default)]
    pub chat: Vec<ChatMessage>,
}

/// Message du tchat d'un salon : texte libre (filtré par iNetbox) ou phrase toute faite (`quick`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub account_id: String,
    pub name: String,
    pub at: u64,
    pub text: Option<String>,
    pub quick: Option<String>,
}

/// Invitation reçue (`GET /v1/netplay/invites`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Invite {
    pub id: String,
    pub lobby_id: String,
    pub from_id: String,
    pub from_name: String,
    pub game: GameRef,
    pub max_players: u8,
    pub players: u8,
    pub created_at: u64,
    pub expires_at: u64,
}

/// Réponse à une demande pour rejoindre le salon d'un ami (« Demander à rejoindre »).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RequestStatus {
    Pending,
    Accepted,
    Refused,
}

/// Demande de ce compte pour un salon d'ami.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestRef {
    pub id: String,
    pub status: RequestStatus,
}

/// Salon d'un ami vu depuis sa présence (`GET /v1/netplay/friends`) : de quoi demander à le rejoindre.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendLobby {
    pub lobby_id: String,
    pub host_id: String,
    pub host_name: String,
    pub game: GameRef,
    #[serde(default)]
    pub engine: Engine,
    pub players: u8,
    pub max_players: u8,
    pub state: LobbyStateKind,
    /// Amis présents (l'hôte compris) qui partagent leur jeu.
    pub friend_ids: Vec<String>,
    pub member: bool,
    pub request: Option<RequestRef>,
}

/// Demande d'entrée : reçue par l'hôte (en attente) ou envoyée (avec sa réponse).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinRequest {
    pub id: String,
    pub lobby_id: String,
    pub from_id: String,
    pub from_name: String,
    pub host_id: String,
    pub host_name: String,
    pub game: GameRef,
    pub status: RequestStatus,
    /// Invitation créée par l'acceptation : l'invité entre avec elle.
    pub invite_id: Option<String>,
    pub created_at: u64,
    pub expires_at: u64,
}

/// Demandes reçues (salons dont on est l'hôte) et envoyées (`GET /v1/netplay/requests`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinRequests {
    pub incoming: Vec<JoinRequest>,
    pub outgoing: Vec<JoinRequest>,
}

// ---- Vue envoyée à l'interface (événement `netplay://state`, commande `netplay_state`) ----

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LocalRole {
    Host,
    Guest,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewGame {
    pub platform_id: String,
    pub title: String,
    /// Jeu de la bibliothèque locale (hôte : le sien ; invité : celui trouvé), s'il y en a un.
    pub game_id: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewMember {
    pub account_id: String,
    pub name: String,
    /// Place 1 à `maxPlayers` (hôte en 1), dans l'ordre d'arrivée.
    pub slot: u8,
    pub is_host: bool,
    pub is_me: bool,
    pub role: Role,
    pub phase: Phase,
    pub status: Status,
    pub problems: Vec<Problem>,
    pub connected: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RouteKind {
    Lan,
    Direct,
    Relay,
    /// Tunnel d'iNetbox (Dolphin).
    Tunnel,
    /// Connexion directe en UDP (perçage de NAT, IPv6), §18 : détail dans `udp`.
    Udp,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Route {
    pub kind: RouteKind,
    pub relay_server: Option<String>,
    pub rtt_ms: Option<u32>,
    /// Route `udp` : chemin retenu par ICE (réseau local, IPv6, IPv4 à travers les NAT).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub udp: Option<super::ice::UdpKind>,
}

/// Étapes du lancement montrées à l'écran (§9.4).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StepId {
    /// Hôte : port, relais, adresses.
    Open,
    /// Hôte et invité : RetroArch démarre.
    Launch,
    /// Invité : sonde de la porte.
    Probe,
    /// Invité connecté à la partie.
    Connect,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StepState {
    Pending,
    Running,
    Done,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub id: StepId,
    pub state: StepState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LobbyView {
    pub lobby_id: String,
    /// Émulateur du salon (d'après le manifeste de l'hôte).
    #[serde(default)]
    pub engine: Engine,
    /// Salon Dolphin en réseau local (d'après le manifeste de l'hôte).
    #[serde(default, skip_serializing_if = "is_false")]
    pub lan: bool,
    pub role: LocalRole,
    pub state: LobbyStateKind,
    pub game: ViewGame,
    pub visibility: Visibility,
    pub name: Option<String>,
    pub max_players: u8,
    pub capacity: u8,
    pub my_role: Role,
    pub members: Vec<ViewMember>,
    pub route: Option<Route>,
    pub steps: Vec<Step>,
    pub error: Option<Problem>,
    /// Invité : cœur de l'hôte en cours d'installation (nom lisible, ex. « Snes9x »).
    #[serde(default)]
    pub installing: Option<String>,
    /// Azahar, Eden : port à taper dans « Connexion directe » de l'émulateur (adresse 127.0.0.1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub join_port: Option<u16>,
    pub chat: Vec<ChatMessage>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> String {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/online-multiplayer/fixtures").join(name);
        std::fs::read_to_string(path).expect("fixture")
    }

    /// Chaque fixture se relit et se réécrit à l'identique (mêmes noms de champs que le serveur et TS).
    fn round_trip<T: Serialize + for<'de> Deserialize<'de>>(name: &str) -> T {
        let text = fixture(name);
        let value: serde_json::Value = serde_json::from_str(&text).unwrap();
        let parsed: T = serde_json::from_value(value.clone()).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(serde_json::to_value(&parsed).unwrap(), value, "{name}");
        parsed
    }

    #[test]
    fn les_fixtures_partagees_se_relisent_a_l_identique() {
        let host: Manifest = round_trip("manifest-host.json");
        assert_eq!(host.status, Status::Ready);
        let guest: Manifest = round_trip("manifest-guest-problem.json");
        assert_eq!(status_of(&guest.problems), Status::Blocked);
        let ticket: Ticket = round_trip("ticket-body.json");
        assert_eq!(ticket.kind, TICKET_KIND);
        let _: Invite = round_trip("invite.json");
        let friend: FriendLobby = round_trip("friend-lobby.json");
        assert_eq!(friend.request.unwrap().status, RequestStatus::Pending);
        let request: JoinRequest = round_trip("join-request.json");
        assert_eq!(request.invite_id.as_deref(), Some("9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d"));
        let lobby: LobbyState = round_trip("lobby-state.json");
        assert_eq!(lobby.members[1].problem, Some(Code::HostUnreachable));
        let dolphin: Manifest = round_trip("manifest-dolphin.json");
        assert_eq!((dolphin.engine, dolphin.dolphin.as_deref()), (Engine::Dolphin, Some("2512")));
        assert_eq!(host.engine, Engine::Retroarch, "manifeste d'avant Dolphin");
        let psp: Manifest = round_trip("manifest-ppsspp.json");
        assert_eq!((psp.engine, psp.ppsspp.as_deref(), psp.dolphin.as_deref()), (Engine::Ppsspp, Some("1.20.4"), None));
        let dc: Manifest = round_trip("manifest-flycast.json");
        assert_eq!((dc.engine, dc.emu.as_deref(), dc.ppsspp.as_deref()), (Engine::Flycast, Some("2.5"), None));
        let view: LobbyView = round_trip("lobby-view.json");
        assert_eq!(view.route.unwrap().kind, RouteKind::Relay);
    }

    #[test]
    fn connexion_udp_annoncee_sans_casser_les_anciens() {
        // ticket d'avant (sans `ice`) : relu sans connexion UDP, réécrit sans la clé
        let old: Ticket = round_trip("ticket-body.json");
        assert_eq!(old.ice, None);
        let mut value = serde_json::to_value(&old).unwrap();
        value["ice"] = serde_json::json!({ "v": 1 });
        let new: Ticket = serde_json::from_value(value).unwrap();
        assert_eq!(new.ice, Some(TicketIce { v: 1 }));
        // route UDP : chemin en minuscules, absent des autres routes
        let r = Route { kind: RouteKind::Udp, relay_server: None, rtt_ms: Some(24), udp: Some(super::super::ice::UdpKind::Ipv6) };
        assert_eq!(serde_json::to_value(&r).unwrap(), serde_json::json!({ "kind": "udp", "relayServer": null, "rttMs": 24, "udp": "ipv6" }));
        let relay = Route { kind: RouteKind::Relay, relay_server: None, rtt_ms: None, udp: None };
        assert!(serde_json::to_value(&relay).unwrap().get("udp").is_none());
    }

    #[test]
    fn statut_deduit_des_problemes() {
        assert_eq!(status_of(&[]), Status::Ready);
        assert_eq!(status_of(&[Problem::new(Code::CoreVersionDiffers)]), Status::Warning);
        assert_eq!(status_of(&[Problem::new(Code::CoreVersionDiffers), Problem::new(Code::CoreMissing)]), Status::Blocked);
    }

    #[test]
    fn codes_en_majuscules() {
        assert_eq!(serde_json::to_string(&Code::RaTooOld).unwrap(), "\"RA_TOO_OLD\"");
        assert_eq!(serde_json::to_string(&Code::InetboxDown).unwrap(), "\"INETBOX_DOWN\"");
        assert_eq!(serde_json::to_string(&Code::DolphinVersionDiffers).unwrap(), "\"DOLPHIN_VERSION_DIFFERS\"");
        assert!(Code::DolphinVersionDiffers.is_blocking(), "Dolphin refuse une autre version");
        assert_eq!(serde_json::to_string(&Code::PpssppTooOld).unwrap(), "\"PPSSPP_TOO_OLD\"");
        assert_eq!(serde_json::to_string(&Engine::Ppsspp).unwrap(), "\"ppsspp\"");
        assert!(Engine::Ppsspp.uses_tunnel() && Engine::Dolphin.uses_tunnel() && !Engine::Retroarch.uses_tunnel());
    }
}
