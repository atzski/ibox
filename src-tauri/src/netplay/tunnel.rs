//! Tunnel d'iNetbox des salons Dolphin (étude `ETUDE-AU-DELA-RETROARCH.md` §5).
//!
//! Dolphin n'a pas de relais : chaque iBox parle à son Dolphin en UDP local et recopie les
//! datagrammes sur une WebSocket d'iNetbox (`GET /v1/netplay/lobbies/:id/tunnel`), réservée aux
//! membres du salon. Personne ne voit l'adresse de personne, salons publics compris.
//!
//! - Hôte : une WebSocket ; pour chaque invité annoncé (`{"t":"open","peer":n}`), une socket UDP
//!   locale reliée au port où Dolphin héberge. Trames binaires : `[n° d'invité][datagramme]`.
//! - Invité : une socket UDP locale (`127.0.0.1:<port>`) où son Dolphin se connecte ; trames
//!   binaires = datagrammes seuls.
//!
//! Un seul fil par WebSocket, réveillé par la socket ou par chaque trame que les fils UDP mettent en
//! file (`pump`). Aucun contenu n'est lu ni écrit dans les journaux.

use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tungstenite::client::IntoClientRequest;
use tungstenite::{Message, WebSocket};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Garde la connexion vivante derrière les proxys (Render coupe une socket muette).
const PING_EVERY: Duration = Duration::from_secs(20);
const UDP_READ: Duration = Duration::from_millis(200);
/// iNetbox refuse les trames de plus de 4096 octets (numéro d'invité compris).
pub const MAX_DATAGRAM: usize = 4095;

/// Flux de la WebSocket : TCP simple (iNetbox local, tests) ou TLS.
pub enum Stream {
    Plain(TcpStream),
    #[cfg(not(target_os = "android"))]
    Tls(Box<native_tls::TlsStream<TcpStream>>),
}

impl Stream {
    fn tcp(&self) -> &TcpStream {
        match self {
            Stream::Plain(s) => s,
            #[cfg(not(target_os = "android"))]
            Stream::Tls(s) => s.get_ref(),
        }
    }
}

impl Read for Stream {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            Stream::Plain(s) => s.read(buf),
            #[cfg(not(target_os = "android"))]
            Stream::Tls(s) => s.read(buf),
        }
    }
}

impl Write for Stream {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        match self {
            Stream::Plain(s) => s.write(buf),
            #[cfg(not(target_os = "android"))]
            Stream::Tls(s) => s.write(buf),
        }
    }
    fn flush(&mut self) -> io::Result<()> {
        match self {
            Stream::Plain(s) => s.flush(),
            #[cfg(not(target_os = "android"))]
            Stream::Tls(s) => s.flush(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TunnelError {
    /// iNetbox a répondu sans ouvrir le tunnel (statut HTTP) : 404 d'un serveur plus ancien, 400, 410…
    Refused(u16),
    /// Injoignable, coupé pendant l'ouverture, adresse invalide.
    Network,
}

#[cfg(not(target_os = "android"))]
fn tls(host: &str, tcp: TcpStream) -> Result<Stream, TunnelError> {
    let connector = native_tls::TlsConnector::new().map_err(|_| TunnelError::Network)?;
    connector.connect(host, tcp).map(|s| Stream::Tls(Box::new(s))).map_err(|_| TunnelError::Network)
}

#[cfg(target_os = "android")]
fn tls(_host: &str, _tcp: TcpStream) -> Result<Stream, TunnelError> {
    Err(TunnelError::Network)
}

/// Ouvre la WebSocket `url` (`wss://…` ou `ws://` en local) avec le jeton du compte.
pub fn connect(url: &str, token: &str) -> Result<WebSocket<Stream>, TunnelError> {
    let parsed = reqwest::Url::parse(url).map_err(|_| TunnelError::Network)?;
    let secure = match parsed.scheme() {
        "wss" => true,
        "ws" => false,
        _ => return Err(TunnelError::Network),
    };
    let host = parsed.host_str().ok_or(TunnelError::Network)?.trim_matches(['[', ']']).to_string();
    let port = parsed.port_or_known_default().ok_or(TunnelError::Network)?;
    let addrs: Vec<SocketAddr> = (host.as_str(), port).to_socket_addrs().map_err(|_| TunnelError::Network)?.collect();
    let tcp = addrs.iter().find_map(|a| TcpStream::connect_timeout(a, CONNECT_TIMEOUT).ok()).ok_or(TunnelError::Network)?;
    let _ = tcp.set_nodelay(true);
    let _ = tcp.set_read_timeout(Some(CONNECT_TIMEOUT));
    let stream = if secure { tls(&host, tcp)? } else { Stream::Plain(tcp) };
    let mut request = url.into_client_request().map_err(|_| TunnelError::Network)?;
    let auth = format!("Bearer {token}").parse().map_err(|_| TunnelError::Network)?;
    request.headers_mut().insert("Authorization", auth);
    // preuve « iBox officiel » pour iNetbox (inutile au relais, qui vérifie son ticket)
    if !token.is_empty() {
        if let Some(proof) = crate::client_proof::proof("GET", parsed.path()).and_then(|p| p.parse().ok()) {
            request.headers_mut().insert(crate::client_proof::HEADER, proof);
        }
    }
    let (ws, _) = tungstenite::client::client(request, stream).map_err(|e| match e {
        tungstenite::HandshakeError::Failure(tungstenite::Error::Http(response)) => TunnelError::Refused(response.status().as_u16()),
        _ => TunnelError::Network,
    })?;
    Ok(ws)
}

fn quiet(e: &tungstenite::Error) -> bool {
    matches!(e, tungstenite::Error::Io(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut))
}

/// Ce qui donne à `pump` la socket TCP sous la WebSocket, pour attendre ses évènements.
pub trait TcpBacked {
    fn tcp_stream(&self) -> &TcpStream;
}

impl TcpBacked for Stream {
    fn tcp_stream(&self) -> &TcpStream {
        self.tcp()
    }
}

impl TcpBacked for TcpStream {
    fn tcp_stream(&self) -> &TcpStream {
        self
    }
}

/// Boucle d'une WebSocket jusqu'à `stop` ou la coupure : messages reçus vers `on_message`, trames
/// binaires de `outbound` envoyées.
///
/// Pilotée par les évènements (BANC.md, B2) : socket non bloquante, et le fil attend à la fois la
/// socket et un réveil local que pose chaque trame mise en file (`WSAPoll` sous Windows, `poll`
/// ailleurs). Une trame part donc aussitôt, sans dépendre de l'horloge du système (15,6 ms sous
/// Windows, ce qui ajoutait ~30 ms à chaque aller-retour avec l'ancienne lecture à délai).
pub fn pump<S: Read + Write + TcpBacked>(mut ws: WebSocket<S>, outbound: Receiver<Vec<u8>>, stop: &AtomicBool, mut on_message: impl FnMut(Message)) {
    let Ok(waker) = Waker::new().map(Arc::new) else { return };
    if ws.get_ref().tcp_stream().set_nonblocking(true).is_err() {
        return;
    }
    let (tx, frames) = mpsc::channel::<Vec<u8>>();
    let done = Arc::new(AtomicBool::new(false));
    // relais de la file des appelants vers celle du fil, avec réveil ; s'arrête avec `pump`
    let (waker2, done2) = (waker.clone(), done.clone());
    thread::spawn(move || {
        while !done2.load(Ordering::SeqCst) {
            match outbound.recv_timeout(IDLE_WAIT) {
                Ok(frame) => {
                    if tx.send(frame).is_err() {
                        return;
                    }
                    waker2.wake();
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
            }
        }
    });
    run(&mut ws, &frames, &waker, stop, &mut on_message);
    done.store(true, Ordering::SeqCst);
}

/// Attente sans évènement : bornée pour relire `stop` et l'heure du ping.
const IDLE_WAIT: Duration = Duration::from_millis(50);
/// Messages lus d'affilée au plus avant de servir les envois (pas de famine sous un flot entrant).
const READ_BURST: usize = 64;

fn run<S: Read + Write + TcpBacked>(ws: &mut WebSocket<S>, frames: &Receiver<Vec<u8>>, waker: &Waker, stop: &AtomicBool, on_message: &mut impl FnMut(Message)) {
    let mut last_ping = Instant::now();
    let mut unflushed = false;
    loop {
        if stop.load(Ordering::SeqCst) {
            // fermeture propre, bornée : socket bloquante une seconde au plus
            let tcp = ws.get_ref().tcp_stream();
            let _ = tcp.set_nonblocking(false);
            let _ = tcp.set_write_timeout(Some(Duration::from_secs(1)));
            let _ = ws.close(None);
            let _ = ws.flush();
            return;
        }
        // tout ce qui est arrivé, jusqu'à « rien de plus » (TLS et tungstenite gardent des octets déjà lus)
        for _ in 0..READ_BURST {
            match ws.read() {
                Ok(m) => on_message(m),
                Err(e) if quiet(&e) => break,
                Err(_) => return,
            }
        }
        waker.drain();
        let mut wrote = false;
        while let Ok(frame) = frames.try_recv() {
            match ws.write(Message::Binary(frame.into())) {
                Ok(()) => {}
                // gardée en mémoire par tungstenite, partira au prochain flush
                Err(e) if quiet(&e) => {}
                Err(_) => return,
            }
            wrote = true;
        }
        if last_ping.elapsed() >= PING_EVERY {
            last_ping = Instant::now();
            match ws.write(Message::Ping(Default::default())) {
                Ok(()) => {}
                Err(e) if quiet(&e) => {}
                Err(_) => return,
            }
            wrote = true;
        }
        if wrote || unflushed {
            match ws.flush() {
                Ok(()) => unflushed = false,
                Err(e) if quiet(&e) => unflushed = true,
                Err(_) => return,
            }
        }
        let wait = IDLE_WAIT.min(PING_EVERY.saturating_sub(last_ping.elapsed()));
        if wait_events(ws.get_ref().tcp_stream(), &waker.socket, unflushed, wait).is_err() {
            // attente du système refusée : repli sur une courte pause
            thread::sleep(Duration::from_millis(1));
        }
    }
}

/// Réveil du fil de `pump` : un octet envoyé à soi-même sur une socket UDP locale, qu'on peut
/// attendre avec la socket TCP.
struct Waker {
    socket: UdpSocket,
}

impl Waker {
    fn new() -> io::Result<Waker> {
        let socket = UdpSocket::bind(("127.0.0.1", 0))?;
        socket.connect(socket.local_addr()?)?;
        socket.set_nonblocking(true)?;
        Ok(Waker { socket })
    }

    fn wake(&self) {
        let _ = self.socket.send(&[1]);
    }

    fn drain(&self) {
        let mut buf = [0u8; 64];
        while self.socket.recv(&mut buf).is_ok() {}
    }
}

/// Attend que `tcp` soit lisible (ou inscriptible si `writable`), ou un réveil, ou `wait`.
#[cfg(windows)]
fn wait_events(tcp: &TcpStream, wake: &UdpSocket, writable: bool, wait: Duration) -> io::Result<()> {
    use std::os::windows::io::AsRawSocket;
    use windows_sys::Win32::Networking::WinSock::{WSAPoll, POLLRDNORM, POLLWRNORM, WSAPOLLFD};
    let mut fds = [
        WSAPOLLFD { fd: tcp.as_raw_socket() as usize, events: POLLRDNORM | if writable { POLLWRNORM } else { 0 }, revents: 0 },
        WSAPOLLFD { fd: wake.as_raw_socket() as usize, events: POLLRDNORM, revents: 0 },
    ];
    let ms = i32::try_from(wait.as_millis()).unwrap_or(i32::MAX);
    // SAFETY : tableau de deux entrées valides pendant l'appel, sockets ouvertes par l'appelant
    let n = unsafe { WSAPoll(fds.as_mut_ptr(), fds.len() as u32, ms) };
    if n < 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
}

#[cfg(not(windows))]
fn wait_events(tcp: &TcpStream, wake: &UdpSocket, writable: bool, wait: Duration) -> io::Result<()> {
    use std::os::fd::AsRawFd;
    let mut fds = [
        libc::pollfd { fd: tcp.as_raw_fd(), events: libc::POLLIN | if writable { libc::POLLOUT } else { 0 }, revents: 0 },
        libc::pollfd { fd: wake.as_raw_fd(), events: libc::POLLIN, revents: 0 },
    ];
    let ms = i32::try_from(wait.as_millis()).unwrap_or(i32::MAX);
    // SAFETY : tableau de deux entrées valides pendant l'appel, descripteurs ouverts par l'appelant
    let n = unsafe { libc::poll(fds.as_mut_ptr(), fds.len() as libc::nfds_t, ms) };
    if n < 0 {
        let e = io::Error::last_os_error();
        if e.kind() == io::ErrorKind::Interrupted { Ok(()) } else { Err(e) }
    } else {
        Ok(())
    }
}

/// Ce que l'hôte apprend du tunnel.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TunnelEvent {
    /// Un invité a ouvert son tunnel (son iBox est là, son Dolphin pas encore forcément).
    Joined { peer: u8, account_id: String },
    /// Le Dolphin de l'hôte répond à cet invité : il est dans la partie.
    Reached { peer: u8 },
    Left { peer: u8 },
    /// Tunnel coupé (iNetbox redémarré, réseau perdu, salon fermé).
    Lost,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Control {
    Open { peer: u8, account_id: String },
    Close { peer: u8 },
}

pub(crate) fn control(text: &str) -> Option<Control> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    let peer = u8::try_from(v["peer"].as_u64()?).ok().filter(|p| *p > 0)?;
    match v["t"].as_str()? {
        "open" => Some(Control::Open { peer, account_id: v["accountId"].as_str()?.to_string() }),
        "close" => Some(Control::Close { peer }),
        _ => None,
    }
}

/// Lit une socket UDP jusqu'à `stop` ; les erreurs passagères (port pas encore ouvert : Windows
/// signale « connexion réinitialisée » après un datagramme refusé) sont ignorées.
pub(super) fn read_udp(sock: &UdpSocket, stop: &AtomicBool, mut each: impl FnMut(&[u8], SocketAddr)) {
    let mut buf = vec![0u8; MAX_DATAGRAM];
    while !stop.load(Ordering::SeqCst) {
        match sock.recv_from(&mut buf) {
            Ok((n, from)) => each(&buf[..n], from),
            Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => {}
            Err(_) => thread::sleep(Duration::from_millis(20)),
        }
    }
}

/// Tunnel ouvert ; arrêté par `close` ou en le lâchant.
pub struct Tunnel {
    stop: Arc<AtomicBool>,
    /// Invité : port UDP local où son Dolphin se connecte. Hôte : port de son Dolphin.
    pub port: u16,
}

impl Tunnel {
    pub fn close(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        self.close();
    }
}

struct Peer {
    sock: UdpSocket,
    stop: Arc<AtomicBool>,
}

impl Peer {
    fn open(peer: u8, dolphin_port: u16, bind: u16, out: Sender<Vec<u8>>, events: Sender<TunnelEvent>) -> io::Result<Peer> {
        let sock = bind_retry(bind)?;
        sock.connect(("127.0.0.1", dolphin_port))?;
        sock.set_read_timeout(Some(UDP_READ))?;
        let reader = sock.try_clone()?;
        let stop = Arc::new(AtomicBool::new(false));
        let stop2 = stop.clone();
        thread::spawn(move || {
            let mut reached = false;
            read_udp(&reader, &stop2, |data, _| {
                if !reached {
                    reached = true;
                    let _ = events.send(TunnelEvent::Reached { peer });
                }
                let mut frame = Vec::with_capacity(data.len() + 1);
                frame.push(peer);
                frame.extend_from_slice(data);
                let _ = out.send(frame);
            });
        });
        Ok(Peer { sock, stop })
    }
}

impl Drop for Peer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

/// Hôte : relie le tunnel du salon (`url`) au Dolphin qui héberge sur `dolphin_port`.
pub fn host(url: &str, token: &str, dolphin_port: u16) -> Result<(Tunnel, Receiver<TunnelEvent>), TunnelError> {
    host_on(url, token, dolphin_port, None)
}

/// Comme [`host`] ; `fixed_peer` : port local de la socket du premier invité, donné d'avance à
/// l'émulateur de l'hôte (GGPO de Flycast n'accepte que les paquets de l'adresse du pair).
pub fn host_on(url: &str, token: &str, dolphin_port: u16, fixed_peer: Option<u16>) -> Result<(Tunnel, Receiver<TunnelEvent>), TunnelError> {
    let ws = connect(url, token)?;
    let (events, rx) = mpsc::channel();
    let stop = Arc::new(AtomicBool::new(false));
    let stop2 = stop.clone();
    thread::spawn(move || {
        let (out, outbound) = mpsc::channel::<Vec<u8>>();
        let mut peers: HashMap<u8, Peer> = HashMap::new();
        pump(ws, outbound, &stop2, |m| match m {
            Message::Text(t) => match control(t.as_str()) {
                Some(Control::Open { peer, account_id }) => {
                    peers.remove(&peer);
                    // port fixé d'avance (Flycast) : le premier invité, seul en face de l'hôte
                    let bind = if peers.is_empty() { fixed_peer.unwrap_or(0) } else { 0 };
                    if let Ok(p) = Peer::open(peer, dolphin_port, bind, out.clone(), events.clone()) {
                        peers.insert(peer, p);
                    }
                    let _ = events.send(TunnelEvent::Joined { peer, account_id });
                }
                Some(Control::Close { peer }) => {
                    peers.remove(&peer);
                    let _ = events.send(TunnelEvent::Left { peer });
                }
                None => {}
            },
            Message::Binary(b) => {
                if let Some((peer, data)) = b.split_first() {
                    if let Some(p) = peers.get(peer) {
                        let _ = p.sock.send(data);
                    }
                }
            }
            _ => {}
        });
        peers.clear();
        if !stop2.load(Ordering::SeqCst) {
            let _ = events.send(TunnelEvent::Lost);
        }
    });
    Ok((Tunnel { stop, port: dolphin_port }, rx))
}

/// Invité : ouvre le tunnel du salon et un port UDP local pour son Dolphin (`Tunnel::port`).
pub fn guest(url: &str, token: &str) -> Result<(Tunnel, Receiver<TunnelEvent>), TunnelError> {
    guest_on(url, token, 0)
}

/// Socket UDP locale sur `port` (0 : au choix du système). Un port fixe que la socket d'un invité
/// parti tient encore quelques instants (lecture en cours) est réessayé.
fn bind_retry(port: u16) -> io::Result<UdpSocket> {
    let mut last = None;
    for _ in 0..if port == 0 { 1 } else { 8 } {
        match UdpSocket::bind(("127.0.0.1", port)) {
            Ok(s) => return Ok(s),
            Err(e) => last = Some(e),
        }
        thread::sleep(UDP_READ);
    }
    Err(last.unwrap_or_else(|| io::Error::from(io::ErrorKind::AddrInUse)))
}

/// Port UDP libre sur cet ordinateur (`127.0.0.1` et toutes interfaces) : `wanted` s'il l'est, sinon
/// un autre au choix du système.
pub fn free_port(wanted: u16) -> Option<u16> {
    let free = |p: u16| UdpSocket::bind(("0.0.0.0", p)).is_ok() && UdpSocket::bind(("127.0.0.1", p)).is_ok();
    if wanted != 0 && free(wanted) {
        return Some(wanted);
    }
    UdpSocket::bind(("127.0.0.1", 0)).ok()?.local_addr().ok().map(|a| a.port())
}

/// Comme [`guest`], sur le port local `port` (0 : au choix du système) : melonDS ne se connecte
/// qu'au port 7064, Azahar et Eden proposent 24872.
pub fn guest_on(url: &str, token: &str, port: u16) -> Result<(Tunnel, Receiver<TunnelEvent>), TunnelError> {
    let udp = UdpSocket::bind(("127.0.0.1", port)).map_err(|_| TunnelError::Network)?;
    udp.set_read_timeout(Some(UDP_READ)).map_err(|_| TunnelError::Network)?;
    let port = udp.local_addr().map_err(|_| TunnelError::Network)?.port();
    let reader = udp.try_clone().map_err(|_| TunnelError::Network)?;
    let ws = connect(url, token)?;
    let (events, rx) = mpsc::channel();
    let stop = Arc::new(AtomicBool::new(false));
    // adresse locale du Dolphin de l'invité, apprise à son premier datagramme
    let dolphin: Arc<Mutex<Option<SocketAddr>>> = Arc::new(Mutex::new(None));
    let (out, outbound) = mpsc::channel::<Vec<u8>>();
    {
        let (stop, dolphin) = (stop.clone(), dolphin.clone());
        thread::spawn(move || {
            read_udp(&reader, &stop, |data, from| {
                if from.ip().is_loopback() {
                    *dolphin.lock().unwrap_or_else(|e| e.into_inner()) = Some(from);
                    let _ = out.send(data.to_vec());
                }
            });
        });
    }
    let stop2 = stop.clone();
    thread::spawn(move || {
        pump(ws, outbound, &stop2, |m| {
            if let Message::Binary(b) = m {
                if let Some(addr) = *dolphin.lock().unwrap_or_else(|e| e.into_inner()) {
                    let _ = udp.send_to(&b, addr);
                }
            }
        });
        stop2.store(true, Ordering::SeqCst);
        let _ = events.send(TunnelEvent::Lost);
    });
    Ok((Tunnel { stop, port }, rx))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use tungstenite::handshake::server::{ErrorResponse, Request, Response};

    #[test]
    fn messages_de_controle() {
        assert_eq!(control(r#"{"t":"open","peer":3,"accountId":"a"}"#), Some(Control::Open { peer: 3, account_id: "a".into() }));
        assert_eq!(control(r#"{"t":"close","peer":3}"#), Some(Control::Close { peer: 3 }));
        assert_eq!(control(r#"{"t":"close","peer":0}"#), None);
        assert_eq!(control(r#"{"t":"open","peer":300,"accountId":"a"}"#), None);
        assert_eq!(control("pas du json"), None);
    }

    fn accept(listener: &TcpListener) -> WebSocket<TcpStream> {
        let (tcp, _) = listener.accept().unwrap();
        let ws = tungstenite::accept_hdr(tcp, |req: &Request, resp: Response| {
            assert_eq!(req.headers().get("Authorization").unwrap(), "Bearer jeton");
            Ok(resp)
        })
        .unwrap();
        ws.get_ref().set_read_timeout(Some(Duration::from_millis(2))).unwrap();
        ws
    }

    /// iNetbox simulé : le premier client est l'hôte, le second l'invité n° 1.
    fn fake_inetbox() -> (String, Arc<AtomicBool>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://127.0.0.1:{}/v1/netplay/lobbies/x/tunnel", listener.local_addr().unwrap().port());
        let stop = Arc::new(AtomicBool::new(false));
        let stop2 = stop.clone();
        thread::spawn(move || {
            let mut host = accept(&listener);
            let mut guest = accept(&listener);
            host.send(Message::Text(r#"{"t":"open","peer":1,"accountId":"invite"}"#.into())).unwrap();
            while !stop2.load(Ordering::SeqCst) {
                if let Ok(Message::Binary(b)) = host.read() {
                    assert_eq!(b[0], 1);
                    guest.send(Message::Binary(b.slice(1..))).unwrap();
                }
                if let Ok(Message::Binary(b)) = guest.read() {
                    let mut f = vec![1u8];
                    f.extend_from_slice(&b);
                    host.send(Message::Binary(f.into())).unwrap();
                }
            }
        });
        (url, stop)
    }

    #[test]
    fn datagrammes_recopies_de_bout_en_bout() {
        let (url, stop) = fake_inetbox();
        // « Dolphin hôte » : renvoie chaque datagramme précédé de « echo: »
        let dolphin_host = UdpSocket::bind("127.0.0.1:0").unwrap();
        let host_port = dolphin_host.local_addr().unwrap().port();
        thread::spawn(move || {
            let mut buf = [0u8; 2048];
            while let Ok((n, from)) = dolphin_host.recv_from(&mut buf) {
                let mut reply = b"echo:".to_vec();
                reply.extend_from_slice(&buf[..n]);
                dolphin_host.send_to(&reply, from).unwrap();
            }
        });
        let (host_tunnel, events) = host(&url, "jeton", host_port).unwrap();
        let (guest_tunnel, _guest_events) = guest(&url, "jeton").unwrap();
        assert_eq!(events.recv_timeout(Duration::from_secs(5)).unwrap(), TunnelEvent::Joined { peer: 1, account_id: "invite".into() });
        // « Dolphin invité » : parle à 127.0.0.1:<port du tunnel>
        let dolphin_guest = UdpSocket::bind("127.0.0.1:0").unwrap();
        dolphin_guest.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        dolphin_guest.send_to(b"bonjour", ("127.0.0.1", guest_tunnel.port)).unwrap();
        let mut buf = [0u8; 64];
        let (n, _) = dolphin_guest.recv_from(&mut buf).unwrap();
        assert_eq!(&buf[..n], b"echo:bonjour");
        assert_eq!(events.recv_timeout(Duration::from_secs(5)).unwrap(), TunnelEvent::Reached { peer: 1 });
        host_tunnel.close();
        guest_tunnel.close();
        stop.store(true, Ordering::SeqCst);
    }

    #[test]
    fn premier_invite_sur_un_port_connu_d_avance() {
        let (url, stop) = fake_inetbox();
        // « Flycast hôte » : n'accepte que les paquets du pair qu'on lui a donné
        let emu = UdpSocket::bind("127.0.0.1:0").unwrap();
        emu.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let emu_port = emu.local_addr().unwrap().port();
        let fixed = free_port(0).unwrap();
        let (host_tunnel, events) = host_on(&url, "jeton", emu_port, Some(fixed)).unwrap();
        let (guest_tunnel, _g) = guest_on(&url, "jeton", 0).unwrap();
        assert!(matches!(events.recv_timeout(Duration::from_secs(5)).unwrap(), TunnelEvent::Joined { peer: 1, .. }));
        let client = UdpSocket::bind("127.0.0.1:0").unwrap();
        client.send_to(b"sync", ("127.0.0.1", guest_tunnel.port)).unwrap();
        let mut buf = [0u8; 64];
        let (n, from) = emu.recv_from(&mut buf).unwrap();
        assert_eq!((&buf[..n], from.port()), (&b"sync"[..], fixed));
        host_tunnel.close();
        guest_tunnel.close();
        stop.store(true, Ordering::SeqCst);
    }

    #[test]
    fn port_libre() {
        let busy = UdpSocket::bind("127.0.0.1:0").unwrap();
        let p = busy.local_addr().unwrap().port();
        assert_ne!(free_port(p), Some(p));
        drop(busy);
        assert!(free_port(0).is_some_and(|q| q != 0));
    }

    #[test]
    fn refus_d_inetbox() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            let (tcp, _) = listener.accept().unwrap();
            let _ = tungstenite::accept_hdr(tcp, |_: &Request, _: Response| {
                let mut e = ErrorResponse::new(None);
                *e.status_mut() = tungstenite::http::StatusCode::NOT_FOUND;
                Err(e)
            });
        });
        let url = format!("ws://127.0.0.1:{port}/v1/netplay/lobbies/x/tunnel");
        assert_eq!(connect(&url, "jeton").err(), Some(TunnelError::Refused(404)));
        assert_eq!(connect("https://exemple.invalid/x", "jeton").err(), Some(TunnelError::Network), "ni ws ni wss");
    }

    /// Aller-retours par `pump` contre `url` (serveur d'écho), durée moyenne.
    fn echo_rounds(url: &str, rounds: u32) -> Duration {
        let ws = connect(url, "").expect("WebSocket ouverte");
        let (out, outbound) = mpsc::channel::<Vec<u8>>();
        let (got_tx, got) = mpsc::channel::<Vec<u8>>();
        let stop = Arc::new(AtomicBool::new(false));
        let stop2 = stop.clone();
        let pumping = thread::spawn(move || {
            pump(ws, outbound, &stop2, |m| {
                if let Message::Binary(b) = m {
                    let _ = got_tx.send(b.to_vec());
                }
            })
        });
        // premier échange hors mesure (certains serveurs d'écho saluent d'abord)
        out.send(b"ibox-0".to_vec()).unwrap();
        while got.recv_timeout(Duration::from_secs(10)).expect("écho") != b"ibox-0" {}
        let started = Instant::now();
        for i in 1..=rounds {
            let msg = format!("ibox-{i}").into_bytes();
            out.send(msg.clone()).unwrap();
            assert_eq!(got.recv_timeout(Duration::from_secs(10)).expect("écho"), msg);
        }
        let per = started.elapsed() / rounds;
        stop.store(true, Ordering::SeqCst);
        pumping.join().unwrap();
        per
    }

    /// B2 (BANC.md) : une trame mise en file part aussitôt, sans attendre l'horloge du système
    /// (avant : ~31 ms par aller-retour sous Windows ; après : moins d'une milliseconde en local).
    #[test]
    fn pump_envoie_sans_attendre_l_horloge() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            let (tcp, _) = listener.accept().unwrap();
            let mut ws = tungstenite::accept(tcp).unwrap();
            while let Ok(m) = ws.read() {
                if m.is_binary() && ws.send(m).is_err() {
                    return;
                }
            }
        });
        let per = echo_rounds(&format!("ws://127.0.0.1:{port}/"), 50);
        assert!(per < Duration::from_millis(8), "aller-retour local trop lent : {per:?}");
    }

    /// Même chose en TLS (schannel sous Windows, socket non bloquante) contre un écho public ;
    /// réseau requis : `cargo test --lib pump_tls -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn pump_tls_echo_public() {
        let per = echo_rounds("wss://echo.websocket.org/", 20);
        eprintln!("écho TLS public : {per:?} par aller-retour (réseau compris)");
    }
}
