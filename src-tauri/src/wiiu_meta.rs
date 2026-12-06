//! Images officielles d'un jeu Wii U, lues dans le jeu de l'utilisateur : l'icône du menu
//! (`meta/iconTex.tga`) et l'écran de démarrage (`meta/bootTvTex.tga`). Lecture seule, à la demande :
//! rien n'est copié, téléchargé ni gardé (une trentaine de millisecondes pour un `.wua` de 1,5 Go).
//!
//! - `.wua` : archive ZArchive (blocs de 64 Kio en zstd, table de noms, arbre, pied de 144 octets) ;
//! - `.rpx` : jeu en dossier, `meta/` est à côté de `code/` ;
//! - `.wud`, `.wux` : disques chiffrés, pas lus (aucune image, l'interface garde la jaquette).
//!
//! Le fichier n'est pas sûr : chaque taille et chaque position lue est vérifiée avant usage.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use tauri::{AppHandle, Manager};

use crate::library::commands::LibraryState;

const FOOTER: u64 = 144;
const MAGIC: u32 = 0x169f_52d6;
const VERSION: u32 = 0x61bf_3a01;
const BLOCK: usize = 64 * 1024;
/// Blocs décrits par un enregistrement : une position (8 octets) puis seize tailles (2 octets).
const PER_RECORD: u64 = 16;
const RECORD: u64 = 40;
/// Tables (positions, noms, arbre) : quelques Mo dans un vrai jeu.
const MAX_TABLE: u64 = 64 * 1024 * 1024;
/// L'écran de démarrage fait 2,8 Mo ; au-delà, ce n'est pas une image du menu.
const MAX_IMAGE: u64 = 16 * 1024 * 1024;

fn be32(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(at..at.checked_add(4)?)?.try_into().ok()?))
}
fn be64(b: &[u8], at: usize) -> Option<u64> {
    Some(u64::from_be_bytes(b.get(at..at.checked_add(8)?)?.try_into().ok()?))
}

struct Archive<R> {
    file: R,
    /// position et taille des blocs compressés
    data: (u64, u64),
    records: Vec<u8>,
    names: Vec<u8>,
    tree: Vec<u8>,
}

impl<R: Read + Seek> Archive<R> {
    fn open(mut file: R) -> Option<Self> {
        let size = file.seek(SeekFrom::End(0)).ok()?;
        let end = size.checked_sub(FOOTER)?;
        let foot = read_at(&mut file, end, FOOTER as usize)?;
        if be32(&foot, 140)? != MAGIC || be32(&foot, 136)? != VERSION {
            return None;
        }
        let section = |i: usize| -> Option<(u64, u64)> {
            let (at, len) = (be64(&foot, i * 16)?, be64(&foot, i * 16 + 8)?);
            (at.checked_add(len)? <= end).then_some((at, len))
        };
        let data = section(0)?;
        let mut table = |i: usize| -> Option<Vec<u8>> {
            let (at, len) = section(i)?;
            if len > MAX_TABLE {
                return None;
            }
            read_at(&mut file, at, len as usize)
        };
        let (records, names, tree) = (table(1)?, table(2)?, table(3)?);
        Some(Self { file, data, records, names, tree })
    }

    fn name(&self, node: u32) -> Option<&str> {
        let mut at = (be32(&self.tree, node as usize * 16)? & 0x7fff_ffff) as usize;
        let first = *self.names.get(at)?;
        at += 1;
        let len = if first & 0x80 != 0 {
            let high = *self.names.get(at)?;
            at += 1;
            (first & 0x7f) as usize | (high as usize) << 7
        } else {
            first as usize
        };
        std::str::from_utf8(self.names.get(at..at + len)?).ok()
    }

    fn is_file(&self, node: u32) -> bool {
        be32(&self.tree, node as usize * 16).is_some_and(|v| v & 0x8000_0000 != 0)
    }

    fn children(&self, node: u32) -> std::ops::Range<u32> {
        let at = node as usize * 16;
        let count = (self.tree.len() / 16) as u32;
        match (self.is_file(node), be32(&self.tree, at + 4), be32(&self.tree, at + 8)) {
            (false, Some(first), Some(n)) if first <= count => first..first.saturating_add(n).min(count),
            _ => 0..0,
        }
    }

    fn child(&self, node: u32, name: &str) -> Option<u32> {
        self.children(node).find(|&c| self.name(c).is_some_and(|n| n.eq_ignore_ascii_case(name)))
    }

    /// `meta/<file>` du jeu de base (`00050000…`), sinon du premier titre de l'archive qui l'a (mise à jour, contenu).
    fn meta(&mut self, file: &str) -> Option<Vec<u8>> {
        let mut titles: Vec<u32> = self.children(0).collect();
        titles.sort_by_key(|&t| !self.name(t).is_some_and(|n| n.starts_with("00050000")));
        let node = titles.into_iter().find_map(|t| self.child(self.child(t, "meta")?, file).filter(|&n| self.is_file(n)))?;
        let at = node as usize * 16;
        let high = be32(&self.tree, at + 12)?;
        let offset = be32(&self.tree, at + 4)? as u64 | ((high & 0xffff) as u64) << 32;
        let size = be32(&self.tree, at + 8)? as u64 | ((high >> 16) as u64) << 32;
        if size > MAX_IMAGE {
            return None;
        }
        let mut out = Vec::with_capacity(size as usize);
        let mut pos = offset;
        while (out.len() as u64) < size {
            let block = self.block(pos / BLOCK as u64)?;
            let from = (pos % BLOCK as u64) as usize;
            let want = (size as usize - out.len()).min(BLOCK - from);
            out.extend_from_slice(block.get(from..from + want)?);
            pos += want as u64;
        }
        Some(out)
    }

    fn block(&mut self, index: u64) -> Option<Vec<u8>> {
        let rec = usize::try_from(index / PER_RECORD * RECORD).ok()?;
        let len_at = |i: usize| -> Option<u64> {
            let b = self.records.get(rec + 8 + i * 2..rec + 10 + i * 2)?;
            Some(u16::from_be_bytes([b[0], b[1]]) as u64 + 1)
        };
        let k = (index % PER_RECORD) as usize;
        let mut at = be64(&self.records, rec)?;
        for i in 0..k {
            at = at.checked_add(len_at(i)?)?;
        }
        let len = len_at(k)?;
        if at.checked_add(len)? > self.data.1 {
            return None;
        }
        let raw = read_at(&mut self.file, self.data.0 + at, len as usize)?;
        // un bloc qui ne se comprime pas est rangé tel quel
        if raw.len() == BLOCK {
            return Some(raw);
        }
        let mut out = Vec::with_capacity(BLOCK);
        ruzstd::decoding::StreamingDecoder::new(raw.as_slice()).ok()?.take(BLOCK as u64).read_to_end(&mut out).ok()?;
        Some(out)
    }
}

fn read_at(file: &mut (impl Read + Seek), at: u64, len: usize) -> Option<Vec<u8>> {
    file.seek(SeekFrom::Start(at)).ok()?;
    let mut b = vec![0; len];
    file.read_exact(&mut b).ok()?;
    Some(b)
}

/// Titres rangés dans une archive `.wua` (« 0005000010101c00_v0 », « 0005000e…_v208 »…) :
/// jeu de base, mise à jour et contenus que Cemu y a réunis.
pub(crate) fn wua_titles(game: &Path) -> Vec<String> {
    let Some(a) = File::open(game).ok().and_then(Archive::open) else { return Vec::new() };
    a.children(0).filter(|&n| !a.is_file(n)).filter_map(|n| a.name(n).map(str::to_string)).collect()
}

/// `meta/<file>` d'un jeu, selon la forme du fichier principal.
fn read_meta(game: &Path, file: &str) -> Option<Vec<u8>> {
    match game.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "wua" => Archive::open(File::open(game).ok()?)?.meta(file),
        "rpx" => {
            let p = game.parent()?.parent()?.join("meta").join(file);
            if std::fs::metadata(&p).ok()?.len() > MAX_IMAGE {
                return None;
            }
            std::fs::read(p).ok()
        }
        _ => None,
    }
}

/// TGA non compressé en 24 ou 32 bits (les seuls qu'utilise la console) → PNG.
fn tga_to_png(b: &[u8]) -> Option<Vec<u8>> {
    let head = b.get(..18)?;
    let (w, h) = (u16::from_le_bytes([head[12], head[13]]) as usize, u16::from_le_bytes([head[14], head[15]]) as usize);
    let bytes = match head[16] {
        24 => 3,
        32 => 4,
        _ => return None,
    };
    if head[1] != 0 || head[2] != 2 || w == 0 || h == 0 || w > 2048 || h > 2048 {
        return None;
    }
    let start = 18 + head[0] as usize;
    let px = b.get(start..start + w * h * bytes)?;
    let top_down = head[17] & 0x20 != 0;
    let mut out = Vec::with_capacity(px.len());
    for y in 0..h {
        let row = if top_down { y } else { h - 1 - y };
        for p in px[row * w * bytes..(row + 1) * w * bytes].chunks_exact(bytes) {
            out.extend_from_slice(&[p[2], p[1], p[0]]);
            if bytes == 4 {
                out.push(p[3]);
            }
        }
    }
    let mut png = Vec::new();
    let mut enc = png::Encoder::new(&mut png, w as u32, h as u32);
    enc.set_color(if bytes == 4 { png::ColorType::Rgba } else { png::ColorType::Rgb });
    enc.set_depth(png::BitDepth::Eight);
    enc.set_compression(png::Compression::Fast);
    let mut writer = enc.write_header().ok()?;
    writer.write_image_data(&out).ok()?;
    drop(writer);
    Some(png)
}

/// Image officielle d'un jeu Wii U en PNG (`icon` ou `boot`) ; vide si le jeu n'en donne pas.
#[tauri::command]
pub async fn wiiu_image(app: AppHandle, game_id: i64, kind: String) -> Result<tauri::ipc::Response, String> {
    let file = match kind.as_str() {
        "icon" => "iconTex.tga",
        "boot" => "bootTvTex.tga",
        _ => return Err("image inconnue".into()),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let path: String = app.state::<LibraryState>().with(|c| {
            Ok(c.query_row(
                "SELECT f.path FROM games g JOIN game_files f ON f.game_id = g.id AND f.role = 'main' WHERE g.id = ?1 AND g.platform_id = 'wiiu'",
                [game_id],
                |r| r.get(0),
            )?)
        }).map_err(|e| e.to_string())?;
        // disque débranché : une erreur (l'interface réessaiera), pas « ce jeu n'a pas d'icône »
        if !Path::new(&path).exists() {
            return Err("fichier du jeu inaccessible".into());
        }
        let png = read_meta(Path::new(&path), file).and_then(|b| tga_to_png(&b)).unwrap_or_default();
        Ok(tauri::ipc::Response::new(png))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    /// TGA 2 × 2 en 32 bits, rangé de bas en haut : bleu et vert en bas, rouge et blanc en haut.
    fn tga() -> Vec<u8> {
        let mut b = vec![0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 32, 8];
        b.extend([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 128]);
        b
    }

    fn pixels(png_bytes: &[u8]) -> Vec<u8> {
        let mut r = png::Decoder::new(Cursor::new(png_bytes)).read_info().unwrap();
        let mut out = vec![0; r.output_buffer_size().unwrap()];
        r.next_frame(&mut out).unwrap();
        out
    }

    /// ZArchive minimale : une mise à jour et le jeu de base, chacun avec `meta/iconTex.tga` ; blocs rangés tels quels.
    fn archive(base: &[u8], update: &[u8]) -> Vec<u8> {
        // le fichier de base est à cheval sur deux blocs
        let base_at = BLOCK - 10;
        let mut data = vec![0u8; BLOCK * 2];
        data[..update.len()].copy_from_slice(update);
        data[base_at..base_at + base.len()].copy_from_slice(base);
        let mut names = Vec::new();
        let mut name = |s: &str| { let at = names.len() as u32; names.push(s.len() as u8); names.extend(s.as_bytes()); at };
        let (up, ba, me, ic) = (name("0005000e10143600_v32"), name("0005000010143600_v0"), name("meta"), name("iconTex.tga"));
        let dir = |n: u32, first: u32, count: u32| [n, first, count, 0];
        let file = |n: u32, at: usize, len: usize| [n | 0x8000_0000, at as u32, len as u32, 0];
        let tree: Vec<u8> = [dir(0x7fff_ffff, 1, 2), dir(up, 3, 1), dir(ba, 4, 1), dir(me, 5, 1), dir(me, 6, 1), file(ic, 0, update.len()), file(ic, base_at, base.len())]
            .iter().flatten().flat_map(|v| v.to_be_bytes()).collect();
        let mut records = 0u64.to_be_bytes().to_vec();
        records.extend([0xff; 32]);
        let mut out = data.clone();
        let mut foot = Vec::new();
        for part in [None, Some(&records), Some(&names), Some(&tree), None, None] {
            let (at, len) = match part { Some(p) => { let at = out.len(); out.extend(p); (at, p.len()) } None => (0, if foot.is_empty() { data.len() } else { 0 }) };
            foot.extend((at as u64).to_be_bytes());
            foot.extend((len as u64).to_be_bytes());
        }
        foot.extend([0; 32]); // empreinte, non vérifiée
        let total = (out.len() + 144) as u64;
        foot.extend(total.to_be_bytes());
        foot.extend(VERSION.to_be_bytes());
        foot.extend(MAGIC.to_be_bytes());
        assert_eq!(foot.len(), 144);
        out.extend(foot);
        out
    }

    #[test]
    fn tga_remis_a_l_endroit_et_couleurs_dans_l_ordre() {
        assert_eq!(pixels(&tga_to_png(&tga()).unwrap()), [255, 0, 0, 255, 255, 255, 255, 128, 0, 0, 255, 255, 0, 255, 0, 255]);
    }

    #[test]
    fn tga_invalides_refuses() {
        let mut rle = tga();
        rle[2] = 10;
        assert!(tga_to_png(&rle).is_none());
        assert!(tga_to_png(&tga()[..30]).is_none());
        assert!(tga_to_png(&[]).is_none());
    }

    #[test]
    fn icone_du_jeu_de_base_plutot_que_de_la_mise_a_jour() {
        let mut a = Archive::open(Cursor::new(archive(b"icone du jeu de base", b"icone de la mise a jour"))).unwrap();
        assert_eq!(a.meta("iconTex.tga").unwrap(), b"icone du jeu de base");
        assert!(a.meta("bootTvTex.tga").is_none());
        let tmp = tempfile::tempdir().unwrap();
        let wua = tmp.path().join("jeu.wua");
        std::fs::write(&wua, archive(b"base", b"maj")).unwrap();
        assert_eq!(wua_titles(&wua), vec!["0005000e10143600_v32", "0005000010143600_v0"]);
    }

    #[test]
    fn archive_abimee_jamais_de_panique() {
        let ok = archive(b"base", b"maj");
        assert!(Archive::open(Cursor::new(&ok[..100])).is_none());
        // chaque octet des tables et du pied, faussé tour à tour
        for i in BLOCK * 2..ok.len() {
            for v in [0x00, 0x7f, 0xff] {
                let mut bad = ok.clone();
                bad[i] = v;
                if let Some(mut a) = Archive::open(Cursor::new(bad)) {
                    let _ = a.meta("iconTex.tga");
                }
            }
        }
    }

    #[test]
    fn jeu_en_dossier_et_formats_chiffres() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("code")).unwrap();
        std::fs::create_dir_all(d.path().join("meta")).unwrap();
        std::fs::write(d.path().join("meta/iconTex.tga"), b"icone").unwrap();
        assert_eq!(read_meta(&d.path().join("code/jeu.rpx"), "iconTex.tga").unwrap(), b"icone");
        assert!(read_meta(&d.path().join("jeu.wux"), "iconTex.tga").is_none());
        assert!(read_meta(&d.path().join("absent.wua"), "iconTex.tga").is_none());
    }

    /// Vrai jeu, à la demande : `IBOX_WUA=<fichier.wua> cargo test --lib wiiu_meta -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn vrai_jeu() {
        let p = std::env::var("IBOX_WUA").unwrap();
        for (f, size) in [("iconTex.tga", (128, 128)), ("bootTvTex.tga", (1280, 720))] {
            let t = std::time::Instant::now();
            let png = tga_to_png(&read_meta(Path::new(&p), f).unwrap()).unwrap();
            let s = imagesize::blob_size(&png).unwrap();
            println!("{f} : {} x {}, {} octets, {:?}", s.width, s.height, png.len(), t.elapsed());
            assert_eq!((s.width, s.height), size);
            if let Ok(out) = std::env::var("IBOX_WUA_OUT") {
                std::fs::write(Path::new(&out).join(f).with_extension("png"), &png).unwrap();
            }
        }
    }
}
