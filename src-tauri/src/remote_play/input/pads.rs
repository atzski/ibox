//! Manettes virtuelles Xbox 360 de l'hôte, via ViGEmBus.
//!
//! iBox n'installe jamais de pilote sans l'accord de l'utilisateur (invite Windows, voir
//! `remote_play::pad_driver`). Sans ViGEmBus, toute manette distante renvoie
//! [`PadError::BusMissing`] et [`RetryPads`] réessaie : la manette se branche toute seule dès que
//! le pilote est installé, même en pleine session. Choix du client (crate `vigem-client`, MIT,
//! Rust pur, aucune DLL) : `docs/REMOTE-PLAY.md` §9.

use std::fmt;
use std::sync::Arc;

use crate::remote_play::protocol::PadState;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PadError {
    /// Le pilote ViGEmBus n'est pas installé.
    BusMissing,
    /// ViGEmBus est présent mais refuse ce client (version incompatible).
    BusVersion,
    /// Plus d'emplacement libre sur le bus.
    NoFreeSlot,
    Failed(String),
}

impl fmt::Display for PadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PadError::BusMissing => f.write_str(
                "Le pilote de manettes virtuelles ViGEmBus n'est pas installé sur cet ordinateur : les manettes \
                 des invités sont indisponibles. Installez-le depuis le bandeau Remote Play ou les paramètres.",
            ),
            PadError::BusVersion => f.write_str("La version installée de ViGEmBus n'est pas compatible."),
            PadError::NoFreeSlot => f.write_str("ViGEmBus n'a plus d'emplacement libre pour une manette."),
            PadError::Failed(e) => write!(f, "Manette virtuelle indisponible : {e}"),
        }
    }
}

/// Reçoit l'état complet d'une manette distante (disposition XInput).
pub trait Pads: Send {
    fn update(&mut self, pad: u8, state: &PadState) -> Result<(), PadError>;
}

/// Vibration demandée par un jeu : (manette, gros moteur, petit moteur).
pub type RumbleFn = Arc<dyn Fn(u8, u8, u8) + Send + Sync>;

/// Aucune manette virtuelle possible (ViGEmBus absent) : erreur explicite à chaque état reçu.
#[derive(Debug, Default)]
pub struct NoPads;

impl Pads for NoPads {
    fn update(&mut self, _pad: u8, _state: &PadState) -> Result<(), PadError> {
        Err(PadError::BusMissing)
    }
}

/// Vrai tant qu'une manette d'invité attend le pilote ViGEmBus (lu par l'interface de l'hôte).
pub static GUEST_PAD_WAITING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Fabrique de manettes virtuelles (connexion au bus).
pub type PadConnect = Box<dyn FnMut() -> Result<Box<dyn Pads>, PadError> + Send>;

/// Se connecte au bus au premier état reçu et réessaie (au plus toutes les 2 s) tant qu'il
/// manque : la manette de l'invité se branche d'elle-même dès l'installation du pilote.
pub struct RetryPads {
    connect: PadConnect,
    pads: Option<Box<dyn Pads>>,
    last_try: Option<std::time::Instant>,
    retry: std::time::Duration,
}

impl RetryPads {
    pub fn new(connect: PadConnect) -> Self {
        RetryPads { connect, pads: None, last_try: None, retry: std::time::Duration::from_secs(2) }
    }
}

impl Drop for RetryPads {
    fn drop(&mut self) {
        GUEST_PAD_WAITING.store(false, std::sync::atomic::Ordering::Relaxed);
    }
}

impl Pads for RetryPads {
    fn update(&mut self, pad: u8, state: &PadState) -> Result<(), PadError> {
        use std::sync::atomic::Ordering;
        if self.pads.is_none() {
            let now = std::time::Instant::now();
            if self.last_try.is_some_and(|t| now.duration_since(t) < self.retry) {
                return Err(PadError::BusMissing);
            }
            self.last_try = Some(now);
            match (self.connect)() {
                Ok(p) => {
                    self.pads = Some(p);
                    GUEST_PAD_WAITING.store(false, Ordering::Relaxed);
                }
                Err(e) => {
                    // pilote absent, trop ancien ou cassé : la réinstallation est proposée à l'hôte
                    GUEST_PAD_WAITING.store(e != PadError::NoFreeSlot, Ordering::Relaxed);
                    return Err(e);
                }
            }
        }
        self.pads.as_mut().expect("bus connecté").update(pad, state)
    }
}

/// Ouvre la voie préférée (Network RetroPad) ; None quand elle n'est pas possible.
pub type OpenFirst = Box<dyn FnMut() -> Option<Box<dyn Pads>> + Send>;

/// Choisit la voie de la manette d'un invité : la première (Network RetroPad, quand un jeu lancé
/// par iBox dans RetroArch écoute) sinon le repli (ViGEmBus). La première est cherchée au plus
/// toutes les 2 s tant que le repli n'a jamais servi : un jeu RetroArch lancé pendant que le
/// pilote manque reprend la manette. Une fois une manette ViGEmBus branchée, on n'en change plus
/// (une manette virtuelle restée branchée pourrait prendre la place d'un joueur dans RetroArch).
pub struct RoutePads {
    first: Option<Box<dyn Pads>>,
    open_first: OpenFirst,
    fallback: Box<dyn Pads>,
    fallback_used: bool,
    last_try: Option<std::time::Instant>,
    retry: std::time::Duration,
}

impl RoutePads {
    pub fn new(open_first: OpenFirst, fallback: Box<dyn Pads>) -> Self {
        RoutePads { first: None, open_first, fallback, fallback_used: false, last_try: None, retry: std::time::Duration::from_secs(2) }
    }
}

impl Pads for RoutePads {
    fn update(&mut self, pad: u8, state: &PadState) -> Result<(), PadError> {
        let now = std::time::Instant::now();
        if self.first.is_none() && !self.fallback_used && self.last_try.is_none_or(|t| now.duration_since(t) >= self.retry) {
            self.last_try = Some(now);
            self.first = (self.open_first)();
            if self.first.is_some() {
                // plus besoin du pilote : le bandeau cesse de proposer son installation
                GUEST_PAD_WAITING.store(false, std::sync::atomic::Ordering::Relaxed);
            }
        }
        if let Some(first) = self.first.as_mut() {
            match first.update(pad, state) {
                Ok(()) => return Ok(()),
                Err(e) => {
                    eprintln!("iBox : manette de l'invité rendue à ViGEmBus ({e})");
                    self.first = None; // relâche tout et rend le joueur
                    self.last_try = Some(now);
                }
            }
        }
        let r = self.fallback.update(pad, state);
        self.fallback_used |= r.is_ok();
        r
    }
}

#[cfg(windows)]
pub use vigem::{vigem_status, VigemPads};

#[cfg(windows)]
mod vigem {
    use std::thread::JoinHandle;

    use vigem_client::{Client, Error, TargetId, XButtons, XGamepad, XTarget};

    use super::{PadError, Pads, RumbleFn};
    use crate::remote_play::protocol::{PadState, MAX_PADS};

    fn map(e: Error) -> PadError {
        match e {
            Error::BusNotFound => PadError::BusMissing,
            Error::BusVersionMismatch => PadError::BusVersion,
            Error::NoFreeSlot => PadError::NoFreeSlot,
            other => PadError::Failed(other.to_string()),
        }
    }

    /// Vérifie que ViGEmBus répond (sans rien brancher).
    pub fn vigem_status() -> Result<(), PadError> {
        Client::connect().map(drop).map_err(map)
    }

    struct Target {
        x: Option<XTarget>,
        notify: Option<JoinHandle<()>>,
        /// L'écart infime du branchement est parti (voir `update`).
        nudged: bool,
    }

    impl Drop for Target {
        fn drop(&mut self) {
            // débrancher la manette annule la demande de notification : le fil se termine
            self.x.take();
            if let Some(h) = self.notify.take() {
                let _ = h.join();
            }
        }
    }

    /// Une manette Xbox 360 virtuelle par emplacement de session, branchée au premier état reçu
    /// et débranchée quand `VigemPads` est détruit (fin de session).
    pub struct VigemPads {
        client: Client,
        targets: Vec<Option<Target>>,
        on_rumble: RumbleFn,
    }

    impl VigemPads {
        /// Échoue avec [`PadError::BusMissing`] si ViGEmBus n'est pas installé.
        pub fn connect(on_rumble: RumbleFn) -> Result<Self, PadError> {
            let client = Client::connect().map_err(map)?;
            Ok(VigemPads { client, targets: (0..MAX_PADS).map(|_| None).collect(), on_rumble })
        }

        fn plug(&self, pad: u8) -> Result<Target, PadError> {
            let mut x = XTarget::new(self.client.try_clone().map_err(map)?, TargetId::XBOX360_WIRED);
            x.plugin().map_err(map)?;
            x.wait_ready().map_err(map)?;
            let rumble = self.on_rumble.clone();
            // la vibration est un retour facultatif : son absence ne bloque pas la manette
            let notify = x
                .request_notification()
                .ok()
                .map(|req| req.spawn_thread(move |_, n| rumble(pad, n.large_motor, n.small_motor)));
            Ok(Target { x: Some(x), notify, nudged: false })
        }
    }

    impl Pads for VigemPads {
        fn update(&mut self, pad: u8, state: &PadState) -> Result<(), PadError> {
            let slot = self.targets.get(pad as usize).ok_or(PadError::Failed("manette hors limites".into()))?;
            if slot.is_none() {
                let target = self.plug(pad)?;
                self.targets[pad as usize] = Some(target);
            }
            let target = self.targets[pad as usize].as_mut().expect("manette branchée");
            let x = target.x.as_mut().expect("manette branchée");
            // ViGEmBus ignore un état égal au dernier envoyé (neutre au départ), alors que Windows lit
            // encore des sticks décentrés d'environ 10 % : un écart infime part d'abord, l'état réel
            // suit au message suivant (l'invité renvoie tout au moins toutes les 100 ms). Juste après
            // le branchement le pilote peut refuser (erreur 259) : réessayé au message suivant, sans
            // jamais débrancher la manette.
            if !target.nudged {
                x.update(&XGamepad { thumb_lx: 1, ..Default::default() }).map_err(map)?;
                target.nudged = true;
                return Ok(());
            }
            let report = XGamepad {
                buttons: XButtons { raw: state.buttons },
                left_trigger: state.lt,
                right_trigger: state.rt,
                thumb_lx: state.lx,
                thumb_ly: state.ly,
                thumb_rx: state.rx,
                thumb_ry: state.ry,
            };
            x.update(&report).map_err(map)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_bus_is_a_clear_error() {
        let err = NoPads.update(0, &PadState::default()).unwrap_err();
        assert_eq!(err, PadError::BusMissing);
        let text = err.to_string();
        assert!(text.contains("ViGEmBus") && text.contains("Installez"));
    }

    #[derive(Default)]
    struct Count(Arc<std::sync::Mutex<u32>>);
    impl Pads for Count {
        fn update(&mut self, _pad: u8, _state: &PadState) -> Result<(), PadError> {
            *self.0.lock().unwrap() += 1;
            Ok(())
        }
    }

    /// Bus absent puis installé : la manette se branche d'elle-même, sans relancer la session.
    #[test]
    fn retry_pads_connects_once_the_driver_appears() {
        let installed = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let sent = Arc::new(std::sync::Mutex::new(0));
        let (i, s) = (installed.clone(), sent.clone());
        let mut pads = RetryPads::new(Box::new(move || {
            if i.load(std::sync::atomic::Ordering::Relaxed) {
                Ok(Box::new(Count(s.clone())) as Box<dyn Pads>)
            } else {
                Err(PadError::BusMissing)
            }
        }));
        pads.retry = std::time::Duration::ZERO;
        assert_eq!(pads.update(0, &PadState::default()), Err(PadError::BusMissing));
        installed.store(true, std::sync::atomic::Ordering::Relaxed);
        assert_eq!(pads.update(0, &PadState::default()), Ok(()));
        assert_eq!(pads.update(0, &PadState::default()), Ok(()));
        assert_eq!(*sent.lock().unwrap(), 2);
    }

    /// Network RetroPad d'abord ; repli ViGEmBus quand RetroArch n'écoute pas ou plus ; plus de
    /// changement de voie une fois une manette ViGEmBus branchée.
    #[test]
    fn route_pads_prefers_retroarch_then_falls_back() {
        let retro = Arc::new(std::sync::Mutex::new(0));
        let vigem = Arc::new(std::sync::Mutex::new(0));
        let listening = Arc::new(std::sync::atomic::AtomicBool::new(true));
        struct Retro(Arc<std::sync::Mutex<u32>>, Arc<std::sync::atomic::AtomicBool>);
        impl Pads for Retro {
            fn update(&mut self, _pad: u8, _state: &PadState) -> Result<(), PadError> {
                if !self.1.load(std::sync::atomic::Ordering::Relaxed) {
                    return Err(PadError::Failed("jeu terminé".into()));
                }
                *self.0.lock().unwrap() += 1;
                Ok(())
            }
        }
        let (r, l) = (retro.clone(), listening.clone());
        let opens = Arc::new(std::sync::Mutex::new(0));
        let o = opens.clone();
        let mut pads = RoutePads::new(
            Box::new(move || {
                *o.lock().unwrap() += 1;
                l.load(std::sync::atomic::Ordering::Relaxed).then(|| Box::new(Retro(r.clone(), l.clone())) as Box<dyn Pads>)
            }),
            Box::new(Count(vigem.clone())),
        );
        pads.retry = std::time::Duration::ZERO;
        for _ in 0..3 {
            pads.update(0, &PadState::default()).unwrap();
        }
        assert_eq!((*retro.lock().unwrap(), *vigem.lock().unwrap(), *opens.lock().unwrap()), (3, 0, 1));
        // le jeu RetroArch se ferme : repli ViGEmBus, et on y reste
        listening.store(false, std::sync::atomic::Ordering::Relaxed);
        pads.update(0, &PadState::default()).unwrap();
        listening.store(true, std::sync::atomic::Ordering::Relaxed);
        pads.update(0, &PadState::default()).unwrap();
        assert_eq!((*retro.lock().unwrap(), *vigem.lock().unwrap()), (3, 2));
    }

    /// Pilote absent : un jeu RetroArch lancé ensuite reprend la manette de l'invité.
    #[test]
    fn route_pads_switches_to_retroarch_while_the_driver_is_missing() {
        let listening = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let retro = Arc::new(std::sync::Mutex::new(0));
        let (l, r) = (listening.clone(), retro.clone());
        let mut pads = RoutePads::new(
            Box::new(move || l.load(std::sync::atomic::Ordering::Relaxed).then(|| Box::new(Count(r.clone())) as Box<dyn Pads>)),
            Box::new(NoPads),
        );
        pads.retry = std::time::Duration::ZERO;
        assert_eq!(pads.update(0, &PadState::default()), Err(PadError::BusMissing));
        listening.store(true, std::sync::atomic::Ordering::Relaxed);
        assert_eq!(pads.update(0, &PadState::default()), Ok(()));
        assert_eq!(*retro.lock().unwrap(), 1);
    }

    /// Branche une vraie manette virtuelle si ViGEmBus est installé et la relit par XInput : au
    /// centre dès le branchement, puis fidèle à l'état envoyé. À lancer à la main :
    /// `cargo test --lib vigem_real -- --ignored --nocapture`.
    #[cfg(windows)]
    #[test]
    #[ignore = "pilote ViGEmBus réel : manuel"]
    fn vigem_real() {
        #[repr(C)]
        #[derive(Default, Clone, Copy, Debug, PartialEq)]
        struct XState {
            packet: u32,
            buttons: u16,
            triggers: [u8; 2],
            sticks: [i16; 4],
        }
        #[link(name = "xinput")]
        extern "system" {
            fn XInputGetState(index: u32, state: *mut XState) -> u32;
        }
        let read = |i: u32| {
            let mut s = XState::default();
            (unsafe { XInputGetState(i, &mut s) } == 0).then_some(s)
        };
        // comme l'invité : l'état complet est répété ; le pilote peut refuser les tout premiers
        let hold = |pads: &mut VigemPads, state: PadState| {
            let refused = (0..15).filter(|_| {
                std::thread::sleep(std::time::Duration::from_millis(100));
                pads.update(0, &state).is_err()
            });
            println!("envois refusés : {}", refused.count());
        };

        let before: Vec<bool> = (0..4).map(|i| read(i).is_some()).collect();
        let mut pads = match VigemPads::connect(Arc::new(|_, _, _| {})) {
            Err(e) => return assert_eq!(e, PadError::BusMissing, "seule absence attendue : {e}"),
            Ok(pads) => pads,
        };
        let _ = pads.update(0, &PadState::default());
        hold(&mut pads, PadState::default());
        let index = (0..4).find(|&i| !before[i as usize] && read(i).is_some()).expect("manette vue par XInput");
        let rest = read(index).unwrap();
        println!("au branchement : {rest:?}");
        assert_eq!(rest.sticks, [0; 4], "sticks décentrés au branchement");
        hold(&mut pads, PadState { rx: 12000, ..Default::default() });
        assert_eq!(read(index).unwrap().sticks, [0, 0, 12000, 0]);
    }
}
