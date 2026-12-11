use super::{commands::LibraryState, LibraryError};
use std::{
    fs,
    io::{self, Read, Write},
    path::Path,
};
use tauri::{AppHandle, Manager};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

const MAX_TOTAL: u64 = 1024 * 1024 * 1024;
const MAX_SETTINGS: u64 = 8 * 1024 * 1024;
const PENDING: &str = "portable-pending";
const SETTINGS: &str = "portable-settings.json";

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

/// Choix d'émulateurs d'Android (données d'iBox, hors de la base) : rangés sous `android/` dans
/// la sauvegarde, remis à leur place à la restauration. Sans effet sur le bureau.
const ANDROID_FILES: [&str; 3] = ["android-emulators.json", "android-game-emulators.json", "android-bios-folders.json"];
/// Choix d'émulateurs : quelques kilo-octets ; au-delà, le fichier n'est pas un choix d'iBox.
const MAX_ANDROID_FILE: u64 = 1024 * 1024;

fn android_file(name: &str) -> Option<&'static str> {
    let file = name.strip_prefix("android/")?;
    ANDROID_FILES.iter().copied().find(|f| *f == file)
}

fn allowed(name: &str) -> bool {
    if android_file(name).is_some() {
        return true;
    }
    if let Some(file) = name.strip_prefix("media/sounds/") {
        return file.split_once(".custom.").is_some_and(|(id, rest)| {
            // `<id>.custom.<ext>`, ou `<id>.custom.<marque de l'ajout du jeu>.<ext>` (1.0.21)
            let ext = match rest.split_once('.') {
                Some((tag, ext)) if tag.len() == 8 && tag.chars().all(|c| c.is_ascii_hexdigit()) => ext,
                Some(_) => return false,
                None => rest,
            };
            id.parse::<u64>().is_ok()
                && matches!(ext, "mp3" | "ogg" | "wav" | "m4a" | "opus" | "webm")
        });
    }
    name.strip_prefix("media/collections/")
        .and_then(|file| file.split_once('-'))
        .is_some_and(|(id, kind)| {
            id.parse::<u64>().is_ok() && matches!(kind, "logo" | "hero" | "icon")
        })
}

fn validate_settings(json: &str) -> Result<(), String> {
    let value: serde_json::Value = serde_json::from_str(json).map_err(message)?;
    if value["format"] != 1
        || !value["settings"].is_object()
        || !value["styles"].is_object()
        || json.len() as u64 > MAX_SETTINGS
    {
        return Err("Réglages de sauvegarde invalides.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn portable_export(app: AppHandle, path: String, settings: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || export(&app, &path, &settings)).await.map_err(message)?
}

fn export(app: &AppHandle, path: &str, settings: &str) -> Result<(), String> {
    {
        validate_settings(settings)?;
        let snapshot = tempfile::NamedTempFile::new().map_err(message)?;
        app.state::<LibraryState>().with(|conn| {
            conn.execute(
                "VACUUM INTO ?1",
                [snapshot.path().to_string_lossy().as_ref()],
            )
            .map_err(LibraryError::from)?;
            Ok(())
        })?;
        let destination = Path::new(path);
        let parent = destination
            .parent()
            .filter(|p| p.is_absolute())
            .ok_or("Emplacement invalide.")?;
        let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(message)?;
        let mut zip = ZipWriter::new(temp.as_file_mut());
        let options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("settings.json", options).map_err(message)?;
        zip.write_all(settings.as_bytes()).map_err(message)?;
        let mut total = settings.len() as u64;
        let mut add = |name: &str, file: &Path| -> Result<(), String> {
            let input = fs::File::open(file).map_err(message)?;
            zip.start_file(name, options).map_err(message)?;
            total += io::copy(&mut input.take(MAX_TOTAL - total + 1), &mut zip).map_err(message)?;
            if total > MAX_TOTAL {
                return Err("Sauvegarde trop volumineuse (1 Gio maximum).".into());
            }
            Ok(())
        };
        add("library.db", snapshot.path())?;
        // Android : choix des émulateurs par console et par jeu, dossiers des BIOS
        let data = app.path().app_data_dir().map_err(message)?;
        for file in ANDROID_FILES {
            let source = data.join(file);
            if source.is_file() && source.metadata().map(|m| m.len() <= MAX_ANDROID_FILE).unwrap_or(false) {
                add(&format!("android/{file}"), &source)?;
            }
        }
        // images : dossier choisi dans les Paramètres (`storage`), pas forcément sous `dir`
        let media = app.state::<crate::metadata::commands::MetadataState>().media.root();
        for folder in ["media/sounds", "media/collections"] {
            let entries = match fs::read_dir(media.join(&folder["media/".len()..])) {
                Ok(entries) => entries,
                Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                Err(error) => return Err(message(error)),
            };
            for entry in entries {
                let entry = entry.map_err(message)?;
                let name = format!("{folder}/{}", entry.file_name().to_string_lossy());
                if allowed(&name) && entry.file_type().map_err(message)?.is_file() {
                    add(&name, &entry.path())?;
                }
            }
        }
        zip.finish().map_err(message)?;
        temp.persist(destination).map_err(message)?;
        Ok(())
    }
}

// ——— Android : sauvegardes dans le stockage partagé (docs/ANDROID.md §29) ———
//
// Pas de boîte « Enregistrer sous » qui rende un chemin de fichier sur Android : les sauvegardes
// vont dans `iBox/Sauvegardes` de la mémoire interne (hors des données d'iBox : elles restent
// après une désinstallation, et un outil de synchronisation peut les emporter).

/// Dossier des sauvegardes de la configuration sous une racine de stockage.
pub fn shared_dir(external: &Path) -> std::path::PathBuf {
    external.join("iBox").join("Sauvegardes")
}

/// Nom d'une sauvegarde d'après la date (« 2026-12-09T15:30:12Z » → `iBox-2026-12-09-153012.iboxbackup`).
pub fn shared_name(iso: &str) -> String {
    let digits: String = iso.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() < 14 {
        return "iBox.iboxbackup".into();
    }
    format!("iBox-{}-{}-{}-{}.iboxbackup", &digits[..4], &digits[4..6], &digits[6..8], &digits[8..14])
}

#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SharedBackup {
    pub path: String,
    pub name: String,
    pub size: u64,
    /// Date de modification (ISO), la plus récente d'abord dans la liste.
    pub modified: Option<String>,
}

/// Sauvegardes `.iboxbackup` d'un dossier, la plus récente d'abord.
pub fn list_shared(dir: &Path) -> Vec<SharedBackup> {
    let mut out: Vec<(i64, SharedBackup)> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter(|e| e.path().extension().is_some_and(|x| x.eq_ignore_ascii_case("iboxbackup")))
        .map(|e| {
            let secs = crate::saves::modified_secs(&e.path()).unwrap_or(0);
            let b = SharedBackup {
                path: e.path().display().to_string(),
                name: e.file_name().to_string_lossy().to_string(),
                size: e.metadata().map(|m| m.len()).unwrap_or(0),
                modified: (secs > 0).then(|| super::time::iso_from_unix(secs)),
            };
            (secs, b)
        })
        .collect();
    out.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.name.cmp(&a.1.name)));
    out.into_iter().map(|(_, b)| b).collect()
}

fn shared_root() -> std::path::PathBuf {
    shared_dir(Path::new(crate::smartconfig::android::EXTERNAL))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedBackups {
    pub dir: String,
    pub backups: Vec<SharedBackup>,
}

/// Android : dossier des sauvegardes et ce qu'il contient.
#[tauri::command]
pub async fn portable_shared_list() -> Result<SharedBackups, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let dir = shared_root();
        Ok(SharedBackups { backups: list_shared(&dir), dir: dir.display().to_string() })
    })
    .await
    .map_err(message)?
}

/// Android : nouvelle sauvegarde de la configuration dans `iBox/Sauvegardes`. Renvoie son chemin.
#[tauri::command]
pub async fn portable_shared_export(app: AppHandle, settings: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = shared_root();
        fs::create_dir_all(&dir).map_err(|e| format!("Dossier {} impossible à créer : {e}. Autorisez l'accès aux fichiers dans les Paramètres d'Android.", dir.display()))?;
        let path = dir.join(shared_name(&super::time::now_iso()));
        export(&app, &path.to_string_lossy(), &settings)?;
        Ok(path.display().to_string())
    })
    .await
    .map_err(message)?
}

/// Après une restauration préparée : iBox redémarre pour l'appliquer. Android : le processus
/// s'arrête (iBox, écran d'accueil de la console, est rouvert par Android ; sinon, d'un geste) ;
/// bureau : redémarrage.
#[tauri::command]
pub fn portable_relaunch(app: AppHandle) {
    if cfg!(target_os = "android") {
        std::thread::spawn(|| {
            std::thread::sleep(std::time::Duration::from_millis(300));
            std::process::exit(0);
        });
    } else {
        app.restart();
    }
}

#[tauri::command]
pub async fn portable_stage(app: AppHandle, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app.path().app_data_dir().map_err(message)?;
        stage(&dir, Path::new(&path))
    })
    .await
    .map_err(message)?
}

fn stage(dir: &Path, path: &Path) -> Result<(), String> {
    let mut zip = ZipArchive::new(fs::File::open(path).map_err(message)?).map_err(message)?;
    let temp = tempfile::tempdir_in(dir).map_err(message)?;
    let mut total = 0;
    if zip.len() > 20_000 {
        return Err("Trop de fichiers dans la sauvegarde.".into());
    }
    for index in 0..zip.len() {
        let mut item = zip.by_index(index).map_err(message)?;
        let name = item.name().map_err(message)?.into_owned();
        let name = name.as_str();
        if !matches!(name, "library.db" | "settings.json") && !allowed(name) {
            return Err("Fichier inattendu dans la sauvegarde.".into());
        }
        let target = temp.path().join(name);
        let limit = if name == "settings.json" {
            MAX_SETTINGS
        } else if android_file(name).is_some() {
            MAX_ANDROID_FILE
        } else {
            MAX_TOTAL - total
        };
        if item.size() > limit {
            return Err("Sauvegarde trop volumineuse.".into());
        }
        fs::create_dir_all(target.parent().unwrap()).map_err(message)?;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(target)
            .map_err(message)?;
        let bytes = io::copy(&mut item.by_ref().take(limit + 1), &mut file).map_err(message)?;
        total += bytes;
        if bytes > limit || total > MAX_TOTAL {
            return Err("Sauvegarde trop volumineuse.".into());
        }
    }
    if dir.join("restore-pending.db").exists() {
        return Err("Une restauration est déjà en attente.".into());
    }
    let db = crate::db::recovery::checked(&temp.path().join("library.db"))?;
    db.query_row("SELECT count(*) FROM collections", [], |row| {
        row.get::<_, i64>(0)
    })
    .map_err(message)?;
    drop(db);
    validate_settings(&fs::read_to_string(temp.path().join("settings.json")).map_err(message)?)?;
    fs::rename(temp.path(), dir.join(PENDING)).map_err(message)
}

pub fn apply(dir: &Path) -> Result<(), String> {
    let pending = dir.join(PENDING);
    if !pending.exists() {
        return Ok(());
    }
    if !pending.join("library.db").is_file() {
        if fs::remove_dir(&pending).is_ok() {
            return Ok(());
        }
        return Err("Sauvegarde en attente incomplète.".into());
    }
    let archive = tempfile::Builder::new()
        .prefix("before-portable-")
        .tempdir_in(dir)
        .map_err(message)?
        .keep();
    // images : dossier choisi dans les Paramètres (`storage`), éventuellement sur un autre
    // disque ; l'ancien y est mis de côté sur place (pas de copie de gigaoctets vers `dir`)
    let media = crate::storage::media_dir(dir);
    let archive_name = archive.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let live = |name: &str| if name == "media" { media.clone() } else { dir.join(name) };
    let kept = |name: &str| {
        if name == "media" && crate::storage::custom_root(dir).is_some() {
            media.with_file_name(format!("media.{archive_name}"))
        } else {
            archive.join(name)
        }
    };
    let mut old = Vec::new();
    let mut installed = Vec::new();
    let result = (|| -> io::Result<()> {
        for name in [
            "library.db",
            "library.db-wal",
            "library.db-shm",
            "media",
            SETTINGS,
        ] {
            if live(name).exists() {
                fs::rename(live(name), kept(name))?;
                old.push(name);
            }
        }
        for (source, target) in [
            ("library.db", "library.db"),
            ("media", "media"),
            ("settings.json", SETTINGS),
        ] {
            if pending.join(source).exists() {
                crate::storage::move_path(&pending.join(source), &live(target))?;
                installed.push((source, target));
            }
        }
        // choix d'émulateurs d'Android : remplacés seulement si la sauvegarde en contient (une
        // sauvegarde faite sur PC ne les efface pas)
        for file in ANDROID_FILES {
            let from = pending.join("android").join(file);
            if from.is_file() {
                if dir.join(file).exists() {
                    fs::rename(dir.join(file), archive.join(file))?;
                }
                fs::rename(&from, dir.join(file))?;
            }
        }
        let _ = fs::remove_dir(pending.join("android"));
        Ok(())
    })();
    if let Err(error) = result {
        for (source, target) in installed.into_iter().rev() {
            crate::storage::move_path(&live(target), &pending.join(source)).map_err(message)?;
        }
        for name in old.into_iter().rev() {
            fs::rename(kept(name), live(name)).map_err(message)?;
        }
        return Err(message(error));
    }
    let _ = fs::remove_dir(&pending);
    Ok(())
}

#[tauri::command]
pub fn portable_settings(app: AppHandle) -> Result<Option<String>, String> {
    let path = app.path().app_data_dir().map_err(message)?.join(SETTINGS);
    match fs::read_to_string(path) {
        Ok(data) => Ok(Some(data)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(message(error)),
    }
}

#[tauri::command]
pub fn portable_ack(app: AppHandle) -> Result<(), String> {
    fs::remove_file(app.path().app_data_dir().map_err(message)?.join(SETTINGS)).map_err(message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restores_collections_settings_and_custom_sounds() {
        let source = tempfile::tempdir().unwrap();
        let db_path = source.path().join("library.db");
        let conn = crate::db::open_in_memory().unwrap();
        conn.execute(
            "INSERT INTO collections (name,color,position,created_at) VALUES ('Coop','#123456',1,'2026-11-14')",
            [],
        ).unwrap();
        conn.execute("VACUUM INTO ?1", [db_path.to_str().unwrap()])
            .unwrap();
        let path = source.path().join("test.iboxbackup");
        let mut zip = ZipWriter::new(fs::File::create(&path).unwrap());
        let options = SimpleFileOptions::default();
        for (name, data) in [
            ("library.db", fs::read(db_path).unwrap()),
            (
                "settings.json",
                br#"{"format":1,"settings":{"theme":"dark"},"styles":{}}"#.to_vec(),
            ),
            ("media/sounds/2.custom.ogg", b"sound".to_vec()),
            ("media/collections/1-icon", b"icon".to_vec()),
        ] {
            zip.start_file(name, options).unwrap();
            zip.write_all(&data).unwrap();
        }
        zip.finish().unwrap();
        let destination = tempfile::tempdir().unwrap();
        let dir = destination.path();
        stage(dir, &path).unwrap();
        apply(dir).unwrap();
        apply(dir).unwrap();
        let restored = crate::db::open(&dir.join("library.db")).unwrap();
        let title: String = restored
            .query_row("SELECT name FROM collections", [], |row| row.get(0))
            .unwrap();
        assert_eq!(title, "Coop");
        assert_eq!(
            fs::read(dir.join("media/sounds/2.custom.ogg")).unwrap(),
            b"sound"
        );
        assert_eq!(
            fs::read(dir.join("media/collections/1-icon")).unwrap(),
            b"icon"
        );
        assert!(fs::read_to_string(dir.join(SETTINGS))
            .unwrap()
            .contains("dark"));
        assert!(!allowed("media/sounds/../../escape.custom.ogg"));
        assert!(allowed("media/sounds/2.custom.0a1b2c3d.ogg"));
        assert!(!allowed("media/sounds/2.custom.x/../y.ogg"));
        assert!(!allowed("media/collections/1-hero:other"));
    }

    #[test]
    fn android_choix_des_emulateurs_restaures() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        fs::write(d.join("android-emulators.json"), b"{\"psx\":\"old\"}").unwrap();
        fs::write(d.join("android-bios-folders.json"), b"{\"\":\"/storage/emulated/0/BIOS\"}").unwrap();
        let pending = d.join(PENDING);
        fs::create_dir_all(pending.join("android")).unwrap();
        fs::write(pending.join("library.db"), b"db").unwrap();
        fs::write(pending.join("android/android-emulators.json"), b"{\"psx\":\"new\"}").unwrap();
        apply(d).unwrap();
        assert_eq!(fs::read(d.join("android-emulators.json")).unwrap(), b"{\"psx\":\"new\"}");
        // absent de la sauvegarde (faite sur PC, par exemple) : gardé tel quel
        assert!(fs::read_to_string(d.join("android-bios-folders.json")).unwrap().contains("BIOS"));
        assert!(!pending.exists());
        assert!(allowed("android/android-game-emulators.json"));
        assert!(!allowed("android/../library.db"));
        assert!(!allowed("android/autre.json"));
    }

    #[test]
    fn android_dossier_et_noms_des_sauvegardes() {
        assert_eq!(shared_name("2026-12-09T15:30:12Z"), "iBox-2026-12-09-153012.iboxbackup");
        assert_eq!(shared_name("?"), "iBox.iboxbackup");
        assert_eq!(shared_dir(Path::new("/storage/emulated/0")), Path::new("/storage/emulated/0/iBox/Sauvegardes"));
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("iBox-2026-12-09-153012.iboxbackup"), b"zip").unwrap();
        fs::write(dir.path().join("notes.txt"), b"x").unwrap();
        let list = list_shared(dir.path());
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "iBox-2026-12-09-153012.iboxbackup");
        assert_eq!(list[0].size, 3);
        assert!(list_shared(&dir.path().join("absent")).is_empty());
    }

    #[test]
    fn restores_media_into_chosen_storage_folder() {
        let dir = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("storage.json"), serde_json::json!({ "root": elsewhere.path() }).to_string()).unwrap();
        fs::create_dir_all(elsewhere.path().join("media/7")).unwrap();
        fs::write(elsewhere.path().join("media/7/front.png"), b"old").unwrap();
        let pending = dir.path().join(PENDING);
        fs::create_dir_all(pending.join("media/sounds")).unwrap();
        fs::write(pending.join("library.db"), b"db").unwrap();
        fs::write(pending.join("media/sounds/1.custom.ogg"), b"new").unwrap();
        apply(dir.path()).unwrap();
        assert_eq!(fs::read(elsewhere.path().join("media/sounds/1.custom.ogg")).unwrap(), b"new");
        assert!(!dir.path().join("media").exists());
        // l'ancien dossier des images est gardé à côté, sur le même disque
        let kept = fs::read_dir(elsewhere.path()).unwrap().filter_map(Result::ok).any(|e| e.file_name().to_string_lossy().starts_with("media.before-portable-"));
        assert!(kept);
    }
}
