//! Autres moteurs du jeu en ligne (`docs/online-multiplayer/EMULATEURS.md`) : Flycast (GGPO),
//! xemu (System Link), Azahar et Eden (salles de jeu local), melonDS (réseau local de la DS).
//!
//! Partie sans effet de bord : manifeste (version de l'émulateur dans `emu`), empreinte du jeu,
//! règles, recherche du jeu chez l'invité, arguments et réglages écrits pour chaque émulateur. Le
//! transport (tunnel, commutateur, salle) et le lancement sont dans `session/engines.rs`.
//!
//! Empreintes : Flycast et melonDS reprennent celle de RetroArch (CRC du fichier, des archives et
//! des `.gdi`, en cache) ; xemu, Azahar et Eden lisent des images de plusieurs Go : `size` = taille
//! du fichier, `crc` = CRC32 du premier et du dernier Mio, `data` = identifiant de programme 3DS
//! quand il est lisible (`.3ds`, `.cci`, `.cxi`).

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension};

use super::compat::{flatpak_version, pe_file_version, Prepared};
use super::fingerprint::{find_game, fingerprint_cached};
use super::profiles::{for_engine, GameProfile, Support};
use super::types::{status_of, Code, CoreInfo, Engine, Fingerprint, GameMatch, Manifest, Os, Problem, Status, FORMAT_VERSION};
use crate::launcher::repo::LaunchPlan;

/// Comment l'empreinte d'un jeu est calculée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Print {
    /// Celle de RetroArch (`fingerprint.rs`), en cache.
    Full,
    /// Taille + CRC32 du premier et du dernier Mio (images de plusieurs Go).
    Head,
}

/// Ce qu'iBox sait d'un moteur.
#[derive(Debug)]
pub struct Spec {
    pub engine: Engine,
    /// Profil d'émulateur (`launcher::profiles`) et clé de `engines` dans les profils de jeu.
    pub profile: &'static str,
    pub name: &'static str,
    /// Même version exigée chez tous (protocole ou état de l'émulateur).
    pub same_version: bool,
    pub print: Print,
}

pub const SPECS: &[Spec] = &[
    Spec { engine: Engine::Flycast, profile: "flycast", name: "Flycast", same_version: true, print: Print::Full },
    Spec { engine: Engine::Xemu, profile: "xemu", name: "xemu", same_version: false, print: Print::Head },
    Spec { engine: Engine::Azahar, profile: "azahar", name: "Azahar", same_version: true, print: Print::Head },
    Spec { engine: Engine::Eden, profile: "eden", name: "Eden", same_version: true, print: Print::Head },
    Spec { engine: Engine::Melonds, profile: "melonds", name: "melonDS", same_version: true, print: Print::Full },
];

pub fn spec(engine: Engine) -> Option<&'static Spec> {
    SPECS.iter().find(|s| s.engine == engine)
}

/// Moteur d'un jeu d'après le profil de son émulateur ; `None` pour RetroArch, Dolphin, PPSSPP et les autres.
pub fn by_profile(profile_id: &str) -> Option<&'static Spec> {
    SPECS.iter().find(|s| s.profile == profile_id)
}

// ---- Empreinte ----

const MIB: u64 = 1 << 20;

fn head_crc(path: &Path) -> Option<(u64, String)> {
    let mut f = std::fs::File::open(path).ok()?;
    let size = f.metadata().ok()?.len();
    if size == 0 {
        return None;
    }
    let mut h = crc32fast::Hasher::new();
    let mut buf = vec![0u8; size.min(MIB) as usize];
    f.read_exact(&mut buf).ok()?;
    h.update(&buf);
    if size > MIB {
        let tail = (size - MIB).max(MIB);
        let mut end = vec![0u8; (size - tail) as usize];
        f.seek(SeekFrom::Start(tail)).ok()?;
        f.read_exact(&mut end).ok()?;
        h.update(&end);
    }
    Some((size, format!("{:08X}", h.finalize())))
}

/// Empreinte « tête et queue » d'une image de jeu ; `None` pour un fichier vide ou illisible.
pub fn head_fingerprint(engine: Engine, path: &Path) -> Option<Fingerprint> {
    let (size, crc) = head_crc(path)?;
    let data = match engine {
        Engine::Azahar => crate::smartconfig::adapters::azahar::program_id(path).ok().map(|id| format!("{id:016X}")),
        _ => None,
    };
    Some(Fingerprint { crc, size, data, patch: None })
}

pub(crate) fn fingerprint_of(conn: &Connection, spec: &Spec, path: &Path) -> Option<Fingerprint> {
    match spec.print {
        Print::Full => fingerprint_cached(conn, path).ok(),
        Print::Head => head_fingerprint(spec.engine, path),
    }
}

/// Cherche le jeu de l'hôte dans la bibliothèque (même console).
pub(crate) fn find(conn: &Connection, spec: &Spec, platform_id: &str, wanted: &Fingerprint) -> Option<(i64, PathBuf)> {
    if spec.print == Print::Full {
        return find_game(conn, platform_id, wanted).ok().flatten().map(|f| (f.game_id, f.path));
    }
    let mut stmt = conn
        .prepare(
            "SELECT f.game_id, f.path FROM game_files f JOIN games g ON g.id = f.game_id
             WHERE g.platform_id = ?1 AND f.role = 'main' AND f.status = 'present' AND f.size = ?2 ORDER BY f.game_id, f.id",
        )
        .ok()?;
    let rows: Vec<(i64, String)> = stmt.query_map(rusqlite::params![platform_id, wanted.size as i64], |r| Ok((r.get(0)?, r.get(1)?))).ok()?.filter_map(Result::ok).collect();
    rows.into_iter().map(|(id, p)| (id, PathBuf::from(p))).find(|(_, p)| head_fingerprint(spec.engine, p).as_ref() == Some(wanted))
}

// ---- Version ----

/// `v2.5.0.0` → `2.5`, `0.8.140` → `0.8.140`, `2127.1` → `2127.1` : même écriture pour la ressource
/// Windows, la version notée par iBox et `flatpak info`.
pub fn clean_version(text: &str) -> Option<String> {
    let t = text.trim().trim_start_matches(['v', 'V']);
    let start = t.find(|c: char| c.is_ascii_digit())?;
    let t = &t[start..];
    let end = t.find(|c: char| !(c.is_ascii_digit() || c == '.')).unwrap_or(t.len());
    let mut parts: Vec<&str> = t[..end].split('.').filter(|p| !p.is_empty()).collect();
    while parts.len() > 1 && parts.last().is_some_and(|p| p.chars().all(|c| c == '0')) {
        parts.pop();
    }
    (!parts.is_empty()).then(|| parts.join("."))
}

pub(crate) fn version(conn: &Connection, emulator_id: Option<i64>, exe: &Path) -> Option<String> {
    let noted: Option<String> = emulator_id
        .and_then(|id| conn.query_row("SELECT version FROM emulators WHERE id = ?1", [id], |r| r.get::<_, Option<String>>(0)).optional().ok().flatten().flatten());
    noted
        .as_deref()
        .and_then(clean_version)
        .or_else(|| pe_file_version(exe).as_deref().and_then(clean_version))
        .or_else(|| flatpak_version(exe).as_deref().and_then(clean_version))
}

// ---- Règles ----

/// Règles d'un salon de ce moteur, sans effet de bord : problèmes de `mine` face à `host`.
pub fn evaluate(spec: &Spec, host: &Manifest, mine: &Manifest, profile: &GameProfile) -> Vec<Problem> {
    let mut out = Vec::new();
    if !mine.core.installed {
        out.push(Problem { code: Code::EmuMissing, expected: Some(spec.name.into()), actual: None });
    } else if let (true, Some(h), Some(m)) = (spec.same_version, &host.emu, &mine.emu) {
        if h != m {
            out.push(Problem::diff(Code::EmuVersionDiffers, h.clone(), m.clone()));
        }
    }
    match (&host.game.fingerprint, mine.game.found, &mine.game.fingerprint) {
        (Some(h), true, Some(m)) if !h.same_game(m) => {
            let (expected, actual) = if h.data.is_some() && h.data != m.data { (h.data.clone(), m.data.clone()) } else { (Some(h.crc.clone()), Some(m.crc.clone())) };
            out.push(Problem { code: Code::GameDifferent, expected, actual });
        }
        (Some(_), true, Some(_)) => {}
        _ => out.push(Problem::new(Code::GameNotFound)),
    }
    match profile.netplay {
        Support::Unsupported => out.push(Problem::new(Code::NetplayUnsupported)),
        Support::Discouraged => out.push(Problem::new(Code::NetplayDiscouraged)),
        Support::Ok => {}
    }
    out
}

pub(crate) fn manifest(spec: &Spec, version: Option<String>, installed: bool, fingerprint: Option<Fingerprint>) -> Manifest {
    Manifest {
        v: FORMAT_VERSION,
        os: Os::current(),
        engine: spec.engine,
        retroarch: None,
        dolphin: None,
        ppsspp: None,
        emu: version.clone(),
        lan: false,
        core: CoreInfo { file: spec.profile.into(), name: Some(spec.name.into()), version, installed },
        game: GameMatch { found: fingerprint.is_some(), fingerprint },
        status: Status::Ready,
        problems: Vec::new(),
    }
}

pub(crate) fn finish(spec: &Spec, mut m: Manifest, host: &Manifest, profile: &GameProfile) -> Manifest {
    m.problems = evaluate(spec, host, &m, profile);
    m.status = status_of(&m.problems);
    m
}

/// Hôte : manifeste du jeu lancé par l'émulateur de `spec`.
pub fn host_prepare(conn: &Connection, plan: &LaunchPlan, spec: &Spec) -> Result<Prepared, Problem> {
    let profile = for_engine(spec.profile, &plan.platform_id);
    if profile.netplay == Support::Unsupported {
        return Err(Problem::new(Code::NetplayUnsupported));
    }
    let exe = PathBuf::from(&plan.exe);
    let game_path = PathBuf::from(&plan.game_path);
    let fp = fingerprint_of(conn, spec, &game_path).ok_or_else(|| Problem::new(Code::GameNotFound))?;
    let m = manifest(spec, version(conn, plan.emulator_id, &exe), exe.is_file() || exe.parent().is_some_and(|d| d.ends_with("flatpak/exports/bin")), Some(fp));
    let m = finish(spec, m.clone(), &m, &profile);
    Ok(Prepared { manifest: m, exe: Some(exe), core_path: None, game_path: Some(game_path), game_id: Some(plan.game_id), profile })
}

/// Émulateurs de ce moteur enregistrés, celui de la console d'abord : (id, exécutable).
fn candidates(conn: &Connection, spec: &Spec, platform_id: &str) -> Vec<(i64, PathBuf)> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT e.id, e.exe_path FROM emulators e WHERE e.profile_id = ?1
         ORDER BY e.id = (SELECT emulator_id FROM platform_emulators WHERE platform_id = ?2) DESC, e.id",
    ) else {
        return Vec::new();
    };
    stmt.query_map([spec.profile, platform_id], |r| Ok((r.get::<_, i64>(0)?, PathBuf::from(r.get::<_, String>(1)?))))
        .and_then(|rows| rows.collect::<rusqlite::Result<Vec<_>>>())
        .unwrap_or_default()
        .into_iter()
        .filter(|(_, exe)| exe.is_file() || exe.parent().is_some_and(|d| d.ends_with("flatpak/exports/bin")))
        .collect()
}

/// Invité : cherche le jeu de l'hôte (ou vérifie `chosen`) et l'émulateur, puis compare. Ne renvoie
/// jamais d'erreur : les problèmes sont dans le manifeste.
pub fn guest_prepare(conn: &Connection, host: &Manifest, platform_id: &str, chosen: Option<&Path>) -> Prepared {
    let spec = spec(host.engine).unwrap_or(&SPECS[0]);
    let profile = for_engine(spec.profile, platform_id);
    let found: Vec<(i64, PathBuf, Option<String>)> = candidates(conn, spec, platform_id)
        .into_iter()
        .map(|(id, exe)| {
            let v = version(conn, Some(id), &exe);
            (id, exe, v)
        })
        .collect();
    // la même version que l'hôte d'abord, sinon celui de la console
    let pick = found.iter().find(|(_, _, v)| v.is_some() && v == &host.emu).or_else(|| found.first()).cloned();
    let (game_path, game_id, fp) = match chosen {
        Some(path) => {
            let fp = fingerprint_of(conn, spec, path);
            let id = conn.query_row("SELECT game_id FROM game_files WHERE path = ?1", [path.to_string_lossy()], |r| r.get::<_, i64>(0)).optional().ok().flatten();
            (fp.is_some().then(|| path.to_path_buf()), id, fp)
        }
        None => match host.game.fingerprint.as_ref().and_then(|w| find(conn, spec, platform_id, w).map(|f| (f, w.clone()))) {
            Some(((id, path), fp)) => (Some(path), Some(id), Some(fp)),
            None => (None, None, None),
        },
    };
    let (exe, version) = match pick {
        Some((_, exe, v)) => (Some(exe), v),
        None => (None, None),
    };
    let m = finish(spec, manifest(spec, version, exe.is_some(), fp), host, &profile);
    Prepared { manifest: m, exe, core_path: None, game_path, game_id, profile }
}

// ---- Flycast (GGPO) ----

/// Port GGPO de Flycast (`core/network/ggpo.cpp`, `SERVER_PORT`).
pub const FLYCAST_GGPO_PORT: u16 = 19713;

/// Arguments de Flycast : réglages transitoires (`-config`, jamais enregistrés dans `emu.cfg`), puis
/// le jeu. `peer_port` : port local d'iBox où Flycast envoie au joueur d'en face. GGPO démarre seul
/// au chargement du jeu ; UPnP coupé ; mêmes axes analogiques des deux côtés (sinon Flycast refuse).
pub fn flycast_args(fullscreen: bool, host: bool, peer_port: u16, game: &Path) -> Vec<String> {
    let mut cfg = Vec::new();
    if fullscreen {
        cfg.push("window:fullscreen=yes".to_string());
    }
    cfg.extend([
        "network:GGPO=yes".to_string(),
        format!("network:ActAsServer={}", if host { "yes" } else { "no" }),
        format!("network:server=127.0.0.1:{peer_port}"),
        "network:EnableUPnP=no".to_string(),
        "network:GGPOAnalogAxes=0".to_string(),
        "network:GGPOChat=no".to_string(),
    ]);
    vec!["-config".into(), cfg.join(","), game.display().to_string()]
}

// ---- xemu (System Link) ----

/// Fichier de réglages de xemu (`SDL_GetPrefPath("xemu", "xemu")` ou `xemu.toml` à côté du
/// programme, mode portable) [S : chemins tirés de la documentation de xemu].
pub fn xemu_config(exe: &Path) -> Option<PathBuf> {
    let portable = exe.parent().map(|d| d.join("xemu.toml")).filter(|p| p.is_file());
    if portable.is_some() {
        return portable;
    }
    let candidates: Vec<PathBuf> = if cfg!(windows) {
        std::env::var_os("APPDATA").map(|a| vec![PathBuf::from(a).join("xemu").join("xemu").join("xemu.toml")]).unwrap_or_default()
    } else {
        let home = crate::paths::home();
        let mut v = Vec::new();
        if let Some(h) = &home {
            if crate::smartconfig::platform::flatpak_id(exe).is_some() {
                v.push(h.join(".var/app/app.xemu.xemu/data/xemu/xemu/xemu.toml"));
            }
            let data = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).unwrap_or_else(|| h.join(".local/share"));
            v.push(data.join("xemu/xemu/xemu.toml"));
        }
        v
    };
    candidates.into_iter().find(|p| p.is_file())
}

/// Réglages de xemu pour le System Link : ceux du joueur (BIOS, disque dur, manettes), sans leurs
/// sections `[net…]`, puis le réseau en tunnel UDP entre `127.0.0.1:<xemu>` et `127.0.0.1:<ibox>`.
pub fn xemu_toml(user: &str, xemu_port: u16, ibox_port: u16) -> String {
    xemu_net_toml(user, &format!("\n[net]\nenable = true\nbackend = 'udp'\n\n[net.udp]\nbind_addr = '127.0.0.1:{xemu_port}'\nremote_addr = '127.0.0.1:{ibox_port}'\n"))
}

/// Réglages du joueur sans leurs sections `[net…]`, suivis de `net` (réseau de la partie).
pub fn xemu_net_toml(user: &str, net: &str) -> String {
    let mut out = String::new();
    let mut skip = false;
    for line in user.lines() {
        let t = line.trim();
        if t.starts_with('[') {
            let name = t.trim_start_matches('[').trim_end_matches(']').trim();
            skip = name == "net" || name.starts_with("net.");
        } else if !skip && (t.starts_with("net.") || t.starts_with("net ") || t.starts_with("net=")) {
            continue;
        }
        if !skip {
            out.push_str(line);
            out.push('\n');
        }
    }
    out.push_str(net);
    out
}

/// Arguments de xemu : réglages du salon (`-config_path`), puis le disque.
pub fn xemu_args(fullscreen: bool, config: &Path, game: &Path) -> Vec<String> {
    let mut a = Vec::new();
    if fullscreen {
        a.push("-full-screen".into());
    }
    a.extend(["-config_path".into(), config.display().to_string(), "-dvd_path".into(), game.display().to_string()]);
    a
}

// ---- Azahar et Eden (salles) ----

/// Port par défaut des salles (`src/network/room.h` d'Azahar et d'Eden, `DefaultRoomPort`).
pub const ROOM_PORT: u16 = 24872;

/// Programme de salle livré à côté de l'émulateur, s'il existe (anciennes versions, paquets Linux).
fn room_sibling(engine: Engine, exe: &Path) -> Option<PathBuf> {
    let names: &[&str] = match engine {
        Engine::Azahar => &["azahar-room", "citra-room", "lime3ds-room"],
        Engine::Eden => &["eden-room", "yuzu-room"],
        _ => return None,
    };
    let dir = exe.parent()?;
    names.iter().map(|n| dir.join(if cfg!(windows) { format!("{n}.exe") } else { (*n).to_string() })).find(|p| p.is_file())
}

/// Nom de salle et jeu annoncé : sans caractère de contrôle, 40 caractères au plus.
fn label(text: &str) -> String {
    let t: String = text.chars().filter(|c| !c.is_control()).take(40).collect::<String>().trim().to_string();
    if t.is_empty() {
        "iBox".into()
    } else {
        t
    }
}

/// Serveur de salle privée (ni jeton ni annonce : « Hosting a private room »), sur `port` :
/// programme voisin, sinon l'émulateur lui-même avec `--room` (`citra_room.cpp`, `yuzu_room.cpp`).
/// Eden écoute sur 127.0.0.1 seulement (`--bind-address`) ; Azahar n'a pas cette option.
pub fn room_command(engine: Engine, exe: &Path, port: u16, members: u8, game: &str) -> (PathBuf, Vec<String>) {
    let (program, mut args) = match room_sibling(engine, exe) {
        Some(p) => (p, Vec::new()),
        None => (exe.to_path_buf(), vec!["--room".to_string()]),
    };
    args.extend(["--room-name".into(), "iBox".into(), "--port".into(), port.to_string()]);
    match engine {
        Engine::Eden => args.extend([
            "--max-members".into(),
            members.clamp(2, 16).to_string(),
            "--preferred-game".into(),
            label(game),
            "--bind-address".into(),
            "127.0.0.1".into(),
        ]),
        _ => args.extend(["--max_members".into(), members.clamp(2, 16).to_string(), "--preferred-app".into(), label(game)]),
    }
    (program, args)
}

/// Fichier `qt-config.ini` de l'émulateur (dossier trouvé par l'adaptateur de réglages d'iBox).
pub fn qt_config(profile: &str, exe: &Path) -> Option<PathBuf> {
    let adapter = crate::smartconfig::adapters::by_id(profile)?;
    let install = crate::smartconfig::adapters::Install { profile_id: profile.into(), exe: exe.to_path_buf(), version: None, core: None };
    let loc = crate::smartconfig::platform::locate(adapter.as_ref(), &install).ok()?;
    Some(loc.config_root.join("qt-config.ini")).filter(|p| p.is_file())
}

/// Préremplit la fenêtre « Connexion directe » (`[Multiplayer]` : adresse, port, pseudo) au format
/// QSettings : `clé\default=false` puis `clé=valeur`, sinon la valeur par défaut l'emporte.
pub fn prefill_direct_connect(ini: &[u8], port: u16, nick: &str) -> Option<Vec<u8>> {
    let mut doc = crate::smartconfig::ini::Ini::parse(ini).ok()?;
    for (key, value) in [("ip", "127.0.0.1".to_string()), ("port", port.to_string()), ("nickname", label(nick))] {
        doc.set("Multiplayer", &format!("{key}\\default"), "false");
        doc.set("Multiplayer", key, &value);
    }
    Some(doc.to_bytes())
}

// ---- melonDS ----

/// Port de jeu du réseau local de melonDS (`src/net/LAN.cpp`, `kLANPort`), fixe chez l'hôte et
/// l'invité (l'adresse tapée n'a pas de port).
pub const MELONDS_LAN_PORT: u16 = 7064;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moteurs_par_profil() {
        assert_eq!(by_profile("flycast").map(|s| s.engine), Some(Engine::Flycast));
        assert_eq!(by_profile("xemu").map(|s| s.engine), Some(Engine::Xemu));
        assert_eq!(by_profile("melonds").map(|s| s.engine), Some(Engine::Melonds));
        assert!(by_profile("retroarch").is_none() && by_profile("dolphin").is_none());
        assert!(SPECS.iter().all(|s| s.engine.is_extra()));
    }

    #[test]
    fn versions_nettoyees() {
        assert_eq!(clean_version("v2.5.0.0").as_deref(), Some("2.5"));
        assert_eq!(clean_version("0.8.140").as_deref(), Some("0.8.140"));
        assert_eq!(clean_version("2127.1").as_deref(), Some("2127.1"));
        assert_eq!(clean_version("Azahar 2127.1 (abc)").as_deref(), Some("2127.1"));
        assert_eq!(clean_version("v0.0.4-rc1").as_deref(), Some("0.0.4"));
        assert_eq!(clean_version("rien"), None);
    }

    fn m(engine: Engine, emu: Option<&str>, installed: bool, fp: Option<Fingerprint>) -> Manifest {
        let s = spec(engine).unwrap();
        manifest(s, emu.map(str::to_string), installed, fp)
    }

    fn fp(crc: &str, data: Option<&str>) -> Fingerprint {
        Fingerprint { crc: crc.into(), size: 10, data: data.map(str::to_string), patch: None }
    }

    #[test]
    fn regles() {
        let ok = GameProfile { netplay: Support::Ok, max_players: 2, cores: Vec::new(), note: None };
        let host = m(Engine::Flycast, Some("2.5"), true, Some(fp("AAAAAAAA", None)));
        let s = spec(Engine::Flycast).unwrap();
        assert!(evaluate(s, &host, &host, &ok).is_empty());
        let other = m(Engine::Flycast, Some("2.4"), true, Some(fp("AAAAAAAA", None)));
        assert_eq!(evaluate(s, &host, &other, &ok), vec![Problem::diff(Code::EmuVersionDiffers, "2.5", "2.4")]);
        let missing = m(Engine::Flycast, None, false, None);
        let codes: Vec<Code> = evaluate(s, &host, &missing, &ok).into_iter().map(|p| p.code).collect();
        assert_eq!(codes, vec![Code::EmuMissing, Code::GameNotFound]);
        let wrong = m(Engine::Flycast, Some("2.5"), true, Some(fp("BBBBBBBB", None)));
        assert_eq!(evaluate(s, &host, &wrong, &ok), vec![Problem::diff(Code::GameDifferent, "AAAAAAAA", "BBBBBBBB")]);
        // xemu : la version ne compte pas (trames Ethernet)
        let x = spec(Engine::Xemu).unwrap();
        let xh = m(Engine::Xemu, Some("0.8.140"), true, Some(fp("AAAAAAAA", None)));
        let xg = m(Engine::Xemu, Some("0.8.120"), true, Some(fp("AAAAAAAA", None)));
        assert!(evaluate(x, &xh, &xg, &ok).is_empty());
        // 3DS : l'identifiant de programme est montré plutôt que le CRC
        let a = spec(Engine::Azahar).unwrap();
        let ah = m(Engine::Azahar, Some("2127.1"), true, Some(fp("AAAAAAAA", Some("0004000000055D00"))));
        let ag = m(Engine::Azahar, Some("2127.1"), true, Some(fp("CCCCCCCC", Some("0004000000055E00"))));
        assert_eq!(evaluate(a, &ah, &ag, &ok), vec![Problem::diff(Code::GameDifferent, "0004000000055D00", "0004000000055E00")]);
        let json = serde_json::to_value(&ah).unwrap();
        assert_eq!((json["engine"].as_str(), json["emu"].as_str()), (Some("azahar"), Some("2127.1")));
    }

    #[test]
    fn empreinte_tete_et_queue() {
        let dir = tempfile::tempdir().unwrap();
        let small = dir.path().join("petit.iso");
        std::fs::write(&small, b"bonjour").unwrap();
        let a = head_fingerprint(Engine::Xemu, &small).unwrap();
        assert_eq!((a.size, a.crc.len()), (7, 8));
        let big = dir.path().join("grand.iso");
        let mut data = vec![1u8; (3 * MIB) as usize];
        std::fs::write(&big, &data).unwrap();
        let b1 = head_fingerprint(Engine::Xemu, &big).unwrap();
        // le milieu ne compte pas, la fin oui
        data[(MIB + 10) as usize] = 9;
        std::fs::write(&big, &data).unwrap();
        assert_eq!(head_fingerprint(Engine::Xemu, &big).unwrap(), b1);
        *data.last_mut().unwrap() = 9;
        std::fs::write(&big, &data).unwrap();
        assert_ne!(head_fingerprint(Engine::Xemu, &big).unwrap(), b1);
        assert!(head_fingerprint(Engine::Xemu, &dir.path().join("absent.iso")).is_none());
    }

    #[test]
    fn arguments_de_flycast() {
        let a = flycast_args(true, true, 40000, Path::new("mvc2.zip"));
        assert_eq!(a[0], "-config");
        assert_eq!(
            a[1],
            "window:fullscreen=yes,network:GGPO=yes,network:ActAsServer=yes,network:server=127.0.0.1:40000,network:EnableUPnP=no,network:GGPOAnalogAxes=0,network:GGPOChat=no"
        );
        assert_eq!(a[2], "mvc2.zip");
        let g = flycast_args(false, false, 41000, Path::new("mvc2.zip"));
        assert!(g[1].starts_with("network:GGPO=yes,network:ActAsServer=no,network:server=127.0.0.1:41000"));
    }

    #[test]
    fn reglages_de_xemu() {
        let user = "[general]\nshow_welcome = false\n\n[net]\nenable = true\nbackend = 'pcap'\n\n[net.pcap]\nnetif = 'eth0'\n\n[sys.files]\nbootrom_path = 'C:/x/mcpx.bin'\n";
        let t = xemu_toml(user, 9368, 40000);
        assert!(t.contains("show_welcome = false") && t.contains("bootrom_path = 'C:/x/mcpx.bin'"));
        assert!(!t.contains("pcap"));
        assert_eq!(t.matches("[net]").count(), 1);
        assert!(t.contains("backend = 'udp'") && t.contains("bind_addr = '127.0.0.1:9368'") && t.contains("remote_addr = '127.0.0.1:40000'"));
        let a = xemu_args(true, Path::new("net.toml"), Path::new("halo.iso"));
        assert_eq!(a, vec!["-full-screen", "-config_path", "net.toml", "-dvd_path", "halo.iso"]);
    }

    #[test]
    fn salles_et_connexion_directe() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join(if cfg!(windows) { "azahar.exe" } else { "azahar" });
        let (p, a) = room_command(Engine::Azahar, &exe, 24872, 4, "Pokémon X");
        assert_eq!(p, exe);
        assert_eq!(a, vec!["--room", "--room-name", "iBox", "--port", "24872", "--max_members", "4", "--preferred-app", "Pokémon X"]);
        let eden = dir.path().join(if cfg!(windows) { "eden.exe" } else { "eden" });
        let room = dir.path().join(if cfg!(windows) { "eden-room.exe" } else { "eden-room" });
        std::fs::write(&room, b"").unwrap();
        let (p, a) = room_command(Engine::Eden, &eden, 30000, 8, "Mario Kart 8 Deluxe");
        assert_eq!(p, room);
        assert_eq!(a[..4], ["--room-name", "iBox", "--port", "30000"]);
        assert!(a.ends_with(&["--bind-address".to_string(), "127.0.0.1".to_string()]));
        let ini = prefill_direct_connect(b"[Multiplayer]\r\nip\\default=true\r\nip=\r\n[UI]\r\ntheme=dark\r\n", 24872, "Léa").unwrap();
        let text = String::from_utf8(ini).unwrap();
        assert!(text.contains("ip=127.0.0.1") && text.contains("port=24872") && text.contains("nickname=Léa"));
        assert!(text.contains("ip\\default=false") && text.contains("theme=dark"));
    }
}
