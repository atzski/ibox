//! Remote Play en réseau local (décision du 10/12/2026, docs/REMOTE-PLAY.md §18) : un appareil du
//! même réseau (Thor, Steam Deck, autre PC) rejoint la partie d'un PC Windows sans compte iNetbox ni
//! Internet, au plus court (aucun STUN, aucun serveur).
//!
//! - L'hôte **ouvre** sa partie au réseau (droits et source choisis comme pour un ami) ; rien
//!   n'écoute avant, et la fermeture arrête la découverte et le service.
//! - L'appareil trouve les parties ouvertes (diffusion UDP 47632, ou adresse IP), se connecte
//!   (TCP 47633, canal signé de « Depuis mon PC ») et demande à entrer.
//! - Le même code à 6 chiffres s'affiche des deux côtés ; l'appareil n'entre que si la personne
//!   devant le PC accepte **et** que l'appareil confirme le code. Rien n'est retenu : chaque
//!   partie redemande l'accord.
//! - Ensuite, session Remote Play ordinaire (premier invité ou invité supplémentaire, même
//!   indicateur, même arrêt d'urgence), en `Network::Lan`.

#[cfg(windows)]
pub mod host;
pub mod wire;

use std::net::SocketAddr;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use super::mypc::guest::{parse_addr, Link, OnEnded};
use super::mypc::wire::{self as mypc_wire, Msg};
use super::online::sides::TrustView;
use super::online::GuestJoin;
use super::permissions::Profile;
use super::signaling::identity::DeviceKey;
use super::sources::Choice;
use super::RemotePlay;

/// Demande d'un appareil à accepter sur le PC (ou `null` quand elle disparaît).
pub const PROMPT_EVENT: &str = "rp-lan-prompt";
/// Partie ouverte ou fermée au réseau local (hôte).
pub const STATE_EVENT: &str = "rp-lan-state";
/// Fin de session annoncée par le PC, ou lien perdu (appareil invité).
pub const ENDED_EVENT: &str = "rp-lan-ended";

/// Demande en attente devant le PC (construite seulement par l'hôte Windows).
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinPrompt {
    pub id: String,
    pub device: String,
    pub code: String,
    /// L'appareil demande seulement à regarder.
    pub watch: bool,
    #[serde(skip)]
    pub decision: Option<bool>,
}

/// Ce que l'hôte a choisi en ouvrant sa partie au réseau.
#[cfg(windows)]
#[derive(Debug, Clone)]
pub struct Plan {
    pub profile: Profile,
    pub choice: Choice,
    pub source_label: String,
    pub mode: super::permissions::Mode,
}

/// Demande envoyée par cet appareil, en attente de la comparaison du code.
struct Pending {
    watch: bool,
    code: String,
}

pub struct Lan {
    #[cfg(windows)]
    open: Mutex<Option<(host::Service, Plan)>>,
    pub(crate) prompt: Mutex<Option<JoinPrompt>>,
    #[cfg(windows)]
    failed_at: Mutex<Option<Instant>>,
    link: Mutex<Option<Arc<Link>>>,
    pending: Mutex<Option<Pending>>,
    key: Mutex<Option<Arc<DeviceKey>>>,
}

impl Default for Lan {
    fn default() -> Self {
        Lan {
            #[cfg(windows)]
            open: Mutex::new(None),
            prompt: Mutex::new(None),
            #[cfg(windows)]
            failed_at: Mutex::new(None),
            link: Mutex::new(None),
            pending: Mutex::new(None),
            key: Mutex::new(None),
        }
    }
}

impl Lan {
    #[cfg(windows)]
    pub(crate) fn plan(&self) -> Option<Plan> {
        self.open.lock().ok().and_then(|o| o.as_ref().map(|(_, p)| p.clone()))
    }

    /// Après une demande refusée, 5 s d'attente : on ne devine pas un code à la chaîne.
    #[cfg(windows)]
    pub(crate) fn cooldown(&self) -> Option<u64> {
        let at = (*self.failed_at.lock().ok()?)?;
        let left = Duration::from_secs(5).checked_sub(at.elapsed())?;
        Some(left.as_secs().max(1))
    }

    #[cfg(windows)]
    pub(crate) fn failed(&self) {
        if let Ok(mut f) = self.failed_at.lock() {
            *f = Some(Instant::now());
        }
    }

    fn device_key(&self) -> Result<Arc<DeviceKey>, String> {
        let mut k = self.key.lock().map_err(|_| "clé indisponible")?;
        if let Some(k) = k.as_ref() {
            return Ok(k.clone());
        }
        let key = Arc::new(DeviceKey::load_or_create().map_err(|e| e.to_string())?);
        *k = Some(key.clone());
        Ok(key)
    }

    fn current_link(&self) -> Result<Arc<Link>, String> {
        self.link.lock().ok().and_then(|l| l.clone()).filter(|l| l.alive()).ok_or_else(|| "Pas de connexion au PC.".into())
    }

    fn drop_link(&self) {
        if let Some(l) = self.link.lock().ok().and_then(|mut l| l.take()) {
            l.close();
        }
        if let Ok(mut p) = self.pending.lock() {
            *p = None;
        }
    }
}

/// Nom de cet appareil sur le réseau : celui choisi dans Remote Play, sinon celui de la machine.
pub(crate) fn lan_name(app: &AppHandle) -> String {
    let chosen = app.state::<RemotePlay>().config.lock().map(|c| c.computer_name.clone()).unwrap_or_default();
    if !chosen.is_empty() {
        return mypc_wire::clean_name(&chosen);
    }
    let platform = crate::platform::current();
    mypc_wire::clean_name(
        &std::env::var("COMPUTERNAME")
            .ok()
            .or_else(|| platform.steam_deck.map(str::to_string))
            .or_else(|| platform.device.as_ref().map(|d| d.name.clone()))
            .or_else(|| std::env::var("HOSTNAME").ok())
            .unwrap_or_else(|| "iBox".into()),
    )
}

/// Remote Play désactivé : la partie se ferme au réseau, le lien d'invité est coupé.
pub fn shut_down(app: &AppHandle) {
    let Some(state) = app.try_state::<Lan>() else { return };
    #[cfg(windows)]
    close_party(app, &state);
    state.drop_link();
}

/// Fin de partie décidée devant le PC (« Terminer », arrêt d'urgence) : la partie se ferme aussi
/// au réseau local, personne ne rentre derrière.
pub fn close_hosting(app: &AppHandle) {
    #[cfg(windows)]
    if let Some(state) = app.try_state::<Lan>() {
        close_party(app, &state);
    }
    let _ = app;
}

// ——— Hôte (Windows) ———

/// Partie ouverte au réseau local, telle qu'affichée à l'hôte.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanState {
    pub open: bool,
    pub profile: Option<Profile>,
    pub source: Option<String>,
    /// Adresse à saisir sur l'appareil si la recherche ne trouve pas le PC (« 192.168.1.20:47633 »).
    pub address: Option<String>,
}

#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenArgs {
    pub profile: Profile,
    pub source: Choice,
    /// Le Collaborateur a été confirmé explicitement par l'hôte.
    #[serde(default)]
    pub confirmed: bool,
}

#[cfg(windows)]
fn lan_state(state: &Lan) -> LanState {
    let open = state.open.lock().ok();
    let Some((service, plan)) = open.as_ref().and_then(|o| o.as_ref()) else { return LanState::default() };
    let address = local_ipv4().ok().map(|ip| format!("{ip}:{}", service.port));
    LanState { open: true, profile: Some(plan.profile), source: Some(plan.source_label.clone()), address }
}

#[cfg(not(windows))]
fn lan_state(_: &Lan) -> LanState {
    LanState::default()
}

#[cfg(windows)]
fn close_party(app: &AppHandle, state: &Lan) {
    let was = state.open.lock().ok().and_then(|mut o| o.take());
    if was.is_some() {
        // une demande en attente devant le PC est refusée
        if let Ok(mut p) = state.prompt.lock() {
            if let Some(p) = p.as_mut() {
                p.decision = Some(false);
            }
        }
        let _ = app.emit(STATE_EVENT, LanState::default());
    }
}

/// Ouvre la partie de ce PC aux appareils du réseau local (ou change ses droits et sa source).
#[cfg(windows)]
#[tauri::command]
pub async fn remote_play_lan_open(app: AppHandle, args: OpenArgs) -> Result<LanState, String> {
    use super::permissions::Mode;
    if !app.state::<RemotePlay>().enabled() {
        return Err("Remote Play est désactivé dans les paramètres".into());
    }
    match args.profile {
        Profile::FullControl => return Err("Le Contrôle complet est réservé à « Depuis mon PC ».".into()),
        Profile::Collaborator if !args.confirmed => return Err("Le profil Collaborateur demande votre confirmation.".into()),
        _ => {}
    }
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // la source doit exister maintenant (elle est revalidée à chaque appareil accepté)
        super::sources::resolve(args.source)?;
        let source_label = match args.source {
            Choice::Window { id } => super::sources::list().into_iter().find_map(|s| match s {
                super::sources::Source::Window { id: i, title, .. } if i == id => Some(title),
                _ => None,
            }),
            _ => None,
        }
        .unwrap_or_else(|| "Écran".into());
        // une fenêtre = Game Share : clavier et souris confinés à cette fenêtre
        let mode = if matches!(args.source, Choice::Window { .. }) { Mode::GameShare } else { Mode::DesktopShare };
        let plan = Plan { profile: args.profile, choice: args.source, source_label, mode };
        let state = app2.state::<Lan>();
        {
            let mut open = state.open.lock().map_err(|_| "état indisponible")?;
            match open.as_mut() {
                Some((_, p)) => *p = plan,
                None => *open = Some((host::start(app2.clone())?, plan)),
            }
        }
        let view = lan_state(&state);
        let _ = app2.emit(STATE_EVENT, &view);
        Ok(view)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(not(windows))]
#[tauri::command]
pub async fn remote_play_lan_open(_app: AppHandle, _args: OpenArgs) -> Result<LanState, String> {
    Err("Cet appareil rejoint les parties du réseau mais n'en héberge pas.".into())
}

/// Ferme la partie au réseau : plus de découverte ni de nouvelle demande. Les appareils déjà
/// entrés restent jusqu'à « Terminer » (ou l'arrêt d'urgence).
#[tauri::command]
pub fn remote_play_lan_close(app: AppHandle, state: State<'_, Lan>) -> LanState {
    #[cfg(windows)]
    close_party(&app, &state);
    let _ = &app;
    lan_state(&state)
}

#[tauri::command]
pub fn remote_play_lan_state(state: State<'_, Lan>) -> LanState {
    lan_state(&state)
}

#[tauri::command]
pub fn remote_play_lan_prompt(state: State<'_, Lan>) -> Option<JoinPrompt> {
    state.prompt.lock().ok().and_then(|p| p.clone()).filter(|p| !p.code.is_empty())
}

#[tauri::command]
pub fn remote_play_lan_decide(state: State<'_, Lan>, id: String, accept: bool) {
    if let Ok(mut p) = state.prompt.lock() {
        if let Some(p) = p.as_mut().filter(|p| p.id == id) {
            p.decision = Some(accept);
        }
    }
}

// ——— Appareil invité (Windows, Linux, Android) ———

/// Partie ouverte trouvée sur le réseau local.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanHostView {
    pub id: String,
    pub name: String,
    pub addr: String,
    pub game: Option<String>,
    pub mode: String,
    pub seats: u32,
}

/// Adresse IPv4 de la route par défaut (sans paquet envoyé). Comme `transport::host::lan_ipv4`, qui
/// n'existe que sous Windows : l'appareil invité tourne aussi sous Linux et Android.
fn local_ipv4() -> Result<std::net::Ipv4Addr, String> {
    use std::net::{IpAddr, Ipv4Addr, UdpSocket};
    let s = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).map_err(|e| e.to_string())?;
    s.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).map_err(|e| format!("aucune route réseau : {e}"))?;
    match s.local_addr().map_err(|e| e.to_string())?.ip() {
        IpAddr::V4(ip) if !ip.is_unspecified() && !ip.is_loopback() => Ok(ip),
        _ => Err("aucune adresse IPv4 locale".into()),
    }
}

/// Cherche les parties ouvertes pendant `wait` (deux questions en diffusion).
fn discover(wait: Duration) -> Vec<(wire::Announce, SocketAddr)> {
    use std::net::{Ipv4Addr, UdpSocket};
    let Ok(socket) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)) else { return Vec::new() };
    let _ = socket.set_broadcast(true);
    let mut nonce = [0u8; 8];
    let _ = getrandom::fill(&mut nonce);
    let probe = wire::probe(&nonce);
    let send = |s: &UdpSocket| {
        let _ = s.send_to(&probe, (Ipv4Addr::BROADCAST, wire::DISCOVERY_PORT));
        // diffusion dirigée du /24 : certains réseaux Wi-Fi filtrent 255.255.255.255
        if let Ok(ip) = local_ipv4() {
            let o = ip.octets();
            let _ = s.send_to(&probe, (Ipv4Addr::new(o[0], o[1], o[2], 255), wire::DISCOVERY_PORT));
        }
    };
    send(&socket);
    let _ = socket.set_read_timeout(Some(Duration::from_millis(150)));
    let deadline = Instant::now() + wait;
    let mut resent = false;
    let mut out: Vec<(wire::Announce, SocketAddr)> = Vec::new();
    let mut buf = [0u8; 2048];
    while Instant::now() < deadline {
        if !resent && Instant::now() + wait / 2 > deadline {
            resent = true;
            send(&socket);
        }
        let Ok((n, from)) = socket.recv_from(&mut buf) else { continue };
        let Some(a) = wire::parse_announce(&buf[..n], &nonce) else { continue };
        if !out.iter().any(|(b, _)| b.key == a.key) {
            out.push((a, from));
        }
    }
    out
}

#[tauri::command]
pub async fn remote_play_lan_discover(app: AppHandle) -> Result<Vec<LanHostView>, String> {
    if !app.state::<RemotePlay>().enabled() {
        return Ok(Vec::new());
    }
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let me = app2.state::<Lan>().device_key().ok().map(|k| k.public_b64());
        Ok(discover(Duration::from_millis(1000))
            .into_iter()
            // ce PC lui-même ne se propose pas
            .filter(|(a, _)| Some(&a.key) != me.as_ref())
            .map(|(a, from)| LanHostView {
                id: mypc_wire::fingerprint(&a.key),
                name: a.name,
                addr: SocketAddr::new(from.ip(), a.port).to_string(),
                game: a.game,
                mode: a.mode,
                seats: a.seats,
            })
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Adresse saisie : sans port, celui du service Remote Play en réseau local.
fn lan_addr(text: &str) -> Result<SocketAddr, String> {
    let t = text.trim();
    if let Ok(ip) = t.parse::<std::net::IpAddr>() {
        return Ok(SocketAddr::new(ip, wire::SIGNAL_PORT));
    }
    if !t.contains(':') && !t.is_empty() && t.len() <= 255 {
        return parse_addr(&format!("{t}:{}", wire::SIGNAL_PORT));
    }
    parse_addr(t)
}

/// Code à comparer avec celui affiché sur le PC.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinCode {
    pub code: String,
    pub host_name: String,
}

/// Demande à rejoindre la partie d'un PC : connexion signée, engagement, code à comparer.
#[tauri::command]
pub async fn remote_play_lan_join(app: AppHandle, addr: String, watch: bool) -> Result<JoinCode, String> {
    if !app.state::<RemotePlay>().enabled() {
        return Err("Remote Play est désactivé dans les paramètres".into());
    }
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<Lan>();
        let addr = lan_addr(&addr)?;
        state.drop_link();
        let key = state.device_key()?;
        let events = app2.clone();
        let on_ended: OnEnded = Arc::new(move |reason| {
            let _ = events.emit(ENDED_EVENT, serde_json::json!({ "reason": reason }));
        });
        let link = Link::connect_with(addr, key.clone(), &lan_name(&app2), None, on_ended, "PC injoignable : iBox doit y être ouvert et la partie ouverte à ce réseau.")?;
        if link.host_key == key.public_b64() {
            link.close();
            return Err("C'est cet appareil-ci : choisissez un autre PC.".into());
        }
        let secret = mypc_wire::random_hex(16);
        let reply = link.request(&Msg::Join { watch, commit: mypc_wire::pair_commit(&secret) }, Duration::from_secs(15));
        let host_nonce = match reply {
            Ok(Msg::PairNonce { nonce }) if mypc_wire::valid_nonce(&nonce) => nonce,
            Ok(Msg::PairResult { reason, .. }) => {
                link.close();
                return Err(reason.unwrap_or_else(|| "Demande refusée.".into()));
            }
            Ok(_) => {
                link.close();
                return Err("Réponse inattendue du PC.".into());
            }
            Err(e) => {
                link.close();
                return Err(e);
            }
        };
        link.send(&Msg::PairReveal { nonce: secret.clone() })?;
        let code = mypc_wire::pair_code(&link.host_key, &key.public_b64(), &secret, &host_nonce);
        let view = JoinCode { code: code.clone(), host_name: link.host_name.clone() };
        *state.pending.lock().map_err(|_| "état indisponible")? = Some(Pending { watch, code });
        *state.link.lock().map_err(|_| "état indisponible")? = Some(link);
        Ok(view)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// L'utilisateur a comparé les codes. Attend l'accord donné devant le PC (2 minutes au plus),
/// puis l'offre de l'hôte, à laquelle la vue d'invité répond.
#[tauri::command]
pub async fn remote_play_lan_confirm(app: AppHandle, same: bool) -> Result<GuestJoin, String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<Lan>();
        let link = state.current_link()?;
        let pending = state.pending.lock().map_err(|_| "état indisponible")?.take().ok_or("Aucune demande en cours.")?;
        let result = (|| {
            let _turn = link.exclusive();
            link.drain();
            link.send(&Msg::PairConfirm { same })?;
            if !same {
                return Err("Demande annulée : les codes ne correspondent pas.".to_string());
            }
            let deadline = Instant::now() + Duration::from_secs(130);
            loop {
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return Err("Temps écoulé : demande annulée.".into());
                }
                match link.reply(left.min(Duration::from_secs(5))) {
                    Ok(Msg::PairResult { ok: true, .. }) => break,
                    Ok(Msg::PairResult { reason, .. }) => return Err(reason.unwrap_or_else(|| "Demande refusée.".into())),
                    Ok(_) => {}
                    Err(e) if e == "Le PC ne répond pas." => {}
                    Err(e) => return Err(e),
                }
            }
            match link.reply(Duration::from_secs(20))? {
                Msg::Offer { sdp } if sdp.len() <= 16 * 1024 => {
                    link.playing.store(true, Ordering::Relaxed);
                    Ok(GuestJoin {
                        session_id: "lan".into(),
                        offer: sdp,
                        host_name: link.host_name.clone(),
                        mode: if pending.watch { "watch".into() } else { "play".into() },
                        safety_code: pending.code.clone(),
                        // le code vient d'être comparé des deux côtés
                        trust: TrustView::Verified,
                        stun_servers: Vec::new(),
                    })
                }
                _ => Err("Réponse inattendue du PC.".into()),
            }
        })();
        if result.is_err() {
            state.drop_link();
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn remote_play_lan_answer(app: AppHandle, sdp: String) -> Result<(), String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let link = app2.state::<Lan>().current_link()?;
        match link.request(&Msg::Answer { sdp }, Duration::from_secs(10))? {
            Msg::Started => Ok(()),
            _ => Err("Réponse inattendue du PC.".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn remote_play_lan_candidates(app: AppHandle, candidates: Vec<String>) -> Result<(), String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let link = app2.state::<Lan>().current_link()?;
        for c in candidates.into_iter().take(16) {
            let line = c.trim().trim_start_matches("a=").to_string();
            // candidats mDNS (`.local`) inutiles au PC
            if line.starts_with("candidate:") && line.len() <= 512 && !line.contains(['\r', '\n']) && !line.split_whitespace().nth(4).is_some_and(|a| a.ends_with(".local")) {
                link.send(&Msg::Candidate { line })?;
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Quitte la partie (ou abandonne la demande) : le PC est prévenu, le lien fermé.
#[tauri::command]
pub async fn remote_play_lan_leave(app: AppHandle) -> Result<(), String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<Lan>();
        if let Ok(link) = state.current_link() {
            link.playing.store(false, Ordering::Relaxed);
            let _ = link.send(&Msg::Stop);
        }
        state.drop_link();
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests;
