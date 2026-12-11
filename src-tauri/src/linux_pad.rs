//! Manettes lues en natif sous Linux (evdev, `/dev/input/event*`), traduites dans les masques de
//! boutons XInput de `music::overlay::pad` : le combo Vue + Y de Music in the Box et la conduite
//! du lecteur marchent pendant la partie, quand la fenêtre d'iBox n'a pas le focus (la Gamepad API
//! de WebKitGTK ne voit alors plus rien), comme XInput sous Windows.
//!
//! Lecture seule et partagée (jamais `EVIOCGRAB`) : le jeu garde sa manette. Seuls les
//! périphériques qui ont un bouton A (`BTN_SOUTH`) et Select ou Start sont ouverts ; les
//! manettes sont lisibles par l'utilisateur de la session (règle `uaccess` de systemd), les
//! claviers non. Steam Deck : en Mode Jeu, Steam lit les commandes intégrées et les rend par une
//! manette virtuelle Xbox 360, lue ici comme les autres.
//!
//! Boutons du haut et de gauche : deux conventions. Le pilote `xpad` (manettes Xbox et
//! compatibles), les manettes virtuelles de Steam Input et le Deck (`hid-steam`) envoient le
//! bouton marqué X sous `BTN_X` (0x133) et Y sous `BTN_Y` (0x134), alors que la documentation du
//! noyau fait de 0x133 le bouton du haut (`BTN_NORTH`) ; les pilotes récents (`hid-playstation`,
//! `hid-nintendo`) la suivent. Comme SDL, on choisit d'après le pilote et le fabricant
//! (`xbox_layout`) : Vue + Y est toujours le bouton du haut.
#![cfg(target_os = "linux")]

use crate::music::overlay::pad;
use std::collections::HashMap;
use std::os::fd::{AsRawFd, OwnedFd};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const EV_KEY: u16 = 0x01;
const EV_ABS: u16 = 0x03;
const BTN_SOUTH: u16 = 0x130;
const BTN_SELECT: u16 = 0x13a;
const BTN_START: u16 = 0x13b;
const ABS_HAT0X: u16 = 0x10;
const ABS_HAT0Y: u16 = 0x11;
/// Plus grand code de touche (`KEY_MAX`).
const KEY_MAX: usize = 0x2ff;
/// Recherche des manettes branchées depuis le dernier passage.
const RESCAN: Duration = Duration::from_secs(2);

/// Masque XInput d'un bouton evdev ; `xbox` : convention de `xpad` (voir en tête).
pub fn button(code: u16, xbox: bool) -> u16 {
    match code {
        0x130 => pad::A,
        0x131 => pad::B,
        0x133 => if xbox { pad::X } else { pad::Y },
        0x134 => if xbox { pad::Y } else { pad::X },
        0x136 => pad::LB,
        0x137 => pad::RB,
        0x13a => pad::BACK,
        0x13b => pad::START,
        0x220 => pad::UP,
        0x221 => pad::DOWN,
        0x222 => pad::LEFT,
        0x223 => pad::RIGHT,
        _ => 0,
    }
}

/// Croix lue comme un chapeau (`ABS_HAT0X` / `ABS_HAT0Y`, -1, 0 ou 1).
fn hat(x: i32, y: i32) -> u16 {
    let mut b = 0;
    if x < 0 { b |= pad::LEFT }
    if x > 0 { b |= pad::RIGHT }
    if y < 0 { b |= pad::UP }
    if y > 0 { b |= pad::DOWN }
    b
}

struct Device {
    fd: OwnedFd,
    xbox: bool,
    keys: u16,
    hat_x: i32,
    hat_y: i32,
}

impl Device {
    fn buttons(&self) -> u16 {
        self.keys | hat(self.hat_x, self.hat_y)
    }

    /// Lit les événements en attente ; `false` : manette débranchée.
    fn drain(&mut self) -> bool {
        let size = std::mem::size_of::<libc::input_event>();
        let mut buf: [libc::input_event; 32] = unsafe { std::mem::zeroed() };
        loop {
            let n = unsafe { libc::read(self.fd.as_raw_fd(), buf.as_mut_ptr().cast(), size * buf.len()) };
            if n < 0 {
                return std::io::Error::last_os_error().raw_os_error() == Some(libc::EAGAIN);
            }
            if n == 0 {
                return false;
            }
            for ev in &buf[..n as usize / size] {
                match (ev.type_, ev.code) {
                    (EV_KEY, code) => {
                        let b = button(code, self.xbox);
                        if ev.value != 0 { self.keys |= b } else { self.keys &= !b }
                    }
                    (EV_ABS, ABS_HAT0X) => self.hat_x = ev.value,
                    (EV_ABS, ABS_HAT0Y) => self.hat_y = ev.value,
                    _ => {}
                }
            }
        }
    }
}

struct Pads {
    devices: HashMap<PathBuf, Device>,
    /// Périphériques déjà examinés qui ne sont pas des manettes (pas rouverts à chaque passage).
    others: Vec<PathBuf>,
    scanned: Option<Instant>,
}

static PADS: Mutex<Option<Pads>> = Mutex::new(None);

/// `EVIOCGBIT(ev, len)` : bits des codes d'un type d'événement.
fn eviocgbit(ev: u16, len: usize) -> libc::c_ulong {
    ((2 as libc::c_ulong) << 30) | ((len as libc::c_ulong) << 16) | ((b'E' as libc::c_ulong) << 8) | (0x20 + ev as libc::c_ulong)
}

/// `EVIOCGID` : bus, fabricant, produit, version.
const EVIOCGID: libc::c_ulong = (2 << 30) | (8 << 16) | ((b'E' as libc::c_ulong) << 8) | 0x02;

/// Convention `xpad` : pilote `xpad`, ou manette Microsoft ou Valve (manettes virtuelles de Steam
/// Input, Steam Deck).
fn xbox_layout(driver: Option<&str>, vendor: u16) -> bool {
    driver == Some("xpad") || matches!(vendor, 0x045e | 0x28de)
}

/// Ouvre ce périphérique s'il s'agit d'une manette.
fn open_pad(path: &std::path::Path) -> Option<Device> {
    use std::os::unix::fs::OpenOptionsExt;
    let file = std::fs::OpenOptions::new().read(true).custom_flags(libc::O_NONBLOCK | libc::O_CLOEXEC).open(path).ok()?;
    let mut bits = [0u8; KEY_MAX / 8 + 1];
    if unsafe { libc::ioctl(file.as_raw_fd(), eviocgbit(EV_KEY, bits.len()) as _, bits.as_mut_ptr()) } < 0 {
        return None;
    }
    let has = |code: u16| bits[code as usize / 8] & (1 << (code % 8)) != 0;
    if !(has(BTN_SOUTH) && (has(BTN_SELECT) || has(BTN_START))) {
        return None;
    }
    let mut id = [0u16; 4];
    let vendor = if unsafe { libc::ioctl(file.as_raw_fd(), EVIOCGID as _, id.as_mut_ptr()) } < 0 { 0 } else { id[1] };
    let name = path.file_name()?.to_str()?;
    let driver = std::fs::read_link(format!("/sys/class/input/{name}/device/device/driver")).ok();
    let driver = driver.as_ref().and_then(|d| d.file_name()).and_then(|d| d.to_str());
    Some(Device { fd: file.into(), xbox: xbox_layout(driver, vendor), keys: 0, hat_x: 0, hat_y: 0 })
}

/// Boutons de chaque manette branchée (masques XInput) ; `None` : aucune manette.
pub fn slots() -> Option<Vec<u16>> {
    let mut guard = PADS.lock().ok()?;
    let pads = guard.get_or_insert_with(|| Pads { devices: HashMap::new(), others: Vec::new(), scanned: None });
    if pads.scanned.is_none_or(|t| t.elapsed() >= RESCAN) {
        pads.scanned = Some(Instant::now());
        if let Ok(dir) = std::fs::read_dir("/dev/input") {
            let present: Vec<PathBuf> = dir.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("event"))).collect();
            // périphériques retirés : un numéro libéré peut revenir pour autre chose
            pads.others.retain(|p| present.contains(p));
            for path in present {
                if pads.devices.contains_key(&path) || pads.others.contains(&path) {
                    continue;
                }
                match open_pad(&path) {
                    Some(dev) => {
                        pads.devices.insert(path, dev);
                    }
                    None => pads.others.push(path),
                }
            }
        }
    }
    pads.devices.retain(|_, d| d.drain());
    if pads.devices.is_empty() {
        return None;
    }
    Some(pads.devices.values().map(Device::buttons).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn boutons_evdev_en_masques_xinput() {
        assert_eq!(button(0x130, true), pad::A);
        // Xbox (xpad, Steam Input) : 0x134 est Y ; PlayStation (hid-playstation) : 0x133, en haut
        assert_eq!(button(0x13a, true) | button(0x134, true), pad::COMBO, "Vue + Y");
        assert_eq!(button(0x13a, false) | button(0x133, false), pad::COMBO, "Share + triangle");
        assert_eq!(button(0x133, true), pad::X);
        assert_eq!(button(0x110, true), 0, "clic gauche d'une souris : rien");
        assert!(xbox_layout(Some("xpad"), 0x2dc8));
        assert!(xbox_layout(None, 0x28de), "manette virtuelle de Steam Input");
        assert!(!xbox_layout(Some("playstation"), 0x054c));
        assert_eq!(hat(-1, 1), pad::LEFT | pad::DOWN);
        assert_eq!(hat(0, 0), 0);
    }

    #[test]
    fn requete_eviocgbit() {
        // EVIOCGBIT(EV_KEY, 96) de linux/input.h
        assert_eq!(eviocgbit(EV_KEY, 96), 0x8060_4521);
        assert_eq!(EVIOCGID, 0x8008_4502);
    }
}
