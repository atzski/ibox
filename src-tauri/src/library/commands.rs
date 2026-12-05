//! Commandes Tauri de la bibliothèque. Les erreurs remontent sous forme de
//! messages français lisibles, affichés tels quels par l'interface.
//!
//! Sécurité : seuls des dossiers sont enregistrés (et listés en lecture seule), et les fichiers
//! lus par le scanner proviennent du parcours de ces dossiers. Seule exception, « Ajouter un jeu »
//! (`game_probe`, `game_add_file`) : un fichier choisi par l'utilisateur dans le sélecteur du
//! système, lu en lecture seule puis enregistré comme source d'un seul jeu ; il n'est jamais
//! exécuté par ces commandes, ni copié, ni modifié.

use super::{iso, repo, scan, LibraryError};
use crate::db;
use rusqlite::Connection;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};

pub struct LibraryState {
    db_path: PathBuf,
    conn: Mutex<Result<Connection, String>>,
    _instance_lock: std::fs::File,
    scanning: AtomicBool,
    cancel: Arc<AtomicBool>,
}

impl LibraryState {
    /// Ouvre `library.db` dans le dossier de données de l'application.
    pub fn open(app: &AppHandle) -> Result<Self, String> {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&dir).map_err(|e| format!("Impossible de créer {} : {e}", dir.display()))?;
        let db_path = dir.join("library.db");
        let lock = std::fs::OpenOptions::new().create(true).truncate(false).read(true).write(true)
            .open(dir.join("library.lock")).map_err(|e| e.to_string())?;
        lock.try_lock().map_err(|e| format!("La bibliothèque iBox est déjà ouverte ou verrouillée : {e}"))?;
        let conn = super::portable::apply(&dir).and_then(|()| db::recovery::apply(&dir)).and_then(|()| db::open(&db_path).map_err(|e| e.to_string()))
            .and_then(|conn| {
                let check: String = conn.query_row("PRAGMA quick_check(1)", [], |r| r.get(0)).map_err(|e| e.to_string())?;
                if check != "ok" { return Err(format!("Bibliothèque SQLite endommagée : {check}")); }
                if let Err(e) = db::backup(&conn, &dir.join("backups")) {
                    eprintln!("iBox : copie de sécurité impossible — {e}");
                }
                Ok(conn)
            });
        Ok(Self { db_path, conn: Mutex::new(conn), _instance_lock: lock, scanning: AtomicBool::new(false), cancel: Arc::new(AtomicBool::new(false)) })
    }

    pub fn db_path(&self) -> &std::path::Path {
        &self.db_path
    }

    pub fn with<T>(&self, f: impl FnOnce(&mut Connection) -> Result<T, LibraryError>) -> Result<T, String> {
        // une panique pendant une requête ne doit pas condamner la base jusqu'au redémarrage :
        // SQLite annule de lui-même une transaction inachevée, la connexion reste utilisable
        let mut conn = self.conn.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        f(conn.as_mut().map_err(|e| e.clone())?).map_err(|e| e.to_string())
    }
}

type Res<T> = Result<T, String>;

#[tauri::command]
pub async fn library_backups(app: AppHandle) -> Res<Vec<db::recovery::Backup>> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || db::recovery::list(&dir)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn library_delete_backup(app: AppHandle, name: String) -> Res<()> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || db::recovery::remove(&dir, &name)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn library_restore(app: AppHandle, name: String) -> Res<()> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || db::recovery::stage(&dir, &name)).await.map_err(|e| e.to_string())?
}


#[tauri::command]
pub fn folders_list(state: State<LibraryState>) -> Res<Vec<repo::Folder>> {
    state.with(|c| repo::list_folders(c))
}

/// Dossiers de jeux usuels présents sur cette machine (EmuDeck, RetroDECK, carte SD), proposés
/// d'un bouton : ajouter un dossier ne demande alors ni souris ni sélecteur du système.
#[tauri::command]
pub async fn folder_suggestions(app: AppHandle) -> Res<Vec<String>> {
    let known: Vec<String> = app.state::<LibraryState>().with(|c| repo::list_folders(c))?.into_iter().map(|f| f.path).collect();
    tauri::async_runtime::spawn_blocking(move || super::suggest::suggestions(&super::suggest::roots(), &known)).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn folder_add(state: State<LibraryState>, path: String, platform_id: Option<String>) -> Res<repo::Folder> {
    state.with(|c| repo::add_folder(c, &path, platform_id.as_deref()))
}

#[tauri::command]
pub fn folder_update(state: State<LibraryState>, id: i64, platform_id: Option<String>, enabled: bool) -> Res<repo::Folder> {
    state.with(|c| repo::update_folder(c, id, platform_id.as_deref(), enabled))
}

/// Retire un dossier (base uniquement) et libère les images en cache de ses jeux.
#[tauri::command]
pub fn folder_remove(state: State<LibraryState>, meta: State<crate::metadata::commands::MetadataState>, id: i64) -> Res<()> {
    state.with(|c| {
        repo::remove_folder(c, id)?;
        let _ = meta.media.collect_garbage(c);
        Ok(())
    })
}

/// Retire un jeu introuvable de la collection (base uniquement) et libère ses images en cache.
#[tauri::command]
pub fn library_remove_missing(state: State<LibraryState>, meta: State<crate::metadata::commands::MetadataState>, id: i64) -> Res<()> {
    state.with(|c| {
        repo::remove_missing_game(c, id)?;
        let _ = meta.media.collect_garbage(c);
        Ok(())
    })
}

/// Asynchrone : hors du fil principal. Relue après chaque action (favori, jaquettes…),
/// une collection de 10 000 jeux demande ~0,1 s de lecture et de sérialisation (test `volume`).
#[tauri::command]
pub async fn library_list(state: State<'_, LibraryState>) -> Res<Vec<repo::GameRow>> {
    state.with(|c| repo::list_games(c))
}

#[tauri::command]
pub fn game_set_favorite(state: State<LibraryState>, id: i64, favorite: bool) -> Res<()> {
    state.with(|c| repo::set_favorite(c, id, favorite))
}

#[tauri::command]
pub fn game_set_hidden(state: State<LibraryState>, id: i64, hidden: bool) -> Res<()> {
    state.with(|c| repo::set_hidden(c, id, hidden))
}

#[tauri::command]
pub fn game_link_variant(state: State<LibraryState>, keep: i64, other: i64) -> Res<i64> {
    state.with(|c| repo::link_variant(c, keep, other))
}

#[tauri::command]
pub fn game_unlink_variant(state: State<LibraryState>, id: i64) -> Res<()> {
    state.with(|c| repo::unlink_variant(c, id))
}

#[tauri::command]
pub fn game_promote_variant(state: State<LibraryState>, id: i64) -> Res<()> {
    state.with(|c| repo::promote_variant(c, id))
}

#[tauri::command]
pub fn game_update(state: State<LibraryState>, id: i64, patch: repo::GamePatch) -> Res<()> {
    state.with(|c| repo::update_game(c, id, &patch))
}

/// Lance une actualisation dans un fil dédié ; la progression est émise sur
/// l'événement `scan://progress`. Une seule actualisation à la fois.
#[tauri::command]
pub async fn library_scan(app: AppHandle, folder_ids: Option<Vec<i64>>, lang: Option<String>) -> Res<scan::ScanSummary> {
    // nom des jeux PS5 dans la langue de l'interface (param.json en donne plusieurs)
    if let Some(l) = lang.as_deref() {
        crate::scanner::folder_game::set_language(l);
    }
    let state = app.state::<LibraryState>();
    if state.scanning.swap(true, Ordering::SeqCst) {
        return Err(LibraryError::ScanRunning.to_string());
    }
    state.cancel.store(false, Ordering::SeqCst);
    let db_path = state.db_path.clone();
    let cancel = state.cancel.clone();
    let emitter = app.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        // Connexion dédiée : l'interface reste réactive pendant le scan (WAL)
        let mut conn = db::open(&db_path).map_err(|e| e.to_string())?;
        scan::scan(&mut conn, folder_ids.as_deref(), &cancel, |p| {
            let _ = emitter.emit("scan://progress", p);
        })
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("L'actualisation s'est interrompue : {e}"))
    .and_then(|r| r);

    if result.as_ref().is_ok_and(|s| s.removed > 0) {
        // jeux retirés : leurs images en cache sont libérées
        let meta = app.state::<crate::metadata::commands::MetadataState>();
        let _ = state.with(|c| {
            let _ = meta.media.collect_garbage(c);
            Ok(())
        });
    }
    app.state::<LibraryState>().scanning.store(false, Ordering::SeqCst);
    result
}

#[tauri::command]
pub fn library_scan_cancel(state: State<LibraryState>) {
    state.cancel.store(true, Ordering::SeqCst);
}

/// Fichiers repérés dans un format qu'aucun émulateur ne lit, par console et extension.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Unreadable {
    pub platform_id: String,
    pub ext: String,
    pub count: i64,
}

#[tauri::command]
pub fn library_unreadable(state: State<LibraryState>) -> Res<Vec<Unreadable>> {
    state.with(|c| {
        let mut st = c.prepare("SELECT platform_id, ext, count(*) FROM unreadable_files GROUP BY platform_id, ext ORDER BY 3 DESC")?;
        let rows = st.query_map([], |r| Ok(Unreadable { platform_id: r.get(0)?, ext: r.get(1)?, count: r.get(2)? }))?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    })
}

/// Fichiers .iso qui attendent qu'on dise de quelle console ils sont.
#[tauri::command]
pub fn iso_queue(state: State<LibraryState>) -> Res<iso::Queue> {
    state.with(|c| iso::queue(c))
}

/// Réponse pour un ou plusieurs .iso en attente (`platform_id` absent : « ce n'est
/// pas un jeu »). Les chemins ne servent qu'à désigner des fichiers déjà trouvés
/// par un scan. Refusée pendant une actualisation, qui réécrit la file d'attente.
#[tauri::command]
pub fn iso_assign(state: State<LibraryState>, paths: Vec<String>, platform_id: Option<String>) -> Res<Vec<i64>> {
    if state.scanning.load(Ordering::SeqCst) {
        return Err(LibraryError::ScanRunning.to_string());
    }
    state.with(|c| iso::assign(c, &paths, platform_id.as_deref()))
}

/// Repose la question pour les .iso écartés.
#[tauri::command]
pub fn iso_restore_ignored(state: State<LibraryState>) -> Res<usize> {
    if state.scanning.load(Ordering::SeqCst) {
        return Err(LibraryError::ScanRunning.to_string());
    }
    state.with(iso::restore_ignored)
}

/// « Ajouter un jeu » : examine le fichier choisi (lecture seule). Est-ce un jeu, de quelle
/// console, et iBox en est-il sûr ? Rien n'est enregistré.
#[tauri::command]
pub async fn game_probe(app: AppHandle, path: String) -> Res<scan::Probe> {
    let db_path = app.state::<LibraryState>().db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db::open(&db_path).map_err(|e| e.to_string())?;
        scan::probe(&conn, &path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("La lecture du fichier s'est interrompue : {e}"))
    .and_then(|r| r)
}

/// « Ajouter un jeu » : ajoute ce seul fichier à la collection (`platform_id` : la console
/// choisie quand iBox avait un doute). Refusé pendant une actualisation.
#[tauri::command]
pub async fn game_add_file(app: AppHandle, path: String, platform_id: Option<String>) -> Res<scan::Added> {
    let state = app.state::<LibraryState>();
    if state.scanning.swap(true, Ordering::SeqCst) {
        return Err(LibraryError::ScanRunning.to_string());
    }
    state.cancel.store(false, Ordering::SeqCst);
    let db_path = state.db_path.clone();
    let cancel = state.cancel.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut conn = db::open(&db_path).map_err(|e| e.to_string())?;
        scan::add_file(&mut conn, &path, platform_id.as_deref(), &cancel).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("L'ajout s'est interrompu : {e}"))
    .and_then(|r| r);

    app.state::<LibraryState>().scanning.store(false, Ordering::SeqCst);
    result
}
