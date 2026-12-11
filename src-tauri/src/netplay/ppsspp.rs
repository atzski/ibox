//! Jeu en ligne par PPSSPP (PSP, mode ad hoc). Conception : `docs/ONLINE-MULTIPLAYER.md` §8.6.
//!
//! La PSP joue à plusieurs par son Wi-Fi local (« ad hoc ») ; PPSSPP le fait passer par un serveur
//! ad hoc et, depuis 1.20.1, par un relais (aemu_postoffice) où toutes les données passent. iBox
//! lance chaque PPSSPP avec `--appendconfig=<fichier>` : réseau activé, serveur `127.0.0.1`, relais
//! forcé, ni UPnP ni serveur intégré, pseudo et adresse MAC du joueur. Chez l'hôte, iBox tient le
//! serveur ad hoc du salon (`adhoc.rs`) ; chez l'invité, il en fait passer les connexions par le
//! tunnel d'iNetbox (`psp_tunnel.rs`). Aucune adresse n'est montrée. Il ne reste rien à cliquer
//! dans PPSSPP : chacun ouvre le mode multijoueur local du jeu (le salon le rappelle).
//!
//! PPSSPP **enregistre** dans `ppsspp.ini` (et dans le `<DISC_ID>_ppsspp.ini` du jeu s'il existe)
//! les réglages lus par `--appendconfig` (`Config::LoadAppendedConfig` appelle `Save`). iBox relève
//! donc ces clés avant la partie et les remet après, comme pour `retroarch.cfg`
//! (`launcher/retroarch_cfg.rs`) ; le relevé est aussi écrit sur disque et remis au démarrage
//! suivant si iBox s'est arrêté pendant la partie.
//!
//! Empreinte d'un jeu : `data` = `<DISC_ID> <DISC_VERSION>` lus dans le PARAM.SFO (ISO, CSO,
//! EBOOT.PBP), `crc` = CRC32 de ce texte, `size` = 0 (ISO et CSO d'un même jeu se valent).

use std::fs::File;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::compat::Prepared;
use super::profiles::{for_ppsspp, GameProfile, Support};
use super::types::{status_of, Code, CoreInfo, Engine, Fingerprint, GameMatch, Manifest, Os, Problem, Status, FORMAT_VERSION};
use crate::launcher::repo::LaunchPlan;
use crate::scanner::headers::{psp_param_sfo, sfo_entries, CsoSource, ReaderSource, Source};

/// Identifiant du profil d'émulateur PPSSPP (`launcher::profiles`).
pub const PROFILE: &str = "ppsspp";
/// Nom de « cœur » publié dans le manifeste d'un salon PPSSPP (le manifeste garde la forme v1).
pub const CORE_FILE: &str = "ppsspp";
/// Première version avec le relais ad hoc (aemu_postoffice) et la clé `AdhocServerRelayMode`.
pub const MIN_VERSION: (u32, u32, u32) = (1, 20, 1);

// ---- Empreinte du jeu ----

/// Identifiant et version du disque d'un jeu PSP ; `None` pour un fichier illisible ou d'un autre
/// format (CHD, ZSO, dossier de jeu).
pub fn game_fingerprint(path: &Path) -> Option<Fingerprint> {
    let file = File::open(path).ok()?;
    let size = file.metadata().ok()?.len();
    let mut src = ReaderSource::new(file, size);
    let cso = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("cso"));
    let sfo = if cso {
        let mut inner = CsoSource::open(&mut src)?;
        psp_param_sfo(&mut inner)?
    } else {
        psp_param_sfo(&mut src as &mut dyn Source)?
    };
    sfo_fingerprint(&sfo)
}

/// Empreinte tirée d'un PARAM.SFO.
pub fn sfo_fingerprint(sfo: &[u8]) -> Option<Fingerprint> {
    let entries = sfo_entries(sfo);
    let value = |k: &str| entries.iter().find(|(key, _)| key == k).map(|(_, v)| v.trim().to_string()).filter(|v| !v.is_empty());
    let id = crate::smartconfig::adapters::ppsspp::disc_id(&value("DISC_ID")?)?;
    let data = match value("DISC_VERSION") {
        Some(v) if v.len() <= 8 && v.chars().all(|c| c.is_ascii_digit() || c == '.') => format!("{id} {v}"),
        _ => id,
    };
    Some(Fingerprint { crc: format!("{:08X}", crc32fast::hash(data.as_bytes())), size: 0, data: Some(data), patch: None })
}

/// Cherche dans la bibliothèque le jeu de l'hôte (même console ; PARAM.SFO seulement lu).
pub fn find_game(conn: &Connection, platform_id: &str, wanted: &Fingerprint) -> Option<(i64, PathBuf)> {
    let mut stmt = conn
        .prepare(
            "SELECT f.game_id, f.path FROM game_files f JOIN games g ON g.id = f.game_id
             WHERE g.platform_id = ?1 AND f.role = 'main' AND f.status = 'present' ORDER BY f.game_id, f.id",
        )
        .ok()?;
    let rows: Vec<(i64, String)> = stmt.query_map([platform_id], |r| Ok((r.get(0)?, r.get(1)?))).ok()?.filter_map(Result::ok).collect();
    rows.into_iter().map(|(id, p)| (id, PathBuf::from(p))).find(|(_, p)| game_fingerprint(p).as_ref() == Some(wanted))
}

// ---- Version ----

/// `1.20.4` → (1, 20, 4) ; `1.20` → (1, 20, 0).
pub fn parse_version(v: &str) -> Option<(u32, u32, u32)> {
    let mut it = v.split(['.', '-']).map(|p| p.parse::<u32>().ok());
    let major = it.next()??;
    let minor = it.next()??;
    let patch = it.next().flatten().unwrap_or(0);
    Some((major, minor, patch))
}

/// Version d'un PPSSPP enregistré : ressource de l'exécutable (`1.20.4.0`), version notée par iBox
/// (`v1.20.4`), puis `flatpak info`. PPSSPP n'est jamais lancé pour la demander.
pub(crate) fn ppsspp_version(conn: &Connection, emulator_id: Option<i64>, exe: &Path) -> Option<String> {
    use super::dolphin::clean_version;
    if let Some(v) = super::compat::pe_file_version(exe).as_deref().and_then(clean_version).filter(|v| parse_version(v).is_some()) {
        return Some(v);
    }
    let noted: Option<String> = emulator_id
        .and_then(|id| conn.query_row("SELECT version FROM emulators WHERE id = ?1", [id], |r| r.get::<_, Option<String>>(0)).optional().ok().flatten().flatten());
    noted.as_deref().and_then(clean_version).or_else(|| super::compat::flatpak_version(exe).as_deref().and_then(clean_version))
}

fn text((a, b, c): (u32, u32, u32)) -> String {
    format!("{a}.{b}.{c}")
}

// ---- Règles ----

/// Règles d'un salon PPSSPP, sans effet de bord : problèmes de `mine` face à `host`.
pub fn evaluate(host: &Manifest, mine: &Manifest, profile: &GameProfile) -> Vec<Problem> {
    let mut out = Vec::new();
    let version = |m: &Manifest| m.ppsspp.as_deref().and_then(parse_version);
    if !mine.core.installed {
        out.push(Problem::new(Code::PpssppMissing));
    } else if let Some(v) = version(mine).filter(|v| *v < MIN_VERSION) {
        // sans relais, le trafic irait en direct de PSP à PSP : refusé
        out.push(Problem::diff(Code::PpssppTooOld, text(MIN_VERSION), text(v)));
    } else if let (Some(h), Some(m)) = (version(host), version(mine)) {
        // même série exigée (1.20.x) : le mode ad hoc change d'une série à l'autre
        if (h.0, h.1) != (m.0, m.1) {
            out.push(Problem::diff(Code::PpssppVersionDiffers, text(h), text(m)));
        }
    }
    match (&host.game.fingerprint, mine.game.found, &mine.game.fingerprint) {
        (Some(h), true, Some(m)) if !h.same_game(m) => out.push(Problem { code: Code::GameDifferent, expected: h.data.clone(), actual: m.data.clone() }),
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

pub(crate) fn manifest(version: Option<String>, installed: bool, fingerprint: Option<Fingerprint>) -> Manifest {
    Manifest {
        v: FORMAT_VERSION,
        os: Os::current(),
        engine: Engine::Ppsspp,
        retroarch: None,
        dolphin: None,
        ppsspp: version.clone(),
        emu: None,
        lan: false,
        core: CoreInfo { file: CORE_FILE.into(), name: Some("PPSSPP".into()), version, installed },
        game: GameMatch { found: fingerprint.is_some(), fingerprint },
        status: Status::Ready,
        problems: Vec::new(),
    }
}

pub(crate) fn finish(mut m: Manifest, host: &Manifest, profile: &GameProfile) -> Manifest {
    m.problems = evaluate(host, &m, profile);
    m.status = status_of(&m.problems);
    m
}

/// Hôte : manifeste du jeu lancé par PPSSPP (`plan` : son plan de lancement).
pub fn host_prepare(conn: &Connection, plan: &LaunchPlan) -> Result<Prepared, Problem> {
    let profile = for_ppsspp(&plan.platform_id);
    if profile.netplay == Support::Unsupported {
        return Err(Problem::new(Code::NetplayUnsupported));
    }
    let exe = PathBuf::from(&plan.exe);
    let game_path = PathBuf::from(&plan.game_path);
    // CHD, ZSO, dossier : pas de PARAM.SFO lisible, rien à comparer
    let fp = game_fingerprint(&game_path).ok_or_else(|| Problem::new(Code::GameNotFound))?;
    let m = manifest(ppsspp_version(conn, plan.emulator_id, &exe), exe.is_file(), Some(fp));
    let m = finish(m.clone(), &m, &profile);
    Ok(Prepared { manifest: m, exe: Some(exe), core_path: None, game_path: Some(game_path), game_id: Some(plan.game_id), profile })
}

/// PPSSPP enregistrés, celui de la console d'abord : (id, exécutable).
fn candidates(conn: &Connection, platform_id: &str) -> Vec<(i64, PathBuf)> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT e.id, e.exe_path FROM emulators e WHERE e.profile_id = ?1
         ORDER BY e.id = (SELECT emulator_id FROM platform_emulators WHERE platform_id = ?2) DESC, e.id",
    ) else {
        return Vec::new();
    };
    stmt.query_map([PROFILE, platform_id], |r| Ok((r.get::<_, i64>(0)?, PathBuf::from(r.get::<_, String>(1)?))))
        .and_then(|rows| rows.collect::<rusqlite::Result<Vec<_>>>())
        .unwrap_or_default()
        .into_iter()
        .filter(|(_, exe)| exe.is_file())
        .collect()
}

/// Invité : cherche le jeu de l'hôte (ou vérifie `chosen`) et PPSSPP, puis compare. Ne renvoie
/// jamais d'erreur : les problèmes sont dans le manifeste.
pub fn guest_prepare(conn: &Connection, host: &Manifest, platform_id: &str, chosen: Option<&Path>) -> Prepared {
    let profile = for_ppsspp(platform_id);
    let series = |v: &Option<String>| v.as_deref().and_then(parse_version).map(|(a, b, _)| (a, b));
    let found: Vec<(PathBuf, Option<String>)> = candidates(conn, platform_id).into_iter().map(|(id, exe)| {
        let v = ppsspp_version(conn, Some(id), &exe);
        (exe, v)
    }).collect();
    // la même série que l'hôte d'abord, sinon celui de la console
    let pick = found.iter().find(|(_, v)| series(v).is_some() && series(v) == series(&host.ppsspp)).or_else(|| found.first()).cloned();
    let (game_path, game_id, fp) = match chosen {
        Some(path) => {
            let fp = game_fingerprint(path);
            let id = conn.query_row("SELECT game_id FROM game_files WHERE path = ?1", [path.to_string_lossy()], |r| r.get::<_, i64>(0)).optional().ok().flatten();
            (fp.is_some().then(|| path.to_path_buf()), id, fp)
        }
        None => match host.game.fingerprint.as_ref().and_then(|w| find_game(conn, platform_id, w).map(|f| (f, w.clone()))) {
            Some(((id, path), fp)) => (Some(path), Some(id), Some(fp)),
            None => (None, None, None),
        },
    };
    let (exe, version) = match pick {
        Some((exe, v)) => (Some(exe), v),
        None => (None, None),
    };
    let m = finish(manifest(version, exe.is_some(), fp), host, &profile);
    Prepared { manifest: m, exe, core_path: None, game_path, game_id, profile }
}

// ---- Réglages de la partie ----

/// Adresse MAC de la PSP émulée, tirée du compte : deux joueurs qui partagent le même dossier de
/// PPSSPP (copie d'un ami) auraient sinon la même, et le serveur ad hoc les confondrait.
pub fn mac_for(account_id: &str) -> String {
    let a = crc32fast::hash(format!("ibox-psp-a:{account_id}").as_bytes()).to_le_bytes();
    let b = crc32fast::hash(format!("ibox-psp-b:{account_id}").as_bytes()).to_le_bytes();
    // unicast, administrée localement
    let bytes = [(a[0] & 0xFC) | 0x02, a[1], a[2], a[3], b[0], b[1]];
    bytes.iter().map(|x| format!("{x:02x}")).collect::<Vec<_>>().join(":")
}

/// Réglages posés pour la partie : (section, clé, valeur).
pub fn settings(nick: &str, mac: &str) -> Vec<(&'static str, &'static str, String)> {
    let nick: String = super::dolphin::nickname(nick).chars().filter(|c| !matches!(c, '[' | ']' | '\r' | '\n')).collect();
    vec![
        ("Network", "EnableWlan", "True".into()),
        // le serveur intégré de PPSSPP prendrait le port 27312 d'iBox
        ("Network", "EnableAdhocServer", "False".into()),
        ("Network", "proAdhocServer", "127.0.0.1".into()),
        // 1 = toujours le relais : aucune donnée de PSP à PSP en direct
        ("Network", "AdhocServerRelayMode", "1".into()),
        ("Network", "AdhocUseUdp", "False".into()),
        ("Network", "EnableUPnP", "False".into()),
        ("SystemParam", "NickName", nick),
        ("SystemParam", "MacAddress", mac.to_string()),
    ]
}

/// Texte du fichier `--appendconfig`.
pub fn render(settings: &[(&str, &str, String)]) -> String {
    let mut out = String::from("# iBox : partie en ligne, retire apres la partie\n");
    let mut section = "";
    for (s, k, v) in settings {
        if *s != section {
            out.push_str(&format!("[{s}]\n"));
            section = s;
        }
        out.push_str(&format!("{k} = {v}\n"));
    }
    out
}

/// Lignes d'origine des clés posées : (section, clé, ligne ; None = clé absente).
pub type Snapshot = Vec<(String, String, Option<String>)>;

fn section_of(line: &str) -> Option<&str> {
    let t = line.trim();
    t.strip_prefix('[').and_then(|r| r.strip_suffix(']')).map(str::trim)
}

fn key_of(line: &str) -> Option<&str> {
    let t = line.trim_start();
    if t.starts_with('#') || t.starts_with(';') {
        return None;
    }
    let (k, _) = t.split_once('=')?;
    Some(k.trim()).filter(|k| !k.is_empty())
}

pub fn snapshot(ini: &str, keys: &[(&str, &str)]) -> Snapshot {
    let mut section = String::new();
    let mut out: Snapshot = keys.iter().map(|(s, k)| (s.to_string(), k.to_string(), None)).collect();
    for line in ini.lines() {
        if let Some(s) = section_of(line) {
            section = s.to_string();
            continue;
        }
        if let Some(k) = key_of(line) {
            if let Some(slot) = out.iter_mut().find(|(s, key, found)| found.is_none() && s.eq_ignore_ascii_case(&section) && key.eq_ignore_ascii_case(k)) {
                slot.2 = Some(line.to_string());
            }
        }
    }
    out
}

/// Remet les clés de `snap` dans `ini` (absentes avant : retirées) ; None si rien ne change.
pub fn restore(ini: &str, snap: &Snapshot) -> Option<String> {
    let crlf = ini.contains("\r\n");
    let mut lines: Vec<String> = Vec::new();
    let mut placed = vec![false; snap.len()];
    let mut section = String::new();
    // ligne d'origine pas encore remise, insérée en fin de sa section
    let flush = |lines: &mut Vec<String>, section: &str, placed: &mut Vec<bool>| {
        for (i, (s, _, line)) in snap.iter().enumerate() {
            if let (false, true, Some(l)) = (placed[i], s.eq_ignore_ascii_case(section), line) {
                lines.push(l.clone());
                placed[i] = true;
            }
        }
    };
    for line in ini.lines() {
        if let Some(s) = section_of(line) {
            // retire les lignes vides de fin de section avant d'y remettre une clé
            let mut blanks = 0;
            while lines.last().is_some_and(|l| l.trim().is_empty()) {
                lines.pop();
                blanks += 1;
            }
            flush(&mut lines, &section, &mut placed);
            lines.extend(std::iter::repeat_n(String::new(), blanks));
            section = s.to_string();
            lines.push(line.to_string());
            continue;
        }
        let hit = key_of(line).and_then(|k| snap.iter().position(|(s, key, _)| s.eq_ignore_ascii_case(&section) && key.eq_ignore_ascii_case(k)));
        match hit {
            Some(i) if !placed[i] => {
                placed[i] = true;
                if let Some(original) = &snap[i].2 {
                    lines.push(original.clone());
                }
            }
            Some(_) => {}
            None => lines.push(line.to_string()),
        }
    }
    flush(&mut lines, &section, &mut placed);
    // sections disparues entre-temps
    for i in 0..snap.len() {
        if placed[i] || snap[i].2.is_none() {
            continue;
        }
        let s = snap[i].0.clone();
        lines.push(format!("[{s}]"));
        flush(&mut lines, &s, &mut placed);
    }
    let nl = if crlf { "\r\n" } else { "\n" };
    let mut out = lines.join(nl);
    if ini.ends_with('\n') {
        out.push_str(nl);
    }
    (out != ini).then_some(out)
}

/// Fichiers de PPSSPP à remettre après la partie, écrits aussi sur disque (`pending`) pour un
/// arrêt d'iBox en pleine partie.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Restore {
    pub files: Vec<(PathBuf, Snapshot)>,
    /// Fichier `--appendconfig` à effacer.
    pub append: Option<PathBuf>,
}

/// Dossier `PSP/SYSTEM` de ce PPSSPP (où vivent `ppsspp.ini` et les fichiers par jeu).
pub fn system_dir(exe: &Path) -> Option<PathBuf> {
    let adapter = crate::smartconfig::adapters::by_id(PROFILE)?;
    let install = crate::smartconfig::adapters::Install { profile_id: PROFILE.into(), exe: exe.to_path_buf(), version: None, core: None };
    let root = match crate::smartconfig::platform::locate(adapter.as_ref(), &install) {
        Ok(loc) => loc.config_root,
        // PPSSPP jamais lancé : le dossier qu'il va créer. Sans lui, rien n'est relevé et PPSSPP
        // garde pour de bon les réglages de la partie (banc du 10/12, BANC.md B4).
        Err(_) => crate::smartconfig::adapters::ppsspp::expected_root(exe)?,
    };
    Some(crate::smartconfig::adapters::ppsspp::system_dir(&root))
}

/// Dossier où écrire le fichier `--appendconfig` : un dossier que PPSSPP voit à coup sûr (sous
/// Linux, à côté de sa configuration, lisible depuis le bac à sable Flatpak).
fn scratch_dir(system: Option<&Path>) -> PathBuf {
    match system {
        Some(dir) if !cfg!(windows) => dir.join("ibox"),
        _ => std::env::temp_dir().join("ibox-ppsspp"),
    }
}

/// Prépare une partie : relève les clés, écrit le fichier `--appendconfig`, l'enregistre dans
/// `pending`. Renvoie l'argument à ajouter et ce qu'il faudra remettre. `disc_id` : fichier de
/// réglages du jeu (`<DISC_ID>_ppsspp.ini`) à relever aussi s'il existe.
pub fn prepare(exe: &Path, disc_id: Option<&str>, nick: &str, account_id: &str, pending: &Path) -> Option<(String, Restore)> {
    prepare_values(exe, disc_id, settings(nick, &mac_for(account_id)), pending)
}

/// Même préparation avec d'autres réglages (mode infrastructure, `servers.rs`).
pub fn prepare_values(exe: &Path, disc_id: Option<&str>, values: Vec<(&'static str, &'static str, String)>, pending: &Path) -> Option<(String, Restore)> {
    let keys: Vec<(&str, &str)> = values.iter().map(|(s, k, _)| (*s, *k)).collect();
    let system = system_dir(exe);
    let mut files = Vec::new();
    if let Some(dir) = &system {
        let main = dir.join("ppsspp.ini");
        files.push((main.clone(), snapshot(&std::fs::read_to_string(&main).unwrap_or_default(), &keys)));
        if let Some(id) = disc_id {
            let game = dir.join(format!("{id}_ppsspp.ini"));
            if let Ok(text) = std::fs::read_to_string(&game) {
                files.push((game, snapshot(&text, &keys)));
            }
        }
    }
    let scratch = scratch_dir(system.as_deref());
    std::fs::create_dir_all(&scratch).ok()?;
    let file = scratch.join("ibox-online.ini");
    std::fs::write(&file, render(&values)).ok()?;
    let restore = Restore { files, append: Some(file.clone()) };
    if let Ok(json) = serde_json::to_vec(&restore) {
        let _ = std::fs::write(pending, json);
    }
    Some((format!("--appendconfig={}", file.display()), restore))
}

/// Fin de partie : clés remises, fichier `--appendconfig` effacé, relevé sur disque retiré.
pub fn put_back(restore: &Restore, pending: &Path) {
    if let Some(f) = &restore.append {
        let _ = std::fs::remove_file(f);
    }
    for (path, snap) in &restore.files {
        let Ok(now) = std::fs::read_to_string(path) else { continue };
        if let Some(text) = self::restore(&now, snap) {
            if let Err(e) = std::fs::write(path, text) {
                eprintln!("iBox : réglages de PPSSPP non remis après la partie ({e})");
            }
        }
    }
    let _ = std::fs::remove_file(pending);
}

/// Démarrage d'iBox : une partie PPSSPP en ligne interrompue (iBox fermé, panne) est remise.
pub fn recover(pending: &Path) {
    let Ok(bytes) = std::fs::read(pending) else { return };
    match serde_json::from_slice::<Restore>(&bytes) {
        Ok(r) => put_back(&r, pending),
        Err(_) => {
            let _ = std::fs::remove_file(pending);
        }
    }
}

// ---- Mode infrastructure (serveurs recréés, PPSSPP 1.19 et plus) ----

/// Première version de PPSSPP qui choisit seule le serveur recréé de chaque jeu (`InfrastructureAutoDNS`).
pub const INFRA_MIN_VERSION: (u32, u32, u32) = (1, 19, 0);

/// Jeux donnés pour « Working » par `assets/infra-dns.json` de PPSSPP (`known_working_ids`, lu le 10/12/2026),
/// quand le fichier de l'installation ne se lit pas (Flatpak).
pub const INFRA_KNOWN: &[&str] = &[
    "ULES00699", "ULES00706", "ULES00707", "ULES00708", "ULES00709", "ULUS10221", "ULES00161", "ULUS10029", "ULES00440", "ULES00441",
    "ULES00442", "ULES00443", "ULES00444", "ULES00459", "ULJM05191", "ULUS10112", "ULES00891", "ULES00892", "ULES00893", "ULES00894",
    "ULES00895", "ULES00896", "ULES01057", "ULKS46153", "ULUS10293", "ULAS42141", "ULES01135", "ULES01136", "ULES01137", "ULES01138",
    "ULES01139", "ULES01140", "ULES01141", "ULES01143", "ULUS10369", "ULUS10394", "ULES01322", "ULES01323", "ULES01324", "ULES01325",
    "ULES01326", "ULES01329", "ULES01330", "ULES01331", "ULUS10464", "ULUS10473", "ULES00340", "ULUS10082", "ULES01412", "ULES01413",
    "ULES01414", "ULUS10504", "ULUS10517", "ULES00270", "ULUS10066", "ULUS10024", "ULUS10117", "ULES00867", "ULUS10275", "ULES01093",
    "UCUS10352", "ULUS10352", "ULUS10441", "ULUS10141", "ULES00557", "ULES00558", "ULES00559", "ULES00560", "ULES00561", "ULES00562",
    "ULUS10310", "ULES00955", "ULES00956", "ULES00988", "ULUS10030", "ULUS10113", "ULUS10294", "ULUS10116", "ULES00196", "ULUS10036",
    "ULES00576", "ULES00577", "ULUS10114", "ULES01019", "ULES01020", "ULUS10331", "ULES01145", "ULUS10376", "ULES00477", "ULUS10131",
    "ULES00455", "ULES00456", "ULUS10115", "ULES00845", "ULES00846", "ULUS10276", "ULES01260", "ULUS10420", "UCKS45072", "ULAS42119",
    "ULES00910", "ULJM05302", "ULJM05417", "ULUS10311", "ULJM05261", "ULJM05284", "ULUS10290", "ULAS42123", "ULES01003", "ULUS10202",
    "ULJM05193", "VP033J1", "ULKS46119", "ULES00645", "ULJM05256", "ULJM08016", "NPJH50112", "ULJM05573", "UCES00465", "UCUS98712",
    "UCAS40179", "WPCE02025", "UCES01250", "UCUS98743", "UCJS10104", "UCUS98615", "UCES00038", "UCUS98637", "UCUS98645", "UCES00543",
    "UCUS98649", "UCES00855", "UCUS98641", "ULUS10235", "ULES00740",
];

/// Un jeu de `infra-dns.json` : nom et groupe qui tient le serveur recréé.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InfraGame {
    pub name: String,
    pub credits: Option<String>,
}

/// Cherche `disc_id` dans un `infra-dns.json` (jeux « Working » d'abord, puis ceux à l'état inconnu).
pub fn infra_lookup(json: &str, disc_id: &str) -> Option<InfraGame> {
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    let games = v.get("games")?.as_array()?;
    let has = |g: &serde_json::Value, list: &str| g.get(list).and_then(|l| l.as_array()).is_some_and(|l| l.iter().any(|x| x.as_str() == Some(disc_id)));
    let found = games.iter().find(|g| has(g, "known_working_ids")).or_else(|| games.iter().find(|g| has(g, "other_ids")))?;
    let credits = found.pointer("/revival_credits/group").and_then(|c| c.as_str()).map(str::to_string);
    Some(InfraGame { name: found.get("name").and_then(|n| n.as_str()).unwrap_or(disc_id).to_string(), credits })
}

/// Le jeu `disc_id` a-t-il un serveur recréé ? Lu dans `assets/infra-dns.json` à côté de PPSSPP, sinon [`INFRA_KNOWN`].
pub fn infra_game(exe: &Path, disc_id: &str) -> Option<InfraGame> {
    let local = exe.parent().map(|d| d.join("assets").join("infra-dns.json")).and_then(|p| std::fs::read_to_string(p).ok());
    match local {
        Some(json) => infra_lookup(&json, disc_id),
        None => INFRA_KNOWN.contains(&disc_id).then(|| InfraGame { name: disc_id.to_string(), credits: None }),
    }
}

/// Réglages du mode infrastructure : réseau activé, serveur choisi par PPSSPP pour chaque jeu ; pseudo
/// seulement s'il n'y en a pas (`nick` : nom de joueur proposé).
pub fn infra_settings(ini: &str, nick: &str) -> Vec<(&'static str, &'static str, String)> {
    let mut out = vec![("Network", "EnableWlan", "True".to_string()), ("Network", "InfrastructureAutoDNS", "True".to_string())];
    let current = snapshot(ini, &[("Network", "InfrastructureUsername")]).pop().and_then(|(_, _, l)| l).and_then(|l| l.split_once('=').map(|(_, v)| v.trim().to_string()));
    let nick: String = nick.chars().filter(|c| c.is_ascii_alphanumeric()).take(16).collect();
    if current.as_deref().is_none_or(str::is_empty) && !nick.is_empty() {
        out.push(("Network", "InfrastructureUsername", nick));
    }
    out
}

/// Arguments de la partie : `--appendconfig` en tête, ceux du profil ensuite (jeu compris).
pub fn full_args(append: String, args: &[String]) -> Vec<String> {
    let mut a = vec![append];
    a.extend(args.iter().filter(|x| !x.starts_with("--appendconfig")).cloned());
    a
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::io::Write;

    /// PARAM.SFO minimal : DISC_ID, DISC_VERSION, TITLE.
    fn sfo(disc_id: &str, version: &str) -> Vec<u8> {
        let pairs = [("DISC_ID", disc_id), ("DISC_VERSION", version), ("TITLE", "Monster Hunter")];
        let mut keys = Vec::new();
        let mut data = Vec::new();
        let mut entries = Vec::new();
        for (k, v) in pairs {
            let (ko, dof) = (keys.len() as u16, data.len() as u32);
            keys.extend_from_slice(k.as_bytes());
            keys.push(0);
            let mut val = v.as_bytes().to_vec();
            val.push(0);
            let len = val.len() as u32;
            val.resize(val.len().div_ceil(4) * 4, 0);
            data.extend_from_slice(&val);
            entries.push((ko, len, dof));
        }
        keys.resize(keys.len().div_ceil(4) * 4, 0);
        let key_table = 20 + entries.len() * 16;
        let data_table = key_table + keys.len();
        let mut v = b"\0PSF".to_vec();
        v.extend_from_slice(&0x101u32.to_le_bytes());
        v.extend_from_slice(&(key_table as u32).to_le_bytes());
        v.extend_from_slice(&(data_table as u32).to_le_bytes());
        v.extend_from_slice(&(entries.len() as u32).to_le_bytes());
        for (ko, len, dof) in entries {
            v.extend_from_slice(&ko.to_le_bytes());
            v.extend_from_slice(&0x0204u16.to_le_bytes());
            v.extend_from_slice(&len.to_le_bytes());
            v.extend_from_slice(&len.to_le_bytes());
            v.extend_from_slice(&dof.to_le_bytes());
        }
        v.extend_from_slice(&keys);
        v.extend_from_slice(&data);
        v
    }

    fn dir_record(name: &str, lba: u32, size: u32, dir: bool) -> Vec<u8> {
        let mut rec = vec![0u8; 33 + name.len() + (name.len() + 1) % 2];
        rec[0] = rec.len() as u8;
        rec[2..6].copy_from_slice(&lba.to_le_bytes());
        rec[10..14].copy_from_slice(&size.to_le_bytes());
        rec[25] = if dir { 2 } else { 0 };
        rec[32] = name.len() as u8;
        rec[33..33 + name.len()].copy_from_slice(name.as_bytes());
        rec
    }

    /// Image ISO PSP minimale : racine (20) → PSP_GAME (21) → PARAM.SFO (22).
    fn psp_iso(param: &[u8]) -> Vec<u8> {
        let mut img = vec![0u8; 24 * 2048];
        let put = |img: &mut Vec<u8>, at: usize, b: &[u8]| img[at..at + b.len()].copy_from_slice(b);
        let mut pvd = vec![0u8; 2048];
        pvd[0] = 1;
        pvd[1..6].copy_from_slice(b"CD001");
        pvd[8..16].copy_from_slice(b"PSP GAME");
        pvd[156] = 34;
        pvd[158..162].copy_from_slice(&20u32.to_le_bytes());
        pvd[166..170].copy_from_slice(&2048u32.to_le_bytes());
        put(&mut img, 16 * 2048, &pvd);
        put(&mut img, 20 * 2048, &dir_record("PSP_GAME", 21, 2048, true));
        put(&mut img, 21 * 2048, &dir_record("PARAM.SFO;1", 22, param.len() as u32, false));
        put(&mut img, 22 * 2048, param);
        img
    }

    /// Même image en CSO v1 : blocs de 2048 en deflate brut, sauf le premier laissé en clair.
    fn cso(iso: &[u8]) -> Vec<u8> {
        let blocks = iso.len().div_ceil(2048);
        let mut out = b"CISO".to_vec();
        out.extend_from_slice(&0x18u32.to_le_bytes());
        out.extend_from_slice(&(iso.len() as u64).to_le_bytes());
        out.extend_from_slice(&2048u32.to_le_bytes());
        out.extend_from_slice(&[1, 0, 0, 0]);
        let index_at = out.len();
        out.resize(index_at + (blocks + 1) * 4, 0);
        let mut index = Vec::new();
        for (n, chunk) in iso.chunks(2048).enumerate() {
            let pos = out.len() as u32;
            if n == 0 {
                index.push(pos | 0x8000_0000);
                out.extend_from_slice(chunk);
            } else {
                index.push(pos);
                let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
                e.write_all(chunk).unwrap();
                out.extend_from_slice(&e.finish().unwrap());
            }
        }
        index.push(out.len() as u32);
        for (i, v) in index.iter().enumerate() {
            out[index_at + i * 4..index_at + i * 4 + 4].copy_from_slice(&v.to_le_bytes());
        }
        out
    }

    #[test]
    fn empreinte_iso_cso_et_eboot() {
        let tmp = tempfile::tempdir().unwrap();
        let param = sfo("ULUS10391", "1.01");
        let iso = psp_iso(&param);
        let iso_path = tmp.path().join("mhfu.iso");
        fs::write(&iso_path, &iso).unwrap();
        let cso_path = tmp.path().join("mhfu.CSO");
        fs::write(&cso_path, cso(&iso)).unwrap();
        let a = game_fingerprint(&iso_path).unwrap();
        assert_eq!(a.data.as_deref(), Some("ULUS10391 1.01"));
        assert_eq!((a.crc.clone(), a.size), (format!("{:08X}", crc32fast::hash(b"ULUS10391 1.01")), 0));
        assert_eq!(game_fingerprint(&cso_path), Some(a.clone()), "même jeu, compressé");
        // EBOOT.PBP (jeu du PlayStation Store)
        let mut pbp = vec![0u8; 0x28];
        pbp[..4].copy_from_slice(b"\0PBP");
        pbp[8..12].copy_from_slice(&0x28u32.to_le_bytes());
        pbp.extend_from_slice(&param);
        let icon = pbp.len() as u32;
        pbp[12..16].copy_from_slice(&icon.to_le_bytes());
        pbp.extend_from_slice(&[0u8; 64]);
        let pbp_path = tmp.path().join("EBOOT.PBP");
        fs::write(&pbp_path, &pbp).unwrap();
        assert_eq!(game_fingerprint(&pbp_path), Some(a));
        // autre version du disque : autre empreinte ; rien de lisible : None
        fs::write(&iso_path, psp_iso(&sfo("ULUS10391", "1.00"))).unwrap();
        assert_eq!(game_fingerprint(&iso_path).unwrap().data.as_deref(), Some("ULUS10391 1.00"));
        fs::write(&iso_path, vec![0u8; 40000]).unwrap();
        assert_eq!(game_fingerprint(&iso_path), None);
        // identifiant invalide
        assert_eq!(sfo_fingerprint(&sfo("pas un id", "1.00")), None);
    }

    fn fp(data: &str) -> Fingerprint {
        Fingerprint { crc: format!("{:08X}", crc32fast::hash(data.as_bytes())), size: 0, data: Some(data.into()), patch: None }
    }

    fn codes(p: &[Problem]) -> Vec<Code> {
        p.iter().map(|p| p.code).collect()
    }

    #[test]
    fn regles_de_ppsspp() {
        let psp = for_ppsspp("psp");
        let host = manifest(Some("1.20.4".into()), true, Some(fp("ULUS10391 1.01")));
        assert!(evaluate(&host, &host, &psp).is_empty());
        // autre correctif de la même série : accepté
        assert!(evaluate(&host, &manifest(Some("1.20.1".into()), true, Some(fp("ULUS10391 1.01"))), &psp).is_empty());
        // avant le relais : bloquant, avec la version demandée
        let p = evaluate(&host, &manifest(Some("1.19.3".into()), true, Some(fp("ULUS10391 1.01"))), &psp);
        assert_eq!(p, vec![Problem::diff(Code::PpssppTooOld, "1.20.1", "1.19.3")]);
        assert_eq!(status_of(&p), Status::Blocked);
        // autre série : bloquant
        let p = evaluate(&host, &manifest(Some("1.21.0".into()), true, Some(fp("ULUS10391 1.01"))), &psp);
        assert_eq!(p, vec![Problem::diff(Code::PpssppVersionDiffers, "1.20.4", "1.21.0")]);
        // absent, autre disque, introuvable
        assert_eq!(codes(&evaluate(&host, &manifest(None, false, Some(fp("ULUS10391 1.01"))), &psp)), vec![Code::PpssppMissing]);
        let p = evaluate(&host, &manifest(Some("1.20.4".into()), true, Some(fp("ULES01213 1.00"))), &psp);
        assert_eq!(p, vec![Problem::diff(Code::GameDifferent, "ULUS10391 1.01", "ULES01213 1.00")]);
        assert_eq!(codes(&evaluate(&host, &manifest(Some("1.20.4".into()), true, None), &psp)), vec![Code::GameNotFound]);
        // version inconnue : PPSSPP tranchera
        assert!(evaluate(&host, &manifest(None, true, Some(fp("ULUS10391 1.01"))), &psp).is_empty());
        assert_eq!(parse_version("1.20"), Some((1, 20, 0)));
        assert_eq!(parse_version("1.20.4-12"), Some((1, 20, 4)));
        assert_eq!(parse_version("abc"), None);
    }

    #[test]
    fn reglages_de_la_partie() {
        let mac = mac_for("compte-1");
        assert_eq!(mac, mac_for("compte-1"), "toujours la même pour un compte");
        assert_ne!(mac, mac_for("compte-2"));
        let first = u8::from_str_radix(&mac[..2], 16).unwrap();
        assert_eq!(first & 0x03, 0x02, "unicast, administrée localement");
        let text = render(&settings("Léa [x]\n", &mac));
        assert!(text.contains("[Network]\nEnableWlan = True\nEnableAdhocServer = False\nproAdhocServer = 127.0.0.1\nAdhocServerRelayMode = 1\n"));
        assert!(text.contains("AdhocUseUdp = False\nEnableUPnP = False\n[SystemParam]\nNickName = Léa x\n"));
        assert!(text.contains(&format!("MacAddress = {mac}\n")));
        let args = full_args("--appendconfig=C:/t/ibox-online.ini".into(), &["--appendconfig=old".into(), "--pause-menu-exit".into(), "D:/psp/mh.iso".into()]);
        assert_eq!(args, vec!["--appendconfig=C:/t/ibox-online.ini", "--pause-menu-exit", "D:/psp/mh.iso"]);
    }

    #[test]
    fn cles_releves_puis_remises() {
        let keys = [("Network", "EnableWlan"), ("Network", "proAdhocServer"), ("SystemParam", "NickName"), ("SystemParam", "MacAddress")];
        let before = "[General]\r\nLanguage = fr_FR\r\n[Network]\r\nEnableWlan = False\r\nproAdhocServer = socom.cc\r\n\r\n[SystemParam]\r\nNickName = Moi\r\n";
        let snap = snapshot(before, &keys);
        assert_eq!(snap[3], ("SystemParam".into(), "MacAddress".into(), None));
        // PPSSPP a enregistré les réglages de la partie (et l'utilisateur a changé sa langue)
        let after = "[General]\r\nLanguage = en_US\r\n[Network]\r\nEnableWlan = True\r\nproAdhocServer = 127.0.0.1\r\nAdhocServerRelayMode = 1\r\n\r\n[SystemParam]\r\nNickName = Lea\r\nMacAddress = 02:aa:bb:cc:dd:ee\r\n";
        let restored = restore(after, &snap).unwrap();
        assert_eq!(restored, "[General]\r\nLanguage = en_US\r\n[Network]\r\nEnableWlan = False\r\nproAdhocServer = socom.cc\r\nAdhocServerRelayMode = 1\r\n\r\n[SystemParam]\r\nNickName = Moi\r\n");
        assert_eq!(restore(&restored, &snap), None, "déjà remis");
        // clé effacée entre-temps : remise dans sa section ; section disparue : recréée
        let gone = "[Network]\nAdhocUseUdp = False\n";
        let r = restore(gone, &snap).unwrap();
        assert_eq!(r, "[Network]\nAdhocUseUdp = False\nEnableWlan = False\nproAdhocServer = socom.cc\n[SystemParam]\nNickName = Moi\n");
        // même nom de clé dans une autre section : intact
        let other = "[Graphics]\nEnableWlan = 7\n";
        assert_eq!(snapshot(other, &keys)[0].2, None);
    }

    #[test]
    fn partie_interrompue_remise_au_demarrage() {
        let tmp = tempfile::tempdir().unwrap();
        let ini = tmp.path().join("ppsspp.ini");
        fs::write(&ini, "[Network]\nEnableWlan = False\n").unwrap();
        let keys = [("Network", "EnableWlan")];
        let append = tmp.path().join("ibox-online.ini");
        fs::write(&append, "x").unwrap();
        let r = Restore { files: vec![(ini.clone(), snapshot(&fs::read_to_string(&ini).unwrap(), &keys))], append: Some(append.clone()) };
        let pending = tmp.path().join("ppsspp-online-restore.json");
        fs::write(&pending, serde_json::to_vec(&r).unwrap()).unwrap();
        fs::write(&ini, "[Network]\nEnableWlan = True\n").unwrap();
        recover(&pending);
        assert_eq!(fs::read_to_string(&ini).unwrap(), "[Network]\nEnableWlan = False\n");
        assert!(!pending.exists() && !append.exists());
        recover(&pending);
    }

    #[test]
    fn hote_puis_invite_dans_la_bibliotheque() {
        let tmp = tempfile::tempdir().unwrap();
        let conn = crate::db::open_in_memory().unwrap();
        let exe = tmp.path().join(if cfg!(windows) { "PPSSPPWindows64.exe" } else { "PPSSPP" });
        fs::write(&exe, b"MZ").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&exe, fs::Permissions::from_mode(0o755)).unwrap();
        }
        let game = tmp.path().join("mhfu.iso");
        fs::write(&game, psp_iso(&sfo("ULUS10391", "1.01"))).unwrap();
        conn.execute("INSERT INTO folders (id, path, added_at) VALUES (1, 'x', 'x')", []).unwrap();
        conn.execute("INSERT INTO games (id, platform_id, title, sort_title, added_at, id_method, id_confidence) VALUES (9, 'psp', 'MHFU', 'mhfu', 'x', 'header', 1)", []).unwrap();
        conn.execute("INSERT INTO game_files (game_id, folder_id, path, size, last_seen_at) VALUES (9, 1, ?1, 200, 'x')", [game.to_string_lossy()]).unwrap();
        let emu = crate::launcher::repo::add(&conn, exe.to_str().unwrap()).unwrap();
        assert_eq!(emu.profile_id, PROFILE);
        conn.execute("UPDATE emulators SET version = 'v1.20.4' WHERE id = ?1", [emu.id]).unwrap();
        crate::launcher::repo::set_platform(&conn, "psp", Some(emu.id)).unwrap();
        let host = super::super::compat::host_prepare(&conn, 9).unwrap();
        assert_eq!((host.manifest.engine, host.manifest.ppsspp.as_deref()), (Engine::Ppsspp, Some("1.20.4")));
        assert_eq!(host.manifest.status, Status::Ready, "{:?}", host.manifest.problems);
        let json = serde_json::to_string(&host.manifest).unwrap();
        assert!(!json.contains("mhfu") && !json.contains("PPSSPPWindows"), "aucun chemin local : {json}");
        let guest = super::super::compat::guest_prepare(&conn, &host.manifest, "psp", None);
        assert_eq!((guest.manifest.engine, guest.manifest.status, guest.game_id), (Engine::Ppsspp, Status::Ready, Some(9)));
        // invité avec un PPSSPP trop ancien
        conn.execute("UPDATE emulators SET version = 'v1.18.1' WHERE id = ?1", [emu.id]).unwrap();
        let guest = super::super::compat::guest_prepare(&conn, &host.manifest, "psp", None);
        assert_eq!(codes(&guest.manifest.problems), vec![Code::PpssppTooOld]);
        // sans PPSSPP
        conn.execute("DELETE FROM platform_emulators", []).unwrap();
        conn.execute("DELETE FROM emulators", []).unwrap();
        let guest = super::super::compat::guest_prepare(&conn, &host.manifest, "psp", None);
        assert_eq!((codes(&guest.manifest.problems), guest.exe), (vec![Code::PpssppMissing], None));
    }

    /// PPSSPP portable jamais lancé (pas encore de `memstick`) : la partie relève quand même le
    /// `ppsspp.ini` qu'il va créer, et ses réglages sont retirés après (banc du 10/12, B4).
    #[cfg(windows)]
    #[test]
    fn premier_lancement_reglages_retires_apres() {
        let tmp = tempfile::tempdir().unwrap();
        let exe = tmp.path().join("PPSSPPWindows64.exe");
        fs::write(&exe, b"").unwrap();
        let pending = tmp.path().join("pending.json");
        let (_, restore) = prepare(&exe, None, "Lea", "compte", &pending).unwrap();
        let ini = tmp.path().join("memstick").join("PSP").join("SYSTEM").join("ppsspp.ini");
        assert_eq!(restore.files.first().map(|(p, _)| p.clone()), Some(ini.clone()));
        // PPSSPP crée sa carte mémoire et y enregistre les réglages de la partie
        fs::create_dir_all(ini.parent().unwrap()).unwrap();
        fs::write(&ini, "[Graphics]\r\nFrameSkip = 0\r\n[Network]\r\nEnableWlan = True\r\nproAdhocServer = 127.0.0.1\r\n[SystemParam]\r\nNickName = Lea\r\n").unwrap();
        put_back(&restore, &pending);
        let after = fs::read_to_string(&ini).unwrap();
        assert!(after.contains("FrameSkip = 0"));
        assert!(!after.contains("EnableWlan") && !after.contains("proAdhocServer") && !after.contains("NickName"), "{after}");
    }
}
