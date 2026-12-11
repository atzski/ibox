//! Relais public de libretro, côté hôte (`docs/ONLINE-MULTIPLAYER.md` §1.6). **Écrit en dernier** :
//! la v1 doit être livrable sans lui (message « connexion directe impossible »). Retirer ce module
//! (et son appel dans `gate.rs`) ne doit rien casser d'autre.
//!
//! Protocole (TCP, vérifié dans `network/netplay/netplay_frontend.c` de RetroArch 1.22.2, GPL :
//! protocole seulement, aucun code repris). Chaque message commence par 4 octets magiques ; un
//! identifiant fait 4 octets magiques + 12 octets.
//! - Session : l'hôte envoie `RATS` + 12 octets nuls, le relais répond `RATS` + 12 octets non nuls
//!   (l'identifiant de session, donné aux invités en base64 standard pour `--mitm-session`).
//! - Sur la session, le relais envoie `RATP` (l'hôte renvoie `RATP`), et `RATL` + 12 octets quand un
//!   client arrive : l'hôte demande son adresse par `RATA` + les 12 octets sur la session, ouvre une
//!   nouvelle connexion au relais, et dès que la réponse `RATA` + 12 octets + 16 octets d'adresse
//!   (IPv6, ou `::ffff:a.b.c.d`) est arrivée, envoie `RATL` + les 12 octets sur cette connexion, qui
//!   devient celle du client.
//!
//! Le relais est choisi au temps de connexion TCP (le premier qui répond garde la connexion) ; ses
//! adresses, lues sur `lobby.libretro.com/tunnel?name=`, sont gardées un jour en mémoire. Aucun
//! identifiant, aucune adresse dans les journaux (§11).

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv6Addr, Shutdown, SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use base64::Engine;

use super::gate::{connect_local, splice, RELAY_ADDR, RELAY_LINK, RELAY_PING, RELAY_SERVERS, RELAY_SESSION};
use super::types::RelayInfo;

// HTTP comme RetroArch (`FILE_PATH_LOBBY_LIBRETRO_URL`) : le serveur ne répond pas en HTTPS
// (essayé le 08/12/2026). Une réponse falsifiée mènerait au pire vers un autre relais, qui ne voit
// que ce que voit déjà un relais : le mot de passe de RetroArch protège toujours la partie.
const TUNNEL_URL: &str = "http://lobby.libretro.com/tunnel?name=";
const LOOKUP_TIMEOUT: Duration = Duration::from_secs(2);
const LOOKUP_CACHE: Duration = Duration::from_secs(24 * 3600);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(3);
/// Délai de RetroArch pour une connexion de lien (adresse du client comprise).
const LINK_TIMEOUT: Duration = Duration::from_secs(15);
/// Liens en attente au plus (même borne que RetroArch).
const MAX_PENDING: usize = 8;
/// Lecture de la session par tranches : sous Windows, un `shutdown` ne réveille pas toujours une
/// lecture bloquée sur une copie de la socket, le fil revient donc voir s'il doit s'arrêter.
const READ_SLICE: Duration = Duration::from_millis(250);

type Links = Arc<Mutex<HashMap<u64, [TcpStream; 2]>>>;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Session ouverte sur un relais ; chaque client relayé est recopié vers `127.0.0.1:retroarch_port`.
pub struct RelaySession {
    pub info: RelayInfo,
    stop: Arc<AtomicBool>,
    control: TcpStream,
    links: Links,
    reader: Option<JoinHandle<()>>,
}

/// Ce que la session signale à la porte. `id` : numéro du lien, propre à la session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RelayEvent {
    Linked { id: u64, peer: Option<IpAddr> },
    Unlinked { id: u64 },
    Lost,
}

/// Relais candidat : nom (`madrid`…), adresse et port lus sur lobby.libretro.com.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Candidate {
    pub server: String,
    pub addr: String,
    pub port: u16,
}

/// Choisit le relais le plus proche (temps de connexion TCP, adresse lue sur
/// `http://lobby.libretro.com/tunnel?name=`) et y ouvre une session (`RATS`). None si aucun ne répond.
pub fn open(retroarch_port: u16, events: Sender<RelayEvent>) -> Option<RelaySession> {
    let candidates = lookup_all();
    open_at(&candidates, retroarch_port, events)
}

impl RelaySession {
    pub fn close(self) {}
}

impl Drop for RelaySession {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = self.control.shutdown(Shutdown::Both);
        for (_, ends) in lock(&self.links).drain() {
            for end in ends {
                let _ = end.shutdown(Shutdown::Both);
            }
        }
        if let Some(reader) = self.reader.take() {
            let _ = reader.join();
        }
    }
}

/// Adresses des relais connus, gardées un jour.
fn lookup_all() -> Vec<Candidate> {
    static CACHE: Mutex<Option<(Instant, Vec<Candidate>)>> = Mutex::new(None);
    if let Some((at, list)) = lock(&CACHE).as_ref() {
        if at.elapsed() < LOOKUP_CACHE && !list.is_empty() {
            return list.clone();
        }
    }
    let (tx, rx) = mpsc::channel();
    for server in RELAY_SERVERS {
        let tx = tx.clone();
        // fil à part : le client HTTP bloquant ne doit pas tourner dans un contexte tokio
        thread::spawn(move || {
            if let Some((addr, port)) = lookup(server) {
                let _ = tx.send(Candidate { server: server.into(), addr, port });
            }
        });
    }
    drop(tx);
    let deadline = Instant::now() + LOOKUP_TIMEOUT + Duration::from_millis(500);
    let mut list = Vec::new();
    while let Ok(c) = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        list.push(c);
    }
    if !list.is_empty() {
        *lock(&CACHE) = Some((Instant::now(), list.clone()));
    }
    list
}

fn lookup(server: &str) -> Option<(String, u16)> {
    let client = reqwest::blocking::Client::builder().timeout(LOOKUP_TIMEOUT).user_agent("iBox").build().ok()?;
    let text = client.get(format!("{TUNNEL_URL}{server}")).send().ok()?.error_for_status().ok()?.text().ok()?;
    parse_tunnel(&text)
}

/// Réponse de `tunnel?name=` : lignes `clé=valeur`, `tunnel_addr` et `tunnel_port`.
fn parse_tunnel(text: &str) -> Option<(String, u16)> {
    let mut addr = None;
    let mut port = None;
    for line in text.lines() {
        match line.trim().split_once('=') {
            Some(("tunnel_addr", v)) if !v.trim().is_empty() => addr = Some(v.trim().to_string()),
            Some(("tunnel_port", v)) => port = v.trim().parse::<u16>().ok().filter(|p| *p != 0),
            _ => {}
        }
    }
    Some((addr?, port?))
}

/// Ouvre la session sur le premier relais qui accepte la connexion et répond à `RATS`.
pub(crate) fn open_at(candidates: &[Candidate], retroarch_port: u16, events: Sender<RelayEvent>) -> Option<RelaySession> {
    let (tx, rx) = mpsc::channel();
    for c in candidates {
        let (tx, c) = (tx.clone(), c.clone());
        thread::spawn(move || {
            let deadline = Instant::now() + CONNECT_TIMEOUT;
            let Ok(addrs) = (c.addr.as_str(), c.port).to_socket_addrs() else { return };
            for addr in addrs {
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return;
                }
                if let Ok(stream) = TcpStream::connect_timeout(&addr, left) {
                    let _ = tx.send((c, addr, stream));
                    return;
                }
            }
        });
    }
    drop(tx);
    let deadline = Instant::now() + CONNECT_TIMEOUT + Duration::from_millis(500);
    while let Ok((candidate, relay, stream)) = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        if let Some(session) = handshake(&stream) {
            return Some(start(candidate, relay, stream, session, retroarch_port, events));
        }
    }
    None
}

/// `RATS` + 12 octets nuls → `RATS` + identifiant de session (non nul).
fn handshake(mut stream: &TcpStream) -> Option<[u8; 12]> {
    stream.set_nodelay(true).ok()?;
    stream.set_read_timeout(Some(HANDSHAKE_TIMEOUT)).ok()?;
    stream.set_write_timeout(Some(HANDSHAKE_TIMEOUT)).ok()?;
    let mut request = [0u8; 16];
    request[..4].copy_from_slice(RELAY_SESSION);
    stream.write_all(&request).ok()?;
    let mut answer = [0u8; 16];
    stream.read_exact(&mut answer).ok()?;
    let mut id = [0u8; 12];
    id.copy_from_slice(&answer[4..]);
    if answer[..4] != *RELAY_SESSION || id == [0u8; 12] {
        return None;
    }
    stream.set_read_timeout(None).ok()?;
    stream.set_write_timeout(None).ok()?;
    Some(id)
}

fn start(candidate: Candidate, relay: SocketAddr, control: TcpStream, session: [u8; 12], retroarch_port: u16, events: Sender<RelayEvent>) -> RelaySession {
    let stop = Arc::new(AtomicBool::new(false));
    let links: Links = Arc::new(Mutex::new(HashMap::new()));
    let reader = control.try_clone().ok().filter(|r| r.set_read_timeout(Some(READ_SLICE)).is_ok()).map(|reader| {
        let ctx = LinkCtx { relay, retroarch_port, events, links: links.clone(), stop: stop.clone(), next_id: Arc::new(AtomicU64::new(1)) };
        thread::spawn(move || read_session(reader, ctx))
    });
    RelaySession {
        info: RelayInfo {
            server: candidate.server,
            addr: candidate.addr,
            port: candidate.port,
            session: base64::engine::general_purpose::STANDARD.encode(session),
        },
        stop,
        control,
        links,
        reader,
    }
}

#[derive(Clone)]
struct LinkCtx {
    relay: SocketAddr,
    retroarch_port: u16,
    events: Sender<RelayEvent>,
    links: Links,
    stop: Arc<AtomicBool>,
    next_id: Arc<AtomicU64>,
}

/// Messages du relais sur la session, jusqu'à sa fin.
fn read_session(mut control: TcpStream, ctx: LinkCtx) {
    let mut pending: HashMap<[u8; 12], (Sender<Option<IpAddr>>, Instant)> = HashMap::new();
    let lost = loop {
        let mut magic = [0u8; 4];
        if !read_full(&mut control, &mut magic, &ctx.stop) {
            break true;
        }
        match &magic {
            m if m == RELAY_PING => {
                if control.write_all(RELAY_PING).is_err() {
                    break true;
                }
            }
            m if m == RELAY_LINK => {
                let mut id = [0u8; 12];
                if !read_full(&mut control, &mut id, &ctx.stop) {
                    break true;
                }
                pending.retain(|_, (_, at)| at.elapsed() < LINK_TIMEOUT);
                if pending.len() >= MAX_PENDING {
                    continue;
                }
                if control.write_all(&[&RELAY_ADDR[..], &id].concat()).is_err() {
                    break true;
                }
                let (tx, rx) = mpsc::channel();
                pending.insert(id, (tx, Instant::now()));
                let ctx = ctx.clone();
                thread::spawn(move || link(id, rx, ctx));
            }
            m if m == RELAY_ADDR => {
                let mut rest = [0u8; 28];
                if !read_full(&mut control, &mut rest, &ctx.stop) {
                    break true;
                }
                let mut id = [0u8; 12];
                id.copy_from_slice(&rest[..12]);
                let mut addr = [0u8; 16];
                addr.copy_from_slice(&rest[12..]);
                if let Some((tx, _)) = pending.remove(&id) {
                    let _ = tx.send(peer_of(addr));
                }
            }
            // message inconnu : on ne sait plus lire la suite
            _ => break true,
        }
    };
    if lost && !ctx.stop.load(Ordering::SeqCst) {
        let _ = ctx.events.send(RelayEvent::Lost);
    }
}

/// Remplit `buf` ; faux à la fin du flux, sur erreur ou si la session est refermée.
fn read_full(stream: &mut TcpStream, buf: &mut [u8], stop: &AtomicBool) -> bool {
    let mut n = 0;
    while n < buf.len() {
        if stop.load(Ordering::SeqCst) {
            return false;
        }
        match stream.read(&mut buf[n..]) {
            Ok(0) => return false,
            Ok(k) => n += k,
            Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut | std::io::ErrorKind::Interrupted) => {}
            Err(_) => return false,
        }
    }
    true
}

fn peer_of(addr: [u8; 16]) -> Option<IpAddr> {
    let ip = Ipv6Addr::from(addr);
    (!ip.is_unspecified()).then(|| IpAddr::V6(ip).to_canonical())
}

/// Connexion de lien pour un client : ouverte vers le relais, identifiée une fois l'adresse du
/// client reçue, puis recopiée vers le RetroArch local.
fn link(id: [u8; 12], address: Receiver<Option<IpAddr>>, ctx: LinkCtx) {
    let deadline = Instant::now() + LINK_TIMEOUT;
    let Ok(mut outside) = TcpStream::connect_timeout(&ctx.relay, CONNECT_TIMEOUT) else { return };
    let Ok(peer) = address.recv_timeout(deadline.saturating_duration_since(Instant::now())) else { return };
    if outside.write_all(&[&RELAY_LINK[..], &id].concat()).is_err() {
        return;
    }
    let Ok(inside) = connect_local(ctx.retroarch_port, &[]) else {
        let _ = outside.shutdown(Shutdown::Both);
        return;
    };
    let (Ok(o), Ok(i)) = (outside.try_clone(), inside.try_clone()) else { return };
    let lid = ctx.next_id.fetch_add(1, Ordering::SeqCst);
    let mut links = lock(&ctx.links);
    if ctx.stop.load(Ordering::SeqCst) {
        let _ = outside.shutdown(Shutdown::Both);
        let _ = inside.shutdown(Shutdown::Both);
        return;
    }
    links.insert(lid, [o, i]);
    let _ = ctx.events.send(RelayEvent::Linked { id: lid, peer });
    let (done_links, done_events) = (ctx.links.clone(), ctx.events.clone());
    splice(outside, inside, move || {
        lock(&done_links).remove(&lid);
        let _ = done_events.send(RelayEvent::Unlinked { id: lid });
    });
    drop(links);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::netplay::gate::{Gate, GateEvent, GateOptions};
    use crate::netplay::types::RouteKind;
    use std::io;
    use std::net::{Ipv4Addr, TcpListener};

    const WAIT: Duration = Duration::from_secs(3);
    const SESSION: [u8; 12] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const LINK: [u8; 12] = [0xA0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0xAB];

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

    /// Faux relais : écoute, et rend la connexion de session après avoir joué `RATS`.
    struct FakeRelay {
        listener: TcpListener,
        port: u16,
    }

    impl FakeRelay {
        fn new() -> FakeRelay {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            let port = listener.local_addr().unwrap().port();
            FakeRelay { listener, port }
        }

        fn candidate(&self) -> Candidate {
            Candidate { server: "madrid".into(), addr: "127.0.0.1".into(), port: self.port }
        }

        fn accept(&self) -> TcpStream {
            let (s, _) = self.listener.accept().unwrap();
            s.set_read_timeout(Some(WAIT)).unwrap();
            s
        }

        fn accept_session(&self) -> TcpStream {
            let mut s = self.accept();
            let mut req = [0u8; 16];
            s.read_exact(&mut req).unwrap();
            assert_eq!(&req[..4], RELAY_SESSION);
            assert_eq!(&req[4..], &[0u8; 12], "nouvelle session : identifiant nul");
            s.write_all(&[&RELAY_SESSION[..], &SESSION].concat()).unwrap();
            s
        }
    }

    fn read_n(s: &mut TcpStream, n: usize) -> Vec<u8> {
        let mut buf = vec![0u8; n];
        s.read_exact(&mut buf).unwrap();
        buf
    }

    /// Le relais annonce un client et mène le lien jusqu'à la recopie ; rend la connexion du client.
    fn link_client(relay: &FakeRelay, control: &mut TcpStream, peer: [u8; 16]) -> TcpStream {
        control.write_all(&[&RELAY_LINK[..], &LINK].concat()).unwrap();
        assert_eq!(read_n(control, 16), [&RELAY_ADDR[..], &LINK].concat(), "adresse du client demandée");
        let mut link = relay.accept();
        control.write_all(&[&RELAY_ADDR[..], &LINK, &peer].concat()).unwrap();
        assert_eq!(read_n(&mut link, 16), [&RELAY_LINK[..], &LINK].concat(), "lien identifié");
        link
    }

    fn v4_mapped(ip: [u8; 4]) -> [u8; 16] {
        let mut a = [0u8; 16];
        a[10] = 0xff;
        a[11] = 0xff;
        a[12..].copy_from_slice(&ip);
        a
    }

    #[test]
    fn session_ping_lien_et_perte() {
        let relay = FakeRelay::new();
        let candidate = relay.candidate();
        let server = thread::spawn(move || {
            let control = relay.accept_session();
            (relay, control)
        });
        let (tx, events) = mpsc::channel();
        let session = open_at(&[candidate], fake_retroarch(), tx).expect("session ouverte");
        let (relay, mut control) = server.join().unwrap();
        assert_eq!(session.info.server, "madrid");
        assert_eq!(session.info.session, "AQIDBAUGBwgJCgsM", "base64 standard, comme --mitm-session");

        control.write_all(RELAY_PING).unwrap();
        assert_eq!(read_n(&mut control, 4), RELAY_PING);

        let mut client = link_client(&relay, &mut control, v4_mapped([203, 0, 113, 5]));
        assert_eq!(events.recv_timeout(WAIT).unwrap(), RelayEvent::Linked { id: 1, peer: Some("203.0.113.5".parse().unwrap()) });
        client.write_all(b"RANP par le relais").unwrap();
        assert_eq!(read_n(&mut client, 18), b"RANP par le relais");
        drop(client);
        assert_eq!(events.recv_timeout(WAIT).unwrap(), RelayEvent::Unlinked { id: 1 });

        drop(control);
        assert_eq!(events.recv_timeout(WAIT).unwrap(), RelayEvent::Lost);
        session.close();
    }

    #[test]
    fn fermeture_sans_perte_signalee() {
        let relay = FakeRelay::new();
        let candidate = relay.candidate();
        let server = thread::spawn(move || {
            let control = relay.accept_session();
            (relay, control)
        });
        let (tx, events) = mpsc::channel();
        let session = open_at(&[candidate], fake_retroarch(), tx).unwrap();
        let (relay, mut control) = server.join().unwrap();
        let mut client = link_client(&relay, &mut control, [0u8; 16]);
        assert_eq!(events.recv_timeout(WAIT).unwrap(), RelayEvent::Linked { id: 1, peer: None });
        // recopies déjà bloquées en lecture : sous Windows, `shutdown` seul ne les réveillait pas
        thread::sleep(Duration::from_millis(300));
        session.close();
        let mut rest = Vec::new();
        let _ = client.read_to_end(&mut rest);
        assert!(rest.is_empty(), "lien coupé");
        let mut rest = Vec::new();
        let _ = control.read_to_end(&mut rest);
        assert!(rest.is_empty(), "session refermée");
        assert_eq!(events.recv_timeout(WAIT).unwrap(), RelayEvent::Unlinked { id: 1 });
        assert!(events.recv_timeout(Duration::from_millis(200)).is_err(), "pas de Lost après une fermeture voulue");
    }

    #[test]
    fn relais_muet_ou_absent() {
        // accepte la connexion mais ne répond jamais à RATS
        let mute = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let mute_port = mute.local_addr().unwrap().port();
        let dead_port = super::super::gate::free_local_port().unwrap();
        let candidates = [
            Candidate { server: "nyc".into(), addr: "127.0.0.1".into(), port: mute_port },
            Candidate { server: "singapore".into(), addr: "127.0.0.1".into(), port: dead_port },
        ];
        let (tx, _events) = mpsc::channel();
        assert!(open_at(&candidates, 1, tx).is_none());
        let (tx, _events) = mpsc::channel();
        assert!(open_at(&[], 1, tx).is_none());
        drop(mute);
    }

    #[test]
    fn reponse_tunnel() {
        assert_eq!(parse_tunnel("tunnel_addr=europe-west1.relay.retroarch.com\ntunnel_port=55435\n"), Some(("europe-west1.relay.retroarch.com".into(), 55435)));
        assert_eq!(parse_tunnel("tunnel_port=55435\r\ntunnel_addr=x.example\r\n"), Some(("x.example".into(), 55435)));
        assert_eq!(parse_tunnel("tunnel_addr=\ntunnel_port=55435\n"), None);
        assert_eq!(parse_tunnel("tunnel_addr=a\ntunnel_port=0\n"), None);
        assert_eq!(parse_tunnel("<html>"), None);
    }

    #[test]
    fn porte_avec_relais() {
        let relay = FakeRelay::new();
        let candidate = relay.candidate();
        let server = thread::spawn(move || {
            let control = relay.accept_session();
            (relay, control)
        });
        let options = GateOptions { retroarch_port: fake_retroarch(), probe_token: [3; 16], upnp: false, relay: true };
        let (gate, opened, events) = Gate::open_with(options, move |port, tx| open_at(&[candidate], port, tx)).unwrap();
        let (relay, mut control) = server.join().unwrap();
        assert_eq!(opened.relay.as_ref().map(|r| r.session.as_str()), Some("AQIDBAUGBwgJCgsM"));

        let mut client = link_client(&relay, &mut control, v4_mapped([198, 51, 100, 7]));
        match events.recv_timeout(WAIT).unwrap() {
            GateEvent::Connected { via, peer, .. } => {
                assert_eq!(via, RouteKind::Relay);
                assert_eq!(peer, Some("198.51.100.7".parse().unwrap()));
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(gate.connections(), 1);
        client.write_all(b"RANP").unwrap();
        assert_eq!(read_n(&mut client, 4), b"RANP");

        // connexion directe en même temps
        let mut direct = TcpStream::connect((Ipv4Addr::LOCALHOST, gate.port())).unwrap();
        direct.set_read_timeout(Some(WAIT)).unwrap();
        direct.write_all(b"RANP direct").unwrap();
        assert_eq!(read_n(&mut direct, 11), b"RANP direct");
        assert!(matches!(events.recv_timeout(WAIT).unwrap(), GateEvent::Connected { via: RouteKind::Lan, .. }));
        assert_eq!(gate.connections(), 2);

        drop(client);
        assert!(matches!(events.recv_timeout(WAIT).unwrap(), GateEvent::Closed { .. }));
        assert_eq!(gate.connections(), 1);
        drop(control);
        assert_eq!(events.recv_timeout(WAIT).unwrap(), GateEvent::RelayLost);
        // la connexion directe continue
        direct.write_all(b"RANP encore").unwrap();
        assert_eq!(read_n(&mut direct, 11), b"RANP encore");
        gate.close();
    }

    #[test]
    fn porte_sans_relais_disponible() {
        let options = GateOptions { retroarch_port: fake_retroarch(), probe_token: [3; 16], upnp: false, relay: true };
        let (gate, opened, events) = Gate::open_with(options, |_, _| None).unwrap();
        assert!(opened.relay.is_none());
        let mut direct = TcpStream::connect((Ipv4Addr::LOCALHOST, gate.port())).unwrap();
        direct.set_read_timeout(Some(WAIT)).unwrap();
        direct.write_all(b"RANP").unwrap();
        assert_eq!(read_n(&mut direct, 4), b"RANP");
        assert!(matches!(events.recv_timeout(WAIT).unwrap(), GateEvent::Connected { .. }));
    }

    /// Essai réel, à la main : `cargo test --lib essai_reel_relais -- --ignored --nocapture`.
    /// Ouvre une session sur le relais public le plus proche puis la referme ; n'affiche pas l'identifiant.
    #[test]
    #[ignore]
    fn essai_reel_relais() {
        let (tx, _events) = mpsc::channel();
        let candidates = lookup_all();
        println!("relais connus : {:?}", candidates.iter().map(|c| c.server.as_str()).collect::<Vec<_>>());
        let session = open(fake_retroarch(), tx).expect("aucun relais n'a ouvert de session");
        println!("session ouverte sur {}", session.info.server);
        // faux invité, comme RetroArch avec --mitm-session : RATS + identifiant, puis ses octets
        let id = base64::engine::general_purpose::STANDARD.decode(&session.info.session).unwrap();
        let mut client = TcpStream::connect((session.info.addr.as_str(), session.info.port)).unwrap();
        client.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        client.write_all(&[&RELAY_SESSION[..], &id].concat()).unwrap();
        client.write_all(b"RANP essai reel").unwrap();
        match _events.recv_timeout(Duration::from_secs(10)) {
            Ok(RelayEvent::Linked { peer, .. }) => println!("lien établi (adresse du client connue : {})", peer.is_some()),
            other => panic!("pas de lien : {other:?}"),
        }
        assert_eq!(read_n(&mut client, 15), b"RANP essai reel", "recopie par le relais");
        println!("recopie aller-retour par le relais : bonne");
        drop(client);
        session.close();
    }
}
