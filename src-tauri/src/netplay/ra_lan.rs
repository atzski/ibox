//! Invité RetroArch sans argument de connexion (RetroArch Android 1.22.2) : iBox se fait passer pour
//! un hôte du réseau local (docs/online-multiplayer/ANDROID.md §3.5 bis, docs/ANDROID.md §40.7).
//!
//! Protocole lu dans `network/netplay/netplay_frontend.c` et `netplay_defines.h` de RetroArch
//! 1.22.2 (GPL : protocole seulement, aucun code repris) :
//! - découverte : RetroArch envoie `RANQ` (4 octets) en UDP à `255.255.255.255:55435` ; un hôte
//!   répond par un `ad_packet` de 688 octets (`RANS`, CRC du jeu, port TCP, mot de passe, puis
//!   pseudo 32, frontend 32, cœur 32, version du cœur 32, version de RetroArch 32, jeu 256,
//!   sous-système 256 ; entiers en ordre réseau). Le client n'accepte qu'une réponse venue d'une
//!   adresse de réseau local et se connecte à cette adresse, sur le port du paquet ;
//! - connexion : en-tête de 6 mots chacun ; chez le serveur, le mot 3 est le sel du mot de passe ;
//! - mot de passe : le client le fait taper au joueur, puis envoie `NETPLAY_CMD_PASSWORD` (0x21,
//!   64 octets) = SHA-256 en hexadécimal de `"%08X" sel + saisie`. Le pont d'iBox remplace ce
//!   hachage par celui du vrai mot de passe du salon : le joueur valide une saisie vide.
//!
//! Pont : port TCP local (toutes adresses) vers la cible de l'invité (directe, ou relais public avec
//! `RATS` + identifiant de session, comme `--mitm-session`). Le tout s'arrête quand on lâche
//! [`GuestLan`].

use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Duration;

use sha2::{Digest, Sha256};

/// Port UDP de la découverte LAN de RetroArch (`RARCH_DISCOVERY_PORT`).
pub const DISCOVERY_PORT: u16 = 55435;
pub const QUERY: &[u8; 4] = b"RANQ";
pub const RESPONSE: &[u8; 4] = b"RANS";
const NICK_LEN: usize = 32;
const STR_LEN: usize = 32;
const LONG_LEN: usize = 256;
/// Taille exacte d'un `ad_packet` (le client refuse toute autre taille).
pub const AD_LEN: usize = 16 + NICK_LEN + 4 * STR_LEN + 2 * LONG_LEN;
/// En-tête de connexion de RetroArch : 6 mots de 32 bits.
const HEADER_LEN: usize = 24;
const NETPLAY_MAGIC: &[u8; 4] = b"RANP";
const CMD_PASSWORD: u32 = 0x21;
const HASH_LEN: usize = 64;
/// Commandes lues avant de ne plus que recopier (pseudo, mot de passe, et une marge).
const SCAN_COMMANDS: usize = 6;
/// Identifiant de session du relais public (`mitm_id_t` : `RATS` + 12 octets).
const MITM_MAGIC: &[u8; 4] = b"RATS";
const POLL: Duration = Duration::from_millis(250);

/// Ce que montre la liste « Hôtes LAN » de RetroArch.
#[derive(Debug, Clone, Default)]
pub struct Ad {
    pub port: u16,
    pub nick: String,
    pub core: String,
    pub core_version: String,
    pub retroarch: String,
    pub content: String,
    pub crc: u32,
    pub password: bool,
}

fn put(p: &mut Vec<u8>, s: &str, len: usize) {
    let b = s.as_bytes();
    let n = b.len().min(len - 1);
    p.extend_from_slice(&b[..n]);
    p.resize(p.len() + len - n, 0);
}

/// Réponse à `RANQ` (688 octets).
pub fn ad_packet(ad: &Ad) -> Vec<u8> {
    let mut p = Vec::with_capacity(AD_LEN);
    p.extend_from_slice(RESPONSE);
    p.extend_from_slice(&ad.crc.to_be_bytes());
    p.extend_from_slice(&u32::from(ad.port).to_be_bytes());
    p.extend_from_slice(&u32::from(ad.password).to_be_bytes());
    put(&mut p, &ad.nick, NICK_LEN);
    put(&mut p, "iBox", STR_LEN);
    put(&mut p, &ad.core, STR_LEN);
    put(&mut p, &ad.core_version, STR_LEN);
    put(&mut p, &ad.retroarch, STR_LEN);
    put(&mut p, &ad.content, LONG_LEN);
    put(&mut p, "", LONG_LEN);
    p
}

/// Hachage du mot de passe tel que RetroArch l'envoie (`"%08X" sel + mot de passe`, SHA-256 en hexadécimal).
pub fn password_hash(salt: u32, password: &str, upper: bool) -> String {
    let digest = Sha256::digest(format!("{salt:08X}{password}").as_bytes());
    digest.as_slice().iter().map(|b| if upper { format!("{b:02X}") } else { format!("{b:02x}") }).collect()
}

/// Remplace le hachage envoyé par le client par celui de `password`. La casse suit celle du client
/// (reconnue sur une saisie vide, sinon d'après les lettres envoyées).
pub fn rewrite_hash(sent: &mut [u8], salt: u32, password: &str) {
    if sent.len() != HASH_LEN {
        return;
    }
    let upper = if sent == password_hash(salt, "", true).as_bytes() {
        true
    } else if sent == password_hash(salt, "", false).as_bytes() {
        false
    } else {
        sent.iter().any(|c| c.is_ascii_uppercase())
    };
    sent.copy_from_slice(password_hash(salt, password, upper).as_bytes());
}

/// Où mène le pont.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Upstream {
    Direct { host: String, port: u16 },
    /// Relais public de libretro : identifiant de session de `--mitm-session` (base64, 12 octets).
    Mitm { host: String, port: u16, session: [u8; 12] },
}

impl Upstream {
    /// D'après les arguments d'invité du PC (`launch::guest_args` : `--connect=`, `--port=`,
    /// `--mitm-session=`).
    pub fn from_args(args: &[String]) -> Option<Upstream> {
        use base64::Engine as _;
        let arg = |k: &str| args.iter().find_map(|a| a.strip_prefix(k)).map(str::to_string);
        let host = arg("--connect=")?;
        let port = arg("--port=")?.parse().ok()?;
        match arg("--mitm-session=") {
            Some(s) => {
                let raw = base64::engine::general_purpose::STANDARD.decode(s).ok()?;
                Some(Upstream::Mitm { host, port, session: raw.try_into().ok()? })
            }
            None => Some(Upstream::Direct { host, port }),
        }
    }

    fn connect(&self) -> io::Result<TcpStream> {
        let (host, port) = match self {
            Upstream::Direct { host, port } | Upstream::Mitm { host, port, .. } => (host, *port),
        };
        let addr = (host.as_str(), port).to_socket_addrs()?.next().ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))?;
        let mut s = TcpStream::connect_timeout(&addr, Duration::from_secs(10))?;
        let _ = s.set_nodelay(true);
        if let Upstream::Mitm { session, .. } = self {
            let mut id = MITM_MAGIC.to_vec();
            id.extend_from_slice(session);
            s.write_all(&id)?;
        }
        Ok(s)
    }
}

/// Sel annoncé par le serveur, attendu par le sens client → serveur.
#[derive(Default)]
struct Salt {
    value: Mutex<Option<u32>>,
    ready: Condvar,
}

impl Salt {
    fn set(&self, v: u32) {
        if let Ok(mut g) = self.value.lock() {
            *g = Some(v);
            self.ready.notify_all();
        }
    }
    fn wait(&self) -> Option<u32> {
        let g = self.value.lock().ok()?;
        let (g, _) = self.ready.wait_timeout_while(g, Duration::from_secs(10), |v| v.is_none()).ok()?;
        *g
    }
}

/// Serveur → client : relève le sel dans l'en-tête, puis recopie.
fn pump_server(mut from: TcpStream, mut to: TcpStream, salt: Arc<Salt>) {
    let mut head = Vec::with_capacity(16);
    let mut buf = [0u8; 16 * 1024];
    loop {
        let n = match from.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        if head.len() < 16 {
            let take = (16 - head.len()).min(n);
            head.extend_from_slice(&buf[..take]);
            if head.len() == 16 && &head[..4] == NETPLAY_MAGIC {
                salt.set(u32::from_be_bytes([head[12], head[13], head[14], head[15]]));
            }
        }
        if to.write_all(&buf[..n]).is_err() {
            break;
        }
    }
    let _ = to.shutdown(Shutdown::Write);
    let _ = from.shutdown(Shutdown::Read);
}

fn read_exact_into(from: &mut TcpStream, n: usize) -> io::Result<Vec<u8>> {
    let mut v = vec![0u8; n];
    from.read_exact(&mut v)?;
    Ok(v)
}

/// Client → serveur : en-tête puis commandes une à une (le mot de passe réécrit), puis recopie.
fn pump_client(mut from: TcpStream, mut to: TcpStream, salt: Arc<Salt>, password: String) {
    let framed = (|| -> io::Result<()> {
        to.write_all(&read_exact_into(&mut from, HEADER_LEN)?)?;
        for _ in 0..SCAN_COMMANDS {
            let head = read_exact_into(&mut from, 8)?;
            let cmd = u32::from_be_bytes([head[0], head[1], head[2], head[3]]);
            let size = u32::from_be_bytes([head[4], head[5], head[6], head[7]]) as usize;
            // une commande démesurée : ce n'est plus la poignée de main, on recopie tel quel
            if size > 64 * 1024 {
                to.write_all(&head)?;
                return Ok(());
            }
            let mut body = read_exact_into(&mut from, size)?;
            let done = cmd == CMD_PASSWORD;
            if done {
                if let Some(s) = salt.wait() {
                    rewrite_hash(&mut body, s, &password);
                }
            }
            to.write_all(&head)?;
            to.write_all(&body)?;
            if done {
                return Ok(());
            }
        }
        Ok(())
    })();
    if framed.is_ok() {
        let _ = io::copy(&mut from, &mut to);
    }
    let _ = to.shutdown(Shutdown::Write);
    let _ = from.shutdown(Shutdown::Read);
}

fn bridge(client: TcpStream, upstream: &Upstream, password: &str) {
    let Ok(server) = upstream.connect() else {
        let _ = client.shutdown(Shutdown::Both);
        return;
    };
    let _ = client.set_nodelay(true);
    let salt = Arc::new(Salt::default());
    let (Ok(c2), Ok(s2)) = (client.try_clone(), server.try_clone()) else { return };
    let s1 = salt.clone();
    thread::spawn(move || pump_server(s2, c2, s1));
    let password = password.to_string();
    thread::spawn(move || pump_client(client, server, salt, password));
}

/// Pont et réponse à la découverte, tenus pendant la partie.
pub struct GuestLan {
    stop: Arc<AtomicBool>,
    /// Port TCP du pont (celui du paquet de découverte).
    pub port: u16,
}

impl Drop for GuestLan {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

impl GuestLan {
    /// Ouvre le pont vers `upstream` et répond à la découverte sur `discovery` (55435 hors essais).
    pub fn start(upstream: Upstream, password: String, mut ad: Ad, discovery: u16) -> io::Result<GuestLan> {
        let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0))?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        let udp = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, discovery))?;
        udp.set_read_timeout(Some(POLL))?;
        let stop = Arc::new(AtomicBool::new(false));
        ad.port = port;
        let packet = ad_packet(&ad);
        let stop1 = stop.clone();
        thread::spawn(move || {
            let mut buf = [0u8; 64];
            while !stop1.load(Ordering::SeqCst) {
                if let Ok((n, from)) = udp.recv_from(&mut buf) {
                    if n == 4 && &buf[..4] == QUERY {
                        let _ = udp.send_to(&packet, from);
                    }
                }
            }
        });
        let stop2 = stop.clone();
        thread::spawn(move || {
            while !stop2.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((client, _)) => {
                        let _ = client.set_nonblocking(false);
                        bridge(client, &upstream, &password);
                    }
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => thread::sleep(POLL),
                    Err(_) => thread::sleep(POLL),
                }
            }
        });
        Ok(GuestLan { stop, port })
    }
}

/// Adresse du pont vue de RetroArch, pour les essais : la réponse part de l'adresse de la console.
pub fn local_bridge(port: u16) -> SocketAddr {
    SocketAddr::from((Ipv4Addr::LOCALHOST, port))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paquet_de_decouverte() {
        let ad = Ad { port: 51000, nick: "atzski".into(), core: "Snes9x".into(), core_version: "1.63".into(), retroarch: "1.22.2".into(), content: "F-Zero".into(), crc: 0xDEADBEEF, password: true };
        let p = ad_packet(&ad);
        assert_eq!(p.len(), 688);
        assert_eq!(&p[..4], b"RANS");
        assert_eq!(&p[4..8], &0xDEADBEEFu32.to_be_bytes());
        assert_eq!(&p[8..12], &51000u32.to_be_bytes());
        assert_eq!(&p[12..16], &1u32.to_be_bytes());
        assert_eq!(&p[16..22], b"atzski");
        assert_eq!(p[16 + 31], 0);
        assert_eq!(&p[48..52], b"iBox");
        assert_eq!(&p[80..86], b"Snes9x");
        assert_eq!(&p[176..182], b"F-Zero");
        // chaîne trop longue : coupée, toujours terminée par un zéro
        let long = ad_packet(&Ad { nick: "x".repeat(80), ..ad });
        assert_eq!(long.len(), 688);
        assert_eq!(long[16 + 31], 0);
    }

    #[test]
    fn hachage_reecrit_dans_la_casse_du_client() {
        let salt = 0x0012ABCD;
        let mut lower = password_hash(salt, "", false).into_bytes();
        rewrite_hash(&mut lower, salt, "secret");
        assert_eq!(lower, password_hash(salt, "secret", false).into_bytes());
        let mut upper = password_hash(salt, "", true).into_bytes();
        rewrite_hash(&mut upper, salt, "secret");
        assert_eq!(upper, password_hash(salt, "secret", true).into_bytes());
        assert_eq!(password_hash(salt, "", false).len(), 64);
    }

    #[test]
    fn cible_d_apres_les_arguments() {
        let direct = vec!["--connect=192.168.1.20".to_string(), "--port=51734".into(), "--nick=Thor".into()];
        assert_eq!(Upstream::from_args(&direct), Some(Upstream::Direct { host: "192.168.1.20".into(), port: 51734 }));
        let mitm = vec!["--connect=1.2.3.4".to_string(), "--port=55435".into(), "--mitm-session=AQIDBAUGBwgJCgsM".into()];
        assert_eq!(Upstream::from_args(&mitm), Some(Upstream::Mitm { host: "1.2.3.4".into(), port: 55435, session: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }));
        assert_eq!(Upstream::from_args(&["--host".to_string()]), None);
    }

    /// Faux hôte RetroArch : en-tête avec sel, lit l'en-tête et les commandes du client, rend le hachage reçu.
    #[test]
    fn pont_et_decouverte_de_bout_en_bout() {
        let host = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let host_port = host.local_addr().unwrap().port();
        let salt = 0x00C0FFEEu32;
        let got = thread::spawn(move || {
            let (mut s, _) = host.accept().unwrap();
            let mut header = [0u8; 24];
            s.read_exact(&mut header).unwrap();
            let mut out = b"RANP".to_vec();
            out.extend_from_slice(&[0, 0, 0, 1, 0, 0, 0, 0]);
            out.extend_from_slice(&salt.to_be_bytes());
            out.extend_from_slice(&[0u8; 8]);
            s.write_all(&out).unwrap();
            let mut nick = [0u8; 8 + 32];
            s.read_exact(&mut nick).unwrap();
            let mut pass = [0u8; 8 + 64];
            s.read_exact(&mut pass).unwrap();
            let mut rest = Vec::new();
            s.read_to_end(&mut rest).unwrap();
            (pass[..8].to_vec(), String::from_utf8(pass[8..].to_vec()).unwrap(), rest)
        });
        // découverte sur un port d'essai (55435 peut être pris sur la machine de test)
        let probe = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let disc = probe.local_addr().unwrap().port();
        drop(probe);
        let lan = GuestLan::start(Upstream::Direct { host: "127.0.0.1".into(), port: host_port }, "vrai".into(), Ad { content: "F-Zero".into(), ..Ad::default() }, disc).unwrap();
        let ra = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        ra.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        ra.send_to(QUERY, (Ipv4Addr::LOCALHOST, disc)).unwrap();
        let mut buf = [0u8; 1024];
        let (n, _) = ra.recv_from(&mut buf).unwrap();
        assert_eq!(n, 688);
        assert_eq!(u32::from_be_bytes([buf[8], buf[9], buf[10], buf[11]]) as u16, lan.port);
        // le « client RetroArch » passe par le pont
        let mut c = TcpStream::connect(local_bridge(lan.port)).unwrap();
        c.write_all(b"RANP").unwrap();
        c.write_all(&[0u8; 20]).unwrap();
        let mut sh = [0u8; 24];
        c.read_exact(&mut sh).unwrap();
        let seen = u32::from_be_bytes([sh[12], sh[13], sh[14], sh[15]]);
        assert_eq!(seen, salt);
        let mut nick = vec![0, 0, 0, 0x20, 0, 0, 0, 32];
        nick.extend_from_slice(&[b'a'; 32]);
        c.write_all(&nick).unwrap();
        let mut pass = vec![0, 0, 0, 0x21, 0, 0, 0, 64];
        pass.extend_from_slice(password_hash(seen, "", false).as_bytes());
        c.write_all(&pass).unwrap();
        c.write_all(b"suite").unwrap();
        c.shutdown(Shutdown::Write).unwrap();
        let (head, hash, rest) = got.join().unwrap();
        assert_eq!(head, vec![0, 0, 0, 0x21, 0, 0, 0, 64]);
        assert_eq!(hash, password_hash(salt, "vrai", false));
        assert_eq!(rest, b"suite");
        drop(lan);
    }
}
