//! Projets « 2 écrans » de la communauté (docs/ANDROID.md §50, maquette
//! `docs/design/deux-ecrans-projets.html`).
//!
//! - Catalogue vérifié embarqué (`deux-ecrans.json`) : source, auteur et licence de chaque projet.
//! - Compagnons Eden Duo (Switch) : lus sur les versions GitHub du dépôt officiel
//!   (`igawa6/eden-duo-companions`). Chaque fichier `.dsmod.zip` porte l'identifiant de titre du jeu
//!   en tête de son nom ; la note de version donne la version du jeu demandée. Mis en cache 24 h.
//! - Android : le compagnon est téléchargé dans `Download/iBox/Compagnons/` (empreinte SHA-256 de
//!   GitHub vérifiée), puis Eden Duo s'ouvre ; il n'a pas d'intent d'installation (manifeste lu le
//!   10/12/2026), le joueur fait les 3 gestes (Add-ons › Installer › Dual screen mods).
//!
//! iBox ne fournit ni jeu, ni clé, ni firmware, ni mise à jour de jeu.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const CATALOG: &str = include_str!("deux-ecrans.json");
const CACHE_HOURS: i64 = 24;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CompanionSource {
    pub project: String,
    pub author: String,
    pub repo: String,
    pub license: String,
    /// Clé ES-DE de l'émulateur (`EDEN-DUO`).
    pub emulator: String,
    pub package: String,
    pub emulator_repo: String,
    pub emulator_license: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NativeEntry {
    pub platform: String,
    pub project: String,
    pub author: String,
    pub repo: String,
    pub license: String,
    /// Clé ES-DE de l'émulateur Android qui sait sortir le second écran.
    pub android: String,
    /// Profil de l'émulateur PC (second moniteur, `dual_screen.rs`).
    pub pc: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub version: u32,
    pub verified: String,
    pub rule: String,
    pub companions: CompanionSource,
    pub native: Vec<NativeEntry>,
}

pub fn catalog() -> Catalog {
    serde_json::from_str(CATALOG).expect("deux-ecrans.json valide (test catalogue_embarque)")
}

/// Un compagnon publié (dernière version d'une variante d'un jeu).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Companion {
    /// Identifiant de titre Switch (16 chiffres hexadécimaux, majuscules).
    pub title_id: String,
    /// Nom du paquet (`SuperMarioBrosWonder`) : deux variantes d'un même jeu ont deux noms.
    pub name: String,
    /// Nom lisible tiré de la note de version (« Super Mario Bros. Wonder »).
    pub title: String,
    pub version: String,
    /// Version du jeu demandée (« 1.2.1 », « 1.9.0 and 1.6.0 »).
    pub game_version: Option<String>,
    /// Version minimale d'Eden Duo.
    pub min_emulator: Option<String>,
    pub tag: String,
    pub file: String,
    pub url: String,
    pub sha256: Option<String>,
    pub size: u64,
    pub published: String,
}

fn hex_id(s: &str) -> bool {
    s.len() == 16 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// « 010015100B514000-SuperMarioBrosWonder-1.0.2.dsmod.zip » → (titre, nom, version).
pub fn parse_file(file: &str) -> Option<(String, String, String)> {
    let stem = file.strip_suffix(".dsmod.zip")?;
    let (id, rest) = stem.split_once('-')?;
    let (name, version) = rest.split_once('-')?;
    (hex_id(id) && !name.is_empty() && !version.is_empty()).then(|| (id.to_ascii_uppercase(), name.to_string(), version.to_string()))
}

/// Première ligne d'une note : « Super Mario Bros. Wonder (010015100B514000), game version 1.2.1. »
fn parse_body(body: &str) -> (Option<String>, Option<String>, Option<String>) {
    let first = body.lines().next().unwrap_or("").trim();
    let title = first.split_once(" (").map(|(t, _)| t.trim().to_string()).filter(|t| !t.is_empty());
    let after = |hay: &str, key: &str| -> Option<String> {
        let low = hay.to_ascii_lowercase();
        let i = low.find(key)? + key.len();
        let rest = hay[i..].trim_start();
        let end = rest.find(". ").or_else(|| rest.find(".\n")).or_else(|| rest.find('\n')).unwrap_or(rest.len());
        let v = rest[..end].trim().trim_end_matches('.').trim();
        (!v.is_empty() && v.len() < 60).then(|| v.to_string())
    };
    let game = after(first, "game versions").or_else(|| after(first, "game version")).or_else(|| after(first, "update"));
    let min = body.lines().find_map(|l| {
        let i = l.find("Requires Eden Duo ")? + "Requires Eden Duo ".len();
        l[i..].split_whitespace().next().map(|v| v.trim_end_matches('.').to_string())
    });
    (title, game, min)
}

/// Réponse de `GET /repos/…/releases` → dernière version de chaque variante, triée par titre.
pub fn parse_releases(releases: &Value) -> Vec<Companion> {
    let mut best: BTreeMap<(String, String), Companion> = BTreeMap::new();
    for r in releases.as_array().into_iter().flatten() {
        if r["draft"].as_bool() == Some(true) || r["prerelease"].as_bool() == Some(true) {
            continue;
        }
        let tag = r["tag_name"].as_str().unwrap_or_default().to_string();
        let published = r["published_at"].as_str().unwrap_or_default().to_string();
        let (title, game_version, min_emulator) = parse_body(r["body"].as_str().unwrap_or_default());
        for a in r["assets"].as_array().into_iter().flatten() {
            let file = a["name"].as_str().unwrap_or_default();
            let Some((title_id, name, version)) = parse_file(file) else { continue };
            let Some(url) = a["browser_download_url"].as_str().filter(|u| u.starts_with("https://github.com/")) else { continue };
            let sha256 = a["digest"].as_str().and_then(|d| d.strip_prefix("sha256:")).filter(|d| d.len() == 64).map(str::to_ascii_lowercase);
            let c = Companion {
                title: title.clone().unwrap_or_else(|| name.clone()),
                title_id,
                name,
                version,
                game_version: game_version.clone(),
                min_emulator: min_emulator.clone(),
                tag: tag.clone(),
                file: file.to_string(),
                url: url.to_string(),
                sha256,
                size: a["size"].as_u64().unwrap_or(0),
                published: published.clone(),
            };
            let key = (c.title_id.clone(), c.name.clone());
            if best.get(&key).is_none_or(|old| old.published < c.published) {
                best.insert(key, c);
            }
        }
    }
    let mut out: Vec<Companion> = best.into_values().collect();
    out.sort_by(|a, b| a.title.cmp(&b.title).then(a.name.cmp(&b.name)));
    out
}

// ---------------------------------------------------------------- cache et réseau

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Cache {
    fetched_at: i64,
    companions: Vec<Companion>,
}

/// Compagnons marqués installés dans Eden Duo par le joueur : titre → `nom-version`.
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Installed {
    #[serde(default)]
    games: BTreeMap<String, String>,
}

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("deux-ecrans");
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

fn read_json<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> T {
    std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn write_json<T: Serialize>(path: &Path, v: &T) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(v).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// Appel réseau dans un autre fil : reqwest peut rester bloqué sur Android (docs/ANDROID.md §18).
fn get(url: String, json: bool, timeout: u64) -> Result<Vec<u8>, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let r = reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(timeout))
            .user_agent(concat!("iBox/", env!("CARGO_PKG_VERSION")))
            .build()
            .and_then(|c| {
                let req = c.get(&url);
                let req = if json { req.header("Accept", "application/vnd.github+json") } else { req };
                req.send()
            })
            .and_then(|r| r.error_for_status())
            .and_then(|r| r.bytes());
        let _ = tx.send(r.map(|b| b.to_vec()));
    });
    match rx.recv_timeout(std::time::Duration::from_secs(timeout + 2)) {
        Ok(Ok(b)) => Ok(b),
        Ok(Err(e)) if e.status().is_some_and(|s| s.as_u16() == 403 || s.as_u16() == 429) => Err("GitHub limite les demandes : réessayez dans une heure.".into()),
        _ => Err("GitHub ne répond pas.".into()),
    }
}

fn fetch_companions(repo: &str) -> Result<Vec<Companion>, String> {
    let mut all = Vec::new();
    for page in 1..=5 {
        let body = get(format!("https://api.github.com/repos/{repo}/releases?per_page=100&page={page}"), true, 12)?;
        let v: Value = serde_json::from_slice(&body).map_err(|_| "Réponse de GitHub inattendue.".to_string())?;
        let n = v.as_array().map_or(0, Vec::len);
        all.extend(v.as_array().cloned().unwrap_or_default());
        if n < 100 {
            break;
        }
    }
    Ok(parse_releases(&Value::Array(all)))
}

/// Compagnons connus : cache de moins de 24 h, sinon GitHub ; GitHub injoignable : l'ancien cache.
fn companions(app: &AppHandle, force: bool) -> Result<(Vec<Companion>, bool), String> {
    let path = dir(app)?.join("compagnons.json");
    let cache: Cache = read_json(&path);
    if !force && !cache.companions.is_empty() && now() - cache.fetched_at < CACHE_HOURS * 3600 {
        return Ok((cache.companions, false));
    }
    match fetch_companions(&catalog().companions.repo) {
        Ok(list) => {
            let _ = write_json(&path, &Cache { fetched_at: now(), companions: list.clone() });
            Ok((list, false))
        }
        Err(_) if !cache.companions.is_empty() => Ok((cache.companions, true)),
        Err(e) => Err(e),
    }
}

// ---------------------------------------------------------------- commandes

/// Ce qu'iBox sait des projets 2 écrans : catalogue vérifié et compagnons publiés.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub catalog: Catalog,
    pub companions: Vec<Companion>,
    /// Liste venue du cache faute de réseau.
    pub offline: bool,
    /// Compagnons marqués installés : titre → `nom-version`.
    pub installed: BTreeMap<String, String>,
    /// Fichiers déjà téléchargés (Android) : noms de fichier.
    pub downloaded: Vec<String>,
}

fn download_dir() -> Option<PathBuf> {
    cfg!(target_os = "android").then(|| PathBuf::from("/storage/emulated/0/Download/iBox/Compagnons"))
}

#[tauri::command]
pub async fn dual_projects(app: AppHandle, refresh: Option<bool>) -> Result<Overview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (companions, offline) = companions(&app, refresh.unwrap_or(false)).unwrap_or((Vec::new(), true));
        let installed: Installed = read_json(&dir(&app)?.join("installes.json"));
        let downloaded = download_dir()
            .and_then(|d| std::fs::read_dir(d).ok())
            .map(|it| it.filter_map(|e| e.ok()?.file_name().into_string().ok()).filter(|n| n.ends_with(".dsmod.zip")).collect())
            .unwrap_or_default();
        Ok(Overview { catalog: catalog(), companions, offline, installed: installed.games, downloaded })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Vérifie l'empreinte annoncée par GitHub.
pub fn check_sha(bytes: &[u8], expected: Option<&str>) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    let Some(expected) = expected else { return Ok(()) };
    let got: String = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
    if got == expected.to_ascii_lowercase() {
        Ok(())
    } else {
        Err("Fichier abîmé pendant le téléchargement (empreinte différente).".into())
    }
}

/// Télécharge le compagnon (fichier d'une version du dépôt officiel) dans `Download/iBox/Compagnons`.
#[tauri::command]
pub async fn dual_companion_download(app: AppHandle, file: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let target_dir = download_dir().ok_or("Les compagnons Eden Duo ne servent que sur Android.")?;
        let (list, _) = companions(&app, false)?;
        let c = list.into_iter().find(|c| c.file == file).ok_or("Compagnon inconnu.")?;
        let bytes = get(c.url.clone(), false, 60)?;
        check_sha(&bytes, c.sha256.as_deref())?;
        std::fs::create_dir_all(&target_dir).map_err(|e| format!("Dossier Download/iBox inaccessible : {e}"))?;
        let path = target_dir.join(&c.file);
        std::fs::write(&path, &bytes).map_err(|e| format!("Écriture impossible : {e}"))?;
        Ok(path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Le joueur dit avoir installé (ou retiré) le compagnon dans Eden Duo.
#[tauri::command]
pub fn dual_companion_mark(app: AppHandle, title_id: String, value: Option<String>) -> Result<(), String> {
    let path = dir(&app)?.join("installes.json");
    let mut st: Installed = read_json(&path);
    let id = title_id.to_ascii_uppercase();
    if !hex_id(&id) {
        return Err("Identifiant de titre invalide.".into());
    }
    match value {
        Some(v) => st.games.insert(id, v),
        None => st.games.remove(&id),
    };
    write_json(&path, &st)
}

/// Ouvre Eden Duo (écran d'accueil) pour l'installation du compagnon.
#[tauri::command]
pub async fn dual_emulator_open(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_ibox_android::apps::IboxAppsExt;
    let pkg = catalog().companions.package;
    tauri::async_runtime::spawn_blocking(move || {
        if !app.ibox_apps().is_installed(&pkg).unwrap_or(false) {
            return Err("Eden Duo n'est pas installé.".to_string());
        }
        app.ibox_apps().launch(&pkg).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Moniteurs du PC : `(nombre, coin du premier écran qui n'est pas le principal)`.
fn monitors(app: &AppHandle) -> (usize, Option<(i32, i32)>) {
    let Some(w) = app.get_webview_window("main") else { return (1, None) };
    let all = w.available_monitors().unwrap_or_default();
    let primary = w.primary_monitor().ok().flatten().map(|p| (p.position().x, p.position().y));
    let second = all.iter().map(|m| (m.position().x, m.position().y)).find(|p| Some(*p) != primary);
    (all.len().max(1), second)
}

/// Coin haut gauche du second moniteur, s'il y en a un.
pub fn second_monitor(app: &AppHandle) -> Option<(i32, i32)> {
    monitors(app).1
}

/// Nombre d'écrans branchés au PC (1 sur Android : son second écran passe par `second_screen`).
#[tauri::command]
pub fn dual_monitor_count(app: AppHandle) -> usize {
    if cfg!(target_os = "android") {
        return 1;
    }
    monitors(&app).0
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn catalogue_embarque() {
        let c = catalog();
        assert_eq!(c.companions.emulator, "EDEN-DUO");
        assert_eq!(c.companions.package, "dev.igawa6.edenduo");
        for n in &c.native {
            assert!(!n.license.is_empty() && !n.author.is_empty() && n.repo.contains('/'), "{}", n.project);
        }
        let platforms: Vec<_> = c.native.iter().map(|n| n.platform.as_str()).collect();
        assert_eq!(platforms, ["ds", "3ds", "wiiu"]);
    }

    #[test]
    fn nom_de_fichier() {
        assert_eq!(
            parse_file("010015100B514000-SuperMarioBrosWonder-1.0.2.dsmod.zip"),
            Some(("010015100B514000".into(), "SuperMarioBrosWonder".into(), "1.0.2".into()))
        );
        assert_eq!(
            parse_file("0100F2C0115B6000-TearsOfTheKingdomPurahPad-1.0.0-sickops.2.dsmod.zip").map(|t| t.2),
            Some("1.0.0-sickops.2".into())
        );
        assert_eq!(parse_file("notes.txt"), None);
        assert_eq!(parse_file("XYZ-A-1.dsmod.zip"), None);
    }

    #[test]
    fn note_de_version() {
        let (t, g, m) = parse_body("Super Mario Bros. Wonder (010015100B514000), game version 1.2.1.\n\nInstall: … Requires Eden Duo 1.0.2 or newer.");
        assert_eq!(t.as_deref(), Some("Super Mario Bros. Wonder"));
        assert_eq!(g.as_deref(), Some("1.2.1"));
        assert_eq!(m.as_deref(), Some("1.0.2"));
        let (_, g, m) = parse_body("The Legend of Zelda: Breath of the Wild (01007EF00011E000), game versions 1.9.0 and 1.6.0.");
        assert_eq!(g.as_deref(), Some("1.9.0 and 1.6.0"));
        assert_eq!(m, None);
    }

    fn release(tag: &str, date: &str, file: &str) -> Value {
        json!({ "tag_name": tag, "published_at": date, "draft": false, "prerelease": false,
                "body": "Jeu (0100000000010000), game version 1.4.1.",
                "assets": [{ "name": file, "size": 10, "digest": "sha256:AB".to_string() + &"0".repeat(62),
                             "browser_download_url": format!("https://github.com/igawa6/eden-duo-companions/releases/download/{tag}/{file}") }] })
    }

    #[test]
    fn derniere_version_par_variante() {
        let v = json!([
            release("smo-1.0.0", "2026-11-01T00:00:00Z", "0100000000010000-SuperMarioOdyssey-1.0.0.dsmod.zip"),
            release("smo-1.0.1", "2026-12-01T00:00:00Z", "0100000000010000-SuperMarioOdyssey-1.0.1.dsmod.zip"),
            release("smo-x", "2026-10-01T00:00:00Z", "0100000000010000-SuperMarioOdysseyAlt-2.0.0.dsmod.zip"),
            { "tag_name": "brouillon", "draft": true, "assets": [] },
            { "tag_name": "lien", "published_at": "2026-12-02T00:00:00Z", "assets": [{ "name": "0100000000010000-X-1.dsmod.zip", "browser_download_url": "https://ailleurs.example/x" }] },
        ]);
        let list = parse_releases(&v);
        assert_eq!(list.len(), 2);
        let main = list.iter().find(|c| c.name == "SuperMarioOdyssey").unwrap();
        assert_eq!(main.version, "1.0.1");
        assert_eq!(main.game_version.as_deref(), Some("1.4.1"));
        assert_eq!(main.sha256.as_deref().map(str::len), Some(64));
        assert!(main.sha256.as_deref().unwrap().starts_with("ab"));
    }

    #[test]
    fn empreinte() {
        let sha = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
        assert!(check_sha(b"hello", Some(sha)).is_ok());
        assert!(check_sha(b"hello", Some(&sha.to_ascii_uppercase())).is_ok());
        assert!(check_sha(b"hellO", Some(sha)).is_err());
        assert!(check_sha(b"x", None).is_ok());
    }
}
