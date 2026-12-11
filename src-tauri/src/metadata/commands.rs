//! Commandes Tauri des métadonnées. Les opérations réseau tournent dans des
//! fils dédiés ; l'interface reste réactive.

use super::http::Http;
use super::job::{download_image, Job, JobProgress, JobSummary};
use super::matching::{decide, name_key, Decision};
use super::media::{MediaRow, MediaStore};
use super::{formats, gametdb, keys, launchbox, libretro_thumbs, steam_art, steamgriddb, Candidate, FetchOptions, MediaKind, MetaError};
use crate::library::commands::LibraryState;
use crate::db;
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

pub struct MetadataState {
    pub media: Arc<MediaStore>,
    pub http: Arc<Http>,
    running: AtomicBool,
    cancel: Arc<AtomicBool>,
    /// Base LaunchBox en cours de téléchargement pour la fenêtre « Images du jeu ».
    launchbox_loading: Arc<AtomicBool>,
    /// Ce téléchargement a échoué : pas de nouvel essai avant le prochain lancement d'iBox.
    launchbox_failed: Arc<AtomicBool>,
}

impl MetadataState {
    pub fn open(app: &AppHandle) -> Result<Self, String> {
        // dossier choisi dans les Paramètres (`storage`) ; s'il est introuvable (disque
        // débranché), iBox démarre quand même et le signale dans Images et données
        let dir = crate::storage::media_dir(&app.path().app_data_dir().map_err(|e| e.to_string())?);
        if let Err(e) = std::fs::create_dir_all(&dir) {
            eprintln!("iBox : dossier des images indisponible ({}) : {e}", dir.display());
        }
        Ok(Self {
            media: Arc::new(MediaStore::new(dir)),
            http: Arc::new(Http::new().map_err(|e| e.to_string())?),
            running: AtomicBool::new(false),
            cancel: Arc::new(AtomicBool::new(false)),
            launchbox_loading: Arc::new(AtomicBool::new(false)),
            launchbox_failed: Arc::new(AtomicBool::new(false)),
        })
    }
}

impl MetadataState {
    /// Prend le drapeau des récupérations (déplacement du stockage) ; faux s'il est déjà pris.
    pub fn claim(&self) -> bool {
        !self.running.swap(true, Ordering::SeqCst)
    }

    pub fn release(&self) {
        self.running.store(false, Ordering::SeqCst);
    }
}

type Res<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Exécute un travail bloquant avec sa propre connexion à la base.
async fn blocking<T: Send + 'static>(
    app: &AppHandle,
    f: impl FnOnce(&rusqlite::Connection, &MetadataState) -> Result<T, MetaError> + Send + 'static,
) -> Res<T> {
    let db_path = app.state::<LibraryState>().db_path().to_path_buf();
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db::open(&db_path).map_err(err)?;
        let state = app2.state::<MetadataState>();
        f(&conn, &state).map_err(err)
    })
    .await
    .map_err(|e| format!("Opération interrompue : {e}"))?
}

/// Récupère informations et images. Sans `game_ids` : seulement les jeux jamais traités.
/// Progression sur l'événement `meta://progress`.
#[tauri::command]
pub async fn metadata_fetch(
    app: AppHandle,
    game_ids: Option<Vec<i64>>,
    force: bool,
    refresh_refs: bool,
    options: FetchOptions,
) -> Res<JobSummary> {
    let state = app.state::<MetadataState>();
    if state.running.swap(true, Ordering::SeqCst) {
        return Err(MetaError::Busy.to_string());
    }
    state.cancel.store(false, Ordering::SeqCst);
    let emitter = app.clone();
    let result = blocking(&app, move |conn, st| {
        let job = Job { http: &st.http, store: &st.media, options: &options, force, refresh_refs, cancel: &st.cancel };
        job.run(conn, game_ids.as_deref(), |p: JobProgress| {
            let _ = emitter.emit("meta://progress", p);
        })
    })
    .await;
    app.state::<MetadataState>().running.store(false, Ordering::SeqCst);
    result
}

#[tauri::command]
pub fn metadata_cancel(state: State<MetadataState>) {
    state.cancel.store(true, Ordering::SeqCst);
}

/// Propositions du sélecteur d'images, pour un format (console) donné.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidatesPage {
    pub items: Vec<Candidate>,
    /// Console dont les jaquettes sont proposées (celle du jeu par défaut).
    pub format: String,
    /// Adresse de l'image trouvée par iBox (« Trouvée par iBox »), actuelle ou remplacée depuis.
    pub auto_url: Option<String>,
    /// Adresse d'origine de l'image actuelle, si elle vient d'une source.
    pub current_url: Option<String>,
    /// Sources qui n'ont pas répondu (les autres propositions restent affichées).
    pub notes: Vec<String>,
    /// La base LaunchBox (vraies boîtes) est en cours de téléchargement : la fenêtre
    /// redemande les propositions un peu plus tard.
    pub pending: bool,
}

/// Nom de source enregistré en base pour un fournisseur de propositions.
pub(crate) fn provider_id(provider: &str) -> &'static str {
    match provider {
        steamgriddb::PROVIDER => steamgriddb::PROVIDER,
        steam_art::PROVIDER => steam_art::PROVIDER,
        "iidb" => "iidb",
        "launchbox" => "launchbox",
        "gametdb" => "gametdb",
        super::screenscraper::PROVIDER => super::screenscraper::PROVIDER,
        _ => "libretro",
    }
}

/// Propositions d'images pour le sélecteur (de la plus adaptée à la moins adaptée). `format` :
/// console dont on veut la jaquette (celle du jeu si absent) ; `aspect` : largeur / hauteur
/// de la jaquette de cette console ; voir `formats.rs`.
#[tauri::command]
pub async fn media_candidates(
    app: AppHandle,
    game_id: i64,
    kind: MediaKind,
    options: FetchOptions,
    query: Option<String>,
    format: Option<String>,
    aspect: Option<f32>,
) -> Res<CandidatesPage> {
    let db_path = app.state::<LibraryState>().db_path().to_path_buf();
    blocking(&app, move |conn, st| {
        let pref = options.preferred_region();
        // un dos personnalisé peut venir d'une jaquette SteamGridDB (en attendant le vrai)
        let sg_kind = if kind == MediaKind::Back { MediaKind::Front } else { kind };
        let as_kind = |mut list: Vec<Candidate>| {
            for c in &mut list {
                c.kind = kind;
            }
            list
        };
        let (platform, title, serial, path): (String, String, Option<String>, String) = conn.query_row(
            "SELECT g.platform_id, g.title, g.serial, COALESCE(m.path, '') FROM games g
             LEFT JOIN game_files m ON m.game_id = g.id AND m.role = 'main' WHERE g.id = ?1",
            [game_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
        let format = format
            .map(|f| f.trim().to_ascii_lowercase())
            .filter(|f| !f.is_empty() && f.len() <= 24 && f.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
            .unwrap_or_else(|| platform.clone());
        let own = format == platform;
        let plan = formats::plan(&platform, &format, kind);
        // recherche libre : autre nom, ou lien d'une page SteamGridDB
        let query = query.as_deref().map(str::trim).filter(|q| !q.is_empty()).map(str::to_string);
        let wanted = query.clone().unwrap_or_else(|| formats::title_for_format(&title, &platform, &format));
        let mut notes: Vec<String> = Vec::new();

        // l'image trouvée par iBox (actuelle, ou remplacée depuis par un choix)
        let auto = match query {
            Some(_) => None,
            None => match st.media.auto_origin(conn, game_id, kind)?.filter(|(_, url)| steamgriddb::allowed_image_host(url)) {
                Some((source, url)) => {
                    // console de la boîte d'origine, quand la source la connaît (LaunchBox)
                    let console = launchbox::games_of_images(conn, std::slice::from_ref(&url))?.into_iter().next().map(|g| g.2);
                    Some(Candidate { provider: provider_id(&source), kind, thumb: url.clone(), url, label: String::new(), width: None, height: None, score: 1.0, source_game: None, console, variant: None })
                }
                None => None,
            },
        };
        let auto_url = auto.as_ref().map(|c| c.url.clone());
        let current_url = st.media.current_ref(conn, game_id, kind)?;

        // iiDB (clé de l'utilisateur) : galerie du jeu reconnu, toutes consoles
        let mut iidb = Vec::new();
        if plan.iidb && query.is_none() && keys::has(crate::assets::iidb::KEY) {
            match crate::assets::games::iidb_candidates(conn, game_id, kind) {
                Ok(list) => iidb = list,
                Err(e) => notes.push(format!("Galerie des illustrations : {e}")),
            }
        }

        // base LaunchBox jamais lue (première fois, ou vidée par une mise à jour d'iBox) : elle
        // se télécharge à part (≈ 110 Mo), les autres sources répondent tout de suite
        // (une base de plus de 30 jours se rafraîchit de la même façon, sans faire attendre)
        let mut pending = false;
        let lb_state = if options.uses("launchbox") && plan.launchbox { launchbox::index_state(conn)? } else { launchbox::IndexState::Fresh };
        if lb_state != launchbox::IndexState::Fresh {
            let absent = lb_state == launchbox::IndexState::Absent;
            if st.launchbox_failed.load(Ordering::SeqCst) {
                if absent {
                    notes.push("Base des vraies boîtes indisponible pour l'instant".into());
                }
            } else {
                pending = absent;
                // une récupération en cours la télécharge déjà
                if !st.running.load(Ordering::SeqCst) && !st.launchbox_loading.swap(true, Ordering::SeqCst) {
                    let (http, loading, failed, path) = (st.http.clone(), st.launchbox_loading.clone(), st.launchbox_failed.clone(), db_path.clone());
                    std::thread::spawn(move || {
                        let done = db::open(&path).map_err(err).and_then(|c| launchbox::ensure(&http, &c, false, || false).map_err(err));
                        if let Err(e) = done {
                            eprintln!("iBox : base LaunchBox non téléchargée ({e})");
                            failed.store(true, Ordering::SeqCst);
                        }
                        loading.store(false, Ordering::SeqCst);
                    });
                }
            }
        }

        // vraies boîtes de la console demandée : libretro, LaunchBox, scans GameTDB
        let mut boxes: Vec<Candidate> = Vec::new();
        if options.uses("libretro") && plan.libretro {
            match libretro_thumbs::ensure_index(&st.http, conn, &format, kind, false) {
                Ok(_) => {
                    let names = libretro_thumbs::names(conn, &format, kind)?;
                    // nom du fichier : seulement pour une ROM de cette console
                    let stem = if own && query.is_none() {
                        std::path::Path::new(&path).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
                    } else {
                        wanted.clone()
                    };
                    let mut picked: Vec<(String, f32)> = match decide(&stem, &wanted, pref, &names) {
                        Decision::Auto { name, confidence } => {
                            // toutes les variantes régionales du même titre
                            let key = name_key(&name);
                            let mut v: Vec<(String, f32)> = vec![(name.clone(), confidence)];
                            v.extend(names.iter().filter(|n| **n != name && name_key(n) == key).map(|n| (n.clone(), confidence - 0.05)));
                            v
                        }
                        Decision::Choose(list) => list,
                        Decision::None => Vec::new(),
                    };
                    picked.truncate(16);
                    // jeu connu sous un autre titre ailleurs : ses autres boîtes (N64 japonaise en
                    // hauteur, américaine et européenne en largeur comme la boîte d'iBox)
                    if query.is_none() && options.uses("launchbox") {
                        if let Some(main) = launchbox::main_name(conn, &format, &wanted)? {
                            let key = name_key(&main);
                            let more: Vec<(String, f32)> = names.iter().filter(|n| name_key(n) == key && !picked.iter().any(|(p, _)| p == *n)).take(8).map(|n| (n.clone(), 0.9)).collect();
                            picked.extend(more);
                        }
                    }
                    for (name, score) in picked {
                        if let Some(url) = libretro_thumbs::url_in(conn, &format, kind, &name)? {
                            boxes.push(Candidate { provider: "libretro", kind, thumb: url.clone(), url, label: name, width: None, height: None, score, source_game: None, console: Some(format.clone()), variant: None });
                        }
                    }
                }
                Err(e) => notes.push(format!("Jaquettes scannées : {e}")),
            }
        }
        if options.uses("launchbox") && plan.launchbox {
            let mut list = Vec::new();
            if query.is_none() {
                // la boîte dont iBox a déjà posé des images (tranche, dos…) : ses autres faces
                for game in launchbox::games_of_images(conn, &st.media.launchbox_refs(conn, game_id)?)? {
                    list.extend(launchbox::game_candidates(conn, &game, &format, kind, 1.0, pref)?);
                }
            }
            // puis par le titre : exact, puis sans mention de version (« … PC »), comme la recherche automatique
            let titles = match &query {
                Some(q) => vec![q.clone()],
                None => launchbox::titles(conn, &title, &platform, &format)?,
            };
            for t in titles {
                let found = launchbox::candidates(conn, &format, &t, kind, query.is_some(), pref)?;
                let hit = found.iter().any(|c| c.console.as_deref() == Some(format.as_str()));
                list.extend(found);
                if hit {
                    break;
                }
            }
            // pour une autre console que celle du jeu : seulement ses boîtes à elle
            boxes.extend(list.into_iter().filter(|c| own || c.console.as_deref() == Some(format.as_str())));
        }
        if options.uses("gametdb") && plan.gametdb && query.is_none() && kind == MediaKind::Disc {
            for url in gametdb::disc_urls(conn, &platform, serial.as_deref(), &title, pref)? {
                let region = url.split('/').rev().nth(1).unwrap_or("").to_string();
                let label = format!("Scan · {region}{}", if url.contains("/disccustom/") { " · retouchée" } else { "" });
                boxes.push(Candidate { provider: "gametdb", kind, thumb: url.clone(), url, label, width: None, height: None, score: 1.0, source_game: None, console: Some(platform.clone()), variant: None });
            }
        }
        if options.uses("gametdb") && plan.gametdb && query.is_none() && kind == MediaKind::Full {
            for url in gametdb::full_cover_urls(conn, &platform, serial.as_deref(), &title, pref)? {
                let region = url.split('/').rev().nth(1).unwrap_or("").to_string();
                let hd = url.contains("coverfullHQ");
                boxes.push(Candidate {
                    provider: "gametdb",
                    kind,
                    thumb: url.clone(),
                    url,
                    label: format!("Scan · {region}{}", if hd { " · HD" } else { "" }),
                    width: None,
                    height: None,
                    score: 1.0,
                    source_game: None,
                    console: Some(platform.clone()),
                    variant: None,
                });
            }
        }

        // ScreenScraper : vraies boîtes de la console du jeu (tranche, dos, texture, face), au même
        // rang que LaunchBox et GameTDB ; vignettes servies par le natif (identifiants)
        if own && query.is_none() && options.uses(super::screenscraper::PROVIDER) && super::screenscraper::available() && super::screenscraper::media_type(kind).is_some() {
            let (size, crc): (Option<i64>, Option<String>) = conn
                .query_row("SELECT size, crc32 FROM game_files WHERE game_id = ?1 AND role = 'main'", [game_id], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()?
                .unwrap_or((None, None));
            let file = std::path::Path::new(&path);
            let file_name = file.is_file().then(|| file.file_name().map(|f| f.to_string_lossy().into_owned())).flatten();
            let lookup = super::screenscraper::Lookup {
                platform: &platform,
                title: &title,
                file_name: file_name.as_deref(),
                size: file_name.as_ref().and(size),
                crc32: crc.as_deref(),
                serial: serial.as_deref(),
            };
            let order = super::screenscraper::region_order(pref, options.french());
            match super::screenscraper::candidates(&st.http, conn, &lookup, kind, &order) {
                Ok(list) => boxes.extend(list.into_iter().map(|(m, thumb, _)| Candidate {
                    provider: super::screenscraper::PROVIDER,
                    kind,
                    label: format!("ScreenScraper · {}", m.region.as_deref().unwrap_or("?")),
                    thumb,
                    url: m.url,
                    width: None,
                    height: None,
                    score: 1.0,
                    source_game: None,
                    console: Some(platform.clone()),
                    variant: None,
                })),
                Err(e) => notes.push(format!("ScreenScraper : {e}")),
            }
        }

        // grilles au format PC : image officielle Steam, puis SteamGridDB
        let mut grids: Vec<Candidate> = Vec::new();
        let appid = if query.is_none() { steamgriddb::steam_appid(conn, game_id) } else { None };
        if plan.steam {
            if let Some(appid) = &appid {
                if let Ok(Some(assets)) = steam_art::assets(&st.http, appid) {
                    if let Some(url) = assets.url(kind) {
                        grids.push(Candidate { provider: steam_art::PROVIDER, kind, thumb: url.to_string(), url: url.to_string(), label: "Steam".into(), width: None, height: None, score: 1.0, source_game: None, console: Some("pc".into()), variant: None });
                    }
                }
            }
        }
        let sg_key = keys::has(steamgriddb::PROVIDER);
        // boîte presque carrée (DS, Game Boy, boîtier cristal) : les grilles carrées d'abord
        let square = matches!(kind, MediaKind::Front | MediaKind::Back) && formats::squarish(aspect);
        if options.uses("steamgriddb") && plan.steamgriddb && sg_key {
            // jeu Steam : d'abord les images du bon jeu, trouvé par son identifiant Steam
            if let Some(appid) = &appid {
                if let Ok(Some(hit)) = steamgriddb::game_by_steam(&st.http, appid) {
                    if let Ok(list) = steamgriddb::candidates(&st.http, &hit.id.to_string(), sg_kind, square) {
                        grids.extend(as_kind(list));
                    }
                }
            }
            match steamgriddb::candidates(&st.http, &wanted, sg_kind, square) {
                Ok(list) => grids.extend(as_kind(list)),
                Err(e) => notes.push(format!("Galerie en ligne : {e}")),
            }
        }

        let items = formats::arrange(&format, auto, iidb.into_iter().chain(boxes).chain(grids).collect());
        if items.is_empty() && !pending {
            if query.is_some() && plan.steamgriddb && !sg_key {
                return Err(MetaError::MissingKey("SteamGridDB"));
            }
            if !notes.is_empty() {
                return Err(MetaError::Invalid(notes.join(" · ")));
            }
        }
        Ok(CandidatesPage { items, format, auto_url, current_url, notes, pending })
    })
    .await
}

/// Télécharge et applique une image choisie dans le sélecteur.
#[tauri::command]
pub async fn media_apply(
    app: AppHandle,
    game_id: i64,
    kind: MediaKind,
    url: String,
    provider: String,
    source_game: Option<u64>,
) -> Res<MediaRow> {
    blocking(&app, move |conn, st| {
        let source = provider_id(&provider);
        // ScreenScraper : identifiants remis par le natif, référence sans eux en base
        let (bytes, reference) = match (source == super::screenscraper::PROVIDER).then(|| super::screenscraper::media_from_url(&url)).flatten() {
            Some(m) => {
                let game = reqwest::Url::parse(&m.url).ok().and_then(|u| u.query_pairs().find(|(k, _)| k == "jeuid").map(|(_, v)| v.into_owned())).unwrap_or_default();
                (super::screenscraper::download(&st.http, &m)?, m.reference(&game))
            }
            None => (download_image(&st.http, &url)?, url.clone()),
        };
        // l'image trouvée automatiquement reste proposée (« Trouvée par iBox »)
        st.media.remember_auto(conn, game_id, kind)?;
        let row = st.media.save(conn, game_id, kind, 0, &bytes, source, Some(&reference))?;
        // choix de l'utilisateur : jamais remplacé automatiquement
        conn.execute("UPDATE media SET pinned = 1 WHERE game_id = ?1 AND kind = ?2 AND slot = 0", params![game_id, kind.as_str()])?;
        if kind == MediaKind::Front {
            conn.execute("UPDATE games SET media_status = 'found' WHERE id = ?1", [game_id])?;
            // jaquette SteamGridDB choisie : son fond et son logo suivent (s'ils manquent)
            if let (Some(sg), true) = (source_game, source == steamgriddb::PROVIDER) {
                for extra in [MediaKind::Hero, MediaKind::Logo] {
                    if st.media.source_of(conn, game_id, extra, 0)?.is_some() {
                        continue;
                    }
                    if let Ok(Some(img)) = steamgriddb::first_image(&st.http, extra, sg) {
                        if let Ok(bytes) = download_image(&st.http, &img.url) {
                            st.media.save(conn, game_id, extra, 0, &bytes, steamgriddb::PROVIDER, Some(&img.url))?;
                        }
                    }
                }
            }
        }
        Ok(row)
    })
    .await
}

/// Applique une image depuis un lien direct collé par l'utilisateur (dos, tranche,
/// scan complet… que les sources automatiques ne fournissent pas). Le fichier
/// téléchargé doit être une vraie image PNG, JPEG ou WebP (vérifiée à l'enregistrement).
#[tauri::command]
pub async fn media_import_url(app: AppHandle, game_id: i64, kind: MediaKind, url: String) -> Res<MediaRow> {
    blocking(&app, move |conn, st| {
        let url = check_image_link(&url)?;
        let bytes = st.http.bytes(url.as_str(), super::media::MAX_IMAGE_BYTES, "l'image")?;
        st.media.remember_auto(conn, game_id, kind)?;
        let row = st.media.save(conn, game_id, kind, 0, &bytes, "user", Some(url.as_str())).map_err(|e| match e {
            MetaError::Invalid(_) => MetaError::Invalid(
                "ce lien ne mène pas à une image (PNG, JPEG ou WebP). Ouvrez l'image seule, puis « Copier l'adresse de l'image »".into(),
            ),
            other => other,
        })?;
        if kind == MediaKind::Front || kind == MediaKind::Full {
            conn.execute("UPDATE games SET media_status = 'found' WHERE id = ?1", [game_id])?;
        }
        Ok(row)
    })
    .await
}

/// Lien acceptable : https, vers un site public (pas l'ordinateur ni le réseau local).
pub(crate) fn check_image_link(raw: &str) -> super::Result<reqwest::Url> {
    let url = reqwest::Url::parse(raw.trim()).map_err(|_| MetaError::Invalid("lien invalide".into()))?;
    if url.scheme() != "https" {
        return Err(MetaError::Invalid("seuls les liens https:// sont acceptés".into()));
    }
    let host = url.host_str().unwrap_or("").trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    let local = match host.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(ip)) => ip.is_private() || ip.is_loopback() || ip.is_link_local() || ip.is_unspecified(),
        Ok(std::net::IpAddr::V6(ip)) => ip.is_loopback() || ip.is_unspecified() || (ip.segments()[0] & 0xfe00) == 0xfc00,
        Err(_) => host.is_empty() || host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") || !host.contains('.'),
    };
    if local {
        return Err(MetaError::Invalid("les adresses locales ne sont pas acceptées".into()));
    }
    Ok(url)
}

/// Importe une image choisie par l'utilisateur (copiée dans le cache ; l'original n'est pas modifié).
#[tauri::command]
pub async fn media_import(app: AppHandle, game_id: i64, kind: MediaKind, path: String) -> Res<MediaRow> {
    blocking(&app, move |conn, st| {
        let meta = std::fs::metadata(&path)?;
        if meta.len() as usize > super::media::MAX_IMAGE_BYTES {
            return Err(MetaError::Invalid("image trop volumineuse (25 Mo maximum)".into()));
        }
        let bytes = std::fs::read(&path)?;
        st.media.remember_auto(conn, game_id, kind)?;
        let row = st.media.save(conn, game_id, kind, 0, &bytes, "user", None)?;
        if kind == MediaKind::Front || kind == MediaKind::Full {
            conn.execute("UPDATE games SET media_status = 'found' WHERE id = ?1", [game_id])?;
        }
        Ok(row)
    })
    .await
}

#[tauri::command]
pub fn media_remove(lib: State<LibraryState>, meta: State<MetadataState>, game_id: i64, kind: MediaKind, slot: i64) -> Res<()> {
    lib.with(|c| {
        meta.media.remove(c, game_id, kind, slot).map_err(|e| crate::library::LibraryError::Media(e.to_string()))?;
        if kind == MediaKind::Front {
            c.execute(
                "UPDATE games SET media_status = CASE WHEN EXISTS (SELECT 1 FROM media WHERE game_id = ?1 AND kind = 'full') THEN 'found' ELSE 'none' END WHERE id = ?1",
                params![game_id],
            )?;
        }
        Ok(())
    })
}

/// Octets d'une image du cache (transmis tels quels, sans ouvrir le système de fichiers à l'interface).
#[tauri::command]
pub fn media_read(lib: State<LibraryState>, meta: State<MetadataState>, game_id: i64, kind: MediaKind, slot: i64) -> Res<tauri::ipc::Response> {
    lib.with(|c| meta.media.read(c, game_id, kind, slot).map_err(|e| crate::library::LibraryError::Media(e.to_string())))
        .map(tauri::ipc::Response::new)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInfo {
    id: String,
    fetched_at: String,
    items: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataStatus {
    steamgriddb_key: bool,
    /// identifiants de ScreenScraper compilés dans cette version (sinon : source absente)
    screenscraper_available: bool,
    /// compte ScreenScraper relié par le joueur (quota personnel)
    screenscraper_login: Option<String>,
    sources: Vec<SourceInfo>,
    cache_bytes: u64,
    media_count: i64,
}

#[tauri::command]
pub fn metadata_status(lib: State<LibraryState>, meta: State<MetadataState>) -> Res<MetadataStatus> {
    lib.with(|c| {
        let mut stmt = c.prepare("SELECT id, fetched_at, items FROM ref_sources ORDER BY id")?;
        let sources = stmt
            .query_map([], |r| Ok(SourceInfo { id: r.get(0)?, fetched_at: r.get(1)?, items: r.get(2)? }))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let media_count: i64 = c.query_row("SELECT count(*) FROM media", [], |r| r.get(0))?;
        Ok(MetadataStatus { steamgriddb_key: keys::has(steamgriddb::PROVIDER), screenscraper_available: super::screenscraper::available(), screenscraper_login: crate::manuals::screenscraper::account().map(|a| a.login), sources, cache_bytes: meta.media.size_bytes(), media_count })
    })
}

/// Enregistre une clé après l'avoir vérifiée auprès du service.
#[tauri::command]
pub async fn provider_key_set(app: AppHandle, provider: String, key: String) -> Res<()> {
    let key = key.trim().to_string();
    let name = match provider.as_str() {
        steamgriddb::PROVIDER => "SteamGridDB",
        super::giphy::PROVIDER => "GIPHY",
        _ => return Err(format!("Source inconnue : {provider}")),
    };
    if key.len() < 16 || key.len() > 128 || !key.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(format!("Cette clé ne ressemble pas à une clé {name}."));
    }
    blocking(&app, move |_, st| {
        if provider == super::giphy::PROVIDER {
            super::giphy::verify(&st.http, &key)?;
            keys::set(super::giphy::PROVIDER, &key)
        } else {
            steamgriddb::verify(&st.http, &key)?;
            keys::set(steamgriddb::PROVIDER, &key)
        }
    })
    .await
}

/// Une clé GIPHY est-elle enregistrée ? (la clé elle-même n'est jamais renvoyée)
#[tauri::command]
pub fn giphy_key_status() -> bool {
    keys::has(super::giphy::PROVIDER)
}

/// Où les clés des services sont rangées (`windows`, `system` ou `file`), pour que Paramètres
/// dise la vérité. Async : le premier appel peut attendre le trousseau du système (3 s au plus).
#[tauri::command]
pub async fn keys_storage() -> keys::Storage {
    keys::storage()
}

/// Stickers GIPHY (GIF animés détourés) pour une décoration de l'accueil.
#[tauri::command]
pub async fn decor_giphy_search(app: AppHandle, q: String, offset: Option<u32>) -> Res<super::giphy::Page> {
    if q.trim().is_empty() || q.len() > 80 {
        return Ok(super::giphy::Page { stickers: Vec::new(), next: None });
    }
    blocking(&app, move |_, st| super::giphy::search(&st.http, &q, offset.unwrap_or(0))).await
}

#[tauri::command]
pub fn provider_key_delete(provider: String) -> Res<()> {
    keys::delete(&provider).map_err(err)
}

/// Supprime les images téléchargées (les imports de l'utilisateur sont conservés).
#[tauri::command]
pub fn media_clear_cache(lib: State<LibraryState>, meta: State<MetadataState>) -> Res<usize> {
    lib.with(|c| {
        let n = meta.media.clear_downloaded(c).map_err(|e| crate::library::LibraryError::Media(e.to_string()))?;
        c.execute("UPDATE games SET meta_fetched_at = NULL WHERE media_status IS NULL", [])?;
        Ok(n)
    })
}

#[cfg(test)]
mod tests {
    use super::check_image_link;

    #[test]
    fn liens_d_images_acceptes_ou_refuses() {
        assert!(check_image_link("https://cdn2.steamgriddb.com/grid/abc.png").is_ok());
        assert!(check_image_link(" https://example.org/scans/dos.jpg ").is_ok());
        for bad in [
            "http://example.org/a.png",
            "file:///C:/Windows/win.ini",
            "https://localhost/a.png",
            "https://127.0.0.1/a.png",
            "https://192.168.1.10/a.png",
            "https://[::1]/a.png",
            "https://nas/a.png",
            "pas un lien",
        ] {
            assert!(check_image_link(bad).is_err(), "{bad}");
        }
    }
}

#[tauri::command]
pub async fn avatar_steam_search(app: AppHandle, query: String) -> Res<Vec<steamgriddb::Hit>> {
    let http = app.state::<MetadataState>().http.clone();
    let query = query.trim().chars().take(100).collect::<String>();
    if query.chars().count() < 2 { return Ok(Vec::new()); }
    tauri::async_runtime::spawn_blocking(move || {
        steamgriddb::search(&http, &query).map(|mut hits| { hits.truncate(12); hits }).map_err(err)
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn avatar_steam_images(app: AppHandle, id: u64) -> Res<Vec<steamgriddb::Image>> {
    let http = app.state::<MetadataState>().http.clone();
    tauri::async_runtime::spawn_blocking(move || steamgriddb::avatar_images(&http, id).map_err(err)).await.map_err(err)?
}

#[tauri::command]
pub async fn avatar_steam_download(url: String) -> Res<tauri::ipc::Response> {
    if !steamgriddb::avatar_host(&url) { return Err("Adresse d'image invalide.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;
        const MAX: u64 = 8 * 1024 * 1024;
        let http = reqwest::blocking::Client::builder().redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(12)).build().map_err(err)?;
        let response = http.get(url).send().map_err(err)?.error_for_status().map_err(err)?;
        let mut bytes = Vec::new();
        response.take(MAX + 1).read_to_end(&mut bytes).map_err(err)?;
        if bytes.len() as u64 > MAX || !(bytes.starts_with(b"\x89PNG\r\n\x1a\n") || bytes.starts_with(b"\xff\xd8")
            || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"))) {
            return Err("Format d’image incompatible ou fichier trop volumineux.".into());
        }
        let size = imagesize::blob_size(&bytes).map_err(err)?;
        if size.width != size.height || !(96..=2048).contains(&size.width) {
            return Err("Dimensions de l’avatar incompatibles.".into());
        }
        Ok(tauri::ipc::Response::new(bytes))
    }).await.map_err(err)?
}
