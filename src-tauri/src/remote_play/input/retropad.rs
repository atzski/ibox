//! Manette d'un invité envoyée à RetroArch par le protocole Network RetroPad (UDP local).
//!
//! Format vérifié dans les sources de RetroArch (`struct remote_message` de
//! `input/input_driver.h`, lecture dans `input/input_driver.c`, versions 1.21.0, 1.22.2 et
//! master de décembre 2026) ; seul le protocole est repris, aucun code :
//! - un datagramme de 20 octets par commande : `port`, `device`, `index`, `id` (entiers 32 bits)
//!   puis `state` (16 bits) et 2 octets de bourrage, dans l'ordre des octets de l'émetteur
//!   (petit-boutiste ici, comme RetroArch sous Windows) ;
//! - `device` 1 (JOYPAD) : `id` 0 à 15 = bouton RetroPad, `state` 0 ou 1 ;
//! - `device` 5 (ANALOG) : `index` 0 (stick gauche) ou 1 (droit), `id` 0 (X) ou 1 (Y), `state`
//!   = valeur signée −32768…32767, Y positif vers le bas ;
//! - le joueur est donné par le port d'écoute ; le champ `port` est ignoré.
//!
//! RetroArch 1.22 ne lit qu'**un** datagramme par joueur et par image : envoyer plus vite que le
//! jeu ne tourne ferait grossir sa file (retard croissant). [`Pacer`] n'envoie donc que ce qui a
//! changé, une commande à la fois, au plus ~48 par seconde avec une petite rafale, les boutons
//! d'abord ; une commande tenue est renvoyée de temps en temps (perte ou remise à zéro).
//! Les gâchettes deviennent L2/R2 (le protocole n'a pas de gâchette analogique) ; pas de vibration.

use std::net::{Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use super::pads::{PadError, Pads};
use crate::remote_play::protocol::PadState;
use crate::remote_play::retropad::{self, Seat};

/// Taille de `struct remote_message` dans RetroArch (4 × int + uint16, aligné sur 4).
pub const MSG_LEN: usize = 20;
const DEVICE_JOYPAD: i32 = 1;
const DEVICE_ANALOG: i32 = 5;

/// 16 boutons RetroPad (indice = id RetroPad) puis 4 axes : gauche X, gauche Y, droit X, droit Y.
pub const CONTROLS: usize = 20;
pub type Controls = [i16; CONTROLS];
const AXES: usize = 16;

/// Bouton XInput → bouton RetroPad, à la même place sur la manette (comme la configuration
/// XInput de RetroArch : A de la Xbox = B du RetroPad, en bas).
const BUTTONS: [(u16, usize); 14] = [
    (0x1000, 0),  // A → B
    (0x4000, 1),  // X → Y
    (0x0020, 2),  // Back → Select
    (0x0010, 3),  // Start
    (0x0001, 4),  // haut
    (0x0002, 5),  // bas
    (0x0004, 6),  // gauche
    (0x0008, 7),  // droite
    (0x2000, 8),  // B → A
    (0x8000, 9),  // Y → X
    (0x0100, 10), // LB → L
    (0x0200, 11), // RB → R
    (0x0040, 14), // stick gauche enfoncé → L3
    (0x0080, 15), // stick droit enfoncé → R3
];
const L2: usize = 12;
const R2: usize = 13;
/// Seuil des gâchettes XInput (`XINPUT_GAMEPAD_TRIGGER_THRESHOLD`).
const TRIGGER_THRESHOLD: u8 = 30;

/// État XInput → commandes RetroPad.
pub fn controls(state: &PadState) -> Controls {
    let mut c = [0i16; CONTROLS];
    for (mask, id) in BUTTONS {
        c[id] = i16::from(state.buttons & mask != 0);
    }
    c[L2] = i16::from(state.lt > TRIGGER_THRESHOLD);
    c[R2] = i16::from(state.rt > TRIGGER_THRESHOLD);
    // XInput : Y positif vers le haut ; libretro : vers le bas
    let flip = |v: i16| if v == i16::MIN { i16::MAX } else { -v };
    c[AXES] = state.lx;
    c[AXES + 1] = flip(state.ly);
    c[AXES + 2] = state.rx;
    c[AXES + 3] = flip(state.ry);
    c
}

/// Datagramme d'une commande pour le joueur `player` (numéroté à partir de 1).
pub fn packet(player: u8, control: usize, value: i16) -> [u8; MSG_LEN] {
    let (device, index, id, state) = if control < AXES {
        (DEVICE_JOYPAD, 0, control as i32, u16::from(value != 0))
    } else {
        let axis = (control - AXES) as i32;
        (DEVICE_ANALOG, axis / 2, axis % 2, value as u16)
    };
    let mut p = [0u8; MSG_LEN];
    p[0..4].copy_from_slice(&i32::from(player.saturating_sub(1)).to_le_bytes());
    p[4..8].copy_from_slice(&device.to_le_bytes());
    p[8..12].copy_from_slice(&index.to_le_bytes());
    p[12..16].copy_from_slice(&id.to_le_bytes());
    p[16..18].copy_from_slice(&state.to_le_bytes());
    p
}

/// Une commande toutes les 21 ms en régime continu (sous 50 et 60 images/s), rafale de 3.
const INTERVAL: Duration = Duration::from_millis(21);
const BURST: u32 = 3;
/// Une commande tenue (bouton, stick penché) est renvoyée au moins à ce rythme.
const REFRESH: Duration = Duration::from_millis(250);

/// Choisit la prochaine commande à envoyer, au rythme que RetroArch peut lire.
pub struct Pacer {
    /// Ce que RetroArch a reçu (neutre au départ).
    sent: Controls,
    tokens: u32,
    refilled: Instant,
    last_send: Instant,
    /// Prochaine commande tenue à rafraîchir.
    turn: usize,
}

impl Pacer {
    pub fn new(now: Instant) -> Self {
        Pacer { sent: [0; CONTROLS], tokens: BURST, refilled: now, last_send: now, turn: 0 }
    }

    fn refill(&mut self, now: Instant) {
        while self.tokens < BURST && now.duration_since(self.refilled) >= INTERVAL {
            self.tokens += 1;
            self.refilled += INTERVAL;
        }
        if self.tokens == BURST {
            self.refilled = now;
        }
    }

    fn pick(&mut self, want: &Controls, now: Instant) -> Option<usize> {
        // boutons d'abord (un appui ne doit pas attendre un stick), puis l'axe le plus éloigné
        if let Some(i) = (0..AXES).find(|&i| want[i] != self.sent[i]) {
            return Some(i);
        }
        let axis = (AXES..CONTROLS)
            .filter(|&i| want[i] != self.sent[i])
            .max_by_key(|&i| (i32::from(want[i]) - i32::from(self.sent[i])).abs());
        if axis.is_some() {
            return axis;
        }
        if now.duration_since(self.last_send) < REFRESH {
            return None;
        }
        let held = (0..CONTROLS).map(|k| (self.turn + k) % CONTROLS).find(|&i| want[i] != 0)?;
        self.turn = (held + 1) % CONTROLS;
        Some(held)
    }

    /// Commande à envoyer maintenant (et sa valeur), si le rythme le permet.
    pub fn next(&mut self, want: &Controls, now: Instant) -> Option<(usize, i16)> {
        self.refill(now);
        if self.tokens == 0 {
            return None;
        }
        let i = self.pick(want, now)?;
        self.tokens -= 1;
        self.sent[i] = want[i];
        self.last_send = now;
        Some((i, want[i]))
    }

    /// RetroArch a reçu exactement `want`.
    pub fn settled(&self, want: &Controls) -> bool {
        &self.sent == want
    }
}

struct Shared {
    want: Controls,
    closing: bool,
    /// Envois refusés sans interruption depuis cet instant (RetroArch n'écoute pas ce port).
    failing_since: Option<Instant>,
}

/// Au-delà, RetroArch est tenu pour sourd : la manette repasse par ViGEmBus.
const GIVE_UP: Duration = Duration::from_secs(5);

/// Manette d'un invité tenue comme joueur N de RetroArch (N = 2, 3…).
pub struct RetroPadPads {
    seat: Seat,
    shared: Arc<(Mutex<Shared>, Condvar)>,
    sender: Option<JoinHandle<()>>,
}

impl RetroPadPads {
    /// Prend le premier joueur libre si un jeu lancé par iBox dans RetroArch écoute.
    pub fn open() -> Option<Self> {
        let seat = retropad::take_seat()?;
        match Self::with_seat(seat) {
            Ok(p) => Some(p),
            Err(e) => {
                eprintln!("iBox : Network RetroPad indisponible ({e})");
                None
            }
        }
    }

    fn with_seat(seat: Seat) -> Result<Self, PadError> {
        let socket = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|e| PadError::Failed(e.to_string()))?;
        let to = SocketAddr::from((Ipv4Addr::LOCALHOST, retropad::port(seat.player())));
        socket.connect(to).map_err(|e| PadError::Failed(e.to_string()))?;
        let shared = Arc::new((Mutex::new(Shared { want: [0; CONTROLS], closing: false, failing_since: None }), Condvar::new()));
        let s = shared.clone();
        let player = seat.player();
        let sender = std::thread::Builder::new()
            .name(format!("remote-play-retropad-{player}"))
            .spawn(move || send_loop(socket, player, &s))
            .map_err(|e| PadError::Failed(e.to_string()))?;
        Ok(RetroPadPads { seat, shared, sender: Some(sender) })
    }

    pub fn player(&self) -> u8 {
        self.seat.player()
    }
}

fn send_loop(socket: UdpSocket, player: u8, shared: &(Mutex<Shared>, Condvar)) {
    let (lock, wake) = shared;
    let mut pacer = Pacer::new(Instant::now());
    let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    loop {
        let now = Instant::now();
        if let Some((control, value)) = pacer.next(&guard.want, now) {
            drop(guard);
            let ok = socket.send(&packet(player, control, value)).is_ok();
            guard = lock.lock().unwrap_or_else(|e| e.into_inner());
            if ok {
                guard.failing_since = None;
            } else if guard.failing_since.is_none() {
                guard.failing_since = Some(now);
            }
            continue;
        }
        if guard.closing && pacer.settled(&guard.want) {
            return;
        }
        // prochain jeton ou prochain rafraîchissement ; réveillé plus tôt par un nouvel état
        guard = wake.wait_timeout(guard, Duration::from_millis(8)).unwrap_or_else(|e| e.into_inner()).0;
    }
}

impl Pads for RetroPadPads {
    fn update(&mut self, _pad: u8, state: &PadState) -> Result<(), PadError> {
        let (lock, wake) = &*self.shared;
        let mut s = lock.lock().unwrap_or_else(|e| e.into_inner());
        if !retropad::running() {
            return Err(PadError::Failed("le jeu lancé dans RetroArch est terminé".into()));
        }
        if s.failing_since.is_some_and(|t| t.elapsed() >= GIVE_UP) {
            return Err(PadError::Failed(format!("RetroArch n'écoute pas le Network RetroPad (port {})", retropad::port(self.seat.player()))));
        }
        s.want = controls(state);
        wake.notify_one();
        Ok(())
    }
}

impl Drop for RetroPadPads {
    /// Fin de session ou retour à ViGEmBus : tout est relâché dans RetroArch avant de rendre le joueur.
    fn drop(&mut self) {
        let (lock, wake) = &*self.shared;
        {
            let mut s = lock.lock().unwrap_or_else(|e| e.into_inner());
            s.want = [0; CONTROLS];
            s.closing = true;
        }
        wake.notify_one();
        if let Some(h) = self.sender.take() {
            let _ = h.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decode(p: &[u8; MSG_LEN]) -> (i32, i32, i32, i32, u16) {
        let int = |o: usize| i32::from_le_bytes(p[o..o + 4].try_into().unwrap());
        (int(0), int(4), int(8), int(12), u16::from_le_bytes([p[16], p[17]]))
    }

    #[test]
    fn packet_layout_matches_remote_message() {
        let p = packet(2, 8, 1);
        assert_eq!(p.len(), 20);
        assert_eq!(decode(&p), (1, 1, 0, 8, 1));
        assert_eq!(&p[18..], [0, 0], "bourrage");
        // stick droit, Y : index 1, id 1, valeur signée sur 16 bits
        assert_eq!(decode(&packet(3, AXES + 3, -12000)), (2, 5, 1, 1, (-12000i16) as u16));
        assert_eq!(decode(&packet(2, AXES, 32767)), (1, 5, 0, 0, 32767));
        // un bouton n'envoie que 0 ou 1
        assert_eq!(decode(&packet(2, 3, 255)).4, 1);
    }

    #[test]
    fn xinput_buttons_land_on_the_same_place_of_the_retropad() {
        let c = controls(&PadState { buttons: 0x1000, ..Default::default() });
        assert_eq!(c[0], 1, "A (en bas) → B du RetroPad");
        let all = controls(&PadState { buttons: 0xF3FF, lt: 255, rt: 255, ..Default::default() });
        assert!(all[..AXES].iter().all(|&b| b == 1), "les 16 boutons : {all:?}");
        let pairs = [(0x2000, 8), (0x4000, 1), (0x8000, 9), (0x0020, 2), (0x0010, 3), (0x0001, 4), (0x0002, 5), (0x0004, 6), (0x0008, 7), (0x0100, 10), (0x0200, 11), (0x0040, 14), (0x0080, 15)];
        for (mask, id) in pairs {
            let c = controls(&PadState { buttons: mask, ..Default::default() });
            assert_eq!(c.iter().position(|&v| v != 0), Some(id), "masque {mask:#06x}");
            assert_eq!(c.iter().filter(|&&v| v != 0).count(), 1);
        }
        // bouton Guide (0x0400) : pas de bouton RetroPad
        assert_eq!(controls(&PadState { buttons: 0x0400, ..Default::default() }), [0; CONTROLS]);
    }

    #[test]
    fn triggers_become_l2_r2_past_the_xinput_threshold() {
        assert_eq!(controls(&PadState { lt: 30, rt: 31, ..Default::default() })[L2..=R2], [0, 1]);
        assert_eq!(controls(&PadState { lt: 200, ..Default::default() })[L2..=R2], [1, 0]);
    }

    #[test]
    fn sticks_keep_x_and_flip_y() {
        let c = controls(&PadState { lx: -20000, ly: 10000, rx: 32767, ry: -32768, ..Default::default() });
        assert_eq!(c[AXES..], [-20000, -10000, 32767, 32767]);
        assert_eq!(controls(&PadState { ly: 32767, ..Default::default() })[AXES + 1], -32767);
    }

    #[test]
    fn pacer_sends_changes_only_buttons_first_at_a_bounded_rate() {
        let t0 = Instant::now();
        let mut p = Pacer::new(t0);
        let neutral = [0; CONTROLS];
        assert_eq!(p.next(&neutral, t0), None, "rien n'a changé");

        let mut want = controls(&PadState { buttons: 0x1000 | 0x0010, lx: 100, ly: -30000, ..Default::default() });
        // rafale : les deux boutons, puis l'axe le plus éloigné
        assert_eq!(p.next(&want, t0), Some((0, 1)));
        assert_eq!(p.next(&want, t0), Some((3, 1)));
        assert_eq!(p.next(&want, t0), Some((AXES + 1, 30000)));
        assert_eq!(p.next(&want, t0), None, "rafale épuisée");
        assert_eq!(p.next(&want, t0 + Duration::from_millis(20)), None);
        assert_eq!(p.next(&want, t0 + INTERVAL), Some((AXES, 100)));
        assert!(p.settled(&want));

        // en régime continu, jamais plus d'une commande par intervalle
        let mut sent = 0;
        for ms in 0..1000u64 {
            want[AXES] = (ms as i16) * 7;
            if p.next(&want, t0 + INTERVAL + Duration::from_millis(ms)).is_some() {
                sent += 1;
            }
        }
        assert!((47..=51).contains(&sent), "{sent} commandes en 1 s");
    }

    #[test]
    fn pacer_refreshes_held_controls_and_releases_everything() {
        let t0 = Instant::now();
        let mut p = Pacer::new(t0);
        let held = controls(&PadState { buttons: 0x1000, rx: 9000, ..Default::default() });
        while p.next(&held, t0).is_some() {}
        assert!(p.settled(&held));
        let later = t0 + REFRESH;
        assert_eq!(p.next(&held, later), Some((0, 1)), "le bouton tenu est renvoyé");
        assert_eq!(p.next(&held, later), None, "un renvoi par période");
        assert_eq!(p.next(&held, later + REFRESH), Some((AXES + 2, 9000)), "chacun son tour");
        // relâchement : tout revient au neutre, rien n'est renvoyé ensuite
        let neutral = [0; CONTROLS];
        let t = later + REFRESH * 2;
        assert_eq!(p.next(&neutral, t), Some((0, 0)));
        assert_eq!(p.next(&neutral, t), Some((AXES + 2, 0)));
        assert!(p.settled(&neutral));
        assert_eq!(p.next(&neutral, t + REFRESH * 4), None);
    }

    /// Bout à bout sur la boucle locale : un faux RetroArch écoute le port du joueur 2 et relit les
    /// datagrammes comme lui (taille exacte, champs), y compris le relâchement à la destruction.
    #[test]
    fn retropad_pads_send_to_the_players_port_and_release_on_drop() {
        let _g = retropad::TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let Ok(listener) = UdpSocket::bind((Ipv4Addr::LOCALHOST, retropad::port(2))) else {
            eprintln!("port {} occupé : essai sauté", retropad::port(2));
            return;
        };
        listener.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        retropad::started(99);
        let mut pads = RetroPadPads::open().expect("joueur 2");
        assert_eq!(pads.player(), 2);
        pads.update(0, &PadState { buttons: 0x2000, ..Default::default() }).unwrap();
        let mut buf = [0u8; 64];
        let n = listener.recv(&mut buf).unwrap();
        assert_eq!(n, MSG_LEN);
        assert_eq!(decode(buf[..MSG_LEN].try_into().unwrap()), (1, DEVICE_JOYPAD, 0, 8, 1));
        drop(pads);
        let n = listener.recv(&mut buf).unwrap();
        assert_eq!(decode(buf[..n].try_into().unwrap()), (1, DEVICE_JOYPAD, 0, 8, 0), "relâché en partant");
        assert!(retropad::players().is_empty(), "joueur rendu");

        // jeu terminé : la manette ne passe plus par RetroArch
        let mut pads = RetroPadPads::open().unwrap();
        retropad::finish_for_tests();
        assert!(pads.update(0, &PadState::default()).is_err());
    }
}
