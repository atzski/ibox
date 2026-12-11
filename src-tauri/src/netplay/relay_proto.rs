//! Paquets iRelay v1 (`docs/online-multiplayer/RELAIS.md` §5), côté client : codage des paquets
//! envoyés au relais, lecture de ses réponses. Aucun réseau ici. Vecteurs partagés avec le serveur :
//! `services/inetbox/test/fixtures/relay-vectors.json`.

pub const MAGIC: u8 = 0x49;
pub const VERSION: u8 = 1;
pub const HEAD: usize = 3;
pub const SESSION: usize = 8;
/// Données d'un paquet DATA au plus : sous la MTU en UDP, plus en WebSocket.
pub const MAX_DATA_UDP: usize = 1400;
pub const MAX_DATA_WS: usize = 4096;
/// Destinataire « tous les autres membres ».
pub const BROADCAST: u8 = 255;
/// Numéro de l'hôte.
pub const HOST: u8 = 0;

pub type Session = [u8; SESSION];
/// Présents : un bit par numéro (0 à 255).
pub type Present = [u8; 32];

mod t {
    pub const HELLO: u8 = 0x01;
    pub const PING: u8 = 0x02;
    pub const REFRESH: u8 = 0x03;
    pub const BYE: u8 = 0x04;
    pub const DATA: u8 = 0x10;
    pub const WELCOME: u8 = 0x81;
    pub const PONG: u8 = 0x82;
    pub const REFRESHED: u8 = 0x83;
    pub const JOIN: u8 = 0x84;
    pub const LEAVE: u8 = 0x85;
    pub const DATA_IN: u8 = 0x90;
    pub const ERROR: u8 = 0xff;
}

/// Erreurs annoncées par le relais.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RelayCode {
    BadTicket,
    Expired,
    Full,
    WrongRelay,
    RateLimited,
    UnknownSession,
    Replaced,
    Busy,
    Other(u8),
}

impl RelayCode {
    fn from(code: u8) -> RelayCode {
        match code {
            1 => RelayCode::BadTicket,
            2 => RelayCode::Expired,
            3 => RelayCode::Full,
            4 => RelayCode::WrongRelay,
            5 => RelayCode::RateLimited,
            6 => RelayCode::UnknownSession,
            7 => RelayCode::Replaced,
            8 => RelayCode::Busy,
            n => RelayCode::Other(n),
        }
    }
}

/// Paquet reçu du relais.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Incoming<'a> {
    Welcome { session: Session, peer: u8, max: u8, expires_in: u32, present: Present },
    Pong { nonce: u32, present: Present },
    Refreshed { expires_in: u32 },
    Join(u8),
    Leave(u8),
    Data { from: u8, data: &'a [u8] },
    Error(RelayCode),
}

fn head(kind: u8, cap: usize) -> Vec<u8> {
    let mut v = Vec::with_capacity(HEAD + cap);
    v.extend_from_slice(&[MAGIC, VERSION, kind]);
    v
}

pub fn hello(ticket: &str) -> Vec<u8> {
    let mut v = head(t::HELLO, ticket.len());
    v.extend_from_slice(ticket.as_bytes());
    v
}

pub fn ping(session: &Session, nonce: u32) -> Vec<u8> {
    let mut v = head(t::PING, SESSION + 4);
    v.extend_from_slice(session);
    v.extend_from_slice(&nonce.to_be_bytes());
    v
}

pub fn refresh(session: &Session, ticket: &str) -> Vec<u8> {
    let mut v = head(t::REFRESH, SESSION + ticket.len());
    v.extend_from_slice(session);
    v.extend_from_slice(ticket.as_bytes());
    v
}

pub fn bye(session: &Session) -> Vec<u8> {
    let mut v = head(t::BYE, SESSION);
    v.extend_from_slice(session);
    v
}

pub fn data(session: &Session, dest: u8, payload: &[u8]) -> Vec<u8> {
    let mut v = head(t::DATA, SESSION + 1 + payload.len());
    v.extend_from_slice(session);
    v.push(dest);
    v.extend_from_slice(payload);
    v
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    u32::from_be_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn bits(b: &[u8]) -> Present {
    let mut p = [0u8; 32];
    p.copy_from_slice(&b[..32]);
    p
}

/// Lit un paquet du relais ; `None` pour tout ce qui n'en est pas un (jeté).
pub fn decode(b: &[u8]) -> Option<Incoming<'_>> {
    if b.len() < HEAD || b[0] != MAGIC || b[1] != VERSION {
        return None;
    }
    let body = &b[HEAD..];
    match b[2] {
        t::WELCOME if body.len() == SESSION + 2 + 4 + 32 => {
            let mut session = [0u8; SESSION];
            session.copy_from_slice(&body[..SESSION]);
            Some(Incoming::Welcome {
                session,
                peer: body[SESSION],
                max: body[SESSION + 1],
                expires_in: u32_at(body, SESSION + 2),
                present: bits(&body[SESSION + 6..]),
            })
        }
        t::PONG if body.len() == 4 + 32 => Some(Incoming::Pong { nonce: u32_at(body, 0), present: bits(&body[4..]) }),
        t::REFRESHED if body.len() == 4 => Some(Incoming::Refreshed { expires_in: u32_at(body, 0) }),
        t::JOIN if body.len() == 1 => Some(Incoming::Join(body[0])),
        t::LEAVE if body.len() == 1 => Some(Incoming::Leave(body[0])),
        t::DATA_IN if !body.is_empty() => Some(Incoming::Data { from: body[0], data: &body[1..] }),
        t::ERROR if body.len() == 1 => Some(Incoming::Error(RelayCode::from(body[0]))),
        _ => None,
    }
}

pub fn has(present: &Present, peer: u8) -> bool {
    present[(peer >> 3) as usize] & (1 << (peer & 7)) != 0
}

pub fn set(present: &mut Present, peer: u8, on: bool) {
    let (i, bit) = ((peer >> 3) as usize, 1u8 << (peer & 7));
    if on {
        present[i] |= bit;
    } else {
        present[i] &= !bit;
    }
}

/// Numéros présents, dans l'ordre.
pub fn members(present: &Present) -> Vec<u8> {
    (0..=255u8).filter(|&n| has(present, n)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    const VECTORS: &str = include_str!("../../../services/inetbox/test/fixtures/relay-vectors.json");

    fn hex(s: &str) -> Vec<u8> {
        (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
    }

    fn session(v: &Value) -> Session {
        let mut s = [0u8; SESSION];
        s.copy_from_slice(&hex(v["session"].as_str().unwrap()));
        s
    }

    #[test]
    fn vecteurs_du_serveur() {
        let vectors: Vec<Value> = serde_json::from_str(VECTORS).unwrap();
        assert_eq!(vectors.len(), 12);
        for v in &vectors {
            let want = hex(v["hex"].as_str().unwrap());
            let n = |k: &str| v[k].as_u64().unwrap();
            let list = |k: &str| v[k].as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as u8).collect::<Vec<u8>>();
            match v["name"].as_str().unwrap() {
                "hello" => assert_eq!(hello(v["ticket"].as_str().unwrap()), want),
                "ping" => assert_eq!(ping(&session(v), n("nonce") as u32), want),
                "refresh" => assert_eq!(refresh(&session(v), v["ticket"].as_str().unwrap()), want),
                "bye" => assert_eq!(bye(&session(v)), want),
                "data" => assert_eq!(data(&session(v), n("dest") as u8, &hex(v["data"].as_str().unwrap())), want),
                "welcome" => match decode(&want) {
                    Some(Incoming::Welcome { session: s, peer, max, expires_in, present }) => {
                        assert_eq!(s, session(v));
                        assert_eq!((peer, max, expires_in), (n("peer") as u8, n("max") as u8, n("expiresIn") as u32));
                        assert_eq!(members(&present), list("present"));
                    }
                    other => panic!("welcome : {other:?}"),
                },
                "pong" => match decode(&want) {
                    Some(Incoming::Pong { nonce, present }) => {
                        assert_eq!(nonce, n("nonce") as u32);
                        assert_eq!(members(&present), list("present"));
                    }
                    other => panic!("pong : {other:?}"),
                },
                "refreshed" => assert_eq!(decode(&want), Some(Incoming::Refreshed { expires_in: n("expiresIn") as u32 })),
                "join" => assert_eq!(decode(&want), Some(Incoming::Join(n("peer") as u8))),
                "leave" => assert_eq!(decode(&want), Some(Incoming::Leave(n("peer") as u8))),
                "dataIn" => assert_eq!(decode(&want), Some(Incoming::Data { from: n("from") as u8, data: &hex(v["data"].as_str().unwrap()) })),
                "error" => assert_eq!(decode(&want), Some(Incoming::Error(RelayCode::RateLimited))),
                other => panic!("vecteur inconnu {other}"),
            }
        }
    }

    #[test]
    fn paquets_faux_jetes() {
        assert_eq!(decode(&[MAGIC, 2, t::JOIN, 1]), None);
        assert_eq!(decode(&[MAGIC, VERSION]), None);
        assert_eq!(decode(&[MAGIC, VERSION, t::JOIN]), None);
        assert_eq!(decode(&[MAGIC, VERSION, t::DATA_IN]), None);
        assert_eq!(decode(&[MAGIC, VERSION, t::WELCOME, 0, 0]), None);
        assert_eq!(decode(&[MAGIC, VERSION, 0x42, 1]), None);
        assert_eq!(decode(&[MAGIC, VERSION, t::ERROR, 42]), Some(Incoming::Error(RelayCode::Other(42))));
    }

    #[test]
    fn presents() {
        let mut p = [0u8; 32];
        set(&mut p, 0, true);
        set(&mut p, 9, true);
        set(&mut p, 255, true);
        assert_eq!(members(&p), vec![0, 9, 255]);
        set(&mut p, 9, false);
        assert!(!has(&p, 9) && has(&p, 255));
    }
}
