//! Choix de l'utilisateur pour chaque jeu, joints à un accueil partagé (`.ibxhome`, docs/HOME-SHARE.md) :
//! les images choisies à la main (sélecteur, import, lien) et les manuels choisis, importés ou
//! refusés. Rien de ce qu'iBox a trouvé tout seul : un autre appareil le retrouve de lui-même.
//!
//! Dans l'archive : `games.json` (la liste, [`Manifest`]) et, pour ce qui n'existe que sur ce PC,
//! `games/<n>-<type>` (image) et `games/<n>-manual` (PDF), `<n>` étant la place du jeu dans la
//! liste. Un jeu y est désigné par sa console et son titre ; l'interface le retrouve dans la
//! bibliothèque de l'appareil qui importe (`findGame`) et ne transmet que les correspondances.
//! Une image d'une base en ligne part par son adresse (hôtes d'images autorisés seulement) ;
//! un manuel trouvé chez une source part par sa référence, jamais par son adresse de
//! téléchargement (elle peut contenir des identifiants).

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::manuals::{self, ManualOptions, ManualStore};
use crate::metadata::http::Http;
use crate::metadata::media::{MediaStore, MAX_IMAGE_BYTES};
use crate::metadata::{steamgriddb, MediaKind, MetaError, Result};

pub const ENTRY: &str = "games.json";
const DIR: &str = "games/";
/// `games.json` : quelques centaines d'octets par jeu.
pub const MANIFEST_MAX: u64 = 8 * 1024 * 1024;
const FORMAT: u32 = 1;
const TEXT_MAX: usize = 300;
const URL_MAX: usize = 2048;

/// Image choisie pour un jeu (emplacement principal seulement).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct MediaChoice {
    pub kind: String,
    /// source d'origine (iiDB, LaunchBox, SteamGridDB… ; `user` : fichier ou lien de l'utilisateur)
    pub source: String,
    /// adresse de l'image chez sa source ; absente : l'image est jointe (`games/<n>-<type>`)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

/// Manuel d'un jeu.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ManualChoice {
    /// PDF importé par l'utilisateur, joint (`games/<n>-manual`)
    File,
    /// choisi dans les résultats d'une recherche : retrouvé chez la même source
    Source { source: String, reference: String },
    /// retiré par l'utilisateur : plus jamais cherché pour ce jeu
    None,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct GameChoice {
    pub platform: String,
    pub title: String,
    #[serde(default)]
    pub media: Vec<MediaChoice>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manual: Option<ManualChoice>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Manifest {
    pub format: u32,
    pub games: Vec<GameChoice>,
}

/// Fichier de ce PC à joindre à l'archive.
pub struct Attachment {
    pub entry: String,
    pub path: PathBuf,
}

pub struct Collected {
    pub manifest: Manifest,
    pub files: Vec<Attachment>,
}

/// Ce qu'un export joindrait (affiché avant l'export).
#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub games: usize,
    pub images: usize,
    pub manuals: usize,
    /// octets des fichiers joints (images importées, PDF)
    pub bytes: u64,
}

/// Entrée de l'archive qui appartient aux choix des jeux.
pub fn is_entry(name: &str) -> bool {
    name == ENTRY || name.starts_with(DIR)
}

fn media_entry(n: usize, kind: &str) -> String {
    format!("{DIR}{n}-{kind}")
}

fn manual_entry(n: usize) -> String {
    format!("{DIR}{n}-manual")
}

/// Image d'une base en ligne qu'un autre appareil peut retélécharger.
fn shareable_url(source: &str, url: Option<&str>) -> Option<String> {
    let url = url?;
    (source != "user" && url.len() <= URL_MAX && steamgriddb::allowed_image_host(url)).then(|| url.to_string())
}

/// Les choix de l'utilisateur, jeu par jeu (jeux masqués compris : ils restent dans la bibliothèque).
pub fn collect(conn: &Connection, media_root: &Path, manual_root: &Path) -> Result<Collected> {
    use std::collections::BTreeMap;
    struct Pending {
        media: Vec<(MediaChoice, Option<PathBuf>)>,
        manual: Option<(ManualChoice, Option<PathBuf>)>,
    }
    let mut by_game: BTreeMap<i64, Pending> = BTreeMap::new();
    let mut st = conn.prepare(
        "SELECT game_id, kind, source, source_ref, file FROM media
         WHERE slot = 0 AND (pinned = 1 OR source = 'user') ORDER BY game_id, kind",
    )?;
    let rows = st
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, String>(4)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (game, kind, source, source_ref, file) in rows {
        if MediaKind::parse(&kind).is_none() || file.contains("..") {
            continue;
        }
        let url = shareable_url(&source, source_ref.as_deref());
        let local = if url.is_some() { None } else { Some(media_root.join(&file)) };
        if local.as_ref().is_some_and(|p| !p.is_file()) {
            continue;
        }
        let source = if url.is_some() { source } else { "user".to_string() };
        by_game.entry(game).or_insert_with(|| Pending { media: Vec::new(), manual: None }).media.push((MediaChoice { kind, source, url }, local));
    }

    let mut st = conn.prepare("SELECT game_id, source, source_ref, file, chosen FROM game_manuals WHERE source = 'user' OR chosen = 1")?;
    let rows = st
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, String>(3)?, r.get::<_, i64>(4)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (game, source, reference, file, chosen) in rows {
        let choice = match (source.as_str(), reference) {
            ("user", _) => {
                let path = manual_root.join(&file);
                if file.contains(['/', '\\']) || file.contains("..") || !path.is_file() {
                    continue;
                }
                (ManualChoice::File, Some(path))
            }
            (_, Some(reference)) if chosen == 1 && !reference.is_empty() => (ManualChoice::Source { source, reference }, None),
            _ => continue,
        };
        by_game.entry(game).or_insert_with(|| Pending { media: Vec::new(), manual: None }).manual = Some(choice);
    }

    let mut st = conn.prepare(
        "SELECT l.game_id FROM manual_lookups l
         WHERE l.outcome = 'dismissed' AND NOT EXISTS (SELECT 1 FROM game_manuals m WHERE m.game_id = l.game_id)",
    )?;
    let dismissed = st.query_map([], |r| r.get::<_, i64>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    for game in dismissed {
        let p = by_game.entry(game).or_insert_with(|| Pending { media: Vec::new(), manual: None });
        if p.manual.is_none() {
            p.manual = Some((ManualChoice::None, None));
        }
    }

    let mut games = Vec::new();
    let mut files = Vec::new();
    for (id, pending) in by_game {
        let Some((platform, title)) = conn
            .query_row("SELECT platform_id, title FROM games WHERE id = ?1", [id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .optional()?
        else {
            continue;
        };
        let n = games.len();
        let mut media = Vec::new();
        for (choice, local) in pending.media {
            if let Some(path) = local {
                files.push(Attachment { entry: media_entry(n, &choice.kind), path });
            }
            media.push(choice);
        }
        let manual = pending.manual.map(|(choice, local)| {
            if let Some(path) = local {
                files.push(Attachment { entry: manual_entry(n), path });
            }
            choice
        });
        games.push(GameChoice { platform, title, media, manual });
    }
    Ok(Collected { manifest: Manifest { format: FORMAT, games }, files })
}

pub fn summary(collected: &Collected) -> Summary {
    let manifest = &collected.manifest;
    Summary {
        games: manifest.games.len(),
        images: manifest.games.iter().map(|g| g.media.len()).sum(),
        manuals: manifest.games.iter().filter(|g| matches!(g.manual, Some(ManualChoice::File | ManualChoice::Source { .. }))).count(),
        bytes: collected.files.iter().filter_map(|f| fs::metadata(&f.path).ok()).map(|m| m.len()).sum(),
    }
}

/// Écrit `games.json` et les fichiers joints dans une archive en cours d'écriture.
pub fn write(zip: &mut zip::ZipWriter<fs::File>, collected: &Collected) -> std::result::Result<(), String> {
    if collected.manifest.games.is_empty() {
        return Ok(());
    }
    let packed = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored).large_file(true);
    let json = serde_json::to_vec(&collected.manifest).map_err(|e| e.to_string())?;
    zip.start_file(ENTRY, packed).map_err(|e| e.to_string())?;
    zip.write_all(&json).map_err(|e| e.to_string())?;
    for file in &collected.files {
        // fichier disparu entre-temps : le jeu part sans lui
        let Ok(mut src) = fs::File::open(&file.path) else { continue };
        zip.start_file(file.entry.as_str(), stored).map_err(|e| e.to_string())?;
        std::io::copy(&mut src, zip).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn clean_text(s: &str) -> Option<String> {
    let s = s.trim();
    (!s.is_empty() && s.chars().count() <= TEXT_MAX && !s.chars().any(char::is_control)).then(|| s.to_string())
}

/// Relit `games.json` d'un fichier reçu : chaque champ est vérifié, le reste ignoré.
pub fn parse(bytes: &[u8]) -> Option<Manifest> {
    let raw: Manifest = serde_json::from_slice(bytes).ok()?;
    if raw.format != FORMAT {
        return None;
    }
    let games = raw
        .games
        .into_iter()
        .take(100_000)
        .map(|g| {
            let platform = clean_text(&g.platform)?;
            let title = clean_text(&g.title)?;
            let mut seen = std::collections::HashSet::new();
            let media = g
                .media
                .into_iter()
                .filter(|m| MediaKind::parse(&m.kind).is_some() && seen.insert(m.kind.clone()))
                .filter_map(|m| {
                    let source = clean_text(&m.source)?;
                    match m.url {
                        Some(url) => shareable_url(&source, Some(&url)).map(|url| MediaChoice { kind: m.kind, source, url: Some(url) }),
                        None => Some(MediaChoice { kind: m.kind, source: "user".into(), url: None }),
                    }
                })
                .collect();
            let manual = match g.manual {
                Some(ManualChoice::Source { source, reference }) => {
                    clean_text(&source).zip(clean_text(&reference)).map(|(source, reference)| ManualChoice::Source { source, reference })
                }
                other => other,
            };
            Some(GameChoice { platform, title, media, manual })
        })
        // un jeu illisible garde sa place : les numéros des fichiers joints suivent la liste
        .map(|g| g.unwrap_or(GameChoice { platform: String::new(), title: String::new(), media: Vec::new(), manual: None }))
        .collect();
    Some(Manifest { format: FORMAT, games })
}

/// Jeu du fichier (`key` : sa place dans `games.json`) → jeu de cette bibliothèque.
#[derive(Deserialize, Debug, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub key: usize,
    pub game_id: i64,
}

/// Bilan d'un import, affiché à l'utilisateur.
#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub games: usize,
    pub images: usize,
    pub manuals: usize,
    /// gardés parce que l'utilisateur avait déjà fait son propre choix
    pub kept: usize,
    /// introuvables ou refusés (source injoignable, fichier abîmé…)
    pub failed: usize,
}

/// Image déjà choisie ici par l'utilisateur.
fn own_media(conn: &Connection, game_id: i64, kind: &str) -> Result<bool> {
    Ok(conn
        .query_row("SELECT 1 FROM media WHERE game_id = ?1 AND kind = ?2 AND slot = 0 AND (pinned = 1 OR source = 'user')", params![game_id, kind], |_| Ok(()))
        .optional()?
        .is_some())
}

/// Manuel déjà choisi, importé ou refusé ici par l'utilisateur.
fn own_manual(conn: &Connection, game_id: i64) -> Result<bool> {
    let mine = conn
        .query_row("SELECT 1 FROM game_manuals WHERE game_id = ?1 AND (source = 'user' OR chosen = 1)", [game_id], |_| Ok(()))
        .optional()?
        .is_some();
    Ok(mine || manuals::lookup(conn, game_id)?.is_some_and(|(outcome, _)| outcome == "dismissed"))
}

fn read_bounded(zip: &mut zip::ZipArchive<fs::File>, name: &str, max: u64) -> Option<Vec<u8>> {
    let entry = zip.by_name(name).ok()?;
    if entry.is_dir() || entry.size() > max {
        return None;
    }
    let mut bytes = Vec::new();
    entry.take(max + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= max).then_some(bytes)
}

/// Lit `games.json` d'une archive ouverte (absent : `None`).
pub fn read(zip: &mut zip::ZipArchive<fs::File>) -> Option<Manifest> {
    parse(&read_bounded(zip, ENTRY, MANIFEST_MAX)?)
}

pub struct Stores<'a> {
    pub media: &'a MediaStore,
    pub manuals: &'a ManualStore,
    pub http: &'a Http,
    pub manual_options: &'a ManualOptions,
}

fn pin(conn: &Connection, game_id: i64, kind: MediaKind) -> Result<()> {
    conn.execute("UPDATE media SET pinned = 1 WHERE game_id = ?1 AND kind = ?2 AND slot = 0", params![game_id, kind.as_str()])?;
    if matches!(kind, MediaKind::Front | MediaKind::Full) {
        conn.execute("UPDATE games SET media_status = 'found' WHERE id = ?1", [game_id])?;
    }
    Ok(())
}

fn apply_media(conn: &Connection, zip: &mut zip::ZipArchive<fs::File>, s: &Stores, key: usize, game_id: i64, m: &MediaChoice) -> Result<()> {
    let kind = MediaKind::parse(&m.kind).ok_or_else(|| MetaError::Invalid(m.kind.clone()))?;
    let (bytes, source) = match &m.url {
        Some(url) => (crate::metadata::job::download_image(s.http, url)?, crate::metadata::commands::provider_id(&m.source)),
        None => (read_bounded(zip, &media_entry(key, &m.kind), MAX_IMAGE_BYTES as u64).ok_or(MetaError::NotFound)?, "user"),
    };
    // l'image trouvée automatiquement reste proposée (« Trouvée par iBox »)
    s.media.remember_auto(conn, game_id, kind)?;
    s.media.save(conn, game_id, kind, 0, &bytes, source, m.url.as_deref())?;
    pin(conn, game_id, kind)
}

fn apply_manual(conn: &Connection, zip: &mut zip::ZipArchive<fs::File>, s: &Stores, key: usize, game_id: i64, choice: &ManualChoice) -> Result<()> {
    match choice {
        ManualChoice::None => s.manuals.remove(conn, game_id, true),
        ManualChoice::File => {
            let mut entry = zip.by_name(&manual_entry(key)).map_err(|_| MetaError::NotFound)?;
            if entry.is_dir() || entry.size() > manuals::MAX_BYTES {
                return Err(MetaError::Invalid("PDF trop volumineux".into()));
            }
            s.manuals.import_reader(conn, game_id, &mut entry).map(|_| ())
        }
        ManualChoice::Source { source, reference } => {
            // source coupée dans les réglages de cet appareil : on ne l'interroge pas
            if !s.manual_options.uses(source) {
                return Err(MetaError::NotFound);
            }
            let game = manuals::game_info(conn, game_id)?;
            let options = ManualOptions { sources: vec![source.clone()], game_region: game.region.clone(), ..s.manual_options.clone() };
            let (found, _) = manuals::commands::search_all(s.http, &game, &options, false);
            let hit = found.into_iter().find(|f| f.source == source.as_str() && &f.reference == reference).ok_or(MetaError::NotFound)?;
            s.manuals.download(conn, s.http, game_id, &hit)?;
            s.manuals.mark_chosen(conn, game_id)
        }
    }
}

/// Applique les choix des jeux retrouvés. `replace` : remplacer aussi les choix déjà faits ici.
pub fn apply(conn: &Connection, zip: &mut zip::ZipArchive<fs::File>, stores: &Stores, targets: &[Target], replace: bool) -> Result<Report> {
    let manifest = read(zip).ok_or_else(|| MetaError::Invalid("choix des jeux illisibles".into()))?;
    let mut report = Report::default();
    let mut done = std::collections::HashSet::new();
    for t in targets {
        let Some(game) = manifest.games.get(t.key) else { continue };
        // un jeu d'ici ne reçoit qu'une fois (deux versions du même jeu dans le fichier)
        if game.platform.is_empty() || !done.insert(t.game_id) {
            continue;
        }
        let mut touched = false;
        for m in &game.media {
            if !replace && own_media(conn, t.game_id, &m.kind)? {
                report.kept += 1;
                continue;
            }
            match apply_media(conn, zip, stores, t.key, t.game_id, m) {
                Ok(()) => {
                    report.images += 1;
                    touched = true;
                }
                Err(_) => report.failed += 1,
            }
        }
        if let Some(choice) = &game.manual {
            if !replace && own_manual(conn, t.game_id)? {
                report.kept += 1;
            } else {
                match apply_manual(conn, zip, stores, t.key, t.game_id, choice) {
                    Ok(()) => {
                        if !matches!(choice, ManualChoice::None) {
                            report.manuals += 1;
                        }
                        touched = true;
                    }
                    Err(_) => report.failed += 1,
                }
            }
        }
        if touched {
            report.games += 1;
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relecture_ne_garde_que_le_permis() {
        let json = serde_json::json!({
            "format": 1,
            "games": [
                { "platform": "3ds", "title": "Pokémon Y", "media": [
                    { "kind": "front", "source": "steamgriddb", "url": "https://cdn2.steamgriddb.com/grid/a.png" },
                    { "kind": "front", "source": "user" },
                    { "kind": "back", "source": "iidb", "url": "https://exemple.invalid/b.png" },
                    { "kind": "poster", "source": "user" },
                    { "kind": "disc", "source": "user" }
                ], "manual": { "type": "source", "source": "archive", "reference": "abc" } },
                { "platform": "", "title": "x", "media": [] },
                { "platform": "n64", "title": "Zelda", "manual": { "type": "none" } }
            ]
        });
        let m = parse(json.to_string().as_bytes()).unwrap();
        assert_eq!(m.games.len(), 3, "un jeu illisible garde sa place");
        let y = &m.games[0];
        // doublon de type écarté, hôte inconnu écarté, type inconnu écarté
        assert_eq!(y.media.iter().map(|m| m.kind.as_str()).collect::<Vec<_>>(), ["front", "disc"]);
        assert_eq!(y.media[0].url.as_deref(), Some("https://cdn2.steamgriddb.com/grid/a.png"));
        assert_eq!(y.manual, Some(ManualChoice::Source { source: "archive".into(), reference: "abc".into() }));
        assert!(m.games[1].platform.is_empty());
        assert_eq!(m.games[2].manual, Some(ManualChoice::None));
        assert!(parse(br#"{"format":2,"games":[]}"#).is_none());
    }

    fn base() -> (tempfile::TempDir, Connection) {
        let dir = tempfile::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        crate::db::migrate(&conn).unwrap();
        (dir, conn)
    }

    fn add_game(conn: &Connection, id: i64, platform: &str, title: &str) {
        conn.execute(
            "INSERT INTO games (id, platform_id, title, sort_title, added_at, id_method, id_confidence) VALUES (?1, ?2, ?3, ?3, '2026-01-01', 'manual', 1.0)",
            params![id, platform, title],
        )
        .unwrap();
    }

    #[test]
    fn seuls_les_choix_de_l_utilisateur_partent() {
        let (dir, conn) = base();
        let media = dir.path().join("media");
        let manual_root = dir.path().join("manuals");
        fs::create_dir_all(media.join("1")).unwrap();
        fs::create_dir_all(&manual_root).unwrap();
        fs::write(media.join("1/back-0.png"), b"png").unwrap();
        fs::write(manual_root.join("1-a.pdf"), b"%PDF-1.4").unwrap();
        add_game(&conn, 1, "3ds", "Pokémon Y");
        add_game(&conn, 2, "n64", "Zelda");
        add_game(&conn, 3, "snes", "Mario");
        let ins = |g: i64, kind: &str, source: &str, r: Option<&str>, pinned: i64| {
            conn.execute(
                "INSERT INTO media (game_id, kind, slot, source, source_ref, file, added_at, pinned) VALUES (?1, ?2, 0, ?3, ?4, ?5, 'x', ?6)",
                params![g, kind, source, r, format!("{g}/{kind}-0.png"), pinned],
            )
            .unwrap();
        };
        ins(1, "front", "steamgriddb", Some("https://cdn2.steamgriddb.com/grid/a.png"), 1);
        ins(1, "back", "user", None, 1);
        ins(2, "front", "libretro", Some("https://thumbnails.libretro.com/x.png"), 0); // automatique
        conn.execute("INSERT INTO game_manuals (game_id, source, file, size, added_at) VALUES (1, 'user', '1-a.pdf', 8, 'x')", []).unwrap();
        conn.execute("INSERT INTO game_manuals (game_id, source, source_ref, file, size, added_at, chosen) VALUES (2, 'archive', 'ref', '2-a.pdf', 8, 'x', 0)", []).unwrap();
        manuals::set_lookup(&conn, 3, "dismissed").unwrap();

        let c = collect(&conn, &media, &manual_root).unwrap();
        let names: Vec<_> = c.manifest.games.iter().map(|g| g.title.as_str()).collect();
        assert_eq!(names, ["Pokémon Y", "Mario"], "Zelda n'a rien de choisi");
        let y = &c.manifest.games[0];
        assert_eq!(y.media.len(), 2);
        assert_eq!(y.manual, Some(ManualChoice::File));
        assert_eq!(c.manifest.games[1].manual, Some(ManualChoice::None));
        let entries: Vec<_> = c.files.iter().map(|f| f.entry.as_str()).collect();
        assert_eq!(entries, ["games/0-back", "games/0-manual"]);
        let s = summary(&c);
        assert_eq!((s.games, s.images, s.manuals), (2, 2, 1));

        // manuel choisi dans une recherche : part par sa référence
        conn.execute("UPDATE game_manuals SET chosen = 1 WHERE game_id = 2", []).unwrap();
        let c = collect(&conn, &media, &manual_root).unwrap();
        let zelda = c.manifest.games.iter().find(|g| g.title == "Zelda").unwrap();
        assert_eq!(zelda.manual, Some(ManualChoice::Source { source: "archive".into(), reference: "ref".into() }));
    }

    #[test]
    fn aller_retour_par_une_archive() {
        use crate::metadata::media::tests::tiny_png;
        // PC : Pokémon Y a un dos importé, un manuel importé ; Mario n'a pas de manuel (refusé)
        let (dir, pc) = base();
        let media = dir.path().join("media");
        let manual_root = dir.path().join("manuals");
        fs::create_dir_all(media.join("1")).unwrap();
        fs::create_dir_all(&manual_root).unwrap();
        fs::write(media.join("1/back-0.png"), tiny_png(40, 60)).unwrap();
        fs::write(media.join("1/disc-0.png"), tiny_png(50, 50)).unwrap();
        fs::write(manual_root.join("1-a.pdf"), b"%PDF-1.4 manuel").unwrap();
        add_game(&pc, 1, "3ds", "Pokémon Y");
        add_game(&pc, 2, "snes", "Mario");
        for kind in ["back", "disc"] {
            pc.execute(
                "INSERT INTO media (game_id, kind, slot, source, file, added_at, pinned) VALUES (1, ?1, 0, 'user', ?2, 'x', 1)",
                params![kind, format!("1/{kind}-0.png")],
            )
            .unwrap();
        }
        pc.execute("INSERT INTO game_manuals (game_id, source, file, size, added_at) VALUES (1, 'user', '1-a.pdf', 15, 'x')", []).unwrap();
        manuals::set_lookup(&pc, 2, "dismissed").unwrap();
        let collected = collect(&pc, &media, &manual_root).unwrap();
        let path = dir.path().join("a.ibxhome");
        let mut zip = zip::ZipWriter::new(fs::File::create(&path).unwrap());
        write(&mut zip, &collected).unwrap();
        zip.finish().unwrap();

        // console : Pokémon Y (numéro 7) a déjà son propre disque, Mario n'y est pas
        let (dir2, console) = base();
        add_game(&console, 7, "3ds", "Pokemon Y");
        let store = MediaStore::new(dir2.path().join("media"));
        store.save(&console, 7, MediaKind::Disc, 0, &tiny_png(30, 30), "user", None).unwrap();
        let manual_store = ManualStore::new(dir2.path().join("manuals"));
        let http = Http::new().unwrap();
        let options = ManualOptions { sources: vec![], region: "PAL".into(), language: "fr".into(), game_region: None };
        let stores = Stores { media: &store, manuals: &manual_store, http: &http, manual_options: &options };
        let mut zip = zip::ZipArchive::new(fs::File::open(&path).unwrap()).unwrap();
        assert_eq!(read(&mut zip).unwrap(), collected.manifest);
        let report = apply(&console, &mut zip, &stores, &[Target { key: 0, game_id: 7 }], false).unwrap();
        assert_eq!(report, Report { games: 1, images: 1, manuals: 1, kept: 1, failed: 0 });
        let pinned: i64 = console.query_row("SELECT pinned FROM media WHERE game_id = 7 AND kind = 'back'", [], |r| r.get(0)).unwrap();
        assert_eq!(pinned, 1);
        assert_eq!(manual_store.info(&console, 7).unwrap().unwrap().source, "user");

        // « Remplacer » : le disque reçu remplace celui de la console
        let report = apply(&console, &mut zip, &stores, &[Target { key: 0, game_id: 7 }], true).unwrap();
        assert_eq!((report.images, report.kept), (2, 0));
        let (w, h): (i64, i64) = console.query_row("SELECT width, height FROM media WHERE game_id = 7 AND kind = 'disc'", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!((w, h), (50, 50));
    }
}
