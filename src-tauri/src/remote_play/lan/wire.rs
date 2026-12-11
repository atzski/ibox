//! Remote Play en réseau local : découverte des parties ouvertes, sans E/S
//! (docs/REMOTE-PLAY.md §18).
//!
//! Même principe que « Depuis mon PC » (`mypc::wire`), sur d'autres ports et avec une autre
//! signature : question UDP en diffusion (`IBOXRP1?` + 8 octets), réponse JSON [`Announce`]. Ensuite
//! la connexion TCP reprend les trames, la poignée de main et le canal signé de `mypc::wire`.

use serde::{Deserialize, Serialize};

use crate::remote_play::mypc::wire::{clean_name, hex, MAX_TITLE};
use crate::remote_play::signaling::identity;

/// Port UDP de la découverte des parties ouvertes au réseau local.
pub const DISCOVERY_PORT: u16 = 47632;
/// Port TCP de l'hôte (repli sur un port libre, annoncé par la découverte).
pub const SIGNAL_PORT: u16 = 47633;
pub const VERSION: u32 = 1;
const PROBE_MAGIC: &[u8; 8] = b"IBOXRP1?";
pub const ANNOUNCE_TAG: &str = "ibox-rp";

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

/// Réponse d'un PC dont la partie est ouverte au réseau local. Ni compte, ni adresse matérielle :
/// le nom du PC, le jeu partagé et de quoi le joindre.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Announce {
    pub t: String,
    pub v: u32,
    pub name: String,
    /// Clé publique d'appareil (base64url).
    pub key: String,
    pub port: u16,
    /// Jeu en cours sur le PC (titre), s'il y en a un.
    pub game: Option<String>,
    /// `play` : on peut jouer (manette) ; `watch` : regarder seulement.
    pub mode: String,
    /// Places encore libres dans la partie.
    pub seats: u32,
    /// Nonce de la question, en hexadécimal.
    pub nonce: String,
}

pub fn announce_bytes(a: &Announce) -> Vec<u8> {
    serde_json::to_vec(a).unwrap_or_default()
}

/// Réponse valide à notre question (nonce identique, clé valide, textes bornés).
pub fn parse_announce(buf: &[u8], nonce: &[u8; 8]) -> Option<Announce> {
    if buf.len() > 2048 {
        return None;
    }
    let a: Announce = serde_json::from_slice(buf).ok()?;
    if a.t != ANNOUNCE_TAG || a.v != VERSION || a.nonce != hex(nonce) || a.port == 0 || !matches!(a.mode.as_str(), "play" | "watch") {
        return None;
    }
    identity::parse_public(&a.key).ok()?;
    let game = a.game.as_deref().map(clean_title).filter(|g| !g.is_empty());
    Some(Announce { name: clean_name(&a.name), game, seats: a.seats.min(5), ..a })
}

/// Titre affiché : sans caractère de contrôle, borné.
pub fn clean_title(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(MAX_TITLE).collect::<String>().trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote_play::signaling::identity::DeviceKey;

    fn announce(nonce: &[u8; 8]) -> Announce {
        Announce {
            t: ANNOUNCE_TAG.into(),
            v: VERSION,
            name: "Salon\u{7}".into(),
            key: DeviceKey::from_seed(&[3; 32]).public_b64(),
            port: SIGNAL_PORT,
            game: Some("  Mario Kart\n".into()),
            mode: "play".into(),
            seats: 9,
            nonce: hex(nonce),
        }
    }

    #[test]
    fn question_distincte_de_depuis_mon_pc() {
        let n = [9, 8, 7, 6, 5, 4, 3, 2];
        assert_eq!(parse_probe(&probe(&n)), Some(n));
        // une question « Depuis mon PC » n'ouvre pas la découverte de Remote Play, et inversement
        assert_eq!(parse_probe(&crate::remote_play::mypc::wire::probe(&n)), None);
        assert_eq!(crate::remote_play::mypc::wire::parse_probe(&probe(&n)), None);
        assert_ne!(DISCOVERY_PORT, crate::remote_play::mypc::wire::DISCOVERY_PORT);
        assert_ne!(SIGNAL_PORT, crate::remote_play::mypc::wire::SIGNAL_PORT);
    }

    #[test]
    fn reponse_bornee_et_nettoyee() {
        let n = [1; 8];
        let got = parse_announce(&announce_bytes(&announce(&n)), &n).expect("réponse valide");
        assert_eq!(got.name, "Salon");
        assert_eq!(got.game.as_deref(), Some("Mario Kart"));
        assert_eq!(got.seats, 5);
    }

    #[test]
    fn reponses_refusees() {
        let n = [1; 8];
        // autre nonce : réponse à la question de quelqu'un d'autre
        assert!(parse_announce(&announce_bytes(&announce(&n)), &[2; 8]).is_none());
        let mut a = announce(&n);
        a.mode = "control".into();
        assert!(parse_announce(&announce_bytes(&a), &n).is_none());
        let mut a = announce(&n);
        a.key = "pas une clé".into();
        assert!(parse_announce(&announce_bytes(&a), &n).is_none());
        let mut a = announce(&n);
        a.t = "ibox-pc".into();
        assert!(parse_announce(&announce_bytes(&a), &n).is_none());
        assert!(parse_announce(&[b'x'; 3000], &n).is_none());
    }
}
