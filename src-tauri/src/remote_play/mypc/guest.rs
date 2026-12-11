//! « Depuis mon PC », côté invité (Windows, Steam Deck) : découverte, connexion signée au PC,
//! appairage, catalogue, partie, réveil. Le flux lui-même passe par l'invité Remote Play
//! existant (WebView2 ou invité natif du Deck).

use std::collections::HashSet;
use std::net::{Ipv4Addr, SocketAddr, TcpStream, ToSocketAddrs, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;

use super::wire::{self, Announce, Channel, FrameReader, Msg, Side};
use crate::remote_play::signaling::identity::{self, DeviceKey};

/// Fin de partie décidée par le PC, ou connexion perdue (vers l'interface de l'invité).
pub const ENDED_EVENT: &str = "mypc-ended";
/// Prévient l'interface de la fin d'une partie (raison affichée, s'il y en a une).
pub type OnEnded = Arc<dyn Fn(Option<String>) + Send + Sync>;

/// PC trouvé sur le réseau local.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub id: String,
    pub name: String,
    pub key: String,
    pub addr: String,
    pub mac: Option<String>,
}

/// Interroge le réseau local pendant `wait` : diffusion, plus chaque adresse déjà connue (utile
/// quand le routeur filtre la diffusion).
pub fn discover(wait: Duration, known: &[SocketAddr]) -> Vec<Found> {
    let Ok(socket) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)) else { return Vec::new() };
    let _ = socket.set_broadcast(true);
    let mut nonce = [0u8; 8];
    let _ = getrandom::fill(&mut nonce);
    let probe = wire::probe(&nonce);
    let send = |s: &UdpSocket| {
        let _ = s.send_to(&probe, (Ipv4Addr::BROADCAST, wire::DISCOVERY_PORT));
        for a in known {
            let _ = s.send_to(&probe, SocketAddr::new(a.ip(), wire::DISCOVERY_PORT));
        }
    };
    send(&socket);
    let _ = socket.set_read_timeout(Some(Duration::from_millis(150)));
    let deadline = Instant::now() + wait;
    let mut resent = false;
    let mut out: Vec<Found> = Vec::new();
    let mut seen = HashSet::new();
    let mut buf = [0u8; 2048];
    while Instant::now() < deadline {
        // une seconde question à mi-parcours : un paquet UDP perdu ne cache pas le PC
        if !resent && Instant::now() + wait / 2 > deadline {
            resent = true;
            send(&socket);
        }
        let Ok((n, from)) = socket.recv_from(&mut buf) else { continue };
        let Some(a) = wire::parse_announce(&buf[..n], &nonce) else { continue };
        if seen.insert(a.key.clone()) {
            out.push(found(a, from));
        }
    }
    out
}

fn found(a: Announce, from: SocketAddr) -> Found {
    Found { id: wire::fingerprint(&a.key), name: a.name, addr: SocketAddr::new(from.ip(), a.port).to_string(), key: a.key, mac: a.mac }
}

/// Réveille un PC endormi : paquet magique en diffusion (ports 9 et 7), et vers sa dernière
/// adresse connue.
pub fn wake(mac: &[u8; 6], last: Option<SocketAddr>) -> Result<(), String> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).map_err(|e| e.to_string())?;
    socket.set_broadcast(true).map_err(|e| e.to_string())?;
    let packet = wire::magic_packet(mac);
    let mut sent = false;
    for port in [9u16, 7] {
        sent |= socket.send_to(&packet, (Ipv4Addr::BROADCAST, port)).is_ok();
        if let Some(SocketAddr::V4(a)) = last {
            // diffusion dirigée du sous-réseau /24 (la plupart des réseaux domestiques)
            let o = a.ip().octets();
            sent |= socket.send_to(&packet, (Ipv4Addr::new(o[0], o[1], o[2], 255), port)).is_ok();
        }
    }
    if sent { Ok(()) } else { Err("Envoi impossible sur ce réseau.".into()) }
}

/// Connexion établie et authentifiée avec un PC.
pub struct Link {
    pub host_key: String,
    pub host_name: String,
    pub addr: SocketAddr,
    pub paired: Mutex<bool>,
    pub mac: Option<String>,
    writer: Mutex<(TcpStream, Arc<Mutex<Channel>>)>,
    replies: Mutex<Receiver<Msg>>,
    /// Un échange (demande puis réponse) à la fois : les réponses arrivent dans l'ordre, deux
    /// demandes mêlées se voleraient leurs réponses.
    exchange: Mutex<()>,
    alive: Arc<AtomicBool>,
    /// Une partie est en cours : sa fin est signalée à l'interface.
    pub playing: Arc<AtomicBool>,
    key: Arc<DeviceKey>,
}

type Res<T> = Result<T, String>;

impl Link {
    /// Se connecte, vérifie que le PC détient bien sa clé (et, s'il est connu, que c'est la
    /// même), prouve la nôtre, puis lit l'accueil signé.
    pub fn connect(addr: SocketAddr, key: Arc<DeviceKey>, my_name: &str, expected: Option<&str>, on_ended: OnEnded) -> Res<Arc<Link>> {
        Self::connect_with(addr, key, my_name, expected, on_ended, "PC injoignable : est-il allumé, iBox ouvert et « Jouer depuis mes autres appareils » activé ?")
    }

    /// Même lien pour un autre service du PC (Remote Play en réseau local) : seul le message
    /// d'un PC injoignable change.
    pub fn connect_with(addr: SocketAddr, key: Arc<DeviceKey>, my_name: &str, expected: Option<&str>, on_ended: OnEnded, unreachable: &str) -> Res<Arc<Link>> {
        let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(4)).map_err(|_| unreachable.to_string())?;
        let _ = stream.set_nodelay(true);
        let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
        let mut reader = FrameReader::default();
        let nonce = wire::random_hex(16);
        let me = key.public_b64();
        let lost = |_| "Connexion perdue avec le PC.".to_string();
        wire::write_frame(&mut stream, &Msg::Hello { v: wire::VERSION, key: me.clone(), name: my_name.into(), nonce: nonce.clone(), sig: None }.encode()).map_err(lost)?;
        let hello = read_plain(&mut reader, &mut stream, Duration::from_secs(8))?;
        let Msg::Hello { v, key: host_key, name, nonce: host_nonce, sig: Some(sig) } = hello else { return Err("Réponse inattendue du PC.".into()) };
        if v != wire::VERSION {
            return Err("Versions d'iBox différentes : mettez iBox à jour sur les deux appareils.".into());
        }
        let host = identity::parse_public(&host_key).map_err(|_| "Réponse inattendue du PC.".to_string())?;
        identity::verify(&host, &wire::hello_data(&nonce, &me), &sig).map_err(|_| "Le PC n'a pas prouvé son identité : connexion refusée.".to_string())?;
        if expected.is_some_and(|k| k != host_key) {
            return Err("Ce n'est plus le même PC à cette adresse (clé différente) : appairez-le de nouveau.".into());
        }
        if !wire::valid_nonce(&host_nonce) {
            return Err("Réponse inattendue du PC.".into());
        }
        wire::write_frame(&mut stream, &Msg::Auth { sig: key.sign(&wire::auth_data(&host_nonce, &host_key)) }.encode()).map_err(lost)?;
        let channel = Arc::new(Mutex::new(Channel::new(wire::session_id(&me, &host_key, &nonce, &host_nonce), Side::Guest, host)));
        // accueil signé : premier message du canal
        let welcome = {
            let deadline = Instant::now() + Duration::from_secs(8);
            loop {
                if let Some(f) = reader.poll(&mut stream, 64 * 1024).map_err(|_| "Le PC a fermé la connexion.".to_string())? {
                    break channel.lock().map_err(|_| "Connexion perdue avec le PC.".to_string())?.open(&f).map_err(|_| "Réponse inattendue du PC.".to_string())?;
                }
                if Instant::now() > deadline {
                    return Err("Le PC ne répond pas.".into());
                }
            }
        };
        let Msg::Welcome { paired, mac } = welcome else { return Err("Réponse inattendue du PC.".into()) };
        let (tx, rx) = mpsc::channel();
        let alive = Arc::new(AtomicBool::new(true));
        let playing = Arc::new(AtomicBool::new(false));
        let read_half = stream.try_clone().map_err(lost)?;
        {
            let (channel, alive, playing) = (channel.clone(), alive.clone(), playing.clone());
            std::thread::Builder::new()
                .name("mypc-link".into())
                .spawn(move || read_loop(on_ended, read_half, reader, channel, tx, alive, playing))
                .map_err(|e| e.to_string())?;
        }
        let link = Arc::new(Link {
            host_key,
            host_name: wire::clean_name(&name),
            addr,
            paired: Mutex::new(paired),
            mac: mac.filter(|m| wire::parse_mac(m).is_some()),
            writer: Mutex::new((stream, channel)),
            replies: Mutex::new(rx),
            exchange: Mutex::new(()),
            alive,
            playing,
            key,
        });
        // ping toutes les 20 s par le même écrivain (jamais deux trames mêlées) : le PC sait que
        // l'appareil est toujours là
        let weak = Arc::downgrade(&link);
        let _ = std::thread::Builder::new().name("mypc-ping".into()).spawn(move || loop {
            for _ in 0..40 {
                std::thread::sleep(Duration::from_millis(500));
                if !weak.upgrade().is_some_and(|l| l.alive()) {
                    return;
                }
            }
            match weak.upgrade() {
                Some(l) if l.alive() => {
                    let _ = l.send(&Msg::Ping);
                }
                _ => return,
            }
        });
        Ok(link)
    }

    pub fn alive(&self) -> bool {
        self.alive.load(Ordering::Relaxed)
    }

    pub fn id(&self) -> String {
        wire::fingerprint(&self.host_key)
    }

    pub fn send(&self, msg: &Msg) -> Res<()> {
        let mut w = self.writer.lock().map_err(|_| "connexion indisponible")?;
        let sealed = w.1.lock().map_err(|_| "canal indisponible")?.seal(&self.key, msg);
        wire::write_frame(&mut w.0, &sealed).map_err(|_| "Connexion perdue avec le PC.".to_string())
    }

    /// Attend la prochaine réponse du PC ; `Error` du PC = erreur affichée.
    pub fn reply(&self, wait: Duration) -> Res<Msg> {
        let rx = self.replies.lock().map_err(|_| "connexion indisponible")?;
        match rx.recv_timeout(wait) {
            Ok(Msg::Error { message }) => Err(message),
            Ok(m) => Ok(m),
            Err(RecvTimeoutError::Timeout) => Err("Le PC ne répond pas.".into()),
            Err(RecvTimeoutError::Disconnected) => Err("Connexion perdue avec le PC.".into()),
        }
    }

    /// Vide les réponses en retard (une demande précédente abandonnée).
    pub fn drain(&self) {
        if let Ok(rx) = self.replies.lock() {
            while rx.try_recv().is_ok() {}
        }
    }

    /// Réserve le lien pour un échange en plusieurs messages (appairage).
    pub fn exclusive(&self) -> std::sync::MutexGuard<'_, ()> {
        self.exchange.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn request(&self, msg: &Msg, wait: Duration) -> Res<Msg> {
        let _turn = self.exclusive();
        self.drain();
        self.send(msg)?;
        self.reply(wait)
    }

    pub fn close(&self) {
        self.alive.store(false, Ordering::Relaxed);
        if let Ok(w) = self.writer.lock() {
            let _ = w.0.shutdown(std::net::Shutdown::Both);
        }
    }
}

fn read_plain(reader: &mut FrameReader, stream: &mut TcpStream, wait: Duration) -> Res<Msg> {
    let deadline = Instant::now() + wait;
    loop {
        if let Some(f) = reader.poll(stream, wire::MAX_HANDSHAKE_FRAME).map_err(|_| "Le PC a fermé la connexion.".to_string())? {
            return Msg::decode(&f).ok_or_else(|| "Réponse illisible du PC.".into());
        }
        if Instant::now() > deadline {
            return Err("Le PC ne répond pas.".into());
        }
    }
}

fn read_loop(on_ended: OnEnded, mut stream: TcpStream, mut reader: FrameReader, channel: Arc<Mutex<Channel>>, tx: Sender<Msg>, alive: Arc<AtomicBool>, playing: Arc<AtomicBool>) {
    let reason = loop {
        if !alive.load(Ordering::Relaxed) {
            break None;
        }
        match reader.poll(&mut stream, wire::MAX_FRAME) {
            Ok(Some(f)) => {
                let msg = match channel.lock() {
                    Ok(mut c) => c.open(&f),
                    Err(_) => break Some("Connexion perdue avec le PC.".to_string()),
                };
                match msg {
                    Ok(Msg::Ended { reason }) => {
                        playing.store(false, Ordering::Relaxed);
                        on_ended(reason);
                    }
                    Ok(Msg::Pong) => {}
                    Ok(m) => {
                        let _ = tx.send(m);
                    }
                    // message altéré ou rejoué : la connexion n'est plus sûre
                    Err(_) => break Some("Message refusé : connexion coupée par sécurité.".to_string()),
                }
            }
            Ok(None) => {}
            Err(_) => break Some("Connexion perdue avec le PC.".to_string()),
        }
    };
    alive.store(false, Ordering::Relaxed);
    if playing.swap(false, Ordering::Relaxed) {
        on_ended(reason);
    }
}

/// Adresse « IP » ou « IP:port » saisie par l'utilisateur.
pub fn parse_addr(text: &str) -> Res<SocketAddr> {
    let t = text.trim();
    if t.is_empty() || t.len() > 255 {
        return Err("Adresse invalide.".into());
    }
    if let Ok(a) = t.parse::<SocketAddr>() {
        return Ok(a);
    }
    if let Ok(ip) = t.parse::<std::net::IpAddr>() {
        return Ok(SocketAddr::new(ip, wire::SIGNAL_PORT));
    }
    let with_port = if t.contains(':') { t.to_string() } else { format!("{t}:{}", wire::SIGNAL_PORT) };
    with_port.to_socket_addrs().ok().and_then(|mut a| a.next()).ok_or_else(|| "Adresse introuvable.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::net::TcpListener;
    use crate::remote_play::mypc::wire::GameItem;

    /// PC simulé avec les fonctions de `wire` : poignée de main, appairage, catalogue, fin de partie.
    fn fake_host(listener: TcpListener, host: DeviceKey, code_out: Sender<String>) {
        let (mut s, _) = listener.accept().unwrap();
        s.set_read_timeout(Some(Duration::from_millis(200))).unwrap();
        let mut r = FrameReader::default();
        let next = |s: &mut TcpStream, r: &mut FrameReader| loop {
            if let Some(f) = r.poll(s, wire::MAX_FRAME).unwrap() {
                return f;
            }
        };
        let Msg::Hello { key: gk, nonce: gn, .. } = Msg::decode(&next(&mut s, &mut r)).unwrap() else { panic!() };
        let hn = wire::random_hex(16);
        let me = host.public_b64();
        wire::write_frame(&mut s, &Msg::Hello { v: 1, key: me.clone(), name: "Bureau".into(), nonce: hn.clone(), sig: Some(host.sign(&wire::hello_data(&gn, &gk))) }.encode()).unwrap();
        let Msg::Auth { sig } = Msg::decode(&next(&mut s, &mut r)).unwrap() else { panic!() };
        let guest = identity::parse_public(&gk).unwrap();
        identity::verify(&guest, &wire::auth_data(&hn, &me), &sig).unwrap();
        let mut ch = Channel::new(wire::session_id(&gk, &me, &gn, &hn), Side::Host, guest);
        wire::write_frame(&mut s, &ch.seal(&host, &Msg::Welcome { paired: false, mac: Some("aa:bb:cc:dd:ee:ff".into()) })).unwrap();
        let mut commit = String::new();
        let mut hn2 = String::new();
        loop {
            let m = ch.open(&next(&mut s, &mut r)).unwrap();
            let reply = match m {
                Msg::PairCommit { commit: c } => {
                    commit = c;
                    hn2 = wire::random_hex(16);
                    Some(Msg::PairNonce { nonce: hn2.clone() })
                }
                Msg::PairReveal { nonce } => {
                    assert_eq!(wire::pair_commit(&nonce), commit);
                    code_out.send(wire::pair_code(&me, &gk, &nonce, &hn2)).unwrap();
                    None
                }
                Msg::PairConfirm { same } => Some(Msg::PairResult { ok: same, reason: None }),
                Msg::Games => Some(Msg::GameList { items: vec![GameItem { id: 7, title: "Celeste".into(), platform: "pc".into(), favorite: true, last_played: None, has_cover: false }] }),
                Msg::Play { .. } => {
                    wire::write_frame(&mut s, &ch.seal(&host, &Msg::Offer { sdp: "v=0".into() })).unwrap();
                    Some(Msg::Ended { reason: Some("fin".into()) })
                }
                Msg::Ping => Some(Msg::Pong),
                _ => return,
            };
            if let Some(reply) = reply {
                wire::write_frame(&mut s, &ch.seal(&host, &reply)).unwrap();
            }
        }
    }

    #[test]
    fn lien_complet_avec_un_pc_simule() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let host = DeviceKey::from_seed(&[11; 32]);
        let host_pub = host.public_b64();
        let (code_tx, code_rx) = mpsc::channel();
        let t = std::thread::spawn(move || fake_host(listener, host, code_tx));
        let (end_tx, end_rx) = mpsc::channel();
        let on_ended: OnEnded = Arc::new(move |r| {
            let _ = end_tx.send(r);
        });
        let guest_key = Arc::new(DeviceKey::from_seed(&[12; 32]));
        // un PC attendu avec une autre clé est refusé
        assert!(Link::connect(addr, guest_key.clone(), "Deck", Some("autre"), on_ended.clone()).is_err());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let (code_tx, code_rx2) = mpsc::channel();
        let host = DeviceKey::from_seed(&[11; 32]);
        let t2 = std::thread::spawn(move || fake_host(listener, host, code_tx));
        let link = Link::connect(addr, guest_key.clone(), "Deck", Some(&host_pub), on_ended).unwrap();
        assert_eq!(link.host_name, "Bureau");
        assert!(!*link.paired.lock().unwrap());
        assert_eq!(link.mac.as_deref(), Some("aa:bb:cc:dd:ee:ff"));
        // appairage : même code des deux côtés
        let secret = wire::random_hex(16);
        let Msg::PairNonce { nonce } = link.request(&Msg::PairCommit { commit: wire::pair_commit(&secret) }, Duration::from_secs(5)).unwrap() else { panic!() };
        link.send(&Msg::PairReveal { nonce: secret.clone() }).unwrap();
        let mine = wire::pair_code(&host_pub, &guest_key.public_b64(), &secret, &nonce);
        assert_eq!(code_rx2.recv_timeout(Duration::from_secs(5)).unwrap(), mine);
        assert_eq!(link.request(&Msg::PairConfirm { same: true }, Duration::from_secs(5)).unwrap(), Msg::PairResult { ok: true, reason: None });
        let Msg::GameList { items } = link.request(&Msg::Games, Duration::from_secs(5)).unwrap() else { panic!() };
        assert_eq!(items[0].title, "Celeste");
        // partie : l'offre arrive, puis la fin décidée par le PC est signalée
        link.playing.store(true, Ordering::Relaxed);
        assert_eq!(link.request(&Msg::Play { game: Some(7), width: Some(1280), height: Some(800), fps: Some(60) }, Duration::from_secs(5)).unwrap(), Msg::Offer { sdp: "v=0".into() });
        assert_eq!(end_rx.recv_timeout(Duration::from_secs(5)).unwrap(), Some("fin".into()));
        link.close();
        drop(code_rx);
        let _ = t.join();
        let _ = t2.join();
    }

    #[test]
    fn adresses_saisies() {
        assert_eq!(parse_addr("192.168.1.20").unwrap(), "192.168.1.20:47631".parse().unwrap());
        assert_eq!(parse_addr(" 10.0.0.2:5000 ").unwrap(), "10.0.0.2:5000".parse().unwrap());
        assert!(parse_addr("").is_err());
    }
}
