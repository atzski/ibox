//! Émulateurs inconnus (profil « Personnalisé ») ou sans règle vérifiée, et jeux PC absents du
//! manifeste : à la fin d'une partie, les fichiers modifiés pendant la partie dans quelques
//! dossiers probables deviennent des **candidats**, que le joueur confirme ou écarte sur la fiche.
//! Rien n'est copié ni restauré sans cette confirmation. Les emplacements confirmés ou ajoutés à
//! la main sont gardés par jeu (`saves/<id>/regles.json`).

use super::GameInfo;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub path: String,
    pub size: u64,
    pub modified: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct GameRules {
    /// Emplacements confirmés ou ajoutés par le joueur.
    pub added: Vec<String>,
    /// Fichiers vus changer pendant une partie, à confirmer.
    pub candidates: Vec<Candidate>,
    /// Candidats écartés par le joueur (jamais reproposés).
    pub dismissed: Vec<String>,
}

const FILE: &str = "regles.json";

pub fn load(game_root: &Path) -> GameRules {
    std::fs::read(game_root.join(FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn store(game_root: &Path, r: &GameRules) -> Result<(), String> {
    std::fs::create_dir_all(game_root).map_err(|e| e.to_string())?;
    std::fs::write(game_root.join(FILE), serde_json::to_vec_pretty(r).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// Fichiers jamais pris pour une sauvegarde (réglages, journaux, programmes, images).
const SKIP_EXT: &[&str] = &["log", "ini", "cfg", "toml", "json", "xml", "txt", "yml", "yaml", "dll", "exe", "so", "pdb", "tmp", "lock", "png", "jpg", "jpeg", "bmp", "mp4", "webm", "db-journal", "ibox-tmp"];
/// Dossiers de caches, journaux, captures et états rapides.
const SKIP_DIRS: &[&str] = &["cache", "caches", "shadercache", "shaders", "shader", "logs", "log", "screenshots", "screenshot", "states", "savestates", "crash", "crashes", "crashdumps", "gpucache", "dxcache", "webcache", "temp", "tmp", "updates"];
const MAX_SIZE: u64 = 64 * 1024 * 1024;
const MAX_VISITED: usize = 20_000;
const MAX_CANDIDATES: usize = 8;

fn skipped_dir(name: &str) -> bool {
    let n = name.to_lowercase();
    SKIP_DIRS.contains(&n.as_str()) || n.starts_with("shader") || n.ends_with("cache")
}

fn skipped_file(p: &Path) -> bool {
    let name = p.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    SKIP_EXT.contains(&ext.as_str()) || name.ends_with(".ibox-tmp") || name.starts_with('.')
}

/// Dossiers où chercher, avec leur profondeur.
pub fn roots(g: &GameInfo) -> Vec<(PathBuf, usize)> {
    let mut out: Vec<(PathBuf, usize)> = Vec::new();
    if let Some(d) = g.rom.as_deref().and_then(Path::parent) {
        out.push((d.to_path_buf(), 1));
    }
    if let Some(d) = g.exe.as_deref().and_then(Path::parent) {
        out.push((d.to_path_buf(), 6));
    }
    if let Some(d) = &g.install_dir {
        out.push((d.clone(), 6));
    }
    let mut names: Vec<String> = Vec::new();
    names.extend(g.exe.as_deref().and_then(Path::file_stem).map(|s| s.to_string_lossy().to_string()));
    names.extend(g.emulator_name.clone());
    if g.is_pc() {
        names.push(g.title.clone());
    }
    names.retain(|n| n.trim().len() >= 2);
    let home = crate::paths::home();
    let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
    let mut bases: Vec<PathBuf> = [env("APPDATA"), env("LOCALAPPDATA"), crate::paths::documents(), crate::paths::documents().map(|d| d.join("My Games"))].into_iter().flatten().collect();
    if let Some(h) = &home {
        bases.push(h.join(".local").join("share"));
        bases.push(h.join(".config"));
    }
    for base in &bases {
        for n in &names {
            for variant in [n.clone(), n.to_lowercase()] {
                let p = base.join(&variant);
                if p.is_dir() && !out.iter().any(|(o, _)| *o == p) {
                    out.push((p, 6));
                }
            }
        }
    }
    // jeux PC : éditeur\jeu dans LocalLow, et « Parties enregistrées »
    if g.is_pc() {
        if let Some(h) = &home {
            out.push((h.join("AppData").join("LocalLow"), 3));
            out.push((h.join("Saved Games"), 3));
        }
    }
    out.retain(|(p, _)| p.is_dir() && p.components().count() > 2);
    out
}

/// Fichiers modifiés depuis `since` (secondes Unix) dans ces dossiers, les plus récents d'abord.
pub fn changed_since(roots: &[(PathBuf, usize)], since: i64, exclude: &[PathBuf]) -> Vec<Candidate> {
    let mut found: Vec<(i64, PathBuf, u64)> = Vec::new();
    let mut visited = 0;
    for (root, depth) in roots {
        let walker = walkdir::WalkDir::new(root).max_depth(*depth).into_iter().filter_entry(|e| {
            !(e.file_type().is_dir() && e.depth() > 0 && skipped_dir(&e.file_name().to_string_lossy())) && !exclude.iter().any(|x| e.path().starts_with(x))
        });
        for e in walker.flatten() {
            visited += 1;
            if visited > MAX_VISITED {
                break;
            }
            if !e.file_type().is_file() || skipped_file(e.path()) {
                continue;
            }
            let Ok(meta) = e.metadata() else { continue };
            let Some(t) = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64) else { continue };
            if t >= since && meta.len() > 0 && meta.len() <= MAX_SIZE && !found.iter().any(|(_, p, _)| p == e.path()) {
                found.push((t, e.into_path(), meta.len()));
            }
        }
    }
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found
        .into_iter()
        .take(MAX_CANDIDATES)
        .map(|(t, p, size)| Candidate { path: p.display().to_string(), size, modified: Some(crate::library::time::iso_from_unix(t)) })
        .collect()
}

/// Sauvegardes reconnues seules (sans confirmation) : fichiers changés depuis `since` sous un
/// emplacement connu de l'émulateur (`rules::patterns`), ramenés à la sauvegarde du jeu.
/// Plus de 3 sauvegardes différentes : ambigu, rien n'est rendu (le joueur confirmera).
pub fn known_changed(patterns: &[super::rules::Pattern], since: i64) -> Vec<PathBuf> {
    let mut units: Vec<PathBuf> = Vec::new();
    let mut visited = 0;
    for p in patterns {
        for e in walkdir::WalkDir::new(&p.base).max_depth(p.parts.len() + 8).into_iter().flatten() {
            visited += 1;
            if visited > MAX_VISITED {
                break;
            }
            if !e.file_type().is_file() {
                continue;
            }
            let fresh = e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).is_some_and(|d| d.as_secs() as i64 >= since);
            if let Some(u) = fresh.then(|| p.unit(e.path())).flatten() {
                if !units.contains(&u) {
                    units.push(u);
                }
            }
        }
    }
    if units.len() > 3 {
        return Vec::new();
    }
    units
}

/// Ajoute de nouveaux candidats (sans ceux déjà confirmés ou écartés).
pub fn merge_candidates(r: &mut GameRules, fresh: Vec<Candidate>) -> bool {
    let mut changed = false;
    for c in fresh {
        let known = r.added.iter().chain(r.dismissed.iter()).any(|p| Path::new(&c.path).starts_with(p));
        if known {
            continue;
        }
        r.candidates.retain(|o| o.path != c.path);
        r.candidates.insert(0, c);
        changed = true;
    }
    r.candidates.truncate(MAX_CANDIDATES);
    changed
}

/// Un emplacement choisi par le joueur est-il acceptable ? (pas la racine d'un disque, ni son
/// dossier personnel entier, ni le dossier des données d'iBox, ni un dossier énorme)
pub fn acceptable(path: &Path, ibox_data: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err("Emplacement introuvable.".into());
    }
    if path.components().count() <= 2 || crate::paths::home().is_some_and(|h| h == path || h.starts_with(path)) || path.starts_with(ibox_data) {
        return Err("Cet emplacement est trop large pour une sauvegarde.".into());
    }
    if path.is_dir() {
        let mut n = 0;
        let mut size = 0u64;
        for e in walkdir::WalkDir::new(path).into_iter().flatten() {
            n += 1;
            size += e.metadata().map(|m| if m.is_file() { m.len() } else { 0 }).unwrap_or(0);
            if n > 5_000 || size > 2 * 1024 * 1024 * 1024 {
                return Err("Ce dossier est trop gros pour une sauvegarde.".into());
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fichiers_changes_pendant_la_partie() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("saves")).unwrap();
        std::fs::create_dir_all(d.path().join("shadercache")).unwrap();
        let since = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64 - 1;
        std::fs::write(d.path().join("saves").join("jeu.dat"), b"x").unwrap();
        std::fs::write(d.path().join("settings.ini"), b"x").unwrap();
        std::fs::write(d.path().join("shadercache").join("a.bin"), b"x").unwrap();
        let c = changed_since(&[(d.path().to_path_buf(), 6)], since, &[]);
        assert_eq!(c.len(), 1, "{c:?}");
        assert!(c[0].path.ends_with("jeu.dat"));
        // trop vieux
        assert!(changed_since(&[(d.path().to_path_buf(), 6)], since + 3600, &[]).is_empty());

        let mut r = GameRules { dismissed: vec![d.path().join("saves").display().to_string()], ..Default::default() };
        assert!(!merge_candidates(&mut r, c), "dossier écarté par le joueur");
    }

    #[test]
    fn emplacements_trop_larges_refuses() {
        let d = tempfile::tempdir().unwrap();
        assert!(acceptable(Path::new(if cfg!(windows) { "C:\\" } else { "/" }), d.path()).is_err());
        assert!(acceptable(&d.path().join("absent"), Path::new("/nulle-part")).is_err());
        std::fs::write(d.path().join("a.sav"), b"x").unwrap();
        assert!(acceptable(&d.path().join("a.sav"), Path::new("/nulle-part")).is_ok());
        assert!(acceptable(&d.path().join("a.sav"), d.path()).is_err(), "dans les données d'iBox");
    }
}
