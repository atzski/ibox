//! Ouverture automatique d'un port UDP (Remote Play) ou TCP (porte d'Online Multiplayer,
//! `netplay::gate`) sur la box de l'hôte (UPnP IGD, crate `igd-next`, MIT). Compilé sous Windows et
//! Linux (Steam Deck), pas sous Android.
//!
//! Sans relais (aucun trafic de jeu par les serveurs d'iBox), c'est ce qui sauve les connexions
//! directes que le NAT de l'hôte bloquerait. Le port ouvert mène à la seule socket de la session,
//! qui n'accepte que l'invité dont l'empreinte DTLS est attendue. Bail court, et le port est
//! refermé dès la fin de la session ; une connexion établie n'en a plus besoin (le NAT garde la
//! trace du trafic sortant).

use std::net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4};
use std::time::Duration;

use igd_next::{search_gateway, Gateway, GatewayIpVersion, PortMappingProtocol, SearchOptions};
use serde::Serialize;

/// Durée du bail demandé à la box (secondes) : assez pour établir la connexion, jamais infini.
const LEASE_SECS: u32 = 3600;
const SEARCH_TIMEOUT: Duration = Duration::from_millis(2500);
const DESCRIPTION: &str = "iBox Remote Play";
const DESCRIPTION_TCP: &str = "iBox Online";

/// Résultat de la tentative, affiché dans les statistiques et le rapport d'essai.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PortMapState {
    /// Port ouvert sur la box : l'invité peut joindre l'hôte même derrière un NAT strict.
    Mapped,
    /// Réglage désactivé par l'hôte.
    Off,
    /// Aucune box UPnP n'a répondu (UPnP coupé sur la box, ou absent).
    NoGateway,
    /// La box a refusé l'ouverture.
    Refused,
    /// La box n'a pas d'adresse publique (double NAT ou CGNAT de l'opérateur) : ouvrir ne sert à rien.
    NoPublicAddress,
}

/// Port ouvert sur la box ; refermé à la destruction (fin de session).
pub struct PortMapping {
    gateway: Gateway,
    protocol: PortMappingProtocol,
    pub external: SocketAddr,
}

impl Drop for PortMapping {
    fn drop(&mut self) {
        let gateway = self.gateway.clone();
        let port = self.external.port();
        let protocol = self.protocol;
        // hors du fil de la session : la box peut tarder à répondre
        std::thread::spawn(move || {
            let _ = gateway.remove_port(protocol, port);
        });
    }
}

/// Adresse qui ne mène pas à Internet : privée, partagée (CGNAT 100.64.0.0/10), locale…
pub fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    !(ip.is_private() || ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() || ip.is_broadcast() || ip.is_documentation() || (a == 100 && (64..128).contains(&b)))
}

/// Demande à la box d'envoyer le port UDP public vers `local`. Bloquant (≤ ~3 s sans box).
pub fn map_udp(local: SocketAddrV4) -> (PortMapState, Option<PortMapping>) {
    map(PortMappingProtocol::UDP, local, DESCRIPTION)
}

/// Même chose en TCP (porte d'Online Multiplayer). Bloquant (≤ ~3 s sans box).
pub fn map_tcp(local: SocketAddrV4) -> (PortMapState, Option<PortMapping>) {
    map(PortMappingProtocol::TCP, local, DESCRIPTION_TCP)
}

fn map(protocol: PortMappingProtocol, local: SocketAddrV4, description: &str) -> (PortMapState, Option<PortMapping>) {
    let mut options = SearchOptions::default();
    options.bind_addr = SocketAddr::new(IpAddr::V4(*local.ip()), 0);
    options.timeout = Some(SEARCH_TIMEOUT);
    options.single_search_timeout = Some(SEARCH_TIMEOUT);
    options.gateway_ip_version = GatewayIpVersion::V4;
    let Ok(gateway) = search_gateway(options) else {
        return (PortMapState::NoGateway, None);
    };
    let public = match gateway.get_external_ip() {
        Ok(IpAddr::V4(ip)) if is_public_v4(ip) => ip,
        Ok(_) => return (PortMapState::NoPublicAddress, None),
        Err(_) => return (PortMapState::Refused, None),
    };
    let local = SocketAddr::V4(local);
    // même numéro de port que la socket si la box l'accepte, sinon celui qu'elle choisit
    let port = match gateway.add_port(protocol, local.port(), local, LEASE_SECS, description) {
        Ok(()) => local.port(),
        Err(_) => match gateway.add_any_port(protocol, local, LEASE_SECS, description) {
            Ok(p) => p,
            Err(_) => return (PortMapState::Refused, None),
        },
    };
    let external = SocketAddr::new(IpAddr::V4(public), port);
    (PortMapState::Mapped, Some(PortMapping { gateway, protocol, external }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_internet_addresses_are_worth_mapping() {
        assert!(is_public_v4(Ipv4Addr::new(203, 0, 114, 7)));
        assert!(is_public_v4(Ipv4Addr::new(100, 128, 0, 1)));
        assert!(!is_public_v4(Ipv4Addr::new(192, 168, 1, 1)));
        assert!(!is_public_v4(Ipv4Addr::new(10, 0, 0, 1)));
        assert!(!is_public_v4(Ipv4Addr::new(172, 20, 0, 1)));
        assert!(!is_public_v4(Ipv4Addr::new(100, 64, 0, 1)), "CGNAT de l'opérateur");
        assert!(!is_public_v4(Ipv4Addr::new(100, 127, 255, 254)));
    }
}
