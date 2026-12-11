//! Menu en jeu : un appui bref sur le bouton Guide (Xbox, PS, Home), ou le raccourci clavier
//! (Alt+X par défaut, `shortcut.rs`), pendant une partie lancée par iBox met l'émulateur en
//! pause et ouvre le menu d'iBox par-dessus le jeu (fenêtre `overlay` : `capture.rs`). C'est
//! le seul overlay en jeu d'iBox : l'ancien overlay de capture est retiré (09/12/2026).
//!
//! Linux (Steam Deck, autres distributions) : manettes par evdev, gel par `SIGSTOP`, overlay
//! marqué pour gamescope en Mode Jeu, et aussi L3 + R3 (le bouton Steam reste à Steam) :
//! `linux.rs`, docs/LINUX.md.
//!
//! Manettes : XInput ici, PlayStation, Nintendo et HID génériques dans `hid.rs`. Les boutons
//! partent vers la page par position (`south`, `east`) avec la famille de la manette : la page
//! sait de quel côté on valide. États de RetroArch : `retroarch.rs`.
//!
//! Idée et pièges repris du lanceur de Joshua (code MIT reçu le 08/12/2026) :
//! - le bouton Guide n'est donné que par `XInputGetStateEx`, non documenté (`xinput1_4.dll`,
//!   ordinal 100, bit 0x0400) ; `XInputGetState` le cache ;
//! - la pause gèle les processus du jeu (`NtSuspendProcess`), jamais iBox ;
//! - le jeu ne reprend qu'une fois toutes les touches relâchées (sinon le A de « Reprendre »
//!   arrive dans le jeu) ;
//! - filet de sécurité : un jeu ne doit jamais rester gelé. Il reprend dès que l'overlay se
//!   ferme, pour quelque raison que ce soit (`overlay_hidden`), si la page du menu cesse de
//!   donner signe de vie, et au démarrage suivant d'iBox s'il s'était fermé entre-temps
//!   (fichier `ingame-frozen.json`).
//!
//! Seuls les jeux lancés par iBox avec un émulateur sont concernés (jamais un jeu PC ni une
//! boutique : un anti-triche n'aimerait pas être gelé). Rien ne se passe quand iBox est au
//! premier plan (il gère lui-même le bouton Guide) ni quand le jeu n'y est pas.

use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// Appui bref : relâché avant ce délai, sans autre bouton entre-temps.
const SHORT: Duration = Duration::from_millis(600);
/// La page du menu donne signe de vie au moins à ce rythme ; au-delà, le jeu reprend.
const ALIVE_LIMIT: Duration = Duration::from_secs(4);
/// Délai laissé à la page pour s'ouvrir avant de surveiller ses signes de vie.
const OPEN_GRACE: Duration = Duration::from_secs(8);
/// « Quitter le jeu » : délai laissé à l'émulateur pour se fermer seul avant d'être arrêté.
const QUIT_WAIT: Duration = Duration::from_secs(10);

#[cfg_attr(not(windows), allow(dead_code))]
mod hid;
mod retroarch;

// boutons dans la disposition d'XInput, par position : A = bas, B = droite, X = gauche, Y = haut
const B_UP: u16 = 0x0001;
const B_DOWN: u16 = 0x0002;
const B_LEFT: u16 = 0x0004;
const B_RIGHT: u16 = 0x0008;
const B_START: u16 = 0x0010;
const B_BACK: u16 = 0x0020;
/// Clic des sticks (L3, R3).
const B_L3: u16 = 0x0040;
const B_R3: u16 = 0x0080;
/// Linux : les deux sticks enfoncés ensemble ouvrent aussi le menu, car Steam garde pour lui le
/// bouton Steam (Mode Jeu, et Mode Bureau quand Steam est ouvert). docs/LINUX.md.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const STICKS: u16 = B_L3 | B_R3;
const B_LB: u16 = 0x0100;
const B_RB: u16 = 0x0200;
const B_GUIDE: u16 = 0x0400;
const B_A: u16 = 0x1000;
const B_B: u16 = 0x2000;
const B_X: u16 = 0x4000;
const B_Y: u16 = 0x8000;
/// Inclinaison d'un stick comptée comme une direction (sur 32767).
const STICK: i16 = 16000;

static ENABLED: AtomicBool = AtomicBool::new(true);
/// Partie suivie (numéro) : un fil de lecture par partie, qui s'arrête quand le numéro change.
static GEN: AtomicU64 = AtomicU64::new(0);
static SESSION: Mutex<Option<Session>> = Mutex::new(None);
static MENU: Mutex<Option<Menu>> = Mutex::new(None);
/// « Retour sur iBox » : le jeu reste gelé pendant qu'on est dans iBox ; Home (ou le raccourci)
/// l'y remet, comme une reprise rapide de console.
static PARKED: Mutex<Option<Menu>> = Mutex::new(None);
/// Dernier signe de vie de la page du menu (ms depuis `EPOCH`).
static ALIVE: AtomicU64 = AtomicU64::new(0);
static EPOCH: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
/// Famille de la dernière manette touchée pendant la partie (menu ouvert au clavier).
static LAST_FAMILY: Mutex<Family> = Mutex::new(Family::Xbox);

fn ms() -> u64 {
    EPOCH.get_or_init(Instant::now).elapsed().as_millis() as u64
}

#[derive(Clone)]
struct Session {
    pid: u32,
    game_id: i64,
    title: String,
    platform_id: String,
    started: Instant,
    /// Port des commandes réseau de RetroArch ouvert pour cette partie (états) : `retroarch.rs`.
    ra_port: Option<u16>,
}

struct Menu {
    frozen: Vec<sys::Frozen>,
    /// Fenêtre du jeu au premier plan à l'appui : elle reprend la main ensuite.
    window: isize,
    opened: Instant,
    /// « Quitter le jeu » choisi : l'émulateur est fermé après la reprise.
    quit: bool,
    /// « Charger l'état » choisi : RetroArch le charge dès la reprise.
    load: bool,
    /// Famille de la manette qui a ouvert le menu (glyphes, côté qui valide).
    family: Family,
}

/// Famille d'une manette, pour l'interface (`PadFamily` de `input/gamepad.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Family {
    Xbox,
    PlayStation,
    Nintendo,
    Generic,
}

impl Family {
    pub fn as_str(self) -> &'static str {
        match self {
            Family::Xbox => "xbox",
            Family::PlayStation => "playstation",
            Family::Nintendo => "nintendo",
            Family::Generic => "generic",
        }
    }
}

/// Réglage Paramètres › Système › Menu en jeu.
#[tauri::command]
pub fn ingame_settings(enabled: bool) {
    ENABLED.store(enabled, Ordering::Relaxed);
}

/// Le menu en jeu est activé (sinon, rien n'est préparé au lancement).
pub fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

/// Préparatifs d'une partie RetroArch : commandes réseau ouvertes pour les états du menu.
pub use retroarch::{finish as retroarch_finish, prepare as retroarch_prepare, Prepared as RetroarchPrepared};

/// Le menu est ouvert.
pub fn menu_open() -> bool {
    MENU.lock().map(|m| m.is_some()).unwrap_or(false)
}

/// Partie lancée par iBox avec un émulateur : la lecture du bouton Guide commence.
pub fn game_started(app: &AppHandle, pid: u32, game_id: i64, title: &str, platform_id: &str, ra_port: Option<u16>) {
    let gen = GEN.fetch_add(1, Ordering::SeqCst) + 1;
    if let Ok(mut s) = SESSION.lock() {
        *s = Some(Session { pid, game_id, title: title.into(), platform_id: platform_id.into(), started: Instant::now(), ra_port });
    }
    if cfg!(any(windows, target_os = "linux")) {
        let app = app.clone();
        std::thread::spawn(move || watch(app, gen));
    }
}

/// Fin de la partie : la lecture s'arrête (et un jeu gelé, s'il en restait, reprend).
pub fn game_ended(app: &AppHandle, pid: u32) {
    let same = SESSION.lock().ok().and_then(|s| s.as_ref().map(|s| s.pid)) == Some(pid);
    if !same {
        return;
    }
    GEN.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut s) = SESSION.lock() {
        *s = None;
    }
    if let Some(menu) = MENU.lock().ok().and_then(|mut m| m.take()) {
        sys::resume_all(app, &menu.frozen);
        crate::capture::hide_overlay(app);
    }
    if let Some(menu) = PARKED.lock().ok().and_then(|mut p| p.take()) {
        sys::resume_all(app, &menu.frozen);
        let _ = app.emit_to("main", "ingame://parked", Value::Null);
    }
}

/// Appelé chaque fois que l'overlay se ferme : un jeu gelé reprend, toujours (sauf « Retour
/// sur iBox », qui a déjà sorti le menu de `MENU`).
pub fn overlay_hidden(app: &AppHandle) {
    let Some(menu) = MENU.lock().ok().and_then(|mut m| m.take()) else { return };
    release(app, menu);
}

/// Le jeu en pause dans iBox (« Retour sur iBox »).
pub fn parked() -> bool {
    PARKED.lock().map(|p| p.is_some()).unwrap_or(false)
}

/// Remet le jeu laissé en pause par « Retour sur iBox » (Home, raccourci, bouton d'iBox) ;
/// `quit` : il reprend puis se ferme.
fn unpark(app: &AppHandle, quit: bool) {
    let Some(mut menu) = PARKED.lock().ok().and_then(|mut p| p.take()) else { return };
    menu.quit = quit;
    let _ = app.emit_to("main", "ingame://parked", Value::Null);
    // iBox s'efface de nouveau devant le jeu, si c'est son réglage
    if !quit {
        crate::shell::game_started(app);
    }
    release(app, menu);
}

/// Reprise d'un jeu gelé : touches relâchées, processus repris, fenêtre du jeu remise devant.
fn release(app: &AppHandle, menu: Menu) {
    let app = app.clone();
    std::thread::spawn(move || {
        // le A (ou B) qui a fermé le menu ne doit pas arriver dans le jeu
        sys::wait_release(Duration::from_secs(5));
        sys::resume_all(&app, &menu.frozen);
        if menu.window != 0 {
            sys::focus(menu.window);
        }
        if menu.load {
            if let Some(port) = SESSION.lock().ok().and_then(|s| s.as_ref().and_then(|s| s.ra_port)) {
                if let Err(e) = retroarch::command(port, "LOAD_STATE") {
                    eprintln!("iBox : état non chargé ({e})");
                }
            }
        }
        if menu.quit {
            quit(&app, menu.window);
        }
    });
}

/// « Quitter le jeu » : fermeture demandée à l'émulateur, arrêt s'il ne répond pas.
fn quit(app: &AppHandle, window: isize) {
    let Some(pid) = SESSION.lock().ok().and_then(|s| s.as_ref().map(|s| s.pid)) else { return };
    sys::close_window(window);
    let started = Instant::now();
    while started.elapsed() < QUIT_WAIT {
        std::thread::sleep(Duration::from_millis(250));
        if SESSION.lock().ok().and_then(|s| s.as_ref().map(|s| s.pid)) != Some(pid) {
            return;
        }
    }
    crate::crash::record("menu en jeu : l'émulateur ne s'est pas fermé, arrêt forcé");
    sys::terminate_tree(pid);
    let _ = app;
}

/// État du menu pour la page de l'overlay (`overlay_state`).
pub fn state_json(app: &AppHandle) -> Value {
    let Some(s) = SESSION.lock().ok().and_then(|s| s.clone()) else { return Value::Null };
    let total: i64 = app
        .try_state::<crate::library::commands::LibraryState>()
        .and_then(|lib| lib.with(|c| Ok(c.query_row("SELECT play_seconds FROM games WHERE id = ?1", [s.game_id], |r| r.get(0)).unwrap_or(0))).ok())
        .unwrap_or(0);
    let family = MENU.lock().ok().and_then(|m| m.as_ref().map(|m| m.family)).unwrap_or(Family::Xbox);
    json!({
        "gameId": s.game_id,
        "title": s.title,
        "platformId": s.platform_id,
        "sessionSeconds": s.started.elapsed().as_secs(),
        "totalSeconds": total,
        "pad": family.as_str(),
        "states": s.ra_port.is_some(),
    })
}

/// « Sauvegarder l'état » (RetroArch) : le jeu repart le temps que RetroArch prenne l'état, puis
/// est de nouveau gelé. Le menu reste ouvert.
#[tauri::command]
pub async fn ingame_save_state() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let port = SESSION.lock().ok().and_then(|s| s.as_ref().and_then(|s| s.ra_port)).ok_or("RetroArch n'est pas joignable")?;
        // le verrou tient le menu le temps de la sauvegarde : une reprise attend la fin
        let menu = MENU.lock().map_err(|_| "menu indisponible")?;
        let Some(menu) = menu.as_ref() else { return Err("menu fermé".to_string()) };
        sys::thaw(&menu.frozen);
        let done = retroarch::save_state(port);
        sys::refreeze(&menu.frozen);
        done
    })
    .await
    .map_err(|e| e.to_string())?
}

/// « Charger l'état » : le menu se ferme, RetroArch charge l'état dès la reprise.
#[tauri::command]
pub async fn ingame_load_state(app: AppHandle) {
    if let Ok(mut m) = MENU.lock() {
        if let Some(menu) = m.as_mut() {
            menu.load = true;
        }
    }
    crate::capture::hide_overlay(&app);
}

/// La page du menu est vivante (appelée tant qu'elle est affichée).
#[tauri::command]
pub fn ingame_alive() {
    ALIVE.store(ms(), Ordering::Relaxed);
}

/// « Reprendre » : l'overlay se ferme, le jeu reprend une fois les touches relâchées.
#[tauri::command]
pub async fn ingame_resume(app: AppHandle) {
    crate::capture::hide_overlay(&app);
}

/// « Retour sur iBox » : le menu se ferme sans reprendre le jeu, iBox revient devant. Home dans
/// iBox (ou le raccourci, ou « Reprendre » sur la carte de la partie) remet le jeu.
#[tauri::command]
pub async fn ingame_to_ibox(app: AppHandle) {
    let Some(menu) = MENU.lock().ok().and_then(|mut m| m.take()) else { return };
    let title = SESSION.lock().ok().and_then(|s| s.as_ref().map(|s| s.title.clone())).unwrap_or_default();
    if let Ok(mut p) = PARKED.lock() {
        *p = Some(menu);
    }
    crate::capture::hide_overlay(&app);
    crate::shell::show_main(&app);
    let _ = app.emit_to("main", "ingame://parked", json!({ "title": title }));
}

/// Carte de la partie dans iBox : « Reprendre » ou « Quitter » le jeu laissé en pause.
#[tauri::command]
pub async fn ingame_unpark(app: AppHandle, quit: Option<bool>) {
    unpark(&app, quit.unwrap_or(false));
}

/// Jeu en pause dans iBox (la page principale, rechargée, le redemande).
#[tauri::command]
pub fn ingame_parked() -> Value {
    if !parked() {
        return Value::Null;
    }
    json!({ "title": SESSION.lock().ok().and_then(|s| s.as_ref().map(|s| s.title.clone())).unwrap_or_default() })
}

/// « Quitter le jeu » : le jeu reprend puis se ferme (iBox revient de lui-même à la fin de la partie).
#[tauri::command]
pub async fn ingame_quit(app: AppHandle) {
    if let Ok(mut m) = MENU.lock() {
        if let Some(menu) = m.as_mut() {
            menu.quit = true;
        }
    }
    crate::capture::hide_overlay(&app);
}

/// Au démarrage d'iBox : un jeu resté gelé (iBox fermé, menu ouvert) reprend.
pub fn recover(app: &AppHandle) {
    sys::recover(app);
}

/// Raccourci clavier du menu en jeu (Alt+X par défaut) : ouvre le menu pendant une partie,
/// le referme s'il est ouvert. Hors partie, ou jeu pas au premier plan : rien.
pub fn on_hotkey(app: &AppHandle) {
    if parked() {
        unpark(app, false);
        return;
    }
    if menu_open() {
        crate::capture::hide_overlay(app);
        return;
    }
    if !enabled() {
        return;
    }
    if let Some(pid) = SESSION.lock().ok().and_then(|s| s.as_ref().map(|s| s.pid)) {
        let family = LAST_FAMILY.lock().map(|f| *f).unwrap_or(Family::Xbox);
        open(app, pid, family);
    }
}

/// Appui bref sur Guide : gel du jeu au premier plan, puis ouverture du menu.
fn open(app: &AppHandle, pid: u32, family: Family) {
    if menu_open() || crate::capture::overlay_visible(app) {
        return;
    }
    // Linux : pas de fenêtre au premier plan commune à X11, Wayland et gamescope ; iBox au
    // premier plan gère lui-même Guide
    #[cfg(target_os = "linux")]
    if app.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false)) {
        return;
    }
    // le jeu doit être au premier plan : iBox gère lui-même Guide, et rien ne s'ouvre sur le bureau
    let Some(window) = sys::game_foreground(pid) else { return };
    // image du jeu avant le gel (fond du menu, et « Garder la capture »)
    crate::capture::freeze_for_menu(app);
    let opened = Instant::now();
    if let Ok(mut m) = MENU.lock() {
        *m = Some(Menu { frozen: Vec::new(), window, opened, quit: false, load: false, family });
    }
    ALIVE.store(ms(), Ordering::Relaxed);
    crate::capture::show_overlay(app);
    // Le gel vient après l'ouverture : un jeu en plein écran exclusif garde l'écran tant qu'il
    // tourne, le menu (montré, au premier plan) restait invisible et seul le son d'ouverture
    // s'entendait (Azahar, 09/12/2026). Il doit d'abord rendre l'écran, réduit s'il le faut.
    let app = app.clone();
    std::thread::spawn(move || {
        sys::leave_exclusive(window);
        let frozen = sys::freeze_tree(&app, pid);
        let mut m = MENU.lock().ok();
        let mut p = PARKED.lock().ok();
        let menu = m.as_mut().and_then(|m| m.as_mut()).filter(|menu| menu.opened == opened);
        // « Retour sur iBox » choisi avant la fin du gel : le jeu reste en pause, dans iBox
        let menu = menu.or_else(|| p.as_mut().and_then(|p| p.as_mut()).filter(|menu| menu.opened == opened));
        match menu {
            Some(menu) => menu.frozen = frozen,
            // menu déjà refermé entre-temps : rien ne reste gelé
            None => sys::resume_all(&app, &frozen),
        }
    });
}

/// Lecture du bouton Guide pendant une partie, puis des directions et de A/B tant que le menu
/// est ouvert (la page de l'overlay les reçoit par `ingame://input`).
fn watch(app: AppHandle, gen: u64) {
    let pads = sys::Pads::load();
    let mut guide = GuideTracker::default();
    let mut sticks = GuideTracker::with(STICKS);
    let mut nav = NavRepeat::default();
    // famille de la dernière manette touchée (glyphes du menu, côté qui valide)
    let mut family = Family::Xbox;
    while GEN.load(Ordering::SeqCst) == gen {
        let open_now = menu_open();
        let (state, active) = pads.read();
        if let Some(f) = active {
            if f != family {
                if let Ok(mut last) = LAST_FAMILY.lock() {
                    *last = f;
                }
            }
            family = f;
        }
        let now = Instant::now();
        if open_now {
            for key in nav.feed(now, &state) {
                let _ = app.emit_to("overlay", "ingame://input", json!({ "key": key, "family": family.as_str() }));
            }
            // filet : la page du menu ne répond plus, le jeu reprend
            let opened = MENU.lock().ok().and_then(|m| m.as_ref().map(|m| m.opened));
            if opened.is_some_and(|o| o.elapsed() > OPEN_GRACE) && ms().saturating_sub(ALIVE.load(Ordering::Relaxed)) > ALIVE_LIMIT.as_millis() as u64 {
                crate::crash::record("menu en jeu : page muette, le jeu reprend");
                crate::capture::hide_overlay(&app);
            }
            guide = GuideTracker::default();
            sticks = GuideTracker::with(STICKS);
        } else {
            nav = NavRepeat::default();
            let by_guide = guide.feed(now, state.buttons);
            let by_sticks = cfg!(target_os = "linux") && sticks.feed(now, state.buttons);
            if by_guide || by_sticks {
                // jeu laissé en pause dans iBox : Home l'y remet (reprise rapide)
                if parked() {
                    unpark(&app, false);
                } else if ENABLED.load(Ordering::Relaxed) {
                    if let Some(pid) = SESSION.lock().ok().and_then(|s| s.as_ref().map(|s| s.pid)) {
                        open(&app, pid, family);
                    }
                }
            }
        }
        std::thread::sleep(Duration::from_millis(if open_now { 16 } else { 40 }));
    }
}

/// Ce que les manettes montrent à un instant : boutons de toutes les manettes réunis et
/// stick gauche de la plus inclinée.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct PadState {
    pub buttons: u16,
    pub lx: i16,
    pub ly: i16,
}

impl PadState {
    fn directions(&self) -> u16 {
        let mut d = self.buttons & (B_UP | B_DOWN | B_LEFT | B_RIGHT);
        if self.ly > STICK { d |= B_UP; }
        if self.ly < -STICK { d |= B_DOWN; }
        if self.lx < -STICK { d |= B_LEFT; }
        if self.lx > STICK { d |= B_RIGHT; }
        d
    }
    pub fn released(&self) -> bool {
        self.buttons == 0 && self.directions() == 0
    }
}

/// Toutes les manettes en une : boutons réunis, stick gauche le plus incliné, et famille de la
/// première manette en train d'être touchée.
fn merge(all: &[(Family, PadState)]) -> (PadState, Option<Family>) {
    let mut out = PadState::default();
    let mut active = None;
    for (family, s) in all {
        out.buttons |= s.buttons;
        if (s.lx as i32).abs() + (s.ly as i32).abs() > (out.lx as i32).abs() + (out.ly as i32).abs() {
            out.lx = s.lx;
            out.ly = s.ly;
        }
        if active.is_none() && !s.released() {
            active = Some(*family);
        }
    }
    (out, active)
}

/// Appui bref sur Guide seul (ou sur une combinaison, `with`) : vrai au relâchement.
struct GuideTracker {
    /// Boutons à enfoncer ensemble.
    mask: u16,
    down_at: Option<Instant>,
    spoiled: bool,
}

impl Default for GuideTracker {
    fn default() -> Self {
        Self::with(B_GUIDE)
    }
}

impl GuideTracker {
    fn with(mask: u16) -> Self {
        Self { mask, down_at: None, spoiled: false }
    }

    /// Tous les boutons de `mask` enfoncés commencent l'appui ; il compte quand le dernier est
    /// relâché, si aucun autre bouton n'est venu entre-temps et que c'était bref.
    fn feed(&mut self, now: Instant, buttons: u16) -> bool {
        let all = buttons & self.mask == self.mask;
        let any = buttons & self.mask != 0;
        let other = buttons & !self.mask != 0;
        match self.down_at {
            None => {
                if all {
                    self.down_at = Some(now);
                    self.spoiled = other;
                }
                false
            }
            Some(_) if any => {
                self.spoiled |= other;
                false
            }
            Some(at) => {
                self.down_at = None;
                !self.spoiled && now.duration_since(at) < SHORT
            }
        }
    }
}

/// Directions et boutons du menu, avec répétition quand une direction est tenue.
#[derive(Default)]
struct NavRepeat {
    held: u16,
    next: Option<Instant>,
    /// Les boutons déjà enfoncés à l'ouverture (Guide…) ne comptent qu'une fois relâchés.
    armed: bool,
}

impl NavRepeat {
    const FIRST: Duration = Duration::from_millis(400);
    const NEXT: Duration = Duration::from_millis(140);

    fn feed(&mut self, now: Instant, s: &PadState) -> Vec<&'static str> {
        let mut out = Vec::new();
        let pressed = s.buttons & (B_A | B_B | B_GUIDE);
        let dirs = s.directions();
        if !self.armed {
            if s.released() {
                self.armed = true;
            }
            self.held = pressed | dirs;
            return out;
        }
        // boutons par position : l'interface sait lequel valide selon la manette (Nintendo : droite)
        let new = pressed & !self.held;
        if new & B_A != 0 { out.push("south"); }
        if new & B_B != 0 { out.push("east"); }
        if new & B_GUIDE != 0 { out.push("home"); }
        let fresh = dirs & !self.held;
        let repeat = dirs != 0 && self.next.is_some_and(|t| now >= t);
        let fire = if fresh != 0 { fresh } else if repeat { dirs } else { 0 };
        if fire != 0 {
            for (bit, name) in [(B_UP, "up"), (B_DOWN, "down"), (B_LEFT, "left"), (B_RIGHT, "right")] {
                if fire & bit != 0 {
                    out.push(name);
                    break;
                }
            }
            self.next = Some(now + if fresh != 0 { Self::FIRST } else { Self::NEXT });
        }
        if dirs == 0 {
            self.next = None;
        }
        self.held = pressed | dirs;
        out
    }
}

/// Processus du jeu : `root` et tous ses descendants, sauf les aides système sans rapport.
pub fn game_tree(list: &[(u32, u32, String)], root: u32) -> Vec<u32> {
    const NEVER: [&str; 3] = ["conhost.exe", "werfault.exe", "crashpad_handler.exe"];
    let mut out = vec![root];
    let mut i = 0;
    while i < out.len() {
        let parent = out[i];
        for (pid, ppid, name) in list {
            if *ppid == parent && *pid != parent && !out.contains(pid) && !NEVER.contains(&name.to_lowercase().as_str()) {
                out.push(*pid);
            }
        }
        i += 1;
    }
    out
}

#[cfg(windows)]
mod sys {
    use super::{game_tree, Family, PadState};
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager};
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HANDLE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};
    use windows_sys::Win32::System::Threading::{GetProcessTimes, OpenProcess, TerminateProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SUSPEND_RESUME, PROCESS_TERMINATE};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId, IsIconic, PostMessageW, ShowWindow, ShowWindowAsync, SW_MINIMIZE, SW_RESTORE, WM_CLOSE};

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct XGamepad { buttons: u16, lt: u8, rt: u8, lx: i16, ly: i16, rx: i16, ry: i16 }
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct XState { packet: u32, pad: XGamepad }
    type GetStateEx = unsafe extern "system" fn(u32, *mut XState) -> u32;

    /// Toutes les manettes : XInput par `XInputGetStateEx` (ordinal 100 de `xinput1_4.dll`, seul
    /// à donner le bouton Guide), les autres par Raw Input (`hid.rs`).
    pub struct Pads { get: Option<GetStateEx> }

    impl Pads {
        pub fn load() -> Self {
            super::hid::start();
            let get = unsafe {
                let dll = LoadLibraryW(wide("xinput1_4.dll").as_ptr());
                if dll.is_null() {
                    None
                } else {
                    GetProcAddress(dll, 100usize as *const u8).map(|f| std::mem::transmute::<unsafe extern "system" fn() -> isize, GetStateEx>(f))
                }
            };
            if get.is_none() {
                eprintln!("iBox : XInput indisponible, menu en jeu aux manettes HID seulement");
            }
            Self { get }
        }

        /// Boutons de toutes les manettes réunis, stick gauche le plus incliné, et famille d'une
        /// manette en train d'être touchée.
        pub fn read(&self) -> (PadState, Option<Family>) {
            let mut all: Vec<(Family, PadState)> = Vec::new();
            if let Some(get) = self.get {
                for i in 0..4 {
                    let mut s = XState::default();
                    if unsafe { get(i, &mut s) } == 0 {
                        all.push((Family::Xbox, PadState { buttons: s.pad.buttons, lx: s.pad.lx, ly: s.pad.ly }));
                    }
                }
            }
            all.extend(super::hid::read());
            super::merge(&all)
        }
    }

    /// Attend que toutes les manettes soient relâchées (deux lectures à 150 ms), au plus `limit`.
    pub fn wait_release(limit: Duration) {
        let pads = Pads::load();
        let until = Instant::now() + limit;
        let mut calm = 0;
        while Instant::now() < until && calm < 2 {
            calm = if pads.read().0.released() { calm + 1 } else { 0 };
            std::thread::sleep(Duration::from_millis(150));
        }
    }

    /// Le jeu gelé repart un instant (sauvegarde d'état), poignées gardées.
    pub fn thaw(frozen: &[Frozen]) {
        if let Some(resume) = nt("NtResumeProcess") {
            for f in frozen {
                unsafe { resume(f.handle as HANDLE) };
            }
        }
    }

    /// Gel de nouveau après `thaw`.
    pub fn refreeze(frozen: &[Frozen]) {
        if let Some(suspend) = nt("NtSuspendProcess") {
            for f in frozen {
                unsafe { suspend(f.handle as HANDLE) };
            }
        }
    }

    fn processes() -> Vec<(u32, u32, String)> {
        let mut out = Vec::new();
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap.is_null() || snap as isize == -1 {
                return out;
            }
            let mut e: PROCESSENTRY32W = std::mem::zeroed();
            e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            if Process32FirstW(snap, &mut e) != 0 {
                loop {
                    let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                    out.push((e.th32ProcessID, e.th32ParentProcessID, String::from_utf16_lossy(&e.szExeFile[..len])));
                    if Process32NextW(snap, &mut e) == 0 {
                        break;
                    }
                }
            }
            CloseHandle(snap);
        }
        out
    }

    fn created(h: HANDLE) -> u64 {
        let mut t: [FILETIME; 4] = unsafe { std::mem::zeroed() };
        let [a, b, c, d] = &mut t;
        if unsafe { GetProcessTimes(h, a, b, c, d) } == 0 {
            return 0;
        }
        ((t[0].dwHighDateTime as u64) << 32) | t[0].dwLowDateTime as u64
    }

    fn nt(name: &str) -> Option<unsafe extern "system" fn(HANDLE) -> i32> {
        unsafe {
            let ntdll = GetModuleHandleW(wide("ntdll.dll").as_ptr());
            let f = GetProcAddress(ntdll, format!("{name}\0").as_ptr())?;
            Some(std::mem::transmute::<unsafe extern "system" fn() -> isize, unsafe extern "system" fn(HANDLE) -> i32>(f))
        }
    }

    /// Processus gelé : poignée gardée jusqu'à la reprise, et date de création (contre une
    /// PID réutilisée après un redémarrage d'iBox).
    pub struct Frozen { handle: isize, pid: u32, created: u64 }

    fn leftovers(app: &AppHandle) -> Option<std::path::PathBuf> {
        app.path().app_data_dir().ok().map(|d| d.join("ingame-frozen.json"))
    }

    pub fn freeze_tree(app: &AppHandle, root: u32) -> Vec<Frozen> {
        let Some(suspend) = nt("NtSuspendProcess") else { return Vec::new() };
        let mut out = Vec::new();
        for pid in game_tree(&processes(), root) {
            let h = unsafe { OpenProcess(PROCESS_SUSPEND_RESUME | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
            if h.is_null() {
                continue;
            }
            if unsafe { suspend(h) } == 0 {
                out.push(Frozen { handle: h as isize, pid, created: created(h) });
            } else {
                unsafe { CloseHandle(h) };
            }
        }
        // trace pour le démarrage suivant, si iBox se fermait avant la reprise
        if let Some(path) = leftovers(app) {
            let list: Vec<_> = out.iter().map(|f| serde_json::json!([f.pid, f.created])).collect();
            let _ = std::fs::write(path, serde_json::to_vec(&list).unwrap_or_default());
        }
        out
    }

    pub fn resume_all(app: &AppHandle, frozen: &[Frozen]) {
        if let Some(resume) = nt("NtResumeProcess") {
            for f in frozen {
                unsafe {
                    resume(f.handle as HANDLE);
                    CloseHandle(f.handle as HANDLE);
                }
            }
        }
        if let Some(path) = leftovers(app) {
            let _ = std::fs::remove_file(path);
        }
    }

    pub fn recover(app: &AppHandle) {
        let Some(path) = leftovers(app) else { return };
        let Ok(bytes) = std::fs::read(&path) else { return };
        let list: Vec<(u32, u64)> = serde_json::from_slice(&bytes).unwrap_or_default();
        if let Some(resume) = nt("NtResumeProcess") {
            for (pid, when) in list {
                let h = unsafe { OpenProcess(PROCESS_SUSPEND_RESUME | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
                if h.is_null() {
                    continue;
                }
                if created(h) == when {
                    unsafe { resume(h) };
                    crate::crash::record("menu en jeu : jeu resté en pause après la fermeture d'iBox, repris");
                }
                unsafe { CloseHandle(h) };
            }
        }
        let _ = std::fs::remove_file(path);
    }

    /// Fenêtre au premier plan si elle appartient au jeu (ou à l'un de ses processus).
    pub fn game_foreground(root: u32) -> Option<isize> {
        let hwnd = unsafe { GetForegroundWindow() };
        if hwnd.is_null() {
            return None;
        }
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        game_tree(&processes(), root).contains(&pid).then_some(hwnd as isize)
    }

    pub fn focus(window: isize) {
        // jeu réduit pour sortir du plein écran exclusif (`leave_exclusive`) : il revient en grand
        if unsafe { IsIconic(window as _) } != 0 {
            unsafe { ShowWindow(window as _, SW_RESTORE) };
        }
        crate::music::overlay::force_foreground(window);
    }

    /// Windows dit qu'un jeu tient l'écran en plein écran exclusif (`QUNS_RUNNING_D3D_FULL_SCREEN`).
    fn exclusive() -> bool {
        use windows_sys::Win32::UI::Shell::SHQueryUserNotificationState;
        let mut state = 0;
        unsafe { SHQueryUserNotificationState(&mut state) == 0 && state == 3 }
    }

    /// Attend que le jeu rende l'écran au menu (perte du premier plan) ; s'il le garde, il est
    /// réduit, comme par Alt+Tab. Le jeu tourne encore : un jeu gelé ne le rendrait jamais.
    pub fn leave_exclusive(window: isize) {
        let start = Instant::now();
        let mut minimized = false;
        loop {
            std::thread::sleep(Duration::from_millis(50));
            let waited = start.elapsed();
            if waited >= Duration::from_millis(150) && !exclusive() {
                return;
            }
            if !minimized && waited >= Duration::from_millis(1200) {
                crate::crash::record("menu en jeu : jeu en plein écran exclusif, réduit le temps du menu");
                unsafe { ShowWindowAsync(window as _, SW_MINIMIZE) };
                minimized = true;
            }
            if waited >= Duration::from_millis(2500) {
                return;
            }
        }
    }

    pub fn close_window(window: isize) {
        if window != 0 {
            unsafe { PostMessageW(window as _, WM_CLOSE, 0, 0) };
        }
    }

    pub fn terminate_tree(root: u32) {
        for pid in game_tree(&processes(), root).into_iter().rev() {
            unsafe {
                let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
                if !h.is_null() {
                    TerminateProcess(h, 1);
                    CloseHandle(h);
                }
            }
        }
    }
}

#[cfg(target_os = "linux")]
#[path = "linux.rs"]
mod sys;

/// Overlay du menu marqué pour gamescope (Mode Jeu) : `capture.rs`, à chaque ouverture.
#[cfg(target_os = "linux")]
pub use sys::{mark_gamescope_overlay, OVERLAY_TITLE};

#[cfg(not(any(windows, target_os = "linux")))]
mod sys {
    use super::{Family, PadState};
    use std::time::Duration;
    use tauri::AppHandle;

    pub struct Frozen;
    pub struct Pads;
    impl Pads {
        pub fn load() -> Self { Pads }
        pub fn read(&self) -> (PadState, Option<Family>) { (PadState::default(), None) }
    }
    pub fn wait_release(_: Duration) {}
    pub fn thaw(_: &[Frozen]) {}
    pub fn refreeze(_: &[Frozen]) {}
    pub fn freeze_tree(_: &AppHandle, _: u32) -> Vec<Frozen> { Vec::new() }
    pub fn resume_all(_: &AppHandle, _: &[Frozen]) {}
    pub fn recover(_: &AppHandle) {}
    pub fn game_foreground(_: u32) -> Option<isize> { None }
    pub fn focus(_: isize) {}
    pub fn leave_exclusive(_: isize) {}
    pub fn close_window(_: isize) {}
    pub fn terminate_tree(_: u32) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appui_bref_seul_sur_guide() {
        let t0 = Instant::now();
        let ms = |n| t0 + Duration::from_millis(n);
        let mut g = GuideTracker::default();
        assert!(!g.feed(ms(0), B_GUIDE));
        assert!(g.feed(ms(200), 0), "appui bref relâché : menu");
        // tenu trop longtemps (sortie d'urgence d'un autre outil, Game Bar…) : rien
        assert!(!g.feed(ms(1000), B_GUIDE));
        assert!(!g.feed(ms(1700), 0));
        // combiné avec un autre bouton : rien
        assert!(!g.feed(ms(2000), B_GUIDE));
        assert!(!g.feed(ms(2100), B_GUIDE | B_A));
        assert!(!g.feed(ms(2200), 0));
        // déjà avec un autre bouton à l'appui : rien
        assert!(!g.feed(ms(3000), B_GUIDE | B_B));
        assert!(!g.feed(ms(3100), 0));
        assert!(!g.feed(ms(4000), 0));
    }

    #[test]
    fn deux_sticks_ensemble() {
        let t0 = Instant::now();
        let ms = |n| t0 + Duration::from_millis(n);
        let mut g = GuideTracker::with(STICKS);
        // L3 d'abord, puis R3 : l'appui commence quand les deux sont enfoncés
        assert!(!g.feed(ms(0), B_L3));
        assert!(!g.feed(ms(50), STICKS));
        // relâchés l'un après l'autre : menu au dernier
        assert!(!g.feed(ms(150), B_R3));
        assert!(g.feed(ms(200), 0));
        // L3 seul (course dans un jeu) : rien
        assert!(!g.feed(ms(1000), B_L3));
        assert!(!g.feed(ms(1100), 0));
        // avec A entre-temps : rien
        assert!(!g.feed(ms(2000), STICKS));
        assert!(!g.feed(ms(2050), STICKS | B_A));
        assert!(!g.feed(ms(2100), 0));
        // tenus longtemps : rien
        assert!(!g.feed(ms(3000), STICKS));
        assert!(!g.feed(ms(4000), 0));
    }

    #[test]
    fn navigation_avec_repetition_et_touches_tenues_a_l_ouverture() {
        let t0 = Instant::now();
        let at = |n| t0 + Duration::from_millis(n);
        let s = |buttons: u16| PadState { buttons, lx: 0, ly: 0 };
        let mut n = NavRepeat::default();
        // Guide encore tenu à l'ouverture : ignoré jusqu'au relâchement
        assert!(n.feed(at(0), &s(B_GUIDE)).is_empty());
        assert!(n.feed(at(50), &s(0)).is_empty());
        assert_eq!(n.feed(at(100), &s(B_DOWN)), vec!["down"]);
        assert!(n.feed(at(300), &s(B_DOWN)).is_empty(), "pas de répétition avant 400 ms");
        assert_eq!(n.feed(at(520), &s(B_DOWN)), vec!["down"]);
        assert!(n.feed(at(600), &s(B_DOWN)).is_empty());
        assert_eq!(n.feed(at(670), &s(B_DOWN)), vec!["down"]);
        assert!(n.feed(at(700), &s(0)).is_empty());
        assert_eq!(n.feed(at(720), &s(B_A)), vec!["south"]);
        assert!(n.feed(at(760), &s(B_A)).is_empty(), "un appui, une action");
        assert!(n.feed(at(800), &s(0)).is_empty());
        assert_eq!(n.feed(at(820), &PadState { buttons: 0, lx: 0, ly: 30000 }), vec!["up"], "stick gauche");
        assert!(n.feed(at(900), &s(0)).is_empty());
        assert_eq!(n.feed(at(950), &s(B_B)), vec!["east"]);
        assert!(n.feed(at(1000), &s(0)).is_empty());
        assert_eq!(n.feed(at(1050), &s(B_GUIDE)), vec!["home"]);
    }

    #[test]
    fn plusieurs_manettes_reunies() {
        let idle = PadState::default();
        let ps = PadState { buttons: B_GUIDE, lx: 0, ly: 0 };
        let pro = PadState { buttons: 0, lx: -30000, ly: 0 };
        let (s, active) = merge(&[(Family::Xbox, idle), (Family::PlayStation, ps), (Family::Nintendo, pro)]);
        assert_eq!(s.buttons, B_GUIDE);
        assert_eq!(s.lx, -30000, "stick le plus incliné");
        assert_eq!(active, Some(Family::PlayStation), "première manette touchée");
        assert_eq!(merge(&[(Family::Xbox, idle)]).1, None);
    }

    #[test]
    fn processus_du_jeu() {
        let list = vec![
            (10, 1, "ibox.exe".to_string()),
            (20, 10, "melonDS.exe".to_string()),
            (21, 20, "conhost.exe".to_string()),
            (22, 20, "helper.exe".to_string()),
            (23, 22, "audio.exe".to_string()),
            (30, 10, "msedgewebview2.exe".to_string()),
        ];
        assert_eq!(game_tree(&list, 20), vec![20, 22, 23]);
        assert_eq!(game_tree(&list, 99), vec![99]);
    }
}
