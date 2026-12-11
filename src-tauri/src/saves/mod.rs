//! Sauvegardes de jeu (lot 1, docs/SAUVEGARDES.md) : où chaque émulateur (ou jeu PC) range ses
//! sauvegardes, copies dans le dossier de données d'iBox (date, appareil, taille, N gardées),
//! copie automatique à la fin d'une partie, restauration prudente.
//!
//! - `rules` : règles par émulateur (lecture seule), à partir du dossier trouvé par SmartConfig.
//! - `ludusavi` : jeux PC, d'après le manifeste ouvert de Ludusavi (PCGamingWiki).
//! - `learn` : émulateurs inconnus : fichiers changés pendant la partie, à confirmer par le joueur.
//! - `store` : copies, réglages, restauration.
//! - `commands` : commandes de l'interface et fin de partie (`after_game`).

pub mod commands;
pub mod drive;
pub mod learn;
pub mod ludusavi;
pub mod rules;
pub mod store;
pub mod sync;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Forme d'une sauvegarde.
#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Shape {
    /// Fichier ou dossier propre au jeu.
    Game,
    /// Carte mémoire partagée par plusieurs jeux.
    Card,
    /// Image disque qui contient toutes les sauvegardes de la console (xemu).
    Disk,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SaveItem {
    pub path: String,
    /// Fichier ou dossier (les sauvegardes Wii et PSP sont des dossiers).
    pub folder: bool,
    pub size: u64,
    pub modified: Option<String>,
    /// D'où vient l'emplacement : « À côté du jeu », « RetroArch », « Dolphin »…
    pub source: String,
    pub shape: Shape,
}

/// Ce qu'il faut savoir d'un jeu pour trouver ses sauvegardes.
#[derive(Debug, Clone, Default)]
pub struct GameInfo {
    pub id: i64,
    pub title: String,
    pub platform: String,
    pub serial: Option<String>,
    /// Fichier principal (jeux de console).
    pub rom: Option<PathBuf>,
    pub profile: Option<String>,
    pub exe: Option<PathBuf>,
    pub emulator_name: Option<String>,
    pub emulator_version: Option<String>,
    /// Jeux PC : dossier d'installation et identifiant Steam.
    pub install_dir: Option<PathBuf>,
    pub steam_id: Option<u32>,
    /// CRC32 du fichier principal (clé commune aux appareils quand la série manque).
    pub crc32: Option<String>,
    /// Année de sortie (jeux PC sans identifiant Steam : distingue un remake de l'original).
    pub year: Option<i32>,
}

impl GameInfo {
    pub fn is_pc(&self) -> bool {
        self.platform == "pc"
    }
}

pub fn game_info(conn: &Connection, game_id: i64) -> rusqlite::Result<GameInfo> {
    let mut g = conn.query_row(
        "SELECT g.title, g.platform_id, g.serial,
                (SELECT f.path FROM game_files f WHERE f.game_id = g.id AND f.role = 'main' LIMIT 1),
                (SELECT f.crc32 FROM game_files f WHERE f.game_id = g.id AND f.role = 'main' LIMIT 1),
                COALESCE(e1.profile_id, e2.profile_id), COALESCE(e1.exe_path, e2.exe_path),
                COALESCE(e1.name, e2.name), COALESCE(e1.version, e2.version), g.year
         FROM games g
         LEFT JOIN emulators e1 ON e1.id = g.emulator_id
         LEFT JOIN platform_emulators pe ON pe.platform_id = g.platform_id
         LEFT JOIN emulators e2 ON e2.id = pe.emulator_id
         WHERE g.id = ?1",
        [game_id],
        |r| {
            Ok(GameInfo {
                id: game_id,
                title: r.get(0)?,
                platform: r.get(1)?,
                serial: r.get::<_, Option<String>>(2)?.filter(|s| !s.is_empty()),
                rom: r.get::<_, Option<String>>(3)?.map(PathBuf::from),
                crc32: r.get::<_, Option<String>>(4)?.filter(|c| !c.is_empty()),
                profile: r.get(5)?,
                exe: r.get::<_, Option<String>>(6)?.map(PathBuf::from),
                emulator_name: r.get(7)?,
                emulator_version: r.get(8)?,
                year: r.get::<_, Option<i32>>(9)?.filter(|y| (1950..=2200).contains(y)),
                ..Default::default()
            })
        },
    )?;
    if g.is_pc() {
        let mut stmt = conn.prepare("SELECT source, external_id, install_dir FROM pc_installs WHERE game_id = ?1 ORDER BY preferred DESC, installed DESC, id")?;
        let rows = stmt.query_map([game_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?)))?;
        for (source, external, dir) in rows.flatten() {
            if g.install_dir.is_none() {
                g.install_dir = dir.filter(|d| !d.is_empty()).map(PathBuf::from);
            }
            if g.steam_id.is_none() && source == "steam" {
                g.steam_id = external.parse().ok();
            }
        }
    }
    Ok(g)
}

pub(crate) fn size_of(p: &Path) -> u64 {
    if p.is_dir() {
        walkdir::WalkDir::new(p).into_iter().flatten().filter(|e| e.file_type().is_file()).filter_map(|e| e.metadata().ok()).map(|m| m.len()).sum()
    } else {
        p.metadata().map(|m| m.len()).unwrap_or(0)
    }
}

pub(crate) fn modified_secs(p: &Path) -> Option<i64> {
    let t = p.metadata().ok()?.modified().ok()?;
    Some(t.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64)
}

/// Date de modification d'un fichier, ou du fichier le plus récent d'un dossier.
pub(crate) fn latest_modified(p: &Path) -> Option<i64> {
    if p.is_dir() {
        walkdir::WalkDir::new(p).into_iter().flatten().filter(|e| e.file_type().is_file()).filter_map(|e| modified_secs(e.path())).max().or_else(|| modified_secs(p))
    } else {
        modified_secs(p)
    }
}

pub(crate) fn item(p: &Path, source: &str, shape: Shape) -> SaveItem {
    SaveItem {
        folder: p.is_dir(),
        size: size_of(p),
        modified: latest_modified(p).map(crate::library::time::iso_from_unix),
        path: p.display().to_string(),
        source: source.into(),
        shape,
    }
}

/// Nom d'une console Android : fabricant et modèle (« AYN Thor »), sans répéter le fabricant
/// quand le modèle le contient déjà.
pub fn android_device_name(manufacturer: &str, model: &str) -> Option<String> {
    let (maker, model) = (manufacturer.trim(), model.trim());
    let name = if model.is_empty() {
        maker.to_string()
    } else if maker.is_empty() || model.to_lowercase().starts_with(&maker.to_lowercase()) {
        model.to_string()
    } else {
        format!("{maker} {model}")
    };
    (!name.is_empty()).then_some(name)
}

/// Nom de cet appareil (affiché avec chaque copie).
pub fn device_name() -> String {
    #[cfg(target_os = "android")]
    {
        let p = crate::android_chip::props();
        if let Some(n) = android_device_name(&p.manufacturer, &p.model) {
            return n;
        }
    }
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .filter(|n| !n.trim().is_empty())
        .or_else(|| crate::platform::current().steam_deck.map(str::to_string))
        .unwrap_or_else(|| "PC".into())
}

#[cfg(test)]
mod tests {
    #[test]
    fn nom_d_une_console_android() {
        assert_eq!(super::android_device_name("AYN", "Thor").as_deref(), Some("AYN Thor"));
        assert_eq!(super::android_device_name("Retroid", "Retroid Pocket 5").as_deref(), Some("Retroid Pocket 5"));
        assert_eq!(super::android_device_name("", " ").as_deref(), None);
    }
}
