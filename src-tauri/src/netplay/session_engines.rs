//! Transport et lancement des autres moteurs (`docs/online-multiplayer/EMULATEURS.md`), module enfant
//! de `session.rs` (il en partage l'état et les aides).
//!
//! | Moteur | Transport | Geste dans l'émulateur |
//! |---|---|---|
//! | Flycast | tunnel UDP, premier invité sur un port connu d'avance (GGPO) | aucun |
//! | xemu | commutateur `/lan`, trames brutes | aucun (mode System Link du jeu) |
//! | Azahar, Eden | salle tenue chez l'hôte (`--room`), tunnel UDP | « Connexion directe » |
//! | melonDS | tunnel UDP, port 7064 | « Héberger » / « Connexion directe » |
//!
//! Quand iNetbox donne un relais iRelay au salon (`relay_api`), il remplace le tunnel et le `/lan` : ponts de
//! `relay_bridge`, sauf l'hôte Flycast et l'invité melonDS ([`Pair`], port local fixé). Sinon, comme avant.

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use tauri::AppHandle;

use super::*;
use crate::netplay::engines as eng;
use crate::netplay::relay_api;
use crate::netplay::relay_bridge;
use crate::netplay::relay_link::{RelayEvent, RelayLink, Transport};
use crate::netplay::relay_proto::HOST;
use std::net::SocketAddr;
use std::sync::atomic::AtomicU8;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::Mutex;

/// Ce qui tient une partie d'un autre moteur ; tout s'arrête quand on le lâche.
#[derive(Default)]
pub struct Extra {
    tunnel: Option<Tunnel>,
    lan: Option<Lan>,
    /// Relais iRelay (`docs/online-multiplayer/RELAIS.md`), à la place du tunnel ou du `/lan` d'iNetbox.
    relay: Option<Arc<RelayHold>>,
    room: Option<Child>,
    /// Réglages écrits pour la partie (xemu), effacés à la fin.
    config: Option<PathBuf>,
}

impl Drop for Extra {
    fn drop(&mut self) {
        if let Some(mut c) = self.room.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
        if let Some(p) = self.config.take() {
            let _ = std::fs::remove_file(p);
        }
    }
}

/// Arguments de l'émulateur : rebâtis (plein écran gardé) ou ceux de « Jouer ».
enum Args {
    Rebuild(Box<dyn FnOnce(bool) -> Vec<String> + Send>),
    Keep,
}

fn fullscreen_in(engine: Engine, args: &[String]) -> bool {
    match engine {
        Engine::Flycast => args.iter().any(|a| a.contains("window:fullscreen=yes")),
        Engine::Xemu => args.iter().any(|a| a == "-full-screen"),
        _ => args.iter().any(|a| a == "-f" || a == "--fullscreen"),
    }
}

/// Android : l'émulateur s'ouvre par son intent habituel, sans arguments (`netplay::android`).
/// Azahar et Eden (« Connexion directe ») passent tels quels ; Flycast par `emu.cfg`.
#[cfg(target_os = "android")]
fn run(app: &AppHandle, game_id: i64, _: PathBuf, spec: &'static eng::Spec, args: Args, on_end: Box<dyn FnOnce(&Ended) + Send>) -> Result<u32, String> {
    match args {
        Args::Keep => crate::netplay::android::run_engine(app, game_id, on_end),
        // Flycast : ses arguments `-config` deviennent des lignes d'`emu.cfg`
        Args::Rebuild(f) if spec.engine == Engine::Flycast => {
            let pending = ppsspp_pending(app).ok_or_else(|| "Le jeu en ligne n'est pas encore disponible sur Android.".to_string())?;
            crate::netplay::android::run_flycast(app, game_id, &f(false), pending, on_end)
        }
        Args::Rebuild(_) => Err("Le jeu en ligne n'est pas encore disponible sur Android.".into()),
    }
}

/// Lance l'émulateur du moteur sur le jeu `game_id`, arguments ajustés pour la partie.
#[cfg(not(target_os = "android"))]
fn run(app: &AppHandle, game_id: i64, exe: PathBuf, spec: &'static eng::Spec, args: Args, on_end: Box<dyn FnOnce(&Ended) + Send>) -> Result<u32, String> {
    let tweak: Box<dyn FnOnce(&mut crate::launcher::repo::LaunchPlan) -> Result<(), String> + Send> = Box::new(move |plan| {
        let fullscreen = fullscreen_in(spec.engine, &plan.args);
        if plan.exe != exe.display().to_string() {
            plan.emulator_id = None;
        }
        plan.exe = exe.display().to_string();
        plan.profile_id = spec.profile.into();
        plan.emulator_name = spec.name.into();
        if let Args::Rebuild(f) = args {
            plan.args = f(fullscreen);
        }
        plan.display = format!("{} (en ligne)", plan.exe);
        Ok(())
    });
    let hooks = LaunchHooks { tweak: Some(tweak), started: None, ended: Some(on_end), screens: None };
    launch_game(app.clone(), game_id, None, hooks).map(|r| r.pid)
}

/// Salle d'Azahar ou d'Eden chez l'hôte : le programme tourne tant que son entrée reste ouverte.
fn start_room(engine: Engine, exe: &Path, port: u16, members: u8, game: &str) -> Option<Child> {
    let (program, args) = eng::room_command(engine, exe, port, members, game);
    let mut cmd = Command::new(program);
    cmd.args(args).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).current_dir(std::env::temp_dir());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().ok()?;
    // un programme sans salle (option inconnue) s'arrête aussitôt
    std::thread::sleep(Duration::from_millis(600));
    match child.try_wait() {
        Ok(None) => Some(child),
        _ => None,
    }
}

/// Préremplit « Connexion directe » d'Azahar ou d'Eden (adresse 127.0.0.1, `port`, pseudo).
fn prefill(spec: &eng::Spec, exe: &Path, port: u16, nick: &str) {
    let Some(path) = eng::qt_config(spec.profile, exe) else { return };
    let Ok(bytes) = std::fs::read(&path) else { return };
    if let Some(out) = eng::prefill_direct_connect(&bytes, port, nick) {
        let _ = std::fs::write(&path, out);
    }
}

/// xemu : réglages du joueur + réseau du salon, écrits à part (le `xemu.toml` du joueur ne change pas).
fn xemu_config(exe: &Path, lobby_id: &str, xemu_port: u16, ibox_port: u16) -> Option<PathBuf> {
    let user = eng::xemu_config(exe).and_then(|p| std::fs::read_to_string(p).ok()).unwrap_or_default();
    let short: String = lobby_id.chars().filter(|c| c.is_ascii_alphanumeric()).take(12).collect();
    let path = std::env::temp_dir().join(format!("ibox-xemu-{short}.toml"));
    std::fs::write(&path, eng::xemu_toml(&user, xemu_port, ibox_port)).ok()?;
    Some(path)
}

// ------------------------------------------------------------------------------------------------
// Relais iRelay : pris quand iNetbox en donne un, sinon le tunnel ou le `/lan` d'iNetbox comme avant

/// Connexion au relais tenue pendant la partie : un pont de `relay_bridge`, ou une [`Pair`].
enum RelayHold {
    Bridge(relay_bridge::Bridge),
    Pair(Pair),
}

impl RelayHold {
    fn link(&self) -> &RelayLink {
        match self {
            RelayHold::Bridge(b) => b.link(),
            RelayHold::Pair(p) => &p.link,
        }
    }
}

/// Pont UDP à un seul partenaire sur un port local fixé, ce que `relay_bridge` ne fait pas : le GGPO de Flycast
/// n'accepte son invité que depuis l'adresse donnée au lancement, melonDS invité ne se connecte qu'au port 7064.
struct Pair {
    stop: Arc<AtomicBool>,
    link: Arc<RelayLink>,
}

impl Drop for Pair {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        self.link.close();
    }
}

/// Personne de connu encore (`Pair` hôte : le premier invité qui parle).
const NOBODY: u8 = 255;

/// `emulator` : hôte, port où son émulateur écoute ; `None` : invité, l'émulateur se connecte à `127.0.0.1:bind`.
fn pair(link: RelayLink, events: Receiver<RelayEvent>, bind: u16, emulator: Option<u16>) -> std::io::Result<Pair> {
    let sock = std::net::UdpSocket::bind(("127.0.0.1", bind))?;
    sock.set_read_timeout(Some(Duration::from_millis(200)))?;
    let link = Arc::new(link);
    let stop = Arc::new(AtomicBool::new(false));
    let remote = Arc::new(AtomicU8::new(if emulator.is_some() { NOBODY } else { HOST }));
    let target: Arc<Mutex<Option<SocketAddr>>> = Arc::new(Mutex::new(emulator.map(|p| SocketAddr::from(([127, 0, 0, 1], p)))));
    let reader = sock.try_clone()?;
    let (l, s, r, t) = (link.clone(), stop.clone(), remote.clone(), target.clone());
    std::thread::spawn(move || crate::netplay::tunnel::read_udp(&reader, &s, |data, from| {
        if !from.ip().is_loopback() {
            return;
        }
        if emulator.is_none() {
            *t.lock().unwrap_or_else(|e| e.into_inner()) = Some(from);
        }
        let to = r.load(Ordering::SeqCst);
        if to != NOBODY {
            let _ = l.send(to, data);
        }
    }));
    let s = stop.clone();
    std::thread::spawn(move || {
        while !s.load(Ordering::SeqCst) {
            match events.recv_timeout(Duration::from_millis(200)) {
                Ok(RelayEvent::Data { from, bytes }) => {
                    if from != HOST {
                        let _ = remote.compare_exchange(NOBODY, from, Ordering::SeqCst, Ordering::SeqCst);
                    }
                    if from == remote.load(Ordering::SeqCst) {
                        let to = *target.lock().unwrap_or_else(|e| e.into_inner());
                        if let Some(to) = to {
                            let _ = sock.send_to(&bytes, to);
                        }
                    }
                }
                Ok(RelayEvent::Lost(_)) | Err(RecvTimeoutError::Disconnected) => break,
                _ => {}
            }
        }
        s.store(true, Ordering::SeqCst);
    });
    Ok(Pair { stop, link })
}

/// Ticket et connexion au relais du salon ; `None` : pas de relais (RELAY_OFF, iNetbox plus ancien) ou
/// relais injoignable, on garde le tunnel d'iNetbox.
fn relay_link(lobby_id: &str) -> Option<(RelayLink, Receiver<RelayEvent>)> {
    let ticket = relay_api::ticket_connected(lobby_id).ok()?;
    RelayLink::connect(&ticket, Transport::Auto).ok()
}

/// Recopie les évènements du relais pour le pont et en tire ceux de la partie : perte du relais ; invité,
/// premières données de l'hôte (son émulateur répond).
fn tap(events: Receiver<RelayEvent>, guest: bool) -> (Receiver<RelayEvent>, Receiver<TunnelEvent>) {
    let (out, out_rx) = mpsc::channel();
    let (status, status_rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut reached = false;
        for e in events {
            match &e {
                RelayEvent::Data { from: HOST, .. } if guest && !reached => {
                    reached = true;
                    let _ = status.send(TunnelEvent::Reached { peer: HOST });
                }
                RelayEvent::Lost(_) => {
                    let _ = status.send(TunnelEvent::Lost);
                }
                _ => {}
            }
            if out.send(e).is_err() {
                return;
            }
        }
    });
    (out_rx, status_rx)
}

/// Redemande le ticket toutes les `refreshIn` secondes tant que la partie tient le relais.
fn keep_fresh(hold: &Arc<RelayHold>, lobby_id: &str) {
    let (weak, lobby_id) = (Arc::downgrade(hold), lobby_id.to_string());
    std::thread::spawn(move || {
        let mut every = 45;
        loop {
            std::thread::sleep(Duration::from_secs(every));
            if weak.strong_count() == 0 {
                return;
            }
            // échec passager : nouvel essai bientôt (le ticket vaut 120 s)
            every = 10;
            if let Ok(t) = relay_api::ticket_connected(&lobby_id) {
                let Some(hold) = weak.upgrade() else { return };
                hold.link().refresh(&t.ticket);
                every = t.refresh_in.clamp(10, 60);
            }
        }
    });
}

/// Garde le relais dans la partie et en suit le ticket.
fn hold_relay(extra: &mut Extra, hold: RelayHold, lobby_id: &str) {
    let hold = Arc::new(hold);
    keep_fresh(&hold, lobby_id);
    extra.relay = Some(hold);
}

/// Hôte : relie les invités à l'émulateur (ou à la salle) qui écoute sur `127.0.0.1:port`.
fn host_bridge(api: &NetApi, lobby_id: &str, relay: Option<(RelayLink, Receiver<RelayEvent>)>, port: u16, extra: &mut Extra) -> Result<Receiver<TunnelEvent>, Problem> {
    if let Some((link, ev)) = relay {
        let (ev, status) = tap(ev, false);
        let (b, _) = relay_bridge::host(link, ev, port).map_err(|_| Problem::new(Code::NoRoute))?;
        hold_relay(extra, RelayHold::Bridge(b), lobby_id);
        return Ok(status);
    }
    let (url, token) = api.tunnel(lobby_id).map_err(|e| as_problem(&e))?;
    let (t, events) = tunnel::host(&url, &token, port).map_err(tunnel_problem)?;
    extra.tunnel = Some(t);
    Ok(events)
}

// ------------------------------------------------------------------------------------------------
// Hôte

/// Hôte : ouvre le transport du moteur, lance l'émulateur, publie le ticket (ni adresse ni relais).
pub(super) fn start(app: &AppHandle, api: Arc<NetApi>, lobby_id: String, name: String, prepared: Prepared, game_id: Option<i64>, state: LobbyState) -> Result<(), Problem> {
    let spec = eng::spec(prepared.manifest.engine).ok_or_else(|| Problem::new(Code::NetplayUnsupported))?;
    let missing = || Problem { code: Code::EmuMissing, expected: Some(spec.name.into()), actual: None };
    let (Some(exe), Some(game), Some(game_id)) = (prepared.exe.clone(), prepared.game_path.clone(), game_id) else {
        return Err(missing());
    };
    with_active(app, &lobby_id, |a| {
        a.host.running = true;
        a.local.error = None;
        a.local.join_port = None;
        a.local.steps = vec![Step { id: StepId::Open, state: StepState::Running }, Step { id: StepId::Launch, state: StepState::Pending }];
    });
    let open_fail = |p: Problem| host_fail(app, &lobby_id, StepId::Open, p);
    let mut extra = Extra::default();
    let relay = relay_link(&lobby_id);
    let (args, events) = match spec.engine {
        Engine::Flycast => {
            let peer = tunnel::free_port(0).ok_or_else(|| open_fail(Problem::new(Code::NoRoute)))?;
            let events = match relay {
                Some((link, ev)) => {
                    let (ev, status) = tap(ev, false);
                    let p = pair(link, ev, peer, Some(eng::FLYCAST_GGPO_PORT)).map_err(|_| open_fail(Problem::new(Code::NoRoute)))?;
                    hold_relay(&mut extra, RelayHold::Pair(p), &lobby_id);
                    status
                }
                None => {
                    let (url, token) = api.tunnel(&lobby_id).map_err(|e| open_fail(as_problem(&e)))?;
                    let (t, events) = tunnel::host_on(&url, &token, eng::FLYCAST_GGPO_PORT, Some(peer)).map_err(|e| open_fail(tunnel_problem(e)))?;
                    extra.tunnel = Some(t);
                    events
                }
            };
            let g = game.clone();
            (Args::Rebuild(Box::new(move |fs| eng::flycast_args(fs, true, peer, &g))), events)
        }
        Engine::Xemu => {
            let (events, ibox_port, xemu_port) = match relay {
                Some((link, ev)) => {
                    let xemu_port = tunnel::free_port(0).ok_or_else(|| open_fail(Problem::new(Code::NoRoute)))?;
                    let (ev, status) = tap(ev, false);
                    let (b, listen, _) = relay_bridge::switch(link, ev, xemu_port).map_err(|_| open_fail(Problem::new(Code::NoRoute)))?;
                    hold_relay(&mut extra, RelayHold::Bridge(b), &lobby_id);
                    (status, listen, xemu_port)
                }
                None => {
                    let (url, token) = api.lan(&lobby_id).map_err(|e| open_fail(as_problem(&e)))?;
                    let (lan, events, ibox_port, xemu_port) = lan::open_raw(&url, &token).map_err(|e| open_fail(lan_problem(e)))?;
                    extra.lan = Some(lan);
                    (events, ibox_port, xemu_port)
                }
            };
            let config = xemu_config(&exe, &lobby_id, xemu_port, ibox_port).ok_or_else(|| open_fail(Problem::new(Code::HostLaunchFailed)))?;
            extra.config = Some(config.clone());
            let g = game.clone();
            (Args::Rebuild(Box::new(move |fs| eng::xemu_args(fs, &config, &g))), events)
        }
        Engine::Azahar | Engine::Eden => {
            // Android : pas de programme de salle ; le joueur crée la salle dans l'émulateur, sur son
            // port habituel, et le pont s'y branche (comme melonDS sur PC, docs/ANDROID.md §40.9)
            let port = if cfg!(target_os = "android") {
                eng::ROOM_PORT
            } else {
                let port = tunnel::free_port(eng::ROOM_PORT).ok_or_else(|| open_fail(Problem::new(Code::NoRoute)))?;
                extra.room = Some(start_room(spec.engine, &exe, port, state.max_players, &state.game.title).ok_or_else(|| open_fail(Problem::new(Code::HostLaunchFailed)))?);
                port
            };
            let events = host_bridge(&api, &lobby_id, relay, port, &mut extra).map_err(open_fail)?;
            prefill(spec, &exe, port, &name);
            with_active(app, &lobby_id, |a| a.local.join_port = Some(port));
            (Args::Keep, events)
        }
        _ => {
            // melonDS : il héberge lui-même sur 7064, le relais ou le tunnel y relie les invités
            let events = host_bridge(&api, &lobby_id, relay, eng::MELONDS_LAN_PORT, &mut extra).map_err(open_fail)?;
            (Args::Keep, events)
        }
    };
    with_active(app, &lobby_id, |a| {
        a.host.extra = Some(std::mem::take(&mut extra));
        set_step(&mut a.local.steps, StepId::Open, StepState::Done);
        set_step(&mut a.local.steps, StepId::Launch, StepState::Running);
        a.local.route = Some(Route { kind: RouteKind::Tunnel, relay_server: None, rtt_ms: None, udp: None });
    });
    let (end_app, end_id) = (app.clone(), lobby_id.clone());
    if run(app, game_id, exe, spec, args, Box::new(move |ended| host_ended(&end_app, &end_id, ended))).is_err() {
        return Err(host_fail(app, &lobby_id, StepId::Launch, Problem::new(Code::HostLaunchFailed)));
    }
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
        engine: spec.engine,
        dolphin: None,
        ppsspp: None,
        emu: prepared.manifest.emu.clone(),
        lan: false,
        game: TicketGame { platform_id: state.game.platform_id.clone(), title: state.game.title.clone(), fingerprint },
        core: TicketCore { file: spec.profile.into(), name: Some(spec.name.into()), version: prepared.manifest.emu.clone() },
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

// ------------------------------------------------------------------------------------------------
// Invité

/// Invité : ouvre le transport, lance l'émulateur, attend le premier échange avec l'hôte.
#[allow(clippy::too_many_arguments)]
pub(super) fn guest_launch(app: &AppHandle, lobby_id: &str, api: &NetApi, ticket: Ticket, prepared: Option<Prepared>, game_id: Option<i64>, name: &str, me: &str) {
    let Some(spec) = eng::spec(ticket.engine) else { return guest_fail(app, lobby_id, StepId::Probe, Problem::new(Code::NetplayUnsupported)) };
    publish_me(app, lobby_id, Phase::Probing, None);
    let Some(prepared) = prepared else { return guest_fail(app, lobby_id, StepId::Probe, Problem::new(Code::GameNotFound)) };
    let (Some(exe), Some(game), Some(game_id)) = (prepared.exe.clone(), prepared.game_path.clone(), game_id) else {
        let p = prepared.manifest.problems.iter().find(|p| p.code.is_blocking()).cloned().unwrap_or(Problem { code: Code::EmuMissing, expected: Some(spec.name.into()), actual: None });
        return guest_fail(app, lobby_id, StepId::Probe, p);
    };
    let mut extra = Extra::default();
    let mut join_port = None;
    let relay = relay_link(lobby_id);
    let (args, events) = match spec.engine {
        Engine::Xemu => {
            let opened = match relay {
                Some((link, ev)) => tunnel::free_port(0).ok_or(Problem::new(Code::NoRoute)).and_then(|xemu_port| {
                    let (ev, status) = tap(ev, true);
                    let (b, listen, _) = relay_bridge::switch(link, ev, xemu_port).map_err(|_| Problem::new(Code::NoRoute))?;
                    hold_relay(&mut extra, RelayHold::Bridge(b), lobby_id);
                    Ok((status, listen, xemu_port))
                }),
                None => api.lan(lobby_id).map_err(|e| as_problem(&e)).and_then(|(url, token)| {
                    let (lan, events, ibox_port, xemu_port) = lan::open_raw(&url, &token).map_err(lan_problem)?;
                    extra.lan = Some(lan);
                    Ok((events, ibox_port, xemu_port))
                }),
            };
            let (events, ibox_port, xemu_port) = match opened {
                Ok(t) => t,
                Err(p) => return guest_fail(app, lobby_id, StepId::Probe, p),
            };
            let Some(config) = xemu_config(&exe, lobby_id, xemu_port, ibox_port) else { return guest_fail(app, lobby_id, StepId::Launch, Problem::new(Code::GuestLaunchFailed)) };
            extra.config = Some(config.clone());
            let g = game.clone();
            (Args::Rebuild(Box::new(move |fs| eng::xemu_args(fs, &config, &g))), events)
        }
        engine => {
            // port local : melonDS n'en connaît qu'un ; Azahar et Eden proposent 24872 d'office
            let port = match engine {
                Engine::Melonds => match tunnel::free_port(eng::MELONDS_LAN_PORT).filter(|p| *p == eng::MELONDS_LAN_PORT) {
                    Some(p) => p,
                    None => return guest_fail(app, lobby_id, StepId::Probe, Problem::diff(Code::EmuPortBusy, eng::MELONDS_LAN_PORT.to_string(), spec.name)),
                },
                Engine::Azahar | Engine::Eden => tunnel::free_port(eng::ROOM_PORT).unwrap_or(0),
                _ => 0,
            };
            let opened = match relay {
                // melonDS n'écoute que sur 7064 : pont à port fixé ; les autres prennent le port rendu par le pont
                Some((link, ev)) => {
                    let (ev, status) = tap(ev, true);
                    if engine == Engine::Melonds {
                        pair(link, ev, port, None).map(|p| {
                            hold_relay(&mut extra, RelayHold::Pair(p), lobby_id);
                            (status, port)
                        })
                    } else {
                        relay_bridge::guest(link, ev).map(|(b, _)| {
                            let local = b.port;
                            hold_relay(&mut extra, RelayHold::Bridge(b), lobby_id);
                            (status, local)
                        })
                    }
                    .map_err(|_| Problem::new(Code::NoRoute))
                }
                None => api.tunnel(lobby_id).map_err(|e| as_problem(&e)).and_then(|(url, token)| {
                    let (t, events) = tunnel::guest_on(&url, &token, port).map_err(tunnel_problem)?;
                    let local = t.port;
                    extra.tunnel = Some(t);
                    Ok((events, local))
                }),
            };
            let (events, local) = match opened {
                Ok(t) => t,
                Err(p) => return guest_fail(app, lobby_id, StepId::Probe, p),
            };
            match engine {
                Engine::Flycast => {
                    let g = game.clone();
                    (Args::Rebuild(Box::new(move |fs| eng::flycast_args(fs, false, local, &g))), events)
                }
                Engine::Azahar | Engine::Eden => {
                    prefill(spec, &exe, local, name);
                    join_port = Some(local);
                    (Args::Keep, events)
                }
                _ => (Args::Keep, events),
            }
        }
    };
    with_active(app, lobby_id, |a| {
        a.guest.extra = Some(std::mem::take(&mut extra));
        a.local.join_port = join_port;
        set_step(&mut a.local.steps, StepId::Probe, StepState::Done);
        set_step(&mut a.local.steps, StepId::Launch, StepState::Running);
        a.local.route = Some(Route { kind: RouteKind::Tunnel, relay_server: None, rtt_ms: None, udp: None });
        a.guest.ticket = Some(ticket);
    });
    let (end_app, end_id) = (app.clone(), lobby_id.to_string());
    let started = Instant::now();
    if run(app, game_id, exe, spec, args, Box::new(move |ended| guest_ended(&end_app, &end_id, ended))).is_err() {
        return guest_fail(app, lobby_id, StepId::Launch, Problem::new(Code::GuestLaunchFailed));
    }
    with_active(app, lobby_id, |a| {
        set_step(&mut a.local.steps, StepId::Launch, StepState::Done);
        set_step(&mut a.local.steps, StepId::Connect, StepState::Running);
    });
    publish_me(app, lobby_id, Phase::Launched, None);
    let reached = Arc::new(AtomicBool::new(false));
    {
        let (app, lobby_id, reached) = (app.clone(), lobby_id.to_string(), reached.clone());
        std::thread::spawn(move || {
            for event in events {
                match event {
                    TunnelEvent::Reached { .. } => reached.store(true, Ordering::SeqCst),
                    TunnelEvent::Lost => {
                        if with_active(&app, &lobby_id, |a| a.guest.launched).unwrap_or(false) {
                            with_active(&app, &lobby_id, |a| a.local.error = Some(Problem::new(Code::TunnelLost)));
                        }
                        return;
                    }
                    _ => {}
                }
            }
        });
    }
    // Flycast se relie seul : délai borné. Les autres attendent un geste du joueur (salle, LAN).
    let timeout = (spec.engine == Engine::Flycast).then_some(DOLPHIN_CONNECT_TIMEOUT);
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
        if timeout.is_some_and(|t| started.elapsed() > t) {
            return guest_fail(app, lobby_id, StepId::Connect, Problem::new(Code::ConnectTimeout));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::netplay::relay_api::RelayTicket;
    use std::io::{BufRead, BufReader};
    use std::net::UdpSocket;

    struct Helper(Child);

    impl Drop for Helper {
        fn drop(&mut self) {
            drop(self.0.stdin.take());
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    /// Relais et iNetbox de test (`services/inetbox/test/relay-e2e.helper.ts`), comme `relay_bridge`.
    fn start() -> Option<(Helper, serde_json::Value)> {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../services/inetbox");
        if !dir.join("node_modules/tsx").exists() {
            eprintln!("essai iRelay sauté : services/inetbox/node_modules absent");
            return None;
        }
        let mut child = Command::new("node")
            .args(["--import", "tsx", "test/relay-e2e.helper.ts"])
            .current_dir(&dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let out = child.stdout.take()?;
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut line = String::new();
            let _ = BufReader::new(out).read_line(&mut line);
            let _ = tx.send(line);
        });
        let line = rx.recv_timeout(Duration::from_secs(30)).ok()?;
        Some((Helper(child), serde_json::from_str(&line).ok()?))
    }

    fn recv(sock: &UdpSocket) -> Option<(Vec<u8>, SocketAddr)> {
        sock.set_read_timeout(Some(Duration::from_millis(200))).unwrap();
        let mut buf = [0u8; 2048];
        let end = Instant::now() + Duration::from_secs(5);
        while Instant::now() < end {
            if let Ok((n, from)) = sock.recv_from(&mut buf) {
                return Some((buf[..n].to_vec(), from));
            }
        }
        None
    }

    /// Flycast hôte et melonDS invité : ports locaux fixés, l'émulateur hôte voit toujours la même adresse.
    #[test]
    fn pont_a_port_fixe_par_le_relais() {
        let Some((_helper, cfg)) = start() else { return };
        let ticket = |v: &serde_json::Value| -> RelayTicket { serde_json::from_value(v.clone()).unwrap() };
        let emulator = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        let emulator_port = emulator.local_addr().unwrap().port();
        let host_port = tunnel::free_port(0).unwrap();
        let guest_port = tunnel::free_port(0).unwrap();

        let (hl, he) = RelayLink::connect(&ticket(&cfg["star"][0]), Transport::Udp).unwrap();
        let (he, host_status) = tap(he, false);
        let _host = pair(hl, he, host_port, Some(emulator_port)).unwrap();
        let (gl, ge) = RelayLink::connect(&ticket(&cfg["star"][1]), Transport::Udp).unwrap();
        let (ge, guest_status) = tap(ge, true);
        let guest = pair(gl, ge, guest_port, None).unwrap();

        // l'émulateur invité parle au port fixé ; l'hôte le reçoit depuis son port fixé à lui
        let guest_emu = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        guest_emu.send_to(b"sync", ("127.0.0.1", guest_port)).unwrap();
        let (got, from) = recv(&emulator).expect("datagramme de l'invité");
        assert_eq!((got.as_slice(), from.port()), (&b"sync"[..], host_port));
        emulator.send_to(b"ack", from).unwrap();
        assert_eq!(recv(&guest_emu).expect("réponse de l'hôte").0, b"ack");
        // l'invité sait que l'émulateur hôte répond
        assert!(matches!(guest_status.recv_timeout(Duration::from_secs(5)), Ok(TunnelEvent::Reached { peer: HOST })));
        // fin de l'invité : rien de perdu côté hôte
        drop(guest);
        assert!(host_status.recv_timeout(Duration::from_millis(300)).is_err());
    }
}
