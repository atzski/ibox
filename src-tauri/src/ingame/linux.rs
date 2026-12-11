//! Menu en jeu sous Linux (Steam Deck en Mode Bureau ou en Mode Jeu, autres distributions) :
//! même menu que sous Windows (`mod.rs`), autres moyens. Détail et limites : docs/LINUX.md.
//!
//! - Manettes : evdev (`/dev/input/event*`), lu sans bloquer, comme XInput sous Windows. Les
//!   manettes sont lisibles par l'utilisateur de la session (règle `uaccess` de systemd pour
//!   les joysticks), y compris la manette virtuelle de Steam Input. Boutons par position
//!   (`BTN_SOUTH` = bas…), dans la disposition d'XInput de `mod.rs`.
//! - Gel du jeu : `SIGSTOP` sur chaque processus du jeu (arbre lu dans `/proc`), `SIGCONT` à la
//!   reprise. Chaque processus est retenu avec sa date de démarrage (champ 22 de
//!   `/proc/<pid>/stat`) : jamais de signal à une PID réutilisée.
//! - « Fenêtre du jeu » : il n'y a pas de poignée de fenêtre commune à X11, Wayland et gamescope.
//!   La valeur gardée est la PID racine du jeu ; « Quitter le jeu » envoie `SIGTERM` à l'arbre
//!   (l'émulateur se ferme proprement), puis `SIGKILL` s'il ne répond pas.

use super::{game_tree, Family, PadState, B_A, B_B, B_BACK, B_DOWN, B_GUIDE, B_L3, B_LB, B_LEFT, B_R3, B_RB, B_RIGHT, B_START, B_UP, B_X, B_Y};
use std::fs::File;
use std::io::Read;
use std::os::unix::fs::OpenOptionsExt;
use std::os::unix::io::AsRawFd;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

// ——— Manettes (evdev) ———

const EV_SYN: u16 = 0;
const EV_KEY: u16 = 1;
const EV_ABS: u16 = 3;
const SYN_DROPPED: u16 = 3;
const ABS_X: u16 = 0x00;
const ABS_Y: u16 = 0x01;
const ABS_HAT0X: u16 = 0x10;
const ABS_HAT0Y: u16 = 0x11;
/// Premier bouton de manette (`BTN_GAMEPAD`, `BTN_SOUTH`) : un appareil qui l'a est une manette.
const BTN_SOUTH: u16 = 0x130;
/// Codes evdev des touches (`KEY_MAX` = 0x2ff) : 0x300 bits.
const KEY_BYTES: usize = 0x300 / 8;
/// Nouvelles manettes cherchées à ce rythme.
const RESCAN: Duration = Duration::from_secs(2);

/// Code evdev → bouton dans la disposition d'XInput (par position).
///
/// Bas (`BTN_SOUTH`) et droite (`BTN_EAST`) sont sûrs pour tous les pilotes. Haut et gauche ne le
/// sont pas : xpad, Steam Input et hid-steam envoient X sous 0x133 et Y sous 0x134, quand
/// hid-playstation et hid-nintendo suivent la position (0x133 en haut). Le menu ne se sert ni de
/// X ni de Y ; il faudrait distinguer le pilote (comme `linux_pad.rs`) pour s'en servir un jour.
pub fn button_bit(code: u16) -> u16 {
    match code {
        0x130 => B_A,     // BTN_SOUTH
        0x131 => B_B,     // BTN_EAST
        0x133 => B_Y,     // BTN_NORTH (haut ; X chez xpad)
        0x134 => B_X,     // BTN_WEST (gauche ; Y chez xpad)
        0x136 => B_LB,    // BTN_TL
        0x137 => B_RB,    // BTN_TR
        0x13a => B_BACK,  // BTN_SELECT
        0x13b => B_START, // BTN_START
        0x13c => B_GUIDE, // BTN_MODE
        0x13d => B_L3,    // BTN_THUMBL
        0x13e => B_R3,    // BTN_THUMBR
        0x220 => B_UP,    // BTN_DPAD_UP
        0x221 => B_DOWN,
        0x222 => B_LEFT,
        0x223 => B_RIGHT,
        _ => 0,
    }
}

/// Famille d'une manette d'après son fabricant (glyphes, côté qui valide). La manette virtuelle
/// de Steam Input (Valve, 28de:11ff) se présente comme une manette Xbox 360.
pub fn family_of(vendor: u16) -> Family {
    match vendor {
        0x045e | 0x28de => Family::Xbox,
        0x054c => Family::PlayStation,
        0x057e => Family::Nintendo,
        _ => Family::Generic,
    }
}

/// Valeur d'un axe ramenée à l'échelle d'XInput (−32767…32767), quel que soit son intervalle
/// (xpad : −32768…32767 ; PlayStation : 0…255).
pub fn scale(value: i32, min: i32, max: i32) -> i16 {
    if max <= min {
        return 0;
    }
    let t = (value.clamp(min, max) - min) as f64 / (max - min) as f64;
    ((t * 2.0 - 1.0) * 32767.0).round() as i16
}

/// Requête `ioctl` de lecture d'evdev (`_IOR('E', nr, size)`).
fn ior(nr: u32, size: usize) -> u64 {
    (2u64 << 30) | ((size as u64) << 16) | (0x45u64 << 8) | nr as u64
}

fn ioctl_read(file: &File, nr: u32, buf: &mut [u8]) -> bool {
    unsafe { libc::ioctl(file.as_raw_fd(), ior(nr, buf.len()) as _, buf.as_mut_ptr()) >= 0 }
}

fn bit(bits: &[u8], n: u16) -> bool {
    bits.get(n as usize / 8).is_some_and(|b| b & (1 << (n % 8)) != 0)
}

#[derive(Default, Clone, Copy)]
struct Axis {
    min: i32,
    max: i32,
    value: i32,
}

struct Device {
    path: PathBuf,
    file: File,
    family: Family,
    buttons: u16,
    hat_x: i32,
    hat_y: i32,
    x: Axis,
    y: Axis,
}

impl Device {
    /// Ouvre `path` si c'est une manette lisible.
    fn open(path: PathBuf) -> Option<Self> {
        let file = std::fs::OpenOptions::new().read(true).custom_flags(libc::O_NONBLOCK).open(&path).ok()?;
        let mut keys = [0u8; KEY_BYTES];
        // EVIOCGBIT(EV_KEY) : touches que l'appareil possède
        if !ioctl_read(&file, 0x20 + EV_KEY as u32, &mut keys) || !bit(&keys, BTN_SOUTH) {
            return None;
        }
        // EVIOCGID : bus, fabricant, produit, version
        let mut id = [0u8; 8];
        let vendor = if ioctl_read(&file, 0x02, &mut id) { u16::from_ne_bytes([id[2], id[3]]) } else { 0 };
        let mut dev = Device { path, file, family: family_of(vendor), buttons: 0, hat_x: 0, hat_y: 0, x: Axis::default(), y: Axis::default() };
        dev.sync();
        Some(dev)
    }

    /// État complet relu (ouverture, événements perdus) : une touche déjà tenue compte.
    fn sync(&mut self) {
        let mut keys = [0u8; KEY_BYTES];
        // EVIOCGKEY : touches enfoncées maintenant
        if ioctl_read(&self.file, 0x18, &mut keys) {
            self.buttons = (0x130..=0x13e).chain(0x220..=0x223).filter(|c| bit(&keys, *c)).fold(0, |b, c| b | button_bit(c));
        }
        self.x = self.abs(ABS_X).unwrap_or_default();
        self.y = self.abs(ABS_Y).unwrap_or_default();
        self.hat_x = self.abs(ABS_HAT0X).map(|a| a.value).unwrap_or(0);
        self.hat_y = self.abs(ABS_HAT0Y).map(|a| a.value).unwrap_or(0);
    }

    /// EVIOCGABS : valeur et intervalle d'un axe.
    fn abs(&self, code: u16) -> Option<Axis> {
        let mut info = [0u8; 24];
        if !ioctl_read(&self.file, 0x40 + code as u32, &mut info) {
            return None;
        }
        let at = |i: usize| i32::from_ne_bytes([info[i], info[i + 1], info[i + 2], info[i + 3]]);
        Some(Axis { value: at(0), min: at(4), max: at(8) })
    }

    /// Lit les événements en attente. Faux : manette débranchée.
    fn pump(&mut self) -> bool {
        let size = std::mem::size_of::<libc::input_event>();
        let mut buf = vec![0u8; size * 64];
        loop {
            match self.file.read(&mut buf) {
                Ok(0) => return false,
                Ok(n) => {
                    for ev in buf[..n].chunks_exact(size) {
                        // `struct input_event` : horodatage, puis type, code, valeur (fin de structure)
                        let kind = u16::from_ne_bytes([ev[size - 8], ev[size - 7]]);
                        let code = u16::from_ne_bytes([ev[size - 6], ev[size - 5]]);
                        let value = i32::from_ne_bytes([ev[size - 4], ev[size - 3], ev[size - 2], ev[size - 1]]);
                        self.apply(kind, code, value);
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => return true,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => return false,
            }
        }
    }

    fn apply(&mut self, kind: u16, code: u16, value: i32) {
        match kind {
            EV_KEY => {
                let b = button_bit(code);
                if value != 0 { self.buttons |= b } else { self.buttons &= !b }
            }
            EV_ABS => match code {
                ABS_X => self.x.value = value,
                ABS_Y => self.y.value = value,
                ABS_HAT0X => self.hat_x = value,
                ABS_HAT0Y => self.hat_y = value,
                _ => {}
            },
            EV_SYN if code == SYN_DROPPED => self.sync(),
            _ => {}
        }
    }

    fn state(&self) -> PadState {
        let mut buttons = self.buttons;
        if self.hat_x < 0 { buttons |= B_LEFT; }
        if self.hat_x > 0 { buttons |= B_RIGHT; }
        if self.hat_y < 0 { buttons |= B_UP; }
        if self.hat_y > 0 { buttons |= B_DOWN; }
        // evdev : Y vers le bas ; XInput : Y vers le haut
        let lx = scale(self.x.value, self.x.min, self.x.max);
        let ly = scale(self.y.value, self.y.min, self.y.max).saturating_neg();
        PadState { buttons, lx, ly }
    }
}

struct Inner {
    devices: Vec<Device>,
    /// Appareils déjà vus qui ne sont pas des manettes (ou illisibles) : pas rouverts.
    skipped: Vec<PathBuf>,
    scanned: Option<Instant>,
}

impl Inner {
    fn scan(&mut self) {
        self.scanned = Some(Instant::now());
        let Ok(dir) = std::fs::read_dir("/dev/input") else { return };
        for entry in dir.flatten() {
            let path = entry.path();
            if !path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("event")) {
                continue;
            }
            if self.devices.iter().any(|d| d.path == path) || self.skipped.contains(&path) {
                continue;
            }
            match Device::open(path.clone()) {
                Some(d) => self.devices.push(d),
                None => self.skipped.push(path),
            }
        }
    }
}

/// Toutes les manettes branchées (et celles branchées pendant la partie).
pub struct Pads {
    inner: Mutex<Inner>,
}

impl Pads {
    pub fn load() -> Self {
        let mut inner = Inner { devices: Vec::new(), skipped: Vec::new(), scanned: None };
        inner.scan();
        if inner.devices.is_empty() {
            eprintln!("iBox : aucune manette lisible dans /dev/input (menu en jeu au clavier seulement)");
        }
        Self { inner: Mutex::new(inner) }
    }

    /// Boutons de toutes les manettes réunis, stick gauche le plus incliné, et famille d'une
    /// manette en train d'être touchée.
    pub fn read(&self) -> (PadState, Option<Family>) {
        let Ok(mut inner) = self.inner.lock() else { return (PadState::default(), None) };
        if inner.scanned.is_none_or(|t| t.elapsed() >= RESCAN) {
            inner.scan();
        }
        // manette débranchée : retirée (elle sera retrouvée si elle revient)
        inner.devices.retain_mut(|d| d.pump());
        let all: Vec<(Family, PadState)> = inner.devices.iter().map(|d| (d.family, d.state())).collect();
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

// ——— Processus du jeu (/proc) ———

/// `/proc/<pid>/stat` : (PID parent, nom, date de démarrage en tics depuis l'allumage).
/// Le nom est entre parenthèses et peut en contenir : on coupe à la dernière.
pub fn parse_stat(stat: &str) -> Option<(u32, String, u64)> {
    let open = stat.find('(')?;
    let close = stat.rfind(')')?;
    let name = stat.get(open + 1..close)?.to_string();
    // après le nom : état (3), PID parent (4)… date de démarrage (22)
    let rest: Vec<&str> = stat.get(close + 1..)?.split_whitespace().collect();
    let ppid = rest.get(1)?.parse().ok()?;
    let start = rest.get(19)?.parse().ok()?;
    Some((ppid, name, start))
}

fn stat(pid: u32) -> Option<(u32, String, u64)> {
    parse_stat(&std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?)
}

fn processes() -> Vec<(u32, u32, String)> {
    let Ok(dir) = std::fs::read_dir("/proc") else { return Vec::new() };
    dir.flatten()
        .filter_map(|e| e.file_name().to_str()?.parse::<u32>().ok())
        .filter_map(|pid| stat(pid).map(|(ppid, name, _)| (pid, ppid, name)))
        .collect()
}

/// Processus gelé : PID et date de démarrage (contre une PID réutilisée).
pub struct Frozen {
    pid: u32,
    start: u64,
}

impl Frozen {
    /// Signal envoyé seulement si c'est toujours le même processus.
    fn signal(&self, sig: i32) {
        if stat(self.pid).is_some_and(|(_, _, start)| start == self.start) {
            unsafe { libc::kill(self.pid as i32, sig) };
        }
    }
}

fn leftovers(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("ingame-frozen.json"))
}

pub fn freeze_tree(app: &AppHandle, root: u32) -> Vec<Frozen> {
    let mut out = Vec::new();
    for pid in game_tree(&processes(), root) {
        let Some((_, _, start)) = stat(pid) else { continue };
        if unsafe { libc::kill(pid as i32, libc::SIGSTOP) } == 0 {
            out.push(Frozen { pid, start });
        }
    }
    // trace pour le démarrage suivant, si iBox se fermait avant la reprise
    if let Some(path) = leftovers(app) {
        let list: Vec<_> = out.iter().map(|f| serde_json::json!([f.pid, f.start])).collect();
        let _ = std::fs::write(path, serde_json::to_vec(&list).unwrap_or_default());
    }
    out
}

pub fn resume_all(app: &AppHandle, frozen: &[Frozen]) {
    for f in frozen {
        f.signal(libc::SIGCONT);
    }
    if let Some(path) = leftovers(app) {
        let _ = std::fs::remove_file(path);
    }
}

/// Le jeu gelé repart un instant (sauvegarde d'état).
pub fn thaw(frozen: &[Frozen]) {
    for f in frozen {
        f.signal(libc::SIGCONT);
    }
}

/// Gel de nouveau après `thaw`.
pub fn refreeze(frozen: &[Frozen]) {
    for f in frozen {
        f.signal(libc::SIGSTOP);
    }
}

pub fn recover(app: &AppHandle) {
    let Some(path) = leftovers(app) else { return };
    let Ok(bytes) = std::fs::read(&path) else { return };
    let list: Vec<(u32, u64)> = serde_json::from_slice(&bytes).unwrap_or_default();
    for (pid, start) in list {
        if stat(pid).is_some_and(|(_, _, s)| s == start) {
            unsafe { libc::kill(pid as i32, libc::SIGCONT) };
            crate::crash::record("menu en jeu : jeu resté en pause après la fermeture d'iBox, repris");
        }
    }
    let _ = std::fs::remove_file(path);
}

/// Le jeu tourne encore : sa PID racine tient lieu de fenêtre (`close_window`, `terminate_tree`).
/// Qu'iBox ne soit pas au premier plan est vérifié par `mod.rs` (fenêtre `main`).
pub fn game_foreground(root: u32) -> Option<isize> {
    stat(root).map(|_| root as isize)
}

/// Le compositeur rend le premier plan au jeu quand l'overlay se cache (rien à forcer).
pub fn focus(_: isize) {}

/// Pas de plein écran exclusif sous Linux : le compositeur montre l'overlay au-dessus.
pub fn leave_exclusive(_: isize) {}

/// « Quitter le jeu » : `SIGTERM` à tout l'arbre, des feuilles vers la racine.
pub fn close_window(root: isize) {
    if root > 0 {
        signal_tree(root as u32, libc::SIGTERM);
    }
}

pub fn terminate_tree(root: u32) {
    signal_tree(root, libc::SIGKILL);
}

fn signal_tree(root: u32, sig: i32) {
    for pid in game_tree(&processes(), root).into_iter().rev() {
        unsafe { libc::kill(pid as i32, sig) };
    }
}

// ——— Overlay sous gamescope (Mode Jeu) ———

/// Titre de la fenêtre `overlay` sous Linux, pour la retrouver avec `xprop -name`.
pub const OVERLAY_TITLE: &str = "iBox menu en jeu";

/// Mode Jeu : gamescope n'affiche qu'une fenêtre, celle de l'application au premier plan. Une
/// fenêtre marquée `GAMESCOPE_EXTERNAL_OVERLAY` (comme l'indicateur de performances de Steam,
/// mangoapp) est en revanche dessinée par-dessus, transparence comprise, sans prendre le focus.
/// Le menu se pilote alors à la manette (evdev), jamais au clavier ni au toucher. Sans `xprop`,
/// l'overlay reste une fenêtre ordinaire : gamescope la montre à la place du jeu gelé (fond
/// noir), puis remontre le jeu à la fermeture.
pub fn mark_gamescope_overlay() {
    if !crate::platform::game_mode() {
        return;
    }
    std::thread::spawn(|| {
        // la fenêtre vient d'être montrée : laisser à GTK le temps de la créer côté X
        for wait in [0u64, 150, 400] {
            std::thread::sleep(Duration::from_millis(wait));
            let done = std::process::Command::new("xprop")
                .args(["-name", OVERLAY_TITLE, "-f", "GAMESCOPE_EXTERNAL_OVERLAY", "32c", "-set", "GAMESCOPE_EXTERNAL_OVERLAY", "1"])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
            match done {
                Ok(s) if s.success() => return,
                Ok(_) => continue,
                Err(_) => {
                    crate::crash::record("menu en jeu : xprop absent, overlay non marqué pour gamescope");
                    return;
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stat_avec_parentheses_dans_le_nom() {
        let line = "4242 (retro (arch)) S 4200 4242 4200 0 -1 4194560 1 0 0 0 5 2 0 0 20 0 3 0 987654 1000 200 18446744073709551615";
        assert_eq!(parse_stat(line), Some((4200, "retro (arch)".to_string(), 987654)));
        assert_eq!(parse_stat("bad"), None);
    }

    #[test]
    fn axes_a_l_echelle_d_xinput() {
        assert_eq!(scale(0, -32768, 32767), 0);
        assert_eq!(scale(32767, -32768, 32767), 32767);
        assert_eq!(scale(-32768, -32768, 32767), -32767);
        assert_eq!(scale(255, 0, 255), 32767);
        assert_eq!(scale(0, 0, 255), -32767);
        assert_eq!(scale(5, 0, 0), 0);
    }

    #[test]
    fn boutons_par_position() {
        assert_eq!(button_bit(0x130), B_A);
        assert_eq!(button_bit(0x133), B_Y);
        assert_eq!(button_bit(0x134), B_X);
        assert_eq!(button_bit(0x13c), B_GUIDE);
        assert_eq!(button_bit(0x13d) | button_bit(0x13e), B_L3 | B_R3);
        assert_eq!(button_bit(0x2ff), 0);
        assert_eq!(family_of(0x054c), Family::PlayStation);
        assert_eq!(family_of(0x28de), Family::Xbox);
        assert_eq!(family_of(0x2dc8), Family::Generic);
    }
}
