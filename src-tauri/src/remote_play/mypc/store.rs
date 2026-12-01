//! Réglages et appareils de « Depuis mon PC » (`mypc.json` dans les données d'iBox).
//! Côté hôte : les appareils autorisés. Côté invité : les PC appairés. Écrit de façon atomique.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::wire;

/// Appareil autorisé à jouer sur ce PC (clé épinglée à l'appairage).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub key: String,
    pub name: String,
    pub paired_at: u64,
    #[serde(default)]
    pub last_seen: Option<u64>,
}

/// PC appairé, vu depuis un invité.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownPc {
    pub key: String,
    pub name: String,
    pub mac: Option<String>,
    /// Dernière adresse connue (IP:port), pour le joindre sans découverte.
    pub addr: Option<String>,
    pub paired_at: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Store {
    /// Ce PC accepte ses appareils appairés (désactivé par défaut).
    pub enabled: bool,
    /// Nom montré aux autres appareils (vide = nom de Windows).
    pub name: String,
    /// Verrouiller Windows à la fin d'une partie.
    pub lock_at_end: bool,
    /// Débit maximal (kbit/s) ; `None` = automatique.
    pub max_kbps: Option<u32>,
    /// Écran partagé (nom Windows `\\.\DISPLAY2`) ; `None` = écran principal.
    pub monitor: Option<String>,
    /// Adapter la résolution de cet écran à celle de l'appareil pendant la partie.
    pub match_resolution: bool,
    /// Masquer l'écran du PC pendant la partie (l'appareil voit le jeu, pas ce cache).
    pub hide_screen: bool,
    pub devices: Vec<Device>,
    pub pcs: Vec<KnownPc>,
}

impl Default for Store {
    fn default() -> Self {
        Store { enabled: false, name: String::new(), lock_at_end: true, max_kbps: None, monitor: None, match_resolution: false, hide_screen: false, devices: Vec::new(), pcs: Vec::new() }
    }
}

pub const MAX_DEVICES: usize = 32;

impl Store {
    pub fn load(path: &Path) -> Store {
        std::fs::read(path).ok().and_then(|b| serde_json::from_slice::<Store>(&b).ok()).map(Store::sanitized).unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        let text = serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?;
        let tmp: PathBuf = path.with_extension("json.tmp");
        std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, path).map_err(|e| e.to_string())
    }

    pub fn sanitized(mut self) -> Store {
        self.name = self.name.chars().filter(|c| !c.is_control()).take(wire::MAX_NAME).collect::<String>().trim().to_string();
        self.max_kbps = self.max_kbps.map(|k| k.clamp(2_000, 150_000));
        self.monitor = self.monitor.filter(|m| m.len() <= 64 && m.starts_with("\\\\.\\"));
        self.devices.retain(|d| crate::remote_play::signaling::identity::parse_public(&d.key).is_ok());
        self.devices.truncate(MAX_DEVICES);
        self.pcs.retain(|p| crate::remote_play::signaling::identity::parse_public(&p.key).is_ok());
        self.pcs.truncate(MAX_DEVICES);
        self
    }

    pub fn device(&self, key: &str) -> Option<&Device> {
        self.devices.iter().find(|d| d.key == key)
    }

    /// Ajoute (ou renomme) un appareil autorisé.
    pub fn allow(&mut self, key: &str, name: &str, now: u64) {
        let name = wire::clean_name(name);
        match self.devices.iter_mut().find(|d| d.key == key) {
            Some(d) => d.name = name,
            None => {
                if self.devices.len() >= MAX_DEVICES {
                    self.devices.remove(0);
                }
                self.devices.push(Device { key: key.into(), name, paired_at: now, last_seen: None });
            }
        }
    }

    pub fn revoke(&mut self, id: &str) -> bool {
        let before = self.devices.len();
        self.devices.retain(|d| wire::fingerprint(&d.key) != id);
        before != self.devices.len()
    }

    pub fn pc(&self, id: &str) -> Option<&KnownPc> {
        self.pcs.iter().find(|p| wire::fingerprint(&p.key) == id)
    }

    /// Mémorise un PC appairé, ou met à jour son nom, son adresse et son adresse matérielle.
    pub fn remember_pc(&mut self, key: &str, name: &str, mac: Option<String>, addr: Option<String>, now: u64) {
        let name = wire::clean_name(name);
        match self.pcs.iter_mut().find(|p| p.key == key) {
            Some(p) => {
                p.name = name;
                if mac.is_some() {
                    p.mac = mac;
                }
                if addr.is_some() {
                    p.addr = addr;
                }
            }
            None => {
                if self.pcs.len() >= MAX_DEVICES {
                    self.pcs.remove(0);
                }
                self.pcs.push(KnownPc { key: key.into(), name, mac, addr, paired_at: now });
            }
        }
    }

    pub fn forget_pc(&mut self, id: &str) -> bool {
        let before = self.pcs.len();
        self.pcs.retain(|p| wire::fingerprint(&p.key) != id);
        before != self.pcs.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote_play::signaling::identity::DeviceKey;

    #[test]
    fn appareils_bornes_et_revocables() {
        let mut s = Store::default();
        assert!(!s.enabled && s.lock_at_end);
        let k = DeviceKey::from_seed(&[5; 32]).public_b64();
        s.allow(&k, "Steam Deck", 10);
        s.allow(&k, "Deck du salon", 20);
        assert_eq!(s.devices.len(), 1);
        assert_eq!(s.device(&k).unwrap().name, "Deck du salon");
        assert!(s.revoke(&wire::fingerprint(&k)));
        assert!(s.device(&k).is_none());
        s.remember_pc(&k, "Bureau", Some("aa:bb:cc:dd:ee:ff".into()), Some("192.168.1.2:47631".into()), 1);
        s.remember_pc(&k, "Bureau", None, None, 2);
        assert_eq!(s.pc(&wire::fingerprint(&k)).unwrap().mac.as_deref(), Some("aa:bb:cc:dd:ee:ff"));
        assert!(s.forget_pc(&wire::fingerprint(&k)));
    }

    #[test]
    fn fichier_relu_et_nettoye() {
        let dir = std::env::temp_dir().join(format!("ibox-mypc-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("mypc.json");
        let mut s = Store { enabled: true, name: "  Mon\u{1}PC ".into(), max_kbps: Some(1), ..Default::default() };
        s.devices.push(Device { key: "pas une clé".into(), name: "x".into(), paired_at: 0, last_seen: None });
        s.save(&path).unwrap();
        let back = Store::load(&path);
        assert!(back.enabled);
        assert_eq!(back.name, "MonPC");
        assert_eq!(back.max_kbps, Some(2_000));
        assert!(back.devices.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
