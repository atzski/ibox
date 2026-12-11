//! Ticket de session signé par la clé d'appareil de l'hôte (`docs/ONLINE-MULTIPLAYER.md` §6).
//!
//! Même identité et mêmes épinglages que Remote Play : la signature est vérifiée **avant**
//! l'épinglage (premier contact), une clé changée bloque (`KEY_CHANGED`). Un serveur iNetbox
//! compromis ne peut donc pas envoyer un invité vers un faux hôte.

use crate::remote_play::online::api::Device;
use crate::remote_play::signaling::identity::{self, DeviceKey};
use crate::remote_play::signaling::pinning::{Pins, Trust};
use crate::remote_play::signaling::SignalError;

use super::types::{Code, LobbyState, Problem, SignedTicket, Ticket, FORMAT_VERSION, TICKET_KIND, TICKET_MAX_BYTES};

/// Préfixe signé avec le corps : une signature de ticket ne vaut pour rien d'autre.
pub const CONTEXT: &str = "ibox-netplay-ticket/1";
/// Tolérance d'horloge entre l'hôte et l'invité.
const CLOCK_SKEW_MS: u64 = 5 * 60 * 1000;

fn signed_bytes(body: &str) -> Vec<u8> {
    format!("{CONTEXT}\n{body}").into_bytes()
}

/// Hôte : corps JSON exact et signature.
pub fn seal(ticket: &Ticket, device_id: &str, key: &DeviceKey) -> SignedTicket {
    let body = serde_json::to_string(ticket).unwrap_or_default();
    let signature = key.sign(&signed_bytes(&body));
    SignedTicket { device_id: device_id.to_string(), body, signature }
}

fn invalid() -> Problem {
    Problem::new(Code::TicketInvalid)
}

/// Invité : vérifie le ticket du salon `lobby` contre les appareils déclarés par l'hôte
/// (`devices`, relevés sur iNetbox) et les épinglages locaux.
pub fn open(signed: &SignedTicket, lobby: &LobbyState, devices: &[Device], pins: &mut Pins, now_ms: u64) -> Result<(Ticket, Trust), Problem> {
    if signed.body.len() > TICKET_MAX_BYTES {
        return Err(invalid());
    }
    let device = devices.iter().find(|d| d.id == signed.device_id && d.revoked_at.is_none()).ok_or_else(invalid)?;
    let key = identity::parse_public(&device.public_key).map_err(|_| invalid())?;
    identity::verify(&key, &signed_bytes(&signed.body), &signed.signature).map_err(|_| invalid())?;
    let ticket: Ticket = serde_json::from_str(&signed.body).map_err(|_| invalid())?;
    let coherent = ticket.v == FORMAT_VERSION
        && ticket.kind == TICKET_KIND
        && ticket.lobby_id == lobby.id
        && ticket.host_account_id == lobby.host_id
        && ticket.host_device_id == signed.device_id
        && ticket.expires_at > now_ms
        && ticket.issued_at <= now_ms + CLOCK_SKEW_MS;
    if !coherent {
        return Err(invalid());
    }
    // épinglage seulement après une signature valide
    let trust = match pins.check(&lobby.host_id, &signed.device_id, &device.public_key, now_ms) {
        Ok(t) => t,
        Err(SignalError::KeyChanged) => return Err(Problem::new(Code::KeyChanged)),
        Err(_) => return Err(invalid()),
    };
    Ok((ticket, trust))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::netplay::types::*;

    const HOST: &str = "0d9e8f7a-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
    const DEVICE: &str = "7c6b5a49-3827-4615-a4b3-c2d1e0f9a8b7";

    fn fixture<T: serde::de::DeserializeOwned>(name: &str) -> T {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/online-multiplayer/fixtures").join(name);
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn setup() -> (Ticket, LobbyState, DeviceKey, Vec<Device>) {
        let ticket: Ticket = fixture("ticket-body.json");
        let lobby: LobbyState = fixture("lobby-state.json");
        let key = DeviceKey::from_seed(&[7; 32]);
        let devices = vec![Device { id: DEVICE.into(), public_key: key.public_b64(), revoked_at: None }];
        (ticket, lobby, key, devices)
    }

    const NOW: u64 = 1_765_150_000_000;

    #[test]
    fn ticket_signe_puis_ouvert() {
        let (ticket, lobby, key, devices) = setup();
        let signed = seal(&ticket, DEVICE, &key);
        let mut pins = Pins::in_memory();
        let (back, trust) = open(&signed, &lobby, &devices, &mut pins, NOW).unwrap();
        assert_eq!(back, ticket);
        assert_eq!(trust, Trust::FirstContact);
        let (_, again) = open(&signed, &lobby, &devices, &mut pins, NOW).unwrap();
        assert_eq!(again, Trust::Known { verified: false });
        assert_eq!(lobby.host_id, HOST);
    }

    #[test]
    fn ticket_altere_expire_ou_d_un_autre_salon_refuse() {
        let (ticket, lobby, key, devices) = setup();
        let mut pins = Pins::in_memory();
        let mut signed = seal(&ticket, DEVICE, &key);
        signed.body = signed.body.replace("88.12.34.56", "6.6.6.6");
        assert_eq!(open(&signed, &lobby, &devices, &mut pins, NOW).unwrap_err().code, Code::TicketInvalid);
        assert!(pins.get(HOST, DEVICE).is_none(), "rien d'épinglé sans signature valide");

        let signed = seal(&ticket, DEVICE, &key);
        assert_eq!(open(&signed, &lobby, &devices, &mut pins, ticket.expires_at + 1).unwrap_err().code, Code::TicketInvalid);

        let mut other = lobby.clone();
        other.id = "00000000-0000-4000-8000-000000000000".into();
        assert_eq!(open(&signed, &other, &devices, &mut pins, NOW).unwrap_err().code, Code::TicketInvalid);
    }

    #[test]
    fn appareil_inconnu_revoque_ou_cle_changee() {
        let (ticket, lobby, key, devices) = setup();
        let mut pins = Pins::in_memory();
        let signed = seal(&ticket, DEVICE, &key);
        assert_eq!(open(&signed, &lobby, &[], &mut pins, NOW).unwrap_err().code, Code::TicketInvalid);
        let revoked = vec![Device { revoked_at: Some(1), ..devices[0].clone() }];
        assert_eq!(open(&signed, &lobby, &revoked, &mut pins, NOW).unwrap_err().code, Code::TicketInvalid);

        open(&signed, &lobby, &devices, &mut pins, NOW).unwrap();
        // le serveur annonce une autre clé pour le même appareil, et le ticket est signé avec
        let evil = DeviceKey::from_seed(&[9; 32]);
        let swapped = vec![Device { id: DEVICE.into(), public_key: evil.public_b64(), revoked_at: None }];
        let forged = seal(&ticket, DEVICE, &evil);
        assert_eq!(open(&forged, &lobby, &swapped, &mut pins, NOW).unwrap_err().code, Code::KeyChanged);
    }
}
