//! Connecteur Epic Games Store, en lecture seule, pour les deux lanceurs Epic :
//! - l'ancien : manifestes `%ProgramData%\Epic\EpicGamesLauncher\Data\Manifests\*.item` ;
//! - le nouveau (EGLv2, en préversion fin 2026) : journal
//!   `%LOCALAPPDATA%\com.epicgames.eglv2\installations.jsonl` (Linux : `~/.local/share/…`).
//!   Une ligne JSON par changement, la dernière d'un `installationId` fait foi,
//!   `deleted: true` = désinstallé. Pas de titre dedans : il vient du cache de
//!   catalogue du lanceur quand on l'y trouve, sinon du nom de l'exécutable.
//!
//! Epic ne publie pas d'API pour lire la bibliothèque d'un joueur : les jeux
//! possédés jamais installés sur cet ordinateur ne sont donc pas importés. Un jeu
//! désinstallé après avoir été vu reste dans iBox, avec « Installer ».
//! Lancement et installation : liens `com.epicgames.launcher://apps/…` ouverts par
//! le lanceur Epic (il gère compte et protections).

use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq)]
pub struct EpicGame {
    pub app_name: String,
    pub title: String,
    pub install_dir: Option<String>,
    pub installed: bool,
    pub launch_uri: String,
}

static MANUAL_DIR: std::sync::Mutex<Option<PathBuf>> = std::sync::Mutex::new(None);

const EGLV2: &str = "com.epicgames.eglv2";
const JOURNAL: &str = "installations.jsonl";

/// Dossiers lus : manifestes de l'ancien lanceur, dossier du nouveau (le dossier choisi à
/// la main passe avant l'emplacement par défaut).
fn sources() -> (Option<PathBuf>, Option<PathBuf>) {
    let manual = MANUAL_DIR.lock().ok().and_then(|d| d.clone());
    let manifests = manual.as_deref().and_then(resolve_manifests).or_else(|| {
        let p = Path::new(&std::env::var("ProgramData").ok()?).join("Epic").join("EpicGamesLauncher").join("Data").join("Manifests");
        p.is_dir().then_some(p)
    });
    let eglv2 = manual.as_deref().and_then(resolve_eglv2).or_else(default_eglv2);
    (manifests, eglv2)
}

fn default_eglv2() -> Option<PathBuf> {
    let env = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    [env("LOCALAPPDATA"), env("XDG_DATA_HOME"), env("HOME").map(|h| h.join(".local").join("share"))]
        .into_iter()
        .flatten()
        .map(|base| base.join(EGLV2))
        .find(|d| d.join(JOURNAL).is_file())
}

/// Dossier Epic trouvé (pour l'affichage du connecteur).
pub fn detected_dir() -> Option<PathBuf> {
    let (manifests, eglv2) = sources();
    eglv2.or(manifests)
}

/// Dossier du nouveau lanceur à partir du dossier choisi : `com.epicgames.eglv2` lui-même
/// ou son parent (`%LOCALAPPDATA%`).
pub fn resolve_eglv2(chosen: &Path) -> Option<PathBuf> {
    if !chosen.is_absolute() {
        return None;
    }
    [chosen.to_path_buf(), chosen.join(EGLV2)].into_iter().find(|d| d.join(JOURNAL).is_file())
}

/// Jeux des deux lanceurs ; `None` si aucun n'est présent. Un jeu vu des deux côtés
/// (passage à EGLv2) garde l'identifiant de l'ancien manifeste et prend le reste du nouveau.
pub fn scan_all() -> Option<Vec<EpicGame>> {
    let (manifests, eglv2) = sources();
    if manifests.is_none() && eglv2.is_none() {
        return None;
    }
    let mut out = manifests.map(|d| scan(&d)).unwrap_or_default();
    for g in eglv2.map(|d| scan_eglv2(&d)).unwrap_or_default() {
        match out.iter_mut().find(|o| catalog_key(&o.launch_uri) == catalog_key(&g.launch_uri)) {
            Some(o) => *o = EpicGame { app_name: std::mem::take(&mut o.app_name), ..g },
            None => out.push(g),
        }
    }
    out.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    Some(out)
}

/// `espace%3Aobjet` d'un lien de lancement : le même jeu pour les deux lanceurs.
fn catalog_key(uri: &str) -> &str {
    uri.rsplit_once("%3A").map_or(uri, |(k, _)| k)
}

pub fn scan_eglv2(dir: &Path) -> Vec<EpicGame> {
    let Ok(bytes) = std::fs::read(dir.join(JOURNAL)) else { return Vec::new() };
    let catalog = std::fs::read(dir.join("cache").join("prod").join("catalog-cache.json"))
        .ok()
        .and_then(|b| serde_json::from_str::<serde_json::Value>(String::from_utf8_lossy(&b).trim_start_matches('\u{feff}')).ok());
    parse_journal(&String::from_utf8_lossy(&bytes), catalog.as_ref())
}

pub fn parse_journal(text: &str, catalog: Option<&serde_json::Value>) -> Vec<EpicGame> {
    let mut records: Vec<(String, serde_json::Value)> = Vec::new();
    for line in text.lines() {
        let Ok(j) = serde_json::from_str::<serde_json::Value>(line.trim().trim_start_matches('\u{feff}')) else { continue };
        // l'en-tête (version, writtenAt, entries) n'a pas d'installationId
        let Some(id) = j.get("installationId").and_then(|v| v.as_str()).map(str::to_string) else { continue };
        records.retain(|(k, _)| *k != id);
        if j.get("deleted").and_then(|v| v.as_bool()) != Some(true) {
            records.push((id, j));
        }
    }
    let mut out: Vec<EpicGame> = Vec::new();
    for (_, j) in records {
        let s = |k: &str| j.get(k).and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
        // contenus additionnels : rattachés à une autre installation
        if !s("parentInstallationId").is_empty() {
            continue;
        }
        let (ns, item, artifact) = (s("namespace"), s("itemId"), s("artifactId"));
        if !safe_id(ns) || !safe_id(item) || !safe_id(artifact) || out.iter().any(|o| o.app_name == artifact) {
            continue;
        }
        let dir = Some(s("dir")).filter(|d| !d.is_empty()).map(str::to_string);
        let exe = Path::new(s("launchExecutable").replace('\\', "/").as_str()).file_stem().and_then(|x| x.to_str()).map(str::to_string);
        let title = catalog
            .and_then(|c| catalog_title(c, item, 0))
            .or(exe.filter(|e| !e.is_empty()))
            .or_else(|| dir.as_deref().and_then(|d| Path::new(&d.replace('\\', "/")).file_name()?.to_str().map(str::to_string)))
            .unwrap_or_else(|| artifact.to_string());
        out.push(EpicGame {
            installed: j.get("complete").and_then(|v| v.as_bool()) == Some(true) && dir.is_some(),
            install_dir: dir,
            launch_uri: format!("com.epicgames.launcher://apps/{ns}%3A{item}%3A{artifact}?action=launch&silent=true"),
            app_name: artifact.to_string(),
            title,
        });
    }
    out
}

/// Titre d'un objet du catalogue, cherché sans présumer de la forme exacte du cache :
/// un objet dont `id`/`itemId`/`catalogItemId` vaut l'objet, ou rangé sous sa clé.
fn catalog_title(v: &serde_json::Value, item: &str, depth: u8) -> Option<String> {
    fn own_title(m: &serde_json::Map<String, serde_json::Value>) -> Option<String> {
        ["title", "displayName", "name"]
            .iter()
            .find_map(|k| m.get(*k).and_then(|x| x.as_str()).map(str::trim).filter(|t| !t.is_empty()).map(str::to_string))
    }
    if depth > 8 {
        return None;
    }
    match v {
        serde_json::Value::Object(m) => {
            let is_item = ["id", "itemId", "catalogItemId"].iter().any(|k| m.get(*k).and_then(|x| x.as_str()) == Some(item));
            is_item
                .then(|| own_title(m))
                .flatten()
                .or_else(|| m.get(item).and_then(|x| x.as_object()).and_then(own_title))
                .or_else(|| m.values().find_map(|x| catalog_title(x, item, depth + 1)))
        }
        serde_json::Value::Array(a) => a.iter().find_map(|x| catalog_title(x, item, depth + 1)),
        _ => None,
    }
}

/// Dossier de manifestes à partir du dossier choisi : `Manifests` lui-même, ou un parent
/// (`Epic`, `EpicGamesLauncher`, `Data`) qui le contient.
pub fn resolve_manifests(chosen: &Path) -> Option<PathBuf> {
    if !chosen.is_absolute() {
        return None;
    }
    [
        chosen.to_path_buf(),
        chosen.join("Manifests"),
        chosen.join("Data").join("Manifests"),
        chosen.join("EpicGamesLauncher").join("Data").join("Manifests"),
    ]
    .into_iter()
    .find(|p| p.file_name().is_some_and(|n| n.eq_ignore_ascii_case("Manifests")) && p.is_dir())
}

pub fn load_manual_dir(file: &Path) {
    if let Ok(path) = std::fs::read_to_string(file) {
        if let Ok(mut dir) = MANUAL_DIR.lock() {
            *dir = Some(PathBuf::from(path.trim()));
        }
    }
}

pub fn set_manual_dir(file: &Path, path: PathBuf) -> Result<(), String> {
    if resolve_manifests(&path).is_none() && resolve_eglv2(&path).is_none() {
        return Err("Choisissez le dossier Epic : celui qui contient Data\\Manifests (ancien lanceur, par défaut C:\\ProgramData\\Epic\\EpicGamesLauncher) ou com.epicgames.eglv2 (nouveau lanceur, dans %LOCALAPPDATA%).".into());
    }
    let text = path.to_str().ok_or("Ce chemin Epic est illisible.")?;
    let mut dir = MANUAL_DIR.lock().map_err(|e| e.to_string())?;
    let temporary = file.with_extension("tmp");
    std::fs::write(&temporary, text).map_err(|e| format!("Impossible d’enregistrer le dossier Epic : {e}"))?;
    std::fs::rename(&temporary, file).map_err(|e| format!("Impossible d’enregistrer le dossier Epic : {e}"))?;
    *dir = Some(path);
    Ok(())
}

pub fn scan(dir: &Path) -> Vec<EpicGame> {
    let mut out: Vec<EpicGame> = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else { return out };
    for e in entries.flatten() {
        let p = e.path();
        if !p.extension().and_then(|x| x.to_str()).is_some_and(|x| x.eq_ignore_ascii_case("item")) {
            continue;
        }
        let Ok(bytes) = std::fs::read(&p) else { continue };
        if let Some(g) = parse_item(&String::from_utf8_lossy(&bytes)) {
            if !out.iter().any(|o| o.app_name == g.app_name) {
                out.push(g);
            }
        }
    }
    out.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    out
}

/// Identifiants Epic : lettres, chiffres, tiret, point, souligné (rien d'autre dans un lien).
fn safe_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 128 && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

pub fn parse_item(text: &str) -> Option<EpicGame> {
    let j: serde_json::Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    let s = |k: &str| j.get(k).and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
    let b = |k: &str| j.get(k).and_then(|v| v.as_bool());
    let app = s("AppName");
    let (ns, item) = (s("CatalogNamespace"), s("CatalogItemId"));
    if !safe_id(app) || !safe_id(ns) || !safe_id(item) {
        return None;
    }
    // contenus additionnels : rattachés à un autre jeu
    let main = s("MainGameAppName");
    if !main.is_empty() && main != app {
        return None;
    }
    if b("bIsApplication") == Some(false) {
        return None;
    }
    if let Some(cats) = j.get("AppCategories").and_then(|c| c.as_array()) {
        if !cats.iter().any(|c| c.as_str() == Some("games")) {
            return None;
        }
    }
    let title = Some(s("DisplayName")).filter(|t| !t.is_empty()).unwrap_or(app).to_string();
    let dir = Some(s("InstallLocation")).filter(|d| !d.is_empty()).map(str::to_string);
    Some(EpicGame {
        installed: b("bIsIncompleteInstall") != Some(true) && dir.is_some(),
        install_dir: dir,
        launch_uri: format!("com.epicgames.launcher://apps/{ns}%3A{item}%3A{app}?action=launch&silent=true"),
        app_name: app.to_string(),
        title,
    })
}

/// Lien sûr (préfixe et caractères vérifiés) avant de le confier à Windows.
pub fn checked_uri(uri: &str) -> Option<&str> {
    let rest = uri.strip_prefix("com.epicgames.launcher://apps/")?;
    let ok = rest.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '%' | '?' | '=' | '&'));
    ok.then_some(uri)
}

/// Lien d'installation correspondant à un lien de lancement.
pub fn install_uri(launch_uri: &str) -> Option<String> {
    checked_uri(launch_uri)?;
    let base = launch_uri.split('?').next()?;
    Some(format!("{base}?action=install"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn dossier_epic_manuel() {
        let base = std::env::temp_dir().join(format!("ibox-epic-{}", std::process::id()));
        let manifests = base.join("EpicGamesLauncher").join("Data").join("Manifests");
        std::fs::create_dir_all(&manifests).unwrap();
        for chosen in [base.clone(), base.join("EpicGamesLauncher"), base.join("EpicGamesLauncher").join("Data"), manifests.clone()] {
            assert_eq!(super::resolve_manifests(&chosen).as_deref(), Some(manifests.as_path()));
        }
        assert!(super::resolve_manifests(&base.join("absent")).is_none());
        assert!(super::resolve_manifests(std::path::Path::new("relatif")).is_none());
        let _ = std::fs::remove_dir_all(&base);
    }

    use super::*;

    #[test]
    fn manifestes_epic() {
        let g = parse_item(
            r#"{"AppName":"Sugar","DisplayName":"Rocket League®","InstallLocation":"C:\\Program Files\\Epic Games\\rocketleague",
                "CatalogNamespace":"9773aa1aa54f4f7b80e44bef04986cea","CatalogItemId":"530145df28a24424923f5828cc9031a1",
                "MainGameAppName":"","bIsApplication":true,"bIsIncompleteInstall":false,"AppCategories":["public","games","applications"]}"#,
        )
        .unwrap();
        assert_eq!(g.title, "Rocket League®");
        assert!(g.installed);
        assert_eq!(
            g.launch_uri,
            "com.epicgames.launcher://apps/9773aa1aa54f4f7b80e44bef04986cea%3A530145df28a24424923f5828cc9031a1%3ASugar?action=launch&silent=true"
        );
        assert_eq!(
            install_uri(&g.launch_uri).unwrap(),
            "com.epicgames.launcher://apps/9773aa1aa54f4f7b80e44bef04986cea%3A530145df28a24424923f5828cc9031a1%3ASugar?action=install"
        );

        // contenu additionnel, logiciel, identifiant douteux : écartés
        assert!(parse_item(r#"{"AppName":"DLC1","MainGameAppName":"Sugar","CatalogNamespace":"a","CatalogItemId":"b","AppCategories":["games"]}"#).is_none());
        assert!(parse_item(r#"{"AppName":"Tool","CatalogNamespace":"a","CatalogItemId":"b","AppCategories":["software"]}"#).is_none());
        assert!(parse_item(r#"{"AppName":"x\" & calc","CatalogNamespace":"a","CatalogItemId":"b"}"#).is_none());
        // installation inachevée
        let partial = parse_item(r#"{"AppName":"P","CatalogNamespace":"a","CatalogItemId":"b","InstallLocation":"D:\\P","bIsIncompleteInstall":true}"#).unwrap();
        assert!(!partial.installed);
        assert!(checked_uri("com.epicgames.launcher://apps/a b").is_none());
    }

    #[test]
    fn journal_eglv2() {
        // forme relevée sur la préversion Windows 0.122.0 (projets lbk-launcher et heirloom)
        let journal = concat!(
            "\u{feff}{\"version\":1,\"writtenAt\":\"2026-11-25T01:11:49Z\",\"entries\":4}\n",
            r#"{"installationId":"A1","namespace":"efc30c20","itemId":"1cb5e018","artifactId":"8337d1f9","dir":"D:\\Epic Games\\SnakebirdCompletezp91Z","platform":"Windows","launchExecutable":"Snakebird Complete.exe","pendingVersion":"Win.1.5","complete":false}"#,
            "\n",
            r#"{"installationId":"A1","namespace":"efc30c20","itemId":"1cb5e018","artifactId":"8337d1f9","dir":"D:\\Epic Games\\SnakebirdCompletezp91Z","platform":"Windows","launchExecutable":"Snakebird Complete.exe","version":"Win.1.5","complete":true}"#,
            "\n",
            r#"{"installationId":"B2","namespace":"n2","itemId":"i2","artifactId":"a2","dir":"D:\\Jeu2","launchExecutable":"Binaries/Win64/Jeu2.exe","complete":true}"#,
            "\n",
            r#"{"installationId":"B2","deleted":true}"#,
            "\n",
            r#"{"installationId":"C3","parentInstallationId":"A1","namespace":"n3","itemId":"i3","artifactId":"a3","complete":true}"#,
            "\n",
            "ligne abîmée\n",
            r#"{"installationId":"D4","namespace":"n4","itemId":"i4","artifactId":"a4","dir":"D:\\Fortnite","launchExecutable":"FortniteLauncher.exe","complete":true}"#,
        );
        let catalog: serde_json::Value = serde_json::from_str(r#"{"cache":{"i4":{"title":"Fortnite"}},"list":[{"id":"zz","title":"Autre"}]}"#).unwrap();
        let games = parse_journal(journal, Some(&catalog));
        assert_eq!(games.len(), 2, "{games:?}");
        let snake = games.iter().find(|g| g.app_name == "8337d1f9").unwrap();
        assert_eq!(snake.title, "Snakebird Complete");
        assert!(snake.installed);
        assert_eq!(snake.install_dir.as_deref(), Some("D:\\Epic Games\\SnakebirdCompletezp91Z"));
        assert_eq!(snake.launch_uri, "com.epicgames.launcher://apps/efc30c20%3A1cb5e018%3A8337d1f9?action=launch&silent=true");
        assert!(checked_uri(&snake.launch_uri).is_some());
        assert_eq!(games.iter().find(|g| g.app_name == "a4").unwrap().title, "Fortnite");

        // titre sous forme de liste d'objets ; installation en cours : pas encore installée
        let catalog: serde_json::Value = serde_json::from_str(r#"[{"catalogItemId":"1cb5e018","displayName":"Snakebird Complete™"}]"#).unwrap();
        let partial = parse_journal(journal.lines().take(2).collect::<Vec<_>>().join("\n").as_str(), Some(&catalog));
        assert_eq!(partial[0].title, "Snakebird Complete™");
        assert!(!partial[0].installed);
    }

    #[test]
    fn dossier_eglv2_manuel() {
        let base = std::env::temp_dir().join(format!("ibox-eglv2-{}", std::process::id()));
        let dir = base.join("com.epicgames.eglv2");
        std::fs::create_dir_all(&dir).unwrap();
        assert!(resolve_eglv2(&dir).is_none());
        std::fs::write(dir.join("installations.jsonl"), "").unwrap();
        assert_eq!(resolve_eglv2(&base).as_deref(), Some(dir.as_path()));
        assert_eq!(resolve_eglv2(&dir).as_deref(), Some(dir.as_path()));
        let _ = std::fs::remove_dir_all(&base);
    }
}
