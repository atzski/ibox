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

/// Issue du suivi d'un jeu de boutique.
#[cfg(not(target_os = "android"))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum StoreEnd {
    /// Un autre lancement a pris la main avant que le jeu apparaisse.
    Superseded,
    /// Le jeu n'est jamais apparu : iBox revient.
    Missing,
    /// Le jeu a été fermé ; `foreground` : il avait encore le premier plan (sinon un autre jeu
    /// l'a pris pendant la partie, et iBox ne revient pas pour autant).
    Ended { foreground: bool },
}

/// Suit un jeu qu'une boutique a lancé pour iBox (à appeler dans un fil dédié), jusqu'à la vraie
/// fin de son processus, même si un autre jeu prend le premier plan pendant la partie.
///
/// La commande de la boutique (`steam -applaunch`, lien `steam://` transmis par l'Explorateur…)
/// rend la main en quelques secondes : sans ce suivi, iBox se croit seul à l'écran pendant toute
/// la partie (fenêtre revenue derrière le jeu, interface animée qui prend des images au jeu,
/// manette lue derrière le jeu en Mode Jeu). Le jeu est retrouvé à son processus : sous Linux le
/// `reaper SteamLaunch AppId=<id>` de Steam, sinon un exécutable dans son dossier d'installation.
/// `launch://store-game` l'annonce quand il apparaît, puis quand il disparaît. Le suivi ne bloque
/// aucun lancement (c'est la boutique qui arbitre) et s'arrête de lui-même si le jeu ne démarre pas.
#[cfg(not(target_os = "android"))]
fn follow_store_game(app: &AppHandle, follow: u64, plan: &LaunchPlan) -> StoreEnd {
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
            return StoreEnd::Superseded;
        }
        pid = find();
        if pid.is_some() {
            break;
        }
        std::thread::sleep(Duration::from_secs(if attempt < 15 { 1 } else { 3 }));
    }
    let Some(pid) = pid else { return if current() { StoreEnd::Missing } else { StoreEnd::Superseded } };
    let foreground = watch_pid(app, follow, plan.game_id, &plan.title, pid, &mut || ());
    if !foreground {
        // un autre jeu a le premier plan : celui-ci compte jusqu'à sa vraie fin
        wait_end(Background::new(pid));
    }
    StoreEnd::Ended { foreground }
}

/// Processus de jeux qui ont perdu le premier plan (un autre jeu suivi l'a pris) et dont la
/// session reste ouverte jusqu'à leur vraie fin. La veille native peut retrouver un de ces
/// jeux quand l'autre se ferme : elle le suit alors au premier plan sans rouvrir de session.
#[cfg(not(target_os = "android"))]
static BACKGROUND: Mutex<Vec<u32>> = Mutex::new(Vec::new());

/// Inscrit un processus dans `BACKGROUND` le temps de son suivi.
#[cfg(not(target_os = "android"))]
struct Background(u32);
#[cfg(not(target_os = "android"))]
impl Background {
    fn new(pid: u32) -> Self {
        if let Ok(mut b) = BACKGROUND.lock() {
            b.push(pid);
        }
        Self(pid)
    }
}
#[cfg(not(target_os = "android"))]
impl Drop for Background {
    fn drop(&mut self) {
        if let Ok(mut b) = BACKGROUND.lock() {
            if let Some(i) = b.iter().position(|p| *p == self.0) {
                b.remove(i);
            }
        }
    }
}

/// Ce processus a déjà une session ouverte, tenue par un suivi d'arrière-plan.
#[cfg(not(target_os = "android"))]
fn counted_in_background(pid: u32) -> bool {
    BACKGROUND.lock().map(|b| b.contains(&pid)).unwrap_or(false)
}

/// Attend la vraie fin d'un processus qui a perdu le premier plan (temps de jeu seulement),
/// inscrit dans `BACKGROUND` par l'appelant avant de rendre la main à la veille. Bloquant :
/// dans un fil dédié.
#[cfg(not(target_os = "android"))]
fn wait_end(background: Background) {
    while crate::pc::running::alive(background.0) {
        std::thread::sleep(std::time::Duration::from_secs(2));
    }
}

/// Attend la fin d'un processus tant qu'il garde le premier plan. Vrai : le processus s'est
/// fermé ; faux : un autre suivi a pris la main (le processus continue peut-être).
#[cfg(not(target_os = "android"))]
fn wait_foreground(current: &dyn Fn() -> bool, alive: &mut dyn FnMut() -> bool, tick: &mut dyn FnMut(), pause: &mut dyn FnMut()) -> bool {
    while current() && alive() {
        tick();
        pause();
    }
    current()
}

/// Annonce un jeu suivi, attend la fin de son processus, puis annonce sa fin. Faux si un autre
/// lancement a pris la main entre-temps : le jeu tourne peut-être encore, l'appelant suit alors
/// la fin de son processus pour le temps de jeu (`wait_end`).
#[cfg(not(target_os = "android"))]
fn watch_pid(app: &AppHandle, follow: u64, game_id: i64, title: &str, pid: u32, tick: &mut dyn FnMut()) -> bool {
    use crate::pc::running;
    let state = app.state::<LauncherState>();
    let current = || state.follow.load(Ordering::SeqCst) == follow;
    let event = |running: bool| StoreGame { game_id, title: title.to_string(), running, follow };
    let _ = app.emit("launch://store-game", event(true));
    // un seul processus relu toutes les deux secondes : rien de coûteux pendant la partie
    let foreground = wait_foreground(&current, &mut || running::alive(pid), tick, &mut || std::thread::sleep(std::time::Duration::from_secs(2)));
    if !foreground {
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
/// lanceur) ne fait pas disparaître iBox. À appeler dans un fil dédié : rend la main à la fin,
/// ou dès qu'un autre jeu prend le premier plan ; la session continue alors dans un fil à part
/// jusqu'à la vraie fin du processus.
#[cfg(not(target_os = "android"))]
pub(crate) fn follow_external(app: &AppHandle, game_id: i64, title: &str, pid: u32, hide: bool) {
    let state = app.state::<LauncherState>();
    let _following = Following::new(&state.following);
    let follow = state.follow.fetch_add(1, Ordering::SeqCst) + 1;
    let db_path = app.state::<LibraryState>().db_path().to_path_buf();
    let started = std::time::Instant::now();
    let started_at = std::time::SystemTime::now();
    // jeu retrouvé après avoir perdu le premier plan : sa session court déjà, tenue par `wait_end`
    let counted = counted_in_background(pid);
    let session = if counted { None } else { open_session(&db_path, game_id, &now_iso()) };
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
    if counted {
        // le suivi d'arrière-plan clôt la session et lance les sauvegardes
        if ended {
            crate::shell::game_ended(app);
        }
        return;
    }
    let finish = move |app: &AppHandle| {
        if let (Some(id), Ok(conn)) = (session, crate::db::open(&db_path)) {
            let _ = launch::finish_session(&conn, game_id, id, started.elapsed().as_secs(), Some(0), None);
        }
        crate::saves::commands::after_game(app, game_id, started_at);
    };
    if ended {
        finish(app);
        crate::shell::game_ended(app);
        return;
    }
    // un autre jeu a pris le premier plan : la veille reprend, ce jeu compte jusqu'à sa vraie fin
    let app = app.clone();
    let background = Background::new(pid);
    std::thread::spawn(move || {
        wait_end(background);
        finish(&app);
    });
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
pub fn game_launch(app: AppHandle, game_id: i64, pads: Option<u32>) -> Res<Running> {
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
    // manettes connectées associées dans la configuration de l'émulateur (docs/MANETTES.md)
    if plan.emulator_id.is_some() {
        for outcome in crate::pads::prepare(&plan.profile_id, std::path::Path::new(&plan.exe), None, pads) {
            match outcome {
                crate::pads::Outcome::Written(path) => eprintln!("iBox : manette associée dans {}", path.display()),
                crate::pads::Outcome::Skipped(why) => eprintln!("iBox : manettes non préparées ({why})"),
                crate::pads::Outcome::AlreadyMapped(_) => {}
            }
        }
        // compte RetroAchievements relié dans iBox : écrit dans l'émulateur s'il n'en a pas (`ra_login`)
        for outcome in crate::ra_login::prepare(&plan.profile_id, std::path::Path::new(&plan.exe), None) {
            match outcome {
                crate::pads::Outcome::Written(path) => eprintln!("iBox : RetroAchievements connecté dans {}", path.display()),
                crate::pads::Outcome::Skipped(why) => eprintln!("iBox : RetroAchievements non préparé ({why})"),
                crate::pads::Outcome::AlreadyMapped(_) => {}
            }
        }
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
    let started_at = std::time::SystemTime::now();
    std::thread::spawn(move || {
        let ended: Ended = launch::watch(&db_path, &plan, child, session_id);
        if let Ok(mut r) = app2.state::<LauncherState>().running.lock() {
            *r = None;
        }
        let _ = app2.emit("launch://ended", &ended);
        // lancé par une boutique : la partie continue après sa commande, iBox la suit et ne
        // revient qu'à la fin du jeu (sauf si un autre lancement a pris la main entre-temps)
        let done = if plan.detached { follow_store_game(&app2, follow, &plan) } else { StoreEnd::Missing };
        if let StoreEnd::Ended { .. } = done {
            // la session prend la vraie durée de la partie (du clic sur Jouer à la fin du jeu),
            // même si un autre jeu a pris le premier plan entre-temps
            if let Ok(conn) = crate::db::open(&db_path) {
                let _ = launch::extend_session(&conn, plan.game_id, session_id, started.elapsed().as_secs());
            }
        }
        if matches!(done, StoreEnd::Missing | StoreEnd::Ended { foreground: true }) {
            crate::shell::game_ended(&app2);
        }
        crate::saves::commands::after_game(&app2, plan.game_id, started_at);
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
        let started_at = std::time::SystemTime::now();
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
        crate::saves::commands::after_game(&app2, game_id, started_at);
    });
    Some(info)
}

#[cfg(all(test, not(target_os = "android")))]
mod follow_tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn un_jeu_ferme_au_premier_plan_finit_son_suivi() {
        let left = Cell::new(3);
        let ticks = Cell::new(0);
        let fg = wait_foreground(&|| true, &mut || { left.set(left.get() - 1); left.get() > 0 }, &mut || ticks.set(ticks.get() + 1), &mut || ());
        assert!(fg);
        assert_eq!(ticks.get(), 2);
    }

    #[test]
    fn un_second_jeu_rend_la_main_sans_clore_le_premier() {
        // le second suivi commence après deux relectures : le premier jeu tourne toujours
        let reads = Cell::new(0);
        let alive_calls = Cell::new(0);
        let current = || { reads.set(reads.get() + 1); reads.get() <= 2 };
        let fg = wait_foreground(&current, &mut || { alive_calls.set(alive_calls.get() + 1); true }, &mut || (), &mut || ());
        assert!(!fg);
        assert_eq!(alive_calls.get(), 2);
    }

    #[test]
    fn un_jeu_suivi_en_arriere_plan_garde_sa_session() {
        // processus fictif, hors des numéros réels
        let pid = u32::MAX - 7;
        assert!(!counted_in_background(pid));
        {
            let _a = Background::new(pid);
            let _b = Background::new(pid - 1);
            assert!(counted_in_background(pid) && counted_in_background(pid - 1));
        }
        assert!(!counted_in_background(pid) && !counted_in_background(pid - 1));
    }
}
