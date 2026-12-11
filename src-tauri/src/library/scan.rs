//! « Actualiser la collection » : parcours → identification → empreintes →
//! rapprochement → écriture en une seule transaction.
//!
//! - Les empreintes ne sont recalculées que pour les fichiers nouveaux ou modifiés
//!   (taille / date) : un rescan sans changement ne relit presque rien.
//! - Les jeux corrigés à la main (`user_locked`) ne sont jamais ré-identifiés.
//! - Un fichier absent passe en « missing ». Une actualisation de toute la collection retire
//!   ensuite les jeux dont le fichier est réellement supprimé (`purge_deleted`) ; celle d'un seul
//!   dossier, ou un disque débranché, ne retire jamais rien.
//! - Annulable à tout moment avant l'écriture : rien n'est alors modifié.
//! - Un « .iso » dont la console reste incertaine n'est rangé nulle part : il
//!   attend la réponse de l'utilisateur (`iso`), sans jamais retenir le scan.

use super::{iso, now_iso, repo, LibraryError, Result};
use crate::scanner::{
    self, fingerprint,
    identify::{self, Context, Identification},
    IdMethod,
    reconcile::{self, path_key, KnownFile, SeenFile},
    walk::{self, Entry, FoundFile},
};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// « walk » (parcours), « identify » (analyse), « save » (enregistrement).
    pub phase: &'static str,
    pub done: usize,
    pub total: usize,
    pub current: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummary {
    pub folders: usize,
    pub files: usize,
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
    pub moved: usize,
    pub missing: usize,
    /// Jeux retirés de la collection : leur fichier n'existe plus (actualisation complète).
    pub removed: usize,
    pub reappeared: usize,
    pub duplicates: usize,
    pub needs_review: usize,
    /// Nouveaux « .iso » dont la console est à demander à l'utilisateur.
    pub iso_new: usize,
    pub errors: Vec<String>,
}

struct ScanFolder {
    id: i64,
    root: PathBuf,
    platform_id: Option<String>,
    /// Console associée modifiée depuis le dernier scan : tout ré-identifier.
    reidentify: bool,
    /// Jeu ajouté à la main : `root` est son fichier, lu seul (`single_entry`).
    single: bool,
}

impl ScanFolder {
    /// La source est-elle lisible en ce moment (disque branché, fichier toujours là) ?
    fn reachable(&self) -> bool {
        if self.single { self.root.is_file() } else { self.root.is_dir() }
    }

    /// Le fichier d'un jeu de cette source a-t-il vraiment été supprimé ? Non dans le doute :
    /// source absente (disque débranché, dossier renommé), lecture refusée, lien rompu.
    fn deleted(&self, file: &Path) -> bool {
        let base = if self.single { self.root.parent() } else { Some(self.root.as_path()) };
        // hors de Windows, un point de montage sans son disque reste un dossier, mais vide
        let readable = base.is_some_and(|b| b.is_dir() && (cfg!(windows) || std::fs::read_dir(b).is_ok_and(|mut d| d.next().is_some())));
        readable && std::fs::symlink_metadata(file).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
    }
}

struct Item {
    entry: Entry,
    folder: usize,
    fingerprint: Option<String>,
    /// Le fichier principal a changé (taille ou date) depuis le dernier scan.
    changed: bool,
    /// Mises à jour et DLC rattachés (Wii U, Switch), avec le dossier de la collection où ils sont.
    addons: Vec<(i64, scanner::addons::Addon)>,
}

#[derive(Clone)]
struct KnownRow {
    id: i64,
    game_id: i64,
    size: i64,
    modified: Option<i64>,
    fingerprint: Option<String>,
    missing: bool,
}

pub fn scan(
    conn: &mut Connection,
    folder_ids: Option<&[i64]>,
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(Progress),
) -> Result<ScanSummary> {
    let mut summary = ScanSummary::default();
    let check = || if cancel.load(Ordering::Relaxed) { Err(LibraryError::Cancelled) } else { Ok(()) };

    // 1. Dossiers concernés
    let folders: Vec<ScanFolder> = repo::list_folders(conn)?
        .into_iter()
        .filter(|f| f.enabled && folder_ids.is_none_or(|ids| ids.contains(&f.id)))
        .map(|f| ScanFolder {
            id: f.id,
            root: PathBuf::from(&f.path),
            platform_id: f.platform_id,
            reidentify: f.last_scan_at.is_none(),
            single: f.single,
        })
        .collect();
    summary.folders = folders.len();

    // 2. Parcours (lecture seule)
    let mut items: Vec<Item> = Vec::new();
    // formats repérés mais illisibles (.pkg, .xvc…), par dossier parcouru
    let mut unreadable: Vec<(i64, PathBuf, &'static str, String)> = Vec::new();
    // mises à jour et DLC trouvés, rattachés à leur jeu une fois tous les dossiers parcourus
    let mut addons: Vec<(i64, scanner::addons::Addon)> = Vec::new();
    for (fi, folder) in folders.iter().enumerate() {
        check()?;
        on_progress(Progress { phase: "walk", done: fi, total: folders.len(), current: Some(folder.root.display().to_string()) });
        if folder.single && folder_ids.is_none() && folder.deleted(&folder.root) {
            // jeu ajouté à la main puis supprimé du disque : retiré plus bas, ce n'est pas une erreur
            continue;
        }
        if !folder.reachable() {
            // Disque débranché : ses jeux passeront « introuvables », sans être perdus
            summary.errors.push(format!("{} inaccessible : {}", if folder.single { "Fichier" } else { "Dossier" }, folder.root.display()));
            continue;
        }
        if folder.single {
            // jeu ajouté à la main : lui seul, pas les autres fichiers de son dossier
            items.extend(single_entry(&folder.root).into_iter().map(|entry| Item { entry, folder: fi, fingerprint: None, changed: true, addons: Vec::new() }));
            continue;
        }
        let walked = walk::collect_all(&folder.root, true);
        let (files, errors) = (walked.files, walked.errors);
        unreadable.extend(walked.unreadable.into_iter().map(|(p, platform, ext)| (folder.id, p, platform, ext)));
        summary.errors.extend(errors.into_iter().map(|e| format!("{} : {}", e.path.display(), e.message)));
        let (entries, found) = scanner::addons::split(walk::group(files));
        addons.extend(found.into_iter().map(|a| (folder.id, a)));
        items.extend(
            scanner::accept(entries)
                .into_iter()
                .map(|entry| Item { entry, folder: fi, fingerprint: None, changed: true, addons: Vec::new() }),
        );
    }
    attach_addons(&mut items, addons);
    summary.files = items.len();

    // 3. Fichiers déjà connus dans ces dossiers
    let known = load_known(conn, &folders)?;
    let known_by_key: HashMap<String, (String, KnownRow)> =
        known.iter().map(|(path, k)| (path_key(path), (path.clone(), k.clone()))).collect();

    // 4. Empreintes (seulement si nouveau ou modifié)
    let total = items.len();
    let mut last_emit = Instant::now().checked_sub(Duration::from_secs(1)).unwrap_or_else(Instant::now);
    for (i, item) in items.iter_mut().enumerate() {
        check()?;
        let main = &item.entry.main;
        if last_emit.elapsed() >= Duration::from_millis(80) || i + 1 == total {
            on_progress(Progress { phase: "identify", done: i, total, current: file_name(&main.path) });
            last_emit = Instant::now();
        }
        let prev = known_by_key.get(&path_key(&main.path.to_string_lossy())).map(|(_, k)| k);
        let same = prev.is_some_and(|k| k.size == main.size as i64 && k.modified == main.modified && k.fingerprint.is_some());
        if same {
            item.fingerprint = prev.and_then(|k| k.fingerprint.clone());
            item.changed = false;
        } else {
            match fingerprint::fingerprint(&main.path) {
                Ok(fp) => item.fingerprint = Some(fp),
                Err(e) => summary.errors.push(format!("{} : {e}", main.path.display())),
            }
        }
        // jeu en dossier dont la mise à jour arrive après lui : elle devient le fichier lancé et
        // l'ancien fichier repère (déjà connu) lui est rattaché. C'est le même jeu : on reprend
        // son empreinte pour que le rapprochement y voie un déplacement, pas un nouveau jeu (temps
        // de jeu, favori et émulateur choisi gardés)
        if prev.is_none() {
            let heir = item.entry.parts.iter().find_map(|p| known_by_key.get(&path_key(&p.path.to_string_lossy())).map(|(_, k)| k.fingerprint.clone()));
            if let Some(Some(fp)) = heir {
                item.fingerprint = Some(fp);
                item.changed = true;
            }
        }
    }

    // 5. Rapprochement
    let known_list: Vec<KnownFile> = known
        .iter()
        .map(|(path, k)| KnownFile { id: k.id, path: path.clone(), fingerprint: k.fingerprint.clone(), missing: k.missing })
        .collect();
    let seen: Vec<SeenFile> = items
        .iter()
        .map(|it| SeenFile { path: it.entry.main.path.to_string_lossy().to_string(), fingerprint: it.fingerprint.clone() })
        .collect();
    let plan = reconcile::reconcile(&known_list, &seen);
    let known_by_id: HashMap<i64, &KnownRow> = known.iter().map(|(_, k)| (k.id, k)).collect();
    check()?;

    // 6. Écriture atomique
    on_progress(Progress { phase: "save", done: 0, total: 1, current: None });
    let now = now_iso();
    let tx = conn.transaction()?;

    let matched: Vec<(i64, usize)> = seen
        .iter()
        .enumerate()
        .filter_map(|(i, s)| known_by_key.get(&path_key(&s.path)).map(|(_, k)| (k.id, i)))
        .collect();
    for (file_id, i) in matched {
        let k = known_by_id[&file_id];
        let item = &items[i];
        let folder = &folders[item.folder];
        update_main_file(&tx, file_id, item, folder.id, &now)?;
        replace_parts(&tx, k.game_id, item, folder.id, &now)?;
        if k.missing {
            summary.reappeared += 1;
        }
        if item.changed || folder.reidentify {
            if reidentify(&tx, k.game_id, item, folder)? {
                summary.updated += 1;
            }
        } else if !k.missing {
            summary.unchanged += 1;
        }
    }
    for &(file_id, i) in &plan.moved {
        let k = known_by_id[&file_id];
        let item = &items[i];
        let folder = &folders[item.folder];
        tx.execute(
            "UPDATE game_files SET path = ?2 WHERE id = ?1",
            params![file_id, item.entry.main.path.to_string_lossy()],
        )?;
        update_main_file(&tx, file_id, item, folder.id, &now)?;
        replace_parts(&tx, k.game_id, item, folder.id, &now)?;
        summary.moved += 1;
    }
    let iso_choices = iso::Choices::load(&tx)?;
    let mut iso_waiting: Vec<iso::PendingIso> = Vec::new();
    for &i in &plan.added {
        let item = &items[i];
        let folder = &folders[item.folder];
        let identified = identify_item(item, folder);
        if let (true, Some(platform)) = (folder.single, folder.platform_id.as_deref()) {
            // jeu ajouté à la main avec sa console : la réponse de l'utilisateur fait foi, comme
            // pour un .iso classé (jamais ré-identifié ensuite)
            let id = chosen(identified, item, platform);
            let game_id = insert_game(&tx, &id, item, folder.id, &now)?;
            tx.execute("UPDATE games SET user_locked = 1 WHERE id = ?1", [game_id])?;
            summary.added += 1;
            continue;
        }
        if let Some(mut id) = identified {
            if scanner::is_iso(&item.entry.main.path) {
                if let Some(platform) = iso_choices.platform(item.fingerprint.as_deref()) {
                    // réponse déjà donnée pour ce contenu : appliquée sans reposer la question
                    id.platform_id = platform.to_string();
                    id.method = IdMethod::Manual;
                    id.confidence = 1.0;
                    id.alternatives.clear();
                    let game_id = insert_game(&tx, &id, item, folder.id, &now)?;
                    tx.execute("UPDATE games SET user_locked = 1 WHERE id = ?1", [game_id])?;
                    summary.added += 1;
                    continue;
                }
                if id.confidence < iso::SURE {
                    iso_waiting.push(pending_iso(item, folder, &id));
                    continue;
                }
            }
            if id.needs_review() {
                summary.needs_review += 1;
            }
            insert_game(&tx, &id, item, folder.id, &now)?;
            summary.added += 1;
        }
    }
    let refreshed: Vec<i64> = folders.iter().filter(|f| f.reachable()).map(|f| f.id).collect();
    summary.iso_new = iso::store_scan(&tx, &refreshed, iso_waiting, &iso_choices)?;
    for &file_id in &plan.missing {
        // jeu retiré plus haut : c'était une mise à jour ou un DLC, rattaché désormais à son jeu
        if tx.execute("UPDATE game_files SET status = 'missing' WHERE id = ?1", [file_id])? == 0 {
            continue;
        }
        tx.execute(
            "UPDATE game_files SET status = 'missing' WHERE game_id = ?1 AND role <> 'main'",
            [known_by_id[&file_id].game_id],
        )?;
        summary.missing += 1;
    }
    summary.duplicates = plan.duplicates.len();
    if folder_ids.is_none() {
        purge_deleted(&tx, &folders, &plan.missing, &mut summary)?;
    }

    for f in &folders {
        if f.reachable() {
            tx.execute("UPDATE folders SET last_scan_at = ?2 WHERE id = ?1", params![f.id, now])?;
            tx.execute("DELETE FROM unreadable_files WHERE folder_id = ?1", [f.id])?;
        }
    }
    for (folder_id, path, platform, ext) in &unreadable {
        tx.execute(
            "INSERT OR REPLACE INTO unreadable_files (path, folder_id, platform_id, ext, seen_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![path.to_string_lossy(), folder_id, platform, ext, now],
        )?;
    }
    tx.execute(
        "INSERT INTO scan_runs (started_at, finished_at, added, updated, moved, missing, duplicates, errors)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            now,
            now_iso(),
            summary.added as i64,
            summary.updated as i64,
            summary.moved as i64,
            summary.missing as i64,
            summary.duplicates as i64,
            serde_json::to_string(&summary.errors).unwrap_or_default()
        ],
    )?;
    tx.commit()?;
    on_progress(Progress { phase: "save", done: 1, total: 1, current: None });
    Ok(summary)
}

/// Retire de la base les jeux introuvables dont le fichier a été supprimé, qu'il ait disparu
/// pendant ce scan ou avant. Aucun fichier n'est touché.
fn purge_deleted(tx: &Transaction, folders: &[ScanFolder], newly_missing: &[i64], summary: &mut ScanSummary) -> Result<()> {
    for folder in folders {
        let missing: Vec<(i64, i64, String)> = tx
            .prepare("SELECT id, game_id, path FROM game_files WHERE role = 'main' AND status = 'missing' AND folder_id = ?1")?
            .query_map([folder.id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<std::result::Result<_, _>>()?;
        for (file_id, game_id, path) in missing {
            if !folder.deleted(Path::new(&path)) {
                continue;
            }
            // un jeu garde sa fiche tant qu'un autre de ses fichiers principaux est là
            let others: i64 = tx.query_row(
                "SELECT COUNT(*) FROM game_files WHERE game_id = ?1 AND role = 'main' AND id <> ?2",
                params![game_id, file_id],
                |r| r.get(0),
            )?;
            if others > 0 {
                continue;
            }
            tx.execute("DELETE FROM game_files WHERE game_id = ?1", [game_id])?;
            tx.execute("DELETE FROM games WHERE id = ?1", [game_id])?;
            if folder.single {
                // sa source ne contenait que lui
                iso::drop_folder(tx, folder.id)?;
                tx.execute("DELETE FROM folders WHERE id = ?1", [folder.id])?;
            }
            summary.removed += 1;
            if newly_missing.contains(&file_id) {
                // « introuvables » ne compte que les jeux encore dans la collection
                summary.missing -= 1;
            }
        }
    }
    Ok(())
}

fn file_name(p: &Path) -> Option<String> {
    p.file_name().map(|n| n.to_string_lossy().to_string())
}

fn load_known(conn: &Connection, folders: &[ScanFolder]) -> Result<Vec<(String, KnownRow)>> {
    let mut out = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, game_id, path, size, modified_at, fingerprint, status
         FROM game_files WHERE role = 'main' AND folder_id = ?1",
    )?;
    for f in folders {
        let rows = stmt.query_map([f.id], |r| {
            Ok((
                r.get::<_, String>(2)?,
                KnownRow {
                    id: r.get(0)?,
                    game_id: r.get(1)?,
                    size: r.get(3)?,
                    modified: r.get(4)?,
                    fingerprint: r.get(5)?,
                    missing: r.get::<_, String>(6)? == "missing",
                },
            ))
        })?;
        for row in rows {
            out.push(row?);
        }
    }
    Ok(out)
}

/// Indices de contexte : console du dossier et noms des dossiers parents (du plus proche au plus lointain).
fn identify_item(item: &Item, folder: &ScanFolder) -> Option<Identification> {
    let main = &item.entry.main.path;
    let parents: Vec<String> = main
        .ancestors()
        .skip(1)
        .take(6)
        .filter_map(|a| a.file_name().map(|n| n.to_string_lossy().to_string()))
        .collect();
    let ctx = Context {
        folder_platform: folder.platform_id.as_deref(),
        parent_dirs: parents.iter().map(String::as_str).collect(),
    };
    // jeu en dossier (PS5, PS4, PS3, Xbox Series) : son fichier de description fait foi
    if scanner::folder_game::is_marker(main) {
        return scanner::folder_game::identify(main).map(|f| Identification {
            platform_id: f.platform_id.to_string(),
            title: f.title,
            serial: f.serial,
            region: None,
            disc: None,
            method: if f.described { IdMethod::Header } else { IdMethod::Folder },
            confidence: if f.described { 0.98 } else { 0.8 },
            alternatives: Vec::new(),
        });
    }
    let header = scanner::read_header(header_target(&item.entry));
    identify::identify(main, header.as_ref(), &ctx)
}

/// Pour une feuille (.m3u, .cue, .ccd, .mds), l'en-tête se lit dans la première image de données.
fn header_target(entry: &Entry) -> &Path {
    let ext = scanner::formats::extension_of(&entry.main.path);
    if matches!(ext.as_deref(), Some(".m3u") | Some(".cue") | Some(".ccd") | Some(".mds")) {
        if let Some(part) = entry.parts.iter().find(|p| {
            matches!(
                scanner::formats::extension_of(&p.path).as_deref(),
                Some(".bin") | Some(".iso") | Some(".img") | Some(".mdf") | Some(".chd")
            )
        }) {
            return &part.path;
        }
    }
    &entry.main.path
}

/// « .iso » à la console incertaine : mis en attente avec, si possible, une
/// présélection (nom d'un dossier parent, sinon indice lu dans l'image).
fn pending_iso(item: &Item, folder: &ScanFolder, id: &Identification) -> iso::PendingIso {
    let main = &item.entry.main;
    let (guess, guess_source) = if !id.needs_review() {
        (Some(id.platform_id.clone()), Some("folder"))
    } else if let Some(hint) = scanner::iso_hint(&main.path) {
        (Some(hint.to_string()), Some("header"))
    } else {
        (None, None)
    };
    iso::PendingIso {
        path: main.path.to_string_lossy().to_string(),
        folder_id: folder.id,
        size: main.size as i64,
        modified: main.modified,
        fingerprint: item.fingerprint.clone(),
        title: id.title.clone(),
        serial: id.serial.clone(),
        region: id.region.map(|r| r.as_str().to_string()),
        disc: id.disc,
        guess,
        guess_source: guess_source.map(str::to_string),
        ignored: false,
    }
}

fn insert_game(tx: &Transaction, id: &Identification, item: &Item, folder_id: i64, now: &str) -> Result<i64> {
    tx.execute(
        "INSERT INTO games (platform_id, title, sort_title, serial, region, added_at, id_method, id_confidence, id_alternatives)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            id.platform_id,
            id.title,
            repo::sort_title(&id.title),
            id.serial,
            id.region.map(|r| r.as_str()),
            now,
            id.method.as_str(),
            ((id.confidence as f64) * 100.0).round() / 100.0,
            alternatives_json(id),
        ],
    )?;
    let game_id = tx.last_insert_rowid();
    let main = &item.entry.main;
    tx.execute(
        "INSERT INTO game_files (game_id, folder_id, path, size, modified_at, fingerprint, role, disc_number, last_seen_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'main', ?7, ?8)",
        params![game_id, folder_id, main.path.to_string_lossy(), main.size as i64, main.modified, item.fingerprint, id.disc, now],
    )?;
    replace_parts(tx, game_id, item, folder_id, now)?;
    Ok(game_id)
}

fn alternatives_json(id: &Identification) -> Option<String> {
    (!id.alternatives.is_empty()).then(|| serde_json::to_string(&id.alternatives).unwrap_or_default())
}

fn update_main_file(tx: &Transaction, file_id: i64, item: &Item, folder_id: i64, now: &str) -> Result<()> {
    let main = &item.entry.main;
    tx.execute(
        "UPDATE game_files SET folder_id = ?2, size = ?3, modified_at = ?4, fingerprint = ?5,
                status = 'present', last_seen_at = ?6
         WHERE id = ?1",
        params![file_id, folder_id, main.size as i64, main.modified, item.fingerprint, now],
    )?;
    Ok(())
}

/// Les fichiers rattachés (pistes, disques) sont réécrits à chaque scan.
fn replace_parts(tx: &Transaction, game_id: i64, item: &Item, folder_id: i64, now: &str) -> Result<()> {
    tx.execute("DELETE FROM game_files WHERE game_id = ?1 AND role <> 'main'", [game_id])?;
    for part in &item.entry.parts {
        let role = part_role(part);
        // Un fichier peut déjà être enregistré ailleurs comme jeu principal : on ne le duplique pas.
        let taken: Option<i64> = tx
            .query_row("SELECT id FROM game_files WHERE path = ?1", [part.path.to_string_lossy()], |r| r.get(0))
            .optional()?;
        if taken.is_some() {
            continue;
        }
        tx.execute(
            "INSERT INTO game_files (game_id, folder_id, path, size, modified_at, role, last_seen_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![game_id, folder_id, part.path.to_string_lossy(), part.size as i64, part.modified, role, now],
        )?;
    }
    for (addon_folder, addon) in &item.addons {
        // mise à jour ou DLC enregistré auparavant comme un jeu à part : ce jeu en trop est retiré
        for path in addon.absorbed.iter().chain(std::iter::once(&addon.file.path)) {
            let stale: Option<i64> = tx
                .query_row(
                    "SELECT game_id FROM game_files WHERE path = ?1 AND role = 'main' AND game_id <> ?2",
                    params![path.to_string_lossy(), game_id],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(stale) = stale {
                tx.execute("DELETE FROM game_files WHERE game_id = ?1", [stale])?;
                tx.execute("DELETE FROM games WHERE id = ?1", [stale])?;
            }
        }
        let file = &addon.file;
        let taken: Option<i64> = tx
            .query_row("SELECT id FROM game_files WHERE path = ?1", [file.path.to_string_lossy()], |r| r.get(0))
            .optional()?;
        if taken.is_some() {
            continue;
        }
        tx.execute(
            "INSERT INTO game_files (game_id, folder_id, path, size, modified_at, role, last_seen_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![game_id, addon_folder, file.path.to_string_lossy(), file.size as i64, file.modified, addon.info.kind.role(), now],
        )?;
    }
    Ok(())
}

/// Rattache chaque mise à jour ou DLC au jeu de même identifiant de base. Un contenu sans son jeu
/// dans la collection n'est pas un jeu : il est laissé de côté.
fn attach_addons(items: &mut [Item], addons: Vec<(i64, scanner::addons::Addon)>) {
    if addons.is_empty() {
        return;
    }
    let mut by_base: HashMap<u64, usize> = HashMap::new();
    for (i, item) in items.iter().enumerate() {
        if let Some(id) = scanner::addons::base_id(&item.entry) {
            by_base.entry(id).or_insert(i);
        }
    }
    for (folder_id, addon) in addons {
        if let Some(&i) = by_base.get(&addon.info.base_id) {
            items[i].addons.push((folder_id, addon));
        }
    }
}

fn part_role(part: &FoundFile) -> &'static str {
    match scanner::formats::extension_of(&part.path).as_deref() {
        Some(".cue") | Some(".chd") | Some(".iso") => "disc",
        _ => "track",
    }
}

/// Ré-identifie un jeu existant (fichier modifié ou console du dossier changée),
/// sauf s'il a été corrigé à la main. Renvoie true si quelque chose a changé.
fn reidentify(tx: &Transaction, game_id: i64, item: &Item, folder: &ScanFolder) -> Result<bool> {
    let locked: bool = tx.query_row("SELECT user_locked FROM games WHERE id = ?1", [game_id], |r| r.get(0))?;
    if locked {
        return Ok(false);
    }
    let Some(id) = identify_item(item, folder) else { return Ok(false) };
    let n = tx.execute(
        "UPDATE games SET platform_id = ?2, title = ?3, sort_title = ?4, serial = ?5, region = ?6,
                id_method = ?7, id_confidence = ?8, id_alternatives = ?9
         WHERE id = ?1 AND (platform_id IS NOT ?2 OR title IS NOT ?3 OR serial IS NOT ?5 OR region IS NOT ?6
                            OR id_method IS NOT ?7 OR id_confidence IS NOT ?8)",
        params![
            game_id,
            id.platform_id,
            id.title,
            repo::sort_title(&id.title),
            id.serial,
            id.region.map(|r| r.as_str()),
            id.method.as_str(),
            ((id.confidence as f64) * 100.0).round() / 100.0,
            alternatives_json(&id),
        ],
    )?;
    Ok(n > 0)
}

// ——— « Ajouter un jeu » : un fichier à la fois ———

/// Jeu ajouté à la main : son entrée, lue dans son dossier (une .cue y retrouve ses .bin, une .m3u
/// ses disques) sans prendre les autres jeux qui s'y trouvent.
fn single_entry(file: &Path) -> Option<Entry> {
    let parent = file.parent()?;
    let key = path_key(&file.to_string_lossy());
    let same = |f: &FoundFile| path_key(&f.path.to_string_lossy()) == key;
    scanner::accept(walk::group(walk::collect_all(parent, false).files))
        .into_iter()
        .find(|e| same(&e.main) || e.parts.iter().any(same))
}

/// Identification d'un jeu dont l'utilisateur a choisi la console : ce que le fichier dit de lui
/// (titre, identifiant, région), sinon ce que dit son nom, rangé dans cette console.
fn chosen(id: Option<Identification>, item: &Item, platform: &str) -> Identification {
    let mut id = id.unwrap_or_else(|| {
        let stem = item.entry.main.path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        let name = scanner::filename::parse(&stem);
        Identification {
            platform_id: String::new(),
            title: if name.title.is_empty() { stem } else { name.title },
            serial: name.serial,
            region: name.region,
            disc: name.disc,
            method: IdMethod::Manual,
            confidence: 1.0,
            alternatives: Vec::new(),
        }
    });
    id.platform_id = platform.to_string();
    id.method = IdMethod::Manual;
    id.confidence = 1.0;
    id.alternatives.clear();
    id
}

/// Ce qu'iBox sait d'un fichier qu'on veut ajouter à la main, avant de l'ajouter.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    /// « game » (fichier de jeu), « pc » (programme), « folder » (dossier), « included » (dans un
    /// dossier suivi, pas encore lu), « known » (déjà dans la collection), « unknown ».
    pub kind: &'static str,
    pub path: String,
    pub title: String,
    pub size: i64,
    /// Console la plus probable (« game »), ou celle du jeu (« known »).
    pub platform_id: Option<String>,
    /// iBox est sûr de la console : le jeu s'ajoute sans question.
    pub sure: bool,
    /// Consoles possibles pour ce format, la plus probable d'abord.
    pub candidates: Vec<String>,
    pub game_id: Option<i64>,
    /// Dossier suivi qui contient le fichier (« included »).
    pub folder_id: Option<i64>,
    pub folder_path: Option<String>,
}

/// Le fichier est-il un programme (jeu PC) plutôt qu'un jeu de console ?
fn is_program(file: &Path, ext: &str, rom_ext: bool) -> bool {
    if cfg!(unix) {
        !rom_ext && crate::launcher::repo::validate_exe(&file.to_string_lossy()).is_ok()
    } else {
        matches!(ext, ".exe" | ".bat" | ".cmd")
    }
}

/// Jeu de la collection dont un fichier a l'un de ces chemins.
fn game_of_paths(conn: &Connection, keys: &[String]) -> Result<Option<i64>> {
    let mut stmt = conn.prepare("SELECT game_id, path FROM game_files")?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
    for row in rows {
        let (id, path) = row?;
        if keys.contains(&path_key(&path)) {
            return Ok(Some(id));
        }
    }
    Ok(None)
}

/// Examine un fichier choisi par l'utilisateur, en lecture seule : est-ce un jeu, de quelle console,
/// et iBox en est-il sûr ? Même règle que l'actualisation : ce qu'elle ajouterait sans question
/// s'ajoute sans question ; un format partagé par plusieurs consoles (.iso sans en-tête reconnu,
/// .bin, .chd…) se demande.
pub fn probe(conn: &Connection, path: &str) -> Result<Probe> {
    let p = Path::new(path);
    let shown = repo::display_path(p);
    let name = |q: &Path| q.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let mut out = Probe {
        kind: "unknown",
        path: shown.clone(),
        title: p.file_stem().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
        size: 0,
        platform_id: None,
        sure: false,
        candidates: Vec::new(),
        game_id: None,
        folder_id: None,
        folder_path: None,
    };
    if p.is_dir() {
        out.kind = "folder";
        out.title = name(p);
        return Ok(out);
    }
    let meta = std::fs::metadata(p).map_err(|_| LibraryError::FileNotFound(path.into()))?;
    if !meta.is_file() {
        return Err(LibraryError::FileNotFound(path.into()));
    }
    out.size = meta.len() as i64;
    let file = PathBuf::from(&shown);
    let ext = scanner::formats::extension_of(&file).unwrap_or_default();
    let rom_ext = !scanner::formats::platforms_for_extension(&ext).is_empty();
    if is_program(&file, &ext, rom_ext) {
        out.kind = "pc";
        return Ok(out);
    }
    let entry = single_entry(&file);

    // déjà dans la collection (lui, ou la feuille .cue / .m3u qui le réunit) ?
    let mut keys = vec![path_key(&shown)];
    if let Some(e) = &entry {
        keys.push(path_key(&e.main.path.to_string_lossy()));
    }
    if let Some(id) = game_of_paths(conn, &keys)? {
        let (title, platform): (String, String) =
            conn.query_row("SELECT title, platform_id FROM games WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        out.kind = "known";
        out.game_id = Some(id);
        out.title = title;
        out.platform_id = Some(platform);
        return Ok(out);
    }
    // dans un dossier suivi : c'est lui qu'il faut actualiser
    if let Some(f) = repo::list_folders(conn)?
        .into_iter()
        .find(|f| !f.single && keys[0].starts_with(&format!("{}/", path_key(&f.path))))
    {
        out.kind = "included";
        out.folder_id = Some(f.id);
        out.folder_path = Some(f.path);
        return Ok(out);
    }
    let Some(entry) = entry else { return Ok(out) };

    let item = Item { entry, folder: 0, fingerprint: None, changed: true, addons: Vec::new() };
    let source = ScanFolder { id: 0, root: file, platform_id: None, reidentify: false, single: true };
    let id = identify_item(&item, &source);
    let main = &item.entry.main.path;
    let mut candidates: Vec<String> = Vec::new();
    if let Some(id) = &id {
        candidates.push(id.platform_id.clone());
        candidates.extend(id.alternatives.iter().cloned());
    }
    let main_ext = scanner::formats::extension_of(main).unwrap_or_default();
    for c in scanner::formats::platforms_for_extension(&main_ext) {
        if !candidates.iter().any(|x| x == c) {
            candidates.push(c.to_string());
        }
    }
    if candidates.is_empty() {
        return Ok(out);
    }
    out.kind = "game";
    if let Some(id) = id {
        out.sure = !id.needs_review() && (!scanner::is_iso(main) || id.confidence >= iso::SURE);
        out.title = id.title;
        out.platform_id = Some(id.platform_id);
    }
    out.candidates = candidates;
    Ok(out)
}

/// Jeu ajouté à la main.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    pub game_id: i64,
    pub folder_id: i64,
    pub title: String,
    pub platform_id: String,
}

/// Ajoute un seul jeu à la collection : enregistre sa source (`repo::add_single`) puis l'actualise,
/// elle seule. `platform_id` : la console choisie par l'utilisateur quand iBox avait un doute.
/// Si rien n'a pu être ajouté, la source ne reste pas dans la collection.
pub fn add_file(conn: &mut Connection, path: &str, platform_id: Option<&str>, cancel: &AtomicBool) -> Result<Added> {
    let source = repo::add_single(conn, path, platform_id)?;
    let fresh = source.game_count == 0;
    let scanned = scan(conn, Some(&[source.id]), cancel, |_| {});
    let game: Option<(i64, String, String)> = conn
        .query_row(
            "SELECT g.id, g.title, g.platform_id FROM games g JOIN game_files f ON f.game_id = g.id
             WHERE f.folder_id = ?1 AND f.role = 'main' LIMIT 1",
            [source.id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    if let Some((game_id, title, platform_id)) = game {
        scanned?;
        return Ok(Added { game_id, folder_id: source.id, title, platform_id });
    }
    if fresh {
        repo::remove_folder(conn, source.id)?;
    }
    // un .iso à la console incertaine attendait une réponse : c'est à l'appelant de la donner
    if scanned?.iso_new > 0 {
        return Err(LibraryError::ConsoleNeeded);
    }
    Err(LibraryError::NotAGame)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use std::fs;

    #[test]
    fn ajouter_un_jeu_seul_sans_prendre_ses_voisins() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        fs::write(root.join("Advance Wars (Europe).gba"), b"rom").unwrap();
        fs::write(root.join("Autre jeu (Europe).gba"), b"rom2").unwrap();
        let file = root.join("Advance Wars (Europe).gba");
        let mut conn = db::open_in_memory().unwrap();

        // examen : un jeu Game Boy Advance, sans question
        let p = probe(&conn, file.to_str().unwrap()).unwrap();
        assert_eq!((p.kind, p.platform_id.as_deref(), p.sure, p.title.as_str()), ("game", Some("gba"), true, "Advance Wars"));

        let added = add_file(&mut conn, file.to_str().unwrap(), None, &AtomicBool::new(false)).unwrap();
        assert_eq!((added.title.as_str(), added.platform_id.as_str()), ("Advance Wars", "gba"));
        let g = games(&conn);
        assert_eq!(g.len(), 1, "le voisin du même dossier n'est pas ajouté");
        let source = repo::get_folder(&conn, added.folder_id).unwrap();
        assert!(source.single && source.available && source.game_count == 1);

        // déjà dans la collection : dit, pas ajouté deux fois
        let again = probe(&conn, file.to_str().unwrap()).unwrap();
        assert_eq!((again.kind, again.game_id), ("known", Some(added.game_id)));
        add_file(&mut conn, file.to_str().unwrap(), None, &AtomicBool::new(false)).unwrap();
        assert_eq!(games(&conn).len(), 1);

        // actualisation générale : rien ne change, puis le fichier disparaît
        let s = run(&mut conn);
        assert_eq!((s.added, s.unchanged, s.missing), (0, 1, 0));
        fs::remove_file(&file).unwrap();
        let s = run(&mut conn);
        assert_eq!((s.added, s.missing, s.removed, s.errors.len()), (0, 0, 1, 0));
        assert!(games(&conn).is_empty());
        assert!(repo::get_folder(&conn, added.folder_id).is_err(), "sa source part avec lui");
    }

    #[test]
    fn ajouter_un_jeu_dont_la_console_est_a_preciser() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("Jeu mystere.iso");
        fs::write(&file, vec![0u8; 0x10000]).unwrap();
        let mut conn = db::open_in_memory().unwrap();

        let p = probe(&conn, file.to_str().unwrap()).unwrap();
        assert_eq!((p.kind, p.sure), ("game", false));
        assert!(p.candidates.iter().any(|c| c == "ps2") && p.candidates.iter().any(|c| c == "gamecube"));

        // sans console : rien n'est ajouté, et aucune source ni question ne reste en suspens
        let err = add_file(&mut conn, file.to_str().unwrap(), None, &AtomicBool::new(false)).unwrap_err();
        assert!(matches!(err, LibraryError::ConsoleNeeded), "{err}");
        assert!(repo::list_folders(&conn).unwrap().is_empty() && iso::pending(&conn).unwrap().is_empty());

        // console choisie : elle fait foi, et le reste après une actualisation
        let added = add_file(&mut conn, file.to_str().unwrap(), Some("ps2"), &AtomicBool::new(false)).unwrap();
        assert_eq!(added.platform_id, "ps2");
        run(&mut conn);
        let g = games(&conn);
        assert_eq!((g.len(), g[0].platform_id.as_str(), g[0].id_method.as_str()), (1, "ps2", "manual"));
        let locked: bool = conn.query_row("SELECT user_locked FROM games WHERE id = ?1", [added.game_id], |r| r.get(0)).unwrap();
        assert!(locked);
    }

    #[test]
    fn examen_d_un_fichier_dossier_suivi_programme_inconnu() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        fs::create_dir_all(root.join("Suivi")).unwrap();
        fs::write(root.join("Suivi/Zelda (Europe).iso"), gc_iso(b"GZLP01", "ZELDA")).unwrap();
        fs::write(root.join("notes.txt"), b"pas un jeu").unwrap();
        fs::write(root.join("jeu.exe"), b"MZ").unwrap();
        let mut conn = db::open_in_memory().unwrap();
        let suivi = repo::add_folder(&conn, root.join("Suivi").to_str().unwrap(), None).unwrap();

        // un dossier, un fichier qui n'est pas un jeu
        assert_eq!(probe(&conn, root.to_str().unwrap()).unwrap().kind, "folder");
        assert_eq!(probe(&conn, root.join("notes.txt").to_str().unwrap()).unwrap().kind, "unknown");
        assert!(matches!(add_file(&mut conn, root.join("notes.txt").to_str().unwrap(), None, &AtomicBool::new(false)), Err(LibraryError::NotAGame)));
        assert_eq!(repo::list_folders(&conn).unwrap().len(), 1);
        if cfg!(windows) {
            assert_eq!(probe(&conn, root.join("jeu.exe").to_str().unwrap()).unwrap().kind, "pc");
        }

        // dans un dossier suivi : pas de source en double, c'est le dossier qu'on actualise
        let inside = root.join("Suivi/Zelda (Europe).iso");
        let p = probe(&conn, inside.to_str().unwrap()).unwrap();
        assert_eq!((p.kind, p.folder_id), ("included", Some(suivi.id)));
        assert!(matches!(repo::add_single(&conn, inside.to_str().unwrap(), None), Err(LibraryError::FileInFolder(_))));
        run(&mut conn);
        assert_eq!(probe(&conn, inside.to_str().unwrap()).unwrap().kind, "known");

        // en-tête reconnu : la console est sûre, même pour un .iso
        let seul = root.join("Wind Waker.iso");
        fs::write(&seul, gc_iso(b"GZLE01", "ZELDA")).unwrap();
        let p = probe(&conn, seul.to_str().unwrap()).unwrap();
        assert_eq!((p.kind, p.platform_id.as_deref(), p.sure), ("game", Some("gamecube"), true));
    }

    #[test]
    fn un_dossier_ajoute_ensuite_reprend_les_jeux_ajoutes_un_par_un() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        fs::write(root.join("Advance Wars (Europe).gba"), b"rom").unwrap();
        fs::write(root.join("Autre jeu (Europe).gba"), b"rom2").unwrap();
        let mut conn = db::open_in_memory().unwrap();
        let added = add_file(&mut conn, root.join("Advance Wars (Europe).gba").to_str().unwrap(), None, &AtomicBool::new(false)).unwrap();
        repo::set_favorite(&conn, added.game_id, true).unwrap();

        let folder = repo::add_folder(&conn, root.to_str().unwrap(), None).unwrap();
        let sources = repo::list_folders(&conn).unwrap();
        assert_eq!((sources.len(), sources[0].id, sources[0].single), (1, folder.id, false));
        let s = run(&mut conn);
        assert_eq!((s.added, s.duplicates), (1, 0), "seul le voisin est nouveau");
        let g = games(&conn);
        assert_eq!(g.len(), 2);
        assert!(g.iter().find(|g| g.id == added.game_id).unwrap().favorite, "même jeu, favori gardé");
    }

    #[test]
    fn mises_a_jour_et_dlc_rattaches_a_leur_jeu() {
        use crate::scanner::addons::tests::{meta, nsp_bytes, tmd_bytes};
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        // chemins tels que le parcours les écrit (séparateur du système)
        let put = |rel: &str, content: &[u8]| {
            let p = root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, content).unwrap();
            p
        };
        // Wii U : jeu en dossier, mise à jour, DLC décrypté, DLC chiffré
        put("Wii U/BotW/code/U-King.rpx", b"jeu");
        put("Wii U/BotW/meta/meta.xml", meta("00050000101C9400", 0).as_bytes());
        put("Wii U/BotW Update/code/U-King.rpx", b"maj");
        put("Wii U/BotW Update/meta/meta.xml", meta("0005000E101C9400", 208).as_bytes());
        put("Wii U/BotW DLC/meta/meta.xml", meta("0005000C101C9400", 80).as_bytes());
        put("Wii U/BotW DLC/content/0010/x.bin", b"x");
        put("Wii U/BotW DLC NUS/title.tmd", &tmd_bytes(0x0005_000C_101C_9400, 80));
        // Switch : jeu, mise à jour, DLC ; et un DLC dont le jeu n'est pas là
        put("Switch/BotW.nsp", &nsp_bytes("01007EF00011E000"));
        put("Switch/BotW Update [v65536].nsp", &nsp_bytes("01007EF00011E800"));
        put("Switch/BotW DLC.nsp", &nsp_bytes("01007EF00011F001"));
        put("Switch/Autre DLC.nsp", &nsp_bytes("0100AAAA0000B001"));

        let mut conn = db::open_in_memory().unwrap();
        let folder = repo::add_folder(&conn, root.to_str().unwrap(), None).unwrap();
        // avant cette version, la mise à jour Wii U était un jeu à part. Son chemin part du dossier
        // tel qu'iBox l'a enregistré (forme réelle) : sur la machine de GitHub, le dossier temporaire
        // s'écrit aussi en nom court (RUNNER~1), que le scan ne reprendrait pas
        let update_rpx = std::path::Path::new(&folder.path).join(["Wii U", "BotW Update", "code", "U-King.rpx"].iter().collect::<std::path::PathBuf>());
        conn.execute("INSERT INTO games (platform_id, title, sort_title, added_at, id_method, id_confidence) VALUES ('wiiu', 'U-King', 'u-king', 'x', 'filename', 0.5)", []).unwrap();
        let stale = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO game_files (game_id, folder_id, path, size, role, last_seen_at) VALUES (?1, ?2, ?3, 3, 'main', 'x')",
            params![stale, folder.id, update_rpx.to_string_lossy()],
        )
        .unwrap();

        let s = run(&mut conn);
        let g = games(&conn);
        assert_eq!(g.len(), 2, "un jeu Wii U et un jeu Switch : {:?}", g.iter().map(|g| &g.title).collect::<Vec<_>>());
        assert!(g.iter().all(|x| x.id != stale), "l'ancienne fiche de la mise à jour est retirée");
        assert_eq!(s.missing, 0, "rien d'introuvable");
        let roles = |conn: &Connection, platform: &str| -> Vec<String> {
            let id = g.iter().find(|x| x.platform_id == platform).unwrap().id;
            conn.prepare("SELECT role FROM game_files WHERE game_id = ?1 ORDER BY role").unwrap().query_map([id], |r| r.get(0)).unwrap().flatten().collect()
        };
        assert_eq!(roles(&conn, "wiiu"), vec!["dlc", "dlc", "main", "update"]);
        assert_eq!(roles(&conn, "switch"), vec!["dlc", "main", "update"]);

        // rescan : rien ne bouge, rien n'est dupliqué
        let s = run(&mut conn);
        assert_eq!((s.added, s.missing, games(&conn).len()), (0, 0, 2));
        assert_eq!(roles(&conn, "switch"), vec!["dlc", "main", "update"]);
    }

    fn gc_iso(id: &[u8; 6], title: &str) -> Vec<u8> {
        let mut h = vec![0u8; 0x2000];
        h[..6].copy_from_slice(id);
        h[0x1C..0x20].copy_from_slice(&0xC233_9F3Du32.to_be_bytes());
        h[0x20..0x20 + title.len()].copy_from_slice(title.as_bytes());
        h
    }

    fn run(conn: &mut Connection) -> ScanSummary {
        scan(conn, None, &AtomicBool::new(false), |_| {}).unwrap()
    }

    fn games(conn: &Connection) -> Vec<repo::GameRow> {
        repo::list_games(conn).unwrap()
    }

    #[test]
    fn cycle_complet_ajout_deplacement_doublon_disparition() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        fs::create_dir_all(root.join("GameCube")).unwrap();
        fs::create_dir_all(root.join("GBA")).unwrap();
        fs::write(root.join("GameCube/Zelda (Europe).iso"), gc_iso(b"GZLP01", "ZELDA")).unwrap();
        fs::write(root.join("GBA/Advance Wars (Europe).gba"), b"rom").unwrap();
        fs::write(root.join("notes.txt"), b"pas un jeu").unwrap();

        let mut conn = db::open_in_memory().unwrap();
        repo::add_folder(&conn, root.to_str().unwrap(), None).unwrap();

        // 1er scan : deux jeux
        let s = run(&mut conn);
        assert_eq!((s.added, s.files), (2, 2));
        let g = games(&conn);
        let zelda = g.iter().find(|g| g.title == "Zelda").unwrap();
        assert_eq!((zelda.platform_id.as_str(), zelda.serial.as_deref(), zelda.id_method.as_str()), ("gamecube", Some("GZLP01"), "header"));
        assert_eq!(zelda.region.as_deref(), Some("PAL"));
        repo::set_favorite(&conn, zelda.id, true).unwrap();

        // Rescan sans changement
        let s = run(&mut conn);
        assert_eq!((s.added, s.unchanged, s.missing), (0, 2, 0));

        // Déplacement + renommage : même jeu, favori conservé
        fs::create_dir_all(root.join("Archives")).unwrap();
        fs::rename(root.join("GameCube/Zelda (Europe).iso"), root.join("Archives/Wind Waker.iso")).unwrap();
        let s = run(&mut conn);
        assert_eq!((s.moved, s.added, s.missing), (1, 0, 0));
        let moved = games(&conn).into_iter().find(|g| g.id == zelda.id).unwrap();
        assert!(moved.favorite && moved.file_path.ends_with("Wind Waker.iso"));

        // Doublon
        fs::copy(root.join("Archives/Wind Waker.iso"), root.join("GameCube/copie.iso")).unwrap();
        let s = run(&mut conn);
        assert_eq!((s.added, s.duplicates), (1, 1));
        assert_eq!(games(&conn).iter().filter(|g| g.duplicate).count(), 2);

        // Disparition, dossier seul actualisé : marqué introuvable, pas effacé
        fs::remove_file(root.join("GBA/Advance Wars (Europe).gba")).unwrap();
        let ids: Vec<i64> = repo::list_folders(&conn).unwrap().iter().map(|f| f.id).collect();
        let s = scan(&mut conn, Some(&ids), &AtomicBool::new(false), |_| {}).unwrap();
        assert_eq!((s.missing, s.removed), (1, 0));
        let aw = games(&conn).into_iter().find(|g| g.title == "Advance Wars").unwrap();
        assert_eq!(aw.status, "missing");

        // Réapparition
        fs::write(root.join("GBA/Advance Wars (Europe).gba"), b"rom").unwrap();
        let s = run(&mut conn);
        assert_eq!(s.reappeared, 1);
        assert_eq!(games(&conn).iter().filter(|g| g.status == "missing").count(), 0);

        // Toute la collection actualisée : le jeu supprimé est retiré, même déjà introuvable avant
        fs::remove_file(root.join("GBA/Advance Wars (Europe).gba")).unwrap();
        scan(&mut conn, Some(&ids), &AtomicBool::new(false), |_| {}).unwrap();
        fs::remove_file(root.join("GameCube/copie.iso")).unwrap();
        let s = run(&mut conn);
        assert_eq!((s.missing, s.removed), (0, 2));
        let left = games(&conn);
        assert_eq!(left.len(), 1);
        assert!(left[0].id == zelda.id && left[0].favorite);
        assert_eq!(run(&mut conn).removed, 0);
    }

    /// PS5, PS4 et Xbox Series en dossiers synthétiques (aucun contenu réel) : un dossier = un jeu,
    /// la mise à jour rejoint le jeu, les DLC et l'intérieur des jeux ne sont pas parcourus.
    #[test]
    fn jeux_en_dossier_ps5_ps4_xbox_series() {
        use crate::scanner::folder_game::tests::{ps4_game, ps5_game, xbox_game};
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let param = |id: &str, version: &str, fr: &str| {
            format!(r#"{{"applicationCategoryType":0,"titleId":"{id}","contentVersion":"{version}","localizedParameters":{{"defaultLanguage":"en-US","en-US":{{"titleName":"Test {id}"}},"fr-FR":{{"titleName":"{fr}"}}}}}}"#)
        };
        crate::scanner::folder_game::set_language("fr");
        let base = ps5_game(&root.join("PS5/Astro Bot [PPSA99901]"), &param("PPSA99901", "01.000.000", "Jeu d'essai"));
        // milliers de fichiers dans un vrai jeu : ici, un faux disque et un jeu imbriqué, jamais lus
        fs::write(root.join("PS5/Astro Bot [PPSA99901]/data.iso"), b"x").unwrap();
        ps5_game(&root.join("PS5/Astro Bot [PPSA99901]/inner"), &param("PPSA99999", "01.000.000", "Intérieur"));
        let update = ps5_game(&root.join("PS5/Astro Bot Update"), &param("PPSA99901", "01.010.000", "Jeu d'essai"));
        let dlc = root.join("PS5/DLC/Pack");
        fs::create_dir_all(dlc.join("sce_sys")).unwrap();
        fs::write(dlc.join("sce_sys/param.json"), r#"{"contentId":"IV0000-PPSA99901_00-EXTRAPACK0000000"}"#).unwrap();
        fs::write(dlc.join("bonus.bin"), b"x").unwrap();
        ps5_game(&root.join("PS5/Jeux/Sous-dossier/Ghost é"), &param("PPSA99902", "01.000.000", "Fantôme"));
        fs::write(root.join("PS5/Autre jeu [PPSA99903].zar"), b"zar").unwrap();
        fs::write(root.join("PS5/paquet.ffpkg"), b"x").unwrap();
        fs::write(root.join("PS5/paquet.pkg"), b"\x7FCNTxxxx").unwrap();
        ps4_game(&root.join("PS4/Jeu PS4"), "Jeu PS4", "CUSA99901", "01.00", "gd");
        let ps3 = crate::scanner::folder_game::tests::ps3_game(&root.join("PS3/Jeu PS3 [BLUS30443]"), true, "Jeu PS3", "BLUS30443", "DG");
        crate::scanner::folder_game::tests::ps3_game(&root.join("PS3/BLUS30443"), false, "Jeu PS3", "BLUS30443", "GD");
        xbox_game(&root.join("Xbox/Super Test"), "Scarlett");
        xbox_game(&root.join("Xbox/Jeu One"), "XboxOne");
        fs::write(root.join("Xbox/jeu.msixvc"), b"x").unwrap();

        let mut conn = db::open_in_memory().unwrap();
        repo::add_folder(&conn, root.to_str().unwrap(), None).unwrap();
        let s = run(&mut conn);
        assert!(s.errors.is_empty(), "{:?}", s.errors);
        let g = games(&conn);
        let mut found: Vec<(String, String, Option<String>)> = g.iter().map(|g| (g.platform_id.clone(), g.title.clone(), g.serial.clone())).collect();
        found.sort();
        assert_eq!(
            found,
            vec![
                ("ps3".into(), "Jeu PS3".into(), Some("BLUS30443".into())),
                ("ps4".into(), "Jeu PS4".into(), Some("CUSA99901".into())),
                ("ps5".into(), "Autre jeu".into(), Some("PPSA99903".into())),
                ("ps5".into(), "Fantôme".into(), Some("PPSA99902".into())),
                ("ps5".into(), "Jeu d'essai".into(), Some("PPSA99901".into())),
                ("xboxseries".into(), "Super Test Game".into(), Some("7952987A".into())),
            ]
        );
        // le jeu et sa mise à jour : un seul jeu, lancé depuis la version la plus récente
        let astro = g.iter().find(|g| g.serial.as_deref() == Some("PPSA99901")).unwrap();
        // chemins comparés sous leur forme réelle : sur la machine de GitHub, le dossier temporaire
        // s'écrit aussi en nom court (RUNNER~1) et avec des « / » mêlés aux « \ »
        let canon = |p: &std::path::Path| fs::canonicalize(p).unwrap();
        assert_eq!(canon(std::path::Path::new(&astro.file_path)), canon(&update));
        let parts: Vec<String> = conn.prepare("SELECT path FROM game_files WHERE game_id = ?1 AND role <> 'main'").unwrap().query_map([astro.id], |r| r.get(0)).unwrap().flatten().collect();
        assert_eq!(parts.iter().map(|p| canon(std::path::Path::new(p))).collect::<Vec<_>>(), vec![canon(&base)]);
        // formats non lisibles : repérés, jamais ajoutés
        let unread: i64 = conn.query_row("SELECT count(*) FROM unreadable_files", [], |r| r.get(0)).unwrap();
        assert_eq!(unread, 3);
        // PS3 : RPCS3 reçoit l'EBOOT.BIN de la copie de disque
        let jeu_ps3 = g.iter().find(|g| g.platform_id == "ps3").unwrap();
        assert_eq!(canon(std::path::Path::new(&jeu_ps3.file_path)), canon(&ps3));
        // second scan : rien ne bouge
        let s = run(&mut conn);
        assert_eq!((s.added, s.unchanged, s.missing), (0, 6, 0));
        // mise à jour copiée APRÈS le premier scan : même jeu, jamais un doublon ni « introuvable »
        let ghost = ps5_game(&root.join("PS5/Jeux/Sous-dossier/Ghost é"), &param("PPSA99902", "01.000.000", "Fantôme"));
        repo::set_favorite(&conn, g.iter().find(|g| g.serial.as_deref() == Some("PPSA99902")).unwrap().id, true).unwrap();
        let ghost_update = ps5_game(&root.join("PS5/Ghost MAJ"), &param("PPSA99902", "01.050.000", "Fantôme"));
        let s = run(&mut conn);
        assert_eq!((s.added, s.missing, s.moved), (0, 0, 1));
        let ghosts: Vec<_> = games(&conn).into_iter().filter(|g| g.serial.as_deref() == Some("PPSA99902")).collect();
        assert_eq!(ghosts.len(), 1);
        assert!(ghosts[0].favorite && ghosts[0].status == "present");
        assert_eq!(canon(std::path::Path::new(&ghosts[0].file_path)), canon(&ghost_update));
        let _ = ghost;
        let s = run(&mut conn);
        assert_eq!((s.added, s.missing), (0, 0));
        // dossier du jeu renommé : même jeu (empreinte du fichier repère)
        fs::rename(root.join("PS4/Jeu PS4"), root.join("PS4/Jeu PS4 renommé")).unwrap();
        let s = run(&mut conn);
        assert_eq!((s.moved, s.added, s.missing), (1, 0, 0));
        // jeu supprimé du disque : retiré
        fs::remove_dir_all(root.join("Xbox/Super Test")).unwrap();
        let s = run(&mut conn);
        assert_eq!((s.missing, s.removed), (0, 1));
        assert_eq!(fs::read(root.join("PS5/paquet.ffpkg")).unwrap(), b"x", "lecture seule");
    }

    #[test]
    fn correction_manuelle_conservee_et_console_du_dossier_appliquee() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("Okami.iso"), vec![1u8; 4096]).unwrap();
        fs::write(tmp.path().join("Mystere.iso"), vec![2u8; 4096]).unwrap();
        let mut conn = db::open_in_memory().unwrap();
        let folder = repo::add_folder(&conn, tmp.path().to_str().unwrap(), None).unwrap();

        let s = run(&mut conn);
        assert_eq!((s.iso_new, s.added, s.needs_review), (2, 0, 0), "un .iso illisible sans indice attend la réponse de l'utilisateur");

        let okami_path = iso::queue(&conn).unwrap().pending.into_iter().find(|p| p.title == "Okami").unwrap().path;
        iso::assign(&mut conn, &[okami_path], Some("ps2")).unwrap();
        let okami = games(&conn).into_iter().find(|g| g.title == "Okami").unwrap();
        repo::update_game(
            &conn,
            okami.id,
            &repo::GamePatch { platform_id: Some("ps2".into()), title: Some("Ōkami".into()), region: Some(Some("PAL".into())) },
        )
        .unwrap();

        // Associer le dossier à la GameCube range le fichier en attente… sans toucher à la correction manuelle
        repo::update_folder(&conn, folder.id, Some("gamecube"), true).unwrap();
        let s = run(&mut conn);
        assert_eq!((s.added, s.updated, s.iso_new), (1, 0, 0));
        assert!(iso::queue(&conn).unwrap().pending.is_empty());
        let all = games(&conn);
        let okami = all.iter().find(|g| g.id == okami.id).unwrap();
        assert_eq!((okami.platform_id.as_str(), okami.title.as_str(), okami.id_method.as_str()), ("ps2", "Ōkami", "manual"));
        let mystere = all.iter().find(|g| g.title == "Mystere").unwrap();
        assert_eq!((mystere.platform_id.as_str(), mystere.id_method.as_str()), ("gamecube", "folder"));
    }

    #[test]
    fn retirer_un_dossier_ne_touche_pas_au_disque() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("Jeu.gba");
        fs::write(&file, b"rom").unwrap();
        let mut conn = db::open_in_memory().unwrap();
        let f = repo::add_folder(&conn, tmp.path().to_str().unwrap(), None).unwrap();
        run(&mut conn);
        repo::remove_folder(&mut conn, f.id).unwrap();
        assert!(games(&conn).is_empty());
        assert_eq!(fs::read(&file).unwrap(), b"rom");
    }

    #[test]
    fn disque_debranche_et_annulation() {
        let tmp = tempfile::tempdir().unwrap();
        let sub = tmp.path().join("Externe");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("Jeu.gba"), b"rom").unwrap();
        let mut conn = db::open_in_memory().unwrap();
        repo::add_folder(&conn, sub.to_str().unwrap(), None).unwrap();
        run(&mut conn);

        // Annulation : aucune écriture
        fs::write(sub.join("Autre.gba"), b"rom2").unwrap();
        let cancelled = scan(&mut conn, None, &AtomicBool::new(true), |_| {});
        assert!(matches!(cancelled, Err(LibraryError::Cancelled)));
        assert_eq!(games(&conn).len(), 1);

        // Dossier inaccessible : jeux introuvables, pas supprimés
        fs::remove_dir_all(&sub).unwrap();
        let s = run(&mut conn);
        assert_eq!((s.missing, s.removed, s.errors.len()), (1, 0, 1));
        assert_eq!(games(&conn)[0].status, "missing");
        // toujours absent au scan suivant : le jeu reste
        assert_eq!(run(&mut conn).removed, 0);
        assert_eq!(games(&conn).len(), 1);
    }
}
