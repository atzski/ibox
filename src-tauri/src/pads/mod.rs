//! Manettes prêtes au lancement : avant d'ouvrir un jeu, iBox associe la manette du joueur 1
//! (et du joueur 2 s'il y en a deux) dans la configuration des émulateurs qui ne le font pas
//! d'eux-mêmes. Les jeux partent en plein écran : le joueur ne doit jamais avoir à ouvrir les
//! réglages d'un émulateur pour pouvoir jouer. Tableau par émulateur : docs/MANETTES.md.
//!
//! Même philosophie que les adaptateurs SmartConfig (`smartconfig/adapters`) :
//! - écriture ciblée (seules les sections de manette concernées changent) ;
//! - jamais d'écrasement d'un choix du joueur : une manette déjà associée (par lui ou par iBox
//!   lors d'un lancement précédent) laisse le fichier intact ;
//! - copie de sûreté `<fichier>.ibox-avant-manettes` avant la première modification ;
//! - écriture atomique (`smartconfig::backup::atomic_write`) ;
//! - rien n'est fait quand l'interface ne voit aucune manette (joueur au clavier).
//!
//! Formats relevés dans le code source de chaque émulateur (décembre 2026) :
//! - PCSX2, DuckStation : `sdl_ini` (associations SDL ajoutées à côté de celles du clavier) ;
//! - Dolphin : `dolphin` (manette GameCube et Wiimote émulée, XInput, Windows) ;
//! - RPCS3 : `rpcs3` (gestionnaire XInput du joueur, Windows) ;
//! - Cemu : `cemu` (profil `controller0.xml` créé s'il manque, XInput, Windows).

pub mod cemu;
pub mod dolphin;
pub mod rpcs3;
pub mod sdl_ini;

use crate::smartconfig::adapters::{self, Install};
use std::path::{Path, PathBuf};

/// Suffixe de la copie de sûreté faite avant la première modification d'un fichier.
pub const BACKUP_SUFFIX: &str = ".ibox-avant-manettes";

/// Ce qu'un rendu propose : `Ok(None)` = rien à changer (manette déjà associée).
pub type Render = Result<Option<Vec<u8>>, String>;

#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    /// Fichier écrit (manette associée).
    Written(PathBuf),
    /// Manette déjà associée : fichier laissé tel quel.
    AlreadyMapped(PathBuf),
    /// Rien fait, avec la raison.
    Skipped(String),
}

/// Joueurs à préparer d'après le nombre de manettes vues par l'interface : aucune → aucun
/// (joueur au clavier, rien n'est touché), au plus deux ; inconnu → le joueur 1.
pub fn players(pads: Option<u32>) -> u32 {
    pads.map(|n| n.min(2)).unwrap_or(1)
}

fn backup_path(path: &Path) -> PathBuf {
    backup_path_as(path, BACKUP_SUFFIX)
}

fn backup_path_as(path: &Path, suffix: &str) -> PathBuf {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    path.with_file_name(format!("{name}{suffix}"))
}

/// Copie de sûreté (une seule fois : la première version reste celle d'avant iBox), puis
/// écriture atomique.
pub fn write_with_backup(path: &Path, bytes: &[u8]) -> Result<(), String> {
    write_with_backup_as(path, bytes, BACKUP_SUFFIX)
}

/// Même chose avec un autre suffixe de copie de sûreté (succès : `ra_login`).
pub fn write_with_backup_as(path: &Path, bytes: &[u8], suffix: &str) -> Result<(), String> {
    if path.is_file() {
        let backup = backup_path_as(path, suffix);
        if !backup.exists() {
            std::fs::copy(path, &backup).map_err(|e| format!("copie de sûreté impossible : {e}"))?;
        }
    } else if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("dossier impossible à créer : {e}"))?;
    }
    crate::smartconfig::backup::atomic_write(path, bytes).map_err(|e| e.to_string())
}

/// Lit `path`, calcule le nouveau contenu, l'écrit s'il y a lieu.
pub fn apply_file(path: &Path, render: impl FnOnce(Option<&[u8]>) -> Render) -> Outcome {
    apply_file_as(path, BACKUP_SUFFIX, render)
}

/// `apply_file` avec un autre suffixe de copie de sûreté.
pub fn apply_file_as(path: &Path, suffix: &str, render: impl FnOnce(Option<&[u8]>) -> Render) -> Outcome {
    let current = match crate::smartconfig::backup::read_current(path) {
        Ok(c) => c,
        Err(e) => return Outcome::Skipped(format!("{} : {e}", path.display())),
    };
    match render(current.as_deref()) {
        Ok(Some(bytes)) if current.as_deref() == Some(bytes.as_slice()) => Outcome::AlreadyMapped(path.to_path_buf()),
        Ok(Some(bytes)) => match write_with_backup_as(path, &bytes, suffix) {
            Ok(()) => Outcome::Written(path.to_path_buf()),
            Err(e) => Outcome::Skipped(format!("{} : {e}", path.display())),
        },
        Ok(None) => Outcome::AlreadyMapped(path.to_path_buf()),
        Err(e) => Outcome::Skipped(format!("{} : {e}", path.display())),
    }
}

/// Dossier de configuration tel que SmartConfig le trouve (Windows et Linux).
fn config_root(profile_id: &str, install: &Install) -> Result<PathBuf, String> {
    let adapter = adapters::by_id(profile_id).ok_or("émulateur sans adaptateur")?;
    crate::smartconfig::platform::locate(adapter.as_ref(), install).map(|l| l.config_root)
}

/// Prépare les manettes pour l'émulateur `profile_id` (profil de lancement). `pads` : manettes
/// vues par l'interface au moment du clic sur Jouer. N'échoue jamais : un émulateur qui ne
/// peut pas être préparé se lance comme avant.
pub fn prepare(profile_id: &str, exe: &Path, version: Option<String>, pads: Option<u32>) -> Vec<Outcome> {
    let players = players(pads);
    if players == 0 {
        return Vec::new();
    }
    let install = Install { profile_id: profile_id.into(), exe: exe.to_path_buf(), version, core: None };
    let root = |id: &str| config_root(id, &install);
    match profile_id {
        "pcsx2" | "duckstation" => {
            let kind = if profile_id == "pcsx2" { sdl_ini::Kind::Pcsx2 } else { sdl_ini::Kind::DuckStation };
            match root(profile_id) {
                Ok(r) => vec![apply_file(&kind.settings_path(&r), |cur| sdl_ini::render(kind, cur, players))],
                Err(e) => vec![Outcome::Skipped(e)],
            }
        }
        // XInput : Windows seulement (sous Linux, les noms de manettes SDL de Dolphin varient)
        "dolphin" if cfg!(windows) => match root("dolphin") {
            Ok(r) if r.join("Config").is_dir() => {
                let config = r.join("Config");
                vec![
                    apply_file(&config.join("GCPadNew.ini"), |cur| dolphin::render_gcpad(cur, players)),
                    apply_file(&config.join("WiimoteNew.ini"), dolphin::render_wiimote),
                ]
            }
            Ok(_) => vec![Outcome::Skipped("Dolphin pas encore ouvert une fois".into())],
            Err(e) => vec![Outcome::Skipped(e)],
        },
        "rpcs3" if cfg!(windows) => match root("rpcs3") {
            Ok(r) => {
                let dir = r.join("input_configs");
                let active = std::fs::read(dir.join("active_input_configurations.yml")).ok();
                if !rpcs3::uses_default_config(active.as_deref()) {
                    return vec![Outcome::Skipped("RPCS3 : configuration de manettes personnalisée active".into())];
                }
                vec![apply_file(&dir.join("global").join("Default.yml"), |cur| rpcs3::render(cur, players))]
            }
            Err(e) => vec![Outcome::Skipped(e)],
        },
        "cemu" if cfg!(windows) => match cemu::locate(exe, std::env::var_os("APPDATA").map(PathBuf::from)) {
            Ok(r) => vec![apply_file(&r.join("controllerProfiles").join("controller0.xml"), cemu::render)],
            Err(e) => vec![Outcome::Skipped(e)],
        },
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joueurs_selon_les_manettes_vues() {
        assert_eq!(players(Some(0)), 0);
        assert_eq!(players(Some(1)), 1);
        assert_eq!(players(Some(4)), 2);
        assert_eq!(players(None), 1);
    }

    #[test]
    fn copie_de_surete_une_seule_fois_et_rien_sans_changement() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Config").join("pad.ini");
        // fichier absent : créé, sans copie
        assert_eq!(apply_file(&path, |_| Ok(Some(b"v1".to_vec()))), Outcome::Written(path.clone()));
        assert!(!backup_path(&path).exists());
        // première modification : copie de l'état d'avant
        assert_eq!(apply_file(&path, |_| Ok(Some(b"v2".to_vec()))), Outcome::Written(path.clone()));
        assert_eq!(std::fs::read(backup_path(&path)).unwrap(), b"v1");
        // la copie garde la version d'avant iBox
        apply_file(&path, |_| Ok(Some(b"v3".to_vec())));
        assert_eq!(std::fs::read(backup_path(&path)).unwrap(), b"v1");
        assert_eq!(std::fs::read(&path).unwrap(), b"v3");
        // déjà associé, ou contenu identique : rien n'est écrit
        assert_eq!(apply_file(&path, |_| Ok(None)), Outcome::AlreadyMapped(path.clone()));
        assert_eq!(apply_file(&path, |c| Ok(c.map(<[u8]>::to_vec))), Outcome::AlreadyMapped(path.clone()));
        assert!(matches!(apply_file(&path, |_| Err("non".into())), Outcome::Skipped(_)));
    }

    #[test]
    fn aucun_effet_sans_manette_ni_pour_un_emulateur_autonome() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("pcsx2-qt.exe");
        assert!(prepare("pcsx2", &exe, None, Some(0)).is_empty());
        assert!(prepare("retroarch", &exe, None, Some(1)).is_empty());
        assert!(prepare("ppsspp", &exe, None, Some(1)).is_empty());
        // (pas d'essai de `prepare` avec une manette : la localisation lirait les vrais dossiers
        // de l'utilisateur, Documents\PCSX2 compris ; les rendus sont testés par émulateur)
    }
}
