//! Reprendre une installation existante (ES-DE, dossiers déjà rangés) sans rien déplacer.
//!
//! Lecture seule : `es_settings.xml` d'ES-DE (dossier des ROM, dossier des médias), dossiers de
//! ROM rangés par console (`ROMs/snes`, `ROMs/psx`…), dossiers de BIOS, médias téléchargés par
//! ES-DE. [`scan`] dit ce qu'il a trouvé ; la commande `android_existing_apply` ajoute les dossiers
//! choisis à la bibliothèque tels quels, et `android_existing_media` copie dans iBox les images
//! d'ES-DE des jeux qui n'en ont pas (l'original reste, rien n'est remplacé).

use crate::scanner::formats;
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

/// Système ES-DE → console iBox (mêmes noms que `scripts/android-emulators.mjs`), pour les noms
/// que la table des consoles ne connaît pas déjà (`shared/platform-formats.json`).
const ESDE_SYSTEMS: &[(&str, &str)] = &[
    ("gc", "gamecube"), ("nds", "ds"), ("n3ds", "3ds"), ("psx", "ps1"), ("atarijaguar", "jaguar"),
    ("genesis", "megadrive"), ("sfc", "snes"), ("famicom", "nes"), ("ps2", "ps2"), ("psp", "psp"),
    ("wiiu", "wiiu"), ("xbox360", "xbox360"), ("ps3", "ps3"), ("switch", "switch"),
];

/// Console iBox d'un dossier rangé à la manière d'ES-DE (ou d'un nom courant).
pub fn platform_of_dir(name: &str) -> Option<&'static str> {
    let lower = name.trim().to_lowercase();
    ESDE_SYSTEMS.iter().find(|(s, _)| *s == lower).map(|(_, p)| *p).or_else(|| formats::platform_from_folder_names([lower.as_str()]))
}

/// Système ES-DE d'une console iBox (dossiers de `downloaded_media`).
pub fn esde_systems_of(platform: &str) -> Vec<String> {
    let mut out: Vec<String> = ESDE_SYSTEMS.iter().filter(|(_, p)| *p == platform).map(|(s, _)| s.to_string()).collect();
    out.push(platform.to_string());
    out
}

/// Réglages d'ES-DE utiles à iBox.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EsSettings {
    /// `ROMDirectory` (vide : dossier par défaut d'ES-DE).
    pub rom_directory: Option<String>,
    /// `MediaDirectory` (vide : `ES-DE/downloaded_media`).
    pub media_directory: Option<String>,
}

fn unescape(s: &str) -> String {
    s.replace("&quot;", "\"").replace("&apos;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

/// Valeur de l'attribut `attr` dans une balise.
fn attr<'a>(tag: &'a str, attr: &str) -> Option<&'a str> {
    let key = format!("{attr}=\"");
    let mut from = 0;
    while let Some(at) = tag[from..].find(&key) {
        let start = from + at;
        // « name=" » ne doit pas être la fin de « filename=" »
        if start == 0 || tag[..start].ends_with(char::is_whitespace) {
            let rest = &tag[start + key.len()..];
            return rest.find('"').map(|end| &rest[..end]);
        }
        from = start + key.len();
    }
    None
}

/// Lit `es_settings.xml` (balises `<string name="…" value="…" />`, sans racine commune).
pub fn parse_es_settings(xml: &str) -> EsSettings {
    let mut out = EsSettings::default();
    for tag in xml.split('<').skip(1) {
        let tag = tag.split('>').next().unwrap_or_default();
        if !tag.starts_with("string") {
            continue;
        }
        let (Some(name), Some(value)) = (attr(tag, "name"), attr(tag, "value")) else { continue };
        let value = unescape(value).trim().to_string();
        let value = (!value.is_empty()).then_some(value);
        match name {
            "ROMDirectory" => out.rom_directory = value,
            "MediaDirectory" => out.media_directory = value,
            _ => {}
        }
    }
    out
}

/// Chemin d'ES-DE remis en chemin complet : `~` = racine de la mémoire interne,
/// `%ESPATH%` = dossier d'ES-DE.
pub fn expand(value: &str, home: &Path, es_dir: &Path) -> PathBuf {
    let v = value.trim();
    if let Some(rest) = v.strip_prefix("%ESPATH%") {
        return es_dir.join(rest.trim_start_matches(['/', '\\']));
    }
    if v == "~" {
        return home.to_path_buf();
    }
    if let Some(rest) = v.strip_prefix("~/").or_else(|| v.strip_prefix("~\\")) {
        return home.join(rest);
    }
    PathBuf::from(v)
}

/// Une installation ES-DE trouvée.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EsInstall {
    pub dir: String,
    pub settings: String,
    pub rom_dir: Option<String>,
    pub media_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundFolder {
    pub path: String,
    pub platform: String,
    /// Fichiers de jeu reconnus (jusqu'à trois niveaux de sous-dossiers).
    pub games: u64,
    /// Déjà dans la bibliothèque (ce dossier, ou un dossier qui le contient).
    pub known: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundBios {
    pub path: String,
    pub files: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundMedia {
    pub path: String,
    /// Système ES-DE → nombre d'images.
    pub systems: BTreeMap<String, u64>,
    pub images: u64,
}

/// Ce que [`scan`] a trouvé sur l'appareil.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Existing {
    pub esde: Vec<EsInstall>,
    /// Dossiers qui contiennent des dossiers de consoles (`ROMs`…).
    pub roots: Vec<String>,
    pub folders: Vec<FoundFolder>,
    pub bios: Vec<FoundBios>,
    pub media: Vec<FoundMedia>,
}

/// Dossiers de ROM rangés par console, cherchés à la racine de chaque volume.
const ROM_ROOTS: &[&str] = &["ROMs", "Games", "Jeux", "Emulation/roms"];
/// Dossiers de BIOS courants (RetroArch, ES-DE, rangements à la main).
const BIOS_DIRS: &[&str] = &["RetroArch/system", "BIOS", "Emulation/bios", "ROMs/bios"];
/// Sous-dossiers d'images d'ES-DE par système.
pub const MEDIA_KINDS: &[&str] = &["covers", "backcovers", "marquees", "screenshots", "titlescreens", "fanart", "physicalmedia"];

/// Pistes d'un jeu sur disque : comptées avec leur `.cue` / `.gdi` / `.m3u`, pas comme des jeux.
const TRACKS: &[&str] = &[".bin", ".img", ".raw", ".sub"];
const SHEETS: &[&str] = &[".cue", ".gdi", ".m3u"];

/// Jeux reconnus (jusqu'à quatre niveaux) : un `.cue` et ses `.bin` font un seul jeu.
fn count_games(dir: &Path) -> u64 {
    let files: Vec<(PathBuf, String)> = walkdir::WalkDir::new(dir)
        .max_depth(4)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| Some((e.path().to_path_buf(), formats::extension_of(e.path()).filter(|x| formats::is_known_extension(x))?)))
        .collect();
    let with_sheet: Vec<&Path> = files.iter().filter(|(_, x)| SHEETS.contains(&x.as_str())).filter_map(|(p, _)| p.parent()).collect();
    files.iter().filter(|(p, x)| !(TRACKS.contains(&x.as_str()) && p.parent().is_some_and(|d| with_sheet.contains(&d)))).count() as u64
}

fn count_files(dir: &Path, depth: usize) -> u64 {
    walkdir::WalkDir::new(dir).max_depth(depth).into_iter().filter_map(Result::ok).filter(|e| e.file_type().is_file()).count() as u64
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .map(|e| e.path())
        .collect();
    out.sort();
    out
}

/// `rel` sous `base`, sans tenir compte de la casse, avec les noms réels du disque (les stockages
/// d'Android et de Windows ignorent la casse : « ROMs » et « roms » sont le même dossier).
fn find_dir(base: &Path, rel: &str) -> Option<PathBuf> {
    let mut at = base.to_path_buf();
    for part in rel.split('/') {
        let entry = fs::read_dir(&at).ok()?.filter_map(Result::ok).find(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case(part) && e.file_type().is_ok_and(|t| t.is_dir()))?;
        at = entry.path();
    }
    Some(at)
}

fn push_unique(list: &mut Vec<PathBuf>, p: PathBuf) {
    if p.is_dir() && !list.iter().any(|q| q == &p) {
        list.push(p);
    }
}

/// Cherche une installation existante. `volumes` : racines des volumes, la mémoire interne
/// d'abord ; `known` : dossiers déjà suivis par iBox.
pub fn scan(volumes: &[PathBuf], known: &[String]) -> Existing {
    let home = volumes.first().cloned().unwrap_or_default();
    let mut esde = Vec::new();
    let mut roots: Vec<PathBuf> = Vec::new();
    let mut media_dirs: Vec<PathBuf> = Vec::new();
    for vol in volumes {
        let es_dir = vol.join("ES-DE");
        let settings = es_dir.join("settings").join("es_settings.xml");
        if let Ok(xml) = fs::read_to_string(&settings) {
            let s = parse_es_settings(&xml);
            let rom_dir = s.rom_directory.as_deref().map(|v| expand(v, &home, &es_dir));
            let media_dir = s.media_directory.as_deref().map(|v| expand(v, &home, &es_dir)).unwrap_or_else(|| es_dir.join("downloaded_media"));
            if let Some(r) = &rom_dir {
                push_unique(&mut roots, r.clone());
            }
            push_unique(&mut media_dirs, media_dir.clone());
            esde.push(EsInstall {
                dir: es_dir.to_string_lossy().into_owned(),
                settings: settings.to_string_lossy().into_owned(),
                rom_dir: rom_dir.map(|p| p.to_string_lossy().into_owned()),
                media_dir: media_dir.is_dir().then(|| media_dir.to_string_lossy().into_owned()),
            });
        }
    }
    for vol in volumes {
        for r in ROM_ROOTS {
            if let Some(dir) = find_dir(vol, r) {
                push_unique(&mut roots, dir);
            }
        }
    }

    let known_paths: Vec<PathBuf> = known.iter().map(PathBuf::from).collect();
    let mut folders = Vec::new();
    for root in &roots {
        for dir in subdirs(root) {
            let name = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let Some(platform) = platform_of_dir(&name) else { continue };
            if platform == "pc" {
                continue;
            }
            let games = count_games(&dir);
            if games == 0 {
                continue;
            }
            let known = known_paths.iter().any(|k| dir.starts_with(k));
            folders.push(FoundFolder { path: dir.to_string_lossy().into_owned(), platform: platform.into(), games, known });
        }
    }

    let mut bios = Vec::new();
    let mut seen_bios: Vec<PathBuf> = Vec::new();
    for vol in volumes {
        for b in BIOS_DIRS {
            let Some(dir) = find_dir(vol, b) else { continue };
            if seen_bios.iter().any(|s| s == &dir) {
                continue;
            }
            let files = count_files(&dir, 2);
            if files > 0 {
                seen_bios.push(dir.clone());
                bios.push(FoundBios { path: dir.to_string_lossy().into_owned(), files });
            }
        }
    }

    let mut media = Vec::new();
    for dir in media_dirs {
        let mut systems = BTreeMap::new();
        for sys in subdirs(&dir) {
            let n: u64 = MEDIA_KINDS.iter().map(|k| count_files(&sys.join(k), 3)).sum();
            if n > 0 {
                systems.insert(sys.file_name().unwrap_or_default().to_string_lossy().into_owned(), n);
            }
        }
        let images = systems.values().sum();
        if images > 0 {
            media.push(FoundMedia { path: dir.to_string_lossy().into_owned(), systems, images });
        }
    }

    Existing { esde, roots: roots.iter().map(|r| r.to_string_lossy().into_owned()).collect(), folders, bios, media }
}

/// Image d'ES-DE d'un jeu : `<médias>/<système>/<sorte>/<chemin du jeu dans le dossier du système, sans extension>.<png|jpg|jpeg|webp>`.
/// `rel` : chemin du fichier du jeu relatif au dossier de la console (`sous/Jeu (Europe).iso`).
pub fn media_file(media_dir: &Path, system: &str, kind: &str, rel: &Path) -> Option<PathBuf> {
    let stem = rel.with_extension("");
    for ext in ["png", "jpg", "jpeg", "webp"] {
        let mut name = stem.as_os_str().to_os_string();
        name.push(format!(".{ext}"));
        let p = media_dir.join(system).join(kind).join(&name);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    const XML: &str = r#"<?xml version="1.0"?>
<bool name="ScraperUseHashes" value="true" />
<string name="MediaDirectory" value="" />
<string name="ROMDirectory" value="/storage/1A2B-3C4D/ROMs" />
<string name="Theme" value="linear-es-de" />
<string name="ThemeFilename" value="ROMDirectory" />
"#;

    #[test]
    fn lit_es_settings() {
        let s = parse_es_settings(XML);
        assert_eq!(s.rom_directory.as_deref(), Some("/storage/1A2B-3C4D/ROMs"));
        assert_eq!(s.media_directory, None);
        let s = parse_es_settings(r#"<string name="MediaDirectory" value="~/ES-DE/m&amp;dias" /><string name="ROMDirectory" value="%ESPATH%/../ROMs"/>"#);
        assert_eq!(s.media_directory.as_deref(), Some("~/ES-DE/m&dias"));
        let home = Path::new("/storage/emulated/0");
        assert_eq!(expand("~/ES-DE/media", home, Path::new("/x")), Path::new("/storage/emulated/0/ES-DE/media"));
        assert_eq!(expand("%ESPATH%/media", home, Path::new("/storage/emulated/0/ES-DE")), Path::new("/storage/emulated/0/ES-DE/media"));
        assert_eq!(parse_es_settings("pas du xml"), EsSettings::default());
    }

    #[test]
    fn noms_des_dossiers_es_de() {
        assert_eq!(platform_of_dir("psx"), Some("ps1"));
        assert_eq!(platform_of_dir("n3ds"), Some("3ds"));
        assert_eq!(platform_of_dir("gc"), Some("gamecube"));
        assert_eq!(platform_of_dir("SNES"), Some("snes"));
        assert_eq!(platform_of_dir("Download"), None);
        assert!(esde_systems_of("ps1").contains(&"psx".to_string()));
    }

    #[test]
    fn trouve_une_installation_sans_rien_toucher() {
        let d = std::env::temp_dir().join(format!("ibox-existing-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        let int = d.join("int");
        let sd = d.join("sd");
        fs::create_dir_all(int.join("ES-DE/settings")).unwrap();
        fs::write(int.join("ES-DE/settings/es_settings.xml"), format!("<string name=\"ROMDirectory\" value=\"{}\" />", sd.join("ROMs").display())).unwrap();
        fs::create_dir_all(sd.join("ROMs/psx/Jeu")).unwrap();
        fs::write(sd.join("ROMs/psx/Jeu/Jeu (Europe).chd"), b"x").unwrap();
        fs::create_dir_all(sd.join("ROMs/psx/Disque")).unwrap();
        fs::write(sd.join("ROMs/psx/Disque/Disque.cue"), b"FILE").unwrap();
        fs::write(sd.join("ROMs/psx/Disque/Disque (Track 1).bin"), b"x").unwrap();
        fs::write(sd.join("ROMs/psx/Disque/Disque (Track 2).bin"), b"x").unwrap();
        fs::create_dir_all(sd.join("ROMs/snes")).unwrap();
        fs::write(sd.join("ROMs/snes/A.sfc"), b"x").unwrap();
        fs::create_dir_all(sd.join("ROMs/vide")).unwrap();
        fs::create_dir_all(int.join("RetroArch/system")).unwrap();
        fs::write(int.join("RetroArch/system/scph5501.bin"), b"b").unwrap();
        fs::create_dir_all(int.join("ES-DE/downloaded_media/psx/covers/Jeu")).unwrap();
        fs::write(int.join("ES-DE/downloaded_media/psx/covers/Jeu/Jeu (Europe).png"), b"png").unwrap();

        let before: Vec<_> = walkdir::WalkDir::new(&d).into_iter().filter_map(Result::ok).map(|e| e.into_path()).collect();
        let known = vec![sd.join("ROMs/snes").to_string_lossy().into_owned()];
        let found = scan(&[int.clone(), sd.clone()], &known);
        assert_eq!(found.esde.len(), 1);
        assert_eq!(found.folders.len(), 2);
        let psx = found.folders.iter().find(|f| f.platform == "ps1").unwrap();
        assert_eq!((psx.games, psx.known), (2, false), "un .chd, puis un .cue et ses deux .bin");
        assert!(found.folders.iter().find(|f| f.platform == "snes").unwrap().known);
        assert_eq!(found.bios.len(), 1);
        assert_eq!(found.media[0].systems.get("psx"), Some(&1));
        let rel = Path::new("Jeu/Jeu (Europe).chd");
        assert!(media_file(&int.join("ES-DE/downloaded_media"), "psx", "covers", rel).is_some());
        let after: Vec<_> = walkdir::WalkDir::new(&d).into_iter().filter_map(Result::ok).map(|e| e.into_path()).collect();
        assert_eq!(before, after, "lecture seule");
    }
}
