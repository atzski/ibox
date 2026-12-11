//! « Depuis mon PC » : format des échanges sur le réseau local, sans E/S (docs/PC-STREAM.md §4).
//!
//! - Découverte : question UDP en diffusion (`IBOXPC1?` + 8 octets), réponse JSON [`Announce`].
//! - Connexion TCP : trames préfixées par leur longueur (u32 gros-boutiste, bornée).
//! - Poignée de main : chaque côté signe le nonce de l'autre avec sa clé d'appareil Ed25519.
//! - Ensuite chaque message est signé et lié à la session, au sens et à un numéro qui ne fait que
//!   croître : intégrité et anti-rejeu. Le contenu (liste de jeux, SDP) n'est pas secret ; l'image,
//!   le son et les commandes passent ensuite par WebRTC, chiffré par DTLS-SRTP.
//! - Appairage : comparaison d'un code à 6 chiffres avec engagement préalable (comme la
//!   « comparaison numérique » Bluetooth) : un intermédiaire n'a qu'une chance sur un million.

use std::io::{self, Read, Write};

use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use base64::Engine;
use ed25519_dalek::VerifyingKey;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::remote_play::signaling::identity::{self, DeviceKey};

/// Port UDP de la découverte (question en diffusion, réponse directe).
pub const DISCOVERY_PORT: u16 = 47630;
/// Port TCP de la signalisation de l'hôte (repli sur un port libre, annoncé par la découverte).
pub const SIGNAL_PORT: u16 = 47631;
pub const VERSION: u32 = 1;
const PROBE_MAGIC: &[u8; 8] = b"IBOXPC1?";
/// Trame la plus grosse acceptée (une jaquette en base64 tient dedans).
pub const MAX_FRAME: usize = 3 * 1024 * 1024;
/// Avant l'authentification, seules de petites trames passent.
pub const MAX_HANDSHAKE_FRAME: usize = 4 * 1024;
pub const MAX_NAME: usize = 60;
/// Jeux envoyés au plus (≈ 1,5 Mo signés avec des titres bornés : loin de `MAX_FRAME`).
pub const MAX_GAMES: usize = 5_000;
pub const MAX_TITLE: usize = 120;

/// Question de découverte : signature fixe + 8 octets aléatoires renvoyés dans la réponse.
pub fn probe(nonce: &[u8; 8]) -> Vec<u8> {
    let mut v = PROBE_MAGIC.to_vec();
    v.extend_from_slice(nonce);
    v
}

pub fn parse_probe(buf: &[u8]) -> Option<[u8; 8]> {
    if buf.len() != 16 || &buf[..8] != PROBE_MAGIC {
        return None;
    }
    buf[8..].try_into().ok()
}

/// Réponse d'un PC hôte à la découverte. Ni compte, ni liste de jeux : juste de quoi le joindre.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Announce {
    pub t: String,
    pub v: u32,
    pub name: String,
    /// Clé publique d'appareil (base64url).
    pub key: String,
    pub port: u16,
    /// Adresse matérielle de la carte réseau, pour le réveil (« aa:bb:cc:dd:ee:ff »).
    pub mac: Option<String>,
    /// Nonce de la question, en hexadécimal.
    pub nonce: String,
}

pub const ANNOUNCE_TAG: &str = "ibox-pc";

pub fn announce_bytes(a: &Announce) -> Vec<u8> {
    serde_json::to_vec(a).unwrap_or_default()
}

/// Réponse valide à notre question (nonce identique, clé et nom bornés).
pub fn parse_announce(buf: &[u8], nonce: &[u8; 8]) -> Option<Announce> {
    if buf.len() > 2048 {
        return None;
    }
    let a: Announce = serde_json::from_slice(buf).ok()?;
    if a.t != ANNOUNCE_TAG || a.v != VERSION || a.nonce != hex(nonce) || a.port == 0 {
        return None;
    }
    identity::parse_public(&a.key).ok()?;
    if a.mac.as_deref().is_some_and(|m| parse_mac(m).is_none()) {
        return None;
    }
    Some(Announce { name: clean_name(&a.name), ..a })
}

/// Identifiant stable d'un appareil : 16 premiers caractères hexadécimaux du SHA-256 de sa clé.
pub fn fingerprint(key_b64: &str) -> String {
    let raw = B64.decode(key_b64.trim()).unwrap_or_default();
    hex(&Sha256::digest(&raw)[..8])
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 || s.len() > 128 {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok()).collect()
}

/// Nom affiché : sans caractère de contrôle, borné.
pub fn clean_name(s: &str) -> String {
    let n: String = s.chars().filter(|c| !c.is_control()).take(MAX_NAME).collect();
    let n = n.trim().to_string();
    if n.is_empty() { "PC".into() } else { n }
}

pub fn parse_mac(s: &str) -> Option<[u8; 6]> {
    let parts: Vec<&str> = s.split([':', '-']).collect();
    if parts.len() != 6 {
        return None;
    }
    let mut out = [0u8; 6];
    for (o, p) in out.iter_mut().zip(parts) {
        if p.len() != 2 {
            return None;
        }
        *o = u8::from_str_radix(p, 16).ok()?;
    }
    (out != [0; 6] && out != [0xff; 6]).then_some(out)
}

pub fn format_mac(m: &[u8; 6]) -> String {
    m.iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(":")
}

/// Paquet magique Wake-on-LAN : 6 × 0xFF puis 16 fois l'adresse matérielle.
pub fn magic_packet(mac: &[u8; 6]) -> Vec<u8> {
    let mut v = vec![0xFF; 6];
    for _ in 0..16 {
        v.extend_from_slice(mac);
    }
    v
}

// ——— Trames ———

pub fn write_frame(w: &mut impl Write, bytes: &[u8]) -> io::Result<()> {
    if bytes.len() > MAX_FRAME {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "trame trop grosse"));
    }
    let mut out = Vec::with_capacity(4 + bytes.len());
    out.extend_from_slice(&(bytes.len() as u32).to_be_bytes());
    out.extend_from_slice(bytes);
    w.write_all(&out)?;
    w.flush()
}

/// Lecteur de trames qui supporte les délais de lecture : une trame coupée par un délai n'est
/// jamais perdue, la suite complète le tampon au prochain appel.
#[derive(Default)]
pub struct FrameReader {
    buf: Vec<u8>,
}

impl FrameReader {
    /// `Ok(Some(trame))`, `Ok(None)` si rien de complet n'est arrivé avant le délai, `Err` si la
    /// connexion est fermée ou la trame trop grosse.
    pub fn poll(&mut self, r: &mut impl Read, max: usize) -> io::Result<Option<Vec<u8>>> {
        loop {
            if let Some(frame) = self.take(max)? {
                return Ok(Some(frame));
            }
            let mut chunk = [0u8; 16 * 1024];
            match r.read(&mut chunk) {
                Ok(0) => return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "connexion fermée")),
                Ok(n) => self.buf.extend_from_slice(&chunk[..n]),
                Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => return Ok(None),
                Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
                Err(e) => return Err(e),
            }
        }
    }

    fn take(&mut self, max: usize) -> io::Result<Option<Vec<u8>>> {
        if self.buf.len() < 4 {
            return Ok(None);
        }
        let len = u32::from_be_bytes([self.buf[0], self.buf[1], self.buf[2], self.buf[3]]) as usize;
        if len > max {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "trame trop grosse"));
        }
        if self.buf.len() < 4 + len {
            return Ok(None);
        }
        let frame = self.buf[4..4 + len].to_vec();
        self.buf.drain(..4 + len);
        Ok(Some(frame))
    }
}

/// Garde `MAX_GAMES` jeux au plus : les derniers joués, puis les favoris, puis par titre.
pub fn keep_first_games(items: &mut Vec<GameItem>) {
    if items.len() <= MAX_GAMES {
        return;
    }
    items.sort_by(|a, b| b.last_played.cmp(&a.last_played).then(b.favorite.cmp(&a.favorite)).then(a.title.cmp(&b.title)));
    items.truncate(MAX_GAMES);
}

// ——— Messages ———

/// Jeu de l'hôte tel que montré à l'invité.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameItem {
    pub id: i64,
    pub title: String,
    pub platform: String,
    pub favorite: bool,
    pub last_played: Option<String>,
    pub has_cover: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Msg {
    /// Poignée de main (en clair) : clé, nom, nonce ; l'hôte y ajoute sa signature du nonce de l'invité.
    Hello { v: u32, key: String, name: String, nonce: String, sig: Option<String> },
    /// Invité → hôte : signature du nonce de l'hôte (preuve de possession de la clé).
    Auth { sig: String },
    /// Hôte → invité, premier message signé : l'invité est-il déjà autorisé ?
    Welcome { paired: bool, mac: Option<String> },
    PairCommit { commit: String },
    PairNonce { nonce: String },
    PairReveal { nonce: String },
    /// L'invité a comparé le code affiché des deux côtés.
    PairConfirm { same: bool },
    /// Appairage sans code : les deux appareils sont déclarés sur le même compte iNetbox.
    PairAccount,
    PairResult { ok: bool, reason: Option<String> },
    Games,
    GameList { items: Vec<GameItem> },
    Cover { id: i64 },
    CoverData { id: i64, mime: Option<String>, data: Option<String> },
    /// Lancer un jeu (ou le bureau seul) et ouvrir le flux à la taille de l'appareil.
    Play { game: Option<i64>, width: Option<u32>, height: Option<u32>, fps: Option<u32> },
    /// Remote Play en réseau local (`remote_play::lan`) : demande à rejoindre la partie ouverte de
    /// l'hôte, avec l'engagement du code (comme `PairCommit`) ; le reste suit l'appairage.
    Join { watch: bool, commit: String },
    Offer { sdp: String },
    Answer { sdp: String },
    Candidate { line: String },
    Started,
    Stop,
    Ended { reason: Option<String> },
    Error { message: String },
    Ping,
    Pong,
}

impl Msg {
    pub fn encode(&self) -> Vec<u8> {
        serde_json::to_vec(self).unwrap_or_default()
    }

    pub fn decode(bytes: &[u8]) -> Option<Msg> {
        serde_json::from_slice(bytes).ok()
    }
}

// ——— Poignée de main et canal signé ———

const HELLO_CTX: &str = "ibox-mypc-hello/1";
const AUTH_CTX: &str = "ibox-mypc-auth/1";
const SESSION_CTX: &str = "ibox-mypc-session/1";
const MSG_CTX: &str = "ibox-mypc-msg/1";
const PAIR_CTX: &str = "ibox-mypc-pair/1";

/// Données signées par l'hôte : le nonce de l'invité et la clé de l'invité.
pub fn hello_data(guest_nonce: &str, guest_key: &str) -> Vec<u8> {
    format!("{HELLO_CTX}\n{guest_nonce}\n{guest_key}").into_bytes()
}

/// Données signées par l'invité : le nonce de l'hôte et la clé de l'hôte.
pub fn auth_data(host_nonce: &str, host_key: &str) -> Vec<u8> {
    format!("{AUTH_CTX}\n{host_nonce}\n{host_key}").into_bytes()
}

pub fn valid_nonce(n: &str) -> bool {
    n.len() == 32 && unhex(n).is_some()
}

pub fn random_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    let _ = getrandom::fill(&mut b);
    hex(&b)
}

pub fn session_id(guest_key: &str, host_key: &str, guest_nonce: &str, host_nonce: &str) -> [u8; 32] {
    Sha256::digest(format!("{SESSION_CTX}\n{guest_key}\n{host_key}\n{guest_nonce}\n{host_nonce}")).into()
}

/// Sens d'un message : l'hôte ne peut pas rejouer un message de l'invité vers l'invité.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Host,
    Guest,
}

impl Side {
    fn byte(self) -> u8 {
        match self {
            Side::Host => 1,
            Side::Guest => 2,
        }
    }
    fn other(self) -> Side {
        match self {
            Side::Host => Side::Guest,
            Side::Guest => Side::Host,
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Signed {
    seq: u64,
    body: String,
    sig: String,
}

/// Canal établi : chaque message est signé par son émetteur et numéroté.
pub struct Channel {
    session: [u8; 32],
    me: Side,
    peer: VerifyingKey,
    next_out: u64,
    next_in: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ChannelError {
    Malformed,
    BadSignature,
    Replay,
}

impl Channel {
    pub fn new(session: [u8; 32], me: Side, peer: VerifyingKey) -> Self {
        Channel { session, me, peer, next_out: 1, next_in: 1 }
    }

    fn data(&self, from: Side, seq: u64, body: &str) -> Vec<u8> {
        let mut d = MSG_CTX.as_bytes().to_vec();
        d.extend_from_slice(&self.session);
        d.push(from.byte());
        d.extend_from_slice(&seq.to_be_bytes());
        d.extend_from_slice(body.as_bytes());
        d
    }

    pub fn seal(&mut self, key: &DeviceKey, msg: &Msg) -> Vec<u8> {
        let body = String::from_utf8(msg.encode()).unwrap_or_default();
        let seq = self.next_out;
        self.next_out += 1;
        let sig = key.sign(&self.data(self.me, seq, &body));
        serde_json::to_vec(&Signed { seq, body, sig }).unwrap_or_default()
    }

    pub fn open(&mut self, bytes: &[u8]) -> Result<Msg, ChannelError> {
        let s: Signed = serde_json::from_slice(bytes).map_err(|_| ChannelError::Malformed)?;
        if s.seq != self.next_in {
            return Err(ChannelError::Replay);
        }
        identity::verify(&self.peer, &self.data(self.me.other(), s.seq, &s.body), &s.sig).map_err(|_| ChannelError::BadSignature)?;
        self.next_in += 1;
        Msg::decode(s.body.as_bytes()).ok_or(ChannelError::Malformed)
    }
}

// ——— Appairage ———

/// Engagement de l'invité sur son nonce secret (révélé après celui de l'hôte).
pub fn pair_commit(guest_secret: &str) -> String {
    hex(&Sha256::digest(format!("{PAIR_CTX}\ncommit\n{guest_secret}")))
}

/// Code à 6 chiffres affiché des deux côtés, dérivé des deux clés et des deux nonces.
pub fn pair_code(host_key: &str, guest_key: &str, guest_secret: &str, host_nonce: &str) -> String {
    let h = Sha256::digest(format!("{PAIR_CTX}\ncode\n{host_key}\n{guest_key}\n{guest_secret}\n{host_nonce}"));
    let n = u32::from_be_bytes([h[0], h[1], h[2], h[3]]) % 1_000_000;
    let s = format!("{n:06}");
    format!("{} {}", &s[..3], &s[3..])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(seed: u8) -> DeviceKey {
        DeviceKey::from_seed(&[seed; 32])
    }

    #[test]
    fn question_de_decouverte() {
        let n = [1, 2, 3, 4, 5, 6, 7, 8];
        assert_eq!(parse_probe(&probe(&n)), Some(n));
        assert_eq!(parse_probe(b"IBOXPC1?1234567"), None);
        assert_eq!(parse_probe(b"IBOXPC2?12345678"), None);
    }

    #[test]
    fn reponse_de_decouverte_verifiee() {
        let n = [9u8; 8];
        let k = key(3);
        let a = Announce { t: ANNOUNCE_TAG.into(), v: VERSION, name: "Bureau\u{7}".into(), key: k.public_b64(), port: SIGNAL_PORT, mac: Some("aa:bb:cc:dd:ee:01".into()), nonce: hex(&n) };
        let got = parse_announce(&announce_bytes(&a), &n).unwrap();
        assert_eq!(got.name, "Bureau");
        // autre nonce, clé invalide, adresse matérielle invalide : ignorés
        assert!(parse_announce(&announce_bytes(&a), &[0; 8]).is_none());
        assert!(parse_announce(&announce_bytes(&Announce { key: "abc".into(), ..a.clone() }), &n).is_none());
        assert!(parse_announce(&announce_bytes(&Announce { mac: Some("zz".into()), ..a.clone() }), &n).is_none());
        assert!(parse_announce(&announce_bytes(&Announce { port: 0, ..a }), &n).is_none());
    }

    #[test]
    fn paquet_magique() {
        let mac = parse_mac("AA-bb-cc-dd-ee-ff").unwrap();
        let p = magic_packet(&mac);
        assert_eq!(p.len(), 102);
        assert_eq!(&p[..6], &[0xFF; 6]);
        assert_eq!(&p[96..], &mac);
        assert_eq!(format_mac(&mac), "aa:bb:cc:dd:ee:ff");
        assert!(parse_mac("00:00:00:00:00:00").is_none());
        assert!(parse_mac("aa:bb:cc").is_none());
    }

    #[test]
    fn trames_decoupees_et_bornees() {
        let mut wire = Vec::new();
        write_frame(&mut wire, b"bonjour").unwrap();
        write_frame(&mut wire, b"").unwrap();
        // lecture octet par octet : rien n'est perdu
        struct Drip(Vec<u8>, usize);
        impl Read for Drip {
            fn read(&mut self, b: &mut [u8]) -> io::Result<usize> {
                if self.1 >= self.0.len() {
                    return Err(io::Error::new(io::ErrorKind::TimedOut, "délai"));
                }
                b[0] = self.0[self.1];
                self.1 += 1;
                Ok(1)
            }
        }
        let mut r = Drip(wire, 0);
        let mut f = FrameReader::default();
        assert_eq!(f.poll(&mut r, 64).unwrap(), Some(b"bonjour".to_vec()));
        assert_eq!(f.poll(&mut r, 64).unwrap(), Some(Vec::new()));
        assert_eq!(f.poll(&mut r, 64).unwrap(), None);
        let mut big = Vec::new();
        write_frame(&mut big, &[0u8; 100]).unwrap();
        assert!(FrameReader::default().poll(&mut &big[..], 64).is_err());
    }

    #[test]
    fn canal_signe_numerote() {
        let (h, g) = (key(1), key(2));
        let sid = session_id(&g.public_b64(), &h.public_b64(), &random_hex(16), &random_hex(16));
        let mut host = Channel::new(sid, Side::Host, g.verifying_key());
        let mut guest = Channel::new(sid, Side::Guest, h.verifying_key());
        let a = guest.seal(&g, &Msg::Games);
        let b = guest.seal(&g, &Msg::Play { game: Some(4), width: Some(1280), height: Some(800), fps: None });
        assert_eq!(host.open(&a), Ok(Msg::Games));
        // rejeu, puis message dans le bon ordre
        assert_eq!(host.open(&a), Err(ChannelError::Replay));
        assert_eq!(host.open(&b), Ok(Msg::Play { game: Some(4), width: Some(1280), height: Some(800), fps: None }));
        // signé par une autre clé
        let mut intrus = Channel::new(sid, Side::Guest, h.verifying_key());
        let c = intrus.seal(&key(7), &Msg::Stop);
        let mut host2 = Channel::new(sid, Side::Host, g.verifying_key());
        assert_eq!(host2.open(&c), Err(ChannelError::BadSignature));
        // renvoyé à son émetteur (mauvais sens) ou dans une autre session
        let mut miroir = Channel::new(sid, Side::Guest, g.verifying_key());
        let mut g3 = Channel::new(sid, Side::Guest, h.verifying_key());
        assert_eq!(miroir.open(&g3.seal(&g, &Msg::Ping)), Err(ChannelError::BadSignature));
        let mut ailleurs = Channel::new([0; 32], Side::Host, g.verifying_key());
        assert_eq!(ailleurs.open(&a), Err(ChannelError::BadSignature));
        // contenu modifié en route
        let mut g2 = Channel::new(sid, Side::Guest, h.verifying_key());
        let mut t: serde_json::Value = serde_json::from_slice(&g2.seal(&g, &Msg::Games)).unwrap();
        t["body"] = serde_json::json!("{\"t\":\"stop\"}");
        let mut host3 = Channel::new(sid, Side::Host, g.verifying_key());
        assert_eq!(host3.open(&serde_json::to_vec(&t).unwrap()), Err(ChannelError::BadSignature));
    }

    #[test]
    fn code_d_appairage() {
        let (h, g) = (key(1).public_b64(), key(2).public_b64());
        let (s, n) = (random_hex(16), random_hex(16));
        let code = pair_code(&h, &g, &s, &n);
        assert_eq!(code.len(), 7);
        assert_eq!(code, pair_code(&h, &g, &s, &n));
        assert_ne!(code, pair_code(&h, &key(9).public_b64(), &s, &n));
        assert_eq!(pair_commit(&s), pair_commit(&s));
        assert_ne!(pair_commit(&s), pair_commit(&n));
        assert!(valid_nonce(&s));
        assert!(!valid_nonce("zz"));
    }

    #[test]
    fn grande_bibliotheque_tient_dans_une_trame() {
        let mut items: Vec<GameItem> = (0..20_000)
            .map(|i| GameItem { id: i, title: "x".repeat(MAX_TITLE), platform: "psx".into(), favorite: i == 19_999, last_played: (i == 7).then(|| "2026-12-01".into()), has_cover: true })
            .collect();
        keep_first_games(&mut items);
        assert_eq!(items.len(), MAX_GAMES);
        assert_eq!(items[0].id, 7);
        assert_eq!(items[1].id, 19_999);
        let (h, g) = (key(1), key(2));
        let mut ch = Channel::new([0; 32], Side::Host, g.verifying_key());
        assert!(ch.seal(&h, &Msg::GameList { items }).len() < MAX_FRAME);
    }

    #[test]
    fn messages_json() {
        let m = Msg::Hello { v: 1, key: "k".into(), name: "n".into(), nonce: "x".into(), sig: None };
        assert_eq!(Msg::decode(&m.encode()), Some(m));
        assert!(String::from_utf8(Msg::PairConfirm { same: true }.encode()).unwrap().contains("\"t\":\"pairConfirm\""));
        assert_eq!(Msg::decode(b"{\"t\":\"inconnu\"}"), None);
    }
}
