//! Musique des menus choisie par l'utilisateur (Paramètres › Son) : un fichier audio du PC,
//! recopié dans `menu-music/` des données d'iBox, qui remplace l'air d'iBox (`services/music.ts`).
//! L'original peut ensuite être déplacé ou effacé sans rien casser.
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

const EXTENSIONS: &[&str] = &["mp3", "ogg", "oga", "opus", "wav", "flac", "m4a", "aac", "webm"];
/// Au-delà, une piste de menu n'a pas de sens (et serait longue à décoder) : 200 Mo.
pub(crate) const MAX_BYTES: u64 = 200 * 1024 * 1024;

pub(crate) fn root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("menu-music");
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

pub(crate) fn extension(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    EXTENSIONS.contains(&ext.as_str()).then_some(ext)
}

/// Nom de fichier gardé : lettres, chiffres, tirets ; jamais de chemin.
fn stored_name(original: &Path, stamp: u128) -> Option<String> {
    let ext = extension(original)?;
    let stem: String = original
        .file_stem()?
        .to_string_lossy()
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .take(60)
        .collect();
    Some(format!("{stamp}-{stem}.{ext}"))
}

/// Un nom rendu par `menu_music_set` (pas de chemin, extension audio connue).
pub(crate) fn valid(name: &str) -> bool {
    !name.is_empty() && !name.contains(['/', '\\', ':']) && !name.starts_with('.') && extension(Path::new(name)).is_some()
}

fn copy_in(dir: &Path, source: &Path, stamp: u128) -> Result<String, String> {
    let name = stored_name(source, stamp).ok_or("Format audio non pris en charge (mp3, ogg, opus, wav, flac, m4a, aac, webm).")?;
    let size = fs::metadata(source).map_err(|e| e.to_string())?.len();
    if size > MAX_BYTES {
        return Err("Fichier trop lourd pour une musique de menu (200 Mo au plus).".into());
    }
    fs::copy(source, dir.join(&name)).map_err(|e| e.to_string())?;
    Ok(name)
}

/// Le fichier est-il bien un son (reconnu à ses premiers octets) ? Un fichier reçu n'est pas cru sur son extension.
pub(crate) fn sniff(bytes: &[u8]) -> bool {
    let at = |i: usize, sig: &[u8]| bytes.len() >= i + sig.len() && &bytes[i..i + sig.len()] == sig;
    at(0, b"ID3")
        || at(0, b"OggS")
        || at(0, b"fLaC")
        || (at(0, b"RIFF") && at(8, b"WAVE"))
        || at(4, b"ftyp")
        || at(0, &[0x1A, 0x45, 0xDF, 0xA3])
        // trame MPEG (mp3) ou ADTS (aac) : 11 bits de synchronisation
        || (bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] & 0xE0 == 0xE0)
}

/// Garde un son reçu (accueil importé) sous un nom neuf ; renvoie ce nom.
pub(crate) fn store_bytes(dir: &Path, ext: &str, bytes: &[u8], stamp: u128) -> Result<String, String> {
    let name = format!("{stamp}-accueil.{ext}");
    if !valid(&name) || !sniff(bytes) || bytes.len() as u64 > MAX_BYTES {
        return Err("Musique refusée.".into());
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    fs::write(dir.join(&name), bytes).map_err(|e| e.to_string())?;
    Ok(name)
}

/// Recopie un fichier audio ; renvoie le nom sous lequel il est gardé. `previous` (l'ancien choix) est effacé.
#[tauri::command]
pub fn menu_music_set(app: tauri::AppHandle, path: String, previous: Option<String>) -> Result<String, String> {
    let dir = root(&app)?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let name = copy_in(&dir, Path::new(&path), stamp)?;
    if let Some(old) = previous.filter(|p| valid(p) && *p != name) {
        let _ = fs::remove_file(dir.join(old));
    }
    Ok(name)
}

/// Contenu d'une musique gardée.
#[tauri::command]
pub fn menu_music_read(app: tauri::AppHandle, name: String) -> Result<tauri::ipc::Response, String> {
    if !valid(&name) {
        return Err(format!("Musique refusée : {name}"));
    }
    fs::read(root(&app)?.join(name)).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// Oublie une musique gardée (retour à l'air d'iBox).
#[tauri::command]
pub fn menu_music_clear(app: tauri::AppHandle, name: String) -> Result<(), String> {
    if valid(&name) {
        let _ = fs::remove_file(root(&app)?.join(name));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sons_reconnus() {
        assert!(sniff(b"ID3\x04rest"));
        assert!(sniff(b"OggS\x00"));
        assert!(sniff(b"RIFF\x00\x00\x00\x00WAVEfmt "));
        assert!(sniff(b"\x00\x00\x00\x20ftypM4A "));
        assert!(sniff(&[0xFF, 0xFB, 0x90]));
        assert!(!sniff(b"MZ programme"));
        assert!(!sniff(b"<svg"));
        let dir = std::env::temp_dir().join(format!("ibox-menu-music-store-{}", std::process::id()));
        assert!(store_bytes(&dir, "exe", b"ID3", 1).is_err());
        assert!(store_bytes(&dir, "mp3", b"MZ", 1).is_err());
        assert_eq!(store_bytes(&dir, "mp3", b"ID3abc", 1).unwrap(), "1-accueil.mp3");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn noms_surs() {
        assert_eq!(stored_name(Path::new("C:/x/Mon Air (v2).MP3"), 7).as_deref(), Some("7-Mon-Air--v2-.mp3"));
        assert!(stored_name(Path::new("C:/x/notes.txt"), 7).is_none());
        assert!(valid("7-air.ogg"));
        assert!(!valid("../air.ogg"));
        assert!(!valid("..\\air.ogg"));
        assert!(!valid("air.exe"));
    }

    #[test]
    fn copie_et_remplacement() {
        let dir = std::env::temp_dir().join(format!("ibox-menu-music-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let src = dir.join("source.ogg");
        fs::write(&src, b"OggS").unwrap();
        let store = dir.join("store");
        fs::create_dir_all(&store).unwrap();
        let name = copy_in(&store, &src, 1).unwrap();
        assert_eq!(fs::read(store.join(&name)).unwrap(), b"OggS");
        assert!(copy_in(&store, &dir.join("absent.ogg"), 2).is_err());
        let _ = fs::remove_dir_all(dir);
    }
}
