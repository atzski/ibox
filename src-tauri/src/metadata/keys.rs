//! Clés API dans le coffre du système (jamais dans la base, ni dans les réglages, ni dans le
//! code). L'interface ne relit jamais une clé : elle sait seulement si une clé est enregistrée,
//! et où elles sont rangées (`storage`, pour dire la vérité dans Paramètres).
//!
//! - **Windows** : Gestionnaire d'identifiants. Certains PC refusent l'écriture « Enterprise »
//!   (Windows error code 8, profils itinérants, stratégies de domaine, coffre abîmé). On réessaie
//!   alors en persistance locale, puis, en dernier recours, dans un fichier chiffré par DPAPI
//!   (lisible uniquement par ce compte Windows sur ce PC).
//! - **Linux de bureau** : trousseau du système par Secret Service (GNOME Keyring, KWallet), s'il
//!   répond dans les 3 s. **Pas sur SteamOS** (Steam Deck et dérivés) : en Mode Jeu le trousseau
//!   n'est pas déverrouillé et sa demande de mot de passe resterait invisible derrière gamescope ;
//!   une clé enregistrée en Mode Bureau y disparaîtrait. Les clés y restent dans le dossier de
//!   secours, un fichier par clé, **non chiffré** mais lisible par ce seul utilisateur (droits
//!   0600, dossier 0700), comme Steam. docs/STEAMDECK.md §12 (D4), docs/HANDHELD.md §7.
//! - **Android** : magasin natif (SharedPreferences chiffrées par une clé du Keystore).
//!
//! Une clé restée dans le dossier de secours passe dans le coffre du système à sa première
//! lecture, dès que ce coffre fonctionne.

use super::{MetaError, Result};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Once, OnceLock};

// version d'essai Android (`--features essai`) : coffre à part, la session iNetbox et les clés de
// l'iBox installé restent intactes
#[cfg(not(feature = "essai"))]
const SERVICE: &str = "iBox";
#[cfg(feature = "essai")]
const SERVICE: &str = "iBox Essai Android";
static INIT: Once = Once::new();
static FALLBACK_DIR: OnceLock<PathBuf> = OnceLock::new();
/// Un coffre du système est en place (sinon : dossier de secours seulement).
static NATIVE: AtomicBool = AtomicBool::new(false);

/// Où les clés sont rangées, pour le texte de Paramètres.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Storage {
    /// Gestionnaire d'identifiants de Windows (ou fichier chiffré par DPAPI).
    Windows,
    /// Trousseau du système : Secret Service (Linux) ou Keystore (Android).
    System,
    /// Fichier lisible par ce seul utilisateur, non chiffré (SteamOS, Linux sans trousseau).
    File,
}

pub fn storage() -> Storage {
    init();
    if cfg!(windows) {
        Storage::Windows
    } else if NATIVE.load(Ordering::SeqCst) {
        Storage::System
    } else {
        Storage::File
    }
}

fn init() {
    INIT.call_once(|| {
        #[cfg(windows)]
        if let Ok(store) = windows_native_keyring_store::Store::new() {
            keyring_core::set_default_store(store);
            NATIVE.store(true, Ordering::SeqCst);
        }
        #[cfg(target_os = "linux")]
        if secret_service_wanted(|k| std::env::var(k).ok().filter(|v| !v.is_empty()), &std::fs::read_to_string("/etc/os-release").unwrap_or_default())
            && crate::platform::current().steam_deck.is_none()
        {
            // D-Bus peut faire attendre jusqu'à 25 s un service absent : 3 s au plus, puis secours
            let (tx, rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let _ = tx.send(zbus_secret_service_keyring_store::Store::new());
            });
            match rx.recv_timeout(std::time::Duration::from_secs(3)) {
                Ok(Ok(store)) => {
                    keyring_core::set_default_store(store);
                    NATIVE.store(true, Ordering::SeqCst);
                }
                Ok(Err(e)) => eprintln!("iBox : trousseau du système indisponible ({e}), clés dans le dossier de secours"),
                Err(_) => eprintln!("iBox : le trousseau du système ne répond pas, clés dans le dossier de secours"),
            }
        }
        #[cfg(target_os = "android")]
        match std::panic::catch_unwind(android_native_keyring_store::Store::new) {
            Ok(Ok(store)) => {
                keyring_core::set_default_store(store);
                NATIVE.store(true, Ordering::SeqCst);
            }
            Ok(Err(e)) => eprintln!("iBox : Keystore indisponible ({e}), clés dans le dossier de secours"),
            Err(_) => eprintln!("iBox : Keystore indisponible, clés dans le dossier de secours"),
        }
    });
}

/// Linux : trousseau Secret Service voulu ? Non sous SteamOS et ses dérivés (Mode Jeu comme Mode
/// Bureau, pour que les clés soient les mêmes dans les deux), ni sous gamescope.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn secret_service_wanted(var: impl Fn(&str) -> Option<String>, os_release: &str) -> bool {
    if crate::platform::game_mode_from(&var) || crate::platform::handheld_from(&var) {
        return false;
    }
    let steamos = os_release.lines().filter_map(|l| l.split_once('=')).any(|(k, v)| {
        let v = v.trim().trim_matches('"').to_ascii_lowercase();
        match k.trim() {
            "ID" | "ID_LIKE" => v.split_whitespace().any(|id| matches!(id, "steamos" | "holoiso" | "chimeraos")),
            "VARIANT_ID" => v.contains("deck"),
            _ => false,
        }
    });
    !steamos
}

/// Dossier du coffre de secours (appelé une fois au démarrage).
pub fn set_fallback_dir(dir: PathBuf) {
    let _ = FALLBACK_DIR.set(dir);
}

fn entry(provider: &str) -> Result<keyring_core::Entry> {
    init();
    keyring_core::Entry::new(SERVICE, provider).map_err(|e| MetaError::Vault(e.to_string()))
}

fn local_entry(provider: &str) -> Result<keyring_core::Entry> {
    init();
    let mods = HashMap::from([("persistence", "Local")]);
    keyring_core::Entry::new_with_modifiers(SERVICE, provider, &mods).map_err(|e| MetaError::Vault(e.to_string()))
}

pub fn set(provider: &str, secret: &str) -> Result<()> {
    let first = match entry(provider).and_then(|e| e.set_password(secret).map_err(|e| MetaError::Vault(e.to_string()))) {
        Ok(()) => return Ok(fallback::remove(provider)),
        Err(e) => e,
    };
    if cfg!(windows) {
        if let Ok(e) = local_entry(provider) {
            if e.set_password(secret).is_ok() {
                fallback::remove(provider);
                return Ok(());
            }
        }
    }
    if NATIVE.load(Ordering::SeqCst) {
        eprintln!("iBox : coffre du système indisponible ({first}), dossier de secours utilisé");
    }
    fallback::write(provider, secret).map_err(|e| MetaError::Vault(format!("{first} ; secours : {e}")))
}

pub fn get(provider: &str) -> Result<Option<String>> {
    let native = entry(provider).and_then(|e| match e.get_password() {
        Ok(s) => Ok(Some(s)),
        Err(keyring_core::Error::NoEntry) => Ok(None),
        Err(e) => Err(MetaError::Vault(e.to_string())),
    });
    match native {
        Ok(Some(s)) => Ok(Some(s)),
        Ok(None) => Ok(fallback::read(provider).inspect(|s| migrate(provider, s))),
        Err(e) => match fallback::read(provider) {
            Some(s) => Ok(Some(s)),
            None if fallback::available() => Ok(None),
            None => Err(e),
        },
    }
}

/// Clé restée dans le dossier de secours alors que le coffre du système répond : elle y passe
/// (hors Windows, où le secours ne sert que quand le coffre a refusé l'écriture).
fn migrate(provider: &str, secret: &str) {
    if cfg!(windows) || !NATIVE.load(Ordering::SeqCst) {
        return;
    }
    if entry(provider).and_then(|e| e.set_password(secret).map_err(|e| MetaError::Vault(e.to_string()))).is_ok() {
        fallback::remove(provider);
    }
}

pub fn delete(provider: &str) -> Result<()> {
    fallback::remove(provider);
    let entry = match entry(provider) {
        Ok(e) => e,
        // aucun coffre du système : la clé n'était que dans le dossier de secours
        Err(_) if !NATIVE.load(Ordering::SeqCst) => return Ok(()),
        Err(e) => return Err(e),
    };
    match entry.delete_credential() {
        Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
        Err(e) => Err(MetaError::Vault(e.to_string())),
    }
}

pub fn has(provider: &str) -> bool {
    matches!(get(provider), Ok(Some(_)))
}

#[cfg(test)]
mod tests {
    use super::secret_service_wanted;

    #[test]
    fn trousseau_du_systeme_hors_steamos() {
        let none = |_: &str| None;
        assert!(secret_service_wanted(none, "ID=ubuntu\nID_LIKE=debian\n"));
        assert!(secret_service_wanted(none, "ID=fedora\n"));
        assert!(secret_service_wanted(none, ""));
        // SteamOS, ses dérivés et les images « deck » : fichier de secours, Mode Bureau compris
        assert!(!secret_service_wanted(none, "NAME=\"SteamOS\"\nID=steamos\nID_LIKE=arch\n"));
        assert!(!secret_service_wanted(none, "ID=holoiso\nID_LIKE=\"arch steamos\"\n"));
        assert!(!secret_service_wanted(none, "ID=bazzite\nVARIANT_ID=bazzite-deck\n"));
        // lancé par Steam sur une console portable, ou sous gamescope
        assert!(!secret_service_wanted(|k| (k == "SteamDeck").then(|| "1".into()), "ID=arch\n"));
        assert!(!secret_service_wanted(|k| (k == "XDG_CURRENT_DESKTOP").then(|| "gamescope".into()), "ID=arch\n"));
    }
}

/// Coffre de secours : un fichier par clé, chiffré par DPAPI (portée utilisateur).
mod fallback {
    use super::FALLBACK_DIR;
    use std::path::PathBuf;

    pub fn available() -> bool {
        FALLBACK_DIR.get().is_some()
    }

    fn path(provider: &str) -> Option<PathBuf> {
        let safe: String = provider.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '_' }).collect();
        FALLBACK_DIR.get().map(|d| d.join(format!("{safe}.bin")))
    }

    pub fn write(provider: &str, secret: &str) -> Result<(), String> {
        let path = path(provider).ok_or("dossier de secours inconnu")?;
        let data = dpapi::protect(secret.as_bytes())?;
        if let Some(dir) = path.parent() { std::fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
        write_private(&path, &data)
    }

    /// Écrit le fichier lisible par ce seul utilisateur (Linux : 0600 dès la création, dossier 0700).
    fn write_private(path: &std::path::Path, data: &[u8]) -> Result<(), String> {
        #[cfg(unix)]
        {
            use std::io::Write;
            use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
            if let Some(dir) = path.parent() {
                let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
            }
            let tmp = path.with_extension("tmp");
            let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&tmp).map_err(|e| e.to_string())?;
            f.write_all(data).map_err(|e| e.to_string())?;
            f.sync_all().map_err(|e| e.to_string())?;
            std::fs::rename(&tmp, path).map_err(|e| e.to_string())
        }
        #[cfg(not(unix))]
        {
            std::fs::write(path, data).map_err(|e| e.to_string())
        }
    }

    pub fn read(provider: &str) -> Option<String> {
        let data = std::fs::read(path(provider)?).ok()?;
        String::from_utf8(dpapi::unprotect(&data).ok()?).ok()
    }

    pub fn remove(provider: &str) {
        if let Some(p) = path(provider) { let _ = std::fs::remove_file(p); }
    }

    #[cfg(windows)]
    mod dpapi {
        use windows_sys::Win32::Foundation::{LocalFree, GetLastError};
        use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN};

        fn run(input: &[u8], protect: bool) -> Result<Vec<u8>, String> {
            let mut inp = CRYPT_INTEGER_BLOB { cbData: input.len() as u32, pbData: input.as_ptr() as *mut u8 };
            let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
            let ok = unsafe {
                if protect {
                    CryptProtectData(&mut inp, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
                } else {
                    CryptUnprotectData(&mut inp, std::ptr::null_mut(), std::ptr::null(), std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
                }
            };
            if ok == 0 {
                return Err(format!("DPAPI : erreur Windows {}", unsafe { GetLastError() }));
            }
            let bytes = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
            unsafe { LocalFree(out.pbData as _) };
            Ok(bytes)
        }

        pub fn protect(data: &[u8]) -> Result<Vec<u8>, String> { run(data, true) }
        pub fn unprotect(data: &[u8]) -> Result<Vec<u8>, String> { run(data, false) }
    }

    /// Linux : pas de chiffrement de session comparable à DPAPI ; la protection est celle des
    /// droits du fichier (`write_private`).
    #[cfg(not(windows))]
    mod dpapi {
        pub fn protect(data: &[u8]) -> Result<Vec<u8>, String> { Ok(data.to_vec()) }
        pub fn unprotect(data: &[u8]) -> Result<Vec<u8>, String> { Ok(data.to_vec()) }
    }

    #[cfg(all(test, unix))]
    #[test]
    fn fichier_prive_sous_linux() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("coffre").join("cle.bin");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        write_private(&path, b"secret").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"secret");
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(std::fs::metadata(path.parent().unwrap()).unwrap().permissions().mode() & 0o777, 0o700);
    }

    #[cfg(all(test, windows))]
    #[test]
    fn dpapi_aller_retour() {
        let secret = "clé-test-123";
        let enc = dpapi::protect(secret.as_bytes()).unwrap();
        assert_ne!(enc, secret.as_bytes());
        assert_eq!(dpapi::unprotect(&enc).unwrap(), secret.as_bytes());
    }
}
