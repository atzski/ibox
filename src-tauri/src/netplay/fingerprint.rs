//! Empreinte d'un jeu alignée sur le CRC de RetroArch (`docs/ONLINE-MULTIPLAYER.md` §1.4, §7.2).
//!
//! - `.zip` : CRC32 et taille du premier fichier du répertoire central (rien n'est décompressé) ;
//! - `.7z` : CRC32 et taille du premier fichier, lus dans l'en-tête ;
//! - autre fichier : CRC32 des 64 premiers Mio, taille du fichier ;
//! - `.cue`, `.gdi`, `.m3u` : en plus, `data` = CRC32 des 64 premiers Mio du premier fichier de
//!   données référencé (premier disque d'un `.m3u`), car RetroArch ne hache que le texte ;
//! - `patch` : CRC32 du `.bps`/`.ups`/`.ips` de même nom posé à côté (RetroArch l'applique seul).
//!
//! Cache dans la table `netplay_fingerprints`, créée à l'exécution (pas de migration numérotée) :
//! clé = chemin, valide tant que taille, date de modification et fichiers liés (données, patch)
//! sont inchangés.

use std::fs::File;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use rusqlite::{params, Connection, OptionalExtension};

use super::types::Fingerprint;

/// RetroArch ne hache que les 64 premiers Mio d'un fichier (`CRC32_MAX_MB`).
pub const CRC_WINDOW: u64 = 64 * 1024 * 1024;

/// Extensions de patch que RetroArch applique tout seul, dans l'ordre où il les cherche.
const PATCH_EXTS: [&str; 3] = ["bps", "ups", "ips"];

fn ext_lower(path: &Path) -> String {
    path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase()
}

fn hex(crc: u32) -> String {
    format!("{crc:08X}")
}

fn invalid(msg: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, msg.into())
}

/// CRC32 des 64 premiers Mio et taille complète du fichier.
fn file_crc(path: &Path) -> io::Result<(u32, u64)> {
    let file = File::open(path)?;
    let size = file.metadata()?.len();
    let mut reader = file.take(CRC_WINDOW);
    let mut hasher = crc32fast::Hasher::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok((hasher.finalize(), size))
}

/// Premier fichier du répertoire central : CRC et taille décompressée, sans rien décompresser.
fn zip_crc(path: &Path) -> io::Result<(u32, u64)> {
    let mut zip = zip::ZipArchive::new(File::open(path)?).map_err(|e| invalid(format!("zip illisible : {e}")))?;
    for i in 0..zip.len() {
        let entry = zip.by_index_raw(i).map_err(|e| invalid(format!("zip illisible : {e}")))?;
        if !entry.is_dir() {
            return Ok((entry.crc32(), entry.size()));
        }
    }
    Err(invalid("zip vide"))
}

/// Premier fichier de l'archive 7z : CRC et taille lus dans l'en-tête.
fn sevenz_crc(path: &Path) -> io::Result<(u32, u64)> {
    let archive = sevenz_rust2::Archive::open(path).map_err(|e| invalid(format!("7z illisible : {e}")))?;
    let entry = archive.files.iter().find(|e| e.has_stream() && !e.is_directory()).ok_or_else(|| invalid("7z vide"))?;
    if !entry.has_crc {
        return Err(invalid("7z sans CRC"));
    }
    Ok((entry.crc as u32, entry.size()))
}

fn read_text(path: &Path) -> io::Result<String> {
    let mut bytes = Vec::new();
    // fichiers texte : quelques Ko ; borne contre un faux `.cue` géant
    File::open(path)?.take(1 << 20).read_to_end(&mut bytes)?;
    let text = String::from_utf8_lossy(&bytes).into_owned();
    Ok(text.trim_start_matches('\u{feff}').to_string())
}

/// `FILE "piste 1.bin" BINARY` → `piste 1.bin`.
fn cue_first_file(text: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let line = line.trim();
        let head = line.get(..5)?;
        if !head.eq_ignore_ascii_case("FILE ") {
            return None;
        }
        let rest = line[5..].trim();
        if let Some(quoted) = rest.strip_prefix('"') {
            return quoted.split('"').next().map(str::to_string).filter(|s| !s.is_empty());
        }
        // sans guillemets : tout sauf le dernier mot (type BINARY, WAVE…)
        let (name, _kind) = rest.rsplit_once(char::is_whitespace)?;
        Some(name.trim().to_string()).filter(|s| !s.is_empty())
    })
}

/// `1 0 4 2352 "track 01.bin" 0` ou `1 0 4 2352 track01.bin 0` → nom de la première piste.
fn gdi_first_file(text: &str) -> Option<String> {
    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
    lines.next()?; // nombre de pistes
    let line = lines.next()?;
    if let Some(start) = line.find('"') {
        let rest = &line[start + 1..];
        return rest.split('"').next().map(str::to_string).filter(|s| !s.is_empty());
    }
    line.split_whitespace().nth(4).map(str::to_string)
}

/// Premier disque d'un `.m3u` (lignes `#` ignorées, étiquette `fichier|nom` retirée).
fn m3u_first_file(text: &str) -> Option<String> {
    text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')).map(|l| l.split('|').next().unwrap_or(l).trim().to_string()).find(|l| !l.is_empty())
}

/// Premier fichier de données d'un `.cue`, `.gdi` ou `.m3u` (un `.m3u` peut désigner un `.cue`).
/// `Ok(None)` pour un autre format.
fn data_file(path: &Path, depth: u8) -> io::Result<Option<PathBuf>> {
    let ext = ext_lower(path);
    let name = match ext.as_str() {
        "cue" => cue_first_file(&read_text(path)?),
        "gdi" => gdi_first_file(&read_text(path)?),
        "m3u" => m3u_first_file(&read_text(path)?),
        _ => return Ok(None),
    };
    let name = name.ok_or_else(|| invalid(format!("aucun fichier de données dans {}", path.display())))?;
    let target = path.parent().map(|d| d.join(&name)).unwrap_or_else(|| PathBuf::from(&name));
    if !target.is_file() {
        return Err(io::Error::new(io::ErrorKind::NotFound, format!("fichier de données absent : {name}")));
    }
    if depth < 2 && matches!(ext_lower(&target).as_str(), "cue" | "gdi" | "m3u") {
        return data_file(&target, depth + 1);
    }
    Ok(Some(target))
}

/// Patch voisin que RetroArch appliquerait (`jeu.bps` à côté de `jeu.sfc`).
fn patch_file(path: &Path) -> Option<PathBuf> {
    PATCH_EXTS.iter().map(|e| path.with_extension(e)).find(|p| p != path && p.is_file())
}

/// Calcule l'empreinte d'un fichier de jeu (archive, fichier simple, `.cue`/`.gdi`/`.m3u`, patch voisin).
pub fn fingerprint(path: &Path) -> std::io::Result<Fingerprint> {
    let (crc, size) = match ext_lower(path).as_str() {
        "zip" => zip_crc(path)?,
        "7z" => sevenz_crc(path)?,
        _ => file_crc(path)?,
    };
    let data = match data_file(path, 0)? {
        Some(d) => Some(hex(file_crc(&d)?.0)),
        None => None,
    };
    let patch = match patch_file(path) {
        Some(p) => Some(hex(file_crc(&p)?.0)),
        None => None,
    };
    Ok(Fingerprint { crc: hex(crc), size, data, patch })
}

// ---- Cache ----

fn ensure_table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS netplay_fingerprints (
           path   TEXT PRIMARY KEY,
           size   INTEGER NOT NULL,
           mtime  INTEGER NOT NULL,
           deps   TEXT NOT NULL,
           json   TEXT NOT NULL
         )",
    )
}

/// Taille et date de modification (nanosecondes Unix, 0 si inconnue).
fn stamp(path: &Path) -> io::Result<(u64, i64)> {
    let meta = std::fs::metadata(path)?;
    let mtime = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_nanos() as i64).unwrap_or(0);
    Ok((meta.len(), mtime))
}

/// Fichiers liés (données d'un `.cue`, patch voisin) : leur changement invalide le cache.
fn deps(path: &Path) -> String {
    let mut parts = Vec::new();
    if let Ok(Some(d)) = data_file(path, 0) {
        parts.push(d);
    }
    if let Some(p) = patch_file(path) {
        parts.push(p);
    }
    parts
        .iter()
        .map(|p| match stamp(p) {
            Ok((s, m)) => format!("{}:{s}:{m}", p.to_string_lossy()),
            Err(_) => p.to_string_lossy().to_string(),
        })
        .collect::<Vec<_>>()
        .join("|")
}

/// Comme [`fingerprint`], avec le cache de la base (clé : chemin, taille, date de modification).
pub fn fingerprint_cached(conn: &Connection, path: &Path) -> Result<Fingerprint, String> {
    let (size, mtime) = stamp(path).map_err(|e| e.to_string())?;
    let key = path.to_string_lossy().to_string();
    let deps = deps(path);
    let cache_ok = ensure_table(conn).is_ok();
    if cache_ok {
        let hit: Option<String> = conn
            .query_row(
                "SELECT json FROM netplay_fingerprints WHERE path = ?1 AND size = ?2 AND mtime = ?3 AND deps = ?4",
                params![key, size as i64, mtime, deps],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten();
        if let Some(fp) = hit.and_then(|j| serde_json::from_str::<Fingerprint>(&j).ok()) {
            return Ok(fp);
        }
    }
    let fp = fingerprint(path).map_err(|e| e.to_string())?;
    if cache_ok {
        if let Ok(json) = serde_json::to_string(&fp) {
            let _ = conn.execute(
                "INSERT OR REPLACE INTO netplay_fingerprints (path, size, mtime, deps, json) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![key, size as i64, mtime, deps, json],
            );
        }
    }
    Ok(fp)
}

/// Jeu de la bibliothèque locale dont l'empreinte est celle demandée.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Found {
    pub game_id: i64,
    pub path: PathBuf,
}

/// Cherche dans la bibliothèque (même console, puis même taille, puis CRC des seuls candidats).
/// Repli : archives de la console d'une autre taille (la taille comparée est celle des données
/// décompressées). Plusieurs jeux identiques : le premier par identifiant.
pub fn find_game(conn: &Connection, platform_id: &str, wanted: &Fingerprint) -> Result<Option<Found>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT f.game_id, f.path, f.size FROM game_files f JOIN games g ON g.id = f.game_id
             WHERE g.platform_id = ?1 AND f.role = 'main' AND f.status = 'present'
             ORDER BY f.game_id, f.id",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([platform_id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))
        .and_then(|rows| rows.collect::<rusqlite::Result<Vec<_>>>())
        .map_err(|e| e.to_string())?;
    let same_size = rows.iter().filter(|(_, _, size)| *size as u64 == wanted.size);
    let archives = rows.iter().filter(|(_, path, size)| *size as u64 != wanted.size && matches!(ext_lower(Path::new(path)).as_str(), "zip" | "7z"));
    for (game_id, path, _) in same_size.chain(archives) {
        let p = Path::new(path);
        if !p.is_file() {
            continue;
        }
        if fingerprint_cached(conn, p).is_ok_and(|fp| fp.same_game(wanted)) {
            return Ok(Some(Found { game_id: *game_id, path: p.to_path_buf() }));
        }
    }
    Ok(None)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::fs;
    use std::io::Write;

    fn crc_of(bytes: &[u8]) -> String {
        // calcul indépendant de `file_crc` : tout en mémoire, sans fenêtre
        let mut h = crc32fast::Hasher::new();
        h.update(bytes);
        hex(h.finalize())
    }

    pub(crate) fn write_zip(path: &Path, files: &[(&str, &[u8])]) {
        let mut w = zip::ZipWriter::new(File::create(path).unwrap());
        for (name, data) in files {
            w.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            w.write_all(data).unwrap();
        }
        w.finish().unwrap();
    }

    /// Nombre 7z (encodage à longueur variable), valeurs < 0x80 seulement dans ces tests.
    fn n7(v: usize) -> u8 {
        assert!(v < 0x80);
        v as u8
    }

    /// Archive 7z minimale écrite à la main : un fichier stocké tel quel (méthode Copy), CRC dans
    /// l'en-tête (le crate n'écrit pas de 7z sans sa fonction de compression).
    fn write_7z(path: &Path, name: &str, data: &[u8]) {
        let crc = crc32fast::hash(data);
        let mut h = vec![0x01, 0x04]; // Header, MainStreamsInfo
        h.extend([0x06, 0x00, 0x01, 0x09, n7(data.len()), 0x00]); // PackInfo : pos 0, 1 flux, taille
        h.extend([0x07, 0x0B, 0x01, 0x00, 0x01, 0x01, 0x00]); // UnpackInfo : 1 dossier, 1 codeur Copy
        h.extend([0x0C, n7(data.len()), 0x00]); // tailles décompressées, fin
        h.extend([0x08, 0x0A, 0x01]); // SubStreamsInfo : CRC définis
        h.extend(crc.to_le_bytes());
        h.extend([0x00, 0x00]); // fin SubStreams, fin MainStreams
        let utf16: Vec<u8> = name.encode_utf16().chain([0]).flat_map(|c| c.to_le_bytes()).collect();
        h.extend([0x05, 0x01, 0x11, n7(utf16.len() + 1), 0x00]); // FilesInfo : 1 fichier, noms
        h.extend(&utf16);
        h.extend([0x00, 0x00]); // fin FilesInfo, fin Header
        let mut start = Vec::new();
        start.extend((data.len() as u64).to_le_bytes()); // NextHeaderOffset
        start.extend((h.len() as u64).to_le_bytes());
        start.extend(crc32fast::hash(&h).to_le_bytes());
        let mut out = vec![b'7', b'z', 0xBC, 0xAF, 0x27, 0x1C, 0x00, 0x04];
        out.extend(crc32fast::hash(&start).to_le_bytes());
        out.extend(start);
        out.extend(data);
        out.extend(h);
        fs::write(path, out).unwrap();
    }

    #[test]
    fn fichier_simple_crc_et_taille() {
        let tmp = tempfile::tempdir().unwrap();
        let rom = tmp.path().join("jeu.sfc");
        let bytes: Vec<u8> = (0..5000u32).map(|i| (i * 7) as u8).collect();
        fs::write(&rom, &bytes).unwrap();
        let fp = fingerprint(&rom).unwrap();
        assert_eq!(fp, Fingerprint { crc: crc_of(&bytes), size: 5000, data: None, patch: None });
        assert_eq!(fp.crc.len(), 8);
        assert_eq!(fp.crc, fp.crc.to_ascii_uppercase());
    }

    #[test]
    fn fichier_au_dela_de_64_mio_hache_seulement_la_fenetre() {
        let tmp = tempfile::tempdir().unwrap();
        let rom = tmp.path().join("gros.iso");
        let f = File::create(&rom).unwrap();
        f.set_len(CRC_WINDOW + 10).unwrap();
        drop(f);
        let mut tail = fs::OpenOptions::new().write(true).open(&rom).unwrap();
        std::io::Seek::seek(&mut tail, std::io::SeekFrom::Start(CRC_WINDOW + 2)).unwrap();
        tail.write_all(b"XYZ").unwrap();
        drop(tail);
        let fp = fingerprint(&rom).unwrap();
        assert_eq!(fp.size, CRC_WINDOW + 10);
        assert_eq!(fp.crc, crc_of(&vec![0u8; CRC_WINDOW as usize]));
    }

    #[test]
    fn zip_premier_fichier_du_repertoire_central() {
        let tmp = tempfile::tempdir().unwrap();
        let z = tmp.path().join("jeu.zip");
        write_zip(&z, &[("Jeu (Europe).sfc", b"donnees du jeu"), ("lisezmoi.txt", b"autre")]);
        let fp = fingerprint(&z).unwrap();
        assert_eq!(fp.crc, crc_of(b"donnees du jeu"));
        assert_eq!(fp.size, 14);
        assert_eq!((fp.data, fp.patch), (None, None));
    }

    #[test]
    fn sept_z_crc_de_l_en_tete() {
        let tmp = tempfile::tempdir().unwrap();
        let z = tmp.path().join("jeu.7z");
        write_7z(&z, "jeu.nes", b"NES\x1a contenu");
        let fp = fingerprint(&z).unwrap();
        assert_eq!(fp.crc, crc_of(b"NES\x1a contenu"));
        assert_eq!(fp.size, 12);
    }

    #[test]
    fn cue_gdi_m3u_donnees_du_premier_fichier() {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        fs::write(d.join("piste 1.bin"), b"piste un").unwrap();
        fs::write(d.join("piste2.bin"), b"piste deux").unwrap();
        let cue = "\u{feff}REM test\r\nFILE \"piste 1.bin\" BINARY\r\n  TRACK 01 MODE2/2352\r\nFILE piste2.bin BINARY\r\n";
        fs::write(d.join("Jeu.cue"), cue).unwrap();
        let fp = fingerprint(&d.join("Jeu.cue")).unwrap();
        assert_eq!(fp.crc, crc_of(cue.as_bytes()));
        assert_eq!(fp.size, cue.len() as u64);
        assert_eq!(fp.data.as_deref(), Some(crc_of(b"piste un").as_str()));
        // sans guillemets
        fs::write(d.join("B.cue"), "FILE piste2.bin BINARY\n").unwrap();
        assert_eq!(fingerprint(&d.join("B.cue")).unwrap().data, Some(crc_of(b"piste deux")));
        // gdi
        fs::write(d.join("Jeu.gdi"), "2\n1 0 4 2352 \"piste 1.bin\" 0\n2 600 0 2352 piste2.bin 0\n").unwrap();
        assert_eq!(fingerprint(&d.join("Jeu.gdi")).unwrap().data, Some(crc_of(b"piste un")));
        fs::write(d.join("C.gdi"), "1\n1 0 4 2352 piste2.bin 0\n").unwrap();
        assert_eq!(fingerprint(&d.join("C.gdi")).unwrap().data, Some(crc_of(b"piste deux")));
        // m3u : premier disque, qui est un .cue
        fs::write(d.join("Jeu.m3u"), "#EXTM3U\nJeu.cue|Disque 1\nB.cue\n").unwrap();
        assert_eq!(fingerprint(&d.join("Jeu.m3u")).unwrap().data, Some(crc_of(b"piste un")));
        // m3u vers un fichier de données direct
        fs::write(d.join("D.m3u"), "piste2.bin\n").unwrap();
        assert_eq!(fingerprint(&d.join("D.m3u")).unwrap().data, Some(crc_of(b"piste deux")));
        // fichier référencé absent : pas d'empreinte trompeuse
        fs::write(d.join("E.cue"), "FILE \"absent.bin\" BINARY\n").unwrap();
        assert!(fingerprint(&d.join("E.cue")).is_err());
    }

    #[test]
    fn patch_voisin() {
        let tmp = tempfile::tempdir().unwrap();
        let rom = tmp.path().join("jeu.sfc");
        fs::write(&rom, b"rom").unwrap();
        assert_eq!(fingerprint(&rom).unwrap().patch, None);
        fs::write(tmp.path().join("jeu.ips"), b"PATCHips").unwrap();
        assert_eq!(fingerprint(&rom).unwrap().patch, Some(crc_of(b"PATCHips")));
        // RetroArch cherche le .bps avant le .ips
        fs::write(tmp.path().join("jeu.bps"), b"BPS1").unwrap();
        assert_eq!(fingerprint(&rom).unwrap().patch, Some(crc_of(b"BPS1")));
        // un zip patché aussi
        write_zip(&tmp.path().join("autre.zip"), &[("autre.sfc", b"x")]);
        fs::write(tmp.path().join("autre.ups"), b"UPS1").unwrap();
        assert_eq!(fingerprint(&tmp.path().join("autre.zip")).unwrap().patch, Some(crc_of(b"UPS1")));
    }

    #[test]
    fn cache_reutilise_puis_invalide() {
        let tmp = tempfile::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        let rom = tmp.path().join("jeu.nes");
        fs::write(&rom, b"version 1").unwrap();
        let first = fingerprint_cached(&conn, &rom).unwrap();
        assert_eq!(first.crc, crc_of(b"version 1"));
        // une valeur trafiquée dans le cache est rendue telle quelle : preuve que le cache sert
        conn.execute("UPDATE netplay_fingerprints SET json = replace(json, ?1, 'CAFEBABE')", [&first.crc]).unwrap();
        assert_eq!(fingerprint_cached(&conn, &rom).unwrap().crc, "CAFEBABE");
        // taille changée : recalcul
        fs::write(&rom, b"version 2 plus longue").unwrap();
        assert_eq!(fingerprint_cached(&conn, &rom).unwrap().crc, crc_of(b"version 2 plus longue"));
        // patch ajouté à côté, jeu inchangé : recalcul aussi
        fs::write(tmp.path().join("jeu.ips"), b"P").unwrap();
        assert_eq!(fingerprint_cached(&conn, &rom).unwrap().patch, Some(crc_of(b"P")));
        let rows: i64 = conn.query_row("SELECT COUNT(*) FROM netplay_fingerprints", [], |r| r.get(0)).unwrap();
        assert_eq!(rows, 1);
    }

    #[test]
    fn recherche_chez_l_invite() {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        let conn = crate::db::open_in_memory().unwrap();
        fs::write(d.join("a.sfc"), b"AAAA").unwrap(); // même taille, autre CRC
        fs::write(d.join("b.sfc"), b"BBBB").unwrap(); // le bon
        fs::write(d.join("b2.sfc"), b"BBBB").unwrap(); // doublon, id plus grand
        write_zip(&d.join("c.zip"), &[("c.sfc", b"CCCCCC")]);
        fs::write(d.join("n.nes"), b"BBBB").unwrap(); // autre console
        let games = [(1, "snes", "a.sfc"), (2, "snes", "b.sfc"), (3, "snes", "b2.sfc"), (4, "snes", "c.zip"), (5, "nes", "n.nes")];
        for (id, platform, file) in games {
            let p = d.join(file);
            conn.execute(
                "INSERT INTO games (id, platform_id, title, sort_title, added_at, id_method, id_confidence) VALUES (?1, ?2, 'Jeu', 'jeu', 'x', 'header', 1)",
                params![id, platform],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO game_files (game_id, path, size, last_seen_at) VALUES (?1, ?2, ?3, 'x')",
                params![id, p.to_string_lossy(), fs::metadata(&p).unwrap().len() as i64],
            )
            .unwrap();
        }
        let wanted = fingerprint(&d.join("b.sfc")).unwrap();
        assert_eq!(find_game(&conn, "snes", &wanted).unwrap(), Some(Found { game_id: 2, path: d.join("b.sfc") }));
        // seuls les candidats de même taille ont été hachés (pas le zip)
        let hashed: i64 = conn.query_row("SELECT COUNT(*) FROM netplay_fingerprints", [], |r| r.get(0)).unwrap();
        assert_eq!(hashed, 2);
        // archive : taille du fichier différente de celle des données, trouvée par le repli
        let in_zip = Fingerprint { crc: crc_of(b"CCCCCC"), size: 6, data: None, patch: None };
        assert_eq!(find_game(&conn, "snes", &in_zip).unwrap().map(|f| f.game_id), Some(4));
        // autre console, autre patch : rien
        assert_eq!(find_game(&conn, "gba", &wanted).unwrap(), None);
        let patched = Fingerprint { patch: Some("12345678".into()), ..wanted };
        assert_eq!(find_game(&conn, "snes", &patched).unwrap(), None);
    }
}
