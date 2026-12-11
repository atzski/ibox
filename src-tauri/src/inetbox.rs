//! Native iNetbox transport: no bearer tokens in React or localStorage.
use crate::metadata::keys;
use reqwest::{blocking::Client, Method, Url};
use serde::Serialize;
use serde_json::{json, Value};
use std::{collections::{HashMap, HashSet}, io::Read, sync::{atomic::{AtomicBool, AtomicU64, Ordering}, Mutex, OnceLock}, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};
use tauri::{AppHandle, Emitter, Manager};

static LOCK: Mutex<()> = Mutex::new(());
static CLIENT: OnceLock<Client> = OnceLock::new();
static SNAPSHOT: Mutex<Option<(Instant, Value)>> = Mutex::new(None);
static HEARTBEAT: Mutex<Option<(Instant, Value)>> = Mutex::new(None);
static USER: Mutex<Option<Value>> = Mutex::new(None);
static ACTIVE: AtomicBool = AtomicBool::new(false);
static RETRY_AT: AtomicU64 = AtomicU64::new(0);
/// Serveur iNetbox de cette compilation : jamais dans les sources (build.rs, `IBOX_INETBOX_URL`
/// ou `inetbox.txt`), par exemple le serveur local de développement (http://127.0.0.1:4318).
/// Vide dans un iBox recompilé depuis le code public : pas de fonctions en ligne.
const SERVICE: &str = crate::client_proof::SERVICE;

/// Adresse du serveur iNetbox (catalogue des plugins).
pub(crate) fn service_url() -> &'static str { SERVICE }

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Error { code: String, message: String, retry_after_seconds: Option<u64> }
type Result<T> = std::result::Result<T, Error>;
impl Error { pub(crate) fn new(code: &str, message: &str) -> Self { err(code, message) } pub(crate) fn message(&self) -> &str { &self.message } }
fn err(code: &str, message: &str) -> Error { Error { code: code.into(), message: message.into(), retry_after_seconds: None } }
/// iBox sans serveur (compilé depuis le code public) ou refusé par iNetbox (426 CLIENT_NOT_ALLOWED).
pub(crate) const OFFICIAL_ONLY: &str = "iNetbox est réservé à l'iBox officiel. Installez ou mettez à jour iBox depuis son site.";
fn vault_error() -> Error { err("VAULT_ERROR", "Le coffre Windows est indisponible.") }
fn base_url(raw: &str) -> Result<Url> {
    if raw.is_empty() { return Err(err("OFFICIAL_ONLY", OFFICIAL_ONLY)); }
    let u = Url::parse(raw).map_err(|_| err("CONFIG_ERROR", "Adresse iNetbox invalide."))?;
    let local = matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(u.scheme() == "https" || (u.scheme() == "http" && local)) || !u.username().is_empty() || u.password().is_some() || u.query().is_some() || u.fragment().is_some() || u.path() != "/" {
        return Err(err("CONFIG_ERROR", "iNetbox exige HTTPS, sauf en local."));
    }
    Ok(u)
}
/// Session propre au profil local actif : chaque joueur du PC a son compte iNetbox.
fn credential() -> String { credential_with(&crate::profile::suffix()) }
fn credential_with(suffix: &str) -> String { format!("inetbox-session-{:016x}{}", xxhash_rust::xxh3::xxh3_64(SERVICE.as_bytes()), suffix) }
/// Profil local supprimé : efface sa session de ce PC (le compte reste sur iNetbox).
pub fn forget_stored_session(profile: &str) {
    let _ = keys::delete(&credential_with(&crate::profile::suffix_for(profile)));
}
/// Changement de profil : oublie l'état en mémoire (la session du profil reste dans le coffre).
pub fn forget_session() {
    if let Ok(mut g) = SNAPSHOT.lock() { *g = None; }
    if let Ok(mut g) = PARTS.lock() { *g = None; }
    if let Ok(mut g) = HEARTBEAT.lock() { *g = None; }
    if let Ok(mut g) = USER.lock() { *g = None; }
    if let Ok(mut g) = SEEN.lock() { *g = None; }
    ACTIVE.store(false, Ordering::Relaxed);
}
/// Remote Play : adresse du service, jeton de session et compte connecté, pour le client
/// natif `remote_play::online::api` (le jeton ne quitte jamais le natif).
pub(crate) fn rp_context() -> Result<(String, String, String)> {
    let token = keys::get(&credential()).map_err(|_| vault_error())?.ok_or_else(|| err("UNAUTHENTICATED", "Connectez-vous à iNetbox pour utiliser Remote Play."))?;
    let me = USER.lock().map_err(|_| vault_error())?.as_ref().and_then(|u| u["id"].as_str().map(str::to_string))
        .ok_or_else(|| err("UNAUTHENTICATED", "Connectez-vous à iNetbox pour utiliser Remote Play."))?;
    Ok((SERVICE.to_string(), token, me))
}
fn now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() }
/// Images reçues par référence (serveur 0.19, `refs.ts`) : empreinte → texte `data:`.
/// Une photo de profil ou une bannière ne voyage qu'une fois par lancement d'iBox, au lieu
/// de repartir à chaque actualisation (toutes les 10 s) ; l'interface reçoit les mêmes données.
static REFS: Mutex<Option<(HashMap<String, String>, usize)>> = Mutex::new(None);
const REFS_LIMIT: usize = 24 * 1024 * 1024;
/// Actualisation groupée : empreinte (`ETag`) et contenu de la dernière réponse de `/v1/snapshot`.
static PARTS: Mutex<Option<(String, Value)>> = Mutex::new(None);
/// Serveur sans `/v1/snapshot` (antérieur à 0.19) : routes séparées.
static NO_SNAPSHOT: AtomicBool = AtomicBool::new(false);

/// Requête à iNetbox. Lectures connectées : images par référence, résolues ici (et, si une
/// référence n'est plus connue du serveur, réponse complète redemandée).
fn http(client: &Client, method: Method, path: &str, token: Option<&str>, body: Option<&Value>) -> Result<Value> {
    if let (true, Some(t)) = (method == Method::GET, token) {
        let (_, _, mut value) = send(client, Method::GET, path, token, None, true, None)?;
        if resolve_refs(client, t, &mut value) { return Ok(value); }
    }
    send(client, method, path, token, body, false, None).map(|(_, _, value)| value)
}

const SUSPENDED: &str = "Votre accès à la Communauté est suspendu : vous ne pouvez ni publier ni commenter.";

fn ref_of(value: &Value) -> Option<&str> {
    let map = value.as_object().filter(|m| m.len() == 1)?;
    map.get("$ref")?.as_str().filter(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()))
}
fn collect_refs(value: &Value, out: &mut HashSet<String>) {
    if let Some(h) = ref_of(value) { out.insert(h.to_string()); return; }
    match value {
        Value::Object(m) => m.values().for_each(|v| collect_refs(v, out)),
        Value::Array(a) => a.iter().for_each(|v| collect_refs(v, out)),
        _ => {}
    }
}
fn fill_refs(value: &mut Value, known: &HashMap<String, String>) {
    if let Some(text) = ref_of(value).and_then(|h| known.get(h)) { *value = Value::String(text.clone()); return; }
    match value {
        Value::Object(m) => m.values_mut().for_each(|v| fill_refs(v, known)),
        Value::Array(a) => a.iter_mut().for_each(|v| fill_refs(v, known)),
        _ => {}
    }
}
/// Remplace les références par leur contenu (cache mémoire, sinon `/v1/refs/:hash`).
/// Faux si une référence est introuvable (serveur redémarré) : l'appelant redemande sans références.
fn resolve_refs(client: &Client, token: &str, value: &mut Value) -> bool {
    let mut wanted = HashSet::new();
    collect_refs(value, &mut wanted);
    if wanted.is_empty() { return true; }
    let Ok(mut guard) = REFS.lock() else { return false };
    let (known, bytes) = guard.get_or_insert_with(Default::default);
    for hash in wanted.iter().filter(|h| !known.contains_key(*h)).cloned().collect::<Vec<_>>() {
        let Some(text) = fetch_ref(client, token, &hash) else { return false };
        if *bytes + text.len() > REFS_LIMIT { known.clear(); *bytes = 0; }
        *bytes += text.len();
        known.insert(hash, text);
    }
    fill_refs(value, known);
    true
}
fn fetch_ref(client: &Client, token: &str, hash: &str) -> Option<String> {
    let url = base_url(SERVICE).ok()?.join(&format!("/v1/refs/{hash}")).ok()?;
    let response = crate::client_proof::attach(client.get(url.clone()), "GET", &url).bearer_auth(token).send().ok()?;
    if response.status().as_u16() != 200 { return None; }
    let mut text = String::new();
    response.take(4 * 1024 * 1024 + 1).read_to_string(&mut text).ok()?;
    (text.len() <= 4 * 1024 * 1024 && text.starts_with("data:")).then_some(text)
}

/// Actualisation groupée (`/v1/snapshot`) : une requête au lieu de sept, et rien à recevoir
/// quand rien n'a changé (304). `None` : serveur ancien, l'appelant prend les routes séparées.
fn snapshot_parts(client: &Client, token: &str) -> Result<Option<Value>> {
    if NO_SNAPSHOT.load(Ordering::Relaxed) { return Ok(None); }
    let etag = PARTS.lock().map_err(|_| vault_error())?.as_ref().map(|(tag, _)| tag.clone());
    let (status, mut tag, mut value) = match send(client, Method::GET, "/v1/snapshot", Some(token), None, true, etag.as_deref()) {
        Err(e) if e.code == "NOT_FOUND" => { NO_SNAPSHOT.store(true, Ordering::Relaxed); return Ok(None); }
        other => other?,
    };
    if status == 304 {
        if let Some((_, parts)) = PARTS.lock().map_err(|_| vault_error())?.as_ref() { return Ok(Some(parts.clone())); }
        (_, tag, value) = send(client, Method::GET, "/v1/snapshot", Some(token), None, true, None)?;
    }
    if !resolve_refs(client, token, &mut value) {
        (_, tag, value) = send(client, Method::GET, "/v1/snapshot", Some(token), None, false, None)?;
    }
    if !value["me"].is_object() || !value["friends"]["items"].is_array() { return Err(err("INVALID_RESPONSE", "Réponse iNetbox invalide.")); }
    *PARTS.lock().map_err(|_| vault_error())? = tag.map(|t| (t, value.clone()));
    Ok(Some(value))
}

/// Envoi brut : statut, empreinte (`ETag`) et contenu JSON (`Null` pour 204 et 304).
fn send(client: &Client, method: Method, path: &str, token: Option<&str>, body: Option<&Value>, refs: bool, etag: Option<&str>) -> Result<(u16, Option<String>, Value)> {
    let wait = RETRY_AT.load(Ordering::Relaxed).saturating_sub(now());
    if wait > 0 {
        return Err(Error { retry_after_seconds: Some(wait), ..err("RATE_LIMITED", "iNetbox reprendra après une courte pause.") });
    }
    let url = base_url(SERVICE)?.join(path).map_err(|_| err("CONFIG_ERROR", "Route invalide."))?;
    let mut request = crate::client_proof::attach(client.request(method.clone(), url.clone()), method.as_str(), &url);
    if let Some(token) = token { request = request.bearer_auth(token); }
    if let Some(body) = body { request = request.json(body); }
    if refs { request = request.header("X-Inetbox-Refs", "1"); }
    if let Some(etag) = etag { request = request.header("If-None-Match", etag); }
    let response = request.send().map_err(|_| {
        RETRY_AT.store(now().saturating_add(25), Ordering::Relaxed);
        err("NETWORK_ERROR", "iNetbox est injoignable. Votre bibliothèque reste disponible hors ligne.")
    })?;
    let status = response.status();
    let retry: Option<u64> = response.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok());
    if status.is_server_error() { RETRY_AT.store(now().saturating_add(retry.unwrap_or(25)), Ordering::Relaxed); }
    let tag = response.headers().get("etag").and_then(|v| v.to_str().ok()).filter(|v| v.len() <= 128).map(str::to_string);
    if status.as_u16() == 304 { return Ok((304, tag, Value::Null)); }
    let mut bytes = Vec::new();
    response.take(512 * 1024 + 1).read_to_end(&mut bytes).map_err(|_| err("NETWORK_ERROR", "Réponse iNetbox interrompue."))?;
    if bytes.len() > 512 * 1024 { return Err(err("INVALID_RESPONSE", "Réponse iNetbox trop volumineuse.")); }
    let value: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    let code = value["error"]["code"].as_str().unwrap_or_default();
    // délai sur un identifiant après des échecs (iNetbox 0.23.0) : seule la connexion attend, pas le reste d'iNetbox
    if status.as_u16() == 429 && code != "LOGIN_DELAYED" { RETRY_AT.store(now().saturating_add(retry.unwrap_or(60)), Ordering::Relaxed); }
    if !status.is_success() {
        // codes connus du serveur (comptes par e-mail) : messages fixes, jamais le texte reçu
        let known = match code {
            "LOGIN_DELAYED" => return Err(Error { retry_after_seconds: retry, ..err("LOGIN_DELAYED", "Plusieurs tentatives ont échoué sur ce compte. Patientez avant de réessayer.") }),
            "INVALID_RECOVERY" => Some(("INVALID_RECOVERY", "Identifiant ou code de secours incorrect.")),
            "INVALID_PASSWORD" => Some(("INVALID_PASSWORD", "Mot de passe incorrect.")),
            "RECENT_SESSION" => Some(("RECENT_SESSION", "Session trop récente : indiquez votre mot de passe actuel.")),
            "INVALID_CODE" => Some(("INVALID_CODE", "Code incorrect ou expiré. Demandez-en un nouveau.")),
            "EMAIL_UNAVAILABLE" => Some(("EMAIL_UNAVAILABLE", "Cette adresse e-mail est déjà utilisée par un autre compte.")),
            "MAIL_UNAVAILABLE" => Some(("MAIL_UNAVAILABLE", "L’envoi d’e-mails n’est pas encore disponible sur iNetbox.")),
            "COMMUNITY_SUSPENDED" => Some(("COMMUNITY_SUSPENDED", SUSPENDED)),
            "CLIENT_NOT_ALLOWED" => Some(("OFFICIAL_ONLY", OFFICIAL_ONLY)),
            "REPORT_LIMIT" => Some(("REPORT_LIMIT", "Vous avez beaucoup signalé aujourd’hui. Réessayez demain.")),
            "MODERATION_FORBIDDEN" => Some(("MODERATION_FORBIDDEN", "Action réservée à un autre membre de l’équipe.")),
            "MAIL_FAILED" => Some(("MAIL_FAILED", "L’e-mail n’a pas pu partir. Réessayez dans un instant.")),
            _ => None,
        };
        if let Some((code, message)) = known {
            return Err(Error { code: code.into(), message: message.into(), retry_after_seconds: None });
        }
        let (code, message) = match status.as_u16() {
            401 => ("UNAUTHENTICATED", "Identifiants incorrects ou session expirée. Reconnectez-vous."),
            400 => ("INVALID_INPUT", "Vérifiez les champs envoyés."),
            404 => ("NOT_FOUND", "Compte ou invitation indisponible."),
            409 => ("CONFLICT", "Ce nom est indisponible, ou cette relation existe déjà."),
            429 => ("RATE_LIMITED", "Trop de demandes. Patientez avant de réessayer."),
            _ => ("SERVICE_ERROR", "iNetbox est momentanément indisponible."),
        };
        return Err(Error { code: code.into(), message: message.into(), retry_after_seconds: retry });
    }
    if status.as_u16() != 204 && value.is_null() { return Err(err("INVALID_RESPONSE", "Réponse iNetbox invalide.")); }
    Ok((status.as_u16(), tag, value))
}
fn clear_session() -> Result<()> {
    *SNAPSHOT.lock().map_err(|_| vault_error())? = None;
    *PARTS.lock().map_err(|_| vault_error())? = None;
    *HEARTBEAT.lock().map_err(|_| vault_error())? = None;
    ACTIVE.store(false, Ordering::Relaxed);
    *USER.lock().map_err(|_| vault_error())? = None;
    keys::delete(&credential()).map_err(|_| vault_error())
}
fn public_user(user: &Value) -> Result<Value> {
    if ["id", "username", "displayName", "friendCode"].iter().any(|k| !user[*k].is_string()) || !user["privacy"]["shareOnline"].is_boolean() || !user["privacy"]["shareGame"].is_boolean() {
        return Err(err("INVALID_RESPONSE", "Compte iNetbox invalide."));
    }
    let avatar = if user["avatar"].is_object() { user["avatar"].clone() } else { Value::Null };
    let mut safe = json!({ "id": user["id"], "username": user["username"], "displayName": user["displayName"], "friendCode": user["friendCode"], "avatar": avatar,
        "privacy": { "shareOnline": user["privacy"]["shareOnline"], "shareGame": user["privacy"]["shareGame"],
            "shareLibrary": user["privacy"]["shareLibrary"].as_bool().unwrap_or(false) } });
    if user["privacy"]["publicProfile"].is_boolean() { safe["privacy"]["publicProfile"] = user["privacy"]["publicProfile"].clone(); }
    if user["featuredGames"].is_array() { safe["featuredGames"] = user["featuredGames"].clone(); }
    safe["achievementHighlight"] = user["achievementHighlight"].clone();
    // phrase au-dessus de sa maison dans le quartier d'iBox Community (iNetbox 0.25.0)
    if let Some(line) = user["houseLine"].as_str() { safe["houseLine"] = json!(line.chars().take(60).collect::<String>()); }
    if user["email"].is_string() { safe["email"] = user["email"].clone(); }
    // carte de joueur suivie par le compte (iNetbox 0.23.0) : null = jamais envoyée
    if let Some(at) = user.get("profileUpdatedAt").filter(|v| v.is_null() || v.is_u64()) { safe["profileUpdatedAt"] = at.clone(); }
    if user["card"].is_object() { safe["card"] = user["card"].clone(); }
    Ok(safe)
}
/// Codes de secours reçus du serveur : 12 au plus, de la forme « XXXX-XXXX-XXXX-XXXX ».
fn recovery_codes(value: &Value) -> Option<Value> {
    let codes = value.as_array()?;
    let valid = codes.len() <= 12 && codes.iter().all(|c| c.as_str().is_some_and(|c| c.len() == 19
        && c.bytes().enumerate().all(|(i, b)| if i % 5 == 4 { b == b'-' } else { b.is_ascii_uppercase() || b.is_ascii_digit() })));
    valid.then(|| value.clone())
}
fn set_user(user: Value) -> Result<Value> {
    let user = public_user(&user)?;
    *USER.lock().map_err(|_| vault_error())? = Some(user.clone());
    ACTIVE.store(true, Ordering::Relaxed);
    Ok(user)
}
fn route(action: &str, id: Option<&str>) -> Result<(Method, String)> {
    let id = id.unwrap_or("");
    if matches!(action, "accept" | "remove" | "block" | "unblock" | "dismissInvite" | "favorite" | "unfavorite" | "friendProfile" | "player" | "commonGames" | "conversation" | "typing" | "deleteShare" | "react" | "unreact" | "comments" | "comment" | "deleteComment" | "renameGroup" | "addGroupMembers" | "leaveGroup" | "groupConversation" | "sendGroupMessage" | "groupTyping" | "suspend" | "unsuspend" | "grantModerator" | "revokeModerator") && (id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')) {
        return Err(err("INVALID_INPUT", "Identifiant invalide."));
    }
    Ok(match action {
        "profile" => (Method::PATCH, "/v1/me".into()),
        "profileCard" => (Method::GET, "/v1/me/card".into()),
        "setEmail" => (Method::PUT, "/v1/me/email".into()),
        // codes de secours et mot de passe depuis une session ouverte (iNetbox 0.23.0)
        "recoveryStatus" => (Method::GET, "/v1/me/recovery-codes".into()),
        "regenerateRecovery" => (Method::POST, "/v1/me/recovery-codes".into()),
        "changePassword" => (Method::PUT, "/v1/me/password".into()),
        "invite" => (Method::POST, "/v1/friend-requests".into()),
        "accept" => (Method::POST, format!("/v1/friend-requests/{id}/accept")),
        "remove" => (Method::DELETE, format!("/v1/friends/{id}")),
        "block" => (Method::POST, format!("/v1/blocks/{id}")),
        "unblock" => (Method::DELETE, format!("/v1/blocks/{id}")),
        "deleteAccount" => (Method::DELETE, "/v1/me".into()),
        "gameInvite" => (Method::POST, "/v1/game-invites".into()),
        "dismissInvite" => (Method::DELETE, format!("/v1/game-invites/{id}")),
        "favorite" => (Method::PUT, format!("/v1/friends/{id}/favorite")),
        "unfavorite" => (Method::DELETE, format!("/v1/friends/{id}/favorite")),
        "friendProfile" => (Method::GET, format!("/v1/friends/{id}/profile")),
        "commonGames" => (Method::GET, format!("/v1/friends/{id}/common-games")),
        // fiche d'un joueur croisé dans un groupe ou la Communauté
        "player" => (Method::GET, format!("/v1/players/{id}")),
        "conversation" => (Method::GET, format!("/v1/messages/{id}")),
        "sendMessage" => (Method::POST, "/v1/messages".into()),
        "typing" => (Method::POST, format!("/v1/messages/{id}/typing")),
        // groupes de discussion (messages privés à plusieurs)
        "groups" => (Method::GET, "/v1/groups".into()),
        "createGroup" => (Method::POST, "/v1/groups".into()),
        "renameGroup" => (Method::PATCH, format!("/v1/groups/{id}")),
        "addGroupMembers" => (Method::POST, format!("/v1/groups/{id}/members")),
        "leaveGroup" => (Method::DELETE, format!("/v1/groups/{id}/members/me")),
        "groupConversation" => (Method::GET, format!("/v1/groups/{id}/messages")),
        "sendGroupMessage" => (Method::POST, format!("/v1/groups/{id}/messages")),
        "groupTyping" => (Method::POST, format!("/v1/groups/{id}/typing")),
        "activity" => (Method::GET, "/v1/activity".into()),
        "library" => (Method::PUT, "/v1/library".into()),
        "libraryStats" => (Method::PUT, "/v1/library/stats".into()),
        "shares" => (Method::GET, "/v1/shares".into()),
        // mur d'iBox Community : images et accueils partagés (iNetbox 0.25.0)
        "wall" => (Method::GET, "/v1/shares?layouts=1".into()),
        "shareAchievements" => (Method::POST, "/v1/activity/achievements".into()),
        "deleteShare" => (Method::DELETE, format!("/v1/shares/{id}")),
        "react" => (Method::PUT, format!("/v1/shares/{id}/reaction")),
        "unreact" => (Method::DELETE, format!("/v1/shares/{id}/reaction")),
        "comments" => (Method::GET, format!("/v1/shares/{id}/comments")),
        "comment" => (Method::POST, format!("/v1/shares/{id}/comments")),
        "mentions" => (Method::GET, "/v1/mentions".into()),
        "deleteComment" => (Method::DELETE, format!("/v1/comments/{id}")),
        // modération de la Communauté (iNetbox 0.20.0) : les droits sont vérifiés par le serveur
        "report" => (Method::POST, "/v1/reports".into()),
        "moderation" => (Method::GET, "/v1/moderation".into()),
        "moderate" => (Method::POST, "/v1/moderation/actions".into()),
        "suspend" => (Method::PUT, format!("/v1/moderation/suspensions/{id}")),
        "unsuspend" => (Method::DELETE, format!("/v1/moderation/suspensions/{id}")),
        "grantModerator" => (Method::PUT, format!("/v1/moderation/team/{id}")),
        "revokeModerator" => (Method::DELETE, format!("/v1/moderation/team/{id}")),
        // modération depuis Discord (iNetbox 0.21.0) : code à taper dans /link, ou liaison retirée
        "discordLink" => (Method::POST, "/v1/moderation/discord-link".into()),
        "discordUnlink" => (Method::DELETE, "/v1/moderation/discord-link".into()),
        _ => return Err(err("INVALID_ACTION", "Action iNetbox inconnue.")),
    })
}
pub(crate) fn activity(app: &AppHandle) -> Option<Value> {
    let lib = app.state::<crate::library::commands::LibraryState>();
    let launched = crate::launcher::commands::launch_status(app.state());
    lib.with(|conn| {
        if let Some(running) = launched {
            let (title, platform): (String, String) = conn.query_row("SELECT title,platform_id FROM games WHERE id=?1", [running.game_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
            let detached = platform == "pc" && crate::pc::launch_target(conn, running.game_id).map(|p| p.detached).unwrap_or(true);
            if !detached { return Ok(Some(json!({ "title": title.chars().take(160).collect::<String>(), "platformId": platform }))); }
        }
        // jeu PC lancé par sa boutique (Epic, Steam…) ou hors d'iBox
        Ok(crate::pc::running::detect(conn).map(|(_, title)| json!({ "title": title.chars().take(160).collect::<String>(), "platformId": "pc" })))
    }).ok().flatten()
}
/// Communauté : envoi d'une capture (octets bruts, jusqu'à 8 Mo) sans bloquer le reste d'iNetbox.
/// La miniature (JPEG, facultative) est ajoutée à la fin du corps et annoncée par `thumb`.
pub(crate) fn upload_share(meta: &[(&str, String)], mut bytes: Vec<u8>, thumb: Option<Vec<u8>>) -> Result<Value> {
    let mut meta = meta.to_vec();
    if let Some(t) = thumb {
        meta.push(("thumb", t.len().to_string()));
        bytes.extend_from_slice(&t);
    }
    upload("/v1/shares", &meta, bytes)
}
/// Mur d'iBox Community : accueil partagé (aperçu JPEG, description légère, miniature JPEG, à la suite).
pub(crate) fn upload_layout(meta: &[(&str, String)], body: Vec<u8>) -> Result<Value> {
    upload("/v1/layouts", meta, body)
}
fn upload(path: &str, meta: &[(&str, String)], bytes: Vec<u8>) -> Result<Value> {
    let token = keys::get(&credential()).map_err(|_| vault_error())?.ok_or_else(|| err("UNAUTHENTICATED", "Connectez-vous à iNetbox pour partager."))?;
    let client = Client::builder().timeout(Duration::from_secs(120)).connect_timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none()).build().map_err(|_| err("NETWORK_ERROR", "Connexion indisponible."))?;
    let mut url = base_url(SERVICE)?.join(path).map_err(|_| err("CONFIG_ERROR", "Route invalide."))?;
    url.query_pairs_mut().extend_pairs(meta.iter().map(|(k, v)| (*k, v.as_str())));
    let response = crate::client_proof::attach(client.post(url.clone()), "POST", &url).bearer_auth(token).header("content-type", "application/octet-stream").body(bytes).send()
        .map_err(|_| err("NETWORK_ERROR", "iNetbox est injoignable."))?;
    let status = response.status();
    let retry = response.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<u64>().ok());
    let value: Value = response.json().unwrap_or(Value::Null);
    if status.is_success() { return Ok(value); }
    // trois publications par jour (iNetbox 0.18.0) : l'attente vient du serveur, jamais son texte
    if value["error"]["code"].as_str() == Some("DAILY_SHARE_LIMIT") {
        return Err(Error { retry_after_seconds: retry, ..err("DAILY_SHARE_LIMIT", "Trois publications par jour au plus.") });
    }
    if value["error"]["code"].as_str() == Some("DAILY_LAYOUT_LIMIT") {
        return Err(Error { retry_after_seconds: retry, ..err("DAILY_LAYOUT_LIMIT", "Deux accueils par jour au plus.") });
    }
    if value["error"]["code"].as_str() == Some("COMMUNITY_SUSPENDED") { return Err(err("COMMUNITY_SUSPENDED", SUSPENDED)); }
    Err(match status.as_u16() {
        401 => err("UNAUTHENTICATED", "Connectez-vous à iNetbox pour partager."),
        413 => err("TOO_LARGE", "Capture trop lourde pour être partagée."),
        429 => err("RATE_LIMITED", "Vous avez beaucoup partagé : réessayez un peu plus tard."),
        _ => err("SERVICE_ERROR", "Le partage a échoué. Réessayez dans un instant."),
    })
}

/// Communauté : image ou clip d'un partage visible (PNG ou GIF, 8 Mo au plus), ou sa miniature JPEG.
pub(crate) fn share_media(id: &str, thumb: bool) -> Result<Vec<u8>> {
    if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') { return Err(err("INVALID_INPUT", "Identifiant invalide.")); }
    let token = keys::get(&credential()).map_err(|_| vault_error())?.ok_or_else(|| err("UNAUTHENTICATED", "Connectez-vous à iNetbox."))?;
    let client = Client::builder().timeout(Duration::from_secs(60)).redirect(reqwest::redirect::Policy::none()).build()
        .map_err(|_| err("NETWORK_ERROR", "Connexion indisponible."))?;
    let url = base_url(SERVICE)?.join(&format!("/v1/shares/{id}/{}", if thumb { "thumb" } else { "media" })).map_err(|_| err("CONFIG_ERROR", "Route invalide."))?;
    let response = crate::client_proof::attach(client.get(url.clone()), "GET", &url).bearer_auth(token).send().map_err(|_| err("NETWORK_ERROR", "iNetbox est injoignable."))?;
    if !response.status().is_success() { return Err(err("NOT_FOUND", "Capture indisponible.")); }
    let mut bytes = Vec::new();
    response.take(8 * 1024 * 1024 + 1).read_to_end(&mut bytes).map_err(|_| err("NETWORK_ERROR", "Téléchargement interrompu."))?;
    let image = bytes.starts_with(&[0x89, b'P', b'N', b'G']) || bytes.starts_with(b"GIF8") || bytes.starts_with(&[0xff, 0xd8, 0xff]);
    if bytes.len() > 8 * 1024 * 1024 || !image { return Err(err("INVALID_RESPONSE", "Capture invalide.")); }
    Ok(bytes)
}

/// Fichiers joints d'un accueil du mur (zip), `None` s'il est parti sans (ou serveur d'avant 0.26.0).
pub(crate) fn share_files(id: &str) -> Result<Option<Vec<u8>>> {
    if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') { return Err(err("INVALID_INPUT", "Identifiant invalide.")); }
    let token = keys::get(&credential()).map_err(|_| vault_error())?.ok_or_else(|| err("UNAUTHENTICATED", "Connectez-vous à iNetbox."))?;
    let client = Client::builder().timeout(Duration::from_secs(120)).redirect(reqwest::redirect::Policy::none()).build()
        .map_err(|_| err("NETWORK_ERROR", "Connexion indisponible."))?;
    let url = base_url(SERVICE)?.join(&format!("/v1/shares/{id}/files")).map_err(|_| err("CONFIG_ERROR", "Route invalide."))?;
    let response = crate::client_proof::attach(client.get(url.clone()), "GET", &url).bearer_auth(token).send().map_err(|_| err("NETWORK_ERROR", "iNetbox est injoignable."))?;
    if response.status() == reqwest::StatusCode::NOT_FOUND { return Ok(None); }
    if !response.status().is_success() { return Err(err("NETWORK_ERROR", "Images de l'accueil indisponibles.")); }
    let max = crate::home_share::WALL_FILES_MAX;
    let mut bytes = Vec::new();
    response.take(max + 1).read_to_end(&mut bytes).map_err(|_| err("NETWORK_ERROR", "Téléchargement interrompu."))?;
    if bytes.len() as u64 > max || !bytes.starts_with(b"PK\x03\x04") { return Err(err("INVALID_RESPONSE", "Images de l'accueil invalides.")); }
    Ok(Some(bytes))
}

/// Description d'un accueil partagé dans le mur (`home.json` allégé, 256 Ko au plus).
pub(crate) fn share_layout(id: &str) -> Result<String> {
    if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') { return Err(err("INVALID_INPUT", "Identifiant invalide.")); }
    let token = keys::get(&credential()).map_err(|_| vault_error())?.ok_or_else(|| err("UNAUTHENTICATED", "Connectez-vous à iNetbox."))?;
    let client = Client::builder().timeout(Duration::from_secs(60)).redirect(reqwest::redirect::Policy::none()).build()
        .map_err(|_| err("NETWORK_ERROR", "Connexion indisponible."))?;
    let url = base_url(SERVICE)?.join(&format!("/v1/shares/{id}/layout")).map_err(|_| err("CONFIG_ERROR", "Route invalide."))?;
    let response = crate::client_proof::attach(client.get(url.clone()), "GET", &url).bearer_auth(token).send().map_err(|_| err("NETWORK_ERROR", "iNetbox est injoignable."))?;
    if !response.status().is_success() { return Err(err("NOT_FOUND", "Cet accueil n'est plus partagé.")); }
    let mut bytes = Vec::new();
    response.take(256 * 1024 + 1).read_to_end(&mut bytes).map_err(|_| err("NETWORK_ERROR", "Téléchargement interrompu."))?;
    if bytes.len() > 256 * 1024 { return Err(err("INVALID_RESPONSE", "Accueil invalide.")); }
    let text = String::from_utf8(bytes).map_err(|_| err("INVALID_RESPONSE", "Accueil invalide."))?;
    if !serde_json::from_str::<Value>(&text).is_ok_and(|v| v.is_object()) { return Err(err("INVALID_RESPONSE", "Accueil invalide.")); }
    Ok(text)
}

/// Amis du compte connecté (partage d'un clip par iClips : `share.rs`).
pub(crate) fn friends(app: &AppHandle) -> std::result::Result<Vec<Value>, String> {
    let snap = perform(app, "snapshot", Value::Null, None).map_err(|e| e.message)?;
    Ok(snap["friends"].as_array().cloned().unwrap_or_default())
}

/// Message privé à un ami (lien d'un clip partagé par iClips), mêmes limites que la discussion.
pub(crate) fn send_message(app: &AppHandle, friend: &str, body: &str) -> std::result::Result<(), String> {
    if friend.len() != 36 || !friend.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err("Ami inconnu.".into());
    }
    perform(app, "sendMessage", json!({ "friendId": friend, "body": body }), None).map(drop).map_err(|e| e.message)
}

fn perform(app: &AppHandle, action: &str, body: Value, id: Option<String>) -> Result<Value> {
    let _guard = LOCK.lock().map_err(|_| vault_error())?;
    if CLIENT.get().is_none() {
        let client = Client::builder().timeout(Duration::from_secs(75)).connect_timeout(Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::none()).build().map_err(|_| err("NETWORK_ERROR", "Connexion indisponible."))?;
        let _ = CLIENT.set(client);
    }
    let client = CLIENT.get().unwrap();
    if action == "info" { return Ok(json!({ "url": SERVICE, "local": base_url(SERVICE)?.scheme() == "http" })); }
    // connexion, création, ou mot de passe oublié avec un code de secours (iNetbox 0.23.0)
    if matches!(action, "login" | "register" | "recover") {
        if keys::get(&credential()).map_err(|_| vault_error())?.is_some() { return Err(err("SESSION_EXISTS", "Déconnectez le compte actuel avant de changer de compte.")); }
        let value = http(client, Method::POST, &format!("/v1/auth/{action}"), None, Some(&body))?;
        let token = value["token"].as_str().filter(|t| t.len() == 43).ok_or_else(|| err("INVALID_RESPONSE", "Session invalide."))?;
        public_user(&value["user"])?;
        if keys::set(&credential(), token).is_err() {
            let _ = http(client, Method::POST, "/v1/auth/logout", Some(token), None);
            return Err(vault_error());
        }
        let mut user = set_user(value["user"].clone())?;
        // montrés une fois : codes de secours d'un nouveau compte, codes restants, échecs depuis la dernière visite
        if let Some(codes) = recovery_codes(&value["recoveryCodes"]) { user["recoveryCodes"] = codes; }
        if let Some(left) = value["recoveryCodesLeft"].as_u64() { user["recoveryCodesLeft"] = left.into(); }
        if let Some(failed) = value["failedAttempts"].as_u64().filter(|n| *n > 0) { user["failedAttempts"] = failed.into(); }
        return Ok(user);
    }
    let token = keys::get(&credential()).map_err(|_| vault_error())?;
    if action == "restore" && token.is_none() { return Ok(Value::Null); }
    let token = token.ok_or_else(|| err("UNAUTHENTICATED", "Connectez-vous à iNetbox."))?;
    if matches!(action, "logout" | "logoutAll") {
        let path = if action == "logoutAll" { "/v1/auth/logout-all" } else { "/v1/auth/logout" };
        let result = http(client, Method::POST, path, Some(&token), None);
        clear_session()?;
        return Ok(json!({ "revoked": result.is_ok() || result.as_ref().err().is_some_and(|e| e.code == "UNAUTHENTICATED") }));
    }
    let result = (|| {
        match action {
            "restore" => set_user(http(client, Method::GET, "/v1/me", Some(&token), None)?),
            "snapshot" => {
                if let Some((_, value)) = SNAPSHOT.lock().map_err(|_| vault_error())?.as_ref().filter(|(at, _)| at.elapsed() < Duration::from_secs(8)) {
                    return Ok(value.clone());
                }
                if let Some(p) = snapshot_parts(client, &token)? {
                    let user = set_user(p["me"].clone())?;
                    let snapshot = json!({ "user": user, "friends": p["friends"]["items"], "invitations": p["invitations"]["items"], "blocks": p["blocks"]["items"],
                        "gameInvites": p["gameInvites"]["items"], "gameInvitesSupported": true, "unread": p["unread"]["items"], "socialSupported": true, "mentions": p["mentions"]["items"] });
                    *SNAPSHOT.lock().map_err(|_| vault_error())? = Some((Instant::now(), snapshot.clone()));
                    return Ok(snapshot);
                }
                let user = set_user(http(client, Method::GET, "/v1/me", Some(&token), None)?)?;
                let friends = http(client, Method::GET, "/v1/friends", Some(&token), None)?;
                let invitations = http(client, Method::GET, "/v1/friend-requests", Some(&token), None)?;
                let blocks = http(client, Method::GET, "/v1/blocks", Some(&token), None)?;
                // invitations à jouer : absentes d'un serveur plus ancien (404) → liste vide
                let (games, supported) = match http(client, Method::GET, "/v1/game-invites", Some(&token), None) {
                    Ok(v) => (v["items"].clone(), true),
                    Err(e) if e.code == "NOT_FOUND" => (json!([]), false),
                    Err(e) => return Err(e),
                };
                // messages non lus : absents d'un serveur sans « social-v2 »
                let (unread, social) = match http(client, Method::GET, "/v1/messages", Some(&token), None) {
                    Ok(v) => (v["items"].clone(), true),
                    Err(e) if e.code == "NOT_FOUND" => (json!([]), false),
                    Err(e) => return Err(e),
                };
                // mentions « @ami » de la Communauté : absentes d'un serveur plus ancien → liste vide
                let mentions = match http(client, Method::GET, "/v1/mentions", Some(&token), None) {
                    Ok(v) => v["items"].clone(),
                    Err(e) if e.code == "NOT_FOUND" => json!([]),
                    Err(_) => json!([]),
                };
                let snapshot = json!({ "user": user, "friends": friends["items"], "invitations": invitations["items"], "blocks": blocks["items"],
                    "gameInvites": games, "gameInvitesSupported": supported, "unread": unread, "socialSupported": social, "mentions": mentions });
                *SNAPSHOT.lock().map_err(|_| vault_error())? = Some((Instant::now(), snapshot.clone()));
                Ok(snapshot)
            }
            "heartbeat" => {
                let user = USER.lock().map_err(|_| vault_error())?.clone().unwrap_or(Value::Null);
                let online = user["privacy"]["shareOnline"].as_bool().unwrap_or(false);
                if !online { return Ok(Value::Null); }
                let game = if user["privacy"]["shareGame"].as_bool().unwrap_or(false) { activity(app) } else { None };
                let payload = json!({ "status": "online", "game": game });
                let mut last = HEARTBEAT.lock().map_err(|_| vault_error())?;
                if last.as_ref().is_some_and(|(at, old)| *old == payload && at.elapsed() < Duration::from_secs(20)) {
                    return Ok(Value::Null);
                }
                let result = http(client, Method::PUT, "/v1/presence", Some(&token), Some(&payload))?;
                *last = Some((Instant::now(), payload));
                Ok(result)
            }
            "owners" => {
                let key = body["key"].as_str().filter(|k| !k.is_empty() && k.len() <= 220).ok_or_else(|| err("INVALID_INPUT", "Jeu invalide."))?;
                http(client, Method::GET, &format!("/v1/library/owners?key={}", encode(key)), Some(&token), None)
            }
            _ => {
                let (method, mut path) = route(action, id.as_deref())?;
                let mut payload = if body.is_null() { None } else { Some(&body) };
                // conversation : seulement les messages récents (nombre entier, jamais de texte libre)
                if action == "conversation" || action == "groupConversation" {
                    if let Some(after) = body.get("after").and_then(Value::as_u64) { path.push_str(&format!("?after={after}")); }
                    payload = None;
                }
                let value = http(client, method, &path, Some(&token), payload)?;
                if action == "deleteAccount" { clear_session()?; }
                if matches!(action, "profile" | "setEmail") {
                    if body.get("shareOnline").is_some() || body.get("shareGame").is_some() {
                        *HEARTBEAT.lock().map_err(|_| vault_error())? = None;
                    }
                    let user = set_user(value)?;
                    if let Some((_, snapshot)) = SNAPSHOT.lock().map_err(|_| vault_error())?.as_mut() { snapshot["user"] = user.clone(); }
                    return Ok(user);
                }
                if matches!(action, "invite" | "accept" | "remove" | "block" | "unblock" | "favorite" | "unfavorite" | "dismissInvite") {
                    *SNAPSHOT.lock().map_err(|_| vault_error())? = None;
                }
                Ok(value)
            }
        }
    })();
    if result.as_ref().err().is_some_and(|e| e.code == "UNAUTHENTICATED") && action != "deleteAccount" { clear_session()?; }
    result
}
#[tauri::command]
pub async fn inetbox_call(app: AppHandle, action: String, body: Option<Value>, id: Option<String>) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || perform(&app, &action, body.unwrap_or(Value::Null), id))
        .await.map_err(|_| err("INTERNAL_ERROR", "iNetbox est indisponible."))?
}
/// Native timer keeps presence alive even when the WebView is minimized.
pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let mut watch = crate::power::SleepWatch::default();
        loop {
            // toutes les 10 s au premier plan, 30 s en arrière-plan ou sur batterie, 45 s les deux : messages et
            // activité des amis arrivent vite (présence envoyée au plus toutes les 20 s)
            let on_battery = crate::power::status().on_battery;
            let playing = app.try_state::<crate::launcher::commands::LauncherState>().is_some_and(|s| s.running.lock().is_ok_and(|r| r.is_some()));
            // fenêtre cachée, réduite ou partie en cours : personne ne regarde la liste d'amis
            let shown = app.get_webview_window("main").is_some_and(|w| w.is_visible().unwrap_or(true) && !w.is_minimized().unwrap_or(false));
            std::thread::sleep(crate::power::pulse_interval(on_battery, playing || !shown));
            // sortie de veille (Steam Deck) : l'interface reprend ses veilles, le pouls part aussitôt
            if watch.check(Duration::from_secs(20)) {
                let _ = app.emit("system-resumed", ());
            }
            if ACTIVE.load(Ordering::Relaxed) && now() >= RETRY_AT.load(Ordering::Relaxed) {
                let _ = perform(&app, "heartbeat", Value::Null, None);
                pulse(&app);
            }
        }
    });
}
/// Encodage d'un paramètre d'adresse (tout sauf lettres, chiffres et -_.~).
fn encode(raw: &str) -> String {
    raw.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// Ce qui a déjà été vu, pour n'annoncer que les nouveautés.
#[derive(Default)]
struct Seen { user: String, games: HashMap<String, String>, requests: HashSet<String>, unread: HashMap<String, u64>, invites: HashSet<String>, mentions: HashSet<String> }
static SEEN: Mutex<Option<Seen>> = Mutex::new(None);

/// Actualisation native (même iBox réduit) : l'interface reçoit l'état des amis,
/// et chaque nouveauté devient une notification en bas à droite.
fn pulse(app: &AppHandle) {
    let Ok(snap) = perform(app, "snapshot", Value::Null, None) else { return };
    let _ = app.emit_to("main", "inetbox-snapshot", &snap);
    for toast in news(&snap) { crate::toast::push(app, toast); }
    // invitations Remote Play (aussi sur Steam Deck, invité) : seulement si la fonction est activée
    // et les demandes acceptées
    crate::remote_play::online::pulse(app);
}
fn news(snap: &Value) -> Vec<Value> {
    let Ok(mut guard) = SEEN.lock() else { return vec![] };
    let user = snap["user"]["id"].as_str().unwrap_or_default().to_string();
    let first = guard.as_ref().is_none_or(|s| s.user != user);
    let list = |k: &str| snap[k].as_array().cloned().unwrap_or_default();
    let s = |v: &Value, k: &str| v[k].as_str().unwrap_or_default().to_string();
    let mut next = Seen { user, ..Default::default() };
    let mut out = vec![];
    let friends = list("friends");
    for f in &friends {
        let game = s(f, "gameTitle");
        if let Some(before) = guard.as_ref().and_then(|g| g.games.get(&s(f, "id"))) {
            if !game.is_empty() && &game != before && !first {
                out.push(json!({ "kind": "game", "friendId": f["id"], "name": f["displayName"], "avatar": f["avatar"], "gameTitle": game, "platformId": f["platformId"] }));
            }
        }
        next.games.insert(s(f, "id"), game);
    }
    for i in list("invitations").iter().filter(|i| i["outgoing"] == false) {
        if !first && !guard.as_ref().is_some_and(|g| g.requests.contains(&s(i, "id"))) {
            out.push(json!({ "kind": "request", "friendId": i["id"], "name": i["displayName"], "avatar": i["avatar"] }));
        }
        next.requests.insert(s(i, "id"));
    }
    for m in list("unread") {
        let (id, at) = (s(&m, "friendId"), m["lastAt"].as_u64().unwrap_or(0));
        if !first && guard.as_ref().and_then(|g| g.unread.get(&id)).is_none_or(|&before| at > before) {
            let avatar = friends.iter().find(|f| f["id"] == m["friendId"]).map(|f| f["avatar"].clone()).unwrap_or(Value::Null);
            out.push(json!({ "kind": "message", "friendId": id, "name": m["displayName"], "avatar": avatar, "body": m["lastBody"] }));
        }
        next.unread.insert(id, at);
    }
    for i in list("gameInvites") {
        if !first && !guard.as_ref().is_some_and(|g| g.invites.contains(&s(&i, "id"))) {
            out.push(json!({ "kind": "invite", "friendId": i["fromId"], "name": i["fromName"], "gameTitle": i["gameTitle"], "platformId": i["platformId"] }));
        }
        next.invites.insert(s(&i, "id"));
    }
    for m in list("mentions") {
        if !first && !guard.as_ref().is_some_and(|g| g.mentions.contains(&s(&m, "id"))) {
            let what = if m["commentId"].is_null() { "vous a mentionné dans une capture" } else { "vous a mentionné dans un commentaire" };
            let title: String = format!("{} {what}", s(&m, "byName")).chars().take(90).collect();
            let body: String = s(&m, "body").chars().take(180).collect();
            out.push(json!({ "kind": "notice", "friendId": "", "name": title, "body": body, "icon": "chat", "tone": "info",
                "link": { "kind": "community", "shareId": m["shareId"] } }));
        }
        next.mentions.insert(s(&m, "id"));
    }
    *guard = Some(next);
    out
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn secure_origin() {
        assert!(base_url("http://127.0.0.1:4318").is_ok());
        assert!(base_url("https://social.example.com").is_ok());
        for url in ["http://remote.example.com", "https://a:b@example.com", "https://example.com?key=x", "file:///tmp/x", "https://example.com/other"] { assert!(base_url(url).is_err()); }
    }
    #[test]
    fn recovery_codes_are_checked() {
        let good = json!(["ABCD-1234-EFGH-5678", "0000-1111-2222-3333"]);
        assert_eq!(recovery_codes(&good), Some(good.clone()));
        assert_eq!(recovery_codes(&json!(["abcd-1234-efgh-5678"])), None);
        assert_eq!(recovery_codes(&json!(["<img src=x>-AAAA-BBBB"])), None);
        assert_eq!(recovery_codes(&Value::Array(vec![json!("ABCD-1234-EFGH-5678"); 13])), None);
        assert_eq!(recovery_codes(&Value::Null), None);
        assert_eq!(route("recoveryStatus", None).unwrap(), (Method::GET, "/v1/me/recovery-codes".into()));
        assert_eq!(route("profileCard", None).unwrap(), (Method::GET, "/v1/me/card".into()));
        assert_eq!(route("changePassword", None).unwrap(), (Method::PUT, "/v1/me/password".into()));
    }
    #[test]
    fn known_routes_only() {
        assert!(route("https://evil.example", None).is_err());
        assert!(route("accept", Some("../me")).is_err());
        assert!(route("conversation", Some("../../v1/me")).is_err());
        assert!(route("typing", Some("x")).is_err());
        assert!(route("groupConversation", Some("../../v1/me")).is_err());
        assert_eq!(route("leaveGroup", Some("123e4567-e89b-12d3-a456-426614174000")).unwrap().1, "/v1/groups/123e4567-e89b-12d3-a456-426614174000/members/me");
        assert_eq!(route("typing", Some("123e4567-e89b-12d3-a456-426614174000")).unwrap().1, "/v1/messages/123e4567-e89b-12d3-a456-426614174000/typing");
        assert_eq!(encode("switch|zelda & co"), "switch%7Czelda%20%26%20co");
        assert_eq!(route("block", Some("550e8400-e29b-41d4-a716-446655440000")).unwrap().1, "/v1/blocks/550e8400-e29b-41d4-a716-446655440000");
        assert_eq!(route("dismissInvite", Some("550e8400-e29b-41d4-a716-446655440000")).unwrap().1, "/v1/game-invites/550e8400-e29b-41d4-a716-446655440000");
        assert!(route("dismissInvite", Some("../x")).is_err());
        assert!(route("player", Some("../../v1/me")).is_err());
        assert_eq!(route("player", Some("550e8400-e29b-41d4-a716-446655440000")).unwrap().1, "/v1/players/550e8400-e29b-41d4-a716-446655440000");
        assert!(route("comment", Some("../../v1/me")).is_err());
        for action in ["suspend", "unsuspend", "grantModerator", "revokeModerator"] { assert!(route(action, Some("../../v1/me")).is_err()); }
        assert_eq!(route("deleteComment", Some("550e8400-e29b-41d4-a716-446655440000")).unwrap().1, "/v1/comments/550e8400-e29b-41d4-a716-446655440000");
    }
    #[test]
    fn tokens_and_extra_fields_never_reach_the_webview() {
        let raw = json!({ "id": "id", "username": "test", "displayName": "Test", "friendCode": "code", "token": "secret", "password_hash": "secret", "privacy": { "shareOnline": false, "shareGame": false, "secret": "secret" } });
        let safe = public_user(&raw).unwrap();
        assert!(safe.get("token").is_none());
        assert!(!safe.to_string().contains("secret"));
        assert!(public_user(&json!({ "id": "broken" })).is_err());
    }
    #[test]
    fn image_refs_are_restored() {
        let hash = "ab".repeat(32);
        let mut value = json!({ "me": { "banner": { "$ref": hash }, "avatar": { "type": "image", "dataUrl": { "$ref": hash } } },
            "friends": { "items": [{ "avatar": { "type": "preset", "id": "cat" } }] },
            "fake": { "$ref": "../../v1/me" }, "extra": { "$ref": hash, "other": 1 } });
        let mut wanted = HashSet::new();
        collect_refs(&value, &mut wanted);
        assert_eq!(wanted.into_iter().collect::<Vec<_>>(), vec![hash.clone()], "empreinte hexadécimale de 64 caractères seulement");
        fill_refs(&mut value, &HashMap::from([(hash.clone(), "data:image/jpeg;base64,AAAA".to_string())]));
        assert_eq!(value["me"]["banner"], "data:image/jpeg;base64,AAAA");
        assert_eq!(value["me"]["avatar"]["dataUrl"], "data:image/jpeg;base64,AAAA");
        assert_eq!(value["friends"]["items"][0]["avatar"]["id"], "cat");
        assert_eq!(value["fake"]["$ref"], "../../v1/me");
        assert_eq!(value["extra"]["other"], 1);
    }
    /// iNetbox local (`IBOX_INETBOX_URL=http://127.0.0.1:4318` à la compilation) : actualisation
    /// groupée, images par référence puis 304, comme dans iBox.
    #[test]
    #[ignore = "requires local iNetbox server"]
    fn local_snapshot_with_refs() {
        let suffix = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos().to_string();
        let username = format!("qs_{}", &suffix[suffix.len()-15..]);
        let password = format!("temporary-qa-{suffix}-password");
        let client = Client::builder().timeout(Duration::from_secs(8)).redirect(reqwest::redirect::Policy::none()).build().unwrap();
        let registered = http(&client, Method::POST, "/v1/auth/register", None, Some(&json!({ "username": username, "password": password, "displayName": "Snapshot test" }))).unwrap();
        let token = registered["token"].as_str().unwrap().to_string();
        let banner = format!("data:image/jpeg;base64,{}", "A".repeat(20000));
        http(&client, Method::PATCH, "/v1/me", Some(&token), Some(&json!({ "banner": banner }))).unwrap();
        let first = snapshot_parts(&client, &token).unwrap().expect("serveur 0.19");
        assert_eq!(first["me"]["banner"], banner.as_str(), "référence résolue");
        let tag = PARTS.lock().unwrap().as_ref().map(|(t, _)| t.clone()).expect("empreinte gardée");
        let (status, _, _) = send(&client, Method::GET, "/v1/snapshot", Some(&token), None, true, Some(&tag)).unwrap();
        assert_eq!(status, 304);
        assert_eq!(snapshot_parts(&client, &token).unwrap().unwrap(), first, "304 : même contenu");
        assert_eq!(http(&client, Method::GET, "/v1/me", Some(&token), None).unwrap()["banner"], banner.as_str());
        http(&client, Method::DELETE, "/v1/me", Some(&token), Some(&json!({ "password": password }))).unwrap();
    }
    /// Opt-in integration test using only its own temporary account and vault entry.
    #[test]
    #[ignore = "requires local iNetbox server and Windows credential vault"]
    fn local_http_and_windows_vault() {
        let suffix = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos().to_string();
        let username = format!("qa_{}", &suffix[suffix.len()-15..]);
        let password = format!("temporary-qa-{suffix}-password");
        let key = format!("inetbox-test-{suffix}");
        let client = Client::builder().timeout(Duration::from_secs(8)).redirect(reqwest::redirect::Policy::none()).build().unwrap();
        let registered = http(&client, Method::POST, "/v1/auth/register", None, Some(&json!({ "username": username, "password": password, "displayName": "Native test (temporary)" }))).unwrap();
        let token = registered["token"].as_str().unwrap().to_string();
        let check = (|| -> Result<()> {
            let safe = public_user(&registered["user"])?;
            assert!(safe.get("token").is_none());
            keys::set(&key, &token).map_err(|_| vault_error())?;
            let restored = keys::get(&key).map_err(|_| vault_error())?.unwrap();
            assert!(restored == token, "vault token mismatch");
            let user = http(&client, Method::GET, "/v1/me", Some(&restored), None)?;
            assert_eq!(user["username"], username);
            http(&client, Method::POST, "/v1/auth/logout", Some(&restored), None)?;
            assert_eq!(http(&client, Method::GET, "/v1/me", Some(&restored), None).unwrap_err().code, "UNAUTHENTICATED");
            Ok(())
        })();
        // Cleanup is attempted even if the vault check failed.
        let _ = keys::delete(&key);
        let login = http(&client, Method::POST, "/v1/auth/login", None, Some(&json!({ "username": username, "password": password }))).unwrap();
        http(&client, Method::DELETE, "/v1/me", login["token"].as_str(), Some(&json!({ "password": password }))).unwrap();
        check.unwrap();
    }
}
