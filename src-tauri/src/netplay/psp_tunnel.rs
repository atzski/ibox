//! Tunnel d'iNetbox des salons PPSSPP (`docs/ONLINE-MULTIPLAYER.md` §8.6).
//!
//! Chaque PPSSPP parle en TCP à `127.0.0.1:27312` (adhocctl) et `127.0.0.1:27313` (relais
//! postoffice), ports fixes de PPSSPP. Chez l'hôte, iBox y tient le serveur ad hoc du salon
//! (`adhoc.rs`). Chez l'invité, iBox écoute sur ces deux ports et fait passer chaque connexion de
//! son PPSSPP comme un flux dans la WebSocket du salon (`tunnel.rs` : même route, même tramage
//! `[n° d'invité][…]` côté hôte). Personne ne voit l'adresse de personne.
//!
//! Trame d'un flux (dans un datagramme du tunnel) : `[flux u16][op u8][n° de trame u8][données]`.
//! Le numéro de trame suit chaque sens de chaque flux : iNetbox jette les trames au-delà de son
//! plafond de débit, et un flux TCP qui perd un morceau est faux. Un trou ferme le flux des deux
//! côtés ; PPSSPP rouvre de lui-même ses sockets de relais.

use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use tungstenite::Message;

use super::adhoc::{self, ConnId, Hub, Kind, Origin, Sink};
use super::tunnel::{self, control, Control, TunnelError, TunnelEvent};

const OP_OPEN_CTL: u8 = 1;
const OP_OPEN_POST: u8 = 2;
const OP_DATA: u8 = 3;
const OP_CLOSE: u8 = 4;
const HEAD: usize = 4;
/// Données d'une trame : sous les 4096 octets d'iNetbox, n° d'invité et en-tête compris.
pub const CHUNK: usize = 4000;
/// Lecture TCP bornée : un `shutdown` venu d'un autre fil ne réveille pas un `read` sous Windows
/// (voir Pièges, « Recopie TCP bloquée »).
const READ_SLICE: Duration = Duration::from_millis(250);
const ACCEPT_POLL: Duration = Duration::from_millis(30);
const TICK: Duration = Duration::from_millis(100);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PspError {
    /// 27312 ou 27313 déjà pris sur cet ordinateur.
    PortsBusy,
    Tunnel(TunnelError),
}

/// Ports d'écoute locaux : ceux de PPSSPP en vrai, libres au hasard dans les essais.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ports {
    pub ctl: u16,
    pub post: u16,
}

pub const PPSSPP_PORTS: Ports = Ports { ctl: adhoc::CTL_PORT, post: adhoc::POST_PORT };

fn frame(prefix: Option<u8>, stream: u16, op: u8, seq: u8, data: &[u8]) -> Vec<u8> {
    let mut f = Vec::with_capacity(data.len() + HEAD + 1);
    if let Some(p) = prefix {
        f.push(p);
    }
    f.extend_from_slice(&stream.to_le_bytes());
    f.push(op);
    f.push(seq);
    f.extend_from_slice(data);
    f
}

fn parse(b: &[u8]) -> Option<(u16, u8, u8, &[u8])> {
    (b.len() >= HEAD).then(|| (u16::from_le_bytes([b[0], b[1]]), b[2], b[3], &b[HEAD..]))
}

/// Sens sortant d'un flux : découpe en trames numérotées.
struct Outgoing {
    prefix: Option<u8>,
    stream: u16,
    seq: u8,
    out: Sender<Vec<u8>>,
    closed: bool,
}

impl Outgoing {
    fn data(&mut self, data: &[u8]) {
        if self.closed {
            return;
        }
        for chunk in data.chunks(CHUNK) {
            self.seq = self.seq.wrapping_add(1);
            let _ = self.out.send(frame(self.prefix, self.stream, OP_DATA, self.seq, chunk));
        }
    }
    fn close(&mut self) {
        if !self.closed {
            self.closed = true;
            let _ = self.out.send(frame(self.prefix, self.stream, OP_CLOSE, 0, &[]));
        }
    }
}

impl Sink for Outgoing {
    fn send(&mut self, data: &[u8]) {
        self.data(data);
    }
    fn close(&mut self) {
        Outgoing::close(self);
    }
}

/// Écrit dans une socket TCP locale depuis un fil à part (une écriture peut attendre).
struct TcpSink(Sender<Option<Vec<u8>>>);

impl Sink for TcpSink {
    fn send(&mut self, data: &[u8]) {
        let _ = self.0.send(Some(data.to_vec()));
    }
    fn close(&mut self) {
        let _ = self.0.send(None);
    }
}

fn writer(mut sock: TcpStream) -> Sender<Option<Vec<u8>>> {
    let (tx, rx) = mpsc::channel::<Option<Vec<u8>>>();
    thread::spawn(move || {
        for msg in rx {
            match msg {
                Some(data) if sock.write_all(&data).is_ok() => {}
                _ => break,
            }
        }
        let _ = sock.shutdown(Shutdown::Both);
    });
    tx
}

/// Lit une socket locale jusqu'à la fin, `stop` ou `gone` ; `each` reçoit chaque morceau.
fn read_tcp(mut sock: TcpStream, stop: &AtomicBool, gone: &AtomicBool, mut each: impl FnMut(&[u8])) {
    let _ = sock.set_read_timeout(Some(READ_SLICE));
    let mut buf = vec![0u8; 16 * 1024];
    while !stop.load(Ordering::SeqCst) && !gone.load(Ordering::SeqCst) {
        match sock.read(&mut buf) {
            Ok(0) => return,
            Ok(n) => each(&buf[..n]),
            Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut | io::ErrorKind::Interrupted) => {}
            Err(_) => return,
        }
    }
}

fn bind(ports: Ports) -> Result<(TcpListener, TcpListener), PspError> {
    let ctl = TcpListener::bind(("127.0.0.1", ports.ctl)).map_err(|_| PspError::PortsBusy)?;
    let post = TcpListener::bind(("127.0.0.1", ports.post)).map_err(|_| PspError::PortsBusy)?;
    for l in [&ctl, &post] {
        l.set_nonblocking(true).map_err(|_| PspError::PortsBusy)?;
    }
    Ok((ctl, post))
}

/// Accepte les connexions de PPSSPP sur `listener` jusqu'à `stop`.
fn accept_loop(listener: TcpListener, kind: Kind, stop: Arc<AtomicBool>, mut each: impl FnMut(TcpStream, Kind) + Send + 'static) {
    thread::spawn(move || {
        while !stop.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((sock, from)) if from.ip().is_loopback() => {
                    let _ = sock.set_nonblocking(false);
                    let _ = sock.set_nodelay(true);
                    each(sock, kind);
                }
                Ok(_) => {}
                Err(_) => thread::sleep(ACCEPT_POLL),
            }
        }
    });
}

/// Tunnel PSP ouvert ; arrêté par `close` ou en le lâchant (ports locaux libérés).
pub struct PspTunnel {
    stop: Arc<AtomicBool>,
    pub ports: Ports,
}

impl PspTunnel {
    pub fn close(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

impl Drop for PspTunnel {
    fn drop(&mut self) {
        self.close();
    }
}

fn local_ports(ctl: &TcpListener, post: &TcpListener) -> Ports {
    let port = |l: &TcpListener| l.local_addr().map(|a| a.port()).unwrap_or(0);
    Ports { ctl: port(ctl), post: port(post) }
}

/// Hôte : serveur ad hoc du salon sur les ports locaux (son PPSSPP) et pour les invités du tunnel
/// (`url`). `chat` : tchat de PPSSPP transmis (salons entre amis seulement).
pub fn host(url: &str, token: &str, ports: Ports, chat: bool) -> Result<(PspTunnel, Receiver<TunnelEvent>), PspError> {
    let (ctl, post) = bind(ports)?;
    let ports = local_ports(&ctl, &post);
    let ws = tunnel::connect(url, token).map_err(PspError::Tunnel)?;
    let (events, rx) = mpsc::channel();
    let (logins_tx, logins) = mpsc::channel::<Origin>();
    let hub = Arc::new(Hub::new(chat, Some(logins_tx)));
    let stop = Arc::new(AtomicBool::new(false));
    // une PSP d'invité s'est présentée : il est dans la partie
    {
        let events = events.clone();
        thread::spawn(move || {
            for o in logins {
                if let Origin::Peer(peer) = o {
                    let _ = events.send(TunnelEvent::Reached { peer });
                }
            }
        });
    }
    {
        let (hub, stop) = (hub.clone(), stop.clone());
        thread::spawn(move || {
            while !stop.load(Ordering::SeqCst) {
                hub.tick();
                thread::sleep(TICK);
            }
        });
    }
    // PPSSPP de l'hôte
    for (listener, kind) in [(ctl, Kind::Ctl), (post, Kind::Post)] {
        let (hub, stop2) = (hub.clone(), stop.clone());
        accept_loop(listener, kind, stop.clone(), move |sock, kind| {
            let Ok(reader) = sock.try_clone() else { return };
            let gone = Arc::new(AtomicBool::new(false));
            let id = hub.open(kind, Origin::Local, Box::new(TcpSink(writer(sock))));
            let (hub, stop) = (hub.clone(), stop2.clone());
            thread::spawn(move || {
                read_tcp(reader, &stop, &gone, |d| hub.feed(id, d));
                hub.close(id);
            });
        });
    }
    // invités
    let stop2 = stop.clone();
    thread::spawn(move || {
        let (out, outbound) = mpsc::channel::<Vec<u8>>();
        // (invité, flux) → connexion du serveur, prochain n° de trame attendu
        let mut streams: HashMap<(u8, u16), (ConnId, u8)> = HashMap::new();
        tunnel::pump(ws, outbound, &stop2, |m| match m {
            Message::Text(t) => match control(t.as_str()) {
                Some(Control::Open { peer, account_id }) => {
                    hub.close_origin(Origin::Peer(peer));
                    streams.retain(|(p, _), _| *p != peer);
                    let _ = events.send(TunnelEvent::Joined { peer, account_id });
                }
                Some(Control::Close { peer }) => {
                    hub.close_origin(Origin::Peer(peer));
                    streams.retain(|(p, _), _| *p != peer);
                    let _ = events.send(TunnelEvent::Left { peer });
                }
                None => {}
            },
            Message::Binary(b) => {
                let Some((&peer, rest)) = b.split_first() else { return };
                let Some((stream, op, seq, data)) = parse(rest) else { return };
                match op {
                    OP_OPEN_CTL | OP_OPEN_POST => {
                        if let Some((old, _)) = streams.remove(&(peer, stream)) {
                            hub.close(old);
                        }
                        let kind = if op == OP_OPEN_CTL { Kind::Ctl } else { Kind::Post };
                        let sink = Outgoing { prefix: Some(peer), stream, seq: 0, out: out.clone(), closed: false };
                        let id = hub.open(kind, Origin::Peer(peer), Box::new(sink));
                        streams.insert((peer, stream), (id, 1));
                    }
                    OP_DATA => {
                        let Some((id, expected)) = streams.get_mut(&(peer, stream)) else { return };
                        if seq != *expected {
                            // trame perdue (plafond de débit d'iNetbox) : flux faux, fermé des deux côtés
                            let id = *id;
                            streams.remove(&(peer, stream));
                            hub.close(id);
                            let _ = out.send(frame(Some(peer), stream, OP_CLOSE, 0, &[]));
                            return;
                        }
                        *expected = expected.wrapping_add(1);
                        hub.feed(*id, data);
                    }
                    OP_CLOSE => {
                        if let Some((id, _)) = streams.remove(&(peer, stream)) {
                            hub.close(id);
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        });
        for peer in streams.keys().map(|(p, _)| *p).collect::<std::collections::HashSet<_>>() {
            hub.close_origin(Origin::Peer(peer));
        }
        if !stop2.load(Ordering::SeqCst) {
            let _ = events.send(TunnelEvent::Lost);
        }
        stop2.store(true, Ordering::SeqCst);
    });
    Ok((PspTunnel { stop, ports }, rx))
}

/// Flux d'un invité : écriture vers son PPSSPP, n° de trame attendu, fin demandée.
struct GuestStream {
    write: Sender<Option<Vec<u8>>>,
    expected: u8,
    gone: Arc<AtomicBool>,
}

/// Invité : écoute sur les ports de PPSSPP et fait passer chaque connexion dans le tunnel du salon.
pub fn guest(url: &str, token: &str, ports: Ports) -> Result<(PspTunnel, Receiver<TunnelEvent>), PspError> {
    let (ctl, post) = bind(ports)?;
    let ports = local_ports(&ctl, &post);
    let ws = tunnel::connect(url, token).map_err(PspError::Tunnel)?;
    let (events, rx) = mpsc::channel();
    let stop = Arc::new(AtomicBool::new(false));
    let (out, outbound) = mpsc::channel::<Vec<u8>>();
    let streams: Arc<Mutex<HashMap<u16, GuestStream>>> = Arc::new(Mutex::new(HashMap::new()));
    let next = Arc::new(Mutex::new(0u16));
    for (listener, kind) in [(ctl, Kind::Ctl), (post, Kind::Post)] {
        let (streams, next, out, stop2) = (streams.clone(), next.clone(), out.clone(), stop.clone());
        accept_loop(listener, kind, stop.clone(), move |sock, kind| {
            let Ok(reader) = sock.try_clone() else { return };
            let stream = {
                let mut n = next.lock().unwrap_or_else(|e| e.into_inner());
                *n = n.wrapping_add(1).max(1);
                *n
            };
            let gone = Arc::new(AtomicBool::new(false));
            streams.lock().unwrap_or_else(|e| e.into_inner()).insert(stream, GuestStream { write: writer(sock), expected: 1, gone: gone.clone() });
            let op = if kind == Kind::Ctl { OP_OPEN_CTL } else { OP_OPEN_POST };
            let _ = out.send(frame(None, stream, op, 0, &[]));
            let (streams, out, stop) = (streams.clone(), out.clone(), stop2.clone());
            thread::spawn(move || {
                let mut sending = Outgoing { prefix: None, stream, seq: 0, out, closed: false };
                read_tcp(reader, &stop, &gone, |d| sending.data(d));
                // fin côté PPSSPP (ou flux fermé par l'hôte) : l'hôte est prévenu une fois
                if !gone.load(Ordering::SeqCst) {
                    sending.close();
                }
                if let Some(s) = streams.lock().unwrap_or_else(|e| e.into_inner()).remove(&stream) {
                    let _ = s.write.send(None);
                }
            });
        });
    }
    let stop2 = stop.clone();
    thread::spawn(move || {
        tunnel::pump(ws, outbound, &stop2, |m| {
            let Message::Binary(b) = m else { return };
            let Some((stream, op, seq, data)) = parse(&b) else { return };
            let mut map = streams.lock().unwrap_or_else(|e| e.into_inner());
            let Some(s) = map.get_mut(&stream) else { return };
            let broken = op == OP_DATA && seq != s.expected;
            if op == OP_DATA && !broken {
                s.expected = s.expected.wrapping_add(1);
                let _ = s.write.send(Some(data.to_vec()));
            } else if op == OP_CLOSE || broken {
                if broken {
                    let _ = out.send(frame(None, stream, OP_CLOSE, 0, &[]));
                }
                s.gone.store(true, Ordering::SeqCst);
                let _ = s.write.send(None);
                map.remove(&stream);
            }
        });
        stop2.store(true, Ordering::SeqCst);
        for (_, s) in streams.lock().unwrap_or_else(|e| e.into_inner()).drain() {
            s.gone.store(true, Ordering::SeqCst);
            let _ = s.write.send(None);
        }
        let _ = events.send(TunnelEvent::Lost);
    });
    Ok((PspTunnel { stop, ports }, rx))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;
    use tungstenite::handshake::server::{Request, Response};
    use tungstenite::WebSocket;

    #[test]
    fn trames_de_flux() {
        let f = frame(Some(7), 0x0102, OP_DATA, 9, b"abc");
        assert_eq!(f, vec![7, 2, 1, OP_DATA, 9, b'a', b'b', b'c']);
        assert_eq!(parse(&f[1..]), Some((0x0102, OP_DATA, 9, &b"abc"[..])));
        assert_eq!(parse(&[1, 2, 3]), None);
        // découpe sous la limite d'iNetbox, numéros qui se suivent
        let (tx, rx) = mpsc::channel();
        let mut o = Outgoing { prefix: Some(1), stream: 5, seq: 0, out: tx, closed: false };
        o.data(&vec![0u8; CHUNK * 2 + 10]);
        o.close();
        o.data(b"apres la fin");
        let frames: Vec<Vec<u8>> = rx.try_iter().collect();
        assert_eq!(frames.len(), 4);
        assert!(frames.iter().all(|f| f.len() <= 4096));
        assert_eq!(frames.iter().map(|f| f[4]).collect::<Vec<_>>(), vec![1, 2, 3, 0]);
        assert_eq!(frames[3][3], OP_CLOSE);
    }

    fn accept(listener: &std::net::TcpListener) -> WebSocket<TcpStream> {
        let (tcp, _) = listener.accept().unwrap();
        let ws = tungstenite::accept_hdr(tcp, |_: &Request, resp: Response| Ok(resp)).unwrap();
        ws.get_ref().set_read_timeout(Some(Duration::from_millis(2))).unwrap();
        ws
    }

    /// iNetbox simulé (même tramage que le vrai) : hôte, puis invité n° 1. `drop_nth` : trame de
    /// l'invité jetée (plafond de débit).
    fn fake_inetbox(drop_nth: Option<usize>) -> (String, Arc<AtomicBool>) {
        let (url, stop, _) = fake_inetbox_counted(drop_nth);
        (url, stop)
    }

    /// Comme `fake_inetbox`, avec le nombre de trames reçues de l'invité (jetées comprises).
    fn fake_inetbox_counted(drop_nth: Option<usize>) -> (String, Arc<AtomicBool>, Arc<std::sync::atomic::AtomicUsize>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://127.0.0.1:{}/v1/netplay/lobbies/x/tunnel", listener.local_addr().unwrap().port());
        let stop = Arc::new(AtomicBool::new(false));
        let stop2 = stop.clone();
        let count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count2 = count.clone();
        thread::spawn(move || {
            let mut host = accept(&listener);
            let mut guest = accept(&listener);
            host.send(Message::Text(r#"{"t":"open","peer":1,"accountId":"invite"}"#.into())).unwrap();
            let mut n = 0;
            while !stop2.load(Ordering::SeqCst) {
                if let Ok(Message::Binary(b)) = host.read() {
                    guest.send(Message::Binary(b.slice(1..))).unwrap();
                }
                if let Ok(Message::Binary(b)) = guest.read() {
                    n += 1;
                    count2.store(n, Ordering::SeqCst);
                    if Some(n) == drop_nth {
                        continue;
                    }
                    let mut f = vec![1u8];
                    f.extend_from_slice(&b);
                    host.send(Message::Binary(f.into())).unwrap();
                }
            }
        });
        (url, stop, count)
    }

    fn read_exact(sock: &mut TcpStream, n: usize) -> Vec<u8> {
        let mut v = vec![0u8; n];
        sock.read_exact(&mut v).unwrap();
        v
    }

    const ANY: Ports = Ports { ctl: 0, post: 0 };

    #[test]
    fn deux_psp_se_trouvent_et_se_parlent_par_le_tunnel() {
        let (url, stop) = fake_inetbox(None);
        let (host_t, events) = host(&url, "jeton", ANY, true).unwrap();
        let (guest_t, _ge) = guest(&url, "jeton", ANY).unwrap();
        assert_eq!(events.recv_timeout(Duration::from_secs(5)).unwrap(), TunnelEvent::Joined { peer: 1, account_id: "invite".into() });
        let timeout = Some(Duration::from_secs(5));
        // PPSSPP de l'hôte et de l'invité : présentation puis même groupe
        let mut a = TcpStream::connect(("127.0.0.1", host_t.ports.ctl)).unwrap();
        let mut b = TcpStream::connect(("127.0.0.1", guest_t.ports.ctl)).unwrap();
        a.set_read_timeout(timeout).unwrap();
        b.set_read_timeout(timeout).unwrap();
        let (ma, mb) = ([2u8, 1, 1, 1, 1, 1], [2u8, 2, 2, 2, 2, 2]);
        a.write_all(&adhoc::tests::login(ma, "Lea", b"ULUS10391")).unwrap();
        b.write_all(&adhoc::tests::login(mb, "Tom", b"ULUS10391")).unwrap();
        assert_eq!(events.recv_timeout(Duration::from_secs(5)).unwrap(), TunnelEvent::Reached { peer: 1 });
        a.write_all(&[2, b'G', 0, 0, 0, 0, 0, 0, 0]).unwrap();
        assert_eq!(read_exact(&mut a, 7)[0], 6, "groupe créé");
        b.write_all(&[2, b'G', 0, 0, 0, 0, 0, 0, 0]).unwrap();
        let got = read_exact(&mut b, 139 + 7);
        assert_eq!((got[0], &got[129..135]), (2, &ma[..]), "l'invité voit l'hôte");
        // relais PDP : un gros paquet de l'invité arrive entier chez l'hôte
        let mut pa = TcpStream::connect(("127.0.0.1", host_t.ports.post)).unwrap();
        let mut pb = TcpStream::connect(("127.0.0.1", guest_t.ports.post)).unwrap();
        pa.set_read_timeout(timeout).unwrap();
        pa.write_all(&adhoc::tests::init(0, ma, 0x30, [0; 6], 0)).unwrap();
        pb.write_all(&adhoc::tests::init(0, mb, 0x31, [0; 6], 0)).unwrap();
        thread::sleep(Duration::from_millis(200));
        let payload: Vec<u8> = (0..9000u32).map(|i| i as u8).collect();
        let mut block = ma.to_vec();
        block.extend_from_slice(&[0, 0, 0x30, 0]);
        block.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        block.extend_from_slice(&payload);
        pb.write_all(&block).unwrap();
        let got = read_exact(&mut pa, 14 + payload.len());
        assert_eq!((&got[..6], &got[14..]), (&mb[..], &payload[..]));
        host_t.close();
        guest_t.close();
        stop.store(true, Ordering::SeqCst);
    }

    #[test]
    fn trame_perdue_ferme_le_flux() {
        // 1re trame de l'invité : ouverture ; 2e : présentation, jetée
        let (url, stop, frames) = fake_inetbox_counted(Some(2));
        let (host_t, events) = host(&url, "jeton", ANY, true).unwrap();
        let (guest_t, _ge) = guest(&url, "jeton", ANY).unwrap();
        events.recv_timeout(Duration::from_secs(5)).unwrap();
        let mut b = TcpStream::connect(("127.0.0.1", guest_t.ports.ctl)).unwrap();
        b.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        b.write_all(&adhoc::tests::login([2, 2, 2, 2, 2, 2], "Tom", b"ULUS10391")).unwrap();
        // la présentation doit partir seule : sous charge, un délai fixe laissait l'invité lire les
        // deux écritures d'un coup (une seule trame, jetée, donc pas de trou et pas de fermeture)
        let deadline = Instant::now() + Duration::from_secs(5);
        while frames.load(Ordering::SeqCst) < 2 {
            assert!(Instant::now() < deadline, "présentation jamais tramée");
            thread::sleep(Duration::from_millis(5));
        }
        b.write_all(&[0]).unwrap();
        // l'hôte voit un trou (trame 2 attendue, 3 reçue) : flux fermé, PPSSPP de l'invité coupé
        let started = Instant::now();
        let mut buf = [0u8; 8];
        assert!(matches!(b.read(&mut buf), Ok(0) | Err(_)));
        assert!(started.elapsed() < Duration::from_secs(4));
        assert!(events.try_recv().is_err(), "jamais présenté");
        host_t.close();
        guest_t.close();
        stop.store(true, Ordering::SeqCst);
    }

    #[test]
    fn ports_deja_pris() {
        let taken = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = taken.local_addr().unwrap().port();
        let r = guest("ws://127.0.0.1:1/x", "jeton", Ports { ctl: port, post: 0 });
        assert_eq!(r.err(), Some(PspError::PortsBusy));
    }
}
