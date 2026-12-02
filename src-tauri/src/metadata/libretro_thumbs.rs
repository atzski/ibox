//! libretro-thumbnails : jaquettes, écrans-titres, captures et logos.
//! `https://thumbnails.libretro.com/<Système>/Named_<Type>/<Nom>.png`
//!
//! L'index de chaque dossier (page publique « Index of ») est mis en cache
//! dans la base pour choisir le bon nom sans multiplier les requêtes.
//!
//! Miroir : le serveur est généré depuis les dépôts GitHub `libretro-thumbnails/<Système>`.
//! Quand il ne liste plus rien (constaté le 02/12/2026 : index vide, toutes les images en
//! 404), l'index est lu sur GitHub et les images viennent de `raw.githubusercontent.com`.
//! Un index déjà connu n'est jamais remplacé par une réponse vide.

use super::http::{decode_percent, encode_segment, Http};
use super::matching::name_key;
use super::{libretro_system, MediaKind, MetaError, Result};
use crate::library::now_iso;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;

const HOST: &str = "https://thumbnails.libretro.com";
/// Dépôts d'origine (un par console, espaces remplacés par « _ »), branche `master`.
const MIRROR_RAW: &str = "https://raw.githubusercontent.com/libretro-thumbnails";
const MIRROR_API: &str = "https://api.github.com/repos/libretro-thumbnails";
/// Durée de validité d'un index avant rafraîchissement.
const MAX_AGE_DAYS: i64 = 14;

pub const KINDS: [MediaKind; 4] = [MediaKind::Front, MediaKind::Title, MediaKind::Screenshot, MediaKind::Logo];

fn folder(kind: MediaKind) -> Option<&'static str> {
    Some(match kind {
        MediaKind::Front => "Named_Boxarts",
        MediaKind::Title => "Named_Titles",
        MediaKind::Screenshot => "Named_Snaps",
        MediaKind::Logo => "Named_Logos",
        _ => return None,
    })
}

pub fn url(platform: &str, kind: MediaKind, name: &str) -> Option<String> {
    Some(format!(
        "{HOST}/{}/{}/{}.png",
        encode_segment(libretro_system(platform)?),
        folder(kind)?,
        encode_segment(name)
    ))
}

/// Nom du dépôt GitHub d'une console (« Nintendo - GameCube » → « Nintendo_-_GameCube »).
fn repo(system: &str) -> String {
    system.replace(' ', "_")
}

/// Adresse de la même image sur le miroir GitHub.
pub fn mirror_url(platform: &str, kind: MediaKind, name: &str) -> Option<String> {
    Some(format!("{MIRROR_RAW}/{}/master/{}/{}.png", repo(libretro_system(platform)?), folder(kind)?, encode_segment(name)))
}

/// Une adresse du miroir (seul chemin de `raw.githubusercontent.com` d'où iBox télécharge des images).
pub fn is_mirror_url(url: &str) -> bool {
    url.strip_prefix(MIRROR_RAW).is_some_and(|rest| rest.starts_with('/'))
}

/// Adresse d'une image selon l'origine de l'index en cache : le serveur libretro, ou le
/// miroir GitHub quand c'est lui qui a fourni la liste des noms.
pub fn url_in(conn: &Connection, platform: &str, kind: MediaKind, name: &str) -> Result<Option<String>> {
    let mirrored: Option<i64> = conn.query_row("SELECT 1 FROM ref_sources WHERE id = ?1", [mirror_id(platform, kind)], |r| r.get(0)).optional()?;
    Ok(if mirrored.is_some() { mirror_url(platform, kind, name) } else { url(platform, kind, name) })
}

/// Noms (sans « .png ») extraits d'une page d'index.
pub fn parse_index(html: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = html;
    while let Some(i) = rest.find("href=\"") {
        rest = &rest[i + 6..];
        let Some(end) = rest.find('"') else { break };
        let href = &rest[..end];
        if let Some(stem) = href.strip_suffix(".png") {
            if !stem.contains('/') && !stem.starts_with('?') {
                out.push(decode_percent(stem));
            }
        }
        rest = &rest[end..];
    }
    out.sort();
    out.dedup();
    out
}

#[derive(Deserialize)]
struct Tree {
    #[serde(default)]
    tree: Vec<Entry>,
}

#[derive(Deserialize)]
struct Entry {
    path: String,
    #[serde(default)]
    mode: String,
    #[serde(rename = "type", default)]
    kind: String,
    #[serde(default)]
    sha: String,
}

/// Dossiers de la racine d'un dépôt : nom → identifiant Git.
fn tree_folders(root: Tree) -> Vec<(String, String)> {
    root.tree.into_iter().filter(|e| e.kind == "tree").map(|e| (e.path, e.sha)).collect()
}

/// Racines déjà lues (dix minutes) : les quatre dossiers d'une console se suivent, et
/// l'API GitHub n'accorde que 60 requêtes par heure sans compte.
static ROOTS: std::sync::Mutex<Vec<(String, std::time::Instant, Vec<(String, String)>)>> = std::sync::Mutex::new(Vec::new());

/// Noms (sans « .png ») des images d'un dossier GitHub. Les liens symboliques (mode 120000,
/// alias d'un autre nom) sont écartés : `raw.githubusercontent.com` renvoie leur cible en
/// texte, pas l'image.
fn tree_names(folder: Tree) -> Vec<String> {
    let mut out: Vec<String> = folder
        .tree
        .into_iter()
        .filter(|e| e.kind == "blob" && e.mode != "120000")
        .filter_map(|e| e.path.strip_suffix(".png").map(str::to_string))
        .collect();
    out.sort();
    out.dedup();
    out
}

/// Index d'un dossier lu sur GitHub (deux requêtes : la racine du dépôt, puis le dossier).
/// `Ok(vide)` : le dépôt ou le dossier n'existe pas.
fn mirror_names(http: &Http, system: &str, dir: &str) -> Result<Vec<String>> {
    let api = format!("{MIRROR_API}/{}/git/trees", repo(system));
    let cached = {
        let mut roots = ROOTS.lock().unwrap_or_else(|e| e.into_inner());
        roots.retain(|(_, at, _)| at.elapsed() < std::time::Duration::from_secs(600));
        roots.iter().find(|(s, ..)| s == system).map(|(_, _, folders)| folders.clone())
    };
    let folders = match cached {
        Some(f) => f,
        None => {
            let folders = match http.json::<Tree>(&format!("{api}/master"), None, "l'index libretro (GitHub)") {
                Ok(t) => tree_folders(t),
                Err(MetaError::Http { status: 404, .. }) => Vec::new(),
                Err(e) => return Err(e),
            };
            ROOTS.lock().unwrap_or_else(|e| e.into_inner()).push((system.to_string(), std::time::Instant::now(), folders.clone()));
            folders
        }
    };
    let Some((_, sha)) = folders.iter().find(|(name, _)| name == dir) else { return Ok(Vec::new()) };
    Ok(tree_names(http.json(&format!("{api}/{sha}"), None, "l'index libretro (GitHub)")?))
}

fn source_id(platform: &str, kind: MediaKind) -> String {
    format!("libretro-thumbs:{platform}:{}", kind.as_str())
}

/// Marque (dans `ref_sources`) d'un index venu du miroir GitHub.
fn mirror_id(platform: &str, kind: MediaKind) -> String {
    format!("libretro-mirror:{platform}:{}", kind.as_str())
}

/// Télécharge l'index si absent ou trop ancien. Renvoie le nombre de noms connus.
pub fn ensure_index(http: &Http, conn: &Connection, platform: &str, kind: MediaKind, force: bool) -> Result<usize> {
    let (Some(system), Some(dir)) = (libretro_system(platform), folder(kind)) else { return Ok(0) };
    let id = source_id(platform, kind);
    let fresh: Option<i64> = conn
        .query_row(
            "SELECT items FROM ref_sources WHERE id = ?1 AND julianday('now') - julianday(fetched_at) < ?2",
            params![id, MAX_AGE_DAYS],
            |r| r.get(0),
        )
        .optional()?;
    if let (Some(n), false) = (fresh, force) {
        return Ok(n as usize);
    }

    let page = format!("{HOST}/{}/{dir}/", encode_segment(system));
    let mut names = match http.text(&page, 40 * 1024 * 1024, "l'index libretro") {
        Ok(html) => parse_index(&html),
        Err(MetaError::Http { status: 404, .. }) => Vec::new(), // ex. pas de logos pour cette console
        Err(e) => return Err(e),
    };
    // rien sur le serveur : dossier vraiment absent, ou serveur vidé ; le miroir tranche
    let mut mirrored = false;
    if names.is_empty() {
        match mirror_names(http, system, dir) {
            Ok(list) => {
                mirrored = !list.is_empty();
                names = list;
            }
            Err(e) => {
                // ni l'un ni l'autre ne répond : l'index connu reste, on réessaiera
                let known: i64 = conn.query_row("SELECT count(*) FROM ref_libretro_thumbs WHERE platform_id = ?1 AND kind = ?2", params![platform, kind.as_str()], |r| r.get(0))?;
                return if known > 0 { Ok(known as usize) } else { Err(e) };
            }
        }
    }
    store_index(conn, platform, kind, &names, mirrored)?;
    Ok(names.len())
}

/// Enregistre l'index d'un dossier et son origine (serveur libretro ou miroir).
fn store_index(conn: &Connection, platform: &str, kind: MediaKind, names: &[String], mirrored: bool) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM ref_libretro_thumbs WHERE platform_id = ?1 AND kind = ?2", params![platform, kind.as_str()])?;
    {
        let mut stmt = tx.prepare("INSERT OR IGNORE INTO ref_libretro_thumbs (platform_id, kind, name, name_key) VALUES (?1, ?2, ?3, ?4)")?;
        for n in names {
            stmt.execute(params![platform, kind.as_str(), n, name_key(n)])?;
        }
    }
    let upsert = "INSERT INTO ref_sources (id, fetched_at, items) VALUES (?1, ?2, ?3)
         ON CONFLICT (id) DO UPDATE SET fetched_at = excluded.fetched_at, items = excluded.items";
    tx.execute(upsert, params![source_id(platform, kind), now_iso(), names.len() as i64])?;
    if mirrored {
        tx.execute(upsert, params![mirror_id(platform, kind), now_iso(), names.len() as i64])?;
    } else {
        tx.execute("DELETE FROM ref_sources WHERE id = ?1", [mirror_id(platform, kind)])?;
    }
    tx.commit()?;
    Ok(())
}

pub fn names(conn: &Connection, platform: &str, kind: MediaKind) -> Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT name FROM ref_libretro_thumbs WHERE platform_id = ?1 AND kind = ?2")?;
    let rows = stmt.query_map(params![platform, kind.as_str()], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lecture_d_un_index_apache() {
        let html = r#"<tr><td><a href="?C=N;O=D">Name</a></td></tr>
            <a href="/Nintendo%20-%20GameCube/">Parent</a>
            <a href="Legend%20of%20Zelda%2C%20The%20-%20The%20Wind%20Waker%20%28USA%29.png">Legend…</a>
            <a href="Pok%C3%A9mon%20Colosseum%20%28Europe%29.png">Pok…</a>
            <a href="Pok%C3%A9mon%20Colosseum%20%28Europe%29.png">doublon</a>"#;
        assert_eq!(
            parse_index(html),
            vec!["Legend of Zelda, The - The Wind Waker (USA)".to_string(), "Pokémon Colosseum (Europe)".to_string()]
        );
    }

    #[test]
    fn adresse_d_une_image() {
        assert_eq!(
            url("gamecube", MediaKind::Front, "Pikmin (Europe)").unwrap(),
            "https://thumbnails.libretro.com/Nintendo%20-%20GameCube/Named_Boxarts/Pikmin%20%28Europe%29.png"
        );
        assert!(url("switch", MediaKind::Front, "x").is_none());
        assert!(url("gamecube", MediaKind::Back, "x").is_none());
    }

    /// Réponse de l'API GitHub (`git/trees`) : la racine donne le dossier, le dossier ses images.
    #[test]
    fn lecture_d_un_index_github() {
        let root: Tree = serde_json::from_str(
            r#"{"sha":"r","tree":[{"path":"Named_Boxarts","mode":"040000","type":"tree","sha":"abc"},{"path":"README.md","mode":"100644","type":"blob","sha":"x"}],"truncated":false}"#,
        )
        .unwrap();
        assert_eq!(tree_folders(root), [("Named_Boxarts".to_string(), "abc".to_string())]);
        let folder: Tree = serde_json::from_str(
            r#"{"tree":[
                {"path":"Sonic Chaos (USA, Europe, Brazil) (En).png","mode":"100644","type":"blob","sha":"1"},
                {"path":"Sonic Chaos (Alias).png","mode":"120000","type":"blob","sha":"2"},
                {"path":"notes.txt","mode":"100644","type":"blob","sha":"3"},
                {"path":"sous-dossier","mode":"040000","type":"tree","sha":"4"}]}"#,
        )
        .unwrap();
        // le lien symbolique, le fichier texte et le sous-dossier sont écartés
        assert_eq!(tree_names(folder), ["Sonic Chaos (USA, Europe, Brazil) (En)"]);
    }

    #[test]
    fn adresses_du_miroir() {
        let m = mirror_url("megadrive", MediaKind::Front, "Sonic The Hedgehog (USA, Europe)").unwrap();
        assert_eq!(m, "https://raw.githubusercontent.com/libretro-thumbnails/Sega_-_Mega_Drive_-_Genesis/master/Named_Boxarts/Sonic%20The%20Hedgehog%20%28USA%2C%20Europe%29.png");
        assert!(is_mirror_url(&m));
        assert!(crate::metadata::steamgriddb::allowed_image_host(&m));
        // rien d'autre de GitHub n'est une source d'images
        assert!(!is_mirror_url("https://raw.githubusercontent.com/libretro-thumbnails-evil/x/master/a.png"));
        assert!(!crate::metadata::steamgriddb::allowed_image_host("https://raw.githubusercontent.com/quelquun/depot/main/a.png"));
    }

    /// L'adresse d'une image suit l'origine de l'index : serveur libretro, ou miroir.
    #[test]
    fn index_du_miroir_puis_retour_au_serveur() {
        let conn = crate::db::open_in_memory().unwrap();
        let names = vec!["Pikmin (Europe)".to_string()];
        store_index(&conn, "gamecube", MediaKind::Front, &names, true).unwrap();
        assert_eq!(super::names(&conn, "gamecube", MediaKind::Front).unwrap(), names);
        assert!(is_mirror_url(&url_in(&conn, "gamecube", MediaKind::Front, "Pikmin (Europe)").unwrap().unwrap()));
        // les autres dossiers ne sont pas concernés
        assert!(url_in(&conn, "gamecube", MediaKind::Title, "Pikmin (Europe)").unwrap().unwrap().starts_with(HOST));
        store_index(&conn, "gamecube", MediaKind::Front, &names, false).unwrap();
        assert!(url_in(&conn, "gamecube", MediaKind::Front, "Pikmin (Europe)").unwrap().unwrap().starts_with(HOST));
    }
}
