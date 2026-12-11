//! Serveurs recréés : le jeu en ligne d'origine d'un jeu, rendu par des bénévoles (PS Rewired, RPCN…), réglé et
//! lancé par iBox (`docs/online-multiplayer/EMULATEURS.md` §4.7). Pas de salon : chacun rejoint les serveurs
//! depuis le menu en ligne du jeu, comme sur la vraie console.
//!
//! - PSP, PPSSPP 1.19 et plus : mode infrastructure (`[Network] EnableWlan`, `InfrastructureAutoDNS`), le
//!   serveur de chaque jeu étant choisi par PPSSPP d'après `infra-dns.json`. Réglages posés pour la partie,
//!   remis à la fin (`ppsspp::prepare_values`, comme le jeu ad hoc).
//! - PS3, RPCS3 : RPCN [V `rpcs3/Emu/NP/rpcn_config.cpp`, `Emu/system_config.h`]. Compte dans `rpcn.yml`
//!   (`NPID`, `Password`, `Token`), créé une fois dans RPCS3 (e-mail exigé par RPCN) ; iBox pose pour la partie
//!   `Net: Internet enabled: Connected` et `PSN status: RPCN` dans la configuration du jeu
//!   (`custom_configs/config_<TITLE_ID>.yml`) ou, à défaut, dans `config.yml`, puis remet le fichier.
//! - Dreamcast, Flycast 2.5+ : DCNet, VPN gratuit tenu par l'auteur de Flycast [V `core/cfg/option.cpp`,
//!   `core/network/netservice.cpp`, `core/cfg/cl.cpp`] : `-config network:Enable=yes,network:DCNet=yes`,
//!   réglages transitoires jamais enregistrés dans `emu.cfg`.
//! - DS, melonDS : WiiLink WFC, DNS posé dans `wfcsettings.bin` pour la partie (`ds_wfc.rs`).
//! - Xbox, xemu : Insignia (Xbox Live recréé). Compte et disque de configuration se font une fois sur
//!   insignia.live (assistant) ; iBox lance xemu avec le réseau NAT par une copie de `xemu.toml`
//!   (`-config_path`), le fichier du joueur reste intact.
//! - PS2, PCSX2 : adaptateur réseau (DEV9) [V `pcsx2/Config.h`, `DEV9/sockets.cpp`, `DHCP_Server.cpp`] en
//!   `Sockets` (sans pilote), DHCP de PCSX2 qui donne au jeu le DNS de PS Rewired (`ModeDNS1 = Manual`) ;
//!   clés de `inis/PCSX2.ini` posées pour la partie, puis remises.

use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::Serialize;

use super::{ds_wfc, ppsspp, wiimmfi};
use crate::launcher::repo::{self, LaunchPlan};

/// Service de serveurs recréés d'un jeu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Service {
    PpssppInfra,
    Rpcn,
    Ps2Rewired,
    Wiimmfi,
    Dcnet,
    DsWfc,
    Insignia,
}

/// Ce qui empêche de jouer sur les serveurs (code, valeur attendue, valeur trouvée).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ServersProblem {
    pub code: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual: Option<String>,
}

impl ServersProblem {
    fn new(code: &'static str) -> Self {
        ServersProblem { code, expected: None, actual: None }
    }
}

/// Réponse de `netplay_servers_support` : le jeu peut-il jouer sur des serveurs recréés, et sinon pourquoi.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServersInfo {
    pub service: Service,
    /// Nom du jeu dans la liste du service.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub listed_as: Option<String>,
    /// Groupe qui tient le serveur recréé (remerciements affichés).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub credits: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<ServersProblem>,
    /// Première fois : iBox doit d'abord préparer quelque chose (copie Wiimmfi de l'image).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub first_time: bool,
}

fn version_text((a, b, c): (u32, u32, u32)) -> String {
    if c == 0 { format!("{a}.{b}") } else { format!("{a}.{b}.{c}") }
}

/// Identifiant du disque PSP (`ULUS10391`) du jeu.
fn psp_disc_id(game: &Path) -> Option<String> {
    ppsspp::game_fingerprint(game)?.data?.split(' ').next().map(str::to_string)
}

/// Service du jeu de `plan`, s'il en a un.
pub fn support_of(conn: &Connection, plan: &LaunchPlan) -> Option<ServersInfo> {
    if plan.profile_id == ppsspp::PROFILE && plan.platform_id == "psp" {
        let exe = PathBuf::from(&plan.exe);
        let id = psp_disc_id(Path::new(&plan.game_path))?;
        let game = ppsspp::infra_game(&exe, &id)?;
        let version = ppsspp::ppsspp_version(conn, plan.emulator_id, &exe);
        let problem = match version.as_deref().and_then(ppsspp::parse_version) {
            Some(v) if v < ppsspp::INFRA_MIN_VERSION => Some(ServersProblem {
                code: "EMU_TOO_OLD",
                expected: Some(version_text(ppsspp::INFRA_MIN_VERSION)),
                actual: version,
            }),
            _ if !exe.is_file() => Some(ServersProblem::new("EMU_MISSING")),
            _ => None,
        };
        return Some(ServersInfo { service: Service::PpssppInfra, listed_as: Some(game.name), credits: game.credits, problem, first_time: false });
    }
    if plan.profile_id == RPCS3 && plan.platform_id == "ps3" {
        return Some(rpcn_support(plan));
    }
    if plan.profile_id == PCSX2 && plan.platform_id == "ps2" && ps_rewired(&plan.title) {
        let exe = PathBuf::from(&plan.exe);
        let problem = if !exe.is_file() {
            Some(ServersProblem::new("EMU_MISSING"))
        } else if pcsx2_ini(&exe).is_none() {
            Some(ServersProblem::new("CONFIG_MISSING"))
        } else {
            None
        };
        return Some(ServersInfo { service: Service::Ps2Rewired, listed_as: None, credits: Some("PS Rewired".into()), problem, first_time: false });
    }
    if plan.profile_id == "xemu" && plan.platform_id == "xbox" {
        let exe = PathBuf::from(&plan.exe);
        let problem = if !exe.is_file() {
            Some(ServersProblem::new("EMU_MISSING"))
        } else if super::engines::xemu_config(&exe).is_none() {
            Some(ServersProblem::new("CONFIG_MISSING"))
        } else {
            None
        };
        return Some(ServersInfo { service: Service::Insignia, listed_as: None, credits: Some("Insignia".into()), problem, first_time: false });
    }
    if plan.profile_id == "melonds" && plan.platform_id == "ds" && ds_wfc_game(&plan.title) {
        let exe = PathBuf::from(&plan.exe);
        let toml = crate::dual_screen::melonds_config_path(&exe);
        let problem = if !exe.is_file() {
            Some(ServersProblem::new("EMU_MISSING"))
        } else {
            match toml.and_then(|p| std::fs::read_to_string(p).ok()) {
                None => Some(ServersProblem::new("CONFIG_MISSING")),
                Some(t) if !ds_wfc::builtin_firmware(&t) => Some(ServersProblem::new("EXTERNAL_FIRMWARE")),
                Some(_) => None,
            }
        };
        return Some(ServersInfo { service: Service::DsWfc, listed_as: None, credits: Some("WiiLink WFC".into()), problem, first_time: false });
    }
    if plan.profile_id == "flycast" && plan.platform_id == "dreamcast" && dcnet_game(&plan.title) {
        let exe = PathBuf::from(&plan.exe);
        let problem = if !exe.is_file() {
            Some(ServersProblem::new("EMU_MISSING"))
        } else {
            match super::engines::version(conn, plan.emulator_id, &exe) {
                Some(v) if ppsspp::parse_version(&v).is_some_and(|t| t < DCNET_MIN_VERSION) => {
                    Some(ServersProblem { code: "EMU_TOO_OLD", expected: Some(version_text(DCNET_MIN_VERSION)), actual: Some(v) })
                }
                _ => None,
            }
        };
        return Some(ServersInfo { service: Service::Dcnet, listed_as: None, credits: Some("DCNet".into()), problem, first_time: false });
    }
    if plan.profile_id == "dolphin" && plan.platform_id == "wii" {
        let id6 = wii_id(conn, plan.game_id)?;
        let name = wiimmfi::game(&id6)?;
        let exe = PathBuf::from(&plan.exe);
        let source = Path::new(&plan.game_path);
        let problem = if !exe.is_file() {
            Some(ServersProblem::new("EMU_MISSING"))
        } else if wiimmfi::needs_conversion(source) && wiimmfi::dolphin_tool(&exe).is_none() {
            Some(ServersProblem::new("TOOL_MISSING"))
        } else {
            None
        };
        let first_time = data_dir_hint().map_or(true, |d| wiimmfi::ready_copy(&d, &id6, source).is_none());
        return Some(ServersInfo { service: Service::Wiimmfi, listed_as: Some(name.into()), credits: Some("Wiimmfi".into()), problem, first_time });
    }
    None
}

// ---- RPCS3 : RPCN ----

/// Profil d'émulateur iBox de RPCS3.
pub const RPCS3: &str = "rpcs3";

/// Clés de la section `Net` posées pour la partie.
pub const RPCN_KEYS: [(&str, &str); 2] = [("Internet enabled", "Connected"), ("PSN status", "RPCN")];

/// Valeur d'une clé du premier niveau d'un `rpcn.yml` (`NPID: Lea`, guillemets retirés).
fn top_value(yaml: &str, key: &str) -> Option<String> {
    yaml.lines().find_map(|l| {
        let (k, v) = l.split_once(':')?;
        (!l.starts_with([' ', '\t']) && k.trim() == key).then(|| v.trim().trim_matches(|c| c == '"' || c == '\'').to_string())
    })
}

/// Compte RPCN rempli dans RPCS3 (`NPID`, `Password` et `Token`) : son NPID, sinon `None`.
pub fn rpcn_account(rpcn_yml: &str) -> Option<String> {
    let npid = top_value(rpcn_yml, "NPID").filter(|v| !v.is_empty())?;
    let complete = ["Password", "Token"].iter().all(|k| top_value(rpcn_yml, k).is_some_and(|v| !v.is_empty()));
    complete.then_some(npid)
}

/// Dossier de configuration de RPCS3 (`config.yml`, `rpcn.yml`, `custom_configs`).
fn rpcs3_config_dir(exe: &Path) -> Option<PathBuf> {
    let adapter = crate::smartconfig::adapters::by_id(RPCS3)?;
    let install = crate::smartconfig::adapters::Install { profile_id: RPCS3.into(), exe: exe.to_path_buf(), version: None, core: None };
    crate::smartconfig::platform::locate(adapter.as_ref(), &install).ok().map(|l| l.config_root)
}

/// Fichier où poser les clés : configuration du jeu si elle existe, sinon la configuration générale.
fn rpcs3_target(config: &Path, title: Option<&str>) -> PathBuf {
    let custom = title.map(|t| config.join("custom_configs").join(format!("config_{t}.yml")));
    custom.filter(|p| p.is_file()).unwrap_or_else(|| config.join("config.yml"))
}

/// Texte du fichier avec RPCN activé ; `None` si le fichier n'a pas la forme attendue.
pub fn rpcn_enabled(yaml: &str) -> Option<String> {
    let mut doc = crate::smartconfig::yaml::Yaml::parse(yaml.as_bytes()).ok()?;
    for (k, v) in RPCN_KEYS {
        doc.set("Net", k, v).ok()?;
    }
    String::from_utf8(doc.to_bytes()).ok()
}

/// Réglages d'avant la partie, gardés sur disque pour être remis.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
pub struct Rpcs3Restore {
    pub path: PathBuf,
    pub original: String,
    pub written: String,
}

/// Remet le fichier d'avant la partie ; s'il a changé entre-temps (réglage modifié dans RPCS3), seules les
/// clés `Net` reprennent leur valeur d'avant.
pub fn rpcs3_put_back(r: &Rpcs3Restore) {
    let Ok(now) = std::fs::read_to_string(&r.path) else { return };
    if now == r.original {
        return;
    }
    let text = if now == r.written {
        Some(r.original.clone())
    } else {
        let before = crate::smartconfig::yaml::Yaml::parse(r.original.as_bytes()).ok();
        crate::smartconfig::yaml::Yaml::parse(now.as_bytes()).ok().and_then(|mut doc| {
            for (k, _) in RPCN_KEYS {
                let old = before.as_ref().and_then(|b| b.get("Net", k)).unwrap_or_else(|| "Disconnected".into());
                doc.set("Net", k, &old).ok()?;
            }
            String::from_utf8(doc.to_bytes()).ok()
        })
    };
    if let Some(t) = text {
        let _ = std::fs::write(&r.path, t);
    }
}

fn rpcs3_pending(data_dir: &Path) -> PathBuf {
    data_dir.join("rpcs3-servers-restore.json")
}

/// Jeu PS3 lancé par RPCS3 : RPCN, compte prêt ou non.
fn rpcn_support(plan: &LaunchPlan) -> ServersInfo {
    let exe = PathBuf::from(&plan.exe);
    let info = |problem: Option<ServersProblem>| ServersInfo { service: Service::Rpcn, listed_as: None, credits: Some("RPCN".into()), problem, first_time: false };
    if !exe.is_file() {
        return info(Some(ServersProblem::new("EMU_MISSING")));
    }
    let Some(config) = rpcs3_config_dir(&exe) else { return info(Some(ServersProblem::new("CONFIG_MISSING"))) };
    match std::fs::read_to_string(config.join("rpcn.yml")).ok().as_deref().and_then(rpcn_account) {
        Some(npid) => ServersInfo { listed_as: Some(npid), ..info(None) },
        None => info(Some(ServersProblem::new("RPCN_ACCOUNT"))),
    }
}

/// Identifiant Wii du jeu (`RMCP01`).
fn wii_id(conn: &Connection, game_id: i64) -> Option<String> {
    let serial: Option<String> = conn.query_row("SELECT serial FROM games WHERE id = ?1", [game_id], |r| r.get(0)).ok().flatten();
    serial.map(|s| s.trim().to_ascii_uppercase()).filter(|s| s.len() == 6)
}

/// Dossier de données d'iBox, connu après `set_data_dir` (démarrage) : sert à savoir si la copie Wiimmfi existe.
static DATA_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

pub fn set_data_dir(dir: &Path) {
    let _ = DATA_DIR.set(dir.to_path_buf());
}

fn data_dir_hint() -> Option<PathBuf> {
    DATA_DIR.get().cloned()
}

/// Clé du jeu pour son service : identifiant Wii (`RMCP01`) d'un jeu Wiimmfi, sinon identifiant PS3 (`BLUS30443`).
pub fn game_key(conn: &Connection, game_id: i64) -> Option<String> {
    if let Some(id) = wii_id(conn, game_id).filter(|id| wiimmfi::game(id).is_some()) {
        return Some(id);
    }
    let serial: Option<String> = conn.query_row("SELECT serial FROM games WHERE id = ?1", [game_id], |r| r.get(0)).ok().flatten();
    serial.as_deref().and_then(crate::smartconfig::adapters::rpcs3::title_id)
}

// ---- Flycast : DCNet ----

/// Version de Flycast qui apporte DCNet (notes de version 2.5).
pub const DCNET_MIN_VERSION: (u32, u32, u32) = (2, 5, 0);

/// Jeux Dreamcast en ligne par DCNet (wiki DCNet, mars 2025), en début de titre normalisé.
pub const DCNET_GAMES: &[&str] = &[
    "4x4 evolution", "chuchu rocket", "chu chu rocket", "dee dee planet", "internet game pack", "monaco racing simulation 2",
    "monaco grand prix", "nba 2k1", "nba 2k2", "ncaa college football 2k2", "ncaa 2k2", "nfl 2k1", "nfl 2k2", "ooga booga",
    "pba tour bowling 2001", "pba bowling 2001", "planet ring", "pod speedzone", "starlancer", "toy racer",
    "world series baseball 2k2", "worms world party", "daytona usa", "sega tetris", "golf shiyou yo 2", "aero dancing i",
    "hundred swords", "speed devils online", "f355 challenge", "phantasy star online", "quake iii arena", "quake 3 arena",
];

/// Le jeu Dreamcast `title` a-t-il un jeu en ligne par DCNet ?
pub fn dcnet_game(title: &str) -> bool {
    let t = normalized(title);
    DCNET_GAMES.iter().any(|g| t == *g || t.starts_with(&format!("{g} ")))
}

/// Réglages transitoires de Flycast pour DCNet, placés avant le jeu.
pub fn dcnet_args(args: &[String]) -> Vec<String> {
    let mut out = vec!["-config".to_string(), "network:Enable=yes,network:DCNet=yes,network:GGPO=no".to_string()];
    out.extend(args.iter().cloned());
    out
}

// ---- xemu : Insignia ----

/// Réglages de xemu pour Insignia : ceux du joueur, réseau NAT (accès à Internet).
pub fn insignia_toml(user: &str) -> String {
    super::engines::xemu_net_toml(user, "\n[net]\nenable = true\nbackend = 'nat'\n")
}

// ---- melonDS : WiiLink WFC ----

/// Le jeu DS `title` a-t-il un mode Nintendo WFC ?
pub fn ds_wfc_game(title: &str) -> bool {
    let folded: String = title.chars().map(|c| match c { 'é' | 'É' => 'e', other => other }).collect();
    let t = normalized(&folded);
    ds_wfc::GAMES.iter().any(|g| t == *g || t.starts_with(&format!("{g} ")))
}

fn ds_wfc_pending(data_dir: &Path) -> PathBuf {
    data_dir.join("melonds-servers-restore.json")
}

// ---- PCSX2 : PS Rewired ----

/// Profil d'émulateur iBox de PCSX2.
pub const PCSX2: &str = "pcsx2";

/// DNS de PS Rewired (guide PCSX2 de psrewired.com, lu le 10/12/2026).
pub const PS_REWIRED_DNS: &str = "67.222.156.250";

/// Jeux PS2 de PS Rewired (« Available Games », 10/12/2026), en début de titre normalisé.
pub const PS_REWIRED_GAMES: &[&str] = &[
    "atv offroad fury", "amplitude", "arc the lad end of darkness", "destruction derby arena", "f1 2005", "frequency",
    "gran turismo 4", "gretzky nhl", "hardware online arena", "hot shots golf fore", "hotshots golf fore", "everybodys golf",
    "killzone", "my street", "socom", "syphon filter the omega strain", "syphon filter omega strain", "twisted metal head on",
    "twisted metal headon", "wrc 4", "wrc rally evolved",
];

/// Titre en minuscules, lettres et chiffres séparés par une espace (« SOCOM II: U.S. Navy SEALs » → « socom ii us navy seals »).
fn normalized(title: &str) -> String {
    let mut out = String::new();
    for w in title.to_lowercase().split(|c: char| !c.is_alphanumeric() && c != '\'' && c != '.') {
        let w: String = w.chars().filter(|c| c.is_alphanumeric()).collect();
        if !w.is_empty() {
            if !out.is_empty() {
                out.push(' ');
            }
            out.push_str(&w);
        }
    }
    out
}

/// Le jeu PS2 `title` a-t-il un serveur PS Rewired ?
pub fn ps_rewired(title: &str) -> bool {
    let t = normalized(title);
    PS_REWIRED_GAMES.iter().any(|g| t == *g || t.starts_with(&format!("{g} ")))
}

/// Clés de `PCSX2.ini` posées pour la partie.
pub fn pcsx2_settings() -> Vec<(&'static str, &'static str, String)> {
    vec![
        ("DEV9/Eth", "EthEnable", "true".into()),
        ("DEV9/Eth", "EthApi", "Sockets".into()),
        ("DEV9/Eth", "InterceptDHCP", "true".into()),
        ("DEV9/Eth", "ModeDNS1", "Manual".into()),
        ("DEV9/Eth", "DNS1", PS_REWIRED_DNS.into()),
    ]
}

/// `inis/PCSX2.ini` de cette installation.
fn pcsx2_ini(exe: &Path) -> Option<PathBuf> {
    let adapter = crate::smartconfig::adapters::by_id(PCSX2)?;
    let install = crate::smartconfig::adapters::Install { profile_id: PCSX2.into(), exe: exe.to_path_buf(), version: None, core: None };
    let root = crate::smartconfig::platform::locate(adapter.as_ref(), &install).ok()?.config_root;
    Some(root.join("inis").join("PCSX2.ini")).filter(|p| p.is_file())
}

/// Texte de `PCSX2.ini` avec les réglages de la partie, et le relevé de ce qu'il faudra remettre.
pub fn pcsx2_apply(ini: &str) -> Option<(String, ppsspp::Snapshot)> {
    let values = pcsx2_settings();
    let keys: Vec<(&str, &str)> = values.iter().map(|(s, k, _)| (*s, *k)).collect();
    let snap = ppsspp::snapshot(ini, &keys);
    let mut doc = crate::smartconfig::ini::Ini::parse(ini.as_bytes()).ok()?;
    for (s, k, v) in &values {
        doc.set(s, k, v);
    }
    Some((String::from_utf8(doc.to_bytes()).ok()?, snap))
}

fn pcsx2_pending(data_dir: &Path) -> PathBuf {
    data_dir.join("pcsx2-servers-restore.json")
}

/// Service du jeu `game_id` (bibliothèque).
pub fn support(conn: &Connection, game_id: i64) -> Option<ServersInfo> {
    let plan = repo::plan(conn, game_id).ok()?;
    support_of(conn, &plan)
}

/// Nom de joueur proposé à PPSSPP quand il n'en a pas (nom de la session du système).
fn os_user() -> String {
    std::env::var("USERNAME").or_else(|_| std::env::var("USER")).unwrap_or_default()
}

/// Relevé des réglages à remettre, sur disque pour un arrêt d'iBox en pleine partie.
pub fn pending_path(data_dir: &Path) -> PathBuf {
    data_dir.join("ppsspp-servers-restore.json")
}

/// Démarrage d'iBox : réglages d'une partie interrompue remis.
pub fn recover(data_dir: &Path) {
    set_data_dir(data_dir);
    ppsspp::recover(&pending_path(data_dir));
    ppsspp::recover(&pcsx2_pending(data_dir));
    let ds = ds_wfc_pending(data_dir);
    if let Some(r) = std::fs::read(&ds).ok().and_then(|b| serde_json::from_slice::<ds_wfc::Restore>(&b).ok()) {
        ds_wfc::put_back(&r);
    }
    let _ = std::fs::remove_file(ds);
    let pending = rpcs3_pending(data_dir);
    if let Some(r) = std::fs::read(&pending).ok().and_then(|b| serde_json::from_slice::<Rpcs3Restore>(&b).ok()) {
        rpcs3_put_back(&r);
    }
    let _ = std::fs::remove_file(pending);
}

/// Lance le jeu sur les serveurs recréés : réglages posés, jeu lancé par « Jouer » ajusté, réglages remis à la fin.
#[cfg(not(target_os = "android"))]
pub fn play(app: &tauri::AppHandle, (plan, info): (LaunchPlan, ServersInfo), title: Option<String>, data_dir: &Path) -> Result<u32, String> {
    use crate::launcher::commands::{launch_game, LaunchHooks};
    if let Some(p) = &info.problem {
        return Err(p.code.to_string());
    }
    match info.service {
        Service::PpssppInfra => {
            let exe = PathBuf::from(&plan.exe);
            let disc = psp_disc_id(Path::new(&plan.game_path));
            let ini = ppsspp::system_dir(&exe).and_then(|d| std::fs::read_to_string(d.join("ppsspp.ini")).ok()).unwrap_or_default();
            let pending = pending_path(data_dir);
            let (append, restore) = ppsspp::prepare_values(&exe, disc.as_deref(), ppsspp::infra_settings(&ini, &os_user()), &pending)
                .ok_or_else(|| "Réglages de PPSSPP impossibles à écrire.".to_string())?;
            let tweak: Box<dyn FnOnce(&mut LaunchPlan) -> Result<(), String> + Send> = Box::new(move |plan| {
                plan.args = ppsspp::full_args(append, &plan.args);
                plan.display = format!("{} (serveurs en ligne)", plan.exe);
                Ok(())
            });
            let ended: Box<dyn FnOnce(&crate::launcher::launch::Ended) + Send> = Box::new(move |_| ppsspp::put_back(&restore, &pending));
            let hooks = LaunchHooks { tweak: Some(tweak), started: None, ended: Some(ended), screens: None };
            launch_game(app.clone(), plan.game_id, None, hooks).map(|r| r.pid)
        }
        Service::Wiimmfi => {
            let id6 = title.ok_or_else(|| "Identifiant du jeu Wii inconnu.".to_string())?;
            let copy = wiimmfi::prepare(data_dir, &id6, Path::new(&plan.game_path), Path::new(&plan.exe))?;
            let original = plan.game_path.clone();
            let tweak: Box<dyn FnOnce(&mut LaunchPlan) -> Result<(), String> + Send> = Box::new(move |p| {
                p.args = wiimmfi::swap_image(&p.args, &original, &copy);
                p.display = format!("{} (Wiimmfi)", p.exe);
                Ok(())
            });
            let hooks = LaunchHooks { tweak: Some(tweak), started: None, ended: None, screens: None };
            launch_game(app.clone(), plan.game_id, None, hooks).map(|r| r.pid)
        }
        Service::Insignia => {
            let user_cfg = super::engines::xemu_config(Path::new(&plan.exe)).ok_or_else(|| "CONFIG_MISSING".to_string())?;
            let user = std::fs::read_to_string(&user_cfg).map_err(|_| "Réglages de xemu illisibles.".to_string())?;
            let cfg = data_dir.join("xemu-insignia.toml");
            std::fs::write(&cfg, insignia_toml(&user)).map_err(|_| "Réglages de xemu impossibles à écrire.".to_string())?;
            let tweak: Box<dyn FnOnce(&mut LaunchPlan) -> Result<(), String> + Send> = Box::new(move |p| {
                let mut args = vec!["-config_path".to_string(), cfg.display().to_string()];
                args.extend(p.args.iter().cloned());
                p.args = args;
                p.display = format!("{} (Insignia)", p.exe);
                Ok(())
            });
            let hooks = LaunchHooks { tweak: Some(tweak), started: None, ended: None, screens: None };
            launch_game(app.clone(), plan.game_id, None, hooks).map(|r| r.pid)
        }
        Service::DsWfc => {
            let toml = crate::dual_screen::melonds_config_path(Path::new(&plan.exe)).ok_or_else(|| "CONFIG_MISSING".to_string())?;
            let wfc = toml.with_file_name("wfcsettings.bin");
            let restore = ds_wfc::apply(&wfc)?;
            let pending = ds_wfc_pending(data_dir);
            let _ = std::fs::write(&pending, serde_json::to_vec(&restore).unwrap_or_default());
            let ended: Box<dyn FnOnce(&crate::launcher::launch::Ended) + Send> = Box::new(move |_| {
                ds_wfc::put_back(&restore);
                let _ = std::fs::remove_file(&pending);
            });
            let hooks = LaunchHooks { tweak: None, started: None, ended: Some(ended), screens: None };
            launch_game(app.clone(), plan.game_id, None, hooks).map(|r| r.pid)
        }
        Service::Dcnet => {
            let tweak: Box<dyn FnOnce(&mut LaunchPlan) -> Result<(), String> + Send> = Box::new(move |p| {
                p.args = dcnet_args(&p.args);
                p.display = format!("{} (DCNet)", p.exe);
                Ok(())
            });
            let hooks = LaunchHooks { tweak: Some(tweak), started: None, ended: None, screens: None };
            launch_game(app.clone(), plan.game_id, None, hooks).map(|r| r.pid)
        }
        Service::Ps2Rewired => {
            let path = pcsx2_ini(&PathBuf::from(&plan.exe)).ok_or_else(|| "CONFIG_MISSING".to_string())?;
            let text = std::fs::read_to_string(&path).map_err(|_| "Réglages de PCSX2 illisibles.".to_string())?;
            let (written, snap) = pcsx2_apply(&text).ok_or_else(|| "Réglages de PCSX2 illisibles.".to_string())?;
            let restore = ppsspp::Restore { files: vec![(path.clone(), snap)], append: None };
            let pending = pcsx2_pending(data_dir);
            let _ = std::fs::write(&pending, serde_json::to_vec(&restore).unwrap_or_default());
            std::fs::write(&path, written).map_err(|_| "Réglages de PCSX2 impossibles à écrire.".to_string())?;
            let ended: Box<dyn FnOnce(&crate::launcher::launch::Ended) + Send> = Box::new(move |_| ppsspp::put_back(&restore, &pending));
            let hooks = LaunchHooks { tweak: None, started: None, ended: Some(ended), screens: None };
            launch_game(app.clone(), plan.game_id, None, hooks).map(|r| r.pid)
        }
        Service::Rpcn => {
            let exe = PathBuf::from(&plan.exe);
            let config = rpcs3_config_dir(&exe).ok_or_else(|| "CONFIG_MISSING".to_string())?;
            let path = rpcs3_target(&config, title.as_deref());
            let original = std::fs::read_to_string(&path).map_err(|_| "Réglages de RPCS3 illisibles.".to_string())?;
            let written = rpcn_enabled(&original).ok_or_else(|| "Réglages de RPCS3 dans une forme inattendue : non modifiés.".to_string())?;
            let restore = Rpcs3Restore { path: path.clone(), original, written: written.clone() };
            let pending = rpcs3_pending(data_dir);
            let _ = std::fs::write(&pending, serde_json::to_vec(&restore).unwrap_or_default());
            std::fs::write(&path, &written).map_err(|_| "Réglages de RPCS3 impossibles à écrire.".to_string())?;
            let ended: Box<dyn FnOnce(&crate::launcher::launch::Ended) + Send> = Box::new(move |_| {
                rpcs3_put_back(&restore);
                let _ = std::fs::remove_file(&pending);
            });
            let hooks = LaunchHooks { tweak: None, started: None, ended: Some(ended), screens: None };
            launch_game(app.clone(), plan.game_id, None, hooks).map(|r| r.pid)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const JSON: &str = r#"{"comment":"x","default":{"dns":"67.222.156.250"},"games":[
        {"name":"WipEout Pulse","revival_credits":{"group":"The AG Racing Foundation"},"dns":"147.135.213.57","known_working_ids":["UCES00465","UCUS98712"],"not_working_ids":[],"other_ids":["UCKS45078"]},
        {"name":"Rocky Balboa","other_ids":["ULUS10233"]},
        {"name":"Patapon 3","not_working_ids":["UCES01421"]}]}"#;

    #[test]
    fn jeux_du_mode_infrastructure() {
        let w = ppsspp::infra_lookup(JSON, "UCUS98712").unwrap();
        assert_eq!((w.name.as_str(), w.credits.as_deref()), ("WipEout Pulse", Some("The AG Racing Foundation")));
        assert_eq!(ppsspp::infra_lookup(JSON, "UCKS45078").unwrap().name, "WipEout Pulse");
        assert_eq!(ppsspp::infra_lookup(JSON, "ULUS10233").unwrap().name, "Rocky Balboa");
        assert!(ppsspp::infra_lookup(JSON, "UCES01421").is_none(), "donné pour ne pas marcher");
        assert!(ppsspp::infra_lookup(JSON, "ULUS10391").is_none());
        assert!(ppsspp::infra_lookup("pas du json", "UCUS98712").is_none());
        // sans fichier lisible : liste relevée
        let nowhere = Path::new("/nulle/part/PPSSPPWindows64.exe");
        assert!(ppsspp::infra_game(nowhere, "ULUS10141").is_some());
        assert!(ppsspp::infra_game(nowhere, "ULUS10391").is_none());
    }

    #[test]
    fn reglages_infrastructure_sans_ecraser_le_pseudo() {
        let keys = |v: &[(&str, &str, String)]| v.iter().map(|(s, k, v)| format!("{s}.{k}={v}")).collect::<Vec<_>>();
        let fresh = ppsspp::infra_settings("[Network]\nEnableWlan = False\n", "Léa-42 !");
        assert_eq!(keys(&fresh), ["Network.EnableWlan=True", "Network.InfrastructureAutoDNS=True", "Network.InfrastructureUsername=La42"]);
        let named = ppsspp::infra_settings("[Network]\nInfrastructureUsername = atzski\n", "autre");
        assert_eq!(keys(&named).len(), 2);
        let empty = ppsspp::infra_settings("[Network]\nInfrastructureUsername = \n", "Lea");
        assert_eq!(keys(&empty).len(), 3);
    }

    #[test]
    fn compte_rpcn_et_section_net() {
        let full = "Version: 2\nHost: np.rpcs3.net\nNPID: Lea42\nPassword: \"secret\"\nToken: ABCDEF\nHosts: \"Official RPCN Server|np.rpcs3.net\"\n";
        assert_eq!(rpcn_account(full).as_deref(), Some("Lea42"));
        assert!(rpcn_account("Version: 2\nNPID: Lea42\nPassword: x\nToken: \"\"\n").is_none(), "jeton absent : compte pas validé");
        assert!(rpcn_account("Version: 2\nNPID: \"\"\n").is_none());

        let config = "Core:\n  PPU Decoder: Recompiler (LLVM)\nNet:\n  Internet enabled: Disconnected\n  IP address: 0.0.0.0\n  PSN status: Disconnected\n";
        let on = rpcn_enabled(config).unwrap();
        assert!(on.contains("  Internet enabled: Connected\n") && on.contains("  PSN status: RPCN\n") && on.contains("  IP address: 0.0.0.0\n"));
        // configuration de jeu sans section Net : ajoutée
        assert!(rpcn_enabled("Core:\n  SPU Decoder: Recompiler (LLVM)\n").unwrap().ends_with("Net:\n  Internet enabled: Connected\n  PSN status: RPCN\n"));

        // remise : fichier intact depuis la partie, puis fichier retouché dans RPCS3
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.yml");
        let r = Rpcs3Restore { path: path.clone(), original: config.into(), written: on.clone() };
        std::fs::write(&path, &on).unwrap();
        rpcs3_put_back(&r);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), config);
        std::fs::write(&path, on.replace("IP address: 0.0.0.0", "IP address: 1.2.3.4")).unwrap();
        rpcs3_put_back(&r);
        let now = std::fs::read_to_string(&path).unwrap();
        assert!(now.contains("IP address: 1.2.3.4") && now.contains("Internet enabled: Disconnected") && now.contains("PSN status: Disconnected"));
    }

    #[test]
    fn xemu_pour_insignia() {
        let user = "[sys.files]\nbootrom_path = 'C:/x/mcpx.bin'\n\n[net]\nenable = true\nbackend = 'pcap'\n\n[net.pcap]\nnetif = 'eth0'\n";
        let t = insignia_toml(user);
        assert!(t.contains("bootrom_path") && t.contains("backend = 'nat'") && !t.contains("pcap"));
    }

    #[test]
    fn ds_sur_wiilink() {
        for t in ["Mario Kart DS", "Pokémon Version Platine", "Pokemon HeartGold Version", "Metroid Prime Hunters", "Pokémon Black Version 2"] {
            assert!(ds_wfc_game(t), "{t}");
        }
        for t in ["New Super Mario Bros.", "Mario Kart"] {
            assert!(!ds_wfc_game(t), "{t}");
        }
    }

    #[test]
    fn dreamcast_sur_dcnet() {
        for t in ["ChuChu Rocket!", "Phantasy Star Online Ver. 2", "Quake III Arena", "NFL 2K2", "Worms World Party", "4x4 Evolution"] {
            assert!(dcnet_game(t), "{t}");
        }
        for t in ["Soulcalibur", "Crazy Taxi", "Daytona"] {
            assert!(!dcnet_game(t), "{t}");
        }
        let a = dcnet_args(&["C:/Jeux/ChuChu.gdi".to_string()]);
        assert_eq!(a[0], "-config");
        assert!(a[1].contains("network:DCNet=yes") && a[1].contains("network:Enable=yes"));
        assert_eq!(a[2], "C:/Jeux/ChuChu.gdi");
    }

    #[test]
    fn ps2_sur_ps_rewired() {
        for t in ["SOCOM II: U.S. Navy SEALs", "Killzone", "ATV Offroad Fury 3", "Syphon Filter: The Omega Strain", "Twisted Metal: Head-On - Extra Twisted Edition", "Gran Turismo 4 Online Test Version"] {
            assert!(ps_rewired(t), "{t}");
        }
        for t in ["Kingdom Hearts", "Socomania", "Gran Turismo 3: A-Spec", "Killzone 2"] {
            assert_eq!(ps_rewired(t), t == "Killzone 2", "{t}");
        }
        let ini = "[EmuCore]\nEnablePatches = true\n\n[DEV9/Eth]\nEthEnable = false\nEthApi = PCAP Switched\nEthDevice = {1234}\n";
        let (on, snap) = pcsx2_apply(ini).unwrap();
        assert!(on.contains("EthEnable = true") && on.contains("EthApi = Sockets") && on.contains("ModeDNS1 = Manual") && on.contains("DNS1 = 67.222.156.250"));
        assert!(on.contains("EthDevice = {1234}"));
        // remise : valeurs d'avant, clés ajoutées retirées
        assert_eq!(ppsspp::restore(&on, &snap).unwrap(), ini);
        assert!(pcsx2_apply("[DEV9/Eth]\nEthEnable = false\n").is_some());
    }

    #[test]
    fn forme_json_de_la_reponse() {
        let info = ServersInfo { service: Service::PpssppInfra, listed_as: Some("FIFA 09".into()), credits: None, problem: Some(ServersProblem { code: "EMU_TOO_OLD", expected: Some("1.19".into()), actual: Some("1.18.1".into()) }), first_time: false };
        assert_eq!(
            serde_json::to_value(&info).unwrap(),
            serde_json::json!({ "service": "ppsspp-infra", "listedAs": "FIFA 09", "problem": { "code": "EMU_TOO_OLD", "expected": "1.19", "actual": "1.18.1" } })
        );
        assert_eq!(version_text((1, 19, 0)), "1.19");
    }
}
