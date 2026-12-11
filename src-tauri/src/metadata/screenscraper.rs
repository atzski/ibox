//! ScreenScraper (api.screenscraper.fr, API v2) : images de la vraie boîte, en complément de
//! GameTDB et LaunchBox. Tranche (`box-2D-side`), dos (`box-2D-back`), texture complète de la
//! boîte (`box-texture` : dos | tranche | face) et face (`box-2D`) quand elle manque.
//!
//! - Identifiants développeur, compte du joueur, systèmes : `manuals::screenscraper` (communs aux
//!   manuels). Sans identifiants compilés, la source est absente, sans erreur.
//! - Toutes les requêtes passent par `gate` : un seul fil, quotas renvoyés par l'API (`ssuser`),
//!   recul après 429, 430 ou 431.
//! - Les réponses sont gardées en base (`ss_cache`, 30 jours), **sans les identifiants** : les
//!   adresses de médias renvoyées par l'API les portent ; on les retire avant de garder quoi que ce
//!   soit et on ne les remet qu'au moment du téléchargement, dans la partie native.

use super::http::{encode_segment, Http};
use super::matching::{name_key, similarity};
use super::{MediaKind, MetaError, Result};
use crate::manuals::screenscraper::{account, auth, explain, system_id, API};
use crate::scanner::Region;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub use crate::manuals::screenscraper::available;

pub const PROVIDER: &str = "screenscraper";
/// Durée de vie d'une réponse gardée (trouvée ou non).
const CACHE_DAYS: f64 = 30.0;
/// Images plafonnées comme pour les autres sources.
const MAX_BYTES: usize = super::media::MAX_IMAGE_BYTES;

/// Type de média ScreenScraper d'une image de boîte iBox.
pub fn media_type(kind: MediaKind) -> Option<&'static str> {
    Some(match kind {
        MediaKind::Front => "box-2D",
        MediaKind::Spine => "box-2D-side",
        MediaKind::Back => "box-2D-back",
        MediaKind::Full => "box-texture",
        _ => return None,
    })
}

/// Fiche de jeu réduite à ce qu'iBox garde : identifiant et médias de boîte, adresses nettoyées.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Jeu {
    pub id: String,
    pub medias: Vec<Media>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Media {
    #[serde(rename = "type")]
    pub kind: String,
    pub region: Option<String>,
    /// adresse sans identifiants (`clean_url`)
    pub url: String,
}

impl Media {
    /// Référence enregistrée avec l'image : jamais l'adresse (elle porterait les identifiants).
    pub fn reference(&self, game_id: &str) -> String {
        format!("screenscraper://{game_id}/{}/{}", self.kind, self.region.as_deref().unwrap_or(""))
    }
}

/// Paramètres d'identification retirés de toute adresse gardée.
const SECRET_PARAMS: [&str; 5] = ["devid", "devpassword", "ssid", "sspassword", "softname"];

/// Adresse de média sans identifiants ; `None` si ce n'est pas une adresse ScreenScraper sûre.
pub fn clean_url(raw: &str) -> Option<String> {
    let mut u = reqwest::Url::parse(raw).ok()?;
    if !allowed_host(&u) {
        return None;
    }
    let kept: Vec<(String, String)> = u.query_pairs().filter(|(k, _)| !SECRET_PARAMS.contains(&k.as_ref()) && k != "output").map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
    u.set_query(None);
    if !kept.is_empty() {
        u.query_pairs_mut().extend_pairs(kept);
    }
    Some(u.to_string())
}

fn allowed_host(u: &reqwest::Url) -> bool {
    u.scheme() == "https" && u.host_str().is_some_and(|h| h == "screenscraper.fr" || h.ends_with(".screenscraper.fr"))
}

/// Médias de boîte d'une fiche `jeu` de l'API.
pub fn parse_jeu(jeu: &Value) -> Option<Jeu> {
    let id = jeu["id"].as_str().map(str::to_string).or(jeu["id"].as_u64().map(|n| n.to_string()))?;
    let wanted = [MediaKind::Front, MediaKind::Spine, MediaKind::Back, MediaKind::Full].map(|k| media_type(k).unwrap_or_default());
    let medias = jeu["medias"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            let kind = m["type"].as_str()?;
            if !wanted.contains(&kind) {
                return None;
            }
            Some(Media { kind: kind.to_string(), region: m["region"].as_str().filter(|r| !r.is_empty()).map(str::to_string), url: clean_url(m["url"].as_str()?)? })
        })
        .collect();
    Some(Jeu { id, medias })
}

/// Régions ScreenScraper dans l'ordre de préférence (région choisie, langue française d'abord
/// pour une interface en français ; « wor » : monde ; « ss » : sans région).
pub fn region_order(pref: Region, french: bool) -> Vec<&'static str> {
    let mut out: Vec<&'static str> = Vec::new();
    match pref {
        Region::Pal => {
            if french {
                out.push("fr");
            }
            out.extend(["eu", "wor", "uk", "fr", "de", "sp", "es", "it", "nl", "au", "us"]);
        }
        Region::NtscU => out.extend(["us", "wor", "ca", "eu", "uk", "au"]),
        Region::NtscJ => out.extend(["jp", "wor", "us", "eu"]),
    }
    out.extend(["pt", "br", "kr", "cn", "tw", "jp", "ss"]);
    let mut seen = std::collections::HashSet::new();
    out.retain(|r| seen.insert(*r));
    out
}

/// Meilleur média d'un type selon la région préférée (sans région : en dernier).
pub fn pick<'a>(jeu: &'a Jeu, kind: MediaKind, order: &[&str]) -> Option<&'a Media> {
    let t = media_type(kind)?;
    jeu.medias
        .iter()
        .filter(|m| m.kind == t)
        .min_by_key(|m| m.region.as_deref().and_then(|r| order.iter().position(|x| *x == r)).unwrap_or(order.len()))
}

/// Ce que la bibliothèque sait du jeu.
pub struct Lookup<'a> {
    pub platform: &'a str,
    pub title: &'a str,
    pub file_name: Option<&'a str>,
    pub size: Option<i64>,
    pub crc32: Option<&'a str>,
    pub serial: Option<&'a str>,
}

/// Fiche du jeu : empreinte du fichier (CRC et taille) ou numéro de série, sinon nom quasi
/// identique sur la même console. Réponses gardées 30 jours, y compris « introuvable ».
pub fn find(http: &Http, conn: &Connection, l: &Lookup) -> Result<Option<Jeu>> {
    let Some(system) = system_id(l.platform).filter(|_| l.platform != "pc") else { return Ok(None) };
    ensure_cache(conn)?;
    let base = auth(account().as_ref())?;

    // 1. le fichier : empreinte et taille (l'API demande au moins une empreinte avec la taille)
    let by_file = match (l.crc32, l.serial) {
        (Some(crc), _) if l.size.is_some_and(|s| s > 0) => Some(format!("crc:{system}:{crc}:{}", l.size.unwrap_or(0))),
        (_, Some(serial)) if !serial.is_empty() => Some(format!("serial:{system}:{serial}")),
        _ => None,
    };
    if let Some(key) = by_file {
        let hit = cached(conn, &key)?;
        let jeu = match hit {
            Some(j) => j,
            None => {
                let mut url = format!("{API}/jeuInfos.php?{base}&systemeid={system}&romtype=rom");
                if let Some(n) = l.file_name {
                    url.push_str(&format!("&romnom={}", encode_segment(n)));
                }
                if let Some(s) = l.size.filter(|s| *s > 0) {
                    url.push_str(&format!("&romtaille={s}"));
                }
                if let Some(c) = l.crc32 {
                    url.push_str(&format!("&crc={}", encode_segment(c)));
                }
                if let Some(s) = l.serial.filter(|s| !s.is_empty()) {
                    url.push_str(&format!("&serialnum={}", encode_segment(s)));
                }
                let found = match gate::json(http, &url, "les images ScreenScraper") {
                    Ok(v) => parse_jeu(&v["response"]["jeu"]),
                    // 400 : requête refusée sans empreinte (numéro de série seul) ; 404 : inconnu
                    Err(MetaError::Http { status: 400 | 404, .. }) => None,
                    Err(e) => return Err(explain(e)),
                };
                store(conn, &key, found.as_ref())?;
                found
            }
        };
        if jeu.is_some() {
            return Ok(jeu);
        }
    }

    // 2. le nom, seulement s'il est quasi identique
    let want = name_key(l.title);
    if want.is_empty() {
        return Ok(None);
    }
    let key = format!("title:{system}:{want}");
    if let Some(hit) = cached(conn, &key)? {
        return Ok(hit);
    }
    let url = format!("{API}/jeuRecherche.php?{base}&systemeid={system}&recherche={}", encode_segment(l.title));
    let found = match gate::json(http, &url, "les images ScreenScraper") {
        Ok(v) => match best_by_name(&v, &want) {
            Some(j) if j["medias"].is_array() => parse_jeu(j),
            Some(j) => {
                let id = j["id"].as_str().map(str::to_string).or(j["id"].as_u64().map(|n| n.to_string())).unwrap_or_default();
                let url = format!("{API}/jeuInfos.php?{base}&systemeid={system}&gameid={}", encode_segment(&id));
                match gate::json(http, &url, "les images ScreenScraper") {
                    Ok(v) => parse_jeu(&v["response"]["jeu"]),
                    Err(MetaError::Http { status: 404, .. }) => None,
                    Err(e) => return Err(explain(e)),
                }
            }
            None => None,
        },
        Err(MetaError::Http { status: 404, .. }) => None,
        Err(e) => return Err(explain(e)),
    };
    store(conn, &key, found.as_ref())?;
    Ok(found)
}

/// Résultat de recherche au nom quasi identique (≥ 0,86), à nom égal celui qui a des images de boîte.
pub fn best_by_name<'a>(v: &'a Value, want: &str) -> Option<&'a Value> {
    v["response"]["jeux"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|j| !j["id"].is_null() && j["id"].as_str() != Some("0"))
        .map(|j| {
            let s = j["noms"].as_array().into_iter().flatten().filter_map(|n| n["text"].as_str()).map(|n| similarity(want, &name_key(n))).fold(0.0f32, f32::max);
            let boxes = j["medias"].as_array().is_some_and(|m| m.iter().any(|x| x["type"].as_str().is_some_and(|t| t.starts_with("box-"))));
            (s, boxes, j)
        })
        .filter(|(s, ..)| *s >= 0.86)
        .max_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)))
        .map(|(_, _, j)| j)
}

/// Télécharge un média (identifiants remis ici seulement).
pub fn download(http: &Http, media: &Media) -> Result<Vec<u8>> {
    let u = reqwest::Url::parse(&media.url).map_err(|_| MetaError::ForbiddenUrl("ScreenScraper".into()))?;
    if !allowed_host(&u) {
        return Err(MetaError::ForbiddenUrl("ScreenScraper".into()));
    }
    let sep = if u.query().is_some() { '&' } else { '?' };
    let url = format!("{}{sep}{}", media.url, auth(account().as_ref())?);
    gate::bytes(http, &url, MAX_BYTES, "une image ScreenScraper").map_err(explain)
}

/// Vignettes au plus par type d'image dans « Images du jeu » (une requête chacune).
const THUMBS: usize = 4;

/// Propositions pour la fenêtre « Images du jeu » : médias du type demandé, région préférée
/// d'abord, avec une vignette réduite par l'API (`maxwidth`, `maxheight`) et transmise en
/// `data:` : l'interface ne voit jamais d'adresse portant les identifiants. Le choix revient
/// par l'adresse nettoyée (`Media::url`) et passe par `download`.
pub fn candidates(http: &Http, conn: &Connection, l: &Lookup, kind: MediaKind, order: &[&str]) -> Result<Vec<(Media, String, String)>> {
    let Some(t) = media_type(kind) else { return Ok(Vec::new()) };
    let Some(jeu) = find(http, conn, l)? else { return Ok(Vec::new()) };
    let mut list: Vec<&Media> = jeu.medias.iter().filter(|m| m.kind == t).collect();
    list.sort_by_key(|m| m.region.as_deref().and_then(|r| order.iter().position(|x| *x == r)).unwrap_or(order.len()));
    let mut out = Vec::new();
    for m in list.into_iter().take(THUMBS) {
        let small = Media { url: format!("{}&maxwidth=320&maxheight=320&outputformat=jpg", m.url), ..m.clone() };
        let bytes = match download(http, &small) {
            Ok(b) => b,
            Err(MetaError::Http { status: 429 | 430 | 431, .. }) => break,
            Err(_) => continue,
        };
        // « NOMEDIA » ou page d'erreur : pas une image
        let mime = match bytes.get(..4) {
            Some([0xFF, 0xD8, ..]) => "image/jpeg",
            Some([0x89, b'P', b'N', b'G']) => "image/png",
            _ => continue,
        };
        use base64::Engine;
        let thumb = format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes));
        out.push((m.clone(), thumb, m.reference(&jeu.id)));
    }
    Ok(out)
}

/// Média d'une adresse nettoyée reçue de l'interface (choix dans « Images du jeu »).
pub fn media_from_url(url: &str) -> Option<Media> {
    let u = reqwest::Url::parse(url).ok()?;
    if !allowed_host(&u) || u.query_pairs().any(|(k, _)| SECRET_PARAMS.contains(&k.as_ref())) {
        return None;
    }
    let media = u.query_pairs().find(|(k, _)| k == "media")?.1.into_owned();
    let (kind, region) = match media.split_once('(') {
        Some((k, r)) => (k.to_string(), Some(r.trim_end_matches(')').to_string()).filter(|r| !r.is_empty())),
        None => (media, None),
    };
    Some(Media { kind, region, url: u.to_string() })
}

fn ensure_cache(conn: &Connection) -> Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS ss_cache (key TEXT PRIMARY KEY, fetched_at TEXT NOT NULL, body TEXT NOT NULL)")?;
    Ok(())
}

/// `Some(None)` : gardé comme introuvable ; `None` : rien de récent.
fn cached(conn: &Connection, key: &str) -> Result<Option<Option<Jeu>>> {
    let body: Option<String> = conn
        .query_row("SELECT body FROM ss_cache WHERE key = ?1 AND julianday('now') - julianday(fetched_at) < ?2", params![key, CACHE_DAYS], |r| r.get(0))
        .optional()?;
    Ok(body.map(|b| serde_json::from_str::<Option<Jeu>>(&b).ok().flatten()))
}

fn store(conn: &Connection, key: &str, jeu: Option<&Jeu>) -> Result<()> {
    let body = serde_json::to_string(&jeu).unwrap_or_else(|_| "null".into());
    conn.execute(
        "INSERT INTO ss_cache (key, fetched_at, body) VALUES (?1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), ?2)
         ON CONFLICT(key) DO UPDATE SET fetched_at = excluded.fetched_at, body = excluded.body",
        params![key, body],
    )?;
    Ok(())
}

/// Respect du service : un seul fil, quotas par minute et par jour lus dans `ssuser`, recul après
/// un refus. Commun aux manuels et aux images.
pub mod gate {
    use super::super::http::Http;
    use super::super::{MetaError, Result};
    use serde_json::Value;
    use std::collections::VecDeque;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    /// Avant la première réponse : prudence (l'API renvoie ensuite les vraies limites).
    const DEFAULT_PER_MIN: u32 = 20;
    /// Attente la plus longue pour une place dans la minute ; au-delà, on renonce pour cette fois.
    const MAX_WAIT: Duration = Duration::from_secs(20);

    #[derive(Debug)]
    pub struct Quota {
        recent: VecDeque<Instant>,
        pub per_min: u32,
        pub per_day: Option<u32>,
        pub today: u32,
        pub ko_per_day: Option<u32>,
        pub ko_today: u32,
        pub max_threads: u32,
        blocked_until: Option<Instant>,
        backoff: Duration,
    }

    impl Default for Quota {
        fn default() -> Self {
            Self { recent: VecDeque::new(), per_min: DEFAULT_PER_MIN, per_day: None, today: 0, ko_per_day: None, ko_today: 0, max_threads: 1, blocked_until: None, backoff: Duration::ZERO }
        }
    }

    fn num(v: &Value) -> Option<u32> {
        v.as_u64().map(|n| n as u32).or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
    }

    impl Quota {
        /// Limites et compteurs renvoyés par l'API (`response.ssuser`).
        pub fn learn(&mut self, u: &Value) {
            if u.is_null() {
                return;
            }
            // la documentation écrit « maxrequestsperdmin », les réponses « maxrequestspermin »
            if let Some(n) = num(&u["maxrequestspermin"]).or_else(|| num(&u["maxrequestsperdmin"])).filter(|n| *n > 0) {
                self.per_min = n;
            }
            if let Some(n) = num(&u["maxrequestsperday"]).filter(|n| *n > 0) {
                self.per_day = Some(n);
            }
            if let Some(n) = num(&u["requeststoday"]) {
                self.today = n;
            }
            if let Some(n) = num(&u["maxrequestskoperday"]).filter(|n| *n > 0) {
                self.ko_per_day = Some(n);
            }
            if let Some(n) = num(&u["requestskotoday"]) {
                self.ko_today = n;
            }
            if let Some(n) = num(&u["maxthreads"]).filter(|n| *n > 0) {
                self.max_threads = n;
            }
        }

        /// Peut-on appeler maintenant ? `Ok(attente)` ou `Err(())` : pas avant plus tard.
        pub fn admit(&mut self, now: Instant) -> std::result::Result<Duration, ()> {
            if self.blocked_until.is_some_and(|t| now < t) {
                return Err(());
            }
            if self.per_day.is_some_and(|max| self.today >= max) || self.ko_per_day.is_some_and(|max| self.ko_today >= max) {
                return Err(());
            }
            while self.recent.front().is_some_and(|t| now.duration_since(*t) >= Duration::from_secs(60)) {
                self.recent.pop_front();
            }
            if self.recent.len() as u32 >= self.per_min {
                let oldest = *self.recent.front().unwrap_or(&now);
                let wait = Duration::from_secs(60).saturating_sub(now.duration_since(oldest));
                return if wait > MAX_WAIT { Err(()) } else { Ok(wait) };
            }
            Ok(Duration::ZERO)
        }

        pub fn sent(&mut self, at: Instant) {
            self.recent.push_back(at);
            self.today = self.today.saturating_add(1);
        }

        /// Réponse reçue : succès, introuvable ou refus (recul).
        pub fn outcome(&mut self, status: Option<u16>, now: Instant) {
            match status {
                None => self.backoff = Duration::ZERO,
                Some(404) => self.ko_today = self.ko_today.saturating_add(1),
                // trop de fils ou de requêtes par minute : recul croissant (30 s → 10 min)
                Some(429) => {
                    self.backoff = (self.backoff * 2).clamp(Duration::from_secs(30), Duration::from_secs(600));
                    self.blocked_until = Some(now + self.backoff);
                }
                // quota du jour dépassé (430) ou trop de fichiers inconnus (431) : demain
                Some(430 | 431) => self.blocked_until = Some(now + Duration::from_secs(12 * 3600)),
                // serveur saturé ou fermé
                Some(401 | 423 | 502 | 503) => self.blocked_until = Some(now + Duration::from_secs(300)),
                Some(_) => {}
            }
        }
    }

    static QUOTA: Mutex<Option<Quota>> = Mutex::new(None);
    /// Un seul appel à la fois, quel que soit le nombre de fils accordé.
    static ONE: Mutex<()> = Mutex::new(());

    fn with<T>(f: impl FnOnce(&mut Quota) -> T) -> T {
        let mut g = QUOTA.lock().unwrap_or_else(|e| e.into_inner());
        f(g.get_or_insert_with(Quota::default))
    }

    fn call<T>(what: &str, run: impl FnOnce() -> Result<T>) -> Result<T> {
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        let wait = with(|q| q.admit(Instant::now())).map_err(|_| MetaError::Http { status: 429, what: what.to_string() })?;
        if !wait.is_zero() {
            std::thread::sleep(wait);
        }
        with(|q| q.sent(Instant::now()));
        let out = run();
        let status = match &out {
            Ok(_) => None,
            Err(MetaError::Http { status, .. }) => Some(*status),
            Err(_) => Some(0),
        };
        with(|q| q.outcome(status, Instant::now()));
        out
    }

    /// Réponse JSON d'un point de l'API ; les limites du compte sont relues à chaque réponse.
    pub fn json(http: &Http, url: &str, what: &str) -> Result<Value> {
        let v: Value = call(what, || http.json(url, None, what))?;
        with(|q| q.learn(&v["response"]["ssuser"]));
        Ok(v)
    }

    pub fn bytes(http: &Http, url: &str, max: usize, what: &str) -> Result<Vec<u8>> {
        call(what, || http.bytes(url, max, what))
    }

    /// Le service est en recul (quota ou saturation) : inutile de le solliciter maintenant.
    pub fn resting() -> bool {
        with(|q| q.blocked_until.is_some_and(|t| Instant::now() < t))
    }
}

#[cfg(test)]
mod tests {
    use super::gate::Quota;
    use super::*;
    use std::time::{Duration, Instant};

    /// Vraies réponses de l'API (11/12/2026), réduites : identifiants remplacés par « REDACTED »,
    /// `ssuser` limité aux quotas, fiche limitée à l'identifiant, aux noms et aux médias.
    /// Wii : Super Mario Galaxy par numéro de série ; Mega Drive : Sonic 2 par CRC et taille.
    const WII: &str = include_str!("testdata/screenscraper_jeuinfos_wii.json");
    const MD: &str = include_str!("testdata/screenscraper_jeuinfos_megadrive.json");
    const RECHERCHE: &str = include_str!("testdata/screenscraper_recherche.json");

    fn jeu_of(raw: &str) -> Jeu {
        let v: Value = serde_json::from_str(raw).unwrap();
        parse_jeu(&v["response"]["jeu"]).unwrap()
    }

    #[test]
    fn medias_de_boite_sans_identifiants() {
        for (raw, id) in [(WII, "8708"), (MD, "3")] {
            let jeu = jeu_of(raw);
            assert_eq!(jeu.id, id);
            // seuls les médias de boîte utiles (pas box-3D, support-*, captures, vidéos…)
            let kinds: std::collections::BTreeSet<&str> = jeu.medias.iter().map(|m| m.kind.as_str()).collect();
            assert_eq!(kinds.into_iter().collect::<Vec<_>>(), ["box-2D", "box-2D-back", "box-2D-side", "box-texture"]);
            for m in &jeu.medias {
                for secret in ["devid", "devpassword", "ssid", "sspassword", "softname", "REDACTED"] {
                    assert!(!m.url.contains(secret), "{}", m.url);
                }
                assert!(m.url.starts_with("https://neoclone.screenscraper.fr/api2/mediaJeu.php?"), "{}", m.url);
                assert!(m.url.contains("media="), "{}", m.url);
            }
        }
    }

    #[test]
    fn region_preferee_et_types() {
        let wii = jeu_of(WII);
        let fr = region_order(Region::Pal, true);
        assert_eq!(pick(&wii, MediaKind::Spine, &fr).unwrap().region.as_deref(), Some("fr"));
        assert_eq!(pick(&wii, MediaKind::Full, &fr).unwrap().region.as_deref(), Some("fr"));
        let pal = region_order(Region::Pal, false);
        assert_eq!(pick(&wii, MediaKind::Back, &pal).unwrap().region.as_deref(), Some("eu"));
        let us = region_order(Region::NtscU, false);
        assert_eq!(pick(&wii, MediaKind::Spine, &us).unwrap().region.as_deref(), Some("us"));
        let jp = region_order(Region::NtscJ, false);
        assert_eq!(pick(&wii, MediaKind::Front, &jp).unwrap().region.as_deref(), Some("jp"));
        assert!(pick(&wii, MediaKind::Disc, &fr).is_none());
        assert_eq!(pick(&wii, MediaKind::Spine, &fr).unwrap().reference(&wii.id), "screenscraper://8708/box-2D-side/fr");
        // Sonic 2 n'a pas de boîte française : Europe
        let md = jeu_of(MD);
        assert_eq!(pick(&md, MediaKind::Spine, &fr).unwrap().region.as_deref(), Some("eu"));
    }

    #[test]
    fn adresses_refusees_hors_screenscraper() {
        assert!(clean_url("https://evil.example/api2/mediaJeu.php?devid=a").is_none());
        assert!(clean_url("http://neoclone.screenscraper.fr/api2/mediaJeu.php").is_none());
        let u = clean_url("https://neoclone.screenscraper.fr/api2/mediaJeu.php?devid=a&devpassword=b&softname=c&ssid=d&sspassword=e&systemeid=16&jeuid=3354&media=box-2D-side(fr)").unwrap();
        assert_eq!(u, "https://neoclone.screenscraper.fr/api2/mediaJeu.php?systemeid=16&jeuid=3354&media=box-2D-side%28fr%29");
    }

    #[test]
    fn choix_de_la_fenetre_images() {
        let wii = jeu_of(WII);
        let m = pick(&wii, MediaKind::Spine, &region_order(Region::Pal, true)).unwrap();
        let back = media_from_url(&m.url).unwrap();
        assert_eq!(back, *m);
        assert!(media_from_url("https://neoclone.screenscraper.fr/api2/mediaJeu.php?devid=x&media=box-2D(eu)").is_none());
        assert!(media_from_url("https://example.com/api2/mediaJeu.php?media=box-2D(eu)").is_none());
    }

    #[test]
    fn recherche_par_nom_quasi_identique() {
        let v: Value = serde_json::from_str(RECHERCHE).unwrap();
        let j = best_by_name(&v, &name_key("Super Mario Galaxy")).unwrap();
        assert_eq!(j["id"].as_str(), Some("8708"));
        let j = best_by_name(&v, &name_key("Super Mario Galaxy 2")).unwrap();
        assert_eq!(j["id"].as_str(), Some("8703"));
        assert!(best_by_name(&v, &name_key("Zelda")).is_none());
    }

    #[test]
    fn cache_sans_identifiants_et_negatif() {
        let conn = Connection::open_in_memory().unwrap();
        ensure_cache(&conn).unwrap();
        let jeu = jeu_of(WII);
        store(&conn, "crc:16:ABC:1", Some(&jeu)).unwrap();
        store(&conn, "title:16:inconnu", None).unwrap();
        assert_eq!(cached(&conn, "crc:16:ABC:1").unwrap(), Some(Some(jeu)));
        assert_eq!(cached(&conn, "title:16:inconnu").unwrap(), Some(None));
        assert_eq!(cached(&conn, "absent").unwrap(), None);
        let all: String = conn.query_row("SELECT group_concat(body) FROM ss_cache", [], |r| r.get(0)).unwrap();
        assert!(!all.contains("REDACTED") && !all.contains("devid"));
    }

    #[test]
    fn quotas_lus_dans_la_reponse() {
        let v: Value = serde_json::from_str(WII).unwrap();
        let mut q = Quota::default();
        q.learn(&v["response"]["ssuser"]);
        // valeurs du compte développeur ce jour-là (chaînes dans la réponse)
        assert_eq!((q.per_min, q.per_day, q.today, q.ko_per_day, q.max_threads), (3072, Some(10000), 150, Some(1000), 1));
        // mêmes règles sur des limites basses
        q.learn(&serde_json::json!({"maxrequestspermin": "2", "maxrequestsperday": "3", "requeststoday": "1"}));
        let t = Instant::now();
        assert_eq!(q.admit(t), Ok(Duration::ZERO));
        q.sent(t);
        assert_eq!(q.admit(t), Ok(Duration::ZERO));
        q.sent(t);
        // quota du jour atteint (3)
        assert_eq!(q.admit(t), Err(()));
        q.per_day = Some(100);
        // deux requêtes dans la minute : attendre la libération de la plus ancienne
        assert_eq!(q.admit(t + Duration::from_secs(50)), Ok(Duration::from_secs(10)));
        assert_eq!(q.admit(t + Duration::from_secs(61)), Ok(Duration::ZERO));
    }

    #[test]
    fn recul_apres_refus() {
        let mut q = Quota::default();
        let t = Instant::now();
        q.outcome(Some(429), t);
        assert_eq!(q.admit(t + Duration::from_secs(10)), Err(()));
        assert_eq!(q.admit(t + Duration::from_secs(31)), Ok(Duration::ZERO));
        q.outcome(Some(429), t);
        assert_eq!(q.admit(t + Duration::from_secs(45)), Err(()), "recul doublé");
        q.outcome(None, t);
        q.outcome(Some(430), t);
        assert_eq!(q.admit(t + Duration::from_secs(3600)), Err(()), "quota du jour : demain");
        assert_eq!(q.admit(t + Duration::from_secs(13 * 3600)), Ok(Duration::ZERO));
    }
}
