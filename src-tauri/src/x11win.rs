//! Fenêtres des autres applications sous X11 (Linux de bureau, Mode Bureau du Steam Deck) :
//! fenêtre active, sa position, son plein écran, et le premier plan rendu à une fenêtre.
//! Sert à Music in the Box par-dessus le jeu (`music/overlay.rs`) et à la veille d'iBox devant
//! une application plein écran (`game_watch.rs`), comme les appels Win32 sous Windows.
//!
//! Protocole EWMH (`_NET_ACTIVE_WINDOW`, `_NET_WM_STATE`, `_NET_WM_PID`) : tous les gestionnaires
//! de fenêtres de bureau le parlent (KWin du Mode Bureau, Mutter, Xfwm…). Rien sous Wayland (une
//! application n'y voit pas les fenêtres des autres) ni sous gamescope (Mode Jeu : pas de
//! gestionnaire de fenêtres EWMH, gamescope choisit seul la fenêtre affichée).
//!
//! Client X11 en Rust pur (x11rb) : une connexion par fil, rouverte au besoin ; une erreur X
//! (fenêtre fermée entre deux appels) revient comme une valeur, jamais comme un arrêt d'iBox.
#![cfg(target_os = "linux")]

use std::cell::RefCell;
use x11rb::connection::Connection;
use x11rb::protocol::xproto::{AtomEnum, ClientMessageEvent, ConnectionExt, EventMask, MapState, Window};
use x11rb::rust_connection::RustConnection;

/// Session X11 avec un gestionnaire de fenêtres de bureau ? (lu une fois)
pub fn available() -> bool {
    static OK: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *OK.get_or_init(|| session_is_x11(|k| std::env::var(k).ok().filter(|v| !v.is_empty())) && !crate::platform::game_mode())
}

/// X11 d'après l'environnement : `XDG_SESSION_TYPE=x11`, ou un `DISPLAY` sans Wayland.
fn session_is_x11(var: impl Fn(&str) -> Option<String>) -> bool {
    match var("XDG_SESSION_TYPE").as_deref() {
        Some("x11") => true,
        Some("wayland") => false,
        _ => var("DISPLAY").is_some() && var("WAYLAND_DISPLAY").is_none(),
    }
}

struct X {
    conn: RustConnection,
    root: Window,
}

thread_local! {
    static CONN: RefCell<Option<X>> = const { RefCell::new(None) };
}

/// Appelle `f` avec la connexion de ce fil (ouverte au premier appel, rouverte après une erreur).
fn with<T>(f: impl FnOnce(&X) -> Option<T>) -> Option<T> {
    if !available() {
        return None;
    }
    CONN.with(|cell| {
        let mut slot = cell.borrow_mut();
        if slot.is_none() {
            let (conn, screen) = x11rb::connect(None).ok()?;
            let root = conn.setup().roots.get(screen)?.root;
            *slot = Some(X { conn, root });
        }
        let (out, broken) = {
            let x = slot.as_ref()?;
            let out = f(x);
            // connexion rompue (serveur X redémarré) : rouverte au prochain appel
            let broken = out.is_none() && x.conn.flush().is_err();
            (out, broken)
        };
        if broken {
            *slot = None;
        }
        out
    })
}

impl X {
    fn atom(&self, name: &str) -> Option<u32> {
        Some(self.conn.intern_atom(false, name.as_bytes()).ok()?.reply().ok()?.atom)
    }

    /// Valeurs 32 bits d'une propriété (fenêtres, atomes, cardinaux).
    fn prop32(&self, win: Window, name: &str, kind: impl Into<u32>) -> Option<Vec<u32>> {
        let reply = self.conn.get_property(false, win, self.atom(name)?, kind.into(), 0, 1024).ok()?.reply().ok()?;
        let values: Vec<u32> = reply.value32()?.collect();
        Some(values)
    }
}

/// Fenêtre active (`_NET_ACTIVE_WINDOW`).
pub fn active_window() -> Option<u32> {
    with(|x| x.prop32(x.root, "_NET_ACTIVE_WINDOW", AtomEnum::WINDOW)?.first().copied().filter(|w| *w != 0))
}

/// Processus d'une fenêtre (`_NET_WM_PID`).
pub fn window_pid(win: u32) -> Option<u32> {
    with(|x| x.prop32(win, "_NET_WM_PID", AtomEnum::CARDINAL)?.first().copied())
}

/// Rectangle (x, y, largeur, hauteur) d'une fenêtre affichée, en pixels de l'écran ; rien pour
/// une fenêtre masquée ou réduite, ni pour le bureau et les barres (`_NET_WM_WINDOW_TYPE`).
pub fn window_rect(win: u32) -> Option<(i32, i32, u32, u32)> {
    with(|x| {
        if x.conn.get_window_attributes(win).ok()?.reply().ok()?.map_state != MapState::VIEWABLE {
            return None;
        }
        let types = x.prop32(win, "_NET_WM_WINDOW_TYPE", AtomEnum::ATOM).unwrap_or_default();
        let skip = [x.atom("_NET_WM_WINDOW_TYPE_DESKTOP"), x.atom("_NET_WM_WINDOW_TYPE_DOCK")];
        if types.iter().any(|t| skip.contains(&Some(*t))) {
            return None;
        }
        let geo = x.conn.get_geometry(win).ok()?.reply().ok()?;
        let at = x.conn.translate_coordinates(win, x.root, 0, 0).ok()?.reply().ok()?;
        Some((at.dst_x as i32, at.dst_y as i32, geo.width as u32, geo.height as u32))
    })
}

/// Centre d'une fenêtre affichée (choix de l'écran du lecteur Music in the Box).
pub fn window_center(win: u32) -> Option<(i32, i32)> {
    window_rect(win).map(|(x, y, w, h)| (x + w as i32 / 2, y + h as i32 / 2))
}

/// La fenêtre est-elle en plein écran (`_NET_WM_STATE_FULLSCREEN`) ?
pub fn is_fullscreen(win: u32) -> bool {
    with(|x| {
        let full = x.atom("_NET_WM_STATE_FULLSCREEN")?;
        Some(x.prop32(win, "_NET_WM_STATE", AtomEnum::ATOM)?.contains(&full))
    })
    .unwrap_or(false)
}

/// Passe une fenêtre au premier plan. Demande « de la part d'un outil » (source 2) : le
/// gestionnaire de fenêtres n'y applique pas sa protection contre le vol du focus, comme
/// `force_foreground` sous Windows.
pub fn activate(win: u32) -> bool {
    with(|x| {
        let event = ClientMessageEvent::new(32, win, x.atom("_NET_ACTIVE_WINDOW")?, [2u32, 0, 0, 0, 0]);
        x.conn.send_event(false, x.root, EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY, event).ok()?;
        x.conn.flush().ok()
    })
    .is_some()
}

/// Fenêtre d'iBox portant ce titre (`_NET_CLIENT_LIST`, `_NET_WM_PID` et `_NET_WM_NAME`).
pub fn own_window(title: &str) -> Option<u32> {
    let pid = std::process::id();
    with(|x| {
        let utf8 = x.atom("UTF8_STRING")?;
        let name = x.atom("_NET_WM_NAME")?;
        x.prop32(x.root, "_NET_CLIENT_LIST", AtomEnum::WINDOW)?.into_iter().find(|w| {
            let mine = x.prop32(*w, "_NET_WM_PID", AtomEnum::CARDINAL).and_then(|v| v.first().copied()) == Some(pid);
            mine && x.conn.get_property(false, *w, name, utf8, 0, 256).ok().and_then(|c| c.reply().ok()).is_some_and(|r| r.value == title.as_bytes())
        })
    })
}

/// Position de la souris sur l'écran.
pub fn pointer() -> Option<(i32, i32)> {
    with(|x| {
        let p = x.conn.query_pointer(x.root).ok()?.reply().ok()?;
        Some((p.root_x as i32, p.root_y as i32))
    })
}

#[cfg(test)]
mod tests {
    use super::session_is_x11;

    #[test]
    fn session_x11_reconnue() {
        let env = |pairs: &'static [(&'static str, &'static str)]| move |k: &str| pairs.iter().find(|(n, _)| *n == k).map(|(_, v)| v.to_string());
        assert!(session_is_x11(env(&[("XDG_SESSION_TYPE", "x11"), ("DISPLAY", ":0")])));
        assert!(!session_is_x11(env(&[("XDG_SESSION_TYPE", "wayland"), ("DISPLAY", ":0"), ("WAYLAND_DISPLAY", "wayland-0")])));
        // session inconnue : X11 seulement sans Wayland
        assert!(session_is_x11(env(&[("DISPLAY", ":0")])));
        assert!(!session_is_x11(env(&[("DISPLAY", ":0"), ("WAYLAND_DISPLAY", "wayland-0")])));
        assert!(!session_is_x11(env(&[])));
    }
}
