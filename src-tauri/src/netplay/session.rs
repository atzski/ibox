//! Machine d'états d'Online Multiplayer (`docs/ONLINE-MULTIPLAYER.md` §4), hôte et invité.
//!
//! Règle de verrouillage : jamais d'appel réseau ni de lancement pendant que `Netplay::active` est
//! tenu ; on copie ce qu'il faut, on relâche, on agit, puis on reprend le verrou et on vérifie que
//! le salon est toujours le même. Les décisions sont des fonctions pures (`decide_*`), testées.

use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use base64::Engine as _;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};

#[cfg(not(target_os = "android"))]
use crate::launcher::commands::{launch_game, LaunchHooks};
use crate::launcher::launch::Ended;
use crate::launcher::retroarch_cfg;
use crate::library::commands::LibraryState;
use crate::remote_play::signaling::pinning::Pins;

use super::api::{as_problem, lan_problem, tunnel_problem, ChatInput, Lobbies, MeUpdate, NetApi, Opening, RoomSettings};
use super::compat::{self, Prepared};
use super::dolphin;
use super::ppsspp;
use super::psp_tunnel::{self, PspError, PspTunnel};
use super::lan::{self, Lan};
use super::tunnel::{self, Tunnel, TunnelEvent};
use super::gate::{self, Gate, GateEvent, GateOptions};
use super::launch::{self as ra, LogEvent, Target};
use super::profiles::Support;
use super::types::*;
use super::view::{self, Local};
use super::ticket;
use super::ice::{self, LinkEvent};
use super::signal::{self as sig, Expect, Signal, SignalKind};
use crate::remote_play::online::api::Device;

// Flycast, xemu, Azahar, Eden, melonDS : transport et lancement (`docs/online-multiplayer/EMULATEURS.md`).
#[path = "session_engines.rs"]
mod engines;

/// Délai pour que RetroArch hôte écoute (§4.4, étape 9).
const HOST_LISTEN_TIMEOUT: Duration = Duration::from_secs(if cfg!(target_os = "android") { 90 } else { 20 });
/// Délai de la sonde de l'invité.
const PROBE_TIMEOUT: Duration = Duration::from_millis(2500);
/// RetroArch invité lancé mais pas dans la partie au bout de ce délai : `CONNECT_TIMEOUT`.
/// Android : le joueur choisit le salon dans le menu de RetroArch (§40.7), plus long.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(if cfg!(target_os = "android") { 180 } else { 30 });
/// Une fin de RetroArch plus rapide est un échec de lancement.
const QUICK_EXIT_SECS: u64 = 15;
/// Dolphin invité : le joueur doit cliquer « Connecter », puis l'hôte « Démarrer » : délai large.
const DOLPHIN_CONNECT_TIMEOUT: Duration = Duration::from_secs(10 * 60);
/// Durée de validité d'un ticket.
const TICKET_TTL_MS: u64 = 6 * 3600 * 1000;
/// Relevé des invitations.
const INVITES_EVERY: Duration = Duration::from_secs(10);
/// Invité : réponse de l'hôte à l'offre UDP attendue au plus ce délai (STUN de l'hôte compris).
const ANSWER_TIMEOUT: Duration = Duration::from_secs(8);
/// `actual` d'un HOST_UNREACHABLE quand le NAT de l'invité est symétrique (perçage impossible).
pub const UNREACHABLE_NAT: &str = "nat";
/// Numéros des connexions UDP dans `HostRun::conns`, à part de ceux de la porte.
const UDP_CONN_BASE: u64 = 1 << 62;
static UDP_CONN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(UDP_CONN_BASE);

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or_default()
}

fn random_b64(n: usize) -> String {
    let mut b = vec![0u8; n];
    let _ = getrandom::fill(&mut b);
    B64.encode(b)
}

// ------------------------------------------------------------------------------------------------
// Décisions pures

/// Ce que l'invité doit faire après un nouvel état du salon.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GuestStep {
    Wait,
    /// Ticket disponible, rien de bloquant : sonder et lancer.
    Launch,
    /// La partie de l'hôte est finie (salon gardé).
    HostStopped,
}

pub fn decide_guest(state: &LobbyState, me: &str, launched: bool, failed: bool) -> GuestStep {
    let mine = state.members.iter().find(|m| m.account_id == me);
    let blocked = mine.and_then(|m| m.manifest.as_ref()).is_none_or(|m| m.status == Status::Blocked);
    match (state.state, state.ticket.is_some()) {
        (LobbyStateKind::Playing, true) if !launched && !failed && !blocked => GuestStep::Launch,
        (LobbyStateKind::Waiting, _) if launched => GuestStep::HostStopped,
        _ => GuestStep::Wait,
    }
}

/// Hôte : à qui attribuer une connexion RetroArch vue par la porte. D'abord l'adresse qui a sondé
/// (connexion directe), sinon le plus ancien membre lancé qui n'est pas encore connecté.
pub fn attribute(probes: &HashMap<IpAddr, String>, peer: Option<IpAddr>, waiting: &[String], connected: &HashSet<String>) -> Option<String> {
    if let Some(account) = peer.and_then(|p| probes.get(&p)) {
        if !connected.contains(account) {
            return Some(account.clone());
        }
    }
    waiting.iter().find(|a| !connected.contains(*a)).cloned()
}

/// Échec de lancement d'après la fin du processus.
pub fn quick_failure(ended: &Ended) -> bool {
    ended.seconds < QUICK_EXIT_SECS && ended.exit_code != Some(0)
}

/// Cible de l'invité d'après le ticket et la sonde.
pub fn choose_target(ticket: &Ticket, hit: Option<&gate::ProbeHit>) -> Option<(Target, Route)> {
    if let Some(hit) = hit {
        let (host, port) = ra::split_addr(&hit.addr)?;
        return Some((Target::Direct { host, port }, Route { kind: hit.kind, relay_server: None, rtt_ms: Some(hit.rtt_ms), udp: None }));
    }
    let relay = ticket.relay.clone()?;
    let route = Route { kind: RouteKind::Relay, relay_server: Some(relay.server.clone()), rtt_ms: None, udp: None };
    Some((Target::Relay(relay), route))
}

fn set_step(steps: &mut Vec<Step>, id: StepId, state: StepState) {
    match steps.iter_mut().find(|s| s.id == id) {
        Some(s) => s.state = state,
        None => steps.push(Step { id, state }),
    }
}

// ------------------------------------------------------------------------------------------------
// État

#[derive(Default)]
struct HostRun {
    gate: Option<Gate>,
    probes: HashMap<IpAddr, String>,
    /// Connexion de la porte → compte attribué.
    conns: HashMap<u64, Option<String>>,
    running: bool,
    /// Dolphin : tunnel d'iNetbox, invités du tunnel (numéro → compte), comptes que Dolphin a joints.
    tunnel: Option<Tunnel>,
    /// PPSSPP : serveur ad hoc du salon et tunnel (mêmes `peers` et `reached` que Dolphin).
    psp: Option<PspTunnel>,
    /// Dolphin en réseau local : client XLink Kai et commutateur (`lan.rs`), à la place du tunnel.
    lan: Option<Lan>,
    /// Flycast, xemu, Azahar, Eden, melonDS : tunnel, commutateur, salle (`engines.rs`).
    extra: Option<engines::Extra>,
    peers: HashMap<u8, String>,
    reached: HashSet<String>,
    /// Connexions directes en UDP (§18) : compte → (numéro de connexion, lien).
    udp: HashMap<String, (u64, ice::Link)>,
    /// Génération de la partie : le fil de signalisation d'une partie finie s'arrête.
    udp_gen: u64,
}

#[derive(Default)]
struct GuestRun {
    launched: bool,
    failed: bool,
    ticket: Option<Ticket>,
    /// Dolphin : tunnel d'iNetbox (port local où son Dolphin se connecte).
    tunnel: Option<Tunnel>,
    /// PPSSPP : ports locaux 27312/27313 reliés au tunnel.
    psp: Option<PspTunnel>,
    /// Connexion directe en UDP vers l'hôte (mandataire local de RetroArch).
    udp: Option<ice::Link>,
    /// Dolphin en réseau local.
    lan: Option<Lan>,
    /// Autres moteurs (`engines.rs`).
    extra: Option<engines::Extra>,
}

struct Active {
    api: Arc<NetApi>,
    lobby_id: String,
    me: String,
    state: LobbyState,
    local: Local,
    prepared: Option<Prepared>,
    cancel: Arc<AtomicBool>,
    host: HostRun,
    guest: GuestRun,
}

impl Active {
    fn view(&self) -> LobbyView {
        view::build(&self.state, &self.local)
    }
    fn my_name(&self) -> String {
        self.state.members.iter().find(|m| m.account_id == self.me).map(|m| m.name.clone()).unwrap_or_else(|| "iBox".into())
    }
    fn my_role(&self) -> Role {
        self.state.members.iter().find(|m| m.account_id == self.me).map(|m| m.role).unwrap_or(Role::Play)
    }
}

/// État Tauri d'Online Multiplayer.
#[derive(Default)]
pub struct Netplay {
    active: Mutex<Option<Active>>,
    invites: Mutex<Vec<Invite>>,
    seen: Mutex<HashSet<String>>,
    /// Demandes à rejoindre (« Demander à rejoindre ») : dernière relève, et demandes reçues déjà notifiées.
    requests: Mutex<JoinRequests>,
    notified: Mutex<HashSet<String>>,
}

fn netplay(app: &AppHandle) -> &Netplay {
    app.state::<Netplay>().inner()
}

fn lock(app: &AppHandle) -> std::sync::MutexGuard<'_, Option<Active>> {
    netplay(app).active.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn emit(app: &AppHandle) {
    let view = lock(app).as_ref().map(Active::view);
    let _ = app.emit("netplay://state", view);
}

pub fn current(app: &AppHandle) -> Option<LobbyView> {
    lock(app).as_ref().map(Active::view)
}

/// Applique `f` au salon `lobby_id` s'il est toujours le salon en cours, puis émet la vue.
fn with_active<T>(app: &AppHandle, lobby_id: &str, f: impl FnOnce(&mut Active) -> T) -> Option<T> {
    let out = {
        let mut guard = lock(app);
        match guard.as_mut() {
            Some(a) if a.lobby_id == lobby_id => Some(f(a)),
            _ => None,
        }
    };
    emit(app);
    out
}

fn set_state(app: &AppHandle, state: LobbyState) {
    let id = state.id.clone();
    with_active(app, &id, |a| {
        if state.rev >= a.state.rev {
            a.state = state;
        }
    });
}

fn library_game(app: &AppHandle, game_id: i64) -> Result<(String, String), Problem> {
    app.state::<LibraryState>()
        .with(|c| Ok(c.query_row("SELECT title, platform_id FROM games WHERE id = ?1", [game_id], |r| Ok((r.get(0)?, r.get(1)?)))?))
        .map_err(|_| Problem::new(Code::GameNotFound))
}

/// Adresse d'origine de la jaquette affichée (emplacement 0), si iNetbox peut la montrer.
fn front_cover(app: &AppHandle, game_id: i64) -> Option<String> {
    app.state::<LibraryState>()
        .with(|c| {
            Ok(c.query_row("SELECT source_ref FROM media WHERE game_id = ?1 AND kind = 'front' ORDER BY slot LIMIT 1", [game_id], |r| r.get::<_, Option<String>>(0))
                .ok()
                .flatten())
        })
        .ok()
        .flatten()
        .filter(|u| super::api::cover_allowed(u))
}

fn game_path(app: &AppHandle, game_id: i64) -> Option<PathBuf> {
    app.state::<LibraryState>()
        .with(|c| Ok(c.query_row("SELECT path FROM game_files WHERE game_id = ?1 AND role = 'main'", [game_id], |r| r.get::<_, String>(0))?))
        .ok()
        .map(PathBuf::from)
}

fn api_problem(e: super::api::Result<LobbyState>) -> Result<LobbyState, Problem> {
    e.map_err(|e| as_problem(&e))
}

// ------------------------------------------------------------------------------------------------
// Salon : création, entrée, départ

/// Hôte : crée le salon du jeu `game_id` (entre amis, public ou privé).
pub fn host_create(app: &AppHandle, game_id: i64, open: &Opening) -> Result<LobbyView, Problem> {
    if lock(app).is_some() {
        leave(app);
    }
    let (api, me) = NetApi::connected().map_err(|e| as_problem(&e))?;
    let (title, platform_id) = library_game(app, game_id)?;
    let mut prepared = prepare_host(app, game_id)?;
    if prepared.profile.netplay == Support::Unsupported {
        return Err(Problem::new(Code::NetplayUnsupported));
    }
    // réseau local : jeu GameCube à mode LAN seulement, autant de consoles que le jeu en relie
    let mut max_players = prepared.profile.max_players;
    if open.lan {
        max_players = lan_capacity(&prepared).ok_or_else(|| Problem::new(Code::NetplayUnsupported))?;
        prepared.manifest.lan = true;
    }
    if let Some(p) = prepared.manifest.problems.iter().find(|p| p.code.is_blocking()) {
        return Err(p.clone());
    }
    let game = GameRef { platform_id, title };
    // la jaquette affichée chez l'hôte, si elle vient d'une source en ligne (jamais un fichier à lui)
    let open = &Opening { cover: front_cover(app, game_id), ..open.clone() };
    let state = api_problem(api.create(&game, max_players, &prepared.manifest, open))?;
    start_active(app, Arc::new(api), me, state, Some(prepared), Some(game_id));
    current(app).ok_or_else(|| Problem::new(Code::LobbyGone))
}

/// Consoles reliées au plus si ce jeu se joue en réseau local par Dolphin, sinon `None`.
fn lan_capacity(prepared: &Prepared) -> Option<u8> {
    let m = &prepared.manifest;
    if m.engine != Engine::Dolphin {
        return None;
    }
    m.game.fingerprint.as_ref().and_then(|f| f.data.as_deref()).and_then(super::profiles::lan_players)
}

/// Jeu GameCube de la bibliothèque jouable en réseau local (fiche › Jouer en ligne) : consoles au plus.
pub fn lan_support(app: &AppHandle, game_id: i64) -> Option<u8> {
    let prepared = prepare_host(app, game_id).ok()?;
    lan_capacity(&prepared)
}

/// Manifeste de l'hôte : plan de lancement du PC, ou émulateur Android choisi (`android.rs`).
fn prepare_host(app: &AppHandle, game_id: i64) -> Result<Prepared, Problem> {
    #[cfg(target_os = "android")]
    return super::android::host_prepare(app, game_id);
    #[cfg(not(target_os = "android"))]
    app.state::<LibraryState>().with(|c| Ok(compat::host_prepare(c, game_id))).map_err(|_| Problem::new(Code::RaMissing))?
}

/// Manifeste d'un invité face à celui de l'hôte (Android : `android.rs`).
fn prepare_guest(app: &AppHandle, host: &Manifest, platform: &str, chosen: Option<&Path>) -> Option<Prepared> {
    #[cfg(target_os = "android")]
    return Some(super::android::guest_prepare(app, host, platform, chosen));
    #[cfg(not(target_os = "android"))]
    app.state::<LibraryState>().with(|c| Ok(compat::guest_prepare(c, host, platform, chosen))).ok()
}

/// Invité : entre dans le salon de l'invitation, puis publie son manifeste.
pub fn join(app: &AppHandle, invite_id: &str) -> Result<LobbyView, Problem> {
    let (api, me) = NetApi::connected().map_err(|e| as_problem(&e))?;
    let invite = api.invites().map_err(|e| as_problem(&e))?.into_iter().find(|i| i.id == invite_id).ok_or_else(|| Problem::new(Code::LobbyGone))?;
    if lock(app).is_some() {
        leave(app);
    }
    let state = api_problem(api.join(&invite.lobby_id, None, Role::Play, None))?;
    start_active(app, Arc::new(api), me, state, None, None);
    check_guest(app, &invite.lobby_id, None);
    current(app).ok_or_else(|| Problem::new(Code::LobbyGone))
}

/// Erreur d'entrée par la liste : un problème connu (salon complet, disparu), sinon le texte d'iNetbox
/// (mot de passe incorrect, renvoyé par l'hôte, compte suspendu…).
pub enum RoomError {
    Problem(Problem),
    Text(String),
}

fn room_error(e: crate::remote_play::online::api::ApiError) -> RoomError {
    match e.code.as_str() {
        "NOT_FOUND" | "LOBBY_FULL" | "NETWORK_ERROR" => RoomError::Problem(as_problem(&e)),
        _ => RoomError::Text(e.message),
    }
}

/// Salons publics et privés ouverts (onglet Salons de la Communauté).
pub fn rooms() -> Result<Vec<Room>, String> {
    let (api, _) = NetApi::connected().map_err(|e| e.message)?;
    api.rooms().map_err(|e| e.message)
}

/// Entre dans un salon public ou privé sans invitation (mot de passe pour un salon privé).
pub fn join_room(app: &AppHandle, lobby_id: &str, password: Option<&str>) -> Result<LobbyView, RoomError> {
    let (api, me) = NetApi::connected().map_err(|e| RoomError::Text(e.message))?;
    // déjà dans ce salon : on le remontre
    if lock(app).as_ref().is_some_and(|a| a.lobby_id == lobby_id) {
        return current(app).ok_or(RoomError::Problem(Problem::new(Code::LobbyGone)));
    }
    let state = api.join(lobby_id, None, Role::Play, password).map_err(room_error)?;
    if lock(app).is_some() {
        leave(app);
    }
    start_active(app, Arc::new(api), me, state, None, None);
    check_guest(app, lobby_id, None);
    current(app).ok_or(RoomError::Problem(Problem::new(Code::LobbyGone)))
}

/// Signale un salon (son hôte) ou l'un de ses joueurs.
pub fn report(lobby_id: &str, reason: &str, account: Option<&str>) -> Result<(), String> {
    let (api, _) = NetApi::connected().map_err(|e| e.message)?;
    api.report(lobby_id, reason, account).map_err(|e| e.message)
}

fn start_active(app: &AppHandle, api: Arc<NetApi>, me: String, state: LobbyState, prepared: Option<Prepared>, game_id: Option<i64>) {
    let cancel = Arc::new(AtomicBool::new(false));
    let lobby_id = state.id.clone();
    let local = Local { me: me.clone(), game_id, ..Default::default() };
    *lock(app) = Some(Active { api: api.clone(), lobby_id: lobby_id.clone(), me, state, local, prepared, cancel: cancel.clone(), host: HostRun::default(), guest: GuestRun::default() });
    emit(app);
    let app = app.clone();
    std::thread::spawn(move || poll_loop(app, api, lobby_id, cancel));
}

/// Long-poll du salon tant qu'il est le salon en cours.
fn poll_loop(app: AppHandle, api: Arc<NetApi>, lobby_id: String, cancel: Arc<AtomicBool>) {
    let mut failures = 0u32;
    while !cancel.load(Ordering::SeqCst) {
        let since = lock(&app).as_ref().filter(|a| a.lobby_id == lobby_id).map(|a| a.state.rev).unwrap_or(0);
        match api.poll(&lobby_id, since, super::api::MAX_WAIT_SECS) {
            Ok(state) => {
                failures = 0;
                if cancel.load(Ordering::SeqCst) {
                    break;
                }
                set_state(&app, state);
                with_active(&app, &lobby_id, |a| {
                    if a.local.error.as_ref().is_some_and(|e| e.code == Code::InetboxDown) {
                        a.local.error = None;
                    }
                });
                react(&app, &lobby_id);
            }
            Err(e) if e.code == "NOT_FOUND" => {
                lobby_gone(&app, &lobby_id);
                break;
            }
            Err(_) => {
                failures += 1;
                // la partie continue sans iNetbox (§4.7, étape 19)
                with_active(&app, &lobby_id, |a| a.local.error = Some(Problem::new(Code::InetboxDown)));
                std::thread::sleep(Duration::from_secs(2u64.saturating_pow(failures.min(4))));
            }
        }
    }
}

/// Salon fermé par l'hôte (ou perdu par iNetbox).
fn lobby_gone(app: &AppHandle, lobby_id: &str) {
    with_active(app, lobby_id, |a| {
        a.state.state = LobbyStateKind::Closed;
        let code = if a.state.host_id == a.me { Code::LobbyGone } else { Code::HostLeft };
        a.local.error = Some(Problem::new(code));
    });
}

/// Réaction à un nouvel état (invité : lancement ou fin de la partie de l'hôte).
fn react(app: &AppHandle, lobby_id: &str) {
    let step = {
        let guard = lock(app);
        let Some(a) = guard.as_ref().filter(|a| a.lobby_id == lobby_id) else { return };
        if a.state.host_id == a.me {
            return;
        }
        if a.prepared.is_none() {
            None
        } else {
            Some(decide_guest(&a.state, &a.me, a.guest.launched, a.guest.failed))
        }
    };
    match step {
        // manifeste de l'hôte maintenant connu : vérification
        None => check_guest(app, lobby_id, None),
        Some(GuestStep::Launch) => {
            with_active(app, lobby_id, |a| a.guest.launched = true);
            let (app, id) = (app.clone(), lobby_id.to_string());
            std::thread::spawn(move || guest_launch(&app, &id));
        }
        Some(GuestStep::HostStopped) => {
            with_active(app, lobby_id, |a| {
                a.guest.launched = false;
                a.local.error = Some(Problem::new(Code::HostLeft));
            });
        }
        Some(GuestStep::Wait) => {}
    }
}

/// Invité : compare son installation au manifeste de l'hôte et publie le résultat.
fn check_guest(app: &AppHandle, lobby_id: &str, chosen: Option<PathBuf>) {
    let job = {
        let guard = lock(app);
        let Some(a) = guard.as_ref().filter(|a| a.lobby_id == lobby_id) else { return };
        let host = a.state.members.iter().find(|m| m.account_id == a.state.host_id).and_then(|m| m.manifest.clone());
        host.map(|h| (a.api.clone(), h, a.state.game.platform_id.clone()))
    };
    let Some((api, host, platform)) = job else { return };
    let Some(prepared) = prepare_guest(app, &host, &platform, chosen.as_deref()) else { return };
    // cœur de l'hôte absent : installé tout seul en arrière-plan (l'invité a dit oui en rejoignant),
    // une seule fois par salon, puis le jeu est revérifié ; le manifeste « cœur manquant » part en attendant
    if let Some(exe) = prepared.exe.clone().filter(|_| prepared.manifest.problems.iter().any(|p| p.code == Code::CoreMissing)) {
        if let Some(core) = crate::emulators::cores::stem(&host.core.file) {
            let name = crate::emulators::cores::display_name(&core);
            let start = with_active(app, lobby_id, |a| {
                if a.local.core_tried {
                    return false;
                }
                a.local.core_tried = true;
                a.local.installing = Some(name);
                true
            })
            .unwrap_or(false);
            if start {
                let (app, lobby_id, chosen) = (app.clone(), lobby_id.to_string(), chosen.clone());
                std::thread::spawn(move || {
                    let installed = crate::emulators::download::client().and_then(|http| crate::emulators::cores::install(&http, &exe, &core, &AtomicBool::new(false)));
                    with_active(&app, &lobby_id, |a| a.local.installing = None);
                    if installed.is_ok() {
                        check_guest(&app, &lobby_id, chosen);
                    }
                });
            }
        }
    }
    let manifest = prepared.manifest.clone();
    let game_id = prepared.game_id;
    with_active(app, lobby_id, |a| {
        a.prepared = Some(prepared);
        a.local.game_id = game_id;
    });
    let phase = if manifest.status == Status::Blocked { Phase::Joined } else { Phase::Ready };
    let update = MeUpdate { manifest: Some(manifest), phase: Some(phase), ..Default::default() };
    match api.update_me(lobby_id, &update) {
        Ok(state) => {
            set_state(app, state);
            react(app, lobby_id);
        }
        Err(e) => {
            with_active(app, lobby_id, |a| a.local.error = Some(as_problem(&e)));
        }
    }
}

/// Invité : jeu choisi à la main (même console) ; l'empreinte est revérifiée.
pub fn choose_game(app: &AppHandle, game_id: i64) -> Result<LobbyView, Problem> {
    let lobby_id = lock(app).as_ref().map(|a| a.lobby_id.clone()).ok_or_else(|| Problem::new(Code::LobbyGone))?;
    let path = game_path(app, game_id).ok_or_else(|| Problem::new(Code::GameNotFound))?;
    with_active(app, &lobby_id, |a| a.guest.failed = false);
    check_guest(app, &lobby_id, Some(path));
    current(app).ok_or_else(|| Problem::new(Code::LobbyGone))
}

pub fn set_role(app: &AppHandle, role: Role) -> Result<LobbyView, Problem> {
    let (api, id) = lock(app).as_ref().map(|a| (a.api.clone(), a.lobby_id.clone())).ok_or_else(|| Problem::new(Code::LobbyGone))?;
    let state = api_problem(api.update_me(&id, &MeUpdate { role: Some(role), ..Default::default() }))?;
    set_state(app, state);
    current(app).ok_or_else(|| Problem::new(Code::LobbyGone))
}

pub fn invite(app: &AppHandle, friend: &str) -> Result<(), String> {
    let (api, id) = lock(app).as_ref().map(|a| (a.api.clone(), a.lobby_id.clone())).ok_or("Aucun salon en cours.")?;
    api.invite(&id, friend).map_err(|e| e.message)
}

/// Réglages du salon (hôte). Rendu public ou privé, il reprend la jaquette de la bibliothèque.
pub fn update_settings(app: &AppHandle, settings: &RoomSettings) -> Result<LobbyView, String> {
    let (api, id, game_id, host) = lock(app)
        .as_ref()
        .map(|a| (a.api.clone(), a.lobby_id.clone(), a.local.game_id, a.state.host_id == a.me))
        .ok_or("Aucun salon en cours.")?;
    if !host {
        return Err("Réservé à l'hôte du salon.".into());
    }
    let mut settings = RoomSettings { cover: None, ..settings.clone() };
    if settings.visibility.is_some_and(|v| v != Visibility::Friends) {
        settings.cover = game_id.map(|g| front_cover(app, g));
    }
    let state = api.settings(&id, &settings).map_err(|e| e.message)?;
    set_state(app, state);
    current(app).ok_or_else(|| "Aucun salon en cours.".into())
}

/// Envoie un message dans le tchat du salon en cours.
pub fn say(app: &AppHandle, message: &ChatInput) -> Result<(), String> {
    let (api, id) = lock(app).as_ref().map(|a| (a.api.clone(), a.lobby_id.clone())).ok_or("Aucun salon en cours.")?;
    let state = api.say(&id, message).map_err(|e| e.message)?;
    set_state(app, state);
    Ok(())
}

/// Efface un message (le sien, ou n'importe lequel pour l'hôte).
pub fn unsay(app: &AppHandle, message: &str) -> Result<(), String> {
    let (api, id) = lock(app).as_ref().map(|a| (a.api.clone(), a.lobby_id.clone())).ok_or("Aucun salon en cours.")?;
    api.unsay(&id, message).map_err(|e| e.message)?;
    with_active(app, &id, |a| a.state.chat.retain(|m| m.id != message));
    Ok(())
}

pub fn kick(app: &AppHandle, account: &str) -> Result<(), String> {
    let (api, id) = lock(app).as_ref().map(|a| (a.api.clone(), a.lobby_id.clone())).ok_or("Aucun salon en cours.")?;
    api.kick(&id, account).map_err(|e| e.message)
}

/// Quitte le salon (l'hôte le ferme). Une partie en cours continue chez chacun.
pub fn leave(app: &AppHandle) {
    let Some(active) = lock(app).take() else { return };
    active.cancel.store(true, Ordering::SeqCst);
    if let Some(gate) = active.host.gate {
        gate.close();
    }
    let api = active.api.clone();
    let (id, host) = (active.lobby_id.clone(), active.state.host_id == active.me);
    std::thread::spawn(move || {
        let _ = if host { api.close(&id) } else { api.leave(&id) };
    });
    emit(app);
}

// ------------------------------------------------------------------------------------------------
// Lancement

/// Ajuste un plan de lancement pour RetroArch en ligne.
fn tweak(exe: PathBuf, core: PathBuf, game: PathBuf, extra: Vec<String>, settings: retroarch_cfg::Settings, slot: Arc<Mutex<Option<retroarch_cfg::Prepared>>>) -> Box<dyn FnOnce(&mut crate::launcher::repo::LaunchPlan) -> Result<(), String> + Send> {
    Box::new(move |plan| {
        let fullscreen = plan.args.iter().any(|a| a == "-f" || a == "--fullscreen");
        if plan.exe != exe.display().to_string() {
            plan.emulator_id = None;
        }
        plan.exe = exe.display().to_string();
        plan.profile_id = "retroarch".into();
        plan.emulator_name = "RetroArch".into();
        plan.args = ra::full_args(fullscreen, &core, &game, extra);
        let scratch = retroarch_cfg::scratch_dir(&exe);
        let prepared = retroarch_cfg::prepare(&exe, &mut plan.args, &scratch, ra::APPEND_FILE, "partie en ligne", &settings)
            .ok_or_else(|| "Réglages de RetroArch impossibles à écrire.".to_string())?;
        *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(prepared);
        plan.display = format!("{} (en ligne)", plan.exe);
        Ok(())
    })
}

fn log_path(exe: &Path, role: &str) -> PathBuf {
    retroarch_cfg::scratch_dir(exe).join(format!("ibox-netplay-{role}.log"))
}

/// Android : RetroArch en hôte seulement (`netplay::android`, docs/ANDROID.md §40) ; l'invité
/// attend une version de RetroArch qui accepte la connexion au lancement.
#[cfg(target_os = "android")]
fn run_retroarch(app: &AppHandle, game_id: i64, _: PathBuf, _: PathBuf, _: PathBuf, extra: Vec<String>, settings: retroarch_cfg::Settings, on_end: Box<dyn FnOnce(&Ended) + Send>) -> Result<u32, String> {
    if extra.iter().any(|a| a == "--host") {
        return super::android::run_retroarch_host(app, game_id, &extra, settings, on_end);
    }
    // invité par la découverte LAN de RetroArch, derrière son fichier témoin (§40.7)
    if !super::android::ra_guest_enabled() {
        return Err("Le jeu en ligne n'est pas encore disponible sur Android.".into());
    }
    let ad = {
        let guard = lock(app);
        let a = guard.as_ref().ok_or_else(|| "Le jeu en ligne n'est pas encore disponible sur Android.".to_string())?;
        let ticket = a.guest.ticket.as_ref().ok_or_else(|| "Le jeu en ligne n'est pas encore disponible sur Android.".to_string())?;
        let host = a.state.members.iter().find(|m| m.account_id == a.state.host_id).map(|m| m.name.clone()).unwrap_or_default();
        super::android::ra_ad(ticket, &host)
    };
    super::android::run_retroarch_guest(app, game_id, &extra, settings, ad, on_end)
}

/// Lance RetroArch ; `on_end` reçoit la fin du processus (réglages déjà remis).
#[cfg(not(target_os = "android"))]
fn run_retroarch(app: &AppHandle, game_id: i64, exe: PathBuf, core: PathBuf, game: PathBuf, extra: Vec<String>, settings: retroarch_cfg::Settings, on_end: Box<dyn FnOnce(&Ended) + Send>) -> Result<u32, String> {
    let slot = Arc::new(Mutex::new(None));
    let slot2 = slot.clone();
    let hooks = LaunchHooks {
        tweak: Some(tweak(exe, core, game, extra, settings, slot)),
        started: None,
        ended: Some(Box::new(move |ended: &Ended| {
            if let Some(p) = slot2.lock().unwrap_or_else(|e| e.into_inner()).take() {
                retroarch_cfg::finish(p);
            }
            on_end(ended);
        })),
        screens: None,
    };
    launch_game(app.clone(), game_id, None, hooks).map(|r| r.pid)
}

/// Hôte : ouvre la porte, lance RetroArch, publie le ticket signé (§4.4).
pub fn start(app: &AppHandle) -> Result<(), Problem> {
    let job = {
        let guard = lock(app);
        let a = guard.as_ref().ok_or_else(|| Problem::new(Code::LobbyGone))?;
        if a.state.host_id != a.me {
            return Err(Problem::new(Code::LobbyGone));
        }
        if a.host.running {
            return Ok(());
        }
        let p = a.prepared.clone().ok_or_else(|| Problem::new(Code::RaMissing))?;
        (a.api.clone(), a.lobby_id.clone(), a.my_name(), p, a.local.game_id, a.state.clone())
    };
    let (api, lobby_id, name, prepared, game_id, state) = job;
    if prepared.manifest.engine == Engine::Dolphin {
        return start_dolphin(app, api, lobby_id, name, prepared, game_id, state);
    }
    if prepared.manifest.engine.is_extra() {
        return engines::start(app, api, lobby_id, name, prepared, game_id, state);
    }
    if prepared.manifest.engine == Engine::Ppsspp {
        return start_ppsspp(app, api, lobby_id, name, prepared, game_id, state);
    }
    // salon public ou privé : ni UPnP ni adresse directe, des inconnus ne voient que le relais
    let relay_only = state.visibility.relay_only();
    let (Some(exe), Some(core), Some(game), Some(game_id)) = (prepared.exe.clone(), prepared.core_path.clone(), prepared.game_path.clone(), game_id) else {
        return Err(Problem::new(Code::RaMissing));
    };
    let fail = |app: &AppHandle, step: StepId, p: Problem| {
        with_active(app, &lobby_id, |a| {
            set_step(&mut a.local.steps, step, StepState::Failed);
            a.local.error = Some(p.clone());
            a.host.running = false;
        });
        p
    };
    with_active(app, &lobby_id, |a| {
        a.host.running = true;
        a.local.error = None;
        a.local.steps = vec![Step { id: StepId::Open, state: StepState::Running }, Step { id: StepId::Launch, state: StepState::Pending }];
    });

    // 1. porte
    let port = gate::free_local_port().map_err(|_| fail(app, StepId::Open, Problem::new(Code::NoRoute)))?;
    let mut token = [0u8; 16];
    let _ = getrandom::fill(&mut token);
    let (gate, mut opened, events) = Gate::open(GateOptions { retroarch_port: port, probe_token: token, upnp: !relay_only, relay: true })
        .map_err(|_| fail(app, StepId::Open, Problem::new(Code::NoRoute)))?;
    if relay_only {
        opened.direct.clear();
        opened.upnp_mapped = false;
    }
    if opened.direct.is_empty() && opened.relay.is_none() {
        gate.close();
        return Err(fail(app, StepId::Open, Problem::new(Code::NoRoute)));
    }
    with_active(app, &lobby_id, |a| {
        set_step(&mut a.local.steps, StepId::Open, StepState::Done);
        set_step(&mut a.local.steps, StepId::Launch, StepState::Running);
        a.local.route = Some(Route {
            kind: if opened.upnp_mapped { RouteKind::Direct } else if opened.relay.is_some() { RouteKind::Relay } else { RouteKind::Lan },
            relay_server: opened.relay.as_ref().map(|r| r.server.clone()),
            rtt_ms: None,
            udp: None,
        });
        a.host.gate = Some(gate);
    });

    // 2. RetroArch hôte
    let password = random_b64(18);
    let log = log_path(&exe, "host");
    let _ = std::fs::remove_file(&log);
    let extra = ra::host_args(port, &name, &log);
    let settings = ra::host_settings(&password, state.max_players);
    let end_app = app.clone();
    let end_id = lobby_id.clone();
    let launched = run_retroarch(app, game_id, exe.clone(), core, game, extra, settings, Box::new(move |ended| host_ended(&end_app, &end_id, ended)));
    if launched.is_err() {
        close_gate(app, &lobby_id);
        return Err(fail(app, StepId::Launch, Problem::new(Code::HostLaunchFailed)));
    }
    if !gate::wait_listening(port, HOST_LISTEN_TIMEOUT) {
        close_gate(app, &lobby_id);
        return Err(fail(app, StepId::Launch, Problem::new(Code::HostLaunchFailed)));
    }

    // 3. ticket signé
    let (_api_rp, me, key, device, _pins) = crate::remote_play::online::device_identity(app).map_err(|_| fail(app, StepId::Launch, Problem::new(Code::InetboxDown)))?;
    let now = now_ms();
    let Some(fingerprint) = prepared.manifest.game.fingerprint.clone() else {
        return Err(fail(app, StepId::Launch, Problem::new(Code::GameNotFound)));
    };
    let t = Ticket {
        v: FORMAT_VERSION,
        kind: TICKET_KIND.into(),
        lobby_id: lobby_id.clone(),
        host_account_id: me,
        host_device_id: device.clone(),
        issued_at: now,
        expires_at: now + TICKET_TTL_MS,
        engine: Engine::Retroarch,
        dolphin: None,
        ppsspp: None,
        emu: None,
        lan: false,
        game: TicketGame { platform_id: state.game.platform_id.clone(), title: state.game.title.clone(), fingerprint },
        core: TicketCore { file: prepared.manifest.core.file.clone(), name: prepared.manifest.core.name.clone(), version: prepared.manifest.core.version.clone() },
        retroarch: prepared.manifest.retroarch.clone().unwrap_or_default(),
        max_players: state.max_players,
        password,
        probe_token: B64.encode(token),
        direct: opened.direct.clone(),
        relay: opened.relay.clone(),
        // entre amis seulement : l'offre porte les adresses IP (§18.5)
        ice: (!relay_only).then_some(TicketIce { v: 1 }),
    };
    let signed = ticket::seal(&t, &device, &key);
    let state = api.start(&lobby_id, &signed).map_err(|e| fail(app, StepId::Launch, as_problem(&e)))?;
    set_state(app, state);
    with_active(app, &lobby_id, |a| set_step(&mut a.local.steps, StepId::Launch, StepState::Done));
    let (app2, id2) = (app.clone(), lobby_id.clone());
    std::thread::spawn(move || gate_events(app2, id2, events));
    if !relay_only {
        let generation = with_active(app, &lobby_id, |a| {
            a.host.udp_gen += 1;
            a.host.udp_gen
        });
        if let Some(generation) = generation {
            let (app3, id3) = (app.clone(), lobby_id.clone());
            std::thread::spawn(move || host_signals(app3, id3, port, generation));
        }
    }
    Ok(())
}

fn close_gate(app: &AppHandle, lobby_id: &str) {
    let gate = with_active(app, lobby_id, |a| a.host.gate.take()).flatten();
    if let Some(g) = gate {
        g.close();
    }
}

/// Hôte : RetroArch fermé. La partie est finie pour tous, le salon reste ouvert (§4.7).
fn host_ended(app: &AppHandle, lobby_id: &str, ended: &Ended) {
    close_gate(app, lobby_id);
    let failed = quick_failure(ended);
    let api = with_active(app, lobby_id, |a| {
        a.host.running = false;
        a.host.conns.clear();
        a.host.probes.clear();
        a.host.tunnel = None;
        a.host.psp = None;
        a.host.lan = None;
        a.host.extra = None;
        a.host.peers.clear();
        a.host.reached.clear();
        a.host.udp.clear();
        a.host.udp_gen += 1;
        if failed {
            set_step(&mut a.local.steps, StepId::Launch, StepState::Failed);
            a.local.error = Some(Problem::new(Code::HostLaunchFailed));
        } else {
            a.local.steps.clear();
        }
        a.api.clone()
    });
    if let Some(api) = api {
        if let Ok(state) = api.stop(lobby_id) {
            set_state(app, state);
        }
    }
}

/// Hôte : événements de la porte → membres connectés publiés pour tous.
fn gate_events(app: AppHandle, lobby_id: String, events: std::sync::mpsc::Receiver<GateEvent>) {
    for event in events {
        let publish = with_active(&app, &lobby_id, |a| {
            let connected: HashSet<String> = a.host.conns.values().flatten().cloned().collect();
            match event {
                GateEvent::Probed { account_id, peer } => {
                    a.host.probes.insert(peer, account_id);
                    None
                }
                GateEvent::Connected { id, peer, .. } => {
                    let mut waiting: Vec<&Member> = a.state.members.iter().filter(|m| m.account_id != a.me && matches!(m.phase, Phase::Launched | Phase::Probing | Phase::Playing)).collect();
                    waiting.sort_by_key(|m| m.joined_at);
                    let waiting: Vec<String> = waiting.into_iter().map(|m| m.account_id.clone()).collect();
                    let who = attribute(&a.host.probes, peer, &waiting, &connected);
                    a.host.conns.insert(id, who);
                    Some(a.host.conns.values().flatten().cloned().collect::<Vec<_>>())
                }
                GateEvent::Closed { id } => {
                    a.host.conns.remove(&id);
                    Some(a.host.conns.values().flatten().cloned().collect::<Vec<_>>())
                }
                GateEvent::RelayLost => None,
            }
        })
        .flatten();
        let api = lock(&app).as_ref().filter(|a| a.lobby_id == lobby_id).map(|a| a.api.clone());
        match (publish, api) {
            (Some(list), Some(api)) => {
                if let Ok(state) = api.connections(&lobby_id, &list) {
                    set_state(&app, state);
                }
            }
            (_, None) => break,
            _ => {}
        }
    }
}

/// Hôte : publie les membres connectés (porte et UDP).
fn publish_connections(app: &AppHandle, lobby_id: &str) {
    let job = lock(app).as_ref().filter(|a| a.lobby_id == lobby_id).map(|a| (a.api.clone(), a.host.conns.values().flatten().cloned().collect::<Vec<_>>()));
    if let Some((api, list)) = job {
        if let Ok(state) = api.connections(lobby_id, &list) {
            set_state(app, state);
        }
    }
}

// ------------------------------------------------------------------------------------------------
// Connexion directe en UDP (§18)

/// Réseau des connexions UDP : serveurs STUN et UPnP des réglages Remote Play.
fn udp_network(app: &AppHandle) -> ice::Network {
    let cfg = app.path().app_data_dir().map(|d| crate::remote_play::config::Config::load(&d.join("remote-play.json"))).unwrap_or_default();
    ice::Network::Internet { stun: cfg.stun_servers, upnp: cfg.upnp }
}

/// Hôte : relève les offres des invités pendant la partie et y répond.
fn host_signals(app: AppHandle, lobby_id: String, retroarch_port: u16, generation: u64) {
    let Ok((_rp, me, key, device, pins_path)) = crate::remote_play::online::device_identity(&app) else { return };
    let Ok(mut pins) = Pins::open(&pins_path) else { return };
    let network = udp_network(&app);
    loop {
        let api = with_active(&app, &lobby_id, |a| (a.host.running && a.host.udp_gen == generation).then(|| a.api.clone())).flatten();
        let Some(api) = api else { return };
        let mails = match api.signals(&lobby_id, 20) {
            Ok(m) => m,
            // salon fermé, ou iNetbox d'avant la signalisation : plus rien à attendre
            Err(e) if matches!(e.code.as_str(), "NOT_FOUND" | "UNKNOWN_ROUTE" | "SIGNAL_FRIENDS_ONLY") => return,
            Err(_) => {
                std::thread::sleep(Duration::from_secs(2));
                continue;
            }
        };
        for mail in mails {
            match mail.kind.as_str() {
                "offer" => host_answer(&app, &api, &lobby_id, &me, &key, &device, &mut pins, &network, retroarch_port, generation, &mail),
                "bye" => {
                    let closed = with_active(&app, &lobby_id, |a| a.host.udp.remove(&mail.from).map(|(id, _)| a.host.conns.remove(&id))).flatten();
                    if closed.is_some() {
                        publish_connections(&app, &lobby_id);
                    }
                }
                _ => {}
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn host_answer(
    app: &AppHandle,
    api: &NetApi,
    lobby_id: &str,
    me: &str,
    key: &crate::remote_play::signaling::identity::DeviceKey,
    device: &str,
    pins: &mut Pins,
    network: &ice::Network,
    retroarch_port: u16,
    generation: u64,
    mail: &super::api::SignalMail,
) {
    // un membre du salon, en train de rejoindre la partie ; places bornées comme RetroArch
    let allowed = with_active(app, lobby_id, |a| {
        let member = a.state.members.iter().any(|m| m.account_id == mail.from && m.account_id != a.me && matches!(m.phase, Phase::Probing | Phase::Launched | Phase::Playing));
        let room = a.host.udp.len() < (a.state.max_players as usize).saturating_sub(1) + 2 || a.host.udp.contains_key(&mail.from);
        member && room
    });
    if allowed != Some(true) {
        return;
    }
    let Ok(devices) = api.friend_devices(&mail.from) else { return };
    let expect = Expect { lobby_id, from: &mail.from, to: me, kind: SignalKind::Offer, attempt: None };
    let Ok(offer) = sig::open(&mail.data, &expect, &devices, pins, now_ms()) else { return };
    let Ok((link, answer, events)) = ice::answer(network, &offer.sdp, retroarch_port) else { return };
    let reply = Signal { v: sig::VERSION, lobby_id: lobby_id.to_string(), from: me.to_string(), to: mail.from.clone(), kind: SignalKind::Answer, attempt: offer.attempt, sdp: answer, issued_at: now_ms() };
    if api.signal(lobby_id, &mail.from, SignalKind::Answer.as_str(), &sig::seal(&reply, device, key)).is_err() {
        return;
    }
    let id = UDP_CONN.fetch_add(1, Ordering::Relaxed);
    let kept = with_active(app, lobby_id, |a| {
        if a.host.udp_gen != generation {
            return false;
        }
        // une nouvelle tentative du même invité remplace l'ancienne
        if let Some((old, _)) = a.host.udp.insert(mail.from.clone(), (id, link)) {
            a.host.conns.remove(&old);
        }
        true
    });
    if kept != Some(true) {
        return;
    }
    let (app2, id2, who) = (app.clone(), lobby_id.to_string(), mail.from.clone());
    std::thread::spawn(move || host_udp_events(app2, id2, who, id, events));
}

/// Hôte : une connexion UDP ouverte ou fermée compte comme une entrée de la porte.
fn host_udp_events(app: AppHandle, lobby_id: String, who: String, id: u64, events: std::sync::mpsc::Receiver<LinkEvent>) {
    for event in events {
        match event {
            LinkEvent::Connected(_) => {
                with_active(&app, &lobby_id, |a| a.host.conns.insert(id, Some(who.clone())));
                publish_connections(&app, &lobby_id);
            }
            LinkEvent::Closed { .. } => {
                with_active(&app, &lobby_id, |a| {
                    a.host.conns.remove(&id);
                    if a.host.udp.get(&who).is_some_and(|(n, _)| *n == id) {
                        a.host.udp.remove(&who);
                    }
                });
                publish_connections(&app, &lobby_id);
                return;
            }
            LinkEvent::Path { .. } => {}
        }
    }
}

/// Invité : offre UDP à l'hôte par iNetbox, attend sa réponse signée puis l'ouverture du canal.
/// `None` : pas proposé, refusé ou échoué (on passe au relais) ; `nat` reçoit le NAT vu par STUN.
fn guest_try_udp(app: &AppHandle, api: &NetApi, ticket: &Ticket, me: &str, devices: &[Device], pins: &mut Pins, nat: &mut Option<ice::Nat>) -> Option<(ice::Link, std::sync::mpsc::Receiver<LinkEvent>, ice::UdpKind)> {
    ticket.ice.as_ref()?;
    let lobby_id = ticket.lobby_id.as_str();
    let host = ticket.host_account_id.as_str();
    let (_rp, _me, key, device, _pins) = crate::remote_play::online::device_identity(app).ok()?;
    let offer = ice::Offer::new(&udp_network(app)).ok()?;
    *nat = Some(offer.nat());
    let attempt = random_b64(12);
    let signal = |kind: SignalKind, sdp: String| Signal { v: sig::VERSION, lobby_id: lobby_id.to_string(), from: me.to_string(), to: host.to_string(), kind, attempt: attempt.clone(), sdp, issued_at: now_ms() };
    let bye = || {
        let _ = api.signal(lobby_id, host, SignalKind::Bye.as_str(), &sig::seal(&signal(SignalKind::Bye, String::new()), &device, &key));
    };
    api.signal(lobby_id, host, SignalKind::Offer.as_str(), &sig::seal(&signal(SignalKind::Offer, offer.sdp().to_string()), &device, &key)).ok()?;
    let deadline = Instant::now() + ANSWER_TIMEOUT;
    let expect = Expect { lobby_id, from: host, to: me, kind: SignalKind::Answer, attempt: Some(&attempt) };
    let answer = 'wait: loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            bye();
            return None;
        }
        let Ok(mails) = api.signals(lobby_id, left.as_secs().max(1)) else {
            bye();
            return None;
        };
        for m in mails.iter().filter(|m| m.from == host && m.kind == SignalKind::Answer.as_str()) {
            if let Ok(s) = sig::open(&m.data, &expect, devices, pins, now_ms()) {
                break 'wait s;
            }
        }
    };
    let Ok((link, events)) = offer.accept(&answer.sdp) else {
        bye();
        return None;
    };
    let deadline = Instant::now() + ice::CONNECT_TIMEOUT;
    loop {
        match events.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(LinkEvent::Connected(kind)) => return Some((link, events, kind)),
            Ok(LinkEvent::Path { .. }) => {}
            Ok(LinkEvent::Closed { .. }) | Err(_) => {
                bye();
                return None;
            }
        }
    }
}

/// Invité : suit la connexion UDP (aller-retour affiché, fin).
fn guest_udp_events(app: AppHandle, lobby_id: String, events: std::sync::mpsc::Receiver<LinkEvent>) {
    for event in events {
        match event {
            LinkEvent::Path { kind, rtt_ms } => {
                with_active(&app, &lobby_id, |a| {
                    if let Some(r) = a.local.route.as_mut().filter(|r| r.kind == RouteKind::Udp) {
                        r.udp = Some(kind);
                        r.rtt_ms = rtt_ms;
                    }
                });
            }
            LinkEvent::Closed { .. } => {
                with_active(&app, &lobby_id, |a| a.guest.udp = None);
                return;
            }
            LinkEvent::Connected(_) => {}
        }
    }
}

fn publish_me(app: &AppHandle, lobby_id: &str, phase: Phase, problem: Option<Code>) {
    let api = lock(app).as_ref().filter(|a| a.lobby_id == lobby_id).map(|a| a.api.clone());
    if let Some(api) = api {
        if let Ok(state) = api.update_me(lobby_id, &MeUpdate { phase: Some(phase), problem: Some(problem), ..Default::default() }) {
            set_state(app, state);
        }
    }
}

fn guest_fail(app: &AppHandle, lobby_id: &str, step: StepId, p: Problem) {
    with_active(app, lobby_id, |a| {
        set_step(&mut a.local.steps, step, StepState::Failed);
        a.local.error = Some(p.clone());
        a.guest.failed = true;
        a.guest.launched = false;
    });
    publish_me(app, lobby_id, Phase::Failed, Some(p.code));
}

/// Invité : vérifie le ticket, sonde la porte, lance RetroArch (§4.4, étapes 10 et 11).
fn guest_launch(app: &AppHandle, lobby_id: &str) {
    let job = {
        let guard = lock(app);
        let Some(a) = guard.as_ref().filter(|a| a.lobby_id == lobby_id) else { return };
        (a.api.clone(), a.state.clone(), a.prepared.clone(), a.local.game_id, a.my_name(), a.my_role(), a.me.clone())
    };
    let (api, state, prepared, game_id, name, role, me) = job;
    with_active(app, lobby_id, |a| {
        a.local.error = None;
        a.local.steps = vec![
            Step { id: StepId::Probe, state: StepState::Running },
            Step { id: StepId::Launch, state: StepState::Pending },
            Step { id: StepId::Connect, state: StepState::Pending },
        ];
    });
    let Some(signed) = state.ticket.clone() else { return };
    // 1. ticket
    let devices = match api.host_devices(lobby_id, &state.host_id) {
        Ok(d) => d,
        Err(e) => return guest_fail(app, lobby_id, StepId::Probe, as_problem(&e)),
    };
    let pins_path = app.path().app_data_dir().map(|d| d.join("remote-play-peers.json"));
    let mut pins = match pins_path.ok().and_then(|p| Pins::open(&p).ok()) {
        Some(p) => p,
        None => return guest_fail(app, lobby_id, StepId::Probe, Problem::new(Code::TicketInvalid)),
    };
    let ticket = match ticket::open(&signed, &state, &devices, &mut pins, now_ms()) {
        Ok((t, _)) => t,
        Err(p) => return guest_fail(app, lobby_id, StepId::Probe, p),
    };
    if ticket.engine == Engine::Dolphin {
        return guest_launch_dolphin(app, lobby_id, &api, ticket, prepared, game_id, &name, &me);
    }
    if ticket.engine.is_extra() {
        return engines::guest_launch(app, lobby_id, &api, ticket, prepared, game_id, &name, &me);
    }
    if ticket.engine == Engine::Ppsspp {
        return guest_launch_ppsspp(app, lobby_id, &api, ticket, prepared, game_id, &name, &me);
    }
    // 2. sonde
    publish_me(app, lobby_id, Phase::Probing, None);
    let token: Option<[u8; 16]> = B64.decode(&ticket.probe_token).ok().and_then(|b| b.try_into().ok());
    let hit = token.and_then(|t| gate::probe(&ticket.direct, &t, &me, PROBE_TIMEOUT));
    // ordre du §18.3 : TCP direct (réseau local, UPnP, IPv6 entrant), puis UDP direct, puis relais
    let mut nat = None;
    let udp = if hit.is_none() { guest_try_udp(app, &api, &ticket, &me, &devices, &mut pins, &mut nat) } else { None };
    let picked = match udp {
        Some((link, events, kind)) => {
            let port = link.local_port().unwrap_or_default();
            with_active(app, lobby_id, |a| a.guest.udp = Some(link));
            let (app2, id2) = (app.clone(), lobby_id.to_string());
            std::thread::spawn(move || guest_udp_events(app2, id2, events));
            Some((Target::Direct { host: "127.0.0.1".into(), port }, Route { kind: RouteKind::Udp, relay_server: None, rtt_ms: None, udp: Some(kind) }))
        }
        None => choose_target(&ticket, hit.as_ref()),
    };
    let Some((target, route)) = picked else {
        // NAT symétrique de ce côté : le perçage ne pouvait guère réussir, on le dit (§18.3)
        let actual = nat.is_some_and(|n| n.hard()).then(|| UNREACHABLE_NAT.to_string());
        return guest_fail(app, lobby_id, StepId::Probe, Problem { actual, ..Problem::new(Code::HostUnreachable) });
    };
    with_active(app, lobby_id, |a| {
        set_step(&mut a.local.steps, StepId::Probe, StepState::Done);
        set_step(&mut a.local.steps, StepId::Launch, StepState::Running);
        a.local.route = Some(route);
        a.guest.ticket = Some(ticket.clone());
    });
    // 3. RetroArch invité
    let Some(prepared) = prepared else { return guest_fail(app, lobby_id, StepId::Launch, Problem::new(Code::GameNotFound)) };
    let (Some(exe), Some(core), Some(game), Some(game_id)) = (prepared.exe.clone(), prepared.core_path.clone(), prepared.game_path.clone(), game_id) else {
        let code = prepared.manifest.problems.iter().find(|p| p.code.is_blocking()).map(|p| p.code).unwrap_or(Code::GameNotFound);
        return guest_fail(app, lobby_id, StepId::Launch, Problem::new(code));
    };
    let log = log_path(&exe, "guest");
    let _ = std::fs::remove_file(&log);
    let extra = ra::guest_args(&target, &name, &log);
    let settings = ra::guest_settings(&ticket.password, role == Role::Watch);
    let (end_app, end_id) = (app.clone(), lobby_id.to_string());
    let started = Instant::now();
    if run_retroarch(app, game_id, exe, core, game, extra, settings, Box::new(move |ended| guest_ended(&end_app, &end_id, ended))).is_err() {
        return guest_fail(app, lobby_id, StepId::Launch, Problem::new(Code::GuestLaunchFailed));
    }
    with_active(app, lobby_id, |a| {
        set_step(&mut a.local.steps, StepId::Launch, StepState::Done);
        set_step(&mut a.local.steps, StepId::Connect, StepState::Running);
    });
    publish_me(app, lobby_id, Phase::Launched, None);
    watch_guest(app, lobby_id, &log, &me, started);
}

/// Invité : suit le journal de RetroArch et l'état publié par l'hôte jusqu'à l'entrée dans la partie.
fn watch_guest(app: &AppHandle, lobby_id: &str, log: &Path, me: &str, started: Instant) {
    let mut read = 0usize;
    loop {
        std::thread::sleep(Duration::from_millis(500));
        let still = lock(app).as_ref().filter(|a| a.lobby_id == lobby_id).map(|a| (a.guest.launched, a.state.members.iter().any(|m| m.account_id == me && m.connected)));
        let Some((launched, connected_by_host)) = still else { return };
        if !launched {
            return;
        }
        let mut event = None;
        if let Ok(text) = std::fs::read_to_string(log) {
            if text.len() > read {
                for line in text[read..].lines() {
                    if let Some(e) = ra::classify(line) {
                        event = Some(e);
                        if matches!(e, LogEvent::Connected) {
                            break;
                        }
                    }
                }
                read = text.len();
            }
        }
        match event {
            Some(LogEvent::Refused(code)) => return guest_fail(app, lobby_id, StepId::Connect, Problem::new(code)),
            Some(LogEvent::WrongPassword) => return guest_fail(app, lobby_id, StepId::Connect, Problem::new(Code::TicketInvalid)),
            Some(LogEvent::HostFull) => return guest_fail(app, lobby_id, StepId::Connect, Problem::new(Code::LobbyFull)),
            Some(LogEvent::ConnectFailed) => return guest_fail(app, lobby_id, StepId::Connect, Problem::new(Code::ConnectTimeout)),
            _ => {}
        }
        if connected_by_host || matches!(event, Some(LogEvent::Connected)) {
            with_active(app, lobby_id, |a| set_step(&mut a.local.steps, StepId::Connect, StepState::Done));
            publish_me(app, lobby_id, Phase::Playing, None);
            return;
        }
        if started.elapsed() > CONNECT_TIMEOUT {
            return guest_fail(app, lobby_id, StepId::Connect, Problem::new(Code::ConnectTimeout));
        }
    }
}

fn guest_ended(app: &AppHandle, lobby_id: &str, ended: &Ended) {
    let failed = quick_failure(ended);
    let was = with_active(app, lobby_id, |a| {
        let was = a.guest.launched;
        a.guest.launched = false;
        a.guest.tunnel = None;
        a.guest.psp = None;
        a.guest.udp = None;
        a.guest.lan = None;
        a.guest.extra = None;
        if failed {
            set_step(&mut a.local.steps, StepId::Launch, StepState::Failed);
            a.local.error = Some(Problem::new(Code::GuestLaunchFailed));
        }
        was
    });
    if was == Some(true) {
        publish_me(app, lobby_id, if failed { Phase::Failed } else { Phase::Ready }, failed.then_some(Code::GuestLaunchFailed));
    }
}

/// Invité : revient dans la partie (nouvelle sonde, nouveau lancement).
pub fn rejoin(app: &AppHandle) -> Result<(), Problem> {
    let id = lock(app).as_ref().map(|a| a.lobby_id.clone()).ok_or_else(|| Problem::new(Code::LobbyGone))?;
    with_active(app, &id, |a| {
        a.guest.failed = false;
        a.guest.launched = false;
    });
    react(app, &id);
    Ok(())
}

/// Lance le jeu seul, avec le même cœur, sans réseau (repris de Fightcade).
pub fn try_solo(app: &AppHandle) -> Result<(), Problem> {
    let (prepared, game_id) = lock(app).as_ref().map(|a| (a.prepared.clone(), a.local.game_id)).ok_or_else(|| Problem::new(Code::LobbyGone))?;
    let p = prepared.ok_or_else(|| Problem::new(Code::RaMissing))?;
    // Dolphin, PPSSPP : le jeu seul, comme « Jouer »
    if p.manifest.engine.uses_tunnel() {
        let missing = match p.manifest.engine {
            Engine::Ppsspp => Code::PpssppMissing,
            Engine::Dolphin => Code::DolphinMissing,
            _ => Code::EmuMissing,
        };
        let game_id = game_id.filter(|_| p.exe.is_some()).ok_or_else(|| Problem::new(missing))?;
        #[cfg(target_os = "android")]
        return super::android::run_solo(app, game_id).map_err(|_| Problem::new(Code::GuestLaunchFailed));
        #[cfg(not(target_os = "android"))]
        return launch_game(app.clone(), game_id, None, LaunchHooks::default()).map(|_| ()).map_err(|_| Problem::new(Code::GuestLaunchFailed));
    }
    let (Some(exe), Some(core), Some(game), Some(game_id)) = (p.exe, p.core_path, p.game_path, game_id) else {
        return Err(Problem::new(Code::GameNotFound));
    };
    run_retroarch(app, game_id, exe, core, game, Vec::new(), Vec::new(), Box::new(|_| {})).map(|_| ()).map_err(|_| Problem::new(Code::GuestLaunchFailed))
}

// ------------------------------------------------------------------------------------------------
// Dolphin (tunnel d'iNetbox)

/// Port UDP libre pour le Dolphin de l'hôte.
fn free_udp_port() -> Option<u16> {
    std::net::UdpSocket::bind(("0.0.0.0", 0)).ok()?.local_addr().ok().map(|a| a.port())
}

/// Android : pas de Dolphin en ligne (comme RetroArch, docs/ANDROID.md §19).
#[cfg(target_os = "android")]
fn run_dolphin(_: &AppHandle, _: i64, _: PathBuf, _: Vec<String>, _: &Path, _: bool, _: Box<dyn FnOnce(&Ended) + Send>) -> Result<u32, String> {
    Err("Le jeu en ligne n'est pas encore disponible sur Android.".into())
}

/// Lance Dolphin ouvert sur sa liste de jeux, réglages de netplay préremplis (`dolphin.rs`) ; en
/// réseau local (`lan`), le jeu démarre tout de suite avec l'adaptateur haut débit.
#[cfg(not(target_os = "android"))]
fn run_dolphin(app: &AppHandle, game_id: i64, exe: PathBuf, netplay: Vec<String>, game: &Path, lan: bool, on_end: Box<dyn FnOnce(&Ended) + Send>) -> Result<u32, String> {
    let ini = dolphin::config_ini(&exe).and_then(|p| std::fs::read(p).ok());
    let dir = game.parent().map(|d| dolphin::game_dir_args(ini.as_deref(), d)).unwrap_or_default();
    let game = game.to_path_buf();
    let tweak: Box<dyn FnOnce(&mut crate::launcher::repo::LaunchPlan) -> Result<(), String> + Send> = Box::new(move |plan| {
        let fullscreen = plan.args.iter().any(|a| a == "Dolphin.Display.Fullscreen=True");
        if plan.exe != exe.display().to_string() {
            plan.emulator_id = None;
        }
        plan.exe = exe.display().to_string();
        plan.profile_id = dolphin::PROFILE.into();
        plan.emulator_name = "Dolphin".into();
        let mut netplay = netplay;
        if !lan && plan.platform_id == "wii" {
            netplay.extend(dolphin::wii_args());
        }
        plan.args = if lan { dolphin::lan_full_args(fullscreen, netplay, &game) } else { dolphin::full_args(fullscreen, netplay, dir) };
        plan.display = format!("{} (en ligne)", plan.exe);
        Ok(())
    });
    let hooks = LaunchHooks { tweak: Some(tweak), started: None, ended: Some(on_end), screens: None };
    launch_game(app.clone(), game_id, None, hooks).map(|r| r.pid)
}

fn host_fail(app: &AppHandle, lobby_id: &str, step: StepId, p: Problem) -> Problem {
    with_active(app, lobby_id, |a| {
        set_step(&mut a.local.steps, step, StepState::Failed);
        a.local.error = Some(p.clone());
        a.host.running = false;
        a.host.tunnel = None;
        a.host.psp = None;
        a.host.lan = None;
        a.host.extra = None;
    });
    p
}

/// Hôte Dolphin : ouvre le tunnel, lance Dolphin (l'hôte clique « Héberger »), publie le ticket.
fn start_dolphin(app: &AppHandle, api: Arc<NetApi>, lobby_id: String, name: String, prepared: Prepared, game_id: Option<i64>, state: LobbyState) -> Result<(), Problem> {
    let (Some(exe), Some(game), Some(game_id)) = (prepared.exe.clone(), prepared.game_path.clone(), game_id) else {
        return Err(Problem::new(Code::DolphinMissing));
    };
    with_active(app, &lobby_id, |a| {
        a.host.running = true;
        a.local.error = None;
        a.local.steps = vec![Step { id: StepId::Open, state: StepState::Running }, Step { id: StepId::Launch, state: StepState::Pending }];
    });
    let lan_mode = prepared.manifest.lan;
    // 1. tunnel (netplay de Dolphin) ou réseau local
    let (args, events) = if lan_mode {
        let (url, token) = api.lan(&lobby_id).map_err(|e| host_fail(app, &lobby_id, StepId::Open, as_problem(&e)))?;
        let (lan, events) = lan::open(&url, &token).map_err(|e| host_fail(app, &lobby_id, StepId::Open, lan_problem(e)))?;
        with_active(app, &lobby_id, |a| a.host.lan = Some(lan));
        (dolphin::lan_args(&dolphin::random_mac()), events)
    } else {
        let port = free_udp_port().ok_or_else(|| host_fail(app, &lobby_id, StepId::Open, Problem::new(Code::NoRoute)))?;
        let (url, token) = api.tunnel(&lobby_id).map_err(|e| host_fail(app, &lobby_id, StepId::Open, as_problem(&e)))?;
        let (tunnel, events) = tunnel::host(&url, &token, port).map_err(|e| host_fail(app, &lobby_id, StepId::Open, tunnel_problem(e)))?;
        with_active(app, &lobby_id, |a| a.host.tunnel = Some(tunnel));
        (dolphin::host_args(port, &name), events)
    };
    with_active(app, &lobby_id, |a| {
        set_step(&mut a.local.steps, StepId::Open, StepState::Done);
        set_step(&mut a.local.steps, StepId::Launch, StepState::Running);
        a.local.route = Some(Route { kind: RouteKind::Tunnel, relay_server: None, rtt_ms: None, udp: None });
    });
    // 2. Dolphin hôte
    let (end_app, end_id) = (app.clone(), lobby_id.clone());
    if run_dolphin(app, game_id, exe, args, &game, lan_mode, Box::new(move |ended| host_ended(&end_app, &end_id, ended))).is_err() {
        return Err(host_fail(app, &lobby_id, StepId::Launch, Problem::new(Code::HostLaunchFailed)));
    }
    // 3. ticket signé : ni adresse ni relais, le tunnel seulement
    let (_api_rp, me, key, device, _pins) = crate::remote_play::online::device_identity(app).map_err(|_| host_fail(app, &lobby_id, StepId::Launch, Problem::new(Code::InetboxDown)))?;
    let Some(fingerprint) = prepared.manifest.game.fingerprint.clone() else {
        return Err(host_fail(app, &lobby_id, StepId::Launch, Problem::new(Code::GameNotFound)));
    };
    let now = now_ms();
    let t = Ticket {
        v: FORMAT_VERSION,
        kind: TICKET_KIND.into(),
        lobby_id: lobby_id.clone(),
        host_account_id: me,
        host_device_id: device.clone(),
        issued_at: now,
        expires_at: now + TICKET_TTL_MS,
        engine: Engine::Dolphin,
        dolphin: prepared.manifest.dolphin.clone(),
        ppsspp: None,
        emu: None,
        lan: lan_mode,
        game: TicketGame { platform_id: state.game.platform_id.clone(), title: state.game.title.clone(), fingerprint },
        core: TicketCore { file: dolphin::CORE_FILE.into(), name: Some("Dolphin".into()), version: prepared.manifest.dolphin.clone() },
        retroarch: String::new(),
        max_players: state.max_players,
        password: String::new(),
        probe_token: String::new(),
        direct: Vec::new(),
        relay: None,
        ice: None,
    };
    let signed = ticket::seal(&t, &device, &key);
    let state = api.start(&lobby_id, &signed).map_err(|e| host_fail(app, &lobby_id, StepId::Launch, as_problem(&e)))?;
    set_state(app, state);
    with_active(app, &lobby_id, |a| set_step(&mut a.local.steps, StepId::Launch, StepState::Done));
    let (app2, id2) = (app.clone(), lobby_id.clone());
    std::thread::spawn(move || tunnel_events(app2, id2, events));
    Ok(())
}

/// Hôte Dolphin : un invité est « connecté » dès que son Dolphin et celui de l'hôte se parlent.
fn tunnel_events(app: AppHandle, lobby_id: String, events: std::sync::mpsc::Receiver<TunnelEvent>) {
    for event in events {
        let publish = with_active(&app, &lobby_id, |a| {
            match event {
                TunnelEvent::Joined { peer, account_id } => {
                    a.host.peers.insert(peer, account_id);
                    return None;
                }
                TunnelEvent::Reached { peer } => {
                    let who = a.host.peers.get(&peer).cloned()?;
                    a.host.reached.insert(who);
                }
                TunnelEvent::Left { peer } => {
                    let who = a.host.peers.remove(&peer)?;
                    a.host.reached.remove(&who);
                }
                TunnelEvent::Lost => {
                    if a.host.running {
                        a.local.error = Some(Problem::new(Code::TunnelLost));
                    }
                    return None;
                }
            }
            Some(a.host.reached.iter().cloned().collect::<Vec<_>>())
        })
        .flatten();
        let api = lock(&app).as_ref().filter(|a| a.lobby_id == lobby_id).map(|a| a.api.clone());
        match (publish, api) {
            (Some(list), Some(api)) => {
                if let Ok(state) = api.connections(&lobby_id, &list) {
                    set_state(&app, state);
                }
            }
            (_, None) => break,
            _ => {}
        }
    }
}

// ------------------------------------------------------------------------------------------------
// PPSSPP (mode ad hoc, serveur ad hoc tenu par l'hôte, tunnel d'iNetbox)

/// Relevé des réglages de PPSSPP à remettre si iBox s'arrête pendant une partie en ligne.
fn ppsspp_pending(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("ppsspp-online-restore.json"))
}

fn psp_problem(e: PspError) -> Problem {
    match e {
        PspError::PortsBusy => Problem::new(Code::PpssppPortsBusy),
        PspError::Tunnel(t) => tunnel_problem(t),
    }
}

/// Identifiant du disque (`ULUS10391`) tiré de l'empreinte d'un jeu PSP.
fn disc_id_of(prepared: &Prepared) -> Option<String> {
    prepared.manifest.game.fingerprint.as_ref()?.data.as_deref()?.split(' ').next().map(str::to_string)
}

/// Android : PPSSPP par intent, réglages écrits dans son `ppsspp.ini` (`android.rs`).
#[cfg(target_os = "android")]
#[allow(clippy::too_many_arguments)]
fn run_ppsspp(app: &AppHandle, game_id: i64, _: PathBuf, _: &Path, _: Option<String>, nick: &str, account: &str, on_end: Box<dyn FnOnce(&Ended) + Send>) -> Result<u32, String> {
    let pending = ppsspp_pending(app).ok_or_else(|| "Réglages de PPSSPP impossibles à écrire.".to_string())?;
    super::android::run_ppsspp(app, game_id, nick, account, pending, on_end)
}

/// Lance PPSSPP sur le jeu avec les réglages de la partie (`ppsspp.rs`), remis à la fin.
#[cfg(not(target_os = "android"))]
#[allow(clippy::too_many_arguments)]
fn run_ppsspp(app: &AppHandle, game_id: i64, exe: PathBuf, game: &Path, disc_id: Option<String>, nick: &str, account: &str, on_end: Box<dyn FnOnce(&Ended) + Send>) -> Result<u32, String> {
    let pending = ppsspp_pending(app).ok_or_else(|| "Réglages de PPSSPP impossibles à écrire.".to_string())?;
    let (append, restore) = ppsspp::prepare(&exe, disc_id.as_deref(), nick, account, &pending).ok_or_else(|| "Réglages de PPSSPP impossibles à écrire.".to_string())?;
    let game = game.display().to_string();
    let tweak: Box<dyn FnOnce(&mut crate::launcher::repo::LaunchPlan) -> Result<(), String> + Send> = Box::new(move |plan| {
        let fullscreen = plan.args.iter().any(|a| a == "--fullscreen");
        if plan.exe != exe.display().to_string() {
            plan.emulator_id = None;
        }
        plan.exe = exe.display().to_string();
        plan.profile_id = ppsspp::PROFILE.into();
        plan.emulator_name = "PPSSPP".into();
        let mut base = vec!["--pause-menu-exit".to_string()];
        if fullscreen {
            base.push("--fullscreen".into());
        }
        base.push(game);
        plan.args = ppsspp::full_args(append, &base);
        plan.display = format!("{} (en ligne)", plan.exe);
        Ok(())
    });
    let (restore2, pending2) = (restore.clone(), pending.clone());
    let ended: Box<dyn FnOnce(&Ended) + Send> = Box::new(move |e| {
        ppsspp::put_back(&restore2, &pending2);
        on_end(e);
    });
    let hooks = LaunchHooks { tweak: Some(tweak), started: None, ended: Some(ended), screens: None };
    let r = launch_game(app.clone(), game_id, None, hooks).map(|r| r.pid);
    if r.is_err() {
        ppsspp::put_back(&restore, &pending);
    }
    r
}

/// Hôte PPSSPP : serveur ad hoc et tunnel, PPSSPP lancé sur le jeu, ticket publié. Rien à cliquer
/// dans PPSSPP : chacun ouvre le mode multijoueur local du jeu.
fn start_ppsspp(app: &AppHandle, api: Arc<NetApi>, lobby_id: String, name: String, prepared: Prepared, game_id: Option<i64>, state: LobbyState) -> Result<(), Problem> {
    let (Some(exe), Some(game), Some(game_id)) = (prepared.exe.clone(), prepared.game_path.clone(), game_id) else {
        return Err(Problem::new(Code::PpssppMissing));
    };
    with_active(app, &lobby_id, |a| {
        a.host.running = true;
        a.local.error = None;
        a.local.steps = vec![Step { id: StepId::Open, state: StepState::Running }, Step { id: StepId::Launch, state: StepState::Pending }];
    });
    // 1. serveur ad hoc et tunnel ; tchat de PPSSPP seulement entre amis (personne ne le filtre)
    let (url, token) = api.tunnel(&lobby_id).map_err(|e| host_fail(app, &lobby_id, StepId::Open, as_problem(&e)))?;
    let chat = state.visibility == Visibility::Friends;
    let (psp, events) = psp_tunnel::host(&url, &token, psp_tunnel::PPSSPP_PORTS, chat).map_err(|e| host_fail(app, &lobby_id, StepId::Open, psp_problem(e)))?;
    with_active(app, &lobby_id, |a| {
        set_step(&mut a.local.steps, StepId::Open, StepState::Done);
        set_step(&mut a.local.steps, StepId::Launch, StepState::Running);
        a.local.route = Some(Route { kind: RouteKind::Tunnel, relay_server: None, rtt_ms: None, udp: None });
        a.host.psp = Some(psp);
    });
    let (_api_rp, me, key, device, _pins) = crate::remote_play::online::device_identity(app).map_err(|_| host_fail(app, &lobby_id, StepId::Launch, Problem::new(Code::InetboxDown)))?;
    let Some(fingerprint) = prepared.manifest.game.fingerprint.clone() else {
        return Err(host_fail(app, &lobby_id, StepId::Launch, Problem::new(Code::GameNotFound)));
    };
    // 2. PPSSPP hôte
    let (end_app, end_id) = (app.clone(), lobby_id.clone());
    if run_ppsspp(app, game_id, exe, &game, disc_id_of(&prepared), &name, &me, Box::new(move |ended| host_ended(&end_app, &end_id, ended))).is_err() {
        return Err(host_fail(app, &lobby_id, StepId::Launch, Problem::new(Code::HostLaunchFailed)));
    }
    // 3. ticket signé : ni adresse ni relais, le tunnel seulement
    let now = now_ms();
    let t = Ticket {
        v: FORMAT_VERSION,
        kind: TICKET_KIND.into(),
        lobby_id: lobby_id.clone(),
        host_account_id: me,
        host_device_id: device.clone(),
        issued_at: now,
        expires_at: now + TICKET_TTL_MS,
        engine: Engine::Ppsspp,
        dolphin: None,
        ice: None,
        ppsspp: prepared.manifest.ppsspp.clone(),
        emu: None,
        lan: false,
        game: TicketGame { platform_id: state.game.platform_id.clone(), title: state.game.title.clone(), fingerprint },
        core: TicketCore { file: ppsspp::CORE_FILE.into(), name: Some("PPSSPP".into()), version: prepared.manifest.ppsspp.clone() },
        retroarch: String::new(),
        max_players: state.max_players,
        password: String::new(),
        probe_token: String::new(),
        direct: Vec::new(),
        relay: None,
    };
    let signed = ticket::seal(&t, &device, &key);
    let state = api.start(&lobby_id, &signed).map_err(|e| host_fail(app, &lobby_id, StepId::Launch, as_problem(&e)))?;
    set_state(app, state);
    with_active(app, &lobby_id, |a| set_step(&mut a.local.steps, StepId::Launch, StepState::Done));
    let (app2, id2) = (app.clone(), lobby_id.clone());
    std::thread::spawn(move || tunnel_events(app2, id2, events));
    Ok(())
}

/// Invité PPSSPP : ports locaux reliés au tunnel, PPSSPP lancé ; « connecté » quand sa PSP se
/// présente au serveur ad hoc de l'hôte (le joueur a ouvert le mode multijoueur du jeu).
#[allow(clippy::too_many_arguments)]
fn guest_launch_ppsspp(app: &AppHandle, lobby_id: &str, api: &NetApi, ticket: Ticket, prepared: Option<Prepared>, game_id: Option<i64>, name: &str, me: &str) {
    publish_me(app, lobby_id, Phase::Probing, None);
    let (url, token) = match api.tunnel(lobby_id) {
        Ok(t) => t,
        Err(e) => return guest_fail(app, lobby_id, StepId::Probe, as_problem(&e)),
    };
    let (psp, events) = match psp_tunnel::guest(&url, &token, psp_tunnel::PPSSPP_PORTS) {
        Ok(t) => t,
        Err(e) => return guest_fail(app, lobby_id, StepId::Probe, psp_problem(e)),
    };
    with_active(app, lobby_id, |a| {
        set_step(&mut a.local.steps, StepId::Probe, StepState::Done);
        set_step(&mut a.local.steps, StepId::Launch, StepState::Running);
        a.local.route = Some(Route { kind: RouteKind::Tunnel, relay_server: None, rtt_ms: None, udp: None });
        a.guest.ticket = Some(ticket);
        a.guest.psp = Some(psp);
    });
    let Some(prepared) = prepared else { return guest_fail(app, lobby_id, StepId::Launch, Problem::new(Code::GameNotFound)) };
    let (Some(exe), Some(game), Some(game_id)) = (prepared.exe.clone(), prepared.game_path.clone(), game_id) else {
        let code = prepared.manifest.problems.iter().find(|p| p.code.is_blocking()).map(|p| p.code).unwrap_or(Code::PpssppMissing);
        return guest_fail(app, lobby_id, StepId::Launch, Problem::new(code));
    };
    let (end_app, end_id) = (app.clone(), lobby_id.to_string());
    let started = Instant::now();
    if run_ppsspp(app, game_id, exe, &game, disc_id_of(&prepared), name, me, Box::new(move |ended| guest_ended(&end_app, &end_id, ended))).is_err() {
        return guest_fail(app, lobby_id, StepId::Launch, Problem::new(Code::GuestLaunchFailed));
    }
    with_active(app, lobby_id, |a| {
        set_step(&mut a.local.steps, StepId::Launch, StepState::Done);
        set_step(&mut a.local.steps, StepId::Connect, StepState::Running);
    });
    publish_me(app, lobby_id, Phase::Launched, None);
    {
        let (app, lobby_id) = (app.clone(), lobby_id.to_string());
        std::thread::spawn(move || {
            if let Ok(TunnelEvent::Lost) = events.recv() {
                let launched = with_active(&app, &lobby_id, |a| a.guest.launched).unwrap_or(false);
                if launched {
                    with_active(&app, &lobby_id, |a| a.local.error = Some(Problem::new(Code::TunnelLost)));
                }
            }
        });
    }
    loop {
        std::thread::sleep(Duration::from_millis(500));
        let still = lock(app).as_ref().filter(|a| a.lobby_id == lobby_id).map(|a| (a.guest.launched, a.state.members.iter().any(|m| m.account_id == me && m.connected)));
        let Some((launched, connected)) = still else { return };
        if !launched {
            return;
        }
        if connected {
            with_active(app, lobby_id, |a| set_step(&mut a.local.steps, StepId::Connect, StepState::Done));
            publish_me(app, lobby_id, Phase::Playing, None);
            return;
        }
        // démarrage du jeu puis menu multijoueur : même délai large que Dolphin
        if started.elapsed() > DOLPHIN_CONNECT_TIMEOUT {
            return guest_fail(app, lobby_id, StepId::Connect, Problem::new(Code::ConnectTimeout));
        }
    }
}

/// Invité Dolphin : ouvre le tunnel, lance Dolphin vers son entrée locale, attend que l'hôte le voie.
#[allow(clippy::too_many_arguments)]
fn guest_launch_dolphin(app: &AppHandle, lobby_id: &str, api: &NetApi, ticket: Ticket, prepared: Option<Prepared>, game_id: Option<i64>, name: &str, me: &str) {
    publish_me(app, lobby_id, Phase::Probing, None);
    let lan_mode = ticket.lan;
    let (url, token) = match if lan_mode { api.lan(lobby_id) } else { api.tunnel(lobby_id) } {
        Ok(t) => t,
        Err(e) => return guest_fail(app, lobby_id, StepId::Probe, as_problem(&e)),
    };
    let (args, events) = if lan_mode {
        let (lan, events) = match lan::open(&url, &token) {
            Ok(t) => t,
            Err(e) => return guest_fail(app, lobby_id, StepId::Probe, lan_problem(e)),
        };
        with_active(app, lobby_id, |a| a.guest.lan = Some(lan));
        (dolphin::lan_args(&dolphin::random_mac()), events)
    } else {
        let (tunnel, events) = match tunnel::guest(&url, &token) {
            Ok(t) => t,
            Err(e) => return guest_fail(app, lobby_id, StepId::Probe, tunnel_problem(e)),
        };
        let port = tunnel.port;
        with_active(app, lobby_id, |a| a.guest.tunnel = Some(tunnel));
        (dolphin::guest_args(port, name), events)
    };
    with_active(app, lobby_id, |a| {
        set_step(&mut a.local.steps, StepId::Probe, StepState::Done);
        set_step(&mut a.local.steps, StepId::Launch, StepState::Running);
        a.local.route = Some(Route { kind: RouteKind::Tunnel, relay_server: None, rtt_ms: None, udp: None });
        a.guest.ticket = Some(ticket);
    });
    let Some(prepared) = prepared else { return guest_fail(app, lobby_id, StepId::Launch, Problem::new(Code::GameNotFound)) };
    let (Some(exe), Some(game), Some(game_id)) = (prepared.exe.clone(), prepared.game_path.clone(), game_id) else {
        let code = prepared.manifest.problems.iter().find(|p| p.code.is_blocking()).map(|p| p.code).unwrap_or(Code::DolphinMissing);
        return guest_fail(app, lobby_id, StepId::Launch, Problem::new(code));
    };
    let (end_app, end_id) = (app.clone(), lobby_id.to_string());
    let started = Instant::now();
    if run_dolphin(app, game_id, exe, args, &game, lan_mode, Box::new(move |ended| guest_ended(&end_app, &end_id, ended))).is_err() {
        return guest_fail(app, lobby_id, StepId::Launch, Problem::new(Code::GuestLaunchFailed));
    }
    with_active(app, lobby_id, |a| {
        set_step(&mut a.local.steps, StepId::Launch, StepState::Done);
        set_step(&mut a.local.steps, StepId::Connect, StepState::Running);
    });
    publish_me(app, lobby_id, Phase::Launched, None);
    // tunnel coupé pendant la partie : Dolphin perd l'hôte. Réseau local : le premier échange avec
    // un autre membre suffit à dire que l'on est dans la partie.
    let reached = Arc::new(AtomicBool::new(false));
    {
        let (app, lobby_id, reached) = (app.clone(), lobby_id.to_string(), reached.clone());
        std::thread::spawn(move || {
            for event in events {
                match event {
                    TunnelEvent::Reached { .. } => reached.store(true, Ordering::SeqCst),
                    TunnelEvent::Lost => {
                        let launched = with_active(&app, &lobby_id, |a| a.guest.launched).unwrap_or(false);
                        if launched {
                            with_active(&app, &lobby_id, |a| a.local.error = Some(Problem::new(Code::TunnelLost)));
                        }
                        return;
                    }
                    _ => {}
                }
            }
        });
    }
    loop {
        std::thread::sleep(Duration::from_millis(500));
        let still = lock(app).as_ref().filter(|a| a.lobby_id == lobby_id).map(|a| (a.guest.launched, a.state.members.iter().any(|m| m.account_id == me && m.connected)));
        let Some((launched, connected)) = still else { return };
        if !launched {
            return;
        }
        if connected || reached.load(Ordering::SeqCst) {
            with_active(app, lobby_id, |a| set_step(&mut a.local.steps, StepId::Connect, StepState::Done));
            publish_me(app, lobby_id, Phase::Playing, None);
            return;
        }
        // réseau local : les joueurs choisissent le mode LAN dans le jeu quand ils veulent, sans délai
        if !lan_mode && started.elapsed() > DOLPHIN_CONNECT_TIMEOUT {
            return guest_fail(app, lobby_id, StepId::Connect, Problem::new(Code::ConnectTimeout));
        }
    }
}

// ------------------------------------------------------------------------------------------------
// Invitations

pub fn invites(app: &AppHandle) -> Vec<Invite> {
    netplay(app).invites.lock().map(|i| i.clone()).unwrap_or_default()
}

pub fn decline(app: &AppHandle, invite_id: &str) -> Result<(), String> {
    let (api, _) = NetApi::connected().map_err(|e| e.message)?;
    api.decline(invite_id).map_err(|e| e.message)?;
    if let Ok(mut list) = netplay(app).invites.lock() {
        list.retain(|i| i.id != invite_id);
    }
    Ok(())
}

// ------------------------------------------------------------------------------------------------
// Demander à rejoindre (docs/ONLINE-MULTIPLAYER.md)

/// Salons des amis visibles, pour « Demander à rejoindre » ; erreur en texte.
pub fn friend_lobbies() -> Result<Vec<FriendLobby>, String> {
    let (api, _) = NetApi::connected().map_err(|e| e.message)?;
    api.friend_lobbies().map_err(|e| e.message)
}

pub fn join_requests(app: &AppHandle) -> JoinRequests {
    netplay(app).requests.lock().map(|r| r.clone()).unwrap_or_default()
}

fn store_requests(app: &AppHandle, list: JoinRequests) {
    if let Ok(mut current) = netplay(app).requests.lock() {
        *current = list.clone();
    }
    let _ = app.emit("netplay://requests", &list);
}

/// Invité : demande à entrer dans le salon d'un ami ; la relève suit la réponse.
pub fn ask_join(app: &AppHandle, lobby_id: &str) -> Result<(), String> {
    let (api, _) = NetApi::connected().map_err(|e| e.message)?;
    api.ask_join(lobby_id).map_err(|e| e.message)?;
    if let Ok(list) = api.join_requests() {
        store_requests(app, list);
    }
    Ok(())
}

/// Hôte : accepte (une invitation part chez le demandeur) ou refuse ; demandeur : retire sa demande.
pub fn answer_request(app: &AppHandle, request_id: &str, accept: bool) -> Result<(), String> {
    let (api, _) = NetApi::connected().map_err(|e| e.message)?;
    let done = if accept { api.accept_request(request_id).map(|_| ()) } else { api.drop_request(request_id) };
    // déjà répondue ou disparue : retirée de la liste quand même
    let mut list = join_requests(app);
    list.incoming.retain(|q| q.id != request_id);
    list.outgoing.retain(|q| q.id != request_id);
    store_requests(app, list);
    done.map_err(|e| e.message)
}

/// La relève des demandes n'a lieu que si elle sert : salon dont on est l'hôte, ou demande en attente.
fn requests_wanted(app: &AppHandle) -> bool {
    let hosting = lock(app).as_ref().is_some_and(|a| a.state.host_id == a.me && a.state.state != LobbyStateKind::Closed);
    hosting || join_requests(app).outgoing.iter().any(|q| q.status == RequestStatus::Pending)
}

/// Nouvelles demandes reçues (à notifier) ; invitations nées d'une demande acceptée (sans notification :
/// le demandeur entre tout seul).
pub fn sort_requests(list: &JoinRequests, notified: &mut HashSet<String>) -> (Vec<JoinRequest>, Vec<String>) {
    let fresh = list.incoming.iter().filter(|q| q.status == RequestStatus::Pending && notified.insert(q.id.clone())).cloned().collect();
    let quiet = list.outgoing.iter().filter(|q| q.status == RequestStatus::Accepted).filter_map(|q| q.invite_id.clone()).collect();
    (fresh, quiet)
}

fn poll_requests(app: &AppHandle, api: &NetApi) {
    if !requests_wanted(app) {
        return;
    }
    let Ok(list) = api.join_requests() else { return };
    let state = netplay(app);
    let (fresh, quiet) = {
        let Ok(mut notified) = state.notified.lock() else { return };
        if notified.len() > 500 {
            notified.clear();
        }
        sort_requests(&list, &mut notified)
    };
    if let Ok(mut seen) = state.seen.lock() {
        seen.extend(quiet);
    }
    store_requests(app, list);
    for q in fresh {
        crate::toast::push(app, json!({
            "kind": "invite",
            "netplay": true,
            "joinRequest": true,
            "requestId": q.id,
            "friendId": q.from_id,
            "name": q.from_name,
            "gameTitle": q.game.title,
            "platformId": q.game.platform_id,
        }));
    }
}

/// Relève les invitations toutes les 10 s quand un compte est connecté ; notifie les nouvelles. Relève
/// aussi les demandes à rejoindre quand elles servent (avant les invitations : celle d'une demande
/// acceptée ne se notifie pas).
pub fn start_background(app: AppHandle) {
    if !super::AVAILABLE {
        return;
    }
    // partie PPSSPP interrompue (iBox fermé pendant la partie) : réglages de PPSSPP remis
    if let Some(pending) = ppsspp_pending(&app) {
        ppsspp::recover(&pending);
    }
    // partie sur serveurs recréés interrompue : idem (`servers.rs`)
    if let Ok(data) = app.path().app_data_dir() {
        super::servers::recover(&data);
    }
    std::thread::spawn(move || loop {
        std::thread::sleep(INVITES_EVERY);
        let Ok((api, _)) = NetApi::connected() else { continue };
        poll_requests(&app, &api);
        let Ok(list) = api.invites() else { continue };
        let state = netplay(&app);
        let fresh: Vec<Invite> = {
            let Ok(mut seen) = state.seen.lock() else { continue };
            if seen.len() > 500 {
                seen.clear();
            }
            list.iter().filter(|i| seen.insert(i.id.clone())).cloned().collect()
        };
        if let Ok(mut current) = state.invites.lock() {
            *current = list;
        }
        for i in fresh {
            crate::toast::push(&app, json!({
                "kind": "invite",
                "netplay": true,
                "inviteId": i.id,
                "friendId": i.from_id,
                "name": i.from_name,
                "gameTitle": i.game.title,
            }));
            let _ = app.emit("netplay://invite", &i);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lobby() -> LobbyState {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/online-multiplayer/fixtures/lobby-state.json");
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }
    const TOM: &str = "3f2e1d0c-9b8a-4766-a554-433221100fed";

    #[test]
    fn demandes_notifiees_une_fois_invitation_acceptee_silencieuse() {
        let q = |id: &str, status: RequestStatus, invite: Option<&str>| JoinRequest {
            id: id.into(), lobby_id: "l".into(), from_id: "f".into(), from_name: "Tom".into(), host_id: "h".into(), host_name: "Léa".into(),
            game: GameRef { platform_id: "snes".into(), title: "Super Bomberman".into() }, status, invite_id: invite.map(Into::into), created_at: 0, expires_at: 1,
        };
        let list = JoinRequests {
            incoming: vec![q("a", RequestStatus::Pending, None), q("b", RequestStatus::Pending, None)],
            outgoing: vec![q("c", RequestStatus::Accepted, Some("i1")), q("d", RequestStatus::Refused, None), q("e", RequestStatus::Pending, None)],
        };
        let mut notified = HashSet::new();
        let (fresh, quiet) = sort_requests(&list, &mut notified);
        assert_eq!(fresh.iter().map(|q| q.id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        assert_eq!(quiet, ["i1"]);
        // relève suivante : rien de neuf à notifier
        assert!(sort_requests(&list, &mut notified).0.is_empty());
    }

    #[test]
    fn invite_lance_quand_le_ticket_arrive() {
        let mut s = lobby();
        assert_eq!(decide_guest(&s, TOM, false, false), GuestStep::Launch);
        assert_eq!(decide_guest(&s, TOM, true, false), GuestStep::Wait, "déjà lancé");
        assert_eq!(decide_guest(&s, TOM, false, true), GuestStep::Wait, "échec affiché : on attend « Revenir »");
        s.members[1].manifest.as_mut().unwrap().status = Status::Blocked;
        assert_eq!(decide_guest(&s, TOM, false, false), GuestStep::Wait, "incompatible : jamais lancé");
        s.members[1].manifest = None;
        assert_eq!(decide_guest(&s, TOM, false, false), GuestStep::Wait);
        let mut w = lobby();
        w.state = LobbyStateKind::Waiting;
        w.ticket = None;
        assert_eq!(decide_guest(&w, TOM, true, false), GuestStep::HostStopped);
        assert_eq!(decide_guest(&w, TOM, false, false), GuestStep::Wait);
    }

    #[test]
    fn connexions_attribuees() {
        let ip: IpAddr = "88.1.2.3".parse().unwrap();
        let mut probes = HashMap::new();
        probes.insert(ip, "b".to_string());
        let waiting = vec!["a".to_string(), "b".to_string()];
        let none = HashSet::new();
        assert_eq!(attribute(&probes, Some(ip), &waiting, &none).as_deref(), Some("b"), "adresse qui a sondé");
        assert_eq!(attribute(&probes, None, &waiting, &none).as_deref(), Some("a"), "relais : plus ancien lancé");
        let a: HashSet<String> = ["a".to_string()].into();
        assert_eq!(attribute(&probes, None, &waiting, &a).as_deref(), Some("b"));
        let all: HashSet<String> = ["a".to_string(), "b".to_string()].into();
        assert_eq!(attribute(&probes, Some(ip), &waiting, &all), None);
    }

    #[test]
    fn cible_directe_sinon_relais_sinon_rien() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/online-multiplayer/fixtures/ticket-body.json");
        let mut t: Ticket = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let hit = gate::ProbeHit { addr: "192.168.1.20:51734".into(), kind: RouteKind::Lan, rtt_ms: 3 };
        let (target, route) = choose_target(&t, Some(&hit)).unwrap();
        assert_eq!(target, Target::Direct { host: "192.168.1.20".into(), port: 51734 });
        assert_eq!(route.rtt_ms, Some(3));
        let (target, route) = choose_target(&t, None).unwrap();
        assert!(matches!(target, Target::Relay(_)));
        assert_eq!(route.relay_server.as_deref(), Some("madrid"));
        t.relay = None;
        assert!(choose_target(&t, None).is_none(), "sans relais : HOST_UNREACHABLE");
    }

    #[test]
    fn fin_rapide_echec() {
        let e = |seconds, exit_code| Ended { game_id: 1, title: String::new(), seconds, exit_code, error: None, detached: false };
        assert!(quick_failure(&e(3, Some(1))));
        assert!(!quick_failure(&e(3, Some(0))));
        assert!(!quick_failure(&e(600, Some(1))));
    }
}
