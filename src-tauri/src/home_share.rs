//! Partage de l'accueil (docs/HOME-SHARE.md) : un fichier `.ibxhome` est une archive zip avec
//! `home.json` (la description de l'accueil, écrite et relue par `src/services/homeShare.ts`), les
//! images des collections et des médias (`art/<numéro>-<logo|hero|icon>`) et l'image de fond
//! (`wallpaper`), celle des étagères de Ma collection (`shelf`), et la musique des menus (`music.<ext>`). Tout se passe entre un fichier du PC et le dossier de données d'iBox : rien
//! n'est envoyé nulle part.
//!
//! Un fichier reçu n'est jamais cru sur parole : seuls les noms d'entrées attendus sont lus, chaque
//! image est reconnue à ses premiers octets, et chaque lecture est bornée.

use std::fs;
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::Manager;

const EXT: &str = "ibxhome";
const MANIFEST: &str = "home.json";
const WALLPAPER: &str = "wallpaper";
/// Image derrière les étagères de la case Ma collection.
const SHELF: &str = "shelf";
const KINDS: [&str; 3] = ["logo", "hero", "icon"];
/// `home.json` peut contenir les images choisies pour des cases Jeu (1,5 Mo chacune au plus).
const MANIFEST_MAX: u64 = 48 * 1024 * 1024;
const ART_MAX: u64 = crate::metadata::media::MAX_IMAGE_BYTES as u64;
const WALLPAPER_MAX: u64 = crate::wallpaper::MAX_BYTES;
/// Musique des menus : `music.<extension audio>`.
const MUSIC: &str = "music.";
const MUSIC_MAX: u64 = crate::menu_music::MAX_BYTES;
/// Fichiers joints à un accueil du mur d'iBox Community (même limite qu'iNetbox, marge pour le sommaire du zip).
pub(crate) const WALL_FILES_MAX: u64 = 12 * 1024 * 1024;
const WALL_FILES_BUDGET: u64 = WALL_FILES_MAX - 256 * 1024;
/// Accueil d'avant un import (`before.json`) : une disposition et ses images de cases.
const BEFORE: &str = "before.json";
const BEFORE_WALLPAPER: &str = "before-wallpaper";
const BEFORE_SHELF: &str = "before-shelf";

/// Images d'une collection à mettre dans le fichier.
#[derive(Deserialize, Clone)]
pub struct ArtSource {
    id: i64,
    kinds: Vec<String>,
}

/// Collection du fichier (`key`) → collection créée ici (`id`). `kinds` : seulement ces images (collection
/// d'ici reprise par son nom, qui garde celles qu'elle a déjà) ; absent : toutes.
#[derive(Deserialize)]
pub struct ArtTarget {
    key: i64,
    id: i64,
    #[serde(default)]
    kinds: Option<Vec<String>>,
}

#[derive(Serialize)]
pub struct ShareFile {
    /// `home.json` tel quel : c'est l'interface qui le valide
    manifest: String,
    wallpaper: bool,
    shelf: bool,
    music: bool,
    /// choix des jeux joints (`games.json` relu et vérifié), à faire correspondre par l'interface
    games: Option<crate::game_choices::Manifest>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Applied {
    /// images réellement copiées, `<numéro d'ici>-<type>`
    art: Vec<String>,
    wallpaper: bool,
    shelf: bool,
    /// musique des menus recopiée (son nom dans `menu-music/`)
    music: Option<String>,
    /// sauvegarde de l'accueil d'avant, écrite avant tout changement
    backup: String,
}

/// L'accueil actuel, décrit par l'interface comme pour un export : il est sauvegardé avant un import.
#[derive(Deserialize)]
pub struct Backup {
    name: String,
    manifest: String,
    art: Vec<ArtSource>,
    wallpaper: bool,
    #[serde(default)]
    shelf: bool,
    /// musique des menus actuelle (nom dans `menu-music/`), jointe à la sauvegarde
    #[serde(default)]
    music: Option<String>,
}

#[derive(Serialize)]
pub struct Backups {
    folder: String,
    count: usize,
}

/// Sauvegardes automatiques gardées par profil (les plus anciennes sont retirées).
const KEPT_BACKUPS: usize = 3;

fn art_dir(app: &tauri::AppHandle) -> PathBuf {
    app.state::<crate::metadata::commands::MetadataState>().media.root().join("collections")
}

/// Dossier où est gardé l'accueil d'avant un import, propre à chaque profil.
fn before_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let d = crate::profile::scoped_dir(&app.path().app_data_dir().map_err(|e| e.to_string())?.join("home-share"));
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

/// Sauvegardes automatiques de l'accueil (un fichier `.ibxhome` avant chaque import), par profil.
fn backups_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let d = before_dir(app)?.join("backups");
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

/// Fichiers `.ibxhome` d'un dossier, du plus récent au plus ancien.
fn archives(dir: &Path) -> Vec<PathBuf> {
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.path().extension().and_then(|x| x.to_str()).map(|x| x.eq_ignore_ascii_case(EXT)) == Some(true))
                .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
                .collect()
        })
        .unwrap_or_default();
    files.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    files.into_iter().map(|(_, p)| p).collect()
}

/// Ne garde que les `keep` sauvegardes les plus récentes.
fn prune(dir: &Path, keep: usize) {
    for old in archives(dir).into_iter().skip(keep) {
        let _ = fs::remove_file(old);
    }
}

/// Nom de fichier tiré du nom de l'accueil : sans caractère interdit, ni point ou espace au bout.
fn file_stem(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let clean: String = clean.trim_matches(|c| c == '.' || c == ' ').chars().take(60).collect();
    let clean = clean.trim_matches(|c| c == '.' || c == ' ').to_string();
    if clean.is_empty() { "iBox".into() } else { clean }
}

/// Premier nom libre : `Nom.ibxhome`, puis `Nom (2).ibxhome`… Un export n'écrase jamais un fichier.
fn free_path(folder: &Path, stem: &str) -> PathBuf {
    let first = folder.join(format!("{stem}.{EXT}"));
    if !first.exists() {
        return first;
    }
    (2..).map(|n| folder.join(format!("{stem} ({n}).{EXT}"))).find(|p| !p.exists()).unwrap_or(first)
}

/// Fichier de la musique des menus `name` (gardée par `menu_music.rs`), s'il existe.
fn music_file(app: &tauri::AppHandle, name: Option<&str>) -> Option<PathBuf> {
    let name = name.filter(|n| crate::menu_music::valid(n))?;
    let path = crate::menu_music::root(app).ok()?.join(name);
    path.is_file().then_some(path)
}

/// Nom de l'entrée musique d'une archive, s'il y en a une (extension audio connue).
fn music_entry(zip: &zip::ZipArchive<fs::File>) -> Option<String> {
    zip.file_names()
        .filter_map(|n| n.ok().map(|n| n.to_string()))
        .find(|n| n.strip_prefix(MUSIC).is_some_and(|ext| crate::menu_music::extension(Path::new(&format!("x.{ext}"))).is_some()))
}

/// Fichiers joints à une archive en plus des images des collections.
#[derive(Default, Clone, Copy)]
struct Attached<'a> {
    wallpaper: Option<&'a Path>,
    shelf: Option<&'a Path>,
    music: Option<&'a Path>,
}

fn write_archive(folder: &Path, name: &str, manifest: &str, art_dir: &Path, art: &[ArtSource], files: Attached, games: Option<&crate::game_choices::Collected>) -> Result<PathBuf, String> {
    if manifest.len() as u64 > MANIFEST_MAX {
        return Err("Accueil trop lourd pour être exporté : allégez les images des cases Jeu.".into());
    }
    fs::create_dir_all(folder).map_err(|e| format!("Dossier inaccessible : {e}"))?;
    let dest = free_path(folder, &file_stem(name));
    let tmp = dest.with_extension(format!("{EXT}.part"));
    let build = || -> Result<(), String> {
        let file = fs::File::create(&tmp).map_err(|e| format!("Écriture impossible dans ce dossier : {e}"))?;
        let mut zip = zip::ZipWriter::new(file);
        let packed = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        // images déjà compressées : rangées telles quelles
        let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        zip.start_file(MANIFEST, packed).map_err(|e| e.to_string())?;
        zip.write_all(manifest.as_bytes()).map_err(|e| e.to_string())?;
        let mut unlimited = u64::MAX;
        write_images(&mut zip, art_dir, art, files, &mut unlimited)?;
        // musique trop lourde ou illisible : l'accueil part sans elle
        if let Some((ext, bytes)) = files
            .music
            .and_then(|p| Some((crate::menu_music::extension(p)?, p)))
            .filter(|(_, p)| fs::metadata(p).map(|m| m.len() <= MUSIC_MAX).unwrap_or(false))
            .and_then(|(ext, p)| Some((ext, fs::read(p).ok()?)))
            .filter(|(_, b)| crate::menu_music::sniff(b))
        {
            zip.start_file(format!("{MUSIC}{ext}"), stored).map_err(|e| e.to_string())?;
            zip.write_all(&bytes).map_err(|e| e.to_string())?;
        }
        if let Some(games) = games {
            crate::game_choices::write(&mut zip, games)?;
        }
        zip.finish().map_err(|e| e.to_string())?;
        Ok(())
    };
    if let Err(e) = build().and_then(|_| fs::rename(&tmp, &dest).map_err(|e| e.to_string())) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(dest)
}

/// Images des collections (`art/`), fond et étagères, rangées telles quelles (déjà compressées).
/// `budget` : octets encore permis ; une image qui ne tient plus est laissée de côté. Renvoie le nombre d'images écrites.
fn write_images<W: Write + Seek>(zip: &mut zip::ZipWriter<W>, art_dir: &Path, art: &[ArtSource], files: Attached, budget: &mut u64) -> Result<usize, String> {
    let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let mut written = 0;
    let mut put = |zip: &mut zip::ZipWriter<W>, name: &str, bytes: &[u8]| -> Result<(), String> {
        if bytes.len() as u64 > *budget {
            return Ok(());
        }
        *budget -= bytes.len() as u64;
        zip.start_file(name, stored).map_err(|e| e.to_string())?;
        zip.write_all(bytes).map_err(|e| e.to_string())?;
        written += 1;
        Ok(())
    };
    for source in art {
        for kind in KINDS.iter().filter(|k| source.kinds.iter().any(|s| s == *k)) {
            let entry = format!("{}-{kind}", source.id);
            // image absente du disque : la collection part sans elle
            let Ok(bytes) = fs::read(art_dir.join(&entry)) else { continue };
            if bytes.len() as u64 > ART_MAX || crate::wallpaper::sniff(&bytes).is_none() {
                continue;
            }
            put(zip, &format!("art/{entry}"), &bytes)?;
        }
    }
    for (entry, image) in [(WALLPAPER, files.wallpaper), (SHELF, files.shelf)] {
        if let Some(bytes) = image.and_then(|p| fs::read(p).ok()).filter(|b| b.len() as u64 <= WALLPAPER_MAX && crate::wallpaper::sniff(b).is_some()) {
            put(zip, entry, &bytes)?;
        }
    }
    Ok(written)
}

/// Image posée sur une case Jeu (data URL dans la disposition) : jointe au zip du mur (`tile/<id>`) au
/// lieu d'alourdir la description, puis remise dans la case à la réception (`inline_tiles`).
pub(crate) const TILE_IMAGE_MAX: u64 = 1_500_000;
const TILE: &str = "tile/";

/// Identifiant de case utilisable comme nom d'entrée.
fn tile_id_ok(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Ce qui ne partira pas avec un accueil du mur : trop lourd, seul ou avec le reste (12 Mo en tout).
#[derive(Serialize, Default, Debug, PartialEq)]
pub struct WallReport {
    /// images de collections et de cases Décoration
    art: usize,
    wallpaper: bool,
    shelf: bool,
    /// cases Jeu dont l'image ne part pas
    tiles: Vec<String>,
}

enum Source<'a> {
    File(PathBuf),
    Bytes(&'a [u8]),
    /// taille seulement (bilan avant l'envoi)
    Size(u64),
}

struct WallItem<'a> {
    name: String,
    max: u64,
    source: Source<'a>,
}

/// Ce qu'un accueil du mur voudrait joindre, dans l'ordre où la place est donnée : images des
/// collections et décorations, fond, étagères, images des cases Jeu.
fn wall_items<'a>(art_dir: &Path, art: &[ArtSource], wallpaper: Option<PathBuf>, shelf: Option<PathBuf>, tiles: Vec<(String, Source<'a>)>) -> Vec<WallItem<'a>> {
    let mut items = Vec::new();
    for source in art {
        for kind in KINDS.iter().filter(|k| source.kinds.iter().any(|s| s == *k)) {
            let entry = format!("{}-{kind}", source.id);
            items.push(WallItem { name: format!("art/{entry}"), max: ART_MAX, source: Source::File(art_dir.join(&entry)) });
        }
    }
    for (name, path) in [(WALLPAPER, wallpaper), (SHELF, shelf)] {
        if let Some(path) = path {
            items.push(WallItem { name: name.into(), max: WALLPAPER_MAX, source: Source::File(path) });
        }
    }
    for (id, source) in tiles.into_iter().filter(|(id, _)| tile_id_ok(id)) {
        items.push(WallItem { name: format!("{TILE}{id}"), max: TILE_IMAGE_MAX, source });
    }
    items
}

/// Images gardées (dans la limite du zip) et bilan de celles qui ne tiennent pas. Une image absente
/// du disque n'est ni gardée ni signalée.
fn plan_wall<'a, 'b>(items: &'b [WallItem<'a>]) -> (Vec<&'b WallItem<'a>>, WallReport) {
    let mut budget = WALL_FILES_BUDGET;
    let mut kept = Vec::new();
    let mut report = WallReport::default();
    for item in items {
        let size = match &item.source {
            Source::File(p) => match fs::metadata(p) { Ok(m) if m.is_file() => m.len(), _ => continue },
            Source::Bytes(b) => b.len() as u64,
            Source::Size(n) => *n,
        };
        if size <= item.max && size <= budget {
            budget -= size;
            kept.push(item);
            continue;
        }
        match item.name.as_str() {
            WALLPAPER => report.wallpaper = true,
            SHELF => report.shelf = true,
            name => match name.strip_prefix(TILE) {
                Some(id) => report.tiles.push(id.to_string()),
                None => report.art += 1,
            },
        }
    }
    (kept, report)
}

fn wall_zip(items: &[WallItem]) -> Result<Option<Vec<u8>>, String> {
    let (kept, _) = plan_wall(items);
    let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let mut written = 0;
    for item in kept {
        let bytes = match &item.source {
            Source::File(p) => match fs::read(p) { Ok(b) => b, Err(_) => continue },
            Source::Bytes(b) => b.to_vec(),
            Source::Size(_) => continue,
        };
        // ce qui n'est pas une image reconnue ne part pas
        if crate::wallpaper::sniff(&bytes).is_none() {
            continue;
        }
        zip.start_file(item.name.as_str(), stored).map_err(|e| e.to_string())?;
        zip.write_all(&bytes).map_err(|e| e.to_string())?;
        written += 1;
    }
    let bytes = zip.finish().map_err(|e| e.to_string())?.into_inner();
    Ok((written > 0).then_some(bytes))
}

fn wall_sources(app: &tauri::AppHandle, wallpaper: bool, shelf: bool) -> Result<(Option<PathBuf>, Option<PathBuf>), String> {
    Ok((if wallpaper { crate::wallpaper::home_file(app)? } else { None }, if shelf { crate::wallpaper::collection_file(app)? } else { None }))
}

/// Fichiers d'un accueil partagé dans le mur (zip sans `home.json` : images des collections et des
/// cases Décoration, fond, étagères, images des cases Jeu), dans la limite d'iNetbox. `None` : rien à joindre.
pub(crate) fn wall_files(app: &tauri::AppHandle, art: &[ArtSource], wallpaper: bool, shelf: bool, tiles: &[(String, &[u8])]) -> Result<Option<Vec<u8>>, String> {
    let (home, shelf) = wall_sources(app, wallpaper, shelf)?;
    let tiles = tiles.iter().map(|(id, b)| (id.clone(), Source::Bytes(b))).collect();
    wall_zip(&wall_items(&art_dir(app), art, home, shelf, tiles))
}

/// Taille d'une image de case Jeu à joindre (bilan avant l'envoi).
#[derive(Deserialize)]
pub struct TileSize {
    id: String,
    size: u64,
}

/// Ce qui ne partirait pas si l'accueil était partagé maintenant dans le mur (montré avant l'envoi).
#[tauri::command]
pub async fn home_share_wall_check(app: tauri::AppHandle, art: Vec<ArtSource>, wallpaper: bool, shelf: bool, tiles: Vec<TileSize>) -> Result<WallReport, String> {
    let (home, shelf) = wall_sources(&app, wallpaper, shelf)?;
    let dir = art_dir(&app);
    blocking(move || {
        let tiles = tiles.into_iter().map(|t| (t.id, Source::Size(t.size))).collect();
        let items = wall_items(&dir, &art, home, shelf, tiles);
        Ok(plan_wall(&items).1)
    })
    .await
}

/// Remet dans leurs cases les images de cases Jeu jointes au zip du mur (`config.imageFile`), en data URL.
/// Image absente ou méconnaissable : la case montre sa jaquette.
fn inline_tiles<R: Read + Seek>(manifest: &mut serde_json::Value, mut files: Option<&mut zip::ZipArchive<R>>) {
    let Some(tiles) = manifest.get_mut("tiles").and_then(|t| t.as_array_mut()) else { return };
    for tile in tiles {
        let id = tile.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let Some(config) = tile.get_mut("config").and_then(|c| c.as_object_mut()) else { continue };
        if config.remove("imageFile").and_then(|v| v.as_bool()) != Some(true) || !tile_id_ok(&id) {
            continue;
        }
        let Some(zip) = files.as_deref_mut() else { continue };
        let Ok(Some(bytes)) = read_entry(zip, &format!("{TILE}{id}"), TILE_IMAGE_MAX) else { continue };
        let Some(kind) = crate::wallpaper::sniff(&bytes) else { continue };
        let mime = if kind == "jpg" { "jpeg" } else { kind };
        use base64::Engine;
        let data = base64::engine::general_purpose::STANDARD.encode(&bytes);
        config.insert("image".into(), serde_json::Value::String(format!("data:image/{mime};base64,{data}")));
    }
}

/// Nom d'entrée qu'un zip du mur peut apporter, et sa taille permise.
fn wall_entry(name: &str) -> Option<u64> {
    if name == WALLPAPER || name == SHELF {
        return Some(WALLPAPER_MAX);
    }
    let (id, kind) = name.strip_prefix("art/")?.split_once('-')?;
    (!id.is_empty() && id.len() <= 18 && id.bytes().all(|b| b.is_ascii_digit()) && KINDS.contains(&kind)).then_some(ART_MAX)
}

/// Archive `.ibxhome` d'un accueil du mur : sa description, et les images du zip joint (`files`) qui
/// sont bien ce qu'elles prétendent être. Le reste du zip est ignoré.
fn write_community(folder: &Path, name: &str, manifest: &str, files: Option<&[u8]>) -> Result<PathBuf, String> {
    fs::create_dir_all(folder).map_err(|e| format!("Dossier inaccessible : {e}"))?;
    let dest = folder.join(format!("{}.{EXT}", file_stem(name)));
    let file = fs::File::create(&dest).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipWriter::new(file);
    let packed = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let mut got = files.and_then(|b| zip::ZipArchive::new(std::io::Cursor::new(b)).ok());
    // images des cases Jeu remises dans la description, comme dans un fichier exporté
    let manifest = match serde_json::from_str::<serde_json::Value>(manifest) {
        Ok(mut value) => {
            inline_tiles(&mut value, got.as_mut());
            value.to_string()
        }
        Err(_) => manifest.to_string(),
    };
    zip.start_file(MANIFEST, packed).map_err(|e| e.to_string())?;
    zip.write_all(manifest.as_bytes()).map_err(|e| e.to_string())?;
    if let Some(mut got) = got {
        let names: Vec<String> = got.file_names().filter_map(|n| n.ok().map(|n| n.to_string())).collect();
        for entry in names {
            let Some(max) = wall_entry(&entry) else { continue };
            // entrée trop lourde ou illisible : l'accueil arrive sans elle
            let Ok(Some(bytes)) = read_entry(&mut got, &entry, max) else { continue };
            if crate::wallpaper::sniff(&bytes).is_none() {
                continue;
            }
            zip.start_file(entry, stored).map_err(|e| e.to_string())?;
            zip.write_all(&bytes).map_err(|e| e.to_string())?;
        }
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(dest)
}

fn open_archive(path: &Path) -> Result<zip::ZipArchive<fs::File>, String> {
    let file = fs::File::open(path).map_err(|e| format!("Fichier illisible : {e}"))?;
    zip::ZipArchive::new(file).map_err(|_| "Ce fichier n'est pas un accueil iBox.".to_string())
}

/// Une entrée de l'archive, lue en entier mais jamais au-delà de `max` (une entrée peut mentir sur sa taille).
fn read_entry<R: Read + Seek>(zip: &mut zip::ZipArchive<R>, name: &str, max: u64) -> Result<Option<Vec<u8>>, String> {
    let entry = match zip.by_name(name) {
        Ok(entry) => entry,
        Err(_) => return Ok(None),
    };
    if entry.is_dir() || entry.size() > max {
        return Err(format!("Fichier refusé : {name} est trop lourd."));
    }
    let mut bytes = Vec::new();
    entry.take(max + 1).read_to_end(&mut bytes).map_err(|e| format!("Fichier illisible ({name}) : {e}"))?;
    if bytes.len() as u64 > max {
        return Err(format!("Fichier refusé : {name} est trop lourd."));
    }
    Ok(Some(bytes))
}

fn read_archive(path: &Path) -> Result<ShareFile, String> {
    let mut zip = open_archive(path)?;
    let bytes = read_entry(&mut zip, MANIFEST, MANIFEST_MAX)?.ok_or("Ce fichier n'est pas un accueil iBox.")?;
    let manifest = String::from_utf8(bytes).map_err(|_| "Ce fichier n'est pas un accueil iBox.".to_string())?;
    let wallpaper = zip.by_name(WALLPAPER).is_ok();
    let shelf = zip.by_name(SHELF).is_ok();
    let music = music_entry(&zip).is_some();
    let games = crate::game_choices::read(&mut zip).filter(|m| !m.games.is_empty());
    Ok(ShareFile { manifest, wallpaper, shelf, music, games })
}

/// Ce qu'un import tire de l'archive en plus des images des collections.
struct Extracted {
    art: Vec<String>,
    wallpaper: Option<Vec<u8>>,
    shelf: Option<Vec<u8>>,
    /// extension et contenu de la musique des menus
    music: Option<(String, Vec<u8>)>,
}

/// Copie les images des collections créées (`art`) dans `art_dir`, et renvoie l'image de fond et la
/// musique si elles sont demandées et présentes. Ce qui n'est pas ce qu'il prétend être est laissé de côté.
fn extract(path: &Path, art_dir: &Path, art: &[ArtTarget], wallpaper: bool, shelf: bool, music: bool) -> Result<Extracted, String> {
    let mut zip = open_archive(path)?;
    let mut copied = Vec::new();
    for target in art {
        for kind in KINDS.iter().filter(|k| target.kinds.as_ref().map_or(true, |only| only.iter().any(|o| o.as_str() == **k))) {
            let Some(bytes) = read_entry(&mut zip, &format!("art/{}-{kind}", target.key), ART_MAX)? else { continue };
            if crate::wallpaper::sniff(&bytes).is_none() {
                continue;
            }
            fs::create_dir_all(art_dir).map_err(|e| e.to_string())?;
            let name = format!("{}-{kind}", target.id);
            fs::write(art_dir.join(&name), &bytes).map_err(|e| e.to_string())?;
            copied.push(name);
        }
    }
    let image = if wallpaper { read_entry(&mut zip, WALLPAPER, WALLPAPER_MAX)?.filter(|b| crate::wallpaper::sniff(b).is_some()) } else { None };
    let shelf = if shelf { read_entry(&mut zip, SHELF, WALLPAPER_MAX)?.filter(|b| crate::wallpaper::sniff(b).is_some()) } else { None };
    let sound = match music.then(|| music_entry(&zip)).flatten() {
        Some(entry) => read_entry(&mut zip, &entry, MUSIC_MAX)?
            .filter(|b| crate::menu_music::sniff(b))
            .map(|b| (entry[MUSIC.len()..].to_ascii_lowercase(), b)),
        None => None,
    };
    Ok(Extracted { art: copied, wallpaper: image, shelf, music: sound })
}

fn kept(dir: &Path, name: &str) -> Option<PathBuf> {
    ["png", "jpg", "webp", "gif"].iter().map(|e| dir.join(format!("{name}.{e}"))).find(|p| p.is_file())
}

fn kept_wallpaper(dir: &Path) -> Option<PathBuf> {
    kept(dir, BEFORE_WALLPAPER)
}

/// Garde l'accueil d'avant (`before`, écrit par l'interface) et, pour chaque image qui va être
/// remplacée (fond, étagères), l'image actuelle.
fn save_before(dir: &Path, before: &str, wallpaper: Option<&Path>, shelf: Option<&Path>) -> Result<(), String> {
    for (name, current) in [(BEFORE_WALLPAPER, wallpaper), (BEFORE_SHELF, shelf)] {
        while let Some(old) = kept(dir, name) {
            fs::remove_file(old).map_err(|e| e.to_string())?;
        }
        if let Some(current) = current {
            let ext = current.extension().and_then(|e| e.to_str()).unwrap_or("png");
            fs::copy(current, dir.join(format!("{name}.{ext}"))).map_err(|e| e.to_string())?;
        }
    }
    fs::write(dir.join(BEFORE), before).map_err(|e| e.to_string())
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

/// Dossier proposé pour les exports : `Documents/iBox/Home` (créé au premier export). Sur Android,
/// celui de la mémoire interne (`/storage/emulated/0/Documents/iBox/Home`), visible depuis un PC
/// branché en USB et des gestionnaires de fichiers ; le dossier « documents » de Tauri y serait privé.
#[tauri::command]
pub fn home_share_folder(app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(target_os = "android")]
    let docs = {
        let _ = &app;
        let storage = std::env::var("EXTERNAL_STORAGE").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "/storage/emulated/0".into());
        PathBuf::from(storage).join("Documents")
    };
    #[cfg(not(target_os = "android"))]
    let docs = app.path().document_dir().map_err(|e| e.to_string())?;
    Ok(docs.join("iBox").join("Home").to_string_lossy().into_owned())
}

/// Écrit l'accueil dans `folder` ; renvoie le chemin du fichier créé.
#[tauri::command]
pub async fn home_share_export(app: tauri::AppHandle, folder: String, name: String, manifest: String, art: Vec<ArtSource>, wallpaper: bool, shelf: Option<bool>, music: Option<String>, games: Option<bool>) -> Result<String, String> {
    let art_dir = art_dir(&app);
    let choices = if games.unwrap_or(false) { Some(GameSources::of(&app)) } else { None };
    let image = if wallpaper { crate::wallpaper::home_file(&app)? } else { None };
    let shelf = if shelf.unwrap_or(false) { crate::wallpaper::collection_file(&app)? } else { None };
    let sound = music_file(&app, music.as_deref());
    blocking(move || {
        let files = Attached { wallpaper: image.as_deref(), shelf: shelf.as_deref(), music: sound.as_deref() };
        let games = choices.map(|c| c.collect()).transpose()?;
        write_archive(Path::new(&folder), &name, &manifest, &art_dir, &art, files, games.as_ref()).map(|p| p.to_string_lossy().into_owned())
    })
    .await
}

/// Accueil partagé dans le mur d'iBox Community (description reçue d'iNetbox, `community_layout`) :
/// écrit dans un fichier `.ibxhome` sans images ni musique, qui s'importe ensuite comme n'importe quel accueil.
#[tauri::command]
pub async fn home_share_community(app: tauri::AppHandle, id: String, manifest: String) -> Result<String, String> {
    if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') { return Err("Accueil invalide.".into()); }
    if manifest.len() > 256 * 1024 || !serde_json::from_str::<serde_json::Value>(&manifest).is_ok_and(|v| v.is_object()) { return Err("Accueil invalide.".into()); }
    let dir = before_dir(&app)?.join("community");
    blocking(move || {
        // images, fond et étagères joints par l'auteur (iNetbox 0.26.0) ; sans eux, l'accueil arrive nu
        let files = crate::inetbox::share_files(&id).ok().flatten();
        // un seul accueil reçu gardé à la fois : le dossier ne grossit pas
        let _ = fs::remove_dir_all(&dir);
        write_community(&dir, &id, &manifest, files.as_deref()).map(|p| p.to_string_lossy().into_owned())
    })
    .await
}

/// Lit la description d'un fichier `.ibxhome`, sans rien changer.
#[tauri::command]
pub async fn home_share_read(path: String) -> Result<ShareFile, String> {
    blocking(move || read_archive(Path::new(&path))).await
}

/// Copie les images d'un accueil reçu (collections déjà créées par l'interface, fond). Avant tout
/// changement, l'accueil actuel est sauvegardé dans un fichier `.ibxhome` (`backup`) : si cette
/// sauvegarde échoue, rien n'est importé. Garde aussi de quoi revenir d'un geste à l'accueil d'avant.
#[tauri::command]
pub async fn home_share_apply(app: tauri::AppHandle, path: String, art: Vec<ArtTarget>, wallpaper: bool, shelf: Option<bool>, music: Option<bool>, before: String, backup: Backup) -> Result<Applied, String> {
    let art_dir = art_dir(&app);
    let keep = before_dir(&app)?;
    let backups = backups_dir(&app)?;
    let current = crate::wallpaper::home_file(&app)?;
    let current_shelf = crate::wallpaper::collection_file(&app)?;
    let current_music = music_file(&app, backup.music.as_deref());
    let music_dir = crate::menu_music::root(&app)?;
    blocking(move || {
        let mine = Attached {
            wallpaper: if backup.wallpaper { current.as_deref() } else { None },
            shelf: if backup.shelf { current_shelf.as_deref() } else { None },
            music: current_music.as_deref(),
        };
        let saved = write_archive(&backups, &backup.name, &backup.manifest, &art_dir, &backup.art, mine, None)
            .map_err(|e| format!("Sauvegarde de votre accueil impossible, rien n'a été importé : {e}"))?;
        prune(&backups, KEPT_BACKUPS);
        let got = extract(Path::new(&path), &art_dir, &art, wallpaper, shelf.unwrap_or(false), music.unwrap_or(false))?;
        save_before(
            &keep,
            &before,
            if got.wallpaper.is_some() { current.as_deref() } else { None },
            if got.shelf.is_some() { current_shelf.as_deref() } else { None },
        )?;
        if let Some(bytes) = &got.wallpaper {
            crate::wallpaper::home_store(&app, bytes)?;
        }
        if let Some(bytes) = &got.shelf {
            crate::wallpaper::collection_store(&app, bytes)?;
        }
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        // musique illisible : l'accueil est importé sans elle
        let sound = got.music.and_then(|(ext, bytes)| crate::menu_music::store_bytes(&music_dir, &ext, &bytes, stamp).ok());
        Ok(Applied { art: got.art, wallpaper: got.wallpaper.is_some(), shelf: got.shelf.is_some(), music: sound, backup: saved.to_string_lossy().into_owned() })
    })
    .await
}

/// Réécrit l'accueil d'avant le dernier import (l'interface y ajoute ce qu'elle n'apprend qu'après, comme
/// le nom de la musique copiée). Sans import gardé, rien n'est écrit.
#[tauri::command]
pub fn home_share_note_before(app: tauri::AppHandle, before: String) -> Result<(), String> {
    let path = before_dir(&app)?.join(BEFORE);
    if !path.is_file() || before.len() as u64 > MANIFEST_MAX {
        return Ok(());
    }
    fs::write(path, before).map_err(|e| e.to_string())
}

/// Dossier des sauvegardes automatiques du profil et nombre de fichiers qu'il contient.
#[tauri::command]
pub fn home_share_backups(app: tauri::AppHandle) -> Result<Backups, String> {
    let dir = backups_dir(&app)?;
    Ok(Backups { count: archives(&dir).len(), folder: dir.to_string_lossy().into_owned() })
}

/// L'accueil d'avant le dernier import, s'il est gardé.
#[tauri::command]
pub fn home_share_before(app: tauri::AppHandle) -> Result<Option<String>, String> {
    Ok(fs::read_to_string(before_dir(&app)?.join(BEFORE)).ok())
}

/// Remet l'image de fond d'avant l'import, si elle avait été remplacée. Vrai si c'est le cas.
#[tauri::command]
pub fn home_share_restore(app: tauri::AppHandle) -> Result<bool, String> {
    let Some(kept) = kept_wallpaper(&before_dir(&app)?) else { return Ok(false) };
    let bytes = fs::read(kept).map_err(|e| e.to_string())?;
    crate::wallpaper::home_store(&app, &bytes)?;
    Ok(true)
}

/// Remet l'image des étagères de Ma collection d'avant l'import, si elle avait été remplacée. Vrai si c'est le cas.
#[tauri::command]
pub fn home_share_restore_shelf(app: tauri::AppHandle) -> Result<bool, String> {
    let Some(old) = kept(&before_dir(&app)?, BEFORE_SHELF) else { return Ok(false) };
    let bytes = fs::read(old).map_err(|e| e.to_string())?;
    crate::wallpaper::collection_store(&app, &bytes)?;
    Ok(true)
}

/// Oublie l'accueil d'avant (après un retour réussi).
#[tauri::command]
pub fn home_share_forget(app: tauri::AppHandle) -> Result<(), String> {
    let dir = before_dir(&app)?;
    let _ = fs::remove_file(dir.join(BEFORE));
    for name in [BEFORE_WALLPAPER, BEFORE_SHELF] {
        while let Some(old) = kept(&dir, name) {
            fs::remove_file(old).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Montre un fichier `.ibxhome` exporté dans le gestionnaire de fichiers.
#[tauri::command]
pub fn home_share_reveal(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.is_file() || p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case(EXT)) != Some(true) {
        return Err("Fichier introuvable.".into());
    }
    crate::shell::reveal(p)
}

// ——— Choix des jeux (images et manuels choisis à la main, `game_choices.rs`) ———

/// Où lire les choix des jeux de ce PC.
struct GameSources {
    db: PathBuf,
    media: PathBuf,
    manuals: PathBuf,
}

impl GameSources {
    fn of(app: &tauri::AppHandle) -> Self {
        Self {
            db: app.state::<crate::library::commands::LibraryState>().db_path().to_path_buf(),
            media: app.state::<crate::metadata::commands::MetadataState>().media.root(),
            manuals: app.state::<crate::manuals::commands::ManualState>().store().root(),
        }
    }

    fn collect(&self) -> Result<crate::game_choices::Collected, String> {
        let conn = crate::db::open(&self.db).map_err(|e| e.to_string())?;
        crate::game_choices::collect(&conn, &self.media, &self.manuals).map_err(|e| e.to_string())
    }
}

/// Ce qu'un export joindrait si les choix des jeux sont inclus.
#[tauri::command]
pub async fn home_share_games_summary(app: tauri::AppHandle) -> Result<crate::game_choices::Summary, String> {
    let sources = GameSources::of(&app);
    blocking(move || sources.collect().map(|c| crate::game_choices::summary(&c))).await
}

/// Applique les choix des jeux d'un accueil reçu aux jeux retrouvés ici (`targets`, trouvés par
/// l'interface). `replace` : remplacer aussi les images et manuels déjà choisis sur cet appareil.
#[tauri::command]
pub async fn home_share_apply_games(
    app: tauri::AppHandle,
    path: String,
    targets: Vec<crate::game_choices::Target>,
    replace: bool,
    options: crate::manuals::ManualOptions,
) -> Result<crate::game_choices::Report, String> {
    let sources = GameSources::of(&app);
    let app2 = app.clone();
    let report = blocking(move || {
        let conn = crate::db::open(&sources.db).map_err(|e| e.to_string())?;
        let meta = app2.state::<crate::metadata::commands::MetadataState>();
        let manuals = app2.state::<crate::manuals::commands::ManualState>();
        let stores = crate::game_choices::Stores { media: &meta.media, manuals: manuals.store(), http: &meta.http, manual_options: &options };
        let mut zip = open_archive(Path::new(&path))?;
        crate::game_choices::apply(&conn, &mut zip, &stores, &targets, replace).map_err(|e| e.to_string())
    })
    .await?;
    use tauri::Emitter;
    let _ = app.emit("manual://changed", -1);
    Ok(report)
}

// ——— Profils d'accueil (« Profils » de la personnalisation) ———
// Accueils gardés par iBox, un fichier `.ibxhome` chacun, propres au joueur : le sien, ceux reçus
// d'autres joueurs. Passer de l'un à l'autre est un import (`home_share_apply`).

fn profiles_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let d = crate::profile::scoped_dir(&app.path().app_data_dir().map_err(|e| e.to_string())?.join("home-profiles"));
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

/// `path` est un fichier `.ibxhome` rangé directement dans `dir` (jamais ailleurs sur le PC).
fn inside(dir: &Path, path: &Path) -> bool {
    let is_home = path.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case(EXT)) == Some(true);
    match (dir.canonicalize(), path.canonicalize()) {
        (Ok(dir), Ok(file)) => is_home && file.is_file() && file.parent() == Some(dir.as_path()),
        _ => false,
    }
}

#[derive(Serialize)]
pub struct ProfileFile {
    path: String,
    /// `home.json` tel quel : c'est l'interface qui le valide
    manifest: String,
}

/// Dossier des profils d'accueil du joueur (pour y exporter).
#[tauri::command]
pub fn home_profiles_folder(app: tauri::AppHandle) -> Result<String, String> {
    Ok(profiles_dir(&app)?.to_string_lossy().into_owned())
}

/// Profils d'accueil gardés ; un fichier illisible est ignoré.
#[tauri::command]
pub async fn home_profiles_list(app: tauri::AppHandle) -> Result<Vec<ProfileFile>, String> {
    let dir = profiles_dir(&app)?;
    blocking(move || {
        Ok(archives(&dir)
            .into_iter()
            .filter_map(|p| read_archive(&p).ok().map(|f| ProfileFile { path: p.to_string_lossy().into_owned(), manifest: f.manifest }))
            .collect())
    })
    .await
}

/// Garde un accueil importé parmi les profils (copie du fichier) ; renvoie le chemin de la copie.
#[tauri::command]
pub async fn home_profile_keep(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let dir = profiles_dir(&app)?;
    blocking(move || {
        let src = Path::new(&path);
        if inside(&dir, src) {
            return Ok(path);
        }
        read_archive(src)?;
        let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("Accueil");
        let dest = free_path(&dir, &file_stem(stem));
        copy_without_games(src, &dest)?;
        Ok(dest.to_string_lossy().into_owned())
    })
    .await
}

/// Copie un accueil reçu dans les profils, sans les choix des jeux (`games.json`, images et PDF
/// joints) : ils sont appliqués une fois à l'import, un profil n'a pas à garder des centaines de Mo.
fn copy_without_games(src: &Path, dest: &Path) -> Result<(), String> {
    let mut zip = open_archive(src)?;
    let has_games = zip.file_names().any(|n| n.is_ok_and(|n| crate::game_choices::is_entry(&n)));
    if !has_games {
        return fs::copy(src, dest).map(|_| ()).map_err(|e| e.to_string());
    }
    let tmp = dest.with_extension(format!("{EXT}.part"));
    let mut build = || -> Result<(), String> {
        let mut out = zip::ZipWriter::new(fs::File::create(&tmp).map_err(|e| e.to_string())?);
        for i in 0..zip.len() {
            let entry = zip.by_index_raw(i).map_err(|e| e.to_string())?;
            if crate::game_choices::is_entry(&entry.name().map_err(|e| e.to_string())?) {
                continue;
            }
            out.raw_copy_file(entry).map_err(|e| e.to_string())?;
        }
        out.finish().map_err(|e| e.to_string())?;
        Ok(())
    };
    if let Err(e) = build().and_then(|_| fs::rename(&tmp, dest).map_err(|e| e.to_string())) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(())
}

/// Supprime un profil d'accueil (seulement un fichier du dossier des profils).
#[tauri::command]
pub fn home_profile_delete(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let dir = profiles_dir(&app)?;
    if !inside(&dir, Path::new(&path)) {
        return Err("Profil introuvable.".into());
    }
    fs::remove_file(&path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn profil_seulement_dans_son_dossier() {
        let base = std::env::temp_dir().join(format!("ibox-profils-{}", std::process::id()));
        let dir = base.join("home-profiles");
        fs::create_dir_all(&dir).unwrap();
        let mine = dir.join("Mon accueil.ibxhome");
        let other = base.join("Ailleurs.ibxhome");
        let text = dir.join("note.txt");
        for f in [&mine, &other, &text] {
            fs::write(f, b"x").unwrap();
        }
        assert!(super::inside(&dir, &mine));
        assert!(!super::inside(&dir, &other), "fichier hors du dossier des profils");
        assert!(!super::inside(&dir, &text), "pas un accueil");
        assert!(!super::inside(&dir, &dir.join("..").join("Ailleurs.ibxhome")), "remontée de dossier");
        assert!(!super::inside(&dir, &dir.join("absent.ibxhome")));
        let _ = fs::remove_dir_all(&base);
    }


    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];
    const GIF: &[u8] = b"GIF89a-anime";

    fn source(id: i64, kinds: &[&str]) -> ArtSource {
        ArtSource { id, kinds: kinds.iter().map(|k| k.to_string()).collect() }
    }

    #[test]
    fn accueil_du_mur_avec_ses_images() {
        let tmp = tempfile::tempdir().unwrap();
        let art = tmp.path().join("art");
        fs::create_dir_all(&art).unwrap();
        fs::write(art.join("5-icon"), GIF).unwrap();
        fs::write(art.join("7-logo"), b"pas une image").unwrap();
        let fond = tmp.path().join("fond.png");
        fs::write(&fond, PNG).unwrap();
        let tuile: &[u8] = GIF;
        let items = wall_items(&art, &[source(5, &["icon"]), source(7, &["logo"])], Some(fond.clone()), None, vec![("zelda".into(), Source::Bytes(tuile)), ("../x".into(), Source::Bytes(tuile))]);
        let files = wall_zip(&items).unwrap().expect("des images à joindre");
        assert!(files.starts_with(b"PK\x03\x04"));
        assert!(wall_zip(&wall_items(&art, &[source(9, &["hero"])], None, None, vec![])).unwrap().is_none(), "rien à joindre");

        // à la réception : le GIF et le fond arrivent tels quels, rien d'autre n'entre
        let manifest = r#"{"format":1,"tiles":[{"id":"zelda","config":{"visual":"image","imageFile":true}},{"id":"mario","config":{"imageFile":true}}]}"#;
        let dest = write_community(&tmp.path().join("recu"), "08c285ac-e055-49bc-a2de-02ff7a3864e2", manifest, Some(&files)).unwrap();
        let file = read_archive(&dest).unwrap();
        // l'image de la case Jeu revient dans la description ; sans image jointe, la marque disparaît
        let home: serde_json::Value = serde_json::from_str(&file.manifest).unwrap();
        assert!(home["tiles"][0]["config"]["image"].as_str().unwrap().starts_with("data:image/gif;base64,"));
        assert!(home["tiles"][0]["config"].get("imageFile").is_none());
        assert!(home["tiles"][1]["config"].get("image").is_none());
        assert!(home["tiles"][1]["config"].get("imageFile").is_none());
        assert!(file.wallpaper);
        assert!(!file.shelf);
        let back = tmp.path().join("ici");
        let got = extract(&dest, &back, &[ArtTarget { key: 5, id: 42, kinds: None }], true, false, false).unwrap();
        assert_eq!(got.art, vec!["42-icon".to_string()]);
        assert_eq!(fs::read(back.join("42-icon")).unwrap(), GIF);
        assert_eq!(got.wallpaper.as_deref(), Some(PNG));
        // zip absent ou abîmé : l'accueil arrive sans ses images
        let nu = write_community(&tmp.path().join("nu"), "x", r#"{"format":1}"#, Some(b"PK pas un zip")).unwrap();
        assert!(!read_archive(&nu).unwrap().wallpaper);
    }

    #[test]
    fn bilan_de_ce_qui_ne_part_pas() {
        let tmp = tempfile::tempdir().unwrap();
        let art = tmp.path().join("art");
        fs::create_dir_all(&art).unwrap();
        fs::write(art.join("5-icon"), GIF).unwrap();
        let lourd = WALL_FILES_BUDGET - 1000;
        let items = wall_items(&art, &[source(5, &["icon"]), source(6, &["logo"])], None, None, vec![
            ("a".into(), Source::Size(lourd)),
            ("b".into(), Source::Size(5000)),
            ("c".into(), Source::Size(TILE_IMAGE_MAX + 1)),
        ]);
        let (kept, report) = plan_wall(&items);
        // l'image absente du disque (6-logo) n'est pas signalée ; « a » et « c » dépassent la limite d'une image de case
        assert_eq!(kept.len(), 2);
        assert_eq!(report, WallReport { art: 0, wallpaper: false, shelf: false, tiles: vec!["a".into(), "c".into()] });
    }

    #[test]
    fn noms_permis_dans_le_zip_du_mur() {
        assert!(wall_entry("art/12-icon").is_some());
        assert!(wall_entry("wallpaper").is_some());
        assert!(wall_entry("shelf").is_some());
        for nom in ["art/../x-icon", "art/12-cover", "art/-icon", "home.json", "music.mp3", "art/1a-logo", "games.json"] {
            assert!(wall_entry(nom).is_none(), "{nom}");
        }
    }

    #[test]
    fn nom_de_fichier_sur() {
        assert_eq!(file_stem("Mon accueil"), "Mon accueil");
        assert_eq!(file_stem("  ../..\\C:\\Windows?  "), "C Windows");
        assert_eq!(file_stem("a/b:c*d"), "a b c d");
        assert_eq!(file_stem("..."), "iBox");
        assert_eq!(file_stem("Zelda の accueil."), "Zelda の accueil");
        assert_eq!(file_stem(&"x".repeat(200)).chars().count(), 60);
    }

    #[test]
    fn aller_retour_complet() {
        let tmp = tempfile::tempdir().unwrap();
        let art = tmp.path().join("auteur");
        fs::create_dir_all(&art).unwrap();
        fs::write(art.join("4-logo"), PNG).unwrap();
        fs::write(art.join("7-icon"), GIF).unwrap();
        fs::write(art.join("7-hero"), b"pas une image").unwrap();
        let wall = tmp.path().join("home.png");
        fs::write(&wall, PNG).unwrap();
        let shelf = tmp.path().join("shelf.gif");
        fs::write(&shelf, GIF).unwrap();
        let song = tmp.path().join("1-air.ogg");
        fs::write(&song, b"OggS\x00son").unwrap();
        let out = tmp.path().join("exports");

        let file = write_archive(&out, "Mon accueil", "{\"format\":1}", &art, &[source(4, &["logo", "hero"]), source(7, &["icon", "hero"]), source(9, &["logo"])], Attached { wallpaper: Some(&wall), shelf: Some(&shelf), music: Some(&song) }, None).unwrap();
        assert_eq!(file.file_name().unwrap(), "Mon accueil.ibxhome");
        // un second export du même nom n'écrase pas le premier
        let again = write_archive(&out, "Mon accueil", "{}", &art, &[], Attached::default(), None).unwrap();
        assert_eq!(again.file_name().unwrap(), "Mon accueil (2).ibxhome");
        assert!(!out.join("Mon accueil.ibxhome.part").exists());

        let read = read_archive(&file).unwrap();
        assert_eq!(read.manifest, "{\"format\":1}");
        assert!(read.wallpaper);
        assert!(read.music);
        assert!(read.shelf);
        assert!(!read_archive(&again).unwrap().wallpaper);
        assert!(!read_archive(&again).unwrap().music);

        let here = tmp.path().join("ici");
        let got = extract(&file, &here, &[ArtTarget { key: 4, id: 20, kinds: None }, ArtTarget { key: 7, id: 21, kinds: Some(vec!["icon".into()]) }, ArtTarget { key: 9, id: 22, kinds: None }], true, true, true).unwrap();
        let (copied, image) = (got.art, got.wallpaper);
        assert_eq!(got.music, Some(("ogg".to_string(), b"OggS\x00son".to_vec())));
        assert_eq!(copied, vec!["20-logo".to_string(), "21-icon".to_string()]);
        assert_eq!(fs::read(here.join("20-logo")).unwrap(), PNG);
        assert_eq!(fs::read(here.join("21-icon")).unwrap(), GIF);
        assert!(!here.join("21-hero").exists());
        assert_eq!(image.as_deref(), Some(PNG));
        // fond et musique non demandés : ils ne sont pas lus
        let skipped = extract(&file, &here, &[], false, false, false).unwrap();
        assert!(skipped.wallpaper.is_none() && skipped.shelf.is_none() && skipped.music.is_none());
        // collection reprise : seulement les images demandées (son logo à elle reste)
        let only = extract(&file, &here, &[ArtTarget { key: 4, id: 30, kinds: Some(vec!["hero".into()]) }], false, false, false).unwrap();
        assert!(only.art.is_empty() && !here.join("30-logo").exists());
    }

    #[test]
    fn refuse_ce_qui_n_est_pas_un_accueil() {
        let tmp = tempfile::tempdir().unwrap();
        let text = tmp.path().join("faux.ibxhome");
        fs::write(&text, "bonjour").unwrap();
        assert!(read_archive(&text).is_err());
        // une archive sans home.json (un pack de thème, par exemple)
        let pack = tmp.path().join("pack.ibxhome");
        let mut zip = zip::ZipWriter::new(fs::File::create(&pack).unwrap());
        zip.start_file("pack.json", zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(b"{}").unwrap();
        zip.finish().unwrap();
        assert!(read_archive(&pack).is_err());
        assert!(read_archive(&tmp.path().join("absent.ibxhome")).is_err());
    }

    #[test]
    fn image_deguisee_ecartee_a_l_import() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("piege.ibxhome");
        let mut zip = zip::ZipWriter::new(fs::File::create(&file).unwrap());
        let opt = zip::write::SimpleFileOptions::default();
        zip.start_file(MANIFEST, opt).unwrap();
        zip.write_all(b"{}").unwrap();
        zip.start_file("art/1-icon", opt).unwrap();
        zip.write_all(b"MZ programme").unwrap();
        zip.start_file(WALLPAPER, opt).unwrap();
        zip.write_all(b"<svg onload=alert(1)>").unwrap();
        zip.start_file("music.mp3", opt).unwrap();
        zip.write_all(b"MZ programme").unwrap();
        zip.finish().unwrap();
        let here = tmp.path().join("ici");
        let got = extract(&file, &here, &[ArtTarget { key: 1, id: 5, kinds: None }], true, true, true).unwrap();
        assert!(got.art.is_empty());
        assert!(got.wallpaper.is_none());
        assert!(got.music.is_none());
        assert!(!here.join("5-icon").exists());
    }

    #[test]
    fn sauvegardes_les_plus_recentes_gardees() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("backups");
        let art = tmp.path().join("art");
        for n in 1..=7 {
            let file = write_archive(&dir, &format!("Sauvegarde {n}"), "{}", &art, &[], Attached::default(), None).unwrap();
            // dates de modification distinctes, de la plus ancienne (1) à la plus récente (7)
            let when = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000 + n * 60);
            fs::File::options().write(true).open(&file).unwrap().set_modified(when).unwrap();
        }
        fs::write(dir.join("notes.txt"), "autre fichier").unwrap();
        assert_eq!(archives(&dir).len(), 7);
        prune(&dir, 5);
        let left: Vec<String> = archives(&dir).iter().map(|p| p.file_stem().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(left, vec!["Sauvegarde 7", "Sauvegarde 6", "Sauvegarde 5", "Sauvegarde 4", "Sauvegarde 3"]);
        // un fichier qui n'est pas une sauvegarde n'est jamais retiré
        assert!(dir.join("notes.txt").exists());
    }

    #[test]
    fn accueil_d_avant_garde_puis_remplace() {
        let tmp = tempfile::tempdir().unwrap();
        let wall = tmp.path().join("home.gif");
        fs::write(&wall, GIF).unwrap();
        let dir = tmp.path().join("avant");
        fs::create_dir_all(&dir).unwrap();
        save_before(&dir, "{\"at\":1}", Some(&wall), None).unwrap();
        assert_eq!(fs::read(kept_wallpaper(&dir).unwrap()).unwrap(), GIF);
        assert_eq!(fs::read_to_string(dir.join(BEFORE)).unwrap(), "{\"at\":1}");
        // import suivant sans remplacement du fond : l'ancienne image gardée n'a plus lieu d'être
        save_before(&dir, "{\"at\":2}", None, None).unwrap();
        assert!(kept_wallpaper(&dir).is_none());
        assert_eq!(fs::read_to_string(dir.join(BEFORE)).unwrap(), "{\"at\":2}");
    }

    #[test]
    fn profil_garde_sans_les_choix_des_jeux() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("a.ibxhome");
        let mut zip = zip::ZipWriter::new(fs::File::create(&src).unwrap());
        let o = zip::write::SimpleFileOptions::default();
        for name in [MANIFEST, "art/1-logo", crate::game_choices::ENTRY, "games/0-manual"] {
            zip.start_file(name, o).unwrap();
            zip.write_all(b"x").unwrap();
        }
        zip.finish().unwrap();
        let dest = dir.path().join("b.ibxhome");
        copy_without_games(&src, &dest).unwrap();
        let kept = open_archive(&dest).unwrap();
        let mut names: Vec<_> = kept.file_names().map(|n| n.unwrap().to_string()).collect();
        names.sort();
        assert_eq!(names, ["art/1-logo", MANIFEST]);
    }
}
