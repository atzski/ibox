//! Cœurs libretro installés à la demande dans n'importe quel RetroArch : jeu dont la console n'a
//! pas de cœur choisi, cœur choisi disparu, cœur de l'hôte absent chez l'invité (jeu en ligne).
//! Source : le serveur officiel de libretro (même adresse que les cœurs d'iBox Platforms).

use super::archive;
use super::catalog::Archive;
use super::download::{self, DownloadError, Resolved};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use walkdir::WalkDir;

/// Taille maximale d'un cœur téléchargé (les plus gros, MAME mis à part, font quelques dizaines de Mo).
const MAX_CORE: u64 = 150 * 1024 * 1024;

/// Nom de cœur sûr, sans extension : `snes9x_libretro` (accepte `snes9x_libretro.dll` ou `.so`).
/// Le nom peut venir d'un autre joueur (cœur de l'hôte) : rien d'autre que `[a-z0-9_]…_libretro`.
pub fn stem(name: &str) -> Option<String> {
    let s = name.strip_suffix(".dll").or_else(|| name.strip_suffix(".so")).unwrap_or(name);
    let ok = s.len() <= 64 && s.ends_with("_libretro") && s.len() > "_libretro".len() && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
    ok.then(|| s.to_string())
}

/// Cœurs conseillés pour une console, le meilleur d'abord : ceux qui jouent bien en ligne
/// (profils du jeu en ligne), puis les suggestions de RetroArch.
pub fn recommended(platform: &str) -> Vec<String> {
    let mut out: Vec<String> = crate::netplay::profiles::for_game(platform, None).cores;
    for c in crate::launcher::profiles::suggested_cores(platform) {
        if let Some(s) = stem(c) {
            if !out.contains(&s) {
                out.push(s);
            }
        }
    }
    out.retain(|c| stem(c).is_some());
    out
}

/// Nom lisible d'un cœur : `snes9x_libretro` → `Snes9x`, `genesis_plus_gx_libretro` → `Genesis Plus Gx`.
pub fn display_name(core: &str) -> String {
    let s = stem(core).unwrap_or_else(|| core.to_string());
    let base = s.strip_suffix("_libretro").unwrap_or(&s);
    base.split('_')
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut c = w.chars();
            c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Fichier du cœur sur ce système : `snes9x_libretro.dll` (Windows) ou `.so`.
pub fn file_of(stem: &str) -> String {
    crate::launcher::profiles::core_file(&format!("{stem}.dll"))
}

fn source(stem: &str) -> Resolved {
    let file = file_of(stem);
    let os = if cfg!(windows) { "windows" } else { "linux" };
    Resolved { version: "nightly".into(), url: format!("https://buildbot.libretro.com/nightly/{os}/x86_64/latest/{file}.zip"), file_name: format!("{file}.zip"), size: None, sha256: None }
}

/// Télécharge le cœur `stem` et le place dans le dossier `cores` du RetroArch `exe`.
/// Renvoie le chemin du cœur installé. Un cœur déjà présent n'est pas retéléchargé.
pub fn install(http: &reqwest::blocking::Client, exe: &Path, stem_name: &str, cancel: &AtomicBool) -> Result<PathBuf, String> {
    let stem_name = stem(stem_name).ok_or("nom de cœur invalide")?;
    let file = file_of(&stem_name);
    let cores = crate::launcher::profiles::cores_dir(exe);
    let target = cores.join(&file);
    if target.is_file() {
        return Ok(target);
    }
    fs::create_dir_all(&cores).map_err(|e| download::disk_message(&e))?;
    // préparation à côté du dossier des cœurs (même disque : le fichier est renommé, pas copié)
    let work = cores.join(format!(".ibox-{stem_name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&work);
    fs::create_dir_all(&work).map_err(|e| download::disk_message(&e))?;
    let result = (|| -> Result<PathBuf, String> {
        let r = source(&stem_name);
        let zip = work.join(&r.file_name);
        match download::download(http, &r, &zip, MAX_CORE, cancel, |_, _, _| {}) {
            Ok(_) => {}
            Err(DownloadError::Cancelled) => return Err("annulé".into()),
            Err(DownloadError::Failed(m)) if m.contains("404") => return Err(format!("le cœur {} n'existe pas sur le serveur de libretro", display_name(&stem_name))),
            Err(DownloadError::Failed(m)) => return Err(m),
        }
        let out = work.join("contenu");
        archive::extract(Archive::Zip, &zip, &out, cancel, &mut |_| {})?;
        let found = WalkDir::new(&out)
            .max_depth(3)
            .into_iter()
            .flatten()
            .find(|e| e.file_type().is_file() && e.file_name().to_string_lossy().eq_ignore_ascii_case(&file))
            .map(|e| e.into_path())
            .filter(|p| if cfg!(windows) { super::install::is_pe(p) } else { super::install::is_elf(p) })
            .ok_or("cœur introuvable dans l'archive officielle")?;
        verify_crc(http, &r.url, &found)?;
        fs::rename(&found, &target).or_else(|_| fs::copy(&found, &target).map(|_| ())).map_err(|e| download::disk_message(&e))?;
        Ok(target.clone())
    })();
    let _ = fs::remove_dir_all(&work);
    result
}

/// Cœur extrait comparé au CRC32 publié par le buildbot de libretro (s'il est lisible).
pub fn verify_crc(http: &reqwest::blocking::Client, url: &str, core: &Path) -> Result<(), String> {
    let Some(expected) = download::buildbot_crc(http, url) else { return Ok(()) };
    let bytes = fs::read(core).map_err(|e| download::disk_message(&e))?;
    if crc32fast::hash(&bytes) != expected {
        return Err("empreinte CRC32 différente de celle publiée par libretro : cœur rejeté".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noms_de_coeur_surs() {
        assert_eq!(stem("snes9x_libretro").as_deref(), Some("snes9x_libretro"));
        assert_eq!(stem("snes9x_libretro.dll").as_deref(), Some("snes9x_libretro"));
        assert_eq!(stem("mupen64plus_next_libretro.so").as_deref(), Some("mupen64plus_next_libretro"));
        for bad in ["", "_libretro", "../snes9x_libretro", "snes9x", "Snes9x_libretro", "a b_libretro", "x\\y_libretro", "snes9x_libretro.exe"] {
            assert_eq!(stem(bad), None, "{bad}");
        }
    }

    #[test]
    fn coeurs_conseilles() {
        let snes = recommended("snes");
        assert_eq!(snes.first().map(String::as_str), Some("snes9x_libretro"));
        assert!(snes.contains(&"bsnes_libretro".to_string()));
        let mut d = snes.clone();
        d.dedup();
        assert_eq!(d.len(), snes.len());
        assert!(recommended("console-inconnue").is_empty());
    }

    /// `cargo test --lib telechargement_reel -- --ignored`
    #[test]
    #[ignore = "réseau : télécharge un vrai cœur depuis le serveur de libretro"]
    fn telechargement_reel() {
        let dir = std::env::temp_dir().join(format!("ibox-coeur-essai-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let exe = dir.join(if cfg!(windows) { "retroarch.exe" } else { "retroarch" });
        fs::write(&exe, b"").unwrap();
        let http = download::client().unwrap();
        let path = install(&http, &exe, "snes9x_libretro", &AtomicBool::new(false)).unwrap();
        assert!(fs::metadata(&path).unwrap().len() > 100_000, "cœur trop petit");
        // rien d'autre dans le dossier des cœurs (préparation effacée)
        let left: Vec<_> = fs::read_dir(path.parent().unwrap()).unwrap().flatten().map(|e| e.file_name()).collect();
        assert_eq!(left.len(), 1, "{left:?}");
        // déjà là : pas de second téléchargement
        assert_eq!(install(&http, &exe, "snes9x_libretro.dll", &AtomicBool::new(false)).unwrap(), path);
        assert!(install(&http, &exe, "../x_libretro", &AtomicBool::new(false)).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn noms_lisibles_et_source() {
        assert_eq!(display_name("snes9x_libretro"), "Snes9x");
        assert_eq!(display_name("genesis_plus_gx_libretro.dll"), "Genesis Plus Gx");
        let r = source("snes9x_libretro");
        assert!(r.url.starts_with("https://buildbot.libretro.com/nightly/"));
        assert!(r.url.ends_with(&format!("{}.zip", file_of("snes9x_libretro"))));
        assert!(super::super::catalog::host_allowed(&r.url.parse().unwrap()));
    }
}
