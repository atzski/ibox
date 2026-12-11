//! « Depuis mon PC », côté hôte (Windows) : réponse à la découverte, service TCP, appairage,
//! catalogue, lancement d'un jeu et session de jeu sur le moteur Remote Play existant.

use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};

use super::display::{self, ResolutionGuard};
use super::wire::{self, Channel, FrameReader, GameItem, Msg, Side};
use super::{now_ms, MyPc, PairPrompt, AUTO_EVENT, PAIR_EVENT};
use crate::remote_play::config::{AudioSource, Quality};
use crate::remote_play::online::{self, Status};
use crate::remote_play::permissions::{Mode, Profile};
use crate::remote_play::signaling::identity::{self, DeviceKey};
use crate::remote_play::transport::host::{lan_ipv4, Host, HostOptions, Network};
use crate::remote_play::{capture, RemotePlay};

/// Évènement vers l'interface de l'hôte : lancer ce jeu comme si on appuyait sur Jouer.
pub const LAUNCH_EVENT: &str = "mypc-launch";
/// Fenêtre noire qui masque l'écran du PC pendant une partie (exclue de la capture).
pub const SCREEN: &str = "mypc-screen";
const MAX_CONNECTIONS: usize = 4;
const PAIR_WAIT: Duration = Duration::from_secs(120);

/// Services en cours (découverte + signalisation) ; arrêtés à la désactivation.
pub struct Service {
    stop: Arc<AtomicBool>,
    pub port: u16,
}

impl Drop for Service {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

pub fn start(app: AppHandle) -> Result<Service, String> {
    let key = Arc::new(DeviceKey::load_or_create().map_err(|e| e.to_string())?);
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, wire::SIGNAL_PORT))
        .or_else(|_| TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)))
        .map_err(|e| format!("Service réseau indisponible : {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let stop = Arc::new(AtomicBool::new(false));

    // découverte : facultative (port pris par une autre instance) — l'ajout par adresse IP reste possible
    match UdpSocket::bind((Ipv4Addr::UNSPECIFIED, wire::DISCOVERY_PORT)) {
        Ok(socket) => {
            let (app, key, stop) = (app.clone(), key.clone(), stop.clone());
            let _ = std::thread::Builder::new().name("mypc-discovery".into()).spawn(move || discovery(app, socket, key, port, stop));
        }
        Err(e) => eprintln!("iBox : découverte « Depuis mon PC » indisponible ({e})"),
    }
    let (app2, stop2) = (app.clone(), stop.clone());
    std::thread::Builder::new()
        .name("mypc-server".into())
        .spawn(move || serve(app2, listener, key, stop2))
        .map_err(|e| e.to_string())?;
    Ok(Service { stop, port })
}

fn discovery(app: AppHandle, socket: UdpSocket, key: Arc<DeviceKey>, port: u16, stop: Arc<AtomicBool>) {
    let _ = socket.set_read_timeout(Some(Duration::from_millis(500)));
    let mut buf = [0u8; 64];
    let mut mac: Option<(Instant, Option<String>)> = None;
    let mut answered: Vec<(SocketAddr, Instant)> = Vec::new();
    while !stop.load(Ordering::Relaxed) {
        let Ok((n, from)) = socket.recv_from(&mut buf) else { continue };
        let Some(nonce) = wire::parse_probe(&buf[..n]) else { continue };
        // pas plus de 4 réponses par seconde et par expéditeur
        let now = Instant::now();
        answered.retain(|(_, t)| now.duration_since(*t) < Duration::from_secs(1));
        if answered.iter().filter(|(a, _)| a.ip() == from.ip()).count() >= 4 {
            continue;
        }
        answered.push((from, now));
        // l'adresse matérielle change rarement : relue toutes les 5 minutes au plus
        if mac.as_ref().is_none_or(|(t, _)| now.duration_since(*t) > Duration::from_secs(300)) {
            mac = Some((now, lan_ipv4().ok().and_then(mac_for)));
        }
        let a = wire::Announce {
            t: wire::ANNOUNCE_TAG.into(),
            v: wire::VERSION,
            name: host_name(&app),
            key: key.public_b64(),
            port,
            mac: mac.as_ref().and_then(|(_, m)| m.clone()),
            nonce: wire::hex(&nonce),
        };
        let _ = socket.send_to(&wire::announce_bytes(&a), from);
    }
}

fn serve(app: AppHandle, listener: TcpListener, key: Arc<DeviceKey>, stop: Arc<AtomicBool>) {
    let open = Arc::new(AtomicUsize::new(0));
    while !stop.load(Ordering::Relaxed) {
        match listener.accept() {
            Ok((stream, from)) => {
                if open.load(Ordering::Relaxed) >= MAX_CONNECTIONS {
                    continue;
                }
                open.fetch_add(1, Ordering::Relaxed);
                let (app, key, stop, open) = (app.clone(), key.clone(), stop.clone(), open.clone());
                let _ = std::thread::Builder::new().name("mypc-conn".into()).spawn(move || {
                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_nodelay(true);
                    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
                    let _ = Conn::run(&app, stream, from, &key, &stop);
                    open.fetch_sub(1, Ordering::Relaxed);
                });
            }
            Err(_) => std::thread::sleep(Duration::from_millis(150)),
        }
    }
}

pub fn host_name(app: &AppHandle) -> String {
    let name = app.state::<MyPc>().store.lock().map(|s| s.name.clone()).unwrap_or_default();
    if name.is_empty() {
        wire::clean_name(&std::env::var("COMPUTERNAME").unwrap_or_else(|_| "PC".into()))
    } else {
        name
    }
}

struct Conn<'a> {
    app: &'a AppHandle,
    stream: TcpStream,
    reader: FrameReader,
    key: &'a DeviceKey,
    stop: &'a AtomicBool,
    channel: Option<Channel>,
    guest_key: String,
    guest_name: String,
    paired: bool,
    /// Une partie a eu lieu et s'est finie côté appareil : verrouiller quand l'appareil s'en va.
    lock_pending: bool,
}

type Res<T> = Result<T, String>;

impl<'a> Conn<'a> {
    fn run(app: &'a AppHandle, stream: TcpStream, _from: SocketAddr, key: &'a DeviceKey, stop: &'a AtomicBool) -> Res<()> {
        let mut c = Conn { app, stream, reader: FrameReader::default(), key, stop, channel: None, guest_key: String::new(), guest_name: String::new(), paired: false, lock_pending: false };
        let result = c.serve();
        // verrouillage quand l'appareil quitte le PC (pas entre deux jeux, et jamais après un
        // arrêt décidé devant le PC : la personne présente n'est pas enfermée dehors)
        let lock_at_end = app.state::<MyPc>().store.lock().map(|s| s.lock_at_end).unwrap_or(true);
        if c.lock_pending && lock_at_end {
            lock_workstation();
        }
        result
    }

    fn serve(&mut self) -> Res<()> {
        let c = self;
        c.handshake()?;
        let mac = lan_ipv4().ok().and_then(mac_for);
        c.send(&Msg::Welcome { paired: c.paired, mac })?;
        let mut idle = Instant::now();
        while !c.stop.load(Ordering::Relaxed) {
            let Some(msg) = c.recv()? else {
                // invité silencieux 90 s (pas même un ping) : connexion abandonnée ; un appareil
                // pas encore autorisé n'occupe pas une place plus de 30 s
                let limit = if c.paired { 90 } else { 30 };
                if idle.elapsed() > Duration::from_secs(limit) {
                    return Ok(());
                }
                continue;
            };
            idle = Instant::now();
            match msg {
                Msg::Ping => c.send(&Msg::Pong)?,
                Msg::PairCommit { commit } if !c.paired => c.pair(&commit)?,
                Msg::PairAccount if !c.paired => c.pair_account()?,
                Msg::Games if c.paired => {
                    let items = games(c.app);
                    c.send(&Msg::GameList { items })?;
                }
                Msg::Cover { id } if c.paired => {
                    let (mime, data) = cover(c.app, id);
                    c.send(&Msg::CoverData { id, mime, data })?;
                }
                Msg::Play { game, width, height, fps } if c.paired => c.play(game, width, height, fps)?,
                Msg::Stop => {}
                _ if !c.paired => c.send(&Msg::Error { message: "Cet appareil n'est pas encore autorisé sur ce PC.".into() })?,
                _ => c.send(&Msg::Error { message: "Demande inattendue.".into() })?,
            }
        }
        Ok(())
    }

    /// Lit la prochaine trame (500 ms au plus) ; `Err` si la connexion est fermée ou altérée.
    fn recv(&mut self) -> Res<Option<Msg>> {
        let max = if self.channel.is_some() { 64 * 1024 } else { wire::MAX_HANDSHAKE_FRAME };
        let Some(frame) = self.reader.poll(&mut self.stream, max).map_err(|e| e.to_string())? else { return Ok(None) };
        match self.channel.as_mut() {
            Some(ch) => ch.open(&frame).map(Some).map_err(|e| format!("message refusé : {e:?}")),
            None => Msg::decode(&frame).map(Some).ok_or_else(|| "message mal formé".into()),
        }
    }

    fn recv_within(&mut self, wait: Duration) -> Res<Msg> {
        let deadline = Instant::now() + wait;
        loop {
            if let Some(m) = self.recv()? {
                return Ok(m);
            }
            if Instant::now() > deadline || self.stop.load(Ordering::Relaxed) {
                return Err("délai dépassé".into());
            }
        }
    }

    fn send(&mut self, msg: &Msg) -> Res<()> {
        let bytes = match self.channel.as_mut() {
            Some(ch) => ch.seal(self.key, msg),
            None => msg.encode(),
        };
        wire::write_frame(&mut self.stream, &bytes).map_err(|e| e.to_string())
    }

    fn handshake(&mut self) -> Res<()> {
        let Msg::Hello { v, key, name, nonce, .. } = self.recv_within(Duration::from_secs(10))? else { return Err("poignée de main attendue".into()) };
        if v != wire::VERSION {
            return Err("version différente".into());
        }
        let guest = identity::parse_public(&key).map_err(|e| e.to_string())?;
        if !wire::valid_nonce(&nonce) || key == self.key.public_b64() {
            return Err("poignée de main invalide".into());
        }
        let host_nonce = wire::random_hex(16);
        let me = self.key.public_b64();
        let sig = self.key.sign(&wire::hello_data(&nonce, &key));
        self.send(&Msg::Hello { v: wire::VERSION, key: me.clone(), name: host_name(self.app), nonce: host_nonce.clone(), sig: Some(sig) })?;
        let Msg::Auth { sig } = self.recv_within(Duration::from_secs(10))? else { return Err("preuve attendue".into()) };
        identity::verify(&guest, &wire::auth_data(&host_nonce, &me), &sig).map_err(|e| e.to_string())?;
        self.channel = Some(Channel::new(wire::session_id(&key, &me, &nonce, &host_nonce), Side::Host, guest));
        let state = self.app.state::<MyPc>();
        let mut store = state.store.lock().map_err(|_| "réglages indisponibles")?;
        self.paired = store.device(&key).is_some();
        if self.paired {
            if let Some(d) = store.devices.iter_mut().find(|d| d.key == key) {
                d.last_seen = Some(now_ms());
            }
            let _ = state.save(&store);
        }
        self.guest_key = key;
        self.guest_name = wire::clean_name(&name);
        Ok(())
    }

    /// Appairage : engagement de l'invité, nonce de l'hôte, révélation, code comparé des deux
    /// côtés. L'appareil n'est autorisé que si la personne devant ce PC accepte ET que l'invité
    /// confirme que le code est le même.
    fn pair(&mut self, commit: &str) -> Res<()> {
        let state = self.app.state::<MyPc>();
        if let Some(wait) = state.pair_cooldown() {
            return self.send(&Msg::PairResult { ok: false, reason: Some(format!("Patientez {wait} s avant un nouvel essai.")) });
        }
        // pendant une partie, la fenêtre d'iBox passerait devant le jeu diffusé
        if app_hosting(self.app) {
            return self.send(&Msg::PairResult { ok: false, reason: Some("Une partie est en cours sur ce PC : réessayez à la fin.".into()) });
        }
        // une demande à la fois : place réservée sous le même verrou que la vérification
        let id = wire::random_hex(8);
        {
            let Ok(mut p) = state.prompt.lock() else { return Err("réglages indisponibles".into()) };
            if p.is_some() {
                drop(p);
                return self.send(&Msg::PairResult { ok: false, reason: Some("Un autre appareil est en cours d'appairage.".into()) });
            }
            *p = Some(PairPrompt { id: id.clone(), device: self.guest_name.clone(), code: String::new(), decision: None });
        }
        let release = |state: &MyPc| {
            if let Ok(mut p) = state.prompt.lock() {
                if p.as_ref().is_some_and(|p| p.id == id) {
                    *p = None;
                }
            }
        };
        let host_nonce = wire::random_hex(16);
        let revealed = self.send(&Msg::PairNonce { nonce: host_nonce.clone() }).and_then(|_| self.recv_within(Duration::from_secs(30)));
        let secret = match revealed {
            Ok(Msg::PairReveal { nonce }) => nonce,
            Ok(_) => {
                release(&state);
                return Err("révélation attendue".into());
            }
            Err(e) => {
                release(&state);
                return Err(e);
            }
        };
        if !wire::valid_nonce(&secret) || wire::pair_commit(&secret) != commit {
            release(&state);
            state.pair_failed();
            return self.send(&Msg::PairResult { ok: false, reason: Some("Appairage refusé : réponse incohérente.".into()) });
        }
        let code = wire::pair_code(&self.key.public_b64(), &self.guest_key, &secret, &host_nonce);
        let prompt = PairPrompt { id: id.clone(), device: self.guest_name.clone(), code, decision: None };
        if let Ok(mut p) = state.prompt.lock() {
            *p = Some(prompt.clone());
        }
        let _ = self.app.emit(PAIR_EVENT, Some(&prompt));
        bring_to_front(self.app);

        let deadline = Instant::now() + PAIR_WAIT;
        let mut guest_same: Option<bool> = None;
        let outcome = loop {
            let decision = state.prompt.lock().ok().and_then(|p| p.as_ref().filter(|p| p.id == id).and_then(|p| p.decision));
            if decision == Some(false) {
                break Err("Refusé sur le PC.".to_string());
            }
            if guest_same == Some(false) {
                break Err("Les codes ne correspondent pas : appairage annulé.".into());
            }
            if decision == Some(true) && guest_same == Some(true) {
                break Ok(());
            }
            if Instant::now() > deadline || self.stop.load(Ordering::Relaxed) {
                break Err("Temps écoulé : appairage annulé.".into());
            }
            match self.recv() {
                Ok(Some(Msg::PairConfirm { same })) => guest_same = Some(same),
                Ok(Some(Msg::Ping)) => self.send(&Msg::Pong)?,
                Ok(_) => {}
                Err(e) => break Err(e),
            }
        };
        release(&state);
        let _ = self.app.emit(PAIR_EVENT, Option::<PairPrompt>::None);
        match outcome {
            Ok(()) => {
                {
                    let mut store = state.store.lock().map_err(|_| "réglages indisponibles")?;
                    store.allow(&self.guest_key, &self.guest_name, now_ms());
                    state.save(&store)?;
                }
                self.paired = true;
                let _ = self.app.emit(super::CONFIG_EVENT, ());
                self.send(&Msg::PairResult { ok: true, reason: None })
            }
            Err(reason) => {
                state.pair_failed();
                self.send(&Msg::PairResult { ok: false, reason: Some(reason) })
            }
        }
    }

    /// Appairage sans code : la clé de l'appareil est déclarée sur le même compte iNetbox que ce
    /// PC. Rien n'est demandé devant le PC (comme Steam pour un même compte) ; une notification
    /// le signale, et l'appareil reste révocable.
    fn pair_account(&mut self) -> Res<()> {
        let state = self.app.state::<MyPc>();
        match state.account_keys(self.app, &self.guest_key) {
            Ok(keys) if keys.iter().any(|k| k == &self.guest_key) => {
                {
                    let mut store = state.store.lock().map_err(|_| "réglages indisponibles")?;
                    store.allow(&self.guest_key, &self.guest_name, now_ms());
                    state.save(&store)?;
                }
                self.paired = true;
                let _ = self.app.emit(super::CONFIG_EVENT, ());
                let _ = self.app.emit(AUTO_EVENT, json!({ "device": self.guest_name }));
                self.send(&Msg::PairResult { ok: true, reason: None })
            }
            Ok(_) => self.send(&Msg::PairResult { ok: false, reason: Some("Cet appareil n'est pas déclaré sur le même compte iNetbox que le PC.".into()) }),
            Err(e) => self.send(&Msg::PairResult { ok: false, reason: Some(e) }),
        }
    }

    /// Une partie : lancement du jeu par l'interface de l'hôte, flux de l'écran choisi,
    /// manette, clavier et souris de l'appareil (mode accès personnel), jusqu'à la fin.
    fn play(&mut self, game: Option<i64>, width: Option<u32>, height: Option<u32>, fps: Option<u32>) -> Res<()> {
        let app = self.app.clone();
        let cfg = app.state::<RemotePlay>().config.lock().map(|c| c.clone()).unwrap_or_default();
        let store = app.state::<MyPc>().store.lock().map(|s| s.clone()).unwrap_or_default();
        let max_kbps = store.max_kbps.unwrap_or(40_000);
        let cancel = Arc::new(AtomicBool::new(false));
        let status = Status {
            role: "host".into(),
            kind: "mypc".into(),
            stage: "connecting".into(),
            peer_id: wire::fingerprint(&self.guest_key),
            peer_name: self.guest_name.clone(),
            mode: "play".into(),
            profile: Some(Profile::FullControl),
            source: Some("Écran".into()),
            ..Default::default()
        };
        if let Err(e) = online::claim_local_host(&app, status, cancel.clone()) {
            return self.send(&Msg::Error { message: e });
        }
        // résolution de l'appareil (si demandé), avant le lancement : le jeu s'ouvre à la bonne taille
        let device = display::resolve(store.monitor.as_deref());
        let resolution = match (store.match_resolution, device.as_ref(), width, height) {
            (true, Some(m), Some(w), Some(h)) => ResolutionGuard::apply(&m.device, w.clamp(320, 7680), h.clamp(240, 4320)),
            _ => None,
        };
        // relu après un changement de résolution (taille et position de l'écran)
        let monitor = if resolution.is_some() { display::resolve(store.monitor.as_deref()) } else { device };
        if let Some(id) = game {
            let _ = app.emit(LAUNCH_EVENT, json!({ "gameId": id }));
        }
        let opts = HostOptions {
            network: Network::Lan,
            port: 0,
            target: monitor.as_ref().map(|m| capture::Target::Monitor(m.handle)).unwrap_or(capture::Target::PrimaryMonitor),
            fps: fps.map(|f| f.clamp(30, 120)).unwrap_or(cfg.fps),
            max_height: Some(height.map(|h| h.clamp(360, 2160)).unwrap_or(1080)),
            initial_kbps: max_kbps.min(20_000),
            max_kbps,
            profile: Profile::FullControl,
            mode: Mode::PersonalAccess,
            hotkey: cfg.stop_hotkey.parse().unwrap_or_default(),
            blocked: Vec::new(),
            guest_account: format!("mypc:{}", wire::fingerprint(&self.guest_key)),
            frame_log: None,
            audio: cfg.audio != AudioSource::None,
            hide_discord_echo: cfg.hide_discord_echo,
            responsive: cfg.quality == Quality::Latency,
        };
        let host = match Host::start(opts) {
            Ok(h) => Arc::new(h),
            Err(e) => {
                online::release_local_host(&app, None, &cancel, Err(e.clone()));
                drop(resolution);
                return self.send(&Msg::Error { message: e });
            }
        };
        online::attach_local_host(&app, host.clone());
        let hidden = store.hide_screen && monitor.is_some();
        if let (true, Some(m)) = (hidden, monitor.as_ref()) {
            show_screen(&app, m.rect);
        }
        let mut live = false;
        let outcome: Result<String, String> = (|| {
            self.send(&Msg::Offer { sdp: host.offer().to_string() })?;
            loop {
                if cancel.load(Ordering::Relaxed) || self.stop.load(Ordering::Relaxed) {
                    return Ok("Session terminée.".into());
                }
                let stats = host.stats();
                if let Some(e) = stats.error {
                    return Err(e);
                }
                if matches!(stats.state.as_str(), "closed" | "failed") {
                    return Ok("Session terminée.".into());
                }
                if stats.connected && !live {
                    live = true;
                    online::mark_local_host_live(&app);
                }
                match self.recv() {
                    Ok(Some(Msg::Answer { sdp })) => {
                        host.accept_answer(&sdp)?;
                        self.send(&Msg::Started)?;
                    }
                    Ok(Some(Msg::Candidate { line })) => {
                        if line.len() <= 512 && line.starts_with("candidate:") && !line.contains(['\r', '\n']) {
                            host.add_remote_candidate(line);
                        }
                    }
                    Ok(Some(Msg::Ping)) => self.send(&Msg::Pong)?,
                    Ok(Some(Msg::Stop)) => return Ok(String::new()),
                    Ok(_) => {}
                    Err(_) => return Ok(format!("{} s'est déconnecté.", self.guest_name)),
                }
            }
        })();
        let reason = match &outcome {
            Ok(m) if !m.is_empty() => Some(m.clone()),
            Ok(_) => None,
            Err(e) => Some(e.clone()),
        };
        let _ = self.send(&Msg::Ended { reason });
        // « Terminer » ou arrêt d'urgence devant le PC : quelqu'un est là, pas de verrouillage
        let by_host = cancel.load(Ordering::Relaxed);
        online::release_local_host(&app, Some(&host), &cancel, outcome);
        if hidden {
            hide_screen(&app);
        }
        drop(resolution);
        if by_host {
            self.lock_pending = false;
        } else if live {
            self.lock_pending = true;
        }
        Ok(())
    }
}

/// Bibliothèque de l'hôte, jeux présents seulement, sans les versions regroupées. Bornée pour
/// tenir dans une trame : les derniers joués et les favoris d'abord.
fn games(app: &AppHandle) -> Vec<GameItem> {
    let lib = app.state::<crate::library::commands::LibraryState>();
    let rows = lib.with(|c| crate::library::repo::list_games(c).map_err(Into::into)).unwrap_or_default();
    let mut items: Vec<GameItem> = rows
        .into_iter()
        .filter(|g| g.status == "present" && g.variant_of.is_none())
        .map(|g| GameItem {
            id: g.id,
            has_cover: g.media.as_array().is_some_and(|m| m.iter().any(|x| x["kind"] == "front")),
            title: g.title.chars().take(wire::MAX_TITLE).collect(),
            platform: g.platform_id,
            favorite: g.favorite,
            last_played: g.last_played_at,
        })
        .collect();
    wire::keep_first_games(&mut items);
    items
}

/// Une partie « Depuis mon PC » ou Remote Play est-elle en cours sur ce PC ?
fn app_hosting(app: &AppHandle) -> bool {
    app.state::<RemotePlay>().host.lock().map(|h| h.is_some()).unwrap_or(true)
}

/// Jaquette d'un jeu (2 Mo au plus), en base64.
fn cover(app: &AppHandle, id: i64) -> (Option<String>, Option<String>) {
    use base64::Engine;
    let meta = app.state::<crate::metadata::commands::MetadataState>();
    let lib = app.state::<crate::library::commands::LibraryState>();
    let bytes = lib.with(|c| Ok(meta.media.read(c, id, crate::metadata::MediaKind::Front, 0).ok())).ok().flatten();
    match bytes {
        Some(b) if !b.is_empty() && b.len() <= 2 * 1024 * 1024 => {
            let mime = crate::metadata::media::sniff(&b).map(str::to_string);
            (mime, Some(base64::engine::general_purpose::STANDARD.encode(&b)))
        }
        _ => (None, None),
    }
}

/// Fenêtre principale au premier plan (demande d'appairage). Jamais pendant une commande
/// synchrone : appelé depuis un fil, la fenêtre est déjà créée.
pub(crate) fn bring_to_front(app: &AppHandle) {
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = a.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    });
}

/// Cache noir sur l'écran partagé, au-dessus de tout, transparent aux clics, et **exclu de la
/// capture** : l'appareil voit le jeu, la personne devant le PC ne voit que ce cache. Si Windows
/// refuse l'exclusion (avant Windows 10 2004), le cache n'est jamais montré : l'appareil le
/// verrait à la place du jeu. Créé hors de toute commande synchrone (blocage de WebView2).
/// Le cache est-il voulu ? Relu sur le fil principal au moment de le créer : une fermeture
/// demandée avant que la création ait eu lieu l'emporte (sinon le cache resterait pour toujours).
static SCREEN_WANTED: AtomicBool = AtomicBool::new(false);

fn show_screen(app: &AppHandle, rect: (i32, i32, i32, i32)) {
    SCREEN_WANTED.store(true, Ordering::SeqCst);
    let app = app.clone();
    std::thread::spawn(move || {
        let main = app.clone();
        let _ = main.run_on_main_thread(move || {
            if !SCREEN_WANTED.load(Ordering::SeqCst) || app.get_webview_window(SCREEN).is_some() {
                return;
            }
            let built = tauri::WebviewWindowBuilder::new(&app, SCREEN, tauri::WebviewUrl::App("index.html".into()))
                .title("iBox")
                .decorations(false)
                .resizable(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .focused(false)
                .shadow(false)
                .visible(false)
                .background_color(tauri::webview::Color(0, 0, 0, 255))
                .build();
            let Ok(w) = built else { return };
            let _ = w.set_position(tauri::PhysicalPosition::new(rect.0, rect.1));
            let _ = w.set_size(tauri::PhysicalSize::new((rect.2 - rect.0).max(1) as u32, (rect.3 - rect.1).max(1) as u32));
            let _ = w.set_ignore_cursor_events(true);
            use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowLongPtrW, SetForegroundWindow, SetWindowDisplayAffinity, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_NOACTIVATE};
            const WDA_EXCLUDEFROMCAPTURE: u32 = 0x11;
            let Ok(hwnd) = w.hwnd() else {
                let _ = w.close();
                return;
            };
            let h = hwnd.0 as windows_sys::Win32::Foundation::HWND;
            if unsafe { SetWindowDisplayAffinity(h, WDA_EXCLUDEFROMCAPTURE) } == 0 {
                let _ = w.close();
                return;
            }
            // jamais au premier plan : clavier et manette de l'appareil restent au jeu
            unsafe {
                let ex = GetWindowLongPtrW(h, GWL_EXSTYLE);
                SetWindowLongPtrW(h, GWL_EXSTYLE, ex | WS_EX_NOACTIVATE as isize);
            }
            let before = unsafe { GetForegroundWindow() };
            let _ = w.show();
            if !before.is_null() && unsafe { GetForegroundWindow() } != before {
                unsafe { SetForegroundWindow(before) };
            }
        });
    });
}

fn hide_screen(app: &AppHandle) {
    SCREEN_WANTED.store(false, Ordering::SeqCst);
    let app = app.clone();
    std::thread::spawn(move || {
        let main = app.clone();
        let _ = main.run_on_main_thread(move || {
            if let Some(w) = app.get_webview_window(SCREEN) {
                let _ = w.close();
            }
        });
    });
}

fn lock_workstation() {
    unsafe {
        windows_sys::Win32::System::Shutdown::LockWorkStation();
    }
}

/// Adresse matérielle de la carte qui porte cette adresse IPv4 (pour le réveil à distance).
pub fn mac_for(ip: Ipv4Addr) -> Option<String> {
    use windows_sys::Win32::NetworkManagement::IpHelper::{GetAdaptersAddresses, GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER, GAA_FLAG_SKIP_MULTICAST, IP_ADAPTER_ADDRESSES_LH};
    use windows_sys::Win32::Networking::WinSock::{AF_INET, SOCKADDR_IN};
    let mut size: u32 = 16 * 1024;
    for _ in 0..3 {
        // tampon aligné sur 8 octets (structures avec des pointeurs)
        let mut buf = vec![0u64; size as usize / 8 + 1];
        let flags = GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER;
        let r = unsafe { GetAdaptersAddresses(AF_INET as u32, flags, std::ptr::null(), buf.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH, &mut size) };
        if r == 111 {
            continue; // ERROR_BUFFER_OVERFLOW : `size` donne la taille utile
        }
        if r != 0 {
            return None;
        }
        let mut p = buf.as_ptr() as *const IP_ADAPTER_ADDRESSES_LH;
        while !p.is_null() {
            let a = unsafe { &*p };
            let mut u = a.FirstUnicastAddress;
            while !u.is_null() {
                let sa = unsafe { (*u).Address.lpSockaddr };
                if !sa.is_null() && unsafe { (*sa).sa_family } == AF_INET {
                    let sin = unsafe { &*(sa as *const SOCKADDR_IN) };
                    let raw = unsafe { sin.sin_addr.S_un.S_addr };
                    if Ipv4Addr::from(raw.to_ne_bytes()) == ip && a.PhysicalAddressLength == 6 {
                        let m: [u8; 6] = a.PhysicalAddress[..6].try_into().ok()?;
                        return wire::parse_mac(&wire::format_mac(&m)).map(|m| wire::format_mac(&m));
                    }
                }
                u = unsafe { (*u).Next };
            }
            p = a.Next;
        }
        return None;
    }
    None
}
