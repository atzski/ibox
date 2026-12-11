//! Moments sur Android (docs/ANDROID.md §32) : les captures d'écran prises **pendant une partie**
//! rejoignent « Mes captures » d'iBox au retour, avec le jeu et la console, prêtes pour le mur
//! d'iBox Community comme celles de l'overlay sur PC.
//!
//! iBox ne capture rien lui-même (pas de MediaProjection, §18.2) : le joueur garde les moyens de
//! la console (Marche + Volume bas, bouton de capture d'AYN ou de Retroid, raccourci de
//! l'émulateur). Au retour (`launch://ended`), iBox lit les dossiers où ces captures tombent et
//! copie celles dont la date est dans la partie. Lecture directe des fichiers : iBox a déjà
//! « Accès à tous les fichiers » pour les jeux (§23) ; sans lui, rien n'est trouvé et rien
//! n'échoue.
//!
//! Le choix des fichiers ([`pick`]) et des dossiers ([`folders`]) est pur et testé sous Windows.

use std::path::{Path, PathBuf};

/// Marge autour de la partie : horloges et écriture du fichier après l'appui.
const SLACK_MS: u64 = 5_000;
/// Au-delà, ce n'est pas une capture d'écran (et iNetbox refuse plus de 8 Mo).
const MAX_BYTES: u64 = 16 * 1024 * 1024;
/// Garde-fou : une partie ne rapatrie pas plus de captures que ça.
const MAX_PER_SESSION: usize = 40;

/// Fichier vu dans un dossier de captures.
#[derive(Debug, Clone, PartialEq)]
pub struct Seen {
    pub path: PathBuf,
    /// Date de modification, en millisecondes depuis 1970.
    pub modified: u64,
    pub size: u64,
}

/// Extension gardée dans iBox : PNG tel quel, JPEG sous `.jpeg` (`.jpg` est déjà pris par les
/// miniatures des clips, `capture.rs`).
pub fn kept_ext(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => Some("png"),
        "jpg" | "jpeg" => Some("jpeg"),
        _ => None,
    }
}

/// Captures prises pendant la partie (`from`..`to`, en ms), de la plus ancienne à la plus récente,
/// sans doublon de chemin.
pub fn pick(files: &[Seen], from: u64, to: u64) -> Vec<Seen> {
    let mut out: Vec<Seen> = files
        .iter()
        .filter(|f| kept_ext(&f.path).is_some() && f.size > 0 && f.size <= MAX_BYTES)
        .filter(|f| f.modified + SLACK_MS >= from && f.modified <= to + SLACK_MS)
        .cloned()
        .collect();
    out.sort_by(|a, b| a.modified.cmp(&b.modified).then_with(|| a.path.cmp(&b.path)));
    out.dedup_by(|a, b| a.path == b.path);
    out.truncate(MAX_PER_SESSION);
    out
}

/// Dossiers où tombent les captures, pour chaque volume : celles d'Android
/// (`Pictures/Screenshots`, `DCIM/Screenshots`), RetroArch (`RetroArch/screenshots`), PPSSPP
/// (`PSP/SCREENSHOT`), Dolphin (`dolphin-emu/ScreenShots`, un sous-dossier par jeu), Azahar
/// (`screenshots` de son dossier utilisateur). Les sous-dossiers directs sont lus aussi.
pub fn folders(roots: &[PathBuf], azahar: Option<&Path>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for root in roots {
        for rel in ["Pictures/Screenshots", "DCIM/Screenshots", "Screenshots", "RetroArch/screenshots", "PSP/SCREENSHOT", "dolphin-emu/ScreenShots"] {
            out.push(rel.split('/').fold(root.clone(), |p, c| p.join(c)));
        }
    }
    if let Some(a) = azahar {
        out.push(a.join("screenshots"));
    }
    out
}

/// Fichiers d'un dossier et de ses sous-dossiers directs (lecture bornée).
pub fn scan(dir: &Path) -> Vec<Seen> {
    fn files(dir: &Path, depth: u8, out: &mut Vec<Seen>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten().take(2_000) {
            let Ok(meta) = e.metadata() else { continue };
            if meta.is_dir() {
                if depth > 0 && !e.file_name().to_string_lossy().starts_with('.') {
                    files(&e.path(), depth - 1, out);
                }
                continue;
            }
            let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
            out.push(Seen { path: e.path(), modified, size: meta.len() });
        }
    }
    let mut out = Vec::new();
    files(dir, 1, &mut out);
    out
}

/// Partie en cours : début (ms), jeu et console (pour la fiche de chaque capture).
#[derive(Debug, Clone, Default)]
pub struct Session {
    pub from: u64,
    pub title: Option<String>,
    pub platform: Option<String>,
}

static SESSION: std::sync::Mutex<Option<Session>> = std::sync::Mutex::new(None);

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Début d'une partie (`android_ingame::on_started`).
pub fn started(app: &tauri::AppHandle, title: &str) {
    let (t, p) = crate::inetbox::activity(app)
        .and_then(|v| Some((v["title"].as_str()?.to_string(), v["platformId"].as_str()?.to_string())))
        .map(|(t, p)| (Some(t), Some(p)))
        .unwrap_or_else(|| ((!title.is_empty()).then(|| title.to_string()), None));
    if let Ok(mut s) = SESSION.lock() {
        *s = Some(Session { from: now_ms(), title: t, platform: p });
    }
}

/// Fin de la partie : copie les captures prises pendant la partie dans celles d'iBox et prévient
/// l'interface (`captures://imported`). Rend le nombre de captures ajoutées.
pub fn ended(app: &tauri::AppHandle) -> usize {
    use tauri::Emitter;
    let Some(session) = SESSION.lock().ok().and_then(|mut s| s.take()) else { return 0 };
    let roots = roots();
    let azahar = crate::android_emu_config::find_dirs(&roots).azahar;
    let seen: Vec<Seen> = folders(&roots, azahar.as_deref()).iter().filter(|d| d.is_dir()).flat_map(|d| scan(d)).collect();
    let picked = pick(&seen, session.from, now_ms());
    let game = session.title.clone().zip(session.platform.clone());
    let mut added = 0;
    for f in &picked {
        let (Some(ext), Ok(bytes)) = (kept_ext(&f.path), std::fs::read(&f.path)) else { continue };
        match crate::capture::import(app, &bytes, ext, game.clone(), f.modified) {
            Ok(Some(_)) => added += 1,
            Ok(None) => {}
            Err(e) => eprintln!("iBox : capture {} non copiée : {e}", f.path.display()),
        }
    }
    if added > 0 {
        let _ = app.emit("captures://imported", serde_json::json!({ "count": added, "game": session.title, "platformId": session.platform }));
    }
    added
}

/// Racines des volumes (mémoire interne, cartes SD).
fn roots() -> Vec<PathBuf> {
    if !cfg!(target_os = "android") {
        return Vec::new();
    }
    let mut out = vec![PathBuf::from(crate::smartconfig::android::EXTERNAL)];
    if let Ok(rd) = std::fs::read_dir("/storage") {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if n != "emulated" && n != "self" && e.path().is_dir() {
                out.push(e.path());
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seen(p: &str, modified: u64, size: u64) -> Seen {
        Seen { path: PathBuf::from(p), modified, size }
    }

    #[test]
    fn captures_de_la_partie_seulement() {
        let files = [
            seen("/s/Pictures/Screenshots/avant.png", 1_000, 10),
            seen("/s/Pictures/Screenshots/b.png", 120_000, 10),
            seen("/s/Pictures/Screenshots/a.jpg", 60_000, 10),
            seen("/s/Pictures/Screenshots/apres.png", 900_000, 10),
            seen("/s/Pictures/Screenshots/video.mp4", 60_000, 10),
            seen("/s/Pictures/Screenshots/vide.png", 60_000, 0),
            seen("/s/Pictures/Screenshots/enorme.png", 60_000, MAX_BYTES + 1),
            // écrite juste après le retour : dans la marge
            seen("/s/Pictures/Screenshots/fin.PNG", 302_000, 10),
        ];
        let got: Vec<String> = pick(&files, 50_000, 300_000).iter().map(|f| f.path.file_name().unwrap().to_string_lossy().to_string()).collect();
        assert_eq!(got, ["a.jpg", "b.png", "fin.PNG"]);
    }

    #[test]
    fn extensions_gardees() {
        assert_eq!(kept_ext(Path::new("x.png")), Some("png"));
        assert_eq!(kept_ext(Path::new("x.JPG")), Some("jpeg"));
        assert_eq!(kept_ext(Path::new("x.jpeg")), Some("jpeg"));
        assert_eq!(kept_ext(Path::new("x.webp")), None);
        assert_eq!(kept_ext(Path::new("x")), None);
    }

    #[test]
    fn dossiers_des_captures() {
        let d = folders(&[PathBuf::from("/storage/emulated/0")], Some(Path::new("/storage/emulated/0/Azahar")));
        assert!(d.contains(&PathBuf::from("/storage/emulated/0").join("Pictures").join("Screenshots")));
        assert!(d.contains(&PathBuf::from("/storage/emulated/0").join("RetroArch").join("screenshots")));
        assert!(d.contains(&PathBuf::from("/storage/emulated/0").join("PSP").join("SCREENSHOT")));
        assert!(d.contains(&PathBuf::from("/storage/emulated/0/Azahar").join("screenshots")));
    }

    #[test]
    fn lecture_d_un_dossier_et_de_ses_sous_dossiers() {
        let dir = std::env::temp_dir().join(format!("ibox-moments-{}", now_ms()));
        std::fs::create_dir_all(dir.join("GALE01")).unwrap();
        std::fs::write(dir.join("a.png"), b"x").unwrap();
        std::fs::write(dir.join("GALE01").join("b.png"), b"yy").unwrap();
        let mut got: Vec<u64> = scan(&dir).iter().map(|s| s.size).collect();
        got.sort();
        assert_eq!(got, [1, 2]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
