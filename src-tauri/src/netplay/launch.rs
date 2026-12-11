//! Arguments, réglages et journal de RetroArch pour une partie en ligne
//! (`docs/ONLINE-MULTIPLAYER.md` §8.1, §8.3, §8.4). Sans effet de bord : testable tel quel.

use std::path::Path;

use crate::launcher::retroarch_cfg::Settings;

use super::types::{Code, RelayInfo};

/// Nom du fichier appendconfig d'Online Multiplayer (préfixe `ibox-` : cumulable).
pub const APPEND_FILE: &str = "ibox-netplay.cfg";
/// Places de marge au-delà des joueurs (spectateurs, retour d'un invité coupé).
const EXTRA_CONNECTIONS: u8 = 2;

fn kv(k: &str, v: impl ToString) -> (String, String) {
    (k.to_string(), v.to_string())
}

/// Réglages de l'hôte. `netplay_public_announce = false` : la partie n'est jamais publiée dans le
/// salon public de RetroArch (qui montrerait l'adresse IP de l'hôte au monde entier).
pub fn host_settings(password: &str, max_players: u8) -> Settings {
    vec![
        kv("netplay_public_announce", "false"),
        kv("netplay_use_mitm_server", "false"),
        kv("netplay_nat_traversal", "false"),
        kv("netplay_password", password),
        kv("netplay_spectate_password", ""),
        kv("netplay_max_connections", max_players.saturating_sub(1).saturating_add(EXTRA_CONNECTIONS)),
        kv("netplay_start_as_spectator", "false"),
    ]
}

/// Réglages d'un invité (`watch` : spectateur).
pub fn guest_settings(password: &str, watch: bool) -> Settings {
    vec![
        kv("netplay_public_announce", "false"),
        kv("netplay_use_mitm_server", "false"),
        kv("netplay_password", password),
        kv("netplay_start_as_spectator", if watch { "true" } else { "false" }),
    ]
}

/// Où l'invité se connecte.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    /// `hôte` sans crochets (IPv6 compris) et port.
    Direct { host: String, port: u16 },
    Relay(RelayInfo),
}

/// Découpe `ip:port` ou `[ipv6]:port`.
pub fn split_addr(addr: &str) -> Option<(String, u16)> {
    let sock: std::net::SocketAddr = addr.parse().ok()?;
    Some((sock.ip().to_string(), sock.port()))
}

/// Pseudo montré par RetroArch : nom iBox sans caractère gênant, 32 caractères au plus.
pub fn nick(name: &str) -> String {
    let clean: String = name.chars().filter(|c| !c.is_control() && *c != '"' && *c != '|').take(32).collect();
    let clean = clean.trim().to_string();
    if clean.is_empty() { "iBox".into() } else { clean }
}

fn log_args(log: &Path) -> Vec<String> {
    vec!["--verbose".into(), format!("--log-file={}", log.display())]
}

/// Arguments ajoutés pour l'hôte (après `-L cœur jeu`).
pub fn host_args(port: u16, name: &str, log: &Path) -> Vec<String> {
    let mut a = vec!["--host".to_string(), format!("--port={port}"), format!("--nick={}", nick(name))];
    a.extend(log_args(log));
    a
}

/// Arguments ajoutés pour un invité.
pub fn guest_args(target: &Target, name: &str, log: &Path) -> Vec<String> {
    let mut a = match target {
        Target::Direct { host, port } => vec![format!("--connect={host}"), format!("--port={port}")],
        Target::Relay(r) => vec![format!("--connect={}", r.addr), format!("--port={}", r.port), format!("--mitm-session={}", r.session)],
    };
    a.push(format!("--nick={}", nick(name)));
    a.extend(log_args(log));
    a
}

/// Arguments complets de RetroArch : `[-f] -L <cœur> <jeu>` suivis de `extra`.
pub fn full_args(fullscreen: bool, core: &Path, game: &Path, extra: Vec<String>) -> Vec<String> {
    let mut a = Vec::new();
    if fullscreen {
        a.push("-f".to_string());
    }
    a.extend(["-L".to_string(), core.display().to_string(), game.display().to_string()]);
    a.extend(extra);
    a
}

/// Ce que dit une ligne du journal de RetroArch (textes anglais ; dans une autre langue, rien
/// n'est reconnu et les états viennent de la porte et des processus).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LogEvent {
    Connected,
    ConnectFailed,
    Refused(Code),
    WrongPassword,
    Desync,
    HostFull,
}

pub fn classify(line: &str) -> Option<LogEvent> {
    if !line.contains("[Netplay]") {
        return None;
    }
    let l = line.to_ascii_lowercase();
    if l.contains("different core") {
        Some(LogEvent::Refused(Code::CoreRefused))
    } else if l.contains("different platforms") || l.contains("between these platforms") {
        Some(LogEvent::Refused(Code::PlatformRefused))
    } else if l.contains("incorrect password") {
        Some(LogEvent::WrongPassword)
    } else if l.contains("failed to connect to host") {
        Some(LogEvent::ConnectFailed)
    } else if l.contains("crcs mismatch") || l.contains("prepare for desync") {
        Some(LogEvent::Desync)
    } else if l.contains("host is full") || l.contains("server is full") {
        Some(LogEvent::HostFull)
    } else if l.contains("connected to") {
        Some(LogEvent::Connected)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reglages_hote_jamais_publics() {
        let s = host_settings("pw", 4);
        assert!(s.contains(&kv("netplay_public_announce", "false")));
        assert!(s.contains(&kv("netplay_password", "pw")));
        assert!(s.contains(&kv("netplay_max_connections", 5)));
        assert!(guest_settings("pw", true).contains(&kv("netplay_start_as_spectator", "true")));
    }

    #[test]
    fn arguments_hote_et_invites() {
        let log = Path::new("j.log");
        assert_eq!(host_args(51734, "Léa", log), ["--host", "--port=51734", "--nick=Léa", "--verbose", "--log-file=j.log"]);
        let (h, p) = split_addr("[2a01:e0a::1]:51734").unwrap();
        assert_eq!((h.as_str(), p), ("2a01:e0a::1", 51734));
        let direct = guest_args(&Target::Direct { host: h, port: p }, "Tom", log);
        assert_eq!(direct[..3], ["--connect=2a01:e0a::1", "--port=51734", "--nick=Tom"]);
        let relay = RelayInfo { server: "madrid".into(), addr: "europe-west1.relay.retroarch.com".into(), port: 55435, session: "AAECAwQFBgcICQoL".into() };
        let r = guest_args(&Target::Relay(relay), "Tom", log);
        assert_eq!(r[..3], ["--connect=europe-west1.relay.retroarch.com", "--port=55435", "--mitm-session=AAECAwQFBgcICQoL"]);
        assert!(!direct.iter().any(|a| a.starts_with("--mitm-session")));
        assert_eq!(full_args(true, Path::new("c.dll"), Path::new("g.sfc"), vec!["--host".into()]), ["-f", "-L", "c.dll", "g.sfc", "--host"]);
        assert_eq!(nick("  \"a|b\"  "), "ab");
        assert_eq!(nick(""), "iBox");
    }

    #[test]
    fn journal_de_retroarch() {
        assert_eq!(classify("[INFO] [Netplay] A netplay peer is running a different core. Cannot connect."), Some(LogEvent::Refused(Code::CoreRefused)));
        assert_eq!(classify("[ERROR] [Netplay] This core does not support netplay between different platforms"), Some(LogEvent::Refused(Code::PlatformRefused)));
        assert_eq!(classify("[ERROR] [Netplay] Failed to connect to host."), Some(LogEvent::ConnectFailed));
        assert_eq!(classify("[WARN] [Netplay] Netplay CRCs mismatch!"), Some(LogEvent::Desync));
        assert_eq!(classify("[INFO] [Netplay] Connected to: \"Léa\""), Some(LogEvent::Connected));
        assert_eq!(classify("[INFO] [Netplay] Incorrect password"), Some(LogEvent::WrongPassword));
        assert_eq!(classify("[INFO] [Core] Connected to something"), None);
    }
}
