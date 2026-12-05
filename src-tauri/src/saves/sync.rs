//! Lot 2 : synchronisation par un dossier choisi par le joueur (Google Drive pour ordinateur,
//! OneDrive, Dropbox, Syncthing…). iBox n'envoie rien lui-même : il écrit ses copies dans ce
//! dossier, l'outil du joueur les fait circuler, et un autre appareil qui a iBox les lit.
//!
//! ```text
//! <dossier>/iBox Saves/
//!   appareils/<appareil>.json          un fichier par appareil (jamais écrit par un autre)
//!   <clé du jeu>/<horodatage>-<appareil>/
//!     copie.json                       copie + clé, émulateur, titre
//!     0/<fichier ou dossier>, 1/…
//! ```
//!
//! - Clé du jeu commune aux appareils (l'identifiant SQLite diffère) : console + série, sinon
//!   CRC32 du fichier du jeu, sinon titre réduit ; jeux PC : identifiant Steam, sinon titre.
//! - Une copie n'est proposée qu'à un appareil qui utilise le **même émulateur** (profil iBox).
//! - Écriture prudente : dossier `.partial` renommé à la fin ; chaque appareil ne supprime que
//!   ses propres copies ; les copies en conflit créées par l'outil de synchro sont ignorées.
//! - Avant de lancer un jeu (`decide`) : copie distante plus récente et sauvegarde locale
//!   inchangée depuis le dernier point commun → proposée ; les deux ont changé → conflit.

use super::store::{self, CopiedItem, Copy};
use super::{rules, GameInfo, SaveItem};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const ROOT: &str = "iBox Saves";

/// Lettres, chiffres, `-` et `_` seulement (noms de dossiers sûrs sur tous les systèmes).
pub fn safe(s: &str) -> String {
    let out: String = s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect();
    let out = out.trim_matches('-').chars().take(60).collect::<String>();
    if out.is_empty() {
        "appareil".into()
    } else {
        out
    }
}

/// Jeu Steam dont Steam Cloud garde déjà les sauvegardes (Steam laisse `remotecache.vdf` dans
/// `userdata/<compte>/<appid>` des jeux qui s'en servent) : iBox en fait des copies sur cet
/// appareil, mais ne les synchronise pas (doublon, et sous Proton les emplacements changent).
pub fn steam_cloud(key: &str) -> bool {
    let Some(appid) = key.strip_prefix("pc-steam-").filter(|a| !a.is_empty() && a.bytes().all(|b| b.is_ascii_digit())) else { return false };
    crate::pc::steam::root().is_some_and(|root| steam_cloud_in(&root, appid))
}

fn steam_cloud_in(steam_root: &Path, appid: &str) -> bool {
    std::fs::read_dir(steam_root.join("userdata")).into_iter().flatten().flatten().any(|account| account.path().join(appid).join("remotecache.vdf").is_file())
}

/// Clé d'un jeu, la même sur tous les appareils. Jeu PC sans identifiant Steam : titre et année
/// de sortie, pour qu'un remake et l'original de même titre ne partagent pas leurs sauvegardes
/// (sans année connue : titre seul, comme avant la 1.0.60).
pub fn game_key(g: &GameInfo) -> String {
    let title = super::ludusavi::normalize(&g.title);
    let key = if g.is_pc() {
        match (g.steam_id, g.year) {
            (Some(id), _) => format!("pc-steam-{id}"),
            (None, Some(year)) => format!("pc-{title}-{year}"),
            (None, None) => format!("pc-{title}"),
        }
    } else if let Some(serial) = g.serial.as_deref().filter(|s| !s.is_empty()) {
        format!("{}-{}", g.platform, serial.to_ascii_uppercase())
    } else if let Some(crc) = g.crc32.as_deref() {
        format!("{}-crc-{}", g.platform, crc.to_ascii_lowercase())
    } else {
        format!("{}-{title}", g.platform)
    };
    safe(&key)
}

/// Ancienne clé d'un jeu PC sans identifiant Steam (titre seul) : des copies y ont été envoyées
/// avant que l'année n'entre dans la clé. Lue encore, jamais écrite.
pub fn legacy_key(g: &GameInfo) -> Option<String> {
    (g.is_pc() && g.steam_id.is_none() && g.year.is_some()).then(|| safe(&format!("pc-{}", super::ludusavi::normalize(&g.title))))
}

/// Clés à lire pour ce jeu (la sienne, puis l'ancienne).
pub fn read_keys(g: &GameInfo) -> Vec<String> {
    std::iter::once(game_key(g)).chain(legacy_key(g)).collect()
}

/// Copies d'un jeu, sous sa clé et sous son ancienne clé. Une copie de l'ancienne clé n'est
/// gardée que si son appareil n'a encore rien envoyé sous la nouvelle (iBox pas encore à jour
/// là-bas) : un appareil à jour ne mélange plus deux jeux de même titre.
pub fn list_game(sync: &Path, g: &GameInfo) -> (Vec<Remote>, usize) {
    let (mut out, mut conflicts) = list(sync, &game_key(g));
    if let Some(old) = legacy_key(g) {
        let (legacy, c) = list(sync, &old);
        conflicts += c;
        let updated: Vec<String> = out.iter().map(|r| r.meta.copy.device.clone()).collect();
        out.extend(legacy.into_iter().filter(|r| !updated.contains(&r.meta.copy.device)));
        out.sort_by(|a, b| b.meta.copy.date.cmp(&a.meta.copy.date).then(b.id.cmp(&a.id)));
    }
    (out, conflicts)
}

/// Émulateur qui a écrit la sauvegarde (même format seulement).
pub fn profile_of(g: &GameInfo) -> String {
    if g.is_pc() {
        "pc".into()
    } else {
        g.profile.clone().unwrap_or_else(|| "custom".into())
    }
}

/// `copie.json` d'une copie du dossier de synchronisation.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    #[serde(flatten)]
    pub copy: Copy,
    pub key: String,
    pub profile: String,
    #[serde(default)]
    pub title: String,
    /// Image du jeu jointe (`capture.jpg`), si l'appareil en avait une.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capture: Option<String>,
}

/// Copie lue dans le dossier de synchronisation.
#[derive(Debug, Clone, PartialEq)]
pub struct Remote {
    /// Nom de son dossier.
    pub id: String,
    pub dir: PathBuf,
    pub meta: Meta,
}

fn game_dir(sync: &Path, key: &str) -> PathBuf {
    sync.join(ROOT).join(key)
}

/// Nom laissé par un outil de synchronisation pour une copie en conflit
/// (« (1) », « conflicted copy », « Conflit », `.sync-conflict-`).
pub fn conflicted(name: &str) -> bool {
    let n = name.to_lowercase();
    n.contains("conflict") || n.contains("conflit") || n.contains("konflikt") || {
        let t = n.trim_end();
        t.ends_with(')') && t.rfind(" (").is_some_and(|i| t[i + 2..t.len() - 1].chars().all(|c| c.is_ascii_digit()))
    }
}

/// Copies d'un jeu dans le dossier, la plus récente d'abord, et nombre de copies en conflit
/// ignorées.
pub fn list(sync: &Path, key: &str) -> (Vec<Remote>, usize) {
    let mut out = Vec::new();
    let mut conflicts = 0;
    let Ok(entries) = std::fs::read_dir(game_dir(sync, key)) else { return (out, 0) };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !e.path().is_dir() || name.ends_with(".partial") || name.starts_with('.') {
            continue;
        }
        if conflicted(&name) {
            conflicts += 1;
            continue;
        }
        let Some(meta) = std::fs::read(e.path().join("copie.json")).ok().and_then(|b| serde_json::from_slice::<Meta>(&b).ok()) else { continue };
        if meta.key != key {
            continue;
        }
        out.push(Remote { id: name, dir: e.path(), meta });
    }
    out.sort_by(|a, b| b.meta.copy.date.cmp(&a.meta.copy.date).then(b.id.cmp(&a.id)));
    (out, conflicts)
}

/// Écrit une copie locale dans le dossier de synchronisation, puis ne garde que les `keep`
/// copies les plus récentes **de cet appareil** pour ce jeu. Renvoie le nom de la copie.
/// `capture` : miniature JPEG de l'image du jeu, jointe à la copie (écran de conflit).
pub fn export(sync: &Path, g: &GameInfo, copy_dir: &Path, copy: &Copy, keep: usize, device: &str, capture: Option<&[u8]>) -> Result<String, String> {
    let key = game_key(g);
    let dir = game_dir(sync, &key);
    std::fs::create_dir_all(&dir).map_err(|e| format!("dossier de synchronisation inaccessible : {e}"))?;
    let name = format!("{}-{}", copy.id, safe(device));
    let dst = dir.join(&name);
    if !dst.exists() {
        let tmp = dir.join(format!("{name}.partial"));
        let _ = std::fs::remove_dir_all(&tmp);
        let result = (|| {
            for it in &copy.items {
                store::copy_tree(&copy_dir.join(&it.stored), &tmp.join(&it.stored)).map_err(|e| e.to_string())?;
            }
            let capture = capture.filter(|b| !b.is_empty() && b.len() <= MAX_CAPTURE).and_then(|b| std::fs::write(tmp.join(store::CAPTURE), b).ok()).map(|_| store::CAPTURE.to_string());
            let meta = Meta { copy: Copy { id: name.clone(), ..copy.clone() }, key: key.clone(), profile: profile_of(g), title: g.title.clone(), capture };
            std::fs::write(tmp.join("copie.json"), serde_json::to_vec_pretty(&meta).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            std::fs::rename(&tmp, &dst).map_err(|e| e.to_string())
        })();
        if let Err(e) = result {
            let _ = std::fs::remove_dir_all(&tmp);
            return Err(format!("écriture dans le dossier de synchronisation impossible : {e}"));
        }
    }
    let (all, _) = list(sync, &key);
    for old in all.iter().filter(|r| r.meta.copy.device == device).skip(keep.max(1)) {
        let _ = std::fs::remove_dir_all(&old.dir);
    }
    touch_device(sync, device);
    Ok(name)
}

/// Taille maximale de l'image jointe à une copie.
pub const MAX_CAPTURE: usize = 256 * 1024;

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub name: String,
    pub os: String,
    pub updated: String,
}

/// `appareils/<appareil>.json` : cet appareil a écrit dans le dossier.
fn touch_device(sync: &Path, device: &str) {
    let dir = sync.join(ROOT).join("appareils");
    let _ = std::fs::create_dir_all(&dir);
    let d = Device { name: device.into(), os: std::env::consts::OS.into(), updated: crate::library::now_iso() };
    if let Ok(bytes) = serde_json::to_vec_pretty(&d) {
        let _ = std::fs::write(dir.join(format!("{}.json", safe(device))), bytes);
    }
}

/// Appareils qui ont écrit dans le dossier, le plus récent d'abord.
pub fn devices(sync: &Path) -> Vec<Device> {
    let mut out: Vec<Device> = std::fs::read_dir(sync.join(ROOT).join("appareils"))
        .map(|d| d.flatten().filter(|e| !conflicted(&e.file_name().to_string_lossy())).filter_map(|e| serde_json::from_slice(&std::fs::read(e.path()).ok()?).ok()).collect())
        .unwrap_or_default();
    out.sort_by(|a, b| b.updated.cmp(&a.updated));
    out
}

/// Dernier point commun entre cet appareil et le dossier, par jeu (`saves/<id>/synchro.json`).
#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct State {
    /// Empreinte du contenu au dernier envoi ou à la dernière reprise.
    pub base: Option<String>,
    /// Date de la copie correspondante.
    pub base_date: Option<String>,
    /// Copies distantes que le joueur a choisi de ne pas reprendre.
    pub ignored: Vec<String>,
}

const STATE: &str = "synchro.json";

pub fn load_state(game_root: &Path) -> State {
    std::fs::read(game_root.join(STATE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn store_state(game_root: &Path, s: &State) -> Result<(), String> {
    std::fs::create_dir_all(game_root).map_err(|e| e.to_string())?;
    std::fs::write(game_root.join(STATE), serde_json::to_vec_pretty(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

#[derive(Debug, Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// Copie distante plus récente, sauvegarde locale inchangée depuis le dernier point commun.
    Newer,
    /// Les deux ont changé depuis le dernier point commun : le joueur choisit.
    Conflict,
}

/// Faut-il demander quelque chose avant de jouer ? `others` : copies des autres appareils, même
/// émulateur, la plus récente d'abord ; `local` : empreinte de la sauvegarde actuelle.
pub fn decide<'a>(others: &'a [Remote], st: &State, local: Option<&str>) -> Option<(Kind, &'a Remote)> {
    let r = others.first()?;
    let content = r.meta.copy.content.as_str();
    if content.is_empty() || st.ignored.contains(&r.id) || local == Some(content) || st.base.as_deref() == Some(content) {
        return None;
    }
    if st.base_date.as_deref().is_some_and(|d| r.meta.copy.date.as_str() <= d) {
        return None;
    }
    let kind = if local.is_none() || local == st.base.as_deref() { Kind::Newer } else { Kind::Conflict };
    Some((kind, r))
}

/// Avance tolérée entre les horloges de deux appareils.
pub const CLOCK_MARGIN_SECS: i64 = 10 * 60;

/// Date (ISO, UTC) plus de 10 minutes dans le futur pour cet appareil : l'une des deux horloges
/// est fausse, et `decide` (qui compare les dates de deux machines) peut faire passer une
/// ancienne sauvegarde pour la plus récente. `now` : secondes Unix d'ici.
pub fn clock_ahead(date: &str, now: i64) -> bool {
    // même format partout (`library::now_iso`) : la comparaison de textes suffit
    date > crate::library::time::iso_from_unix(now + CLOCK_MARGIN_SECS).as_str()
}

/// Ce qu'on montre au joueur : une horloge suspecte fait toujours poser le choix complet
/// (conflit), même quand la sauvegarde d'ici n'a pas changé — la copie « plus récente » peut
/// être plus ancienne en vrai. Renvoie aussi si l'horloge est suspecte.
pub fn judge(kind: Kind, remote_date: &str, now: i64) -> (Kind, bool) {
    let ahead = clock_ahead(remote_date, now);
    (if ahead { Kind::Conflict } else { kind }, ahead)
}

/// Image laissée par l'émulateur à côté d'une sauvegarde : miniature d'un état sauvegardé
/// (`Jeu.state.png`, `Jeu.png`) ou image d'un dossier de sauvegarde (`PIC1.PNG`, `ICON0.PNG`
/// des sauvegardes PSP). La plus récente.
pub fn emulator_image(items: &[SaveItem]) -> Option<PathBuf> {
    let image = |p: &Path| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("png") || e.eq_ignore_ascii_case("jpg") || e.eq_ignore_ascii_case("jpeg"));
    let mut found: Vec<(i64, u8, PathBuf)> = Vec::new();
    for it in items.iter().filter(|i| i.shape == super::Shape::Game) {
        let p = Path::new(&it.path);
        if it.folder {
            for e in std::fs::read_dir(p).into_iter().flatten().flatten() {
                let f = e.path();
                if f.is_file() && image(&f) {
                    let name = f.file_name().map(|n| n.to_string_lossy().to_ascii_uppercase()).unwrap_or_default();
                    let rank = if name.starts_with("PIC1") { 2 } else { 1 };
                    found.push((super::modified_secs(&f).unwrap_or(0), rank, f));
                }
            }
        } else if let (Some(dir), Some(stem)) = (p.parent(), p.file_stem().map(|s| s.to_string_lossy().to_lowercase())) {
            for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                let f = e.path();
                let name = f.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
                if f.is_file() && image(&f) && name.starts_with(&format!("{stem}.")) {
                    found.push((super::modified_secs(&f).unwrap_or(0), 1, f));
                }
            }
        }
    }
    found.into_iter().max_by(|a, b| a.1.cmp(&b.1).then(a.0.cmp(&b.0))).map(|f| f.2)
}

fn file_name(p: &str) -> String {
    Path::new(p).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
}

/// Où remettre chaque élément d'une copie venue d'un autre appareil (les chemins diffèrent
/// d'un appareil à l'autre). `None` si un élément n'a pas de place connue ici : il faut alors
/// lancer le jeu une fois sur cet appareil.
pub fn targets(g: &GameInfo, remote: &Remote, local: &[SaveItem]) -> Option<Vec<CopiedItem>> {
    let mut out: Vec<CopiedItem> = Vec::new();
    for it in &remote.meta.copy.items {
        let name = file_name(&it.stored);
        // 1. même nom qu'une sauvegarde d'ici
        let target = local.iter().find(|l| file_name(&l.path).eq_ignore_ascii_case(&name) && l.folder == it.folder).map(|l| PathBuf::from(&l.path)).or_else(|| {
            // 2. fichier nommé d'après le jeu (RetroArch, à côté du jeu) : nom du fichier du jeu d'ici
            if it.folder || !(it.source == "RetroArch" || it.source == "À côté du jeu") {
                return None;
            }
            let rom = g.rom.as_deref()?;
            let stem = rom.file_stem()?.to_string_lossy().to_string();
            let ext = Path::new(&name).extension()?.to_string_lossy().to_string();
            let dir = if it.source == "RetroArch" { rules::retroarch_dirs(g.exe.as_deref().and_then(Path::parent)).into_iter().find(|d| d.is_dir())? } else { rom.parent()?.to_path_buf() };
            Some(dir.join(format!("{stem}.{ext}")))
        })?;
        let original = target.display().to_string();
        if out.iter().any(|o| o.original == original) {
            return None;
        }
        out.push(CopiedItem { original, ..it.clone() });
    }
    (!out.is_empty()).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::saves::store::Reason;
    use crate::saves::{item, Shape};

    #[test]
    fn jeux_steam_avec_steam_cloud() {
        let steam = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(steam.path().join("userdata/1234/1091500")).unwrap();
        std::fs::write(steam.path().join("userdata/1234/1091500/remotecache.vdf"), b"\"1091500\"{}").unwrap();
        std::fs::create_dir_all(steam.path().join("userdata/1234/3590/remote")).unwrap();
        assert!(steam_cloud_in(steam.path(), "1091500"));
        assert!(!steam_cloud_in(steam.path(), "3590"));
        assert!(!steam_cloud_in(steam.path(), "42"));
        assert!(!steam_cloud("pc-minecraft"));
        assert!(!steam_cloud("wii-SB4P01"));
    }

    fn remote(id: &str, date: &str, content: &str) -> Remote {
        Remote {
            id: id.into(),
            dir: PathBuf::new(),
            meta: Meta {
                copy: Copy { id: id.into(), date: date.into(), device: "Deck".into(), size: 1, reason: Reason::Auto, items: vec![], fingerprint: String::new(), content: content.into() },
                key: "k".into(),
                profile: "retroarch".into(),
                title: String::new(),
                capture: None,
            },
        }
    }

    #[test]
    fn cle_commune_aux_appareils() {
        let g = GameInfo { platform: "ps2".into(), serial: Some("slus-20314".into()), title: "Jeu".into(), ..Default::default() };
        assert_eq!(game_key(&g), "ps2-SLUS-20314");
        let g = GameInfo { platform: "snes".into(), crc32: Some("B19ED489".into()), title: "Super Mario World".into(), ..Default::default() };
        assert_eq!(game_key(&g), "snes-crc-b19ed489");
        let g = GameInfo { platform: "pc".into(), steam_id: Some(367520), ..Default::default() };
        assert_eq!(game_key(&g), "pc-steam-367520");
        assert_eq!(safe("PC de Léo"), "PC-de-L-o");
        assert!(conflicted("20261204-100000-PC (1)"));
        assert!(conflicted("20261204-100000-PC (conflicted copy)"));
        assert!(!conflicted("20261204-100000-PC"));
    }

    #[test]
    fn plus_recente_ou_conflit() {
        let others = [remote("b", "2026-12-04T12:00:00Z", "deck-v2")];
        // jamais synchronisé, rien ici : proposée
        assert_eq!(decide(&others, &State::default(), None).map(|(k, _)| k), Some(Kind::Newer));
        // sauvegarde locale inchangée depuis le dernier point commun : proposée
        let st = State { base: Some("v1".into()), base_date: Some("2026-12-04T10:00:00Z".into()), ..Default::default() };
        assert_eq!(decide(&others, &st, Some("v1")).map(|(k, _)| k), Some(Kind::Newer));
        // les deux ont changé : conflit
        assert_eq!(decide(&others, &st, Some("pc-v2")).map(|(k, _)| k), Some(Kind::Conflict));
        // même contenu, déjà repris, plus ancienne que le dernier point commun, ou écartée : rien
        assert!(decide(&others, &st, Some("deck-v2")).is_none());
        let after = State { base: Some("pc-v3".into()), base_date: Some("2026-12-04T13:00:00Z".into()), ..Default::default() };
        assert!(decide(&others, &after, Some("pc-v3")).is_none());
        let ignored = State { ignored: vec!["b".into()], ..st };
        assert!(decide(&others, &ignored, Some("v1")).is_none());
    }

    #[test]
    fn envoi_lecture_et_place_ici() {
        let data = tempfile::tempdir().unwrap();
        let sync = tempfile::tempdir().unwrap();
        let pc = tempfile::tempdir().unwrap();
        let deck = tempfile::tempdir().unwrap();
        // PC : Mario (USA).srm à côté du jeu
        std::fs::write(pc.path().join("Mario (USA).srm"), b"pc-save").unwrap();
        let g_pc = GameInfo { platform: "snes".into(), crc32: Some("abcd".into()), rom: Some(pc.path().join("Mario (USA).sfc")), profile: Some("snes9x".into()), ..Default::default() };
        let items = [item(&pc.path().join("Mario (USA).srm"), "À côté du jeu", Shape::Game)];
        let root = data.path().join("1");
        for day in 1..=4 {
            let c = store::make_copy(&root, &items, Reason::Auto, &format!("2026-12-0{day}T10:00:00Z"), "PC").unwrap();
            export(sync.path(), &g_pc, &root.join(&c.id), &c, 3, "PC", Some(b"jpeg")).unwrap();
        }
        let (copies, conflicts) = list(sync.path(), "snes-crc-abcd");
        assert_eq!((copies.len(), conflicts), (3, 0), "3 gardées par appareil");
        assert_eq!(devices(sync.path())[0].name, "PC");
        // Steam Deck : le jeu s'appelle autrement, pas encore de sauvegarde
        let g_deck = GameInfo { rom: Some(deck.path().join("Mario.sfc")), ..g_pc.clone() };
        let t = targets(&g_deck, &copies[0], &[]).unwrap();
        assert_eq!(PathBuf::from(&t[0].original), deck.path().join("Mario.srm"));
        store::put_back(&copies[0].dir, &t[0]).unwrap();
        assert_eq!(std::fs::read(deck.path().join("Mario.srm")).unwrap(), b"pc-save");
        // même empreinte des deux côtés
        assert_eq!(store::content_hash(&[deck.path().join("Mario.srm")]), copies[0].meta.copy.content);
        // image du jeu jointe à la copie
        assert_eq!(copies[0].meta.capture.as_deref(), Some(store::CAPTURE));
        assert_eq!(std::fs::read(copies[0].dir.join(store::CAPTURE)).unwrap(), b"jpeg");
    }

    #[test]
    fn jeux_pc_de_meme_titre_separes() {
        let original = GameInfo { platform: "pc".into(), title: "Resident Evil 4".into(), year: Some(2005), ..Default::default() };
        let remake = GameInfo { year: Some(2023), ..original.clone() };
        assert_ne!(game_key(&original), game_key(&remake));
        assert!(game_key(&remake).ends_with("-2023"));
        // sans année : la clé d'avant, et rien d'autre à lire
        let unknown = GameInfo { year: None, ..original.clone() };
        assert_eq!(read_keys(&unknown), vec![game_key(&unknown)]);
        assert_eq!(legacy_key(&original).as_deref(), Some(game_key(&unknown).as_str()));
        // jeu Steam : l'identifiant suffit, l'année ne change rien
        let steam = GameInfo { steam_id: Some(2050650), ..remake.clone() };
        assert_eq!(game_key(&steam), "pc-steam-2050650");
        assert!(legacy_key(&steam).is_none());
        // jeux de console : clé inchangée
        let ps2 = GameInfo { platform: "ps2".into(), serial: Some("SLUS-20314".into()), year: Some(2001), ..Default::default() };
        assert_eq!(game_key(&ps2), "ps2-SLUS-20314");
    }

    #[test]
    fn anciennes_copies_toujours_lues() {
        let sync = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let pc = tempfile::tempdir().unwrap();
        std::fs::write(pc.path().join("save.dat"), b"v").unwrap();
        let items = [crate::saves::item(&pc.path().join("save.dat"), "Ludusavi", Shape::Game)];
        let remake = GameInfo { platform: "pc".into(), title: "Jeu".into(), year: Some(2023), ..Default::default() };
        let before = GameInfo { year: None, ..remake.clone() };
        let root = data.path().join("1");
        // le Deck (iBox d'avant) et le vieux PC ont envoyé sous l'ancienne clé
        let c = store::make_copy(&root, &items, Reason::Auto, "2026-12-01T10:00:00Z", "Deck").unwrap();
        export(sync.path(), &before, &root.join(&c.id), &c, 3, "Deck", None).unwrap();
        let c = store::make_copy(&root, &items, Reason::Auto, "2026-12-02T10:00:00Z", "Portable").unwrap();
        export(sync.path(), &before, &root.join(&c.id), &c, 3, "Portable", None).unwrap();
        let (copies, _) = list_game(sync.path(), &remake);
        assert_eq!(copies.len(), 2, "copies d'avant la nouvelle clé : toujours proposées");
        // le portable est à jour : seule sa copie sous la nouvelle clé compte
        let c = store::make_copy(&root, &items, Reason::Auto, "2026-12-03T10:00:00Z", "Portable").unwrap();
        export(sync.path(), &remake, &root.join(&c.id), &c, 3, "Portable", None).unwrap();
        let (copies, _) = list_game(sync.path(), &remake);
        let seen: Vec<(&str, &str)> = copies.iter().map(|r| (r.meta.copy.device.as_str(), r.meta.key.as_str())).collect();
        assert_eq!(seen, vec![("Portable", "pc-jeu-2023"), ("Deck", "pc-jeu")]);
    }

    #[test]
    fn horloge_en_avance() {
        let now = 1_796_400_000; // 2026-12-05T…Z
        let at = |d: i64| crate::library::time::iso_from_unix(now + d);
        assert!(!clock_ahead(&at(-3600), now));
        assert!(!clock_ahead(&at(5 * 60), now), "quelques minutes d'écart : tolérées");
        assert!(clock_ahead(&at(2 * 3600), now));
        // plus récente d'après sa date, mais datée du futur : le joueur choisit
        assert_eq!(judge(Kind::Newer, &at(86_400), now), (Kind::Conflict, true));
        assert_eq!(judge(Kind::Newer, &at(-60), now), (Kind::Newer, false));
        assert_eq!(judge(Kind::Conflict, &at(-60), now), (Kind::Conflict, false));
    }

    #[test]
    fn image_de_l_emulateur() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("Mario.srm"), b"s").unwrap();
        std::fs::write(d.path().join("Mario.state.png"), b"p").unwrap();
        std::fs::write(d.path().join("Zelda.png"), b"p").unwrap();
        let srm = [crate::saves::item(&d.path().join("Mario.srm"), "RetroArch", Shape::Game)];
        assert_eq!(emulator_image(&srm), Some(d.path().join("Mario.state.png")));
        let psp = d.path().join("ULES00151");
        std::fs::create_dir_all(&psp).unwrap();
        std::fs::write(psp.join("ICON0.PNG"), b"i").unwrap();
        std::fs::write(psp.join("PIC1.PNG"), b"p").unwrap();
        std::fs::write(psp.join("DATA.BIN"), b"d").unwrap();
        let folder = [crate::saves::item(&psp, "PPSSPP", Shape::Game)];
        assert_eq!(emulator_image(&folder), Some(psp.join("PIC1.PNG")));
        // carte mémoire partagée : l'image d'un autre jeu ne compte pas
        let card = [crate::saves::item(&d.path().join("Mario.srm"), "PCSX2", Shape::Card)];
        assert!(emulator_image(&card).is_none());
    }
}
