//! Connexion directe en UDP entre deux iBox (`docs/ONLINE-MULTIPLAYER.md` §18) : perçage de NAT
//! et IPv6 par ICE, chiffrement DTLS, canal SCTP fiable et ordonné, avec str0m (déjà utilisé par
//! le Remote Play). Un mandataire de chaque côté présente à RetroArch une connexion TCP ordinaire :
//!
//! ```text
//! RetroArch invité ─TCP─► 127.0.0.1:<p> [invité] ═ UDP (ICE/DTLS/SCTP) ═► [hôte] ─TCP─► 127.0.0.1:<port de RetroArch>
//! ```
//!
//! - Invité : [`Offer::new`] ouvre les sockets, interroge STUN et prépare l'offre ; la réponse de
//!   l'hôte ([`Offer::accept`]) lance la boucle et l'écoute locale ([`Link::local_port`]).
//! - Hôte : [`answer`] répond à l'offre d'un invité ; à l'ouverture du canal, la boucle se connecte
//!   au RetroArch local.
//!
//! Un fil par connexion possède le `Rtc` et dort jusqu'au prochain délai de str0m ou jusqu'au
//! prochain message (paquet UDP, octets de RetroArch). Aucune adresse ni aucun contenu dans les
//! journaux.

use std::collections::VecDeque;
use std::io::{self, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use str0m::change::{SdpAnswer, SdpOffer, SdpPendingOffer};
use str0m::channel::{ChannelConfig, ChannelId, Reliability};
use str0m::net::{Protocol, Receive};
use str0m::{Candidate, Event, IceConnectionState, Input, Output, Rtc, RtcConfig};

use crate::remote_play::guest::run::{lan_ipv4, route_ipv6, set_socket_buffers};
use crate::remote_play::transport::stun::{self, NatKind};

/// Libellé du canal qui porte le flux de RetroArch.
pub const LABEL: &str = "netplay";
/// Invité : sans canal ouvert dans ce délai après la réponse, on passe au relais.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Hôte : une connexion sans canal ouvert est abandonnée après ce délai.
pub const HOST_IDLE: Duration = Duration::from_secs(15);
/// Durée maximale de la collecte STUN (en parallèle de la demande UPnP).
const STUN_TIMEOUT: Duration = Duration::from_millis(1500);
/// Lecture de RetroArch : une lecture = un message SCTP au plus de cette taille.
const CHUNK: usize = 16 * 1024;
/// Au-delà de ce volume en attente d'envoi, on cesse de lire RetroArch (il ralentit tout seul).
const HIGH_WATER: usize = 1024 * 1024;
/// Délai de lecture des sockets : seulement le temps de voir une fermeture (piège Windows du
/// `shutdown` qui ne réveille pas une lecture bloquée, cf. `gate::splice`).
const TCP_POLL: Duration = Duration::from_millis(250);
const UDP_POLL: Duration = Duration::from_millis(100);
/// Lien coupé (ICE `Disconnected`) depuis ce délai : la partie est finie pour ce joueur.
const LOST_AFTER: Duration = Duration::from_secs(10);
/// Une fermeture propre attend au plus ce délai que les derniers octets partent.
const FLUSH_TIMEOUT: Duration = Duration::from_secs(2);
/// Puis l'annonce de fin a ce délai pour parvenir à l'autre bout.
const CLOSE_GRACE: Duration = Duration::from_secs(1);
/// Annonce de fin du flux : seul message texte du canal (les données de RetroArch sont binaires).
const EOF: &[u8] = b"eof";
const SOCKET_BUFFER: i32 = 1024 * 1024;
/// Offre ou réponse SDP la plus longue acceptée (candidats compris).
pub const SDP_MAX: usize = 6 * 1024;

/// Où chercher les candidats.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Network {
    /// 127.0.0.1 seulement (essais sur ce PC).
    Loopback,
    /// Adresse IPv4 locale, IPv6 globale, adresses publiques vues par STUN, port UDP ouvert sur
    /// la box (UPnP) si `upnp`.
    Internet { stun: Vec<String>, upnp: bool },
}

/// Chemin retenu par ICE, montré dans le salon.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UdpKind {
    /// Même réseau local.
    Lan,
    /// IPv6 de bout en bout, sans NAT.
    Ipv6,
    /// IPv4 à travers les NAT (perçage).
    Ipv4,
}

/// Classe la paire retenue d'après l'adresse distante.
pub fn classify(remote: SocketAddr) -> UdpKind {
    let ip = remote.ip().to_canonical();
    if super::gate::is_lan(ip) {
        UdpKind::Lan
    } else if ip.is_ipv6() {
        UdpKind::Ipv6
    } else {
        UdpKind::Ipv4
    }
}

/// NAT vu par STUN pour chaque famille (diagnostic d'un échec, jamais d'adresse).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Nat {
    pub v4: Option<NatKind>,
    pub v6: Option<NatKind>,
}

impl Nat {
    /// Perçage peu probable : NAT symétrique en IPv4 et pas d'IPv6 ouverte.
    pub fn hard(&self) -> bool {
        self.v4 == Some(NatKind::Symmetric) && self.v6 != Some(NatKind::Open)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinkEvent {
    /// Canal ouvert : le flux de RetroArch peut passer.
    Connected(UdpKind),
    /// Mise à jour du chemin et de l'aller-retour (statistiques de str0m, chaque seconde).
    Path { kind: UdpKind, rtt_ms: Option<u32> },
    /// Fin de la connexion. `connected` : le canal s'était ouvert.
    Closed { connected: bool },
}

#[cfg(not(target_os = "android"))]
type Mapping = crate::remote_play::transport::portmap::PortMapping;
#[cfg(target_os = "android")]
type Mapping = ();

struct Bound {
    socket: UdpSocket,
    local: SocketAddr,
}

/// Sockets ouvertes et candidats à annoncer.
struct Gathered {
    sockets: Vec<Bound>,
    candidates: Vec<Candidate>,
    nat: Nat,
    mapping: Option<Mapping>,
}

fn bind(ip: IpAddr) -> Result<Bound, String> {
    let socket = UdpSocket::bind((ip, 0)).map_err(|e| format!("socket UDP : {e}"))?;
    let local = socket.local_addr().map_err(|e| e.to_string())?;
    set_socket_buffers(&socket, SOCKET_BUFFER);
    Ok(Bound { socket, local })
}

fn gather(network: &Network) -> Result<Gathered, String> {
    let (servers, upnp) = match network {
        Network::Loopback => {
            let b = bind(IpAddr::V4(Ipv4Addr::LOCALHOST))?;
            let c = Candidate::host(b.local, "udp").map_err(|e| e.to_string())?;
            return Ok(Gathered { sockets: vec![b], candidates: vec![c], nat: Nat::default(), mapping: None });
        }
        Network::Internet { stun, upnp } => (stun.clone(), *upnp),
    };
    let mut sockets = Vec::new();
    if let Some(ip) = lan_ipv4() {
        sockets.push(bind(IpAddr::V4(ip))?);
    }
    if let Some(ip) = route_ipv6() {
        if let Ok(b) = bind(IpAddr::V6(ip)) {
            sockets.push(b);
        }
    }
    if sockets.is_empty() {
        return Err("aucune connexion réseau".into());
    }
    let local_v4 = sockets.iter().find_map(|b| match b.local {
        SocketAddr::V4(a) => Some(a),
        SocketAddr::V6(_) => None,
    });
    // la box est interrogée pendant STUN (même durée au plus), jamais en plus
    let (gathered, mapping): (Vec<stun::Gathered>, Option<Mapping>) = thread::scope(|scope| {
        let mapping = scope.spawn(move || map_udp(upnp, local_v4));
        let jobs: Vec<_> = sockets
            .iter()
            .map(|b| {
                let servers = servers.clone();
                scope.spawn(move || stun::gather(&b.socket, &stun::resolve(&servers, b.local.is_ipv6()), STUN_TIMEOUT))
            })
            .collect();
        let gathered = jobs.into_iter().map(|j| j.join().unwrap_or_default()).collect();
        (gathered, mapping.join().ok().flatten())
    });
    let mut candidates = Vec::new();
    for b in &sockets {
        if let Ok(c) = Candidate::host(b.local, "udp") {
            candidates.push(c);
        }
    }
    let mut publics: Vec<(SocketAddr, SocketAddr)> = Vec::new();
    #[cfg(not(target_os = "android"))]
    if let (Some(m), Some(local)) = (&mapping, local_v4) {
        publics.push((m.external, SocketAddr::V4(local)));
    }
    let mut nat = Nat::default();
    for (b, g) in sockets.iter().zip(&gathered) {
        for public in g.reflexive() {
            if public != b.local && !publics.iter().any(|(p, _)| *p == public) {
                publics.push((public, b.local));
            }
        }
        if b.local.is_ipv4() {
            nat.v4 = Some(g.nat());
        } else {
            nat.v6 = Some(g.nat());
        }
    }
    for (public, base) in publics {
        if let Ok(c) = Candidate::server_reflexive(public, base, "udp") {
            candidates.push(c);
        }
    }
    Ok(Gathered { sockets, candidates, nat, mapping })
}

#[cfg(not(target_os = "android"))]
fn map_udp(upnp: bool, local: Option<std::net::SocketAddrV4>) -> Option<Mapping> {
    use crate::remote_play::transport::portmap;
    match (upnp, local) {
        (true, Some(local)) => match portmap::map_udp(local) {
            (portmap::PortMapState::Mapped, m) => m,
            _ => None,
        },
        _ => None,
    }
}

#[cfg(target_os = "android")]
fn map_udp(_upnp: bool, _local: Option<std::net::SocketAddrV4>) -> Option<Mapping> {
    None
}

fn new_rtc() -> Rtc {
    RtcConfig::new()
        // l'aller-retour de la paire ICE retenue est montré dans le salon
        .set_stats_interval(Some(Duration::from_secs(1)))
        .set_sctp_max_buffered_amount(HIGH_WATER)
        .build(Instant::now())
}

/// Invité : offre prête, en attente de la réponse de l'hôte.
pub struct Offer {
    rtc: Rtc,
    pending: SdpPendingOffer,
    gathered: Gathered,
    sdp: String,
}

impl Offer {
    pub fn new(network: &Network) -> Result<Offer, String> {
        let gathered = gather(network)?;
        let mut rtc = new_rtc();
        for c in &gathered.candidates {
            rtc.add_local_candidate(c.clone());
        }
        let mut api = rtc.sdp_api();
        api.add_channel_with_config(ChannelConfig { label: LABEL.into(), ordered: true, reliability: Reliability::Reliable, ..Default::default() });
        let (offer, pending) = api.apply().ok_or("offre SDP vide")?;
        let sdp = offer.to_sdp_string();
        if sdp.len() > SDP_MAX {
            return Err("offre trop longue".into());
        }
        Ok(Offer { rtc, pending, gathered, sdp })
    }

    pub fn sdp(&self) -> &str {
        &self.sdp
    }

    pub fn nat(&self) -> Nat {
        self.gathered.nat
    }

    /// Réponse de l'hôte : lance la boucle et l'écoute locale où RetroArch se connectera.
    pub fn accept(mut self, answer: &str) -> Result<(Link, Receiver<LinkEvent>), String> {
        if answer.len() > SDP_MAX {
            return Err("réponse trop longue".into());
        }
        let parsed = SdpAnswer::from_sdp_string(answer).map_err(|e| format!("réponse illisible : {e}"))?;
        self.rtc.sdp_api().accept_answer(self.pending, parsed).map_err(|e| format!("réponse refusée : {e}"))?;
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|e| format!("écoute locale : {e}"))?;
        start(self.rtc, self.gathered, Side::Guest(listener), CONNECT_TIMEOUT)
    }
}

/// Hôte : répond à l'offre d'un invité. Le canal ouvert, la boucle se connecte à
/// `127.0.0.1:<retroarch_port>`.
pub fn answer(network: &Network, offer: &str, retroarch_port: u16) -> Result<(Link, String, Receiver<LinkEvent>), String> {
    if offer.len() > SDP_MAX {
        return Err("offre trop longue".into());
    }
    let parsed = SdpOffer::from_sdp_string(offer).map_err(|e| format!("offre illisible : {e}"))?;
    let gathered = gather(network)?;
    let mut rtc = new_rtc();
    for c in &gathered.candidates {
        rtc.add_local_candidate(c.clone());
    }
    let answer = rtc.sdp_api().accept_offer(parsed).map_err(|e| format!("offre refusée : {e}"))?.to_sdp_string();
    if answer.len() > SDP_MAX {
        return Err("réponse trop longue".into());
    }
    let (link, events) = start(rtc, gathered, Side::Host(retroarch_port), HOST_IDLE)?;
    Ok((link, answer, events))
}

enum Side {
    /// Écoute locale où RetroArch invité se connecte.
    Guest(TcpListener),
    /// Port du RetroArch hôte.
    Host(u16),
}

enum Msg {
    Udp { source: SocketAddr, destination: SocketAddr, data: Vec<u8> },
    Tcp(Vec<u8>),
    TcpEnd,
    Accepted(TcpStream),
    Stop,
}

/// Connexion vivante. La détruire la ferme (et coupe la connexion TCP de RetroArch).
pub struct Link {
    tx: Sender<Msg>,
    stop: Arc<AtomicBool>,
    local_port: Option<u16>,
    nat: Nat,
    _mapping: Option<Mapping>,
}

impl Link {
    /// Invité : port de `127.0.0.1` où lancer RetroArch (`--connect=127.0.0.1 --port=<p>`).
    pub fn local_port(&self) -> Option<u16> {
        self.local_port
    }

    pub fn nat(&self) -> Nat {
        self.nat
    }

    pub fn close(self) {}
}

impl Drop for Link {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = self.tx.send(Msg::Stop);
    }
}

fn start(rtc: Rtc, gathered: Gathered, side: Side, timeout: Duration) -> Result<(Link, Receiver<LinkEvent>), String> {
    let Gathered { sockets, nat, mapping, .. } = gathered;
    let (tx, rx) = mpsc::channel::<Msg>();
    let (etx, erx) = mpsc::channel::<LinkEvent>();
    let stop = Arc::new(AtomicBool::new(false));
    for b in &sockets {
        spawn_udp_reader(b.socket.try_clone().map_err(|e| e.to_string())?, b.local, tx.clone(), stop.clone())?;
    }
    let (local_port, target) = match side {
        Side::Guest(listener) => {
            let port = listener.local_addr().map_err(|e| e.to_string())?.port();
            spawn_acceptor(listener, tx.clone(), stop.clone())?;
            (Some(port), None)
        }
        Side::Host(port) => (None, Some(port)),
    };
    let queued = Arc::new(AtomicUsize::new(0));
    let (loop_tx, loop_stop) = (tx.clone(), stop.clone());
    thread::Builder::new()
        .name("netplay-udp".into())
        .spawn(move || {
            let connected = run(rtc, rx, loop_tx, &sockets, target, timeout, &etx, &loop_stop, &queued);
            loop_stop.store(true, Ordering::SeqCst);
            let _ = etx.send(LinkEvent::Closed { connected });
        })
        .map_err(|e| e.to_string())?;
    Ok((Link { tx, stop, local_port, nat, _mapping: mapping }, erx))
}

fn spawn_udp_reader(socket: UdpSocket, local: SocketAddr, tx: Sender<Msg>, stop: Arc<AtomicBool>) -> Result<(), String> {
    socket.set_read_timeout(Some(UDP_POLL)).map_err(|e| e.to_string())?;
    thread::Builder::new()
        .name("netplay-udp-rx".into())
        .spawn(move || {
            let mut buf = vec![0u8; 2048];
            while !stop.load(Ordering::Relaxed) {
                match socket.recv_from(&mut buf) {
                    Ok((n, source)) => {
                        if tx.send(Msg::Udp { source, destination: local, data: buf[..n].to_vec() }).is_err() {
                            return;
                        }
                    }
                    // Windows signale par WSAECONNRESET le « port injoignable » d'un envoi précédent : sans gravité
                    Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut | io::ErrorKind::ConnectionReset | io::ErrorKind::Interrupted) => {}
                    Err(_) => return,
                }
            }
        })
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Invité : accepte **une** connexion de la machine elle-même (RetroArch).
fn spawn_acceptor(listener: TcpListener, tx: Sender<Msg>, stop: Arc<AtomicBool>) -> Result<(), String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    thread::Builder::new()
        .name("netplay-udp-accept".into())
        .spawn(move || {
            while !stop.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((stream, peer)) if peer.ip().is_loopback() => {
                        let _ = stream.set_nonblocking(false);
                        let _ = tx.send(Msg::Accepted(stream));
                        return;
                    }
                    Ok((stream, _)) => {
                        let _ = stream.shutdown(Shutdown::Both);
                    }
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(20)),
                    Err(_) => return,
                }
            }
        })
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Côté TCP de la connexion : un fil lit RetroArch vers la boucle, un fil écrit vers RetroArch.
struct Pipe {
    stream: TcpStream,
    out: Sender<Vec<u8>>,
}

impl Pipe {
    fn attach(stream: TcpStream, tx: Sender<Msg>, stop: Arc<AtomicBool>, queued: Arc<AtomicUsize>) -> io::Result<Pipe> {
        stream.set_nodelay(true)?;
        stream.set_read_timeout(Some(TCP_POLL))?;
        let mut reader = stream.try_clone()?;
        let mut writer = stream.try_clone()?;
        let (out, out_rx) = mpsc::channel::<Vec<u8>>();
        thread::Builder::new().name("netplay-udp-tcp-rx".into()).spawn(move || {
            let mut buf = vec![0u8; CHUNK];
            'read: while !stop.load(Ordering::Relaxed) {
                // contre-pression : RetroArch attend tant que le lien n'a pas écoulé l'arriéré
                while queued.load(Ordering::Relaxed) > HIGH_WATER {
                    if stop.load(Ordering::Relaxed) {
                        break 'read;
                    }
                    thread::sleep(Duration::from_millis(2));
                }
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        queued.fetch_add(n, Ordering::Relaxed);
                        if tx.send(Msg::Tcp(buf[..n].to_vec())).is_err() {
                            return;
                        }
                    }
                    Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut | io::ErrorKind::Interrupted) => {}
                    Err(_) => break,
                }
            }
            let _ = tx.send(Msg::TcpEnd);
        })?;
        thread::Builder::new().name("netplay-udp-tcp-tx".into()).spawn(move || {
            for data in out_rx {
                if writer.write_all(&data).is_err() {
                    break;
                }
            }
            // file vidée (ou RetroArch parti) : fin de la connexion
            let _ = writer.shutdown(Shutdown::Both);
        })?;
        Ok(Pipe { stream, out })
    }

    fn send(&self, data: Vec<u8>) {
        let _ = self.out.send(data);
    }

    /// Fin : ce qui est en file part encore vers RetroArch, puis la connexion est fermée.
    fn finish(self) {
        drop(self.out);
        drop(self.stream);
    }
}

fn transmit(sockets: &[Bound], source: SocketAddr, destination: SocketAddr, data: &[u8]) {
    if let Some(b) = sockets.iter().find(|b| b.local == source) {
        let _ = b.socket.send_to(data, destination);
    }
}

/// Boucle d'une connexion. Renvoie vrai si le canal s'est ouvert.
#[allow(clippy::too_many_arguments)]
fn run(
    mut rtc: Rtc,
    rx: Receiver<Msg>,
    tx: Sender<Msg>,
    sockets: &[Bound],
    target: Option<u16>,
    timeout: Duration,
    events: &Sender<LinkEvent>,
    stop: &Arc<AtomicBool>,
    queued: &Arc<AtomicUsize>,
) -> bool {
    let started = Instant::now();
    let mut channel: Option<ChannelId> = None;
    let mut opened = false;
    let mut remote: Option<SocketAddr> = None;
    let mut kind: Option<UdpKind> = None;
    let mut pending: VecDeque<Vec<u8>> = VecDeque::new();
    let mut pending_bytes = 0usize;
    let mut pipe: Option<Pipe> = None;
    let mut waiting: Option<TcpStream> = None;
    // canal → TCP reçu avant que RetroArch soit branché
    let mut early: Vec<Vec<u8>> = Vec::new();
    let mut flush_until: Option<Instant> = None;
    let mut closing_until: Option<Instant> = None;
    let mut lost_since: Option<Instant> = None;
    let mut next = Instant::now();

    let attach = |stream: TcpStream, early: &mut Vec<Vec<u8>>| -> Option<Pipe> {
        let p = Pipe::attach(stream, tx.clone(), stop.clone(), queued.clone()).ok()?;
        for data in early.drain(..) {
            p.send(data);
        }
        Some(p)
    };

    'main: loop {
        let now = Instant::now();
        if now >= next && rtc.handle_input(Input::Timeout(now)).is_err() {
            break;
        }
        loop {
            match rtc.poll_output() {
                Ok(Output::Timeout(t)) => {
                    next = t;
                    break;
                }
                Ok(Output::Transmit(t)) => transmit(sockets, t.source, t.destination, &t.contents),
                Ok(Output::Event(e)) => match e {
                    Event::ChannelOpen(id, label) if label == LABEL && channel.is_none() => {
                        channel = Some(id);
                        opened = true;
                        let k = remote.map(classify).unwrap_or(UdpKind::Ipv4);
                        kind = Some(k);
                        let _ = events.send(LinkEvent::Connected(k));
                        match target {
                            // hôte : RetroArch local, qui écoute déjà
                            Some(port) => match super::gate::connect_local(port, &[]) {
                                Ok(s) => pipe = attach(s, &mut early),
                                Err(_) => break 'main,
                            },
                            None => {
                                if let Some(s) = waiting.take() {
                                    pipe = attach(s, &mut early);
                                }
                            }
                        }
                    }
                    // fin du flux annoncée par l'autre bout (seul message texte du canal)
                    Event::ChannelData(d) if Some(d.id) == channel && !d.binary => {
                        if d.data == EOF {
                            break 'main;
                        }
                    }
                    Event::ChannelData(d) if Some(d.id) == channel => match &pipe {
                        Some(p) => p.send(d.data),
                        None => early.push(d.data),
                    },
                    Event::ChannelClose(id) if Some(id) == channel => break 'main,
                    Event::IceConnectionStateChange(IceConnectionState::Disconnected) => {
                        // str0m peut passer par `Disconnected` avant toute connexion : seule une
                        // coupure après l'ouverture compte
                        if opened {
                            lost_since.get_or_insert(now);
                        }
                    }
                    Event::IceConnectionStateChange(IceConnectionState::Connected | IceConnectionState::Completed) => lost_since = None,
                    Event::PeerStats(s) => {
                        if let Some(pair) = s.selected_candidate_pair {
                            let k = classify(pair.remote.addr);
                            kind = Some(k);
                            let rtt_ms = pair.current_round_trip_time.or(s.rtt).map(|d| d.as_millis().min(u32::MAX as u128) as u32);
                            if opened {
                                let _ = events.send(LinkEvent::Path { kind: k, rtt_ms });
                            }
                        }
                    }
                    _ => {}
                },
                Err(_) => break 'main,
            }
        }

        // RetroArch → canal
        let mut wrote = false;
        let mut buffered = 0;
        if let Some(id) = channel {
            if let Some(mut ch) = rtc.channel(id) {
                while let Some(front) = pending.front() {
                    match ch.write(true, front) {
                        Ok(true) => {
                            pending_bytes -= front.len();
                            pending.pop_front();
                            wrote = true;
                        }
                        _ => break,
                    }
                }
                buffered = ch.buffered_amount();
            }
        }
        queued.store(pending_bytes + buffered, Ordering::Relaxed);
        if wrote {
            continue;
        }

        if stop.load(Ordering::Relaxed) {
            break;
        }
        if !opened && started.elapsed() > timeout {
            break;
        }
        if lost_since.is_some_and(|t| t.elapsed() > LOST_AFTER) {
            break;
        }
        if let Some(until) = closing_until {
            // fin annoncée : on attend son accusé (plus rien en file) ou ce délai. Une fermeture du
            // canal ne suffirait pas : str0m la signale ici avant de l'avoir envoyée.
            if buffered == 0 || Instant::now() > until {
                break;
            }
        } else if let Some(until) = flush_until {
            // RetroArch a fermé : on attend que tout soit parti, puis on annonce la fin
            if (pending.is_empty() && buffered == 0) || Instant::now() > until {
                let Some(mut ch) = channel.and_then(|id| rtc.channel(id)) else { break };
                if !matches!(ch.write(false, EOF), Ok(true)) {
                    break;
                }
                closing_until = Some(Instant::now() + CLOSE_GRACE);
                continue;
            }
        }

        let wait = next.saturating_duration_since(Instant::now()).min(Duration::from_millis(200));
        match rx.recv_timeout(wait) {
            Ok(Msg::Udp { source, destination, data }) => {
                if let Ok(contents) = data.as_slice().try_into() {
                    let input = Input::Receive(Instant::now(), Receive { proto: Protocol::Udp, source, destination, contents });
                    if rtc.accepts(&input) {
                        remote = Some(source);
                        let _ = rtc.handle_input(input);
                    }
                }
            }
            Ok(Msg::Tcp(data)) => {
                pending_bytes += data.len();
                pending.push_back(data);
            }
            Ok(Msg::TcpEnd) => {
                if !opened {
                    break;
                }
                flush_until.get_or_insert(Instant::now() + FLUSH_TIMEOUT);
            }
            Ok(Msg::Accepted(stream)) => {
                if opened && pipe.is_none() {
                    pipe = attach(stream, &mut early);
                } else {
                    waiting = Some(stream);
                }
            }
            Ok(Msg::Stop) | Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
    let _ = kind;
    if let Some(p) = pipe {
        p.finish();
    }
    if let Some(s) = waiting {
        let _ = s.shutdown(Shutdown::Both);
    }
    rtc.disconnect();
    opened
}

#[cfg(test)]
mod tests {
    use super::*;

    fn connect_pair(retroarch_port: u16) -> (Link, Receiver<LinkEvent>, Link, Receiver<LinkEvent>) {
        let offer = Offer::new(&Network::Loopback).unwrap();
        let (host, answer_sdp, host_events) = answer(&Network::Loopback, offer.sdp(), retroarch_port).unwrap();
        let (guest, guest_events) = offer.accept(&answer_sdp).unwrap();
        (guest, guest_events, host, host_events)
    }

    fn wait_connected(events: &Receiver<LinkEvent>) -> UdpKind {
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            match events.recv_timeout(Duration::from_millis(100)) {
                Ok(LinkEvent::Connected(k)) => return k,
                Ok(LinkEvent::Closed { .. }) => panic!("connexion fermée avant l'ouverture"),
                _ => {}
            }
        }
        panic!("canal jamais ouvert");
    }

    fn wait_closed(events: &Receiver<LinkEvent>) -> bool {
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            if let Ok(LinkEvent::Closed { connected }) = events.recv_timeout(Duration::from_millis(100)) {
                return connected;
            }
        }
        panic!("connexion jamais fermée");
    }

    /// Faux RetroArch hôte : renvoie chaque octet reçu.
    fn echo_server() -> (u16, thread::JoinHandle<usize>) {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let join = thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut total = 0;
            let mut buf = vec![0u8; 32 * 1024];
            loop {
                match s.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        total += n;
                        if s.write_all(&buf[..n]).is_err() {
                            break;
                        }
                    }
                }
            }
            total
        });
        (port, join)
    }

    #[test]
    fn classement_du_chemin() {
        assert_eq!(classify("192.168.1.20:5000".parse().unwrap()), UdpKind::Lan);
        assert_eq!(classify("[fd00::1]:5000".parse().unwrap()), UdpKind::Lan);
        assert_eq!(classify("88.12.34.56:5000".parse().unwrap()), UdpKind::Ipv4);
        assert_eq!(classify("[2a01:e0a::1]:5000".parse().unwrap()), UdpKind::Ipv6);
        assert_eq!(classify("[::ffff:88.12.34.56]:5000".parse().unwrap()), UdpKind::Ipv4);
        assert!(Nat { v4: Some(NatKind::Symmetric), v6: None }.hard());
        assert!(!Nat { v4: Some(NatKind::Symmetric), v6: Some(NatKind::Open) }.hard());
    }

    /// Les deux bouts du mandataire sur ce PC : 1 Mo aller-retour par le canal, puis fermeture de
    /// RetroArch invité propagée jusqu'au RetroArch hôte.
    #[test]
    fn mandataire_aller_retour_et_fermeture() {
        let (port, echo) = echo_server();
        let (guest, guest_events, host, host_events) = connect_pair(port);
        assert_eq!(wait_connected(&guest_events), UdpKind::Lan);
        assert_eq!(wait_connected(&host_events), UdpKind::Lan);

        let mut ra = TcpStream::connect((Ipv4Addr::LOCALHOST, guest.local_port().unwrap())).unwrap();
        ra.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
        let sent: Vec<u8> = (0..1024 * 1024u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8).collect();
        let mut writer = ra.try_clone().unwrap();
        let data = sent.clone();
        let w = thread::spawn(move || writer.write_all(&data).unwrap());
        let mut got = vec![0u8; sent.len()];
        ra.read_exact(&mut got).unwrap();
        w.join().unwrap();
        assert!(got == sent, "flux altéré");

        // RetroArch invité se ferme : le RetroArch hôte voit la fin, les deux connexions se ferment
        ra.shutdown(Shutdown::Both).unwrap();
        assert_eq!(echo.join().unwrap(), sent.len());
        assert!(wait_closed(&guest_events));
        assert!(wait_closed(&host_events));
        drop((guest, host));
    }

    /// Fermeture côté hôte (RetroArch hôte quitte) : RetroArch invité voit la connexion fermée.
    #[test]
    fn fermeture_cote_hote() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            s.write_all(b"RANP").unwrap();
            thread::sleep(Duration::from_millis(200));
            // fin de partie
        });
        let (guest, guest_events, host, host_events) = connect_pair(port);
        wait_connected(&guest_events);
        let mut ra = TcpStream::connect((Ipv4Addr::LOCALHOST, guest.local_port().unwrap())).unwrap();
        ra.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        let mut head = [0u8; 4];
        ra.read_exact(&mut head).unwrap();
        assert_eq!(&head, b"RANP");
        server.join().unwrap();
        let mut rest = Vec::new();
        // fin du flux : 0 octet lu (ou coupure), jamais un blocage
        let _ = ra.read_to_end(&mut rest);
        assert!(rest.is_empty());
        assert!(wait_closed(&host_events));
        assert!(wait_closed(&guest_events));
        drop((guest, host));
    }

    /// Hôte fermé avant toute connexion : l'invité abandonne dans son délai, sans rester ouvert.
    #[test]
    fn invite_sans_hote() {
        let offer = Offer::new(&Network::Loopback).unwrap();
        let (host, answer_sdp, _host_events) = answer(&Network::Loopback, offer.sdp(), 9).unwrap();
        drop(host);
        let (guest, guest_events) = offer.accept(&answer_sdp).unwrap();
        // fermeture explicite : la boucle s'arrête sans attendre le délai
        drop(guest);
        assert!(!wait_closed(&guest_events));
    }

    #[test]
    fn sdp_trop_longs_refuses() {
        let huge = "v=0\r\n".repeat(SDP_MAX);
        assert!(answer(&Network::Loopback, &huge, 9).is_err());
        let offer = Offer::new(&Network::Loopback).unwrap();
        assert!(offer.sdp().len() <= SDP_MAX);
        assert!(offer.accept(&huge).is_err());
    }
}
