//! Cases Application et Système de l'accueil (docs/ANDROID.md §25) : l'interface envoie une suite
//! d'étapes (`services/homeShortcuts.ts`), vérifiées ici avant d'aller au plugin (`AppsPlugin.openSteps`).
//! Seules des étapes connues passent : application ou page du Play Store (nom de paquet), page des
//! Paramètres de la liste, catégorie d'applications, adresse https, dossier absolu, réglages du
//! fabricant. Aucune partie ne commence : le retour dans iBox est celui d'Android.

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_ibox_android::apps::{IboxAppsExt, Probe, QuickState, ShortcutStep};

/// Pages des Paramètres connues (`AppsPlugin.settingsIntent`).
pub const SETTINGS: &[&str] = &[
    "main", "wifi", "bluetooth", "storage", "battery", "display", "sound", "airplane", "brightness", "panelWifi", "panelVolume", "panelInternet",
    // onglet Console des Paramètres (docs/ANDROID.md §51)
    "bluetoothOn", "saver", "date", "locale", "dnd", "update", "about", "home", "hotspot",
];
/// Catégories d'applications (`Intent.makeMainSelectorActivity`).
pub const CATEGORIES: &[&str] = &["browser", "gallery", "files", "music", "market"];
/// Au plus, par raccourci.
const MAX_STEPS: usize = 8;

/// Nom de paquet Android plausible (`com.exemple.jeu`).
pub fn is_package(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    s.len() <= 255
        && parts.len() >= 2
        && parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
        && parts[0].chars().next().is_some_and(|c| c.is_ascii_alphabetic())
}

/// Étape acceptée telle quelle, ou la raison du refus.
pub fn check_step(step: &ShortcutStep) -> Result<(), String> {
    let v = step.value.as_str();
    let ok = match step.kind.as_str() {
        "app" | "market" => is_package(v),
        "settings" => SETTINGS.contains(&v),
        "category" => CATEGORIES.contains(&v),
        "web" => v.starts_with("https://") && v.len() < 2048 && !v.chars().any(char::is_whitespace),
        "folder" => v.starts_with('/') && v.len() < 1024 && !v.split('/').any(|p| p == ".."),
        "maker" => v.is_empty(),
        _ => false,
    };
    if ok { Ok(()) } else { Err(format!("Raccourci refusé : {} « {} »", step.kind, v)) }
}

pub fn check_steps(steps: &[ShortcutStep]) -> Result<(), String> {
    if steps.is_empty() || steps.len() > MAX_STEPS {
        return Err("Raccourci vide ou trop long.".into());
    }
    steps.iter().try_for_each(check_step)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeReply {
    #[serde(flatten)]
    pub probe: Probe,
    /// Music in the Box sur l'appareil (Android : pas encore porté).
    pub music: bool,
}

#[derive(Serialize)]
pub struct OpenReply {
    pub opened: Option<usize>,
}

#[derive(Serialize)]
pub struct IconReply {
    pub icon: Option<String>,
}

async fn blocking<T: Send + 'static>(app: AppHandle, f: impl FnOnce(&AppHandle) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || f(&app)).await.map_err(|e| e.to_string())?
}

/// Ouvre la première étape possible ; `opened` : son indice (aucune : `None`).
#[tauri::command]
pub async fn android_shortcut_open(app: AppHandle, steps: Vec<ShortcutStep>) -> Result<OpenReply, String> {
    check_steps(&steps)?;
    blocking(app, move |a| a.ibox_apps().open_steps(&steps).map(|o| OpenReply { opened: o.opened }).map_err(|e| e.to_string())).await
}

/// Applications installées parmi `packages`, réglages du fabricant.
#[tauri::command]
pub async fn android_shortcut_probe(app: AppHandle, packages: Vec<String>) -> Result<ProbeReply, String> {
    let packages: Vec<String> = packages.into_iter().filter(|p| is_package(p)).take(64).collect();
    blocking(app, move |a| a.ibox_apps().probe(&packages).map(|probe| ProbeReply { probe, music: false }).map_err(|e| e.to_string())).await
}

/// Icône réelle d'une application (PNG en base64) pour sa case.
#[tauri::command]
pub async fn android_app_icon(app: AppHandle, package_name: String) -> Result<IconReply, String> {
    if !is_package(&package_name) {
        return Err(format!("Nom d'application invalide : {package_name}"));
    }
    blocking(app, move |a| a.ibox_apps().art(&package_name).map(|art| IconReply { icon: art.icon }).map_err(|e| e.to_string())).await
}

#[tauri::command]
pub async fn android_quick_state(app: AppHandle) -> Result<QuickState, String> {
    blocking(app, |a| a.ibox_apps().quick_state().map_err(|e| e.to_string())).await
}

/// Réglages qu'iBox écrit lui-même : son, luminosité (0 à 255), luminosité automatique (0 / 1),
/// veille de l'écran (millisecondes, 15 s à 30 min).
pub const QUICK_SET: &[&str] = &["volume", "brightness", "brightnessAuto", "screenTimeout"];

/// Valeur ramenée dans les bornes du réglage, ou la raison du refus.
pub fn quick_value(what: &str, value: i64) -> Result<i64, String> {
    match what {
        "screenTimeout" => Ok(value.clamp(15_000, 1_800_000)),
        "brightnessAuto" => Ok(i64::from(value != 0)),
        w if QUICK_SET.contains(&w) => Ok(value.clamp(0, 255)),
        _ => Err(format!("Réglage inconnu : {what}")),
    }
}

/// `what` : voir [`QUICK_SET`].
#[tauri::command]
pub async fn android_quick_set(app: AppHandle, what: String, value: i64) -> Result<QuickState, String> {
    let value = quick_value(&what, value)?;
    blocking(app, move |a| a.ibox_apps().quick_set(&what, value).map_err(|e| e.to_string())).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn step(kind: &str, value: &str) -> ShortcutStep {
        ShortcutStep { kind: kind.into(), value: value.into() }
    }

    #[test]
    fn reglages_ecrits_par_ibox() {
        assert_eq!(quick_value("screenTimeout", 5), Ok(15_000));
        assert_eq!(quick_value("screenTimeout", 120_000), Ok(120_000));
        assert_eq!(quick_value("brightnessAuto", 7), Ok(1));
        assert_eq!(quick_value("volume", 900), Ok(255));
        assert!(quick_value("airplane", 1).is_err());
    }

    #[test]
    fn paquets() {
        assert!(is_package("com.discord"));
        assert!(is_package("com.valvesoftware.steamlink"));
        assert!(!is_package("discord"));
        assert!(!is_package("com..discord"));
        assert!(!is_package("1com.x"));
        assert!(!is_package("com.x;rm"));
    }

    #[test]
    fn etapes_verifiees() {
        assert!(check_steps(&[step("app", "com.discord"), step("market", "com.discord")]).is_ok());
        assert!(check_steps(&[step("settings", "wifi"), step("category", "browser"), step("maker", "")]).is_ok());
        assert!(check_steps(&[step("folder", "/storage/emulated/0/ROMs")]).is_ok());
        assert!(check_steps(&[]).is_err());
        assert!(check_step(&step("settings", "developer")).is_err());
        assert!(check_step(&step("web", "http://exemple.fr")).is_err());
        assert!(check_step(&step("web", "javascript:alert(1)")).is_err());
        assert!(check_step(&step("folder", "/storage/../data")).is_err());
        assert!(check_step(&step("intent", "x")).is_err());
        assert!(check_steps(&vec![step("app", "com.a"); 9]).is_err());
    }
}
