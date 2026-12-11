//! Offre et réponse de la connexion directe en UDP (`docs/ONLINE-MULTIPLAYER.md` §18.4), signées
//! par la clé d'appareil de l'expéditeur comme le ticket (§6). iNetbox les transporte sans pouvoir
//! les lire utilement ni les changer : un serveur compromis ne peut glisser ni sa propre empreinte
//! DTLS ni ses adresses. Vérification avant l'épinglage, clé changée = refus (`KEY_CHANGED`).

use serde::{Deserialize, Serialize};

use crate::remote_play::online::api::Device;
use crate::remote_play::signaling::identity::{self, DeviceKey};
use crate::remote_play::signaling::pinning::Pins;
use crate::remote_play::signaling::SignalError;

use super::ice::SDP_MAX;
use super::types::{Code, Problem, SignedTicket};

/// Préfixe signé avec le corps : une signature d'offre ne vaut ni pour un ticket ni pour le Remote Play.
pub const CONTEXT: &str = "ibox-netplay-signal/1";
pub const VERSION: u8 = 1;
/// Une offre ou une réponse plus ancienne est refusée (rejeu).
const MAX_AGE_MS: u64 = 2 * 60 * 1000;
const CLOCK_SKEW_MS: u64 = 5 * 60 * 1000;
/// Enveloppe la plus longue (iNetbox : 8 Kio).
pub const DATA_MAX: usize = 8 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SignalKind {
    Offer,
    Answer,
    Bye,
}

impl SignalKind {
    pub fn as_str(self) -> &'static str {
        match self {
            SignalKind::Offer => "offer",
            SignalKind::Answer => "answer",
            SignalKind::Bye => "bye",
        }
    }
}

/// Corps signé.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Signal {
    pub v: u8,
    pub lobby_id: String,
    pub from: String,
    pub to: String,
    pub kind: SignalKind,
    /// Tentative de l'invité (aléa base64url) : la réponse doit porter la même.
    pub attempt: String,
    #[serde(default)]
    pub sdp: String,
    pub issued_at: u64,
}

fn signed_bytes(body: &str) -> Vec<u8> {
    format!("{CONTEXT}\n{body}").into_bytes()
}

/// Enveloppe à confier à iNetbox (`data`).
pub fn seal(signal: &Signal, device_id: &str, key: &DeviceKey) -> String {
    let body = serde_json::to_string(signal).unwrap_or_default();
    let signature = key.sign(&signed_bytes(&body));
    serde_json::to_string(&SignedTicket { device_id: device_id.to_string(), body, signature }).unwrap_or_default()
}

/// Ce que le destinataire attend.
pub struct Expect<'a> {
    pub lobby_id: &'a str,
    pub from: &'a str,
    pub to: &'a str,
    pub kind: SignalKind,
    /// Réponse : la tentative de l'offre.
    pub attempt: Option<&'a str>,
}

fn invalid() -> Problem {
    Problem::new(Code::TicketInvalid)
}

/// Vérifie une enveloppe reçue contre les appareils déclarés par l'expéditeur et les épinglages.
pub fn open(data: &str, expect: &Expect, devices: &[Device], pins: &mut Pins, now_ms: u64) -> Result<Signal, Problem> {
    if data.len() > DATA_MAX {
        return Err(invalid());
    }
    let signed: SignedTicket = serde_json::from_str(data).map_err(|_| invalid())?;
    let device = devices.iter().find(|d| d.id == signed.device_id && d.revoked_at.is_none()).ok_or_else(invalid)?;
    let key = identity::parse_public(&device.public_key).map_err(|_| invalid())?;
    identity::verify(&key, &signed_bytes(&signed.body), &signed.signature).map_err(|_| invalid())?;
    let signal: Signal = serde_json::from_str(&signed.body).map_err(|_| invalid())?;
    let coherent = signal.v == VERSION
        && signal.lobby_id == expect.lobby_id
        && signal.from == expect.from
        && signal.to == expect.to
        && signal.kind == expect.kind
        && expect.attempt.is_none_or(|a| a == signal.attempt)
        && !signal.attempt.is_empty()
        && signal.attempt.len() <= 64
        && signal.sdp.len() <= SDP_MAX
        && signal.issued_at + MAX_AGE_MS > now_ms
        && signal.issued_at <= now_ms + CLOCK_SKEW_MS;
    if !coherent {
        return Err(invalid());
    }
    match pins.check(expect.from, &signed.device_id, &device.public_key, now_ms) {
        Ok(_) => Ok(signal),
        Err(SignalError::KeyChanged) => Err(Problem::new(Code::KeyChanged)),
        Err(_) => Err(invalid()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOBBY: &str = "5b0f3c1e-8a6d-4c2b-9f1e-2d3c4b5a6f70";
    const HOST: &str = "0d9e8f7a-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
    const GUEST: &str = "1e2d3c4b-5a69-4788-9a0b-c1d2e3f4a5b6";
    const DEVICE: &str = "7c6b5a49-3827-4615-a4b3-c2d1e0f9a8b7";
    const NOW: u64 = 1_765_150_000_000;

    fn offer() -> Signal {
        Signal { v: 1, lobby_id: LOBBY.into(), from: GUEST.into(), to: HOST.into(), kind: SignalKind::Offer, attempt: "abc".into(), sdp: "v=0".into(), issued_at: NOW }
    }

    fn expect(kind: SignalKind) -> Expect<'static> {
        Expect { lobby_id: LOBBY, from: GUEST, to: HOST, kind, attempt: None }
    }

    #[test]
    fn offre_signee_puis_ouverte() {
        let key = DeviceKey::from_seed(&[3; 32]);
        let devices = vec![Device { id: DEVICE.into(), public_key: key.public_b64(), revoked_at: None }];
        let data = seal(&offer(), DEVICE, &key);
        let mut pins = Pins::in_memory();
        assert_eq!(open(&data, &expect(SignalKind::Offer), &devices, &mut pins, NOW).unwrap(), offer());
        // autre destinataire, autre sorte, autre tentative, trop ancienne : refusées
        let wrong_to = Expect { to: GUEST, ..expect(SignalKind::Offer) };
        assert!(open(&data, &wrong_to, &devices, &mut pins, NOW).is_err());
        assert!(open(&data, &expect(SignalKind::Answer), &devices, &mut pins, NOW).is_err());
        let wrong_attempt = Expect { attempt: Some("xyz"), ..expect(SignalKind::Offer) };
        assert!(open(&data, &wrong_attempt, &devices, &mut pins, NOW).is_err());
        assert!(open(&data, &expect(SignalKind::Offer), &devices, &mut pins, NOW + MAX_AGE_MS).is_err());
    }

    #[test]
    fn falsification_et_cle_changee() {
        let key = DeviceKey::from_seed(&[3; 32]);
        let devices = vec![Device { id: DEVICE.into(), public_key: key.public_b64(), revoked_at: None }];
        let mut pins = Pins::in_memory();
        // corps modifié par le serveur : signature invalide
        let data = seal(&offer(), DEVICE, &key);
        let mut signed: SignedTicket = serde_json::from_str(&data).unwrap();
        signed.body = signed.body.replace("v=0", "v=1");
        let forged = serde_json::to_string(&signed).unwrap();
        assert_eq!(open(&forged, &expect(SignalKind::Offer), &devices, &mut pins, NOW).unwrap_err().code, Code::TicketInvalid);
        // signée par une autre clé que celle déclarée
        let other = DeviceKey::from_seed(&[4; 32]);
        assert!(open(&seal(&offer(), DEVICE, &other), &expect(SignalKind::Offer), &devices, &mut pins, NOW).is_err());
        // appareil révoqué
        let revoked = vec![Device { id: DEVICE.into(), public_key: key.public_b64(), revoked_at: Some(1) }];
        assert!(open(&data, &expect(SignalKind::Offer), &revoked, &mut pins, NOW).is_err());
        // épinglé, puis l'appareil présente une autre clé : KEY_CHANGED
        assert!(open(&data, &expect(SignalKind::Offer), &devices, &mut pins, NOW).is_ok());
        let devices2 = vec![Device { id: DEVICE.into(), public_key: other.public_b64(), revoked_at: None }];
        let data2 = seal(&offer(), DEVICE, &other);
        assert_eq!(open(&data2, &expect(SignalKind::Offer), &devices2, &mut pins, NOW).unwrap_err().code, Code::KeyChanged);
    }
}
