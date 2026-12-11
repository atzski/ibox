//! Jeux « un dossier = un jeu » : PlayStation 5, PlayStation 4, PlayStation 3 et Xbox Series X|S.
//!
//! Un jeu extrait n'a pas d'image disque : c'est un dossier de milliers de fichiers. iBox l'enregistre
//! par son **fichier repère**, comme un jeu Switch extrait l'est par `exefs/main` :
//! - PS5 : `eboot.bin` à côté de `sce_sys/param.json` ;
//! - PS4 : `eboot.bin` à côté de `sce_sys/param.sfo` ;
//! - PS3 : `USRDIR/EBOOT.BIN` à côté de `PARAM.SFO`, dans `PS3_GAME` (copie de disque) ou à la
//!   racine du dossier (jeu PSN installé) ; RPCS3 lance cet EBOOT.BIN ;
//! - Xbox Series : `MicrosoftGame.config` dont un exécutable vise la famille « Scarlett » ;
//! - archive ZArchive `.zar` (PS5), lue telle quelle par KytyPS5.
//!
//! Empreinte, déplacement, « jeu manquant » et versions suivent alors ce fichier, sans rien changer à
//! la base. Le parcours (`walk.rs`) reconnaît ces dossiers à l'entrée et n'y descend pas.
//!
//! Lecture seule, tailles bornées. iBox lit ce que l'utilisateur possède : aucun déchiffrement, aucun
//! paquet (`.pkg`, `.xvc`…) n'est ouvert au-delà de sa signature.

use super::headers;
use std::cmp::Ordering;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

/// `param.json` ou `MicrosoftGame.config` au-delà : refusé (les vrais font quelques Ko).
const MAX_META_BYTES: u64 = 512 * 1024;

/// Langue de l'interface (« fr », « en », « ja », « pt-BR ») pour le nom des jeux : posée par la
/// commande de scan.
static LANGUAGE: RwLock<String> = RwLock::new(String::new());

pub fn set_language(lang: &str) {
    if let Ok(mut l) = LANGUAGE.write() {
        *l = lang.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(12).collect();
    }
}

fn language() -> String {
    LANGUAGE.read().map(|l| l.clone()).unwrap_or_default()
}

/// Ce qu'est un dossier rencontré pendant le parcours.
#[derive(Debug, Clone, PartialEq)]
pub enum DirKind {
    /// Dossier d'un jeu : son fichier repère. Le parcours n'y descend pas.
    Game(PathBuf),
    /// Contenu additionnel (DLC) ou dossier technique (`sce_sys`) : ni jeu ni parcouru.
    Skip,
    /// Dossier ordinaire.
    Plain,
}

fn named(p: &Path, name: &str) -> bool {
    p.file_name().is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case(name))
}

/// Fichier enfant sans tenir compte de la casse (les copies venues d'une console FAT/exFAT
/// varient : `EBOOT.BIN`, `Sce_Sys`).
fn child(dir: &Path, name: &str) -> Option<PathBuf> {
    let direct = dir.join(name);
    if direct.exists() {
        return Some(direct);
    }
    // sous Windows la casse est déjà ignorée ; ailleurs, recherche dans le dossier
    if cfg!(windows) {
        return None;
    }
    fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).find(|p| named(p, name))
}

fn read_small(path: &Path) -> Option<Vec<u8>> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_META_BYTES {
        return None;
    }
    fs::read(path).ok()
}

/// Classe un dossier pendant le parcours (quelques `stat`, lecture d'un petit fichier au besoin).
pub fn classify_dir(dir: &Path) -> DirKind {
    if named(dir, "sce_sys") || named(dir, "sce_module") {
        return DirKind::Skip;
    }
    // hors Windows la casse compte : une seule lecture du dossier écarte d'un coup les dossiers
    // ordinaires (la grande majorité), au lieu d'une recherche par nom attendu
    if !cfg!(windows) {
        let Ok(rd) = fs::read_dir(dir) else { return DirKind::Plain };
        let wanted = ["sce_sys", "eboot.bin", "microsoftgame.config", "ps3_game", "param.sfo"];
        if !rd.flatten().any(|e| wanted.contains(&e.file_name().to_string_lossy().to_ascii_lowercase().as_str())) {
            return DirKind::Plain;
        }
    }
    let sce_sys = child(dir, "sce_sys").filter(|p| p.is_dir());
    let eboot = child(dir, "eboot.bin").filter(|p| p.is_file());
    if let Some(sys) = &sce_sys {
        if let Some(json) = child(sys, "param.json") {
            return match (&eboot, read_param_json(&json)) {
                // contenu additionnel : pas de catégorie d'application, pas d'eboot.bin
                (_, Some(p)) if !p.application => DirKind::Skip,
                (Some(e), _) => DirKind::Game(e.clone()),
                (None, _) => DirKind::Skip,
            };
        }
        if let Some(sfo) = child(sys, "param.sfo") {
            let category = read_sfo(&sfo).and_then(|s| s.category);
            return match (&eboot, category.as_deref()) {
                (_, Some("ac")) => DirKind::Skip,
                (Some(e), _) => DirKind::Game(e.clone()),
                (None, _) => DirKind::Skip,
            };
        }
    }
    if let Some(kind) = classify_ps3(dir) {
        return kind;
    }
    if let Some(config) = child(dir, "MicrosoftGame.config") {
        // jeu GDK : Xbox Series (Scarlett) retenu ; Xbox One et PC (gérés par pc/xbox.rs) ne
        // sont pas parcourus non plus, leurs milliers de fichiers ne contiennent aucun jeu
        return match read_game_config(&config) {
            Some(c) if c.scarlett_exe.is_some() => DirKind::Game(config),
            _ => DirKind::Skip,
        };
    }
    DirKind::Plain
}

/// PS3 : copie de disque (`PS3_GAME/PARAM.SFO` et `PS3_GAME/USRDIR/EBOOT.BIN`) ou jeu PSN installé
/// (`PARAM.SFO` et `USRDIR/EBOOT.BIN`, comme `dev_hdd0/game/NPUB12345`). Repère : l'EBOOT.BIN, que
/// RPCS3 lance directement. None : pas un dossier PS3 (dossier ordinaire).
fn classify_ps3(dir: &Path) -> Option<DirKind> {
    let content = child(dir, "PS3_GAME").filter(|p| p.is_dir()).unwrap_or_else(|| dir.to_path_buf());
    let sfo = child(&content, "PARAM.SFO").filter(|p| p.is_file())?;
    let eboot = child(&content, "USRDIR").and_then(|u| child(&u, "EBOOT.BIN")).filter(|p| p.is_file())?;
    Some(match read_sfo(&sfo).and_then(|s| s.category).as_deref() {
        // données de jeu (mise à jour ou DLC installés à côté du jeu) : RPCS3 les applique lui-même
        Some("GD") => DirKind::Skip,
        _ => DirKind::Game(eboot),
    })
}

/// Dossier d'un jeu PS3 dont `marker` est l'`USRDIR/EBOOT.BIN` (le dossier qui contient
/// `PS3_GAME` pour une copie de disque).
fn ps3_root(marker: &Path) -> Option<PathBuf> {
    if !named(marker, "eboot.bin") {
        return None;
    }
    let usrdir = marker.parent().filter(|p| named(p, "usrdir"))?;
    let content = usrdir.parent()?;
    child(content, "PARAM.SFO").filter(|p| p.is_file())?;
    let root = if named(content, "ps3_game") { content.parent()? } else { content };
    Some(root.to_path_buf())
}

/// Fichier repère d'un jeu en dossier (ou archive `.zar`) ?
pub fn is_marker(path: &Path) -> bool {
    if is_zar(path) {
        return true;
    }
    let Some(dir) = path.parent() else { return false };
    if let Some(root) = ps3_root(path) {
        return matches!(classify_dir(&root), DirKind::Game(ref m) if m == path || same_file(m, path));
    }
    if named(path, "eboot.bin") || named(path, "MicrosoftGame.config") {
        return matches!(classify_dir(dir), DirKind::Game(ref m) if m == path || same_file(m, path));
    }
    false
}

fn same_file(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy())
}

pub fn is_zar(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("zar"))
}

/// Dossier du jeu (pour la Corbeille, la taille, le lancement) : le dossier du fichier repère.
/// Une archive `.zar` est elle-même le jeu.
pub fn game_dir(marker: &Path) -> Option<PathBuf> {
    if is_zar(marker) {
        return None;
    }
    if let Some(root) = ps3_root(marker) {
        return Some(root);
    }
    (named(marker, "eboot.bin") || named(marker, "MicrosoftGame.config")).then(|| marker.parent().map(Path::to_path_buf)).flatten()
}

// ——— PS5 : sce_sys/param.json ———

#[derive(Debug, Clone, PartialEq, Default)]
pub struct ParamJson {
    pub title_id: Option<String>,
    pub content_id: Option<String>,
    pub version: Option<String>,
    /// `applicationCategoryType` présent : jeu ou mise à jour (sinon contenu additionnel).
    pub application: bool,
    /// (langue, nom) dans l'ordre du fichier, puis la langue par défaut.
    pub names: Vec<(String, String)>,
    pub default_language: Option<String>,
    pub title_name: Option<String>,
}

pub fn parse_param_json(bytes: &[u8]) -> Option<ParamJson> {
    let v: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    let o = v.as_object()?;
    let text = |k: &str| o.get(k).and_then(|x| x.as_str()).map(str::trim).filter(|s| !s.is_empty() && s.len() <= 256).map(str::to_string);
    let mut p = ParamJson {
        title_id: text("titleId").filter(|t| valid_title_id(t)),
        content_id: text("contentId"),
        version: text("contentVersion").or_else(|| text("masterVersion")),
        application: o.contains_key("applicationCategoryType"),
        title_name: text("titleName"),
        ..Default::default()
    };
    if let Some(loc) = o.get("localizedParameters").and_then(|x| x.as_object()) {
        p.default_language = loc.get("defaultLanguage").and_then(|x| x.as_str()).map(str::to_string);
        for (lang, entry) in loc {
            if let Some(name) = entry.get("titleName").and_then(|x| x.as_str()).map(str::trim).filter(|s| !s.is_empty() && s.len() <= 256) {
                p.names.push((lang.clone(), name.to_string()));
            }
        }
    }
    // identifiant absent : celui du contentId (« UP0001-PPSA01234_00-LABEL… »)
    if p.title_id.is_none() {
        p.title_id = p.content_id.as_deref().and_then(title_from_content_id);
    }
    Some(p)
}

fn read_param_json(path: &Path) -> Option<ParamJson> {
    parse_param_json(&read_small(path)?)
}

/// `UP0001-PPSA01234_00-…` → `PPSA01234`.
fn title_from_content_id(cid: &str) -> Option<String> {
    cid.get(7..16).filter(|t| valid_title_id(t)).map(str::to_string)
}

/// Identifiant de titre PlayStation : 4 lettres majuscules et 5 chiffres (PPSA01234, CUSA00001,
/// ou un homebrew comme SEMU00001).
pub fn valid_title_id(t: &str) -> bool {
    // ASCII d'abord : une tranche d'octets au milieu d'un caractère accentué ferait paniquer
    t.len() == 9 && t.is_ascii() && t[..4].bytes().all(|b| b.is_ascii_uppercase()) && t[4..].bytes().all(|b| b.is_ascii_digit())
}

impl ParamJson {
    /// Nom dans la langue de l'interface, puis en anglais, puis dans la langue par défaut du jeu.
    pub fn title(&self, lang: &str) -> Option<String> {
        let lang = lang.to_ascii_lowercase();
        let base = lang.split('-').next().unwrap_or("").to_string();
        let find = |pred: &dyn Fn(&str) -> bool| self.names.iter().find(|(l, _)| pred(&l.to_ascii_lowercase())).map(|(_, n)| n.clone());
        let exact = (!lang.is_empty()).then(|| find(&|l| l == lang)).flatten();
        // « fr » : fr-FR d'abord, puis fr-CA ; « pt-BR » : pt-BR, puis pt-PT
        let regional = (!base.is_empty()).then(|| find(&|l| l == format!("{base}-{}", base))).flatten();
        let same_base = (!base.is_empty()).then(|| find(&|l| l.split('-').next() == Some(base.as_str()))).flatten();
        exact
            .or(regional)
            .or(same_base)
            .or_else(|| find(&|l| l == "en-us"))
            .or_else(|| find(&|l| l.starts_with("en")))
            .or_else(|| self.default_language.as_ref().and_then(|d| find(&|l| l == d.to_ascii_lowercase())))
            .or_else(|| self.title_name.clone())
            .or_else(|| self.names.first().map(|(_, n)| n.clone()))
    }
}

// ——— PS4 : sce_sys/param.sfo (même lecteur que les ISO PS3) ———

#[derive(Debug, Clone, PartialEq, Default)]
pub struct ParamSfo {
    pub title_id: Option<String>,
    pub title: Option<String>,
    pub version: Option<String>,
    /// gd : jeu, gp : mise à jour, ac : contenu additionnel.
    pub category: Option<String>,
}

pub fn parse_sfo(bytes: &[u8]) -> Option<ParamSfo> {
    let entries = headers::sfo_entries(bytes);
    if entries.is_empty() {
        return None;
    }
    let get = |k: &str| entries.iter().find(|(key, _)| key == k).map(|(_, v)| v.clone()).filter(|v| !v.is_empty());
    Some(ParamSfo {
        title_id: get("TITLE_ID").filter(|t| valid_title_id(t)),
        title: get("TITLE"),
        version: get("APP_VER").or_else(|| get("VERSION")),
        category: get("CATEGORY"),
    })
}

fn read_sfo(path: &Path) -> Option<ParamSfo> {
    parse_sfo(&read_small(path)?)
}

// ——— Xbox Series : MicrosoftGame.config ———

#[derive(Debug, Clone, PartialEq, Default)]
pub struct GameConfig {
    pub identity: Option<String>,
    pub version: Option<String>,
    /// `<TitleId>` en hexadécimal majuscule (8 chiffres).
    pub title_id: Option<String>,
    pub display_name: Option<String>,
    pub publisher: Option<String>,
    /// Exécutable de la famille Scarlett (Xbox Series).
    pub scarlett_exe: Option<String>,
    /// Logos déclarés (`StoreLogo`, `Square480x480Logo`…), chemins relatifs au dossier du jeu.
    pub logos: Vec<String>,
}

/// Texte d'un fichier XML : UTF-8, ou UTF-16 avec BOM (comme les écrit l'outil de Microsoft).
fn decode_text(raw: &[u8]) -> Option<String> {
    let (body, le) = if let Some(b) = raw.strip_prefix(&[0xFF, 0xFE]) {
        (b, true)
    } else if let Some(b) = raw.strip_prefix(&[0xFE, 0xFF]) {
        (b, false)
    } else {
        let raw = raw.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(raw);
        return String::from_utf8(raw.to_vec()).ok();
    };
    if body.len() % 2 != 0 {
        return None;
    }
    let units: Vec<u16> = body.chunks_exact(2).map(|b| if le { u16::from_le_bytes([b[0], b[1]]) } else { u16::from_be_bytes([b[0], b[1]]) }).collect();
    String::from_utf16(&units).ok()
}

fn without_comments(xml: &str) -> String {
    let mut out = String::with_capacity(xml.len());
    let mut rest = xml;
    while let Some(i) = rest.find("<!--") {
        out.push_str(&rest[..i]);
        match rest[i + 4..].find("-->") {
            Some(j) => rest = &rest[i + 4 + j + 3..],
            None => return out,
        }
    }
    out.push_str(rest);
    out
}

fn xml_unescape(s: &str) -> String {
    s.replace("&quot;", "\"").replace("&apos;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

/// Balises ouvrantes `<tag …>` (sans casse) et leurs attributs.
fn tags<'a>(xml: &'a str, tag: &str) -> Vec<&'a str> {
    let mut out = Vec::new();
    let lower = xml.to_ascii_lowercase();
    let needle = format!("<{}", tag.to_ascii_lowercase());
    let mut from = 0;
    while let Some(i) = lower[from..].find(&needle) {
        let start = from + i;
        let after = start + needle.len();
        let next = lower.as_bytes().get(after).copied();
        if matches!(next, Some(b' ' | b'\t' | b'\r' | b'\n' | b'/' | b'>')) {
            if let Some(end) = lower[after..].find('>') {
                out.push(&xml[after..after + end]);
            }
        }
        from = after;
    }
    out
}

fn attr(tag_body: &str, name: &str) -> Option<String> {
    let lower = tag_body.to_ascii_lowercase();
    let needle = name.to_ascii_lowercase();
    let mut from = 0;
    while let Some(i) = lower[from..].find(&needle) {
        let at = from + i;
        let before_ok = at == 0 || lower.as_bytes()[at - 1].is_ascii_whitespace();
        let rest = lower[at + needle.len()..].trim_start();
        if before_ok && rest.starts_with('=') {
            let raw = &tag_body[tag_body.len() - rest.len() + 1..];
            let raw = raw.trim_start();
            let quote = raw.chars().next()?;
            if quote == '"' || quote == '\'' {
                let end = raw[1..].find(quote)?;
                return Some(xml_unescape(raw[1..1 + end].trim()));
            }
        }
        from = at + needle.len();
    }
    None
}

/// Texte d'un élément simple `<TitleId>7952987A</TitleId>`.
fn element_text(xml: &str, tag: &str) -> Option<String> {
    let lower = xml.to_ascii_lowercase();
    let open = format!("<{}>", tag.to_ascii_lowercase());
    let close = format!("</{}>", tag.to_ascii_lowercase());
    let start = lower.find(&open)? + open.len();
    let end = lower[start..].find(&close)? + start;
    Some(xml_unescape(xml[start..end].trim()))
}

pub fn parse_game_config(raw: &[u8]) -> Option<GameConfig> {
    let xml = without_comments(&decode_text(raw)?);
    // racine <Game> obligatoire : un autre XML (ou du texte) n'est pas un manifeste de jeu
    if tags(&xml, "Game").is_empty() {
        return None;
    }
    let identity = tags(&xml, "Identity").first().copied();
    let visuals = tags(&xml, "ShellVisuals").first().copied();
    let scarlett_exe = tags(&xml, "Executable").into_iter().find_map(|t| {
        let family = attr(t, "TargetDeviceFamily").unwrap_or_default();
        family.eq_ignore_ascii_case("Scarlett").then(|| attr(t, "Name")).flatten()
    });
    let resource = |s: &String| s.trim().to_ascii_lowercase().starts_with("ms-resource:");
    let title_id = element_text(&xml, "TitleId").map(|t| t.trim_start_matches("0x").trim_start_matches("0X").to_ascii_uppercase()).filter(|t| t.len() == 8 && t.bytes().all(|b| b.is_ascii_hexdigit()));
    let logos = visuals
        .map(|v| ["Square480x480Logo", "Square150x150Logo", "StoreLogo", "Square44x44Logo", "SplashScreenImage"].iter().filter_map(|k| attr(v, k)).filter(|p| !resource(p)).collect())
        .unwrap_or_default();
    Some(GameConfig {
        identity: identity.and_then(|t| attr(t, "Name")),
        version: identity.and_then(|t| attr(t, "Version")),
        title_id,
        display_name: visuals.and_then(|v| attr(v, "DefaultDisplayName")).filter(|n| !n.is_empty() && !resource(n)),
        publisher: visuals.and_then(|v| attr(v, "PublisherDisplayName")).filter(|n| !n.is_empty() && !resource(n)),
        scarlett_exe,
        logos,
    })
}

pub fn read_game_config(path: &Path) -> Option<GameConfig> {
    parse_game_config(&read_small(path)?)
}

/// « RockstarGames.GrandTheftAutoVI » → « Grand Theft Auto VI » ; None si rien de lisible.
fn readable_identity(identity: &str) -> Option<String> {
    let last = identity.rsplit('.').next()?.trim();
    if last.is_empty() || last.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return None;
    }
    let chars: Vec<char> = last.chars().collect();
    let mut out = String::new();
    for (i, c) in chars.iter().enumerate() {
        if *c == '_' || *c == '-' {
            out.push(' ');
            continue;
        }
        let prev = i.checked_sub(1).map(|j| chars[j]);
        let next = chars.get(i + 1);
        let boundary = c.is_uppercase()
            && prev.is_some_and(|p| p.is_lowercase() || p.is_ascii_digit() || (p.is_uppercase() && next.is_some_and(|n| n.is_lowercase())));
        if boundary {
            out.push(' ');
        }
        out.push(*c);
    }
    let out = out.split_whitespace().collect::<Vec<_>>().join(" ");
    (!out.is_empty()).then_some(out)
}

/// Exécutable Xbox Series du jeu (pour VIctory : `play <exe>`), s'il existe.
pub fn title_exe(marker: &Path) -> Option<PathBuf> {
    let dir = marker.parent()?;
    let config = read_game_config(marker)?;
    let rel = super::super::emulators::archive::safe_relative(&config.scarlett_exe?)?;
    let exe = dir.join(rel);
    exe.is_file().then_some(exe)
}

// ——— Identification ———

/// Ce que dit le fichier repère d'un jeu.
#[derive(Debug, Clone, PartialEq)]
pub struct FolderInfo {
    pub platform_id: &'static str,
    pub title: String,
    /// PPSA…, CUSA… ou TitleId Xbox (8 chiffres hexadécimaux).
    pub serial: Option<String>,
    pub version: Option<String>,
    /// Le fichier de description a été lu (sinon : nom du dossier, confiance moindre).
    pub described: bool,
}

/// Nom du dossier, débarrassé de l'identifiant (« Astro Bot [PPSA01234] » → « Astro Bot »).
fn folder_title(dir: &Path) -> String {
    let name = dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "Jeu".into());
    let parsed = super::filename::parse(&name);
    let t = if parsed.title.is_empty() { name } else { parsed.title };
    let cleaned: String = t.split_whitespace().filter(|w| !valid_title_id(w.trim_matches(|c: char| !c.is_ascii_alphanumeric()))).collect::<Vec<_>>().join(" ");
    if cleaned.is_empty() { t } else { cleaned }
}

/// Identifiant PlayStation cité dans un nom (« Jeu [PPSA01234-app] »).
fn title_id_in(name: &str) -> Option<String> {
    title_id_with(name, &["PPSA", "CUSA"])
}

/// Identifiant PS3 cité dans un nom (« Demon's Souls [BLUS30443] », dossier « NPUB30910 »).
fn ps3_title_id_in(name: &str) -> Option<String> {
    title_id_with(name, &["BL", "BC", "NP"])
}

fn title_id_with(name: &str, prefixes: &[&str]) -> Option<String> {
    let up = name.to_ascii_uppercase();
    let b = up.as_bytes();
    (0..b.len().saturating_sub(8)).find_map(|i| {
        // tranche par `get` : un nom accentué (« Pokémon [PPSA01234] ») a des octets hors limite
        let w = up.get(i..i + 9)?;
        let edge = i == 0 || !b[i - 1].is_ascii_alphanumeric();
        (edge && prefixes.iter().any(|p| w.starts_with(p)) && valid_title_id(w)).then(|| w.to_string())
    })
}

pub fn identify(marker: &Path) -> Option<FolderInfo> {
    if is_zar(marker) {
        // ZArchive : contenu compressé (zstd), non lu ; le nom du fichier porte souvent l'identifiant
        let stem = marker.file_stem()?.to_string_lossy().to_string();
        let parsed = super::filename::parse(&stem);
        let serial = title_id_in(&stem);
        let title = if parsed.title.is_empty() { stem.clone() } else { parsed.title };
        let title: String = title.split_whitespace().filter(|w| !valid_title_id(w.trim_matches(|c: char| !c.is_ascii_alphanumeric()))).collect::<Vec<_>>().join(" ");
        return Some(FolderInfo { platform_id: "ps5", title: if title.is_empty() { stem } else { title }, serial, version: None, described: false });
    }
    let dir = marker.parent()?;
    let lang = language();
    if named(marker, "MicrosoftGame.config") {
        let c = read_game_config(marker)?;
        c.scarlett_exe.as_ref()?;
        let title = c.display_name.clone().or_else(|| c.identity.as_deref().and_then(readable_identity)).unwrap_or_else(|| folder_title(dir));
        return Some(FolderInfo { platform_id: "xboxseries", title, serial: c.title_id, version: c.version, described: true });
    }
    if !named(marker, "eboot.bin") {
        return None;
    }
    if let Some(root) = ps3_root(marker) {
        let sfo = child(dir.parent()?, "PARAM.SFO")?;
        let serial_in_name = || ps3_title_id_in(&root.to_string_lossy());
        return Some(match read_sfo(&sfo) {
            Some(s) => FolderInfo {
                platform_id: "ps3",
                // certains titres PS3 sont sur deux lignes (« Jeu\nSous-titre »)
                title: s.title.map(|t| t.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|t| !t.is_empty()).unwrap_or_else(|| folder_title(&root)),
                serial: s.title_id.or_else(serial_in_name),
                version: s.version,
                described: true,
            },
            None => FolderInfo { platform_id: "ps3", title: folder_title(&root), serial: serial_in_name(), version: None, described: false },
        });
    }
    let sys = child(dir, "sce_sys")?;
    if let Some(json) = child(&sys, "param.json") {
        return Some(match read_param_json(&json) {
            Some(p) => {
                let serial = p.title_id.clone().or_else(|| title_id_in(&dir.to_string_lossy()));
                // une copie PS4 décrite en param.json n'existe pas : CUSA reste PS4
                let platform_id = if serial.as_deref().is_some_and(|s| s.starts_with("CUSA")) { "ps4" } else { "ps5" };
                FolderInfo { platform_id, title: p.title(&lang).unwrap_or_else(|| folder_title(dir)), serial, version: p.version.clone(), described: true }
            }
            // param.json illisible : le dossier a bien un eboot.bin, c'est un jeu PS5 au nom du dossier
            None => FolderInfo { platform_id: "ps5", title: folder_title(dir), serial: title_id_in(&dir.to_string_lossy()), version: None, described: false },
        });
    }
    let sfo = child(&sys, "param.sfo")?;
    Some(match read_sfo(&sfo) {
        Some(s) => FolderInfo {
            platform_id: "ps4",
            title: s.title.clone().unwrap_or_else(|| folder_title(dir)),
            serial: s.title_id.clone().or_else(|| title_id_in(&dir.to_string_lossy())),
            version: s.version.clone(),
            described: true,
        },
        None => FolderInfo { platform_id: "ps4", title: folder_title(dir), serial: title_id_in(&dir.to_string_lossy()), version: None, described: false },
    })
}

/// Compare deux numéros de version (« 01.000.002 », « 1.05 ») champ par champ.
pub fn compare_versions(a: &str, b: &str) -> Ordering {
    let nums = |s: &str| s.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty()).map(|p| p.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    let (x, y) = (nums(a), nums(b));
    for i in 0..x.len().max(y.len()) {
        match x.get(i).unwrap_or(&0).cmp(y.get(i).unwrap_or(&0)) {
            Ordering::Equal => continue,
            o => return o,
        }
    }
    Ordering::Equal
}

// ——— DLC (KytyPS5 : --addcont-dir) ———

/// Dossier à donner à KytyPS5 pour les DLC du jeu : le dossier qui contient le jeu, quand un de
/// ses voisins (ou leurs sous-dossiers, deux niveaux) est un contenu additionnel de ce jeu.
pub fn addcont_dir(marker: &Path) -> Option<PathBuf> {
    let game = game_dir(marker)?;
    let title = identify(marker)?.serial?;
    let parent = game.parent()?;
    let matches = |dir: &Path| -> bool {
        child(dir, "sce_sys").and_then(|s| child(&s, "param.json")).and_then(|j| read_param_json(&j)).is_some_and(|p| {
            !p.application && p.content_id.as_deref().and_then(title_from_content_id).as_deref() == Some(title.as_str())
        })
    };
    let mut seen = 0;
    for e in fs::read_dir(parent).ok()?.flatten() {
        let p = e.path();
        if !p.is_dir() || p == game {
            continue;
        }
        seen += 1;
        if seen > 400 {
            break;
        }
        if matches(&p) || fs::read_dir(&p).ok().into_iter().flatten().flatten().take(200).any(|s| s.path().is_dir() && matches(&s.path())) {
            return Some(parent.to_path_buf());
        }
    }
    None
}

// ——— Images locales ———

/// Images livrées avec le jeu, de la plus utile à la moins utile : icône carrée, puis images de
/// fond (PlayStation), logos déclarés (Xbox). Seuls les fichiers existants et raisonnables.
pub fn local_images(marker: &Path) -> Vec<(&'static str, PathBuf)> {
    let Some(dir) = game_dir(marker) else { return Vec::new() };
    let mut out = Vec::new();
    let ok = |p: &Path| fs::metadata(p).is_ok_and(|m| m.is_file() && m.len() > 0 && m.len() < 16 * 1024 * 1024);
    if let Some(sys) = child(&dir, "sce_sys") {
        for (kind, name) in [("icon", "icon0.png"), ("hero", "pic0.png"), ("hero", "pic1.png")] {
            if let Some(p) = child(&sys, name).filter(|p| ok(p)) {
                out.push((kind, p));
            }
        }
    }
    // PS3 : fond d'écran du menu (PIC1.PNG, 1920×1080) ; ICON0.PNG est en largeur, pas une jaquette
    if let Some(content) = ps3_root(marker).and(marker.parent().and_then(Path::parent)) {
        if let Some(p) = child(content, "PIC1.PNG").filter(|p| ok(p)) {
            out.push(("hero", p));
        }
    }
    if named(marker, "MicrosoftGame.config") {
        if let Some(c) = read_game_config(marker) {
            for logo in c.logos {
                if let Some(rel) = super::super::emulators::archive::safe_relative(&logo) {
                    let p = dir.join(rel);
                    if ok(&p) {
                        out.push(("icon", p));
                    }
                }
            }
        }
    }
    out
}

// ——— Formats repérés mais non lisibles ———

/// Fichier d'un format que les émulateurs ne lisent pas : (console, extension).
pub fn unreadable(path: &Path) -> Option<(&'static str, String)> {
    let ext = path.extension()?.to_string_lossy().to_ascii_lowercase();
    match ext.as_str() {
        "ffpkg" | "exfat" | "ffpfs" => Some(("ps5", format!(".{ext}"))),
        "xvc" | "msixvc" => Some(("xboxseries", format!(".{ext}"))),
        // .pkg : paquet PS4/PS5 (« \x7FCNT ») ; un PS3 commence par « \x7FPKG », une copie PS4
        // (CUSA) n'est pas comptée ici
        "pkg" => {
            let mut head = [0u8; 4];
            use std::io::Read;
            fs::File::open(path).and_then(|mut f| f.read_exact(&mut head)).ok()?;
            let name = path.file_name()?.to_string_lossy().to_ascii_uppercase();
            (&head == b"\x7FCNT" && !name.contains("CUSA")).then(|| ("ps5", ".pkg".to_string()))
        }
        _ => None,
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    const PARAM_PS5: &str = r#"{
      "applicationCategoryType": 0,
      "contentId": "IV0000-PPSA99901_00-IBOXTESTGAME0000",
      "contentVersion": "01.002.000",
      "localizedParameters": {
        "defaultLanguage": "ja-JP",
        "en-US": { "titleName": "Test Game" },
        "fr-FR": { "titleName": "Jeu d'essai" },
        "ja-JP": { "titleName": "テストゲーム" }
      },
      "masterVersion": "01.00",
      "titleId": "PPSA99901"
    }"#;

    fn sfo(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut keys = Vec::new();
        let mut data = Vec::new();
        let mut index = Vec::new();
        for (k, v) in entries {
            let ko = keys.len() as u16;
            keys.extend_from_slice(k.as_bytes());
            keys.push(0);
            let vo = data.len() as u32;
            data.extend_from_slice(v.as_bytes());
            data.push(0);
            while data.len() % 4 != 0 {
                data.push(0);
            }
            index.push((ko, v.len() as u32 + 1, vo));
        }
        while keys.len() % 4 != 0 {
            keys.push(0);
        }
        let key_table = 20 + 16 * entries.len();
        let data_table = key_table + keys.len();
        let mut v = b"\0PSF".to_vec();
        v.extend_from_slice(&0x101u32.to_le_bytes());
        v.extend_from_slice(&(key_table as u32).to_le_bytes());
        v.extend_from_slice(&(data_table as u32).to_le_bytes());
        v.extend_from_slice(&(entries.len() as u32).to_le_bytes());
        for (ko, len, vo) in index {
            v.extend_from_slice(&ko.to_le_bytes());
            v.extend_from_slice(&0x0204u16.to_le_bytes());
            v.extend_from_slice(&len.to_le_bytes());
            v.extend_from_slice(&len.to_le_bytes());
            v.extend_from_slice(&vo.to_le_bytes());
        }
        v.extend_from_slice(&keys);
        v.extend_from_slice(&data);
        v
    }

    pub(crate) fn ps5_game(dir: &Path, param: &str) -> PathBuf {
        fs::create_dir_all(dir.join("sce_sys")).unwrap();
        fs::write(dir.join("eboot.bin"), b"").unwrap();
        fs::write(dir.join("sce_sys/param.json"), param).unwrap();
        dir.join("eboot.bin")
    }

    pub(crate) fn ps4_game(dir: &Path, title: &str, id: &str, version: &str, category: &str) -> PathBuf {
        fs::create_dir_all(dir.join("sce_sys")).unwrap();
        fs::write(dir.join("eboot.bin"), b"").unwrap();
        fs::write(dir.join("sce_sys/param.sfo"), sfo(&[("APP_VER", version), ("CATEGORY", category), ("TITLE", title), ("TITLE_ID", id)])).unwrap();
        dir.join("eboot.bin")
    }

    pub(crate) fn xbox_game(dir: &Path, family: &str) -> PathBuf {
        fs::create_dir_all(dir).unwrap();
        fs::write(dir.join("game_scarlett.exe"), b"MZ").unwrap();
        fs::write(
            dir.join("MicrosoftGame.config"),
            format!(
                r#"<?xml version="1.0" encoding="utf-8"?>
<Game configVersion="1">
  <!-- <Identity Name="Ancien.Nom"/> -->
  <Identity Name="Contoso.SuperTestGame" Publisher="CN=Contoso" Version="1.0.2.1"/>
  <TitleId>7952987a</TitleId>
  <ExecutableList>
    <Executable Name="game_scarlett.exe" TargetDeviceFamily="{family}" Id="Game"/>
  </ExecutableList>
  <ShellVisuals DefaultDisplayName="ms-resource:ApplicationDisplayName" PublisherDisplayName="Contoso &amp; fils" StoreLogo="StoreLogo.png" Square150x150Logo="Logo150.png"/>
</Game>"#
            ),
        )
        .unwrap();
        dir.join("MicrosoftGame.config")
    }

    #[test]
    fn param_json_nom_selon_la_langue() {
        let p = parse_param_json(PARAM_PS5.as_bytes()).unwrap();
        assert_eq!(p.title_id.as_deref(), Some("PPSA99901"));
        assert_eq!(p.version.as_deref(), Some("01.002.000"));
        assert!(p.application);
        assert_eq!(p.title("fr").as_deref(), Some("Jeu d'essai"));
        assert_eq!(p.title("ja").as_deref(), Some("テストゲーム"));
        // langue absente : anglais, puis langue par défaut du jeu
        assert_eq!(p.title("pt-BR").as_deref(), Some("Test Game"));
        let only_ja = parse_param_json(r#"{"applicationCategoryType":0,"titleId":"PPSA99902","localizedParameters":{"defaultLanguage":"ja-JP","ja-JP":{"titleName":"ゲーム"},"ko-KR":{"titleName":"게임"}}}"#.as_bytes()).unwrap();
        assert_eq!(only_ja.title("fr").as_deref(), Some("ゲーム"));
        // identifiant tiré du contentId quand titleId manque ; un identifiant mal formé est écarté
        let cid = parse_param_json(br#"{"applicationCategoryType":0,"contentId":"EP0001-PPSA01234_00-ABCDEFGHIJKLMNOP"}"#).unwrap();
        assert_eq!(cid.title_id.as_deref(), Some("PPSA01234"));
        let bad = parse_param_json(br#"{"titleId":"../../x","applicationCategoryType":0}"#).unwrap();
        assert_eq!(bad.title_id, None);
        // JSON invalide, ou pas un objet
        assert!(parse_param_json(b"{ pas du json").is_none());
        assert!(parse_param_json(b"[1,2]").is_none());
    }

    #[test]
    fn param_sfo_ps4() {
        let s = parse_sfo(&sfo(&[("APP_VER", "01.05"), ("CATEGORY", "gd"), ("TITLE", "Jeu PS4 d'essai"), ("TITLE_ID", "CUSA99901")])).unwrap();
        assert_eq!((s.title_id.as_deref(), s.title.as_deref(), s.version.as_deref(), s.category.as_deref()), (Some("CUSA99901"), Some("Jeu PS4 d'essai"), Some("01.05"), Some("gd")));
        assert!(parse_sfo(b"pas un sfo").is_none());
        // fichier tronqué : moins d'entrées, jamais de plantage
        let full = sfo(&[("TITLE", "X"), ("TITLE_ID", "CUSA00001")]);
        for cut in [4, 19, 20, 40, full.len() - 3] {
            let _ = parse_sfo(&full[..cut]);
        }
    }

    #[test]
    fn microsoft_game_config() {
        let t = tempfile::tempdir().unwrap();
        let marker = xbox_game(&t.path().join("Super Test"), "Scarlett");
        let c = read_game_config(&marker).unwrap();
        assert_eq!(c.identity.as_deref(), Some("Contoso.SuperTestGame"), "l'identité commentée est ignorée");
        assert_eq!(c.title_id.as_deref(), Some("7952987A"));
        assert_eq!(c.scarlett_exe.as_deref(), Some("game_scarlett.exe"));
        assert_eq!(c.display_name, None, "jamais une chaîne ms-resource:");
        assert_eq!(c.publisher.as_deref(), Some("Contoso & fils"));
        assert_eq!(c.logos, vec!["Logo150.png".to_string(), "StoreLogo.png".to_string()]);
        let info = identify(&marker).unwrap();
        assert_eq!((info.platform_id, info.title.as_str(), info.serial.as_deref(), info.version.as_deref()), ("xboxseries", "Super Test Game", Some("7952987A"), Some("1.0.2.1")));
        assert_eq!(title_exe(&marker), Some(t.path().join("Super Test/game_scarlett.exe")));
        // UTF-16 avec BOM, comme l'écrit l'outil de Microsoft
        let text = r#"<Game><Identity Name="A.B"/><Executable Name="g.exe" TargetDeviceFamily="Scarlett"/><ShellVisuals DefaultDisplayName="Nom affiché"/></Game>"#;
        let mut utf16 = vec![0xFF, 0xFE];
        utf16.extend(text.encode_utf16().flat_map(|u| u.to_le_bytes()));
        assert_eq!(parse_game_config(&utf16).unwrap().display_name.as_deref(), Some("Nom affiché"));
        // XML invalide ou d'un autre genre : pas un jeu
        assert!(parse_game_config(b"<Package><Identity Name=\"x\"/></Package>").is_none());
        assert!(parse_game_config(b"\xFF\xFE\x00").is_none());
        assert_eq!(readable_identity("RockstarGames.GrandTheftAutoVI").as_deref(), Some("Grand Theft Auto VI"));
        assert_eq!(readable_identity("Microsoft.HaloMCC").as_deref(), Some("Halo MCC"));
        assert_eq!(readable_identity("41336MicrosoftStudios.1234ABCD"), None, "un code n'est pas un nom");
    }

    #[test]
    fn xbox_one_et_pc_ne_sont_pas_des_jeux_series() {
        let t = tempfile::tempdir().unwrap();
        for family in ["XboxOne", "PC"] {
            let marker = xbox_game(&t.path().join(family), family);
            assert_eq!(classify_dir(marker.parent().unwrap()), DirKind::Skip, "{family}");
            assert!(identify(&marker).is_none());
        }
        assert!(matches!(classify_dir(&t.path().join("x")), DirKind::Plain));
    }

    #[test]
    fn reconnaissance_des_dossiers() {
        let t = tempfile::tempdir().unwrap();
        let ps5 = ps5_game(&t.path().join("Jeu PS5 é"), PARAM_PS5);
        assert_eq!(classify_dir(ps5.parent().unwrap()), DirKind::Game(ps5.clone()));
        assert!(is_marker(&ps5));
        assert_eq!(classify_dir(&ps5.parent().unwrap().join("sce_sys")), DirKind::Skip);
        let info = identify(&ps5).unwrap();
        assert_eq!((info.platform_id, info.serial.as_deref()), ("ps5", Some("PPSA99901")));
        let ps4 = ps4_game(&t.path().join("Jeu PS4"), "Jeu PS4", "CUSA99901", "01.00", "gd");
        assert_eq!(classify_dir(ps4.parent().unwrap()), DirKind::Game(ps4.clone()));
        let info = identify(&ps4).unwrap();
        assert_eq!((info.platform_id, info.title.as_str(), info.serial.as_deref()), ("ps4", "Jeu PS4", Some("CUSA99901")));
        // DLC : param.json sans catégorie d'application, ou param.sfo « ac »
        let dlc = t.path().join("DLC");
        fs::create_dir_all(dlc.join("sce_sys")).unwrap();
        fs::write(dlc.join("sce_sys/param.json"), r#"{"contentId":"IV0000-PPSA99901_00-EXTRAPACK0000000","localizedParameters":{"en-US":{"titleName":"Pack"}}}"#).unwrap();
        assert_eq!(classify_dir(&dlc), DirKind::Skip);
        let ac = ps4_game(&t.path().join("DLC PS4"), "Pack", "CUSA99901", "01.00", "ac");
        assert_eq!(classify_dir(ac.parent().unwrap()), DirKind::Skip);
        // eboot.bin seul : dossier ordinaire (un .bin de CD reste cherché par le parcours)
        let lone = t.path().join("Seul");
        fs::create_dir_all(&lone).unwrap();
        fs::write(lone.join("eboot.bin"), b"").unwrap();
        assert_eq!(classify_dir(&lone), DirKind::Plain);
        assert!(!is_marker(&lone.join("eboot.bin")));
    }

    /// Jeu PS3 synthétique : `PS3_GAME/` (disque) si `disc`, sinon à la racine (PSN).
    pub(crate) fn ps3_game(dir: &Path, disc: bool, title: &str, id: &str, category: &str) -> PathBuf {
        let content = if disc { dir.join("PS3_GAME") } else { dir.to_path_buf() };
        fs::create_dir_all(content.join("USRDIR")).unwrap();
        fs::write(content.join("USRDIR/EBOOT.BIN"), b"SCE\0").unwrap();
        fs::write(content.join("PARAM.SFO"), sfo(&[("APP_VER", "01.00"), ("CATEGORY", category), ("TITLE", title), ("TITLE_ID", id)])).unwrap();
        content.join("USRDIR/EBOOT.BIN")
    }

    #[test]
    fn jeux_ps3_en_dossier() {
        let t = tempfile::tempdir().unwrap();
        // copie de disque : le jeu est le dossier qui contient PS3_GAME
        let root = t.path().join("Demon's Souls [BLUS30443]");
        let disc = ps3_game(&root, true, "Demon's\nSouls", "BLUS30443", "DG");
        fs::write(root.join("PS3_DISC.SFB"), b"x").unwrap();
        assert_eq!(classify_dir(&root), DirKind::Game(disc.clone()));
        assert!(is_marker(&disc));
        assert_eq!(game_dir(&disc).as_deref(), Some(root.as_path()));
        let info = identify(&disc).unwrap();
        assert_eq!((info.platform_id, info.title.as_str(), info.serial.as_deref(), info.described), ("ps3", "Demon's Souls", Some("BLUS30443"), true));
        // jeu PSN (dev_hdd0/game/NPUB30910)
        let psn = ps3_game(&t.path().join("NPUB30910"), false, "Jeu PSN", "NPUB30910", "HG");
        assert_eq!(classify_dir(psn.parent().unwrap().parent().unwrap()), DirKind::Game(psn.clone()));
        assert!(is_marker(&psn));
        assert_eq!(identify(&psn).unwrap().platform_id, "ps3");
        // mise à jour ou DLC installés (GD) : ni jeu ni parcourus
        let patch = ps3_game(&t.path().join("BLUS30443"), false, "Demon's Souls", "BLUS30443", "GD");
        assert_eq!(classify_dir(patch.parent().unwrap().parent().unwrap()), DirKind::Skip);
        assert!(!is_marker(&patch));
        // PARAM.SFO illisible : jeu gardé, nom et identifiant tirés du dossier
        let broken = t.path().join("Mon Jeu [BLES00001]");
        let m = ps3_game(&broken, true, "x", "BLES00001", "DG");
        fs::write(broken.join("PS3_GAME/PARAM.SFO"), b"pas un sfo").unwrap();
        assert_eq!(classify_dir(&broken), DirKind::Game(m.clone()));
        let info = identify(&m).unwrap();
        assert_eq!((info.title.as_str(), info.serial.as_deref(), info.described), ("Mon Jeu", Some("BLES00001"), false));
        // PARAM.SFO sans USRDIR/EBOOT.BIN (sauvegarde) : dossier ordinaire
        let save = t.path().join("SAVE");
        fs::create_dir_all(&save).unwrap();
        fs::write(save.join("PARAM.SFO"), sfo(&[("CATEGORY", "SD"), ("TITLE", "Sauvegarde")])).unwrap();
        assert_eq!(classify_dir(&save), DirKind::Plain);
        // fond d'écran du menu repris comme image de fond
        fs::write(root.join("PS3_GAME/PIC1.PNG"), b"png").unwrap();
        assert_eq!(local_images(&disc), vec![("hero", root.join("PS3_GAME/PIC1.PNG"))]);
    }

    #[test]
    fn param_json_invalide_garde_le_jeu() {
        let t = tempfile::tempdir().unwrap();
        let m = ps5_game(&t.path().join("Mon Jeu [PPSA01234]"), "{ cassé");
        assert_eq!(classify_dir(m.parent().unwrap()), DirKind::Game(m.clone()));
        let info = identify(&m).unwrap();
        assert_eq!((info.platform_id, info.title.as_str(), info.serial.as_deref(), info.described), ("ps5", "Mon Jeu", Some("PPSA01234"), false));
    }

    #[test]
    fn noms_accentues_sans_panique() {
        assert!(!valid_title_id("abc\u{e9}efgh"), "9 octets dont un caractère sur deux octets");
        assert!(!valid_title_id("PPS\u{c9}01234"));
        let p = Path::new("/jeux/Pok\u{e9}mon \u{c9}carlate [PPSA01234].zar");
        assert_eq!(identify(p).unwrap().serial.as_deref(), Some("PPSA01234"));
        assert_eq!(title_id_in("\u{e9}\u{e9}\u{e9}\u{e9}\u{e9}"), None);
        assert!(parse_kyty_like_keys());
    }

    /// Clés hostiles d'une liste distante : écartées, jamais de panique.
    fn parse_kyty_like_keys() -> bool {
        ["abc\u{e9}efgh", "PPSA0123\u{e9}", "\u{1F600}PSA0123"].iter().all(|k| !valid_title_id(k))
    }

    #[test]
    fn archive_zar() {
        let p = Path::new("/jeux/Astro Bot [PPSA01234].zar");
        assert!(is_marker(p));
        let info = identify(p).unwrap();
        assert_eq!((info.platform_id, info.title.as_str(), info.serial.as_deref()), ("ps5", "Astro Bot", Some("PPSA01234")));
        assert_eq!(game_dir(p), None);
    }

    #[test]
    fn dlc_rattaches_pour_kyty() {
        let t = tempfile::tempdir().unwrap();
        let game = ps5_game(&t.path().join("Test Game"), PARAM_PS5);
        assert_eq!(addcont_dir(&game), None);
        let dlc = t.path().join("Test Game DLC").join("Pack 1");
        fs::create_dir_all(dlc.join("sce_sys")).unwrap();
        fs::write(dlc.join("sce_sys/param.json"), r#"{"contentId":"IV0000-PPSA99901_00-EXTRAPACK0000000"}"#).unwrap();
        assert_eq!(addcont_dir(&game).as_deref(), Some(t.path()));
        // DLC d'un autre jeu : ignoré
        let t2 = tempfile::tempdir().unwrap();
        let game2 = ps5_game(&t2.path().join("Test Game"), PARAM_PS5);
        let other = t2.path().join("Autre");
        fs::create_dir_all(other.join("sce_sys")).unwrap();
        fs::write(other.join("sce_sys/param.json"), r#"{"contentId":"IV0000-PPSA11111_00-EXTRAPACK0000000"}"#).unwrap();
        assert_eq!(addcont_dir(&game2), None);
    }

    #[test]
    fn versions_et_images_locales() {
        assert_eq!(compare_versions("01.002.000", "01.010.000"), Ordering::Less);
        assert_eq!(compare_versions("1.05", "01.05"), Ordering::Equal);
        assert_eq!(compare_versions("02.00", "01.99"), Ordering::Greater);
        let t = tempfile::tempdir().unwrap();
        let m = ps5_game(&t.path().join("G"), PARAM_PS5);
        fs::write(t.path().join("G/sce_sys/icon0.png"), b"\x89PNG").unwrap();
        fs::write(t.path().join("G/sce_sys/pic0.png"), b"").unwrap();
        let imgs = local_images(&m);
        assert_eq!(imgs, vec![("icon", t.path().join("G/sce_sys/icon0.png"))], "fichier vide écarté");
        let x = xbox_game(&t.path().join("X"), "Scarlett");
        fs::write(t.path().join("X/StoreLogo.png"), b"\x89PNG").unwrap();
        assert_eq!(local_images(&x), vec![("icon", t.path().join("X/StoreLogo.png"))]);
    }

    #[test]
    fn formats_non_lisibles() {
        let t = tempfile::tempdir().unwrap();
        let write = |n: &str, b: &[u8]| {
            let p = t.path().join(n);
            fs::write(&p, b).unwrap();
            p
        };
        assert_eq!(unreadable(&write("a.ffpkg", b"x")), Some(("ps5", ".ffpkg".into())));
        assert_eq!(unreadable(&write("b.exfat", b"x")), Some(("ps5", ".exfat".into())));
        assert_eq!(unreadable(&write("c.msixvc", b"x")), Some(("xboxseries", ".msixvc".into())));
        assert_eq!(unreadable(&write("d.pkg", b"\x7FCNTxxxx")), Some(("ps5", ".pkg".into())));
        assert_eq!(unreadable(&write("e.pkg", b"\x7FPKGxxxx")), None, "paquet PS3");
        assert_eq!(unreadable(&write("CUSA00001.pkg", b"\x7FCNTxxxx")), None, "paquet PS4");
        assert_eq!(unreadable(&write("f.iso", b"x")), None);
    }
}
