//! Jeux prêts à jouer sur Android : avant d'ouvrir l'émulateur, iBox écrit ce qu'il peut dans sa
//! configuration (manettes suivant la disposition A/B d'iBox, compte RetroAchievements, deux
//! écrans de la 3DS). Tableau émulateur par émulateur : docs/ANDROID.md §28.
//!
//! Ce qu'Android permet : depuis Android 11, le dossier `Android/data/<paquet>` et les données
//! internes d'une application sont fermés aux autres, même avec « Accès à tous les fichiers ».
//! iBox n'écrit donc que :
//! - **RetroArch** : un fichier de lancement d'iBox, passé par l'extra `CONFIGFILE` (seul extra de
//!   configuration lu par RetroArch Android) et qui reprend la configuration principale par
//!   `#include` en dernière ligne (même mécanisme que SmartConfig, `smartconfig/android.rs`) ;
//! - les émulateurs dont le **dossier utilisateur est dans le stockage partagé** : Azahar (dossier
//!   choisi au premier démarrage, `config/config.ini`), PPSSPP (dossier `PSP` choisi par
//!   l'utilisateur), Dolphin (ancien dossier `dolphin-emu` seulement). iBox les cherche à la racine
//!   des volumes ; introuvables, rien n'est fait.
//!
//! Mêmes règles que sur le bureau (`pads`, `ra_login`, `dual_screen`) : copie de sûreté avant la
//! première modification, écriture atomique, jamais d'écrasement d'un réglage fait à la main.
//! Pour les touches et le bouton de validation, une valeur n'est changée que si elle est absente
//! ou telle qu'iBox l'a écrite la dernière fois (relevé `android-emu-written.json` dans les
//! données d'iBox). N'échoue jamais : un émulateur qu'on ne peut pas préparer se lance comme avant.
//!
//! Formats relevés dans les sources (décembre 2026) :
//! - Azahar Android (`features/settings/utils/SettingsFile.kt`, `model/IntSetting.kt`,
//!   `model/InputMappingSetting.kt`, `display/ScreenLayout.kt`, `jni/default_ini.h`) :
//!   `config/config.ini` du dossier utilisateur ; `[Layout]` `layout_option` (0 d'origine,
//!   1 un seul écran, 2 grand écran, 3 côte à côte, 4 hybride, 5 personnalisé),
//!   `secondary_display_layout` (1 haut, 2 bas, 3 côte à côte, 4 inverse de l'écran principal…) ;
//!   `[Controls]` `button_a`… vides par défaut (« Default unbound »), valeur
//!   `engine:gamepad,code:<KEYCODE Android>`.
//! - PPSSPP (`Core/Config.cpp`, `Core/HLE/sceUtility.h`) : `PSP/SYSTEM/ppsspp.ini`, `[SystemParam]`
//!   `ButtonPreference` (0 : rond valide, 1 : croix valide, par défaut).
//! - RetroArch (`configuration.c`) : `menu_swap_ok_cancel_buttons`, `cheevos_enable`,
//!   `cheevos_username`, `cheevos_token`.

use crate::pads::{apply_file_as, Outcome, Render};
use crate::smartconfig::ini::Ini;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Copie de sûreté des fichiers touchés ici (une seule fois : la version d'avant iBox).
pub const BACKUP_SUFFIX: &str = ".ibox-avant";
/// Port des commandes réseau de RetroArch pendant une partie lancée par iBox (son port par
/// défaut ; même valeur que `GameControl.RETROARCH_PORT`).
pub const RETROARCH_PORT: u16 = 55355;

/// Fichier de lancement passé à RetroArch (effacé au retour dans iBox : il porte le jeton).
pub const RETROARCH_LAUNCH: &str = "/storage/emulated/0/iBox/RetroArch/lancement.cfg";

/// Bouton de validation choisi dans iBox (`gamepadConfirm`, résolu selon la manette).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Confirm {
    /// En bas (A d'une manette Xbox, croix) : les lettres sont prises au mot.
    South,
    /// À droite (A d'une manette Nintendo, rond) : les boutons gardent leur place Nintendo.
    East,
}

impl Confirm {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "south" => Some(Self::South),
            "east" => Some(Self::East),
            _ => None,
        }
    }
}

/// Ce que l'interface transmet au moment de jouer.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Prefs {
    /// Manettes vues par l'interface (0 : joueur au toucher, rien n'est associé).
    pub pads: Option<u32>,
    /// Bouton de validation effectif.
    pub confirm: Option<Confirm>,
    /// Le joueur l'a choisi lui-même (sinon « automatique » : les menus des émulateurs gardent le leur).
    pub confirm_set: bool,
    /// Disposition des écrans : `dual` (un écran sur chaque écran de la console) ou celles de
    /// `dual_screen::Layout`.
    pub screens: Option<String>,
    /// Compteur d'images de l'émulateur (Paramètres › Pendant les parties › Performances) :
    /// RetroArch seulement pour l'instant (`fps_show`), les autres sont à relever (§32).
    pub fps: bool,
    /// Menu en jeu (Paramètres › Système, `ingameMenu`) : commandes réseau de RetroArch ouvertes
    /// pour la partie (`network_cmd_enable`, docs/ANDROID.md §36).
    pub menu: bool,
}

/// Valeurs écrites par iBox (« fichier|section|clé » → valeur), pour reconnaître un réglage fait
/// à la main depuis.
pub type Written = BTreeMap<String, String>;

pub fn load_written(path: &Path) -> Written {
    std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn save_written(path: &Path, w: &Written) {
    if let Ok(bytes) = serde_json::to_vec_pretty(w) {
        let _ = crate::smartconfig::backup::atomic_write(path, &bytes);
    }
}

fn mark(file: &str, section: &str, key: &str) -> String {
    format!("{file}|{section}|{key}")
}

/// iBox peut écrire cette valeur : absente, vide, ou laissée telle qu'iBox l'avait écrite.
fn ours(current: Option<&str>, written: Option<&String>) -> bool {
    match current.map(str::trim) {
        None | Some("") => true,
        Some(v) => written.is_some_and(|w| w == v),
    }
}

// ---------- Dossiers des émulateurs dans le stockage partagé ----------

/// Dossiers utilisateur trouvés dans le stockage partagé.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct UserDirs {
    /// Dossier utilisateur d'Azahar (contient `config/config.ini`).
    pub azahar: Option<PathBuf>,
    /// `PSP/SYSTEM` de PPSSPP (contient `ppsspp.ini`).
    pub ppsspp_system: Option<PathBuf>,
    /// `dolphin-emu/Config` (ancien dossier de Dolphin).
    pub dolphin_config: Option<PathBuf>,
    /// `emu.cfg` de Flycast, quand son dossier est dans le stockage partagé (par défaut il est privé).
    pub flycast_cfg: Option<PathBuf>,
}

/// Noms donnés d'habitude au dossier utilisateur d'Azahar, cherchés en premier.
const AZAHAR_NAMES: &[&str] = &["Azahar", "azahar", "azahar-emu", "Lime3DS", "lime3ds", "Citra", "citra-emu"];

fn is_azahar_dir(d: &Path) -> bool {
    d.join("config").join("config.ini").is_file() && (d.join("sdmc").is_dir() || d.join("nand").is_dir())
}

/// Sous-dossiers directs d'une racine, sans `Android` (dossiers privés) ni dossiers cachés.
fn children(root: &Path) -> Vec<PathBuf> {
    let Ok(rd) = std::fs::read_dir(root) else { return Vec::new() };
    let mut out: Vec<PathBuf> = rd
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            !n.starts_with('.') && n != "Android"
        })
        .map(|e| e.path())
        .collect();
    out.sort();
    out.truncate(400);
    out
}

/// Cherche les dossiers à la racine de chaque volume et un niveau plus bas (lecture bornée).
pub fn find_dirs(roots: &[PathBuf]) -> UserDirs {
    let mut found = UserDirs::default();
    for root in roots {
        let kids = children(root);
        if found.azahar.is_none() {
            found.azahar = AZAHAR_NAMES.iter().map(|n| root.join(n)).find(|d| is_azahar_dir(d)).or_else(|| kids.iter().find(|d| is_azahar_dir(d)).cloned());
        }
        if found.ppsspp_system.is_none() {
            let psp = |base: &Path| base.join("PSP").join("SYSTEM");
            found.ppsspp_system = std::iter::once(root.to_path_buf()).chain(kids.iter().cloned()).map(|b| psp(&b)).find(|s| s.join("ppsspp.ini").is_file());
        }
        if found.dolphin_config.is_none() {
            let c = root.join("dolphin-emu").join("Config");
            found.dolphin_config = c.is_dir().then_some(c);
        }
        if found.flycast_cfg.is_none() {
            found.flycast_cfg = ["Flycast", "flycast"].iter().map(|n| root.join(n)).chain(kids.iter().cloned()).map(|d| d.join("emu.cfg")).find(|f| f.is_file());
        }
    }
    found
}

// ---------- Azahar ----------

/// Touches Android (`KeyEvent.KEYCODE_*`).
mod keycode {
    pub const BUTTON_A: u32 = 96;
    pub const BUTTON_B: u32 = 97;
    pub const BUTTON_X: u32 = 99;
    pub const BUTTON_Y: u32 = 100;
    pub const BUTTON_L1: u32 = 102;
    pub const BUTTON_R1: u32 = 103;
    pub const BUTTON_L2: u32 = 104;
    pub const BUTTON_R2: u32 = 105;
    pub const BUTTON_START: u32 = 108;
    pub const BUTTON_SELECT: u32 = 109;
    pub const DPAD_UP: u32 = 19;
    pub const DPAD_DOWN: u32 = 20;
    pub const DPAD_LEFT: u32 = 21;
    pub const DPAD_RIGHT: u32 = 22;
}

/// Boutons de la 3DS → touche Android. `East` : A à droite, B en bas, X en haut, Y à gauche
/// (place des boutons sur la 3DS) ; `South` : A sur le bouton marqué A (en bas), etc.
pub fn azahar_buttons(confirm: Confirm) -> Vec<(&'static str, u32)> {
    use keycode::*;
    let faces = match confirm {
        Confirm::East => [("button_a", BUTTON_B), ("button_b", BUTTON_A), ("button_x", BUTTON_Y), ("button_y", BUTTON_X)],
        Confirm::South => [("button_a", BUTTON_A), ("button_b", BUTTON_B), ("button_x", BUTTON_X), ("button_y", BUTTON_Y)],
    };
    let mut out = faces.to_vec();
    out.extend([
        ("button_up", DPAD_UP),
        ("button_down", DPAD_DOWN),
        ("button_left", DPAD_LEFT),
        ("button_right", DPAD_RIGHT),
        ("button_l", BUTTON_L1),
        ("button_r", BUTTON_R1),
        ("button_zl", BUTTON_L2),
        ("button_zr", BUTTON_R2),
        ("button_start", BUTTON_START),
        ("button_select", BUTTON_SELECT),
    ]);
    out
}

fn gamepad(code: u32) -> String {
    format!("engine:gamepad,code:{code}")
}

/// `[Controls]` d'Azahar : touches associées si le joueur n'en a associé aucune lui-même.
/// Les sticks restent à associer dans Azahar (« Auto Map ») : leur format d'axe n'est pas fixé.
pub fn render_azahar_controls(cur: Option<&[u8]>, confirm: Confirm, file: &str, written: &mut Written) -> Render {
    let mut ini = Ini::parse(cur.ok_or("config.ini absent")?)?;
    let wanted = azahar_buttons(confirm);
    let by_user = wanted.iter().any(|(k, _)| !ours(ini.get("Controls", k).as_deref(), written.get(&mark(file, "Controls", k))));
    if by_user {
        return Ok(None);
    }
    for (k, code) in &wanted {
        let v = gamepad(*code);
        ini.set("Controls", k, &v);
        written.insert(mark(file, "Controls", k), v);
    }
    Ok(Some(ini.to_bytes()))
}

/// `[Layout]` d'Azahar pour la disposition choisie (`dual` : écran du haut sur l'écran
/// principal, écran du bas sur le second écran, comme conseillé pour l'AYN Thor).
pub fn render_azahar_layout(cur: Option<&[u8]>, screens: &str) -> Render {
    let mut ini = Ini::parse(cur.ok_or("config.ini absent")?)?;
    let layout = match screens {
        "dual" => {
            ini.set("Layout", "secondary_display_layout", "2");
            1
        }
        other => match crate::dual_screen::Layout::parse(other) {
            Some(l) => l.android_azahar(),
            None => return Err(format!("disposition inconnue : {other}")),
        },
    };
    ini.set("Layout", "layout_option", &layout.to_string());
    Ok(Some(ini.to_bytes()))
}

// ---------- PPSSPP ----------

/// `[SystemParam] ButtonPreference` : croix (1) ou rond (0) pour valider dans les jeux.
pub fn render_ppsspp_confirm(cur: Option<&[u8]>, confirm: Confirm, file: &str, written: &mut Written) -> Render {
    let mut ini = Ini::parse(cur.ok_or("ppsspp.ini absent")?)?;
    let key = mark(file, "SystemParam", "ButtonPreference");
    let current = ini.get("SystemParam", "ButtonPreference");
    // valeur par défaut de PPSSPP (croix) : la remplacer n'efface aucun choix du joueur
    let default = current.as_deref().map(str::trim) == Some("1") && !written.contains_key(&key);
    if !default && !ours(current.as_deref(), written.get(&key)) {
        return Ok(None);
    }
    let v = if confirm == Confirm::East { "0" } else { "1" };
    ini.set("SystemParam", "ButtonPreference", v);
    written.insert(key, v.into());
    Ok(Some(ini.to_bytes()))
}

// ---------- RetroArch ----------

/// Clés d'iBox pour un lancement RetroArch : menus selon le bouton de validation choisi, compte
/// RetroAchievements. Vide : rien à passer, RetroArch garde sa configuration telle quelle.
pub fn retroarch_keys(prefs: &Prefs, account: Option<&crate::ra_login::Account>) -> Vec<(&'static str, String)> {
    let mut keys = Vec::new();
    if let (true, Some(c)) = (prefs.confirm_set, prefs.confirm) {
        // faux : valider = bouton A du RetroPad (à droite) ; vrai : bouton B (en bas)
        keys.push(("menu_swap_ok_cancel_buttons", (c == Confirm::South).to_string()));
    }
    if prefs.fps {
        // images par seconde en haut de l'image (`configuration.c` : `fps_show`)
        keys.push(("fps_show", "true".into()));
    }
    if prefs.menu {
        // menu en jeu d'iBox (écran du bas, notification) : `GameControl.kt` parle à RetroArch en UDP local
        keys.push(("network_cmd_enable", "true".into()));
        keys.push(("network_cmd_port", RETROARCH_PORT.to_string()));
    }
    if let Some(a) = account {
        keys.push(("cheevos_enable", "true".into()));
        keys.push(("cheevos_username", a.user.clone()));
        keys.push(("cheevos_token", a.token.clone()));
    }
    keys
}

fn include_target(line: &str) -> Option<&str> {
    line.trim().strip_prefix("#include").map(str::trim).and_then(|r| r.strip_prefix('"')).and_then(|r| r.strip_suffix('"'))
}

fn cfg_key(line: &str) -> Option<&str> {
    let t = line.trim_start();
    (!t.starts_with('#')).then(|| t.split_once('=').map(|(k, _)| k.trim())).flatten()
}

/// Fichier de lancement : clés d'iBox d'abord (dans RetroArch, la première clé lue l'emporte),
/// puis les réglages SmartConfig du jeu s'il y en a (`smart` : contenu de leur fichier), puis la
/// configuration principale en dernière ligne. `config` : valeur actuelle de `CONFIGFILE`.
pub fn retroarch_launch(config: &str, smart: Option<&str>, keys: &[(&str, String)]) -> Option<String> {
    let mut body: Vec<&str> = Vec::new();
    let main = match smart {
        Some(text) => {
            let main = text.lines().find_map(include_target)?;
            body.extend(text.lines().filter(|l| include_target(l).is_none() && !l.starts_with("# iBox")));
            main.to_string()
        }
        None => config.to_string(),
    };
    if !main.starts_with('/') || main.contains('"') || main.chars().any(char::is_control) || main.split('/').any(|c| c == "..") {
        return None;
    }
    let mut out = String::from("# iBox : réglages de ce lancement (manettes, succès), puis la configuration principale de RetroArch.\n");
    for (k, v) in keys {
        if v.contains('"') || v.chars().any(char::is_control) {
            return None;
        }
        out.push_str(&format!("{k} = \"{v}\"\n"));
    }
    for l in body.into_iter().filter(|l| !cfg_key(l).is_some_and(|k| keys.iter().any(|(ours, _)| *ours == k))) {
        out.push_str(l);
        out.push('\n');
    }
    out.push_str(&format!("#include \"{main}\"\n"));
    Some(out)
}

// ---------- Préparation d'un lancement ----------

/// Famille d'émulateur (clé ES-DE de la table du lanceur).
pub fn family(emulator: &str) -> &'static str {
    match emulator {
        "RETROARCH" => "retroarch",
        "AZAHAR" | "AZAHARPLUS" | "LIME3DS" => "azahar",
        "PPSSPP" => "ppsspp",
        "DOLPHIN" => "dolphin",
        _ => "",
    }
}

/// Fichiers touchés par une préparation, pour le journal.
pub fn log(outcomes: &[Outcome]) {
    for o in outcomes {
        match o {
            Outcome::Written(p) => eprintln!("iBox : configuration de l'émulateur écrite dans {}", p.display()),
            Outcome::Skipped(why) => eprintln!("iBox : émulateur non préparé ({why})"),
            Outcome::AlreadyMapped(_) => {}
        }
    }
}

/// Prépare un émulateur autonome dont le dossier est dans le stockage partagé. `account` :
/// compte RetroAchievements relié dans iBox.
pub fn prepare_standalone(emulator: &str, dirs: &UserDirs, prefs: &Prefs, account: Option<&crate::ra_login::Account>, written: &mut Written) -> Vec<Outcome> {
    let pads = crate::pads::players(prefs.pads) > 0;
    let mut out = Vec::new();
    match family(emulator) {
        "azahar" => {
            let Some(dir) = &dirs.azahar else {
                return vec![Outcome::Skipped("dossier utilisateur d'Azahar introuvable dans le stockage partagé".into())];
            };
            let file = dir.join("config").join("config.ini");
            let id = file.to_string_lossy().to_string();
            if let (true, Some(c)) = (pads, prefs.confirm) {
                out.push(apply_file_as(&file, BACKUP_SUFFIX, |cur| render_azahar_controls(cur, c, &id, written)));
            }
            if let Some(s) = prefs.screens.as_deref() {
                out.push(apply_file_as(&file, BACKUP_SUFFIX, |cur| render_azahar_layout(cur, s)));
            }
        }
        "ppsspp" => {
            let Some(system) = &dirs.ppsspp_system else {
                return vec![Outcome::Skipped("dossier PSP de PPSSPP introuvable dans le stockage partagé".into())];
            };
            let file = system.join("ppsspp.ini");
            let id = file.to_string_lossy().to_string();
            if let (true, Some(c)) = (prefs.confirm_set, prefs.confirm) {
                out.push(apply_file_as(&file, BACKUP_SUFFIX, |cur| render_ppsspp_confirm(cur, c, &id, written)));
            }
            if let Some(a) = account {
                out.extend(crate::ra_login::prepare_ppsspp(system, a));
            }
        }
        "dolphin" => {
            if let (Some(config), Some(a)) = (&dirs.dolphin_config, account) {
                out.extend(crate::ra_login::prepare_dolphin(config, a));
            }
        }
        _ => {}
    }
    out
}

/// Racines des volumes montés (mémoire interne, cartes SD) ; aucune hors d'Android.
pub fn volume_roots() -> Vec<PathBuf> {
    if cfg!(target_os = "android") {
        roots()
    } else {
        Vec::new()
    }
}

pub fn roots() -> Vec<PathBuf> {
    let mut out = vec![PathBuf::from(crate::smartconfig::android::EXTERNAL)];
    if let Ok(rd) = std::fs::read_dir("/storage") {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if n != "emulated" && n != "self" && e.path().is_dir() {
                out.push(e.path());
            }
        }
    }
    out
}

/// **Point d'accroche du lancement Android** (`launcher/android.rs`, après SmartConfig) : écrit
/// la configuration de l'émulateur `emulator` (clé ES-DE) et, pour RetroArch, remplace
/// `CONFIGFILE` par le fichier de lancement d'iBox s'il y a quelque chose à passer. Rend le port
/// des commandes réseau de RetroArch quand le fichier qui les ouvre est passé (menu en jeu, §36).
#[cfg(target_os = "android")]
pub fn prepare(app: &tauri::AppHandle, emulator: &str, intent: &mut tauri_plugin_ibox_android::Intent, prefs: &Prefs) -> Option<u16> {
    prepare_with(app, emulator, intent, prefs, Vec::new())
}

/// `prepare` avec des clés RetroArch en plus (jeu en ligne, `netplay::android`), posées après
/// celles d'iBox.
#[cfg(target_os = "android")]
pub fn prepare_with(app: &tauri::AppHandle, emulator: &str, intent: &mut tauri_plugin_ibox_android::Intent, prefs: &Prefs, more: Vec<(String, String)>) -> Option<u16> {
    use tauri::Manager;
    let account = crate::ra_login::account();
    if family(emulator) == "retroarch" {
        let mut keys: Vec<(&str, String)> = retroarch_keys(prefs, account.as_ref());
        keys.extend(more.iter().map(|(k, v)| (k.as_str(), v.clone())));
        let extra = intent.extras.iter_mut().find(|e| e.key == "CONFIGFILE" && e.kind == "string")?;
        if keys.is_empty() {
            return None;
        }
        let smart = Path::new(&extra.value).starts_with(crate::smartconfig::android::RETROARCH_DIR).then(|| std::fs::read_to_string(&extra.value).ok()).flatten();
        let text = retroarch_launch(&extra.value, smart.as_deref(), &keys)?;
        let path = Path::new(RETROARCH_LAUNCH);
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if crate::smartconfig::backup::atomic_write(path, text.as_bytes()).is_ok() {
            extra.value = RETROARCH_LAUNCH.to_string();
            return prefs.menu.then_some(RETROARCH_PORT);
        }
        return None;
    }
    let data = app.path().app_data_dir().ok()?;
    let marks = data.join("android-emu-written.json");
    let mut written = load_written(&marks);
    let outcomes = prepare_standalone(emulator, &find_dirs(&roots()), prefs, account.as_ref(), &mut written);
    save_written(&marks, &written);
    log(&outcomes);
    None
}

/// Retour dans iBox : le fichier de lancement de RetroArch (avec le jeton) n'a plus de raison
/// de rester dans le stockage partagé.
pub fn cleanup() {
    if cfg!(target_os = "android") {
        let _ = std::fs::remove_file(RETROARCH_LAUNCH);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ra_login::Account;

    // fichier au style d'Azahar (`clé = valeur`), touches vides comme à l'installation
    const AZ: &str = "[Core]\nuse_cpu_jit = 1\n\n[Controls]\nbutton_a = \nbutton_b = \n\n[Layout]\nlayout_option = 2\n";

    fn text(r: Render) -> String {
        String::from_utf8(r.unwrap().unwrap()).unwrap()
    }

    #[test]
    fn azahar_touches_selon_la_disposition_a_b() {
        let mut w = Written::new();
        let east = text(render_azahar_controls(Some(AZ.as_bytes()), Confirm::East, "f", &mut w));
        // disposition Nintendo : A de la 3DS sur le bouton de droite (KEYCODE_BUTTON_B)
        assert!(east.contains("button_a = engine:gamepad,code:97"));
        assert!(east.contains("button_b = engine:gamepad,code:96"));
        assert!(east.contains("button_x = engine:gamepad,code:100"));
        assert!(east.contains("button_up = engine:gamepad,code:19"));
        assert!(east.contains("layout_option = 2"));
        // passage à « A en bas » : les touches écrites par iBox suivent
        let south = text(render_azahar_controls(Some(east.as_bytes()), Confirm::South, "f", &mut w));
        assert!(south.contains("button_a = engine:gamepad,code:96"));
        // une touche changée à la main dans Azahar : plus rien n'est touché
        let by_hand = south.replace("button_l = engine:gamepad,code:102", "button_l = engine:gamepad,code:110");
        assert_eq!(render_azahar_controls(Some(by_hand.as_bytes()), Confirm::East, "f", &mut w).unwrap(), None);
        // touches déjà associées par le joueur avant iBox : rien
        let mut fresh = Written::new();
        assert_eq!(render_azahar_controls(Some(b"[Controls]\nbutton_a = engine:gamepad,code:99\n"), Confirm::East, "f", &mut fresh).unwrap(), None);
        assert!(fresh.is_empty());
        // fichier absent (Azahar jamais ouvert) : erreur, aucun fichier créé
        assert!(render_azahar_controls(None, Confirm::East, "f", &mut fresh).is_err());
    }

    #[test]
    fn azahar_disposition_un_ou_deux_ecrans() {
        let dual = text(render_azahar_layout(Some(AZ.as_bytes()), "dual"));
        assert!(dual.contains("layout_option = 1") && dual.contains("secondary_display_layout = 2"));
        let large = text(render_azahar_layout(Some(dual.as_bytes()), "large"));
        assert!(large.contains("layout_option = 2"));
        assert!(text(render_azahar_layout(Some(AZ.as_bytes()), "stacked")).contains("layout_option = 0"));
        assert!(text(render_azahar_layout(Some(AZ.as_bytes()), "side")).contains("layout_option = 3"));
        assert!(render_azahar_layout(Some(AZ.as_bytes()), "n'importe").is_err());
    }

    #[test]
    fn ppsspp_bouton_de_validation() {
        let mut w = Written::new();
        // défaut de PPSSPP (croix) : remplacé par le rond pour « A à droite »
        let circle = text(render_ppsspp_confirm(Some(b"[SystemParam]\nButtonPreference = 1\n"), Confirm::East, "p", &mut w));
        assert!(circle.contains("ButtonPreference = 0"));
        let back = text(render_ppsspp_confirm(Some(circle.as_bytes()), Confirm::South, "p", &mut w));
        assert!(back.contains("ButtonPreference = 1"));
        // rond choisi à la main dans PPSSPP (jamais écrit par iBox) : gardé
        let mut fresh = Written::new();
        assert_eq!(render_ppsspp_confirm(Some(b"[SystemParam]\nButtonPreference = 0\n"), Confirm::South, "p", &mut fresh).unwrap(), None);
    }

    #[test]
    fn retroarch_fichier_de_lancement() {
        let main = "/storage/emulated/0/Android/data/com.retroarch/files/retroarch.cfg";
        let a = Account { user: "Joueur".into(), token: "abc123".into() };
        let prefs = Prefs { confirm: Some(Confirm::East), confirm_set: true, ..Default::default() };
        let keys = retroarch_keys(&prefs, Some(&a));
        let t = retroarch_launch(main, None, &keys).unwrap();
        assert!(t.contains("menu_swap_ok_cancel_buttons = \"false\""));
        assert!(t.contains("cheevos_username = \"Joueur\"") && t.contains("cheevos_token = \"abc123\""));
        assert_eq!(t.lines().last().unwrap(), format!("#include \"{main}\""));
        // fichier SmartConfig du jeu : ses réglages repris, une seule inclusion, toujours en dernier
        let smart = format!("# iBox SmartConfig : …\nvideo_vsync = \"false\"\ncheevos_enable = \"false\"\n#include \"{main}\"\n");
        let t = retroarch_launch("/storage/emulated/0/iBox/SmartConfig/RetroArch/game-1.cfg", Some(&smart), &keys).unwrap();
        assert!(t.contains("video_vsync = \"false\""));
        assert_eq!(t.matches("cheevos_enable").count(), 1);
        assert_eq!(t.matches("#include").count(), 1);
        assert!(t.trim_end().ends_with("retroarch.cfg\""));
        // « automatique » sans compte : rien à passer
        assert!(retroarch_keys(&Prefs { confirm: Some(Confirm::South), ..Default::default() }, None).is_empty());
        // compteur d'images demandé
        assert_eq!(retroarch_keys(&Prefs { fps: true, ..Default::default() }, None), vec![("fps_show", "true".to_string())]);
        // menu en jeu : commandes réseau ouvertes sur le port attendu par GameControl.kt
        let menu = retroarch_keys(&Prefs { menu: true, ..Default::default() }, None);
        assert_eq!(menu, vec![("network_cmd_enable", "true".to_string()), ("network_cmd_port", "55355".to_string())]);
        let t = retroarch_launch(main, None, &menu).unwrap();
        assert!(t.contains("network_cmd_enable = \"true\"\nnetwork_cmd_port = \"55355\"\n"));
        // chemins et valeurs refusés
        assert!(retroarch_launch("relatif.cfg", None, &keys).is_none());
        assert!(retroarch_launch(main, None, &[("cheevos_username", "a\"b".into())]).is_none());
    }

    #[test]
    fn dossiers_dans_le_stockage_partage() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        assert_eq!(find_dirs(&[root.clone()]), UserDirs::default());
        // dossier d'Azahar au nom choisi par le joueur, PSP dans un sous-dossier, ancien Dolphin
        std::fs::create_dir_all(root.join("Mes 3DS/config")).unwrap();
        std::fs::create_dir_all(root.join("Mes 3DS/sdmc")).unwrap();
        std::fs::write(root.join("Mes 3DS/config/config.ini"), "").unwrap();
        std::fs::create_dir_all(root.join("Emus/PSP/SYSTEM")).unwrap();
        std::fs::write(root.join("Emus/PSP/SYSTEM/ppsspp.ini"), "").unwrap();
        std::fs::create_dir_all(root.join("dolphin-emu/Config")).unwrap();
        // jamais dans Android/ (dossiers privés)
        std::fs::create_dir_all(root.join("Android/x/config")).unwrap();
        let d = find_dirs(&[root.clone()]);
        assert_eq!(d.azahar, Some(root.join("Mes 3DS")));
        assert_eq!(d.ppsspp_system, Some(root.join("Emus/PSP/SYSTEM")));
        assert_eq!(d.dolphin_config, Some(root.join("dolphin-emu/Config")));
    }

    #[test]
    fn preparation_complete_avec_copie_de_surete() {
        let dir = tempfile::tempdir().unwrap();
        let az = dir.path().join("Azahar");
        std::fs::create_dir_all(az.join("config")).unwrap();
        std::fs::create_dir_all(az.join("sdmc")).unwrap();
        std::fs::write(az.join("config/config.ini"), AZ).unwrap();
        let dirs = find_dirs(&[dir.path().to_path_buf()]);
        let prefs = Prefs { pads: Some(1), confirm: Some(Confirm::East), confirm_set: false, screens: Some("dual".into()), fps: false, menu: false };
        let mut w = Written::new();
        let out = prepare_standalone("AZAHAR", &dirs, &prefs, None, &mut w);
        assert_eq!(out.len(), 2);
        let written = std::fs::read_to_string(az.join("config/config.ini")).unwrap();
        assert!(written.contains("button_a = engine:gamepad,code:97") && written.contains("layout_option = 1"));
        // copie de l'état d'avant iBox, faite une seule fois
        assert_eq!(std::fs::read_to_string(az.join("config/config.ini.ibox-avant")).unwrap(), AZ);
        // aucune manette : les touches ne sont pas touchées
        let none = prepare_standalone("AZAHAR", &dirs, &Prefs { pads: Some(0), ..prefs.clone() }, None, &mut w);
        assert_eq!(none.len(), 1);
        // PPSSPP introuvable, émulateur non géré : rien
        assert!(matches!(prepare_standalone("PPSSPP", &dirs, &prefs, None, &mut w)[0], Outcome::Skipped(_)));
        assert!(prepare_standalone("DUCKSTATION", &dirs, &prefs, None, &mut w).is_empty());
    }
}
