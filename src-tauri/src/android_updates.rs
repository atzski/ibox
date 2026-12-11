//! Mises à jour des émulateurs Android, à la manière d'Obtainium : la version installée
//! (`versionName`, lue par le plugin) est comparée à la dernière version publiée sur la page
//! GitHub de l'émulateur (`releases/latest`). iBox propose la mise à jour (fichier APK ou page
//! des versions) ; Android demande toujours la confirmation du joueur pour installer.
//!
//! Seuls les émulateurs qui publient leurs APK sur GitHub sont suivis (`android_catalog::INFOS`,
//! champ `github`). Ceux du Play Store se mettent à jour par le Play Store. Une application
//! installée depuis le Play Store ne peut pas être remplacée par l'APK de GitHub quand les deux
//! ne sont pas signés par la même clé : Android refuse, le joueur garde sa version.

use crate::launcher::android_catalog as catalog;
use crate::launcher::android_table as table;
use serde::Serialize;
use serde_json::Value;

/// Dernière version publiée.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Release {
    pub tag: String,
    /// Page de la version.
    pub page: String,
    /// Fichier APK à télécharger, s'il y en a un.
    pub apk: Option<String>,
}

/// Réponse de `GET /repos/{dépôt}/releases/latest`. L'APK « vanilla » (sans services Google)
/// passe avant celle du Play Store quand il y a les deux (Azahar).
pub fn parse_release(body: &Value) -> Option<Release> {
    let tag = body.get("tag_name")?.as_str()?.trim().to_string();
    let page = body.get("html_url")?.as_str()?.to_string();
    if tag.is_empty() || !page.starts_with("https://github.com/") {
        return None;
    }
    let apks: Vec<&str> = body
        .get("assets")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|x| x.get("browser_download_url").and_then(Value::as_str)).filter(|u| u.starts_with("https://github.com/") && u.to_ascii_lowercase().ends_with(".apk")).collect())
        .unwrap_or_default();
    let store = |u: &&str| {
        let l = u.to_ascii_lowercase();
        l.contains("googleplay") || l.contains("playstore")
    };
    let apk = apks.iter().find(|u| !store(u)).or_else(|| apks.first()).map(|u| u.to_string());
    Some(Release { tag, page, apk })
}

/// Nombres d'une version : « v1.4.1 » → [1, 4, 1] ; « 2127.1-vanilla » → [2127, 1].
pub fn numbers(version: &str) -> Vec<u64> {
    let start = version.find(|c: char| c.is_ascii_digit()).unwrap_or(version.len());
    version[start..]
        .split(|c: char| !c.is_ascii_digit() && c != '.')
        .next()
        .unwrap_or_default()
        .split('.')
        .filter_map(|n| n.parse().ok())
        .collect()
}

/// La version publiée est-elle plus récente ? `None` : versions incomparables (nightly,
/// numéro de compilation…), iBox montre les deux sans conclure.
pub fn newer(installed: &str, latest: &str) -> Option<bool> {
    let (a, b) = (numbers(installed), numbers(latest));
    if a.is_empty() || b.is_empty() {
        return None;
    }
    let n = a.len().max(b.len());
    let pad = |v: &[u64]| (0..n).map(|i| v.get(i).copied().unwrap_or(0)).collect::<Vec<_>>();
    Some(pad(&b) > pad(&a))
}

/// Un émulateur installé suivi sur GitHub.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Update {
    /// Clé ES-DE.
    pub emulator: String,
    pub name: String,
    pub package: String,
    pub installed: Option<String>,
    pub latest: Option<String>,
    /// `Some(true)` : mise à jour proposée.
    pub newer: Option<bool>,
    pub page: String,
    pub apk: Option<String>,
    /// Vérification impossible (réseau, limite de GitHub).
    pub error: Option<String>,
}

/// Émulateurs installés suivis sur GitHub : (clé, nom, paquet, dépôt), d'après les activités
/// trouvées par le plugin.
pub fn tracked(components: &[String]) -> Vec<(String, String, String, &'static str)> {
    let t = table::table();
    let mut out: Vec<(String, String, String, &'static str)> = Vec::new();
    for (key, activities) in &t.emulators {
        let Some(repo) = catalog::info_of(key).and_then(|i| i.github) else { continue };
        let Some(found) = activities.iter().find(|a| components.contains(a)) else { continue };
        let package = found.split('/').next().unwrap_or_default().to_string();
        if out.iter().any(|(_, _, p, _)| *p == package) {
            continue;
        }
        // nom affiché : libellé d'une commande autonome de cet émulateur (« Eden Duo »)
        let prefix = format!("%EMULATOR_{key}%");
        let label = t.platforms.values().flatten().find(|c| c.command.starts_with(&prefix)).map(|c| c.label.clone()).unwrap_or_else(|| key.clone());
        out.push((key.clone(), table::display_name(key, &label), package, repo));
    }
    out
}

fn fetch(repo: &'static str) -> Result<Release, String> {
    // reqwest peut rester bloqué bien au-delà de son délai sur Android (résolution du nom) :
    // la réponse est attendue dans un autre fil (docs/ANDROID.md §18)
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let r = reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(10))
            .user_agent(concat!("iBox/", env!("CARGO_PKG_VERSION")))
            .build()
            .and_then(|c| c.get(format!("https://api.github.com/repos/{repo}/releases/latest")).header("Accept", "application/vnd.github+json").send())
            .and_then(|r| r.error_for_status())
            .and_then(|r| r.json::<Value>());
        let _ = tx.send(r);
    });
    match rx.recv_timeout(std::time::Duration::from_secs(12)) {
        Ok(Ok(body)) => parse_release(&body).ok_or_else(|| "Réponse de GitHub inattendue.".into()),
        Ok(Err(e)) if e.status().is_some_and(|s| s.as_u16() == 403 || s.as_u16() == 429) => Err("GitHub limite les vérifications : réessayez dans une heure.".into()),
        Ok(Err(_)) => Err("GitHub ne répond pas.".into()),
        Err(_) => Err("GitHub ne répond pas.".into()),
    }
}

/// Émulateurs installés suivis sur GitHub, avec leur dernière version publiée.
#[tauri::command]
pub async fn android_emulator_updates(app: tauri::AppHandle) -> Result<Vec<Update>, String> {
    use tauri_plugin_ibox_android::IboxAndroidExt;
    tauri::async_runtime::spawn_blocking(move || {
        let found = app.ibox_android().installed(&table::all_components()).map_err(|e| e.to_string())?;
        let handles: Vec<_> = tracked(&found.components)
            .into_iter()
            .map(|(emulator, name, package, repo)| {
                let installed = found.versions.get(&package).cloned();
                std::thread::spawn(move || {
                    let page = format!("https://github.com/{repo}/releases");
                    match fetch(repo) {
                        Ok(r) => Update { newer: installed.as_deref().and_then(|i| newer(i, &r.tag)), latest: Some(r.tag), page: r.page, apk: r.apk, error: None, emulator, name, package, installed },
                        Err(e) => Update { newer: None, latest: None, page, apk: None, error: Some(e), emulator, name, package, installed },
                    }
                })
            })
            .collect();
        Ok(handles.into_iter().filter_map(|h| h.join().ok()).collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn versions_comparees() {
        assert_eq!(numbers("v1.4.1"), vec![1, 4, 1]);
        assert_eq!(numbers("2127.1-vanilla"), vec![2127, 1]);
        assert_eq!(numbers("Release 0.5"), vec![0, 5]);
        assert_eq!(newer("1.4.0", "v1.4.1"), Some(true));
        assert_eq!(newer("2127.1", "2127.1"), Some(false));
        assert_eq!(newer("2.0", "2.0.0"), Some(false));
        assert_eq!(newer("2128", "2127.1"), Some(false));
        assert_eq!(newer("nightly", "v1.0"), None);
    }

    #[test]
    fn derniere_version_et_apk() {
        let body = json!({
            "tag_name": "2127.1",
            "html_url": "https://github.com/azahar-emu/azahar/releases/tag/2127.1",
            "assets": [
                { "browser_download_url": "https://github.com/azahar-emu/azahar/releases/download/2127.1/azahar-android-googleplay-2127.1.apk" },
                { "browser_download_url": "https://github.com/azahar-emu/azahar/releases/download/2127.1/azahar-android-vanilla-2127.1.apk" },
                { "browser_download_url": "https://github.com/azahar-emu/azahar/releases/download/2127.1/azahar-windows.zip" }
            ]
        });
        let r = parse_release(&body).unwrap();
        assert_eq!(r.tag, "2127.1");
        assert!(r.apk.unwrap().ends_with("vanilla-2127.1.apk"));
        // sans APK : la page seulement ; adresse hors de GitHub refusée
        assert_eq!(parse_release(&json!({ "tag_name": "0.5", "html_url": "https://github.com/a/b/releases/tag/0.5", "assets": [] })).unwrap().apk, None);
        assert!(parse_release(&json!({ "tag_name": "1", "html_url": "https://ailleurs.example/x" })).is_none());
    }

    #[test]
    fn emulateurs_suivis() {
        let t = table::table();
        let azahar = t.emulators["AZAHAR"][0].clone();
        let duo = t.emulators["EDEN-DUO"][0].clone();
        let retroarch = t.emulators["RETROARCH"][0].clone();
        let list = tracked(&[azahar, duo, retroarch]);
        let keys: Vec<&str> = list.iter().map(|(k, _, _, _)| k.as_str()).collect();
        // RetroArch n'a pas de versions APK sur GitHub : pas suivi
        assert!(keys.contains(&"AZAHAR") && keys.contains(&"EDEN-DUO") && !keys.contains(&"RETROARCH"));
        assert!(list.iter().any(|(_, _, p, r)| p == "dev.igawa6.edenduo" && *r == "igawa6/eden-duo"));
    }
}
