//! Commandes Tauri des émulateurs et du lancement.
//! Événements : `launch://started` (Running) et `launch://ended` (Ended).

use super::launch::{self, Ended, Running};
use super::repo::{self, Emulator, LaunchPlan};
use super::{detect, profiles, LaunchError};
use crate::library::commands::LibraryState;
use crate::library::now_iso;
use std::collections::BTreeMap;
#[cfg_attr(target_os = "android", allow(unused_imports))]
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
pub struct LauncherState {
    pub(crate) running: Mutex<Option<Running>>,
    /// Numéro du dernier lancement : un nouveau lancement remplace le suivi du jeu de boutique précédent.
    #[cfg_attr(target_os = "android", allow(dead_code))]
    follow: AtomicU64,
    /// Un jeu de boutique ou ouvert hors d'iBox est suivi (`launch://store-game`) : la veille
    /// native (`game_watch.rs`) ne cherche pas d'autre partie pendant ce temps.
    #[cfg_attr(target_os = "android", allow(dead_code))]
    pub(crate) following: AtomicBool,
}

impl LauncherState {
    /// Aucune partie lancée ni suivie par iBox.
    #[cfg_attr(target_os = "android", allow(dead_code))]
    pub(crate) fn idle(&self) -> bool {
        !self.following.load(Ordering::SeqCst) && self.running.lock().map(|r| r.is_none()).unwrap_or(false)
    }
}

/// Lève `following` pendant un suivi, et le rabaisse quoi qu'il arrive.
#[cfg(not(target_os = "android"))]
struct Following<'a>(&'a AtomicBool);
#[cfg(not(target_os = "android"))]
impl<'a> Following<'a> {
    fn new(flag: &'a AtomicBool) -> Self {
        flag.store(true, Ordering::SeqCst);
        Self(flag)
    }
}
#[cfg(not(target_os = "android"))]
impl Drop for Following<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Jeu de boutique suivi après son lancement (`launch://store-game`). `follow` = 0 avec
/// `running` faux : plus aucun jeu suivi (un nouveau lancement commence).
#[cfg(not(target_os = "android"))]
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct StoreGame {
    game_id: i64,
    title: String,
    running: bool,
    follow: u64,
}

/// Suit un jeu qu'une boutique a lancé pour iBox (à appeler dans un fil dédié). Renvoie `None` si
/// un autre lancement a pris la main entre-temps, sinon si le jeu a été vu puis fermé.
///
/// La commande de la boutique (`steam -applaunch`, lien `steam://` transmis par l'Explorateur…)
/// rend la main en quelques secondes : sans ce suivi, iBox se croit seul à l'écran pendant toute
/// la partie (fenêtre revenue derrière le jeu, interface animée qui prend des images au jeu,
/// manette lue derrière le jeu en Mode Jeu). Le jeu est retrouvé à son processus : sous Linux le
/// `reaper SteamLaunch AppId=<id>` de Steam, sinon un exécutable dans son dossier d'installation.
/// `launch://store-game` l'annonce quand il apparaît, puis quand il disparaît. Le suivi ne bloque
/// aucun lancement (c'est la boutique qui arbitre) et s'arrête de lui-même si le jeu ne démarre pas.
#[cfg(not(target_os = "android"))]
fn follow_store_game(app: &AppHandle, follow: u64, plan: &LaunchPlan) -> Option<bool> {
    use crate::pc::running;
    use std::time::Duration;
    let state = app.state::<LauncherState>();
    let _following = Following::new(&state.following);
    let current = || state.follow.load(Ordering::SeqCst) == follow;
    let steam_id = if cfg!(target_os = "linux") { running::applaunch_id(&plan.args) } else { None };
    let find = || match steam_id {
        Some(id) => running::steam_reaper(id),
        None => app.state::<LibraryState>().with(|c| Ok(running::find_game_process(c, plan.game_id))).ok().flatten(),
    };
    // le jeu apparaît en quelques secondes ; au-delà de deux minutes (mise à jour, fenêtre de
    // la boutique en attente), on renonce : iBox revient, comme avant
    let mut pid = None;
    for attempt in 0..50 {
        if !current() {
            return None;
        }
        pid = find();
        if pid.is_some() {
            break;
        }
        std::thread::sleep(Duration::from_secs(if attempt < 15 { 1 } else { 3 }));
    }
    let Some(pid) = pid else { return current().then_some(false) };
    watch_pid(app, follow, plan.game_id, &plan.title, pid, &mut || ()).then_some(true)
}

/// Annonce un jeu suivi, attend la fin de son processus, puis annonce sa fin. Faux si un autre
/// lancement a pris la main entre-temps.
#[cfg(not(target_os = "android"))]
fn watch_pid(app: &AppHandle, follow: u64, game_id: i64, title: &str, pid: u32, tick: &mut dyn FnMut()) -> bool {
    use crate::pc::running;
    let state = app.state::<LauncherState>();
    let current = || state.follow.load(Ordering::SeqCst) == follow;
    let event = |running: bool| StoreGame { game_id, title: title.to_string(), running, follow };
    let _ = app.emit("launch://store-game", event(true));
    // un seul processus relu toutes les deux secondes : rien de coûteux pendant la partie
    while current() && running::alive(pid) {
        tick();
        std::thread::sleep(std::time::Duration::from_secs(2));
    }
    if !current() {
        return false;
    }
    running::forget();
    let _ = app.emit("launch://store-game", event(false));
    true
}

/// Ouvre une session pour un jeu qu'iBox n'a pas lancé lui-même. Renvoie son identifiant.
fn open_session(db_path: &std::path::Path, game_id: i64, started_at: &str) -> Option<i64> {
    let conn = crate::db::open(db_path).ok()?;
    conn.execute("UPDATE games SET last_played_at = ?2 WHERE id = ?1", rusqlite::params![game_id, started_at]).ok()?;
    conn.execute("INSERT INTO play_sessions (game_id, started_at) VALUES (?1, ?2)", rusqlite::params![game_id, started_at]).ok()?;
    Some(conn.last_insert_rowid())
}

/// Jeu de la bibliothèque ouvert hors d'iBox (Steam, raccourci du bureau…), trouvé par la veille
/// native (`game_watch.rs`) : suivi comme un jeu de boutique (veille de l'interface, musique
/// coupée), session et temps de jeu enregistrés. `hide` : iBox s'efface s'il le doit (pas pour
/// un jeu déjà ouvert au démarrage d'iBox), et seulement quand une application passe en plein
/// écran dans la première minute : un logiciel de la bibliothèque ouvert en fenêtre (outil,
/// lanceur) ne fait pas disparaître iBox. À appeler dans un fil dédié : rend la main à la fin.
#[cfg(not(target_os = "android"))]
pub(crate) fn follow_external(app: &AppHandle, game_id: i64, title: &str, pid: u32, hide: bool) {
    let state = app.state::<LauncherState>();
    let _following = Following::new(&state.following);
    let follow = state.follow.fetch_add(1, Ordering::SeqCst) + 1;
    let db_path = app.state::<LibraryState>().db_path().to_path_buf();
    let started = std::time::Instant::now();
    let session = open_session(&db_path, game_id, &now_iso());
    let mut hide = hide;
    let mut hide_check = || {
        if !hide {
            return;
        }
        if started.elapsed() > std::time::Duration::from_secs(60) {
            hide = false;
        } else if crate::game_watch::fullscreen_elsewhere() {
            hide = false;
            crate::shell::game_started(app);
        }
    };
    let ended = watch_pid(app, follow, game_id, title, pid, &mut hide_check);
    if let (Some(id), Ok(conn)) = (session, crate::db::open(&db_path)) {
        let _ = launch::finish_session(&conn, game_id, id, started.elapsed().as_secs(), Some(0), None);
    }
    if ended {
        crate::shell::game_ended(app);
    }
}

type Res<T> = Result<T, String>;

fn lib_err(e: LaunchError) -> crate::library::LibraryError {
    crate::library::LibraryError::Media(e.to_string())
}

#[tauri::command]
pub fn emulators_list(lib: State<LibraryState>) -> Res<Vec<Emulator>> {
    lib.with(|c| repo::list(c).map_err(lib_err))
}

#[tauri::command]
pub fn emulator_profiles() -> Vec<profiles::Profile> {
    profiles::PROFILES.to_vec()
}

#[tauri::command]
pub fn emulator_add(lib: State<LibraryState>, exe_path: String) -> Res<Emulator> {
    lib.with(|c| repo::add(c, &exe_path).map_err(lib_err))
}

/// Provenance d'un émulateur ajouté depuis la détection (« detected ») ou à la main (« manual »).
#[tauri::command]
pub fn emulator_set_origin(lib: State<LibraryState>, id: i64, origin: String) -> Res<Emulator> {
    lib.with(|c| repo::set_origin(c, id, &origin).map_err(lib_err))
}

#[tauri::command]
pub fn emulator_update(
    lib: State<LibraryState>,
    id: i64,
    name: String,
    args: Vec<String>,
    fullscreen: bool,
    cores: BTreeMap<String, String>,
) -> Res<Emulator> {
    lib.with(|c| repo::update(c, id, &name, &args, fullscreen, &cores).map_err(lib_err))
}

#[tauri::command]
pub fn emulator_remove(lib: State<LibraryState>, id: i64) -> Res<()> {
    lib.with(|c| repo::remove(c, id).map_err(lib_err))
}

/// Cœurs libretro présents dans le dossier `cores` d'un émulateur (RetroArch).
#[tauri::command]
pub fn emulator_cores(lib: State<LibraryState>, id: i64) -> Res<Vec<String>> {
    let exe: String = lib.with(|c| Ok(c.query_row("SELECT exe_path FROM emulators WHERE id = ?1", [id], |r| r.get(0))?))?;
    let dir = super::profiles::cores_dir(std::path::Path::new(&exe));
    let ext = if cfg!(windows) { "_libretro.dll" } else { "_libretro.so" };
    let mut cores: Vec<String> = std::fs::read_dir(&dir)
        .map(|it| {
            it.flatten()
                .map(|e| e.file_name().to_string_lossy().to_string())
                .filter(|n| n.to_lowercase().ends_with(ext))
                .collect()
        })
        .unwrap_or_default();
    cores.sort();
    Ok(cores)
}

#[tauri::command]
pub fn platform_emulator_set(lib: State<LibraryState>, platform_id: String, emulator_id: Option<i64>) -> Res<()> {
    lib.with(|c| repo::set_platform(c, &platform_id, emulator_id).map_err(lib_err))
}

#[tauri::command]
pub fn platform_emulators(lib: State<LibraryState>) -> Res<BTreeMap<String, i64>> {
    lib.with(|c| repo::platform_map(c).map_err(lib_err))
}

#[tauri::command]
pub fn game_emulator_set(lib: State<LibraryState>, game_id: i64, emulator_id: Option<i64>) -> Res<()> {
    lib.with(|c| repo::set_game(c, game_id, emulator_id).map_err(lib_err))
}

/// Découpe une saisie d'arguments (même règle que le lancement : pas de shell).
#[tauri::command]
pub fn args_split(text: String) -> Vec<String> {
    profiles::split_args(&text)
}

/// Commande qui serait exécutée (aperçu, ou erreur explicite si impossible).
#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn launch_plan(lib: State<LibraryState>, game_id: i64) -> Res<LaunchPlan> {
    lib.with(|c| repo::plan(c, game_id).map_err(lib_err))
}

#[tauri::command]
pub async fn emulators_detect(app: AppHandle) -> Res<Vec<detect::Suggestion>> {
    let (folders, known): (Vec<String>, Vec<String>) = app.state::<LibraryState>().with(|c| {
        let folders = c.prepare("SELECT path FROM folders")?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        let known = c.prepare("SELECT exe_path FROM emulators")?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok((folders, known))
    })?;
    tauri::async_runtime::spawn_blocking(move || detect::scan(&detect::default_roots(&folders), &known))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn launch_status(state: State<LauncherState>) -> Option<Running> {
    state.running.lock().ok().and_then(|r| r.clone())
}

/// Android : activité de l'émulateur choisi dans la table d'ES-DE (`android.rs`).
#[cfg(target_os = "android")]
#[tauri::command]
pub async fn launch_plan(app: AppHandle, game_id: i64) -> Res<LaunchPlan> {
    tauri::async_runtime::spawn_blocking(move || super::android::plan(&app, game_id)).await.map_err(|e| e.to_string())?
}

/// Android : intent vers l'émulateur ; la session se termine au retour dans iBox.
#[cfg(target_os = "android")]
#[tauri::command]
pub async fn game_launch(app: AppHandle, game_id: i64) -> Res<Running> {
    tauri::async_runtime::spawn_blocking(move || super::android::launch(&app, game_id)).await.map_err(|e| e.to_string())?
}

/// Lance un jeu. La fin de session est signalée par `launch://ended`.
#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn game_launch(app: AppHandle, game_id: i64) -> Res<Running> {
    let state = app.state::<LauncherState>();
    let mut running = state.running.lock().map_err(|_| "État de lancement indisponible.".to_string())?;
    if let Some(r) = running.as_ref() {
        return Err(LaunchError::AlreadyRunning(r.title.clone()).to_string());
    }
    let lib = app.state::<LibraryState>();
    let plan = lib.with(|c| repo::plan(c, game_id).map_err(lib_err))?;
    // XSEmu : prérequis bloquants expliqués avant le lancement, profil Series S/X par défaut
    if plan.profile_id == "xsemu" {
        let exe_dir = std::path::Path::new(&plan.exe).parent();
        if let Some(message) = crate::emulators::nextgen::blocking_message(&plan.platform_id, &plan.profile_id, exe_dir) {
            return Err(message);
        }
        crate::emulators::nextgen::prepare_xsemu(std::path::Path::new(&plan.game_path));
    }
    let db_path = lib.db_path().to_path_buf();
    let (child, session_id) = launch::start(&db_path, &plan).map_err(|e| e.to_string())?;

    let info = Running {
        game_id,
        title: plan.title.clone(),
        emulator_name: plan.emulator_name.clone(),
        started_at: now_iso(),
        pid: child.id(),
    };
    *running = Some(info.clone());
    drop(running);
    // ce lancement remplace le suivi du jeu de boutique précédent
    let follow = state.follow.fetch_add(1, Ordering::SeqCst) + 1;
    let _ = app.emit("launch://store-game", StoreGame { game_id: 0, title: String::new(), running: false, follow: 0 });
    let _ = app.emit("launch://started", &info);
    crate::shell::game_started(&app);

    let app2 = app.clone();
    let started = std::time::Instant::now();
    std::thread::spawn(move || {
        let ended: Ended = launch::watch(&db_path, &plan, child, session_id);
        if let Ok(mut r) = app2.state::<LauncherState>().running.lock() {
            *r = None;
        }
        let _ = app2.emit("launch://ended", &ended);
        // lancé par une boutique : la partie continue après sa commande, iBox la suit et ne
        // revient qu'à la fin du jeu (sauf si un autre lancement a pris la main entre-temps)
        let done = if plan.detached { follow_store_game(&app2, follow, &plan) } else { Some(false) };
        if done == Some(true) {
            // la session prend la vraie durée de la partie (du clic sur Jouer à la fin du jeu)
            if let Ok(conn) = crate::db::open(&db_path) {
                let _ = launch::extend_session(&conn, plan.game_id, session_id, started.elapsed().as_secs());
            }
        }
        if done.is_some() {
            crate::shell::game_ended(&app2);
        }
    });
    Ok(info)
}

/// Jeu PC déjà ouvert au moment où il entre dans la bibliothèque : iBox le suit comme
/// s'il l'avait lancé (session, temps de jeu, capture au raccourci réglable), sans relancer le jeu.
#[tauri::command]
pub fn game_adopt_running(app: AppHandle) -> Option<Running> {
    let state = app.state::<LauncherState>();
    let mut running = state.running.lock().ok()?;
    if running.is_some() {
        return None;
    }
    crate::pc::running::forget();
    let lib = app.state::<LibraryState>();
    let (game_id, title, pid) = lib.with(|c| Ok(crate::pc::running::find_process(c))).ok().flatten()?;
    let db_path = lib.db_path().to_path_buf();
    let started_at = now_iso();
    let session_id = open_session(&db_path, game_id, &started_at)?;
    let info = Running { game_id, title: title.clone(), emulator_name: "PC".into(), started_at, pid };
    *running = Some(info.clone());
    drop(running);
    let _ = app.emit("launch://started", &info);
    crate::shell::game_started(&app);

    let app2 = app.clone();
    std::thread::spawn(move || {
        let started = std::time::Instant::now();
        while crate::pc::running::alive(pid) {
            std::thread::sleep(std::time::Duration::from_secs(3));
        }
        let seconds = started.elapsed().as_secs();
        if let Ok(conn) = crate::db::open(&db_path) {
            let _ = launch::finish_session(&conn, game_id, session_id, seconds, Some(0), None);
        }
        if let Ok(mut r) = app2.state::<LauncherState>().running.lock() {
            *r = None;
        }
        let ended = Ended { game_id, title, seconds, exit_code: Some(0), error: None, detached: false };
        let _ = app2.emit("launch://ended", &ended);
        crate::shell::game_ended(&app2);
    });
    Some(info)
}
