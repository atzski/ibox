//! Google Drive en direct (lot 3, docs/SAUVEGARDES.md §10) : iBox synchronise lui-même son
//! dossier de synchronisation (`saves/drive`, même format que le lot 2) avec le dossier caché
//! propre à l'application sur le Drive du joueur (portée `drive.appdata` : rien d'autre du Drive
//! n'est visible). Aucun serveur iBox.
//!
//! - Connexion : OAuth 2.0 des applications installées, PKCE S256, retour sur
//!   `http://127.0.0.1:<port>` ; le jeton d'actualisation va dans le coffre (`metadata::keys`).
//! - Sur le Drive : `<clé du jeu>/<copie>.zip` (propriété `device`) et
//!   `appareils/<appareil>.json`.
//! - Miroir : envoie les copies de cet appareil, ne garde sur le Drive que les `keep` plus
//!   récentes de cet appareil, télécharge celles des autres, efface ici celles que leur appareil
//!   a retirées. Jamais de fichier écrit par deux appareils.

use super::sync::{Meta, ROOT};
use base64::Engine;
use reqwest::blocking::{Body, Client};
use reqwest::header::{CONTENT_LENGTH, CONTENT_TYPE, LOCATION};
use reqwest::{Method, Url};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const PROVIDER: &str = "google-drive";
const SCOPE: &str = "https://www.googleapis.com/auth/drive.appdata";
const AUTH: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN: &str = "https://oauth2.googleapis.com/token";
const REVOKE: &str = "https://oauth2.googleapis.com/revoke";
const API: &str = "https://www.googleapis.com/drive/v3";
const UPLOAD: &str = "https://www.googleapis.com/upload/drive/v3";
const DEVICES: &str = "appareils";
/// Copie plus grosse : pas envoyée (disque xemu, par exemple).
const MAX_COPY: u64 = 1 << 30;
const LOGIN_WAIT: Duration = Duration::from_secs(300);
static CANCEL: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Arrête l'attente d'une connexion en cours.
pub fn cancel() {
    CANCEL.store(true, std::sync::atomic::Ordering::SeqCst);
}

/// Identifiant d'application Google (créé par l'éditeur d'iBox) : à la construction
/// (`IBOX_GOOGLE_CLIENT_ID`, `IBOX_GOOGLE_CLIENT_SECRET`), ou dans l'environnement pour essayer.
/// Le « secret » d'une application de bureau n'en est pas un pour Google (PKCE fait la sûreté).
fn client() -> Option<(String, String)> {
    let get = |k: &str, built: Option<&'static str>| std::env::var(k).ok().filter(|v| !v.trim().is_empty()).or(built.map(String::from));
    let id = get("IBOX_GOOGLE_CLIENT_ID", option_env!("IBOX_GOOGLE_CLIENT_ID"))?;
    Some((id, get("IBOX_GOOGLE_CLIENT_SECRET", option_env!("IBOX_GOOGLE_CLIENT_SECRET")).unwrap_or_default()))
}

pub fn available() -> bool {
    client().is_some()
}

pub fn connected() -> bool {
    crate::metadata::keys::has(PROVIDER)
}

fn http() -> Result<Client, String> {
    Client::builder()
        .user_agent(crate::metadata::http::USER_AGENT)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(900))
        .build()
        .map_err(|e| e.to_string())
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn random(n: usize) -> Result<String, String> {
    let mut buf = vec![0u8; n];
    getrandom::fill(&mut buf).map_err(|e| e.to_string())?;
    Ok(b64(&buf))
}

/// Corps `application/x-www-form-urlencoded`.
fn form(pairs: &[(&str, &str)]) -> String {
    let mut u = Url::parse("http://x/").expect("adresse fixe");
    u.query_pairs_mut().extend_pairs(pairs);
    u.query().unwrap_or_default().to_string()
}

fn net(e: reqwest::Error) -> String {
    if e.is_timeout() || e.is_connect() {
        "Google Drive injoignable : vérifiez la connexion à Internet.".into()
    } else {
        format!("Google Drive : {e}")
    }
}

fn check(r: reqwest::blocking::Response) -> Result<reqwest::blocking::Response, String> {
    let status = r.status();
    if status.is_success() {
        return Ok(r);
    }
    let body = r.text().unwrap_or_default();
    if status.as_u16() == 401 {
        clear_token();
        return Err("Google Drive a refusé l'accès : reconnectez-vous dans Paramètres › Bibliothèque.".into());
    }
    if status.as_u16() == 403 && body.contains("storageQuotaExceeded") {
        return Err("Espace Google Drive plein.".into());
    }
    Err(format!("Google Drive : erreur {} {}", status.as_u16(), body.chars().take(160).collect::<String>()))
}

// ——— Connexion ———

#[derive(Deserialize)]
struct TokenReply {
    access_token: String,
    #[serde(default)]
    expires_in: u64,
    #[serde(default)]
    refresh_token: Option<String>,
}

static ACCESS: Mutex<Option<(String, Instant)>> = Mutex::new(None);

fn clear_token() {
    if let Ok(mut a) = ACCESS.lock() {
        *a = None;
    }
}

fn remember(t: &TokenReply) {
    if let Ok(mut a) = ACCESS.lock() {
        *a = Some((t.access_token.clone(), Instant::now() + Duration::from_secs(t.expires_in.max(60))));
    }
}

/// Jeton d'accès valide (actualisé au besoin).
fn access(c: &Client) -> Result<String, String> {
    if let Ok(a) = ACCESS.lock() {
        if let Some((t, until)) = a.as_ref() {
            if *until > Instant::now() + Duration::from_secs(60) {
                return Ok(t.clone());
            }
        }
    }
    let (id, secret) = client().ok_or("Google Drive n'est pas disponible dans cette version d'iBox.")?;
    let refresh = crate::metadata::keys::get(PROVIDER).map_err(|e| e.to_string())?.ok_or("Google Drive n'est pas connecté.")?;
    let body = form(&[("client_id", &id), ("client_secret", &secret), ("refresh_token", &refresh), ("grant_type", "refresh_token")]);
    let r = c.post(TOKEN).header(CONTENT_TYPE, "application/x-www-form-urlencoded").body(body).timeout(Duration::from_secs(8)).send().map_err(net)?;
    if r.status().as_u16() == 400 {
        if r.text().unwrap_or_default().contains("invalid_grant") {
            let _ = crate::metadata::keys::delete(PROVIDER);
            return Err("L'accès d'iBox à Google Drive a été retiré : reconnectez-vous dans Paramètres › Bibliothèque.".into());
        }
        return Err("Google Drive : actualisation de l'accès refusée.".into());
    }
    let t: TokenReply = check(r)?.json().map_err(|e| e.to_string())?;
    remember(&t);
    Ok(t.access_token)
}

/// Page affichée dans le navigateur à la fin de la connexion.
fn answer(mut s: &TcpStream, ok: bool) {
    let text = if ok {
        "iBox est connecté à Google Drive. Vous pouvez fermer cette page. / iBox is connected to Google Drive. You can close this page."
    } else {
        "Connexion annulée. Vous pouvez fermer cette page. / Sign-in cancelled. You can close this page."
    };
    let page = format!("<!doctype html><meta charset=\"utf-8\"><title>iBox</title><body style=\"font-family:sans-serif;padding:3rem\"><p>{text}</p></body>");
    let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len());
}

/// Première ligne d'une requête HTTP : sa cible (`/?code=…`).
fn request_target(s: &mut TcpStream) -> Option<String> {
    s.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    let mut buf = Vec::new();
    let mut chunk = [0u8; 2048];
    while !buf.windows(2).any(|w| w == b"\r\n") && buf.len() < 16 * 1024 {
        let n = s.read(&mut chunk).ok()?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    let line = String::from_utf8_lossy(&buf).lines().next()?.to_string();
    let mut parts = line.split_whitespace();
    (parts.next()? == "GET").then(|| parts.next().map(String::from)).flatten()
}

/// Connexion : ouvre la page de Google dans le navigateur (`open`) et attend le retour
/// (5 minutes au plus). Le jeton d'actualisation est rangé dans le coffre.
pub fn connect(open: impl Fn(&str) -> Result<(), String>) -> Result<(), String> {
    let (id, secret) = client().ok_or("Google Drive n'est pas disponible dans cette version d'iBox.")?;
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let redirect = format!("http://127.0.0.1:{}", listener.local_addr().map_err(|e| e.to_string())?.port());
    let verifier = random(48)?;
    let state = random(16)?;
    let challenge = b64(Sha256::digest(verifier.as_bytes()).as_slice());
    let url = Url::parse_with_params(
        AUTH,
        &[
            ("client_id", id.as_str()),
            ("redirect_uri", &redirect),
            ("response_type", "code"),
            ("scope", SCOPE),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
            ("state", &state),
            ("access_type", "offline"),
            ("prompt", "consent"),
        ],
    )
    .map_err(|e| e.to_string())?;
    CANCEL.store(false, std::sync::atomic::Ordering::SeqCst);
    open(url.as_str())?;

    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + LOGIN_WAIT;
    let code = loop {
        if CANCEL.swap(false, std::sync::atomic::Ordering::SeqCst) {
            return Err("Connexion à Google annulée.".into());
        }
        if Instant::now() > deadline {
            return Err("Connexion à Google trop longue : réessayez.".into());
        }
        let mut s = match listener.accept() {
            Ok((s, _)) => s,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(200));
                continue;
            }
            Err(e) => return Err(e.to_string()),
        };
        let _ = s.set_nonblocking(false);
        let Some(target) = request_target(&mut s) else { continue };
        let Ok(u) = Url::parse(&format!("http://127.0.0.1{target}")) else { continue };
        let q: HashMap<String, String> = u.query_pairs().into_owned().collect();
        if q.get("state") != Some(&state) {
            let _ = write!(s, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            continue;
        }
        if let Some(code) = q.get("code") {
            answer(&s, true);
            break code.clone();
        }
        answer(&s, false);
        return Err("Connexion à Google annulée.".into());
    };

    let c = http()?;
    let body = form(&[
        ("client_id", &id),
        ("client_secret", &secret),
        ("code", &code),
        ("code_verifier", &verifier),
        ("redirect_uri", &redirect),
        ("grant_type", "authorization_code"),
    ]);
    let r = c.post(TOKEN).header(CONTENT_TYPE, "application/x-www-form-urlencoded").body(body).send().map_err(net)?;
    let t: TokenReply = check(r)?.json().map_err(|e| e.to_string())?;
    let refresh = t.refresh_token.clone().ok_or("Google n'a pas donné d'accès durable : réessayez.")?;
    crate::metadata::keys::set(PROVIDER, &refresh).map_err(|e| e.to_string())?;
    remember(&t);
    Ok(())
}

/// Déconnexion : accès retiré chez Google (au mieux) et jeton effacé du coffre.
pub fn disconnect() {
    if let (Ok(c), Ok(Some(refresh))) = (http(), crate::metadata::keys::get(PROVIDER)) {
        let _ = c.post(REVOKE).header(CONTENT_TYPE, "application/x-www-form-urlencoded").body(form(&[("token", &refresh)])).timeout(Duration::from_secs(10)).send();
    }
    let _ = crate::metadata::keys::delete(PROVIDER);
    clear_token();
}

// ——— Fichiers du Drive ———

#[derive(Debug, Deserialize, Clone)]
struct DFile {
    id: String,
    name: String,
    #[serde(default, rename = "appProperties")]
    props: HashMap<String, String>,
}

#[derive(Deserialize)]
struct Page {
    #[serde(default)]
    files: Vec<DFile>,
    #[serde(default, rename = "nextPageToken")]
    next: Option<String>,
}

fn list_all(c: &Client, token: &str) -> Result<Vec<DFile>, String> {
    let mut out = Vec::new();
    let mut next: Option<String> = None;
    loop {
        let mut params = vec![("spaces", "appDataFolder".to_string()), ("pageSize", "1000".into()), ("fields", "nextPageToken,files(id,name,appProperties)".into())];
        if let Some(n) = &next {
            params.push(("pageToken", n.clone()));
        }
        let url = Url::parse_with_params(&format!("{API}/files"), &params).map_err(|e| e.to_string())?;
        let page: Page = check(c.get(url).bearer_auth(token).timeout(Duration::from_secs(8)).send().map_err(net)?)?.json().map_err(|e| e.to_string())?;
        out.extend(page.files);
        match page.next {
            Some(n) => next = Some(n),
            None => return Ok(out),
        }
    }
}

/// Envoi (création, ou remplacement du contenu de `existing`) par une session reprenable.
fn upload(c: &Client, token: &str, name: &str, props: &[(&str, &str)], file: &Path, existing: Option<&str>) -> Result<(), String> {
    let len = std::fs::metadata(file).map_err(|e| e.to_string())?.len();
    let (method, url, meta) = match existing {
        Some(id) => (Method::PATCH, format!("{UPLOAD}/files/{id}?uploadType=resumable"), json!({})),
        None => {
            let props: HashMap<&str, &str> = props.iter().copied().collect();
            (Method::POST, format!("{UPLOAD}/files?uploadType=resumable"), json!({ "name": name, "parents": ["appDataFolder"], "appProperties": props }))
        }
    };
    let r = check(c.request(method, url).bearer_auth(token).header("X-Upload-Content-Length", len).json(&meta).send().map_err(net)?)?;
    let session = r.headers().get(LOCATION).and_then(|v| v.to_str().ok()).ok_or("Google Drive : envoi refusé")?.to_string();
    let f = std::fs::File::open(file).map_err(|e| e.to_string())?;
    check(c.put(session).header(CONTENT_LENGTH, len).body(Body::sized(f, len)).send().map_err(net)?)?;
    Ok(())
}

fn download(c: &Client, token: &str, id: &str, to: &Path) -> Result<(), String> {
    let mut r = check(c.get(format!("{API}/files/{id}?alt=media")).bearer_auth(token).send().map_err(net)?)?;
    let mut f = std::fs::File::create(to).map_err(|e| e.to_string())?;
    r.copy_to(&mut f).map_err(|e| e.to_string())?;
    Ok(())
}

fn delete(c: &Client, token: &str, id: &str) -> Result<(), String> {
    let r = c.delete(format!("{API}/files/{id}")).bearer_auth(token).send().map_err(net)?;
    if r.status().as_u16() == 404 {
        return Ok(());
    }
    check(r).map(|_| ())
}

// ——— Archives des copies ———

fn zip_dir(dir: &Path, to: &Path) -> Result<(), String> {
    use zip::write::SimpleFileOptions;
    let mut w = zip::ZipWriter::new(std::fs::File::create(to).map_err(|e| e.to_string())?);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).large_file(true);
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in std::fs::read_dir(&d).map_err(|e| e.to_string())?.flatten() {
            let p = e.path();
            let rel = p.strip_prefix(dir).map_err(|e| e.to_string())?.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/");
            if p.is_dir() {
                w.add_directory(format!("{rel}/"), opts).map_err(|e| e.to_string())?;
                stack.push(p);
            } else {
                w.start_file(rel, opts).map_err(|e| e.to_string())?;
                std::io::copy(&mut std::fs::File::open(&p).map_err(|e| e.to_string())?, &mut w).map_err(|e| e.to_string())?;
            }
        }
    }
    w.finish().map_err(|e| e.to_string())?;
    Ok(())
}

/// Extrait dans `<dst>.partial`, vérifie `copie.json`, puis renomme (jamais de copie à moitié).
fn unzip_to(zip: &Path, dst: &Path) -> Result<(), String> {
    let tmp = dst.with_file_name(format!("{}.partial", dst.file_name().and_then(|n| n.to_str()).unwrap_or("copie")));
    let _ = std::fs::remove_dir_all(&tmp);
    let result = (|| {
        let mut a = zip::ZipArchive::new(std::fs::File::open(zip).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        a.extract(&tmp).map_err(|e| e.to_string())?;
        if !tmp.join("copie.json").is_file() {
            return Err("copie incomplète sur Google Drive".to_string());
        }
        std::fs::rename(&tmp, dst).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&tmp);
    }
    result
}

fn dir_size(p: &Path) -> u64 {
    super::size_of(p)
}

// ——— Miroir ———

/// Une copie, ici ou sur le Drive.
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub key: String,
    pub id: String,
    pub device: String,
    /// Identifiant du fichier sur le Drive.
    pub file: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Action {
    Upload { key: String, id: String },
    Download { key: String, id: String, file: String },
    DeleteRemote { file: String },
    DeleteLocal { key: String, id: String },
}

/// Ce qu'il faut faire pour que le dossier d'ici et le Drive se rejoignent. `only` : un seul jeu.
/// `apart` : jeux synchronisés autrement (Steam Cloud) ; leurs copies quittent le dossier d'ici
/// et celles de cet appareil quittent le Drive.
pub fn plan(local: &[Entry], remote: &[Entry], me: &str, keep: usize, only: Option<&str>, apart: &dyn Fn(&str) -> bool) -> Vec<Action> {
    let scoped = |k: &str| only.is_none_or(|o| o == k);
    let has = |list: &[Entry], e: &Entry| list.iter().any(|x| x.key == e.key && x.id == e.id);
    let mut out = Vec::new();
    let (local, remote): (Vec<&Entry>, Vec<&Entry>) = (local.iter().filter(|e| scoped(&e.key)).collect(), remote.iter().filter(|e| scoped(&e.key)).collect());
    for e in &local {
        if apart(&e.key) {
            out.push(Action::DeleteLocal { key: e.key.clone(), id: e.id.clone() });
        }
    }
    for e in &remote {
        if e.device == me && apart(&e.key) {
            if let Some(file) = &e.file {
                out.push(Action::DeleteRemote { file: file.clone() });
            }
        }
    }
    let local: Vec<Entry> = local.into_iter().filter(|e| !apart(&e.key)).cloned().collect();
    let remote: Vec<Entry> = remote.into_iter().filter(|e| !apart(&e.key)).cloned().collect();
    let (local, remote) = (local.as_slice(), remote.as_slice());
    for l in local.iter() {
        if l.device == me && !has(remote, l) {
            out.push(Action::Upload { key: l.key.clone(), id: l.id.clone() });
        }
        if l.device != me && !has(remote, l) {
            out.push(Action::DeleteLocal { key: l.key.clone(), id: l.id.clone() });
        }
    }
    let mut mine: HashMap<&str, Vec<&Entry>> = HashMap::new();
    for r in remote.iter().filter(|r| scoped(&r.key)) {
        if r.device == me {
            mine.entry(r.key.as_str()).or_default().push(r);
        } else if !has(local, r) {
            if let Some(file) = &r.file {
                out.push(Action::Download { key: r.key.clone(), id: r.id.clone(), file: file.clone() });
            }
        }
    }
    // Sur le Drive : les `keep` copies les plus récentes de cet appareil (les noms commencent par la date).
    for (key, mut list) in mine {
        let uploads = out.iter().filter(|a| matches!(a, Action::Upload { key: k, .. } if k == key)).count();
        list.sort_by(|a, b| b.id.cmp(&a.id));
        for r in list.into_iter().skip(keep.max(1).saturating_sub(uploads)) {
            if let Some(file) = &r.file {
                out.push(Action::DeleteRemote { file: file.clone() });
            }
        }
    }
    out
}

fn local_entries(cache: &Path) -> Vec<Entry> {
    let mut out = Vec::new();
    for k in std::fs::read_dir(cache.join(ROOT)).into_iter().flatten().flatten() {
        let key = k.file_name().to_string_lossy().to_string();
        if key == DEVICES || !k.path().is_dir() {
            continue;
        }
        for c in std::fs::read_dir(k.path()).into_iter().flatten().flatten() {
            let id = c.file_name().to_string_lossy().to_string();
            if id.ends_with(".partial") || id.starts_with('.') {
                continue;
            }
            if let Some(meta) = std::fs::read(c.path().join("copie.json")).ok().and_then(|b| serde_json::from_slice::<Meta>(&b).ok()) {
                out.push(Entry { key: key.clone(), id, device: meta.copy.device, file: None });
            }
        }
    }
    out
}

fn remote_entries(files: &[DFile]) -> Vec<Entry> {
    files
        .iter()
        .filter_map(|f| {
            let (key, rest) = f.name.split_once('/')?;
            let id = rest.strip_suffix(".zip")?;
            (key != DEVICES && !id.contains('/')).then(|| Entry { key: key.into(), id: id.into(), device: f.props.get("device").cloned().unwrap_or_default(), file: Some(f.id.clone()) })
        })
        .collect()
}

#[derive(Debug, Default, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub pulled: usize,
    pub pushed: usize,
    pub removed: usize,
    pub skipped: usize,
}

impl Outcome {
    pub fn changed_here(&self) -> bool {
        self.pulled + self.removed > 0
    }
}

/// Rejoint le dossier `cache` et le Drive (`only` : un seul jeu ; sinon tout, appareils compris).
pub fn mirror(cache: &Path, me: &str, keep: usize, only: Option<&str>) -> Result<Outcome, String> {
    // une synchronisation à la fois (fin de partie, fiche ouverte, avant une partie)
    static LOCK: Mutex<()> = Mutex::new(());
    let _one = LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let c = http()?;
    let token = access(&c)?;
    let files = list_all(&c, &token)?;
    let tmp = cache.join(".envoi");
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let mut done = Outcome::default();
    let mut first_error: Option<String> = None;
    let mut fail = |e: String| {
        eprintln!("iBox : Google Drive — {e}");
        if first_error.is_none() {
            first_error = Some(e);
        }
    };
    for a in plan(&local_entries(cache), &remote_entries(&files), me, keep, only, &super::sync::steam_cloud) {
        match a {
            Action::Upload { key, id } => {
                let dir = cache.join(ROOT).join(&key).join(&id);
                if dir_size(&dir) > MAX_COPY {
                    done.skipped += 1;
                    continue;
                }
                let z = tmp.join(format!("{id}.zip"));
                let r = zip_dir(&dir, &z).and_then(|_| upload(&c, &token, &format!("{key}/{id}.zip"), &[("device", me), ("key", &key)], &z, None));
                let _ = std::fs::remove_file(&z);
                match r {
                    Ok(()) => done.pushed += 1,
                    Err(e) => fail(e),
                }
            }
            Action::Download { key, id, file } => {
                let z = tmp.join(format!("{id}.zip"));
                let dst = cache.join(ROOT).join(&key).join(&id);
                let r = std::fs::create_dir_all(cache.join(ROOT).join(&key)).map_err(|e| e.to_string()).and_then(|_| download(&c, &token, &file, &z)).and_then(|_| unzip_to(&z, &dst));
                let _ = std::fs::remove_file(&z);
                match r {
                    Ok(()) => done.pulled += 1,
                    Err(e) => fail(e),
                }
            }
            Action::DeleteRemote { file } => {
                if let Err(e) = delete(&c, &token, &file) {
                    fail(e);
                }
            }
            Action::DeleteLocal { key, id } => {
                if std::fs::remove_dir_all(cache.join(ROOT).join(&key).join(&id)).is_ok() {
                    done.removed += 1;
                }
            }
        }
    }
    // Appareils : le sien envoyé (ou remplacé), ceux des autres rapatriés.
    let devices = cache.join(ROOT).join(DEVICES);
    let own = format!("{}.json", super::sync::safe(me));
    let find = |name: &str| files.iter().find(|f| f.name == format!("{DEVICES}/{name}"));
    if devices.join(&own).is_file() && (done.pushed > 0 || find(&own).is_none()) {
        if let Err(e) = upload(&c, &token, &format!("{DEVICES}/{own}"), &[("device", me)], &devices.join(&own), find(&own).map(|f| f.id.as_str())) {
            fail(e);
        }
    }
    if only.is_none() {
        let _ = std::fs::create_dir_all(&devices);
        for f in files.iter().filter(|f| f.name.starts_with(&format!("{DEVICES}/")) && f.name != format!("{DEVICES}/{own}")) {
            let name = &f.name[DEVICES.len() + 1..];
            if !name.contains('/') && !name.contains('\\') && name.ends_with(".json") {
                let _ = download(&c, &token, &f.id, &devices.join(name));
            }
        }
    }
    let _ = std::fs::remove_dir_all(&tmp);
    match first_error {
        Some(e) if done.pushed + done.pulled == 0 => Err(e),
        _ => Ok(done),
    }
}

/// État de la dernière synchronisation (`saves/drive.json`).
#[derive(Debug, Default, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Last {
    pub date: Option<String>,
    pub error: Option<String>,
}

pub fn load_last(saves: &Path) -> Last {
    std::fs::read(saves.join("drive.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn store_last(saves: &Path, r: &Result<Outcome, String>) {
    let mut last = load_last(saves);
    match r {
        Ok(_) => {
            last.date = Some(crate::library::now_iso());
            last.error = None;
        }
        Err(e) => last.error = Some(e.clone()),
    }
    if let Ok(b) = serde_json::to_vec_pretty(&last) {
        let _ = std::fs::write(saves.join("drive.json"), b);
    }
}

pub fn cache_dir(saves: &Path) -> PathBuf {
    saves.join("drive")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn e(key: &str, id: &str, device: &str, file: Option<&str>) -> Entry {
        Entry { key: key.into(), id: id.into(), device: device.into(), file: file.map(String::from) }
    }

    #[test]
    fn plan_envoi_rapatriement_et_menage() {
        let local = vec![
            e("snes-crc-1", "20261204-1-PC", "PC", None),       // à envoyer
            e("snes-crc-1", "20261201-1-PC", "PC", None),       // déjà là-bas
            e("snes-crc-1", "20261202-1-deck", "deck", None),   // retirée par le Deck
            e("ps2-SLUS", "20261203-1-PC", "PC", None),         // autre jeu
        ];
        let remote = vec![
            e("snes-crc-1", "20261201-1-PC", "PC", Some("a")),
            e("snes-crc-1", "20261130-1-PC", "PC", Some("b")),
            e("snes-crc-1", "20261129-1-PC", "PC", Some("c")),
            e("snes-crc-1", "20261203-1-deck", "deck", Some("d")), // à rapatrier
        ];
        let p = plan(&local, &remote, "PC", 3, Some("snes-crc-1"), &|_| false);
        assert!(p.contains(&Action::Upload { key: "snes-crc-1".into(), id: "20261204-1-PC".into() }));
        assert!(p.contains(&Action::Download { key: "snes-crc-1".into(), id: "20261203-1-deck".into(), file: "d".into() }));
        assert!(p.contains(&Action::DeleteLocal { key: "snes-crc-1".into(), id: "20261202-1-deck".into() }));
        // 3 gardées : la nouvelle + a + b ; c part
        assert!(p.contains(&Action::DeleteRemote { file: "c".into() }));
        assert!(!p.contains(&Action::DeleteRemote { file: "b".into() }));
        // autre jeu hors du périmètre
        assert!(!p.iter().any(|a| matches!(a, Action::Upload { key, .. } if key == "ps2-SLUS")));
        assert_eq!(p.len(), 4);
        // tout : l'autre jeu part aussi
        assert!(plan(&local, &remote, "PC", 3, None, &|_| false).contains(&Action::Upload { key: "ps2-SLUS".into(), id: "20261203-1-PC".into() }));
    }

    #[test]
    fn plan_jeux_steam_cloud_mis_a_part() {
        let local = vec![e("pc-steam-1091500", "20261204-1-PC", "PC", None), e("wii-SB4P01", "20261204-1-PC", "PC", None)];
        let remote = vec![
            e("pc-steam-1091500", "20261204-1-PC", "PC", Some("a")),
            e("pc-steam-1091500", "20261203-1-deck", "deck", Some("b")),
        ];
        let p = plan(&local, &remote, "PC", 3, None, &|k| k == "pc-steam-1091500");
        assert!(p.contains(&Action::DeleteLocal { key: "pc-steam-1091500".into(), id: "20261204-1-PC".into() }));
        assert!(p.contains(&Action::DeleteRemote { file: "a".into() }));
        // ni envoi ni rapatriement pour ce jeu ; la copie du Deck reste au Deck
        assert!(!p.iter().any(|a| matches!(a, Action::Upload { key, .. } | Action::Download { key, .. } if key == "pc-steam-1091500")));
        assert!(!p.contains(&Action::DeleteRemote { file: "b".into() }));
        assert!(p.contains(&Action::Upload { key: "wii-SB4P01".into(), id: "20261204-1-PC".into() }));
        assert_eq!(p.len(), 3);
    }

    #[test]
    fn noms_sur_le_drive() {
        let f = |name: &str, dev: &str| DFile { id: "x".into(), name: name.into(), props: HashMap::from([("device".to_string(), dev.to_string())]) };
        let r = remote_entries(&[f("snes-crc-1/2026-1-PC.zip", "PC"), f("appareils/PC.json", "PC"), f("bizarre.zip", "PC"), f("a/b/c.zip", "PC")]);
        assert_eq!(r, vec![e("snes-crc-1", "2026-1-PC", "PC", Some("x"))]);
    }

    #[test]
    fn archive_aller_retour() {
        let t = tempfile::tempdir().unwrap();
        let src = t.path().join("copie");
        std::fs::create_dir_all(src.join("0/sous")).unwrap();
        std::fs::write(src.join("copie.json"), b"{}").unwrap();
        std::fs::write(src.join("0/sous/a.sav"), b"donnees").unwrap();
        let z = t.path().join("c.zip");
        zip_dir(&src, &z).unwrap();
        let dst = t.path().join("ailleurs").join("copie");
        std::fs::create_dir_all(dst.parent().unwrap()).unwrap();
        unzip_to(&z, &dst).unwrap();
        assert_eq!(std::fs::read(dst.join("0/sous/a.sav")).unwrap(), b"donnees");
        assert!(!dst.with_file_name("copie.partial").exists());
        // archive sans copie.json : refusée, rien ne reste
        std::fs::remove_file(src.join("copie.json")).unwrap();
        zip_dir(&src, &z).unwrap();
        let dst2 = t.path().join("ailleurs").join("autre");
        assert!(unzip_to(&z, &dst2).is_err());
        assert!(!dst2.exists() && !dst2.with_file_name("autre.partial").exists());
    }

    #[test]
    fn corps_de_formulaire() {
        assert_eq!(form(&[("a", "b c"), ("d", "é&=")]), "a=b+c&d=%C3%A9%26%3D");
    }
}
