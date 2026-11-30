//! Cible mémoire des WebView2 (Windows) : « basse » quand personne ne regarde la fenêtre.
//!
//! WebView2 garde ses caches (images décodées, tuiles, scripts compilés) à leur taille de travail
//! tant que la cible est « normale ». En cible basse, le moteur les rend au système et réduit son
//! empreinte (API `ICoreWebView2_19::SetMemoryUsageTargetLevel`), au prix d'un réveil un peu plus
//! lent. Utilisée pour la fenêtre principale pendant la veille de l'interface (partie en cours,
//! fenêtre masquée : `services/memoryTrim.ts`) et pour les fenêtres d'appoint cachées
//! (notifications, overlay de capture, panneau musique), qui restent en vie entre deux usages.

/// Pose la cible mémoire d'une fenêtre. Sans effet hors de Windows ou si le moteur est trop ancien.
#[cfg(windows)]
pub fn set_low(w: &tauri::WebviewWindow, low: bool) {
    let _ = w.with_webview(move |pw| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows_core::Interface;
        let Ok(core) = pw.controller().CoreWebView2() else { return };
        let Ok(web) = core.cast::<ICoreWebView2_19>() else { return };
        let _ = web.SetMemoryUsageTargetLevel(if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL });
    });
}

#[cfg(not(windows))]
pub fn set_low(_: &tauri::WebviewWindow, _: bool) {}

/// La fenêtre appelante passe en cible mémoire basse (`low`) ou normale.
#[tauri::command]
pub async fn webview_memory_low(window: tauri::WebviewWindow, low: bool) {
    set_low(&window, low);
}
