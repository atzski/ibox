//! Manettes autres que XInput pour le menu en jeu : PlayStation (DualShock 4, DualSense),
//! Nintendo (manette Pro Switch, Joy-Con) et manettes HID génériques (8BitDo en mode D-input,
//! manettes « USB Gamepad »…).
//!
//! Lues par Raw Input (fenêtre message seule, `RIDEV_INPUTSINK` : reçues même quand le jeu a le
//! premier plan), en lecture partagée : l'émulateur continue de les lire normalement. Les
//! manettes XInput (Xbox et compatibles, manettes virtuelles de Steam Input ou DS4Windows) sont
//! écartées ici : `XInputGetStateEx` les lit déjà, bouton Guide compris.
//!
//! Sony et Nintendo sont décodés octet par octet : un émulateur qui passe par SDL bascule ces
//! manettes en rapports complets (0x11, 0x31, 0x30) que leur descripteur HID ne décrit pas.
//! Les autres passent par l'analyse HID de Windows (`HidP_*`) : boutons, croix (hat), stick X/Y.
//! Leur disposition est inconnue : les quatre premiers boutons valident, le bouton 13 (Home des
//! manettes 8BitDo et de la plupart des manettes façon PlayStation) ouvre le menu.

use super::{Family, PadState, B_A, B_B, B_BACK, B_DOWN, B_GUIDE, B_LB, B_LEFT, B_RB, B_RIGHT, B_START, B_UP, B_X, B_Y};

pub const SONY: u16 = 0x054C;
pub const NINTENDO: u16 = 0x057E;
const DUALSENSE: [u16; 2] = [0x0CE6, 0x0DF2];

/// Croix numérique HID (0 haut, sens horaire, 8 positions ; hors plage : relâchée).
pub fn hat(v: u8) -> u16 {
    match v {
        0 => B_UP,
        1 => B_UP | B_RIGHT,
        2 => B_RIGHT,
        3 => B_DOWN | B_RIGHT,
        4 => B_DOWN,
        5 => B_DOWN | B_LEFT,
        6 => B_LEFT,
        7 => B_UP | B_LEFT,
        _ => 0,
    }
}

/// Axe 8 bits (128 au centre) vers l'échelle XInput ; `invert` : HID compte Y vers le bas.
fn axis8(v: u8, invert: bool) -> i16 {
    let x = (v as i32 - 128) * 256;
    (if invert { -x - 1 } else { x }).clamp(-32768, 32767) as i16
}

/// Rapport d'une DualShock 4 ou d'une DualSense. None : rapport sans boutons (sortie, réglages).
pub fn parse_sony(product: u16, r: &[u8]) -> Option<PadState> {
    let ds5 = DUALSENSE.contains(&product);
    // (début des sticks, octet croix + faces) ; les deux octets suivants : épaules, puis PS
    let (base, faces) = match r.first()? {
        // USB (les deux), et Bluetooth en rapport simple (même disposition que la DS4)
        0x01 if ds5 && r.len() >= 11 && r.len() >= 60 => (1, 8),
        0x01 => (1, 5),
        // Bluetooth, rapports complets (manette ouverte par SDL ou Steam)
        0x11 => (3, 7),
        0x31 if ds5 => (2, 9),
        _ => return None,
    };
    if r.len() <= faces + 2 {
        return None;
    }
    let f = r[faces];
    let mut b = hat(f & 0x0F);
    if f & 0x10 != 0 { b |= B_X; } // carré
    if f & 0x20 != 0 { b |= B_A; } // croix
    if f & 0x40 != 0 { b |= B_B; } // rond
    if f & 0x80 != 0 { b |= B_Y; } // triangle
    let s = r[faces + 1];
    if s & 0x01 != 0 { b |= B_LB; }
    if s & 0x02 != 0 { b |= B_RB; }
    if s & 0x10 != 0 { b |= B_BACK; }
    if s & 0x20 != 0 { b |= B_START; }
    if r[faces + 2] & 0x01 != 0 { b |= B_GUIDE; }
    Some(PadState { buttons: b, lx: axis8(r[base], false), ly: axis8(r[base + 1], true) })
}

/// Rapport d'une manette Nintendo (Pro, Joy-Con). A est à droite (B_B), B en bas (B_A), comme
/// sur la manette : c'est l'interface qui sait que A valide chez Nintendo.
pub fn parse_nintendo(r: &[u8]) -> Option<PadState> {
    match r.first()? {
        // rapport complet (SDL, Steam, Joy-Con) : boutons sur trois octets, sticks sur 12 bits
        0x30 | 0x21 | 0x31 if r.len() >= 12 => {
            let (right, shared, left) = (r[3], r[4], r[5]);
            let mut b = 0;
            if right & 0x01 != 0 { b |= B_X; } // Y
            if right & 0x02 != 0 { b |= B_Y; } // X
            if right & 0x04 != 0 { b |= B_A; } // B
            if right & 0x08 != 0 { b |= B_B; } // A
            if right & 0x40 != 0 { b |= B_RB; }
            if shared & 0x01 != 0 { b |= B_BACK; }
            if shared & 0x02 != 0 { b |= B_START; }
            if shared & 0x10 != 0 { b |= B_GUIDE; }
            if left & 0x01 != 0 { b |= B_DOWN; }
            if left & 0x02 != 0 { b |= B_UP; }
            if left & 0x04 != 0 { b |= B_RIGHT; }
            if left & 0x08 != 0 { b |= B_LEFT; }
            if left & 0x40 != 0 { b |= B_LB; }
            let lx = r[6] as i32 | ((r[7] as i32 & 0x0F) << 8);
            let ly = (r[7] as i32 >> 4) | ((r[8] as i32) << 4);
            // stick à zéro (Joy-Con droit seul) : centré
            let scale = |v: i32| if v == 0 { 0 } else { ((v - 2048) * 16).clamp(-32768, 32767) as i16 };
            Some(PadState { buttons: b, lx: scale(lx), ly: scale(ly) })
        }
        // rapport simple, Bluetooth sans pilote
        0x3F if r.len() >= 8 => {
            let mut b = hat(r[3]);
            if r[1] & 0x01 != 0 { b |= B_A; } // B
            if r[1] & 0x02 != 0 { b |= B_B; } // A
            if r[1] & 0x04 != 0 { b |= B_X; } // Y
            if r[1] & 0x08 != 0 { b |= B_Y; } // X
            if r[1] & 0x10 != 0 { b |= B_LB; }
            if r[1] & 0x20 != 0 { b |= B_RB; }
            if r[2] & 0x01 != 0 { b |= B_BACK; }
            if r[2] & 0x02 != 0 { b |= B_START; }
            if r[2] & 0x10 != 0 { b |= B_GUIDE; }
            let v = |i: usize| u16::from_le_bytes([r[i], r[i + 1]]) as i32 - 32768;
            Some(PadState { buttons: b, lx: v(4).clamp(-32768, 32767) as i16, ly: (-v(6) - 1).clamp(-32768, 32767) as i16 })
        }
        _ => None,
    }
}

/// Boutons enfoncés d'une manette générique (numéros HID, à partir de 1).
pub fn generic_buttons(usages: &[u16]) -> u16 {
    usages.iter().fold(0, |b, u| match u {
        1..=4 => b | B_A,
        13 => b | B_GUIDE,
        _ => b,
    })
}

/// Famille d'une manette d'après son fabricant ; None : à ignorer (XInput, Valve).
pub fn family(vendor: u16, device_name: &str) -> Option<Family> {
    // XInput (« IG_ » dans le chemin du périphérique) : déjà lue par XInputGetStateEx
    if device_name.to_ascii_uppercase().contains("IG_") {
        return None;
    }
    match vendor {
        0x045E | 0x28DE => None,
        SONY => Some(Family::PlayStation),
        NINTENDO => Some(Family::Nintendo),
        _ => Some(Family::Generic),
    }
}

#[cfg(windows)]
pub use sys::{read, start};

#[cfg(windows)]
mod sys {
    use super::super::{Family, PadState};
    use std::collections::HashMap;
    use std::sync::{Mutex, Once};
    use windows_sys::Win32::Devices::HumanInterfaceDevice::{
        HidP_GetSpecificValueCaps, HidP_GetUsageValue, HidP_GetUsages, HidP_Input, HIDP_STATUS_SUCCESS, HIDP_VALUE_CAPS,
    };
    use windows_sys::Win32::Foundation::{HANDLE, HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::Input::{
        GetRawInputData, GetRawInputDeviceInfoW, RegisterRawInputDevices, HRAWINPUT, RAWINPUT, RAWINPUTDEVICE, RAWINPUTHEADER,
        RIDEV_DEVNOTIFY, RIDEV_INPUTSINK, RIDI_DEVICEINFO, RIDI_DEVICENAME, RIDI_PREPARSEDDATA, RID_DEVICE_INFO, RID_INPUT, RIM_TYPEHID,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW, GIDC_REMOVAL, HWND_MESSAGE, MSG, WM_INPUT,
        WM_INPUT_DEVICE_CHANGE, WNDCLASSW,
    };

    /// Manette vue par Raw Input : sa famille, sa façon d'être lue, son dernier état.
    struct Dev {
        family: Option<Family>,
        kind: Kind,
        state: PadState,
    }

    enum Kind {
        Ignored,
        Sony(u16),
        Nintendo,
        Generic(Generic),
    }

    /// Manette générique : données d'analyse HID de Windows et plages de ses axes.
    struct Generic {
        preparsed: Vec<u64>,
        x: Option<(i32, i32)>,
        y: Option<(i32, i32)>,
        hat: Option<(i32, i32)>,
    }

    static DEVICES: Mutex<Option<HashMap<isize, Dev>>> = Mutex::new(None);
    static START: Once = Once::new();

    /// Lance (une fois) le fil qui reçoit les manettes HID.
    pub fn start() {
        START.call_once(|| {
            std::thread::spawn(run);
        });
    }

    /// Dernier état de chaque manette HID reconnue.
    pub fn read() -> Vec<(Family, PadState)> {
        DEVICES
            .lock()
            .map(|d| d.as_ref().map(|d| d.values().filter_map(|v| v.family.map(|f| (f, v.state))).collect()).unwrap_or_default())
            .unwrap_or_default()
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn run() {
        unsafe {
            let class = wide("iBoxIngamePads");
            let instance = GetModuleHandleW(std::ptr::null());
            let wc = WNDCLASSW { lpfnWndProc: Some(proc_), hInstance: instance, lpszClassName: class.as_ptr(), ..std::mem::zeroed() };
            RegisterClassW(&wc);
            let hwnd = CreateWindowExW(0, class.as_ptr(), std::ptr::null(), 0, 0, 0, 0, 0, HWND_MESSAGE, std::ptr::null_mut(), instance, std::ptr::null());
            if hwnd.is_null() {
                eprintln!("iBox : manettes HID non lues (fenêtre Raw Input impossible)");
                return;
            }
            // page « Generic Desktop » : manches (4) et manettes (5)
            let devices = [4u16, 5].map(|usage| RAWINPUTDEVICE { usUsagePage: 1, usUsage: usage, dwFlags: RIDEV_INPUTSINK | RIDEV_DEVNOTIFY, hwndTarget: hwnd });
            if RegisterRawInputDevices(devices.as_ptr(), devices.len() as u32, std::mem::size_of::<RAWINPUTDEVICE>() as u32) == 0 {
                eprintln!("iBox : manettes HID non lues (Raw Input refusé)");
                return;
            }
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                DispatchMessageW(&msg);
            }
        }
    }

    unsafe extern "system" fn proc_(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match msg {
            WM_INPUT => {
                let _ = std::panic::catch_unwind(|| unsafe { input(lparam as HRAWINPUT) });
            }
            WM_INPUT_DEVICE_CHANGE if wparam as u32 == GIDC_REMOVAL => {
                if let Ok(mut d) = DEVICES.lock() {
                    if let Some(d) = d.as_mut() {
                        d.remove(&(lparam as isize));
                    }
                }
            }
            _ => {}
        }
        unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
    }

    unsafe fn input(h: HRAWINPUT) {
        let header = std::mem::size_of::<RAWINPUTHEADER>() as u32;
        let mut size = 0u32;
        unsafe { GetRawInputData(h, RID_INPUT, std::ptr::null_mut(), &mut size, header) };
        if size == 0 || size > 1 << 16 {
            return;
        }
        let mut buf = vec![0u64; size as usize / 8 + 1];
        if unsafe { GetRawInputData(h, RID_INPUT, buf.as_mut_ptr().cast(), &mut size, header) } == u32::MAX {
            return;
        }
        let raw = buf.as_ptr() as *const RAWINPUT;
        let head = unsafe { (*raw).header };
        if head.dwType != RIM_TYPEHID {
            return;
        }
        let (each, count) = unsafe { ((*raw).data.hid.dwSizeHid as usize, (*raw).data.hid.dwCount as usize) };
        let data = unsafe { std::ptr::addr_of!((*raw).data.hid.bRawData) as *const u8 };
        let end = buf.len() * 8 - (data as usize - buf.as_ptr() as usize);
        if each == 0 || each * count > end {
            return;
        }
        let id = head.hDevice as isize;
        let Ok(mut all) = DEVICES.lock() else { return };
        let all = all.get_or_insert_with(HashMap::new);
        let dev = all.entry(id).or_insert_with(|| unsafe { describe(head.hDevice) });
        for i in 0..count {
            let report = unsafe { std::slice::from_raw_parts(data.add(i * each), each) };
            let state = match &dev.kind {
                Kind::Ignored => None,
                Kind::Sony(product) => super::parse_sony(*product, report),
                Kind::Nintendo => super::parse_nintendo(report),
                Kind::Generic(g) => unsafe { generic(g, report) },
            };
            if let Some(s) = state {
                dev.state = s;
            }
        }
    }

    fn info(h: HANDLE, command: u32) -> Vec<u64> {
        let mut size = 0u32;
        unsafe { GetRawInputDeviceInfoW(h, command, std::ptr::null_mut(), &mut size) };
        if size == 0 || size > 1 << 20 {
            return Vec::new();
        }
        // RIDI_DEVICENAME compte en caractères, les autres en octets : de quoi loger les deux
        let mut buf = vec![0u64; size as usize / 4 + 2];
        if command == RIDI_DEVICEINFO {
            unsafe { (*(buf.as_mut_ptr() as *mut RID_DEVICE_INFO)).cbSize = std::mem::size_of::<RID_DEVICE_INFO>() as u32 };
        }
        if unsafe { GetRawInputDeviceInfoW(h, command, buf.as_mut_ptr().cast(), &mut size) } == u32::MAX {
            return Vec::new();
        }
        buf
    }

    unsafe fn describe(h: HANDLE) -> Dev {
        let ignored = Dev { family: None, kind: Kind::Ignored, state: PadState::default() };
        let name_buf = info(h, RIDI_DEVICENAME);
        let name: String = {
            let words = unsafe { std::slice::from_raw_parts(name_buf.as_ptr() as *const u16, name_buf.len() * 4) };
            String::from_utf16_lossy(&words[..words.iter().position(|&c| c == 0).unwrap_or(words.len())])
        };
        let info_buf = info(h, RIDI_DEVICEINFO);
        if info_buf.is_empty() {
            return ignored;
        }
        let di = unsafe { &*(info_buf.as_ptr() as *const RID_DEVICE_INFO) };
        if di.dwType != RIM_TYPEHID {
            return ignored;
        }
        let hid = unsafe { di.Anonymous.hid };
        let (vendor, product) = (hid.dwVendorId as u16, hid.dwProductId as u16);
        let Some(family) = super::family(vendor, &name) else { return ignored };
        let kind = match vendor {
            super::SONY => Kind::Sony(product),
            super::NINTENDO => Kind::Nintendo,
            _ => {
                let preparsed = info(h, RIDI_PREPARSEDDATA);
                if preparsed.is_empty() {
                    return ignored;
                }
                let p = preparsed.as_ptr() as isize;
                let range = |usage: u16| -> Option<(i32, i32)> {
                    let mut caps: HIDP_VALUE_CAPS = unsafe { std::mem::zeroed() };
                    let mut n = 1u16;
                    let ok = unsafe { HidP_GetSpecificValueCaps(HidP_Input, 1, 0, usage, &mut caps, &mut n, p) } == HIDP_STATUS_SUCCESS;
                    (ok && n > 0 && caps.LogicalMax > caps.LogicalMin).then_some((caps.LogicalMin, caps.LogicalMax))
                };
                Kind::Generic(Generic { x: range(0x30), y: range(0x31), hat: range(0x39), preparsed })
            }
        };
        eprintln!("iBox : manette HID {vendor:04x}:{product:04x} lue pour le menu en jeu");
        Dev { family: Some(family), kind, state: PadState::default() }
    }

    unsafe fn generic(g: &Generic, report: &[u8]) -> Option<PadState> {
        let p = g.preparsed.as_ptr() as isize;
        let mut copy = report.to_vec();
        let mut usages = [0u16; 64];
        let mut n = usages.len() as u32;
        let status = unsafe { HidP_GetUsages(HidP_Input, 9, 0, usages.as_mut_ptr(), &mut n, p, copy.as_mut_ptr(), copy.len() as u32) };
        if status != HIDP_STATUS_SUCCESS {
            return None;
        }
        let mut buttons = super::generic_buttons(&usages[..n as usize]);
        let value = |usage: u16| -> Option<i32> {
            let mut v = 0u32;
            let ok = unsafe { HidP_GetUsageValue(HidP_Input, 1, 0, usage, &mut v, p, copy.as_ptr(), copy.len() as u32) } == HIDP_STATUS_SUCCESS;
            ok.then_some(v as i32)
        };
        if let (Some((min, max)), Some(v)) = (g.hat, value(0x39)) {
            if (min..=max).contains(&v) {
                buttons |= super::hat((v - min) as u8);
            }
        }
        let norm = |range: Option<(i32, i32)>, v: Option<i32>, invert: bool| -> i16 {
            let (Some((min, max)), Some(v)) = (range, v) else { return 0 };
            let x = ((v.clamp(min, max) - min) as i64 * 65535 / (max - min) as i64 - 32768) as i32;
            (if invert { -x - 1 } else { x }).clamp(-32768, 32767) as i16
        };
        Some(PadState { buttons, lx: norm(g.x, value(0x30), false), ly: norm(g.y, value(0x31), true) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dualshock4_usb_et_bluetooth() {
        // USB : sticks au centre, croix en bas, ✕ enfoncé, puis PS
        let mut r = vec![0u8; 64];
        r[0] = 0x01;
        r[1..5].copy_from_slice(&[128, 128, 128, 128]);
        r[5] = 0x04 | 0x20;
        let s = parse_sony(0x09CC, &r).unwrap();
        assert_eq!(s.buttons, B_DOWN | B_A);
        assert_eq!((s.lx, s.ly), (0, -1));
        r[5] = 0x08;
        r[7] = 0x01;
        assert_eq!(parse_sony(0x09CC, &r).unwrap().buttons, B_GUIDE);
        // Bluetooth complet (0x11) : deux octets de plus devant
        let mut bt = vec![0u8; 78];
        bt[0] = 0x11;
        bt[3..7].copy_from_slice(&[128, 0, 128, 128]);
        bt[7] = 0x08 | 0x40;
        bt[8] = 0x20;
        let s = parse_sony(0x05C4, &bt).unwrap();
        assert_eq!(s.buttons, B_B | B_START);
        assert!(s.ly > 30000, "stick poussé vers le haut");
    }

    #[test]
    fn dualsense_usb_bluetooth_et_rapport_simple() {
        let mut usb = vec![0u8; 64];
        usb[0] = 0x01;
        usb[1..5].copy_from_slice(&[128, 128, 128, 128]);
        usb[8] = 0x08 | 0x80;
        usb[10] = 0x01;
        assert_eq!(parse_sony(0x0CE6, &usb).unwrap().buttons, B_Y | B_GUIDE);
        let mut bt = vec![0u8; 78];
        bt[0] = 0x31;
        bt[2..6].copy_from_slice(&[0, 128, 128, 128]);
        bt[9] = 0x06 | 0x10;
        let s = parse_sony(0x0CE6, &bt).unwrap();
        assert_eq!(s.buttons, B_LEFT | B_X);
        assert!(s.lx < -30000);
        // Bluetooth sans pilote : rapport court, disposition de la DS4
        let mut simple = vec![0u8; 10];
        simple[0] = 0x01;
        simple[5] = 0x08 | 0x20;
        simple[7] = 0x01;
        assert_eq!(parse_sony(0x0CE6, &simple).unwrap().buttons, B_A | B_GUIDE);
        assert!(parse_sony(0x0CE6, &[0x05, 0, 0]).is_none(), "rapport sans boutons");
    }

    #[test]
    fn manette_pro_switch() {
        let mut full = vec![0u8; 49];
        full[0] = 0x30;
        full[3] = 0x08; // A
        full[4] = 0x10; // Home
        full[5] = 0x02; // haut
        full[6] = 0x00;
        full[7] = 0x08; // x = 0x800, y = 0
        full[8] = 0x80; // y = 0x800
        let s = parse_nintendo(&full).unwrap();
        assert_eq!(s.buttons, B_B | B_GUIDE | B_UP);
        assert_eq!((s.lx, s.ly), (0, 0));
        let mut simple = vec![0u8; 12];
        simple[0] = 0x3F;
        simple[1] = 0x01; // B
        simple[3] = 0x08; // croix relâchée
        simple[4..6].copy_from_slice(&0x8000u16.to_le_bytes());
        simple[6..8].copy_from_slice(&0x8000u16.to_le_bytes());
        let s = parse_nintendo(&simple).unwrap();
        assert_eq!(s.buttons, B_A);
        assert_eq!((s.lx, s.ly), (0, -1));
    }

    #[test]
    fn manettes_generiques_et_familles() {
        assert_eq!(generic_buttons(&[3]), B_A, "un des quatre premiers boutons valide");
        assert_eq!(generic_buttons(&[13]), B_GUIDE);
        assert_eq!(generic_buttons(&[7, 9]), 0);
        assert_eq!(hat(2), B_RIGHT);
        assert_eq!(hat(15), 0);
        assert_eq!(family(SONY, r"\\?\HID#VID_054C&PID_0CE6"), Some(Family::PlayStation));
        assert_eq!(family(0x045E, r"\\?\HID#VID_045E&PID_0B13"), None);
        assert_eq!(family(0x0E6F, r"\\?\HID#VID_0E6F&PID_02A1&IG_00"), None, "manette XInput");
        assert_eq!(family(0x2DC8, r"\\?\HID#VID_2DC8&PID_6012"), Some(Family::Generic));
    }
}
