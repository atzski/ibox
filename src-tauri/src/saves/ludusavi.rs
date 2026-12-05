//! Jeux PC : emplacements de sauvegarde d'après le manifeste ouvert de Ludusavi
//! (https://github.com/mtkennerly/ludusavi-manifest, licence MIT, tiré de PCGamingWiki).
//!
//! Le fichier (~18 Mo de YAML, ~2,5 Mo compressé) est téléchargé à la première demande dans le
//! dossier des données d'iBox, puis revérifié au plus une fois par semaine (`ETag`). Rien n'est
//! envoyé sur la bibliothèque du joueur. Il est lu ligne à ligne, sans le charger en mémoire :
//! seule l'entrée du jeu demandé est gardée (le format, écrit par `serde_yaml`, est régulier).

use super::GameInfo;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

const URL: &str = "https://raw.githubusercontent.com/mtkennerly/ludusavi-manifest/master/data/manifest.yaml";
const REFRESH: Duration = Duration::from_secs(7 * 24 * 3600);

/// Une règle de fichier du manifeste.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct FileRule {
    pub path: String,
    pub tags: Vec<String>,
    /// Conditions (`os`, `store`) ; vide = toujours.
    pub when: Vec<(Option<String>, Option<String>)>,
}

/// Entrée d'un jeu.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Entry {
    pub name: String,
    pub files: Vec<FileRule>,
    pub steam_id: Option<u32>,
    pub install_dirs: Vec<String>,
    pub alias: Option<String>,
}

/// Titre réduit à ses lettres et chiffres, en minuscules (« Hollow Knight™ » = « hollowknight »).
pub fn normalize(title: &str) -> String {
    title.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

fn unquote(s: &str) -> String {
    let s = s.trim();
    if s.len() >= 2 && ((s.starts_with('"') && s.ends_with('"')) || (s.starts_with('\'') && s.ends_with('\''))) {
        let inner = &s[1..s.len() - 1];
        if s.starts_with('"') {
            return inner.replace("\\\"", "\"").replace("\\\\", "\\");
        }
        return inner.replace("''", "'");
    }
    s.to_string()
}

/// Clé d'une ligne `clé:` ou `clé: valeur` (la clé peut être entre guillemets).
fn key_value(line: &str) -> Option<(String, String)> {
    let t = line.trim_start();
    if t.starts_with('"') || t.starts_with('\'') {
        let q = t.as_bytes()[0] as char;
        let mut i = 1;
        let b = t.as_bytes();
        while i < b.len() {
            if b[i] as char == '\\' && q == '"' {
                i += 2;
                continue;
            }
            if b[i] as char == q {
                if q == '\'' && b.get(i + 1) == Some(&b'\'') {
                    i += 2;
                    continue;
                }
                break;
            }
            i += 1;
        }
        let key = unquote(&t[..(i + 1).min(t.len())]);
        let rest = t.get(i + 1..)?.strip_prefix(':')?;
        return Some((key, rest.trim().to_string()));
    }
    let (k, v) = t.split_once(':')?;
    Some((k.trim().to_string(), v.trim().to_string()))
}

fn indent(line: &str) -> usize {
    line.len() - line.trim_start_matches(' ').len()
}

/// Cherche l'entrée d'un jeu : par identifiant Steam d'abord, sinon par titre normalisé.
pub fn lookup(text: &str, steam_id: Option<u32>, title: &str) -> Option<Entry> {
    let wanted = normalize(title);
    let mut by_title: Option<Entry> = None;
    let mut by_steam: Option<Entry> = None;
    for e in Entries::new(text) {
        if steam_id.is_some() && e.steam_id == steam_id {
            by_steam = Some(e);
            break;
        }
        if by_title.is_none() && !wanted.is_empty() && normalize(&e.name) == wanted {
            by_title = Some(e);
        }
    }
    let found = by_steam.or(by_title)?;
    // un alias renvoie à l'entrée principale
    if let Some(alias) = found.alias.clone() {
        return Entries::new(text).find(|e| e.name == alias).or(Some(found));
    }
    Some(found)
}

/// Lecture ligne à ligne des entrées du manifeste.
struct Entries<'a> {
    lines: std::iter::Peekable<std::str::Lines<'a>>,
}

impl<'a> Entries<'a> {
    fn new(text: &'a str) -> Self {
        Self { lines: text.lines().peekable() }
    }
}

impl Iterator for Entries<'_> {
    type Item = Entry;
    fn next(&mut self) -> Option<Entry> {
        // début d'une entrée : clé en colonne 0
        let name = loop {
            let line = self.lines.next()?;
            if line.is_empty() || line.starts_with('#') || line.starts_with(' ') || line.starts_with("---") {
                continue;
            }
            if let Some((k, _)) = key_value(line) {
                break k;
            }
        };
        let mut e = Entry { name, ..Default::default() };
        let mut section = String::new();
        let mut sub = String::new();
        while let Some(line) = self.lines.peek() {
            if !line.is_empty() && !line.starts_with(' ') {
                break;
            }
            let line = self.lines.next().unwrap_or_default();
            if line.trim().is_empty() {
                continue;
            }
            match indent(line) {
                2 => {
                    let Some((k, v)) = key_value(line) else { continue };
                    if k == "alias" && !v.is_empty() {
                        e.alias = Some(unquote(&v));
                    }
                    section = k;
                }
                4 => match section.as_str() {
                    "files" => {
                        if let Some((k, _)) = key_value(line) {
                            e.files.push(FileRule { path: k, ..Default::default() });
                        }
                    }
                    "steam" => {
                        if let Some(("id", v)) = key_value(line).as_ref().map(|(k, v)| (k.as_str(), v.as_str())) {
                            e.steam_id = v.parse().ok();
                        }
                    }
                    "installDir" => {
                        if let Some((k, _)) = key_value(line) {
                            e.install_dirs.push(k);
                        }
                    }
                    _ => {}
                },
                6 if section == "files" => {
                    if let Some((k, _)) = key_value(line) {
                        sub = k;
                    }
                }
                n @ (8 | 10) if section == "files" => {
                    let Some(rule) = e.files.last_mut() else { continue };
                    let t = line.trim_start();
                    let (item, new) = match t.strip_prefix("- ") {
                        Some(rest) => (rest, true),
                        None => (t, false),
                    };
                    if sub == "tags" && n == 8 {
                        rule.tags.push(unquote(item));
                    } else if sub == "when" {
                        if new || rule.when.is_empty() {
                            rule.when.push((None, None));
                        }
                        if let (Some((k, v)), Some(last)) = (key_value(item), rule.when.last_mut()) {
                            match k.as_str() {
                                "os" => last.0 = Some(unquote(&v)),
                                "store" => last.1 = Some(unquote(&v)),
                                _ => {}
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        Some(e)
    }
}

/// Système courant, au sens du manifeste.
fn current_os() -> &'static str {
    if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "mac"
    } else {
        "linux"
    }
}

/// Dossiers à substituer aux balises du manifeste.
#[derive(Debug, Clone, Default)]
pub struct Places {
    pub base: Option<PathBuf>,
    pub root: Option<PathBuf>,
    pub home: Option<PathBuf>,
    /// Préfixe Wine/Proton : les chemins Windows d'un jeu lancé par Proton (Steam Deck).
    pub windows_home: Option<PathBuf>,
    pub xdg_data: Option<PathBuf>,
    pub xdg_config: Option<PathBuf>,
    pub user_name: Option<String>,
}

impl Places {
    pub fn of(g: &GameInfo) -> Self {
        let home = crate::paths::home();
        let mut p = Places {
            base: g.install_dir.clone(),
            root: if g.steam_id.is_some() { crate::pc::steam::root() } else { None },
            user_name: std::env::var("USERNAME").or_else(|_| std::env::var("USER")).ok(),
            ..Default::default()
        };
        if cfg!(windows) {
            p.windows_home = home.clone();
        } else if let (Some(id), Some(dir)) = (g.steam_id, g.install_dir.as_ref()) {
            // steamapps/common/<jeu> → steamapps/compatdata/<id>/pfx/drive_c/users/steamuser
            if let Some(steamapps) = dir.parent().and_then(Path::parent) {
                let prefix = steamapps.join("compatdata").join(id.to_string()).join("pfx").join("drive_c").join("users").join("steamuser");
                p.windows_home = prefix.is_dir().then_some(prefix);
            }
        }
        p.xdg_data = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(|| home.as_ref().map(|h| h.join(".local").join("share")));
        p.xdg_config = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).or_else(|| home.as_ref().map(|h| h.join(".config")));
        p.home = home;
        p
    }
}

/// Chemin (avec jokers) d'une règle sur ce système, ou `None` si une balise est inconnue ici.
pub fn expand(rule: &str, places: &Places, game_dir: Option<&str>) -> Option<String> {
    let win = places.windows_home.as_ref();
    let s = |p: &PathBuf| p.to_string_lossy().replace('\\', "/");
    let mut out = String::new();
    let mut rest = rule;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let end = rest[start..].find('>')? + start;
        let tag = &rest[start + 1..end];
        let value = match tag {
            "base" => s(places.base.as_ref()?),
            "root" => s(places.root.as_ref()?),
            "game" => game_dir?.to_string(),
            "home" => s(if cfg!(windows) { places.home.as_ref()? } else { win.or(places.home.as_ref())? }),
            "storeUserId" => "*".into(),
            "osUserName" => places.user_name.clone()?,
            "winAppData" => format!("{}/AppData/Roaming", s(win?)),
            "winLocalAppData" => format!("{}/AppData/Local", s(win?)),
            "winLocalAppDataLow" | "winAppDataLocalLow" => format!("{}/AppData/LocalLow", s(win?)),
            "winDocuments" => format!("{}/Documents", s(win?)),
            "winPublic" => std::env::var("PUBLIC").ok().filter(|_| cfg!(windows)).unwrap_or_else(|| "C:/Users/Public".into()).replace('\\', "/"),
            "winProgramData" => std::env::var("ProgramData").ok().filter(|_| cfg!(windows))?.replace('\\', "/"),
            "winDir" => std::env::var("WINDIR").ok().filter(|_| cfg!(windows))?.replace('\\', "/"),
            "xdgData" => s(places.xdg_data.as_ref()?),
            "xdgConfig" => s(places.xdg_config.as_ref()?),
            _ => return None,
        };
        out.push_str(&value);
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    Some(out)
}

/// La règle vaut-elle sur ce système ? (un jeu lancé par Proton suit les règles Windows)
fn applies(rule: &FileRule, proton: bool) -> bool {
    let saves = rule.tags.is_empty() || rule.tags.iter().any(|t| t == "save");
    let os = current_os();
    saves && (rule.when.is_empty() || rule.when.iter().any(|(o, _)| o.as_deref().is_none_or(|o| o == os || (proton && o == "windows"))))
}

/// `*` et `?` dans un nom.
fn wild_match(pattern: &str, name: &str) -> bool {
    let (p, n): (Vec<char>, Vec<char>) = (pattern.to_lowercase().chars().collect(), name.to_lowercase().chars().collect());
    let (mut pi, mut ni, mut star, mut mark) = (0, 0, None, 0);
    while ni < n.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == n[ni]) {
            pi += 1;
            ni += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ni;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ni = mark;
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|c| *c == '*')
}

/// Chemins réels d'un motif (`*`, `?`, `**`), limité à 200 résultats.
pub fn glob(pattern: &str) -> Vec<PathBuf> {
    let parts: Vec<&str> = pattern.split('/').collect();
    let first = parts.first().copied().unwrap_or("");
    let mut current: Vec<PathBuf> = vec![if first.is_empty() { PathBuf::from("/") } else if first.ends_with(':') { PathBuf::from(format!("{first}/")) } else { PathBuf::from(first) }];
    for part in parts.iter().skip(1).filter(|p| !p.is_empty()) {
        let mut next = Vec::new();
        for dir in &current {
            if *part == "**" {
                next.extend(walkdir::WalkDir::new(dir).max_depth(8).into_iter().flatten().filter(|e| e.file_type().is_dir()).map(|e| e.into_path()));
            } else if part.contains(['*', '?']) {
                if let Ok(entries) = std::fs::read_dir(dir) {
                    next.extend(entries.flatten().filter(|e| wild_match(part, &e.file_name().to_string_lossy())).map(|e| e.path()));
                }
            } else {
                let p = dir.join(part);
                if p.exists() {
                    next.push(p);
                }
            }
            if next.len() > 200 {
                break;
            }
        }
        current = next;
        if current.is_empty() {
            break;
        }
    }
    current.retain(|p| p.exists() && p.components().count() > 3);
    current
}

/// Sauvegardes d'un jeu PC selon son entrée du manifeste.
pub fn saves_of(entry: &Entry, places: &Places) -> Vec<PathBuf> {
    let proton = !cfg!(windows) && places.windows_home.is_some();
    let game_dir = places.base.as_ref().and_then(|b| b.file_name()).map(|n| n.to_string_lossy().to_string()).or_else(|| entry.install_dirs.first().cloned());
    let mut out: Vec<PathBuf> = Vec::new();
    for rule in entry.files.iter().filter(|r| applies(r, proton)) {
        let Some(pattern) = expand(&rule.path, places, game_dir.as_deref()) else { continue };
        for p in glob(&pattern) {
            if !out.iter().any(|o| p.starts_with(o)) {
                out.retain(|o| !o.starts_with(&p));
                out.push(p);
            }
        }
    }
    out
}

// ——— Fichier du manifeste ———

fn dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("saves").join("ludusavi"))
}

/// Manifeste à jour (téléchargé ou revérifié si besoin). Hors ligne : la dernière copie.
pub fn manifest(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let d = dir(app)?;
    let file = d.join("manifest.yaml");
    let fresh = file.metadata().and_then(|m| m.modified()).ok().and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|age| age < REFRESH);
    if fresh {
        return Ok(file);
    }
    match download(&d, &file) {
        Ok(()) => Ok(file),
        Err(_) if file.is_file() => Ok(file),
        Err(e) => Err(e),
    }
}

fn download(d: &Path, file: &Path) -> Result<(), String> {
    std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
    let etag_file = d.join("manifest.etag");
    let client = reqwest::blocking::Client::builder().user_agent("iBox").timeout(Duration::from_secs(120)).build().map_err(|e| e.to_string())?;
    let mut req = client.get(URL);
    if file.is_file() {
        if let Ok(tag) = std::fs::read_to_string(&etag_file) {
            req = req.header("If-None-Match", tag.trim());
        }
    }
    let res = req.send().map_err(|e| format!("manifeste des sauvegardes PC indisponible : {e}"))?;
    if res.status() == reqwest::StatusCode::NOT_MODIFIED {
        // on remet la date à jour pour ne pas redemander avant une semaine
        let f = std::fs::OpenOptions::new().append(true).open(file).map_err(|e| e.to_string())?;
        let _ = f.set_modified(SystemTime::now());
        return Ok(());
    }
    if !res.status().is_success() {
        return Err(format!("manifeste des sauvegardes PC indisponible ({})", res.status()));
    }
    let tag = res.headers().get("etag").and_then(|v| v.to_str().ok()).map(str::to_string);
    let body = res.bytes().map_err(|e| e.to_string())?;
    if body.len() < 1_000_000 || !body.starts_with(b"---") && !body.starts_with(b"\"") && !body.starts_with(b"#") {
        return Err("manifeste des sauvegardes PC inattendu".into());
    }
    let tmp = file.with_extension("yaml.part");
    std::fs::write(&tmp, &body).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, file).map_err(|e| e.to_string())?;
    if let Some(tag) = tag {
        let _ = std::fs::write(etag_file, tag);
    }
    *CACHE.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = BTreeMap::new();
    Ok(())
}

/// Entrées déjà cherchées (par jeu) depuis le dernier téléchargement.
static CACHE: Mutex<BTreeMap<i64, Option<Entry>>> = Mutex::new(BTreeMap::new());

/// Sauvegardes d'un jeu PC d'après le manifeste (téléchargé au besoin).
pub fn find(app: &tauri::AppHandle, g: &GameInfo) -> Result<Vec<PathBuf>, String> {
    let cached = CACHE.lock().unwrap_or_else(std::sync::PoisonError::into_inner).get(&g.id).cloned();
    let entry = match cached {
        Some(e) => e,
        None => {
            let file = manifest(app)?;
            let text = std::fs::read_to_string(&file).map_err(|e| e.to_string())?;
            let e = lookup(&text, g.steam_id, &g.title);
            CACHE.lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(g.id, e.clone());
            e
        }
    };
    Ok(entry.map(|e| saves_of(&e, &Places::of(g))).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"---
"! Autre jeu":
  files:
    "<base>/save.dat": {}
Hollow Knight:
  cloud:
    steam: true
  files:
    "<base>/hollow_knight_Data/Config.ini":
      tags:
        - config
      when:
        - os: windows
    "<home>/AppData/LocalLow/Team Cherry/Hollow Knight/*.dat":
      tags:
        - save
      when:
        - os: windows
    "<xdgConfig>/unity3d/Team Cherry/Hollow Knight/*.dat":
      tags:
        - save
      when:
        - os: linux
    "<winAppData>/HK/store.sav":
      when:
        - os: windows
          store: steam
  installDir:
    Hollow Knight: {}
  steam:
    id: 367520
HK alias:
  alias: Hollow Knight
"#;

    #[test]
    fn lecture_d_une_entree() {
        let e = lookup(SAMPLE, Some(367520), "rien").unwrap();
        assert_eq!(e.name, "Hollow Knight");
        assert_eq!(e.files.len(), 4);
        assert_eq!(e.files[1].tags, ["save"]);
        assert_eq!(e.files[1].when, [(Some("windows".to_string()), None)]);
        assert_eq!(e.files[3].when, [(Some("windows".to_string()), Some("steam".to_string()))]);
        assert_eq!(e.install_dirs, ["Hollow Knight"]);
        // par titre, et un alias renvoie à l'entrée principale
        assert_eq!(lookup(SAMPLE, None, "Hollow Knight™").unwrap().steam_id, Some(367520));
        assert_eq!(lookup(SAMPLE, None, "HK alias").unwrap().name, "Hollow Knight");
        assert_eq!(lookup(SAMPLE, None, "! Autre jeu").unwrap().files[0].path, "<base>/save.dat");
    }

    #[test]
    fn balises_et_jokers() {
        let home = tempfile::tempdir().unwrap();
        let dir = home.path().join("AppData").join("LocalLow").join("Team Cherry").join("Hollow Knight");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("user1.dat"), b"x").unwrap();
        std::fs::write(dir.join("notes.txt"), b"x").unwrap();
        let places = Places { home: Some(home.path().to_path_buf()), windows_home: Some(home.path().to_path_buf()), ..Default::default() };
        let e = lookup(SAMPLE, Some(367520), "").unwrap();
        let found = saves_of(&e, &places);
        if cfg!(windows) {
            assert_eq!(found, [dir.join("user1.dat")]);
        }
        assert_eq!(expand("<base>/x", &places, None), None, "dossier d'installation inconnu");
        assert!(wild_match("*.dat", "User1.DAT"));
        assert!(!wild_match("*.dat", "user1.dat.bak"));
    }

    #[test]
    fn manifeste_reel_si_present() {
        // essai sur le vrai fichier quand on l'a sous la main (IBOX_LUDUSAVI=chemin)
        let Some(p) = std::env::var_os("IBOX_LUDUSAVI") else { return };
        let text = std::fs::read_to_string(p).unwrap();
        let e = lookup(&text, Some(367520), "").unwrap();
        assert_eq!(e.name, "Hollow Knight");
        assert!(e.files.iter().any(|f| f.tags.contains(&"save".to_string())));
    }
}
