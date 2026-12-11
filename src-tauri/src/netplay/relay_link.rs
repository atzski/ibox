//! Connexion d'un iBox au relais iRelay (`docs/online-multiplayer/RELAIS.md` §5, §6).
//!
//! [`RelayLink::connect`] ouvre la connexion (UDP, WebSocket, ou UDP puis WebSocket), envoie le
//! ticket et attend l'accueil. Ensuite :
//! - [`RelayLink::send`] : données vers un numéro (0 = hôte, 255 = tous les autres) ;
//! - le `Receiver<RelayEvent>` rendu par `connect` : données reçues, arrivées et départs, perte ;
//! - [`RelayLink::refresh`] : ticket neuf d'iNetbox, à passer toutes les `refresh_in` secondes.
//!
//! Un fil lit le transport, un autre envoie les PING (5 s), refait HELLO après un long silence
//! (changement de réseau) et déclare la connexion perdue après 30 s. Aucune adresse, aucun ticket,
//! aucun contenu dans les journaux.

use std::net::{SocketAddr, ToSocketAddrs, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use tungstenite::Message;

use super::relay_api::RelayTicket;
use super::relay_proto::{self as p, Incoming, Present, RelayCode, Session};
use super::tunnel;

const HELLO_TIMEOUT: Duration = Duration::from_secs(3);
const HELLO_RESEND: Duration = Duration::from_millis(700);
const PING_EVERY: Duration = Duration::from_secs(5);
/// Silence du relais avant de refaire HELLO (nouvelle adresse après un changement de réseau).
const REHELLO_AFTER: Duration = Duration::from_secs(12);
const LOST_AFTER: Duration = Duration::from_secs(30);
const TICK: Duration = Duration::from_millis(100);
const UDP_READ: Duration = Duration::from_millis(100);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Transport {
    Udp,
    WebSocket,
    /// UDP, puis WebSocket si le relais ne répond pas en UDP (réseau qui bloque l'UDP).
    Auto,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Via {
    Udp,
    WebSocket,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkError {
    /// Refusé par le relais (ticket faux ou expiré, salon plein, relais plein, remplacé…).
    Refused(RelayCode),
    /// Relais muet.
    Timeout,
    Network,
    /// Données plus grosses qu'un paquet (1 400 octets en UDP, 4 096 en WebSocket).
    TooBig,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RelayEvent {
    Data { from: u8, bytes: Vec<u8> },
    /// Un membre est arrivé sur le relais (au départ : un par membre déjà présent).
    Join(u8),
    Leave(u8),
    /// Connexion finie ; plus rien ne viendra.
    Lost(LinkError),
}

enum Out {
    Udp(UdpSocket),
    Ws(Mutex<Sender<Vec<u8>>>),
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

struct Shared {
    out: Out,
    via: Via,
    peer: u8,
    max_data: usize,
    session: Mutex<Option<Session>>,
    ticket: Mutex<String>,
    present: Mutex<Present>,
    events: Mutex<Sender<RelayEvent>>,
    last_rx: Mutex<Instant>,
    last_hello: Mutex<Instant>,
    ping: Mutex<Option<(u32, Instant)>>,
    rtt_ms: AtomicU32,
    stop: AtomicBool,
    lost: AtomicBool,
    welcome: Mutex<Option<Sender<Result<(), LinkError>>>>,
}

impl Shared {
    fn send_raw(&self, packet: Vec<u8>) -> bool {
        match &self.out {
            Out::Udp(s) => s.send(&packet).is_ok(),
            Out::Ws(tx) => lock(tx).send(packet).is_ok(),
        }
    }

    fn event(&self, e: RelayEvent) {
        let _ = lock(&self.events).send(e);
    }

    fn hello(&self) {
        *lock(&self.last_hello) = Instant::now();
        let packet = p::hello(&lock(&self.ticket));
        self.send_raw(packet);
    }

    fn lose(&self, e: LinkError) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(w) = lock(&self.welcome).take() {
            let _ = w.send(Err(e));
            return;
        }
        if !self.lost.swap(true, Ordering::SeqCst) {
            self.event(RelayEvent::Lost(e));
        }
    }

    /// Nouvelle liste des présents : arrivées et départs annoncés (sauf soi-même).
    fn present_now(&self, next: Present) {
        let mut cur = lock(&self.present);
        for n in 0..=255u8 {
            let (was, is) = (p::has(&cur, n), p::has(&next, n));
            if was != is && n != self.peer {
                self.event(if is { RelayEvent::Join(n) } else { RelayEvent::Leave(n) });
            }
        }
        *cur = next;
    }

    fn handle(&self, packet: &[u8]) {
        let Some(incoming) = p::decode(packet) else { return };
        *lock(&self.last_rx) = Instant::now();
        match incoming {
            Incoming::Welcome { session, present, .. } => {
                *lock(&self.session) = Some(session);
                self.present_now(present);
                if let Some(w) = lock(&self.welcome).take() {
                    let _ = w.send(Ok(()));
                }
            }
            Incoming::Pong { nonce, present } => {
                if let Some((sent, at)) = *lock(&self.ping) {
                    if sent == nonce {
                        self.rtt_ms.store(at.elapsed().as_millis().min(u32::MAX as u128) as u32, Ordering::Relaxed);
                    }
                }
                self.present_now(present);
            }
            Incoming::Refreshed { .. } => {}
            Incoming::Join(n) | Incoming::Leave(n) => {
                let mut next = *lock(&self.present);
                p::set(&mut next, n, matches!(incoming, Incoming::Join(_)));
                self.present_now(next);
            }
            Incoming::Data { from, data } => self.event(RelayEvent::Data { from, bytes: data.to_vec() }),
            // session oubliée (relais redémarré, retrait pour silence) : on se représente
            Incoming::Error(RelayCode::UnknownSession) => {
                if lock(&self.welcome).is_none() {
                    self.hello();
                }
            }
            Incoming::Error(RelayCode::RateLimited) => {}
            Incoming::Error(code) => self.lose(LinkError::Refused(code)),
        }
    }

    /// PING, nouvel HELLO après un long silence, perte après 30 s.
    fn tick(&self, nonce: &mut u32, last_ping: &mut Instant) {
        let silence = lock(&self.last_rx).elapsed();
        if silence >= LOST_AFTER {
            self.lose(LinkError::Timeout);
            return;
        }
        if silence >= REHELLO_AFTER && lock(&self.last_hello).elapsed() >= Duration::from_secs(2) {
            self.hello();
        }
        if last_ping.elapsed() >= PING_EVERY {
            *last_ping = Instant::now();
            let session = *lock(&self.session);
            if let Some(s) = session {
                *nonce = nonce.wrapping_add(1);
                *lock(&self.ping) = Some((*nonce, Instant::now()));
                self.send_raw(p::ping(&s, *nonce));
            }
        }
    }
}

/// Connexion au relais ; fermée par [`RelayLink::close`] ou en la lâchant (BYE envoyé).
pub struct RelayLink {
    shared: Arc<Shared>,
}

impl RelayLink {
    /// Ouvre la connexion avec le ticket d'iNetbox et attend l'accueil du relais (3 s par transport).
    pub fn connect(ticket: &RelayTicket, transport: Transport) -> Result<(RelayLink, Receiver<RelayEvent>), LinkError> {
        match transport {
            Transport::Udp => open_udp(ticket),
            Transport::WebSocket => open_ws(ticket),
            Transport::Auto => match open_udp(ticket) {
                Err(LinkError::Timeout | LinkError::Network) => open_ws(ticket),
                other => other,
            },
        }
    }

    /// Envoie `bytes` au membre `dest` (255 : tous les autres). Jeté par le relais au-delà du débit permis.
    pub fn send(&self, dest: u8, bytes: &[u8]) -> Result<(), LinkError> {
        if bytes.is_empty() || bytes.len() > self.shared.max_data {
            return Err(LinkError::TooBig);
        }
        if self.shared.stop.load(Ordering::SeqCst) {
            return Err(LinkError::Network);
        }
        let session = (*lock(&self.shared.session)).ok_or(LinkError::Network)?;
        if self.shared.send_raw(p::data(&session, dest, bytes)) {
            Ok(())
        } else {
            Err(LinkError::Network)
        }
    }

    /// Ticket neuf d'iNetbox (`relay_api::ticket`), gardé aussi pour un nouvel HELLO.
    pub fn refresh(&self, ticket: &str) {
        *lock(&self.shared.ticket) = ticket.to_string();
        let session = *lock(&self.shared.session);
        if let Some(s) = session {
            self.shared.send_raw(p::refresh(&s, ticket));
        }
    }

    /// Mon numéro dans le salon.
    pub fn peer(&self) -> u8 {
        self.shared.peer
    }

    /// Données au plus par envoi sur ce transport.
    pub fn max_data(&self) -> usize {
        self.shared.max_data
    }

    pub fn via(&self) -> Via {
        self.shared.via
    }

    /// Membres présents sur le relais, moi compris.
    pub fn present(&self) -> Vec<u8> {
        p::members(&lock(&self.shared.present))
    }

    /// Aller-retour jusqu'au relais, mesuré par les PING.
    pub fn rtt(&self) -> Option<Duration> {
        match self.shared.rtt_ms.load(Ordering::Relaxed) {
            0 => None,
            ms => Some(Duration::from_millis(ms as u64)),
        }
    }

    pub fn is_open(&self) -> bool {
        !self.shared.stop.load(Ordering::SeqCst)
    }

    pub fn close(&self) {
        if self.shared.stop.swap(true, Ordering::SeqCst) {
            return;
        }
        let session = *lock(&self.shared.session);
        if let Some(s) = session {
            self.shared.send_raw(p::bye(&s));
        }
    }
}

impl Drop for RelayLink {
    fn drop(&mut self) {
        self.close();
    }
}

fn shared(out: Out, via: Via, ticket: &RelayTicket, events: Sender<RelayEvent>, welcome: Sender<Result<(), LinkError>>) -> Arc<Shared> {
    Arc::new(Shared {
        out,
        via,
        peer: ticket.peer,
        max_data: if via == Via::Udp { p::MAX_DATA_UDP } else { p::MAX_DATA_WS },
        session: Mutex::new(None),
        ticket: Mutex::new(ticket.ticket.clone()),
        present: Mutex::new([0u8; 32]),
        events: Mutex::new(events),
        last_rx: Mutex::new(Instant::now()),
        last_hello: Mutex::new(Instant::now()),
        ping: Mutex::new(None),
        rtt_ms: AtomicU32::new(0),
        stop: AtomicBool::new(false),
        lost: AtomicBool::new(false),
        welcome: Mutex::new(Some(welcome)),
    })
}

/// HELLO répété jusqu'à l'accueil ; puis le fil des PING.
fn handshake(sh: Arc<Shared>, welcome: Receiver<Result<(), LinkError>>, events: Receiver<RelayEvent>) -> Result<(RelayLink, Receiver<RelayEvent>), LinkError> {
    let start = Instant::now();
    let result = loop {
        sh.hello();
        match welcome.recv_timeout(HELLO_RESEND) {
            Ok(r) => break r,
            Err(mpsc::RecvTimeoutError::Timeout) if start.elapsed() < HELLO_TIMEOUT && !sh.stop.load(Ordering::SeqCst) => {}
            Err(_) => break Err(LinkError::Timeout),
        }
    };
    if let Err(e) = result {
        sh.stop.store(true, Ordering::SeqCst);
        lock(&sh.welcome).take();
        return Err(e);
    }
    *lock(&sh.last_rx) = Instant::now();
    let timer = sh.clone();
    thread::spawn(move || {
        let (mut nonce, mut last_ping) = (0u32, Instant::now());
        while !timer.stop.load(Ordering::SeqCst) {
            thread::sleep(TICK);
            timer.tick(&mut nonce, &mut last_ping);
        }
    });
    Ok((RelayLink { shared: sh }, events))
}

fn open_udp(ticket: &RelayTicket) -> Result<(RelayLink, Receiver<RelayEvent>), LinkError> {
    let addrs: Vec<SocketAddr> = ticket.relay.udp.to_socket_addrs().map_err(|_| LinkError::Network)?.collect();
    // IPv4 d'abord : la plupart des relais n'écoutent qu'en IPv4
    let addr = addrs.iter().find(|a| a.is_ipv4()).or(addrs.first()).copied().ok_or(LinkError::Network)?;
    let bind: SocketAddr = if addr.is_ipv4() { "0.0.0.0:0".parse().unwrap() } else { "[::]:0".parse().unwrap() };
    let sock = UdpSocket::bind(bind).map_err(|_| LinkError::Network)?;
    sock.connect(addr).map_err(|_| LinkError::Network)?;
    sock.set_read_timeout(Some(UDP_READ)).map_err(|_| LinkError::Network)?;
    let reader = sock.try_clone().map_err(|_| LinkError::Network)?;
    let (tx, rx) = mpsc::channel();
    let (wtx, wrx) = mpsc::channel();
    let sh = shared(Out::Udp(sock), Via::Udp, ticket, tx, wtx);
    let r = sh.clone();
    thread::spawn(move || {
        let mut buf = vec![0u8; 2048];
        while !r.stop.load(Ordering::SeqCst) {
            match reader.recv(&mut buf) {
                Ok(n) => r.handle(&buf[..n]),
                // délai de lecture, ou « connexion réinitialisée » de Windows après un ICMP : on continue
                Err(_) => {}
            }
        }
    });
    handshake(sh, wrx, rx)
}

fn open_ws(ticket: &RelayTicket) -> Result<(RelayLink, Receiver<RelayEvent>), LinkError> {
    // le relais n'attend aucun jeton de compte : le ticket voyage dans HELLO
    let ws = tunnel::connect(&ticket.relay.ws, "").map_err(|_| LinkError::Network)?;
    let (out_tx, out_rx) = mpsc::channel::<Vec<u8>>();
    let (tx, rx) = mpsc::channel();
    let (wtx, wrx) = mpsc::channel();
    let sh = shared(Out::Ws(Mutex::new(out_tx)), Via::WebSocket, ticket, tx, wtx);
    let r = sh.clone();
    thread::spawn(move || {
        tunnel::pump(ws, out_rx, &r.stop, |m| {
            if let Message::Binary(b) = m {
                r.handle(&b);
            }
        });
        if !r.stop.load(Ordering::SeqCst) {
            r.lose(LinkError::Network);
        }
    });
    handshake(sh, wrx, rx)
}
