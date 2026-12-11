//! Wii en ligne par Wiimmfi : copie patchée de l'image, faite par iBox au premier « Jouer en ligne ».
//!
//! Dolphin n'a aucun réglage Wiimmfi : le jeu appelle les serveurs de Nintendo en HTTPS. Wiimm's ISO Tools
//! (`wit`, outil public de l'auteur de Wiimmfi) réécrit une copie : `--wiimmfi` équivaut à `--http --domain
//! wiimmfi.de --security-fix` [V wit.wiimm.de/wit/cmd-edit.html] (adresses du serveur dans `main.dol` et
//! `StaticR.rel`, correctif de sécurité propre au jeu). L'image d'origine n'est jamais modifiée.
//!
//! - `wit` 3.05a est téléchargé une fois depuis wit.wiimm.de (HTTPS, taille plafonnée) dans
//!   `<données>/tools/wit`.
//! - Une image RVZ (illisible par `wit`) passe d'abord par `DolphinTool convert -f iso` (outil livré avec
//!   Dolphin) dans un fichier temporaire.
//! - Copie : `<données>/wiimmfi/<ID6>.wbfs` (WBFS : seules les données utiles, lue par Dolphin), refaite si
//!   l'image d'origine change (taille ou date).

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};

/// Version de `wit` téléchargée.
pub const WIT_VERSION: &str = "v3.05a-r8638";

/// Plafond du téléchargement de `wit` (14,9 Mo sous Windows, 6,9 Mo sous Linux).
const WIT_MAX: u64 = 32 * 1024 * 1024;

/// Jeux Wii dont le jeu en ligne tourne sur Wiimmfi, par les trois premiers caractères de l'identifiant
/// (la région varie). Liste de départ : les plus joués ; d'autres jeux Wiimmfi passent par le même patch.
pub const GAMES: &[(&str, &str)] = &[
    ("RMC", "Mario Kart Wii"),
    ("RSB", "Super Smash Bros. Brawl"),
    ("RUU", "Animal Crossing: City Folk"),
    ("R4Q", "Mario Strikers Charged"),
    ("RPB", "Pokemon Battle Revolution"),
    ("RMK", "Mario Sports Mix"),
    ("SC2", "Mario & Sonic at the Olympic Winter Games"),
    ("RYW", "Bomberman Blast"),
    ("STK", "Tatsunoko vs. Capcom"),
];

/// Jeu Wiimmfi de l'identifiant Wii `id6` (`RMCP01`) : son nom.
pub fn game(id6: &str) -> Option<&'static str> {
    let id = id6.trim().to_ascii_uppercase();
    if id.len() != 6 || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    GAMES.iter().find(|(p, _)| id.starts_with(p)).map(|(_, n)| *n)
}

/// Adresse de l'archive de `wit` pour ce système.
pub fn wit_url() -> &'static str {
    if cfg!(windows) {
        "https://wit.wiimm.de/download/wit-v3.05a-r8638-cygwin64.zip"
    } else {
        "https://wit.wiimm.de/download/wit-v3.05a-r8638-x86_64.tar.gz"
    }
}

fn wit_name() -> &'static str {
    if cfg!(windows) { "wit.exe" } else { "wit" }
}

/// Premier fichier `name` sous `dir` (profondeur bornée).
fn find_file(dir: &Path, name: &str, depth: u32) -> Option<PathBuf> {
    let entries = std::fs::read_dir(dir).ok()?;
    let mut dirs = Vec::new();
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            dirs.push(p);
        } else if p.file_name().is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case(name)) {
            return Some(p);
        }
    }
    if depth == 0 {
        return None;
    }
    dirs.into_iter().find_map(|d| find_file(&d, name, depth - 1))
}

/// `wit` déjà téléchargé.
pub fn wit_installed(data_dir: &Path) -> Option<PathBuf> {
    find_file(&data_dir.join("tools").join("wit").join(WIT_VERSION), wit_name(), 3)
}

/// `wit`, téléchargé au besoin.
pub fn ensure_wit(data_dir: &Path) -> Result<PathBuf, String> {
    if let Some(p) = wit_installed(data_dir) {
        return Ok(p);
    }
    let dest = data_dir.join("tools").join("wit").join(WIT_VERSION);
    std::fs::create_dir_all(&dest).map_err(|e| crate::emulators::download::disk_message(&e))?;
    let http = crate::emulators::download::client()?;
    let url = wit_url();
    let mut resp = http.get(url).send().and_then(|r| r.error_for_status()).map_err(|e| crate::emulators::download::net_message(&e))?;
    if resp.url().host_str() != Some("wit.wiimm.de") {
        return Err("Téléchargement de Wiimm's ISO Tools redirigé ailleurs : arrêté.".into());
    }
    if resp.content_length().is_some_and(|n| n > WIT_MAX) {
        return Err("Wiimm's ISO Tools plus volumineux que prévu : arrêté.".into());
    }
    let file_name = url.rsplit('/').next().unwrap_or("wit.zip");
    let archive = dest.join(file_name);
    {
        use std::io::Read;
        let mut bytes = Vec::new();
        resp.by_ref().take(WIT_MAX + 1).read_to_end(&mut bytes).map_err(|_| "Connexion interrompue pendant le téléchargement.".to_string())?;
        if bytes.len() as u64 > WIT_MAX {
            return Err("Wiimm's ISO Tools plus volumineux que prévu : arrêté.".into());
        }
        std::fs::write(&archive, bytes).map_err(|e| crate::emulators::download::disk_message(&e))?;
    }
    let kind = crate::emulators::archive::kind_for(file_name).ok_or_else(|| "Archive de Wiimm's ISO Tools inconnue.".to_string())?;
    let cancel = std::sync::atomic::AtomicBool::new(false);
    crate::emulators::archive::extract(kind, &archive, &dest, &cancel, &mut |_| {})?;
    let _ = std::fs::remove_file(&archive);
    let wit = wit_installed(data_dir).ok_or_else(|| "Wiimm's ISO Tools introuvable dans l'archive.".to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&wit, std::fs::Permissions::from_mode(0o755));
    }
    Ok(wit)
}

/// Image d'origine dont la copie a été tirée.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stamp {
    pub source: PathBuf,
    pub size: u64,
    pub modified: u64,
}

pub fn stamp_of(source: &Path) -> Option<Stamp> {
    let m = std::fs::metadata(source).ok()?;
    let modified = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
    Some(Stamp { source: source.to_path_buf(), size: m.len(), modified })
}

/// Copie patchée de `id6` et sa fiche.
pub fn copy_paths(data_dir: &Path, id6: &str) -> (PathBuf, PathBuf) {
    let dir = data_dir.join("wiimmfi");
    let id = id6.trim().to_ascii_uppercase();
    (dir.join(format!("{id}.wbfs")), dir.join(format!("{id}.json")))
}

/// Copie à jour pour cette image d'origine.
pub fn ready_copy(data_dir: &Path, id6: &str, source: &Path) -> Option<PathBuf> {
    let (copy, stamp) = copy_paths(data_dir, id6);
    let saved: Stamp = serde_json::from_slice(&std::fs::read(stamp).ok()?).ok()?;
    (copy.is_file() && Some(saved) == stamp_of(source)).then_some(copy)
}

/// Image RVZ ou WIA compressée par Dolphin : `wit` ne lit pas le RVZ.
pub fn needs_conversion(source: &Path) -> bool {
    source.extension().is_some_and(|e| e.eq_ignore_ascii_case("rvz"))
}

/// `DolphinTool` livré à côté de Dolphin.
pub fn dolphin_tool(dolphin_exe: &Path) -> Option<PathBuf> {
    let dir = dolphin_exe.parent()?;
    ["DolphinTool.exe", "dolphin-tool", "DolphinTool"].iter().map(|n| dir.join(n)).find(|p| p.is_file())
}

/// Arguments de `wit` : copie WBFS patchée pour Wiimmfi, écrasée si présente.
pub fn wit_args(source: &Path, dest: &Path) -> Vec<String> {
    vec![
        "copy".into(),
        source.to_string_lossy().into_owned(),
        dest.to_string_lossy().into_owned(),
        "--wbfs".into(),
        "--wiimmfi".into(),
        "--overwrite".into(),
        "--quiet".into(),
    ]
}

/// Arguments de `DolphinTool` : image ISO non compressée.
pub fn convert_args(source: &Path, dest: &Path) -> Vec<String> {
    vec!["convert".into(), "-i".into(), source.to_string_lossy().into_owned(), "-o".into(), dest.to_string_lossy().into_owned(), "-f".into(), "iso".into()]
}

fn run(exe: &Path, args: &[String], (no_start, failed): (&str, &str)) -> Result<(), String> {
    let mut cmd = Command::new(exe);
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = cmd.output().map_err(|_| no_start.to_string())?;
    if !out.status.success() {
        return Err(failed.to_string());
    }
    Ok(())
}

/// Espace demandé : la copie WBFS (au plus la taille d'une image Wii simple couche), plus l'ISO temporaire.
pub fn space_needed(source_size: u64, convert: bool) -> u64 {
    const WII_ISO: u64 = 4_699_979_776;
    let copy = source_size.min(WII_ISO) + 256 * 1024 * 1024;
    if convert { copy + WII_ISO } else { copy }
}

/// Espace libre du disque qui porte `path`.
fn free_space(path: &Path) -> Option<u64> {
    let target = std::fs::canonicalize(path).ok()?;
    let disks = sysinfo::Disks::new_with_refreshed_list();
    disks.list().iter().filter(|d| target.starts_with(d.mount_point())).max_by_key(|d| d.mount_point().as_os_str().len()).map(|d| d.available_space())
}

/// Fait la copie patchée (plusieurs minutes la première fois) et la renvoie.
pub fn prepare(data_dir: &Path, id6: &str, source: &Path, dolphin_exe: &Path) -> Result<PathBuf, String> {
    if let Some(c) = ready_copy(data_dir, id6, source) {
        return Ok(c);
    }
    let stamp = stamp_of(source).ok_or_else(|| "Image du jeu introuvable.".to_string())?;
    let (copy, stamp_path) = copy_paths(data_dir, id6);
    let dir = copy.parent().map(Path::to_path_buf).unwrap_or_else(|| data_dir.to_path_buf());
    std::fs::create_dir_all(&dir).map_err(|e| crate::emulators::download::disk_message(&e))?;
    let convert = needs_conversion(source);
    if free_space(&dir).is_some_and(|free| free < space_needed(stamp.size, convert)) {
        return Err("Pas assez d’espace libre pour la copie Wiimmfi du jeu.".into());
    }
    let wit = ensure_wit(data_dir)?;
    let _ = std::fs::remove_file(&stamp_path);
    let temp = dir.join(format!("{}.tmp.iso", id6.trim().to_ascii_uppercase()));
    let input = if convert {
        let tool = dolphin_tool(dolphin_exe).ok_or_else(|| "Image RVZ : DolphinTool est introuvable à côté de Dolphin.".to_string())?;
        let r = run(&tool, &convert_args(source, &temp), ("La décompression de l’image RVZ n’a pas pu démarrer.", "La décompression de l’image RVZ a échoué."));
        if let Err(e) = r {
            let _ = std::fs::remove_file(&temp);
            return Err(e);
        }
        temp.clone()
    } else {
        source.to_path_buf()
    };
    let r = run(&wit, &wit_args(&input, &copy), ("Le patch Wiimmfi n’a pas pu démarrer.", "Le patch Wiimmfi a échoué."));
    let _ = std::fs::remove_file(&temp);
    if let Err(e) = r {
        let _ = std::fs::remove_file(&copy);
        return Err(e);
    }
    std::fs::write(&stamp_path, serde_json::to_vec(&stamp).unwrap_or_default()).map_err(|e| crate::emulators::download::disk_message(&e))?;
    Ok(copy)
}

/// Arguments de lancement avec la copie patchée à la place de l'image d'origine.
pub fn swap_image(args: &[String], original: &str, copy: &Path) -> Vec<String> {
    let copy = copy.to_string_lossy();
    args.iter().map(|a| if a.contains(original) && !original.is_empty() { a.replace(original, &copy) } else { a.clone() }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jeux_et_arguments() {
        assert_eq!(game("RMCP01"), Some("Mario Kart Wii"));
        assert_eq!(game("rsbe01"), Some("Super Smash Bros. Brawl"));
        assert_eq!(game("GALE01"), None);
        assert_eq!(game("RMC"), None);
        let a = wit_args(Path::new("C:/Jeux/MKW.iso"), Path::new("D:/ibox/wiimmfi/RMCP01.wbfs"));
        assert_eq!(a[0], "copy");
        assert!(a.contains(&"--wiimmfi".to_string()) && a.contains(&"--wbfs".to_string()));
        assert_eq!(convert_args(Path::new("a.rvz"), Path::new("b.iso"))[5..], ["-f".to_string(), "iso".to_string()]);
        assert!(needs_conversion(Path::new("x/MKW.RVZ")) && !needs_conversion(Path::new("x/MKW.wbfs")));
        let args = vec!["-b".to_string(), "-e".to_string(), "C:/Jeux/MKW.rvz".to_string()];
        assert_eq!(swap_image(&args, "C:/Jeux/MKW.rvz", Path::new("D:/w/RMCP01.wbfs"))[2], "D:/w/RMCP01.wbfs");
        assert!(space_needed(1_000, true) > space_needed(1_000, false));
    }

    #[test]
    fn copie_refaite_si_l_image_change() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("MKW.iso");
        std::fs::write(&src, b"image").unwrap();
        assert!(ready_copy(dir.path(), "RMCP01", &src).is_none());
        let (copy, stamp) = copy_paths(dir.path(), "rmcp01");
        std::fs::create_dir_all(copy.parent().unwrap()).unwrap();
        std::fs::write(&copy, b"patch").unwrap();
        std::fs::write(&stamp, serde_json::to_vec(&stamp_of(&src).unwrap()).unwrap()).unwrap();
        assert_eq!(ready_copy(dir.path(), "RMCP01", &src), Some(copy));
        std::fs::write(&src, b"autre image").unwrap();
        assert!(ready_copy(dir.path(), "RMCP01", &src).is_none());
    }
}
