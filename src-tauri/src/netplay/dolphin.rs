//! Jeu en ligne par Dolphin (GameCube ; Wii en expérimental). Étude :
//! `docs/online-multiplayer/ETUDE-AU-DELA-RETROARCH.md` §3.1 et §6.
//!
//! Dolphin a son propre netplay (partage des manettes en pas à pas) : même version de Dolphin et
//! même disque (identifiant, numéro de disque, révision) exigés des deux côtés. Il n'a pas de relais
//! et aucun argument pour héberger ou rejoindre : iBox le lance avec ses réglages de netplay
//! préremplis par `-C Dolphin.NetPlay.<Clé>=<Valeur>` (couche « ligne de commande », jamais
//! enregistrée dans `Dolphin.ini`), en connexion directe vers `127.0.0.1`. Le trafic passe par le
//! tunnel d'iNetbox (`tunnel.rs`) : personne ne voit l'adresse de personne, salons publics compris.
//! Le joueur clique encore dans Dolphin (hôte : « Héberger » ; invité : « Connecter »).
//!
//! Empreinte d'un disque : `crc` = CRC32 des 8 premiers octets de l'en-tête (identifiant, disque,
//! révision), `size` = 0 (ISO et RVZ d'un même jeu se valent pour Dolphin), `data` =
//! `<identifiant>.<disque>.<révision>` (lisible dans les messages). Rien n'est décompressé :
//! l'en-tête est recopié en clair dans les conteneurs RVZ, WIA, WBFS et CISO.

use std::fs::File;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension};

use super::compat::Prepared;
use super::profiles::{for_dolphin, GameProfile, Support};
use super::types::{status_of, Code, CoreInfo, Engine, Fingerprint, GameMatch, Manifest, Os, Problem, Status, FORMAT_VERSION};
use crate::launcher::repo::LaunchPlan;
use crate::scanner::headers::{gc_wii_head, ReaderSource};

/// Identifiant du profil d'émulateur Dolphin (`launcher::profiles`).
pub const PROFILE: &str = "dolphin";
/// Nom de « cœur » publié dans le manifeste d'un salon Dolphin (le manifeste garde la forme v1).
pub const CORE_FILE: &str = "dolphin";

// ---- Empreinte du disque ----

/// Empreinte d'un disque GameCube ou Wii ; `None` pour un fichier illisible ou d'un autre format (GCZ).
pub fn disc_fingerprint(path: &Path) -> Option<Fingerprint> {
    let file = File::open(path).ok()?;
    let size = file.metadata().ok()?.len();
    let ext = path.extension().and_then(|e| e.to_str()).map(|e| format!(".{}", e.to_ascii_lowercase())).unwrap_or_default();
    let mut src = ReaderSource::new(file, size);
    head_fingerprint(&gc_wii_head(&mut src, &ext)?)
}

/// Empreinte tirée des 0x80 octets de l'en-tête du disque.
pub fn head_fingerprint(head: &[u8]) -> Option<Fingerprint> {
    let id = head.get(..6)?;
    if !id.iter().all(|b| b.is_ascii_alphanumeric()) {
        return None;
    }
    let (disc, revision) = (*head.get(6)?, *head.get(7)?);
    Some(Fingerprint {
        crc: format!("{:08X}", crc32fast::hash(&head[..8])),
        size: 0,
        data: Some(format!("{}.{disc}.{revision}", String::from_utf8_lossy(id))),
        patch: None,
    })
}

/// Cherche dans la bibliothèque le disque de l'hôte (même console, en-têtes seulement lus).
pub fn find_disc(conn: &Connection, platform_id: &str, wanted: &Fingerprint) -> Option<(i64, PathBuf)> {
    let mut stmt = conn
        .prepare(
            "SELECT f.game_id, f.path FROM game_files f JOIN games g ON g.id = f.game_id
             WHERE g.platform_id = ?1 AND f.role = 'main' AND f.status = 'present' ORDER BY f.game_id, f.id",
        )
        .ok()?;
    let rows: Vec<(i64, String)> = stmt.query_map([platform_id], |r| Ok((r.get(0)?, r.get(1)?))).ok()?.filter_map(Result::ok).collect();
    rows.into_iter().map(|(id, p)| (id, PathBuf::from(p))).find(|(_, p)| disc_fingerprint(p).as_ref() == Some(wanted))
}

// ---- Version ----

/// `2512.0.0` → `2512`, `v5.0-21088` → `5.0-21088` : même écriture pour la ressource Windows, la
/// version notée par iBox et `flatpak info`.
pub fn clean_version(text: &str) -> Option<String> {
    let start = text.find(|c: char| c.is_ascii_digit())?;
    let rest = &text[start..];
    let end = rest.find(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-')).unwrap_or(rest.len());
    let mut v = rest[..end].trim_end_matches(['.', '-']).to_string();
    while let Some(stripped) = v.strip_suffix(".0") {
        if stripped.is_empty() || stripped.contains('-') {
            break;
        }
        v = stripped.to_string();
    }
    (!v.is_empty()).then_some(v)
}

/// Version d'un Dolphin enregistré : ressource de l'exécutable, version notée par iBox, puis
/// `flatpak info`. Jamais `Dolphin.exe --version` (ouvrirait une fenêtre sous Windows).
fn dolphin_version(conn: &Connection, emulator_id: Option<i64>, exe: &Path) -> Option<String> {
    if let Some(v) = super::compat::pe_file_version(exe) {
        return clean_version(&v);
    }
    let noted: Option<String> = emulator_id
        .and_then(|id| conn.query_row("SELECT version FROM emulators WHERE id = ?1", [id], |r| r.get::<_, Option<String>>(0)).optional().ok().flatten().flatten());
    noted.as_deref().and_then(clean_version).or_else(|| super::compat::flatpak_version(exe).as_deref().and_then(clean_version))
}

// ---- Règles ----

/// Règles d'un salon Dolphin, sans effet de bord : problèmes de `mine` face à `host`.
pub fn evaluate(host: &Manifest, mine: &Manifest, profile: &GameProfile) -> Vec<Problem> {
    let mut out = Vec::new();
    if !mine.core.installed {
        out.push(Problem::new(Code::DolphinMissing));
    } else if let (Some(h), Some(m)) = (&host.dolphin, &mine.dolphin) {
        // Dolphin refuse lui-même un joueur d'une autre version : bloquant
        if h != m {
            out.push(Problem::diff(Code::DolphinVersionDiffers, h.clone(), m.clone()));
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

fn manifest(version: Option<String>, installed: bool, fingerprint: Option<Fingerprint>) -> Manifest {
    Manifest {
        v: FORMAT_VERSION,
        os: Os::current(),
        engine: Engine::Dolphin,
        retroarch: None,
        dolphin: version.clone(),
        ppsspp: None,
        emu: None,
        lan: false,
        core: CoreInfo { file: CORE_FILE.into(), name: Some("Dolphin".into()), version, installed },
        game: GameMatch { found: fingerprint.is_some(), fingerprint },
        status: Status::Ready,
        problems: Vec::new(),
    }
}

fn finish(mut m: Manifest, host: &Manifest, profile: &GameProfile) -> Manifest {
    m.problems = evaluate(host, &m, profile);
    m.status = status_of(&m.problems);
    m
}

/// Hôte : manifeste du jeu lancé par Dolphin (`plan` : son plan de lancement).
pub fn host_prepare(conn: &Connection, plan: &LaunchPlan) -> Result<Prepared, Problem> {
    let profile = for_dolphin(&plan.platform_id);
    if profile.netplay == Support::Unsupported {
        return Err(Problem::new(Code::NetplayUnsupported));
    }
    let exe = PathBuf::from(&plan.exe);
    let game_path = PathBuf::from(&plan.game_path);
    // disque compressé en GCZ (ou fichier illisible) : pas d'empreinte, rien à comparer
    let fp = disc_fingerprint(&game_path).ok_or_else(|| Problem::new(Code::GameNotFound))?;
    let m = manifest(dolphin_version(conn, plan.emulator_id, &exe), exe.is_file(), Some(fp));
    let m = finish(m.clone(), &m, &profile);
    Ok(Prepared { manifest: m, exe: Some(exe), core_path: None, game_path: Some(game_path), game_id: Some(plan.game_id), profile })
}

/// Dolphin enregistrés, celui de la console d'abord : (id, exécutable).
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

/// Invité : cherche le disque de l'hôte (ou vérifie `chosen`) et Dolphin, puis compare. Ne renvoie
/// jamais d'erreur : les problèmes sont dans le manifeste.
pub fn guest_prepare(conn: &Connection, host: &Manifest, platform_id: &str, chosen: Option<&Path>) -> Prepared {
    let profile = for_dolphin(platform_id);
    let dolphins = candidates(conn, platform_id);
    // la même version que l'hôte d'abord, sinon celui de la console
    let versions: Vec<(i64, PathBuf, Option<String>)> = dolphins.into_iter().map(|(id, exe)| {
        let v = dolphin_version(conn, Some(id), &exe);
        (id, exe, v)
    }).collect();
    let pick = versions.iter().find(|(_, _, v)| v.is_some() && v == &host.dolphin).or_else(|| versions.first()).cloned();
    let (game_path, game_id, fp) = match chosen {
        Some(path) => {
            let fp = disc_fingerprint(path);
            let id = conn.query_row("SELECT game_id FROM game_files WHERE path = ?1", [path.to_string_lossy()], |r| r.get::<_, i64>(0)).optional().ok().flatten();
            (fp.is_some().then(|| path.to_path_buf()), id, fp)
        }
        None => match host.game.fingerprint.as_ref().and_then(|w| find_disc(conn, platform_id, w).map(|f| (f, w.clone()))) {
            Some(((id, path), fp)) => (Some(path), Some(id), Some(fp)),
            None => (None, None, None),
        },
    };
    let (exe, version) = match pick {
        Some((_, exe, v)) => (Some(exe), v),
        None => (None, None),
    };
    let m = finish(manifest(version, exe.is_some(), fp), host, &profile);
    Prepared { manifest: m, exe, core_path: None, game_path, game_id, profile }
}

// ---- Ligne de commande ----

/// Pseudo montré dans Dolphin : sans caractère de contrôle, 30 caractères au plus.
pub fn nickname(name: &str) -> String {
    let n: String = name.chars().filter(|c| !c.is_control()).take(30).collect::<String>().trim().to_string();
    if n.is_empty() {
        "iBox".into()
    } else {
        n
    }
}

fn set(key: &str, value: impl std::fmt::Display) -> [String; 2] {
    ["-C".into(), format!("Dolphin.{key}={value}")]
}

/// Réglages communs : connexion directe (pas de serveur de traversée), ni UPnP ni annonce dans le
/// salon public de Dolphin (`UseIndex`) : seul le tunnel d'iNetbox porte la partie.
fn common(nick: &str) -> Vec<String> {
    [set("NetPlay.TraversalChoice", "direct"), set("NetPlay.UseUPNP", "False"), set("NetPlay.UseIndex", "False"), set("NetPlay.Nickname", nickname(nick))].concat()
}

/// Hôte : Dolphin héberge sur `port` (UDP local, relié au tunnel).
pub fn host_args(port: u16, nick: &str) -> Vec<String> {
    let mut a = common(nick);
    a.extend(set("NetPlay.HostPort", port));
    a
}

/// Invité : Dolphin se connecte à `127.0.0.1:port` (entrée locale du tunnel).
pub fn guest_args(port: u16, nick: &str) -> Vec<String> {
    let mut a = common(nick);
    a.extend(set("NetPlay.Address", "127.0.0.1"));
    a.extend(set("NetPlay.ConnectPort", port));
    a
}

/// Wii en ligne : Wiimote 1 émulée pour la partie (`Wiimote.Wiimote1.Source`, 1 = émulée) [V
/// `Config/WiimoteSettings.cpp`, système `WiiPad` nommé « Wiimote »]. Le netplay de Dolphin ne partage que
/// les entrées des Wiimotes émulées ; une vraie Wiimote reste muette chez les autres. Couche « ligne de
/// commande » : `WiimoteNew.ini` n'est pas modifié. Les sauvegardes et codes suivent ceux de l'hôte
/// (`NetPlay.SyncSaves`, `NetPlay.SyncCodes`, posés ici même s'ils sont déjà les valeurs par défaut) : Dolphin
/// joue alors sur une NAND temporaire, la NAND du joueur n'a pas à être identique.
pub fn wii_args() -> Vec<String> {
    [set("NetPlay.SyncSaves", "True"), set("NetPlay.SyncCodes", "True"), ["-C".into(), "Wiimote.Wiimote1.Source=1".into()]].concat()
}

/// Réseau local (`lan.rs`) : adaptateur haut débit en mode XLink Kai vers le client d'iBox, sans
/// tchat superposé, avec une adresse MAC tirée pour cette partie (préfixe Nintendo exigé par Dolphin).
/// Couche « ligne de commande » : rien n'est écrit dans `Dolphin.ini`.
pub fn lan_args(mac: &str) -> Vec<String> {
    [
        set("Core.SerialPort1", 10),
        set("Core.BBA_XLINK_IP", "127.0.0.1"),
        set("Core.BBA_XLINK_CHAT_OSD", "False"),
        set("Core.BBA_MAC", mac),
    ]
    .concat()
}

/// Adresse MAC d'adaptateur haut débit (`00:09:bf:…`), nouvelle à chaque partie.
pub fn random_mac() -> String {
    let mut b = [0u8; 3];
    let _ = getrandom::fill(&mut b);
    format!("00:09:bf:{:02x}:{:02x}:{:02x}", b[0], b[1], b[2])
}

/// Ligne de commande d'une partie en réseau local : le jeu démarre tout de suite (`-b -e`).
pub fn lan_full_args(fullscreen: bool, lan: Vec<String>, game: &Path) -> Vec<String> {
    let mut a = vec!["-b".to_string()];
    if fullscreen {
        a.extend(set("Display.Fullscreen", "True"));
    }
    a.extend(lan);
    a.extend(["-e".to_string(), game.display().to_string()]);
    a
}

fn same_dir(a: &str, b: &Path) -> bool {
    let norm = |s: &str| {
        let s = s.trim().trim_end_matches(['/', '\\']).replace('\\', "/");
        if cfg!(windows) {
            s.to_lowercase()
        } else {
            s
        }
    };
    norm(a) == norm(&b.to_string_lossy())
}

/// Dossier du jeu ajouté à la liste de jeux de Dolphin s'il n'y est pas : l'hôte choisit le jeu dans
/// cette liste, et l'invité doit l'y avoir pour que Dolphin le retrouve. `ini` : `Dolphin.ini` actuel.
pub fn game_dir_args(ini: Option<&[u8]>, game_dir: &Path) -> Vec<String> {
    let parsed = ini.and_then(|b| crate::smartconfig::ini::Ini::parse(b).ok());
    let count: usize = parsed.as_ref().and_then(|i| i.get("General", "ISOPaths")).and_then(|v| v.trim().parse().ok()).unwrap_or(0).min(256);
    let known = (0..count).filter_map(|i| parsed.as_ref()?.get("General", &format!("ISOPath{i}"))).any(|p| same_dir(&p, game_dir));
    if known {
        return Vec::new();
    }
    [set("General.ISOPaths", count + 1), set(&format!("General.ISOPath{count}"), game_dir.display())].concat()
}

/// `Dolphin.ini` de ce Dolphin (dossier de configuration trouvé comme pour les autres réglages d'iBox).
pub fn config_ini(exe: &Path) -> Option<PathBuf> {
    let adapter = crate::smartconfig::adapters::by_id(PROFILE)?;
    let install = crate::smartconfig::adapters::Install { profile_id: PROFILE.into(), exe: exe.to_path_buf(), version: None, core: None };
    let loc = crate::smartconfig::platform::locate(adapter.as_ref(), &install).ok()?;
    Some(loc.config_root.join("Config").join("Dolphin.ini"))
}

/// Arguments complets d'une partie en ligne : Dolphin ouvert sur sa liste de jeux (ni `-b` ni `-e` :
/// la partie démarre depuis sa fenêtre de netplay), plein écran gardé pour le jeu.
pub fn full_args(fullscreen: bool, netplay: Vec<String>, game_dir: Vec<String>) -> Vec<String> {
    let mut a = Vec::new();
    if fullscreen {
        a.extend(set("Display.Fullscreen", "True"));
    }
    a.extend(game_dir);
    a.extend(netplay);
    a
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn head(id: &[u8; 6], disc: u8, rev: u8) -> Vec<u8> {
        let mut h = vec![0u8; 0x80];
        h[..6].copy_from_slice(id);
        h[6] = disc;
        h[7] = rev;
        h[0x1C..0x20].copy_from_slice(&0xC233_9F3Du32.to_be_bytes());
        h[0x20..0x2D].copy_from_slice(b"Mario Party 4");
        h
    }

    #[test]
    fn wii_wiimote_emulee() {
        let a = wii_args();
        assert!(a.windows(2).any(|w| w[0] == "-C" && w[1] == "Wiimote.Wiimote1.Source=1"));
        assert!(a.windows(2).any(|w| w[0] == "-C" && w[1] == "Dolphin.NetPlay.SyncSaves=True"));
    }

    #[test]
    fn empreinte_iso_et_rvz_identiques() {
        let tmp = tempfile::tempdir().unwrap();
        let iso = tmp.path().join("MP4.iso");
        let mut bytes = head(b"GMPE01", 0, 0);
        bytes.extend(vec![0u8; 4096]);
        fs::write(&iso, &bytes).unwrap();
        let mut rvz = vec![0u8; 0x58];
        rvz[..4].copy_from_slice(b"RVZ\x01");
        rvz.extend(head(b"GMPE01", 0, 0));
        let rvz_path = tmp.path().join("MP4.rvz");
        fs::write(&rvz_path, &rvz).unwrap();
        let a = disc_fingerprint(&iso).unwrap();
        assert_eq!(a, disc_fingerprint(&rvz_path).unwrap(), "même disque, conteneur différent");
        assert_eq!(a.crc, format!("{:08X}", crc32fast::hash(b"GMPE01\0\0")));
        assert_eq!((a.size, a.data.as_deref()), (0, Some("GMPE01.0.0")));
        // autre révision : autre empreinte
        let mut r1 = head(b"GMPE01", 0, 1);
        r1.extend(vec![0u8; 16]);
        fs::write(&iso, &r1).unwrap();
        assert_eq!(disc_fingerprint(&iso).unwrap().data.as_deref(), Some("GMPE01.0.1"));
        // pas un disque GameCube ou Wii
        fs::write(&iso, vec![0u8; 0x100]).unwrap();
        assert_eq!(disc_fingerprint(&iso), None);
    }

    #[test]
    fn versions_nettoyees() {
        assert_eq!(clean_version("2512.0.0").as_deref(), Some("2512"));
        assert_eq!(clean_version("2512").as_deref(), Some("2512"));
        assert_eq!(clean_version("Version: 2506a").as_deref(), Some("2506"));
        assert_eq!(clean_version("v5.0-21088").as_deref(), Some("5.0-21088"));
        assert_eq!(clean_version("5.0.0").as_deref(), Some("5"));
        assert_eq!(clean_version("aucune"), None);
    }

    fn fp(data: &str) -> Fingerprint {
        Fingerprint { crc: format!("{:08X}", crc32fast::hash(data.as_bytes())), size: 0, data: Some(data.into()), patch: None }
    }

    fn codes(p: &[Problem]) -> Vec<Code> {
        p.iter().map(|p| p.code).collect()
    }

    #[test]
    fn regles_de_dolphin() {
        let gc = for_dolphin("gamecube");
        let host = manifest(Some("2512".into()), true, Some(fp("GMPE01.0.0")));
        assert!(evaluate(&host, &host, &gc).is_empty());
        // Dolphin absent
        let p = evaluate(&host, &manifest(None, false, Some(fp("GMPE01.0.0"))), &gc);
        assert_eq!(codes(&p), vec![Code::DolphinMissing]);
        // autre version : bloquant, versions dans le message
        let p = evaluate(&host, &manifest(Some("2506".into()), true, Some(fp("GMPE01.0.0"))), &gc);
        assert_eq!(p, vec![Problem::diff(Code::DolphinVersionDiffers, "2512", "2506")]);
        assert_eq!(status_of(&p), Status::Blocked);
        // version inconnue d'un côté : Dolphin tranchera
        assert!(evaluate(&host, &manifest(None, true, Some(fp("GMPE01.0.0"))), &gc).is_empty());
        // autre révision du disque : attendu et trouvé lisibles
        let p = evaluate(&host, &manifest(Some("2512".into()), true, Some(fp("GMPE01.0.1"))), &gc);
        assert_eq!(p, vec![Problem::diff(Code::GameDifferent, "GMPE01.0.0", "GMPE01.0.1")]);
        let p = evaluate(&host, &manifest(Some("2512".into()), true, None), &gc);
        assert_eq!(codes(&p), vec![Code::GameNotFound]);
        // Wii : avertissement
        let p = evaluate(&host, &host, &for_dolphin("wii"));
        assert_eq!((codes(&p), status_of(&p)), (vec![Code::NetplayDiscouraged], Status::Warning));
    }

    #[test]
    fn ligne_de_commande_hote_et_invite() {
        let h = host_args(51234, "Léa\n");
        assert_eq!(
            h,
            vec![
                "-C", "Dolphin.NetPlay.TraversalChoice=direct",
                "-C", "Dolphin.NetPlay.UseUPNP=False",
                "-C", "Dolphin.NetPlay.UseIndex=False",
                "-C", "Dolphin.NetPlay.Nickname=Léa",
                "-C", "Dolphin.NetPlay.HostPort=51234",
            ]
        );
        let g = guest_args(40000, "   ");
        assert!(g.windows(2).any(|w| w[0] == "-C" && w[1] == "Dolphin.NetPlay.Address=127.0.0.1"));
        assert!(g.windows(2).any(|w| w[1] == "Dolphin.NetPlay.ConnectPort=40000"));
        assert!(g.windows(2).any(|w| w[1] == "Dolphin.NetPlay.Nickname=iBox"), "pseudo vide : iBox");
        // jamais d'annonce publique ni d'UPnP, jamais de serveur de traversée
        for a in [&h, &g] {
            assert!(!a.iter().any(|x| x.contains("traversal") && !x.ends_with("=direct")));
            assert!(a.iter().any(|x| x == "Dolphin.NetPlay.UseIndex=False"));
        }
        // ni -b (quitterait) ni -e (lancerait le jeu seul) ; plein écran gardé pour la partie
        let full = full_args(true, h.clone(), Vec::new());
        assert_eq!(&full[..2], &["-C".to_string(), "Dolphin.Display.Fullscreen=True".to_string()]);
        assert!(!full.iter().any(|a| a == "-b" || a == "-e"));
        assert_eq!(nickname(&"x".repeat(50)).len(), 30);
    }

    #[test]
    fn ligne_de_commande_reseau_local() {
        let mac = random_mac();
        assert!(mac.starts_with("00:09:bf:") && mac.len() == 17);
        let a = lan_full_args(true, lan_args(&mac), Path::new(r"D:\Jeux\Mario Kart Double Dash.rvz"));
        assert_eq!(a[0], "-b");
        for want in ["Dolphin.Display.Fullscreen=True", "Dolphin.Core.SerialPort1=10", "Dolphin.Core.BBA_XLINK_IP=127.0.0.1", "Dolphin.Core.BBA_XLINK_CHAT_OSD=False"] {
            assert!(a.windows(2).any(|w| w[0] == "-C" && w[1] == want), "{want}");
        }
        assert!(a.iter().any(|x| *x == format!("Dolphin.Core.BBA_MAC={mac}")));
        assert_eq!(a[a.len() - 2..], ["-e".to_string(), r"D:\Jeux\Mario Kart Double Dash.rvz".to_string()]);
        assert!(!a.iter().any(|x| x.contains("NetPlay")));
    }

    #[test]
    fn dossier_du_jeu_dans_la_liste_de_dolphin() {
        let dir = if cfg!(windows) { Path::new(r"D:\Jeux\GameCube") } else { Path::new("/jeux/gamecube") };
        // Dolphin jamais ouvert : premier dossier
        assert_eq!(game_dir_args(None, dir), vec!["-C".to_string(), "Dolphin.General.ISOPaths=1".into(), "-C".into(), format!("Dolphin.General.ISOPath0={}", dir.display())]);
        // deux dossiers déjà là, pas le sien : ajouté en troisième
        let ini = "[General]\nISOPaths = 2\nISOPath0 = C:/Autre\nISOPath1 = E:/Wii\n";
        let a = game_dir_args(Some(ini.as_bytes()), dir);
        assert_eq!(a[1], "Dolphin.General.ISOPaths=3");
        assert!(a[3].starts_with("Dolphin.General.ISOPath2="));
        // déjà dans la liste (barre finale, casse sous Windows) : rien
        let ini = if cfg!(windows) { "[General]\nISOPaths = 1\nISOPath0 = d:/jeux/gamecube/\n" } else { "[General]\nISOPaths = 1\nISOPath0 = /jeux/gamecube/\n" };
        assert!(game_dir_args(Some(ini.as_bytes()), dir).is_empty());
    }

    #[test]
    fn hote_puis_invite_dans_la_bibliotheque() {
        let tmp = tempfile::tempdir().unwrap();
        let conn = crate::db::open_in_memory().unwrap();
        let exe = tmp.path().join(if cfg!(windows) { "Dolphin.exe" } else { "dolphin-emu" });
        fs::write(&exe, b"MZ").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&exe, fs::Permissions::from_mode(0o755)).unwrap();
        }
        let disc = tmp.path().join("MP4.iso");
        let mut bytes = head(b"GMPE01", 0, 0);
        bytes.extend(vec![0u8; 64]);
        fs::write(&disc, &bytes).unwrap();
        conn.execute("INSERT INTO folders (id, path, added_at) VALUES (1, 'x', 'x')", []).unwrap();
        conn.execute("INSERT INTO games (id, platform_id, title, sort_title, added_at, id_method, id_confidence) VALUES (9, 'gamecube', 'Mario Party 4', 'mario party 4', 'x', 'header', 1)", []).unwrap();
        conn.execute("INSERT INTO game_files (game_id, folder_id, path, size, last_seen_at) VALUES (9, 1, ?1, 200, 'x')", [disc.to_string_lossy()]).unwrap();
        let emu = crate::launcher::repo::add(&conn, exe.to_str().unwrap()).unwrap();
        assert_eq!(emu.profile_id, PROFILE);
        conn.execute("UPDATE emulators SET version = '2512.0.0' WHERE id = ?1", [emu.id]).unwrap();
        crate::launcher::repo::set_platform(&conn, "gamecube", Some(emu.id)).unwrap();
        // hôte : par le plan de lancement du jeu (compat::host_prepare passe la main à Dolphin)
        let host = super::super::compat::host_prepare(&conn, 9).unwrap();
        assert_eq!(host.manifest.engine, Engine::Dolphin);
        assert_eq!(host.manifest.dolphin.as_deref(), Some("2512"));
        assert_eq!(host.manifest.status, Status::Ready, "{:?}", host.manifest.problems);
        assert_eq!((host.core_path.clone(), host.profile.max_players), (None, 4));
        let json = serde_json::to_string(&host.manifest).unwrap();
        assert!(!json.contains("MP4") && !json.contains("Dolphin.exe"), "aucun chemin local : {json}");
        // invité : disque retrouvé par son en-tête
        let guest = super::super::compat::guest_prepare(&conn, &host.manifest, "gamecube", None);
        assert_eq!(guest.manifest.engine, Engine::Dolphin);
        assert_eq!(guest.manifest.status, Status::Ready, "{:?}", guest.manifest.problems);
        assert_eq!(guest.game_id, Some(9));
        // invité sans Dolphin
        conn.execute("DELETE FROM platform_emulators", []).unwrap();
        conn.execute("DELETE FROM emulators", []).unwrap();
        let guest = super::super::compat::guest_prepare(&conn, &host.manifest, "gamecube", None);
        assert_eq!(codes(&guest.manifest.problems), vec![Code::DolphinMissing]);
        assert_eq!(guest.exe, None);
    }
}
