//! Jeu en ligne depuis iBox Android (docs/online-multiplayer/ANDROID.md, docs/ANDROID.md §40).
//!
//! Sur Android, iBox ne lance pas un processus mais une activité (intent) et ne la voit pas finir :
//! la partie se termine au retour dans iBox (`launcher::android::on_resumed`), qui appelle la fin
//! prévue ici. Pendant la partie, le service de premier plan « Partie en cours » (`IngameService`)
//! garde le processus d'iBox en vie : serveur ad hoc, tunnel et porte continuent de tourner.
//!
//! Ce qui marche moteur par moteur (`support`) :
//! - **PPSSPP** (PSP, ad hoc) : hôte et invité. iBox tient le serveur ad hoc et le tunnel comme sur
//!   PC (`adhoc.rs`, `psp_tunnel.rs`) ; les réglages réseau sont écrits **directement** dans
//!   `PSP/SYSTEM/ppsspp.ini` (stockage partagé, déjà lu et écrit par `android_emu_config`), puis
//!   remis au retour. Même version que sur PC exigée (`ppsspp::evaluate`).
//! - **RetroArch** : hôte. Les réglages du salon (port, mot de passe, pseudo) sont ajoutés au
//!   fichier de lancement, les commandes réseau ouvertes ; une fois le jeu chargé (`GET_STATUS`),
//!   iBox envoie `NETPLAY_HOST_TOGGLE` et RetroArch écoute sur le port de la porte. Pas d'invité :
//!   RetroArch Android 1.22.2 n'accepte aucun argument de connexion (docs/ANDROID.md §35.2,
//!   docs/online-multiplayer/ANDROID.md §3.3).
//! - **Azahar** : hôte aussi : le joueur crée la salle dans Azahar Android (port 24872) et la
//!   porte d'iBox s'y branche (pas de programme de salle sur Android).
//! - **Azahar, Eden** : invité. iBox ouvre le pont vers la salle de l'hôte (PC) sur
//!   `127.0.0.1:24872` comme sur PC, lance le jeu, et le joueur entre l'adresse dans le menu
//!   Multijoueur de l'émulateur (ses préférences sont privées : rien à préremplir). Pas d'hôte : la
//!   salle est un programme lancé à côté de l'émulateur, ce qu'Android ne permet pas.
//! - **Flycast** (GGPO) : hôte et invité, si son dossier est dans le stockage partagé : les
//!   réglages que le PC passe par `-config` sont écrits dans `emu.cfg` (`[network]`), puis remis au
//!   retour, comme `ppsspp.ini`. Dossier privé (le défaut) : refus expliqué (`FLYCAST_PRIVATE`).
//! - **Dolphin** : pas de jeu en ligne dans Dolphin Android.

use std::path::{Path, PathBuf};

use super::types::{Code, Engine, Manifest, Problem};

/// Ce que ce moteur permet depuis Android : (ouvrir un salon, rejoindre un salon). Même table que
/// `ANDROID_ONLINE` dans `src/services/capabilities.ts`.
pub const fn support(engine: Engine) -> (bool, bool) {
    match engine {
        Engine::Ppsspp => (true, true),
        // hôte par `NETPLAY_HOST_TOGGLE` ; invité : RetroArch 1.22.2 n'a aucun moyen de se connecter
        Engine::Retroarch => (true, false),
        // invité : « Connexion directe » à la main vers le pont d'iBox ; hôte : la salle est un
        // programme à part sur PC, rien de tel sur Android
        // hôte Azahar : salle créée dans Azahar Android (24872), porte d'iBox branchée dessus ;
        // Eden Android : création de salle non vérifiée, invité seulement
        Engine::Azahar => (true, true),
        Engine::Eden => (false, true),
        // GGPO réglé dans `emu.cfg`, seulement si le dossier de Flycast est dans le stockage partagé
        Engine::Flycast => (true, true),
        // xemu : pas d'Android ; melonDS Android : pas de multijoueur
        Engine::Dolphin | Engine::Xemu | Engine::Melonds => (false, false),
    }
}

/// Moteur en ligne de l'émulateur Android `emulator` (clé ES-DE) pour une console, s'il existe.
pub fn engine_of(emulator: &str, standalone: bool, platform: &str) -> Option<Engine> {
    if matches!(emulator, "EDEN" | "EDEN-DUO" | "EDEN-NIGHTLY") && platform == "switch" {
        return Some(Engine::Eden);
    }
    if emulator == "FLYCAST" && matches!(platform, "dreamcast" | "arcade") {
        return Some(Engine::Flycast);
    }
    match crate::android_emu_config::family(emulator) {
        "azahar" if platform == "n3ds" => Some(Engine::Azahar),
        "ppsspp" if standalone && platform == "psp" => Some(Engine::Ppsspp),
        "retroarch" => Some(Engine::Retroarch),
        "dolphin" if matches!(platform, "gamecube" | "wii") => Some(Engine::Dolphin),
        _ => None,
    }
}

/// Manifeste d'un invité Android dans un salon dont le moteur n'est pas encore jouable depuis
/// Android : bloqué, avec `PLATFORM_REFUSED` (texte propre à Android dans l'interface). Aucun
/// nouveau code : iNetbox n'accepte que ceux du §10.
pub fn refused(host: &Manifest) -> Manifest {
    let mut m = super::ppsspp::manifest(None, false, None);
    m.engine = host.engine;
    m.ppsspp = None;
    m.core = super::types::CoreInfo { file: host.core.file.clone(), name: host.core.name.clone(), version: None, installed: false };
    m.problems = vec![Problem { code: Code::PlatformRefused, expected: Some("android".into()), actual: None }];
    m.status = super::types::status_of(&m.problems);
    m
}

/// Pose `settings` dans le texte d'un `ppsspp.ini` (clés remplacées, ajoutées en fin de section,
/// sections créées au besoin). Rend le nouveau texte et le relevé des lignes d'origine.
pub fn apply_ppsspp(ini: &str, settings: &[(&str, &str, String)]) -> (String, super::ppsspp::Snapshot) {
    let keys: Vec<(&str, &str)> = settings.iter().map(|(s, k, _)| (*s, *k)).collect();
    let before = super::ppsspp::snapshot(ini, &keys);
    // `restore` remet des lignes données à leur place : on lui donne les nôtres
    let ours: super::ppsspp::Snapshot = settings.iter().map(|(s, k, v)| (s.to_string(), k.to_string(), Some(format!("{k} = {v}")))).collect();
    let text = super::ppsspp::restore(ini, &ours).unwrap_or_else(|| ini.to_string());
    (text, before)
}

/// Écrit les réglages de la partie dans `system/ppsspp.ini` et note quoi remettre dans `pending`
/// (relu au démarrage suivant après un arrêt d'iBox, `ppsspp::recover`).
pub fn write_ppsspp(system: &Path, settings: &[(&str, &str, String)], pending: &Path) -> Option<super::ppsspp::Restore> {
    write_ini(&system.join("ppsspp.ini"), settings, pending)
}

/// Fichier témoin de l'invité RetroArch expérimental (§40.7) : iBox ne le crée jamais ; on le pose à
/// la main (ou par le kit d'essai) le jour de l'essai sur la Thor.
pub const RA_GUEST_FLAG: &str = "/storage/emulated/0/iBox/essais/invite-retroarch";

/// L'invité RetroArch par la découverte LAN est-il activé ? Toujours faux hors Android.
pub fn ra_guest_enabled() -> bool {
    cfg!(target_os = "android") && Path::new(RA_GUEST_FLAG).exists()
}

/// Ce que l'appareil rejoint depuis Android, drapeaux d'essai compris.
pub fn can_join(engine: Engine) -> bool {
    support(engine).1 || (engine == Engine::Retroarch && ra_guest_enabled())
}

/// Annonce LAN d'après le ticket de l'hôte (`netplay::ra_lan`).
pub fn ra_ad(ticket: &super::types::Ticket, host_name: &str) -> super::ra_lan::Ad {
    super::ra_lan::Ad {
        port: 0,
        nick: host_name.to_string(),
        core: ticket.core.name.clone().unwrap_or_else(|| ticket.core.file.clone()),
        core_version: ticket.core.version.clone().unwrap_or_default(),
        retroarch: ticket.retroarch.clone(),
        content: ticket.game.title.clone(),
        crc: u32::from_str_radix(ticket.game.fingerprint.crc.trim_start_matches("0x"), 16).unwrap_or(0),
        password: !ticket.password.is_empty(),
    }
}

/// `actual` du refus quand `emu.cfg` de Flycast est introuvable (dossier privé de l'application).
pub const FLYCAST_PRIVATE: &str = "flycast-private";

/// `emu.cfg` de Flycast dans le stockage partagé.
pub fn flycast_cfg() -> Option<PathBuf> {
    crate::android_emu_config::find_dirs(&crate::android_emu_config::roots()).flycast_cfg
}

/// Réglages de `-config` (`section:clé=valeur,…`, `engines::flycast_args`) pour `emu.cfg`. Le plein
/// écran reste celui du joueur.
pub fn flycast_settings(args: &[String]) -> Vec<(String, String, String)> {
    let Some(i) = args.iter().position(|a| a == "-config") else { return Vec::new() };
    let Some(list) = args.get(i + 1) else { return Vec::new() };
    list.split(',')
        .filter_map(|kv| {
            let (sk, v) = kv.split_once('=')?;
            let (s, k) = sk.split_once(':')?;
            (s != "window").then(|| (s.to_string(), k.to_string(), v.to_string()))
        })
        .collect()
}

/// Écrit `settings` dans un fichier `section / clé = valeur` et note quoi remettre dans `pending`.
pub fn write_ini(file: &Path, settings: &[(&str, &str, String)], pending: &Path) -> Option<super::ppsspp::Restore> {
    let current = std::fs::read_to_string(file).ok()?;
    let (text, before) = apply_ppsspp(&current, settings);
    let restore = super::ppsspp::Restore { files: vec![(file.to_path_buf(), before)], append: None };
    // relevé d'abord : un arrêt entre les deux écritures laisse de quoi tout remettre
    std::fs::write(pending, serde_json::to_vec(&restore).ok()?).ok()?;
    if crate::smartconfig::backup::atomic_write(file, text.as_bytes()).is_err() {
        let _ = std::fs::remove_file(pending);
        return None;
    }
    Some(restore)
}

/// Cœur Android (`snes9x_libretro_android.so`) sous le nom des cœurs PC (`snes9x_libretro`) :
/// c'est ce nom que l'invité PC cherche dans son dossier de cœurs.
pub fn ra_core_file(android: &str) -> String {
    let stem = android.strip_suffix(".so").unwrap_or(android);
    stem.strip_suffix("_android").unwrap_or(stem).to_string()
}

/// Version de RetroArch tirée du `versionName` du paquet (`1.22.2`, `1.22.2_GIT`).
pub fn ra_version(text: &str) -> Option<String> {
    let start = text.find(|c: char| c.is_ascii_digit())?;
    let rest = &text[start..];
    let end = rest.find(|c: char| !(c.is_ascii_digit() || c == '.')).unwrap_or(rest.len());
    Some(rest[..end].trim_end_matches('.').to_string()).filter(|v| v.contains('.'))
}

/// Clés de l'hôte pour le fichier de lancement : réglages du salon, plus le port et le pseudo que
/// le PC passe en arguments (`--port=`, `--nick=`, `launch::host_args`). Rend aussi le port.
pub fn ra_host_keys(args: &[String], settings: Vec<(String, String)>) -> Option<(u16, Vec<(String, String)>)> {
    let port: u16 = args.iter().find_map(|a| a.strip_prefix("--port="))?.parse().ok()?;
    let mut keys = settings;
    keys.push(("netplay_ip_port".into(), port.to_string()));
    if let Some(nick) = args.iter().find_map(|a| a.strip_prefix("--nick=")) {
        keys.push(("netplay_nickname".into(), nick.to_string()));
    }
    Some((port, keys))
}

/// Réponse de RetroArch à `GET_STATUS` : un jeu est chargé (`PLAYING` ou `PAUSED`).
pub fn ra_playing(reply: &str) -> bool {
    let mut words = reply.split_whitespace();
    words.next() == Some("GET_STATUS") && matches!(words.next(), Some("PLAYING" | "PAUSED"))
}

/// Dossier `PSP/SYSTEM` de PPSSPP dans le stockage partagé (`ppsspp.ini` présent).
pub fn ppsspp_system() -> Option<PathBuf> {
    crate::android_emu_config::find_dirs(&crate::android_emu_config::roots()).ppsspp_system
}

#[cfg(target_os = "android")]
pub use glue::*;

/// Liaison avec le lanceur Android et la bibliothèque (Android seulement).
#[cfg(target_os = "android")]
mod glue {
    use std::net::{Ipv4Addr, TcpStream, UdpSocket};
    use std::path::{Path, PathBuf};
    use std::time::{Duration, Instant};

    use tauri::{AppHandle, Manager};

    use super::super::compat::{evaluate, Prepared};
    use super::super::fingerprint::{find_game, fingerprint_cached};
    use super::super::engines as eng;
    use super::super::profiles::{for_engine, for_game, for_ppsspp, Support};
    use super::super::ppsspp;
    use super::super::types::{status_of, Code, CoreInfo, Engine, GameMatch, Manifest, Os, Problem, Status, FORMAT_VERSION};

    /// Temps laissé à RetroArch pour démarrer et charger le jeu avant d'héberger.
    const TOGGLE_DEADLINE: Duration = Duration::from_secs(90);
    use super::{engine_of, refused, support};
    use crate::launcher::android::{self as launcher, EndHook, OnlineTarget};
    use crate::launcher::launch::Ended;
    use crate::library::commands::LibraryState;

    fn target(app: &AppHandle, game_id: i64) -> Option<(OnlineTarget, Option<Engine>)> {
        let t = launcher::online_target(app, game_id).ok()?;
        let engine = engine_of(&t.emulator, t.standalone, &t.platform);
        Some((t, engine))
    }

    /// Hôte : manifeste du jeu tel que l'émulateur Android le lancera.
    pub fn host_prepare(app: &AppHandle, game_id: i64) -> Result<Prepared, Problem> {
        let (t, engine) = target(app, game_id).ok_or_else(|| Problem::new(Code::GameNotFound))?;
        match engine {
            Some(Engine::Ppsspp) if support(Engine::Ppsspp).0 => {
                let profile = for_ppsspp(&t.platform);
                if profile.netplay == Support::Unsupported {
                    return Err(Problem::new(Code::NetplayUnsupported));
                }
                let fp = ppsspp::game_fingerprint(&t.rom).ok_or_else(|| Problem::new(Code::GameNotFound))?;
                let version = t.version.as_deref().and_then(super::super::dolphin::clean_version);
                let m = ppsspp::manifest(version, true, Some(fp));
                let m = ppsspp::finish(m.clone(), &m, &profile);
                Ok(Prepared { manifest: m, exe: Some(PathBuf::from(&t.package)), core_path: None, game_path: Some(t.rom), game_id: Some(game_id), profile })
            }
            // PSP sans PPSSPP autonome (cœur de RetroArch) : PPSSPP à installer
            _ if t.platform == "psp" => Err(Problem::new(Code::PpssppMissing)),
            Some(Engine::Retroarch) if support(Engine::Retroarch).0 => retroarch_host(app, game_id, t),
            Some(Engine::Flycast) if support(Engine::Flycast).0 => engine_host(app, game_id, t, Engine::Flycast),
            Some(Engine::Azahar) if support(Engine::Azahar).0 => engine_host(app, game_id, t, Engine::Azahar),
            _ => Err(Problem { code: Code::PlatformRefused, expected: Some("android".into()), actual: None }),
        }
    }

    /// Hôte RetroArch : cœur de la commande Android (nom des cœurs PC), version du paquet, empreinte
    /// du jeu. Pas de version de cœur : Android ne la donne pas (rien à comparer côté invité).
    fn retroarch_host(app: &AppHandle, game_id: i64, t: OnlineTarget) -> Result<Prepared, Problem> {
        let core = t.core.clone().ok_or_else(|| Problem::new(Code::CoreMissing))?;
        let rom = t.rom.clone();
        let fp = app
            .state::<LibraryState>()
            .with(|conn| Ok(fingerprint_cached(conn, &rom).ok()))
            .ok()
            .flatten()
            .ok_or_else(|| Problem::new(Code::GameNotFound))?;
        let profile = for_game(&t.platform, Some(&fp.crc));
        let mut m = Manifest {
            v: FORMAT_VERSION,
            os: Os::current(),
            engine: Engine::Retroarch,
            retroarch: t.version.as_deref().and_then(super::ra_version),
            dolphin: None,
            ppsspp: None,
            emu: None,
            lan: false,
            core: CoreInfo { file: super::ra_core_file(&core), name: None, version: None, installed: true },
            game: GameMatch { found: true, fingerprint: Some(fp) },
            status: Status::Ready,
            problems: Vec::new(),
        };
        m.problems = evaluate(&m, &m, &profile);
        m.status = status_of(&m.problems);
        Ok(Prepared { manifest: m, exe: Some(PathBuf::from(&t.package)), core_path: Some(PathBuf::from(core)), game_path: Some(t.rom), game_id: Some(game_id), profile })
    }

    /// Lance RetroArch Android en hôte : réglages du salon dans le fichier de lancement, puis
    /// `NETPLAY_HOST_TOGGLE` une fois le jeu chargé. La session attend ensuite l'écoute sur le port.
    pub fn run_retroarch_host(app: &AppHandle, game_id: i64, args: &[String], settings: Vec<(String, String)>, on_end: EndHook) -> Result<u32, String> {
        let (port, keys) = super::ra_host_keys(args, settings).ok_or_else(|| "Le jeu en ligne n'est pas encore disponible sur Android.".to_string())?;
        let prefs = crate::android_emu_config::Prefs { menu: true, ..Default::default() };
        let r = launcher::launch_with(app, game_id, &prefs, Some(on_end), Some(keys))?;
        std::thread::spawn(move || host_toggle(port));
        Ok(r.pid)
    }

    /// Le serveur netplay de RetroArch écoute-t-il ? (Android ferme /proc/net aux applications.)
    fn listening(port: u16) -> bool {
        TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, port).into(), Duration::from_millis(300)).is_ok()
    }

    /// Attend que RetroArch ait chargé le jeu (`GET_STATUS`), puis lui demande d'héberger. Trois
    /// essais au plus : un essai de trop arrêterait l'hébergement (c'est une bascule).
    fn host_toggle(port: u16) {
        let Ok(sock) = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)) else { return };
        let _ = sock.set_read_timeout(Some(Duration::from_millis(500)));
        let ra = (Ipv4Addr::LOCALHOST, crate::android_emu_config::RETROARCH_PORT);
        let deadline = Instant::now() + TOGGLE_DEADLINE;
        let mut sent = 0;
        while Instant::now() < deadline && sent < 3 {
            if listening(port) {
                return;
            }
            let _ = sock.send_to(b"GET_STATUS", ra);
            let mut buf = [0u8; 512];
            let playing = sock.recv(&mut buf).is_ok_and(|n| super::ra_playing(&String::from_utf8_lossy(&buf[..n])));
            std::thread::sleep(Duration::from_secs(1));
            if !playing {
                continue;
            }
            let _ = sock.send_to(b"NETPLAY_HOST_TOGGLE", ra);
            sent += 1;
            let until = Instant::now() + Duration::from_secs(8);
            while Instant::now() < until {
                if listening(port) {
                    return;
                }
                std::thread::sleep(Duration::from_millis(500));
            }
        }
    }

    /// Invité : jeu de l'hôte dans la bibliothèque (ou `chosen`), émulateur Android qui l'ouvre,
    /// puis comparaison. Ne renvoie jamais d'erreur : les problèmes sont dans le manifeste.
    pub fn guest_prepare(app: &AppHandle, host: &Manifest, platform: &str, chosen: Option<&Path>) -> Prepared {
        let profile = for_ppsspp(platform);
        if host.engine == Engine::Flycast && super::flycast_cfg().is_none() {
            let mut m = refused(host);
            m.problems[0].actual = Some(super::FLYCAST_PRIVATE.into());
            return Prepared { manifest: m, exe: None, core_path: None, game_path: None, game_id: None, profile };
        }
        if host.engine.is_extra() && support(host.engine).1 {
            return engine_guest(app, host, platform, chosen);
        }
        if host.engine == Engine::Retroarch && super::can_join(Engine::Retroarch) {
            return retroarch_guest(app, host, platform, chosen);
        }
        if host.engine != Engine::Ppsspp || !support(host.engine).1 {
            return Prepared { manifest: refused(host), exe: None, core_path: None, game_path: None, game_id: None, profile };
        }
        // bibliothèque d'abord (verrou rendu avant d'interroger Android)
        let found: Option<(Option<i64>, PathBuf, Option<super::super::types::Fingerprint>)> = app
            .state::<LibraryState>()
            .with(|conn| {
                Ok(match chosen {
                    Some(path) => {
                        let id = conn.query_row("SELECT game_id FROM game_files WHERE path = ?1", [path.to_string_lossy()], |r| r.get::<_, i64>(0)).ok();
                        Some((id, path.to_path_buf(), ppsspp::game_fingerprint(path)))
                    }
                    None => host.game.fingerprint.as_ref().and_then(|w| ppsspp::find_game(conn, platform, w).map(|(id, p)| (Some(id), p, Some(w.clone())))),
                })
            })
            .ok()
            .flatten();
        let (game_id, game_path, fp) = match found {
            Some((id, p, fp)) => (id, fp.is_some().then_some(p), fp),
            None => (None, None, None),
        };
        let t = game_id.and_then(|id| target(app, id));
        let (installed, version, exe) = match &t {
            Some((t, Some(Engine::Ppsspp))) => (true, t.version.as_deref().and_then(super::super::dolphin::clean_version), Some(PathBuf::from(&t.package))),
            _ => (false, None, None),
        };
        let m = ppsspp::finish(ppsspp::manifest(version, installed, fp), host, &profile);
        Prepared { manifest: m, exe, core_path: None, game_path, game_id, profile }
    }

    /// Hôte Flycast ou Azahar : empreinte et version comme sur PC. Flycast : `emu.cfg` dans le
    /// stockage partagé exigé.
    fn engine_host(app: &AppHandle, game_id: i64, t: OnlineTarget, engine: Engine) -> Result<Prepared, Problem> {
        if engine == Engine::Flycast && super::flycast_cfg().is_none() {
            return Err(Problem { code: Code::PlatformRefused, expected: Some("android".into()), actual: Some(super::FLYCAST_PRIVATE.into()) });
        }
        let spec = eng::spec(engine).ok_or_else(|| Problem::new(Code::NetplayUnsupported))?;
        let profile = for_engine(spec.profile, &t.platform);
        if profile.netplay == Support::Unsupported {
            return Err(Problem::new(Code::NetplayUnsupported));
        }
        let rom = t.rom.clone();
        let fp = app
            .state::<LibraryState>()
            .with(|conn| Ok(eng::fingerprint_of(conn, spec, &rom)))
            .ok()
            .flatten()
            .ok_or_else(|| Problem::new(Code::GameNotFound))?;
        let m = eng::manifest(spec, t.version.as_deref().and_then(eng::clean_version), true, Some(fp));
        let m = eng::finish(spec, m.clone(), &m, &profile);
        Ok(Prepared { manifest: m, exe: Some(PathBuf::from(&t.package)), core_path: None, game_path: Some(t.rom), game_id: Some(game_id), profile })
    }

    /// Lance Flycast Android : réglages de la partie (`-config` du PC) écrits dans `emu.cfg`, remis
    /// au retour dans iBox (avant `on_end`) ou au démarrage suivant (`ppsspp::recover`).
    pub fn run_flycast(app: &AppHandle, game_id: i64, args: &[String], pending: PathBuf, on_end: EndHook) -> Result<u32, String> {
        let unavailable = || "Le jeu en ligne n'est pas encore disponible sur Android.".to_string();
        let cfg = super::flycast_cfg().ok_or_else(unavailable)?;
        let owned = super::flycast_settings(args);
        let settings: Vec<(&str, &str, String)> = owned.iter().map(|(s, k, v)| (s.as_str(), k.as_str(), v.clone())).collect();
        let restore = super::write_ini(&cfg, &settings, &pending).ok_or_else(unavailable)?;
        let (restore2, pending2) = (restore.clone(), pending.clone());
        let end: EndHook = Box::new(move |e: &Ended| {
            ppsspp::put_back(&restore2, &pending2);
            on_end(e);
        });
        let prefs = crate::android_emu_config::Prefs { menu: true, ..Default::default() };
        match launcher::launch_with(app, game_id, &prefs, Some(end), None) {
            Ok(r) => Ok(r.pid),
            Err(e) => {
                ppsspp::put_back(&restore, &pending);
                Err(e)
            }
        }
    }

    /// Invité Azahar ou Eden : jeu de l'hôte (empreinte du moteur), émulateur Android du jeu et sa
    /// version, règles du PC (`engines::evaluate` : même version que l'hôte).
    fn engine_guest(app: &AppHandle, host: &Manifest, platform: &str, chosen: Option<&Path>) -> Prepared {
        let spec = eng::spec(host.engine).unwrap_or(&eng::SPECS[0]);
        let profile = for_engine(spec.profile, platform);
        let found: Option<(Option<i64>, PathBuf, Option<super::super::types::Fingerprint>)> = app
            .state::<LibraryState>()
            .with(|conn| {
                Ok(match chosen {
                    Some(path) => {
                        let id = conn.query_row("SELECT game_id FROM game_files WHERE path = ?1", [path.to_string_lossy()], |r| r.get::<_, i64>(0)).ok();
                        Some((id, path.to_path_buf(), eng::fingerprint_of(conn, spec, path)))
                    }
                    None => host.game.fingerprint.as_ref().and_then(|w| eng::find(conn, spec, platform, w).map(|(id, p)| (Some(id), p, Some(w.clone())))),
                })
            })
            .ok()
            .flatten();
        let (game_id, game_path, fp) = match found {
            Some((id, p, fp)) => (id, fp.is_some().then_some(p), fp),
            None => (None, None, None),
        };
        let t = game_id.and_then(|id| target(app, id));
        let (installed, version, exe) = match &t {
            Some((t, Some(e))) if *e == host.engine => (true, t.version.as_deref().and_then(eng::clean_version), Some(PathBuf::from(&t.package))),
            _ => (false, None, None),
        };
        let m = eng::finish(spec, eng::manifest(spec, version, installed, fp), host, &profile);
        Prepared { manifest: m, exe, core_path: None, game_path, game_id, profile }
    }

    /// Invité RetroArch (expérimental, §40.7) : jeu de l'hôte par l'empreinte du PC, cœur de la
    /// commande Android comparé sous son nom PC, règles du PC (`compat::evaluate`).
    fn retroarch_guest(app: &AppHandle, host: &Manifest, platform: &str, chosen: Option<&Path>) -> Prepared {
        let wanted = host.game.fingerprint.as_ref();
        let profile = for_game(platform, wanted.map(|f| f.crc.as_str()));
        let found: Option<(Option<i64>, PathBuf, Option<super::super::types::Fingerprint>)> = app
            .state::<LibraryState>()
            .with(|conn| {
                Ok(match chosen {
                    Some(path) => {
                        let id = conn.query_row("SELECT game_id FROM game_files WHERE path = ?1", [path.to_string_lossy()], |r| r.get::<_, i64>(0)).ok();
                        Some((id, path.to_path_buf(), fingerprint_cached(conn, path).ok()))
                    }
                    None => wanted.and_then(|w| find_game(conn, platform, w).ok().flatten().map(|f| (Some(f.game_id), f.path, Some(w.clone())))),
                })
            })
            .ok()
            .flatten();
        let (game_id, game_path, fp) = match found {
            Some((id, p, fp)) => (id, fp.is_some().then_some(p), fp),
            None => (None, None, None),
        };
        let t = game_id.and_then(|id| target(app, id));
        let (retroarch, core_file, exe) = match &t {
            Some((t, Some(Engine::Retroarch))) => (t.version.as_deref().and_then(super::ra_version), t.core.clone(), Some(PathBuf::from(&t.package))),
            _ => (None, None, None),
        };
        let installed = core_file.as_deref().map(super::ra_core_file).as_deref() == Some(host.core.file.as_str());
        let mut m = Manifest {
            v: FORMAT_VERSION,
            os: Os::current(),
            engine: Engine::Retroarch,
            retroarch,
            dolphin: None,
            ppsspp: None,
            emu: None,
            lan: false,
            core: CoreInfo { file: host.core.file.clone(), name: None, version: None, installed },
            game: GameMatch { found: fp.is_some(), fingerprint: fp },
            status: Status::Ready,
            problems: Vec::new(),
        };
        m.problems = evaluate(host, &m, &profile);
        m.status = status_of(&m.problems);
        let core_path = core_file.filter(|_| installed).map(PathBuf::from);
        Prepared { manifest: m, exe, core_path, game_path, game_id, profile }
    }

    /// Lance RetroArch Android en invité (expérimental, §40.7) : pont et réponse à la découverte
    /// LAN de RetroArch, réglages du salon dans le fichier de lancement. Le joueur choisit le salon
    /// dans Jeu en ligne › Hôtes LAN ; le pont fournit le mot de passe.
    pub fn run_retroarch_guest(app: &AppHandle, game_id: i64, args: &[String], settings: Vec<(String, String)>, ad: super::super::ra_lan::Ad, on_end: EndHook) -> Result<u32, String> {
        use super::super::ra_lan::{GuestLan, Upstream, DISCOVERY_PORT};
        let unavailable = || "Le jeu en ligne n'est pas encore disponible sur Android.".to_string();
        let upstream = Upstream::from_args(args).ok_or_else(unavailable)?;
        let password = settings.iter().find(|(k, _)| k == "netplay_password").map(|(_, v)| v.clone()).unwrap_or_default();
        let lan = GuestLan::start(upstream, password, ad, DISCOVERY_PORT).map_err(|_| unavailable())?;
        let end: EndHook = Box::new(move |e: &Ended| {
            drop(lan);
            on_end(e);
        });
        let prefs = crate::android_emu_config::Prefs { menu: true, ..Default::default() };
        launcher::launch_with(app, game_id, &prefs, Some(end), Some(settings)).map(|r| r.pid)
    }

    /// Lance l'émulateur du jeu par son intent habituel (Azahar, Eden : le joueur rejoint la salle
    /// dans l'émulateur, vers le pont d'iBox).
    pub fn run_engine(app: &AppHandle, game_id: i64, on_end: EndHook) -> Result<u32, String> {
        let prefs = crate::android_emu_config::Prefs { menu: true, ..Default::default() };
        launcher::launch_with(app, game_id, &prefs, Some(on_end), None).map(|r| r.pid)
    }

    /// Lance PPSSPP Android sur le jeu, réglages de la partie écrits dans `ppsspp.ini` et remis
    /// au retour dans iBox (avant `on_end`).
    pub fn run_ppsspp(app: &AppHandle, game_id: i64, nick: &str, account: &str, pending: PathBuf, on_end: EndHook) -> Result<u32, String> {
        let system = super::ppsspp_system().ok_or("Dossier PSP de PPSSPP introuvable : ouvrez PPSSPP une fois, puis réessayez.")?;
        let settings = ppsspp::settings(nick, &ppsspp::mac_for(account));
        let restore = super::write_ppsspp(&system, &settings, &pending).ok_or("Réglages de PPSSPP impossibles à écrire.")?;
        let (restore2, pending2) = (restore.clone(), pending.clone());
        let end: EndHook = Box::new(move |e: &Ended| {
            ppsspp::put_back(&restore2, &pending2);
            on_end(e);
        });
        let prefs = crate::android_emu_config::Prefs { menu: true, ..Default::default() };
        match launcher::launch_with(app, game_id, &prefs, Some(end), None) {
            Ok(r) => Ok(r.pid),
            Err(e) => {
                ppsspp::put_back(&restore, &pending);
                Err(e)
            }
        }
    }

    /// Le jeu seul, sans réseau (« Jouer seul » d'un salon).
    pub fn run_solo(app: &AppHandle, game_id: i64) -> Result<(), String> {
        let prefs = crate::android_emu_config::Prefs { menu: true, ..Default::default() };
        launcher::launch(app, game_id, &prefs).map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moteurs_android() {
        assert_eq!(engine_of("PPSSPP", true, "psp"), Some(Engine::Ppsspp));
        assert_eq!(engine_of("RETROARCH", false, "psp"), Some(Engine::Retroarch));
        assert_eq!(engine_of("RETROARCH", false, "snes"), Some(Engine::Retroarch));
        assert_eq!(engine_of("DOLPHIN", true, "gamecube"), Some(Engine::Dolphin));
        assert_eq!(engine_of("AZAHAR", true, "n3ds"), Some(Engine::Azahar));
        assert_eq!(engine_of("LIME3DS", true, "n3ds"), Some(Engine::Azahar));
        assert_eq!(engine_of("EDEN-DUO", true, "switch"), Some(Engine::Eden));
        assert_eq!(engine_of("KENJI-NX", true, "switch"), None);
        assert_eq!(support(Engine::Azahar), (true, true));
        assert_eq!(support(Engine::Eden), (false, true));
        assert_eq!(support(Engine::Flycast), (true, true));
        assert_eq!(engine_of("FLYCAST", true, "dreamcast"), Some(Engine::Flycast));
        assert_eq!(engine_of("FLYCAST", true, "n64"), None);
        assert_eq!(support(Engine::Melonds), (false, false));
        assert_eq!(support(Engine::Ppsspp), (true, true));
        assert_eq!(support(Engine::Retroarch), (true, false));
        assert_eq!(support(Engine::Dolphin), (false, false));
    }

    #[test]
    fn hote_retroarch() {
        assert_eq!(ra_core_file("snes9x_libretro_android.so"), "snes9x_libretro");
        assert_eq!(ra_core_file("mupen64plus_next_gles3_libretro_android.so"), "mupen64plus_next_gles3_libretro");
        assert_eq!(ra_version("1.22.2"), Some("1.22.2".into()));
        assert_eq!(ra_version("1.22.2_GIT"), Some("1.22.2".into()));
        assert_eq!(ra_version("abc"), None);
        let args = super::super::launch::host_args(55437, "Thor", Path::new("/tmp/x.log"));
        let (port, keys) = ra_host_keys(&args, vec![("netplay_password".into(), "p".into())]).unwrap();
        assert_eq!(port, 55437);
        assert!(keys.contains(&("netplay_ip_port".into(), "55437".into())));
        assert!(keys.contains(&("netplay_nickname".into(), "Thor".into())));
        assert!(keys.contains(&("netplay_password".into(), "p".into())));
        assert!(ra_host_keys(&["--host".into()], Vec::new()).is_none());
        assert!(ra_playing("GET_STATUS PLAYING snes,Mario,crc32=1234"));
        assert!(ra_playing("GET_STATUS PAUSED snes,Mario,crc32=1234"));
        assert!(!ra_playing("GET_STATUS CONTENTLESS"));
    }

    #[test]
    fn reglages_ppsspp_poses_puis_remis() {
        let ini = "[Network]\nEnableWlan = False\nproAdhocServer = socom.cc\n\n[SystemParam]\nNickName = atzski\nButtonPreference = 1\n";
        let settings = super::super::ppsspp::settings("Thor", "02:00:00:00:00:01");
        let (text, before) = apply_ppsspp(ini, &settings);
        assert!(text.contains("EnableWlan = True"));
        assert!(text.contains("proAdhocServer = 127.0.0.1"));
        assert!(text.contains("AdhocServerRelayMode = 1"));
        assert!(text.contains("NickName = Thor"));
        assert!(text.contains("ButtonPreference = 1"));
        assert_eq!(text.matches("[Network]").count(), 1);
        // retour : texte d'origine à l'identique
        assert_eq!(super::super::ppsspp::restore(&text, &before).as_deref(), Some(ini));
    }

    #[test]
    fn reglages_flycast_depuis_config() {
        let args = super::super::engines::flycast_args(true, false, 51000, Path::new("/jeux/jeu.chd"));
        let s = flycast_settings(&args);
        assert!(s.contains(&("network".into(), "GGPO".into(), "yes".into())));
        assert!(s.contains(&("network".into(), "ActAsServer".into(), "no".into())));
        assert!(s.contains(&("network".into(), "server".into(), "127.0.0.1:51000".into())));
        assert!(!s.iter().any(|(sec, _, _)| sec == "window"));
        let ini = "[network]\nGGPO = no\nDNS = dns.flyca.st\n\n[window]\nfullscreen = yes\n";
        let refs: Vec<(&str, &str, String)> = s.iter().map(|(a, b, c)| (a.as_str(), b.as_str(), c.clone())).collect();
        let (text, before) = apply_ppsspp(ini, &refs);
        assert!(text.contains("GGPO = yes") && text.contains("server = 127.0.0.1:51000") && text.contains("DNS = dns.flyca.st"));
        assert_eq!(super::super::ppsspp::restore(&text, &before).map(|t| t.contains("GGPO = no")), Some(true));
    }

    #[test]
    fn sections_absentes_creees() {
        let (text, before) = apply_ppsspp("[General]\nLanguage = fr_FR\n", &[("Network", "EnableWlan", "True".into())]);
        assert_eq!(text, "[General]\nLanguage = fr_FR\n[Network]\nEnableWlan = True\n");
        // la section créée reste, vide (PPSSPP écrit toujours `[Network]` lui-même)
        assert_eq!(super::super::ppsspp::restore(&text, &before).as_deref(), Some("[General]\nLanguage = fr_FR\n[Network]\n"));
    }

    #[test]
    fn ecriture_et_releve_sur_disque() {
        let dir = std::env::temp_dir().join(format!("ibox-android-ppsspp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("ppsspp.ini"), "[Network]\nEnableWlan = False\n").unwrap();
        let pending = dir.join("pending.json");
        let r = write_ppsspp(&dir, &[("Network", "EnableWlan", "True".into())], &pending).unwrap();
        assert!(std::fs::read_to_string(dir.join("ppsspp.ini")).unwrap().contains("EnableWlan = True"));
        assert!(pending.is_file());
        super::super::ppsspp::put_back(&r, &pending);
        assert_eq!(std::fs::read_to_string(dir.join("ppsspp.ini")).unwrap(), "[Network]\nEnableWlan = False\n");
        assert!(!pending.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn invite_refuse_pour_un_moteur_pas_encore_android() {
        let host = super::super::ppsspp::manifest(Some("1.20.4".into()), true, None);
        let mut ra = host.clone();
        ra.engine = Engine::Retroarch;
        let m = refused(&ra);
        assert_eq!(m.engine, Engine::Retroarch);
        assert_eq!(m.problems[0].code, Code::PlatformRefused);
        assert_eq!(m.status, super::super::types::Status::Blocked);
    }
}
