//! Remote Play en réseau local, côté hôte (Windows) : réponse à la découverte, service TCP,
//! demande d'un appareil, code comparé et accord devant le PC, puis session sur le moteur Remote
//! Play (réseau local, sans STUN). Tourne seulement pendant que la partie est ouverte au réseau.

use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};

use super::wire::{self as lan_wire, Announce};
use super::{lan_name, JoinPrompt, Lan, Plan, PROMPT_EVENT};
use crate::remote_play::config::{AudioSource, Quality};
use crate::remote_play::mypc::wire::{self, Channel, FrameReader, Msg, Side};
use crate::remote_play::online::{self, Status};
use crate::remote_play::permissions::Profile;
use crate::remote_play::signaling::identity::{self, DeviceKey};
use crate::remote_play::sources;
use crate::remote_play::transport::host::{Host, HostOptions, Network};
use crate::remote_play::RemotePlay;

const MAX_CONNECTIONS: usize = 6;
/// Temps laissé à la personne devant le PC pour accepter.
const JOIN_WAIT: Duration = Duration::from_secs(120);

/// Services en cours (découverte + signalisation) ; arrêtés quand la partie se ferme au réseau.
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
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, lan_wire::SIGNAL_PORT))
        .or_else(|_| TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)))
        .map_err(|e| format!("Service réseau indisponible : {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let stop = Arc::new(AtomicBool::new(false));
    // découverte facultative (port pris) : l'ajout par adresse IP reste possible
    match UdpSocket::bind((Ipv4Addr::UNSPECIFIED, lan_wire::DISCOVERY_PORT)) {
        Ok(socket) => {
            let (app, key, stop) = (app.clone(), key.clone(), stop.clone());
            let _ = std::thread::Builder::new().name("rp-lan-discovery".into()).spawn(move || discovery(app, socket, key, port, stop));
        }
        Err(e) => eprintln!("iBox : découverte Remote Play en réseau local indisponible ({e})"),
    }
    let (app2, stop2) = (app.clone(), stop.clone());
    std::thread::Builder::new().name("rp-lan-server".into()).spawn(move || serve(app2, listener, key, stop2)).map_err(|e| e.to_string())?;
    Ok(Service { stop, port })
}

/// Jeu partagé, relu au plus toutes les 5 s (la liste des fenêtres coûte un peu).
fn game_title(app: &AppHandle, cache: &mut Option<(Instant, Option<String>)>) -> Option<String> {
    if cache.as_ref().is_none_or(|(t, _)| t.elapsed() > Duration::from_secs(5)) {
        *cache = Some((Instant::now(), online::remote_play_sources(app.clone()).game_title));
    }
    cache.as_ref().and_then(|(_, g)| g.clone())
}

fn discovery(app: AppHandle, socket: UdpSocket, key: Arc<DeviceKey>, port: u16, stop: Arc<AtomicBool>) {
    let _ = socket.set_read_timeout(Some(Duration::from_millis(500)));
    let mut buf = [0u8; 64];
    let mut answered: Vec<(SocketAddr, Instant)> = Vec::new();
    let mut game: Option<(Instant, Option<String>)> = None;
    while !stop.load(Ordering::Relaxed) {
        let Ok((n, from)) = socket.recv_from(&mut buf) else { continue };
        let Some(nonce) = lan_wire::parse_probe(&buf[..n]) else { continue };
        // pas plus de 4 réponses par seconde et par expéditeur
        let now = Instant::now();
        answered.retain(|(_, t)| now.duration_since(*t) < Duration::from_secs(1));
        if answered.iter().filter(|(a, _)| a.ip() == from.ip()).count() >= 4 {
            continue;
        }
        answered.push((from, now));
        let Some(plan) = app.state::<Lan>().plan() else { continue };
        let a = Announce {
            t: lan_wire::ANNOUNCE_TAG.into(),
            v: lan_wire::VERSION,
            name: lan_name(&app),
            key: key.public_b64(),
            port,
            game: game_title(&app, &mut game),
            mode: if plan.profile == Profile::Spectator { "watch".into() } else { "play".into() },
            seats: online::lan_seats(&app),
            nonce: wire::hex(&nonce),
        };
        let _ = socket.send_to(&lan_wire::announce_bytes(&a), from);
    }
}

fn serve(app: AppHandle, listener: TcpListener, key: Arc<DeviceKey>, stop: Arc<AtomicBool>) {
    let open = Arc::new(AtomicUsize::new(0));
    while !stop.load(Ordering::Relaxed) {
        match listener.accept() {
            Ok((stream, _)) => {
                if open.load(Ordering::Relaxed) >= MAX_CONNECTIONS {
                    continue;
                }
                open.fetch_add(1, Ordering::Relaxed);
                let (app, key, stop, open) = (app.clone(), key.clone(), stop.clone(), open.clone());
                let _ = std::thread::Builder::new().name("rp-lan-conn".into()).spawn(move || {
                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_nodelay(true);
                    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
                    let _ = Conn::run(&app, stream, &key, &stop);
                    open.fetch_sub(1, Ordering::Relaxed);
                });
            }
            Err(_) => std::thread::sleep(Duration::from_millis(150)),
        }
    }
}

type Res<T> = Result<T, String>;

struct Conn<'a> {
    app: &'a AppHandle,
    stream: TcpStream,
    reader: FrameReader,
    key: &'a DeviceKey,
    /// Arrêt du service : la partie n'est plus ouverte aux nouvelles demandes. Une session déjà
    /// acceptée continue (elle s'arrête par « Terminer », l'arrêt d'urgence ou l'appareil).
    stop: &'a AtomicBool,
    channel: Option<Channel>,
    guest_key: String,
    guest_name: String,
}

impl<'a> Conn<'a> {
    fn run(app: &'a AppHandle, stream: TcpStream, key: &'a DeviceKey, stop: &'a AtomicBool) -> Res<()> {
        let mut c = Conn { app, stream, reader: FrameReader::default(), key, stop, channel: None, guest_key: String::new(), guest_name: String::new() };
        c.handshake()?;
        c.send(&Msg::Welcome { paired: false, mac: None })?;
        let mut idle = Instant::now();
        while !c.stop.load(Ordering::Relaxed) {
            let Some(msg) = c.recv()? else {
                // un appareil qui ne demande rien n'occupe pas une place plus de 30 s
                if idle.elapsed() > Duration::from_secs(30) {
                    return Ok(());
                }
                continue;
            };
            idle = Instant::now();
            match msg {
                Msg::Ping => c.send(&Msg::Pong)?,
                // une demande par connexion : après la session (ou un refus), l'appareil se reconnecte
                Msg::Join { watch, commit } => return c.join(watch, &commit),
                Msg::Stop => {}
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
            if Instant::now() > deadline {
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

    /// Même poignée de main que « Depuis mon PC » : chacun signe le nonce de l'autre.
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
        self.send(&Msg::Hello { v: wire::VERSION, key: me.clone(), name: lan_name(self.app), nonce: host_nonce.clone(), sig: Some(sig) })?;
        let Msg::Auth { sig } = self.recv_within(Duration::from_secs(10))? else { return Err("preuve attendue".into()) };
        identity::verify(&guest, &wire::auth_data(&host_nonce, &me), &sig).map_err(|e| e.to_string())?;
        self.channel = Some(Channel::new(wire::session_id(&key, &me, &nonce, &host_nonce), Side::Host, guest));
        self.guest_key = key;
        self.guest_name = wire::clean_name(&name);
        Ok(())
    }

    fn refuse(&mut self, reason: impl Into<String>) -> Res<()> {
        self.send(&Msg::PairResult { ok: false, reason: Some(reason.into()) })
    }

    /// Demande à rejoindre : engagement de l'appareil, nonce du PC, révélation, code affiché des
    /// deux côtés. L'appareil n'entre que si la personne devant ce PC accepte ET que l'appareil
    /// confirme le même code (un intermédiaire n'a qu'une chance sur un million).
    fn join(&mut self, watch: bool, commit: &str) -> Res<()> {
        let state = self.app.state::<Lan>();
        let Some(plan) = state.plan() else { return self.refuse("La partie n'est plus ouverte sur ce réseau.") };
        if let Some(wait) = state.cooldown() {
            return self.refuse(format!("Patientez {wait} s avant une nouvelle demande."));
        }
        if let Err(e) = online::lan_room(self.app) {
            return self.refuse(e);
        }
        // une demande à la fois : place réservée sous le même verrou que la vérification
        let id = wire::random_hex(8);
        let watch = watch || plan.profile == Profile::Spectator;
        {
            let Ok(mut p) = state.prompt.lock() else { return Err("état indisponible".into()) };
            if p.is_some() {
                drop(p);
                return self.refuse("Un autre appareil attend déjà une réponse du PC : réessayez dans un instant.");
            }
            *p = Some(JoinPrompt { id: id.clone(), device: self.guest_name.clone(), code: String::new(), watch, decision: None });
        }
        let release = |state: &Lan| {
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
            state.failed();
            return self.refuse("Demande refusée : réponse incohérente.");
        }
        let code = wire::pair_code(&self.key.public_b64(), &self.guest_key, &secret, &host_nonce);
        let prompt = JoinPrompt { id: id.clone(), device: self.guest_name.clone(), code: code.clone(), watch, decision: None };
        if let Ok(mut p) = state.prompt.lock() {
            *p = Some(prompt.clone());
        }
        let _ = self.app.emit(PROMPT_EVENT, Some(&prompt));
        crate::remote_play::mypc::host::bring_to_front(self.app);

        let deadline = Instant::now() + JOIN_WAIT;
        let mut guest_same: Option<bool> = None;
        let outcome = loop {
            let decision = state.prompt.lock().ok().and_then(|p| p.as_ref().filter(|p| p.id == id).and_then(|p| p.decision));
            if decision == Some(false) {
                break Err("Refusé sur le PC.".to_string());
            }
            if guest_same == Some(false) {
                break Err("Les codes ne correspondent pas : demande annulée.".into());
            }
            if decision == Some(true) && guest_same == Some(true) {
                break Ok(());
            }
            if Instant::now() > deadline {
                break Err("Temps écoulé : demande annulée.".into());
            }
            // fermeture de la partie au réseau pendant l'attente : refus
            if self.stop.load(Ordering::Relaxed) || state.plan().is_none() {
                break Err("La partie n'est plus ouverte sur ce réseau.".into());
            }
            match self.recv() {
                Ok(Some(Msg::PairConfirm { same })) => guest_same = Some(same),
                Ok(Some(Msg::Ping)) => self.send(&Msg::Pong)?,
                Ok(_) => {}
                Err(e) => break Err(e),
            }
        };
        release(&state);
        let _ = self.app.emit(PROMPT_EVENT, Option::<JoinPrompt>::None);
        match outcome {
            Ok(()) => {
                self.send(&Msg::PairResult { ok: true, reason: None })?;
                let plan = state.plan().unwrap_or(plan);
                self.play(plan, watch, code)
            }
            Err(reason) => {
                state.failed();
                self.refuse(reason)
            }
        }
    }

    /// Session acceptée : un hôte Remote Play de plus (premier invité ou invité supplémentaire),
    /// sur le réseau local, avec les droits choisis à l'ouverture.
    fn play(&mut self, plan: Plan, watch: bool, code: String) -> Res<()> {
        let app = self.app.clone();
        let cfg = app.state::<RemotePlay>().config.lock().map(|c| c.clone()).unwrap_or_default();
        let profile = if watch { Profile::Spectator } else { plan.profile };
        let fp = wire::fingerprint(&self.guest_key);
        let status = Status {
            role: "host".into(),
            kind: "lan".into(),
            stage: "connecting".into(),
            peer_id: format!("lan:{fp}"),
            peer_name: self.guest_name.clone(),
            mode: if profile == Profile::Spectator { "watch".into() } else { "play".into() },
            profile: Some(profile),
            source: Some(plan.source_label.clone()),
            safety_code: Some(code),
            session_id: Some(format!("lan-{}", wire::random_hex(8))),
            ..Default::default()
        };
        let slot = match online::claim_lan_guest(&app, status) {
            Ok(s) => s,
            Err(e) => return self.send(&Msg::Error { message: e }),
        };
        let target = match sources::resolve(plan.choice) {
            Ok(t) => t,
            Err(e) => {
                online::release_lan_guest(&app, None, &slot, Err(e.clone()));
                return self.send(&Msg::Error { message: e });
            }
        };
        // réseau local : pas de limite d'envoi Internet, débit de départ plus haut qu'entre amis
        let max_kbps = cfg.bitrate_kbps.unwrap_or(30_000).clamp(2_000, 80_000);
        let opts = HostOptions {
            network: Network::Lan,
            port: 0,
            target,
            fps: cfg.fps,
            max_height: cfg.height.or(Some(1080)),
            initial_kbps: max_kbps.min(15_000),
            max_kbps,
            profile,
            mode: plan.mode,
            hotkey: cfg.stop_hotkey.parse().unwrap_or_default(),
            blocked: Vec::new(),
            guest_account: format!("lan:{fp}"),
            frame_log: None,
            audio: cfg.audio != AudioSource::None,
            hide_discord_echo: cfg.hide_discord_echo,
            responsive: cfg.quality == Quality::Latency,
        };
        let host = match Host::start(opts) {
            Ok(h) => Arc::new(h),
            Err(e) => {
                online::release_lan_guest(&app, None, &slot, Err(e.clone()));
                return self.send(&Msg::Error { message: e });
            }
        };
        online::attach_lan_host(&app, &slot, host.clone());
        let mut live = false;
        let outcome: Res<String> = (|| {
            self.send(&Msg::Offer { sdp: host.offer().to_string() })?;
            loop {
                if slot.cancel.load(Ordering::Relaxed) {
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
                    online::mark_lan_live(&app, &slot);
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
                    Ok(Some(Msg::Stop)) => return Ok(format!("{} a quitté la session.", self.guest_name)),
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
        online::release_lan_guest(&app, Some(&host), &slot, outcome);
        Ok(())
    }
}
