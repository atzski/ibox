//! iBox figé : surveillance du fil principal et relance qui débloque.
//!
//! Signalé le 05/12/2026 : fermé par la croix, iBox passe dans la zone de notification
//! et ne revient plus (ni l'icône, ni une relance depuis le menu Démarrer) ; seul le
//! gestionnaire des tâches en sortait. Une fenêtre seulement masquée reviendrait par
//! l'icône : c'est le fil principal qui ne répond plus.
//!
//! - **Relance qui débloque** (Windows) : avant que l'instance unique ne passe la main à
//!   l'iBox déjà ouvert (et ne l'attende sans fin s'il est figé), la nouvelle instance
//!   demande à Windows si sa fenêtre répond. Muette au-delà du délai, l'ancienne instance
//!   est arrêtée et la nouvelle démarre normalement. Rien ne tourne entre deux lancements.
//! - **Relance qui débloque** (Linux) : aucune question « ta fenêtre répond ? » à poser au
//!   système. La surveillance ci-dessous écrit donc, à chaque passage, le processus et l'heure de
//!   la dernière réponse du fil principal dans `$XDG_RUNTIME_DIR/ibox-veille` (mémoire, effacé
//!   au redémarrage), en horloge monotone : la mise en veille de la machine ne compte pas. La
//!   nouvelle instance arrête l'ancienne (même nom de programme : une AppImage change de chemin
//!   à chaque lancement) si son fil principal est muet depuis plus de 20 s ; entre 10 et 20 s,
//!   elle attend au plus 8 s qu'il se décide.
//! - **Trace** : un fil se réveille toutes les 5 s et demande au fil principal de répondre.
//!   Muet plus de 15 s, `logs/crash.log` le note (avec le temps écoulé depuis le dernier
//!   masquage de la fenêtre), puis note sa reprise. Rien n'est écrit tant que tout va bien.

use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tauri::AppHandle;

const TICK: Duration = Duration::from_secs(5);
/// Silence du fil principal au-delà duquel il est noté comme bloqué.
const LIMIT_MS: u64 = 15_000;

static START: OnceLock<Instant> = OnceLock::new();
/// Dernière réponse du fil principal (ms depuis `START`).
static LAST_REPLY: AtomicU64 = AtomicU64::new(0);
/// Dernier masquage de la fenêtre principale (0 : jamais).
static LAST_HIDE: AtomicU64 = AtomicU64::new(0);
/// Processus figé arrêté au lancement (0 : aucun), noté une fois le journal prêt.
static REPLACED: AtomicU32 = AtomicU32::new(0);

fn now_ms() -> u64 {
    START.get_or_init(Instant::now).elapsed().as_millis() as u64
}

/// La fenêtre principale vient d'être masquée (croix, partie lancée).
pub fn note_hidden() {
    LAST_HIDE.store(now_ms().max(1), Ordering::Relaxed);
}

/// Ce qu'on sait du moment du blocage, pour le journal.
fn context(now: u64, since: u64) -> String {
    match LAST_HIDE.load(Ordering::Relaxed) {
        0 => "fenêtre jamais masquée".into(),
        hide if hide <= since => format!("fenêtre masquée {} s avant", (since - hide) / 1000),
        hide => format!("fenêtre masquée il y a {} s", now.saturating_sub(hide) / 1000),
    }
}

/// Ligne du journal quand l'état change ; `frozen` : début du silence en cours.
fn step(now: u64, last_reply: u64, frozen: &mut Option<u64>) -> Option<String> {
    let silent = now.saturating_sub(last_reply);
    match (*frozen, silent > LIMIT_MS) {
        (None, true) => {
            *frozen = Some(last_reply);
            Some(format!("iBox ne répond plus depuis {} s ({})", silent / 1000, context(now, last_reply)))
        }
        (Some(since), false) => {
            *frozen = None;
            Some(format!("iBox répond de nouveau après {} s de blocage", last_reply.saturating_sub(since) / 1000))
        }
        _ => None,
    }
}

/// Lance la surveillance du fil principal (après `crash::install`).
pub fn watch(app: AppHandle) {
    if let pid @ 1.. = REPLACED.load(Ordering::Relaxed) {
        crate::crash::record(&format!("relance : l'iBox déjà ouvert (processus {pid}) ne répondait plus, il a été arrêté"));
    }
    LAST_REPLY.store(now_ms(), Ordering::Relaxed);
    let spawned = std::thread::Builder::new().name("ibox-veille-fil-principal".into()).spawn(move || {
        let mut frozen = None;
        let mut last_tick = now_ms();
        loop {
            std::thread::sleep(TICK);
            let now = now_ms();
            // PC sorti de veille : le fil principal n'a pas pu répondre, ce n'est pas un blocage
            if now.saturating_sub(last_tick) > 3 * TICK.as_millis() as u64 {
                LAST_REPLY.store(now, Ordering::Relaxed);
                frozen = None;
            }
            last_tick = now;
            if let Some(line) = step(now, LAST_REPLY.load(Ordering::Relaxed), &mut frozen) {
                crate::crash::record(&line);
            }
            #[cfg(target_os = "linux")]
            linux::beat(now.saturating_sub(LAST_REPLY.load(Ordering::Relaxed)));
            if app.run_on_main_thread(|| LAST_REPLY.store(now_ms(), Ordering::Relaxed)).is_err() {
                break;
            }
        }
    });
    if let Err(e) = spawned {
        eprintln!("iBox : surveillance du fil principal indisponible : {e}");
    }
}

/// Avant l'instance unique : arrête un iBox déjà ouvert (même exécutable) dont la fenêtre
/// ne répond plus. Un iBox qui répond n'est jamais touché : il reçoit la relance comme avant.
#[cfg(windows)]
pub fn unfreeze_previous() {
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, TRUE};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowTextW, GetWindowThreadProcessId, SendMessageTimeoutW, SMTO_ABORTIFHUNG, SMTO_BLOCK, WM_NULL};

    let Ok(exe) = std::env::current_exe() else { return };
    let exe = exe.to_string_lossy().to_lowercase();
    let me = std::process::id();

    // fenêtres « iBox » des autres processus (lire le titre d'une fenêtre d'un autre
    // processus ne lui envoie aucun message : sans risque même s'il est figé)
    unsafe extern "system" fn collect(h: HWND, data: LPARAM) -> i32 {
        let out = unsafe { &mut *(data as *mut Vec<(HWND, u32)>) };
        let mut buf = [0u16; 8];
        let n = unsafe { GetWindowTextW(h, buf.as_mut_ptr(), buf.len() as i32) };
        if String::from_utf16_lossy(&buf[..n.max(0) as usize]) == "iBox" {
            let mut pid = 0u32;
            unsafe { GetWindowThreadProcessId(h, &mut pid) };
            out.push((h, pid));
        }
        TRUE
    }
    let mut windows: Vec<(HWND, u32)> = Vec::new();
    unsafe { EnumWindows(Some(collect), &mut windows as *mut Vec<(HWND, u32)> as LPARAM) };

    let mut checked = Vec::new();
    for (hwnd, pid) in windows {
        if pid == me || pid == 0 || checked.contains(&pid) {
            continue;
        }
        checked.push(pid);
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE | PROCESS_SYNCHRONIZE, 0, pid);
            if h.is_null() {
                continue;
            }
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let same = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len) != 0
                && String::from_utf16_lossy(&buf[..len as usize]).to_lowercase() == exe;
            // un iBox qui répond rend la main tout de suite ; un iBox déjà jugé figé par
            // Windows aussi (SMTO_ABORTIFHUNG) ; sinon on attend au plus 8 s
            let mut result = 0usize;
            if same && SendMessageTimeoutW(hwnd, WM_NULL, 0, 0, SMTO_ABORTIFHUNG | SMTO_BLOCK, 8_000, &mut result) == 0 && TerminateProcess(h, 1) != 0 {
                WaitForSingleObject(h, 5_000);
                REPLACED.store(pid, Ordering::Relaxed);
            }
            CloseHandle(h);
        }
    }
}

#[cfg(target_os = "linux")]
pub fn unfreeze_previous() {
    if let Some(pid) = linux::unfreeze() {
        REPLACED.store(pid, Ordering::Relaxed);
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn unfreeze_previous() {}

/// Ce que la relance fait d'un iBox déjà ouvert, d'après le silence de son fil principal.
#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
enum Verdict {
    /// Il répond : il reçoit la relance, comme avant.
    Responding,
    /// Pas encore sûr : on relit un peu plus tard.
    Unsure,
    /// Muet depuis plus de 20 s : il est arrêté.
    Frozen,
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn verdict(silent_ms: u64) -> Verdict {
    match silent_ms {
        0..10_000 => Verdict::Responding,
        10_000..=20_000 => Verdict::Unsure,
        _ => Verdict::Frozen,
    }
}

/// Battement lu par la relance : « processus, dernière réponse (ms, horloge monotone) ».
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn parse_beat(text: &str) -> Option<(u32, u64)> {
    let mut it = text.split_whitespace();
    let pid = it.next()?.parse().ok().filter(|p| *p != 0)?;
    Some((pid, it.next()?.parse().ok()?))
}

#[cfg(target_os = "linux")]
mod linux {
    use super::{parse_beat, verdict, Verdict};
    use std::path::PathBuf;
    use std::time::Duration;

    /// Horloge monotone en ms (ne compte pas la veille de la machine).
    fn mono_ms() -> u64 {
        let mut ts = libc::timespec { tv_sec: 0, tv_nsec: 0 };
        unsafe { libc::clock_gettime(libc::CLOCK_MONOTONIC, &mut ts) };
        ts.tv_sec as u64 * 1000 + ts.tv_nsec as u64 / 1_000_000
    }

    fn beat_file() -> PathBuf {
        let dir = std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(format!("/tmp/ibox-{}", unsafe { libc::getuid() })));
        dir.join("ibox-veille")
    }

    /// Écrit le battement ; `silent_ms` : silence actuel du fil principal.
    pub fn beat(silent_ms: u64) {
        let path = beat_file();
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(&path, format!("{} {}", std::process::id(), mono_ms().saturating_sub(silent_ms)));
    }

    fn comm(pid: u32) -> Option<String> {
        std::fs::read_to_string(format!("/proc/{pid}/comm")).ok().map(|s| s.trim_end().to_string())
    }

    /// Arrête l'iBox déjà ouvert s'il est figé ; rend son numéro de processus.
    pub fn unfreeze() -> Option<u32> {
        let me = std::process::id();
        for _ in 0..8 {
            let (pid, reply) = parse_beat(&std::fs::read_to_string(beat_file()).ok()?)?;
            // processus terminé, ou numéro repris par un autre programme
            if pid == me || comm(pid)? != comm(me)? {
                return None;
            }
            match verdict(mono_ms().saturating_sub(reply)) {
                Verdict::Responding => return None,
                Verdict::Unsure => std::thread::sleep(Duration::from_secs(1)),
                Verdict::Frozen => {
                    if unsafe { libc::kill(pid as i32, libc::SIGKILL) } != 0 {
                        return None;
                    }
                    for _ in 0..50 {
                        if comm(pid).is_none() {
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(100));
                    }
                    return Some(pid);
                }
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn silence_note_une_fois_puis_la_reprise() {
        let mut frozen = None;
        assert_eq!(step(10_000, 6_000, &mut frozen), None);
        let line = step(30_000, 10_000, &mut frozen).expect("blocage noté");
        assert!(line.starts_with("iBox ne répond plus depuis 20 s"), "{line}");
        assert_eq!(step(35_000, 10_000, &mut frozen), None, "noté une seule fois");
        let line = step(70_000, 68_000, &mut frozen).expect("reprise notée");
        assert_eq!(line, "iBox répond de nouveau après 58 s de blocage");
        assert_eq!(frozen, None);
    }

    #[test]
    fn relance_linux_d_apres_le_battement() {
        assert_eq!(verdict(4_000), Verdict::Responding);
        assert_eq!(verdict(15_000), Verdict::Unsure);
        assert_eq!(verdict(25_000), Verdict::Frozen);
        assert_eq!(parse_beat("4242 123456"), Some((4242, 123_456)));
        assert_eq!(parse_beat("0 123456"), None);
        assert_eq!(parse_beat("4242"), None);
        assert_eq!(parse_beat(""), None);
    }

    #[test]
    fn contexte_du_masquage() {
        LAST_HIDE.store(0, Ordering::Relaxed);
        assert_eq!(context(30_000, 10_000), "fenêtre jamais masquée");
        LAST_HIDE.store(8_000, Ordering::Relaxed);
        assert_eq!(context(30_000, 10_000), "fenêtre masquée 2 s avant");
        LAST_HIDE.store(0, Ordering::Relaxed);
    }

    /// Processus enfant de l'essai ci-dessous : fenêtre « iBox » figée ou qui répond.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn enfant() {
        use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
        use windows_sys::Win32::UI::WindowsAndMessaging::{CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW, MSG, WNDCLASSW, WS_OVERLAPPEDWINDOW};
        let Ok(mode) = std::env::var("IBOX_HANG_CHILD") else { return };
        let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let (class, title) = (wide("iBoxEssaiFige"), wide("iBox"));
        unsafe {
            let mut wc: WNDCLASSW = std::mem::zeroed();
            wc.lpfnWndProc = Some(DefWindowProcW);
            wc.hInstance = GetModuleHandleW(std::ptr::null());
            wc.lpszClassName = class.as_ptr();
            RegisterClassW(&wc);
            CreateWindowExW(0, class.as_ptr(), title.as_ptr(), WS_OVERLAPPEDWINDOW, 0, 0, 200, 200, std::ptr::null_mut(), std::ptr::null_mut(), wc.hInstance, std::ptr::null());
            if mode == "fige" {
                std::thread::sleep(Duration::from_secs(60));
            } else {
                let mut msg: MSG = std::mem::zeroed();
                while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                    DispatchMessageW(&msg);
                }
            }
        }
    }

    /// Essai réel : `cargo test --lib hang::tests::relance -- --ignored --nocapture`.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn relance_arrete_seulement_un_ibox_fige() {
        let start = |mode: &str| {
            std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "hang::tests::enfant", "--ignored", "--test-threads=1"])
                .env("IBOX_HANG_CHILD", mode)
                .stdout(std::process::Stdio::null())
                .spawn()
                .unwrap()
        };
        // fenêtre qui répond : jamais arrêtée
        let mut ok = start("repond");
        std::thread::sleep(Duration::from_secs(2));
        REPLACED.store(0, Ordering::Relaxed);
        unfreeze_previous();
        assert!(ok.try_wait().unwrap().is_none(), "un iBox qui répond a été arrêté");
        assert_eq!(REPLACED.load(Ordering::Relaxed), 0);
        let _ = ok.kill();
        // fenêtre figée : arrêtée
        let mut hung = start("fige");
        std::thread::sleep(Duration::from_secs(2));
        let t = Instant::now();
        unfreeze_previous();
        println!("iBox figé arrêté en {:?}", t.elapsed());
        assert!(hung.try_wait().unwrap().is_some(), "l'iBox figé tourne encore");
        assert_eq!(REPLACED.load(Ordering::Relaxed), hung.id());
    }
}
