//! Ponts entre un émulateur qui parle UDP en local et le relais iRelay
//! (`docs/online-multiplayer/RELAIS.md` §6). Même forme que `tunnel.rs` :
//!
//! - [`host`] : chez l'hôte, une socket UDP locale par invité vers `127.0.0.1:<port de l'émulateur>`
//!   (Dolphin, salle Azahar) ; l'émulateur voit chaque invité comme un client local distinct ;
//! - [`guest`] : chez l'invité, l'émulateur se connecte à `127.0.0.1:<port>` rendu par le pont ;
//! - [`switch`] : réseau local émulé (xemu `net.udp.remote_addr`, trames Ethernet), commutateur à
//!   apprentissage : trame vers le membre qui porte l'adresse MAC de destination, sinon à tous.
//!
//! Chaque pont prend la connexion et ses évènements ; il rend un `Receiver<RelayEvent>` sans les
//! données (arrivées, départs, perte) pour l'affichage des connexions.

use std::collections::HashMap;
use std::io;
use std::net::{SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use super::relay_link::{RelayEvent, RelayLink};
use super::relay_proto::{BROADCAST, HOST};
use super::tunnel::read_udp;

const UDP_READ: Duration = Duration::from_millis(200);
const EVENT_WAIT: Duration = Duration::from_millis(200);

/// Pont ouvert ; arrêté par `close` ou en le lâchant (la connexion au relais est fermée avec lui).
pub struct Bridge {
    stop: Arc<AtomicBool>,
    link: Arc<RelayLink>,
    /// Invité : port local où son émulateur se connecte. Hôte et commutateur : port de l'émulateur.
    pub port: u16,
}

impl Bridge {
    pub fn link(&self) -> &RelayLink {
        &self.link
    }

    pub fn close(&self) {
        self.stop.store(true, Ordering::SeqCst);
        self.link.close();
    }
}

impl Drop for Bridge {
    fn drop(&mut self) {
        self.close();
    }
}

/// Relaie les évènements sans les données vers l'appelant ; `false` quand la connexion est perdue.
fn forward(e: &RelayEvent, status: &Sender<RelayEvent>) -> bool {
    match e {
        RelayEvent::Data { .. } => true,
        RelayEvent::Lost(_) => {
            let _ = status.send(e.clone());
            false
        }
        other => {
            let _ = status.send(other.clone());
            true
        }
    }
}

struct Peer {
    sock: UdpSocket,
    stop: Arc<AtomicBool>,
}

impl Drop for Peer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

/// Hôte : relie chaque invité du relais à l'émulateur qui héberge sur `127.0.0.1:emulator_port`.
pub fn host(link: RelayLink, events: Receiver<RelayEvent>, emulator_port: u16) -> io::Result<(Bridge, Receiver<RelayEvent>)> {
    let link = Arc::new(link);
    let stop = Arc::new(AtomicBool::new(false));
    let (status_tx, status_rx) = mpsc::channel();
    let (l, s) = (link.clone(), stop.clone());
    thread::spawn(move || {
        let mut peers: HashMap<u8, Peer> = HashMap::new();
        let open = |from: u8| -> io::Result<Peer> {
            let sock = UdpSocket::bind(("127.0.0.1", 0))?;
            sock.connect(("127.0.0.1", emulator_port))?;
            sock.set_read_timeout(Some(UDP_READ))?;
            let reader = sock.try_clone()?;
            let stop = Arc::new(AtomicBool::new(false));
            let (stop2, link2) = (stop.clone(), l.clone());
            // un datagramme trop gros pour un paquet est jeté (le couper le rendrait faux) : ENet reste sous 1 400 octets
            thread::spawn(move || read_udp(&reader, &stop2, |data, _| {
                let _ = link2.send(from, data);
            }));
            Ok(Peer { sock, stop })
        };
        while !s.load(Ordering::SeqCst) {
            let e = match events.recv_timeout(EVENT_WAIT) {
                Ok(e) => e,
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => break,
            };
            match &e {
                RelayEvent::Data { from, bytes } if *from != HOST => {
                    if !peers.contains_key(from) {
                        match open(*from) {
                            Ok(p) => {
                                peers.insert(*from, p);
                            }
                            Err(_) => continue,
                        }
                    }
                    let _ = peers[from].sock.send(bytes);
                }
                RelayEvent::Leave(n) => {
                    peers.remove(n);
                }
                _ => {}
            }
            if !forward(&e, &status_tx) {
                break;
            }
        }
        s.store(true, Ordering::SeqCst);
    });
    Ok((Bridge { stop, link, port: emulator_port }, status_rx))
}

/// Invité : l'émulateur se connecte à `127.0.0.1:<bridge.port>` ; tout part vers l'hôte.
pub fn guest(link: RelayLink, events: Receiver<RelayEvent>) -> io::Result<(Bridge, Receiver<RelayEvent>)> {
    let sock = UdpSocket::bind(("127.0.0.1", 0))?;
    sock.set_read_timeout(Some(UDP_READ))?;
    let port = sock.local_addr()?.port();
    let link = Arc::new(link);
    let stop = Arc::new(AtomicBool::new(false));
    // dernière adresse locale de l'émulateur (son port peut changer s'il rouvre sa socket)
    let emulator: Arc<Mutex<Option<SocketAddr>>> = Arc::new(Mutex::new(None));
    let reader = sock.try_clone()?;
    let (l, s, em) = (link.clone(), stop.clone(), emulator.clone());
    thread::spawn(move || read_udp(&reader, &s, |data, from| {
        if from.ip().is_loopback() {
            *em.lock().unwrap_or_else(|e| e.into_inner()) = Some(from);
            let _ = l.send(HOST, data);
        }
    }));
    let (status_tx, status_rx) = mpsc::channel();
    let s = stop.clone();
    thread::spawn(move || {
        while !s.load(Ordering::SeqCst) {
            let e = match events.recv_timeout(EVENT_WAIT) {
                Ok(e) => e,
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => break,
            };
            if let RelayEvent::Data { from: HOST, bytes } = &e {
                let to = *emulator.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(to) = to {
                    let _ = sock.send_to(bytes, to);
                }
            }
            if !forward(&e, &status_tx) {
                break;
            }
        }
        s.store(true, Ordering::SeqCst);
    });
    Ok((Bridge { stop, link, port }, status_rx))
}

/// Adresse MAC d'une trame Ethernet (destination à 0, source à 6).
fn mac(frame: &[u8], at: usize) -> Option<[u8; 6]> {
    frame.get(at..at + 6).map(|m| [m[0], m[1], m[2], m[3], m[4], m[5]])
}

/// Commutateur : l'émulateur envoie ses trames à `127.0.0.1:<listen>` (second élément rendu, à mettre
/// dans `net.udp.remote_addr` de xemu) et les reçoit sur `127.0.0.1:emulator_port` (`net.udp.bind_addr`).
pub fn switch(link: RelayLink, events: Receiver<RelayEvent>, emulator_port: u16) -> io::Result<(Bridge, u16, Receiver<RelayEvent>)> {
    let sock = UdpSocket::bind(("127.0.0.1", 0))?;
    sock.set_read_timeout(Some(UDP_READ))?;
    let listen = sock.local_addr()?.port();
    let link = Arc::new(link);
    let stop = Arc::new(AtomicBool::new(false));
    // MAC apprise → numéro du membre qui la porte
    let table: Arc<Mutex<HashMap<[u8; 6], u8>>> = Arc::new(Mutex::new(HashMap::new()));
    let reader = sock.try_clone()?;
    let (l, s, t) = (link.clone(), stop.clone(), table.clone());
    thread::spawn(move || read_udp(&reader, &s, |frame, from| {
        if !from.ip().is_loopback() || frame.len() < 14 || frame.len() > l.max_data() {
            return;
        }
        let dest = mac(frame, 0)
            .filter(|m| m[0] & 1 == 0)
            .and_then(|m| t.lock().unwrap_or_else(|e| e.into_inner()).get(&m).copied())
            .unwrap_or(BROADCAST);
        let _ = l.send(dest, frame);
    }));
    let (status_tx, status_rx) = mpsc::channel();
    let s = stop.clone();
    thread::spawn(move || {
        while !s.load(Ordering::SeqCst) {
            let e = match events.recv_timeout(EVENT_WAIT) {
                Ok(e) => e,
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => break,
            };
            match &e {
                RelayEvent::Data { from, bytes } => {
                    if let Some(src) = mac(bytes, 6).filter(|m| m[0] & 1 == 0) {
                        table.lock().unwrap_or_else(|e| e.into_inner()).insert(src, *from);
                    }
                    let _ = sock.send_to(bytes, ("127.0.0.1", emulator_port));
                }
                RelayEvent::Leave(n) => table.lock().unwrap_or_else(|e| e.into_inner()).retain(|_, p| p != n),
                _ => {}
            }
            if !forward(&e, &status_tx) {
                break;
            }
        }
        s.store(true, Ordering::SeqCst);
    });
    Ok((Bridge { stop, link, port: emulator_port }, listen, status_rx))
}

/// Essai de bout en bout : vrai relais (Node, `services/inetbox/test/relay-e2e.helper.ts`), vrais
/// clients en UDP et en WebSocket, faux émulateurs en UDP local. Sauté si Node ou les modules
/// d'iNetbox manquent (`npm ci` dans `services/inetbox`).
#[cfg(test)]
mod e2e {
    use super::*;
    use crate::netplay::relay_api::RelayTicket;
    use crate::netplay::relay_link::{LinkError, Transport};
    use crate::netplay::relay_proto::RelayCode;
    use std::io::{BufRead, BufReader};
    use std::path::PathBuf;
    use std::process::{Child, Command, Stdio};
    use std::time::Instant;

    struct Helper {
        child: Child,
    }

    impl Drop for Helper {
        fn drop(&mut self) {
            drop(self.child.stdin.take());
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }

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
        thread::spawn(move || {
            let mut line = String::new();
            let _ = BufReader::new(out).read_line(&mut line);
            let _ = tx.send(line);
        });
        let line = rx.recv_timeout(Duration::from_secs(30)).ok()?;
        Some((Helper { child }, serde_json::from_str(&line).ok()?))
    }

    fn ticket(v: &serde_json::Value) -> RelayTicket {
        serde_json::from_value(v.clone()).unwrap()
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

    fn wait_for(events: &Receiver<RelayEvent>, want: &RelayEvent) -> bool {
        let end = Instant::now() + Duration::from_secs(5);
        while Instant::now() < end {
            if let Ok(e) = events.recv_timeout(Duration::from_millis(100)) {
                if &e == want {
                    return true;
                }
            }
        }
        false
    }

    #[test]
    fn relais_de_bout_en_bout() {
        let Some((_helper, cfg)) = start() else { return };

        // ticket signé par une autre clé : refusé dès l'accueil
        assert_eq!(RelayLink::connect(&ticket(&cfg["forged"]), Transport::Udp).err(), Some(LinkError::Refused(RelayCode::BadTicket)));

        // étoile : hôte en UDP, un invité en WebSocket, un autre en Auto (UDP)
        let emulator = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        let emulator_port = emulator.local_addr().unwrap().port();
        let (host_link, host_events) = RelayLink::connect(&ticket(&cfg["star"][0]), Transport::Udp).unwrap();
        assert_eq!(host_link.peer(), 0);
        let (host_bridge, host_status) = host(host_link, host_events, emulator_port).unwrap();
        let (g1_link, g1_events) = RelayLink::connect(&ticket(&cfg["star"][1]), Transport::WebSocket).unwrap();
        assert_eq!(g1_link.via(), crate::netplay::relay_link::Via::WebSocket);
        let (g2_link, g2_events) = RelayLink::connect(&ticket(&cfg["star"][2]), Transport::Auto).unwrap();
        assert_eq!(g2_link.via(), crate::netplay::relay_link::Via::Udp);
        assert!(wait_for(&host_status, &RelayEvent::Join(1)));
        assert!(wait_for(&host_status, &RelayEvent::Join(2)));
        let (g1, _g1_status) = guest(g1_link, g1_events).unwrap();
        let (g2, _g2_status) = guest(g2_link, g2_events).unwrap();

        // chaque émulateur invité parle à son pont local ; l'émulateur hôte voit deux clients distincts
        let e1 = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        let e2 = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        e1.send_to(b"bonjour-1", ("127.0.0.1", g1.port)).unwrap();
        let (got1, from1) = recv(&emulator).expect("datagramme de l'invité 1");
        assert_eq!(got1, b"bonjour-1");
        e2.send_to(b"bonjour-2", ("127.0.0.1", g2.port)).unwrap();
        let (got2, from2) = recv(&emulator).expect("datagramme de l'invité 2");
        assert_eq!(got2, b"bonjour-2");
        assert_ne!(from1, from2);
        // réponses de l'émulateur hôte, chacune à son invité
        emulator.send_to(b"salut-1", from1).unwrap();
        emulator.send_to(b"salut-2", from2).unwrap();
        assert_eq!(recv(&e1).expect("réponse 1").0, b"salut-1");
        assert_eq!(recv(&e2).expect("réponse 2").0, b"salut-2");
        // gros datagramme (ENet découpe sous 1 400 octets) : passe entier
        let big = vec![7u8; 1300];
        e2.send_to(&big, ("127.0.0.1", g2.port)).unwrap();
        assert_eq!(recv(&emulator).expect("gros datagramme").0, big);

        // un invité part : l'hôte l'apprend
        g1.close();
        assert!(wait_for(&host_status, &RelayEvent::Leave(1)));
        drop(g2);
        drop(host_bridge);

        // réseau local émulé : trame diffusée, puis réponse adressée apprise par le commutateur
        let x0 = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        let x1 = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        let (l0, ev0) = RelayLink::connect(&ticket(&cfg["lan"][0]), Transport::Udp).unwrap();
        let (l1, ev1) = RelayLink::connect(&ticket(&cfg["lan"][1]), Transport::Udp).unwrap();
        let (_s0, listen0, st0) = switch(l0, ev0, x0.local_addr().unwrap().port()).unwrap();
        let (_s1, listen1, _st1) = switch(l1, ev1, x1.local_addr().unwrap().port()).unwrap();
        assert!(wait_for(&st0, &RelayEvent::Join(1)));
        let mac0 = [0x02, 0, 0, 0, 0, 0xa0];
        let mac1 = [0x02, 0, 0, 0, 0, 0xa1];
        let frame = |dst: [u8; 6], src: [u8; 6], body: &[u8]| [&dst[..], &src[..], &[0x08, 0x00], body].concat();
        let broadcast = frame([0xff; 6], mac0, b"qui est la");
        x0.send_to(&broadcast, ("127.0.0.1", listen0)).unwrap();
        assert_eq!(recv(&x1).expect("diffusion").0, broadcast);
        let reply = frame(mac0, mac1, b"moi");
        x1.send_to(&reply, ("127.0.0.1", listen1)).unwrap();
        assert_eq!(recv(&x0).expect("réponse adressée").0, reply);
    }
}
