//! Catalogue des plugins : `GET /plugins` sur le serveur iNetbox. Il ne contient que des liens
//! et des empreintes ; la confiance vient de la signature de chaque paquet (`trust.rs`).
//!
//! Pour les essais, `IBOX_PLUGINS_CATALOG` peut désigner un fichier JSON local : les paquets
//! qu'il cite peuvent alors être des chemins locaux. Ils restent soumis à la même signature.
//! Une adresse `http://` n'est acceptée que dans un build de développement.
//!
//! `revoked` liste les versions retirées par leur éditeur (paquet compromis, défaut grave) :
//! elles ne s'installent plus, et une copie déjà installée est désactivée.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::install::MAX_PACKAGE;
use super::manifest;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Author {
    pub name: String,
    /// Identifiant du profil iNetbox du créateur (avatar, profil public).
    #[serde(default)]
    pub inetbox: Option<String>,
    /// Compte iNetbox du créateur (le serveur en déduit `inetbox`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    pub author: Author,
    pub url: String,
    pub sha256: String,
    pub signature: String,
    #[serde(default = "default_publisher")]
    pub publisher: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub notes: String,
    /// Permissions annoncées (affichées avant l'installation ; le manifeste signé fait foi).
    #[serde(default)]
    pub permissions: Vec<String>,
    /// Icône en `data:image/png;base64,…` (64 Ko au plus), facultative : la fenêtre principale
    /// n'affiche aucune image d'une origine inconnue.
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub ibox: Option<String>,
    #[serde(default)]
    pub platforms: Vec<String>,
    /// Nom, description et notes dans d'autres langues (base en anglais, voir `manifest::Texts`).
    #[serde(default, deserialize_with = "manifest::lenient_locales", skip_serializing_if = "manifest::Locales::is_empty")]
    pub i18n: manifest::Locales,
}

fn default_publisher() -> String {
    "atzski".into()
}

/// Version retirée : `version` absente, toutes les versions du plugin.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Revoked {
    pub id: String,
    #[serde(default)]
    pub version: Option<String>,
}

/// Cette version du plugin est-elle retirée ?
pub fn is_revoked(list: &[Revoked], id: &str, version: &str) -> bool {
    list.iter().any(|r| r.id == id && r.version.as_deref().is_none_or(|v| v == version))
}

#[derive(Debug, Default, Deserialize)]
struct Catalog {
    #[serde(default)]
    plugins: Vec<Entry>,
    /// Lu à part : une liste mal formée ne vide pas le catalogue.
    #[serde(default)]
    revoked: serde_json::Value,
}

/// Catalogue lu : entrées installables et versions retirées.
#[derive(Debug, Default, Clone)]
pub struct Listing {
    pub entries: Vec<Entry>,
    pub revoked: Vec<Revoked>,
}

/// Source du catalogue : un fichier local d'essai, ou le serveur iNetbox.
enum Origin {
    Local(PathBuf),
    Remote(String),
}

fn origin() -> Origin {
    origin_of(std::env::var("IBOX_PLUGINS_CATALOG").ok(), cfg!(debug_assertions))
}

/// `dev` : build de développement, seul à accepter un catalogue d'essai en `http://`.
fn origin_of(var: Option<String>, dev: bool) -> Origin {
    match var.filter(|s| !s.trim().is_empty()) {
        Some(s) if s.starts_with("http://") && !dev => default_origin(),
        Some(s) if !s.starts_with("https://") && !s.starts_with("http://") => Origin::Local(PathBuf::from(s)),
        Some(s) => Origin::Remote(s),
        None => default_origin(),
    }
}

fn default_origin() -> Origin {
    Origin::Remote(format!("{}/v1/plugins", crate::inetbox::service_url().trim_end_matches('/')))
}

fn client(timeout: u64) -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(timeout))
        .connect_timeout(Duration::from_secs(20))
        .user_agent(concat!("iBox/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())
}

fn read_limited(r: impl Read, limit: usize) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    r.take(limit as u64 + 1).read_to_end(&mut buf).map_err(|_| "Téléchargement interrompu.".to_string())?;
    if buf.len() > limit {
        return Err("Réponse trop volumineuse.".into());
    }
    Ok(buf)
}

/// Garde les entrées bien formées ; les autres sont ignorées (une seule erreur ne vide pas le catalogue).
pub fn parse(bytes: &[u8]) -> Result<Listing, String> {
    let c: Catalog = serde_json::from_slice(bytes).map_err(|_| "Catalogue des plugins illisible.".to_string())?;
    let revoked: Vec<Revoked> = match c.revoked {
        serde_json::Value::Array(a) => a.into_iter().filter_map(|r| serde_json::from_value::<Revoked>(r).ok()).filter(|r| manifest::valid_id(&r.id)).collect(),
        _ => Vec::new(),
    };
    let entries = c
        .plugins
        .into_iter()
        .map(|mut e| {
            // traductions hors limites : l'entrée reste, dans sa langue de base
            if !manifest::locales_ok(&e.i18n) {
                e.i18n.clear();
            }
            e
        })
        .filter(|e| {
            manifest::valid_id(&e.id)
                && manifest::parse_version(&e.version).is_some()
                && e.sha256.len() == 64
                && e.sha256.bytes().all(|c| c.is_ascii_hexdigit())
                && !e.name.trim().is_empty()
                && e.icon.as_deref().is_none_or(valid_icon)
                && !is_revoked(&revoked, &e.id, &e.version)
        })
        .collect();
    Ok(Listing { entries, revoked })
}

pub fn valid_icon(i: &str) -> bool {
    i.len() <= 90_000 && ["data:image/png;base64,", "data:image/webp;base64,"].iter().any(|p| i.starts_with(p))
}

pub fn fetch() -> Result<Listing, String> {
    match origin() {
        Origin::Local(path) => parse(&std::fs::read(&path).map_err(|_| format!("Catalogue local introuvable : {}", path.display()))?),
        Origin::Remote(url) => {
            let parsed = reqwest::Url::parse(&url).map_err(|_| "Catalogue des plugins injoignable.".to_string())?;
            let resp = crate::client_proof::attach(client(30)?.get(parsed.clone()), "GET", &parsed).send().map_err(|_| "Catalogue des plugins injoignable.".to_string())?;
            if !resp.status().is_success() {
                return Err(format!("Catalogue des plugins indisponible ({}).", resp.status().as_u16()));
            }
            parse(&read_limited(resp, 1024 * 1024)?)
        }
    }
}

/// Télécharge le paquet d'une entrée. https seulement, sauf chemin local cité par un catalogue local.
pub fn download(entry: &Entry) -> Result<Vec<u8>, String> {
    match origin() {
        Origin::Local(catalog) if !entry.url.starts_with("https://") => {
            let p = Path::new(&entry.url);
            let path = if p.is_absolute() { p.to_path_buf() } else { catalog.parent().unwrap_or(Path::new(".")).join(p) };
            let f = std::fs::File::open(&path).map_err(|_| format!("Paquet introuvable : {}", path.display()))?;
            read_limited(f, MAX_PACKAGE)
        }
        _ => {
            if !entry.url.starts_with("https://") {
                return Err("Le paquet doit être servi en https.".into());
            }
            let resp = client(300)?.get(&entry.url).send().map_err(|_| "Téléchargement du plugin impossible.".to_string())?;
            if !resp.status().is_success() {
                return Err(format!("Téléchargement du plugin impossible ({}).", resp.status().as_u16()));
            }
            read_limited(resp, MAX_PACKAGE)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn malformed_entries_are_skipped() {
        let ok = serde_json::json!({ "id": "demo", "name": "Démo", "version": "1.0.0", "author": { "name": "atzski", "inetbox": "u1" },
            "url": "https://example.com/demo.iboxplugin", "sha256": "a".repeat(64), "signature": "x" });
        let mut bad_id = ok.clone();
        bad_id["id"] = "../x".into();
        let mut bad_sha = ok.clone();
        bad_sha["sha256"] = "zz".into();
        let mut bad_icon = ok.clone();
        bad_icon["icon"] = "http://x/i.png".into();
        let list = parse(serde_json::json!({ "plugins": [ok, bad_id, bad_sha, bad_icon] }).to_string().as_bytes()).unwrap().entries;
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].publisher, "atzski");
        assert!(parse(b"nope").is_err());
    }

    #[test]
    fn translations_never_break_the_catalog() {
        let mut ok = serde_json::json!({ "id": "demo", "name": "Demo", "version": "1.0.0", "author": { "name": "atzski" },
            "url": "https://example.com/demo.iboxplugin", "sha256": "a".repeat(64), "signature": "x", "description": "A demo.",
            "i18n": { "fr": { "description": "Une démo.", "notes": "Première version." } } });
        let mut long = ok.clone();
        long["id"] = "long".into();
        long["i18n"]["fr"]["description"] = "x".repeat(601).into();
        let mut odd = ok.clone();
        odd["id"] = "odd".into();
        odd["i18n"] = serde_json::json!(["fr"]);
        let list = parse(serde_json::json!({ "plugins": [ok.clone(), long, odd] }).to_string().as_bytes()).unwrap().entries;
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].i18n["fr"].notes.as_deref(), Some("Première version."));
        assert!(list[1].i18n.is_empty() && list[2].i18n.is_empty());
        // une ancienne iBox lit la même entrée (champ inconnu ignoré, base en anglais)
        ok.as_object_mut().unwrap().remove("i18n");
        assert_eq!(parse(serde_json::json!({ "plugins": [ok] }).to_string().as_bytes()).unwrap().entries[0].description, "A demo.");
    }

    #[test]
    fn revoked_versions_are_read_with_the_catalog() {
        let entry = |v: &str| serde_json::json!({ "id": "demo", "name": "Demo", "version": v, "author": { "name": "atzski" },
            "url": "https://example.com/demo.iboxplugin", "sha256": "a".repeat(64), "signature": "x" });
        let l = parse(serde_json::json!({ "plugins": [entry("1.0.3")], "revoked": [{ "id": "demo", "version": "1.0.3" }, { "id": "old" }, { "id": "../x" }, 4] }).to_string().as_bytes()).unwrap();
        // la version retirée ne s'installe plus ; les éléments mal formés sont ignorés
        assert!(l.entries.is_empty());
        assert_eq!(l.revoked.len(), 2);
        assert!(is_revoked(&l.revoked, "demo", "1.0.3") && !is_revoked(&l.revoked, "demo", "1.0.4"));
        assert!(is_revoked(&l.revoked, "old", "9.9.9"));
        // liste absente ou d'un autre type : catalogue intact
        let l = parse(serde_json::json!({ "plugins": [entry("1.0.4")], "revoked": "nope" }).to_string().as_bytes()).unwrap();
        assert_eq!((l.entries.len(), l.revoked.len()), (1, 0));
    }

    #[test]
    fn an_http_test_catalog_is_for_development_builds_only() {
        let local = |o: Origin| matches!(o, Origin::Local(_));
        let remote = |o: Origin| match o {
            Origin::Remote(u) => u,
            Origin::Local(_) => String::new(),
        };
        assert_eq!(remote(origin_of(Some("http://127.0.0.1:8080/plugins.json".into()), true)), "http://127.0.0.1:8080/plugins.json");
        assert!(remote(origin_of(Some("http://evil.example/plugins.json".into()), false)).ends_with("/v1/plugins"));
        assert!(!remote(origin_of(Some("http://evil.example/plugins.json".into()), false)).starts_with("http://evil"));
        assert_eq!(remote(origin_of(Some("https://example.com/p.json".into()), false)), "https://example.com/p.json");
        assert!(local(origin_of(Some("C:/essais/plugins.json".into()), false)));
        assert!(remote(origin_of(Some("  ".into()), false)).ends_with("/v1/plugins"));
    }
}
