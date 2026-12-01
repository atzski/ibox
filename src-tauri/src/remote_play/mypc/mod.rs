//! « Depuis mon PC » : jouer aux jeux de son PC Windows depuis ses autres appareils (Steam Deck,
//! autre PC), sur le réseau local. Étude et choix : `docs/PC-STREAM.md`.
//!
//! - [`wire`] : découverte, trames, canal signé, appairage (sans E/S, testé) ;
//! - [`store`] : appareils autorisés (hôte) et PC appairés (invité) ;
//! - [`host`] : service du PC (Windows), qui s'appuie sur l'hôte Remote Play (`transport::host`) ;
//! - [`guest`] : connexion de l'appareil, qui s'appuie sur l'invité Remote Play existant.
//!
//! Distinct de Remote Play (jeu entre amis par Internet) : ses propres appareils, appairés une
//! fois, sur le même réseau, avec clavier, souris et manette. Désactivé par défaut.

pub mod display;
pub mod guest;
#[cfg(windows)]
pub mod host;
pub mod store;
pub mod wire;

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use self::guest::Link;
use self::store::Store;
use self::wire::{GameItem, Msg};
use super::signaling::identity::DeviceKey;

/// Demande d'appairage à accepter sur le PC (ou `null` quand elle disparaît).
pub const PAIR_EVENT: &str = "mypc-pair";
/// Appareils autorisés ou réglages changés.
pub const CONFIG_EVENT: &str = "mypc-config";
/// Appareil autorisé sans code (même compte iNetbox) : notification sur le PC.
pub const AUTO_EVENT: &str = "mypc-auto";

pub(crate) fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairPrompt {
    pub id: String,
    pub device: String,
    pub code: String,
    #[serde(skip)]
    pub decision: Option<bool>,
}

pub struct MyPc {
    path: Option<PathBuf>,
    pub(crate) store: Mutex<Store>,
    #[cfg(windows)]
    service: Mutex<Option<host::Service>>,
    pub(crate) prompt: Mutex<Option<PairPrompt>>,
    failed_at: Mutex<Option<Instant>>,
    link: Mutex<Option<Arc<Link>>>,
    /// Secret d'appairage de l'invité en attente de confirmation (nonce secret, nonce de l'hôte).
    pairing: Mutex<Option<String>>,
    key: Mutex<Option<Arc<DeviceKey>>>,
    /// Clés des appareils du compte iNetbox, relues au plus toutes les 10 s.
    account: Mutex<Option<(Instant, Vec<String>)>>,
}

impl MyPc {
    pub fn open(app: &AppHandle) -> Self {
        let path = app.path().app_data_dir().ok().map(|d| d.join("mypc.json"));
        let store = path.as_deref().map(Store::load).unwrap_or_default();
        MyPc {
            path,
            store: Mutex::new(store),
            #[cfg(windows)]
            service: Mutex::new(None),
            prompt: Mutex::new(None),
            failed_at: Mutex::new(None),
            link: Mutex::new(None),
            pairing: Mutex::new(None),
            key: Mutex::new(None),
            account: Mutex::new(None),
        }
    }

    pub(crate) fn save(&self, store: &Store) -> Result<(), String> {
        match &self.path {
            Some(p) => store.save(p),
            None => Ok(()),
        }
    }

    /// Après un appairage raté, 5 s d'attente : on ne devine pas un code à la chaîne.
    pub(crate) fn pair_cooldown(&self) -> Option<u64> {
        let at = (*self.failed_at.lock().ok()?)?;
        let left = Duration::from_secs(5).checked_sub(at.elapsed())?;
        Some(left.as_secs().max(1))
    }

    pub(crate) fn pair_failed(&self) {
        if let Ok(mut f) = self.failed_at.lock() {
            *f = Some(Instant::now());
        }
    }

    /// Clés des appareils du compte iNetbox connecté ; relues si la clé cherchée manque et que
    /// la liste a plus de 10 s (un appareil vient peut-être de se déclarer).
    pub(crate) fn account_keys(&self, app: &AppHandle, wanted: &str) -> Result<Vec<String>, String> {
        if let Ok(a) = self.account.lock() {
            if let Some((at, keys)) = a.as_ref() {
                if keys.iter().any(|k| k == wanted) || at.elapsed() < Duration::from_secs(10) {
                    return Ok(keys.clone());
                }
            }
        }
        let keys = super::online::own_device_keys(app)?;
        if let Ok(mut a) = self.account.lock() {
            *a = Some((Instant::now(), keys.clone()));
        }
        Ok(keys)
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
}

/// Nom de cet appareil montré au PC.
fn my_name(app: &AppHandle) -> String {
    let name = app.state::<MyPc>().store.lock().map(|s| s.name.clone()).unwrap_or_default();
    if !name.is_empty() {
        return name;
    }
    wire::clean_name(
        &std::env::var("COMPUTERNAME")
            .ok()
            .or_else(|| crate::platform::current().steam_deck.map(str::to_string))
            .or_else(|| std::env::var("HOSTNAME").ok())
            .unwrap_or_else(|| "iBox".into()),
    )
}

/// Démarre le service au lancement d'iBox si l'utilisateur l'a activé.
pub fn start_if_enabled(app: &AppHandle) {
    #[cfg(windows)]
    {
        let enabled = app.state::<MyPc>().store.lock().map(|s| s.enabled).unwrap_or(false);
        if enabled {
            let app = app.clone();
            std::thread::spawn(move || {
                if let Err(e) = apply_service(&app, true) {
                    eprintln!("iBox : « Depuis mon PC » indisponible ({e})");
                }
            });
        }
    }
    let _ = app;
}

#[cfg(windows)]
fn apply_service(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let state = app.state::<MyPc>();
    let mut svc = state.service.lock().map_err(|_| "service indisponible")?;
    if !enabled {
        *svc = None;
        return Ok(());
    }
    if svc.is_none() {
        *svc = Some(host::start(app.clone())?);
    }
    Ok(())
}

// ——— Réglages (hôte) ———

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceView {
    pub id: String,
    pub name: String,
    pub paired_at: u64,
    pub last_seen: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigView {
    /// Ce système peut être hôte (Windows).
    pub can_host: bool,
    pub enabled: bool,
    /// Service réellement à l'écoute (port TCP), ou erreur.
    pub listening: Option<u16>,
    /// Adresse de ce PC sur le réseau local (« 192.168.1.20 », avec « :port » hors du port
    /// habituel), à saisir sur l'appareil si la recherche ne le trouve pas.
    pub address: Option<String>,
    pub error: Option<String>,
    pub name: String,
    pub default_name: String,
    pub lock_at_end: bool,
    pub max_kbps: Option<u32>,
    pub monitor: Option<String>,
    pub match_resolution: bool,
    pub hide_screen: bool,
    /// Écrans de ce PC (choix de l'écran partagé).
    pub monitors: Vec<display::Monitor>,
    pub devices: Vec<DeviceView>,
}

fn config_view(app: &AppHandle, error: Option<String>) -> ConfigView {
    let state = app.state::<MyPc>();
    let s = state.store.lock().map(|s| s.clone()).unwrap_or_default();
    #[cfg(windows)]
    let listening = state.service.lock().ok().and_then(|s| s.as_ref().map(|x| x.port));
    #[cfg(not(windows))]
    let listening = None;
    #[cfg(windows)]
    let address = listening.and_then(|port| {
        let ip = crate::remote_play::transport::host::lan_ipv4().ok()?;
        Some(if port == wire::SIGNAL_PORT { ip.to_string() } else { format!("{ip}:{port}") })
    });
    #[cfg(not(windows))]
    let address: Option<String> = None;
    let default_name = wire::clean_name(&std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_else(|_| "PC".into()));
    ConfigView {
        can_host: cfg!(windows),
        enabled: s.enabled,
        listening,
        address,
        error,
        name: s.name,
        default_name,
        lock_at_end: s.lock_at_end,
        max_kbps: s.max_kbps,
        monitor: s.monitor,
        match_resolution: s.match_resolution,
        hide_screen: s.hide_screen,
        monitors: display::monitors(),
        devices: s.devices.iter().map(|d| DeviceView { id: wire::fingerprint(&d.key), name: d.name.clone(), paired_at: d.paired_at, last_seen: d.last_seen }).collect(),
    }
}

#[tauri::command]
pub fn mypc_config(app: AppHandle) -> ConfigView {
    config_view(&app, None)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigArgs {
    pub enabled: bool,
    pub name: String,
    pub lock_at_end: bool,
    pub max_kbps: Option<u32>,
    #[serde(default)]
    pub monitor: Option<String>,
    #[serde(default)]
    pub match_resolution: bool,
    #[serde(default)]
    pub hide_screen: bool,
}

#[tauri::command]
pub async fn mypc_set_config(app: AppHandle, args: ConfigArgs) -> Result<ConfigView, String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<MyPc>();
        {
            let mut s = state.store.lock().map_err(|_| "réglages indisponibles")?;
            let mut next = s.clone();
            next.enabled = args.enabled && cfg!(windows);
            next.name = args.name;
            next.lock_at_end = args.lock_at_end;
            next.max_kbps = args.max_kbps;
            next.monitor = args.monitor;
            next.match_resolution = args.match_resolution;
            next.hide_screen = args.hide_screen;
            let next = next.sanitized();
            state.save(&next)?;
            *s = next;
        }
        #[cfg(windows)]
        let error = apply_service(&app2, args.enabled).err();
        #[cfg(not(windows))]
        let error: Option<String> = None;
        let _ = app2.emit(CONFIG_EVENT, ());
        Ok(config_view(&app2, error))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn mypc_revoke(app: AppHandle, id: String) -> Result<ConfigView, String> {
    let state = app.state::<MyPc>();
    {
        let mut s = state.store.lock().map_err(|_| "réglages indisponibles")?;
        s.revoke(&id);
        state.save(&s)?;
    }
    let _ = app.emit(CONFIG_EVENT, ());
    Ok(config_view(&app, None))
}

#[tauri::command]
pub fn mypc_pair_prompt(state: State<'_, MyPc>) -> Option<PairPrompt> {
    // une place réservée sans code n'est pas encore une demande à montrer
    state.prompt.lock().ok().and_then(|p| p.clone()).filter(|p| !p.code.is_empty())
}

/// Décision prise devant le PC sur une demande d'appairage.
#[tauri::command]
pub fn mypc_pair_decide(state: State<'_, MyPc>, id: String, accept: bool) {
    if let Ok(mut p) = state.prompt.lock() {
        if let Some(p) = p.as_mut().filter(|p| p.id == id) {
            p.decision = Some(accept);
        }
    }
}

// ——— Invité ———

/// PC vu depuis cet appareil : trouvé sur le réseau, appairé, ou les deux.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PcView {
    pub id: String,
    pub name: String,
    pub online: bool,
    pub paired: bool,
    pub addr: Option<String>,
    pub can_wake: bool,
}

#[tauri::command]
pub async fn mypc_discover(app: AppHandle) -> Result<Vec<PcView>, String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<MyPc>();
        let known = state.store.lock().map(|s| s.pcs.clone()).unwrap_or_default();
        let addrs: Vec<SocketAddr> = known.iter().filter_map(|p| p.addr.as_deref()?.parse().ok()).collect();
        // ce PC lui-même ne se propose pas
        let me = state.device_key().ok().map(|k| k.public_b64());
        let found: Vec<guest::Found> = guest::discover(Duration::from_millis(1200), &addrs).into_iter().filter(|f| Some(&f.key) != me.as_ref()).collect();
        let mut out: Vec<PcView> = Vec::new();
        for p in &known {
            let f = found.iter().find(|f| f.key == p.key);
            out.push(PcView {
                id: wire::fingerprint(&p.key),
                name: f.map(|f| f.name.clone()).unwrap_or_else(|| p.name.clone()),
                online: f.is_some(),
                paired: true,
                addr: f.map(|f| f.addr.clone()).or_else(|| p.addr.clone()),
                can_wake: p.mac.is_some() || f.is_some_and(|f| f.mac.is_some()),
            });
        }
        // adresse et adresse matérielle des PC connus tenues à jour
        if let Ok(mut s) = state.store.lock() {
            let mut changed = false;
            for f in found.iter().filter(|f| known.iter().any(|k| k.key == f.key)) {
                s.remember_pc(&f.key, &f.name, f.mac.clone(), Some(f.addr.clone()), now_ms());
                changed = true;
            }
            if changed {
                let _ = state.save(&s);
            }
        }
        for f in found.iter().filter(|f| !known.iter().any(|k| k.key == f.key)) {
            out.push(PcView { id: f.id.clone(), name: f.name.clone(), online: true, paired: false, addr: Some(f.addr.clone()), can_wake: false });
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkView {
    pub id: String,
    pub name: String,
    pub paired: bool,
}

/// Se connecte à un PC (par son adresse trouvée ou saisie). `id` : PC déjà appairé, dont la clé
/// est vérifiée (une autre machine à la même adresse est refusée).
#[tauri::command]
pub async fn mypc_connect(app: AppHandle, addr: String, id: Option<String>) -> Result<LinkView, String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<MyPc>();
        let addr = guest::parse_addr(&addr)?;
        if let Some(old) = state.link.lock().map_err(|_| "connexion indisponible")?.take() {
            old.close();
        }
        let key = state.device_key()?;
        let events = app2.clone();
        let on_ended: guest::OnEnded = Arc::new(move |reason| {
            let _ = events.emit(guest::ENDED_EVENT, serde_json::json!({ "reason": reason }));
        });
        let expected = id.and_then(|id| state.store.lock().ok().and_then(|s| s.pc(&id).map(|p| p.key.clone())));
        let link = Link::connect(addr, key.clone(), &my_name(&app2), expected.as_deref(), on_ended)?;
        if link.host_key == key.public_b64() {
            link.close();
            return Err("C'est ce PC-ci : choisissez un autre appareil.".into());
        }
        // appairé des deux côtés : le PC nous connaît et nous le connaissons
        let known = state.store.lock().map(|s| s.pcs.iter().any(|p| p.key == link.host_key)).unwrap_or(false);
        let paired = *link.paired.lock().map_err(|_| "connexion indisponible")? && known;
        if paired {
            if let Ok(mut s) = state.store.lock() {
                s.remember_pc(&link.host_key, &link.host_name, link.mac.clone(), Some(addr.to_string()), now_ms());
                let _ = state.save(&s);
            }
        }
        *link.paired.lock().map_err(|_| "connexion indisponible")? = paired;
        let view = LinkView { id: link.id(), name: link.host_name.clone(), paired };
        *state.link.lock().map_err(|_| "connexion indisponible")? = Some(link);
        Ok(view)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Appairage sans code quand le PC et cet appareil sont déclarés sur le même compte iNetbox.
/// `None` : pas possible ici (pas connecté, autre compte) ; l'appairage par code prend le relais.
#[tauri::command]
pub async fn mypc_pair_account(app: AppHandle) -> Result<Option<LinkView>, String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<MyPc>();
        let link = state.current_link()?;
        // l'appareil vérifie aussi, de son côté, que le PC est bien sur son compte
        let Ok(keys) = state.account_keys(&app2, &link.host_key) else { return Ok(None) };
        if !keys.iter().any(|k| k == &link.host_key) {
            return Ok(None);
        }
        match link.request(&Msg::PairAccount, Duration::from_secs(20)) {
            Ok(Msg::PairResult { ok: true, .. }) => {}
            _ => return Ok(None),
        }
        *link.paired.lock().map_err(|_| "connexion indisponible")? = true;
        {
            let mut s = state.store.lock().map_err(|_| "réglages indisponibles")?;
            s.remember_pc(&link.host_key, &link.host_name, link.mac.clone(), Some(link.addr.to_string()), now_ms());
            state.save(&s)?;
        }
        Ok(Some(LinkView { id: link.id(), name: link.host_name.clone(), paired: true }))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Début de l'appairage : renvoie le code à comparer avec celui affiché sur le PC.
#[tauri::command]
pub async fn mypc_pair_begin(app: AppHandle) -> Result<String, String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<MyPc>();
        let link = state.current_link()?;
        let key = state.device_key()?;
        let secret = wire::random_hex(16);
        let reply = link.request(&Msg::PairCommit { commit: wire::pair_commit(&secret) }, Duration::from_secs(10))?;
        let host_nonce = match reply {
            Msg::PairNonce { nonce } if wire::valid_nonce(&nonce) => nonce,
            Msg::PairResult { reason, .. } => return Err(reason.unwrap_or_else(|| "Appairage refusé.".into())),
            _ => return Err("Réponse inattendue du PC.".into()),
        };
        link.send(&Msg::PairReveal { nonce: secret.clone() })?;
        *state.pairing.lock().map_err(|_| "appairage indisponible")? = Some(secret.clone());
        Ok(wire::pair_code(&link.host_key, &key.public_b64(), &secret, &host_nonce))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// L'utilisateur a comparé les codes. Attend la décision prise devant le PC (2 minutes au plus).
#[tauri::command]
pub async fn mypc_pair_confirm(app: AppHandle, same: bool) -> Result<LinkView, String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<MyPc>();
        let link = state.current_link()?;
        state.pairing.lock().map_err(|_| "appairage indisponible")?.take().ok_or("Aucun appairage en cours.")?;
        let _turn = link.exclusive();
        link.drain();
        link.send(&Msg::PairConfirm { same })?;
        let deadline = Instant::now() + Duration::from_secs(130);
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err("Temps écoulé : appairage annulé.".into());
            }
            match link.reply(left.min(Duration::from_secs(5))) {
                Ok(Msg::PairResult { ok: true, .. }) => break,
                Ok(Msg::PairResult { reason, .. }) => return Err(reason.unwrap_or_else(|| "Appairage refusé.".into())),
                Ok(_) => {}
                Err(e) if e == "Le PC ne répond pas." => {}
                Err(e) => return Err(e),
            }
        }
        *link.paired.lock().map_err(|_| "connexion indisponible")? = true;
        {
            let mut s = state.store.lock().map_err(|_| "réglages indisponibles")?;
            s.remember_pc(&link.host_key, &link.host_name, link.mac.clone(), Some(link.addr.to_string()), now_ms());
            state.save(&s)?;
        }
        Ok(LinkView { id: link.id(), name: link.host_name.clone(), paired: true })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn paired_link(state: &MyPc) -> Result<Arc<Link>, String> {
    let link = state.current_link()?;
    if !*link.paired.lock().map_err(|_| "connexion indisponible")? {
        return Err("Appairez d'abord cet appareil avec le PC.".into());
    }
    Ok(link)
}

#[tauri::command]
pub async fn mypc_games(app: AppHandle) -> Result<Vec<GameItem>, String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let link = paired_link(&app2.state::<MyPc>())?;
        match link.request(&Msg::Games, Duration::from_secs(15))? {
            Msg::GameList { items } => Ok(items.into_iter().take(wire::MAX_GAMES).collect()),
            _ => Err("Réponse inattendue du PC.".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Jaquette d'un jeu du PC, en adresse `data:` (ou rien).
#[tauri::command]
pub async fn mypc_cover(app: AppHandle, id: i64) -> Result<Option<String>, String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let link = paired_link(&app2.state::<MyPc>())?;
        match link.request(&Msg::Cover { id }, Duration::from_secs(10))? {
            Msg::CoverData { id: got, mime: Some(mime), data: Some(data) } if got == id && mime.starts_with("image/") => Ok(Some(format!("data:{mime};base64,{data}"))),
            Msg::CoverData { .. } => Ok(None),
            _ => Err("Réponse inattendue du PC.".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayView {
    pub offer: String,
    pub host_name: String,
}

/// Lance un jeu sur le PC (ou le bureau seul) et renvoie l'offre SDP à laquelle l'invité répond.
#[tauri::command]
pub async fn mypc_play(app: AppHandle, game: Option<i64>, width: Option<u32>, height: Option<u32>, fps: Option<u32>) -> Result<PlayView, String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let link = paired_link(&app2.state::<MyPc>())?;
        match link.request(&Msg::Play { game, width, height, fps }, Duration::from_secs(20))? {
            Msg::Offer { sdp } if sdp.len() <= 16 * 1024 => {
                link.playing.store(true, std::sync::atomic::Ordering::Relaxed);
                Ok(PlayView { offer: sdp, host_name: link.host_name.clone() })
            }
            _ => Err("Réponse inattendue du PC.".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mypc_answer(app: AppHandle, sdp: String) -> Result<(), String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let link = paired_link(&app2.state::<MyPc>())?;
        match link.request(&Msg::Answer { sdp }, Duration::from_secs(10))? {
            Msg::Started => Ok(()),
            _ => Err("Réponse inattendue du PC.".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mypc_candidates(app: AppHandle, candidates: Vec<String>) -> Result<(), String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let link = paired_link(&app2.state::<MyPc>())?;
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

/// Fin de partie demandée par l'appareil (la connexion au PC reste ouverte).
#[tauri::command]
pub async fn mypc_stop(app: AppHandle) -> Result<(), String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(link) = app2.state::<MyPc>().current_link() {
            link.playing.store(false, std::sync::atomic::Ordering::Relaxed);
            let _ = link.send(&Msg::Stop);
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn mypc_disconnect(state: State<'_, MyPc>) {
    if let Some(l) = state.link.lock().ok().and_then(|mut l| l.take()) {
        l.close();
    }
}

#[tauri::command]
pub async fn mypc_wake(app: AppHandle, id: String) -> Result<(), String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<MyPc>();
        let pc = state.store.lock().map_err(|_| "réglages indisponibles")?.pc(&id).cloned().ok_or("PC inconnu : appairez-le d'abord.")?;
        let mac = pc.mac.as_deref().and_then(wire::parse_mac).ok_or("Adresse matérielle du PC inconnue : connectez-vous une fois au PC allumé.")?;
        guest::wake(&mac, pc.addr.as_deref().and_then(|a| a.parse().ok()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn mypc_forget(app: AppHandle, id: String) -> Result<(), String> {
    let state = app.state::<MyPc>();
    let mut s = state.store.lock().map_err(|_| "réglages indisponibles")?;
    s.forget_pc(&id);
    state.save(&s)
}
