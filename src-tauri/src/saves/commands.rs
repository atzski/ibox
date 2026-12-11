//! Commandes du panneau « Sauvegardes » et copie automatique en fin de partie.
//! Tout tourne hors du fil principal (`spawn_blocking`) : lecture du manifeste Ludusavi,
//! parcours de dossiers et copies peuvent prendre un moment.

use super::learn::{self, Candidate, GameRules};
use super::store::{self, Copy, Reason, Settings};
use super::sync::{self, Kind};
use super::drive;
use super::{item, ludusavi, rules, GameInfo, SaveItem, Shape};
use crate::library::commands::LibraryState;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Emitter, Manager};

type Res<T> = Result<T, String>;

fn data_dir(app: &AppHandle) -> Res<PathBuf> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn saves_root(app: &AppHandle) -> Res<PathBuf> {
    Ok(data_dir(app)?.join("saves"))
}

fn game_root(app: &AppHandle, game_id: i64) -> Res<PathBuf> {
    Ok(saves_root(app)?.join(game_id.to_string()))
}

/// Copies faites avant la 1.0.60 (sans chemins d'origine).
fn legacy_root(app: &AppHandle, game_id: i64) -> Res<PathBuf> {
    Ok(data_dir(app)?.join("save-backups").join(game_id.to_string()))
}

fn info(app: &AppHandle, game_id: i64) -> Res<GameInfo> {
    let mut g = app.state::<LibraryState>().with(|c| super::game_info(c, game_id).map_err(Into::into))?;
    // Android : pas de table des émulateurs ; la famille vient de l'émulateur Android choisi
    // (même profil que sur le bureau, pour que les copies passent d'un appareil à l'autre)
    if cfg!(target_os = "android") && !g.is_pc() && g.platform != "android" && g.profile.is_none() {
        g.profile = crate::launcher::android::save_family(app, game_id, &g.platform).map(String::from);
    }
    Ok(g)
}

/// Ouvre une page web : navigateur du système (bureau), intent `VIEW` (Android).
fn open_page(app: &AppHandle, url: &str) -> Res<()> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_ibox_android::IboxAndroidExt;
        let intent = tauri_plugin_ibox_android::Intent {
            action: Some("android.intent.action.VIEW".into()),
            data: Some(url.into()),
            flags: vec!["newTask".into()],
            ..Default::default()
        };
        app.ibox_android().launch(&intent).map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        crate::shell::open_target(url)
    }
}

/// Sauvegardes actuelles : règles de l'émulateur, manifeste (jeux PC) et emplacements ajoutés.
/// Renvoie aussi la raison d'un manifeste indisponible.
fn current(app: &AppHandle, g: &GameInfo, r: &GameRules) -> (Vec<SaveItem>, Option<String>) {
    let mut items = if g.is_pc() { Vec::new() } else { rules::find(g) };
    let mut note = None;
    if g.is_pc() {
        match ludusavi::find(app, g) {
            Ok(paths) => items.extend(paths.iter().map(|p| item(p, "Ludusavi", Shape::Game))),
            Err(e) => note = Some(e),
        }
    }
    for a in &r.added {
        let p = Path::new(a);
        if p.exists() && !items.iter().any(|s| p.starts_with(&s.path)) {
            let (shape, source) = rules::known(g, p).unwrap_or((Shape::Game, "Ajoutée"));
            items.push(item(p, source, shape));
        }
    }
    (items, note)
}

/// Une partie de ce jeu (ou son émulateur) est-elle ouverte ?
fn playing(app: &AppHandle, g: &GameInfo) -> bool {
    if !app.state::<crate::launcher::commands::LauncherState>().idle() {
        return true;
    }
    #[cfg(not(target_os = "android"))]
    {
        if g.exe.as_deref().is_some_and(crate::pc::running::exe_running) {
            return true;
        }
        if g.is_pc() && app.state::<LibraryState>().with(|c| Ok(crate::pc::running::find_game_process(c, g.id))).ok().flatten().is_some() {
            return true;
        }
    }
    false
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavesReport {
    pub items: Vec<SaveItem>,
    /// Copies, la plus récente d'abord.
    pub copies: Vec<Copy>,
    /// Fichiers vus changer pendant une partie, à confirmer.
    pub candidates: Vec<Candidate>,
    /// Emplacements ajoutés par le joueur (il peut les retirer).
    pub added: Vec<String>,
    pub settings: Settings,
    /// Une partie est en cours : rien ne peut être remis.
    pub playing: bool,
    /// Manifeste des jeux PC indisponible (hors ligne…).
    pub note: Option<String>,
    pub device: String,
    /// Copies des autres appareils (même émulateur), dans le dossier de synchronisation.
    pub remote: Vec<RemoteView>,
    pub sync_dir: Option<String>,
    /// Copies en conflit laissées par l'outil de synchronisation (ignorées).
    pub sync_conflicts: usize,
}

/// Copie d'un autre appareil, telle que le panneau la montre.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteView {
    #[serde(flatten)]
    pub copy: Copy,
    /// iBox sait où la remettre sur cet appareil.
    pub ready: bool,
}

/// Dossier de synchronisation choisi, s'il est toujours là.
fn sync_dir(app: &AppHandle) -> Res<Option<PathBuf>> {
    let root = saves_root(app)?;
    let s = store::load_settings(&root);
    if s.drive {
        let d = drive::cache_dir(&root);
        let _ = std::fs::create_dir_all(&d);
        return Ok(Some(d));
    }
    Ok(s.sync_dir.map(PathBuf::from).filter(|d| d.is_dir()))
}

/// Google Drive : rejoint le Drive pour un jeu (`only`) ou pour tout. Sans effet sans Drive.
fn drive_sync(app: &AppHandle, only: Option<&str>) -> Res<drive::Outcome> {
    let root = saves_root(app)?;
    let s = store::load_settings(&root);
    if !s.drive {
        return Ok(drive::Outcome::default());
    }
    if let Some(k) = only {
        note_recent(k);
    }
    let r = drive::mirror(&drive::cache_dir(&root), &super::device_name(), s.keep, only);
    drive::store_last(&root, &r);
    r
}

static RECENT: std::sync::Mutex<std::collections::BTreeMap<String, std::time::Instant>> = std::sync::Mutex::new(std::collections::BTreeMap::new());

fn note_recent(key: &str) {
    if let Ok(mut m) = RECENT.lock() {
        m.insert(key.to_string(), std::time::Instant::now());
    }
}

/// Google Drive pour un jeu : sa clé, puis son ancienne clé (jeux PC, `sync::legacy_key`).
fn drive_sync_game(app: &AppHandle, g: &GameInfo) -> Res<bool> {
    let mut changed = false;
    for key in sync::read_keys(g) {
        changed |= drive_sync(app, Some(&key))?.changed_here();
    }
    Ok(changed)
}

/// Fiche ouverte : nouvelles du Drive pour ce jeu dans un fil (une fois par 30 s au plus),
/// puis la fiche se recharge si quelque chose a changé ici.
fn drive_in_background(app: &AppHandle, g: &GameInfo) {
    let (game_id, key) = (g.id, sync::game_key(g));
    let recent = RECENT.lock().ok().and_then(|m| m.get(&key).copied()).is_some_and(|t| t.elapsed() < Duration::from_secs(30));
    if recent {
        return;
    }
    note_recent(&key);
    let (app, g) = (app.clone(), g.clone());
    std::thread::spawn(move || {
        if drive_sync_game(&app, &g).unwrap_or(false) {
            changed(&app, game_id);
        }
    });
}

/// Copies des autres appareils pour ce jeu (même émulateur), et copies en conflit ignorées.
fn others(app: &AppHandle, g: &GameInfo) -> Res<(Vec<sync::Remote>, usize)> {
    let Some(dir) = sync_dir(app)?.filter(|_| !sync::steam_cloud(&sync::game_key(g))) else { return Ok((Vec::new(), 0)) };
    let (all, conflicts) = sync::list_game(&dir, g);
    let me = super::device_name();
    let profile = sync::profile_of(g);
    Ok((all.into_iter().filter(|r| r.meta.copy.device != me && r.meta.profile == profile).collect(), conflicts))
}

fn view(r: &sync::Remote, ready: bool) -> RemoteView {
    RemoteView { copy: Copy { id: r.id.clone(), ..r.meta.copy.clone() }, ready }
}

/// Après une copie locale : envoi dans le dossier de synchronisation (s'il y en a un), puis
/// nouveau point commun. Une erreur n'empêche pas la copie locale (elle est notée).
fn share(app: &AppHandle, g: &GameInfo, root: &Path, copy: &Copy) {
    let Ok(Some(dir)) = sync_dir(app) else { return };
    // Steam Cloud s'en charge déjà : copie gardée ici seulement
    if sync::steam_cloud(&sync::game_key(g)) {
        return;
    }
    let mut st = sync::load_state(root);
    if st.base.as_deref() == Some(copy.content.as_str()) {
        return;
    }
    let keep = store::load_settings(&saves_root(app).unwrap_or_default()).keep;
    let items: Vec<SaveItem> = copy.items.iter().filter_map(|c| Path::new(&c.original).exists().then(|| item(Path::new(&c.original), &c.source, c.shape))).collect();
    let capture = game_capture(app, g, &items);
    match sync::export(&dir, g, &root.join(&copy.id), copy, keep, &super::device_name(), capture.as_deref()) {
        Ok(_) => {
            st.base = Some(copy.content.clone());
            st.base_date = Some(copy.date.clone());
            let _ = sync::store_state(root, &st);
            if store::load_settings(&saves_root(app).unwrap_or_default()).drive {
                let (app, key) = (app.clone(), sync::game_key(g));
                std::thread::spawn(move || {
                    let _ = drive_sync(&app, Some(&key));
                });
            }
        }
        Err(e) => eprintln!("iBox : synchronisation des sauvegardes impossible — {e}"),
    }
}

fn report(app: &AppHandle, game_id: i64) -> Res<SavesReport> {
    let g = info(app, game_id)?;
    let root = game_root(app, game_id)?;
    let r = learn::load(&root);
    let (items, note) = current(app, &g, &r);
    let (remotes, sync_conflicts) = others(app, &g)?;
    let remote = remotes.iter().map(|x| view(x, sync::targets(&g, x, &items).is_some())).collect();
    let settings = store::load_settings(&saves_root(app)?);
    if settings.drive {
        drive_in_background(app, &g);
    }
    Ok(SavesReport {
        remote,
        sync_dir: if settings.drive { Some("Google Drive".into()) } else { settings.sync_dir.clone() },
        sync_conflicts,
        items,
        copies: store::list(&root, Some(&legacy_root(app, game_id)?)),
        candidates: r.candidates.clone(),
        added: r.added.clone(),
        settings,
        playing: playing(app, &g),
        note,
        device: super::device_name(),
    })
}

async fn blocking<T: Send + 'static>(app: AppHandle, f: impl FnOnce(&AppHandle) -> Res<T> + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(move || f(&app)).await.map_err(|e| e.to_string())?
}

fn changed(app: &AppHandle, game_id: i64) {
    let _ = app.emit("saves://changed", game_id);
}

#[tauri::command]
pub async fn saves_list(app: AppHandle, game_id: i64) -> Res<SavesReport> {
    blocking(app, move |app| report(app, game_id)).await
}

/// Copie maintenant (raison « manuelle » ou « ajout »).
fn copy_now(app: &AppHandle, game_id: i64, reason: Reason) -> Res<Copy> {
    let g = info(app, game_id)?;
    let root = game_root(app, game_id)?;
    let (items, note) = current(app, &g, &learn::load(&root));
    if items.is_empty() {
        return Err(note.unwrap_or_else(|| "Aucune sauvegarde trouvée pour ce jeu.".into()));
    }
    let c = store::make_copy(&root, &items, reason, &crate::library::now_iso(), &super::device_name())?;
    store::prune(&root, store::load_settings(&saves_root(app)?).keep);
    share(app, &g, &root, &c);
    Ok(c)
}

#[tauri::command]
pub async fn saves_backup(app: AppHandle, game_id: i64) -> Res<Copy> {
    blocking(app, move |app| copy_now(app, game_id, Reason::Manual)).await
}

/// Remet une copie. Refusé pendant une partie ; la sauvegarde actuelle est d'abord copiée.
#[tauri::command]
pub async fn saves_restore(app: AppHandle, game_id: i64, copy_id: String) -> Res<SavesReport> {
    blocking(app, move |app| {
        let g = info(app, game_id)?;
        if playing(app, &g) {
            return Err("Fermez le jeu et son émulateur avant de remettre une sauvegarde.".into());
        }
        let root = game_root(app, game_id)?;
        let dir = store::copy_dir(&root, &legacy_root(app, game_id)?, &copy_id)?;
        let copy = store::read_copy(&dir)?;
        let r = learn::load(&root);
        let (items, _) = current(app, &g, &r);
        // seulement vers un emplacement que les règles du jeu donnent encore (ou ajouté par le
        // joueur), ou vers une sauvegarde effacée depuis, dans un dossier qui existe toujours
        for it in &copy.items {
            let p = Path::new(&it.original);
            let known = items.iter().any(|s| s.path == it.original) || r.added.iter().any(|a| p.starts_with(a));
            let recreate = !p.exists() && p.parent().is_some_and(Path::is_dir);
            if !known && !recreate {
                return Err(format!("Emplacement de sauvegarde inattendu : {}", it.original));
            }
        }
        // copie de sûreté de ce qui va être remplacé
        let replaced: Vec<SaveItem> = items.into_iter().filter(|s| copy.items.iter().any(|c| c.original == s.path)).collect();
        if !replaced.is_empty() {
            store::make_copy(&root, &replaced, Reason::BeforeRestore, &crate::library::now_iso(), &super::device_name())
                .map_err(|e| format!("Copie de la sauvegarde actuelle impossible, rien n'a été remplacé : {e}"))?;
        }
        for it in &copy.items {
            store::put_back(&dir, it)?;
        }
        store::prune(&root, store::load_settings(&saves_root(app)?).keep);
        changed(app, game_id);
        report(app, game_id)
    })
    .await
}

#[tauri::command]
pub async fn saves_delete(app: AppHandle, game_id: i64, copy_id: String) -> Res<SavesReport> {
    blocking(app, move |app| {
        let dir = store::copy_dir(&game_root(app, game_id)?, &legacy_root(app, game_id)?, &copy_id)?;
        std::fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
        report(app, game_id)
    })
    .await
}

/// Le joueur montre un fichier ou un dossier de sauvegarde : il est gardé pour ce jeu, puis copié.
#[tauri::command]
pub async fn saves_add(app: AppHandle, game_id: i64, path: String) -> Res<SavesReport> {
    blocking(app, move |app| {
        let p = PathBuf::from(&path);
        learn::acceptable(&p, &data_dir(app)?)?;
        let root = game_root(app, game_id)?;
        let mut r = learn::load(&root);
        if !r.added.contains(&path) {
            r.added.push(path.clone());
        }
        r.candidates.retain(|c| !Path::new(&c.path).starts_with(&p));
        r.dismissed.retain(|d| *d != path);
        learn::store(&root, &r)?;
        copy_now(app, game_id, Reason::Added)?;
        report(app, game_id)
    })
    .await
}

/// Réponse du joueur à un candidat : c'est la sauvegarde (gardée, copiée) ou non (écartée).
#[tauri::command]
pub async fn saves_candidate(app: AppHandle, game_id: i64, path: String, keep: bool) -> Res<SavesReport> {
    if keep {
        return saves_add(app, game_id, path).await;
    }
    blocking(app, move |app| {
        let root = game_root(app, game_id)?;
        let mut r = learn::load(&root);
        r.candidates.retain(|c| c.path != path);
        if !r.dismissed.contains(&path) {
            r.dismissed.push(path);
        }
        learn::store(&root, &r)?;
        report(app, game_id)
    })
    .await
}

/// Retire un emplacement ajouté par le joueur (les copies restent).
#[tauri::command]
pub async fn saves_forget(app: AppHandle, game_id: i64, path: String) -> Res<SavesReport> {
    blocking(app, move |app| {
        let root = game_root(app, game_id)?;
        let mut r = learn::load(&root);
        r.added.retain(|a| *a != path);
        learn::store(&root, &r)?;
        report(app, game_id)
    })
    .await
}

/// Montre une sauvegarde (ou le dossier des copies) dans l'Explorateur.
/// Seuls les emplacements connus d'iBox pour ce jeu sont acceptés.
#[tauri::command]
pub async fn saves_reveal(app: AppHandle, game_id: i64, path: Option<String>) -> Res<()> {
    blocking(app, move |app| match path {
        Some(p) => {
            let rep = report(app, game_id)?;
            if !rep.items.iter().any(|s| s.path == p) && !rep.candidates.iter().any(|c| c.path == p) {
                return Err("Emplacement inconnu.".into());
            }
            crate::shell::reveal(Path::new(&p))
        }
        None => {
            let d = game_root(app, game_id)?;
            std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
            crate::shell::reveal(&d)
        }
    })
    .await
}

/// Lit (ou change) les réglages des copies.
#[tauri::command]
pub async fn saves_settings(app: AppHandle, settings: Option<Settings>) -> Res<Settings> {
    blocking(app, move |app| {
        let root = saves_root(app)?;
        match settings {
            Some(mut s) => {
                s.sync_dir = s.sync_dir.filter(|d| !d.trim().is_empty());
                // un seul moyen à la fois ; Google Drive seulement une fois connecté
                s.drive = s.drive && s.sync_dir.is_none() && drive::connected();
                if let Some(d) = &s.sync_dir {
                    let p = Path::new(d);
                    if !p.is_dir() {
                        return Err("Dossier de synchronisation introuvable.".into());
                    }
                    if p.starts_with(data_dir(app)?) || p.components().count() <= 1 {
                        return Err("Choisissez un dossier à vous, synchronisé par votre outil (Google Drive, OneDrive, Dropbox, Syncthing…).".into());
                    }
                }
                let first = s.sync_dir.is_some() && store::load_settings(&root).sync_dir != s.sync_dir;
                let saved = store::save_settings(&root, s)?;
                if first {
                    // nouveau dossier : les sauvegardes déjà là partent tout de suite
                    let app = app.clone();
                    std::thread::spawn(move || {
                        let _ = backup_all(&app);
                    });
                }
                Ok(saved)
            }
            None => Ok(store::load_settings(&root)),
        }
    })
    .await
}

/// Fin d'une partie : copie automatique si une sauvegarde a changé, sinon recherche des fichiers
/// changés pendant la partie (émulateur inconnu). Dans un fil, quelques secondes après la fin
/// (l'émulateur finit d'écrire). `started` : début de la partie.
pub fn after_game(app: &AppHandle, game_id: i64, started: SystemTime) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(3));
        if let Err(e) = auto_copy(&app, game_id, started) {
            eprintln!("iBox : copie automatique des sauvegardes impossible — {e}");
        }
    });
}

fn auto_copy(app: &AppHandle, game_id: i64, started: SystemTime) -> Res<()> {
    let settings = store::load_settings(&saves_root(app)?);
    if !settings.auto {
        return Ok(());
    }
    let g = info(app, game_id)?;
    let root = game_root(app, game_id)?;
    let mut r = learn::load(&root);
    let (mut items, _) = current(app, &g, &r);
    let since = started.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0) - 2;
    if items.is_empty() {
        // emplacement connu de l'émulateur : adopté sans rien demander
        let known = learn::known_changed(&rules::patterns(&g), since);
        if !known.is_empty() {
            for k in known {
                let k = k.display().to_string();
                if !r.added.contains(&k) {
                    r.added.push(k);
                }
            }
            learn::store(&root, &r)?;
            items = current(app, &g, &r).0;
        }
    }
    if items.is_empty() {
        let fresh = learn::changed_since(&learn::roots(&g), since, &[data_dir(app)?]);
        if learn::merge_candidates(&mut r, fresh) {
            learn::store(&root, &r)?;
            changed(app, game_id);
        }
        return Ok(());
    }
    if copy_if_changed(app, &g, &root, &items)? {
        changed(app, game_id);
    }
    Ok(())
}

/// Copie (et partage) la sauvegarde si elle a changé depuis la dernière copie.
fn copy_if_changed(app: &AppHandle, g: &GameInfo, root: &Path, items: &[SaveItem]) -> Res<bool> {
    let last = store::list(root, None).into_iter().find(|c| !c.reason.kept_apart());
    if items.is_empty() || last.is_some_and(|c| c.fingerprint == store::fingerprint(items)) {
        return Ok(false);
    }
    let settings = store::load_settings(&saves_root(app)?);
    let c = store::make_copy(root, items, Reason::Auto, &crate::library::now_iso(), &super::device_name())?;
    store::prune(root, settings.keep);
    share(app, g, root, &c);
    Ok(true)
}

/// Jeux qui peuvent avoir une sauvegarde : un émulateur choisi ou une installation PC.
fn playable_games(app: &AppHandle) -> Res<Vec<i64>> {
    // Android : l'émulateur se choisit au lancement (`launcher/android.rs`) ; tout jeu de console
    // avec son fichier peut avoir une sauvegarde
    let sql = if cfg!(target_os = "android") {
        "SELECT g.id FROM games g
         WHERE g.platform_id NOT IN ('pc', 'android')
           AND EXISTS (SELECT 1 FROM game_files f WHERE f.game_id = g.id AND f.role = 'main')"
    } else {
        "SELECT g.id FROM games g
             WHERE (g.platform_id = 'pc' AND EXISTS (SELECT 1 FROM pc_installs i WHERE i.game_id = g.id))
                OR (g.platform_id <> 'pc' AND (g.emulator_id IS NOT NULL
                    OR EXISTS (SELECT 1 FROM platform_emulators pe WHERE pe.platform_id = g.platform_id)))"
    };
    app.state::<LibraryState>().with(|c| {
        let mut st = c.prepare(sql)?;
        let ids = st.query_map([], |r| r.get::<_, i64>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(ids)
    })
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BackupAll {
    /// Jeux dont une sauvegarde a été trouvée.
    pub found: usize,
    /// Copies faites (sauvegarde nouvelle ou changée).
    pub copied: usize,
}

/// Toutes les sauvegardes trouvées, copiées d'un coup (et envoyées vers les autres appareils
/// si la synchronisation est en place). Les jeux dont rien n'a changé ne sont pas recopiés.
fn backup_all(app: &AppHandle) -> Res<BackupAll> {
    let mut out = BackupAll::default();
    for id in playable_games(app)? {
        let Ok(g) = info(app, id) else { continue };
        let emulator = if cfg!(target_os = "android") { g.profile.is_some() } else { g.exe.is_some() };
        if !g.is_pc() && !emulator {
            continue;
        }
        let root = game_root(app, id)?;
        let (items, _) = current(app, &g, &learn::load(&root));
        if items.is_empty() {
            continue;
        }
        out.found += 1;
        if copy_if_changed(app, &g, &root, &items).unwrap_or(false) {
            out.copied += 1;
            changed(app, id);
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn saves_backup_all(app: AppHandle) -> Res<BackupAll> {
    blocking(app, |app| backup_all(app)).await
}

// ——— Synchronisation par un dossier (lot 2) ———

/// Proposition faite avant de lancer un jeu.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncOffer {
    pub kind: Kind,
    pub remote: RemoteView,
    /// Image du jeu jointe à la copie distante (`data:image/jpeg;base64,…`).
    pub remote_capture: Option<String>,
    /// Sauvegarde de cet appareil (aucune : `None`).
    pub local: Option<LocalView>,
    /// Nom de cet appareil.
    pub device: String,
    /// La copie distante est datée du futur (plus de 10 minutes) : une des deux horloges est
    /// fausse, la date ne dit pas laquelle est la plus récente.
    pub clock_ahead: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalView {
    pub size: u64,
    pub modified: Option<String>,
    pub capture: Option<String>,
}

/// Image du jeu pour une copie : dernière capture iBox de ce jeu, sinon image laissée par
/// l'émulateur à côté de la sauvegarde. Miniature JPEG de 256 Ko au plus.
fn game_capture(app: &AppHandle, g: &GameInfo, items: &[SaveItem]) -> Option<Vec<u8>> {
    let path = crate::capture::latest_for_game(app, &g.title).or_else(|| sync::emulator_image(items))?;
    let bytes = std::fs::read(path).ok()?;
    if bytes.starts_with(&[0xFF, 0xD8]) {
        return (bytes.len() <= sync::MAX_CAPTURE).then_some(bytes);
    }
    crate::capture::thumbnail(&bytes)
}

fn data_url(jpeg: &[u8]) -> String {
    use base64::Engine;
    format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(jpeg))
}

/// Image jointe à une copie distante, lue dans son dossier.
fn remote_capture(r: &sync::Remote) -> Option<String> {
    let name = r.meta.capture.as_deref().filter(|n| *n == store::CAPTURE)?;
    let bytes = std::fs::read(r.dir.join(name)).ok().filter(|b| b.len() <= sync::MAX_CAPTURE && b.starts_with(&[0xFF, 0xD8]))?;
    Some(data_url(&bytes))
}

/// Avant de lancer un jeu : une copie plus récente venue d'un autre appareil, ou un conflit ?
#[tauri::command]
pub async fn saves_sync_check(app: AppHandle, game_id: i64) -> Res<Option<SyncOffer>> {
    blocking(app, move |app| {
        let g = info(app, game_id)?;
        if let Err(e) = drive_sync_game(app, &g) {
            eprintln!("iBox : Google Drive avant la partie — {e}");
        }
        let (remotes, _) = others(app, &g)?;
        if remotes.is_empty() {
            return Ok(None);
        }
        let root = game_root(app, game_id)?;
        let (items, _) = current(app, &g, &learn::load(&root));
        let paths: Vec<PathBuf> = items.iter().map(|s| PathBuf::from(&s.path)).collect();
        let local = (!paths.is_empty()).then(|| store::content_hash(&paths));
        let st = sync::load_state(&root);
        let Some((kind, r)) = sync::decide(&remotes, &st, local.as_deref()) else { return Ok(None) };
        let now = SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
        let (kind, clock_ahead) = sync::judge(kind, &r.meta.copy.date, now);
        let ready = sync::targets(&g, r, &items).is_some();
        let local_view = (!items.is_empty()).then(|| LocalView {
            size: items.iter().map(|s| s.size).sum(),
            modified: items.iter().filter_map(|s| s.modified.clone()).max(),
            capture: game_capture(app, &g, &items).map(|b| data_url(&b)),
        });
        Ok(Some(SyncOffer { kind, remote_capture: remote_capture(r), remote: view(r, ready), local: local_view, device: super::device_name(), clock_ahead }))
    })
    .await
}

/// Reprend la copie d'un autre appareil : même sûreté qu'une restauration (pas pendant une
/// partie, sauvegarde d'ici copiée d'abord), puis nouveau point commun.
#[tauri::command]
pub async fn saves_sync_apply(app: AppHandle, game_id: i64, remote_id: String) -> Res<SavesReport> {
    blocking(app, move |app| {
        let g = info(app, game_id)?;
        if playing(app, &g) {
            return Err("Fermez le jeu et son émulateur avant de remettre une sauvegarde.".into());
        }
        let (remotes, _) = others(app, &g)?;
        let r = remotes.iter().find(|x| x.id == remote_id).ok_or("Copie introuvable dans le dossier de synchronisation.")?;
        let root = game_root(app, game_id)?;
        let (items, _) = current(app, &g, &learn::load(&root));
        let targets = sync::targets(&g, r, &items).ok_or("iBox ne sait pas encore où ranger cette sauvegarde sur cet appareil : lancez le jeu une fois ici, puis réessayez.")?;
        let replaced: Vec<SaveItem> = items.into_iter().filter(|s| targets.iter().any(|t| t.original == s.path)).collect();
        if !replaced.is_empty() {
            store::make_copy(&root, &replaced, Reason::BeforeRestore, &crate::library::now_iso(), &super::device_name())
                .map_err(|e| format!("Copie de la sauvegarde actuelle impossible, rien n'a été remplacé : {e}"))?;
        }
        for t in &targets {
            store::put_back(&r.dir, t)?;
        }
        let mut st = sync::load_state(&root);
        st.base = Some(r.meta.copy.content.clone());
        st.base_date = Some(r.meta.copy.date.clone());
        sync::store_state(&root, &st)?;
        store::prune(&root, store::load_settings(&saves_root(app)?).keep);
        changed(app, game_id);
        report(app, game_id)
    })
    .await
}

/// Le joueur garde la sauvegarde de cet appareil : cette copie distante n'est plus proposée.
#[tauri::command]
pub async fn saves_sync_keep(app: AppHandle, game_id: i64, remote_id: String) -> Res<()> {
    blocking(app, move |app| {
        let root = game_root(app, game_id)?;
        let mut st = sync::load_state(&root);
        if !st.ignored.contains(&remote_id) {
            st.ignored.push(remote_id);
        }
        sync::store_state(&root, &st)
    })
    .await
}

/// « Garder les deux » : la sauvegarde d'ici reste en place, la copie de l'autre appareil est
/// rangée dans l'historique de ce jeu (raison « autre appareil », remise plus tard comme une
/// autre copie) et n'est plus proposée. Rien n'est remplacé.
#[tauri::command]
pub async fn saves_sync_keep_both(app: AppHandle, game_id: i64, remote_id: String) -> Res<()> {
    blocking(app, move |app| {
        let g = info(app, game_id)?;
        let (remotes, _) = others(app, &g)?;
        let r = remotes.iter().find(|x| x.id == remote_id).ok_or("Copie introuvable dans le dossier de synchronisation.")?;
        let root = game_root(app, game_id)?;
        let (items, _) = current(app, &g, &learn::load(&root));
        let targets = sync::targets(&g, r, &items).ok_or("iBox ne sait pas encore où ranger cette sauvegarde sur cet appareil : lancez le jeu une fois ici, puis réessayez.")?;
        store::import_copy(&root, &r.dir, &Copy { items: targets, ..r.meta.copy.clone() })?;
        let mut st = sync::load_state(&root);
        if !st.ignored.contains(&remote_id) {
            st.ignored.push(remote_id);
        }
        sync::store_state(&root, &st)?;
        store::prune(&root, store::load_settings(&saves_root(app)?).keep);
        changed(app, game_id);
        Ok(())
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    pub dir: Option<String>,
    pub drive: DriveStatus,
    /// Le dossier choisi n'existe plus (disque débranché, outil désinstallé).
    pub missing: bool,
    pub device: String,
    pub devices: Vec<sync::Device>,
}

#[tauri::command]
pub async fn saves_sync_status(app: AppHandle) -> Res<SyncStatus> {
    blocking(app, move |app| {
        status(app)
    })
    .await
}

fn status(app: &AppHandle) -> Res<SyncStatus> {
    let root = saves_root(app)?;
    let s = store::load_settings(&root);
    let dir = s.sync_dir.clone();
    let found = dir.as_deref().map(Path::new).filter(|d| d.is_dir());
    let last = drive::load_last(&root);
    Ok(SyncStatus {
        missing: dir.is_some() && found.is_none(),
        devices: sync_dir(app)?.as_deref().map(sync::devices).unwrap_or_default(),
        device: super::device_name(),
        drive: DriveStatus { available: drive::available(), connected: s.drive && drive::connected(), last_sync: last.date, error: last.error },
        dir,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveStatus {
    /// Cette version d'iBox a un identifiant d'application Google.
    pub available: bool,
    pub connected: bool,
    pub last_sync: Option<String>,
    pub error: Option<String>,
}

/// Connexion à Google Drive (page de Google dans le navigateur, 5 minutes au plus), puis
/// première synchronisation. Remplace le dossier de synchronisation.
#[tauri::command]
pub async fn saves_drive_connect(app: AppHandle) -> Res<SyncStatus> {
    blocking(app, move |app| {
        drive::connect(|url| open_page(app, url))?;
        let root = saves_root(app)?;
        let s = store::load_settings(&root);
        store::save_settings(&root, Settings { drive: true, sync_dir: None, ..s })?;
        // première synchronisation dans un fil : la page de réglages n'attend pas
        let bg = app.clone();
        std::thread::spawn(move || {
            let _ = backup_all(&bg);
            let _ = drive_sync(&bg, None);
            let _ = bg.emit("saves://drive", ());
        });
        status(app)
    })
    .await
}

/// Arrête l'attente d'une connexion à Google (page fermée, changement d'avis).
#[tauri::command]
pub fn saves_drive_cancel() {
    drive::cancel();
}

/// Synchroniser maintenant (tous les jeux).
#[tauri::command]
pub async fn saves_drive_sync(app: AppHandle) -> Res<SyncStatus> {
    blocking(app, move |app| {
        drive_sync(app, None)?;
        status(app)
    })
    .await
}

/// Déconnexion : accès retiré chez Google, copies des autres appareils gardées ici effacées
/// (celles de cet appareil restent dans ses copies locales).
#[tauri::command]
pub async fn saves_drive_disconnect(app: AppHandle) -> Res<SyncStatus> {
    blocking(app, move |app| {
        drive::disconnect();
        let root = saves_root(app)?;
        let s = store::load_settings(&root);
        store::save_settings(&root, Settings { drive: false, ..s })?;
        let _ = std::fs::remove_dir_all(drive::cache_dir(&root));
        let _ = std::fs::remove_file(root.join("drive.json"));
        status(app)
    })
    .await
}
