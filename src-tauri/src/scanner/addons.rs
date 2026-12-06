//! Mises à jour et contenus additionnels (DLC) Wii U et Switch, reconnus dans les fichiers du
//! joueur et rattachés à leur jeu au lieu de devenir des jeux à part.
//!
//! Identifiants de titre lus en clair, jamais de clé :
//! - Wii U : `meta/meta.xml` d'un dossier décrypté (`<title_id>`, `<title_version>`) ou
//!   `title.tmd` du format chiffré (identifiant à 0x18C, version à 0x1DC, gros-boutiste).
//!   `00050000xxxxxxxx` jeu, `0005000Exxxxxxxx` mise à jour, `0005000Cxxxxxxxx` DLC : même moitié basse ;
//! - Switch : nom du ticket `<titre><clé>.tik` d'un NSP/NSZ (voir `headers::nsp`), sinon
//!   `[0100…]` dans le nom du fichier. Mise à jour = jeu | 0x800 ; DLC = jeu + 0x1000 + n.
//!
//! Lecture seule. iBox ne télécharge jamais de mise à jour ni de DLC.

use super::walk::{Entry, FoundFile};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Update,
    Dlc,
}

impl Kind {
    /// Rôle dans `game_files`.
    pub fn role(self) -> &'static str {
        match self {
            Kind::Update => "update",
            Kind::Dlc => "dlc",
        }
    }
}

/// Forme du contenu, qui décide de son installation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    /// Dossier Wii U décrypté (`code`, `content`, `meta`) : Cemu le lit une fois copié dans `mlc01`.
    WiiuFolder,
    /// Format Wii U chiffré (`title.tmd`, `.app`, `.tik`) : installé par Cemu lui-même.
    WiiuEncrypted,
    /// Paquet Switch (`.nsp`, `.nsz`).
    SwitchPackage,
}

impl Format {
    pub fn as_str(self) -> &'static str {
        match self {
            Format::WiiuFolder => "wiiu_folder",
            Format::WiiuEncrypted => "wiiu_encrypted",
            Format::SwitchPackage => "switch_package",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Info {
    pub kind: Kind,
    pub format: Format,
    pub title_id: u64,
    pub base_id: u64,
    /// Version entière (Wii U : `title_version` ; Switch : `[v…]` du nom de fichier).
    pub version: Option<u32>,
}

/// Contenu trouvé pendant le scan.
#[derive(Debug, Clone, PartialEq)]
pub struct Addon {
    /// Fichier enregistré dans `game_files` : `meta/meta.xml`, `title.tmd` ou le paquet.
    pub file: FoundFile,
    pub info: Info,
    /// Fichiers qu'il remplace dans la liste des jeux (le `.rpx` d'une mise à jour, le paquet
    /// lui-même) : un jeu déjà enregistré par erreur sous ce chemin est retiré.
    pub absorbed: Vec<PathBuf>,
}

const WIIU_GAME: u32 = 0x0005_0000;
const WIIU_UPDATE: u32 = 0x0005_000E;
const WIIU_DLC: u32 = 0x0005_000C;
/// meta.xml et title.tmd font quelques Ko.
const MAX_SMALL: u64 = 256 * 1024;

fn named(p: &Path, name: &str) -> bool {
    p.file_name().is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case(name))
}

/// Fichiers repères d'un titre Wii U, gardés par le parcours : `meta/meta.xml`, `title.tmd`.
pub fn is_wiiu_marker(path: &Path) -> bool {
    (named(path, "meta.xml") && path.parent().is_some_and(|d| named(d, "meta"))) || named(path, "title.tmd")
}

/// Jeu de base d'un identifiant Wii U de mise à jour ou de DLC.
pub fn wiiu_kind(id: u64) -> Option<Kind> {
    match (id >> 32) as u32 {
        WIIU_UPDATE => Some(Kind::Update),
        WIIU_DLC => Some(Kind::Dlc),
        _ => None,
    }
}

pub fn wiiu_base(id: u64) -> u64 {
    (WIIU_GAME as u64) << 32 | (id & 0xffff_ffff)
}

/// Switch : (sorte, jeu de base) d'un identifiant de mise à jour ou de DLC ; None pour un jeu.
pub fn switch_kind(id: u64) -> Option<(Kind, u64)> {
    super::headers::switch_platform(id)?;
    let low = id & 0xFFF;
    match (id & 0x1000 != 0, low) {
        (false, 0x800) => Some((Kind::Update, id & !0xFFF)),
        (true, n) if n != 0 => Some((Kind::Dlc, (id & !0xFFF).checked_sub(0x1000)?)),
        _ => None,
    }
}

fn hex16(s: &str) -> Option<u64> {
    let s = s.trim();
    (s.len() == 16 && s.bytes().all(|b| b.is_ascii_hexdigit())).then(|| u64::from_str_radix(s, 16).ok()).flatten()
}

fn xml_value<'a>(xml: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}");
    let start = xml.find(&open)?;
    let rest = &xml[start + open.len()..];
    // « <title_id type=… > » mais pas « <title_idx> »
    if !rest.starts_with([' ', '>', '\t', '\r', '\n']) {
        return None;
    }
    let body = &rest[rest.find('>')? + 1..];
    Some(body[..body.find(&format!("</{tag}>"))?].trim())
}

/// (identifiant, version) d'un `meta.xml` Wii U.
pub fn meta_xml(xml: &str) -> Option<(u64, Option<u32>)> {
    let id = hex16(xml_value(xml, "title_id")?)?;
    ((id >> 48) == 0x0005).then_some((id, xml_value(xml, "title_version").and_then(|v| v.parse().ok())))
}

/// (identifiant, version) d'un `title.tmd` Wii U (partie non chiffrée).
pub fn tmd(b: &[u8]) -> Option<(u64, u32)> {
    let id = u64::from_be_bytes(b.get(0x18C..0x194)?.try_into().ok()?);
    let version = u16::from_be_bytes(b.get(0x1DC..0x1DE)?.try_into().ok()?);
    ((id >> 48) == 0x0005).then_some((id, version as u32))
}

fn read_small(path: &Path) -> Option<Vec<u8>> {
    (std::fs::metadata(path).ok()?.len() <= MAX_SMALL).then(|| std::fs::read(path).ok()).flatten()
}

fn read_meta_xml(path: &Path) -> Option<(u64, Option<u32>)> {
    meta_xml(&String::from_utf8_lossy(&read_small(path)?))
}

/// `[0100ABCD12345800]` et `[v65536]` dans un nom de fichier.
pub fn switch_ids_in_name(name: &str) -> (Option<u64>, Option<u32>) {
    let mut id = None;
    let mut version = None;
    for chunk in name.split('[').skip(1) {
        let Some(inner) = chunk.split(']').next() else { continue };
        if id.is_none() {
            id = hex16(inner).filter(|i| super::headers::switch_platform(*i).is_some());
        }
        if version.is_none() {
            version = inner.strip_prefix(['v', 'V']).and_then(|v| v.parse().ok());
        }
    }
    (id, version)
}

/// Identifiant de titre d'un fichier Switch : en-tête (ticket du NSP, NUP, main.npdm), sinon nom.
fn switch_title(path: &Path) -> Option<u64> {
    super::read_header(path)
        .and_then(|h| h.serial)
        .and_then(|s| hex16(&s))
        .or_else(|| switch_ids_in_name(&path.file_name()?.to_string_lossy()).0)
}

fn is_package(path: &Path) -> bool {
    matches!(super::formats::extension_of(path).as_deref(), Some(".nsp" | ".nsz"))
}

/// Ce qu'est un fichier enregistré comme mise à jour ou DLC (relu pour la fiche du jeu).
pub fn info(path: &Path) -> Option<Info> {
    if named(path, "meta.xml") {
        let (id, version) = read_meta_xml(path)?;
        return Some(Info { kind: wiiu_kind(id)?, format: Format::WiiuFolder, title_id: id, base_id: wiiu_base(id), version });
    }
    if named(path, "title.tmd") {
        let (id, version) = tmd(&read_small(path)?)?;
        return Some(Info { kind: wiiu_kind(id)?, format: Format::WiiuEncrypted, title_id: id, base_id: wiiu_base(id), version: Some(version) });
    }
    if is_package(path) {
        let id = switch_title(path)?;
        let (kind, base) = switch_kind(id)?;
        let version = switch_ids_in_name(&path.file_name()?.to_string_lossy()).1;
        return Some(Info { kind, format: Format::SwitchPackage, title_id: id, base_id: base, version });
    }
    None
}

/// Dossier d'un titre Wii U (celui qui contient `meta/`, `code/`, `content/`) d'après son repère.
pub fn wiiu_title_dir(marker: &Path) -> Option<&Path> {
    if named(marker, "meta.xml") {
        marker.parent()?.parent()
    } else {
        marker.parent()
    }
}

fn found(path: &Path) -> Option<FoundFile> {
    let meta = std::fs::metadata(path).ok()?;
    Some(FoundFile {
        path: path.to_path_buf(),
        size: meta.len(),
        modified: meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64),
    })
}

/// `meta/meta.xml` d'un jeu Wii U en dossier, à partir de son `code/<jeu>.rpx`.
fn rpx_meta(rpx: &Path) -> PathBuf {
    rpx.parent().and_then(Path::parent).unwrap_or(Path::new("")).join("meta").join("meta.xml")
}

/// Sépare les mises à jour et DLC des jeux. Les repères Wii U qui ne désignent ni l'un ni l'autre
/// (jeu de base, format inconnu) sont écartés : le jeu reste repéré par son `.rpx`.
pub fn split(entries: Vec<Entry>) -> (Vec<Entry>, Vec<Addon>) {
    let mut games = Vec::new();
    let mut addons: Vec<Addon> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let key = |p: &Path| p.to_string_lossy().replace('\\', "/").to_lowercase();
    for entry in entries {
        let path = entry.main.path.clone();
        let ext = super::formats::extension_of(&path);
        let (marker, absorbed) = if is_wiiu_marker(&path) {
            (Some(entry.main.clone()), Vec::new())
        } else if ext.as_deref() == Some(".rpx") {
            let meta = rpx_meta(&path);
            match read_meta_xml(&meta).and_then(|(id, _)| wiiu_kind(id)) {
                Some(_) => (found(&meta), vec![path.clone()]),
                None => (None, Vec::new()),
            }
        } else if is_package(&path) {
            (Some(entry.main.clone()), vec![path.clone()])
        } else {
            (None, Vec::new())
        };
        let addon = marker.and_then(|file| info(&file.path).map(|info| Addon { file, info, absorbed }));
        match addon {
            Some(mut a) => {
                if seen.insert(key(&a.file.path)) {
                    addons.push(a);
                } else if let Some(prev) = addons.iter_mut().find(|p| key(&p.file.path) == key(&a.file.path)) {
                    prev.absorbed.append(&mut a.absorbed);
                }
            }
            // repère Wii U d'un jeu de base ou illisible : pas un jeu à lui seul
            None if is_wiiu_marker(&path) => {}
            None => games.push(entry),
        }
    }
    (games, addons)
}

/// Identifiant de titre d'un jeu, pour lui rattacher ses contenus (None : console non concernée ou
/// identifiant illisible, comme un `.xci` sans `[0100…]` dans son nom).
pub fn base_id(entry: &Entry) -> Option<u64> {
    let path = &entry.main.path;
    let ext = super::formats::extension_of(path);
    match ext.as_deref() {
        Some(".rpx") => read_meta_xml(&rpx_meta(path)).map(|(id, _)| id).filter(|id| (id >> 32) as u32 == WIIU_GAME),
        Some(".wua") => crate::wiiu_meta::wua_titles(path).iter().find_map(|t| hex16(t.get(..16)?).filter(|id| (id >> 32) as u32 == WIIU_GAME)),
        Some(".nsp" | ".nsz" | ".xci" | ".xcz" | ".nup") => switch_title(path).filter(|id| switch_kind(*id).is_none()),
        _ if super::is_extracted_main(path) => switch_title(path),
        _ => None,
    }
}

/// Titres réunis dans un `.wua` autres que le jeu : (sorte, version) de chacun.
pub fn wua_included(path: &Path) -> Vec<(Kind, Option<u32>)> {
    crate::wiiu_meta::wua_titles(path)
        .iter()
        .filter_map(|t| {
            let kind = wiiu_kind(hex16(t.get(..16)?)?)?;
            let version = t.rsplit_once("_v").and_then(|(_, v)| v.parse().ok());
            Some((kind, version))
        })
        .collect()
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn meta(id: &str, version: u32) -> String {
        format!(
            "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<menu type=\"complex\" access=\"777\">\n  <title_version type=\"unsignedInt\" length=\"4\">{version}</title_version>\n  <title_id type=\"hexBinary\" length=\"8\">{id}</title_id>\n</menu>\n"
        )
    }

    pub fn tmd_bytes(id: u64, version: u16) -> Vec<u8> {
        let mut b = vec![0u8; 0x204];
        b[0x18C..0x194].copy_from_slice(&id.to_be_bytes());
        b[0x1DC..0x1DE].copy_from_slice(&version.to_be_bytes());
        b
    }

    /// PFS0 minimal dont la table des noms contient le ticket du titre.
    pub fn nsp_bytes(title: &str) -> Vec<u8> {
        let names = format!("0123456789abcdef0123456789abcdef.nca\0{title}0000000000000000.tik\0");
        let mut b = b"PFS0".to_vec();
        b.extend(2u32.to_le_bytes());
        b.extend((names.len() as u32).to_le_bytes());
        b.extend(0u32.to_le_bytes());
        b.extend(vec![0u8; 2 * 0x18]);
        b.extend(names.as_bytes());
        b.extend(vec![0u8; 0x400]);
        b
    }

    fn touch(root: &Path, rel: &str, content: &[u8]) -> PathBuf {
        let p = root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, content).unwrap();
        p
    }

    fn entry(p: &Path) -> Entry {
        Entry { main: found(p).unwrap(), parts: Vec::new() }
    }

    #[test]
    fn identifiants_wii_u() {
        assert_eq!(wiiu_kind(0x0005_000E_101C_9400), Some(Kind::Update));
        assert_eq!(wiiu_kind(0x0005_000C_101C_9400), Some(Kind::Dlc));
        assert_eq!(wiiu_kind(0x0005_0000_101C_9400), None);
        assert_eq!(wiiu_base(0x0005_000C_101C_9400), 0x0005_0000_101C_9400);
        let (id, v) = meta_xml(&meta("0005000E101C9400", 208)).unwrap();
        assert_eq!((id, v), (0x0005_000E_101C_9400, Some(208)));
        assert!(meta_xml("<title_idx>0005000E101C9400</title_idx>").is_none());
        assert!(meta_xml(&meta("0100000000010000", 0)).is_none(), "pas un titre Wii U");
        assert_eq!(tmd(&tmd_bytes(0x0005_000C_101C_9400, 80)), Some((0x0005_000C_101C_9400, 80)));
        assert!(tmd(&[0u8; 0x100]).is_none());
    }

    #[test]
    fn identifiants_switch() {
        // Zelda: Breath of the Wild
        assert_eq!(switch_kind(0x0100_7EF0_0011_E000), None);
        assert_eq!(switch_kind(0x0100_7EF0_0011_E800), Some((Kind::Update, 0x0100_7EF0_0011_E000)));
        assert_eq!(switch_kind(0x0100_7EF0_0011_F001), Some((Kind::Dlc, 0x0100_7EF0_0011_E000)));
        assert_eq!(switch_kind(0x0100_7EF0_0011_F002), Some((Kind::Dlc, 0x0100_7EF0_0011_E000)));
        assert_eq!(switch_kind(0x0005_000E_101C_9400), None, "pas un titre Switch");
        let (id, v) = switch_ids_in_name("Zelda BotW [0100F2C0115B6800][v786432].nsp");
        assert_eq!((id, v), (Some(0x0100_F2C0_115B_6800), Some(786432)));
        assert_eq!(switch_ids_in_name("Jeu [v2].nsp"), (None, Some(2)));
        assert_eq!(switch_ids_in_name("Jeu [ABCDEF].nsp"), (None, None));
    }

    #[test]
    fn rattachement_des_contenus_wii_u_et_switch() {
        let tmp = tempfile::tempdir().unwrap();
        let r = tmp.path();
        // Wii U : jeu, mise à jour décryptée, DLC décrypté, DLC chiffré
        let game = touch(r, "Wii U/BotW/code/U-King.rpx", b"x");
        touch(r, "Wii U/BotW/meta/meta.xml", meta("00050000101C9400", 0).as_bytes());
        let update = touch(r, "Wii U/BotW Update/code/U-King.rpx", b"x");
        let update_meta = touch(r, "Wii U/BotW Update/meta/meta.xml", meta("0005000E101C9400", 208).as_bytes());
        let dlc_meta = touch(r, "Wii U/BotW DLC/meta/meta.xml", meta("0005000C101C9400", 80).as_bytes());
        let enc = touch(r, "Wii U/BotW DLC nus/title.tmd", &tmd_bytes(0x0005_000C_101C_9400, 48));
        let base_meta = r.join("Wii U/BotW/meta/meta.xml");
        // Switch : jeu, mise à jour par le ticket, DLC par le nom seulement
        let nsp = touch(r, "Switch/BotW.nsp", &nsp_bytes("01007EF00011E000"));
        let up = touch(r, "Switch/BotW Update [v65536].nsp", &nsp_bytes("01007EF00011E800"));
        let dlc = touch(r, "Switch/BotW DLC [01007EF00011F001].nsp", b"PFS0\0\0\0\0\0\0\0\0\0\0\0\0");

        let entries: Vec<Entry> = [&game, &base_meta, &update, &update_meta, &dlc_meta, &enc, &nsp, &up, &dlc].iter().map(|p| entry(p)).collect();
        let (games, addons) = split(entries);
        let names: Vec<_> = games.iter().map(|g| g.main.path.clone()).collect();
        assert_eq!(names, vec![game.clone(), nsp.clone()], "seuls les jeux de base restent des jeux");
        assert_eq!(addons.len(), 5);
        let upd = addons.iter().find(|a| a.file.path == update_meta).unwrap();
        assert_eq!(upd.info.kind, Kind::Update);
        assert_eq!(upd.info.version, Some(208));
        assert_eq!(upd.absorbed, vec![update.clone()], "le .rpx de la mise à jour n'est plus un jeu");
        assert_eq!(addons.iter().find(|a| a.file.path == enc).unwrap().info.format, Format::WiiuEncrypted);
        let sw_up = addons.iter().find(|a| a.file.path == up).unwrap();
        assert_eq!((sw_up.info.kind, sw_up.info.version), (Kind::Update, Some(65536)));
        assert_eq!(addons.iter().find(|a| a.file.path == dlc).unwrap().info.kind, Kind::Dlc);

        assert_eq!(base_id(&games[0]), Some(0x0005_0000_101C_9400));
        assert_eq!(base_id(&games[1]), Some(0x0100_7EF0_0011_E000));
        assert!(addons.iter().filter(|a| a.info.format != Format::SwitchPackage).all(|a| a.info.base_id == 0x0005_0000_101C_9400));
        assert!(addons.iter().filter(|a| a.info.format == Format::SwitchPackage).all(|a| a.info.base_id == 0x0100_7EF0_0011_E000));
        assert_eq!(wiiu_title_dir(&dlc_meta), Some(r.join("Wii U/BotW DLC").as_path()));
        assert_eq!(wiiu_title_dir(&enc), Some(r.join("Wii U/BotW DLC nus").as_path()));
    }

    #[test]
    fn fichiers_abimes_jamais_de_panique() {
        let tmp = tempfile::tempdir().unwrap();
        let bad = touch(tmp.path(), "x/meta/meta.xml", b"<title_id>zz");
        let tmd = touch(tmp.path(), "y/title.tmd", b"court");
        let nsp = touch(tmp.path(), "z.nsp", b"PFS0");
        let (games, addons) = split(vec![entry(&bad), entry(&tmd), entry(&nsp)]);
        assert!(addons.is_empty());
        assert_eq!(games.len(), 1, "un paquet illisible reste examiné comme un jeu");
    }
}
