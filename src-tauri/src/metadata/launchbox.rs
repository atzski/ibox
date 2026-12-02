//! LaunchBox Games Database (gamesdb.launchbox-app.com) : base publique,
//! téléchargeable en un seul fichier (`Metadata.zip`), qui recense pour chaque
//! jeu les images de sa boîte : face, dos, tranche et scan complet.
//!
//! Utilisée pour les vraies boîtes de toutes les consoles d'iBox (face, dos, tranche,
//! galette). Le fichier (≈ 110 Mo compressé, ≈ 500 Mo de XML) est lu en flux : seuls
//! les jeux des consoles prises en charge et leurs images de boîte sont gardés.
//! Rafraîchi au plus tous les 30 jours ; correspondance par titre exact.
//!
//! Chaque image garde son origine (`variant`) : vrai scan, boîte reconstituée
//! (« Box - Front - Reconstructed ») ou création de fan (« Fanart - Box - Front »).
//! Un vrai scan passe toujours devant ; volumes par console dans docs/PROVIDERS.md.

use super::http::Http;
use super::text::unescape;
use super::{MetaError, Result};
use crate::library::now_iso;
use crate::scanner::Region;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashSet;
use std::io::{Read, Seek};

const MAX_AGE_DAYS: i64 = 30;
/// Quand la liste des consoles ou des types d'image change, une migration efface cette ligne de
/// `ref_sources` (voir 025_launchbox_names.sql) : la base est relue tout de suite au lieu
/// d'attendre 30 jours.
const SOURCE_ID: &str = "launchbox";
pub const METADATA_URL: &str = "https://gamesdb.launchbox-app.com/Metadata.zip";
pub const IMAGE_HOST: &str = "images.launchbox-app.com";
/// Taille maximale acceptée pour l'archive téléchargée.
const MAX_ZIP: u64 = 400 * 1024 * 1024;

/// Consoles d'iBox → nom de la plateforme dans LaunchBox.
const PLATFORMS: [(&str, &str); 32] = [
    ("gamecube", "Nintendo GameCube"),
    ("wii", "Nintendo Wii"),
    ("wiiu", "Nintendo Wii U"),
    ("switch", "Nintendo Switch"),
    ("switch2", "Nintendo Switch 2"),
    ("ds", "Nintendo DS"),
    ("3ds", "Nintendo 3DS"),
    ("n64", "Nintendo 64"),
    ("snes", "Super Nintendo Entertainment System"),
    ("gb", "Nintendo Game Boy"),
    ("gbc", "Nintendo Game Boy Color"),
    ("gba", "Nintendo Game Boy Advance"),
    ("ps1", "Sony Playstation"),
    ("ps2", "Sony Playstation 2"),
    ("psp", "Sony PSP"),
    // vraies boîtes (dos, tranche, disque) des consoles récentes, que GameTDB n'a pas
    ("ps3", "Sony Playstation 3"),
    ("ps4", "Sony Playstation 4"),
    ("ps5", "Sony Playstation 5"),
    ("xbox", "Microsoft Xbox"),
    ("xbox360", "Microsoft Xbox 360"),
    ("xboxseries", "Microsoft Xbox Series X/S"),
    // Xbox One : console à part (pas une console d'iBox), cherchée seulement quand un jeu
    // Xbox Series n'a pas de boîte à lui (voir `box_images`) ; la boîte One d'un jeu sorti
    // sur les deux est souvent la seule photographiée
    ("xboxone", "Microsoft Xbox One"),
    // applications Android de la bibliothèque (src/android_apps)
    ("android", "Android"),
    // consoles d'iBox Platforms : boîtes en carton et boîtiers cristal
    ("nes", "Nintendo Entertainment System"),
    ("mastersystem", "Sega Master System"),
    ("megadrive", "Sega Genesis"),
    ("gamegear", "Sega Game Gear"),
    ("saturn", "Sega Saturn"),
    ("dreamcast", "Sega Dreamcast"),
    ("atari2600", "Atari 2600"),
    ("jaguar", "Atari Jaguar"),
    // jeux PC : vraies boîtes (grande boîte, boîtier DVD), dans « Images du jeu » seulement (`auto`)
    ("pc", "Windows"),
];

pub fn supports(platform: &str) -> bool {
    PLATFORMS.iter().any(|(p, _)| *p == platform)
}

/// Consoles dont la recherche automatique pose les images de boîte LaunchBox. Pas le PC :
/// ses jaquettes viennent de Steam, et une collection Steam entière téléchargerait des
/// milliers de scans ; les boîtes PC restent proposées dans « Images du jeu ».
pub fn auto(platform: &str) -> bool {
    supports(platform) && platform != "pc"
}

/// État de la base en cache : jamais lue (ou vidée par une mise à jour d'iBox), à
/// rafraîchir (plus de 30 jours), ou à jour.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IndexState {
    Absent,
    Stale,
    Fresh,
}

pub fn index_state(conn: &Connection) -> Result<IndexState> {
    let age: Option<f64> =
        conn.query_row("SELECT julianday('now') - julianday(fetched_at) FROM ref_sources WHERE id = ?1", [SOURCE_ID], |r| r.get(0)).optional()?;
    Ok(match age {
        None => IndexState::Absent,
        Some(days) if days >= MAX_AGE_DAYS as f64 => IndexState::Stale,
        Some(_) => IndexState::Fresh,
    })
}

/// Origine d'une image LaunchBox : vrai scan (chaîne vide), boîte reconstituée ou création de fan.
pub const REAL: &str = "";
pub const RECONSTRUCTED: &str = "reconstructed";
pub const FANART: &str = "fanart";

/// Rang d'une origine (plus petit = meilleur).
fn variant_rank(variant: &str) -> u8 {
    match variant {
        REAL => 0,
        RECONSTRUCTED => 1,
        _ => 2,
    }
}

fn platform_of(lb: &str) -> Option<&'static str> {
    PLATFORMS.iter().find(|(_, n)| *n == lb).map(|(p, _)| *p)
}

/// Type d'image LaunchBox → face de la boîte et origine. Les cartouches (« Cart - Front »)
/// ne sont pas gardées : ce sont des photos de la cartouche entière, iBox dessine la sienne.
fn kind_of(t: &str) -> Option<(&'static str, &'static str)> {
    Some(match t {
        "Box - Front" => ("front", REAL),
        "Box - Back" => ("back", REAL),
        "Box - Spine" => ("spine", REAL),
        "Box - Full" => ("full", REAL),
        "Disc" => ("disc", REAL),
        "Box - Front - Reconstructed" => ("front", RECONSTRUCTED),
        "Box - Back - Reconstructed" => ("back", RECONSTRUCTED),
        "Fanart - Box - Front" => ("front", FANART),
        "Fanart - Box - Back" => ("back", FANART),
        "Fanart - Disc" => ("disc", FANART),
        _ => return None,
    })
}

/// Clé de comparaison d'un titre : minuscules sans accents, « & » → « and »,
/// articles retirés, chiffres romains → arabes, mention d'édition Switch 2 retirée.
pub fn title_key(s: &str) -> String {
    let mut flat = String::with_capacity(s.len());
    for c in s.chars() {
        let c = match c {
            'à' | 'á' | 'â' | 'ä' | 'ã' | 'å' | 'À' | 'Á' | 'Â' | 'Ä' => 'a',
            'ç' | 'Ç' => 'c',
            'è' | 'é' | 'ê' | 'ë' | 'È' | 'É' | 'Ê' | 'Ë' => 'e',
            'ì' | 'í' | 'î' | 'ï' | 'Î' | 'Ï' => 'i',
            'ñ' => 'n',
            'ò' | 'ó' | 'ô' | 'ö' | 'õ' | 'Ô' | 'Ö' => 'o',
            'ù' | 'ú' | 'û' | 'ü' | 'Û' | 'Ü' => 'u',
            '\'' | '’' => continue,
            '&' => {
                flat.push_str(" and ");
                continue;
            }
            c => c,
        };
        for l in c.to_lowercase() {
            flat.push(if l.is_ascii_alphanumeric() { l } else { ' ' });
        }
    }
    const ROMAN: [(&str, &str); 19] = [
        ("ii", "2"), ("iii", "3"), ("iv", "4"), ("v", "5"), ("vi", "6"), ("vii", "7"), ("viii", "8"), ("ix", "9"), ("xi", "11"),
        ("xii", "12"), ("xiii", "13"), ("xiv", "14"), ("xv", "15"), ("xvi", "16"), ("xvii", "17"), ("xviii", "18"), ("xix", "19"),
        ("xx", "20"), ("x", "x"),
    ];
    let words: Vec<&str> = flat
        .split_whitespace()
        .filter(|w| !matches!(*w, "the" | "a" | "an"))
        .map(|w| ROMAN.iter().find(|(r, _)| *r == w).map(|(_, n)| *n).unwrap_or(w))
        .collect();
    let mut key = words.join(" ");
    for tail in [" nintendo switch 2 edition", " switch 2 edition"] {
        if let Some(k) = key.strip_suffix(tail) {
            key = k.to_string();
        }
    }
    key
}

fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if from >= hay.len() {
        return None;
    }
    hay[from..].windows(needle.len()).position(|w| w == needle).map(|p| p + from)
}

fn tag<'a>(block: &'a str, name: &str) -> Option<&'a str> {
    let open = format!("<{name}>");
    let close = format!("</{name}>");
    let s = block.find(&open)? + open.len();
    let e = block[s..].find(&close)? + s;
    let v = block[s..e].trim();
    (!v.is_empty()).then_some(v)
}

/// Contenu retenu du fichier LaunchBox.
#[derive(Default)]
pub struct Index {
    pub games: Vec<(i64, &'static str, String)>,
    /// (jeu, face, origine, région, fichier)
    pub images: Vec<(i64, &'static str, &'static str, Option<String>, String)>,
    /// (jeu, autre nom)
    pub names: Vec<(i64, String)>,
}

/// Lit le XML en flux (blocs `<Game>`, `<GameImage>` et `<GameAlternateName>`), sans le charger en entier.
pub fn parse(mut xml: impl Read, mut cancelled: impl FnMut() -> bool) -> Result<Index> {
    let mut idx = Index::default();
    let mut ids: HashSet<i64> = HashSet::new();
    let mut buf: Vec<u8> = Vec::new();
    let mut chunk = vec![0u8; 4 << 20];
    loop {
        if cancelled() {
            return Err(MetaError::Cancelled);
        }
        let n = xml.read(&mut chunk)?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        let mut pos = 0;
        loop {
            let Some(i) = find(&buf, b"<Game", pos) else {
                pos = buf.len().saturating_sub(16).max(pos);
                break;
            };
            if buf.len() - i < 20 {
                pos = i;
                break;
            }
            let close: &[u8] = if buf[i..].starts_with(b"<Game>") {
                b"</Game>"
            } else if buf[i..].starts_with(b"<GameImage>") {
                b"</GameImage>"
            } else if buf[i..].starts_with(b"<GameAlternateName>") {
                b"</GameAlternateName>"
            } else {
                pos = i + 5;
                continue;
            };
            let Some(end) = find(&buf, close, i) else {
                pos = i;
                break;
            };
            pos = end + close.len();
            let block = String::from_utf8_lossy(&buf[i..end]);
            let id = tag(&block, "DatabaseID").and_then(|v| v.parse::<i64>().ok());
            let Some(id) = id else { continue };
            if close == b"</Game>" {
                let Some(platform) = tag(&block, "Platform").and_then(|p| platform_of(&unescape(p))) else { continue };
                let Some(name) = tag(&block, "Name").map(unescape) else { continue };
                ids.insert(id);
                idx.games.push((id, platform, name));
            } else if close == b"</GameAlternateName>" {
                // le jeu peut être écrit après ses autres noms : triés à la fin
                if let Some(name) = tag(&block, "AlternateName").map(unescape) {
                    idx.names.push((id, name));
                }
            } else if ids.contains(&id) {
                let Some((kind, variant)) = tag(&block, "Type").and_then(|t| kind_of(&unescape(t))) else { continue };
                let Some(file) = tag(&block, "FileName").map(unescape) else { continue };
                // nom de fichier seul (sous-dossiers permis), jamais une adresse ni un chemin remontant
                if file.contains("..") || file.contains(':') || file.starts_with('/') || file.contains('\\') {
                    continue;
                }
                idx.images.push((id, kind, variant, tag(&block, "Region").map(unescape), file));
            }
        }
        buf.drain(..pos);
    }
    idx.names.retain(|(id, _)| ids.contains(id));
    Ok(idx)
}

/// Télécharge (si besoin) et indexe la base. Renvoie le nombre de jeux retenus.
pub fn ensure(http: &Http, conn: &Connection, force: bool, cancelled: impl FnMut() -> bool) -> Result<usize> {
    let fresh: Option<i64> = conn
        .query_row(
            "SELECT items FROM ref_sources WHERE id = ?1 AND julianday('now') - julianday(fetched_at) < ?2",
            params![SOURCE_ID, MAX_AGE_DAYS],
            |r| r.get(0),
        )
        .optional()?;
    if let (Some(n), false) = (fresh, force) {
        return Ok(n as usize);
    }

    // l'archive passe par un fichier temporaire (supprimé à la fin), jamais en mémoire entière
    let mut file = tempfile::tempfile()?;
    http.download_to(METADATA_URL, &mut file, MAX_ZIP, "LaunchBox Games Database")?;
    file.rewind()?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| MetaError::Invalid(format!("archive LaunchBox illisible ({e})")))?;
    let entry = (0..archive.len())
        .find(|&i| archive.by_index(i).ok().is_some_and(|f| matches!(f.name(), Ok(n) if n.eq_ignore_ascii_case("Metadata.xml"))))
        .ok_or_else(|| MetaError::Invalid("archive LaunchBox sans Metadata.xml".into()))?;
    let xml = archive.by_index(entry).map_err(|e| MetaError::Invalid(format!("archive LaunchBox ({e})")))?;
    if xml.size() > 4 * 1024 * 1024 * 1024 {
        return Err(MetaError::Invalid("base LaunchBox anormalement volumineuse".into()));
    }
    let idx = parse(xml, cancelled)?;

    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM ref_launchbox", [])?;
    tx.execute("DELETE FROM ref_launchbox_images", [])?;
    tx.execute("DELETE FROM ref_launchbox_names", [])?;
    {
        let mut g = tx.prepare("INSERT OR REPLACE INTO ref_launchbox (db_id, platform_id, name, title_key) VALUES (?1, ?2, ?3, ?4)")?;
        for (id, platform, name) in &idx.games {
            g.execute(params![id, platform, name, title_key(name)])?;
        }
        let mut im = tx.prepare("INSERT INTO ref_launchbox_images (db_id, kind, region, file, variant) VALUES (?1, ?2, ?3, ?4, ?5)")?;
        for (id, kind, variant, region, file) in &idx.images {
            im.execute(params![id, kind, region, file, variant])?;
        }
        let mut na = tx.prepare("INSERT OR IGNORE INTO ref_launchbox_names (db_id, title_key) VALUES (?1, ?2)")?;
        for (id, name) in &idx.names {
            let key = title_key(name);
            if key.len() >= 2 {
                na.execute(params![id, key])?;
            }
        }
    }
    tx.execute(
        "INSERT INTO ref_sources (id, fetched_at, items) VALUES (?1, ?2, ?3)
         ON CONFLICT (id) DO UPDATE SET fetched_at = excluded.fetched_at, items = excluded.items",
        params![SOURCE_ID, now_iso(), idx.games.len() as i64],
    )?;
    tx.commit()?;
    Ok(idx.games.len())
}

/// Rang d'une région d'image selon la préférence (plus petit = meilleur).
fn region_rank(region: Option<&str>, pref: Region) -> u8 {
    let r = region.unwrap_or("");
    match pref {
        Region::Pal => match r {
            "France" => 0,
            "Europe" => 1,
            "" | "World" => 2,
            "United Kingdom" | "Germany" | "Italy" | "Spain" | "Netherlands" | "Australia" => 3,
            "North America" | "United States" | "Canada" => 4,
            _ => 5,
        },
        Region::NtscU => match r {
            "North America" | "United States" => 0,
            "" | "World" => 1,
            "Canada" => 2,
            "Europe" | "United Kingdom" => 3,
            _ => 5,
        },
        Region::NtscJ => match r {
            "Japan" => 0,
            "" | "World" => 1,
            "Asia" => 2,
            _ => 5,
        },
    }
}

/// Nom principal LaunchBox d'un jeu connu sous un autre titre sur cette console (« Mario Tennis 64 »
/// au Japon → « Mario Tennis »). `None` si aucun jeu, ou plusieurs, portent cet autre nom.
pub fn main_name(conn: &Connection, platform: &str, title: &str) -> Result<Option<String>> {
    let key = title_key(title);
    let names: Vec<String> = conn
        .prepare("SELECT DISTINCT g.name FROM ref_launchbox_names n JOIN ref_launchbox g ON g.db_id = n.db_id WHERE n.title_key = ?1 AND g.platform_id = ?2 AND g.title_key <> ?1 LIMIT 2")?
        .query_map(params![key, platform], |r| r.get(0))?
        .collect::<std::result::Result<_, _>>()?;
    Ok(match <[String; 1]>::try_from(names) {
        Ok([one]) => Some(one),
        Err(_) => None,
    })
}

/// Titres à essayer, dans l'ordre : ceux de `formats::title_variants`, puis le nom principal LaunchBox.
pub fn titles(conn: &Connection, title: &str, game_platform: &str, format: &str) -> Result<Vec<String>> {
    let mut out = super::formats::title_variants(title, game_platform, format);
    for t in out.clone() {
        if let Some(name) = main_name(conn, format, &t)? {
            if !out.contains(&name) {
                out.push(name);
            }
        }
    }
    Ok(out)
}

/// Images de boîte du jeu (titre exact sur la même console) : face → adresse, le vrai scan
/// d'abord (puis la boîte reconstituée, puis la création de fan), dans la meilleure région.
/// `None` si aucun jeu ou plusieurs jeux différents correspondent.
pub fn box_images(conn: &Connection, platform: &str, title: &str, pref: Region) -> Result<Option<Vec<(String, String)>>> {
    let key = title_key(title);
    if key.len() < 2 {
        return Ok(None);
    }
    // Xbox Series sans boîte à elle : celle du même jeu sur Xbox One
    let mut id = None;
    for p in std::iter::once(platform).chain((platform == "xboxseries").then_some("xboxone")) {
        let ids: Vec<i64> = conn
            .prepare("SELECT db_id FROM ref_launchbox WHERE platform_id = ?1 AND title_key = ?2")?
            .query_map(params![p, key], |r| r.get(0))?
            .collect::<std::result::Result<_, _>>()?;
        match ids[..] {
            [one] => {
                id = Some(one);
                break;
            }
            [] => continue,
            // plusieurs fiches au même titre (remake, homonyme) : on ne devine pas
            _ => return Ok(None),
        }
    }
    let Some(id) = id else { return Ok(None) };
    let mut rows: Vec<(String, Option<String>, String, String)> = conn
        .prepare("SELECT kind, region, file, variant FROM ref_launchbox_images WHERE db_id = ?1")?
        .query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
        .collect::<std::result::Result<_, _>>()?;
    rows.sort_by_key(|(_, region, _, variant)| (variant_rank(variant), region_rank(region.as_deref(), pref)));
    let mut out: Vec<(String, String)> = Vec::new();
    for (kind, _, file, _) in rows {
        if !out.iter().any(|(k, _)| *k == kind) {
            out.push((kind, image_url(&file)));
        }
    }
    Ok(Some(out))
}

pub fn image_url(file: &str) -> String {
    let path: Vec<String> = file.split('/').map(|p| p.replace(' ', "%20").replace('#', "%23")).collect();
    format!("https://{IMAGE_HOST}/{}", path.join("/"))
}

#[cfg(test)]
mod tests {
    use super::*;

    const XML: &str = r#"<?xml version="1.0"?><LaunchBox>
<Game><Name>Mario Kart World</Name><DatabaseID>900</DatabaseID><Platform>Nintendo Switch 2</Platform></Game>
<Game><Name>Sonic CD</Name><DatabaseID>901</DatabaseID><Platform>Sega CD</Platform></Game>
<Game><Name>Forza Horizon 5</Name><DatabaseID>902</DatabaseID><Platform>Microsoft Xbox One</Platform></Game>
<Game><Name>Shenmue</Name><DatabaseID>904</DatabaseID><Platform>Sega Dreamcast</Platform></Game>
<Game><Name>Sonic the Hedgehog</Name><DatabaseID>905</DatabaseID><Platform>Sega Genesis</Platform></Game>
<GameAlternateName><AlternateName>Sonic Japan</AlternateName><DatabaseID>905</DatabaseID><Region>Japan</Region></GameAlternateName>
<GameAlternateName><AlternateName>CD Sonic</AlternateName><DatabaseID>901</DatabaseID></GameAlternateName>
<Game><Name>Half-Life</Name><DatabaseID>906</DatabaseID><Platform>Windows</Platform></Game>
<GameImage><DatabaseID>900</DatabaseID><FileName>abc-01.jpg</FileName><Type>Box - Back</Type><Region>North America</Region></GameImage>
<GameImage><DatabaseID>900</DatabaseID><FileName>abc-02.jpg</FileName><Type>Box - Back</Type><Region>Europe</Region></GameImage>
<GameImage><DatabaseID>900</DatabaseID><FileName>abc-03.jpg</FileName><Type>Screenshot - Gameplay</Type></GameImage>
<GameImage><DatabaseID>900</DatabaseID><FileName>../evil.jpg</FileName><Type>Box - Front</Type></GameImage>
<GameImage><DatabaseID>901</DatabaseID><FileName>soniccd.jpg</FileName><Type>Box - Back</Type></GameImage>
<GameImage><DatabaseID>902</DatabaseID><FileName>forza.jpg</FileName><Type>Box - Spine</Type></GameImage>
<GameImage><DatabaseID>904</DatabaseID><FileName>shenmue-fan.jpg</FileName><Type>Fanart - Box - Front</Type><Region>Europe</Region></GameImage>
<GameImage><DatabaseID>904</DatabaseID><FileName>shenmue-rec.jpg</FileName><Type>Box - Front - Reconstructed</Type><Region>Europe</Region></GameImage>
<GameImage><DatabaseID>904</DatabaseID><FileName>shenmue-us.jpg</FileName><Type>Box - Front</Type><Region>North America</Region></GameImage>
<GameImage><DatabaseID>904</DatabaseID><FileName>shenmue-gd.png</FileName><Type>Disc</Type><Region>Europe</Region></GameImage>
<GameImage><DatabaseID>904</DatabaseID><FileName>shenmue-cart.png</FileName><Type>Cart - Front</Type></GameImage>
<GameImage><DatabaseID>905</DatabaseID><FileName>sonic-rec.jpg</FileName><Type>Box - Back - Reconstructed</Type></GameImage>
<GameImage><DatabaseID>906</DatabaseID><FileName>hl-back.jpg</FileName><Type>Box - Back</Type></GameImage>
</LaunchBox>"#;

    /// Base de test remplie depuis `XML`.
    fn filled() -> Connection {
        let conn = crate::db::open_in_memory().unwrap();
        let idx = parse(XML.as_bytes(), || false).unwrap();
        for (id, p, n) in &idx.games {
            conn.execute("INSERT INTO ref_launchbox VALUES (?1, ?2, ?3, ?4)", params![id, p, n, title_key(n)]).unwrap();
        }
        for (id, k, v, r, f) in &idx.images {
            conn.execute("INSERT INTO ref_launchbox_images (db_id, kind, region, file, variant) VALUES (?1, ?2, ?3, ?4, ?5)", params![id, k, r, f, v]).unwrap();
        }
        for (id, n) in &idx.names {
            conn.execute("INSERT INTO ref_launchbox_names VALUES (?1, ?2)", params![id, title_key(n)]).unwrap();
        }
        conn
    }

    #[test]
    fn lecture_en_flux_et_filtrage() {
        // morceaux minuscules : les balises coupées entre deux lectures restent lues
        struct Slow<'a>(&'a [u8]);
        impl Read for Slow<'_> {
            fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
                let n = self.0.len().min(7).min(out.len());
                out[..n].copy_from_slice(&self.0[..n]);
                self.0 = &self.0[n..];
                Ok(n)
            }
        }
        let idx = parse(Slow(XML.as_bytes()), || false).unwrap();
        // console hors liste (Mega-CD) écartée ; Xbox One gardée à part ; Dreamcast, Mega Drive et PC lus
        let games: Vec<(i64, &str)> = idx.games.iter().map(|(id, p, _)| (*id, *p)).collect();
        assert_eq!(games, vec![(900, "switch2"), (902, "xboxone"), (904, "dreamcast"), (905, "megadrive"), (906, "pc")]);
        assert!(idx.images.iter().all(|(id, ..)| *id != 901), "aucune image d'une console hors liste");
        assert!(idx.images.iter().filter(|(id, ..)| *id == 900).all(|(_, k, v, ..)| *k == "back" && *v == REAL));
        assert!(idx.images.iter().any(|(id, k, ..)| *id == 902 && *k == "spine"));
        // origine de chaque image ; la photo de cartouche n'est pas gardée
        let of = |file: &str| idx.images.iter().find(|i| i.4 == file).map(|i| (i.1, i.2));
        assert_eq!(of("shenmue-us.jpg"), Some(("front", REAL)));
        assert_eq!(of("shenmue-rec.jpg"), Some(("front", RECONSTRUCTED)));
        assert_eq!(of("shenmue-fan.jpg"), Some(("front", FANART)));
        assert_eq!(of("sonic-rec.jpg"), Some(("back", RECONSTRUCTED)));
        assert_eq!(of("shenmue-cart.png"), None);
    }

    /// Un jeu connu sous un autre titre (boîte japonaise) retrouve les boîtes de son nom principal.
    #[test]
    fn autre_nom_retrouve_le_jeu() {
        let conn = filled();
        assert_eq!(main_name(&conn, "megadrive", "Sonic Japan").unwrap().as_deref(), Some("Sonic the Hedgehog"));
        assert_eq!(main_name(&conn, "dreamcast", "Sonic Japan").unwrap(), None, "autre console");
        assert_eq!(main_name(&conn, "megadrive", "Sonic the Hedgehog").unwrap(), None, "déjà le nom principal");
        assert_eq!(titles(&conn, "Sonic Japan", "megadrive", "megadrive").unwrap(), ["Sonic Japan", "Sonic the Hedgehog"]);
        // jeu d'une console hors liste : ses autres noms sont écartés
        assert!(parse(XML.as_bytes(), || false).unwrap().names.iter().all(|(id, _)| *id == 905));
        // deux jeux du même autre nom : on ne devine pas
        conn.execute_batch("INSERT INTO ref_launchbox VALUES (999, 'megadrive', 'Sonic 2', 'sonic 2'); INSERT INTO ref_launchbox_names VALUES (999, 'sonic japan');").unwrap();
        assert_eq!(main_name(&conn, "megadrive", "Sonic Japan").unwrap(), None);
    }

    /// Vraie base LaunchBox (≈ 110 Mo) : `cargo test --lib launchbox_live -- --ignored --nocapture`.
    #[test]
    #[ignore = "télécharge la base LaunchBox : manuel"]
    fn launchbox_live() {
        let conn = crate::db::open_in_memory().unwrap();
        let http = Http::new().unwrap();
        ensure(&http, &conn, true, || false).unwrap();
        let n: i64 = conn.query_row("SELECT count(*) FROM ref_launchbox_names", [], |r| r.get(0)).unwrap();
        println!("autres noms : {n}");
        for (p, t) in [("n64", "Mario Tennis 64"), ("n64", "Mario Golf 64"), ("n64", "Zelda no Densetsu: Toki no Ocarina"), ("n64", "Lylat Wars"), ("n64", "Hoshi no Kirby 64"), ("n64", "Super Mario 64"), ("n64", "Mario Story"), ("n64", "Biohazard 2"), ("snes", "Super Mario World: Super Mario Bros. 4"), ("snes", "Zelda no Densetsu: Kamigami no Triforce")] {
            println!("{p} {t} -> {:?}", titles(&conn, t, p, p).unwrap());
        }
        assert!(titles(&conn, "Mario Tennis 64", "n64", "n64").unwrap().contains(&"Mario Tennis".to_string()));
        for c in candidates(&conn, "n64", "Mario Tennis", crate::metadata::MediaKind::Front, false, Region::Pal).unwrap() {
            println!("boîte -> {} {}", c.label, c.url);
        }
    }

    /// Chaque type d'image retenu doit entrer dans la table (la contrainte de 010 refusait « disc »).
    #[test]
    fn tous_les_types_d_image_entrent_en_base() {
        let conn = crate::db::open_in_memory().unwrap();
        for t in [
            "Box - Front", "Box - Back", "Box - Spine", "Box - Full", "Disc", "Box - Front - Reconstructed", "Box - Back - Reconstructed",
            "Fanart - Box - Front", "Fanart - Box - Back", "Fanart - Disc",
        ] {
            let (kind, variant) = kind_of(t).unwrap();
            conn.execute("INSERT INTO ref_launchbox_images (db_id, kind, region, file, variant) VALUES (1, ?1, NULL, 'x.jpg', ?2)", [kind, variant])
                .unwrap_or_else(|e| panic!("{t} ({kind}, {variant}) : {e}"));
        }
    }

    /// Toutes les consoles d'iBox ont leurs boîtes LaunchBox (registre `shared/platform-formats.json`).
    #[test]
    fn toutes_les_consoles_d_ibox_sont_couvertes() {
        let formats: serde_json::Value = serde_json::from_str(include_str!("../../../shared/platform-formats.json")).unwrap();
        for id in formats["platforms"].as_object().unwrap().keys() {
            assert!(supports(id), "{id} absente de LaunchBox");
        }
        assert!(supports("pc") && !auto("pc"), "boîtes PC : proposées, jamais posées d'office");
        assert!(auto("nes") && auto("saturn") && auto("xbox"));
    }

    #[test]
    fn titres_et_regions() {
        assert_eq!(title_key("The Legend of Zelda: Tears of the Kingdom – Nintendo Switch 2 Edition"), "legend of zelda tears of kingdom");
        assert_eq!(title_key("Final Fantasy VII"), "final fantasy 7");
        assert_eq!(title_key("Pokémon Légendes"), "pokemon legendes");
        let conn = filled();
        let pal = box_images(&conn, "switch2", "Mario Kart World", Region::Pal).unwrap().unwrap();
        assert_eq!(pal, vec![("back".to_string(), "https://images.launchbox-app.com/abc-02.jpg".to_string())]);
        let us = box_images(&conn, "switch2", "mario kart world", Region::NtscU).unwrap().unwrap();
        assert!(us[0].1.ends_with("abc-01.jpg"));
        assert!(box_images(&conn, "switch", "Mario Kart World", Region::Pal).unwrap().is_none());
        // jeu Xbox Series sans boîte à lui : celle de la Xbox One ; jamais l'inverse
        let forza = box_images(&conn, "xboxseries", "Forza Horizon 5", Region::Pal).unwrap().unwrap();
        assert!(forza[0].1.ends_with("forza.jpg"));
        conn.execute("INSERT INTO ref_launchbox VALUES (903, 'xboxseries', 'Forza Horizon 5', 'forza horizon 5')", []).unwrap();
        conn.execute("INSERT INTO ref_launchbox_images (db_id, kind, region, file) VALUES (903, 'front', NULL, 'forza-xs.jpg')", []).unwrap();
        let forza = box_images(&conn, "xboxseries", "Forza Horizon 5", Region::Pal).unwrap().unwrap();
        assert_eq!(forza, vec![("front".to_string(), "https://images.launchbox-app.com/forza-xs.jpg".to_string())]);
        assert!(crate::metadata::steamgriddb::allowed_image_host(&pal[0].1));
        // même titre sur une autre console (ex. jeu PC ou Switch sans boîte connue) : proposé, console indiquée
        let other = candidates(&conn, "switch", "Mario Kart World", crate::metadata::MediaKind::Back, false, Region::Pal).unwrap();
        assert_eq!(other.len(), 2);
        assert!(other[0].label.contains("Nintendo Switch 2") && other[0].url.ends_with("abc-02.jpg"));
        // aucune tranche nulle part : rien d'inventé
        assert!(candidates(&conn, "switch2", "Mario Kart World", crate::metadata::MediaKind::Spine, false, Region::Pal).unwrap().is_empty());
        // boîte retrouvée par l'adresse d'une image déjà posée, même si le jeu a changé de nom
        let games = games_of_images(&conn, &["https://images.launchbox-app.com/abc-01.jpg".into(), "https://cdn2.steamgriddb.com/x.png".into()]).unwrap();
        assert_eq!(games, vec![(900, "Mario Kart World".to_string(), "switch2".to_string())]);
        let backs = game_candidates(&conn, &games[0], "switch2", crate::metadata::MediaKind::Back, 1.0, Region::Pal).unwrap();
        assert_eq!(backs.iter().map(|c| c.url.as_str()).collect::<Vec<_>>(), ["https://images.launchbox-app.com/abc-02.jpg", "https://images.launchbox-app.com/abc-01.jpg"]);
        assert_eq!(backs[0].console.as_deref(), Some("switch2"));
        assert_eq!(backs[0].variant, None);
    }

    /// Le vrai scan passe avant la boîte reconstituée, elle-même avant la création de fan,
    /// même quand sa région n'est pas la préférée.
    #[test]
    fn vrai_scan_puis_reconstituee_puis_creation_de_fan() {
        use crate::metadata::MediaKind as K;
        let conn = filled();
        let fronts = candidates(&conn, "dreamcast", "Shenmue", K::Front, false, Region::Pal).unwrap();
        let files: Vec<&str> = fronts.iter().map(|c| c.url.rsplit('/').next().unwrap()).collect();
        assert_eq!(files, ["shenmue-us.jpg", "shenmue-rec.jpg", "shenmue-fan.jpg"]);
        assert_eq!(fronts.iter().map(|c| c.variant).collect::<Vec<_>>(), [None, Some(RECONSTRUCTED), Some(FANART)]);
        // recherche automatique : la même priorité, une image par face
        let auto = box_images(&conn, "dreamcast", "Shenmue", Region::Pal).unwrap().unwrap();
        assert!(auto.contains(&("front".to_string(), "https://images.launchbox-app.com/shenmue-us.jpg".to_string())));
        assert!(auto.contains(&("disc".to_string(), "https://images.launchbox-app.com/shenmue-gd.png".to_string())));
        assert_eq!(auto.len(), 2);
        // seule une boîte reconstituée existe : elle sert
        let back = box_images(&conn, "megadrive", "Sonic The Hedgehog", Region::Pal).unwrap().unwrap();
        assert_eq!(back, vec![("back".to_string(), "https://images.launchbox-app.com/sonic-rec.jpg".to_string())]);
        // boîte PC : proposée dans la fenêtre
        let pc = candidates(&conn, "pc", "Half-Life", K::Back, false, Region::Pal).unwrap();
        assert_eq!(pc.len(), 1);
        assert_eq!(pc[0].console.as_deref(), Some("pc"));
    }
}

/// Face de boîte LaunchBox d'un type d'image (`None` : LaunchBox n'en a pas).
fn face_of(kind: super::MediaKind) -> Option<&'static str> {
    use super::MediaKind as K;
    Some(match kind {
        K::Front => "front",
        K::Back => "back",
        K::Spine => "spine",
        K::Full => "full",
        K::Disc => "disc",
        _ => return None,
    })
}

/// Fiches LaunchBox d'où viennent des images déjà posées (adresses `images.launchbox-app.com`) :
/// identifiant, nom et console. Sert à reproposer les autres faces de la même boîte, quel que
/// soit le titre actuel du jeu (renommé depuis, mention « PC »…).
pub fn games_of_images(conn: &Connection, urls: &[String]) -> Result<Vec<(i64, String, String)>> {
    let prefix = format!("https://{IMAGE_HOST}/");
    let mut out: Vec<(i64, String, String)> = Vec::new();
    for url in urls {
        let Some(path) = url.strip_prefix(&prefix) else { continue };
        let file = super::http::decode_percent(path);
        let hit: Option<(i64, String, String)> = conn
            .query_row(
                "SELECT g.db_id, g.name, g.platform_id FROM ref_launchbox_images i JOIN ref_launchbox g ON g.db_id = i.db_id WHERE i.file = ?1 LIMIT 1",
                [&file],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        if let Some(hit) = hit {
            if !out.iter().any(|(id, ..)| *id == hit.0) {
                out.push(hit);
            }
        }
    }
    Ok(out)
}

/// Images d'une face pour une fiche LaunchBox : vrais scans d'abord, puis boîtes reconstituées,
/// puis créations de fans, la meilleure région en tête de chaque groupe. `format` : la console
/// demandée ; une fiche d'une autre console porte son nom dans l'intitulé.
pub fn game_candidates(conn: &Connection, (id, name, game_platform): &(i64, String, String), format: &str, kind: super::MediaKind, score: f32, pref: Region) -> Result<Vec<super::Candidate>> {
    let Some(face) = face_of(kind) else { return Ok(Vec::new()) };
    let mut rows: Vec<(Option<String>, String, String)> = conn
        .prepare("SELECT region, file, variant FROM ref_launchbox_images WHERE db_id = ?1 AND kind = ?2")?
        .query_map(params![id, face], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<std::result::Result<_, _>>()?;
    rows.sort_by_key(|(region, _, variant)| (variant_rank(variant), region_rank(region.as_deref(), pref)));
    let other = (game_platform != format).then(|| PLATFORMS.iter().find(|(p, _)| p == game_platform).map(|(_, n)| *n).unwrap_or(""));
    Ok(rows
        .into_iter()
        .map(|(region, file, variant)| {
            let url = image_url(&file);
            let region = region.as_deref().unwrap_or("toutes régions");
            super::Candidate {
                provider: "launchbox",
                kind,
                thumb: url.clone(),
                url,
                label: match other {
                    Some(p) => format!("{name} · {p} · {region}"),
                    None => format!("{name} · {region}"),
                },
                width: None,
                height: None,
                score,
                source_game: None,
                console: Some(game_platform.clone()),
                variant: [RECONSTRUCTED, FANART].into_iter().find(|v| *v == variant),
            }
        })
        .collect())
}

/// Propositions pour le sélecteur d'images : toutes les images de boîte d'une
/// face (toutes régions), pour le titre exact du jeu ou, en recherche libre,
/// pour les jeux dont le titre contient les mots cherchés.
pub fn candidates(conn: &Connection, platform: &str, text: &str, kind: super::MediaKind, search: bool, pref: Region) -> Result<Vec<super::Candidate>> {
    let Some(face) = face_of(kind) else { return Ok(Vec::new()) };
    let key = title_key(text);
    if key.len() < 2 {
        return Ok(Vec::new());
    }
    // la console du jeu d'abord ; si elle n'a rien (jeux PC, Switch 2…), le même
    // titre sur les autres consoles, puis — en recherche libre — tout LaunchBox
    let like = format!("%{}%", key.replace('%', "").replace('_', ""));
    let lookups: [(&str, bool); 2] = if search {
        [("platform_id = ?1 AND title_key LIKE ?2", true), ("platform_id <> ?1 AND title_key LIKE ?2", true)]
    } else {
        [("platform_id = ?1 AND title_key = ?2", false), ("platform_id <> ?1 AND title_key = ?2", false)]
    };
    let mut out = Vec::new();
    for (i, (filter, fuzzy)) in lookups.iter().enumerate() {
        if i == 1 && !out.is_empty() {
            break;
        }
        let games: Vec<(i64, String, String)> = conn
            // seulement les jeux qui ont vraiment cette face de boîte
            .prepare(&format!(
                "SELECT db_id, name, platform_id FROM ref_launchbox g WHERE {filter}
                 AND EXISTS (SELECT 1 FROM ref_launchbox_images i WHERE i.db_id = g.db_id AND i.kind = ?3)
                 ORDER BY length(title_key) LIMIT 12"
            ))?
            .query_map(params![platform, if *fuzzy { &like } else { &key }, face], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<std::result::Result<_, _>>()?;
        for game in games {
            let score = match (search, game.2 != platform) {
                (false, false) => 1.0,
                (true, false) => 0.8,
                (false, true) => 0.7,
                (true, true) => 0.6,
            };
            out.extend(game_candidates(conn, &game, platform, kind, score, pref)?);
        }
    }
    out.truncate(80);
    Ok(out)
}
