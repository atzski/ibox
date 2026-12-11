//! Commandes Tauri d'Online Multiplayer (contrat : `src/services/netplay/types.ts`). Les erreurs
//! sont des `Problem` sérialisés en JSON (l'interface en tire le message traduit). Tout ce qui
//! touche au réseau ou lance un jeu passe par `spawn_blocking` (jamais de blocage de l'interface).

use tauri::AppHandle;

use super::api::{ChatInput, Opening, RoomSettings};
use super::session::{self, RoomError};
use super::types::{Code, FriendLobby, Invite, JoinRequests, LobbyView, Problem, Role, Room};

type Res<T> = Result<T, String>;

fn problem(p: Problem) -> String {
    serde_json::to_string(&p).unwrap_or_else(|_| "{\"code\":\"INETBOX_DOWN\"}".into())
}

fn text(message: String) -> String {
    // erreur d'iNetbox déjà en français (limite d'invitations…) : rendue telle quelle
    message
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|_| problem(Problem::new(Code::InetboxDown)))
}

#[tauri::command]
pub fn netplay_state(app: AppHandle) -> Option<LobbyView> {
    session::current(&app)
}

#[tauri::command]
pub async fn netplay_host_create(app: AppHandle, game_id: i64, opening: Option<Opening>) -> Res<LobbyView> {
    let open = opening.unwrap_or_default();
    blocking(move || session::host_create(&app, game_id, &open)).await?.map_err(problem)
}

/// Serveurs recréés du jeu (mode infrastructure de PPSSPP…), `null` s'il n'en a pas (`servers.rs`).
#[tauri::command]
pub async fn netplay_servers_support(app: AppHandle, game_id: i64) -> Option<super::servers::ServersInfo> {
    use tauri::Manager;
    blocking(move || app.state::<crate::library::commands::LibraryState>().with(|c| Ok(super::servers::support(c, game_id))).ok().flatten()).await.ok().flatten()
}

/// Lance le jeu sur ses serveurs recréés ; erreur : code du problème (`EMU_TOO_OLD`…) ou texte.
#[tauri::command]
pub async fn netplay_servers_play(app: AppHandle, game_id: i64) -> Res<u32> {
    blocking(move || {
        use tauri::Manager;
        #[cfg(target_os = "android")]
        {
            let _ = (&app, game_id);
            return Err("Pas encore sur Android.".to_string());
        }
        #[cfg(not(target_os = "android"))]
        {
            let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
            let found = app.state::<crate::library::commands::LibraryState>().with(|c| {
                let plan = crate::launcher::repo::plan(c, game_id).ok();
                Ok(plan.and_then(|p| super::servers::support_of(c, &p).map(|i| (p, i))).map(|f| (f, super::servers::game_key(c, game_id))))
            })?;
            let (found, title) = found.ok_or_else(|| "Ce jeu n’a pas de serveurs en ligne recréés.".to_string())?;
            super::servers::play(&app, found, title, &data)
        }
    })
    .await?
}

/// Essais du jeu en ligne sur Android activés par fichier témoin (docs/ANDROID.md §40.7).
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidExperiments {
    /// Invité RetroArch par la découverte LAN.
    pub ra_guest: bool,
}

#[tauri::command]
pub fn netplay_android_experiments() -> AndroidExperiments {
    AndroidExperiments { ra_guest: super::android::ra_guest_enabled() }
}

/// Jeu GameCube jouable en réseau local par Dolphin : consoles reliées au plus, sinon `null`.
#[tauri::command]
pub async fn netplay_lan_support(app: AppHandle, game_id: i64) -> Option<u8> {
    blocking(move || session::lan_support(&app, game_id)).await.ok().flatten()
}

/// Salons publics et privés ouverts ; erreur en texte.
#[tauri::command]
pub async fn netplay_rooms() -> Res<Vec<Room>> {
    blocking(session::rooms).await?.map_err(text)
}

/// Entrée par la liste : `Problem` en JSON pour un salon complet ou disparu, sinon texte d'iNetbox.
#[tauri::command]
pub async fn netplay_join_room(app: AppHandle, lobby_id: String, password: Option<String>) -> Res<LobbyView> {
    blocking(move || session::join_room(&app, &lobby_id, password.as_deref())).await?.map_err(|e| match e {
        RoomError::Problem(p) => problem(p),
        RoomError::Text(t) => text(t),
    })
}

/// Signale un salon (son hôte) ou un joueur ; erreur en texte.
#[tauri::command]
pub async fn netplay_report(lobby_id: String, reason: String, account_id: Option<String>) -> Res<()> {
    blocking(move || session::report(&lobby_id, &reason, account_id.as_deref())).await?.map_err(text)
}

#[tauri::command]
pub async fn netplay_room_settings(app: AppHandle, settings: RoomSettings) -> Res<LobbyView> {
    blocking(move || session::update_settings(&app, &settings)).await?.map_err(text)
}

#[tauri::command]
pub async fn netplay_chat_send(app: AppHandle, message: ChatInput) -> Res<()> {
    blocking(move || session::say(&app, &message)).await?.map_err(text)
}

#[tauri::command]
pub async fn netplay_chat_delete(app: AppHandle, message_id: String) -> Res<()> {
    blocking(move || session::unsay(&app, &message_id)).await?.map_err(text)
}

#[tauri::command]
pub async fn netplay_invite(app: AppHandle, friend_id: String) -> Res<()> {
    blocking(move || session::invite(&app, &friend_id)).await?.map_err(text)
}

#[tauri::command]
pub fn netplay_invites(app: AppHandle) -> Vec<Invite> {
    session::invites(&app)
}

#[tauri::command]
pub async fn netplay_decline(app: AppHandle, invite_id: String) -> Res<()> {
    blocking(move || session::decline(&app, &invite_id)).await?.map_err(text)
}

/// Salons des amis visibles (« Demander à rejoindre ») ; erreur en texte.
#[tauri::command]
pub async fn netplay_friend_lobbies() -> Res<Vec<FriendLobby>> {
    blocking(session::friend_lobbies).await?.map_err(text)
}

/// Demande à entrer dans le salon d'un ami ; erreur en texte (salon complet, renvoyé, trop de demandes…).
#[tauri::command]
pub async fn netplay_ask_join(app: AppHandle, lobby_id: String) -> Res<()> {
    blocking(move || session::ask_join(&app, &lobby_id)).await?.map_err(text)
}

/// Dernière relève des demandes reçues et envoyées.
#[tauri::command]
pub fn netplay_join_requests(app: AppHandle) -> JoinRequests {
    session::join_requests(&app)
}

/// Hôte : accepte ou refuse ; demandeur : retire sa demande (`accept` faux).
#[tauri::command]
pub async fn netplay_answer_request(app: AppHandle, request_id: String, accept: bool) -> Res<()> {
    blocking(move || session::answer_request(&app, &request_id, accept)).await?.map_err(text)
}

#[tauri::command]
pub async fn netplay_join(app: AppHandle, invite_id: String) -> Res<LobbyView> {
    blocking(move || session::join(&app, &invite_id)).await?.map_err(problem)
}

#[tauri::command]
pub async fn netplay_choose_game(app: AppHandle, game_id: i64) -> Res<LobbyView> {
    blocking(move || session::choose_game(&app, game_id)).await?.map_err(problem)
}

#[tauri::command]
pub async fn netplay_set_role(app: AppHandle, role: Role) -> Res<LobbyView> {
    blocking(move || session::set_role(&app, role)).await?.map_err(problem)
}

#[tauri::command]
pub async fn netplay_start(app: AppHandle) -> Res<()> {
    blocking(move || session::start(&app)).await?.map_err(problem)
}

#[tauri::command]
pub async fn netplay_rejoin(app: AppHandle) -> Res<()> {
    blocking(move || session::rejoin(&app)).await?.map_err(problem)
}

#[tauri::command]
pub async fn netplay_try_solo(app: AppHandle) -> Res<()> {
    blocking(move || session::try_solo(&app)).await?.map_err(problem)
}

#[tauri::command]
pub async fn netplay_kick(app: AppHandle, account_id: String) -> Res<()> {
    blocking(move || session::kick(&app, &account_id)).await?.map_err(text)
}

#[tauri::command]
pub async fn netplay_leave(app: AppHandle) -> Res<()> {
    blocking(move || session::leave(&app)).await
}
