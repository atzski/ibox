//! Stockage sur Android : place des volumes, déplacement de la bibliothèque entre la mémoire
//! interne et la carte SD, reprise d'une installation existante (docs/ANDROID.md §23).
//!
//! | Commande | Rôle |
//! |---|---|
//! | `android_storage_overview` | volumes (place, alerte), place prise par iBox (jeux par console, images, sauvegardes), emplacement des nouveaux jeux, déplacement en attente |
//! | `android_storage_new_games_set` | volume où ranger les nouveaux jeux (`<volume>/ROMs`, voir [`new_games_dir`]) |
//! | `android_move_plan`, `android_move_run`, `android_move_cancel`, `android_move_abandon` | déplacement vérifié et repris après interruption ([`transfer`]) ; progression sur `android-move://progress` |
//! | `android_existing_scan`, `android_existing_apply`, `android_existing_media` | installation existante (ES-DE, dossiers rangés), reprise telle quelle ([`existing`]) |
//!
//! Pour l'assistant du premier démarrage : [`existing_scan`] (lecture seule) et
//! [`existing_apply`] (ajout des dossiers choisis, sans rien déplacer), [`new_games_dir`].
//!
//! Compilé partout (tests sous Windows) ; les volumes viennent du plugin `ibox-android`
//! (simulés par la version d'essai sur PC).

pub mod existing;
pub mod rebase;
pub mod space;
pub mod transfer;

use crate::library::commands::LibraryState;
use crate::library::repo;
use crate::manuals::commands::ManualState;
use crate::metadata::commands::MetadataState;
use crate::metadata::MediaKind;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_ibox_android::{IboxAndroidExt, Volume};
use transfer::{Item, Journal, Kind, Phase};

static RUNNING: AtomicBool = AtomicBool::new(false);
static CANCEL: AtomicBool = AtomicBool::new(false);

const SETTINGS: &str = "android-storage.json";
const JOURNAL: &str = "android-move.json";
/// Dossier d'iBox sur un volume qui n'est pas celui de ses données (images et manuels).
const IBOX_DIR: &str = "iBox";

/// Sauvegardes des émulateurs, par volume : (émulateur, dossier relatif à la racine du volume).
const SAVE_DIRS: &[(&str, &str)] = &[
    ("RetroArch", "RetroArch/saves"),
    ("RetroArch", "RetroArch/states"),
    ("PPSSPP", "PSP/SAVEDATA"),
    ("PPSSPP", "PSP/PPSSPP_STATE"),
];

/// Réglages des émulateurs et d'ES-DE où iBox met les chemins à jour, relatifs à un volume.
/// Ceux de `Android/data` ne sont lisibles que sur Android 10 et moins : essayés, sans plus.
const CONFIGS: &[(&str, &str)] = &[
    ("RetroArch", "RetroArch/retroarch.cfg"),
    ("RetroArch", "Android/data/com.retroarch/files/retroarch.cfg"),
    ("RetroArch", "Android/data/com.retroarch.aarch64/files/retroarch.cfg"),
    ("RetroArch", "Android/data/com.retroarch.ra32/files/retroarch.cfg"),
    ("PPSSPP", "PSP/SYSTEM/ppsspp.ini"),
    ("ES-DE", "ES-DE/settings/es_settings.xml"),
];

/// `rel` (« RetroArch/saves ») sous `root`, composant par composant : sous Windows (version
/// d'essai), `join("RetroArch/saves")` laisserait un « / » que les réglages n'écrivent pas.
fn under(root: &Path, rel: &str) -> PathBuf {
    rel.split('/').fold(root.to_path_buf(), |p, c| p.join(c))
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

/// Volumes montés, la mémoire interne d'abord.
fn volumes(app: &AppHandle) -> Result<Vec<Volume>, String> {
    let mut v: Vec<Volume> = app.ibox_android().storage_status().map_err(|e| e.to_string())?.volumes.into_iter().filter(|v| v.mounted).collect();
    v.sort_by_key(|v| !v.primary);
    Ok(v)
}

fn roots(vols: &[Volume]) -> Vec<PathBuf> {
    vols.iter().map(|v| PathBuf::from(&v.path)).collect()
}

/// Volume d'un chemin ; hors de tout volume (données privées d'iBox) : la mémoire interne.
fn volume_index(path: &Path, roots: &[PathBuf]) -> usize {
    let refs: Vec<&Path> = roots.iter().map(PathBuf::as_path).collect();
    space::volume_of(path, &refs).unwrap_or(0)
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Settings {
    /// Volume choisi pour les nouveaux jeux (racine du volume).
    new_games: Option<String>,
}

fn load_settings(data: &Path) -> Settings {
    fs::read_to_string(data.join(SETTINGS)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// Dossier des nouveaux jeux : `ROMs` du volume choisi s'il est monté, sinon de la mémoire
/// interne (rangement d'ES-DE : un sous-dossier par console). Pour l'assistant et les
/// téléchargements à venir.
pub fn new_games_dir(app: &AppHandle) -> Option<PathBuf> {
    let vols = volumes(app).ok()?;
    let chosen = data_dir(app).ok().and_then(|d| load_settings(&d).new_games);
    let vol = chosen.and_then(|c| vols.iter().find(|v| v.path == c)).or_else(|| vols.first())?;
    Some(PathBuf::from(&vol.path).join("ROMs"))
}

// ——— Vue d'ensemble ———

#[derive(Serialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ConsoleUsage {
    platform: String,
    games: u64,
    bytes: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SaveUsage {
    emulator: String,
    path: String,
    bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeInfo {
    path: String,
    label: String,
    primary: bool,
    removable: bool,
    total: Option<u64>,
    free: Option<u64>,
    level: space::Level,
    consoles: Vec<ConsoleUsage>,
    games_bytes: u64,
    media_bytes: u64,
    saves: Vec<SaveUsage>,
    saves_bytes: u64,
    /// Volume des nouveaux jeux.
    new_games: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    from: String,
    to: String,
    phase: Phase,
    bytes: u64,
    items: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    volumes: Vec<VolumeInfo>,
    new_games_dir: Option<String>,
    pending: Option<Pending>,
    running: bool,
}

fn games_by_volume(app: &AppHandle, roots: &[PathBuf]) -> Vec<BTreeMap<String, (std::collections::HashSet<i64>, u64)>> {
    let mut out = vec![BTreeMap::new(); roots.len()];
    let rows: Vec<(String, i64, String, i64)> = app
        .state::<LibraryState>()
        .with(|c| {
            let mut stmt = c.prepare("SELECT g.platform_id, g.id, f.path, f.size FROM game_files f JOIN games g ON g.id = f.game_id WHERE f.status = 'present'")?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
            Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
        })
        .unwrap_or_default();
    for (platform, id, path, size) in rows {
        let refs: Vec<&Path> = roots.iter().map(PathBuf::as_path).collect();
        let Some(i) = space::volume_of(Path::new(&path), &refs) else { continue };
        let e: &mut (std::collections::HashSet<i64>, u64) = out[i].entry(platform).or_default();
        e.0.insert(id);
        e.1 += size.max(0) as u64;
    }
    out
}

fn overview(app: &AppHandle) -> Result<Overview, String> {
    let data = data_dir(app)?;
    let vols = volumes(app)?;
    let roots = roots(&vols);
    let settings = load_settings(&data);
    let games = games_by_volume(app, &roots);
    let media_root = crate::storage::root(&data);
    let media_vol = volume_index(&media_root, &roots);
    let media_bytes = crate::storage::tree_bytes(&media_root.join(crate::storage::MEDIA)) + crate::storage::tree_bytes(&media_root.join(crate::storage::MANUALS));
    let new_games_vol = settings.new_games.as_deref().and_then(|c| vols.iter().position(|v| v.path == c)).unwrap_or(0);
    let volumes = vols
        .iter()
        .enumerate()
        .map(|(i, v)| {
            let mut consoles: Vec<ConsoleUsage> = games[i].iter().map(|(p, (ids, bytes))| ConsoleUsage { platform: p.clone(), games: ids.len() as u64, bytes: *bytes }).collect();
            consoles.sort_by(|a, b| b.bytes.cmp(&a.bytes));
            let saves: Vec<SaveUsage> = SAVE_DIRS
                .iter()
                .map(|(emu, rel)| (emu, under(&roots[i], rel)))
                .filter(|(_, p)| p.is_dir())
                .map(|(emu, p)| SaveUsage { emulator: emu.to_string(), bytes: crate::storage::tree_bytes(&p), path: p.to_string_lossy().into_owned() })
                .collect();
            VolumeInfo {
                path: v.path.clone(),
                label: v.label.clone(),
                primary: v.primary,
                removable: v.removable,
                total: v.total,
                free: v.free,
                level: match (v.total, v.free) {
                    (Some(t), Some(f)) => space::level(t, f),
                    _ => space::Level::Ok,
                },
                games_bytes: consoles.iter().map(|c| c.bytes).sum(),
                consoles,
                media_bytes: if i == media_vol { media_bytes } else { 0 },
                saves_bytes: saves.iter().map(|s| s.bytes).sum(),
                saves,
                new_games: i == new_games_vol,
            }
        })
        .collect();
    let pending = Journal::load(&data.join(JOURNAL)).map(|j| Pending { bytes: j.bytes(), items: j.active().count(), from: j.from_volume, to: j.to_volume, phase: j.phase });
    Ok(Overview { volumes, new_games_dir: new_games_dir(app).map(|p| p.to_string_lossy().into_owned()), pending, running: RUNNING.load(Ordering::Relaxed) })
}

#[tauri::command]
pub async fn android_storage_overview(app: AppHandle) -> Result<Overview, String> {
    tauri::async_runtime::spawn_blocking(move || overview(&app)).await.map_err(|e| e.to_string())?
}

/// Volume des nouveaux jeux (racine d'un volume monté).
#[tauri::command]
pub async fn android_storage_new_games_set(app: AppHandle, volume: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let vols = volumes(&app)?;
        let vol = vols.iter().find(|v| v.path == volume).ok_or("Ce stockage n'est pas branché.")?;
        let data = data_dir(&app)?;
        let settings = Settings { new_games: (!vol.primary).then(|| vol.path.clone()) };
        fs::create_dir_all(&data).map_err(|e| e.to_string())?;
        fs::write(data.join(SETTINGS), serde_json::to_string_pretty(&settings).unwrap_or_default()).map_err(|e| e.to_string())?;
        Ok(PathBuf::from(&vol.path).join("ROMs").to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ——— Déplacement ———

/// Ce qu'on déplace.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Kinds {
    games: bool,
    media: bool,
    saves: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigChange {
    emulator: String,
    path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovePlan {
    from: String,
    to: String,
    items: Vec<Item>,
    bytes: u64,
    /// Octets qui restent à copier (moins ce qui est déjà copié, en reprise).
    needed: u64,
    free: Option<u64>,
    enough: bool,
    /// Réglages d'émulateurs qui seront mis à jour.
    configs: Vec<ConfigChange>,
    /// Plan d'un déplacement commencé (reprise).
    resume: bool,
}

/// Réglages trouvés sur tous les volumes.
fn config_files(roots: &[PathBuf]) -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    for r in roots {
        for (emu, rel) in CONFIGS {
            let p = under(r, rel);
            if p.is_file() {
                out.push((emu.to_string(), p));
            }
        }
    }
    out
}

fn pairs_of<'a>(items: impl Iterator<Item = &'a Item>) -> Vec<(String, String)> {
    items.map(|i| (i.from.to_string_lossy().into_owned(), i.to.to_string_lossy().into_owned())).collect()
}

fn make_item(kind: Kind, label: String, from: PathBuf, to: PathBuf, blocked: Option<String>) -> Item {
    let files = transfer::files_of(&from);
    Item { kind, label, owned: transfer::empty_or_missing(&to), bytes: files.iter().map(|f| f.1).sum(), files: files.len() as u64, from, to, blocked }
}

/// Liste ce qui part de `from` vers `to`.
fn build_items(app: &AppHandle, data: &Path, roots: &[PathBuf], from: usize, to: usize, kinds: Kinds) -> Result<Vec<Item>, String> {
    let (from_root, to_root) = (&roots[from], &roots[to]);
    let mut items = Vec::new();
    if kinds.games {
        let folders = app.state::<LibraryState>().with(|c| repo::list_folders(c))?;
        let mut paths: Vec<(PathBuf, String)> = folders
            .iter()
            .filter(|f| f.available)
            .map(|f| (PathBuf::from(&f.path), f.platform_id.clone().unwrap_or_else(|| Path::new(&f.path).file_name().unwrap_or_default().to_string_lossy().into_owned())))
            // strictement sur ce stockage : un dossier hors de tout stockage connu ne part pas
            .filter(|(p, _)| space::volume_of(p, &roots.iter().map(PathBuf::as_path).collect::<Vec<_>>()) == Some(from))
            .collect();
        paths.sort_by_key(|(p, _)| p.components().count());
        let mut taken: Vec<PathBuf> = Vec::new();
        for (path, label) in paths {
            if taken.iter().any(|t| path.starts_with(t)) {
                continue; // dans un dossier déjà déplacé
            }
            let rel = path.strip_prefix(from_root).map(Path::to_path_buf).unwrap_or_default();
            let blocked = rel.as_os_str().is_empty().then(|| "Dossier à la racine du stockage : iBox ne déplace pas tout un stockage. Rangez ces jeux dans un sous-dossier (ROMs…).".to_string());
            taken.push(path.clone());
            items.push(make_item(Kind::Games, label, path, to_root.join(rel), blocked));
        }
    }
    if kinds.media {
        let media_root = crate::storage::root(data);
        if volume_index(&media_root, roots) == from {
            // vers la mémoire interne : dossier des données d'iBox ; vers une carte : `iBox` à sa racine
            let target = if to == 0 { data.to_path_buf() } else { to_root.join(IBOX_DIR) };
            for (name, label) in [(crate::storage::MEDIA, "Images"), (crate::storage::MANUALS, "Manuels")] {
                let src = media_root.join(name);
                if src.is_dir() {
                    items.push(make_item(Kind::Media, label.into(), src, target.join(name), None));
                }
            }
        }
    }
    if kinds.saves {
        let configs = config_files(roots);
        for (emu, rel) in SAVE_DIRS {
            let src = under(from_root, rel);
            if !src.is_dir() || transfer::empty_or_missing(&src) {
                continue;
            }
            let dest = under(to_root, rel);
            let pair = vec![(src.to_string_lossy().into_owned(), dest.to_string_lossy().into_owned())];
            // sans réglage qui nomme ce dossier, l'émulateur continuerait d'écrire à l'ancien endroit
            let known = configs.iter().any(|(e, p)| e == emu && fs::read_to_string(p).ok().is_some_and(|t| rebase::rebase_text(&t, &pair).is_some()));
            let blocked = (!known).then(|| format!("{emu} garde ses sauvegardes ici et iBox ne peut pas changer son réglage : déplacez-les depuis {emu}."));
            items.push(make_item(Kind::Saves, emu.to_string(), src, dest, blocked));
        }
    }
    Ok(items)
}

fn needed_bytes(items: &[Item]) -> u64 {
    items
        .iter()
        .filter(|i| i.blocked.is_none())
        .flat_map(|i| transfer::files_of(&i.from).into_iter().map(move |(rel, size)| (i, rel, size)))
        .filter(|(i, rel, size)| {
            let dest = if rel.as_os_str().is_empty() { i.to.clone() } else { i.to.join(rel) };
            fs::metadata(dest).map(|m| m.len()).ok() != Some(*size)
        })
        .map(|(_, _, size)| size)
        .sum()
}

fn plan(app: &AppHandle, from: &str, to: &str, kinds: Kinds) -> Result<(MovePlan, Journal), String> {
    let data = data_dir(app)?;
    let vols = volumes(app)?;
    let roots = roots(&vols);
    let fi = vols.iter().position(|v| v.path == from).ok_or("Le stockage de départ n'est pas branché.")?;
    let ti = vols.iter().position(|v| v.path == to).ok_or("Le stockage d'arrivée n'est pas branché.")?;
    if fi == ti {
        return Err("Choisissez deux stockages différents.".into());
    }
    let (journal, resume) = match Journal::load(&data.join(JOURNAL)) {
        Some(j) if j.from_volume == from && j.to_volume == to => (j, true),
        Some(j) => {
            return Err(format!("Un déplacement de {} vers {} n'est pas terminé : reprenez-le ou abandonnez-le d'abord.", label_of(&vols, &j.from_volume), label_of(&vols, &j.to_volume)));
        }
        None => {
            let items = build_items(app, &data, &roots, fi, ti, kinds)?;
            (Journal { from_volume: from.into(), to_volume: to.into(), items, phase: Phase::Copy, started_at: crate::library::time::now_iso() }, false)
        }
    };
    let needed = if journal.phase == Phase::Copy { needed_bytes(&journal.items) } else { 0 };
    let free = vols[ti].free;
    let pairs = pairs_of(journal.active());
    let configs = config_files(&roots)
        .into_iter()
        .filter(|(_, p)| fs::read_to_string(p).ok().is_some_and(|t| rebase::rebase_text(&t, &pairs).is_some()))
        .map(|(emulator, p)| ConfigChange { emulator, path: p.to_string_lossy().into_owned() })
        .collect();
    let plan = MovePlan {
        from: from.into(),
        to: to.into(),
        bytes: journal.bytes(),
        items: journal.items.clone(),
        needed,
        free,
        enough: free.is_none_or(|f| f >= space::needed_with_margin(needed)),
        configs,
        resume,
    };
    Ok((plan, journal))
}

fn label_of(vols: &[Volume], path: &str) -> String {
    vols.iter().find(|v| v.path == path).map(|v| v.label.clone()).unwrap_or_else(|| path.to_string())
}

#[tauri::command]
pub async fn android_move_plan(app: AppHandle, from: String, to: String, kinds: Kinds) -> Result<MovePlan, String> {
    tauri::async_runtime::spawn_blocking(move || plan(&app, &from, &to, kinds).map(|(p, _)| p)).await.map_err(|e| e.to_string())?
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Progress {
    /// `copy`, `switch`, `clean`.
    phase: &'static str,
    done: u64,
    total: u64,
    file: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveResult {
    items: usize,
    bytes: u64,
    /// Réglages d'émulateurs mis à jour.
    configs: Vec<ConfigChange>,
    /// Réglages qu'iBox n'a pas pu écrire (à changer dans l'émulateur).
    configs_failed: Vec<ConfigChange>,
    /// Fichiers restés à l'ancien endroit (copie absente, fichier ouvert…).
    left: u64,
    /// Dossiers de jeux à autoriser de nouveau aux émulateurs (sélecteur du système).
    saf_needed: Vec<String>,
    /// Éléments laissés en place, avec la raison.
    blocked: Vec<Item>,
}

/// Bascule : chemins de la bibliothèque, images et manuels, BIOS, réglages des émulateurs.
fn switch(app: &AppHandle, data: &Path, journal: &Journal, roots: &[PathBuf]) -> Result<(Vec<ConfigChange>, Vec<ConfigChange>), String> {
    let games: Vec<&Item> = journal.active().filter(|i| i.kind == Kind::Games).collect();
    let all_pairs = pairs_of(journal.active());
    if !games.is_empty() {
        let pairs = pairs_of(games.into_iter());
        app.state::<LibraryState>().with(|c| Ok(rebase::rebase_db(c, &pairs)?))?;
        // dossiers des BIOS rangés dans un dossier déplacé
        let bios = data.join("android-bios-folders.json");
        let mut choices = crate::launcher::android_table::load_choices(&bios);
        let mut changed = false;
        for v in choices.values_mut() {
            if let Some(n) = rebase::rebase_any(v, &pairs) {
                *v = n;
                changed = true;
            }
        }
        if changed {
            crate::launcher::android_table::save_choices(&bios, &choices).map_err(|e| e.to_string())?;
        }
    }
    if let Some(media) = journal.active().find(|i| i.kind == Kind::Media) {
        let new_root = media.to.parent().map(Path::to_path_buf).unwrap_or_default();
        let custom = (new_root != data).then_some(new_root.as_path());
        crate::storage::save_config(data, custom).map_err(|e| e.to_string())?;
        app.state::<MetadataState>().media.set_root(new_root.join(crate::storage::MEDIA));
        app.state::<ManualState>().set_root(new_root.join(crate::storage::MANUALS));
        if custom.is_some() {
            // la galerie d'Android n'a pas à montrer les jaquettes
            let _ = fs::write(new_root.join(".nomedia"), b"");
        }
    }
    let (mut ok, mut failed) = (Vec::new(), Vec::new());
    for (emulator, path) in config_files(roots) {
        let Ok(text) = fs::read_to_string(&path) else { continue };
        let Some(new) = rebase::rebase_text(&text, &all_pairs) else { continue };
        let mut backup = path.as_os_str().to_os_string();
        backup.push(".ibox-avant");
        let backup = PathBuf::from(backup);
        let written = (backup.exists() || fs::copy(&path, &backup).is_ok()) && fs::write(&path, new).is_ok();
        let change = ConfigChange { emulator, path: path.to_string_lossy().into_owned() };
        if written { ok.push(change) } else { failed.push(change) }
    }
    Ok((ok, failed))
}

fn run(app: &AppHandle, from: &str, to: &str, kinds: Kinds) -> Result<MoveResult, String> {
    let data = data_dir(app)?;
    let journal_path = data.join(JOURNAL);
    let (plan, mut journal) = plan(app, from, to, kinds)?;
    if journal.active().next().is_none() {
        return Err("Rien à déplacer sur ce stockage.".into());
    }
    if !plan.enough {
        return Err(format!(
            "Place insuffisante : {} à copier, {} libres. Libérez de la place ou déplacez moins de choses.",
            human(space::needed_with_margin(plan.needed)),
            human(plan.free.unwrap_or(0))
        ));
    }
    journal.save(&journal_path).map_err(|e| format!("Impossible d'écrire le journal du déplacement : {e}"))?;
    let roots = roots(&volumes(app)?);

    let emitter = app.clone();
    let mut last = Instant::now() - Duration::from_secs(1);
    let mut emit = move |phase: &'static str, done: u64, total: u64, file: &Path| {
        if done >= total || last.elapsed() >= Duration::from_millis(150) {
            last = Instant::now();
            let _ = emitter.emit("android-move://progress", Progress { phase, done, total, file: file.file_name().unwrap_or_default().to_string_lossy().into_owned() });
        }
    };

    if journal.phase == Phase::Copy {
        let total = journal.bytes();
        let mut done = 0u64;
        for item in journal.items.iter().filter(|i| i.blocked.is_none()) {
            let mut progress = |n: u64, f: &Path| {
                done += n;
                emit("copy", done, total, f);
            };
            transfer::copy_item(item, &mut transfer::Ctl { cancel: &CANCEL, progress: &mut progress }).map_err(|e| e.to_string())?;
        }
        for item in journal.active() {
            transfer::check_item(item).map_err(|e| e.to_string())?;
        }
        journal.phase = Phase::Switch;
        journal.save(&journal_path).map_err(|e| e.to_string())?;
    }
    let mut configs = (Vec::new(), Vec::new());
    if journal.phase == Phase::Switch {
        emit("switch", 0, 1, Path::new(""));
        configs = switch(app, &data, &journal, &roots)?;
        journal.phase = Phase::Clean;
        journal.save(&journal_path).map_err(|e| e.to_string())?;
    }
    let mut left = 0;
    let count = journal.active().count() as u64;
    for (n, item) in journal.active().enumerate() {
        emit("clean", n as u64, count, &item.from);
        left += transfer::clean_item(item);
    }
    emit("clean", count, count, Path::new(""));
    let _ = fs::remove_file(&journal_path);
    let plugin = app.ibox_android();
    let saf_needed = journal
        .active()
        .filter(|i| i.kind == Kind::Games && i.to.is_dir())
        .map(|i| i.to.to_string_lossy().into_owned())
        .filter(|p| !plugin.saf_covered(p).unwrap_or(true))
        .collect();
    Ok(MoveResult {
        items: journal.active().count(),
        bytes: journal.bytes(),
        configs: configs.0,
        configs_failed: configs.1,
        left,
        saf_needed,
        blocked: journal.items.iter().filter(|i| i.blocked.is_some()).cloned().collect(),
    })
}

fn human(bytes: u64) -> String {
    const GIB: f64 = 1024.0 * 1024.0 * 1024.0;
    let b = bytes as f64;
    if b >= GIB {
        format!("{:.1} Go", b / GIB).replace('.', ",")
    } else {
        format!("{} Mo", (b / (1024.0 * 1024.0)).ceil() as u64)
    }
}

/// Déplace (ou reprend) ; s'arrête proprement sur `android_move_cancel`, le journal reste.
#[tauri::command]
pub async fn android_move_run(app: AppHandle, from: String, to: String, kinds: Kinds) -> Result<MoveResult, String> {
    if RUNNING.swap(true, Ordering::SeqCst) {
        return Err("Un déplacement est déjà en cours.".into());
    }
    CANCEL.store(false, Ordering::SeqCst);
    let meta = app.state::<MetadataState>();
    let manuals = app.state::<ManualState>();
    // pendant le déplacement, aucune image ni aucun manuel ne s'écrit
    let claimed = (meta.claim(), manuals.claim());
    if !claimed.0 || !claimed.1 {
        if claimed.0 {
            meta.release();
        }
        if claimed.1 {
            manuals.release();
        }
        RUNNING.store(false, Ordering::SeqCst);
        return Err("Une récupération d'images ou de manuels est en cours : attendez qu'elle se termine.".into());
    }
    let app2 = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || run(&app2, &from, &to, kinds)).await.map_err(|e| e.to_string()).and_then(|r| r);
    meta.release();
    manuals.release();
    RUNNING.store(false, Ordering::SeqCst);
    result
}

#[tauri::command]
pub fn android_move_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

/// Abandonne un déplacement en cours de copie : efface les copies faites, la source est intacte.
#[tauri::command]
pub async fn android_move_abandon(app: AppHandle) -> Result<(), String> {
    if RUNNING.load(Ordering::SeqCst) {
        return Err("Mettez d'abord le déplacement en pause.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let path = data_dir(&app)?.join(JOURNAL);
        let Some(journal) = Journal::load(&path) else { return Ok(()) };
        if journal.phase != Phase::Copy {
            return Err("Les jeux sont déjà à leur nouvelle place : reprenez le déplacement pour le terminer.".into());
        }
        for item in journal.active() {
            transfer::undo_item(item);
        }
        fs::remove_file(&path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ——— Installation existante ———

/// Cherche une installation existante (ES-DE, dossiers rangés, BIOS, médias), en lecture seule.
/// Appelable par l'assistant du premier démarrage.
pub fn existing_scan(app: &AppHandle) -> Result<existing::Existing, String> {
    let vols = volumes(app)?;
    let known: Vec<String> = app.state::<LibraryState>().with(|c| repo::list_folders(c))?.into_iter().map(|f| f.path).collect();
    Ok(existing::scan(&roots(&vols), &known))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chosen {
    path: String,
    platform: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    added: Vec<String>,
    /// Dossier des BIOS retenu pour toutes les consoles (s'il n'y en avait pas).
    bios: Option<String>,
}

/// Ajoute les dossiers choisis tels quels (aucun fichier déplacé) et, si aucun dossier de BIOS
/// commun n'est choisi, retient `bios`. Le scan de la bibliothèque est lancé par l'interface.
pub fn existing_apply(app: &AppHandle, folders: &[Chosen], bios: Option<&str>) -> Result<Applied, String> {
    let lib = app.state::<LibraryState>();
    let known: Vec<String> = lib.with(|c| repo::list_folders(c))?.into_iter().map(|f| f.path).collect();
    let mut added = Vec::new();
    for f in folders {
        if known.iter().chain(added.iter()).any(|k| Path::new(&f.path).starts_with(k)) {
            continue;
        }
        let folder = lib.with(|c| repo::add_folder(c, &f.path, Some(&f.platform)))?;
        added.push(folder.path);
    }
    let mut kept = None;
    if let Some(b) = bios.filter(|b| Path::new(b).is_dir()) {
        let file = data_dir(app)?.join("android-bios-folders.json");
        let mut choices = crate::launcher::android_table::load_choices(&file);
        if !choices.contains_key("") {
            choices.insert(String::new(), b.to_string());
            crate::launcher::android_table::save_choices(&file, &choices).map_err(|e| e.to_string())?;
            kept = Some(b.to_string());
        }
    }
    Ok(Applied { added, bios: kept })
}

#[tauri::command]
pub async fn android_existing_scan(app: AppHandle) -> Result<existing::Existing, String> {
    tauri::async_runtime::spawn_blocking(move || existing_scan(&app)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn android_existing_apply(app: AppHandle, folders: Vec<Chosen>, bios: Option<String>) -> Result<Applied, String> {
    tauri::async_runtime::spawn_blocking(move || existing_apply(&app, &folders, bios.as_deref())).await.map_err(|e| e.to_string())?
}

const MEDIA_MAP: &[(&str, MediaKind)] = &[
    ("covers", MediaKind::Front),
    ("backcovers", MediaKind::Back),
    ("marquees", MediaKind::Logo),
    ("screenshots", MediaKind::Screenshot),
    ("titlescreens", MediaKind::Title),
    ("fanart", MediaKind::Hero),
    ("physicalmedia", MediaKind::Disc),
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaImported {
    games: u64,
    images: u64,
}

/// Copie dans iBox les images d'ES-DE des jeux qui n'en ont pas de cette sorte (l'original reste,
/// une image d'iBox n'est jamais remplacée).
fn import_media(app: &AppHandle, media_dir: &Path) -> Result<MediaImported, String> {
    let db_path = app.state::<LibraryState>().db_path().to_path_buf();
    let conn = crate::db::open(&db_path).map_err(|e| e.to_string())?;
    let rows: Vec<(i64, String, String)> = {
        let mut stmt = conn
            .prepare("SELECT g.id, g.platform_id, f.path FROM games g JOIN game_files f ON f.game_id = g.id WHERE f.role IN ('main', 'playlist') AND f.status = 'present' GROUP BY g.id")
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(|e| e.to_string())?;
        rows.filter_map(Result::ok).collect()
    };
    let meta = app.state::<MetadataState>();
    let (mut games, mut images) = (0, 0);
    for (id, platform, path) in rows {
        let path = PathBuf::from(path);
        // dossier de la console (nom d'ES-DE) et chemin du jeu dedans
        let Some(system_dir) = path.ancestors().skip(1).find(|a| a.file_name().and_then(|n| n.to_str()).and_then(existing::platform_of_dir) == Some(platform.as_str())) else { continue };
        let system = system_dir.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let Ok(rel) = path.strip_prefix(system_dir) else { continue };
        let mut got = false;
        for (folder, kind) in MEDIA_MAP {
            let has: bool = conn.query_row("SELECT EXISTS (SELECT 1 FROM media WHERE game_id = ?1 AND kind = ?2)", rusqlite::params![id, kind.as_str()], |r| r.get(0)).unwrap_or(true);
            if has {
                continue;
            }
            let Some(file) = existing::media_file(media_dir, &system, folder, rel) else { continue };
            let Ok(bytes) = fs::read(&file) else { continue };
            if meta.media.save(&conn, id, *kind, 0, &bytes, "user", Some(&file.to_string_lossy())).is_ok() {
                images += 1;
                got = true;
                if *kind == MediaKind::Front {
                    let _ = conn.execute("UPDATE games SET media_status = 'found' WHERE id = ?1", [id]);
                }
            }
        }
        games += got as u64;
    }
    Ok(MediaImported { games, images })
}

#[tauri::command]
pub async fn android_existing_media(app: AppHandle, media_dir: String) -> Result<MediaImported, String> {
    if !app.state::<MetadataState>().claim() {
        return Err("Une récupération d'images est en cours : attendez qu'elle se termine.".into());
    }
    let app2 = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || import_media(&app2, Path::new(&media_dir))).await.map_err(|e| e.to_string()).and_then(|r| r);
    app.state::<MetadataState>().release();
    result
}
