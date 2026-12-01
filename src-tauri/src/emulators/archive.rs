//! Extraction sûre d'une archive (.zip, .7z, .tar.xz, .tar.gz) ou d'un programme seul (.exe) dans un dossier temporaire isolé :
//! aucun chemin absolu, aucun « .. », aucun lien symbolique, taille totale et
//! nombre de fichiers plafonnés, annulable.

use super::catalog::Archive;
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

pub const MAX_ENTRIES: usize = 60_000;
pub const MAX_TOTAL: u64 = 4 * 1024 * 1024 * 1024;

/// Chemin relatif sûr à l'intérieur du dossier cible, ou `None` s'il faut refuser l'entrée.
pub fn safe_relative(name: &str) -> Option<PathBuf> {
    let name = name.replace('\\', "/");
    if name.is_empty() || name.starts_with('/') || name.contains(':') || name.contains('\0') {
        return None;
    }
    let mut out = PathBuf::new();
    for part in Path::new(&name).components() {
        match part {
            Component::Normal(p) => {
                let s = p.to_string_lossy();
                // noms réservés de Windows et points finaux (C:\a\con, « a. »)
                let stem = s.split('.').next().unwrap_or("").to_ascii_lowercase();
                if matches!(stem.as_str(), "con" | "prn" | "aux" | "nul" | "com1" | "com2" | "com3" | "lpt1" | "lpt2") || s.ends_with(['.', ' ']) {
                    return None;
                }
                out.push(p);
            }
            Component::CurDir => {}
            _ => return None,
        }
    }
    (!out.as_os_str().is_empty()).then_some(out)
}

#[derive(Debug, Default)]
pub struct Stats {
    pub files: usize,
    pub bytes: u64,
}

pub fn extract(kind: Archive, archive: &Path, dest: &Path, cancel: &AtomicBool, progress: &mut dyn FnMut(u64)) -> Result<Stats, String> {
    fs::create_dir_all(dest).map_err(|e| super::download::disk_message(&e))?;
    match kind {
        Archive::Zip => extract_zip(archive, dest, cancel, progress),
        Archive::SevenZ => extract_7z(archive, dest, cancel, progress),
        Archive::TarXz => {
            let file = fs::File::open(archive).map_err(|e| super::download::disk_message(&e))?;
            extract_tar(lzma_rust2::XzReader::new(std::io::BufReader::new(file), true), dest, cancel, progress)
        }
        Archive::TarGz => {
            let file = fs::File::open(archive).map_err(|e| super::download::disk_message(&e))?;
            extract_tar(flate2::read::GzDecoder::new(std::io::BufReader::new(file)), dest, cancel, progress)
        }
        Archive::Exe => place_exe(archive, dest),
    }
}

/// Type d'archive d'après le nom du fichier téléchargé (`.tar.xz`, `.tar_.xz` de GitHub…).
pub fn kind_for(file_name: &str) -> Option<Archive> {
    let n = file_name.to_ascii_lowercase();
    if n.ends_with(".xz") && n.contains(".tar") {
        Some(Archive::TarXz)
    } else if n.ends_with(".tar.gz") || n.ends_with(".tgz") {
        Some(Archive::TarGz)
    } else if n.ends_with(".exe") {
        Some(Archive::Exe)
    } else if n.ends_with(".zip") {
        Some(Archive::Zip)
    } else if n.ends_with(".7z") {
        Some(Archive::SevenZ)
    } else {
        None
    }
}

/// Exécutable publié seul (VIctory-NVIDIA : `victory.exe`) : copié tel quel, sous son nom, après
/// contrôle de la signature d'un programme Windows (`MZ`).
fn place_exe(file: &Path, dest: &Path) -> Result<Stats, String> {
    let name = file.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let rel = safe_relative(&name).filter(|r| r.components().count() == 1).ok_or_else(|| format!("nom de programme refusé : « {name} »"))?;
    let mut head = [0u8; 2];
    fs::File::open(file).and_then(|mut f| f.read_exact(&mut head)).map_err(|_| "programme téléchargé illisible".to_string())?;
    if &head != b"MZ" {
        return Err("le fichier téléchargé n'est pas un programme Windows".into());
    }
    let bytes = fs::copy(file, dest.join(rel)).map_err(|e| super::download::disk_message(&e))?;
    Ok(Stats { files: 1, bytes })
}

/// `.tar.xz` et `.tar.gz` : mêmes refus que le zip (chemins dangereux, liens, taille), droits
/// d'exécution gardés.
fn extract_tar<R: Read>(reader: R, dest: &Path, cancel: &AtomicBool, progress: &mut dyn FnMut(u64)) -> Result<Stats, String> {
    let mut tar = tar::Archive::new(reader);
    let mut stats = Stats::default();
    for entry in tar.entries().map_err(|_| "archive tar illisible".to_string())? {
        let mut entry = entry.map_err(|_| "archive tar endommagée".to_string())?;
        let kind = entry.header().entry_type();
        let name = entry.path().map_err(|_| "nom de fichier illisible".to_string())?.to_string_lossy().into_owned();
        if kind.is_symlink() || kind.is_hard_link() {
            return Err("archive refusée : lien symbolique".into());
        }
        let rel = safe_relative(&name).ok_or_else(|| format!("archive refusée : chemin dangereux « {name} »"))?;
        if kind.is_dir() {
            fs::create_dir_all(dest.join(&rel)).map_err(|e| super::download::disk_message(&e))?;
            continue;
        }
        if !kind.is_file() {
            continue;
        }
        let mode = entry.header().mode().unwrap_or(0o644);
        write_entry(dest, &rel, &mut entry, &mut stats, cancel)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(dest.join(&rel), fs::Permissions::from_mode(mode & 0o755));
        }
        let _ = mode;
        progress(stats.bytes);
    }
    Ok(stats)
}

fn write_entry(dest: &Path, rel: &Path, reader: &mut dyn Read, stats: &mut Stats, cancel: &AtomicBool) -> Result<(), String> {
    let target = dest.join(rel);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| super::download::disk_message(&e))?;
        // un dossier parent ne doit pas être un lien ou un point de réanalyse
        if fs::symlink_metadata(parent).map(|m| m.file_type().is_symlink()).unwrap_or(true) {
            return Err("archive refusée : lien symbolique".into());
        }
    }
    let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&target).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists { "archive refusée : fichier en double".to_string() } else { super::download::disk_message(&e) }
    })?;
    let mut buf = vec![0u8; 128 * 1024];
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("annulé".into());
        }
        let n = reader.read(&mut buf).map_err(|_| "archive endommagée".to_string())?;
        if n == 0 {
            break;
        }
        stats.bytes += n as u64;
        if stats.bytes > MAX_TOTAL {
            return Err("archive refusée : contenu trop volumineux".into());
        }
        file.write_all(&buf[..n]).map_err(|e| super::download::disk_message(&e))?;
    }
    stats.files += 1;
    if stats.files > MAX_ENTRIES {
        return Err("archive refusée : trop de fichiers".into());
    }
    Ok(())
}

fn extract_zip(archive: &Path, dest: &Path, cancel: &AtomicBool, progress: &mut dyn FnMut(u64)) -> Result<Stats, String> {
    let file = fs::File::open(archive).map_err(|e| super::download::disk_message(&e))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|_| "archive ZIP illisible".to_string())?;
    if zip.len() > MAX_ENTRIES {
        return Err("archive refusée : trop de fichiers".into());
    }
    let mut stats = Stats::default();
    for i in 0..zip.len() {
        let mut item = zip.by_index(i).map_err(|e| format!("archive ZIP endommagée ({e})"))?;
        let name = item.name().map_err(|_| "nom de fichier illisible".to_string())?.into_owned();
        if item.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000) {
            return Err("archive refusée : lien symbolique".into());
        }
        let rel = safe_relative(&name).ok_or_else(|| format!("archive refusée : chemin dangereux « {name} »"))?;
        if item.is_dir() {
            fs::create_dir_all(dest.join(&rel)).map_err(|e| super::download::disk_message(&e))?;
            continue;
        }
        if stats.bytes + item.size() > MAX_TOTAL {
            return Err("archive refusée : contenu trop volumineux".into());
        }
        write_entry(dest, &rel, &mut item, &mut stats, cancel)?;
        progress(stats.bytes);
    }
    Ok(stats)
}

fn extract_7z(archive: &Path, dest: &Path, cancel: &AtomicBool, progress: &mut dyn FnMut(u64)) -> Result<Stats, String> {
    let mut reader = sevenz_rust2::ArchiveReader::open(archive, sevenz_rust2::Password::empty()).map_err(|_| "archive 7z illisible".to_string())?;
    let mut stats = Stats::default();
    let mut failure: Option<String> = None;
    let res = reader.for_each_entries(|entry, data| {
        if entry.is_anti_item() {
            return Ok(true);
        }
        let Some(rel) = safe_relative(entry.name()) else {
            failure = Some(format!("archive refusée : chemin dangereux « {} »", entry.name()));
            return Ok(false);
        };
        // attributs Windows : FILE_ATTRIBUTE_REPARSE_POINT (0x400) ; Unix : lien symbolique
        let attrs = entry.windows_attributes();
        if attrs & 0x400 != 0 || (attrs & 0x8000 != 0 && (attrs >> 16) & 0o170000 == 0o120000) {
            failure = Some("archive refusée : lien symbolique".into());
            return Ok(false);
        }
        if entry.is_directory() {
            if let Err(e) = fs::create_dir_all(dest.join(&rel)) {
                failure = Some(super::download::disk_message(&e));
                return Ok(false);
            }
            return Ok(true);
        }
        if let Err(e) = write_entry(dest, &rel, data, &mut stats, cancel) {
            failure = Some(e);
            return Ok(false);
        }
        progress(stats.bytes);
        Ok(true)
    });
    if let Some(f) = failure {
        return Err(f);
    }
    res.map_err(|e| format!("archive 7z endommagée ({e})"))?;
    Ok(stats)
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::SimpleFileOptions;

    #[test]
    fn chemins_dangereux_refuses() {
        assert!(safe_relative("../evil.exe").is_none());
        assert!(safe_relative("a/../../evil.exe").is_none());
        assert!(safe_relative("/abs/evil.exe").is_none());
        assert!(safe_relative("C:/Windows/evil.exe").is_none());
        assert!(safe_relative("C:evil.exe").is_none());
        assert!(safe_relative("dir\\..\\..\\evil.exe").is_none());
        assert!(safe_relative("con.txt").is_none());
        assert!(safe_relative("a/b.").is_none());
        assert_eq!(safe_relative("./PPSSPP/PPSSPPWindows64.exe").unwrap(), PathBuf::from("PPSSPP").join("PPSSPPWindows64.exe"));
    }

    fn make_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let mut w = zip::ZipWriter::new(fs::File::create(path).unwrap());
        for (n, d) in entries {
            w.start_file(*n, SimpleFileOptions::default()).unwrap();
            w.write_all(d).unwrap();
        }
        w.finish().unwrap();
    }

    #[test]
    fn zip_valide_extrait() {
        let t = tempfile::tempdir().unwrap();
        let z = t.path().join("a.zip");
        make_zip(&z, &[("emu/emu.exe", b"MZ.."), ("emu/readme.txt", b"hello")]);
        let s = extract(Archive::Zip, &z, &t.path().join("out"), &AtomicBool::new(false), &mut |_| {}).unwrap();
        assert_eq!((s.files, s.bytes), (2, 9));
        assert!(t.path().join("out/emu/emu.exe").is_file());
    }

    #[test]
    fn zip_avec_traversee_refuse() {
        let t = tempfile::tempdir().unwrap();
        let z = t.path().join("evil.zip");
        make_zip(&z, &[("ok.txt", b"1"), ("../../evil.exe", b"MZ")]);
        let err = extract(Archive::Zip, &z, &t.path().join("out"), &AtomicBool::new(false), &mut |_| {}).unwrap_err();
        assert!(err.contains("chemin dangereux"), "{err}");
        assert!(!t.path().join("evil.exe").exists());
    }

    #[test]
    fn archive_invalide_refusee() {
        let t = tempfile::tempdir().unwrap();
        let z = t.path().join("faux.zip");
        fs::write(&z, b"pas une archive").unwrap();
        assert!(extract(Archive::Zip, &z, &t.path().join("o"), &AtomicBool::new(false), &mut |_| {}).is_err());
        let s = t.path().join("faux.7z");
        fs::write(&s, b"pas une archive").unwrap();
        assert!(extract(Archive::SevenZ, &s, &t.path().join("o2"), &AtomicBool::new(false), &mut |_| {}).is_err());
    }

    #[test]
    fn tar_xz_linux_extrait_avec_ses_droits() {
        let t = tempfile::tempdir().unwrap();
        let (ok, evil) = (t.path().join("x.tar.xz"), t.path().join("e.tar.xz"));
        std::fs::write(&ok, include_bytes!("fixtures/xenia-like.tar.xz")).unwrap();
        std::fs::write(&evil, include_bytes!("fixtures/evil.tar.xz")).unwrap();
        assert!(matches!(kind_for("xenia_canary_linux.tar_.xz"), Some(Archive::TarXz)));
        assert!(matches!(kind_for("Mesen_2.1.1_Linux_x64.zip"), Some(Archive::Zip)));
        assert!(kind_for("emu.AppImage").is_none());
        let dest = t.path().join("out");
        let stats = extract(Archive::TarXz, &ok, &dest, &AtomicBool::new(false), &mut |_| {}).unwrap();
        assert_eq!(stats.files, 2);
        let exe = dest.join("build/bin/Linux/Release/xenia_canary");
        assert!(exe.is_file());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&exe).unwrap().permissions().mode() & 0o777, 0o755);
        }
        let err = extract(Archive::TarXz, &evil, &t.path().join("out2"), &AtomicBool::new(false), &mut |_| {}).unwrap_err();
        assert!(err.contains("dangereux"), "{err}");
        assert!(!t.path().join("evil").exists());
    }

    /// `.tar.gz` (versions Linux de KytyPS5 et SharpEmu) : fabriqué ici, avec un lien et une traversée.
    fn make_tar_gz(path: &Path, entries: &[(&str, &[u8], u32)], symlink: Option<(&str, &str)>) {
        let gz = flate2::write::GzEncoder::new(fs::File::create(path).unwrap(), flate2::Compression::fast());
        let mut b = tar::Builder::new(gz);
        for (name, data, mode) in entries {
            let mut h = tar::Header::new_gnu();
            h.set_size(data.len() as u64);
            h.set_mode(*mode);
            h.set_entry_type(tar::EntryType::Regular);
            // chemin écrit à la main : `set_path` refuse « .. », une archive hostile ne s'en prive pas
            let raw = &mut h.as_old_mut().name;
            raw[..name.len()].copy_from_slice(name.as_bytes());
            h.set_cksum();
            b.append(&h, *data).unwrap();
        }
        if let Some((name, target)) = symlink {
            let mut h = tar::Header::new_gnu();
            h.set_entry_type(tar::EntryType::Symlink);
            h.set_size(0);
            h.set_path(name).unwrap();
            h.set_link_name(target).unwrap();
            h.set_cksum();
            b.append(&h, &[][..]).unwrap();
        }
        b.into_inner().unwrap().finish().unwrap();
    }

    #[test]
    fn tar_gz_linux_extrait_avec_ses_droits() {
        let t = tempfile::tempdir().unwrap();
        assert!(matches!(kind_for("KytyPS5-2026-11-30-8b857b3-Linux-x86_64.tar.gz"), Some(Archive::TarGz)));
        assert!(matches!(kind_for("sharpemu-0.0.8-release.2-linux-x64.tar.gz"), Some(Archive::TarGz)));
        let ok = t.path().join("kyty.tar.gz");
        make_tar_gz(&ok, &[("./kyty_emulator", b"\x7fELF", 0o755), ("./qt.conf", b"[Paths]", 0o644)], None);
        let dest = t.path().join("out");
        let stats = extract(Archive::TarGz, &ok, &dest, &AtomicBool::new(false), &mut |_| {}).unwrap();
        assert_eq!(stats.files, 2);
        assert!(dest.join("kyty_emulator").is_file());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(dest.join("kyty_emulator")).unwrap().permissions().mode() & 0o777, 0o755);
        }
        let evil = t.path().join("evil.tar.gz");
        make_tar_gz(&evil, &[("../../evil", b"x", 0o755)], None);
        let err = extract(Archive::TarGz, &evil, &t.path().join("o2"), &AtomicBool::new(false), &mut |_| {}).unwrap_err();
        assert!(err.contains("dangereux"), "{err}");
        let link = t.path().join("link.tar.gz");
        make_tar_gz(&link, &[("a", b"x", 0o644)], Some(("b", "/etc/passwd")));
        let err = extract(Archive::TarGz, &link, &t.path().join("o3"), &AtomicBool::new(false), &mut |_| {}).unwrap_err();
        assert!(err.contains("lien"), "{err}");
        let bad = t.path().join("faux.tar.gz");
        fs::write(&bad, b"pas une archive").unwrap();
        assert!(extract(Archive::TarGz, &bad, &t.path().join("o4"), &AtomicBool::new(false), &mut |_| {}).is_err());
    }

    #[test]
    fn programme_seul_copie_tel_quel() {
        let t = tempfile::tempdir().unwrap();
        assert!(matches!(kind_for("victory.exe"), Some(Archive::Exe)));
        let exe = t.path().join("victory.exe");
        fs::write(&exe, b"MZ\x90\x00programme").unwrap();
        let dest = t.path().join("out");
        let s = extract(Archive::Exe, &exe, &dest, &AtomicBool::new(false), &mut |_| {}).unwrap();
        assert_eq!(s.files, 1);
        assert_eq!(fs::read(dest.join("victory.exe")).unwrap(), fs::read(&exe).unwrap());
        // une page d'erreur HTML enregistrée sous ce nom n'est pas un programme
        let html = t.path().join("autre.exe");
        fs::write(&html, b"<html>").unwrap();
        let err = extract(Archive::Exe, &html, &t.path().join("o2"), &AtomicBool::new(false), &mut |_| {}).unwrap_err();
        assert!(err.contains("programme Windows"), "{err}");
    }

    #[test]
    fn extraction_annulable() {
        let t = tempfile::tempdir().unwrap();
        let z = t.path().join("a.zip");
        make_zip(&z, &[("a.bin", &[0u8; 1000])]);
        let err = extract(Archive::Zip, &z, &t.path().join("out"), &AtomicBool::new(true), &mut |_| {}).unwrap_err();
        assert_eq!(err, "annulé");
    }
}
