//! Version d'essai Android sur PC (`--features essai`, scripts/essai-android.ps1).
//!
//! Sans Android, le plugin répond à la place du système, comme une AYN Thor où les émulateurs
//! courants sont installés : la logique d'iBox (table des émulateurs, choix, lancement, dossiers)
//! tourne pour de vrai, seuls les appels au système sont simulés. Jamais dans une version publiée.

use crate::{Error, Result};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};

/// Assistant : iBox écran d'accueil, installation d'applications autorisée (simulés, faux au
/// départ comme sur une console neuve ; « Autoriser » les accorde).
static HOME: AtomicBool = AtomicBool::new(false);
static INSTALL: AtomicBool = AtomicBool::new(false);

fn setup_status() -> Value {
    json!({ "sdk": 34, "homeRole": true, "home": HOME.load(Ordering::Relaxed), "installApps": INSTALL.load(Ordering::Relaxed) })
}

/// Émulateurs « installés » sur la Thor simulée : clés de `android-emulators.json`.
pub const INSTALLED: &[&str] = &[
    "RETROARCH", "PPSSPP", "DOLPHIN", "NETHERSX2", "AZAHAR", "MELONDS", "DUCKSTATION", "EDEN", "EDEN-DUO", "CEMU", "FLYCAST", "M64PLUS-FZ",
];

/// Paquets installés parmi ceux de la table (`table` : émulateur → activités).
fn installed_components(asked: &[String]) -> Vec<String> {
    let table: Value = serde_json::from_str(include_str!("../../../src/launcher/android-emulators.json")).unwrap_or(Value::Null);
    let mut found = Vec::new();
    for key in INSTALLED {
        if let Some(first) = table["emulators"][key].as_array().and_then(|a| a.first()).and_then(|c| c.as_str()) {
            if asked.iter().any(|a| a == first) {
                found.push(first.to_string());
            }
        }
    }
    found
}

/// Volumes : les lecteurs du PC tiennent lieu de mémoire interne et de carte SD, plus une carte SD
/// d'essai (dossier `Carte SD` à côté de l'exécutable, ou `IBOX_ESSAI_SD`) pour déplacer la
/// bibliothèque sans toucher aux disques. `IBOX_ESSAI_SD_LIBRE` (en Mo) réduit sa place libre
/// annoncée, pour voir l'avertissement « place insuffisante ». Un dossier `Mémoire interne` à côté
/// de l'exécutable (ou `IBOX_ESSAI_INTERNE`) remplace alors les disques du PC.
fn volumes() -> Value {
    let mut out = Vec::new();
    if let Some(int) = fake_dir("IBOX_ESSAI_INTERNE", "Mémoire interne", false) {
        let (total, free) = space(&int.to_string_lossy()).unwrap_or((0, 0));
        out.push(json!({ "path": int.to_string_lossy(), "label": "Mémoire interne", "primary": true, "removable": false, "mounted": true, "total": total, "free": free }));
    }
    // avec une mémoire interne d'essai, les disques du PC restent à l'écart
    let drives = if out.is_empty() { b'C'..=b'Z' } else { b'Z'..=b'A' };
    for letter in drives {
        let path = format!("{}:\\", letter as char);
        if std::path::Path::new(&path).exists() {
            let primary = out.is_empty();
            let (total, free) = space(&path).unwrap_or((0, 0));
            out.push(json!({ "path": path, "label": if primary { "Mémoire interne".to_string() } else { format!("Carte SD ({}:)", letter as char) }, "primary": primary, "removable": !primary, "mounted": true, "total": total, "free": free }));
        }
    }
    if let Some(sd) = fake_sd() {
        let (total, mut free) = space(&sd.to_string_lossy()).unwrap_or((0, 0));
        if let Some(mb) = std::env::var("IBOX_ESSAI_SD_LIBRE").ok().and_then(|v| v.trim().parse::<u64>().ok()) {
            free = free.min(mb * 1024 * 1024);
        }
        out.push(json!({ "path": sd.to_string_lossy(), "label": "Carte SD (essai)", "primary": false, "removable": true, "mounted": true, "uuid": "E55A-1234", "total": total, "free": free }));
    }
    Value::Array(out)
}

/// Dossier de la carte SD d'essai (créé au besoin).
pub fn fake_sd() -> Option<std::path::PathBuf> {
    fake_dir("IBOX_ESSAI_SD", "Carte SD", true)
}

/// Dossier d'essai : variable `env`, sinon `name` à côté de l'exécutable (créé si `create`).
fn fake_dir(env: &str, name: &str, create: bool) -> Option<std::path::PathBuf> {
    let dir = match std::env::var_os(env) {
        Some(d) => std::path::PathBuf::from(d),
        None => std::env::current_exe().ok()?.parent()?.join(name),
    };
    if create {
        std::fs::create_dir_all(&dir).ok()?;
    }
    dir.is_dir().then_some(dir)
}

/// Place totale et libre du disque qui porte `path` (lettre de lecteur).
fn space(path: &str) -> Option<(u64, u64)> {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    let lower = path.to_lowercase();
    disks
        .list()
        .iter()
        .filter(|d| lower.starts_with(&d.mount_point().to_string_lossy().to_lowercase()))
        .max_by_key(|d| d.mount_point().as_os_str().len())
        .map(|d| (d.total_space(), d.available_space()))
}

fn apps() -> Value {
    let app = |package: &str, label: &str, game: bool| json!({ "packageName": package, "label": label, "game": game, "system": false, "versionName": "1.0", "installedAt": 1_764_000_000_000i64, "size": 250_000_000i64 });
    json!({ "apps": [
        app("com.essai.course", "Course d'essai", true),
        app("com.essai.puzzle", "Puzzle d'essai", true),
        app("com.essai.aventure", "Aventure d'essai", true),
        app("com.essai.notes", "Bloc-notes", false),
    ] })
}

/// Réglages rapides de la Thor simulée (gardés le temps de la session).
fn quick(set: Option<(String, i64)>) -> Value {
    use std::sync::Mutex;
    static STATE: Mutex<(i64, i64)> = Mutex::new((9, 160));
    let mut s = STATE.lock().unwrap_or_else(|e| e.into_inner());
    match set {
        Some((w, v)) if w == "volume" => s.0 = v.clamp(0, 15),
        Some((w, v)) if w == "brightness" => s.1 = v.clamp(0, 255),
        Some((w, v)) if w == "brightnessAuto" || w == "screenTimeout" => console_set(&w, v),
        _ => {}
    }
    json!({ "wifi": true, "network": "Maison", "volume": s.0, "volumeMax": 15, "brightness": s.1, "canWriteBrightness": true, "battery": 82, "charging": false, "airplane": false })
}

/// Onglet Console de la Thor simulée : luminosité auto et veille de l'écran gardées le temps de la session.
static CONSOLE: std::sync::Mutex<(bool, i64, bool)> = std::sync::Mutex::new((false, 120_000, false));

fn console_set(what: &str, value: i64) {
    let mut c = CONSOLE.lock().unwrap_or_else(|e| e.into_inner());
    match what {
        "brightnessAuto" => c.0 = value != 0,
        "screenTimeout" => c.1 = value.clamp(15_000, 1_800_000),
        _ => {}
    }
}

fn console_state() -> Value {
    let q = quick(None);
    let c = *CONSOLE.lock().unwrap_or_else(|e| e.into_inner());
    let bonded = if c.2 {
        json!([
            { "name": "DualSense Wireless Controller", "kind": "pad", "connected": false },
            { "name": "Casque", "kind": "audio", "connected": true },
            { "name": "Xbox Wireless Controller", "kind": "pad", "connected": true },
        ])
    } else {
        json!([])
    };
    json!({
        "wifi": { "enabled": true, "connected": true, "connecting": false, "internet": true, "level": 4, "band": "5", "ssid": "Maison", "nameAllowed": true },
        "airplane": false,
        "bluetooth": { "available": true, "enabled": true, "allowed": c.2, "bonded": bonded, "audio": ["Casque"] },
        "pads": [{ "name": "AYN Thor Controller", "builtIn": true }, { "name": "Xbox Wireless Controller", "builtIn": false }],
        "volume": q["volume"], "volumeMax": 15, "brightness": q["brightness"], "brightnessAuto": c.0, "screenTimeout": c.1, "canWrite": true,
        "autoTime": true, "timeZone": "Europe/Paris", "dnd": false, "home": HOME.load(Ordering::Relaxed),
        "model": "AYN Thor (essai)", "android": "13", "sdk": 33,
    })
}

/// Réponse simulée à `command` ; `Unsupported` pour ce que le PC fait mieux lui-même (manette).
pub fn simulate(command: &str, args: Value) -> Result<Value> {
    let ok = json!({});
    Ok(match command {
        "installed" => {
            let asked: Vec<String> = args["components"].as_array().map(|a| a.iter().filter_map(|c| c.as_str().map(str::to_string)).collect()).unwrap_or_default();
            let components = installed_components(&asked);
            let packages: Vec<String> = components.iter().map(|c| c.split('/').next().unwrap_or_default().to_string()).collect();
            // versions anciennes : la recherche de mises à jour a toujours quelque chose à proposer
            let versions: serde_json::Map<String, Value> = packages.iter().map(|p| (p.clone(), json!("0.1"))).collect();
            json!({ "components": components, "packages": packages, "versions": versions })
        }
        "storageStatus" | "requestAllFiles" => json!({ "allFiles": true, "sdk": 34, "volumes": volumes() }),
        "pickFolder" => match args["initialPath"].as_str() {
            Some(p) if !p.is_empty() => json!({ "uri": format!("content://essai/{p}"), "path": p }),
            _ => return Err(Error::Android("Version d'essai : choisissez le dossier avec le sélecteur d'iBox (Parcourir).".into())),
        },
        "safCovered" => json!({ "covered": true }),
        "romUri" => json!({ "uri": format!("content://essai/{}", args["path"].as_str().unwrap_or_default()), "kind": args["kind"].clone() }),
        "launch" | "setImmersive" | "launchApp" | "openSettings" | "configure" | "sessionStop" | "secondPush" => ok,
        // la manette du PC passe par la WebView, comme sur le bureau
        "setPadRelay" => return Err(Error::Unsupported),
        "deviceState" => json!({ "thermal": 0, "headroom": 0.2, "battery": 82, "charging": false, "saver": false, "width": 1920, "height": 1080, "refresh": 120.0, "refreshRates": [60, 90, 120], "memoryMb": 12288, "lowRam": false }),
        "setFrameRate" => json!({ "refresh": args["hz"].as_u64().unwrap_or(120) }),
        "apps" => apps(),
        "appArt" => json!({ "icon": null, "banner": null }),
        // cases de l'accueil : la première étape « s'ouvre » (l'interface dit ce qui se serait ouvert)
        "openSteps" => json!({ "opened": if args["steps"].as_array().is_some_and(|a| !a.is_empty()) { Some(0) } else { None } }),
        "probeShortcuts" => {
            let present = ["com.discord", "com.limelight", "com.android.vending", "com.google.android.documentsui", "com.google.android.apps.photos", "org.videolan.vlc"];
            let installed: Vec<&str> = args["packages"].as_array().map(|a| a.iter().filter_map(|p| p.as_str()).filter(|p| present.contains(p)).collect()).unwrap_or_default();
            json!({ "installed": installed, "maker": { "label": "Réglages AYN" } })
        }
        "quickState" => quick(None),
        "consoleState" => console_state(),
        "consolePermission" => {
            if args["kind"] == "bluetooth" {
                CONSOLE.lock().unwrap_or_else(|e| e.into_inner()).2 = true;
            }
            console_state()
        }
        // lumières des sticks : l'interface décide selon l'appareil simulé (AYN)
        "lightsProbe" => json!({ "available": true, "zones": 2 }),
        "lightsSet" => json!({ "zones": 2 }),
        "quickSet" => quick(Some((args["what"].as_str().unwrap_or_default().to_string(), args["value"].as_i64().unwrap_or(0)))),
        "isInstalled" => json!({ "installed": true }),
        "uninstall" => json!({ "installed": true }),
        "updateDir" => json!({ "path": std::env::temp_dir().to_string_lossy() }),
        "installApk" => json!({ "outcome": "failed" }),
        "status" | "request" => json!({ "granted": true, "canAsk": false, "runtime": true, "session": false, "opened": false, "tap": null }),
        "sessionStart" => json!({ "foreground": true }),
        "post" => json!({ "posted": true }),
        "setupStatus" | "openHomeSettings" => setup_status(),
        "requestHome" => {
            HOME.store(true, Ordering::Relaxed);
            setup_status()
        }
        "requestInstall" => {
            INSTALL.store(true, Ordering::Relaxed);
            setup_status()
        }
        _ => return Err(Error::Unsupported),
    })
}

/// Appel du plugin hors Android : simulé dans la version d'essai, refusé sinon.
pub fn call<T: serde::de::DeserializeOwned>(command: &str, args: impl serde::Serialize) -> Result<T> {
    let args = serde_json::to_value(args).unwrap_or(Value::Null);
    let value = simulate(command, args)?;
    serde_json::from_value(value).map_err(|e| Error::Android(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::apps::{Opened, Probe, QuickState, ShortcutStep};

    #[test]
    fn cases_de_l_accueil() {
        let steps = vec![ShortcutStep { kind: "app".into(), value: "com.discord".into() }];
        let o: Opened = call("openSteps", json!({ "steps": steps })).unwrap();
        assert_eq!(o.opened, Some(0));
        let p: Probe = call("probeShortcuts", json!({ "packages": ["com.discord", "com.absente"] })).unwrap();
        assert_eq!(p.installed, vec!["com.discord".to_string()]);
        assert!(p.maker.is_some());
        let q: QuickState = call("quickSet", json!({ "what": "volume", "value": 40 })).unwrap();
        assert_eq!(q.volume, 15);
        assert!(q.can_write_brightness);
    }
}
