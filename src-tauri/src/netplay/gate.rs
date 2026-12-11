//! Porte de l'hôte et sonde de l'invité (`docs/ONLINE-MULTIPLAYER.md` §8.2, protocole du relais §1.6).
//!
//! La porte écoute en TCP (IPv4 et IPv6) sur un port pris au hasard, l'ouvre sur la box par UPnP si
//! demandé, et pour chaque connexion lit au plus 4 octets :
//! - `IBXP` + jeton + compte : sonde d'un iBox invité, réponse `IBXO` si le jeton est bon, puis fermeture ;
//! - tout autre début (`RANP`, l'en-tête de RetroArch) : recopie octet pour octet, début compris, vers
//!   le RetroArch local (`127.0.0.1:<port>`), `TCP_NODELAY` des deux côtés, aucune autre inspection.
//!
//! Si demandé, la porte ouvre aussi une session sur le relais de libretro (`relay.rs`) en même
//! temps que l'UPnP ; sans relais (module retiré, ou `relay::open` qui rend None), tout le reste marche.
//!
//! Aucune adresse, aucun jeton n'est écrit dans les journaux (§11).

use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use super::relay::{self, RelayEvent, RelaySession};
use super::types::{RelayInfo, RouteKind};

/// Début d'une sonde d'iBox invité : `IBXP` + 16 octets de jeton + 16 octets d'identifiant de compte (UUID).
pub const PROBE_MAGIC: &[u8; 4] = b"IBXP";
/// Réponse de la porte à une sonde dont le jeton est bon.
pub const PROBE_OK: &[u8; 4] = b"IBXO";
/// En-tête d'un client RetroArch (`NETPLAY_MAGIC`).
pub const RETROARCH_MAGIC: &[u8; 4] = b"RANP";
/// Relais de libretro.
pub const RELAY_SESSION: &[u8; 4] = b"RATS";
pub const RELAY_LINK: &[u8; 4] = b"RATL";
pub const RELAY_ADDR: &[u8; 4] = b"RATA";
pub const RELAY_PING: &[u8; 4] = b"RATP";
/// Serveurs de relais connus (`netplay_mitm_server_list`, 1.22.2).
pub const RELAY_SERVERS: [&str; 4] = ["nyc", "madrid", "saopaulo", "singapore"];

/// Délai pour recevoir les premiers octets d'une connexion (un client RetroArch envoie son en-tête
/// dès la connexion, une sonde aussi).
const FIRST_BYTES_TIMEOUT: Duration = Duration::from_secs(3);
/// Écoute non bloquante : la fermeture de la porte est vue en au plus ce délai.
const ACCEPT_POLL: Duration = Duration::from_millis(25);
const LOCAL_CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
/// Sonde : une adresse locale qui répond juste après une adresse Internet est préférée.
const LAN_GRACE: Duration = Duration::from_millis(40);
const LISTEN_POLL: Duration = Duration::from_millis(100);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GateOptions {
    /// Port local où RetroArch hôte écoute (`--port`).
    pub retroarch_port: u16,
    pub probe_token: [u8; 16],
    /// Ouvrir le port de la porte sur la box (UPnP).
    pub upnp: bool,
    /// Ouvrir une session sur le relais de libretro.
    pub relay: bool,
}

/// Ce que la porte a pu ouvrir.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Opened {
    /// Adresses à mettre dans le ticket (`ip:port`, `[ipv6]:port`), réseau local d'abord.
    pub direct: Vec<String>,
    pub relay: Option<RelayInfo>,
    /// Port ouvert sur la box par UPnP.
    pub upnp_mapped: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GateEvent {
    /// Sonde valide d'un iBox invité.
    Probed { account_id: String, peer: IpAddr },
    /// Client RetroArch entré, directement ou par le relais.
    Connected { id: u64, via: RouteKind, peer: Option<IpAddr> },
    Closed { id: u64 },
    /// Session de relais perdue (les connexions déjà établies continuent).
    RelayLost,
}

/// État partagé entre la porte et ses fils.
struct Shared {
    retroarch_port: u16,
    probe_token: [u8; 16],
    stop: AtomicBool,
    next_id: AtomicU64,
    /// Connexions recopiées en cours (extrémités dupliquées, pour tout couper à la fermeture).
    links: Mutex<HashMap<u64, [TcpStream; 2]>>,
    /// Connexions relayées en cours (tenues par la session de relais).
    relayed: AtomicUsize,
    events: Sender<GateEvent>,
}

impl Shared {
    fn links(&self) -> MutexGuard<'_, HashMap<u64, [TcpStream; 2]>> {
        self.links.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Porte ouverte ; refermée (port UPnP, relais, connexions) par [`Gate::close`] ou à la destruction.
pub struct Gate {
    shared: Arc<Shared>,
    port: u16,
    accept: Vec<JoinHandle<()>>,
    relay: Option<RelaySession>,
    /// Port ouvert sur la box, refermé à la destruction.
    #[cfg(not(target_os = "android"))]
    _mapping: Option<crate::remote_play::transport::portmap::PortMapping>,
}

impl Gate {
    pub fn open(options: GateOptions) -> Result<(Gate, Opened, Receiver<GateEvent>), String> {
        Self::open_with(options, relay::open)
    }

    /// [`Gate::open`] avec l'ouverture du relais fournie (essais avec un faux relais).
    pub(crate) fn open_with<F>(options: GateOptions, open_relay: F) -> Result<(Gate, Opened, Receiver<GateEvent>), String>
    where
        F: FnOnce(u16, Sender<RelayEvent>) -> Option<RelaySession> + Send + 'static,
    {
        let (listeners, port, has_v6) = bind_listeners().map_err(|e| format!("porte : écoute TCP impossible ({e})"))?;
        let (tx, rx) = mpsc::channel();
        let shared = Arc::new(Shared {
            retroarch_port: options.retroarch_port,
            probe_token: options.probe_token,
            stop: AtomicBool::new(false),
            next_id: AtomicU64::new(1),
            links: Mutex::new(HashMap::new()),
            relayed: AtomicUsize::new(0),
            events: tx,
        });
        let mut accept = Vec::new();
        for listener in listeners {
            listener.set_nonblocking(true).map_err(|e| format!("porte : {e}"))?;
            let shared = shared.clone();
            accept.push(thread::spawn(move || accept_loop(listener, shared)));
        }

        // relais en parallèle de l'UPnP (chacun peut prendre quelques secondes)
        let relay_job = options.relay.then(|| {
            let (rtx, rrx) = mpsc::channel();
            let port = options.retroarch_port;
            (thread::spawn(move || open_relay(port, rtx)), rrx)
        });

        // réseau local d'abord, puis IPv6 globale, puis IPv4 publique de la box si le port y est ouvert
        let lan = crate::remote_play::guest::run::lan_ipv4();
        let mut direct = Vec::new();
        if let Some(ip) = lan {
            direct.push(SocketAddr::new(IpAddr::V4(ip), port).to_string());
        }
        if has_v6 {
            if let Some(ip) = crate::remote_play::guest::run::route_ipv6() {
                direct.push(SocketAddr::new(IpAddr::V6(ip), port).to_string());
            }
        }
        let mut upnp_mapped = false;
        #[cfg(not(target_os = "android"))]
        let mapping = match (options.upnp, lan) {
            (true, Some(ip)) => {
                use crate::remote_play::transport::portmap;
                let (state, mapping) = portmap::map_tcp(std::net::SocketAddrV4::new(ip, port));
                if let (portmap::PortMapState::Mapped, Some(m)) = (state, &mapping) {
                    upnp_mapped = true;
                    direct.push(m.external.to_string());
                }
                mapping
            }
            _ => None,
        };

        let relay = relay_job.and_then(|(job, rrx)| {
            let session = job.join().ok().flatten()?;
            let shared = shared.clone();
            thread::spawn(move || relay_events(rrx, shared));
            Some(session)
        });
        let relay_info = relay.as_ref().map(|r| r.info.clone());

        let gate = Gate {
            shared,
            port,
            accept,
            relay,
            #[cfg(not(target_os = "android"))]
            _mapping: mapping,
        };
        Ok((gate, Opened { direct, relay: relay_info, upnp_mapped }, rx))
    }

    /// Port TCP local de la porte (le même en IPv4 et en IPv6).
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Connexions RetroArch en cours.
    pub fn connections(&self) -> usize {
        self.shared.links().len() + self.shared.relayed.load(Ordering::SeqCst)
    }

    pub fn close(self) {}

    fn shut(&mut self) {
        self.shared.stop.store(true, Ordering::SeqCst);
        if let Some(relay) = self.relay.take() {
            relay.close();
        }
        for (_, ends) in self.shared.links().drain() {
            for end in ends {
                let _ = end.shutdown(Shutdown::Both);
            }
        }
        for handle in self.accept.drain(..) {
            let _ = handle.join();
        }
    }
}

impl Drop for Gate {
    fn drop(&mut self) {
        self.shut();
    }
}

/// Traduit les événements du relais (numéros de lien propres à la session) en événements de la porte.
fn relay_events(events: Receiver<RelayEvent>, shared: Arc<Shared>) {
    let mut ids = HashMap::new();
    for event in events {
        match event {
            RelayEvent::Linked { id, peer } => {
                let gid = shared.next_id.fetch_add(1, Ordering::SeqCst);
                ids.insert(id, gid);
                shared.relayed.fetch_add(1, Ordering::SeqCst);
                let _ = shared.events.send(GateEvent::Connected { id: gid, via: RouteKind::Relay, peer });
            }
            RelayEvent::Unlinked { id } => {
                if let Some(gid) = ids.remove(&id) {
                    shared.relayed.fetch_sub(1, Ordering::SeqCst);
                    let _ = shared.events.send(GateEvent::Closed { id: gid });
                }
            }
            RelayEvent::Lost => {
                let _ = shared.events.send(GateEvent::RelayLost);
            }
        }
    }
}

/// IPv6 (toutes interfaces) et IPv4 (toutes interfaces) sur un même port pris au hasard. Sous
/// Windows, la socket IPv6 n'accepte que l'IPv6 : les deux coexistent. Sous Linux, elle accepte
/// aussi l'IPv4 (adresses `::ffff:a.b.c.d`) et l'IPv4 seule ne peut plus prendre le port : la
/// socket IPv6 suffit. Sans IPv6 : IPv4 seule.
fn bind_listeners() -> io::Result<(Vec<TcpListener>, u16, bool)> {
    for _ in 0..8 {
        let Ok(v6) = TcpListener::bind((Ipv6Addr::UNSPECIFIED, 0)) else { break };
        let port = v6.local_addr()?.port();
        match TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)) {
            Ok(v4) => return Ok((vec![v4, v6], port, true)),
            // port déjà pris en IPv4 par un autre programme : autre tirage
            Err(_) if cfg!(windows) => continue,
            Err(_) => return Ok((vec![v6], port, true)),
        }
    }
    let v4 = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0))?;
    let port = v4.local_addr()?.port();
    Ok((vec![v4], port, false))
}

fn accept_loop(listener: TcpListener, shared: Arc<Shared>) {
    while !shared.stop.load(Ordering::SeqCst) {
        match listener.accept() {
            Ok((stream, peer)) => {
                let shared = shared.clone();
                thread::spawn(move || handle(stream, peer, shared));
            }
            Err(_) => thread::sleep(ACCEPT_POLL),
        }
    }
}

fn handle(mut stream: TcpStream, peer: SocketAddr, shared: Arc<Shared>) {
    // la socket acceptée hérite du mode non bloquant de l'écoute sous Windows
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(FIRST_BYTES_TIMEOUT));
    let peer_ip = peer.ip().to_canonical();
    let mut head = [0u8; 4];
    let n = read_up_to(&mut stream, &mut head);
    if n == 4 && head == *PROBE_MAGIC {
        answer_probe(stream, peer_ip, &shared);
        return;
    }
    // rien reçu, ou un début de sonde coupé : on ferme
    if n == 0 || PROBE_MAGIC.starts_with(&head[..n]) {
        return;
    }
    let _ = stream.set_read_timeout(None);
    forward(&shared, stream, &head[..n], route_of(peer_ip), Some(peer_ip));
}

/// Lit jusqu'à remplir `buf`, s'arrête à la fin du flux ou au délai. Renvoie le nombre d'octets lus.
fn read_up_to(stream: &mut TcpStream, buf: &mut [u8]) -> usize {
    let mut n = 0;
    while n < buf.len() {
        match stream.read(&mut buf[n..]) {
            Ok(0) | Err(_) => break,
            Ok(k) => n += k,
        }
    }
    n
}

fn answer_probe(mut stream: TcpStream, peer: IpAddr, shared: &Shared) {
    let mut rest = [0u8; 32];
    if stream.read_exact(&mut rest).is_err() {
        return;
    }
    // comparaison en temps constant
    let diff = rest[..16].iter().zip(shared.probe_token.iter()).fold(0u8, |acc, (a, b)| acc | (a ^ b));
    if diff != 0 {
        return;
    }
    if stream.write_all(PROBE_OK).is_ok() {
        let _ = shared.events.send(GateEvent::Probed { account_id: uuid_string(&rest[16..]), peer });
    }
    let _ = stream.shutdown(Shutdown::Both);
}

/// Recopie `outside` (début déjà lu compris) vers le RetroArch local et la compte jusqu'à sa fin.
fn forward(shared: &Arc<Shared>, outside: TcpStream, prefix: &[u8], via: RouteKind, peer: Option<IpAddr>) {
    let Ok(inside) = connect_local(shared.retroarch_port, prefix) else {
        let _ = outside.shutdown(Shutdown::Both);
        return;
    };
    let id = shared.next_id.fetch_add(1, Ordering::SeqCst);
    let (Ok(o), Ok(i)) = (outside.try_clone(), inside.try_clone()) else { return };
    // verrou tenu jusqu'au départ des fils : `Closed` ne peut pas précéder `Connected`, et une
    // fermeture de la porte en même temps voit la connexion
    let mut links = shared.links();
    if shared.stop.load(Ordering::SeqCst) {
        let _ = outside.shutdown(Shutdown::Both);
        let _ = inside.shutdown(Shutdown::Both);
        return;
    }
    links.insert(id, [o, i]);
    let _ = shared.events.send(GateEvent::Connected { id, via, peer });
    let done = shared.clone();
    splice(outside, inside, move || {
        done.links().remove(&id);
        let _ = done.events.send(GateEvent::Closed { id });
    });
    drop(links);
}

/// Connexion au RetroArch local (IPv4, sinon IPv6), `TCP_NODELAY`, début déjà lu envoyé.
pub(crate) fn connect_local(port: u16, prefix: &[u8]) -> io::Result<TcpStream> {
    let v4 = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port);
    let v6 = SocketAddr::new(IpAddr::V6(Ipv6Addr::LOCALHOST), port);
    let mut stream = TcpStream::connect_timeout(&v4, LOCAL_CONNECT_TIMEOUT).or_else(|_| TcpStream::connect_timeout(&v6, LOCAL_CONNECT_TIMEOUT))?;
    stream.set_nodelay(true)?;
    stream.write_all(prefix)?;
    Ok(stream)
}

/// Recopie dans les deux sens ; quand un côté se ferme, les deux sont coupés et `on_close` est
/// appelé une fois les deux fils finis.
/// Délai de lecture des recopies : seulement le temps de voir une coupure, sans effet sur le jeu.
const SPLICE_POLL: Duration = Duration::from_millis(250);

pub(crate) fn splice(outside: TcpStream, inside: TcpStream, on_close: impl FnOnce() + Send + 'static) {
    // Sous Windows, `shutdown` venu d'un autre fil (fermeture de la porte ou du relais) ne réveille
    // pas une lecture déjà bloquée : une lecture à délai la relance, et la suivante voit la coupure.
    for s in [&outside, &inside] {
        let _ = s.set_nodelay(true);
        let _ = s.set_read_timeout(Some(SPLICE_POLL));
    }
    let remaining = Arc::new(AtomicUsize::new(2));
    let on_close = Arc::new(Mutex::new(Some(on_close)));
    let pump = move |mut from: TcpStream, mut to: TcpStream| {
        let remaining = remaining.clone();
        let on_close = on_close.clone();
        move || {
            let mut buf = [0u8; 16 * 1024];
            loop {
                match from.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if to.write_all(&buf[..n]).is_err() {
                            break;
                        }
                    }
                    Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut | io::ErrorKind::Interrupted) => {}
                    Err(_) => break,
                }
            }
            let _ = from.shutdown(Shutdown::Both);
            let _ = to.shutdown(Shutdown::Both);
            if remaining.fetch_sub(1, Ordering::SeqCst) == 1 {
                if let Some(f) = on_close.lock().unwrap_or_else(|e| e.into_inner()).take() {
                    f();
                }
            }
        }
    };
    let (Ok(o2), Ok(i2)) = (outside.try_clone(), inside.try_clone()) else {
        let _ = outside.shutdown(Shutdown::Both);
        let _ = inside.shutdown(Shutdown::Both);
        return;
    };
    thread::spawn(pump(outside, i2));
    thread::spawn(pump(inside, o2));
}

/// Adresse du réseau local (ou de la machine elle-même).
pub(crate) fn is_lan(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => v4.is_private() || v4.is_loopback() || v4.is_link_local(),
        IpAddr::V6(v6) => {
            let first = v6.segments()[0];
            v6.is_loopback() || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
        }
    }
}

fn route_of(ip: IpAddr) -> RouteKind {
    if is_lan(ip) {
        RouteKind::Lan
    } else {
        RouteKind::Direct
    }
}

/// UUID en 16 octets (zéros si illisible).
fn uuid_bytes(id: &str) -> [u8; 16] {
    let hex: Vec<u8> = id.bytes().filter(|b| *b != b'-').collect();
    let mut out = [0u8; 16];
    if hex.len() != 32 {
        return out;
    }
    for (i, pair) in hex.chunks(2).enumerate() {
        match std::str::from_utf8(pair).ok().and_then(|s| u8::from_str_radix(s, 16).ok()) {
            Some(b) => out[i] = b,
            None => return [0u8; 16],
        }
    }
    out
}

fn uuid_string(bytes: &[u8]) -> String {
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

/// Réponse d'une porte à la sonde d'un invité.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProbeHit {
    pub addr: String,
    pub kind: RouteKind,
    pub rtt_ms: u32,
}

/// Invité : sonde toutes les adresses en parallèle, garde la première réponse valide
/// (réseau local préféré si deux arrivent ensemble). None après `timeout`.
pub fn probe(addrs: &[String], token: &[u8; 16], account_id: &str, timeout: Duration) -> Option<ProbeHit> {
    let deadline = Instant::now() + timeout;
    let mut message = Vec::with_capacity(36);
    message.extend_from_slice(PROBE_MAGIC);
    message.extend_from_slice(token);
    message.extend_from_slice(&uuid_bytes(account_id));
    let message = Arc::new(message);
    let (tx, rx) = mpsc::channel();
    for addr in addrs {
        let Ok(target) = addr.parse::<SocketAddr>() else { continue };
        let (tx, message, addr) = (tx.clone(), message.clone(), addr.clone());
        thread::spawn(move || {
            if let Some(rtt_ms) = probe_one(target, &message, deadline) {
                let _ = tx.send(ProbeHit { addr, kind: route_of(target.ip()), rtt_ms });
            }
        });
    }
    drop(tx);
    let first = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())).ok()?;
    if first.kind == RouteKind::Lan {
        return Some(first);
    }
    let grace = (Instant::now() + LAN_GRACE).min(deadline);
    while let Ok(hit) = rx.recv_timeout(grace.saturating_duration_since(Instant::now())) {
        if hit.kind == RouteKind::Lan {
            return Some(hit);
        }
    }
    Some(first)
}

/// Une sonde ; renvoie le temps aller-retour de l'échange (connexion TCP non comprise).
fn probe_one(target: SocketAddr, message: &[u8], deadline: Instant) -> Option<u32> {
    let left = |d: Instant| d.saturating_duration_since(Instant::now()).max(Duration::from_millis(1));
    let mut stream = TcpStream::connect_timeout(&target, left(deadline)).ok()?;
    let _ = stream.set_nodelay(true);
    stream.set_write_timeout(Some(left(deadline))).ok()?;
    stream.set_read_timeout(Some(left(deadline))).ok()?;
    let start = Instant::now();
    stream.write_all(message).ok()?;
    let mut answer = [0u8; 4];
    stream.read_exact(&mut answer).ok()?;
    (answer == *PROBE_OK).then(|| start.elapsed().as_millis().min(u32::MAX as u128) as u32)
}

/// Port TCP libre sur la boucle locale, pour RetroArch hôte.
pub fn free_local_port() -> std::io::Result<u16> {
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0))?;
    Ok(listener.local_addr()?.port())
}

/// Attend que RetroArch écoute sur `port`, au plus `timeout`, **sans s'y connecter** (une connexion
/// ouverte puis fermée sans poignée de main produit des messages chez RetroArch) : table des ports
/// en écoute du système.
pub fn wait_listening(port: u16, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        if is_listening(port) {
            return true;
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return false;
        }
        thread::sleep(left.min(LISTEN_POLL));
    }
}

/// Un programme écoute-t-il en TCP sur `port` (IPv4 ou IPv6, toute adresse) ?
#[cfg(windows)]
fn is_listening(port: u16) -> bool {
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER,
    };
    use windows_sys::Win32::Networking::WinSock::{AF_INET, AF_INET6};
    const INSUFFICIENT_BUFFER: u32 = 122;

    /// Table brute (en-tête `dwNumEntries` puis lignes), alignée sur 4 octets.
    fn table(family: u32) -> Option<Vec<u32>> {
        let mut size: u32 = 0;
        // SAFETY : premier appel sans tampon, la fonction écrit seulement la taille nécessaire
        unsafe { GetExtendedTcpTable(std::ptr::null_mut(), &mut size, 0, family, TCP_TABLE_OWNER_PID_LISTENER, 0) };
        for _ in 0..4 {
            let mut buf = vec![0u32; (size as usize).div_ceil(4) + 1];
            let mut bytes = (buf.len() * 4) as u32;
            // SAFETY : `buf` fait `bytes` octets, alignés sur 4 comme les structures de la table
            let ret = unsafe { GetExtendedTcpTable(buf.as_mut_ptr().cast(), &mut bytes, 0, family, TCP_TABLE_OWNER_PID_LISTENER, 0) };
            match ret {
                0 => return Some(buf),
                INSUFFICIENT_BUFFER => size = bytes,
                _ => return None,
            }
        }
        None
    }

    fn rows<T>(buf: &[u32]) -> &[T] {
        let count = buf[0] as usize;
        let fits = (buf.len() * 4 - 4) / std::mem::size_of::<T>();
        // SAFETY : lignes juste après le compteur (décalage 4, alignement 4), nombre borné par le tampon
        unsafe { std::slice::from_raw_parts(buf.as_ptr().add(1).cast::<T>(), count.min(fits)) }
    }

    // port en ordre réseau dans les 16 bits bas
    let wanted = |local_port: u32| u16::from_be(local_port as u16) == port;
    let v4 = table(AF_INET as u32).is_some_and(|t| rows::<MIB_TCPROW_OWNER_PID>(&t).iter().any(|r| wanted(r.dwLocalPort)));
    v4 || table(AF_INET6 as u32).is_some_and(|t| rows::<MIB_TCP6ROW_OWNER_PID>(&t).iter().any(|r| wanted(r.dwLocalPort)))
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn is_listening(port: u16) -> bool {
    ["/proc/net/tcp", "/proc/net/tcp6"]
        .iter()
        .any(|p| std::fs::read_to_string(p).is_ok_and(|text| proc_net_listens(&text, port)))
        // Android 10 et plus : /proc/net fermé aux applications, on frappe à la porte
        || (cfg!(target_os = "android") && std::net::TcpStream::connect_timeout(&(std::net::Ipv4Addr::LOCALHOST, port).into(), Duration::from_millis(300)).is_ok())
}

#[cfg(not(any(windows, target_os = "linux", target_os = "android")))]
fn is_listening(_port: u16) -> bool {
    false
}

/// `/proc/net/tcp{,6}` : `sl local_address rem_address st …`, adresse `HEX:PORT`, état `0A` = LISTEN.
#[cfg_attr(not(any(test, target_os = "linux", target_os = "android")), allow(dead_code))]
fn proc_net_listens(text: &str, port: u16) -> bool {
    text.lines().skip(1).any(|line| {
        let mut fields = line.split_whitespace();
        let local = fields.nth(1);
        let state = fields.nth(1);
        state == Some("0A") && local.and_then(|l| l.rsplit(':').next()).and_then(|p| u16::from_str_radix(p, 16).ok()) == Some(port)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKEN: [u8; 16] = [7; 16];
    const ACCOUNT: &str = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
    const WAIT: Duration = Duration::from_secs(3);

    /// Faux RetroArch : renvoie tout ce qu'il reçoit.
    fn fake_retroarch() -> u16 {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                thread::spawn(move || {
                    let mut back = stream.try_clone().unwrap();
                    let mut stream = stream;
                    let _ = io::copy(&mut stream, &mut back);
                });
            }
        });
        port
    }

    fn open_gate(retroarch_port: u16) -> (Gate, Opened, Receiver<GateEvent>) {
        Gate::open(GateOptions { retroarch_port, probe_token: TOKEN, upnp: false, relay: false }).unwrap()
    }

    fn connect(gate: &Gate) -> TcpStream {
        let s = TcpStream::connect((Ipv4Addr::LOCALHOST, gate.port())).unwrap();
        s.set_read_timeout(Some(WAIT)).unwrap();
        s
    }

    fn probe_message(token: &[u8; 16]) -> Vec<u8> {
        [&PROBE_MAGIC[..], token, &uuid_bytes(ACCOUNT)].concat()
    }

    #[test]
    fn recopie_dans_les_deux_sens_avec_le_debut() {
        let (gate, opened, events) = open_gate(fake_retroarch());
        assert!(opened.relay.is_none());
        assert!(!opened.upnp_mapped);
        assert!(opened.direct.iter().all(|a| a.ends_with(&format!(":{}", gate.port()))));
        let mut client = connect(&gate);
        let sent = b"RANP\x00\x00\x00\x2a bonjour RetroArch";
        client.write_all(sent).unwrap();
        let mut back = vec![0u8; sent.len()];
        client.read_exact(&mut back).unwrap();
        assert_eq!(&back, sent, "les 4 premiers octets lus par la porte sont transmis");
        match events.recv_timeout(WAIT).unwrap() {
            GateEvent::Connected { via, peer, .. } => {
                assert_eq!(via, RouteKind::Lan);
                assert_eq!(peer, Some(IpAddr::V4(Ipv4Addr::LOCALHOST)));
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(gate.connections(), 1);
        drop(client);
        assert!(matches!(events.recv_timeout(WAIT).unwrap(), GateEvent::Closed { id: 1 }));
        assert_eq!(gate.connections(), 0);
    }

    #[test]
    fn debut_de_moins_de_quatre_octets_transmis() {
        let (gate, _, events) = open_gate(fake_retroarch());
        let mut client = connect(&gate);
        client.set_read_timeout(Some(FIRST_BYTES_TIMEOUT + WAIT)).unwrap();
        client.write_all(b"RA").unwrap();
        // la porte attend la suite jusqu'au délai, puis recopie ce qu'elle a
        let mut back = [0u8; 2];
        client.read_exact(&mut back).unwrap();
        assert_eq!(&back, b"RA");
        assert!(matches!(events.recv_timeout(WAIT).unwrap(), GateEvent::Connected { .. }));
    }

    #[test]
    fn sonde_bonne_et_mauvaise() {
        let (gate, _, events) = open_gate(fake_retroarch());
        let mut good = connect(&gate);
        good.write_all(&probe_message(&TOKEN)).unwrap();
        let mut answer = Vec::new();
        good.read_to_end(&mut answer).unwrap();
        assert_eq!(answer, PROBE_OK);
        assert_eq!(events.recv_timeout(WAIT).unwrap(), GateEvent::Probed { account_id: ACCOUNT.into(), peer: IpAddr::V4(Ipv4Addr::LOCALHOST) });

        let mut bad = connect(&gate);
        bad.write_all(&probe_message(&[8; 16])).unwrap();
        let mut answer = Vec::new();
        let _ = bad.read_to_end(&mut answer);
        assert!(answer.is_empty(), "jeton faux : aucune réponse");
        // début de sonde coupé : fermé, rien de recopié
        let mut cut = connect(&gate);
        cut.write_all(b"IBX").unwrap();
        cut.shutdown(Shutdown::Write).unwrap();
        let mut answer = Vec::new();
        let _ = cut.read_to_end(&mut answer);
        assert!(answer.is_empty());
        assert!(events.recv_timeout(Duration::from_millis(300)).is_err(), "ni sonde ni connexion");
        assert_eq!(gate.connections(), 0);
    }

    #[test]
    fn plusieurs_clients() {
        let (gate, _, events) = open_gate(fake_retroarch());
        let mut clients: Vec<TcpStream> = (0..4).map(|_| connect(&gate)).collect();
        for (i, c) in clients.iter_mut().enumerate() {
            c.write_all(format!("RANP client {i}").as_bytes()).unwrap();
        }
        for (i, c) in clients.iter_mut().enumerate() {
            let want = format!("RANP client {i}");
            let mut back = vec![0u8; want.len()];
            c.read_exact(&mut back).unwrap();
            assert_eq!(back, want.as_bytes());
        }
        for _ in 0..4 {
            assert!(matches!(events.recv_timeout(WAIT).unwrap(), GateEvent::Connected { .. }));
        }
        assert_eq!(gate.connections(), 4);
    }

    #[test]
    fn fermeture_coupe_tout() {
        let (gate, _, events) = open_gate(fake_retroarch());
        let port = gate.port();
        let mut client = connect(&gate);
        client.write_all(b"RANP").unwrap();
        let mut back = [0u8; 4];
        client.read_exact(&mut back).unwrap();
        assert!(matches!(events.recv_timeout(WAIT).unwrap(), GateEvent::Connected { .. }));
        gate.close();
        let mut rest = Vec::new();
        let _ = client.read_to_end(&mut rest);
        assert!(rest.is_empty(), "connexion coupée par la fermeture");
        assert!(TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, port)), Duration::from_millis(500)).is_err(), "plus d'écoute");
    }

    #[test]
    fn retroarch_absent_connexion_refermee() {
        let dead = free_local_port().unwrap();
        let (gate, _, events) = open_gate(dead);
        let mut client = connect(&gate);
        client.write_all(b"RANP").unwrap();
        let mut rest = Vec::new();
        let _ = client.read_to_end(&mut rest);
        assert!(rest.is_empty());
        assert!(events.recv_timeout(Duration::from_millis(300)).is_err());
    }

    #[test]
    fn porte_en_ipv6_si_presente() {
        if TcpListener::bind((Ipv6Addr::LOCALHOST, 0)).is_err() {
            return;
        }
        let (gate, _, events) = open_gate(fake_retroarch());
        let mut client = TcpStream::connect((Ipv6Addr::LOCALHOST, gate.port())).unwrap();
        client.set_read_timeout(Some(WAIT)).unwrap();
        client.write_all(b"RANP v6").unwrap();
        let mut back = [0u8; 7];
        client.read_exact(&mut back).unwrap();
        assert_eq!(&back, b"RANP v6");
        match events.recv_timeout(WAIT).unwrap() {
            GateEvent::Connected { via, peer, .. } => {
                assert_eq!(via, RouteKind::Lan);
                assert_eq!(peer, Some(IpAddr::V6(Ipv6Addr::LOCALHOST)));
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn sonde_d_invite_adresse_morte_et_vivante() {
        let (gate, _, events) = open_gate(fake_retroarch());
        let dead = format!("127.0.0.1:{}", free_local_port().unwrap());
        let live = format!("127.0.0.1:{}", gate.port());
        // 192.0.2.1 (documentation) ne répond jamais : la sonde n'attend pas son délai
        let addrs = vec!["192.0.2.1:9".to_string(), dead, "pas une adresse".into(), live.clone()];
        let start = Instant::now();
        let hit = probe(&addrs, &TOKEN, ACCOUNT, Duration::from_secs(2)).expect("porte trouvée");
        assert!(start.elapsed() < Duration::from_millis(1500));
        assert_eq!(hit.addr, live);
        assert_eq!(hit.kind, RouteKind::Lan);
        assert!(matches!(events.recv_timeout(WAIT).unwrap(), GateEvent::Probed { .. }));

        assert_eq!(probe(&[live], &[9; 16], ACCOUNT, Duration::from_millis(500)), None, "jeton faux");
        assert_eq!(probe(&[], &TOKEN, ACCOUNT, Duration::from_millis(100)), None);
    }

    #[test]
    fn attente_de_l_ecoute_sans_connexion() {
        let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        assert!(wait_listening(port, Duration::from_secs(2)));
        drop(listener);
        let free = free_local_port().unwrap();
        let start = Instant::now();
        assert!(!wait_listening(free, Duration::from_millis(250)));
        assert!(start.elapsed() >= Duration::from_millis(250));
        // RetroArch qui démarre après l'appel
        let late = free_local_port().unwrap();
        let waiter = thread::spawn(move || wait_listening(late, Duration::from_secs(3)));
        thread::sleep(Duration::from_millis(300));
        let _l = TcpListener::bind((Ipv4Addr::LOCALHOST, late)).unwrap();
        assert!(waiter.join().unwrap());
    }

    /// Essai réel, à la main : `cargo test --lib essai_reel_upnp_tcp -- --ignored --nocapture`.
    /// Ouvre le port de la porte sur la box (UPnP TCP) puis le referme ; n'affiche aucune adresse.
    #[test]
    #[ignore]
    fn essai_reel_upnp_tcp() {
        let (gate, opened, _) = Gate::open(GateOptions { retroarch_port: fake_retroarch(), probe_token: TOKEN, upnp: true, relay: false }).unwrap();
        println!("UPnP TCP : port ouvert sur la box = {}, adresses directes = {}", opened.upnp_mapped, opened.direct.len());
        gate.close();
        // laisse au fil de fermeture UPnP le temps de parler à la box
        thread::sleep(Duration::from_secs(3));
    }

    #[test]
    fn table_proc_net_tcp() {
        let text = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n   0: 00000000:D431 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 1 1 0 100 0 0 10 0\n   1: 0100007F:1F90 0100007F:C350 01 00000000:00000000 00:00000000 00000000  1000        0 2 1 0 100 0 0 10 0\n";
        assert!(proc_net_listens(text, 0xD431));
        assert!(!proc_net_listens(text, 0x1F90), "connexion établie, pas une écoute");
        assert!(!proc_net_listens(text, 1234));
    }

    #[test]
    fn adresses_locales_et_uuid() {
        assert!(is_lan("192.168.1.20".parse().unwrap()));
        assert!(is_lan("10.0.0.2".parse().unwrap()));
        assert!(is_lan("fd12::1".parse().unwrap()));
        assert!(is_lan("fe80::1".parse().unwrap()));
        assert!(is_lan("::ffff:192.168.1.2".parse().unwrap()));
        assert!(!is_lan("88.12.34.56".parse().unwrap()));
        assert!(!is_lan("2a01:e0a::1".parse().unwrap()));
        assert!(!is_lan("100.64.0.1".parse().unwrap()), "CGNAT : pas le réseau local");
        assert_eq!(uuid_string(&uuid_bytes(ACCOUNT)), ACCOUNT);
        assert_eq!(uuid_bytes("n'importe quoi"), [0; 16]);
    }
}
