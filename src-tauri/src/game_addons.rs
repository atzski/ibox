//! Mises à jour et DLC d'un jeu Wii U ou Switch : ce que le scan a rattaché au jeu
//! (`scanner::addons`) et leur installation dans l'émulateur du jeu. iBox n'utilise que les
//! fichiers du joueur : rien n'est téléchargé.
//!
//! - Cemu : un dossier décrypté (`code`, `content`, `meta`) est copié dans
//!   `mlc01/usr/title/<moitié haute>/<moitié basse>` (`0005000e` mise à jour, `0005000c` DLC), là où
//!   l'installeur de Cemu le range. Jamais par-dessus une version plus récente. Le format chiffré
//!   (`title.tmd`, `.app`) s'installe depuis Cemu lui-même. `mlc01` : `mlc_path` de
//!   `settings.xml`, sinon le dossier de données (voir `saves::rules::cemu_mlc`) ;
//! - Eden : aucune copie. Le dossier des paquets est ajouté aux dossiers de contenus externes
//!   (`[UI]` `Paths\external_content_dirs\<n>\path` de `qt-config.ini`), qu'Eden parcourt à chaque
//!   démarrage pour y lire mises à jour et DLC (`.nsp`, `.nsz`, `.xci`). Vérifié dans le code
//!   source d'Eden v0.2.1 (`settings.h`, `qt_config.cpp`, `registered_cache.cpp`).

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::library::commands::LibraryState;
use crate::scanner::addons::{self, Format, Info, Kind};
use crate::smartconfig::ini::Ini;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AddonView {
    pub path: String,
    /// « update » ou « dlc ».
    pub kind: &'static str,
    pub format: &'static str,
    pub title_id: String,
    pub version: Option<u32>,
    pub installed: bool,
    /// iBox sait l'installer dans l'émulateur du jeu.
    pub installable: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IncludedView {
    pub kind: &'static str,
    pub version: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GameAddons {
    pub addons: Vec<AddonView>,
    /// Contenus déjà réunis dans l'archive `.wua` du jeu (Cemu les lit tels quels).
    pub included: Vec<IncludedView>,
    /// « cemu » ou « eden » quand iBox sait installer dans l'émulateur du jeu.
    pub emulator: Option<&'static str>,
    pub emulator_name: Option<String>,
    /// Pourquoi l'installation est impossible : `no_emulator`, `unsupported`, `cemu_mlc`,
    /// `eden_config`, `missing_files`.
    pub blocked: Option<&'static str>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    game_id: i64,
    done: u64,
    total: u64,
}

/// Où installer, pour l'émulateur du jeu.
enum Target {
    Cemu(PathBuf),
    Eden(PathBuf),
}

struct Loaded {
    files: Vec<(String, Info)>,
    included: Vec<IncludedView>,
    target: Result<Target, &'static str>,
    emulator: Option<&'static str>,
    emulator_name: Option<String>,
}

fn load(conn: &rusqlite::Connection, game_id: i64) -> Result<Loaded, String> {
    let g = crate::saves::game_info(conn, game_id).map_err(|e| e.to_string())?;
    let mut st = conn
        .prepare("SELECT path FROM game_files WHERE game_id = ?1 AND role IN ('update', 'dlc') ORDER BY role DESC, path")
        .map_err(|e| e.to_string())?;
    let paths: Vec<String> = st.query_map([game_id], |r| r.get(0)).map_err(|e| e.to_string())?.flatten().collect();
    let files = paths.into_iter().filter_map(|p| addons::info(Path::new(&p)).map(|i| (p, i))).collect();
    let included = match g.rom.as_deref() {
        Some(rom) if rom.extension().is_some_and(|e| e.eq_ignore_ascii_case("wua")) => addons::wua_included(rom)
            .into_iter()
            .map(|(kind, version)| IncludedView { kind: kind.role(), version })
            .collect(),
        _ => Vec::new(),
    };
    let family = crate::saves::rules::fam(&g);
    let (emulator, target): (Option<&'static str>, Result<Target, &'static str>) = match (g.platform.as_str(), family.as_deref()) {
        (_, _) if g.exe.is_none() => (None, Err("no_emulator")),
        ("wiiu", Some("cemu")) => (
            Some("cemu"),
            crate::saves::rules::cemu_mlc(&g).into_iter().next().map(Target::Cemu).ok_or("cemu_mlc"),
        ),
        // Lichii et ses variantes : réglage non vérifié, pas d'écriture à l'aveugle
        ("switch" | "switch2", Some("eden")) if g.profile.as_deref() != Some("lichii") => (Some("eden"), eden_ini(&g).map(Target::Eden).ok_or("eden_config")),
        _ => (None, Err("unsupported")),
    };
    Ok(Loaded { files, included, target, emulator, emulator_name: g.emulator_name.clone() })
}

/// `qt-config.ini` d'Eden (portable ou dossier de données), là où SmartConfig le trouve.
fn eden_ini(g: &crate::saves::GameInfo) -> Option<PathBuf> {
    let adapter = crate::smartconfig::adapters::by_id("eden")?;
    let install = crate::smartconfig::adapters::Install { profile_id: "eden".into(), exe: g.exe.clone()?, version: g.emulator_version.clone(), core: None };
    let root = crate::smartconfig::platform::locate(adapter.as_ref(), &install).ok()?.config_root;
    root.is_dir().then(|| root.join("qt-config.ini"))
}

fn view(l: &Loaded) -> GameAddons {
    let eden_dirs = match &l.target {
        Ok(Target::Eden(ini)) => std::fs::read(ini).ok().and_then(|b| Ini::parse(&b).ok()).map(|i| eden_dirs(&i)).unwrap_or_default(),
        _ => Vec::new(),
    };
    let addons = l
        .files
        .iter()
        .map(|(path, info)| {
            let p = Path::new(path);
            let installed = match &l.target {
                Ok(Target::Cemu(mlc)) => cemu_installed(mlc, info),
                Ok(Target::Eden(_)) => p.parent().is_some_and(|d| eden_dirs.iter().any(|e| same_dir(e, d))),
                Err(_) => false,
            };
            let installable = l.target.is_ok() && info.format != Format::WiiuEncrypted && p.exists();
            AddonView {
                path: path.clone(),
                kind: info.kind.role(),
                format: info.format.as_str(),
                title_id: format!("{:016X}", info.title_id),
                version: info.version,
                installed,
                installable,
            }
        })
        .collect::<Vec<_>>();
    let blocked = match &l.target {
        Err(e) => Some(*e),
        Ok(_) if l.files.iter().any(|(p, _)| !Path::new(p).exists()) => Some("missing_files"),
        Ok(_) => None,
    };
    GameAddons { addons, included: l.included.clone(), emulator: l.emulator, emulator_name: l.emulator_name.clone(), blocked }
}

// ——— Cemu ———

/// Dossier d'un titre dans `mlc01` (moitiés en hexadécimal minuscule, comme Cemu).
pub fn cemu_dest(mlc: &Path, title_id: u64) -> PathBuf {
    mlc.join("usr").join("title").join(format!("{:08x}", title_id >> 32)).join(format!("{:08x}", title_id & 0xffff_ffff))
}

fn installed_version(dest: &Path) -> Option<u32> {
    let xml = std::fs::read_to_string(dest.join("meta").join("meta.xml")).ok()?;
    addons::meta_xml(&xml).and_then(|(_, v)| v).or(Some(0))
}

fn cemu_installed(mlc: &Path, info: &Info) -> bool {
    installed_version(&cemu_dest(mlc, info.title_id)).is_some_and(|v| v >= info.version.unwrap_or(0))
}

fn files_of(dir: &Path) -> Vec<(PathBuf, u64)> {
    walkdir::WalkDir::new(dir)
        .follow_links(false)
        .into_iter()
        .flatten()
        .filter(|e| e.file_type().is_file())
        .map(|e| (e.path().to_path_buf(), e.metadata().map(|m| m.len()).unwrap_or(0)))
        .collect()
}

/// Copie un titre décrypté dans `mlc01`. Écrit d'abord à côté (`.ibox-copie`), puis remplace
/// l'ancienne version d'un coup : une copie interrompue ne laisse jamais un titre à moitié écrit.
pub fn cemu_install(mlc: &Path, marker: &Path, info: &Info, mut progress: impl FnMut(u64, u64)) -> Result<bool, String> {
    if info.format != Format::WiiuFolder {
        return Err("format à installer depuis Cemu".into());
    }
    let src = addons::wiiu_title_dir(marker).ok_or("dossier du contenu introuvable")?;
    if !src.join("content").is_dir() && !src.join("code").is_dir() {
        return Err(format!("{} : ni « content » ni « code »", src.display()));
    }
    let dest = cemu_dest(mlc, info.title_id);
    if installed_version(&dest).is_some_and(|v| v >= info.version.unwrap_or(0)) {
        return Ok(false);
    }
    let parent = dest.parent().ok_or("emplacement invalide")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let name = dest.file_name().ok_or("emplacement invalide")?.to_string_lossy().to_string();
    let tmp = parent.join(format!("{name}.ibox-copie"));
    if tmp.exists() {
        std::fs::remove_dir_all(&tmp).map_err(|e| e.to_string())?;
    }
    let files = files_of(src);
    let total: u64 = files.iter().map(|(_, s)| s).sum();
    let mut done = 0u64;
    progress(0, total);
    let mut copy = || -> Result<(), String> {
        for (file, size) in &files {
            let rel = file.strip_prefix(src).map_err(|e| e.to_string())?;
            let to = tmp.join(rel);
            if let Some(d) = to.parent() {
                std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
            }
            std::fs::copy(file, &to).map_err(|e| format!("{} : {e}", file.display()))?;
            done += size;
            progress(done, total);
        }
        Ok(())
    };
    if let Err(e) = copy() {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err(e);
    }
    // ancienne version de ce même titre : remplacée, comme le fait l'installeur de Cemu
    let old = parent.join(format!("{name}.ibox-ancien"));
    if dest.exists() {
        let _ = std::fs::remove_dir_all(&old);
        std::fs::rename(&dest, &old).map_err(|e| e.to_string())?;
    }
    if let Err(e) = std::fs::rename(&tmp, &dest) {
        if old.exists() {
            let _ = std::fs::rename(&old, &dest);
        }
        return Err(e.to_string());
    }
    let _ = std::fs::remove_dir_all(&old);
    Ok(true)
}

// ——— Eden ———

const EDEN_SECTION: &str = "UI";
const EDEN_ARRAY: &str = "Paths\\external_content_dirs";

/// Dossiers de contenus externes déjà déclarés dans `qt-config.ini`.
pub fn eden_dirs(ini: &Ini) -> Vec<String> {
    let n: usize = ini.get(EDEN_SECTION, &format!("{EDEN_ARRAY}\\size")).and_then(|v| v.parse().ok()).unwrap_or(0);
    (1..=n.min(256)).filter_map(|i| ini.get(EDEN_SECTION, &format!("{EDEN_ARRAY}\\{i}\\path"))).filter(|p| !p.is_empty()).collect()
}

fn normalized(p: &str) -> String {
    let s = p.replace('\\', "/");
    let s = s.trim_end_matches('/').to_string();
    if cfg!(windows) {
        s.to_lowercase()
    } else {
        s
    }
}

fn same_dir(listed: &str, dir: &Path) -> bool {
    normalized(listed) == normalized(&dir.to_string_lossy())
}

/// Ajoute les dossiers manquants à la liste d'Eden (barres obliques, comme son sélecteur de
/// dossiers). Renvoie true si le fichier a changé.
pub fn eden_add_dirs(ini: &mut Ini, dirs: &[PathBuf]) -> bool {
    let mut list = eden_dirs(ini);
    let before = list.len();
    for d in dirs {
        if !list.iter().any(|l| same_dir(l, d)) {
            list.push(d.to_string_lossy().replace('\\', "/"));
        }
    }
    if list.len() == before {
        return false;
    }
    for (i, p) in list.iter().enumerate() {
        ini.set(EDEN_SECTION, &format!("{EDEN_ARRAY}\\{}\\path", i + 1), p);
    }
    ini.set(EDEN_SECTION, &format!("{EDEN_ARRAY}\\size"), &list.len().to_string());
    true
}

fn eden_install(ini_path: &Path, packages: &[PathBuf]) -> Result<(), String> {
    let mut ini = match std::fs::read(ini_path) {
        Ok(b) => Ini::parse(&b)?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ini::empty_compact(),
        Err(e) => return Err(e.to_string()),
    };
    let mut dirs: Vec<PathBuf> = packages.iter().filter_map(|p| p.parent().map(Path::to_path_buf)).collect();
    dirs.dedup();
    if eden_add_dirs(&mut ini, &dirs) {
        // copie de sécurité à côté, une seule fois (la première version connue d'iBox)
        let backup = ini_path.with_extension("ini.ibox-avant-contenus");
        if ini_path.exists() && !backup.exists() {
            std::fs::copy(ini_path, &backup).map_err(|e| e.to_string())?;
        }
        std::fs::write(ini_path, ini.to_bytes()).map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ——— Commandes ———

#[tauri::command]
pub async fn game_addons(app: AppHandle, game_id: i64) -> Result<GameAddons, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let loaded = app.state::<LibraryState>().with(|c| load(c, game_id).map_err(crate::library::LibraryError::Media)).map_err(|e| e.to_string())?;
        Ok(view(&loaded))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Installe dans l'émulateur du jeu tout ce qui ne l'est pas encore. Rend l'état à jour.
#[tauri::command]
pub async fn install_game_addons(app: AppHandle, game_id: i64) -> Result<GameAddons, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let loaded = app.state::<LibraryState>().with(|c| load(c, game_id).map_err(crate::library::LibraryError::Media)).map_err(|e| e.to_string())?;
        let before = view(&loaded);
        let todo: Vec<&(String, Info)> = loaded
            .files
            .iter()
            .zip(&before.addons)
            .filter(|(_, v)| v.installable && !v.installed)
            .map(|(f, _)| f)
            .collect();
        match &loaded.target {
            Ok(Target::Cemu(mlc)) => {
                for (path, info) in todo {
                    cemu_install(mlc, Path::new(path), info, |done, total| {
                        let _ = app.emit("game-addons://progress", Progress { game_id, done, total });
                    })?;
                }
            }
            Ok(Target::Eden(ini)) => {
                let packages: Vec<PathBuf> = todo.iter().map(|(p, _)| PathBuf::from(p)).collect();
                eden_install(ini, &packages)?;
            }
            Err(e) => return Err((*e).to_string()),
        }
        Ok(view(&loaded))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scanner::addons::tests::meta;

    fn touch(p: &Path, content: &[u8]) {
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, content).unwrap();
    }

    fn info(kind: Kind, id: u64, version: u32) -> Info {
        Info { kind, format: Format::WiiuFolder, title_id: id, base_id: addons::wiiu_base(id), version: Some(version) }
    }

    #[test]
    fn cemu_copie_sans_ecraser_une_version_plus_recente() {
        let tmp = tempfile::tempdir().unwrap();
        let mlc = tmp.path().join("mlc01");
        let src = tmp.path().join("BotW Update");
        let marker = src.join("meta/meta.xml");
        touch(&marker, meta("0005000E101C9400", 208).as_bytes());
        touch(&src.join("code/U-King.rpx"), b"code");
        touch(&src.join("content/Pack/Bootup.pack"), b"donnees");
        let up = info(Kind::Update, 0x0005_000E_101C_9400, 208);
        let dest = cemu_dest(&mlc, up.title_id);
        assert_eq!(dest, mlc.join("usr/title/0005000e/101c9400"));
        assert!(!cemu_installed(&mlc, &up));

        // ancienne version déjà installée : remplacée
        touch(&dest.join("meta/meta.xml"), meta("0005000E101C9400", 176).as_bytes());
        touch(&dest.join("content/ancien.bin"), b"x");
        let mut last = (0, 0);
        assert!(cemu_install(&mlc, &marker, &up, |d, t| last = (d, t)).unwrap());
        assert_eq!(std::fs::read(dest.join("content/Pack/Bootup.pack")).unwrap(), b"donnees");
        assert!(!dest.join("content/ancien.bin").exists());
        assert_eq!(last.0, last.1);
        assert!(cemu_installed(&mlc, &up));
        let leftovers: Vec<_> = std::fs::read_dir(dest.parent().unwrap()).unwrap().flatten().map(|e| e.file_name()).collect();
        assert_eq!(leftovers.len(), 1, "ni copie temporaire ni ancienne version laissées : {leftovers:?}");
        // les fichiers du joueur ne bougent pas
        assert!(marker.exists() && src.join("code/U-King.rpx").exists());

        // version plus récente déjà là : rien n'est touché
        let older = info(Kind::Update, 0x0005_000E_101C_9400, 100);
        assert!(!cemu_install(&mlc, &marker, &older, |_, _| {}).unwrap());

        // format chiffré : refusé
        let enc = Info { format: Format::WiiuEncrypted, ..up.clone() };
        assert!(cemu_install(&mlc, &marker, &enc, |_, _| {}).is_err());
    }

    #[test]
    fn cemu_refuse_un_dossier_qui_n_est_pas_un_titre() {
        let tmp = tempfile::tempdir().unwrap();
        let marker = tmp.path().join("Bazar/meta/meta.xml");
        touch(&marker, meta("0005000C101C9400", 80).as_bytes());
        let dlc = info(Kind::Dlc, 0x0005_000C_101C_9400, 80);
        assert!(cemu_install(&tmp.path().join("mlc01"), &marker, &dlc, |_, _| {}).is_err());
        assert!(!tmp.path().join("mlc01").exists());
    }

    #[test]
    fn eden_dossiers_de_contenus_externes() {
        let mut ini = Ini::parse(b"[UI]\r\nPaths\\gamedirs\\size=0\r\nPaths\\external_content_dirs\\1\\path=D:/Switch/Mises a jour\r\nPaths\\external_content_dirs\\size=1\r\n\r\n[Renderer]\r\nbackend=1\r\n").unwrap();
        assert_eq!(eden_dirs(&ini), vec!["D:/Switch/Mises a jour"]);
        let already = PathBuf::from(if cfg!(windows) { "d:\\switch\\mises a jour\\" } else { "D:/Switch/Mises a jour/" });
        assert!(!eden_add_dirs(&mut ini, &[already]), "dossier déjà déclaré");
        assert!(eden_add_dirs(&mut ini, &[PathBuf::from("E:\\Jeux\\DLC")]));
        assert_eq!(eden_dirs(&ini), vec!["D:/Switch/Mises a jour", "E:/Jeux/DLC"]);
        let text = String::from_utf8(ini.to_bytes()).unwrap();
        assert!(text.contains("Paths\\external_content_dirs\\2\\path=E:/Jeux/DLC\r\n"));
        assert!(text.contains("Paths\\external_content_dirs\\size=2\r\n"));
        assert!(text.contains("[Renderer]\r\nbackend=1"), "le reste du fichier est gardé");

        let mut empty = Ini::empty_compact();
        assert!(eden_add_dirs(&mut empty, &[PathBuf::from("/home/deck/Switch")]));
        assert_eq!(String::from_utf8(empty.to_bytes()).unwrap(), "[UI]\r\nPaths\\external_content_dirs\\1\\path=/home/deck/Switch\r\nPaths\\external_content_dirs\\size=1\r\n");
    }

    #[test]
    fn eden_ecrit_le_fichier_avec_copie_de_securite() {
        let tmp = tempfile::tempdir().unwrap();
        let ini = tmp.path().join("qt-config.ini");
        std::fs::write(&ini, "[UI]\r\ntheme=default\r\n").unwrap();
        let pkg = tmp.path().join("Switch/BotW Update.nsp");
        eden_install(&ini, &[pkg.clone(), tmp.path().join("Switch/BotW DLC.nsp")]).unwrap();
        let parsed = Ini::parse(&std::fs::read(&ini).unwrap()).unwrap();
        assert_eq!(eden_dirs(&parsed).len(), 1);
        assert!(same_dir(&eden_dirs(&parsed)[0], pkg.parent().unwrap()));
        assert_eq!(std::fs::read_to_string(ini.with_extension("ini.ibox-avant-contenus")).unwrap(), "[UI]\r\ntheme=default\r\n");
    }
}
