//! Logiciels du PC pour les cases Application de l'accueil (docs/ANDROID.md §41) : la même case
//! qu'une application Android, qui ouvre un raccourci du menu Démarrer (Windows) ou une
//! application du bureau (`.desktop`, Linux et Steam Deck).
//!
//! Liste : les raccourcis `.lnk` / `.url` du menu Démarrer (tous les utilisateurs et le sien),
//! les fichiers `.desktop` des dossiers d'applications (système, utilisateur, Flatpak).
//! Ouverture : seulement un fichier qui existe, au chemin absolu, d'une extension connue
//! (`.lnk`, `.url`, `.exe`, `.desktop`, `.AppImage`), passé en un seul argument, sans interpréteur.

use std::path::{Path, PathBuf};

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PcApp {
    pub path: String,
    pub label: String,
}

/// Extensions qu'une case peut ouvrir.
const OPENABLE: [&str; 5] = ["lnk", "url", "exe", "desktop", "appimage"];

fn extension(path: &Path) -> Option<String> {
    path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase())
}

/// Chemin qu'une case peut ouvrir : absolu, d'une extension connue, sans retour à la ligne.
pub fn openable(path: &str) -> bool {
    let p = Path::new(path);
    path.len() <= 1024 && !path.contains(['\n', '\r', '\0']) && p.is_absolute() && extension(p).is_some_and(|e| OPENABLE.contains(&e.as_str()))
}

/// Raccourci qui n'est pas un logiciel à ouvrir (désinstaller, aide, notes de version…).
pub fn noise(label: &str) -> bool {
    let l = label.to_lowercase();
    ["uninstall", "désinstaller", "desinstaller", "readme", "lisez-moi", "release notes", "notes de version", "license", "licence", "help", "aide ", "documentation", "website", "site web"]
        .iter()
        .any(|w| l.contains(w))
}

/// Nom d'une application dans un fichier `.desktop` : `Name[fr]`, sinon `Name`. `None` : à ne pas
/// montrer (pas une application, cachée, sans nom).
pub fn parse_desktop(text: &str) -> Option<String> {
    let mut in_entry = false;
    let (mut name, mut name_fr, mut app) = (None, None, false);
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            in_entry = line == "[Desktop Entry]";
            continue;
        }
        if !in_entry {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else { continue };
        match k.trim() {
            "Type" => app = v.trim() == "Application",
            "NoDisplay" | "Hidden" if v.trim().eq_ignore_ascii_case("true") => return None,
            "Name" => name = Some(v.trim().to_string()),
            "Name[fr]" => name_fr = Some(v.trim().to_string()),
            _ => {}
        }
    }
    let n = name_fr.or(name)?;
    (app && !n.is_empty()).then_some(n)
}

/// Fichiers d'un dossier, sous-dossiers compris (4 niveaux au plus).
fn walk(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            if depth < 4 {
                walk(&p, depth + 1, out);
            }
        } else {
            out.push(p);
        }
    }
}

fn roots() -> Vec<PathBuf> {
    let mut r = Vec::new();
    #[cfg(windows)]
    {
        if let Some(p) = std::env::var_os("ProgramData") {
            r.push(PathBuf::from(p).join(r"Microsoft\Windows\Start Menu\Programs"));
        }
        if let Some(p) = std::env::var_os("APPDATA") {
            r.push(PathBuf::from(p).join(r"Microsoft\Windows\Start Menu\Programs"));
        }
    }
    #[cfg(all(unix, not(target_os = "android")))]
    {
        let home = std::env::var_os("HOME").map(PathBuf::from);
        let data = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(|| home.as_ref().map(|h| h.join(".local/share")));
        if let Some(d) = &data {
            r.push(d.join("applications"));
            r.push(d.join("flatpak/exports/share/applications"));
        }
        r.push("/var/lib/flatpak/exports/share/applications".into());
        r.push("/usr/local/share/applications".into());
        r.push("/usr/share/applications".into());
    }
    r
}

/// Logiciels installés, triés par nom, un seul par nom.
pub fn list() -> Vec<PcApp> {
    let mut files = Vec::new();
    for root in roots() {
        walk(&root, 0, &mut files);
    }
    let mut seen = std::collections::HashSet::new();
    let mut out: Vec<PcApp> = files
        .into_iter()
        .filter_map(|p| {
            let ext = extension(&p)?;
            let label = match ext.as_str() {
                "lnk" | "url" => p.file_stem()?.to_string_lossy().trim().to_string(),
                "desktop" => parse_desktop(&std::fs::read_to_string(&p).ok()?)?,
                _ => return None,
            };
            if label.is_empty() || noise(&label) || !seen.insert(label.to_lowercase()) {
                return None;
            }
            Some(PcApp { path: p.to_string_lossy().into_owned(), label })
        })
        .collect();
    out.sort_by_key(|a| a.label.to_lowercase());
    out
}

/// Ouvre le logiciel d'une case.
pub fn open(path: &str) -> Result<(), String> {
    if !openable(path) || !Path::new(path).is_file() {
        return Err("Ce logiciel n'est plus à cet endroit. Choisissez-le à nouveau dans la case.".into());
    }
    #[cfg(all(unix, not(target_os = "android")))]
    {
        let ext = extension(Path::new(path)).unwrap_or_default();
        if ext == "desktop" {
            // `gio launch` lance l'application ; xdg-open ouvrirait le fichier dans un éditeur
            if std::process::Command::new("gio").arg("launch").arg(path).spawn().is_ok() {
                return Ok(());
            }
            let id = Path::new(path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            return std::process::Command::new("gtk-launch").arg(id).spawn().map(|_| ()).map_err(|e| e.to_string());
        }
        if ext == "appimage" {
            return std::process::Command::new(path).spawn().map(|_| ()).map_err(|e| e.to_string());
        }
    }
    crate::shell::open_target(path)
}

pub mod commands {
    use super::PcApp;

    #[tauri::command]
    pub async fn pc_apps_list() -> Result<Vec<PcApp>, String> {
        tauri::async_runtime::spawn_blocking(super::list).await.map_err(|e| e.to_string())
    }

    #[tauri::command]
    pub async fn pc_app_open(path: String) -> Result<(), String> {
        tauri::async_runtime::spawn_blocking(move || super::open(&path)).await.map_err(|e| e.to_string())?
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_files() {
        assert_eq!(parse_desktop("[Desktop Entry]\nType=Application\nName=Discord\nExec=discord\n"), Some("Discord".into()));
        assert_eq!(parse_desktop("[Desktop Entry]\nType=Application\nName=Files\nName[fr]=Fichiers\n"), Some("Fichiers".into()));
        assert_eq!(parse_desktop("[Desktop Entry]\nType=Application\nName=X\nNoDisplay=true\n"), None);
        assert_eq!(parse_desktop("[Desktop Entry]\nType=Link\nName=Site\n"), None);
        // le nom d'une action secondaire ne remplace pas celui de l'application
        assert_eq!(parse_desktop("[Desktop Entry]\nType=Application\nName=Chrome\n[Desktop Action new]\nName=Nouvelle fenêtre\n"), Some("Chrome".into()));
    }

    #[test]
    fn noise_and_paths() {
        assert!(noise("Uninstall Discord"));
        assert!(noise("Désinstaller VLC"));
        assert!(!noise("Google Chrome"));
        assert!(!openable("relative/app.lnk"));
        assert!(!openable("/tmp/script.sh"));
        #[cfg(windows)]
        {
            assert!(openable(r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\Discord.lnk"));
            assert!(!openable("C:\\a\nb.lnk"));
        }
        #[cfg(unix)]
        assert!(openable("/usr/share/applications/org.mozilla.firefox.desktop"));
    }
}
