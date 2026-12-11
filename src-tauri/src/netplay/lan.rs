//! Réseau local des salons Dolphin (`docs/online-multiplayer/LAN-VIRTUEL.md`, étape 1).
//!
//! Dolphin émule l'adaptateur haut débit de la GameCube en mode « XLink Kai » : il envoie ses trames
//! Ethernet en UDP à un client XLink Kai local (`127.0.0.1:34523`, port fixé par Dolphin). iBox joue
//! ce client, sans logiciel ni compte XLink Kai, et sert de **commutateur** entre les membres du
//! salon : chaque trame part sur la WebSocket `/lan` d'iNetbox vers le membre qui a cette adresse
//! MAC, ou vers tous pour une diffusion. Aucun pilote, aucun droit administrateur, rien du système
//! n'est exposé : seul le Dolphin local reçoit les trames. Aucun contenu dans les journaux.
//!
//! Protocole XLink Kai vu de Dolphin (`XLINK_KAI_BBA.cpp`) : `connect;<id>;dolphin;…` à l'ouverture,
//! réponse attendue `connected;…` ; trames précédées de `e;e;` dans les deux sens ; `keepalive;` reçu
//! renvoyé tel quel ; `disconnect;<id>;…` à l'arrêt.
//!
//! xemu (System Link de la Xbox, `open_raw`) : même commutateur, trames brutes sans protocole, une
//! par datagramme (netdev `socket,udp=` de QEMU), entre `127.0.0.1:<xemu>` et `127.0.0.1:<iBox>`.

use std::collections::{HashMap, HashSet};
use std::net::{SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use tungstenite::Message;

use super::tunnel::{self, TunnelError, TunnelEvent};

/// Port du client XLink Kai, fixé dans Dolphin (`EXI_DeviceEthernet.cpp`).
pub const XLINK_PORT: u16 = 34523;
/// Destination « tous les autres membres » (même valeur que `LAN_ALL` d'iNetbox).
pub const LAN_ALL: u8 = 255;
/// Plus petite trame Ethernet lisible : destination, source, type.
const HEADER: usize = 14;
/// iNetbox refuse les trames de plus de 4096 octets (destinataire compris).
const MAX_FRAME: usize = 4095;
/// Adresses MAC apprises au plus (contre un membre qui en inventerait sans fin).
const MAX_LEARNED: usize = 1024;
const UDP_READ: Duration = Duration::from_millis(200);
/// Préfixe des trames échangées avec Dolphin.
const FRAME_PREFIX: &[u8] = b"e;e;";

type Mac = [u8; 6];

fn mac(b: &[u8]) -> Mac {
    let mut m = [0u8; 6];
    m.copy_from_slice(&b[..6]);
    m
}

/// Diffusion ou multidiffusion (bit de groupe de l'adresse).
fn group(m: &Mac) -> bool {
    m[0] & 1 == 1
}

/// Commutateur Ethernet : apprend quelles adresses MAC sont chez Dolphin et chez chaque membre.
#[derive(Debug, Default)]
pub struct Switch {
    local: HashSet<Mac>,
    remote: HashMap<Mac, u8>,
}

impl Switch {
    /// Trame venue du Dolphin local : membre destinataire (`LAN_ALL` pour une diffusion ou une
    /// adresse inconnue), `None` si la trame est à jeter.
    pub fn outbound(&mut self, frame: &[u8]) -> Option<u8> {
        if frame.len() < HEADER || frame.len() > MAX_FRAME - 1 {
            return None;
        }
        let (dst, src) = (mac(&frame[0..6]), mac(&frame[6..12]));
        if group(&src) {
            return None;
        }
        if !self.local.contains(&src) && self.local.len() < MAX_LEARNED {
            self.local.insert(src);
        }
        self.remote.remove(&src);
        if group(&dst) {
            return Some(LAN_ALL);
        }
        Some(self.remote.get(&dst).copied().unwrap_or(LAN_ALL))
    }

    /// Trame venue du membre `from` : à remettre au Dolphin local ? Refusée si son adresse source
    /// est celle du Dolphin local ou déjà apprise chez un autre membre (usurpation).
    pub fn inbound(&mut self, from: u8, frame: &[u8]) -> bool {
        if frame.len() < HEADER {
            return false;
        }
        let (dst, src) = (mac(&frame[0..6]), mac(&frame[6..12]));
        if group(&src) || self.local.contains(&src) {
            return false;
        }
        match self.remote.get(&src) {
            Some(&p) if p != from => return false,
            Some(_) => {}
            None if self.remote.len() >= MAX_LEARNED => return false,
            None => {
                self.remote.insert(src, from);
            }
        }
        group(&dst) || self.local.contains(&dst) || self.local.is_empty()
    }

    /// Membre parti : ses adresses sont oubliées.
    pub fn forget(&mut self, peer: u8) {
        self.remote.retain(|_, p| *p != peer);
    }
}

/// Datagramme du Dolphin local.
#[derive(Debug, PartialEq, Eq)]
pub enum Kai<'a> {
    Connect,
    Disconnect,
    Frame(&'a [u8]),
    /// `keepalive;` renvoyé, réglages, texte : rien à faire.
    Other,
}

pub fn parse(d: &[u8]) -> Kai<'_> {
    if let Some(frame) = d.strip_prefix(FRAME_PREFIX) {
        Kai::Frame(frame)
    } else if d.starts_with(b"connect;") {
        Kai::Connect
    } else if d.starts_with(b"disconnect;") {
        Kai::Disconnect
    } else {
        Kai::Other
    }
}

/// Message de contrôle d'iNetbox (texte JSON).
#[derive(Debug, PartialEq, Eq)]
enum Control {
    /// Mon numéro et les membres déjà là.
    Hello { peers: Vec<(u8, String)> },
    Open { peer: u8, account_id: String },
    Close { peer: u8 },
}

fn peer_of(v: &serde_json::Value) -> Option<u8> {
    u8::try_from(v["peer"].as_u64()?).ok().filter(|p| *p > 0 && *p < LAN_ALL)
}

fn control(text: &str) -> Option<Control> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    match v["t"].as_str()? {
        "hello" => {
            peer_of(&v)?;
            let peers = v["peers"].as_array()?.iter().filter_map(|p| Some((peer_of(p)?, p["accountId"].as_str()?.to_string()))).collect();
            Some(Control::Hello { peers })
        }
        "open" => Some(Control::Open { peer: peer_of(&v)?, account_id: v["accountId"].as_str()?.to_string() }),
        "close" => Some(Control::Close { peer: peer_of(&v)? }),
        _ => None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LanError {
    /// Le port du client XLink Kai est déjà pris (XLink Kai lui-même, ou un autre salon).
    PortBusy,
    Tunnel(TunnelError),
}

/// Réseau local ouvert ; arrêté par `close` ou en le lâchant.
pub struct Lan {
    stop: Arc<AtomicBool>,
}

impl Lan {
    pub fn close(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

impl Drop for Lan {
    fn drop(&mut self) {
        self.close();
    }
}

/// Ouvre le client XLink Kai local puis la WebSocket `/lan` du salon (`url`). Événements : membres
/// arrivés (`Joined`), premier échange avec un membre (`Reached`), départs, coupure (`Lost`).
pub fn open(url: &str, token: &str) -> Result<(Lan, Receiver<TunnelEvent>), LanError> {
    let udp = UdpSocket::bind(("127.0.0.1", XLINK_PORT)).map_err(|_| LanError::PortBusy)?;
    run(udp, url, token, None)
}

/// Réseau local de xemu (« UDP Tunnel », netdev `socket,udp=` de QEMU) : une trame Ethernet brute
/// par datagramme, sans protocole autour. Renvoie aussi (port d'iBox, port de xemu) à écrire dans
/// les réglages de xemu (`net.udp.remote_addr`, `net.udp.bind_addr`), tous deux sur 127.0.0.1.
pub fn open_raw(url: &str, token: &str) -> Result<(Lan, Receiver<TunnelEvent>, u16, u16), LanError> {
    let udp = UdpSocket::bind(("127.0.0.1", 0)).map_err(|_| LanError::PortBusy)?;
    let ibox = udp.local_addr().map_err(|_| LanError::PortBusy)?.port();
    let emu = tunnel::free_port(0).filter(|p| *p != ibox).ok_or(LanError::PortBusy)?;
    let (lan, events) = run(udp, url, token, Some(SocketAddr::from(([127, 0, 0, 1], emu))))?;
    Ok((lan, events, ibox, emu))
}

/// `raw` : adresse de l'émulateur à trames brutes (xemu) ; `None` : Dolphin, protocole XLink Kai.
fn run(udp: UdpSocket, url: &str, token: &str, raw: Option<SocketAddr>) -> Result<(Lan, Receiver<TunnelEvent>), LanError> {
    udp.set_read_timeout(Some(UDP_READ)).map_err(|_| LanError::PortBusy)?;
    let reader = udp.try_clone().map_err(|_| LanError::PortBusy)?;
    let ws = tunnel::connect(url, token).map_err(LanError::Tunnel)?;
    let (events, rx) = mpsc::channel();
    let stop = Arc::new(AtomicBool::new(false));
    let switch = Arc::new(Mutex::new(Switch::default()));
    // adresse de l'émulateur local : apprise au `connect;` de Dolphin, connue d'avance pour xemu
    let dolphin: Arc<Mutex<Option<SocketAddr>>> = Arc::new(Mutex::new(raw));
    let prefix: &'static [u8] = if raw.is_some() { b"" } else { FRAME_PREFIX };
    let (out, outbound) = mpsc::channel::<Vec<u8>>();
    {
        let (stop, switch, dolphin) = (stop.clone(), switch.clone(), dolphin.clone());
        let answer = udp.try_clone().map_err(|_| LanError::PortBusy)?;
        thread::spawn(move || {
            tunnel::read_udp(&reader, &stop, |data, from| {
                if !from.ip().is_loopback() {
                    return;
                }
                let kai = if raw.is_some() { Kai::Frame(data) } else { parse(data) };
                match kai {
                    Kai::Connect => {
                        *dolphin.lock().unwrap_or_else(|e| e.into_inner()) = Some(from);
                        let _ = answer.send_to(b"connected;iBox;", from);
                    }
                    Kai::Disconnect => *dolphin.lock().unwrap_or_else(|e| e.into_inner()) = None,
                    Kai::Frame(frame) => {
                        if let Some(dest) = switch.lock().unwrap_or_else(|e| e.into_inner()).outbound(frame) {
                            let mut f = Vec::with_capacity(frame.len() + 1);
                            f.push(dest);
                            f.extend_from_slice(frame);
                            let _ = out.send(f);
                        }
                    }
                    Kai::Other => {}
                }
            });
        });
    }
    let stop2 = stop.clone();
    thread::spawn(move || {
        let mut reached: HashSet<u8> = HashSet::new();
        tunnel::pump(ws, outbound, &stop2, |m| match m {
            Message::Text(t) => match control(t.as_str()) {
                Some(Control::Hello { peers }) => {
                    for (peer, account_id) in peers {
                        let _ = events.send(TunnelEvent::Joined { peer, account_id });
                    }
                }
                Some(Control::Open { peer, account_id }) => {
                    let _ = events.send(TunnelEvent::Joined { peer, account_id });
                }
                Some(Control::Close { peer }) => {
                    switch.lock().unwrap_or_else(|e| e.into_inner()).forget(peer);
                    reached.remove(&peer);
                    let _ = events.send(TunnelEvent::Left { peer });
                }
                None => {}
            },
            Message::Binary(b) => {
                let Some((&from, frame)) = b.split_first() else { return };
                if !switch.lock().unwrap_or_else(|e| e.into_inner()).inbound(from, frame) {
                    return;
                }
                if reached.insert(from) {
                    let _ = events.send(TunnelEvent::Reached { peer: from });
                }
                let to = *dolphin.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(to) = to {
                    let mut d = Vec::with_capacity(frame.len() + prefix.len());
                    d.extend_from_slice(prefix);
                    d.extend_from_slice(frame);
                    let _ = udp.send_to(&d, to);
                }
            }
            _ => {}
        });
        let lost = !stop2.swap(true, Ordering::SeqCst);
        if lost {
            let _ = events.send(TunnelEvent::Lost);
        }
    });
    Ok((Lan { stop }, rx))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(dst: Mac, src: Mac) -> Vec<u8> {
        let mut f = Vec::new();
        f.extend_from_slice(&dst);
        f.extend_from_slice(&src);
        f.extend_from_slice(&[0x08, 0x00, 1, 2, 3]);
        f
    }
    const ALL: Mac = [0xff; 6];
    const MINE: Mac = [0x00, 0x09, 0xbf, 1, 1, 1];
    const LEA: Mac = [0x00, 0x09, 0xbf, 2, 2, 2];
    const MAX: Mac = [0x00, 0x09, 0xbf, 3, 3, 3];

    #[test]
    fn commutateur_apprend_et_aiguille() {
        let mut s = Switch::default();
        // diffusion et adresse inconnue : à tous
        assert_eq!(s.outbound(&frame(ALL, MINE)), Some(LAN_ALL));
        assert_eq!(s.outbound(&frame(LEA, MINE)), Some(LAN_ALL));
        // Léa (membre 2) répond : son adresse est apprise
        assert!(s.inbound(2, &frame(MINE, LEA)));
        assert_eq!(s.outbound(&frame(LEA, MINE)), Some(2));
        // trame pour un autre Dolphin que le mien : pas pour moi
        assert!(!s.inbound(3, &frame(LEA, MAX)));
        assert_eq!(s.outbound(&frame(MAX, MINE)), Some(3));
        // Léa partie : retour à la diffusion
        s.forget(2);
        assert_eq!(s.outbound(&frame(LEA, MINE)), Some(LAN_ALL));
        // trames trop courtes, source de groupe : jetées
        assert_eq!(s.outbound(&[0u8; 13]), None);
        assert_eq!(s.outbound(&frame(LEA, ALL)), None);
        assert!(!s.inbound(2, &[0u8; 10]));
    }

    #[test]
    fn usurpation_refusee() {
        let mut s = Switch::default();
        assert_eq!(s.outbound(&frame(ALL, MINE)), Some(LAN_ALL));
        // un membre qui prend l'adresse de mon Dolphin
        assert!(!s.inbound(2, &frame(ALL, MINE)));
        // un membre qui prend l'adresse déjà apprise chez un autre
        assert!(s.inbound(2, &frame(ALL, LEA)));
        assert!(!s.inbound(3, &frame(ALL, LEA)));
        assert!(s.inbound(2, &frame(ALL, LEA)));
        // avant la première trame de mon Dolphin, tout ce qui vient d'un membre lui est remis
        let mut fresh = Switch::default();
        assert!(fresh.inbound(4, &frame(MINE, MAX)));
    }

    #[test]
    fn protocole_xlink_kai() {
        assert_eq!(parse(b"connect;dolphin00:09:bf:01:02:03;dolphin;000"), Kai::Connect);
        assert_eq!(parse(b"disconnect;dolphin00:09:bf:01:02:03;0000"), Kai::Disconnect);
        assert_eq!(parse(b"e;e;\x01\x02"), Kai::Frame(&[1, 2]));
        assert_eq!(parse(b"keepalive;"), Kai::Other);
        assert_eq!(parse(b"setting;chat;true;"), Kai::Other);
    }

    #[test]
    fn messages_d_inetbox() {
        assert_eq!(
            control(r#"{"t":"hello","peer":3,"peers":[{"peer":1,"accountId":"a"},{"peer":0,"accountId":"x"}]}"#),
            Some(Control::Hello { peers: vec![(1, "a".into())] })
        );
        assert_eq!(control(r#"{"t":"open","peer":2,"accountId":"b"}"#), Some(Control::Open { peer: 2, account_id: "b".into() }));
        assert_eq!(control(r#"{"t":"close","peer":2}"#), Some(Control::Close { peer: 2 }));
        assert_eq!(control(r#"{"t":"close","peer":255}"#), None);
        assert_eq!(control("pas du json"), None);
    }

    /// Dolphin et iNetbox simulés sur la machine : la trame de Dolphin part au bon membre, celle d'un
    /// membre revient à Dolphin avec son préfixe.
    #[test]
    fn de_dolphin_a_inetbox_et_retour() {
        use std::net::TcpListener;
        use tungstenite::accept;
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://{}/v1/netplay/lobbies/x/lan", server.local_addr().unwrap());
        let inetbox = thread::spawn(move || {
            let (tcp, _) = server.accept().unwrap();
            let mut ws = accept(tcp).unwrap();
            ws.send(Message::Text(r#"{"t":"hello","peer":1,"peers":[{"peer":2,"accountId":"lea"}]}"#.into())).unwrap();
            // trame de Dolphin (diffusion) reçue avec son destinataire
            let got = loop {
                if let Message::Binary(b) = ws.read().unwrap() {
                    break b.to_vec();
                }
            };
            // Léa répond à mon Dolphin
            let mut reply = vec![2];
            reply.extend_from_slice(&frame(MINE, LEA));
            ws.send(Message::Binary(reply.into())).unwrap();
            let _ = ws.read();
            got
        });
        let (lan, events) = match open(&url, "jeton") {
            Ok(x) => x,
            // port de XLink Kai déjà pris sur cette machine (autre essai, XLink Kai installé) : rien à vérifier
            Err(LanError::PortBusy) => return,
            Err(e) => panic!("{e:?}"),
        };
        assert_eq!(events.recv_timeout(Duration::from_secs(5)).unwrap(), TunnelEvent::Joined { peer: 2, account_id: "lea".into() });
        let dolphin = UdpSocket::bind("127.0.0.1:0").unwrap();
        dolphin.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        dolphin.send_to(b"connect;dolphin00:09:bf:01:01:01;dolphin;000", ("127.0.0.1", XLINK_PORT)).unwrap();
        let mut buf = [0u8; 2048];
        let n = dolphin.recv(&mut buf).unwrap();
        assert!(buf[..n].starts_with(b"connected"));
        let mut d = FRAME_PREFIX.to_vec();
        d.extend_from_slice(&frame(ALL, MINE));
        dolphin.send_to(&d, ("127.0.0.1", XLINK_PORT)).unwrap();
        let n = dolphin.recv(&mut buf).unwrap();
        let mut expected = FRAME_PREFIX.to_vec();
        expected.extend_from_slice(&frame(MINE, LEA));
        assert_eq!(&buf[..n], &expected[..]);
        assert_eq!(events.recv_timeout(Duration::from_secs(5)).unwrap(), TunnelEvent::Reached { peer: 2 });
        lan.close();
        let sent = inetbox.join().unwrap();
        assert_eq!(sent[0], LAN_ALL);
        assert_eq!(&sent[1..], &frame(ALL, MINE)[..]);
    }

    /// xemu : trames brutes, sans `connect;` ni préfixe ; iBox les envoie au port donné à xemu.
    #[test]
    fn xemu_trames_brutes() {
        use std::net::TcpListener;
        use tungstenite::accept;
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://{}/v1/netplay/lobbies/x/lan", server.local_addr().unwrap());
        let inetbox = thread::spawn(move || {
            let (tcp, _) = server.accept().unwrap();
            let mut ws = accept(tcp).unwrap();
            ws.send(Message::Text(r#"{"t":"hello","peer":1,"peers":[{"peer":2,"accountId":"lea"}]}"#.into())).unwrap();
            let got = loop {
                if let Message::Binary(b) = ws.read().unwrap() {
                    break b.to_vec();
                }
            };
            let mut reply = vec![2];
            reply.extend_from_slice(&frame(MINE, LEA));
            ws.send(Message::Binary(reply.into())).unwrap();
            let _ = ws.read();
            got
        });
        let (lan, events, ibox_port, xemu_port) = open_raw(&url, "jeton").unwrap();
        assert_ne!(ibox_port, xemu_port);
        assert_eq!(events.recv_timeout(Duration::from_secs(5)).unwrap(), TunnelEvent::Joined { peer: 2, account_id: "lea".into() });
        let xemu = UdpSocket::bind(("127.0.0.1", xemu_port)).unwrap();
        xemu.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        xemu.send_to(&frame(ALL, MINE), ("127.0.0.1", ibox_port)).unwrap();
        let mut buf = [0u8; 2048];
        let n = xemu.recv(&mut buf).unwrap();
        assert_eq!(&buf[..n], &frame(MINE, LEA)[..]);
        assert_eq!(events.recv_timeout(Duration::from_secs(5)).unwrap(), TunnelEvent::Reached { peer: 2 });
        lan.close();
        let sent = inetbox.join().unwrap();
        assert_eq!(sent[0], LAN_ALL);
        assert_eq!(&sent[1..], &frame(ALL, MINE)[..]);
    }
}
