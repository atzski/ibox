//! Listes de compatibilité publiques des émulateurs PS5 (et PS4) : KytyPS5 et SharpEmu.
//!
//! Elles servent à la recommandation par jeu (pastille « ! » de la fiche) et au résumé de la fiche
//! console. Règles (docs/NEXTGEN.md §3.3) :
//! - deux adresses fixes, rien d'autre (ni redirection) ;
//! - téléchargées au plus une fois par jour, gardées dans les données d'iBox, dernière copie
//!   utilisée hors ligne ;
//! - tailles bornées, contenu validé : identifiant de titre bien formé, état connu, système connu ;
//!   tout le reste est écarté.
//!
//! Échelle commune (table explicite des libellés) : 4 Jouable, 3 En jeu, 2 Menu, 1 Logo,
//! 0 Ne démarre pas.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const KYTY_URL: &str = "https://kytyps5.github.io/data/compatibility.json";
/// Archive du dépôt du site de SharpEmu (rapports `src/content/compat/<os>/<titleId>.md`) : le site
/// ne publie pas de JSON (vérifié le 2026-11-30).
pub const SHARP_URL: &str = "https://codeload.github.com/sharpemu/sharpemu-site/tar.gz/refs/heads/main";
const HOSTS: [&str; 2] = ["kytyps5.github.io", "codeload.github.com"];

const KYTY_MAX: usize = 4 * 1024 * 1024;
const SHARP_MAX: usize = 16 * 1024 * 1024;
/// Contenu décompressé lu au plus dans l'archive de SharpEmu.
const SHARP_UNPACKED_MAX: u64 = 64 * 1024 * 1024;
const REPORT_MAX: u64 = 32 * 1024;
const MAX_GAMES: usize = 20_000;
const DAY: Duration = Duration::from_secs(24 * 3600);

/// État d'un jeu pour un système.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    /// 0 à 4 (voir l'échelle en tête de fichier).
    pub level: u8,
    pub reports: u32,
    /// Version de l'émulateur essayée (texte de la liste, court).
    pub tested: Option<String>,
    /// Date du rapport (AAAA-MM-JJ), quand la liste la donne.
    pub date: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameCompat {
    pub windows: Option<Report>,
    pub linux: Option<Report>,
    /// Tous systèmes confondus (KytyPS5 en donne un ; sinon le meilleur des deux).
    pub any: Option<Report>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompatList {
    /// Paquet du catalogue : kytyps5 | sharpemu.
    pub source: String,
    /// Date de la copie (ISO 8601), None si jamais téléchargée.
    pub fetched_at: Option<String>,
    /// Page publique de la liste (lien « liste officielle »).
    pub page: String,
    pub games: BTreeMap<String, GameCompat>,
}

/// Libellés de KytyPS5 (et variantes vues sur d'autres listes) → niveau.
pub fn kyty_level(status: &str) -> Option<u8> {
    match status.trim().to_ascii_lowercase().replace(['-', '_', ' '], "").as_str() {
        "playable" | "perfect" => Some(4),
        "ingame" => Some(3),
        "mainmenu" | "menus" | "menu" => Some(2),
        "logo" | "intro" | "boots" => Some(1),
        "doesntboot" | "nothing" | "noboot" => Some(0),
        _ => None,
    }
}

/// Libellés de SharpEmu (`src/lib/compat.ts` : nothing, boots, menus, ingame, playable).
pub fn sharp_level(status: &str) -> Option<u8> {
    match status.trim() {
        "playable" => Some(4),
        "ingame" => Some(3),
        "menus" => Some(2),
        "boots" => Some(1),
        "nothing" => Some(0),
        _ => None,
    }
}

fn short(s: Option<&str>) -> Option<String> {
    s.map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(80).collect())
}

/// Date « AAAA-MM-JJ » trouvée dans un texte (« KytyPS5-2026-11-01-d5b70d8 »).
fn date_in(s: &str) -> Option<String> {
    let b = s.as_bytes();
    (0..b.len().saturating_sub(9)).find_map(|i| {
        let w = s.get(i..i + 10)?;
        let ok = w.bytes().enumerate().all(|(j, c)| if j == 4 || j == 7 { c == b'-' } else { c.is_ascii_digit() });
        ok.then(|| w.to_string())
    })
}

/// `compatibility.json` de KytyPS5.
pub fn parse_kyty(bytes: &[u8]) -> Option<BTreeMap<String, GameCompat>> {
    let v: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    let o = v.as_object()?;
    let mut out = BTreeMap::new();
    for (id, entry) in o.iter().take(MAX_GAMES) {
        if !crate::scanner::folder_game::valid_title_id(id) {
            continue;
        }
        let report = |e: &serde_json::Value| -> Option<Report> {
            let level = kyty_level(e.get("status")?.as_str()?)?;
            let reports = e.get("reports").and_then(|r| r.as_u64()).unwrap_or(1).clamp(1, 100_000) as u32;
            let tested = short(e.get("version").and_then(|x| x.as_str()));
            let date = tested.as_deref().and_then(date_in);
            Some(Report { level, reports, tested, date })
        };
        let platforms = entry.get("platforms");
        let g = GameCompat {
            windows: platforms.and_then(|p| p.get("windows")).and_then(report),
            linux: platforms.and_then(|p| p.get("linux")).and_then(report),
            any: report(entry).map(|mut r| {
                // la version essayée de l'ensemble est dans le commentaire (« tested on … »)
                if r.tested.is_none() {
                    r.tested = entry.get("comment").and_then(|c| c.as_str()).and_then(|c| c.split("tested on ").nth(1)).and_then(|t| short(Some(t)));
                    r.date = r.tested.as_deref().and_then(date_in);
                }
                r
            }),
        };
        if g.windows.is_some() || g.linux.is_some() || g.any.is_some() {
            out.insert(id.clone(), g);
        }
    }
    Some(out)
}

/// En-tête YAML d'un rapport de SharpEmu → (titleId, système, rapport).
pub fn parse_sharp_report(text: &str) -> Option<(String, String, Report)> {
    let mut lines = text.lines();
    if lines.next()?.trim() != "---" {
        return None;
    }
    let mut fields: BTreeMap<String, String> = BTreeMap::new();
    for l in lines {
        if l.trim() == "---" {
            break;
        }
        if let Some((k, v)) = l.split_once(':') {
            fields.insert(k.trim().to_string(), v.trim().trim_matches('"').to_string());
        }
    }
    let id = fields.get("titleId").filter(|t| crate::scanner::folder_game::valid_title_id(t))?.clone();
    let os = fields.get("os").filter(|o| matches!(o.as_str(), "windows" | "linux" | "macos"))?.clone();
    let level = sharp_level(fields.get("status")?)?;
    let date = fields.get("testedDate").filter(|d| date_in(d).as_deref() == Some(d.as_str())).cloned();
    Some((id, os, Report { level, reports: 1, tested: short(fields.get("testedVersion").map(String::as_str)), date }))
}

/// Archive `.tar.gz` du site de SharpEmu : seuls les rapports Windows et Linux sont lus.
pub fn parse_sharp_archive(bytes: &[u8]) -> Option<BTreeMap<String, GameCompat>> {
    let gz = flate2::read::GzDecoder::new(bytes).take(SHARP_UNPACKED_MAX);
    let mut tar = tar::Archive::new(gz);
    let mut out: BTreeMap<String, GameCompat> = BTreeMap::new();
    for entry in tar.entries().ok()? {
        let Ok(mut entry) = entry else { break };
        if !entry.header().entry_type().is_file() || entry.size() > REPORT_MAX {
            continue;
        }
        let Ok(path) = entry.path().map(|p| p.to_string_lossy().replace('\\', "/")) else { continue };
        let Some(rest) = path.split_once("/src/content/compat/").map(|(_, r)| r.to_string()) else { continue };
        let mut parts = rest.split('/');
        let (Some(folder), Some(file), None) = (parts.next(), parts.next(), parts.next()) else { continue };
        if !matches!(folder, "windows" | "linux") || !file.ends_with(".md") {
            continue;
        }
        let mut text = String::new();
        if entry.read_to_string(&mut text).is_err() {
            continue;
        }
        let Some((id, os, report)) = parse_sharp_report(&text) else { continue };
        // le dossier et l'en-tête doivent dire le même système, et le fichier porter l'identifiant
        if os != folder || file.trim_end_matches(".md") != id || out.len() >= MAX_GAMES {
            continue;
        }
        let g = out.entry(id).or_default();
        match os.as_str() {
            "windows" => g.windows = Some(report),
            _ => g.linux = Some(report),
        }
    }
    for g in out.values_mut() {
        g.any = [&g.windows, &g.linux].into_iter().flatten().max_by_key(|r| r.level).cloned();
    }
    (!out.is_empty()).then_some(out)
}

// ——— Téléchargement et cache ———

fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .user_agent(concat!("iBox/", env!("CARGO_PKG_VERSION"), " (+https://github.com/atzski/ibox)"))
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(60))
        // adresses fixes : aucune redirection suivie
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())
}

fn fetch(http: &reqwest::blocking::Client, url: &str, max: usize) -> Result<Vec<u8>, String> {
    let parsed: reqwest::Url = url.parse().map_err(|_| "adresse invalide".to_string())?;
    if parsed.scheme() != "https" || !parsed.host_str().is_some_and(|h| HOSTS.contains(&h)) {
        return Err("adresse non autorisée".into());
    }
    let resp = http.get(parsed).send().map_err(|e| e.without_url().to_string())?;
    if !resp.status().is_success() {
        return Err(format!("réponse {}", resp.status().as_u16()));
    }
    if resp.content_length().is_some_and(|n| n as usize > max) {
        return Err("liste trop volumineuse".into());
    }
    let mut body = Vec::new();
    resp.take(max as u64 + 1).read_to_end(&mut body).map_err(|e| e.to_string())?;
    if body.len() > max {
        return Err("liste trop volumineuse".into());
    }
    Ok(body)
}

fn cache_file(dir: &Path, source: &str) -> PathBuf {
    dir.join(format!("{source}.json"))
}

fn load_cache(dir: &Path, source: &str) -> Option<CompatList> {
    let bytes = fs::read(cache_file(dir, source)).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn fresh(list: &CompatList, now: chrono_like::Now) -> bool {
    list.fetched_at.as_deref().and_then(chrono_like::parse).is_some_and(|t| now.0.saturating_sub(t) < DAY.as_secs())
}

/// Petite horloge : secondes Unix, et lecture des dates ISO écrites par `now_iso`.
mod chrono_like {
    #[derive(Clone, Copy)]
    pub struct Now(pub u64);
    pub fn now() -> Now {
        Now(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0))
    }
    /// « 2026-11-30T21:04:05Z » → secondes Unix (UTC).
    pub fn parse(s: &str) -> Option<u64> {
        let (date, time) = s.trim_end_matches('Z').split_once('T')?;
        let mut d = date.split('-').map(|p| p.parse::<i64>().ok());
        let (y, m, day) = (d.next()??, d.next()??, d.next()??);
        let mut t = time.split(':').map(|p| p.split('.').next().and_then(|x| x.parse::<i64>().ok()));
        let (h, mi, se) = (t.next()??, t.next()??, t.next().flatten().unwrap_or(0));
        // jours depuis 1970 (algorithme civil de Howard Hinnant)
        let y2 = if m <= 2 { y - 1 } else { y };
        let era = y2.div_euclid(400);
        let yoe = y2 - era * 400;
        let mp = (m + 9) % 12;
        let doy = (153 * mp + 2) / 5 + day - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        let days = era * 146_097 + doe - 719_468;
        u64::try_from(days * 86_400 + h * 3600 + mi * 60 + se).ok()
    }
}

fn refresh(http: &reqwest::blocking::Client, source: &str) -> Result<BTreeMap<String, GameCompat>, String> {
    match source {
        "kytyps5" => parse_kyty(&fetch(http, KYTY_URL, KYTY_MAX)?).ok_or_else(|| "liste de KytyPS5 illisible".into()),
        "sharpemu" => parse_sharp_archive(&fetch(http, SHARP_URL, SHARP_MAX)?).ok_or_else(|| "liste de SharpEmu illisible".into()),
        _ => Err("liste inconnue".into()),
    }
}

fn page_of(source: &str) -> &'static str {
    match source {
        "kytyps5" => "https://kytyps5.github.io/",
        _ => "https://sharpemu.app/compatibility/",
    }
}

/// Listes à jour (au plus un téléchargement par jour et par liste ; hors ligne, la dernière
/// copie ; jamais téléchargée et hors ligne : liste vide). Bloquant : hors du fil principal.
pub fn lists(dir: &Path) -> Vec<CompatList> {
    let _ = fs::create_dir_all(dir);
    let now = chrono_like::now();
    let http = client().ok();
    ["kytyps5", "sharpemu"]
        .iter()
        .map(|source| {
            let cached = load_cache(dir, source);
            if let Some(c) = cached.as_ref().filter(|c| fresh(c, now)) {
                return c.clone();
            }
            match http.as_ref().map(|h| refresh(h, source)) {
                Some(Ok(games)) => {
                    let list = CompatList { source: source.to_string(), fetched_at: Some(crate::library::now_iso()), page: page_of(source).into(), games };
                    if let Ok(json) = serde_json::to_vec(&list) {
                        // écriture atomique : un fichier à moitié écrit ne remplace jamais la copie
                        let tmp = dir.join(format!("{source}.json.tmp"));
                        if fs::write(&tmp, json).is_ok() {
                            let _ = fs::rename(&tmp, cache_file(dir, source));
                        }
                    }
                    list
                }
                _ => cached.unwrap_or_else(|| CompatList { source: source.to_string(), fetched_at: None, page: page_of(source).into(), games: BTreeMap::new() }),
            }
        })
        .collect()
}

/// Listes de compatibilité PS5/PS4 (arrière-plan : la fiche n'attend jamais le réseau).
#[tauri::command]
pub async fn compat_lists(app: tauri::AppHandle) -> Result<Vec<CompatList>, String> {
    use tauri::Manager;
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("compat");
    tauri::async_runtime::spawn_blocking(move || lists(&dir)).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const KYTY: &str = include_str!("fixtures/compat/kytyps5-extrait.json");

    #[test]
    fn table_des_libelles() {
        assert_eq!(["Playable", "InGame", "MainMenu", "Logo", "DoesntBoot"].map(kyty_level), [Some(4), Some(3), Some(2), Some(1), Some(0)]);
        assert_eq!(["playable", "ingame", "menus", "boots", "nothing"].map(sharp_level), [Some(4), Some(3), Some(2), Some(1), Some(0)]);
        assert_eq!(kyty_level("Broken?"), None);
        assert_eq!(sharp_level("InGame"), None, "SharpEmu écrit ses libellés en minuscules");
    }

    #[test]
    fn liste_kyty_extrait_reel() {
        let games = parse_kyty(KYTY.as_bytes()).unwrap();
        assert_eq!(games.len(), 6);
        let g = &games["PPSA01325"];
        assert_eq!(g.any.as_ref().map(|r| (r.level, r.reports)), Some((3, 3)));
        assert_eq!(g.windows.as_ref().map(|r| r.level), Some(3));
        assert_eq!(g.linux.as_ref().map(|r| r.level), Some(3));
        assert_eq!(g.windows.as_ref().and_then(|r| r.date.clone()).as_deref(), Some("2026-10-06"));
        assert_eq!(games["PPSA01289"].windows, None, "rapport Linux seulement");
        assert_eq!(games["PPSA01289"].linux.as_ref().map(|r| r.level), Some(3));
        assert!(games.values().any(|g| g.any.as_ref().is_some_and(|r| r.level == 0)));
        // valeurs inattendues écartées, JSON invalide refusé
        let odd = parse_kyty(br#"{"PPSA00001":{"status":"Whatever"},"../x":{"status":"InGame"},"PPSA00002":{"status":"InGame","reports":-4}}"#).unwrap();
        assert_eq!(odd.keys().collect::<Vec<_>>(), vec!["PPSA00002"]);
        assert_eq!(odd["PPSA00002"].any.as_ref().unwrap().reports, 1);
        assert!(parse_kyty(b"<html>").is_none());
        assert!(parse_kyty(b"[1]").is_none());
    }

    fn sharp_tar(files: &[(&str, &str)]) -> Vec<u8> {
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        {
            let mut b = tar::Builder::new(&mut gz);
            for (path, text) in files {
                let mut h = tar::Header::new_gnu();
                h.set_size(text.len() as u64);
                h.set_mode(0o644);
                h.set_path(path).unwrap();
                h.set_cksum();
                b.append(&h, text.as_bytes()).unwrap();
            }
            b.finish().unwrap();
        }
        gz.finish().unwrap()
    }

    #[test]
    fn liste_sharpemu_extraits_reels() {
        let ingame = include_str!("fixtures/compat/sharpemu-PPSA01317.md");
        let menus = include_str!("fixtures/compat/sharpemu-PPSA01968.md");
        let ps4 = include_str!("fixtures/compat/sharpemu-CUSA01760.md");
        let (id, os, r) = parse_sharp_report(menus).unwrap();
        assert_eq!((id.as_str(), os.as_str(), r.level, r.date.as_deref()), ("PPSA01968", "windows", 2, Some("2026-11-24")));
        let base = "sharpemu-site-main/src/content/compat";
        let tgz = sharp_tar(&[
            (&format!("{base}/windows/PPSA01317.md"), ingame),
            (&format!("{base}/windows/PPSA01968.md"), menus),
            (&format!("{base}/windows/CUSA01760.md"), ps4),
            // macOS ignoré ; fichier au mauvais nom ou au mauvais système écarté
            (&format!("{base}/macos/PPSA01317.md"), &ingame.replace("\"windows\"", "\"macos\"")),
            (&format!("{base}/windows/PPSA99999.md"), ingame),
            (&format!("{base}/linux/PPSA01968.md"), menus),
            ("sharpemu-site-main/README.md", "# site"),
        ]);
        let games = parse_sharp_archive(&tgz).unwrap();
        assert_eq!(games.keys().collect::<Vec<_>>(), vec!["CUSA01760", "PPSA01317", "PPSA01968"]);
        assert_eq!(games["PPSA01317"].windows.as_ref().map(|r| r.level), Some(3));
        assert_eq!(games["PPSA01317"].any.as_ref().map(|r| r.level), Some(3));
        assert_eq!(games["PPSA01968"].linux, None);
        assert!(parse_sharp_archive(b"pas une archive").is_none());
        assert!(parse_sharp_report("titleId: x").is_none());
        assert!(parse_sharp_report("---\ntitleId: \"PPSA01317\"\nstatus: \"great\"\nos: \"windows\"\n---").is_none());
    }

    #[test]
    fn cache_d_un_jour_et_hors_ligne() {
        let now = chrono_like::now();
        let iso = crate::library::now_iso();
        assert!(chrono_like::parse(&iso).is_some_and(|t| t.abs_diff(now.0) < 5), "{iso}");
        assert_eq!(chrono_like::parse("1970-01-02T00:00:00Z"), Some(86_400));
        let list = |at: Option<&str>| CompatList { source: "kytyps5".into(), fetched_at: at.map(str::to_string), page: String::new(), games: BTreeMap::new() };
        assert!(fresh(&list(Some(&iso)), now));
        assert!(!fresh(&list(Some("2020-01-01T00:00:00Z")), now));
        assert!(!fresh(&list(None), now));
        // copie gardée relue telle quelle
        let t = tempfile::tempdir().unwrap();
        let mut games = BTreeMap::new();
        games.insert("PPSA01325".to_string(), GameCompat { any: Some(Report { level: 3, reports: 2, tested: None, date: None }), ..Default::default() });
        let saved = CompatList { source: "kytyps5".into(), fetched_at: Some(iso.clone()), page: page_of("kytyps5").into(), games };
        fs::write(cache_file(t.path(), "kytyps5"), serde_json::to_vec(&saved).unwrap()).unwrap();
        assert_eq!(load_cache(t.path(), "kytyps5"), Some(saved));
        assert!(fetch(&client().unwrap(), "https://example.com/x.json", 10).unwrap_err().contains("non autorisée"));
        assert!(fetch(&client().unwrap(), "http://kytyps5.github.io/data/compatibility.json", 10).is_err());
    }

    /// Essai réel (réseau) : `cargo test --lib compat::tests::listes_reelles -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn listes_reelles() {
        let http = client().unwrap();
        let kyty = refresh(&http, "kytyps5").unwrap();
        let sharp = refresh(&http, "sharpemu").unwrap();
        println!("KytyPS5 : {} jeux, SharpEmu : {} jeux", kyty.len(), sharp.len());
        assert!(kyty.len() > 100 && sharp.len() > 20);
    }
}
