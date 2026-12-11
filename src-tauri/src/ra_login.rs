//! Émulateurs connectés à RetroAchievements sans rien taper dans leurs réglages.
//!
//! La clé web de RetroAchievements (`achievements.rs`) ne sert qu'à lire la progression : ce sont
//! les émulateurs qui débloquent les succès, et chacun doit être connecté au compte. iBox demande
//! le mot de passe une seule fois, l'envoie à RetroAchievements (`dorequest.php`, `login2`, comme
//! le font les émulateurs) et ne garde que le **jeton de connexion** rendu, dans le coffre Windows.
//! Le mot de passe n'est jamais enregistré.
//!
//! Avant chaque lancement (`prepare`), le pseudo et le jeton sont écrits dans la configuration de
//! l'émulateur, à l'endroit où il range lui-même sa connexion. Même philosophie que les manettes
//! (`pads`) : un compte déjà connecté dans l'émulateur n'est jamais remplacé, copie de sûreté
//! `<fichier>.ibox-avant-succes` avant la première modification, écriture atomique, rien avant
//! la première ouverture de l'émulateur. Formats relevés dans leur code source (décembre 2026) :
//! - DuckStation : `settings.ini` `[Cheevos]` Enabled, Username, Token **chiffré** (AES-128-CBC,
//!   clé SHA-256 de l'identifiant de la machine, sauf en portable, puis du pseudo, 100 tours de
//!   plus ; `achievements.cpp` `EncryptLoginToken`), LoginTimestamp ;
//! - PCSX2 : `inis/PCSX2.ini` `[Achievements]` Enabled, Username, LoginTimestamp ; jeton en clair
//!   dans `inis/secrets.ini` `[Achievements]` Token ;
//! - Dolphin : `Config/RetroAchievements.ini` `[Achievements]` Enabled, Username, ApiToken ;
//! - PPSSPP : `PSP/SYSTEM/ppsspp.ini` `[Achievements]` AchievementsEnable, AchievementsUserName ;
//!   jeton brut dans `PSP/SYSTEM/ppsspp_retroachievements.dat` ;
//! - RetroArch : `retroarch.cfg` cheevos_enable, cheevos_username, cheevos_token.
//!
//! Sans effet : RPCS3, Cemu, Ryujinx, Eden, Xenia (pas de RetroAchievements).

use crate::metadata::keys;
use crate::pads::{apply_file_as, Outcome, Render};
use crate::smartconfig::adapters::{self, Install};
use crate::smartconfig::cfg::Cfg;
use crate::smartconfig::ini::Ini;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// Entrée du coffre : `pseudo\njeton`.
const VAULT: &str = "retroachievements-emulateurs";
const BACKUP_SUFFIX: &str = ".ibox-avant-succes";

/// Compte prêt à être écrit dans les émulateurs.
#[derive(Debug, Clone, PartialEq)]
pub struct Account {
    pub user: String,
    pub token: String,
}

fn safe(v: &str) -> bool {
    !v.is_empty() && v.len() <= 64 && v.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
}

fn stored() -> Option<Account> {
    let raw = keys::get(VAULT).ok().flatten()?;
    let (user, token) = raw.split_once('\n')?;
    (safe(user) && safe(token)).then(|| Account { user: user.into(), token: token.into() })
}

/// Réponse de `login2` : `{ Success, User, Token }` ou `{ Success: false, Error }`.
fn parse_login(body: &Value) -> Result<Account, String> {
    if body.get("Success").and_then(Value::as_bool) != Some(true) {
        let why = body.get("Error").and_then(Value::as_str).unwrap_or("connexion refusée");
        return Err(format!("RetroAchievements : {why}"));
    }
    let user = body.get("User").and_then(Value::as_str).unwrap_or_default();
    let token = body.get("Token").and_then(Value::as_str).unwrap_or_default();
    if !safe(user) || !safe(token) {
        return Err("Réponse de RetroAchievements inattendue.".into());
    }
    Ok(Account { user: user.into(), token: token.into() })
}

/// Connecte les émulateurs : le mot de passe part une fois chez RetroAchievements, seul le jeton
/// est gardé. Renvoie le pseudo tel que RetroAchievements l'écrit.
#[tauri::command]
pub async fn ra_emulators_login(username: String, password: String) -> Result<String, String> {
    let username = username.trim().to_string();
    if !safe(&username) || password.is_empty() || password.len() > 256 {
        return Err("Pseudo ou mot de passe RetroAchievements invalide.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        // corps `application/x-www-form-urlencoded` (le mot de passe ne part jamais dans l'adresse)
        let form = reqwest::Url::parse_with_params("https://x/", &[("r", "login2"), ("u", username.as_str()), ("p", password.as_str())])
            .map_err(|_| "Pseudo ou mot de passe RetroAchievements invalide.")?
            .query()
            .unwrap_or_default()
            .to_string();
        let body: Value = reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .user_agent(concat!("iBox/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|_| "Connexion indisponible.")?
            .post("https://retroachievements.org/dorequest.php")
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(form)
            .send()
            .and_then(|r| r.json())
            .map_err(|_| "RetroAchievements ne répond pas. Réessayez plus tard.")?;
        let account = parse_login(&body)?;
        keys::set(VAULT, &format!("{}\n{}", account.user, account.token)).map_err(|_| "Coffre Windows indisponible.")?;
        Ok(account.user)
    })
    .await
    .map_err(|_| "Connexion interrompue.".to_string())?
}

/// Pseudo des émulateurs connectés par iBox, ou rien.
#[tauri::command]
pub fn ra_emulators_status() -> Option<String> {
    stored().map(|a| a.user)
}

/// Oublie le jeton (les émulateurs déjà connectés le restent : leur réglage est le leur).
#[tauri::command]
pub fn ra_emulators_logout() -> Result<(), String> {
    keys::delete(VAULT).map_err(|_| "Coffre Windows indisponible.".into())
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn parse_ini(cur: Option<&[u8]>) -> Result<Ini, String> {
    match cur {
        Some(b) => Ini::parse(b),
        None => Ok(Ini::empty_lf()),
    }
}

/// Un pseudo déjà présent = l'émulateur est (ou a été) connecté par le joueur : on n'y touche pas.
fn has_user(ini: &Ini, section: &str, key: &str) -> bool {
    ini.get(section, key).is_some_and(|v| !v.trim().is_empty())
}

// ---------- DuckStation : jeton chiffré ----------

/// Identifiant de la machine tel que DuckStation le lit (`GetLoginEncryptionMachineKey`).
/// Windows : chaîne `MachineGuid` du registre, taille donnée par l'API (zéro final compris).
fn machine_key() -> Vec<u8> {
    #[cfg(windows)]
    {
        use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY};
        let guid: Option<String> = winreg::RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey_with_flags("SOFTWARE\\Microsoft\\Cryptography", KEY_READ | KEY_WOW64_64KEY)
            .and_then(|k| k.get_value("MachineGuid"))
            .ok();
        guid.map(|g| {
            let mut b = g.into_bytes();
            b.push(0);
            b
        })
        .unwrap_or_default()
    }
    #[cfg(not(windows))]
    {
        std::fs::read("/etc/machine-id").unwrap_or_default()
    }
}

/// `EncryptLoginToken` de DuckStation : AES-128-CBC, clé et vecteur tirés du condensé, jeton
/// complété de zéros jusqu'à 16 octets, puis base64.
pub fn duckstation_token(token: &str, user: &str, machine: Option<&[u8]>) -> String {
    use aes::cipher::{BlockCipherEncrypt, KeyInit};
    use base64::Engine;
    let mut h = Sha256::new();
    if let Some(m) = machine {
        h.update(m);
    }
    h.update(user.as_bytes());
    let mut key: [u8; 32] = h.finalize().into();
    for _ in 0..100 {
        key = Sha256::digest(key).into();
    }
    let cipher = aes::Aes128::new_from_slice(&key[..16]).expect("clé de 16 octets");
    let mut data = token.as_bytes().to_vec();
    data.resize(data.len().div_ceil(16).max(1) * 16, 0);
    let mut prev: [u8; 16] = key[16..32].try_into().expect("16 octets");
    for chunk in data.chunks_mut(16) {
        for (b, p) in chunk.iter_mut().zip(prev) {
            *b ^= p;
        }
        let mut block = aes::Block::try_from(&*chunk).expect("bloc de 16 octets");
        cipher.encrypt_block(&mut block);
        chunk.copy_from_slice(&block);
        prev.copy_from_slice(chunk);
    }
    base64::engine::general_purpose::STANDARD.encode(data)
}

pub fn render_duckstation(cur: Option<&[u8]>, a: &Account, machine: Option<&[u8]>, at: u64) -> Render {
    let mut ini = parse_ini(cur)?;
    if has_user(&ini, "Cheevos", "Username") {
        return Ok(None);
    }
    ini.set("Cheevos", "Enabled", "true");
    ini.set("Cheevos", "Username", &a.user);
    ini.set("Cheevos", "Token", &duckstation_token(&a.token, &a.user, machine));
    ini.set("Cheevos", "LoginTimestamp", &at.to_string());
    Ok(Some(ini.to_bytes()))
}

// ---------- PCSX2 ----------

pub fn render_pcsx2(cur: Option<&[u8]>, a: &Account, at: u64) -> Render {
    let mut ini = parse_ini(cur)?;
    if has_user(&ini, "Achievements", "Username") {
        return Ok(None);
    }
    ini.set("Achievements", "Enabled", "true");
    ini.set("Achievements", "Username", &a.user);
    ini.set("Achievements", "LoginTimestamp", &at.to_string());
    Ok(Some(ini.to_bytes()))
}

pub fn render_pcsx2_secrets(cur: Option<&[u8]>, a: &Account) -> Render {
    let mut ini = parse_ini(cur)?;
    ini.set("Achievements", "Token", &a.token);
    Ok(Some(ini.to_bytes()))
}

// ---------- Dolphin ----------

pub fn render_dolphin(cur: Option<&[u8]>, a: &Account) -> Render {
    let mut ini = parse_ini(cur)?;
    if has_user(&ini, "Achievements", "Username") {
        return Ok(None);
    }
    ini.set("Achievements", "Enabled", "True");
    ini.set("Achievements", "Username", &a.user);
    ini.set("Achievements", "ApiToken", &a.token);
    Ok(Some(ini.to_bytes()))
}

// ---------- PPSSPP ----------

pub fn render_ppsspp(cur: Option<&[u8]>, a: &Account) -> Render {
    let mut ini = parse_ini(cur)?;
    if has_user(&ini, "Achievements", "AchievementsUserName") {
        return Ok(None);
    }
    ini.set("Achievements", "AchievementsEnable", "True");
    ini.set("Achievements", "AchievementsUserName", &a.user);
    Ok(Some(ini.to_bytes()))
}

// ---------- RetroArch ----------

pub fn render_retroarch(cur: Option<&[u8]>, a: &Account) -> Render {
    let mut cfg = match cur {
        Some(b) => Cfg::parse(b)?,
        None => return Err("retroarch.cfg absent".into()),
    };
    if cfg.get("cheevos_username").is_some_and(|v| !v.trim().is_empty()) {
        return Ok(None);
    }
    cfg.set("cheevos_enable", "true")?;
    cfg.set("cheevos_username", &a.user)?;
    cfg.set("cheevos_token", &a.token)?;
    Ok(Some(cfg.to_bytes()))
}

/// `retroarch.cfg` à partir du dossier de configuration trouvé par SmartConfig (le dossier des
/// surcharges `config` sous Linux, celui de `retroarch.cfg` sous Windows).
fn retroarch_cfg(root: &Path) -> PathBuf {
    let here = root.join("retroarch.cfg");
    if here.is_file() {
        return here;
    }
    root.parent().map(|p| p.join("retroarch.cfg")).unwrap_or(here)
}

fn write(path: &Path, render: impl FnOnce(Option<&[u8]>) -> Render) -> Outcome {
    apply_file_as(path, BACKUP_SUFFIX, render)
}

/// Écrit la connexion RetroAchievements dans l'émulateur `profile_id` avant un lancement.
/// N'échoue jamais : sans compte relié, ou pour un émulateur non pris en charge, rien n'est fait.
pub fn prepare(profile_id: &str, exe: &Path, version: Option<String>) -> Vec<Outcome> {
    if !matches!(profile_id, "duckstation" | "pcsx2" | "dolphin" | "ppsspp" | "retroarch") {
        return Vec::new();
    }
    let Some(account) = stored() else { return Vec::new() };
    let install = Install { profile_id: profile_id.into(), exe: exe.to_path_buf(), version, core: None };
    let Some(adapter) = adapters::by_id(profile_id) else { return Vec::new() };
    let loc = match crate::smartconfig::platform::locate(adapter.as_ref(), &install) {
        Ok(l) => l,
        Err(e) => return vec![Outcome::Skipped(e)],
    };
    let root = loc.config_root;
    let at = now();
    let opened = |p: &Path| p.is_file();
    match profile_id {
        "duckstation" => {
            let path = root.join("settings.ini");
            if !opened(&path) {
                return vec![Outcome::Skipped("DuckStation pas encore ouvert une fois".into())];
            }
            // portable : DuckStation n'utilise pas l'identifiant de la machine
            let machine = (!loc.portable).then(machine_key);
            vec![write(&path, |cur| render_duckstation(cur, &account, machine.as_deref(), at))]
        }
        "pcsx2" => {
            let inis = root.join("inis");
            let main = inis.join("PCSX2.ini");
            if !opened(&main) {
                return vec![Outcome::Skipped("PCSX2 pas encore ouvert une fois".into())];
            }
            let already = std::fs::read(&main).ok().and_then(|b| Ini::parse(&b).ok()).is_some_and(|i| has_user(&i, "Achievements", "Username"));
            if already {
                return vec![Outcome::AlreadyMapped(main)];
            }
            // le jeton d'abord : PCSX2 ne tente la connexion que s'il trouve le pseudo
            let secrets = write(&inis.join("secrets.ini"), |cur| render_pcsx2_secrets(cur, &account));
            if matches!(secrets, Outcome::Skipped(_)) {
                return vec![secrets];
            }
            vec![secrets, write(&main, |cur| render_pcsx2(cur, &account, at))]
        }
        "dolphin" => {
            let config = root.join("Config");
            if !config.is_dir() {
                return vec![Outcome::Skipped("Dolphin pas encore ouvert une fois".into())];
            }
            prepare_dolphin(&config, &account)
        }
        "ppsspp" => {
            let system = crate::smartconfig::adapters::ppsspp::system_dir(&root);
            prepare_ppsspp(&system, &account)
        }
        _ => vec![write(&retroarch_cfg(&root), |cur| render_retroarch(cur, &account))],
    }
}

/// Compte relié dans iBox (aussi lu par la préparation Android, `android_emu_config`).
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn account() -> Option<Account> {
    stored()
}

/// Dolphin : `Config/RetroAchievements.ini` (dossier `Config` déjà créé par Dolphin).
pub fn prepare_dolphin(config: &Path, account: &Account) -> Vec<Outcome> {
    vec![write(&config.join("RetroAchievements.ini"), |cur| render_dolphin(cur, account))]
}

/// PPSSPP : `PSP/SYSTEM` (ppsspp.ini déjà créé par PPSSPP) ; le jeton dans son fichier à part.
pub fn prepare_ppsspp(system: &Path, account: &Account) -> Vec<Outcome> {
    let ini = system.join("ppsspp.ini");
    if !ini.is_file() {
        return vec![Outcome::Skipped("PPSSPP pas encore ouvert une fois".into())];
    }
    let already = std::fs::read(&ini).ok().and_then(|b| Ini::parse(&b).ok()).is_some_and(|i| has_user(&i, "Achievements", "AchievementsUserName"));
    if already {
        return vec![Outcome::AlreadyMapped(ini)];
    }
    let secret = system.join("ppsspp_retroachievements.dat");
    let token = account.token.clone();
    let first = write(&secret, move |_| Ok(Some(token.into_bytes())));
    if matches!(first, Outcome::Skipped(_)) {
        return vec![first];
    }
    vec![first, write(&ini, |cur| render_ppsspp(cur, account))]
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn acc() -> Account {
        Account { user: "Joueur".into(), token: "AbCdEf0123456789".into() }
    }

    fn text(r: Render) -> String {
        String::from_utf8(r.unwrap().expect("contenu écrit")).unwrap()
    }

    #[test]
    fn reponse_de_connexion() {
        let ok = parse_login(&json!({ "Success": true, "User": "Joueur", "Token": "abc123" })).unwrap();
        assert_eq!(ok, Account { user: "Joueur".into(), token: "abc123".into() });
        let err = parse_login(&json!({ "Success": false, "Error": "Invalid User/Password combination." })).unwrap_err();
        assert!(err.contains("Invalid User/Password"), "{err}");
        assert!(parse_login(&json!({ "Success": true, "User": "a b", "Token": "x" })).is_err());
    }

    #[test]
    fn jeton_duckstation_dechiffrable() {
        use aes::cipher::{BlockCipherDecrypt, KeyInit};
        use base64::Engine;
        let enc = duckstation_token("AbCdEf0123456789", "Joueur", None);
        let data = base64::engine::general_purpose::STANDARD.decode(enc).unwrap();
        assert_eq!(data.len(), 16);
        // déchiffrement comme `DecryptLoginToken` (portable : pseudo seul)
        let mut key: [u8; 32] = Sha256::digest(b"Joueur").into();
        for _ in 0..100 {
            key = Sha256::digest(key).into();
        }
        let cipher = aes::Aes128::new_from_slice(&key[..16]).unwrap();
        let mut block = aes::Block::try_from(&data[..]).unwrap();
        cipher.decrypt_block(&mut block);
        let plain: Vec<u8> = block.iter().zip(&key[16..32]).map(|(b, k)| b ^ k).collect();
        assert_eq!(plain, b"AbCdEf0123456789");
        // un jeton plus court est complété de zéros ; l'identifiant de la machine change la clé
        assert_eq!(base64::engine::general_purpose::STANDARD.decode(duckstation_token("abc", "Joueur", None)).unwrap().len(), 16);
        assert_ne!(duckstation_token("abc", "Joueur", None), duckstation_token("abc", "Joueur", Some(b"guid\0")));
    }

    #[test]
    fn duckstation_ecrit_puis_respecte_un_compte_existant() {
        let out = text(render_duckstation(Some(b"[Main]\nSettingsVersion = 3\n"), &acc(), None, 1700000000));
        assert!(out.contains("[Cheevos]\nEnabled = true\nUsername = Joueur\nToken = "), "{out}");
        assert!(out.contains("LoginTimestamp = 1700000000"));
        assert!(out.starts_with("[Main]\nSettingsVersion = 3\n"));
        assert_eq!(render_duckstation(Some(b"[Cheevos]\nUsername = Autre\n"), &acc(), None, 0), Ok(None));
    }

    #[test]
    fn pcsx2_dolphin_ppsspp() {
        let p = text(render_pcsx2(Some(b"[UI]\nTheme = dark\n"), &acc(), 5));
        assert!(p.contains("[Achievements]\nEnabled = true\nUsername = Joueur\nLoginTimestamp = 5"), "{p}");
        assert!(text(render_pcsx2_secrets(None, &acc())).contains("[Achievements]\nToken = AbCdEf0123456789"));
        assert_eq!(render_pcsx2(Some(b"[Achievements]\nUsername = Autre\n"), &acc(), 5), Ok(None));
        let d = text(render_dolphin(None, &acc()));
        assert!(d.contains("[Achievements]\nEnabled = True\nUsername = Joueur\nApiToken = AbCdEf0123456789"), "{d}");
        assert_eq!(render_dolphin(Some(b"[Achievements]\nUsername = Autre\n"), &acc()), Ok(None));
        let s = text(render_ppsspp(Some(b"[General]\nLanguage = fr_FR\n"), &acc()));
        assert!(s.contains("AchievementsEnable = True\nAchievementsUserName = Joueur"), "{s}");
    }

    #[test]
    fn retroarch() {
        let r = text(render_retroarch(Some(b"video_fullscreen = \"true\"\ncheevos_username = \"\"\n"), &acc()));
        assert!(r.contains("cheevos_enable = \"true\""));
        assert!(r.contains("cheevos_username = \"Joueur\""));
        assert!(r.contains("cheevos_token = \"AbCdEf0123456789\""));
        assert_eq!(render_retroarch(Some(b"cheevos_username = \"Autre\"\n"), &acc()), Ok(None));
        assert!(render_retroarch(None, &acc()).is_err());
    }

    #[test]
    fn rien_pour_les_emulateurs_sans_succes() {
        let exe = Path::new("C:/x/rpcs3.exe");
        assert!(prepare("rpcs3", exe, None).is_empty());
        assert!(prepare("cemu", exe, None).is_empty());
    }
}
