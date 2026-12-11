//! Où chaque émulateur range ses sauvegardes (tableau du §2 de docs/SAUVEGARDES.md).
//! Lecture seule. Le dossier de données d'un émulateur vient de SmartConfig (`locate` :
//! portable ou non, Windows et Linux) quand il le connaît ; sinon des dossiers par défaut.

use super::{item, GameInfo, SaveItem, Shape};
use crate::smartconfig::{cfg::Cfg, ini::Ini};
use std::path::{Path, PathBuf};

const SAVE_EXT: [&str; 6] = ["sav", "srm", "dsv", "sa1", "mcr", "eep"];

struct Out(Vec<SaveItem>);

impl Out {
    fn push(&mut self, p: PathBuf, source: &str, shape: Shape) {
        if !p.exists() || self.0.iter().any(|s| Path::new(&s.path) == p) {
            return;
        }
        self.0.push(item(&p, source, shape));
    }
    fn game(&mut self, p: PathBuf, source: &str) {
        self.push(p, source, Shape::Game)
    }
}

/// Dossier de données de l'émulateur, tel que SmartConfig le trouve.
fn located(g: &GameInfo, id: &str) -> Option<PathBuf> {
    let adapter = crate::smartconfig::adapters::by_id(id)?;
    let install = crate::smartconfig::adapters::Install { profile_id: id.into(), exe: g.exe.clone()?, version: g.emulator_version.clone(), core: None };
    crate::smartconfig::platform::locate(adapter.as_ref(), &install).ok().map(|l| l.config_root)
}

fn read_ini(p: &Path) -> Option<Ini> {
    Ini::parse(&std::fs::read(p).ok()?).ok()
}

/// Chemin d'un réglage : absolu tel quel, sinon relatif au dossier de données.
fn under(root: &Path, value: &str) -> PathBuf {
    let p = Path::new(value);
    if p.is_absolute() {
        p.to_path_buf()
    } else {
        root.join(p)
    }
}

/// Familles d'émulateurs et débuts de nom de programme. Les variantes d'un même code rangent
/// leurs sauvegardes de la même façon (yuzu, suyu, sudachi, citron, torzu comme Eden ; Citra,
/// Lime3DS, Mandarine comme Azahar), seul le nom de leur dossier change.
const FAMILIES: &[(&str, &[&str])] = &[
    ("eden", &["eden", "lichii", "yuzu", "suyu", "sudachi", "citron", "torzu"]),
    ("azahar", &["azahar", "citra", "lime3ds", "mandarine"]),
    ("ryujinx", &["ryujinx", "ryubing"]),
    ("xenia", &["xenia"]),
    ("vita3k", &["vita3k"]),
    ("rpcs3", &["rpcs3"]),
    ("shadps4", &["shadps4"]),
    ("cemu", &["cemu"]),
    ("project64", &["project64"]),
    ("desmume", &["desmume"]),
    ("bizhawk", &["emuhawk"]),
    ("snes9x", &["snes9x"]),
    ("duckstation", &["duckstation"]),
    ("pcsx2", &["pcsx2"]),
    ("dolphin", &["dolphin"]),
    ("ppsspp", &["ppsspp"]),
    ("melonds", &["melonds"]),
    ("mesen", &["mesen"]),
    ("retroarch", &["retroarch"]),
    ("flycast", &["flycast"]),
    ("xemu", &["xemu"]),
    ("mgba", &["mgba"]),
    ("kytyps5", &["kyty"]),
    ("sharpemu", &["sharpemu"]),
    ("rmg", &["rmg"]),
    ("mame", &["mame"]),
    ("bigpemu", &["bigpemu"]),
    ("foxhound", &["foxhound"]),
    ("victory", &["victory"]),
    ("xsemu", &["xsemu", "xcl"]),
];

/// Nom du programme de l'émulateur, en minuscules, sans extension.
fn exe_name(g: &GameInfo) -> String {
    g.exe.as_deref().and_then(Path::file_stem).map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default()
}

/// Famille de l'émulateur : son profil iBox, sinon le nom de son programme (émulateur
/// ajouté à la main). `None` : inconnu.
pub fn fam(g: &GameInfo) -> Option<String> {
    if let Some(p) = g.profile.as_deref().filter(|p| *p != "custom") {
        // Lichii (Switch 2) est une variante d'Eden : même rangement, dossier `lichii`
        return Some(if p == "lichii" { "eden" } else { p }.to_string());
    }
    let exe = exe_name(g);
    FAMILIES.iter().find(|(_, prefixes)| prefixes.iter().any(|p| exe.starts_with(p))).map(|(id, _)| id.to_string())
}

/// L'émulateur est-il de l'une de ces familles (ou sans émulateur connu, profil absent) ?
fn uses(g: &GameInfo, ids: &[&str]) -> bool {
    match fam(g) {
        Some(f) => ids.contains(&f.as_str()),
        None => g.profile.is_none(),
    }
}

fn dedup(mut v: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut seen: Vec<PathBuf> = Vec::new();
    v.retain(|p| {
        let new = !seen.contains(p);
        seen.push(p.clone());
        new
    });
    v
}

/// Nom de fichier sans caractère interdit (titres de DuckStation).
fn file_safe(s: &str) -> String {
    s.chars().filter(|c| !matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')).collect::<String>().trim().to_string()
}

/// Emplacements de sauvegarde connus d'un jeu de console.
pub fn find(g: &GameInfo) -> Vec<SaveItem> {
    let mut out = Out(Vec::new());
    let exe_dir = g.exe.as_deref().and_then(Path::parent);
    let docs = crate::paths::documents();
    let serial = g.serial.as_deref().unwrap_or("");
    let stem = g.rom.as_deref().and_then(Path::file_stem).map(|s| s.to_string_lossy().to_string()).unwrap_or_default();

    if let Some(dir) = g.rom.as_deref().and_then(Path::parent) {
        // à côté du jeu (melonDS, mGBA, SameBoy, Snes9x…)
        for ext in SAVE_EXT {
            out.game(dir.join(format!("{stem}.{ext}")), "À côté du jeu");
        }
    }
    if !stem.is_empty() {
        match fam(g).as_deref() {
            Some("retroarch") => retroarch(&mut out, exe_dir, &stem),
            Some("melonds") => {
                if let Some(d) = exe_dir {
                    out.game(d.join(format!("{stem}.sav")), "melonDS");
                }
            }
            Some("mesen") => {
                let roots = [exe_dir.map(|d| d.join("Saves")), docs.as_ref().map(|d| d.join("Mesen2").join("Saves"))];
                for r in roots.into_iter().flatten() {
                    out.game(r.join(format!("{stem}.sav")), "Mesen");
                }
            }
            _ => {}
        }
    }

    match g.platform.as_str() {
        "wii" | "gamecube" if serial.len() >= 4 && uses(g, &["dolphin"]) => dolphin(&mut out, g, serial, exe_dir, docs.as_deref()),
        // PSP : dossiers SAVEDATA qui commencent par l'identifiant (ULES-00151 → ULES00151)
        "psp" if !serial.is_empty() && uses(g, &["ppsspp"]) => {
            let id = serial.replace('-', "");
            let roots = dedup([located(g, "ppsspp"), docs.as_ref().map(|d| d.join("PPSSPP")), exe_dir.map(|d| d.join("memstick"))].into_iter().flatten().collect());
            for r in roots {
                starting_with(&mut out, &r.join("PSP").join("SAVEDATA"), &id, "PPSSPP");
            }
        }
        "ps1" if uses(g, &["duckstation"]) => duckstation(&mut out, g, serial, &stem, docs.as_deref()),
        "ps2" if uses(g, &["pcsx2"]) => pcsx2(&mut out, g, serial, docs.as_deref()),
        // PS3 : un dossier par sauvegarde, qui commence par la série (BLUS30443…)
        "ps3" if !serial.is_empty() && uses(g, &["rpcs3"]) => {
            let id = serial.replace('-', "");
            let mut roots: Vec<PathBuf> = exe_dir.map(Path::to_path_buf).into_iter().collect();
            if let Some(c) = located(g, "rpcs3") {
                roots.push(if c.ends_with("config") { c.parent().map(Path::to_path_buf).unwrap_or(c) } else { c });
            }
            for r in dedup(roots) {
                for user in subdirs(&r.join("dev_hdd0").join("home")) {
                    starting_with(&mut out, &user.join("savedata"), &id, "RPCS3");
                }
            }
        }
        // PS4 : shadPS4 range ses sauvegardes dans `user/home/<utilisateur>/savedata/<CUSA…>`
        // (0.16 et après), avant dans `user/savedata/<utilisateur>/<CUSA…>`
        "ps4" if !serial.is_empty() && fam(g).as_deref() == Some("shadps4") => {
            for r in shadps4_roots(g) {
                for user in subdirs(&r.join("home")) {
                    out.game(user.join("savedata").join(serial), "shadPS4");
                }
                for user in subdirs(&r.join("savedata")) {
                    out.game(user.join(serial), "shadPS4");
                }
            }
        }
        _ => {}
    }

    match fam(g).as_deref() {
        // SharpEmu (code vérifié : SaveDataStorage.cs, SharpEmuPaths.cs) : `<données>/user/savedata/<titleId>`
        Some("sharpemu") if !serial.is_empty() => {
            for r in sharpemu_roots(g) {
                out.game(r.join("user").join("savedata").join(serial), "SharpEmu");
            }
        }
        // MAME : `nvram/<set>` (nom du fichier du jeu), `nvram_directory` de mame.ini sinon
        Some("mame") if !stem.is_empty() => {
            for d in mame_nvram(g) {
                out.game(d.join(&stem), "MAME");
            }
        }
        _ => {}
    }

    match g.platform.as_str() {
        // PS5 et PS4 en dossier : KytyPS5 range les sauvegardes dans `_SaveData/<titleId>`
        "ps5" | "ps4" if !serial.is_empty() && fam(g).as_deref() == Some("kytyps5") => {
            if let Some(d) = exe_dir {
                out.game(d.join("_SaveData").join(serial), "KytyPS5");
            }
        }
        // Xbox Series : XSEmu `%LOCALAPPDATA%\XCL\<titre>\saves` ; VIctory `%LOCALAPPDATA%\victory\data\<TitleId>`
        "xboxseries" => {
            if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
                if let Some(dir) = g.rom.as_deref().and_then(crate::emulators::nextgen::xcl_title_dir) {
                    out.game(dir.join("saves"), "XSEmu");
                }
                if !serial.is_empty() {
                    out.game(local.join("victory").join("data").join(serial), "VIctory");
                }
            }
        }
        // Dreamcast : un VMU partagé par tous les jeux (Flycast)
        "dreamcast" if fam(g).as_deref() == Some("flycast") => {
            let mut roots: Vec<PathBuf> = exe_dir.map(|d| d.join("data")).into_iter().collect();
            if cfg!(target_os = "linux") {
                roots.extend(crate::paths::home().map(|h| h.join(".local").join("share").join("flycast")));
            }
            for r in roots {
                out.push(r.join("vmu_save_A1.bin"), "Flycast", Shape::Card);
            }
        }
        // Xbox : xemu garde toutes les sauvegardes dans son disque dur virtuel
        "xbox" if fam(g).as_deref() == Some("xemu") => {
            if let Some(p) = xemu_disk(exe_dir) {
                out.push(p, "xemu", Shape::Disk);
            }
        }
        // 3DS (Azahar, héritier de Citra) : `sdmc/Nintendo 3DS/<0×32>/<0×32>/title/<haut>/<bas>`
        "3ds" if uses(g, &["azahar"]) => {
            if let Some(id) = n3ds_id(g) {
                let (high, low) = split_id(id);
                for r in nintendo_roots(g, "azahar") {
                    let zero = "0".repeat(32);
                    let title = r.join("sdmc").join("Nintendo 3DS").join(&zero).join(&zero).join("title");
                    out.game(title.join(&high).join(&low), "Azahar");
                }
            }
        }
        // Switch (Eden, héritier de yuzu) : `nand/user/save/0000000000000000/<utilisateur>/<ID de titre>`
        "switch" | "switch2" if !serial.is_empty() && uses(g, &["eden"]) => {
            let id = serial.trim().to_ascii_uppercase();
            if crate::smartconfig::adapters::eden::valid_title_id(&id) {
                for r in nintendo_roots(g, "eden") {
                    let users = r.join("nand").join("user").join("save").join("0000000000000000");
                    for u in std::fs::read_dir(&users).into_iter().flatten().flatten() {
                        out.game(u.path().join(&id), "Eden");
                    }
                }
            }
        }
        // Wii U (Cemu) : `mlc01/usr/save/<haut>/<bas>/user`
        "wiiu" if uses(g, &["cemu"]) => {
            if let Some(id) = wiiu_id(g) {
                let (high, low) = split_id(id);
                for mlc in cemu_mlc(g) {
                    out.game(mlc.join("usr").join("save").join(&high).join(&low).join("user"), "Cemu");
                }
            }
        }
        _ => {}
    }
    if cfg!(target_os = "android") {
        android_places(&mut out, g, serial, &stem, &crate::android_emu_config::volume_roots());
    }
    out.0
}

/// Identifiant 64 bits en deux moitiés hexadécimales minuscules (dossiers de Citra et Cemu).
fn split_id(id: u64) -> (String, String) {
    (format!("{:08x}", id >> 32), format!("{:08x}", id & 0xffff_ffff))
}

fn hex_id(s: &str) -> Option<u64> {
    let s = s.trim();
    (s.len() == 16).then(|| u64::from_str_radix(s, 16).ok()).flatten()
}

/// Identifiant de programme 3DS : série si c'en est un, sinon lu dans l'en-tête du jeu.
fn n3ds_id(g: &GameInfo) -> Option<u64> {
    g.serial.as_deref().and_then(hex_id).filter(|id| id >> 32 == 0x0004_0000).or_else(|| crate::smartconfig::adapters::azahar::program_id(g.rom.as_deref()?).ok())
}

/// Identifiant de titre Wii U : série si c'en est un, sinon `meta/meta.xml` d'un jeu en
/// dossier (`code/<jeu>.rpx`). Les archives .wua, .wud, .wux ne sont pas lues.
fn wiiu_id(g: &GameInfo) -> Option<u64> {
    if let Some(id) = g.serial.as_deref().and_then(hex_id).filter(|id| id >> 32 == 0x0005_0000) {
        return Some(id);
    }
    let rom = g.rom.as_deref()?;
    let base = if rom.is_dir() { rom.to_path_buf() } else { rom.parent()?.parent()?.to_path_buf() };
    meta_title_id(&std::fs::read_to_string(base.join("meta").join("meta.xml")).ok()?)
}

fn meta_title_id(xml: &str) -> Option<u64> {
    let start = xml.find("<title_id")?;
    let rest = &xml[start..];
    let value = &rest[rest.find('>')? + 1..rest.find("</title_id>")?];
    hex_id(value).filter(|id| id >> 32 == 0x0005_0000)
}

/// Dossier de données d'Azahar ou d'Eden : `user/` à côté du programme (portable),
/// `%APPDATA%\<nom>` sous Windows, `$XDG_DATA_HOME/<nom>` sous Linux (Flatpak compris).
/// Seuls les dossiers qui existent sont rendus.
fn nintendo_roots(g: &GameInfo, id: &str) -> Vec<PathBuf> {
    let exe = exe_name(g);
    // (Windows, Linux) pour chaque variante ; celle du programme d'abord
    let names: Vec<(&str, &str)> = match id {
        "azahar" => vec![("Azahar", "azahar-emu"), ("Lime3DS", "lime3ds-emu"), ("Citra", "citra-emu"), ("Mandarine", "mandarine-emu")],
        _ => vec![("eden", "eden"), ("lichii", "lichii"), ("citron", "citron"), ("suyu", "suyu"), ("sudachi", "sudachi"), ("yuzu", "yuzu"), ("torzu", "torzu")],
    };
    // la variante du programme (citron.exe → %APPDATA%\citron), puis celle du profil
    let default = if id == "azahar" { ("Azahar", "azahar-emu") } else { ("eden", "eden") };
    let mut names: Vec<(&str, &str)> = names.into_iter().filter(|(w, _)| exe.starts_with(&w.to_lowercase())).chain(Some(default)).collect();
    names.dedup();
    let mut roots = Vec::new();
    // SmartConfig rend `<données>/config` sous Windows et en portable
    if let Some(c) = located(g, id).filter(|c| c.file_name().is_some_and(|n| n == "config")) {
        roots.extend(c.parent().map(Path::to_path_buf));
    }
    if let Some(exe) = g.exe.as_deref() {
        roots.extend(exe.parent().map(|d| d.join("user")));
        if cfg!(target_os = "linux") {
            if let Some(dirs) = crate::smartconfig::platform::UnixDirs::from_env(|k| std::env::var(k).ok()) {
                roots.extend(names.iter().map(|(_, linux)| dirs.for_exe(exe).data_home.join(linux)));
            }
        }
    }
    if cfg!(windows) {
        if let Some(a) = std::env::var_os("APPDATA").map(PathBuf::from) {
            roots.extend(names.iter().map(|(windows, _)| a.join(windows)));
        }
    }
    dedup(roots).into_iter().filter(|r| r.is_dir()).collect()
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir).map(|d| d.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect()).unwrap_or_default()
}

/// Dossiers où chercher, sous Windows et sous Linux (Flatpak compris) : `%APPDATA%\<windows>`,
/// `$XDG_DATA_HOME/<linux>` ou `$XDG_CONFIG_HOME/<linux>` selon `config`.
fn user_dirs(g: &GameInfo, windows: &str, linux: &str, config: bool) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if cfg!(windows) {
        out.extend(std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join(windows)));
    }
    if cfg!(target_os = "linux") {
        if let (Some(dirs), Some(exe)) = (crate::smartconfig::platform::UnixDirs::from_env(|k| std::env::var(k).ok()), g.exe.as_deref()) {
            let d = dirs.for_exe(exe);
            out.push(if config { d.config_home } else { d.data_home }.join(linux));
        }
    }
    out
}

fn shadps4_roots(g: &GameInfo) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = g.exe.as_deref().and_then(Path::parent).map(|d| d.join("user")).into_iter().collect();
    roots.extend(user_dirs(g, "shadPS4", "shadPS4", false));
    dedup(roots).into_iter().filter(|r| r.is_dir()).collect()
}

/// Où un émulateur range les sauvegardes de tous ses jeux, et à quelle profondeur commence la
/// sauvegarde d'un jeu. Sert à reconnaître seul, après une partie, la sauvegarde d'un jeu dont
/// iBox ne connaît pas l'identifiant (Switch en XCI, Xbox 360, Vita, Ryujinx, émulateur ajouté
/// à la main…) : un fichier changé pendant la partie sous `base`, au bon niveau, désigne la
/// sauvegarde du jeu sans rien demander. Chemins relevés dans le code des émulateurs et
/// recoupés avec les manifestes d'émulateurs pour Ludusavi.
#[derive(Debug, Clone)]
pub struct Pattern {
    pub base: PathBuf,
    /// Niveaux sous `base` (`*` : n'importe quel nom) ; le dernier est la sauvegarde du jeu.
    pub parts: &'static [&'static str],
    pub shape: Shape,
    /// Pour une sauvegarde-fichier : extensions admises (vide : toutes), ou refusées (`!ext`).
    pub exts: &'static [&'static str],
    pub source: &'static str,
}

impl Pattern {
    /// Sauvegarde du jeu qui contient ce fichier, s'il est au bon endroit.
    pub fn unit(&self, file: &Path) -> Option<PathBuf> {
        let rel: Vec<String> = file.strip_prefix(&self.base).ok()?.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect();
        if rel.len() < self.parts.len() || !self.parts.iter().zip(&rel).all(|(p, r)| *p == "*" || p.eq_ignore_ascii_case(r)) {
            return None;
        }
        if rel.len() == self.parts.len() && !self.exts.is_empty() {
            let ext = file.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            let allowed: Vec<&str> = self.exts.iter().filter(|e| !e.starts_with('!')).copied().collect();
            let denied = self.exts.iter().any(|e| e.strip_prefix('!') == Some(ext.as_str()));
            if denied || (!allowed.is_empty() && !allowed.contains(&ext.as_str())) {
                return None;
            }
        }
        Some(rel[..self.parts.len()].iter().fold(self.base.clone(), |p, c| p.join(c)))
    }
}

/// Emplacements connus de l'émulateur de ce jeu (seulement ceux qui existent).
pub fn patterns(g: &GameInfo) -> Vec<Pattern> {
    let exe_dir = g.exe.as_deref().and_then(Path::parent);
    let mut out = Vec::new();
    let mut add = |base: PathBuf, parts: &'static [&'static str], shape: Shape, exts: &'static [&'static str], source: &'static str| {
        if base.is_dir() {
            out.push(Pattern { base, parts, shape, exts, source });
        }
    };
    let docs = crate::paths::documents();
    match fam(g).as_deref() {
        Some("eden") => {
            for r in nintendo_roots(g, "eden") {
                add(r.join("nand").join("user").join("save").join("0000000000000000"), &["*", "*"], Shape::Game, &[], "Switch");
            }
        }
        Some("azahar") => {
            for r in nintendo_roots(g, "azahar") {
                add(r.join("sdmc").join("Nintendo 3DS"), &["*", "*", "title", "*", "*"], Shape::Game, &[], "3DS");
            }
        }
        Some("cemu") => {
            for mlc in cemu_mlc(g) {
                add(mlc.join("usr").join("save"), &["*", "*"], Shape::Game, &[], "Cemu");
            }
        }
        // Ryujinx : dossiers numérotés sans identifiant de jeu, gardés en entier
        Some("ryujinx") => {
            let mut roots: Vec<PathBuf> = exe_dir.map(|d| d.join("portable")).into_iter().collect();
            roots.extend(user_dirs(g, "Ryujinx", "Ryujinx", true));
            for r in dedup(roots) {
                add(r.join("bis").join("user"), &["save"], Shape::Disk, &[], "Ryujinx");
            }
        }
        // Xenia : `content/<TitleID>/00000001` (master), `content/<profil>/<TitleID>/00000001` (Canary)
        Some("xenia") => {
            let mut roots: Vec<PathBuf> = exe_dir.map(|d| d.join("content")).into_iter().collect();
            roots.extend(docs.as_ref().map(|d| d.join("Xenia").join("content")));
            roots.extend(user_dirs(g, "Xenia", "Xenia", false).into_iter().map(|d| d.join("content")));
            for r in dedup(roots) {
                add(r.clone(), &["*", "*", "00000001"], Shape::Game, &[], "Xenia");
                add(r, &["*", "00000001"], Shape::Game, &[], "Xenia");
            }
        }
        // Vita3K : `ux0/user/<n>/savedata/<TitleID>`
        Some("vita3k") => {
            let mut roots: Vec<PathBuf> = exe_dir.map(Path::to_path_buf).into_iter().collect();
            roots.extend(user_dirs(g, "Vita3K/Vita3K", "Vita3K/Vita3K", false));
            for r in dedup(roots) {
                add(r.join("ux0").join("user"), &["*", "savedata", "*"], Shape::Game, &[], "Vita3K");
            }
        }
        Some("rpcs3") => {
            let mut roots: Vec<PathBuf> = exe_dir.map(Path::to_path_buf).into_iter().collect();
            roots.extend(user_dirs(g, "rpcs3", "rpcs3", true));
            for r in dedup(roots) {
                add(r.join("dev_hdd0").join("home"), &["*", "savedata", "*"], Shape::Game, &[], "RPCS3");
            }
        }
        Some("shadps4") => {
            for r in shadps4_roots(g) {
                add(r.join("home"), &["*", "savedata", "*"], Shape::Game, &[], "shadPS4");
                add(r.join("savedata"), &["*", "*"], Shape::Game, &[], "shadPS4");
            }
        }
        // Programmes dont les sauvegardes sont dans leur propre dossier
        Some("project64") => {
            if let Some(d) = exe_dir {
                add(d.join("Save"), &["*"], Shape::Game, &["eep", "sra", "fla", "mpk"], "Project64");
            }
        }
        Some("desmume") => {
            if let Some(d) = exe_dir {
                add(d.join("Battery"), &["*"], Shape::Game, &["dsv"], "DeSmuME");
            }
        }
        Some("bizhawk") => {
            if let Some(d) = exe_dir {
                add(d.to_path_buf(), &["*", "SaveRAM", "*"], Shape::Game, &["saveram"], "BizHawk");
            }
        }
        Some("snes9x") => {
            if let Some(d) = exe_dir {
                add(d.join("Saves"), &["*"], Shape::Game, &["srm"], "Snes9x");
            }
        }
        // RMG (code vérifié : RMG-Core/Directories.cpp) : `Save/Game` du dossier du programme
        // (portable), `%APPDATA%\RMG\Save\Game`, `$XDG_DATA_HOME/RMG/Save/Game`
        Some("rmg") => {
            let mut roots: Vec<PathBuf> = exe_dir.map(|d| d.join("Save").join("Game")).into_iter().collect();
            roots.extend(user_dirs(g, "RMG", "RMG", false).into_iter().map(|d| d.join("Save").join("Game")));
            for r in dedup(roots) {
                add(r, &["*"], Shape::Game, &["eep", "sra", "fla", "mpk"], "RMG");
            }
        }
        Some("sharpemu") => {
            for r in sharpemu_roots(g) {
                add(r.join("user").join("savedata"), &["*"], Shape::Game, &[], "SharpEmu");
            }
        }
        Some("mame") => {
            for d in mame_nvram(g) {
                add(d, &["*"], Shape::Game, &[], "MAME");
            }
        }
        // VIctory et Foxhound (docs/saves.md de Foxhound) : `%LOCALAPPDATA%\victory\data\<TitleID>`,
        // joueurs 2 à 4 dans `data-profile2` à `data-profile4`
        Some("victory") | Some("foxhound") => {
            if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
                for d in ["data", "data-profile2", "data-profile3", "data-profile4"] {
                    add(local.join("victory").join(d), &["*"], Shape::Game, &[], "VIctory");
                }
            }
        }
        // XSEmu : `%LOCALAPPDATA%\XCL\<titre>\saves`
        Some("xsemu") => {
            if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
                add(local.join("XCL"), &["*", "saves"], Shape::Game, &[], "XSEmu");
            }
        }
        // BigPEmu (code fermé ; dossier relevé par EmuDeck) : `UserData` à côté du programme
        // (-localdata), sinon `%APPDATA%\BigPEmu` ; ni réglages ni images
        Some("bigpemu") => {
            let mut roots: Vec<PathBuf> = exe_dir.map(|d| d.join("UserData")).into_iter().collect();
            roots.extend(user_dirs(g, "BigPEmu", "BigPEmu", false));
            for r in dedup(roots) {
                add(r, &["*"], Shape::Game, &["!bigpcfg", "!cfg", "!ini", "!txt", "!log", "!json", "!png", "!jpg", "!bmp", "!dll"], "BigPEmu");
            }
        }
        _ => {}
    }
    out
}

/// Dossier de données de SharpEmu (SharpEmuPaths.cs) : celui du programme (portable, ou
/// `user` à côté), sinon `%APPDATA%\SharpEmu`, `$XDG_DATA_HOME/SharpEmu`.
fn sharpemu_roots(g: &GameInfo) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = g.exe.as_deref().and_then(Path::parent).map(Path::to_path_buf).into_iter().collect();
    roots.extend(user_dirs(g, "SharpEmu", "SharpEmu", false));
    dedup(roots).into_iter().filter(|r| r.join("user").join("savedata").is_dir()).collect()
}

/// Dossiers `nvram` de MAME : `nvram_directory` de mame.ini (dossier du programme, `~/.mame`),
/// sinon `nvram` à côté du programme (iBox lance MAME depuis son dossier) et `~/.mame/nvram`.
fn mame_nvram(g: &GameInfo) -> Vec<PathBuf> {
    let exe_dir = g.exe.as_deref().and_then(Path::parent).map(Path::to_path_buf);
    let mut places: Vec<PathBuf> = exe_dir.iter().cloned().collect();
    places.extend(crate::paths::home().map(|h| h.join(".mame")));
    let mut out = Vec::new();
    for place in &places {
        if let Ok(ini) = std::fs::read_to_string(place.join("mame.ini")) {
            for line in ini.lines() {
                let mut it = line.split_whitespace();
                if it.next() == Some("nvram_directory") {
                    for v in it.collect::<Vec<_>>().join(" ").split(';').map(|v| v.trim().trim_matches('"')).filter(|v| !v.is_empty()) {
                        let v = crate::smartconfig::platform::expand_home(v, &crate::paths::home().unwrap_or_default());
                        out.push(if v.is_absolute() { v } else { place.join(v) });
                    }
                }
            }
        }
        out.push(place.join("nvram"));
    }
    dedup(out).into_iter().filter(|d| d.is_dir()).collect()
}

/// Emplacement connu (forme, nom de l'émulateur) d'une sauvegarde reconnue seule.
pub fn known(g: &GameInfo, path: &Path) -> Option<(Shape, &'static str)> {
    patterns(g).into_iter().find(|p| p.unit(&path.join("x")).as_deref() == Some(path) || p.unit(path).as_deref() == Some(path)).map(|p| (p.shape, p.source))
}

/// Dossiers `mlc01` de Cemu : `mlc_path` de `settings.xml`, sinon `mlc01` du dossier de
/// données (`portable/` à côté du programme, celui du programme pour Cemu 1.x,
/// `%APPDATA%\Cemu`, `$XDG_DATA_HOME/Cemu` sous Linux).
pub(crate) fn cemu_mlc(g: &GameInfo) -> Vec<PathBuf> {
    let mut data: Vec<PathBuf> = Vec::new();
    let mut configs: Vec<PathBuf> = Vec::new();
    if let Some(d) = g.exe.as_deref().and_then(Path::parent) {
        data.extend([d.join("portable"), d.to_path_buf()]);
    }
    if cfg!(windows) {
        data.extend(std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("Cemu")));
    }
    if cfg!(target_os = "linux") {
        if let (Some(dirs), Some(exe)) = (crate::smartconfig::platform::UnixDirs::from_env(|k| std::env::var(k).ok()), g.exe.as_deref()) {
            let dirs = dirs.for_exe(exe);
            data.push(dirs.data_home.join("Cemu"));
            configs.push(dirs.config_home.join("Cemu"));
        }
    }
    configs.extend(data.iter().cloned());
    let mut mlc: Vec<PathBuf> = configs
        .iter()
        .filter_map(|c| std::fs::read_to_string(c.join("settings.xml")).ok())
        .filter_map(|x| {
            let start = x.find("<mlc_path>")? + "<mlc_path>".len();
            let v = x[start..start + x[start..].find("</mlc_path>")?].trim().to_string();
            (!v.is_empty()).then(|| PathBuf::from(v))
        })
        .collect();
    mlc.extend(data.into_iter().map(|d| d.join("mlc01")));
    dedup(mlc).into_iter().filter(|m| m.is_dir()).collect()
}

/// Dossiers d'un répertoire dont le nom commence par `prefix` (PSP, PS3).
fn starting_with(out: &mut Out, dir: &Path, prefix: &str, source: &str) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            if e.file_name().to_string_lossy().starts_with(prefix) {
                out.game(e.path(), source);
            }
        }
    }
}

/// RetroArch : `savefile_directory` de `retroarch.cfg` (`:\saves` = dossier du programme),
/// et ses sous-dossiers d'un niveau (rangement par cœur ou par dossier du jeu).
fn retroarch(out: &mut Out, exe_dir: Option<&Path>, stem: &str) {
    for d in retroarch_dirs(exe_dir) {
        let mut places = vec![d.clone()];
        if let Ok(entries) = std::fs::read_dir(&d) {
            places.extend(entries.flatten().map(|e| e.path()).filter(|p| p.is_dir()));
        }
        for p in places {
            for ext in ["srm", "sav"] {
                out.game(p.join(format!("{stem}.{ext}")), "RetroArch");
            }
        }
    }
}

/// Dossiers de sauvegarde de RetroArch (le premier qui existe reçoit une sauvegarde venue
/// d'un autre appareil).
pub fn retroarch_dirs(exe_dir: Option<&Path>) -> Vec<PathBuf> {
    if cfg!(target_os = "android") {
        return android_retroarch_dirs(&crate::android_emu_config::volume_roots());
    }
    let mut configs: Vec<PathBuf> = exe_dir.map(|d| d.join("retroarch.cfg")).into_iter().collect();
    if let Some(a) = std::env::var_os("APPDATA") {
        configs.push(PathBuf::from(a).join("RetroArch").join("retroarch.cfg"));
    }
    if let Some(h) = crate::paths::home() {
        configs.push(h.join(".config").join("retroarch").join("retroarch.cfg"));
    }
    let mut dirs: Vec<PathBuf> = exe_dir.map(|d| d.join("saves")).into_iter().collect();
    for cfg_path in configs {
        let Some(cfg) = std::fs::read(&cfg_path).ok().and_then(|b| Cfg::parse(&b).ok()) else { continue };
        let base = cfg_path.parent().map(Path::to_path_buf).unwrap_or_default();
        match cfg.get("savefile_directory").filter(|d| !d.is_empty() && d != "default") {
            Some(d) => {
                let rel = d.strip_prefix(":\\").or_else(|| d.strip_prefix(":/"));
                let home = d.strip_prefix("~/");
                dirs.push(match (rel, home) {
                    (Some(r), _) => exe_dir.unwrap_or(&base).join(r),
                    (_, Some(h)) => crate::paths::home().unwrap_or_default().join(h),
                    _ => PathBuf::from(d),
                });
            }
            None => dirs.push(base.join("saves")),
        }
    }
    dedup(dirs)
}

fn dolphin(out: &mut Out, g: &GameInfo, serial: &str, exe_dir: Option<&Path>, docs: Option<&Path>) {
    let roots = dedup([located(g, "dolphin"), docs.map(|d| d.join("Dolphin Emulator")), exe_dir.map(|d| d.join("User"))].into_iter().flatten().collect());
    dolphin_in(out, g, serial, &roots);
}

/// Sauvegardes Dolphin d'un jeu dans des dossiers utilisateur donnés (`GC`, `Wii`).
fn dolphin_in(out: &mut Out, g: &GameInfo, serial: &str, roots: &[PathBuf]) {
    if g.platform == "wii" {
        // un dossier par jeu, nommé d'après les 4 premiers caractères de l'identifiant
        let hex: String = serial[..4].bytes().map(|b| format!("{b:02x}")).collect();
        for r in roots {
            out.game(r.join("Wii").join("title").join("00010000").join(&hex), "Dolphin");
        }
        return;
    }
    // GameCube : fichiers .gci d'une carte « dossier » qui portent le code du jeu, ou carte
    // `.raw` de la région du jeu, partagée par tous les jeux
    let code = &serial[..4];
    let region = match serial.as_bytes()[3] {
        b'E' => "USA",
        b'J' => "JAP",
        _ => "EUR",
    };
    for r in roots {
        for reg in ["EUR", "USA", "JAP"] {
            if let Ok(entries) = std::fs::read_dir(r.join("GC").join(reg).join("Card A")) {
                for e in entries.flatten() {
                    let n = e.file_name().to_string_lossy().to_string();
                    if n.ends_with(".gci") && n.contains(&format!("-{code}-")) {
                        out.game(e.path(), "Dolphin");
                    }
                }
            }
        }
        out.push(r.join("GC").join(format!("MemoryCardA.{region}.raw")), "Dolphin", Shape::Card);
    }
}

/// DuckStation : type de carte lu dans `settings.ini` (`[MemoryCards] Card1Type`) :
/// une carte par jeu (série, titre ou nom du fichier) ou une carte partagée.
fn duckstation(out: &mut Out, g: &GameInfo, serial: &str, stem: &str, docs: Option<&Path>) {
    let roots = dedup([located(g, "duckstation"), docs.map(|d| d.join("DuckStation"))].into_iter().flatten().collect());
    for root in roots {
        let ini = read_ini(&root.join("settings.ini"));
        let get = |k: &str| ini.as_ref().and_then(|i| i.get("MemoryCards", k));
        let folder = under(&root, &ini.as_ref().and_then(|i| i.get("Folders", "MemoryCards")).unwrap_or_else(|| "memcards".into()));
        for slot in 1..=2 {
            let kind = get(&format!("Card{slot}Type")).unwrap_or_else(|| if slot == 1 { "PerGameTitle" } else { "None" }.into());
            let per_game = |name: &str| folder.join(format!("{name}_{slot}.mcd"));
            match kind.as_str() {
                "Shared" => {
                    let file = get(&format!("Card{slot}Path")).unwrap_or_else(|| format!("shared_card_{slot}.mcd"));
                    out.push(under(&folder, &file), "DuckStation", Shape::Card);
                }
                "None" | "NonPersistent" => {}
                _ => {
                    // le titre de DuckStation vient de sa base de jeux : on essaie aussi la série
                    // et le nom du fichier (repli de DuckStation quand le titre est inconnu)
                    for name in [file_safe(&g.title), serial.to_string(), stem.to_string()] {
                        if !name.is_empty() {
                            out.game(per_game(&name), "DuckStation");
                        }
                    }
                }
            }
        }
    }
}

/// PCSX2 : cartes de `inis\PCSX2.ini` (`Mcd001.ps2` par défaut), partagées par tous les jeux ;
/// carte « dossier » : sous-dossiers du jeu seulement.
fn pcsx2(out: &mut Out, g: &GameInfo, serial: &str, docs: Option<&Path>) {
    let roots = dedup([located(g, "pcsx2"), docs.map(|d| d.join("PCSX2"))].into_iter().flatten().collect());
    let code = serial.replace('-', "");
    for root in roots {
        let ini = read_ini(&root.join("inis").join("PCSX2.ini"));
        let get = |s: &str, k: &str| ini.as_ref().and_then(|i| i.get(s, k));
        let folder = under(&root, &get("Folders", "MemoryCards").unwrap_or_else(|| "memcards".into()));
        for slot in 1..=2 {
            if get("MemoryCards", &format!("Slot{slot}_Enable")).is_some_and(|v| v.eq_ignore_ascii_case("false")) {
                continue;
            }
            let file = get("MemoryCards", &format!("Slot{slot}_Filename")).unwrap_or_else(|| format!("Mcd00{slot}.ps2"));
            let card = under(&folder, &file);
            if card.is_dir() {
                if let Ok(entries) = std::fs::read_dir(&card) {
                    for e in entries.flatten() {
                        let n = e.file_name().to_string_lossy().replace('-', "");
                        if !code.is_empty() && n.contains(&code) {
                            out.game(e.path(), "PCSX2");
                        }
                    }
                }
            } else {
                out.push(card, "PCSX2", Shape::Card);
            }
        }
    }
}

/// Disque dur virtuel de xemu (`hdd_path` de `xemu.toml`).
fn xemu_disk(exe_dir: Option<&Path>) -> Option<PathBuf> {
    let mut configs: Vec<PathBuf> = exe_dir.map(|d| d.join("xemu.toml")).into_iter().collect();
    if let Some(a) = std::env::var_os("APPDATA") {
        configs.push(PathBuf::from(a).join("xemu").join("xemu").join("xemu.toml"));
    }
    if let Some(h) = crate::paths::home() {
        configs.push(h.join(".local").join("share").join("xemu").join("xemu").join("xemu.toml"));
    }
    configs.iter().filter_map(|c| std::fs::read_to_string(c).ok()).find_map(|text| {
        text.lines().find_map(|l| {
            let (k, v) = l.split_once('=')?;
            (k.trim() == "hdd_path").then(|| PathBuf::from(v.trim().trim_matches(|c| c == '\'' || c == '"')))
        })
    })
}

// ——— Android (docs/ANDROID.md §29) ———
//
// Depuis Android 11, `Android/data/<paquet>` et les données internes d'un émulateur sont fermés
// à iBox, même avec « Accès à tous les fichiers ». Ne sont lus ici que les dossiers du stockage
// partagé (mémoire interne et cartes SD) : ceux qu'un émulateur y range de lui-même ou que le
// joueur a choisis. Un émulateur qui garde tout dans son dossier privé (DuckStation, NetherSX2,
// Eden, Dolphin récent…) n'a pas de sauvegarde visible : le panneau le dit.

/// Famille de sauvegarde (profil iBox du bureau, pour que les copies passent d'un appareil à
/// l'autre) d'un émulateur Android, d'après sa clé ES-DE. `None` : rien de lisible connu.
pub fn android_family(emulator: &str) -> Option<&'static str> {
    Some(match emulator {
        "RETROARCH" => "retroarch",
        "PPSSPP" => "ppsspp",
        "DOLPHIN" | "DOLPHIN-MMJR" | "DOLPHIN-MMJR2" => "dolphin",
        "AZAHAR" | "AZAHARPLUS" | "CITRA" | "CITRA-CANARY" | "CITRA-MMJ" | "LIME3DS" | "MANDARINE" => "azahar",
        "DUCKSTATION" => "duckstation",
        "NETHERSX2" | "NETHERSX2-TURNIP" | "NETHERSX2-TURNIP-CLASSIC" | "ARMSX2" => "pcsx2",
        "MELONDS" | "MELONDS-NIGHTLY" => "melonds",
        "DRASTIC" => "drastic",
        "FLYCAST" => "flycast",
        "EDEN" | "EDEN-DUO" | "EDEN-NIGHTLY" => "eden",
        "CEMU" => "cemu",
        _ => return None,
    })
}

/// Fichiers `retroarch.cfg` qu'iBox peut essayer de lire sur Android : celui de RetroArch dans
/// son dossier privé (lisible jusqu'à Android 10) et ceux laissés dans le stockage partagé.
fn android_retroarch_configs(roots: &[PathBuf]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for root in roots {
        for package in ["com.retroarch", "com.retroarch.aarch64", "com.retroarch.ra32"] {
            out.push(root.join("Android").join("data").join(package).join("files").join("retroarch.cfg"));
        }
        out.push(root.join("RetroArch").join("retroarch.cfg"));
    }
    out
}

/// Dossiers de sauvegarde de RetroArch sur Android : `savefile_directory` des configurations
/// lisibles (chemin absolu seulement), puis `RetroArch/saves` de chaque volume. Le premier qui
/// existe reçoit une sauvegarde venue d'un autre appareil.
pub fn android_retroarch_dirs(roots: &[PathBuf]) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    for cfg_path in android_retroarch_configs(roots) {
        let Some(cfg) = std::fs::read(&cfg_path).ok().and_then(|b| Cfg::parse(&b).ok()) else { continue };
        if let Some(d) = cfg.get("savefile_directory").filter(|d| Path::new(d).is_absolute()) {
            dirs.push(PathBuf::from(d));
        }
    }
    dirs.extend(roots.iter().map(|r| r.join("RetroArch").join("saves")));
    dedup(dirs)
}

/// Emplacements des émulateurs Android dans le stockage partagé (`roots` : racines des volumes).
fn android_places(out: &mut Out, g: &GameInfo, serial: &str, stem: &str, roots: &[PathBuf]) {
    let dirs = crate::android_emu_config::find_dirs(roots);
    match g.platform.as_str() {
        "psp" if !serial.is_empty() && uses(g, &["ppsspp"]) => {
            let id = serial.replace('-', "");
            // `PSP/SYSTEM/ppsspp.ini` trouvé : sa carte mémoire est le dossier au-dessus de `PSP`
            let mut sticks: Vec<PathBuf> = dirs.ppsspp_system.as_deref().and_then(Path::parent).and_then(Path::parent).map(Path::to_path_buf).into_iter().collect();
            sticks.extend(roots.iter().cloned());
            for s in dedup(sticks) {
                starting_with(out, &s.join("PSP").join("SAVEDATA"), &id, "PPSSPP");
            }
        }
        "wii" | "gamecube" if serial.len() >= 4 && uses(g, &["dolphin"]) => {
            let users: Vec<PathBuf> = roots.iter().map(|r| r.join("dolphin-emu")).filter(|d| d.is_dir()).collect();
            dolphin_in(out, g, serial, &users);
        }
        "3ds" if uses(g, &["azahar"]) => {
            if let (Some(id), Some(dir)) = (n3ds_id(g), dirs.azahar.as_deref()) {
                let (high, low) = split_id(id);
                let zero = "0".repeat(32);
                out.game(dir.join("sdmc").join("Nintendo 3DS").join(&zero).join(&zero).join("title").join(high).join(low), "Azahar");
            }
        }
        "dreamcast" if fam(g).as_deref() == Some("flycast") => {
            for r in roots {
                out.push(r.join("Flycast").join("data").join("vmu_save_A1.bin"), "Flycast", Shape::Card);
            }
        }
        _ => {}
    }
    // DraStic : `DraStic/backup/<nom du jeu>.dsv`
    if !stem.is_empty() && fam(g).as_deref() == Some("drastic") {
        for r in roots {
            out.game(r.join("DraStic").join("backup").join(format!("{stem}.dsv")), "DraStic");
        }
    }
}

/// Sauvegardes Android d'un jeu, pour des volumes donnés (essais sous Windows).
pub fn find_android(g: &GameInfo, roots: &[PathBuf]) -> Vec<SaveItem> {
    let mut out = Out(Vec::new());
    let serial = g.serial.as_deref().unwrap_or("");
    let stem = g.rom.as_deref().and_then(Path::file_stem).map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    if fam(g).as_deref() == Some("retroarch") && !stem.is_empty() {
        for d in android_retroarch_dirs(roots) {
            let mut places = vec![d.clone()];
            places.extend(subdirs(&d));
            for p in places {
                for ext in ["srm", "sav"] {
                    out.game(p.join(format!("{stem}.{ext}")), "RetroArch");
                }
            }
        }
    }
    android_places(&mut out, g, serial, &stem, roots);
    out.0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game(platform: &str, profile: &str, rom: &Path, exe: Option<&Path>) -> GameInfo {
        GameInfo {
            id: 1,
            title: "Jeu".into(),
            platform: platform.into(),
            rom: Some(rom.to_path_buf()),
            profile: Some(profile.into()),
            exe: exe.map(Path::to_path_buf),
            ..Default::default()
        }
    }

    #[test]
    fn android_familles_des_emulateurs() {
        assert_eq!(android_family("RETROARCH"), Some("retroarch"));
        assert_eq!(android_family("DOLPHIN-MMJR2"), Some("dolphin"));
        assert_eq!(android_family("LIME3DS"), Some("azahar"));
        assert_eq!(android_family("NETHERSX2-TURNIP"), Some("pcsx2"));
        assert_eq!(android_family("EDEN-DUO"), Some("eden"));
        assert_eq!(android_family("DRASTIC"), Some("drastic"));
        assert_eq!(android_family("MY-BOY"), None);
    }

    /// Volume Android d'essai : dossiers des émulateurs dans le stockage partagé.
    #[test]
    fn android_sauvegardes_du_stockage_partage() {
        let vol = tempfile::tempdir().unwrap();
        let sd = tempfile::tempdir().unwrap();
        let v = vol.path();
        let mk = |p: PathBuf| {
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, b"s").unwrap();
            p
        };
        let roots = vec![v.to_path_buf(), sd.path().to_path_buf()];
        let rom = sd.path().join("ROMs").join("Zelda.sfc");
        mk(rom.clone());

        // RetroArch : dossier par défaut du stockage partagé, rangé par cœur
        let srm = mk(v.join("RetroArch").join("saves").join("Snes9x").join("Zelda.srm"));
        // savefile_directory absolu d'une configuration lisible
        let custom = sd.path().join("Saves");
        mk(v.join("RetroArch").join("retroarch.cfg"));
        std::fs::write(v.join("RetroArch").join("retroarch.cfg"), format!("savefile_directory = \"{}\"\n", custom.display())).unwrap();
        let other = mk(custom.join("Zelda.srm"));
        let g = game("snes", "retroarch", &rom, None);
        let found: Vec<String> = find_android(&g, &roots).into_iter().map(|s| s.path).collect();
        assert!(found.contains(&srm.display().to_string()), "{found:?}");
        assert!(found.contains(&other.display().to_string()), "{found:?}");
        assert_eq!(android_retroarch_dirs(&roots)[0], custom);

        // PPSSPP : `PSP/SAVEDATA` d'une carte mémoire choisie (ici sur la carte SD)
        mk(sd.path().join("Jeux").join("PSP").join("SYSTEM").join("ppsspp.ini"));
        let psp = sd.path().join("Jeux").join("PSP").join("SAVEDATA").join("ULES00151DATA00");
        std::fs::create_dir_all(&psp).unwrap();
        let g = GameInfo { serial: Some("ULES-00151".into()), ..game("psp", "ppsspp", &rom, None) };
        assert_eq!(find_android(&g, &roots).iter().map(|s| PathBuf::from(&s.path)).collect::<Vec<_>>(), vec![psp]);

        // Dolphin : ancien dossier `dolphin-emu` seulement
        let wii = v.join("dolphin-emu").join("Wii").join("title").join("00010000").join("524d4745");
        std::fs::create_dir_all(&wii).unwrap();
        let g = GameInfo { serial: Some("RMGE01".into()), ..game("wii", "dolphin", &rom, None) };
        assert_eq!(find_android(&g, &roots).iter().map(|s| PathBuf::from(&s.path)).collect::<Vec<_>>(), vec![wii]);

        // Azahar : dossier utilisateur choisi au premier démarrage
        let az = v.join("Azahar");
        mk(az.join("config").join("config.ini"));
        let zero = "0".repeat(32);
        let title = az.join("sdmc").join("Nintendo 3DS").join(&zero).join(&zero).join("title").join("00040000").join("00055d00");
        std::fs::create_dir_all(&title).unwrap();
        let g = GameInfo { serial: Some("0004000000055D00".into()), ..game("3ds", "azahar", &rom, None) };
        assert_eq!(find_android(&g, &roots).iter().map(|s| PathBuf::from(&s.path)).collect::<Vec<_>>(), vec![title]);

        // DraStic : `DraStic/backup/<jeu>.dsv`
        let dsv = mk(v.join("DraStic").join("backup").join("Zelda.dsv"));
        let g = game("nds", "drastic", &rom, None);
        assert_eq!(find_android(&g, &roots).iter().map(|s| PathBuf::from(&s.path)).collect::<Vec<_>>(), vec![dsv]);

        // émulateur au dossier privé (DuckStation) : rien de lisible, rien d'inventé
        let g = GameInfo { serial: Some("SCUS-94163".into()), ..game("ps1", "duckstation", &rom, None) };
        assert!(find_android(&g, &roots).is_empty());
    }

    #[test]
    fn emulateurs_ajoutes_a_la_main_et_emplacements_connus() {
        let emu = tempfile::tempdir().unwrap();
        let roms = tempfile::tempdir().unwrap();
        let rom = roms.path().join("Jeu.nsp");
        std::fs::write(&rom, b"x").unwrap();
        let at = |name: &str| {
            let exe = emu.path().join(name);
            std::fs::write(&exe, b"").unwrap();
            exe
        };
        // emplacements du dossier d'essai seulement (pas ceux de cette machine)
        let local = |g: &GameInfo| patterns(g).into_iter().filter(|p| p.base.starts_with(emu.path())).collect::<Vec<_>>();
        // famille d'après le nom du programme
        assert_eq!(fam(&game("switch", "custom", &rom, Some(&at("citron.exe")))).as_deref(), Some("eden"));
        assert_eq!(fam(&game("3ds", "custom", &rom, Some(&at("citra-qt.exe")))).as_deref(), Some("azahar"));
        assert_eq!(fam(&game("switch2", "lichii", &rom, Some(&at("Lichii.exe")))).as_deref(), Some("eden"));
        assert_eq!(fam(&game("ps2", "custom", &rom, Some(&at("inconnu.exe")))), None);
        assert!(!uses(&game("ps2", "custom", &rom, Some(&at("inconnu.exe"))), &["pcsx2"]));

        // citron portable, jeu Switch connu par son identifiant
        let save = emu.path().join("user/nand/user/save/0000000000000000/0123456789ABCDEF0123456789ABCDEF/0100ABCD00010000");
        std::fs::create_dir_all(&save).unwrap();
        std::fs::write(save.join("progression.bin"), b"x").unwrap();
        let mut g = game("switch", "custom", &rom, Some(&at("citron.exe")));
        g.serial = Some("0100ABCD00010000".into());
        assert_eq!(find(&g).iter().map(|s| PathBuf::from(&s.path)).collect::<Vec<_>>(), vec![save.clone()]);
        // jeu en XCI (identifiant inconnu) : reconnu par l'emplacement connu
        g.serial = None;
        assert!(find(&g).is_empty());
        assert_eq!(crate::saves::learn::known_changed(&local(&g), 0), vec![save.clone()]);

        // Xenia Canary : `content/<profil>/<TitleID>/00000001`, profil lui-même écarté
        let content = emu.path().join("content");
        let x360 = content.join("E0300000ABCD1234/4D5307E6/00000001");
        std::fs::create_dir_all(&x360).unwrap();
        std::fs::write(x360.join("save.dat"), b"x").unwrap();
        std::fs::create_dir_all(content.join("E0300000ABCD1234/FFFE07D1/00010000")).unwrap();
        std::fs::write(content.join("E0300000ABCD1234/FFFE07D1/00010000/profil"), b"x").unwrap();
        let g = game("xbox360", "xenia", &rom, Some(&at("xenia_canary.exe")));
        assert_eq!(crate::saves::learn::known_changed(&local(&g), 0), vec![x360.clone()]);
        assert_eq!(known(&g, &x360), Some((Shape::Game, "Xenia")));

        // Ryujinx portable : toutes les sauvegardes ensemble (forme « disque »)
        let bis = emu.path().join("portable/bis/user/save/0000000000000001/0");
        std::fs::create_dir_all(&bis).unwrap();
        std::fs::write(bis.join("x"), b"x").unwrap();
        let g = game("switch", "custom", &rom, Some(&at("Ryujinx.exe")));
        let all = emu.path().join("portable/bis/user/save");
        assert_eq!(crate::saves::learn::known_changed(&local(&g), 0), vec![all.clone()]);
        assert_eq!(known(&g, &all), Some((Shape::Disk, "Ryujinx")));

        // RMG portable, MAME (nvram/<set>), SharpEmu (user/savedata/<titleId>), BigPEmu sans ses réglages
        let n64 = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(n64.path().join("Save/Game")).unwrap();
        std::fs::write(n64.path().join("Save/Game/SUPER MARIO 64-5F9C3B.eep"), b"x").unwrap();
        let rmg = n64.path().join("RMG.exe");
        std::fs::write(&rmg, b"").unwrap();
        let g = game("n64", "rmg", &rom, Some(&rmg));
        let only = |g: &GameInfo, dir: &Path| patterns(g).into_iter().filter(|p| p.base.starts_with(dir)).collect::<Vec<_>>();
        assert_eq!(crate::saves::learn::known_changed(&only(&g, n64.path()), 0), vec![n64.path().join("Save/Game/SUPER MARIO 64-5F9C3B.eep")]);

        let arcade = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(arcade.path().join("nvram/sf2")).unwrap();
        std::fs::write(arcade.path().join("nvram/sf2/eeprom"), b"x").unwrap();
        let mame = arcade.path().join("mame.exe");
        std::fs::write(&mame, b"").unwrap();
        let set = roms.path().join("sf2.zip");
        std::fs::write(&set, b"x").unwrap();
        let l = find(&game("arcade", "mame", &set, Some(&mame)));
        assert_eq!(l.iter().map(|s| PathBuf::from(&s.path)).collect::<Vec<_>>(), vec![arcade.path().join("nvram/sf2")]);

        let ps5 = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(ps5.path().join("user/savedata/PPSA01234/SAVEDATA00")).unwrap();
        let sharp = ps5.path().join("SharpEmu.exe");
        std::fs::write(&sharp, b"").unwrap();
        let mut g = game("ps5", "sharpemu", &set, Some(&sharp));
        g.serial = Some("PPSA01234".into());
        assert_eq!(find(&g).iter().map(|s| PathBuf::from(&s.path)).collect::<Vec<_>>(), vec![ps5.path().join("user/savedata/PPSA01234")]);

        let jag = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(jag.path().join("UserData")).unwrap();
        std::fs::write(jag.path().join("UserData/BigPEmuConfig.bigpcfg"), b"x").unwrap();
        std::fs::write(jag.path().join("UserData/AvP.bigpsav"), b"x").unwrap();
        let big = jag.path().join("BigPEmu.exe");
        std::fs::write(&big, b"").unwrap();
        let g = game("jaguar", "bigpemu", &set, Some(&big));
        assert_eq!(crate::saves::learn::known_changed(&only(&g, jag.path()), 0), vec![jag.path().join("UserData/AvP.bigpsav")]);

        // Project64 : seulement les extensions de sauvegarde
        std::fs::create_dir_all(emu.path().join("Save")).unwrap();
        std::fs::write(emu.path().join("Save/ZELDA.eep"), b"x").unwrap();
        std::fs::write(emu.path().join("Save/notes.txt"), b"x").unwrap();
        let g = game("n64", "custom", &rom, Some(&at("Project64.exe")));
        assert_eq!(crate::saves::learn::known_changed(&local(&g), 0), vec![emu.path().join("Save/ZELDA.eep")]);
    }

    #[test]
    fn nintendo_3ds_switch_wiiu_portables() {
        let emu = tempfile::tempdir().unwrap();
        let roms = tempfile::tempdir().unwrap();
        let exe = emu.path().join("emu.exe");
        std::fs::write(&exe, b"").unwrap();

        // 3DS : identifiant dans la série
        let zero = "0".repeat(32);
        let data = emu.path().join("user/sdmc/Nintendo 3DS").join(&zero).join(&zero).join("title/00040000/00123400/data");
        std::fs::create_dir_all(data.join("00000001")).unwrap();
        let rom = roms.path().join("Jeu.3ds");
        std::fs::write(&rom, b"x").unwrap();
        let mut g = game("3ds", "azahar", &rom, Some(&exe));
        g.serial = Some("0004000000123400".into());
        let l = find(&g);
        assert_eq!(l.len(), 1, "{l:?}");
        assert_eq!(Path::new(&l[0].path), data.parent().unwrap());

        // Switch : un dossier par utilisateur
        let save = emu.path().join("user/nand/user/save/0000000000000000/ABCDEF0123456789ABCDEF0123456789/0100ABCD00010000");
        std::fs::create_dir_all(&save).unwrap();
        let rom = roms.path().join("Jeu.nsp");
        std::fs::write(&rom, b"x").unwrap();
        let mut g = game("switch", "eden", &rom, Some(&exe));
        g.serial = Some("0100abcd00010000".into());
        let l = find(&g);
        assert_eq!(l.len(), 1, "{l:?}");
        assert_eq!(Path::new(&l[0].path), save);

        // Wii U : jeu en dossier, identifiant dans meta/meta.xml
        let user = emu.path().join("portable/mlc01/usr/save/00050000/10145d00/user");
        std::fs::create_dir_all(&user).unwrap();
        let game_dir = roms.path().join("Mario Kart 8");
        std::fs::create_dir_all(game_dir.join("code")).unwrap();
        std::fs::create_dir_all(game_dir.join("meta")).unwrap();
        std::fs::write(game_dir.join("meta/meta.xml"), r#"<menu><title_id type="hexBinary" length="8">000500001010EC00</title_id></menu>"#).unwrap();
        let rpx = game_dir.join("code/Turbo.rpx");
        std::fs::write(&rpx, b"x").unwrap();
        assert!(find(&game("wiiu", "cemu", &rpx, Some(&exe))).is_empty());
        std::fs::write(game_dir.join("meta/meta.xml"), r#"<menu><title_id type="hexBinary" length="8">0005000010145D00</title_id></menu>"#).unwrap();
        let l = find(&game("wiiu", "cemu", &rpx, Some(&exe)));
        assert_eq!(l.len(), 1, "{l:?}");
        assert_eq!(Path::new(&l[0].path), user);
    }

    #[test]
    fn sauvegardes_a_cote_du_jeu() {
        let dir = tempfile::tempdir().unwrap();
        let rom = dir.path().join("Jeu.nds");
        std::fs::write(&rom, b"x").unwrap();
        std::fs::write(dir.path().join("Jeu.sav"), b"save").unwrap();
        let l = find(&game("ds", "melonds", &rom, None));
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].size, 4);
        assert_eq!(l[0].source, "À côté du jeu");
        assert_eq!(l[0].shape, Shape::Game);
    }

    #[test]
    fn retroarch_dossier_du_programme_et_coeurs() {
        let roms = tempfile::tempdir().unwrap();
        let ra = tempfile::tempdir().unwrap();
        let rom = roms.path().join("Mario.sfc");
        std::fs::write(&rom, b"x").unwrap();
        std::fs::write(ra.path().join("retroarch.cfg"), "savefile_directory = \":\\mes-saves\"\n").unwrap();
        std::fs::create_dir_all(ra.path().join("mes-saves").join("Snes9x")).unwrap();
        std::fs::write(ra.path().join("mes-saves").join("Snes9x").join("Mario.srm"), b"srm").unwrap();
        let exe = ra.path().join("retroarch.exe");
        let l = find(&game("snes", "retroarch", &rom, Some(&exe)));
        assert_eq!(l.len(), 1, "{l:?}");
        assert!(l[0].path.ends_with("Mario.srm"));
        assert_eq!(l[0].source, "RetroArch");
    }

    #[test]
    fn pcsx2_carte_partagee() {
        let docs = tempfile::tempdir().unwrap();
        let root = docs.path().join("PCSX2");
        std::fs::create_dir_all(root.join("inis")).unwrap();
        std::fs::write(root.join("inis").join("PCSX2.ini"), "[MemoryCards]
Slot2_Enable = false
").unwrap();
        std::fs::create_dir_all(root.join("memcards")).unwrap();
        std::fs::write(root.join("memcards").join("Mcd001.ps2"), vec![0u8; 16]).unwrap();
        std::fs::write(root.join("memcards").join("Mcd002.ps2"), vec![0u8; 16]).unwrap();
        let g = GameInfo { platform: "ps2".into(), serial: Some("SLUS-20314".into()), ..Default::default() };
        let mut out = Out(Vec::new());
        pcsx2(&mut out, &g, "SLUS-20314", Some(docs.path()));
        assert_eq!(out.0.len(), 1, "carte 2 désactivée");
        assert_eq!(out.0[0].shape, Shape::Card);
        assert!(out.0[0].path.ends_with("Mcd001.ps2"));
    }

    #[test]
    fn duckstation_par_jeu_ou_partagee() {
        let docs = tempfile::tempdir().unwrap();
        let root = docs.path().join("DuckStation");
        std::fs::create_dir_all(root.join("memcards")).unwrap();
        std::fs::write(root.join("memcards").join("Jeu_1.mcd"), b"m").unwrap();
        std::fs::write(root.join("memcards").join("shared_card_1.mcd"), b"m").unwrap();
        let g = GameInfo { title: "Jeu".into(), platform: "ps1".into(), ..Default::default() };
        let mut out = Out(Vec::new());
        duckstation(&mut out, &g, "", "Jeu (Europe)", Some(docs.path()));
        assert_eq!(out.0.len(), 1);
        assert_eq!(out.0[0].shape, Shape::Game);
        std::fs::write(root.join("settings.ini"), "[MemoryCards]\nCard1Type = Shared\n").unwrap();
        let mut out = Out(Vec::new());
        duckstation(&mut out, &g, "", "Jeu (Europe)", Some(docs.path()));
        assert_eq!(out.0.len(), 1);
        assert_eq!(out.0[0].shape, Shape::Card);
        assert!(out.0[0].path.ends_with("shared_card_1.mcd"));
    }
}
