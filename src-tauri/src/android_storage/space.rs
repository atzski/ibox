//! Place des volumes : à quel volume appartient un chemin, et quand avertir que la place manque.

use serde::Serialize;
use std::path::Path;

/// Niveau d'alerte d'un volume.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Level {
    Ok,
    /// Moins de 4 Go ou de 8 % libres : un gros jeu de PS2 ou de Switch risque de ne plus tenir.
    Low,
    /// Moins de 1 Go ou de 2 % libres : sauvegardes et captures peuvent échouer.
    Critical,
}

const GIB: u64 = 1024 * 1024 * 1024;

pub fn level(total: u64, free: u64) -> Level {
    let ratio = if total == 0 { 1.0 } else { free as f64 / total as f64 };
    if free < GIB || ratio < 0.02 {
        Level::Critical
    } else if free < 4 * GIB || ratio < 0.08 {
        Level::Low
    } else {
        Level::Ok
    }
}

/// Volume (indice dans `roots`) qui porte `path` : la racine la plus longue qui le contient
/// (la carte SD d'essai vit dans un dossier du disque C:, elle doit l'emporter sur C:).
pub fn volume_of(path: &Path, roots: &[&Path]) -> Option<usize> {
    roots
        .iter()
        .enumerate()
        .filter(|(_, r)| path.starts_with(r))
        .max_by_key(|(_, r)| r.as_os_str().len())
        .map(|(i, _)| i)
}

/// Marge exigée en plus des octets à copier : blocs de la carte, fichiers écrits pendant la copie.
pub fn needed_with_margin(bytes: u64) -> u64 {
    bytes + bytes / 50 + 64 * 1024 * 1024
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn niveaux() {
        assert_eq!(level(64 * GIB, 30 * GIB), Level::Ok);
        assert_eq!(level(64 * GIB, 3 * GIB), Level::Low);
        assert_eq!(level(512 * GIB, 30 * GIB), Level::Low); // 5,8 %
        assert_eq!(level(64 * GIB, GIB / 2), Level::Critical);
        assert_eq!(level(0, 0), Level::Critical);
    }

    #[test]
    fn volume_le_plus_proche() {
        // racines du système de la machine de test : `C:\` sous Windows, `/c` ailleurs
        let (c, d) = if cfg!(windows) { (PathBuf::from("C:\\"), PathBuf::from("D:\\")) } else { (PathBuf::from("/c"), PathBuf::from("/d")) };
        let sd = c.join("Essai").join("Carte SD");
        let roots = [c.as_path(), sd.as_path()];
        assert_eq!(volume_of(&c.join("Roms").join("snes"), &roots), Some(0));
        assert_eq!(volume_of(&sd.join("ROMs"), &roots), Some(1));
        assert_eq!(volume_of(&d.join("Roms"), &roots), None);
        // « Carte SDX » n'est pas dans « Carte SD » (composants entiers)
        assert_eq!(volume_of(&c.join("Essai").join("Carte SDX"), &roots), Some(0));
    }
}
