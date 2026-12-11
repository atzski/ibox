//! Ticket du relais iRelay demandé à iNetbox (`POST /v1/netplay/lobbies/:id/relay`,
//! `docs/online-multiplayer/RELAIS.md` §4). Le ticket est court (120 s) : le redemander toutes les
//! `refresh_in` secondes et le passer à [`super::relay_link::RelayLink::refresh`].

use std::io::Read;
use std::time::Duration;

use reqwest::blocking::Client;
use reqwest::Url;
use serde::{Deserialize, Serialize};

const TIMEOUT: Duration = Duration::from_secs(15);
const MAX_RESPONSE: u64 = 16 * 1024;

/// Relais d'un salon, tel qu'iNetbox le donne.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RelayServer {
    pub id: String,
    /// `hôte:port` UDP.
    pub udp: String,
    /// `wss://…/v1/relay` (`ws://` en local), repli quand l'UDP ne passe pas.
    pub ws: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayTicket {
    pub relay: RelayServer,
    pub ticket: String,
    /// 0 = hôte, 1 à 254 = invité (stable tant que le salon vit).
    pub peer: u8,
    pub max_peers: u8,
    pub ttl: u64,
    pub refresh_in: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RelayApiError {
    /// Aucun relais configuré sur iNetbox : passer par le tunnel d'iNetbox (`tunnel.rs`).
    Off,
    /// Salon fermé, membre retiré ou inconnu.
    Gone,
    RateLimited,
    Unauthenticated,
    Network,
    Invalid,
}

/// Demande un ticket pour le salon `lobby` (base iNetbox `https://…`, `http://` en local).
pub fn ticket(base: &str, token: &str, lobby: &str) -> Result<RelayTicket, RelayApiError> {
    if lobby.is_empty() || lobby.len() > 64 || !lobby.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return Err(RelayApiError::Invalid);
    }
    let base = Url::parse(base).map_err(|_| RelayApiError::Invalid)?;
    let local = matches!(base.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(base.scheme() == "https" || (base.scheme() == "http" && local)) {
        return Err(RelayApiError::Invalid);
    }
    let url = base.join(&format!("/v1/netplay/lobbies/{lobby}/relay")).map_err(|_| RelayApiError::Invalid)?;
    let client = Client::builder()
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| RelayApiError::Network)?;
    let response = crate::client_proof::attach(client.post(url.clone()), "POST", &url).bearer_auth(token).send().map_err(|_| RelayApiError::Network)?;
    let status = response.status().as_u16();
    let mut bytes = Vec::new();
    response.take(MAX_RESPONSE).read_to_end(&mut bytes).map_err(|_| RelayApiError::Network)?;
    let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null);
    match status {
        200 => serde_json::from_value(value).map_err(|_| RelayApiError::Invalid),
        401 => Err(RelayApiError::Unauthenticated),
        429 => Err(RelayApiError::RateLimited),
        // RELAY_OFF ; 404 sans code : iNetbox plus ancien que la route, même repli
        404 if matches!(value["error"]["code"].as_str(), Some("RELAY_OFF") | None) => Err(RelayApiError::Off),
        403 | 404 | 410 => Err(RelayApiError::Gone),
        _ => Err(RelayApiError::Network),
    }
}

/// Même demande avec le compte iNetbox connecté de cet iBox.
pub fn ticket_connected(lobby: &str) -> Result<RelayTicket, RelayApiError> {
    let (base, token, _) = crate::inetbox::rp_context().map_err(|_| RelayApiError::Unauthenticated)?;
    ticket(&base, &token, lobby)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forme_du_ticket() {
        let json = r#"{"relay":{"id":"fra1","udp":"relay.example.net:24600","ws":"wss://relay.example.net/v1/relay"},
            "ticket":"v1.k1.a.b","peer":2,"maxPeers":16,"ttl":120,"refreshIn":45}"#;
        let t: RelayTicket = serde_json::from_str(json).unwrap();
        assert_eq!((t.peer, t.max_peers, t.ttl, t.refresh_in), (2, 16, 120, 45));
        assert_eq!(t.relay.udp, "relay.example.net:24600");
    }

    #[test]
    fn adresses_refusees() {
        assert_eq!(ticket("http://inetbox.example.net", "t", "abc"), Err(RelayApiError::Invalid));
        assert_eq!(ticket("https://inetbox.example.net", "t", "../x"), Err(RelayApiError::Invalid));
    }
}
