//! « Depuis mon PC » : écrans du PC hôte. Choix de l'écran partagé, et résolution adaptée à
//! l'appareil le temps d'une partie (rétablie à la fin, et par Windows si iBox s'arrête).

use serde::Serialize;

/// Mode d'affichage (largeur, hauteur, fréquence).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DisplayMode {
    pub width: u32,
    pub height: u32,
    pub hz: u32,
}

/// Mode le plus proche de l'écran de l'appareil, ou `None` si l'écran actuel convient déjà
/// (même forme) ou si rien n'est mieux : jamais plus petit que l'appareil quand c'est possible,
/// la forme (16:10, 16:9…) d'abord, puis la plus petite taille qui suffit, puis la fréquence
/// actuelle (ou la plus haute en dessous).
pub fn pick_mode(modes: &[DisplayMode], current: DisplayMode, want_w: u32, want_h: u32) -> Option<DisplayMode> {
    if want_w == 0 || want_h == 0 || current.height == 0 {
        return None;
    }
    let ratio = |w: u32, h: u32| w as f64 / h as f64;
    let target = ratio(want_w, want_h);
    let gap = |m: &DisplayMode| (ratio(m.width, m.height) - target).abs() / target;
    if gap(&current) < 0.02 {
        return None;
    }
    // modes de la même forme que l'appareil (2 % près), à la fréquence la plus proche de l'actuelle
    let same: Vec<&DisplayMode> = modes.iter().filter(|m| gap(m) < 0.02 && m.hz >= 50).collect();
    if same.is_empty() {
        return None;
    }
    let big_enough: Vec<&&DisplayMode> = same.iter().filter(|m| m.width >= want_w && m.height >= want_h).collect();
    let size = |m: &DisplayMode| m.width as u64 * m.height as u64;
    let chosen_size = match big_enough.iter().min_by_key(|m| size(m)) {
        Some(m) => (m.width, m.height),
        None => same.iter().max_by_key(|m| size(m)).map(|m| (m.width, m.height))?,
    };
    let hz_of = |m: &&DisplayMode| (m.hz <= current.hz, m.hz);
    same.into_iter().filter(|m| (m.width, m.height) == chosen_size).max_by_key(hz_of).copied()
}

/// Écran du PC, tel que proposé dans les réglages.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Monitor {
    /// Nom Windows (`\\.\DISPLAY1`) : stable d'un démarrage à l'autre.
    pub device: String,
    pub width: i32,
    pub height: i32,
    pub primary: bool,
    #[serde(skip)]
    pub handle: isize,
    #[serde(skip)]
    pub rect: (i32, i32, i32, i32),
}

#[cfg(windows)]
pub fn monitors() -> Vec<Monitor> {
    use windows_sys::Win32::Foundation::{LPARAM, RECT, TRUE};
    use windows_sys::Win32::Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW};
    unsafe extern "system" fn each(h: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> i32 {
        let out = unsafe { &mut *(data as *mut Vec<Monitor>) };
        let mut info: MONITORINFOEXW = unsafe { std::mem::zeroed() };
        info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
        if unsafe { GetMonitorInfoW(h, &mut info as *mut MONITORINFOEXW as *mut MONITORINFO) } != 0 {
            let r = info.monitorInfo.rcMonitor;
            let len = info.szDevice.iter().position(|&c| c == 0).unwrap_or(info.szDevice.len());
            out.push(Monitor {
                device: String::from_utf16_lossy(&info.szDevice[..len]),
                width: r.right - r.left,
                height: r.bottom - r.top,
                primary: info.monitorInfo.dwFlags & 1 != 0,
                handle: h as isize,
                rect: (r.left, r.top, r.right, r.bottom),
            });
        }
        TRUE
    }
    let mut out: Vec<Monitor> = Vec::new();
    unsafe { EnumDisplayMonitors(std::ptr::null_mut(), std::ptr::null(), Some(each), &mut out as *mut Vec<Monitor> as LPARAM) };
    out
}

#[cfg(not(windows))]
pub fn monitors() -> Vec<Monitor> {
    Vec::new()
}

/// L'écran choisi (par son nom Windows), sinon l'écran principal.
pub fn resolve(device: Option<&str>) -> Option<Monitor> {
    let all = monitors();
    let chosen = device.and_then(|d| all.iter().find(|m| m.device == d)).cloned();
    chosen.or_else(|| all.into_iter().find(|m| m.primary))
}

#[cfg(windows)]
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
fn modes_of(device: &str) -> (Vec<DisplayMode>, Option<DisplayMode>) {
    use windows_sys::Win32::Graphics::Gdi::{EnumDisplaySettingsW, DEVMODEW, ENUM_CURRENT_SETTINGS};
    let name = wide(device);
    let mut all = Vec::new();
    let mut i = 0u32;
    loop {
        let mut dm: DEVMODEW = unsafe { std::mem::zeroed() };
        dm.dmSize = size_of::<DEVMODEW>() as u16;
        if unsafe { EnumDisplaySettingsW(name.as_ptr(), i, &mut dm) } == 0 || i > 2000 {
            break;
        }
        // 32 bits par pixel seulement (les autres sont des modes de compatibilité)
        if dm.dmBitsPerPel == 32 {
            all.push(DisplayMode { width: dm.dmPelsWidth, height: dm.dmPelsHeight, hz: dm.dmDisplayFrequency });
        }
        i += 1;
    }
    let mut dm: DEVMODEW = unsafe { std::mem::zeroed() };
    dm.dmSize = size_of::<DEVMODEW>() as u16;
    let current = (unsafe { EnumDisplaySettingsW(name.as_ptr(), ENUM_CURRENT_SETTINGS, &mut dm) } != 0)
        .then(|| DisplayMode { width: dm.dmPelsWidth, height: dm.dmPelsHeight, hz: dm.dmDisplayFrequency });
    (all, current)
}

/// Résolution changée le temps d'une partie ; rétablie quand la garde disparaît. Le changement
/// est « temporaire » pour Windows (`CDS_FULLSCREEN`) : il revient de lui-même si iBox s'arrête.
pub struct ResolutionGuard {
    #[cfg(windows)]
    device: Vec<u16>,
}

impl ResolutionGuard {
    #[cfg(windows)]
    pub fn apply(device: &str, want_w: u32, want_h: u32) -> Option<ResolutionGuard> {
        use windows_sys::Win32::Graphics::Gdi::{ChangeDisplaySettingsExW, CDS_FULLSCREEN, DEVMODEW, DISP_CHANGE_SUCCESSFUL, DM_DISPLAYFREQUENCY, DM_PELSHEIGHT, DM_PELSWIDTH};
        let (modes, current) = modes_of(device);
        let mode = pick_mode(&modes, current?, want_w, want_h)?;
        let name = wide(device);
        let mut dm: DEVMODEW = unsafe { std::mem::zeroed() };
        dm.dmSize = size_of::<DEVMODEW>() as u16;
        dm.dmPelsWidth = mode.width;
        dm.dmPelsHeight = mode.height;
        dm.dmDisplayFrequency = mode.hz;
        dm.dmFields = DM_PELSWIDTH | DM_PELSHEIGHT | DM_DISPLAYFREQUENCY;
        let r = unsafe { ChangeDisplaySettingsExW(name.as_ptr(), &dm, std::ptr::null_mut(), CDS_FULLSCREEN, std::ptr::null()) };
        (r == DISP_CHANGE_SUCCESSFUL).then_some(ResolutionGuard { device: name })
    }

    #[cfg(not(windows))]
    pub fn apply(_device: &str, _want_w: u32, _want_h: u32) -> Option<ResolutionGuard> {
        None
    }
}

impl Drop for ResolutionGuard {
    fn drop(&mut self) {
        #[cfg(windows)]
        unsafe {
            // sans mode : retour au mode enregistré de l'écran
            windows_sys::Win32::Graphics::Gdi::ChangeDisplaySettingsExW(self.device.as_ptr(), std::ptr::null(), std::ptr::null_mut(), 0, std::ptr::null());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(width: u32, height: u32, hz: u32) -> DisplayMode {
        DisplayMode { width, height, hz }
    }

    #[test]
    fn mode_pour_un_steam_deck() {
        let modes = [m(3840, 2160, 144), m(3840, 2160, 60), m(2560, 1600, 144), m(2560, 1600, 60), m(1920, 1200, 144), m(1920, 1080, 144), m(1680, 1050, 60), m(1280, 800, 60)];
        let current = m(3840, 2160, 144);
        // Deck 1280×800 (16:10) : le plus petit 16:10 qui suffit, à la fréquence actuelle
        assert_eq!(pick_mode(&modes, current, 1280, 800), Some(m(1280, 800, 60)));
        // écran 1920×1200 : 1920×1200 à 144 Hz
        assert_eq!(pick_mode(&modes, current, 1920, 1200), Some(m(1920, 1200, 144)));
        // même forme que l'écran actuel : rien à changer
        assert_eq!(pick_mode(&modes, current, 1920, 1080), None);
        // aucune forme correspondante : rien
        assert_eq!(pick_mode(&modes, current, 1000, 1000), None);
        // appareil plus grand que tout : le plus grand de la bonne forme
        assert_eq!(pick_mode(&modes, current, 5120, 3200), Some(m(2560, 1600, 144)));
        assert_eq!(pick_mode(&modes, current, 0, 800), None);
    }

    #[test]
    fn frequence_jamais_au_dessus_de_l_actuelle_si_possible() {
        let modes = [m(1280, 800, 60), m(1280, 800, 120), m(1280, 800, 30)];
        assert_eq!(pick_mode(&modes, m(1920, 1080, 60), 1280, 800), Some(m(1280, 800, 60)));
        assert_eq!(pick_mode(&modes, m(1920, 1080, 144), 1280, 800), Some(m(1280, 800, 120)));
    }
}
