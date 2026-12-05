//! Copies de sauvegardes dans le dossier des données d'iBox :
//! `saves/<id du jeu>/<horodatage>/` + `copie.json` (date, appareil, taille, raison, éléments).
//! Les originaux ne sont modifiés que par `restore`, jamais pendant une partie, et toujours
//! après une copie de la sauvegarde actuelle.

use super::{SaveItem, Shape};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Pourquoi une copie a été faite.
#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    /// À la fin d'une partie.
    Auto,
    /// « Faire une copie maintenant ».
    Manual,
    /// Sauvegarde ajoutée par le joueur.
    Added,
    /// Sauvegarde remplacée par une restauration.
    BeforeRestore,
    /// Copie d'avant la 1.0.60 (`save-backups`), sans chemins d'origine.
    Legacy,
    /// Copie d'un autre appareil gardée ici (« Garder les deux » d'un conflit).
    OtherDevice,
}

impl Reason {
    /// Copie de sûreté, gardée à part des copies ordinaires (jamais repoussée par elles).
    pub fn kept_apart(self) -> bool {
        matches!(self, Reason::BeforeRestore | Reason::OtherDevice)
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CopiedItem {
    /// Chemin dans la copie, relatif à son dossier.
    pub stored: String,
    /// Emplacement d'origine (où une restauration la remet).
    pub original: String,
    pub folder: bool,
    pub shape: Shape,
    pub source: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Copy {
    /// Nom du dossier de la copie (identifiant).
    #[serde(default)]
    pub id: String,
    pub date: String,
    pub device: String,
    pub size: u64,
    pub reason: Reason,
    pub items: Vec<CopiedItem>,
    /// Empreinte des sauvegardes copiées (chemin, taille, date) : une partie qui n'a rien
    /// sauvegardé ne refait pas de copie.
    #[serde(default)]
    pub fingerprint: String,
    /// Empreinte du contenu (SHA-256, indépendante des chemins) : la même sauvegarde a la même
    /// empreinte sur tous les appareils (synchronisation, lot 2).
    #[serde(default)]
    pub content: String,
}

/// Réglages des copies (`saves/settings.json`).
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Copies gardées par jeu (automatiques, manuelles et ajouts).
    pub keep: usize,
    /// Copie automatique à la fin d'une partie.
    pub auto: bool,
    /// Dossier de synchronisation choisi par le joueur (Google Drive, OneDrive, Dropbox,
    /// Syncthing…), ou aucun.
    pub sync_dir: Option<String>,
    /// Synchronisation par Google Drive en direct (dossier `saves/drive`, saves/drive.rs).
    pub drive: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { keep: 3, auto: true, sync_dir: None, drive: false }
    }
}

/// Copies « avant restauration » gardées par jeu, à part des autres.
pub const KEEP_BEFORE_RESTORE: usize = 3;
pub const KEEP_MAX: usize = 5;

pub fn load_settings(root: &Path) -> Settings {
    let s: Settings = std::fs::read(root.join("settings.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    Settings { keep: s.keep.clamp(1, KEEP_MAX), ..s }
}

pub fn save_settings(root: &Path, s: Settings) -> Result<Settings, String> {
    let s = Settings { keep: s.keep.clamp(1, KEEP_MAX), ..s };
    std::fs::create_dir_all(root).map_err(|e| e.to_string())?;
    std::fs::write(root.join("settings.json"), serde_json::to_vec_pretty(&s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(s)
}

/// Empreinte d'une liste de sauvegardes : chemins, tailles et dates.
pub fn fingerprint(items: &[SaveItem]) -> String {
    let mut parts: Vec<String> = items.iter().map(|s| format!("{}|{}|{}", s.path, s.size, s.modified.as_deref().unwrap_or(""))).collect();
    parts.sort();
    format!("{:016x}", fnv(parts.join("\n").as_bytes()))
}

/// Empreinte du contenu de sauvegardes (fichiers ou dossiers), sans tenir compte de leurs noms
/// ni de leur emplacement : un `.srm` nommé autrement sur le Steam Deck a la même empreinte.
pub fn content_hash(paths: &[PathBuf]) -> String {
    use sha2::{Digest, Sha256};
    let hex = |d: &[u8]| d.iter().map(|b| format!("{b:02x}")).collect::<String>();
    let mut parts: Vec<String> = paths
        .iter()
        .map(|p| {
            let mut h = Sha256::new();
            if p.is_dir() {
                let mut files: Vec<PathBuf> = walkdir::WalkDir::new(p).into_iter().flatten().filter(|e| e.file_type().is_file()).map(|e| e.into_path()).collect();
                files.sort();
                for f in files {
                    let rel = f.strip_prefix(p).unwrap_or(&f).to_string_lossy().replace('\\', "/");
                    h.update(rel.as_bytes());
                    h.update([0]);
                    h.update(std::fs::read(&f).unwrap_or_default());
                }
            } else {
                h.update(std::fs::read(p).unwrap_or_default());
            }
            hex(h.finalize().as_slice())
        })
        .collect();
    parts.sort();
    hex(Sha256::digest(parts.join("\n").as_bytes()).as_slice())
}

fn fnv(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf29ce484222325u64, |h, b| (h ^ *b as u64).wrapping_mul(0x100000001b3))
}

pub fn copy_tree(src: &Path, dst: &Path) -> std::io::Result<()> {
    if src.is_dir() {
        for e in walkdir::WalkDir::new(src) {
            let e = e?;
            let rel = e.path().strip_prefix(src).unwrap_or(Path::new(""));
            let target = dst.join(rel);
            if e.file_type().is_dir() {
                std::fs::create_dir_all(&target)?;
            } else {
                if let Some(p) = target.parent() {
                    std::fs::create_dir_all(p)?;
                }
                std::fs::copy(e.path(), &target)?;
            }
        }
        Ok(())
    } else {
        if let Some(p) = dst.parent() {
            std::fs::create_dir_all(p)?;
        }
        std::fs::copy(src, dst).map(|_| ())
    }
}

/// Nom de dossier d'une nouvelle copie (horodatage local de la machine, unique).
fn new_id(game_root: &Path, date: &str) -> String {
    let stamp: String = date.replace([':', '-'], "").replace('T', "-").chars().take(15).collect();
    let mut id = stamp.clone();
    let mut n = 2;
    while game_root.join(&id).exists() {
        id = format!("{stamp}-{n}");
        n += 1;
    }
    id
}

/// Copie les sauvegardes `items` dans `game_root`. Une copie inachevée est effacée.
pub fn make_copy(game_root: &Path, items: &[SaveItem], reason: Reason, date: &str, device: &str) -> Result<Copy, String> {
    if items.is_empty() {
        return Err("Aucune sauvegarde trouvée pour ce jeu.".into());
    }
    let id = new_id(game_root, date);
    let dir = game_root.join(&id);
    let mut copied = Vec::new();
    let result = (|| {
        for (i, s) in items.iter().enumerate() {
            let name = Path::new(&s.path).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "sauvegarde".into());
            let stored = format!("{i}/{name}");
            copy_tree(Path::new(&s.path), &dir.join(&stored)).map_err(|e| format!("copie impossible de {} : {e}", s.path))?;
            copied.push(CopiedItem { stored, original: s.path.clone(), folder: s.folder, shape: s.shape, source: s.source.clone() });
        }
        let stored: Vec<PathBuf> = copied.iter().map(|c| dir.join(&c.stored)).collect();
        let copy = Copy {
            id: id.clone(),
            date: date.into(),
            device: device.into(),
            size: super::size_of(&dir),
            reason,
            items: copied.clone(),
            fingerprint: fingerprint(items),
            content: content_hash(&stored),
        };
        std::fs::write(dir.join("copie.json"), serde_json::to_vec_pretty(&copy).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        Ok(copy)
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&dir);
    }
    result
}

/// Range dans l'historique de ce jeu une copie venue d'un autre appareil (« Garder les deux ») :
/// `copy.items` donne déjà les emplacements d'ici (`sync::targets`), la copie peut donc être
/// remise plus tard comme une autre. Raison « autre appareil », gardée à part. Rien n'est
/// remplacé dans les sauvegardes du jeu.
pub fn import_copy(game_root: &Path, src: &Path, copy: &Copy) -> Result<Copy, String> {
    std::fs::create_dir_all(game_root).map_err(|e| e.to_string())?;
    let id = new_id(game_root, &copy.date);
    let tmp = game_root.join(format!(".{id}.partial"));
    let _ = std::fs::remove_dir_all(&tmp);
    let result = (|| {
        for it in &copy.items {
            copy_tree(&src.join(&it.stored), &tmp.join(&it.stored)).map_err(|e| format!("copie impossible de {} : {e}", it.stored))?;
        }
        if src.join(CAPTURE).is_file() {
            let _ = std::fs::copy(src.join(CAPTURE), tmp.join(CAPTURE));
        }
        let kept = Copy { id: id.clone(), reason: Reason::OtherDevice, fingerprint: String::new(), size: super::size_of(&tmp), ..copy.clone() };
        std::fs::write(tmp.join("copie.json"), serde_json::to_vec_pretty(&kept).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, game_root.join(&id)).map_err(|e| e.to_string())?;
        Ok(kept)
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&tmp);
    }
    result
}

/// Image du jeu jointe à une copie (miniature JPEG), si l'émulateur ou iBox en avait une.
pub const CAPTURE: &str = "capture.jpg";

/// Copies d'un jeu, la plus récente d'abord ; `legacy` : ancien dossier `save-backups/<id>`.
pub fn list(game_root: &Path, legacy: Option<&Path>) -> Vec<Copy> {
    let mut out: Vec<Copy> = std::fs::read_dir(game_root)
        .map(|d| {
            d.flatten()
                .filter(|e| e.path().is_dir())
                .filter_map(|e| {
                    let mut c: Copy = serde_json::from_slice(&std::fs::read(e.path().join("copie.json")).ok()?).ok()?;
                    c.id = e.file_name().to_string_lossy().to_string();
                    Some(c)
                })
                .collect()
        })
        .unwrap_or_default();
    if let Some(old) = legacy {
        if let Ok(d) = std::fs::read_dir(old) {
            for e in d.flatten().filter(|e| e.path().is_dir()) {
                let name = e.file_name().to_string_lossy().to_string();
                // 20261107-100000 → 2026-11-07T10:00:00Z
                let date = if name.len() >= 15 {
                    format!("{}-{}-{}T{}:{}:{}Z", &name[0..4], &name[4..6], &name[6..8], &name[9..11], &name[11..13], &name[13..15])
                } else {
                    name.clone()
                };
                out.push(Copy {
                    id: format!("legacy:{name}"),
                    date,
                    device: String::new(),
                    size: super::size_of(&e.path()),
                    reason: Reason::Legacy,
                    items: Vec::new(),
                    fingerprint: String::new(),
                    content: String::new(),
                });
            }
        }
    }
    out.sort_by(|a, b| b.date.cmp(&a.date).then(b.id.cmp(&a.id)));
    out
}

/// Garde les `keep` copies les plus récentes (et `KEEP_BEFORE_RESTORE` copies de sûreté).
pub fn prune(game_root: &Path, keep: usize) {
    let copies = list(game_root, None);
    let (apart, normal): (Vec<&Copy>, Vec<&Copy>) = copies.iter().partition(|c| c.reason.kept_apart());
    let (safety, others): (Vec<&Copy>, Vec<&Copy>) = apart.into_iter().partition(|c| c.reason == Reason::BeforeRestore);
    for c in normal.into_iter().skip(keep).chain(safety.into_iter().skip(KEEP_BEFORE_RESTORE)).chain(others.into_iter().skip(KEEP_BEFORE_RESTORE)) {
        let _ = std::fs::remove_dir_all(game_root.join(&c.id));
    }
}

/// Dossier d'une copie, si l'identifiant est un simple nom de dossier existant.
pub fn copy_dir(game_root: &Path, legacy: &Path, id: &str) -> Result<PathBuf, String> {
    let (root, name) = match id.strip_prefix("legacy:") {
        Some(n) => (legacy, n),
        None => (game_root, id),
    };
    let ok = !name.is_empty() && !name.starts_with('.') && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    let dir = root.join(name);
    if !ok || !dir.is_dir() {
        return Err("Copie introuvable.".into());
    }
    Ok(dir)
}

pub fn read_copy(dir: &Path) -> Result<Copy, String> {
    serde_json::from_slice(&std::fs::read(dir.join("copie.json")).map_err(|_| "Cette copie ne peut pas être remise (copie d'une ancienne version d'iBox).".to_string())?).map_err(|e| e.to_string())
}

/// Remet un élément d'une copie à sa place : écrit à côté, puis remplace d'un coup.
pub fn put_back(copy_dir: &Path, it: &CopiedItem) -> Result<(), String> {
    let src = copy_dir.join(&it.stored);
    if !src.exists() {
        return Err(format!("élément manquant dans la copie : {}", it.stored));
    }
    let target = PathBuf::from(&it.original);
    let parent = target.parent().ok_or("emplacement invalide")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let name = target.file_name().ok_or("emplacement invalide")?.to_string_lossy().to_string();
    let tmp = parent.join(format!("{name}.ibox-tmp"));
    let old = parent.join(format!("{name}.ibox-old"));
    let _ = if tmp.is_dir() { std::fs::remove_dir_all(&tmp) } else { std::fs::remove_file(&tmp) };
    copy_tree(&src, &tmp).map_err(|e| format!("écriture impossible : {e}"))?;
    if target.is_dir() {
        let _ = std::fs::remove_dir_all(&old);
        std::fs::rename(&target, &old).map_err(|e| format!("remplacement impossible (fichier ouvert ?) : {e}"))?;
        if let Err(e) = std::fs::rename(&tmp, &target) {
            let _ = std::fs::rename(&old, &target);
            return Err(format!("remplacement impossible : {e}"));
        }
        let _ = std::fs::remove_dir_all(&old);
    } else {
        std::fs::rename(&tmp, &target).map_err(|e| format!("remplacement impossible (fichier ouvert ?) : {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn save(p: &Path, shape: Shape) -> SaveItem {
        super::super::item(p, "Essai", shape)
    }

    #[test]
    fn copies_gardees_et_restauration() {
        let data = tempfile::tempdir().unwrap();
        let game = tempfile::tempdir().unwrap();
        let file = game.path().join("Jeu.srm");
        std::fs::write(&file, b"v1").unwrap();
        let root = data.path().join("1");
        for day in 1..=5 {
            make_copy(&root, &[save(&file, Shape::Game)], Reason::Auto, &format!("2026-12-0{day}T10:00:00"), "PC").unwrap();
        }
        make_copy(&root, &[save(&file, Shape::Game)], Reason::BeforeRestore, "2026-12-06T10:00:00", "PC").unwrap();
        prune(&root, 3);
        let l = list(&root, None);
        assert_eq!(l.len(), 4, "3 copies + 1 copie de sûreté");
        assert_eq!(l[0].reason, Reason::BeforeRestore);
        assert_eq!(l[1].date, "2026-12-05T10:00:00");
        assert_eq!(l[1].device, "PC");

        // restauration : la copie remet l'ancien contenu
        std::fs::write(&file, b"v2").unwrap();
        let dir = copy_dir(&root, data.path(), &l[1].id).unwrap();
        let c = read_copy(&dir).unwrap();
        put_back(&dir, &c.items[0]).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"v1");
        assert!(copy_dir(&root, data.path(), "../1").is_err());
    }

    #[test]
    fn copie_d_un_autre_appareil_gardee_a_part() {
        let data = tempfile::tempdir().unwrap();
        let game = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let file = game.path().join("Jeu.srm");
        std::fs::write(&file, b"ici").unwrap();
        let root = data.path().join("1");
        for day in 1..=4 {
            make_copy(&root, &[save(&file, Shape::Game)], Reason::Auto, &format!("2026-12-0{day}T10:00:00Z"), "PC").unwrap();
        }
        // copie du Deck, plus ancienne que toutes celles d'ici
        std::fs::create_dir_all(other.path().join("0")).unwrap();
        std::fs::write(other.path().join("0/Jeu.srm"), b"deck").unwrap();
        std::fs::write(other.path().join(CAPTURE), b"jpg").unwrap();
        let deck = Copy {
            id: "20261130-090000-Deck".into(),
            date: "2026-11-30T09:00:00Z".into(),
            device: "Deck".into(),
            size: 4,
            reason: Reason::Auto,
            items: vec![CopiedItem { stored: "0/Jeu.srm".into(), original: file.display().to_string(), folder: false, shape: Shape::Game, source: "Essai".into() }],
            fingerprint: "x".into(),
            content: "deck".into(),
        };
        let kept = import_copy(&root, other.path(), &deck).unwrap();
        assert_eq!((kept.reason, kept.device.as_str(), kept.content.as_str()), (Reason::OtherDevice, "Deck", "deck"));
        // la sauvegarde d'ici n'a pas bougé ; la copie est remise comme une autre
        assert_eq!(std::fs::read(&file).unwrap(), b"ici");
        assert!(root.join(&kept.id).join(CAPTURE).is_file());
        prune(&root, 3);
        let l = list(&root, None);
        assert_eq!(l.len(), 4, "3 copies d'ici + la copie du Deck, jamais repoussée");
        let dir = copy_dir(&root, data.path(), &kept.id).unwrap();
        put_back(&dir, &read_copy(&dir).unwrap().items[0]).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"deck");
        assert!(!root.read_dir().unwrap().flatten().any(|e| e.file_name().to_string_lossy().ends_with(".partial")));
    }

    #[test]
    fn dossier_remplace_en_entier() {
        let data = tempfile::tempdir().unwrap();
        let game = tempfile::tempdir().unwrap();
        let folder = game.path().join("ULES00151");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("DATA.BIN"), b"a").unwrap();
        let c = make_copy(data.path(), &[save(&folder, Shape::Game)], Reason::Manual, "2026-12-04T09:00:00", "PC").unwrap();
        std::fs::write(folder.join("EN-TROP.BIN"), b"b").unwrap();
        put_back(&data.path().join(&c.id), &c.items[0]).unwrap();
        assert!(folder.join("DATA.BIN").is_file());
        assert!(!folder.join("EN-TROP.BIN").exists());
        assert!(!game.path().join("ULES00151.ibox-old").exists());
    }

    #[test]
    fn empreinte_stable() {
        let game = tempfile::tempdir().unwrap();
        let file = game.path().join("a.sav");
        std::fs::write(&file, b"x").unwrap();
        let a = fingerprint(&[save(&file, Shape::Game)]);
        assert_eq!(a, fingerprint(&[save(&file, Shape::Game)]));
        std::fs::write(&file, b"xy").unwrap();
        assert_ne!(a, fingerprint(&[save(&file, Shape::Game)]));
    }
}
