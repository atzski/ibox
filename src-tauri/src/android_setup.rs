//! Assistant de premier démarrage sur Android (docs/ANDROID.md §24) : écran d'accueil de la
//! console, autorisation d'installer des applications (plugin `ibox-setup`) et arborescence
//! d'iBox sur le stockage choisi (Roms, BIOS, Media, Saves, un dossier par console).
//!
//! L'arborescence ne remplace jamais rien : un dossier qui existe déjà sous un nom connu
//! (« ROMs », « bios », « psx »…) est repris tel quel, seuls les dossiers absents sont créés.
//! Version d'essai sur PC : tout est créé dans un bac à sable des données d'iBox Essai, jamais à
//! la racine des disques du PC.

use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::AppHandle;
use tauri_plugin_ibox_android::setup::{IboxSetupExt, SetupStatus};

async fn blocking<T: Send + 'static>(app: AppHandle, f: impl FnOnce(&AppHandle) -> tauri_plugin_ibox_android::Result<T> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || f(&app).map_err(|e| e.to_string())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn android_setup_status(app: AppHandle) -> Result<SetupStatus, String> {
    blocking(app, |a| a.ibox_setup().status()).await
}

/// Rôle « Accueil » (dialogue d'Android) ; répond au retour dans iBox.
#[tauri::command]
pub async fn android_setup_home(app: AppHandle) -> Result<SetupStatus, String> {
    blocking(app, |a| a.ibox_setup().request_home()).await
}

/// Page « Application d'accueil » d'Android (changer d'accueil, revenir à celui d'origine).
#[tauri::command]
pub async fn android_setup_home_settings(app: AppHandle) -> Result<SetupStatus, String> {
    blocking(app, |a| a.ibox_setup().home_settings()).await
}

/// Page « Installer des applis inconnues » pour iBox.
#[tauri::command]
pub async fn android_setup_install(app: AppHandle) -> Result<SetupStatus, String> {
    blocking(app, |a| a.ibox_setup().request_install()).await
}

// ——— Arborescence ———

/// Rôle d'un dossier de l'arborescence.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TreeKind {
    Roms,
    Bios,
    Media,
    Saves,
    /// Dossier d'une console dans Roms.
    Console,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeEntry {
    pub kind: TreeKind,
    /// Console (dossiers de Roms).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform: Option<String>,
    pub path: String,
    /// Le dossier existait déjà (repris tel quel).
    pub exists: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreePlan {
    pub root: String,
    pub entries: Vec<TreeEntry>,
    /// Dossiers créés par cet appel (0 pour un aperçu).
    pub created: usize,
}

/// Noms reconnus pour chaque dossier principal (sans tenir compte de la casse), le premier étant
/// celui donné à un dossier créé.
const TOP: &[(TreeKind, &[&str])] = &[
    (TreeKind::Roms, &["Roms", "roms", "games", "jeux"]),
    (TreeKind::Bios, &["BIOS", "system"]),
    (TreeKind::Media, &["Media", "medias", "médias", "downloaded_media"]),
    (TreeKind::Saves, &["Saves", "sauvegardes", "savefiles"]),
];

/// Nom du dossier d'une console dans Roms : celui d'ES-DE et des lanceurs Android (`gc`, `psx`,
/// `nds`), sinon l'identifiant d'iBox s'il est reconnu par le scanner, sinon le premier nom
/// reconnu sans espace.
pub fn console_folder_name(platform: &str) -> Option<String> {
    match platform {
        "gamecube" => return Some("gc".into()),
        "ps1" => return Some("psx".into()),
        "ds" => return Some("nds".into()),
        _ => {}
    }
    let (_, f) = crate::scanner::formats::table().iter().find(|(id, _)| id == platform)?;
    if f.folder_hints.iter().any(|h| h == platform) {
        return Some(platform.to_string());
    }
    f.folder_hints.iter().find(|h| !h.contains(' ')).cloned()
}

/// Sous-dossier de `dir` dont le nom (casse ignorée) est l'un de `names`.
fn find_child(dir: &Path, names: &[&str]) -> Option<PathBuf> {
    let entries = std::fs::read_dir(dir).ok()?;
    let mut children: Vec<PathBuf> = entries.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    children.sort();
    for n in names {
        let n = n.to_lowercase();
        if let Some(p) = children.iter().find(|p| p.file_name().map(|f| f.to_string_lossy().to_lowercase() == n).unwrap_or(false)) {
            return Some(p.clone());
        }
    }
    None
}

/// Dossier d'une console dans `roms` : un dossier existant reconnu par le scanner (« PSX »,
/// « PlayStation »…), sinon le nom de [`console_folder_name`].
fn console_dir(roms: &Path, platform: &str) -> Option<(PathBuf, bool)> {
    let name = console_folder_name(platform)?;
    let hints: Vec<&str> = crate::scanner::formats::table()
        .iter()
        .find(|(id, _)| id == platform)
        .map(|(_, f)| f.folder_hints.iter().map(String::as_str).collect())
        .unwrap_or_default();
    let mut names = vec![name.as_str()];
    names.extend(hints);
    if roms.is_dir() {
        if let Some(found) = find_child(roms, &names) {
            return Some((found, true));
        }
    }
    Some((roms.join(&name), false))
}

/// Plan de l'arborescence sous `root` ; `apply` crée les dossiers absents. Pur (sans Tauri) :
/// testé sous Windows.
pub fn plan_tree(root: &Path, consoles: &[String], apply: bool) -> std::io::Result<TreePlan> {
    if apply {
        std::fs::create_dir_all(root)?;
    }
    let mut entries = Vec::new();
    let mut created = 0;
    let mut roms_dir = root.join("Roms");
    for (kind, names) in TOP {
        let (path, exists) = match root.is_dir().then(|| find_child(root, names)).flatten() {
            Some(p) => (p, true),
            None => (root.join(names[0]), false),
        };
        if !exists && apply {
            std::fs::create_dir_all(&path)?;
            created += 1;
        }
        if *kind == TreeKind::Roms {
            roms_dir = path.clone();
        }
        entries.push(TreeEntry { kind: *kind, platform: None, path: path.to_string_lossy().to_string(), exists });
    }
    let mut seen = Vec::new();
    for platform in consoles {
        let Some((path, exists)) = console_dir(&roms_dir, platform) else { continue };
        if seen.contains(&path) {
            continue;
        }
        seen.push(path.clone());
        if !exists && apply {
            std::fs::create_dir_all(&path)?;
            created += 1;
        }
        entries.push(TreeEntry { kind: TreeKind::Console, platform: Some(platform.clone()), path: path.to_string_lossy().to_string(), exists });
    }
    Ok(TreePlan { root: root.to_string_lossy().to_string(), entries, created })
}

/// Version d'essai : les « volumes » sont les disques du PC ; l'arborescence va dans un bac à
/// sable des données d'iBox Essai (`essai-stockage/C/…`).
#[cfg(feature = "essai")]
fn real_root(app: &AppHandle, root: &str) -> Result<PathBuf, String> {
    use tauri::Manager;
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?.join("essai-stockage");
    if Path::new(root).starts_with(&base) {
        return Ok(PathBuf::from(root));
    }
    let rel: PathBuf = Path::new(root)
        .components()
        .filter_map(|c| match c {
            std::path::Component::Prefix(p) => Some(p.as_os_str().to_string_lossy().replace(':', "")),
            std::path::Component::Normal(n) => Some(n.to_string_lossy().to_string()),
            _ => None,
        })
        .collect();
    Ok(base.join(rel))
}

#[cfg(not(feature = "essai"))]
fn real_root(_: &AppHandle, root: &str) -> Result<PathBuf, String> {
    Ok(PathBuf::from(root))
}

/// Aperçu : ce qui sera repris et ce qui sera créé sous `root`.
#[tauri::command]
pub async fn android_setup_tree_plan(app: AppHandle, root: String, consoles: Vec<String>) -> Result<TreePlan, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = real_root(&app, &root)?;
        plan_tree(&dir, &consoles, false).map_err(|e| format!("Dossier illisible : {root} ({e})"))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Crée les dossiers absents (jamais rien d'écrasé) et répond le plan final.
#[tauri::command]
pub async fn android_setup_tree(app: AppHandle, root: String, consoles: Vec<String>) -> Result<TreePlan, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = real_root(&app, &root)?;
        plan_tree(&dir, &consoles, true).map_err(|e| format!("Impossible de créer les dossiers dans {root} : {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noms_des_consoles() {
        assert_eq!(console_folder_name("ps1").as_deref(), Some("psx"));
        assert_eq!(console_folder_name("gamecube").as_deref(), Some("gc"));
        assert_eq!(console_folder_name("snes").as_deref(), Some("snes"));
        assert_eq!(console_folder_name("megadrive").as_deref(), Some("megadrive"));
        assert_eq!(console_folder_name("inconnue"), None);
    }

    #[test]
    fn apercu_sans_rien_creer() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("Carte");
        let plan = plan_tree(&root, &["snes".into()], false).unwrap();
        assert!(!root.exists());
        assert_eq!(plan.created, 0);
        assert_eq!(plan.entries.len(), 5);
        assert!(plan.entries.iter().all(|e| !e.exists));
        assert!(plan.entries[4].path.replace('\\', "/").ends_with("Carte/Roms/snes"));
    }

    #[test]
    fn reprend_l_existant_sans_rien_ecraser() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path();
        std::fs::create_dir_all(root.join("ROMs/PSX")).unwrap();
        std::fs::write(root.join("ROMs/PSX/jeu.cue"), b"x").unwrap();
        std::fs::create_dir(root.join("bios")).unwrap();
        let consoles: Vec<String> = ["ps1", "gba", "ds"].iter().map(|s| s.to_string()).collect();
        let plan = plan_tree(root, &consoles, true).unwrap();
        let by = |k: TreeKind, p: Option<&str>| plan.entries.iter().find(|e| e.kind == k && e.platform.as_deref() == p).unwrap().clone();
        assert!(by(TreeKind::Roms, None).exists && by(TreeKind::Roms, None).path.ends_with("ROMs"));
        assert!(by(TreeKind::Bios, None).exists && by(TreeKind::Bios, None).path.ends_with("bios"));
        assert!(!by(TreeKind::Media, None).exists && root.join("Media").is_dir());
        assert!(root.join("Saves").is_dir());
        let psx = by(TreeKind::Console, Some("ps1"));
        assert!(psx.exists && psx.path.ends_with("PSX"));
        assert!(root.join("ROMs/PSX/jeu.cue").is_file());
        assert!(root.join("ROMs/gba").is_dir() && root.join("ROMs/nds").is_dir());
        // Media, Saves, gba, nds
        assert_eq!(plan.created, 4);
        // une seconde fois : tout existe, rien n'est créé
        let again = plan_tree(root, &consoles, true).unwrap();
        assert_eq!(again.created, 0);
        assert!(again.entries.iter().all(|e| e.exists));
    }
}
