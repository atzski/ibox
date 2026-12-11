//! DS en ligne par WiiLink WFC (Nintendo Wi-Fi Connection recréée), dans melonDS.
//!
//! melonDS n'a ni réglage DNS ni option en ligne de commande [V `Config.cpp`, `CLI.cpp`]. Avec son firmware
//! intégré, les trois points d'accès Wi-Fi du DS vivent dans `wfcsettings.bin`, à côté de `melonDS.toml`
//! [V `EmuInstance.cpp` : `kWifiSettingsPath`, `TOTAL_WFC_SETTINGS_SIZE`] : 0x900 octets, trois points
//! d'accès étendus (DSi, 0x200 chacun) puis trois points d'accès DS (0x100 chacun, le premier à 0x600).
//! Point d'accès [V `SPI_Firmware.h`, `WifiAccessPoint`] : `PrimaryDns` à 0xC8, `SecondaryDns` à 0xCC,
//! somme `CRC16(octets 0x00..0xFD, 0)` à 0xFE ; le premier est « melonAP » (état normal, configuré).
//!
//! iBox pose le DNS de WiiLink WFC dans le premier point d'accès pour la partie, puis remet le DNS d'avant
//! en gardant le reste du fichier (identifiant WFC du joueur créé par le jeu, donc ses codes ami).
//! Firmware externe (`Emu.ExternalBIOSEnable = true`) : pas d'écriture, l'assistant explique le réglage
//! dans le menu Nintendo WFC du jeu.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// DNS DS de WiiLink WFC (wfc.wiilink.ca/dns, lu le 10/12/2026).
pub const WIILINK_DNS: [u8; 4] = [5, 161, 56, 11];

/// Taille de `wfcsettings.bin`.
pub const WFC_SIZE: usize = 0x900;
/// Premier point d'accès DS dans le fichier.
const AP0: usize = 0x600;
const AP_SIZE: usize = 0x100;

/// Jeux DS avec Nintendo WFC (début de titre normalisé, comme `servers::normalized`).
pub const GAMES: &[&str] = &[
    "mario kart ds", "pokemon diamond", "pokemon pearl", "pokemon platinum", "pokemon heartgold", "pokemon soulsilver",
    "pokemon black", "pokemon white", "pokemon version diamant", "pokemon version perle", "pokemon version platine",
    "pokemon version or heartgold", "pokemon version argent soulsilver", "pokemon version noire", "pokemon version blanche",
    "metroid prime hunters", "tetris ds", "animal crossing wild world", "star fox command", "advance wars days of ruin",
    "advance wars dark conflict", "clubhouse games", "42 all time classics", "picross ds", "phantasy star zero",
    "mario vs donkey kong 2", "bleach dark souls", "call of duty", "mario kart ds", "custom robo arena",
];

/// CRC16 du firmware DS (polynôme 0xA001 réfléchi, GBATEK « CRC16 »).
pub fn crc16(data: &[u8], seed: u16) -> u16 {
    let mut crc = seed;
    for &b in data {
        crc ^= b as u16;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xA001 } else { crc >> 1 };
        }
    }
    crc
}

fn fix_checksum(ap: &mut [u8]) {
    let c = crc16(&ap[..0xFE], 0);
    ap[0xFE..0x100].copy_from_slice(&c.to_le_bytes());
}

/// Contenu d'un `wfcsettings.bin` neuf : points d'accès étendus vides, « melonAP » puis deux non configurés
/// (comme le firmware intégré de melonDS).
pub fn fresh() -> Vec<u8> {
    let mut f = vec![0u8; WFC_SIZE];
    for i in 0..3 {
        let ap = &mut f[AP0 + i * AP_SIZE..AP0 + (i + 1) * AP_SIZE];
        if i == 0 {
            ap[0x40..0x47].copy_from_slice(b"melonAP");
            ap[0xE7] = 0x00; // état normal
            ap[0xE8] = 7; // longueur du SSID
            ap[0xEF] = 0x01; // configuré
        } else {
            ap[0xE7] = 0xFF; // non configuré
        }
        fix_checksum(ap);
    }
    f
}

/// DNS du premier point d'accès (primaire, secondaire).
pub fn dns_of(file: &[u8]) -> Option<([u8; 4], [u8; 4])> {
    let ap = file.get(AP0..AP0 + AP_SIZE)?;
    Some((ap[0xC8..0xCC].try_into().ok()?, ap[0xCC..0xD0].try_into().ok()?))
}

/// Fichier avec ce DNS dans le premier point d'accès ; `None` si la taille n'est pas celle attendue.
pub fn with_dns(file: &[u8], primary: [u8; 4], secondary: [u8; 4]) -> Option<Vec<u8>> {
    if file.len() != WFC_SIZE {
        return None;
    }
    let mut out = file.to_vec();
    let ap = &mut out[AP0..AP0 + AP_SIZE];
    ap[0xC8..0xCC].copy_from_slice(&primary);
    ap[0xCC..0xD0].copy_from_slice(&secondary);
    fix_checksum(ap);
    Some(out)
}

/// Le firmware intégré de melonDS est-il utilisé (`Emu.ExternalBIOSEnable` absent ou faux) ?
pub fn builtin_firmware(toml: &str) -> bool {
    let Ok(doc) = toml.parse::<toml_edit::DocumentMut>() else { return true };
    !doc.get("Emu").and_then(|e| e.get("ExternalBIOSEnable")).and_then(|v| v.as_bool()).unwrap_or(false)
}

/// DNS d'avant la partie, gardé sur disque pour être remis.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Restore {
    pub path: PathBuf,
    /// `None` : le fichier n'existait pas (il reste, avec le DNS remis à zéro : automatique).
    pub before: Option<([u8; 4], [u8; 4])>,
}

/// Pose le DNS de WiiLink WFC ; renvoie ce qu'il faudra remettre.
pub fn apply(path: &Path) -> Result<Restore, String> {
    let current = std::fs::read(path).ok();
    let base = match &current {
        Some(b) if b.len() == WFC_SIZE => b.clone(),
        Some(_) => return Err("Réglages Wi-Fi de melonDS dans une forme inattendue : non modifiés.".into()),
        None => fresh(),
    };
    let before = current.as_deref().and_then(dns_of);
    let out = with_dns(&base, WIILINK_DNS, WIILINK_DNS).ok_or_else(|| "Réglages Wi-Fi de melonDS dans une forme inattendue : non modifiés.".to_string())?;
    std::fs::write(path, out).map_err(|_| "Réglages Wi-Fi de melonDS impossibles à écrire.".to_string())?;
    Ok(Restore { path: path.to_path_buf(), before })
}

/// Remet le DNS d'avant, sans toucher au reste (identifiant WFC écrit par le jeu pendant la partie).
pub fn put_back(r: &Restore) {
    let Ok(now) = std::fs::read(&r.path) else { return };
    let (p, s) = r.before.unwrap_or(([0; 4], [0; 4]));
    if let Some(out) = with_dns(&now, p, s) {
        let _ = std::fs::write(&r.path, out);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc_du_firmware() {
        // valeur de contrôle du CRC-16/MODBUS sans inversion de départ (ARC) : « 123456789 » → 0xBB3D
        assert_eq!(crc16(b"123456789", 0), 0xBB3D);
    }

    #[test]
    fn dns_pose_puis_remis_en_gardant_le_reste() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("wfcsettings.bin");
        let mut start = fresh();
        start[AP0 + 0xF0..AP0 + 0xF6].copy_from_slice(&[1, 2, 3, 4, 5, 6]);
        let start = with_dns(&start, [8, 8, 8, 8], [0; 4]).unwrap();
        std::fs::write(&path, &start).unwrap();
        let r = apply(&path).unwrap();
        let during = std::fs::read(&path).unwrap();
        assert_eq!(dns_of(&during), Some((WIILINK_DNS, WIILINK_DNS)));
        let ap = &during[AP0..AP0 + AP_SIZE];
        assert_eq!(u16::from_le_bytes([ap[0xFE], ap[0xFF]]), crc16(&ap[..0xFE], 0));
        // le jeu écrit son identifiant WFC pendant la partie : gardé à la remise
        let mut played = during.clone();
        played[AP0 + 0xF0..AP0 + 0xF6].copy_from_slice(&[9, 9, 9, 9, 9, 9]);
        std::fs::write(&path, played).unwrap();
        put_back(&r);
        let after = std::fs::read(&path).unwrap();
        assert_eq!(dns_of(&after), Some(([8, 8, 8, 8], [0; 4])));
        assert_eq!(&after[AP0 + 0xF0..AP0 + 0xF6], &[9, 9, 9, 9, 9, 9]);
        // fichier absent : créé, DNS remis à zéro (automatique) ensuite
        let other = dir.path().join("neuf.bin");
        let r = apply(&other).unwrap();
        assert_eq!(r.before, None);
        put_back(&r);
        assert_eq!(dns_of(&std::fs::read(&other).unwrap()), Some(([0; 4], [0; 4])));
        assert!(apply(&{ let p = dir.path().join("court.bin"); std::fs::write(&p, [0u8; 10]).unwrap(); p }).is_err());
    }

    #[test]
    fn firmware_integre_ou_externe() {
        assert!(builtin_firmware(""));
        assert!(builtin_firmware("[Emu]\nExternalBIOSEnable = false\n"));
        assert!(!builtin_firmware("[Emu]\nExternalBIOSEnable = true\n"));
    }
}
