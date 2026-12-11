//! Client des routes `/v1/netplay` d'iNetbox (`docs/ONLINE-MULTIPLAYER.md` §5.1). Séparé du
//! transport iNetbox général, comme celui du Remote Play : un long-poll de 25 s ne bloque jamais
//! le reste (amis, messages). Le jeton reste natif.

use std::io::Read;
use std::time::Duration;

use reqwest::blocking::Client;
use reqwest::{Method, Url};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

use crate::remote_play::online::api::{error, is_uuid, message_for, ApiError, Device};

use super::types::{Code, FriendLobby, GameRef, Invite, JoinRequests, LobbyState, Manifest, Phase, Problem, Role, Room, SignedTicket, Visibility};

pub type Result<T> = std::result::Result<T, ApiError>;

/// Attente maximale d'un long-poll (côté serveur : 25 s).
pub const MAX_WAIT_SECS: u64 = 25;
/// Plafond d'une réponse d'iNetbox : état du salon (24 Ko) et tchat (50 messages de 300 caractères).
const MAX_RESPONSE: usize = 256 * 1024;

/// Ce dont la session a besoin d'iNetbox ; remplacé par un faux serveur dans les essais.
pub trait Lobbies: Send + Sync {
    fn create(&self, game: &GameRef, max_players: u8, manifest: &Manifest, open: &Opening) -> Result<LobbyState>;
    fn poll(&self, lobby: &str, since: u64, wait_secs: u64) -> Result<LobbyState>;
    fn invite(&self, lobby: &str, friend: &str) -> Result<()>;
    fn invites(&self) -> Result<Vec<Invite>>;
    fn decline(&self, invite: &str) -> Result<()>;
    /// `manifest` None : vérification en cours (le manifeste de l'hôte n'est connu qu'une fois entré).
    fn join(&self, lobby: &str, manifest: Option<&Manifest>, role: Role, password: Option<&str>) -> Result<LobbyState>;
    /// Salons publics et privés ouverts.
    fn rooms(&self) -> Result<Vec<Room>>;
    /// Signale un salon (son hôte) ou l'un de ses joueurs.
    fn report(&self, lobby: &str, reason: &str, account: Option<&str>) -> Result<()>;
    /// Réglages modifiés par l'hôte.
    fn settings(&self, lobby: &str, settings: &RoomSettings) -> Result<LobbyState>;
    /// Message du tchat : texte libre ou phrase toute faite.
    fn say(&self, lobby: &str, message: &ChatInput) -> Result<LobbyState>;
    fn unsay(&self, lobby: &str, message: &str) -> Result<()>;
    fn update_me(&self, lobby: &str, update: &MeUpdate) -> Result<LobbyState>;
    fn start(&self, lobby: &str, ticket: &SignedTicket) -> Result<LobbyState>;
    fn stop(&self, lobby: &str) -> Result<LobbyState>;
    fn connections(&self, lobby: &str, connected: &[String]) -> Result<LobbyState>;
    fn kick(&self, lobby: &str, account: &str) -> Result<()>;
    fn leave(&self, lobby: &str) -> Result<()>;
    fn close(&self, lobby: &str) -> Result<()>;
    /// Appareils actifs déclarés par un ami (route Remote Play existante).
    fn friend_devices(&self, friend: &str) -> Result<Vec<Device>>;
    /// Appareils de l'hôte du salon, pour vérifier son ticket : ouvert à tout membre, ami ou non (salons
    /// publics et privés, bogue B1 du banc). iNetbox plus ancien sans la route : repli sur `friend_devices`.
    fn host_devices(&self, lobby: &str, host: &str) -> Result<Vec<Device>>;
}

/// Ouverture d'un salon : visibilité, mot de passe (salon privé) et nom (salons listés).
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Opening {
    /// Absente pour un salon entre amis : un iNetbox d'avant les salons (schéma strict) l'accepte toujours.
    #[serde(default, skip_serializing_if = "is_friends")]
    pub visibility: Visibility,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Jaquette de l'hôte, lue dans sa bibliothèque (`session::host_create`) ; montrée dans la liste.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover: Option<String>,
    /// Salon Dolphin en réseau local (jeux GameCube à mode LAN). Jamais envoyé à iNetbox : il le lit
    /// dans le manifeste de l'hôte.
    #[serde(default, skip_serializing)]
    pub lan: bool,
}

/// Adresse de jaquette qu'iNetbox accepte pour un salon : une source d'images connue en https
/// (même liste que `COVER_HOSTS` côté serveur). Une image d'ailleurs révélerait l'adresse IP de
/// ceux qui regardent la liste.
pub fn cover_allowed(url: &str) -> bool {
    url.len() <= 600
        && reqwest::Url::parse(url).is_ok_and(|u| {
            u.scheme() == "https"
                && u.username().is_empty()
                && u.password().is_none()
                && u.port().is_none()
                && (crate::metadata::libretro_thumbs::is_mirror_url(url) || u.host_str().is_some_and(|h| crate::metadata::steamgriddb::IMAGE_HOSTS.contains(&h)))
        })
}

/// Réglages d'un salon ouvert, changés par l'hôte (`PATCH /v1/netplay/lobbies/:id`). Absent : inchangé.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomSettings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visibility: Option<Visibility>,
    /// Nouveau mot de passe (salon privé seulement).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    /// `Some(None)` retire le nom.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_players: Option<u8>,
    /// Lue dans la bibliothèque de l'hôte (`session::update_settings`), jamais envoyée par l'interface.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover: Option<Option<String>>,
}

impl RoomSettings {
    /// Ce qui part à iNetbox : textes rognés, nom vide retiré, jaquette d'une source connue seulement.
    pub fn cleaned(&self) -> RoomSettings {
        let trim = |s: &str| s.trim().to_string();
        RoomSettings {
            visibility: self.visibility,
            password: self.password.as_deref().map(trim).filter(|p| !p.is_empty()),
            name: self.name.as_ref().map(|n| n.as_deref().map(trim).filter(|n| !n.is_empty())),
            max_players: self.max_players,
            cover: self.cover.as_ref().map(|c| c.clone().filter(|c| cover_allowed(c))),
        }
    }
}

/// Message envoyé dans le tchat d'un salon.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", untagged)]
pub enum ChatInput {
    Text { text: String },
    Quick { quick: String },
}

fn is_friends(v: &Visibility) -> bool {
    *v == Visibility::Friends
}

impl Opening {
    /// Ce qui part à iNetbox : mot de passe seulement pour un salon privé, nom seulement s'il est listé.
    pub fn cleaned(&self) -> Opening {
        let trim = |s: &Option<String>| s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
        Opening {
            visibility: self.visibility,
            password: if self.visibility == Visibility::Private { trim(&self.password) } else { None },
            name: if self.visibility == Visibility::Friends { None } else { trim(&self.name) },
            cover: if self.visibility == Visibility::Friends { None } else { self.cover.clone().filter(|c| cover_allowed(c)) },
            lan: self.lan,
        }
    }
}

/// Mise à jour partielle de sa propre ligne.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeUpdate {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub manifest: Option<Manifest>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<Role>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub phase: Option<Phase>,
    /// `Some(None)` efface le problème publié.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<Option<Code>>,
}

/// `actual` d'un INETBOX_DOWN quand le serveur répond mais refuse la demande (serveur plus ancien que cet iBox).
pub const OUTDATED: &str = "outdated";

/// Erreur d'iNetbox rendue en problème affichable quand elle en est un.
pub fn as_problem(e: &ApiError) -> Problem {
    match e.code.as_str() {
        "NOT_FOUND" => Problem::new(Code::LobbyGone),
        "LOBBY_FULL" => Problem::new(Code::LobbyFull),
        // demande refusée par un serveur qui ne la connaît pas encore (route absente, champs inconnus) : pas une panne
        "INVALID_INPUT" | "UNKNOWN_ROUTE" => Problem { actual: Some(OUTDATED.into()), ..Problem::new(Code::InetboxDown) },
        _ => Problem::new(Code::InetboxDown),
    }
}

fn check_id(id: &str) -> Result<&str> {
    if is_uuid(id) { Ok(id) } else { Err(error("INVALID_INPUT", "Identifiant invalide.")) }
}

pub struct NetApi {
    base: Url,
    token: String,
    client: Client,
}

impl NetApi {
    pub fn new(base: &str, token: String) -> Result<NetApi> {
        let base = Url::parse(base).map_err(|_| error("CONFIG_ERROR", "Adresse iNetbox invalide."))?;
        let local = matches!(base.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
        if !(base.scheme() == "https" || (base.scheme() == "http" && local)) {
            return Err(error("CONFIG_ERROR", "iNetbox exige HTTPS, sauf en local."));
        }
        let client = Client::builder()
            .timeout(Duration::from_secs(MAX_WAIT_SECS + 20))
            .connect_timeout(Duration::from_secs(20))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| error("NETWORK_ERROR", "Connexion indisponible."))?;
        Ok(NetApi { base, token, client })
    }

    /// Compte iNetbox connecté.
    pub fn connected() -> Result<(NetApi, String)> {
        let (base, token, me) = crate::inetbox::rp_context().map_err(|e| error("UNAUTHENTICATED", e.message()))?;
        Ok((NetApi::new(&base, token)?, me))
    }

    fn call(&self, method: Method, path: &str, body: Option<&Value>) -> Result<Value> {
        let url = self.base.join(path).map_err(|_| error("CONFIG_ERROR", "Route invalide."))?;
        let mut request = crate::client_proof::attach(self.client.request(method.clone(), url.clone()), method.as_str(), &url).bearer_auth(&self.token);
        if let Some(b) = body {
            request = request.json(b);
        }
        let response = request.send().map_err(|_| error("NETWORK_ERROR", "iNetbox est injoignable."))?;
        let status = response.status().as_u16();
        let mut bytes = Vec::new();
        response.take(MAX_RESPONSE as u64 + 1).read_to_end(&mut bytes).map_err(|_| error("NETWORK_ERROR", "Réponse iNetbox interrompue."))?;
        if bytes.len() > MAX_RESPONSE {
            return Err(error("INVALID_RESPONSE", "Réponse iNetbox trop volumineuse."));
        }
        let value: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        if !(200..300).contains(&status) {
            let code = value["error"]["code"].as_str().unwrap_or_default();
            return Err(match code {
                "LOBBY_FULL" => error("LOBBY_FULL", "La partie est complète."),
                "CLIENT_NOT_ALLOWED" => error("OFFICIAL_ONLY", crate::inetbox::OFFICIAL_ONLY),
                // salon fermé (410 LOBBY_GONE) ou membre exclu (410 REMOVED) : fin du salon pour cet iBox
                "LOBBY_GONE" | "REMOVED" | "NOT_FOUND" => error("NOT_FOUND", "Le salon n'existe plus."),
                "WRONG_PASSWORD" => error("WRONG_PASSWORD", "Mot de passe incorrect."),
                "BANNED" => error("BANNED", "L'hôte vous a retiré de ce salon."),
                "COMMUNITY_SUSPENDED" => error("COMMUNITY_SUSPENDED", "Votre accès à la Communauté est suspendu."),
                "REPORT_LIMIT" => error("REPORT_LIMIT", "Limite de signalements atteinte pour aujourd'hui."),
                "TEXT_REFUSED" => error("TEXT_REFUSED", "Bibox a refusé ce texte : insultes, numéros, e-mails et liens ne passent pas."),
                "PASSWORD_REQUIRED" => error("PASSWORD_REQUIRED", "Un salon privé demande un mot de passe."),
                "TOO_MANY_PLAYERS" => error("TOO_MANY_PLAYERS", "Ce jeu n'a pas autant de places."),
                "TOO_FEW_PLACES" => error("TOO_FEW_PLACES", "Il y a déjà plus de joueurs que de places."),
                "PLAYING" => error("PLAYING", "La visibilité se change entre deux parties."),
                "NOT_HOST" => error("NOT_HOST", "Réservé à l'hôte du salon."),
                "DIRECT_FORBIDDEN" => error("DIRECT_FORBIDDEN", "Un salon public ne passe que par le relais."),
                "RATE_LIMITED" => error("RATE_LIMITED", "Trop d'essais : patientez avant de réessayer."),
                "ALREADY_MEMBER" => error("ALREADY_MEMBER", "Déjà dans le salon."),
                "SIGNAL_FRIENDS_ONLY" => error("SIGNAL_FRIENDS_ONLY", "Connexion directe réservée aux salons entre amis."),
                "NOT_MEMBER" => error("NOT_MEMBER", "Ce joueur n'est plus dans le salon."),
                // champs refusés ou route sans code d'iNetbox (404 de Fastify) : serveur plus ancien que cet iBox
                "INVALID_INPUT" => error("INVALID_INPUT", "iNetbox doit être mis à jour pour cette fonction."),
                "" if status == 404 => error("UNKNOWN_ROUTE", "iNetbox doit être mis à jour pour cette fonction."),
                _ => message_for(status, code),
            });
        }
        Ok(value)
    }

    fn parse<T: DeserializeOwned>(value: Value) -> Result<T> {
        serde_json::from_value(value).map_err(|_| error("INVALID_RESPONSE", "Réponse iNetbox invalide."))
    }

    fn lobby(&self, method: Method, path: &str, body: Option<&Value>) -> Result<LobbyState> {
        Self::parse(self.call(method, path, body)?)
    }

    /// Tunnel d'un salon Dolphin : adresse WebSocket (`wss://`, `ws://` en local) et jeton du compte.
    /// Salons des amis visibles (en ligne, jeu partagé) : « Demander à rejoindre » (docs/ONLINE-MULTIPLAYER.md).
    pub fn friend_lobbies(&self) -> Result<Vec<FriendLobby>> {
        Self::parse(self.call(Method::GET, "/v1/netplay/friends", None)?["items"].clone())
    }

    /// Demande à entrer dans le salon d'un ami ; rend l'identifiant de la demande.
    pub fn ask_join(&self, lobby: &str) -> Result<String> {
        let v = self.call(Method::POST, &format!("/v1/netplay/lobbies/{}/requests", check_id(lobby)?), None)?;
        v["id"].as_str().filter(|id| is_uuid(id)).map(str::to_owned).ok_or_else(|| error("INVALID_RESPONSE", "Réponse iNetbox invalide."))
    }

    /// Demandes reçues (hôte) et envoyées.
    pub fn join_requests(&self) -> Result<JoinRequests> {
        Self::parse(self.call(Method::GET, "/v1/netplay/requests", None)?)
    }

    /// Hôte : accepte une demande ; rend l'invitation créée pour le demandeur.
    pub fn accept_request(&self, request: &str) -> Result<String> {
        let v = self.call(Method::POST, &format!("/v1/netplay/requests/{}/accept", check_id(request)?), None)?;
        v["inviteId"].as_str().filter(|id| is_uuid(id)).map(str::to_owned).ok_or_else(|| error("INVALID_RESPONSE", "Réponse iNetbox invalide."))
    }

    /// Hôte : refuse ; demandeur : retire sa demande.
    pub fn drop_request(&self, request: &str) -> Result<()> {
        self.call(Method::DELETE, &format!("/v1/netplay/requests/{}", check_id(request)?), None).map(|_| ())
    }

    pub fn tunnel(&self, lobby: &str) -> Result<(String, String)> {
        self.socket(lobby, "tunnel")
    }

    /// Réseau local d'un salon Dolphin en LAN (`lan.rs`).
    pub fn lan(&self, lobby: &str) -> Result<(String, String)> {
        self.socket(lobby, "lan")
    }

    fn socket(&self, lobby: &str, route: &str) -> Result<(String, String)> {
        let mut url = self.base.join(&format!("/v1/netplay/lobbies/{}/{route}", check_id(lobby)?)).map_err(|_| error("CONFIG_ERROR", "Route invalide."))?;
        let scheme = if url.scheme() == "https" { "wss" } else { "ws" };
        url.set_scheme(scheme).map_err(|_| error("CONFIG_ERROR", "Route invalide."))?;
        Ok((url.to_string(), self.token.clone()))
    }

    /// Connexion directe en UDP (§18.4) : dépose une enveloppe signée pour `to` (hôte ↔ invité).
    pub fn signal(&self, lobby: &str, to: &str, kind: &str, data: &str) -> Result<()> {
        let body = json!({ "to": check_id(to)?, "kind": kind, "data": data });
        self.call(Method::POST, &format!("/v1/netplay/lobbies/{}/signal", check_id(lobby)?), Some(&body)).map(|_| ())
    }

    /// Relève (et vide) sa file de signalisation ; attend jusqu'à `wait_secs` qu'un message arrive.
    pub fn signals(&self, lobby: &str, wait_secs: u64) -> Result<Vec<SignalMail>> {
        let wait = wait_secs.min(MAX_WAIT_SECS);
        Self::parse(self.call(Method::GET, &format!("/v1/netplay/lobbies/{}/signal?wait={wait}", check_id(lobby)?), None)?["items"].clone())
    }
}

/// Message de signalisation relevé : expéditeur vérifié par iNetbox, enveloppe opaque.
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignalMail {
    pub from: String,
    pub kind: String,
    pub data: String,
    pub at: u64,
}

/// Problème affiché quand le tunnel d'un salon Dolphin ne s'ouvre pas : un refus 404 vient d'un
/// iNetbox plus ancien que cet iBox (route inconnue), le reste d'un service injoignable.
pub fn tunnel_problem(e: super::tunnel::TunnelError) -> Problem {
    match e {
        super::tunnel::TunnelError::Refused(404) => Problem { actual: Some(OUTDATED.into()), ..Problem::new(Code::InetboxDown) },
        super::tunnel::TunnelError::Refused(410) => Problem::new(Code::LobbyGone),
        _ => Problem::new(Code::InetboxDown),
    }
}

/// Problème affiché quand le réseau local d'un salon ne s'ouvre pas.
pub fn lan_problem(e: super::lan::LanError) -> Problem {
    match e {
        super::lan::LanError::PortBusy => Problem::new(Code::LanPortBusy),
        super::lan::LanError::Tunnel(t) => tunnel_problem(t),
    }
}

impl Lobbies for NetApi {
    fn create(&self, game: &GameRef, max_players: u8, manifest: &Manifest, open: &Opening) -> Result<LobbyState> {
        let mut body = json!({ "game": game, "maxPlayers": max_players, "manifest": manifest });
        if let (Some(b), Ok(Value::Object(o))) = (body.as_object_mut(), serde_json::to_value(open.cleaned())) {
            b.extend(o);
        }
        self.lobby(Method::POST, "/v1/netplay/lobbies", Some(&body))
    }
    fn poll(&self, lobby: &str, since: u64, wait_secs: u64) -> Result<LobbyState> {
        let wait = wait_secs.min(MAX_WAIT_SECS);
        self.lobby(Method::GET, &format!("/v1/netplay/lobbies/{}?since={since}&wait={wait}", check_id(lobby)?), None)
    }
    fn invite(&self, lobby: &str, friend: &str) -> Result<()> {
        self.call(Method::POST, &format!("/v1/netplay/lobbies/{}/invites", check_id(lobby)?), Some(&json!({ "friendId": check_id(friend)? }))).map(|_| ())
    }
    fn invites(&self) -> Result<Vec<Invite>> {
        Self::parse(self.call(Method::GET, "/v1/netplay/invites", None)?["items"].clone())
    }
    fn decline(&self, invite: &str) -> Result<()> {
        self.call(Method::DELETE, &format!("/v1/netplay/invites/{}", check_id(invite)?), None).map(|_| ())
    }
    fn join(&self, lobby: &str, manifest: Option<&Manifest>, role: Role, password: Option<&str>) -> Result<LobbyState> {
        let mut body = json!({ "manifest": manifest, "role": role });
        if let Some(p) = password {
            body["password"] = json!(p);
        }
        self.lobby(Method::POST, &format!("/v1/netplay/lobbies/{}/join", check_id(lobby)?), Some(&body))
    }
    fn rooms(&self) -> Result<Vec<Room>> {
        Self::parse(self.call(Method::GET, "/v1/netplay/rooms", None)?["items"].clone())
    }
    fn report(&self, lobby: &str, reason: &str, account: Option<&str>) -> Result<()> {
        let mut body = json!({ "reason": reason });
        if let Some(a) = account {
            body["accountId"] = json!(check_id(a)?);
        }
        self.call(Method::POST, &format!("/v1/netplay/lobbies/{}/report", check_id(lobby)?), Some(&body)).map(|_| ())
    }
    fn settings(&self, lobby: &str, settings: &RoomSettings) -> Result<LobbyState> {
        let body = serde_json::to_value(settings.cleaned()).unwrap_or(Value::Null);
        self.lobby(Method::PATCH, &format!("/v1/netplay/lobbies/{}", check_id(lobby)?), Some(&body))
    }
    fn say(&self, lobby: &str, message: &ChatInput) -> Result<LobbyState> {
        let body = serde_json::to_value(message).unwrap_or(Value::Null);
        self.lobby(Method::POST, &format!("/v1/netplay/lobbies/{}/chat", check_id(lobby)?), Some(&body))
    }
    fn unsay(&self, lobby: &str, message: &str) -> Result<()> {
        self.call(Method::DELETE, &format!("/v1/netplay/lobbies/{}/chat/{}", check_id(lobby)?, check_id(message)?), None).map(|_| ())
    }
    fn update_me(&self, lobby: &str, update: &MeUpdate) -> Result<LobbyState> {
        let body = serde_json::to_value(update).unwrap_or(Value::Null);
        self.lobby(Method::PUT, &format!("/v1/netplay/lobbies/{}/me", check_id(lobby)?), Some(&body))
    }
    fn start(&self, lobby: &str, ticket: &SignedTicket) -> Result<LobbyState> {
        self.lobby(Method::POST, &format!("/v1/netplay/lobbies/{}/start", check_id(lobby)?), Some(&json!({ "ticket": ticket })))
    }
    fn stop(&self, lobby: &str) -> Result<LobbyState> {
        self.lobby(Method::POST, &format!("/v1/netplay/lobbies/{}/stop", check_id(lobby)?), None)
    }
    fn connections(&self, lobby: &str, connected: &[String]) -> Result<LobbyState> {
        self.lobby(Method::PUT, &format!("/v1/netplay/lobbies/{}/connections", check_id(lobby)?), Some(&json!({ "connected": connected })))
    }
    fn kick(&self, lobby: &str, account: &str) -> Result<()> {
        self.call(Method::DELETE, &format!("/v1/netplay/lobbies/{}/members/{}", check_id(lobby)?, check_id(account)?), None).map(|_| ())
    }
    fn leave(&self, lobby: &str) -> Result<()> {
        self.call(Method::DELETE, &format!("/v1/netplay/lobbies/{}/members/me", check_id(lobby)?), None).map(|_| ())
    }
    fn close(&self, lobby: &str) -> Result<()> {
        self.call(Method::DELETE, &format!("/v1/netplay/lobbies/{}", check_id(lobby)?), None).map(|_| ())
    }
    fn friend_devices(&self, friend: &str) -> Result<Vec<Device>> {
        Self::parse(self.call(Method::GET, &format!("/v1/remote-play/friends/{}/devices", check_id(friend)?), None)?["items"].clone())
    }
    fn host_devices(&self, lobby: &str, host: &str) -> Result<Vec<Device>> {
        match self.call(Method::GET, &format!("/v1/netplay/lobbies/{}/host-devices", check_id(lobby)?), None) {
            Ok(v) => Self::parse(v["items"].clone()),
            Err(e) if e.code == "UNKNOWN_ROUTE" => self.friend_devices(host),
            Err(e) => Err(e),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mise_a_jour_partielle() {
        let u = MeUpdate { phase: Some(Phase::Probing), problem: Some(None), ..Default::default() };
        assert_eq!(serde_json::to_value(&u).unwrap(), json!({ "phase": "probing", "problem": null }));
        let u = MeUpdate { problem: Some(Some(Code::HostUnreachable)), ..Default::default() };
        assert_eq!(serde_json::to_value(&u).unwrap(), json!({ "problem": "HOST_UNREACHABLE" }));
    }

    #[test]
    fn erreurs_en_problemes() {
        assert_eq!(as_problem(&error("NOT_FOUND", "x")).code, Code::LobbyGone);
        assert_eq!(as_problem(&error("LOBBY_FULL", "x")).code, Code::LobbyFull);
        assert_eq!(as_problem(&error("NETWORK_ERROR", "x")).code, Code::InetboxDown);
        // codes 410 du serveur ramenés à NOT_FOUND par `call`
        assert_eq!(as_problem(&error("NOT_FOUND", "x")).code, Code::LobbyGone);
        // refus d'un serveur plus ancien : même code, mais pas « ne répond pas »
        for code in ["INVALID_INPUT", "UNKNOWN_ROUTE"] {
            let p = as_problem(&error(code, "x"));
            assert_eq!((p.code, p.actual.as_deref()), (Code::InetboxDown, Some(OUTDATED)));
        }
        assert_eq!(as_problem(&error("NETWORK_ERROR", "x")).actual, None);
    }

    #[test]
    fn tunnel_des_salons_dolphin() {
        let lobby = "5b0f3c1e-8a6d-4c2b-9f1e-2d3c4b5a6f70";
        let api = NetApi::new("https://inetbox.example", "jeton".into()).unwrap();
        assert_eq!(api.tunnel(lobby).unwrap(), (format!("wss://inetbox.example/v1/netplay/lobbies/{lobby}/tunnel"), "jeton".into()));
        assert_eq!(api.lan(lobby).unwrap().0, format!("wss://inetbox.example/v1/netplay/lobbies/{lobby}/lan"));
        assert_eq!(lan_problem(super::super::lan::LanError::PortBusy).code, Code::LanPortBusy);
        let local = NetApi::new("http://127.0.0.1:8787", "jeton".into()).unwrap();
        assert!(local.tunnel(lobby).unwrap().0.starts_with("ws://127.0.0.1:8787/"));
        assert!(api.tunnel("../x").is_err());
        let outdated = tunnel_problem(super::super::tunnel::TunnelError::Refused(404));
        assert_eq!((outdated.code, outdated.actual.as_deref()), (Code::InetboxDown, Some(OUTDATED)));
        assert_eq!(tunnel_problem(super::super::tunnel::TunnelError::Refused(410)).code, Code::LobbyGone);
        assert_eq!(tunnel_problem(super::super::tunnel::TunnelError::Network), Problem::new(Code::InetboxDown));
    }

    #[test]
    fn ouverture_nettoyee() {
        let cover = Some("https://thumbnails.libretro.com/Sega%20-%20Mega%20Drive%20-%20Genesis/Named_Boxarts/Sonic.png".to_string());
        let o = Opening { visibility: Visibility::Public, password: Some("x".into()), name: Some("  Soirée  ".into()), cover: cover.clone(), lan: false }.cleaned();
        assert_eq!(serde_json::to_value(&o).unwrap(), json!({ "visibility": "public", "name": "Soirée", "cover": cover }));
        let o = Opening { visibility: Visibility::Private, password: Some(" abcd ".into()), name: Some("   ".into()), cover: Some("https://evil.example/a.png".into()), lan: false }.cleaned();
        assert_eq!(serde_json::to_value(&o).unwrap(), json!({ "visibility": "private", "password": "abcd" }));
        let o = Opening { visibility: Visibility::Friends, password: Some("abcd".into()), name: Some("Nom".into()), cover, lan: false }.cleaned();
        assert_eq!(serde_json::to_value(&o).unwrap(), json!({}));
    }

    #[test]
    fn reglages_nettoyes() {
        let s = RoomSettings { visibility: Some(Visibility::Private), password: Some(" abcd ".into()), name: Some(Some("   ".into())), max_players: Some(3), cover: Some(Some("https://evil.example/a.png".into())) };
        assert_eq!(serde_json::to_value(s.cleaned()).unwrap(), json!({ "visibility": "private", "password": "abcd", "name": null, "maxPlayers": 3, "cover": null }));
        assert_eq!(serde_json::to_value(RoomSettings { name: Some(Some(" Soirée ".into())), ..Default::default() }.cleaned()).unwrap(), json!({ "name": "Soirée" }));
        assert_eq!(serde_json::to_value(ChatInput::Quick { quick: "gg".into() }).unwrap(), json!({ "quick": "gg" }));
        assert_eq!(serde_json::to_value(ChatInput::Text { text: "Salut".into() }).unwrap(), json!({ "text": "Salut" }));
    }

    #[test]
    fn jaquettes_acceptees() {
        assert!(cover_allowed("https://cdn2.steamgriddb.com/grid/a.png"));
        assert!(cover_allowed("https://raw.githubusercontent.com/libretro-thumbnails/Sega_-_Mega_Drive_-_Genesis/master/Named_Boxarts/a.png"));
        assert!(!cover_allowed("http://thumbnails.libretro.com/a.png"));
        assert!(!cover_allowed("https://raw.githubusercontent.com/someone/x.png"));
        assert!(!cover_allowed("https://thumbnails.libretro.com:8443/a.png"));
        assert!(!cover_allowed("https://cdn.cloudflare.steamstatic.com/steam/apps/1/library_600x900.jpg"));
    }

    #[test]
    fn https_exige() {
        assert!(NetApi::new("http://exemple.org", "t".into()).is_err());
        assert!(NetApi::new("http://127.0.0.1:8080", "t".into()).is_ok());
    }
}
