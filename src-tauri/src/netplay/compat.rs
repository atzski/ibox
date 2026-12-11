//! Vérification de compatibilité (`docs/ONLINE-MULTIPLAYER.md` §7).
//!
//! - Version de RetroArch : ressource de version de l'exécutable (Windows), sinon version notée par
//!   iBox à l'installation, sinon `flatpak info` (lanceur Flatpak) ou `retroarch --version` (sans
//!   fenêtre, délai borné).
//! - Cœur : fichier `.dll`/`.so` dans le dossier des cœurs, nom et version lus dans `info/<cœur>.info`.
//! - Règles du §7.3 : [`evaluate`], sans effet de bord. Le salon plein (`LOBBY_FULL`) est décidé
//!   par iNetbox, qui connaît les membres.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use rusqlite::{Connection, OptionalExtension};

use super::fingerprint::{find_game, fingerprint_cached};
use super::profiles::{for_game, GameProfile, Support};
use super::types::{status_of, Code, CoreInfo, GameMatch, Manifest, Os, Problem, FORMAT_VERSION, MIN_RETROARCH};
use crate::launcher::{profiles as emu_profiles, repo, LaunchError};

/// Identifiant du profil d'émulateur RetroArch (`launcher::profiles`).
const RETROARCH: &str = "retroarch";

// ---- Versions ----

/// `1.22.2` dans un texte (`RetroArch: Frontend for libretro -- v1.22.2 -- abc --`, `Version: 1.22.2`).
fn parse_version_text(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut fallback = None;
    for (i, &b) in bytes.iter().enumerate() {
        if !b.is_ascii_digit() || (i > 0 && (bytes[i - 1].is_ascii_digit() || bytes[i - 1] == b'.')) {
            continue;
        }
        let rest = &text[i..];
        let end = rest.find(|c: char| !(c.is_ascii_digit() || c == '.')).unwrap_or(rest.len());
        let candidate = rest[..end].trim_end_matches('.');
        if candidate.split('.').count() < 2 {
            continue;
        }
        let after_v = i > 0 && matches!(bytes[i - 1], b'v' | b'V');
        if after_v {
            return Some(candidate.to_string());
        }
        fallback.get_or_insert_with(|| candidate.to_string());
    }
    fallback
}

/// Ressource de version d'un exécutable Windows (`VS_FIXEDFILEINFO`), lue dans le fichier :
/// rien n'est lancé. `None` si absente ou nulle.
pub(crate) fn pe_file_version(exe: &Path) -> Option<String> {
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(exe).ok()?.take(128 * 1024 * 1024).read_to_end(&mut bytes).ok()?;
    if !bytes.starts_with(b"MZ") {
        return None;
    }
    const SIGNATURE: [u8; 4] = 0xFEEF_04BDu32.to_le_bytes();
    let u32_at = |o: usize| bytes.get(o..o + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    let mut from = 0;
    while let Some(pos) = bytes[from..].windows(4).position(|w| w == SIGNATURE).map(|p| p + from) {
        from = pos + 4;
        // signature, version de la structure (1.0), puis FileVersionMS / FileVersionLS
        if u32_at(pos + 4) != Some(0x0001_0000) {
            continue;
        }
        let (ms, ls) = (u32_at(pos + 8)?, u32_at(pos + 12)?);
        let (major, minor, patch) = (ms >> 16, ms & 0xFFFF, ls >> 16);
        if major == 0 && minor == 0 {
            return None;
        }
        return Some(format!("{major}.{minor}.{patch}"));
    }
    None
}

/// Lance `cmd` sans fenêtre et lit sa sortie, abandonné au bout de 5 secondes.
fn run_quiet(mut cmd: Command) -> Option<String> {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().ok()?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if start.elapsed() < Duration::from_secs(5) => std::thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let out = child.wait_with_output().ok()?;
    Some(format!("{}\n{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)))
}

/// Lanceur Flatpak (`…/exports/bin/org.libretro.RetroArch`) : identifiant de l'application.
fn flatpak_app(exe: &Path) -> Option<String> {
    if cfg!(windows) {
        return None;
    }
    let name = exe.file_name()?.to_str()?;
    let in_exports = exe.parent().is_some_and(|p| p.ends_with("exports/bin"));
    (in_exports && crate::emulators::flatpak::valid_app_id(name)).then(|| name.to_string())
}

/// Version d'une application Flatpak d'après `flatpak info` (lanceur `…/exports/bin/<app>`), sinon `None`.
pub(crate) fn flatpak_version(exe: &Path) -> Option<String> {
    let app = flatpak_app(exe)?;
    let mut c = Command::new("flatpak");
    c.env("LC_ALL", "C").args(["info", &app]);
    Some(crate::emulators::flatpak::parse_version(&run_quiet(c)?))
}

/// Version demandée à RetroArch lui-même (`flatpak info` ou `--version`), sans interface.
fn version_from_command(exe: &Path) -> Option<String> {
    if let Some(app) = flatpak_app(exe) {
        let mut c = Command::new("flatpak");
        c.env("LC_ALL", "C").args(["info", &app]);
        let v = crate::emulators::flatpak::parse_version(&run_quiet(c)?);
        return parse_version_text(&v);
    }
    let mut c = Command::new(exe);
    c.arg("--version");
    parse_version_text(&run_quiet(c)?)
}

/// Version de RetroArch installée (`1.22.2`), lue sans lancer d'interface.
pub fn retroarch_version(exe: &Path) -> Option<String> {
    pe_file_version(exe).or_else(|| version_from_command(exe))
}

/// Version d'un RetroArch enregistré : fichier, puis version notée par iBox, puis commande.
fn emulator_version(conn: &Connection, emulator_id: Option<i64>, exe: &Path) -> Option<String> {
    if let Some(v) = pe_file_version(exe) {
        return Some(v);
    }
    let noted: Option<String> = emulator_id
        .and_then(|id| conn.query_row("SELECT version FROM emulators WHERE id = ?1", [id], |r| r.get::<_, Option<String>>(0)).optional().ok().flatten().flatten());
    noted.as_deref().and_then(parse_version_text).or_else(|| version_from_command(exe))
}

/// `v` ≥ `min` (versions `1.22.2`, `1.17`, suffixes ignorés).
pub fn version_at_least(v: &str, min: (u32, u32, u32)) -> bool {
    let v = v.trim().trim_start_matches(['v', 'V']);
    let mut parts = v.split('.').map(|p| {
        let digits: String = p.chars().take_while(char::is_ascii_digit).collect();
        digits.parse::<u32>().ok()
    });
    let Some(Some(major)) = parts.next() else { return false };
    let minor = parts.next().flatten().unwrap_or(0);
    let patch = parts.next().flatten().unwrap_or(0);
    (major, minor, patch) >= min
}

// ---- Cœurs ----

fn core_ext() -> &'static str {
    if cfg!(windows) {
        "dll"
    } else {
        "so"
    }
}

/// `snes9x_libretro.dll` → `snes9x_libretro`.
fn core_stem(name: &str) -> String {
    let p = Path::new(name);
    match p.extension().and_then(|e| e.to_str()) {
        Some(e) if e.eq_ignore_ascii_case("dll") || e.eq_ignore_ascii_case("so") || e.eq_ignore_ascii_case("dylib") => {
            p.file_stem().and_then(|s| s.to_str()).unwrap_or(name).to_string()
        }
        _ => p.file_name().and_then(|s| s.to_str()).unwrap_or(name).to_string(),
    }
}

fn core_path(exe: &Path, core_file: &str) -> PathBuf {
    emu_profiles::cores_dir(exe).join(format!("{core_file}.{}", core_ext()))
}

/// Dossiers où chercher `<cœur>.info`, du plus probable au moins probable.
fn info_dirs(exe: &Path) -> Vec<PathBuf> {
    let cores = emu_profiles::cores_dir(exe);
    let mut dirs = Vec::new();
    if let Some(d) = exe.parent() {
        dirs.push(d.join("info"));
    }
    if let Some(d) = cores.parent() {
        dirs.push(d.join("info"));
    }
    dirs.push(cores);
    if !cfg!(windows) {
        if let Some(app) = flatpak_app(exe) {
            if let Some(home) = crate::paths::home() {
                dirs.push(home.join(".local/share/flatpak/app").join(&app).join("current/active/files/share/libretro/info"));
            }
            dirs.push(PathBuf::from("/var/lib/flatpak/app").join(&app).join("current/active/files/share/libretro/info"));
        }
        dirs.push(PathBuf::from("/usr/share/libretro/info"));
        dirs.push(PathBuf::from("/usr/local/share/libretro/info"));
    }
    dirs
}

/// Valeur `clé = "valeur"` d'un fichier `.info`.
fn info_value(text: &str, key: &str) -> Option<String> {
    text.lines().find_map(|l| {
        let (k, v) = l.split_once('=')?;
        (k.trim() == key).then(|| v.trim().trim_matches('"').trim().to_string()).filter(|v| !v.is_empty())
    })
}

/// Cœur `core_file` (sans extension) de ce RetroArch : présent ? nom et version du fichier `.info`.
pub fn core_info(exe: &Path, core_file: &str) -> CoreInfo {
    let file = core_stem(core_file);
    let installed = core_path(exe, &file).is_file();
    let text = info_dirs(exe).into_iter().find_map(|d| std::fs::read_to_string(d.join(format!("{file}.info"))).ok());
    let (name, version) = match &text {
        Some(t) => (info_value(t, "corename"), info_value(t, "display_version")),
        None => (None, None),
    };
    CoreInfo { file, name, version, installed }
}

/// Ce que dit le `.info` d'un cœur de son netplay (`00_example_libretro.info` de libretro) :
/// `savestate_features = "deterministic"` (« netplay/runahead ») : conforme ; `serialized`
/// (rembobinage seulement) : déconseillé ; `basic` ou `savestate = "false"` : impossible. `None` :
/// rien d'écrit, le profil de la console décide seul.
pub fn netplay_from_info(text: &str) -> Option<Support> {
    if info_value(text, "savestate").is_some_and(|v| v.eq_ignore_ascii_case("false")) {
        return Some(Support::Unsupported);
    }
    match info_value(text, "savestate_features")?.to_ascii_lowercase().as_str() {
        "deterministic" => Some(Support::Ok),
        "serialized" => Some(Support::Discouraged),
        "basic" => Some(Support::Unsupported),
        _ => None,
    }
}

/// Netplay du cœur `core_file` de ce RetroArch, d'après son `.info`.
pub fn core_netplay(exe: &Path, core_file: &str) -> Option<Support> {
    let file = core_stem(core_file);
    let text = info_dirs(exe).into_iter().find_map(|d| std::fs::read_to_string(d.join(format!("{file}.info"))).ok())?;
    netplay_from_info(&text)
}

/// Le profil ne devient jamais plus permissif que le cœur : le plus prudent des deux l'emporte.
pub fn restrict(profile: &mut GameProfile, core: Option<Support>) {
    let rank = |s: Support| match s {
        Support::Ok => 0,
        Support::Discouraged => 1,
        Support::Unsupported => 2,
    };
    if let Some(c) = core.filter(|c| rank(*c) > rank(profile.netplay)) {
        profile.netplay = c;
    }
}

// ---- Préparation ----

/// Ce qu'il faut pour lancer RetroArch de ce côté.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Prepared {
    pub manifest: Manifest,
    /// RetroArch à lancer (None : absent, voir les problèmes du manifeste).
    pub exe: Option<PathBuf>,
    /// Chemin complet du cœur à passer à `-L`.
    pub core_path: Option<PathBuf>,
    /// Jeu à charger (hôte : le sien ; invité : celui trouvé ou choisi).
    pub game_path: Option<PathBuf>,
    pub game_id: Option<i64>,
    pub profile: GameProfile,
}

fn launch_problem(e: LaunchError) -> Problem {
    match e {
        // hôte : aucun cœur choisi pour la console (sans `expected`), ou cœur choisi absent (son fichier)
        LaunchError::NoCore { .. } => Problem::new(Code::CoreMissing),
        LaunchError::CoreMissing(path) => Problem {
            code: Code::CoreMissing,
            expected: Path::new(&path).file_name().and_then(|s| s.to_str()).map(str::to_string),
            actual: None,
        },
        LaunchError::GameMissing(_) | LaunchError::NotFound => Problem::new(Code::GameNotFound),
        _ => Problem::new(Code::RaMissing),
    }
}

/// Cœur passé à RetroArch : `-L <cœur>` ou `--libretro=<cœur>`.
fn core_from_args(args: &[String]) -> Option<PathBuf> {
    args.windows(2)
        .find(|w| w[0] == "-L" || w[0] == "--libretro")
        .map(|w| PathBuf::from(&w[1]))
        .or_else(|| args.iter().find_map(|a| a.strip_prefix("--libretro=")).map(PathBuf::from))
}

fn finish(mut manifest: Manifest, host: &Manifest, profile: &GameProfile) -> Manifest {
    manifest.problems = evaluate(host, &manifest, profile);
    manifest.status = status_of(&manifest.problems);
    manifest
}

/// Hôte : manifeste du jeu `game_id` (émulateur RetroArch du jeu, cœur de son plan de lancement).
/// `Err` quand la partie ne peut pas être proposée du tout (pas de RetroArch, pas de cœur, jeu
/// absent) ; les autres problèmes (RetroArch trop ancien, profil) sont dans le manifeste.
pub fn host_prepare(conn: &Connection, game_id: i64) -> Result<Prepared, Problem> {
    let plan = repo::plan(conn, game_id).map_err(launch_problem)?;
    // jeu GameCube ou Wii lancé par Dolphin : son propre netplay
    if plan.profile_id == super::dolphin::PROFILE {
        return super::dolphin::host_prepare(conn, &plan);
    }
    // jeu PSP lancé par PPSSPP : son mode ad hoc
    if plan.profile_id == super::ppsspp::PROFILE {
        return super::ppsspp::host_prepare(conn, &plan);
    }
    // Flycast, xemu, Azahar, Eden, melonDS : leur propre jeu en ligne (`engines.rs`)
    if let Some(spec) = super::engines::by_profile(&plan.profile_id) {
        return super::engines::host_prepare(conn, &plan, spec);
    }
    if plan.profile_id != RETROARCH {
        return Err(Problem { code: Code::RaMissing, expected: Some(RETROARCH.into()), actual: Some(plan.profile_id) });
    }
    let exe = PathBuf::from(&plan.exe);
    let core_path = core_from_args(&plan.args).ok_or_else(|| Problem::new(Code::CoreMissing))?;
    let core_name = core_path.file_name().and_then(|s| s.to_str()).ok_or_else(|| Problem::new(Code::CoreMissing))?;
    let mut core = core_info(&exe, core_name);
    core.installed = core_path.is_file();
    let game_path = PathBuf::from(&plan.game_path);
    let fp = fingerprint_cached(conn, &game_path).map_err(|_| Problem::new(Code::GameNotFound))?;
    let mut profile = for_game(&plan.platform_id, Some(&fp.crc));
    restrict(&mut profile, core_netplay(&exe, core_name));
    let manifest = Manifest {
        v: FORMAT_VERSION,
        os: Os::current(),
        engine: Default::default(),
        retroarch: emulator_version(conn, plan.emulator_id, &exe),
        dolphin: None,
        ppsspp: None,
        emu: None,
        lan: false,
        core,
        game: GameMatch { found: true, fingerprint: Some(fp) },
        status: super::types::Status::Ready,
        problems: Vec::new(),
    };
    let manifest = finish(manifest.clone(), &manifest, &profile);
    Ok(Prepared { manifest, exe: Some(exe), core_path: Some(core_path), game_path: Some(game_path), game_id: Some(game_id), profile })
}

/// RetroArch enregistrés, celui de la console d'abord : (id, exécutable).
fn retroarch_candidates(conn: &Connection, platform_id: &str) -> Vec<(i64, PathBuf)> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT e.id, e.exe_path FROM emulators e WHERE e.profile_id = ?1
         ORDER BY e.id = (SELECT emulator_id FROM platform_emulators WHERE platform_id = ?2) DESC, e.id",
    ) else {
        return Vec::new();
    };
    stmt.query_map([RETROARCH, platform_id], |r| Ok((r.get::<_, i64>(0)?, PathBuf::from(r.get::<_, String>(1)?))))
        .and_then(|rows| rows.collect::<rusqlite::Result<Vec<_>>>())
        .unwrap_or_default()
        .into_iter()
        .filter(|(_, exe)| exe.is_file())
        .collect()
}

/// Invité : cherche le jeu de l'hôte (ou vérifie `chosen`), RetroArch et le **cœur de l'hôte**,
/// puis compare avec le manifeste de l'hôte. Ne renvoie jamais d'erreur : les problèmes sont dans
/// le manifeste.
pub fn guest_prepare(conn: &Connection, host: &Manifest, platform_id: &str, chosen: Option<&Path>) -> Prepared {
    if host.engine == super::types::Engine::Dolphin {
        return super::dolphin::guest_prepare(conn, host, platform_id, chosen);
    }
    if host.engine == super::types::Engine::Ppsspp {
        return super::ppsspp::guest_prepare(conn, host, platform_id, chosen);
    }
    if host.engine.is_extra() {
        return super::engines::guest_prepare(conn, host, platform_id, chosen);
    }
    let wanted = host.game.fingerprint.as_ref();
    let mut profile = for_game(platform_id, wanted.map(|f| f.crc.as_str()));
    // RetroArch : celui qui a le cœur de l'hôte, la console d'abord ; sinon le premier
    let candidates = retroarch_candidates(conn, platform_id);
    let ra = candidates.iter().find(|(_, exe)| core_path(exe, &host.core.file).is_file()).or_else(|| candidates.first()).cloned();
    let (exe, core, core_file) = match &ra {
        Some((_, exe)) => {
            let core = core_info(exe, &host.core.file);
            let path = core.installed.then(|| core_path(exe, &core.file));
            (Some(exe.clone()), core, path)
        }
        None => (None, CoreInfo { file: host.core.file.clone(), name: None, version: None, installed: false }, None),
    };
    if let Some((_, exe)) = &ra {
        restrict(&mut profile, core_netplay(exe, &host.core.file));
    }
    let retroarch = ra.as_ref().and_then(|(id, exe)| emulator_version(conn, Some(*id), exe));
    // jeu : celui choisi à la main, sinon recherche par empreinte
    let (game_path, game_id, fp) = match chosen {
        Some(path) => {
            let fp = fingerprint_cached(conn, path).ok();
            let id = conn
                .query_row("SELECT game_id FROM game_files WHERE path = ?1", [path.to_string_lossy()], |r| r.get::<_, i64>(0))
                .optional()
                .ok()
                .flatten();
            (fp.is_some().then(|| path.to_path_buf()), id, fp)
        }
        None => match wanted.and_then(|w| find_game(conn, platform_id, w).ok().flatten().map(|f| (f, w.clone()))) {
            Some((found, fp)) => (Some(found.path), Some(found.game_id), Some(fp)),
            None => (None, None, None),
        },
    };
    let manifest = Manifest {
        v: FORMAT_VERSION,
        os: Os::current(),
        engine: Default::default(),
        retroarch,
        dolphin: None,
        ppsspp: None,
        emu: None,
        lan: false,
        core,
        game: GameMatch { found: fp.is_some(), fingerprint: fp },
        status: super::types::Status::Ready,
        problems: Vec::new(),
    };
    let manifest = finish(manifest, host, &profile);
    Prepared { manifest, exe, core_path: core_file, game_path, game_id, profile }
}

// ---- Règles ----

/// Premier champ d'empreinte qui diffère : (attendu, trouvé).
fn fingerprint_diff(host: &super::types::Fingerprint, mine: &super::types::Fingerprint) -> (Option<String>, Option<String>) {
    if host.crc != mine.crc {
        (Some(host.crc.clone()), Some(mine.crc.clone()))
    } else if host.size != mine.size {
        (Some(host.size.to_string()), Some(mine.size.to_string()))
    } else if host.data != mine.data {
        (host.data.clone(), mine.data.clone())
    } else {
        (host.patch.clone(), mine.patch.clone())
    }
}

/// Règles du §7.3, sans effet de bord : problèmes de `mine` face à `host`.
pub fn evaluate(host: &Manifest, mine: &Manifest, profile: &GameProfile) -> Vec<Problem> {
    let mut out = Vec::new();
    let min = format!("{}.{}.{}", MIN_RETROARCH.0, MIN_RETROARCH.1, MIN_RETROARCH.2);
    match &mine.retroarch {
        None => out.push(Problem::new(Code::RaMissing)),
        Some(v) if !version_at_least(v, MIN_RETROARCH) => out.push(Problem::diff(Code::RaTooOld, min, v.clone())),
        Some(_) => {}
    }
    if !mine.core.installed || mine.core.file != host.core.file {
        out.push(Problem { code: Code::CoreMissing, expected: Some(host.core.file.clone()), actual: None });
    }
    match (&host.game.fingerprint, mine.game.found, &mine.game.fingerprint) {
        (Some(h), true, Some(m)) if !h.same_game(m) => {
            let (expected, actual) = fingerprint_diff(h, m);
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
    if let (Some(h), Some(m)) = (&host.core.version, &mine.core.version) {
        if h != m {
            out.push(Problem::diff(Code::CoreVersionDiffers, h.clone(), m.clone()));
        }
    }
    if let (Some(h), Some(m)) = (&host.retroarch, &mine.retroarch) {
        if h != m {
            out.push(Problem::diff(Code::RaVersionDiffers, h.clone(), m.clone()));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::netplay::types::{Fingerprint, Status};
    use rusqlite::params;
    use std::fs;

    #[test]
    fn netplay_du_coeur_selon_son_info() {
        assert_eq!(netplay_from_info("savestate = \"true\"\nsavestate_features = \"deterministic\"\n"), Some(Support::Ok));
        assert_eq!(netplay_from_info("savestate = \"true\"\nsavestate_features = \"serialized\""), Some(Support::Discouraged));
        assert_eq!(netplay_from_info("savestate_features = \"basic\""), Some(Support::Unsupported));
        assert_eq!(netplay_from_info("savestate = \"false\""), Some(Support::Unsupported));
        assert_eq!(netplay_from_info("corename = \"X\""), None);
        let mut p = GameProfile { netplay: Support::Ok, max_players: 2, cores: Vec::new(), note: None };
        restrict(&mut p, Some(Support::Discouraged));
        assert_eq!(p.netplay, Support::Discouraged);
        restrict(&mut p, Some(Support::Ok));
        assert_eq!(p.netplay, Support::Discouraged, "jamais plus permissif");
        restrict(&mut p, None);
        assert_eq!(p.netplay, Support::Discouraged);
        restrict(&mut p, Some(Support::Unsupported));
        assert_eq!(p.netplay, Support::Unsupported);
    }

    #[test]
    fn coeur_de_l_hote_absent_ou_pas_choisi() {
        let none = launch_problem(LaunchError::NoCore { emulator: "RetroArch".into(), platform: "snes".into() });
        assert_eq!((none.code, none.expected), (Code::CoreMissing, None));
        let gone = launch_problem(LaunchError::CoreMissing("/ra/cores/snes9x_libretro.dll".into()));
        assert_eq!((gone.code, gone.expected.as_deref()), (Code::CoreMissing, Some("snes9x_libretro.dll")));
    }

    fn fp(crc: &str) -> Fingerprint {
        Fingerprint { crc: crc.into(), size: 1024, data: None, patch: None }
    }

    fn manifest(ra: Option<&str>, core_version: Option<&str>, installed: bool, game: Option<Fingerprint>) -> Manifest {
        Manifest {
            v: FORMAT_VERSION,
            os: Os::Windows,
            engine: Default::default(),
            retroarch: ra.map(Into::into),
            dolphin: None,
            ppsspp: None,
            emu: None,
            lan: false,
            core: CoreInfo { file: "snes9x_libretro".into(), name: Some("Snes9x".into()), version: core_version.map(Into::into), installed },
            game: GameMatch { found: game.is_some(), fingerprint: game },
            status: Status::Ready,
            problems: Vec::new(),
        }
    }

    fn ok_profile() -> GameProfile {
        GameProfile { netplay: Support::Ok, max_players: 2, cores: Vec::new(), note: None }
    }

    fn codes(p: &[Problem]) -> Vec<Code> {
        p.iter().map(|p| p.code).collect()
    }

    #[test]
    fn versions() {
        assert!(version_at_least("1.22.2", MIN_RETROARCH));
        assert!(version_at_least("1.17", MIN_RETROARCH));
        assert!(version_at_least("v1.17.0", MIN_RETROARCH));
        assert!(!version_at_least("1.9.0-git", MIN_RETROARCH));
        assert!(!version_at_least("1.16.9", MIN_RETROARCH));
        assert!(version_at_least("2", MIN_RETROARCH));
        assert!(!version_at_least("Flathub", MIN_RETROARCH));
        assert!(!version_at_least("", MIN_RETROARCH));
        assert_eq!(parse_version_text("RetroArch: Frontend for libretro -- v1.22.2 -- 6a1b2c3 --").as_deref(), Some("1.22.2"));
        assert_eq!(parse_version_text("Version: 1.17\nGit: 1.2.3").as_deref(), Some("1.17"));
        assert_eq!(parse_version_text("1.9.0-git (2020)").as_deref(), Some("1.9.0"));
        assert_eq!(parse_version_text("aucune"), None);
    }

    #[test]
    fn ressource_de_version_windows() {
        let tmp = tempfile::tempdir().unwrap();
        let exe = tmp.path().join("retroarch.exe");
        let mut bytes = b"MZ".to_vec();
        bytes.extend([0u8; 100]);
        bytes.extend(0xFEEF_04BDu32.to_le_bytes());
        bytes.extend(0x0001_0000u32.to_le_bytes());
        bytes.extend(((1u32 << 16) | 22).to_le_bytes()); // 1.22
        bytes.extend((2u32 << 16).to_le_bytes()); // .2.0
        bytes.extend([0u8; 40]);
        fs::write(&exe, &bytes).unwrap();
        assert_eq!(pe_file_version(&exe).as_deref(), Some("1.22.2"));
        fs::write(&exe, b"MZ sans ressource").unwrap();
        assert_eq!(pe_file_version(&exe), None);
    }

    #[test]
    fn fichier_info_du_coeur() {
        let tmp = tempfile::tempdir().unwrap();
        let exe = tmp.path().join(if cfg!(windows) { "retroarch.exe" } else { "retroarch" });
        fs::write(&exe, b"MZ").unwrap();
        // `cores` créé d'abord : sinon, sous Linux, ~/.config/retroarch/cores de la machine
        fs::create_dir_all(tmp.path().join("cores")).unwrap();
        let cores = emu_profiles::cores_dir(&exe);
        assert_eq!(cores, tmp.path().join("cores"));
        fs::create_dir_all(tmp.path().join("info")).unwrap();
        assert!(!core_info(&exe, "snes9x_libretro").installed);
        fs::write(cores.join(format!("snes9x_libretro.{}", core_ext())), b"core").unwrap();
        fs::write(tmp.path().join("info/snes9x_libretro.info"), "display_name = \"Nintendo - SNES (Snes9x)\"\ncorename = \"Snes9x\"\ndisplay_version = \"1.62.3\"\n").unwrap();
        let info = core_info(&exe, "snes9x_libretro.dll");
        assert_eq!(info, CoreInfo { file: "snes9x_libretro".into(), name: Some("Snes9x".into()), version: Some("1.62.3".into()), installed: true });
    }

    #[test]
    fn regles_du_7_3() {
        let host = manifest(Some("1.22.2"), Some("1.62.3"), true, Some(fp("1A2B3C4D")));
        // tout bon
        assert!(evaluate(&host, &host, &ok_profile()).is_empty());
        // RetroArch absent / trop ancien
        let p = evaluate(&host, &manifest(None, Some("1.62.3"), true, Some(fp("1A2B3C4D"))), &ok_profile());
        assert_eq!(codes(&p), vec![Code::RaMissing]);
        let p = evaluate(&host, &manifest(Some("1.9.0-git"), Some("1.62.3"), true, Some(fp("1A2B3C4D"))), &ok_profile());
        assert_eq!(p[0], Problem::diff(Code::RaTooOld, "1.17.0", "1.9.0-git"));
        assert_eq!(codes(&p), vec![Code::RaTooOld, Code::RaVersionDiffers]);
        // cœur absent
        let p = evaluate(&host, &manifest(Some("1.22.2"), None, false, Some(fp("1A2B3C4D"))), &ok_profile());
        assert_eq!(p, vec![Problem { code: Code::CoreMissing, expected: Some("snes9x_libretro".into()), actual: None }]);
        // jeu absent / différent (attendu et trouvé remplis)
        let p = evaluate(&host, &manifest(Some("1.22.2"), Some("1.62.3"), true, None), &ok_profile());
        assert_eq!(codes(&p), vec![Code::GameNotFound]);
        let p = evaluate(&host, &manifest(Some("1.21.0"), Some("1.62.3"), true, Some(fp("DEADBEEF"))), &ok_profile());
        assert_eq!(p, vec![Problem::diff(Code::GameDifferent, "1A2B3C4D", "DEADBEEF"), Problem::diff(Code::RaVersionDiffers, "1.22.2", "1.21.0")]);
        // même CRC, patch différent
        let patched = Fingerprint { patch: Some("0BADF00D".into()), ..fp("1A2B3C4D") };
        let p = evaluate(&host, &manifest(Some("1.22.2"), Some("1.62.3"), true, Some(patched)), &ok_profile());
        assert_eq!(p, vec![Problem { code: Code::GameDifferent, expected: None, actual: Some("0BADF00D".into()) }]);
        // profil
        let mut prof = ok_profile();
        prof.netplay = Support::Unsupported;
        assert_eq!(codes(&evaluate(&host, &host, &prof)), vec![Code::NetplayUnsupported]);
        prof.netplay = Support::Discouraged;
        let p = evaluate(&host, &host, &prof);
        assert_eq!((codes(&p), status_of(&p)), (vec![Code::NetplayDiscouraged], Status::Warning));
        // version du cœur : avertissement seulement
        let p = evaluate(&host, &manifest(Some("1.22.2"), Some("1.61"), true, Some(fp("1A2B3C4D"))), &ok_profile());
        assert_eq!((p.clone(), status_of(&p)), (vec![Problem::diff(Code::CoreVersionDiffers, "1.62.3", "1.61")], Status::Warning));
    }

    #[test]
    fn fixture_invite_reproduite() {
        let read = |n: &str| -> Manifest {
            let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/online-multiplayer/fixtures").join(n);
            serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
        };
        let host = read("manifest-host.json");
        let guest = read("manifest-guest-problem.json");
        assert_eq!(evaluate(&host, &guest, &ok_profile()), guest.problems);
        assert!(evaluate(&host, &host, &ok_profile()).is_empty());
    }

    /// Bibliothèque de test : un RetroArch (faux exécutable), son cœur, un jeu SNES.
    fn library(tmp: &Path) -> (Connection, PathBuf, PathBuf) {
        let conn = crate::db::open_in_memory().unwrap();
        let exe = tmp.join("RA").join(if cfg!(windows) { "retroarch.exe" } else { "retroarch" });
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        // ressource de version 1.22.2 : aucun programme lancé dans les tests
        let mut bytes = b"MZ".to_vec();
        bytes.extend(0xFEEF_04BDu32.to_le_bytes());
        bytes.extend(0x0001_0000u32.to_le_bytes());
        bytes.extend(((1u32 << 16) | 22).to_le_bytes());
        bytes.extend((2u32 << 16).to_le_bytes());
        fs::write(&exe, &bytes).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&exe, fs::Permissions::from_mode(0o755)).unwrap();
        }
        // `cores` créé d'abord : sinon, sous Linux, ~/.config/retroarch/cores de la machine
        fs::create_dir_all(tmp.join("RA").join("cores")).unwrap();
        let cores = emu_profiles::cores_dir(&exe);
        assert_eq!(cores, tmp.join("RA").join("cores"));
        fs::write(cores.join(format!("snes9x_libretro.{}", core_ext())), b"core").unwrap();
        fs::create_dir_all(tmp.join("RA/info")).unwrap();
        fs::write(tmp.join("RA/info/snes9x_libretro.info"), "corename = \"Snes9x\"\ndisplay_version = \"1.62.3\"\n").unwrap();
        let rom = tmp.join("Jeu.sfc");
        fs::write(&rom, b"donnees snes").unwrap();
        conn.execute("INSERT INTO folders (id, path, added_at) VALUES (1, 'x', 'x')", []).unwrap();
        conn.execute("INSERT INTO games (id, platform_id, title, sort_title, added_at, id_method, id_confidence) VALUES (7, 'snes', 'Jeu', 'jeu', 'x', 'header', 1)", []).unwrap();
        conn.execute("INSERT INTO game_files (game_id, folder_id, path, size, last_seen_at) VALUES (7, 1, ?1, 12, 'x')", params![rom.to_string_lossy()]).unwrap();
        let emu = repo::add(&conn, exe.to_str().unwrap()).unwrap();
        assert_eq!(emu.profile_id, RETROARCH);
        let mut map = std::collections::BTreeMap::new();
        map.insert("snes".to_string(), format!("snes9x_libretro.{}", core_ext()));
        repo::update(&conn, emu.id, &emu.name, &emu.args, false, &map).unwrap();
        repo::set_platform(&conn, "snes", Some(emu.id)).unwrap();
        (conn, exe, rom)
    }

    #[test]
    fn hote_puis_invite() {
        let tmp = tempfile::tempdir().unwrap();
        let (conn, exe, rom) = library(tmp.path());
        let host = host_prepare(&conn, 7).unwrap();
        assert_eq!(host.manifest.retroarch.as_deref(), Some("1.22.2"));
        assert_eq!(host.manifest.core.file, "snes9x_libretro");
        assert_eq!(host.manifest.core.version.as_deref(), Some("1.62.3"));
        assert_eq!(host.manifest.status, Status::Ready, "{:?}", host.manifest.problems);
        assert_eq!(host.game_path.as_deref(), Some(rom.as_path()));
        // chemins résolus : sur la CI Windows, le dossier temporaire est en nom court (RUNNER~1)
        assert_eq!(host.exe.as_deref().map(|p| fs::canonicalize(p).unwrap()), Some(fs::canonicalize(&exe).unwrap()));
        assert_eq!(host.profile.max_players, 4);
        // le manifeste ne contient aucun chemin local
        let json = serde_json::to_string(&host.manifest).unwrap();
        assert!(!json.contains("Jeu.sfc") && !json.contains("RA"), "{json}");
        // invité sur la même machine : jeu retrouvé par empreinte
        let guest = guest_prepare(&conn, &host.manifest, "snes", None);
        assert_eq!(guest.manifest.status, Status::Ready, "{:?}", guest.manifest.problems);
        assert_eq!(guest.game_id, Some(7));
        assert_eq!(guest.core_path, host.core_path);
        // jeu choisi à la main mais différent
        let other = tmp.path().join("Autre.sfc");
        fs::write(&other, b"autre jeu").unwrap();
        let guest = guest_prepare(&conn, &host.manifest, "snes", Some(&other));
        assert_eq!(codes(&guest.manifest.problems), vec![Code::GameDifferent]);
        assert_eq!(guest.manifest.status, Status::Blocked);
        // cœur de l'hôte absent ici
        let mut h2 = host.manifest.clone();
        h2.core.file = "bsnes_libretro".into();
        let guest = guest_prepare(&conn, &h2, "snes", None);
        assert!(codes(&guest.manifest.problems).contains(&Code::CoreMissing));
        assert_eq!(guest.core_path, None);
        // émulateur qui n'est pas RetroArch : refusé
        conn.execute("UPDATE emulators SET profile_id = 'custom'", []).unwrap();
        assert_eq!(host_prepare(&conn, 7).unwrap_err().code, Code::RaMissing);
        let guest = guest_prepare(&conn, &host.manifest, "snes", None);
        assert_eq!(guest.exe, None);
        assert!(codes(&guest.manifest.problems).contains(&Code::RaMissing));
    }
}
