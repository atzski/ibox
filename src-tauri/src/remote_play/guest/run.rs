//! Fil réseau de l'invité natif : une socket UDP IPv4 (et une IPv6 quand la machine a une adresse
//! globale), la boucle str0m de `peer.rs`, et les événements remis à l'appelant (le pont vers le
//! WebView dans `mod.rs`, ou un test).
//!
//! Chaque socket a son fil de lecture, qui pousse les paquets dans la même file que les commandes
//! de l'interface (entrées, image clé, arrêt) : la boucle se réveille aussitôt pour l'un comme pour
//! l'autre. Avant, elle attendait la socket jusqu'à 5 ms et une entrée de manette pouvait attendre
//! autant avant de partir.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use str0m::Candidate;

use super::peer::{Datagram, GuestEvent, GuestPeer, GuestStats};
use crate::remote_play::transport::stun::{self, NatKind};

/// Tampons de la socket : une IDR 4K arrive en rafale de plusieurs centaines de Ko (comme l'hôte).
pub const SOCKET_BUFFER: i32 = 4 * 1024 * 1024;
/// Délai de la collecte STUN (les deux familles en parallèle).
const STUN_TIMEOUT: Duration = Duration::from_millis(1200);
/// Les fils de lecture vérifient l'arrêt à ce rythme.
const READ_POLL: Duration = Duration::from_millis(200);

#[derive(Debug, Clone, Default)]
pub struct Options {
    /// Serveurs `stun:` (candidats publics pour une session sur Internet).
    pub stun_servers: Vec<String>,
    /// Candidat 127.0.0.1 : hôte sur le même ordinateur (essais).
    pub loopback: bool,
}

enum Cmd {
    Send(&'static str, Vec<u8>),
    Keyframe,
    Candidate(String),
    /// Paquet reçu : (source, adresse locale qui l'a reçu, contenu).
    Packet(SocketAddr, SocketAddr, Vec<u8>),
    Stop,
}

/// Ce que l'invité sait de son réseau, pour expliquer un échec (jamais d'adresse).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Network {
    /// NAT vu par STUN en IPv4 / IPv6 (`None` : famille absente ou pas de serveur demandé).
    pub nat_v4: Option<NatKind>,
    pub nat_v6: Option<NatKind>,
    /// Cet appareil a une adresse IPv6 globale.
    pub ipv6: bool,
    /// L'offre de l'hôte contient un candidat IPv6.
    pub host_ipv6: bool,
}

pub struct NativeGuest {
    tx: Sender<Cmd>,
    stats: Arc<Mutex<GuestStats>>,
    join: Mutex<Option<JoinHandle<()>>>,
    stop: Arc<AtomicBool>,
    answer: String,
    network: Network,
}

/// Adresse IPv4 de l'interface qui porte la route par défaut (aucun paquet émis).
pub fn lan_ipv4() -> Option<Ipv4Addr> {
    let s = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    s.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    match s.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if !ip.is_unspecified() && !ip.is_loopback() => Some(ip),
        _ => None,
    }
}

/// Adresse IPv6 globale de la route par défaut, s'il y en a une (aucun paquet émis).
pub fn route_ipv6() -> Option<Ipv6Addr> {
    let s = UdpSocket::bind((Ipv6Addr::UNSPECIFIED, 0)).ok()?;
    s.connect(("2001:db8::1", 9)).ok()?;
    match s.local_addr().ok()?.ip() {
        // ni boucle locale, ni lien local (fe80::/10), ni adresse non spécifiée
        IpAddr::V6(ip) if !ip.is_unspecified() && !ip.is_loopback() && (ip.segments()[0] & 0xffc0) != 0xfe80 => Some(ip),
        _ => None,
    }
}

/// L'offre SDP contient-elle un candidat IPv6 ?
pub fn offer_has_ipv6(offer: &str) -> bool {
    offer.lines().filter(|l| l.starts_with("a=candidate:")).any(|l| l.split_whitespace().nth(4).is_some_and(|ip| ip.contains(':')))
}

/// Agrandit les tampons d'émission et de réception. Renvoie la taille acceptée en réception.
pub fn set_socket_buffers(socket: &UdpSocket, bytes: i32) -> i32 {
    #[cfg(windows)]
    {
        crate::remote_play::transport::host::set_socket_buffers(socket, bytes)
    }
    #[cfg(unix)]
    unsafe {
        use std::os::fd::AsRawFd;
        let fd = socket.as_raw_fd();
        let value = bytes;
        let size = std::mem::size_of::<libc::c_int>() as libc::socklen_t;
        libc::setsockopt(fd, libc::SOL_SOCKET, libc::SO_RCVBUF, (&value as *const i32).cast(), size);
        libc::setsockopt(fd, libc::SOL_SOCKET, libc::SO_SNDBUF, (&value as *const i32).cast(), size);
        let mut got: libc::c_int = 0;
        let mut len = size;
        libc::getsockopt(fd, libc::SOL_SOCKET, libc::SO_RCVBUF, (&mut got as *mut i32).cast(), &mut len);
        got
    }
}

/// Socket d'une famille d'adresses et adresse locale annoncée (candidat `host`).
struct Bound {
    socket: UdpSocket,
    /// Adresse du candidat : IP de l'interface et port de la socket.
    local: SocketAddr,
}

impl NativeGuest {
    /// Ouvre les sockets, rassemble les candidats, répond à l'offre et lance le fil réseau.
    /// `sink` reçoit chaque événement depuis ce fil (il ne doit pas bloquer).
    pub fn start(offer: &str, opts: Options, sink: impl FnMut(GuestEvent) + Send + 'static) -> Result<NativeGuest, String> {
        // IPv4 : socket sur toutes les interfaces (boucle locale comprise pour les essais)
        let v4 = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).map_err(|e| format!("socket UDP : {e}"))?;
        set_socket_buffers(&v4, SOCKET_BUFFER);
        let port = v4.local_addr().map_err(|e| e.to_string())?.port();
        let lan = lan_ipv4().map(|ip| SocketAddr::new(IpAddr::V4(ip), port));
        let loopback = opts.loopback.then(|| SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port));
        // IPv6 : souvent sans NAT, la connexion directe y passe là où l'IPv4 échoue
        let v6 = if opts.loopback && lan.is_none() {
            None
        } else {
            route_ipv6().and_then(|ip| {
                let s = UdpSocket::bind((ip, 0)).ok()?;
                set_socket_buffers(&s, SOCKET_BUFFER);
                let local = s.local_addr().ok()?;
                Some(Bound { socket: s, local })
            })
        };
        if lan.is_none() && loopback.is_none() && v6.is_none() {
            return Err("aucune adresse réseau locale".into());
        }

        let mut candidates: Vec<Candidate> = Vec::new();
        for addr in lan.iter().chain(loopback.iter()).chain(v6.as_ref().map(|b| &b.local)) {
            candidates.push(Candidate::host(*addr, "udp").map_err(|e| e.to_string())?);
        }
        // STUN depuis chaque socket, en parallèle (la socket n'est pas encore lue ailleurs)
        let mut network = Network { ipv6: v6.is_some(), host_ipv6: offer_has_ipv6(offer), ..Network::default() };
        if !opts.stun_servers.is_empty() {
            let servers = &opts.stun_servers;
            let (g4, g6) = std::thread::scope(|scope| {
                let j4 = lan.map(|_| scope.spawn(|| stun::gather(&v4, &stun::resolve(servers, false), STUN_TIMEOUT)));
                let j6 = v6.as_ref().map(|b| scope.spawn(|| stun::gather(&b.socket, &stun::resolve(servers, true), STUN_TIMEOUT)));
                (j4.and_then(|j| j.join().ok()), j6.and_then(|j| j.join().ok()))
            });
            if let (Some(g), Some(base)) = (&g4, lan) {
                network.nat_v4 = Some(g.nat());
                for public in g.reflexive() {
                    if let Ok(c) = Candidate::server_reflexive(public, base, "udp") {
                        candidates.push(c);
                    }
                }
            }
            if let (Some(g), Some(b)) = (&g6, &v6) {
                network.nat_v6 = Some(g.nat());
                for public in g.reflexive().into_iter().filter(|p| *p != b.local) {
                    if let Ok(c) = Candidate::server_reflexive(public, b.local, "udp") {
                        candidates.push(c);
                    }
                }
            }
        }

        let (peer, answer) = GuestPeer::new(offer, &candidates, Instant::now())?;
        let stats: Arc<Mutex<GuestStats>> = Arc::default();
        let stop = Arc::new(AtomicBool::new(false));
        let (tx, rx) = mpsc::channel();

        // un fil de lecture par socket : chaque paquet rejoint la file des commandes
        let v4_local = move |source: SocketAddr| local_for(source, lan, loopback);
        spawn_reader("rp-invite-v4", v4.try_clone().map_err(|e| e.to_string())?, tx.clone(), stop.clone(), v4_local)?;
        if let Some(b) = &v6 {
            let local = b.local;
            spawn_reader("rp-invite-v6", b.socket.try_clone().map_err(|e| e.to_string())?, tx.clone(), stop.clone(), move |_| Some(local))?;
        }

        let shared = stats.clone();
        let flag = stop.clone();
        let v6_socket = v6.map(|b| b.socket);
        let join = std::thread::Builder::new()
            .name("rp-invite".into())
            .spawn(move || {
                crate::remote_play::latency_critical_thread();
                run(peer, v4, v6_socket, rx, shared, sink);
                flag.store(true, Ordering::Relaxed);
            })
            .map_err(|e| e.to_string())?;
        Ok(NativeGuest { tx, stats, join: Mutex::new(Some(join)), stop, answer, network })
    }

    /// Réponse SDP (candidats inclus), à transmettre à l'hôte par la signalisation.
    pub fn answer(&self) -> &str {
        &self.answer
    }

    /// Ce que la collecte a appris du réseau de cet appareil.
    pub fn network(&self) -> Network {
        self.network
    }

    pub fn send(&self, label: &'static str, bytes: Vec<u8>) {
        let _ = self.tx.send(Cmd::Send(label, bytes));
    }

    pub fn request_keyframe(&self) {
        let _ = self.tx.send(Cmd::Keyframe);
    }

    pub fn add_remote_candidate(&self, line: String) {
        let _ = self.tx.send(Cmd::Candidate(line));
    }

    pub fn stats(&self) -> GuestStats {
        self.stats.lock().map(|s| s.clone()).unwrap_or_default()
    }

    pub fn stop(&self) -> GuestStats {
        let _ = self.tx.send(Cmd::Stop);
        if let Some(j) = self.join.lock().ok().and_then(|mut j| j.take()) {
            let _ = j.join();
        }
        self.stop.store(true, Ordering::Relaxed);
        self.stats()
    }
}

impl Drop for NativeGuest {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Fil de lecture bloquante d'une socket. `local` donne l'adresse locale (candidat) qui a reçu
/// le paquet d'une source donnée.
fn spawn_reader(
    name: &str,
    socket: UdpSocket,
    tx: Sender<Cmd>,
    stop: Arc<AtomicBool>,
    local: impl Fn(SocketAddr) -> Option<SocketAddr> + Send + 'static,
) -> Result<(), String> {
    let _ = socket.set_nonblocking(false);
    let _ = socket.set_read_timeout(Some(READ_POLL));
    std::thread::Builder::new()
        .name(name.into())
        .spawn(move || {
            crate::remote_play::latency_critical_thread();
            let mut buf = vec![0u8; 2048];
            while !stop.load(Ordering::Relaxed) {
                match socket.recv_from(&mut buf) {
                    Ok((n, source)) => {
                        if let Some(destination) = local(source) {
                            if tx.send(Cmd::Packet(source, destination, buf[..n].to_vec())).is_err() {
                                return;
                            }
                        }
                    }
                    // délai écoulé (vérifie l'arrêt) ; sous Windows, un ICMP « port injoignable »
                    // remonte aussi en erreur sur une socket UDP : on continue
                    Err(_) => continue,
                }
            }
        })
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn run(mut peer: GuestPeer, v4: UdpSocket, v6: Option<UdpSocket>, rx: Receiver<Cmd>, shared: Arc<Mutex<GuestStats>>, mut sink: impl FnMut(GuestEvent)) {
    let mut out: Vec<Datagram> = Vec::new();
    let mut events: Vec<GuestEvent> = Vec::new();
    let mut next_stats = Instant::now();
    let mut peer_packets: u64 = 0;
    loop {
        let now = Instant::now();
        peer.tick(now);
        let timeout = peer.poll(now, &mut out, &mut events);
        for d in out.drain(..) {
            let socket = if d.source.is_ipv6() { v6.as_ref() } else { Some(&v4) };
            if let Some(s) = socket {
                let _ = s.send_to(&d.data, d.destination);
            }
        }
        for e in events.drain(..) {
            sink(e);
        }
        if now >= next_stats {
            next_stats = now + Duration::from_millis(250);
            if let Ok(mut s) = shared.lock() {
                *s = peer.stats(now);
                s.peer_packets = peer_packets;
            }
        }
        // attente du prochain minuteur de str0m, d'un paquet ou d'une commande
        let wait = timeout.saturating_duration_since(Instant::now()).min(Duration::from_millis(50));
        let first = match rx.recv_timeout(wait) {
            Ok(c) => c,
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => {
                peer.close();
                return;
            }
        };
        // rafale (IDR) : tout ce qui attend passe avant de repasser par str0m
        let mut next = Some(first);
        let mut handled = 0;
        while let Some(cmd) = next.take() {
            match cmd {
                Cmd::Packet(source, destination, data) => {
                    peer_packets += 1;
                    peer.receive(Instant::now(), source, destination, &data);
                }
                Cmd::Send(label, bytes) => {
                    peer.send(label, &bytes);
                }
                Cmd::Keyframe => {
                    peer.request_keyframe(Instant::now());
                }
                Cmd::Candidate(line) => {
                    let _ = peer.add_remote_candidate(&line);
                }
                Cmd::Stop => {
                    peer.close();
                    return;
                }
            }
            handled += 1;
            if handled < 1024 {
                next = rx.try_recv().ok();
            }
        }
    }
}

/// Adresse locale (candidat) qui a reçu le paquet : la socket IPv4 écoute sur toutes les interfaces.
fn local_for(source: SocketAddr, lan: Option<SocketAddr>, loopback: Option<SocketAddr>) -> Option<SocketAddr> {
    if source.ip().is_loopback() {
        loopback.or(lan)
    } else {
        lan.or(loopback)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn candidats_ipv6_de_l_offre() {
        let v4 = "v=0\r\na=candidate:1 1 udp 2130706431 192.168.1.10 50000 typ host\r\n";
        let v6 = "v=0\r\na=candidate:1 1 udp 2130706431 192.168.1.10 50000 typ host\r\na=candidate:2 1 udp 2130706175 2a01:e0a::1 50001 typ host\r\n";
        assert!(!offer_has_ipv6(v4));
        assert!(offer_has_ipv6(v6));
        assert!(!offer_has_ipv6("v=0\r\n"));
    }

    #[test]
    fn adresse_locale_selon_la_source() {
        let lan: SocketAddr = "192.168.1.5:4000".parse().unwrap();
        let lo: SocketAddr = "127.0.0.1:4000".parse().unwrap();
        assert_eq!(local_for("127.0.0.1:9".parse().unwrap(), Some(lan), Some(lo)), Some(lo));
        assert_eq!(local_for("8.8.8.8:9".parse().unwrap(), Some(lan), Some(lo)), Some(lan));
        assert_eq!(local_for("8.8.8.8:9".parse().unwrap(), None, Some(lo)), Some(lo));
    }
}
