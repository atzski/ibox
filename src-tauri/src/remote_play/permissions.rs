//! Droits des participants d'une session Remote Play, contrôlés dans le moteur natif.
//!
//! Principes : tout est refusé par défaut ; être ami ne donne aucun droit ; les droits effectifs
//! sont l'intersection des droits accordés et du plafond du mode de partage ; l'arrêt d'urgence
//! coupe toutes les entrées ; chaque retrait de droit, départ ou blocage relâche ce que le
//! participant tenait enfoncé.

use std::collections::{BTreeSet, HashMap, HashSet};

use serde::{Deserialize, Serialize};

use super::protocol::{newer, Message, MouseButton, MAX_HELD_KEYS, MAX_PADS};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Permission {
    View,
    Audio,
    Gamepad,
    Keyboard,
    Mouse,
    Voice,
    TextChat,
    Clipboard,
    Invite,
    SwitchScreen,
}

impl Permission {
    pub const ALL: [Permission; 10] = [
        Self::View,
        Self::Audio,
        Self::Gamepad,
        Self::Keyboard,
        Self::Mouse,
        Self::Voice,
        Self::TextChat,
        Self::Clipboard,
        Self::Invite,
        Self::SwitchScreen,
    ];
    fn bit(self) -> u16 {
        1 << (self as u16)
    }
}

/// Ensemble de droits (champ de bits).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Grants(u16);

impl Grants {
    pub const NONE: Grants = Grants(0);
    pub fn of(list: &[Permission]) -> Self {
        Grants(list.iter().fold(0, |acc, p| acc | p.bit()))
    }
    pub fn has(self, p: Permission) -> bool {
        self.0 & p.bit() != 0
    }
    pub fn and(self, other: Grants) -> Grants {
        Grants(self.0 & other.0)
    }
    pub fn list(self) -> Vec<Permission> {
        Permission::ALL.into_iter().filter(|p| self.has(*p)).collect()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Profile {
    Spectator,
    Player,
    Collaborator,
    FullControl,
}

impl Profile {
    pub fn grants(self) -> Grants {
        use Permission::*;
        match self {
            Profile::Spectator => Grants::of(&[View, Audio]),
            Profile::Player => Grants::of(&[View, Audio, Gamepad]),
            Profile::Collaborator => Grants::of(&[View, Audio, Gamepad, Keyboard, Mouse]),
            Profile::FullControl => Grants::of(&[View, Audio, Gamepad, Keyboard, Mouse, SwitchScreen]),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    DesktopShare,
    GameShare,
    LocalMultiplayer,
    WatchParty,
    PersonalAccess,
}

impl Mode {
    /// Droits maximum qu'un mode autorise, quoi que l'hôte accorde.
    /// Game Share : clavier et souris confinés à la fenêtre partagée (`Injector` : position
    /// ramenée dans la fenêtre, touches seulement si elle est au premier plan, clics seulement
    /// sur elle, pas de déplacement relatif). Local Multiplayer : manettes uniquement.
    pub fn ceiling(self) -> Grants {
        use Permission::*;
        match self {
            Mode::DesktopShare => Grants::of(&Permission::ALL),
            Mode::GameShare => Grants::of(&[View, Audio, Gamepad, Keyboard, Mouse, Voice, TextChat, Invite]),
            Mode::LocalMultiplayer => Grants::of(&[View, Audio, Gamepad, Voice, TextChat, Invite]),
            Mode::WatchParty => Grants::of(&[View, Audio, Voice, TextChat]),
            Mode::PersonalAccess => Grants::of(&[View, Audio, Gamepad, Keyboard, Mouse, Clipboard, SwitchScreen]),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Denied {
    UnknownParticipant,
    Blocked,
    Suspended,
    Missing(Permission),
    PadNotAssigned,
    PadDisabled,
    Stale,
    TooManyKeys,
    NeedsConfirmation,
    PadTaken,
    /// Message réservé au sens hôte → invité (vibration).
    WrongDirection,
    /// Raccourci système refusé pendant le partage d'une fenêtre (touche Windows, Alt+Tab…).
    SystemShortcut,
}

/// Touches système refusées seules pendant le partage d'une fenêtre : elles ouvrent un programme,
/// agissent hors de la fenêtre ou sur la machine (touche Windows, Menu, Impr. écran qui lance
/// l'Outil Capture, touches multimédia, de navigateur, de lancement d'applications, de veille).
const SYSTEM_KEYS: [u16; 26] = [
    0xE05B, 0xE05C, 0xE05D, // Windows gauche et droite, Menu
    0xE037, 0x54, // Impr. écran, Alt+Impr. écran (SysRq)
    0xE05E, 0xE05F, 0xE063, // alimentation, veille, réveil
    0xE010, 0xE019, 0xE020, 0xE022, 0xE024, 0xE02E, 0xE030, // multimédia : piste, muet, lecture, arrêt, volume
    0xE032, 0xE065, 0xE066, 0xE067, 0xE068, 0xE069, 0xE06A, // navigateur : accueil, recherche, favoris…
    0xE021, 0xE06B, 0xE06C, 0xE06D, // lancement : calculatrice, Mon PC, courrier, lecteur multimédia
];

/// Raccourci qui ferait sortir de la fenêtre partagée ou ouvrir un autre programme. `held` est
/// l'union des touches tenues par tous les participants et sur le clavier de l'hôte : Windows
/// reçoit Alt+Tab même si Alt et Tab viennent de deux personnes différentes.
fn is_system_shortcut(scancode: u16, held: &BTreeSet<u16>) -> bool {
    const ALT: [u16; 2] = [0x38, 0xE038];
    const CTRL: [u16; 2] = [0x1D, 0xE01D];
    const WIN: [u16; 2] = [0xE05B, 0xE05C];
    const TAB: u16 = 0x0F;
    const F4: u16 = 0x3E;
    const ESC: u16 = 0x01;
    const SPACE: u16 = 0x39;
    const DEL: [u16; 2] = [0x53, 0xE053];
    let alt = ALT.iter().any(|k| held.contains(k));
    let ctrl = CTRL.iter().any(|k| held.contains(k));
    // Windows tenu (par l'hôte) : toute touche devient un raccourci système (Windows+R…)
    let win = WIN.iter().any(|k| held.contains(k));
    SYSTEM_KEYS.contains(&scancode)
        || win
        || (alt && matches!(scancode, TAB | F4 | ESC | SPACE)) // Alt+Espace : menu système (Fermer)
        || (ctrl && scancode == ESC)
        || (alt && ctrl && DEL.contains(&scancode))
}

/// Lit les touches tenues sur le clavier de l'hôte (au moins Alt, Ctrl et Windows), en codes de
/// balayage. Sous Windows : `input::win::held_modifiers`.
pub type HostKeys = fn() -> BTreeSet<u16>;

#[derive(Debug, Default)]
struct Participant {
    account: String,
    grants: Grants,
    pad: Option<u8>,
    pad_enabled: bool,
    keys: BTreeSet<u16>,
    buttons: Vec<MouseButton>,
    mouse_seq: Option<u32>,
    keys_seq: Option<u32>,
    pad_seq: Option<u32>,
}

impl Participant {
    /// Messages qui relâchent tout ce que le participant tient enfoncé.
    fn release_all(&mut self) -> Vec<Message> {
        let mut out: Vec<Message> = std::mem::take(&mut self.keys)
            .into_iter()
            .map(|scancode| Message::Key { scancode, down: false })
            .collect();
        out.extend(std::mem::take(&mut self.buttons).into_iter().map(|button| Message::MouseButton { button, down: false }));
        if let Some(pad) = self.pad {
            out.push(Message::Gamepad { pad, seq: 0, state: Default::default() });
        }
        out
    }
}

pub type ParticipantId = u64;

/// Ce que le moteur doit exécuter après autorisation : le message lui-même (s'il a un effet)
/// suivi des relâchements nécessaires.
pub type Actions = Vec<Message>;

#[derive(Debug)]
pub struct Session {
    mode: Mode,
    suspended: bool,
    participants: HashMap<ParticipantId, Participant>,
    blocked: HashSet<String>,
    host_keys: Option<HostKeys>,
}

impl Session {
    pub fn new(mode: Mode, blocked: impl IntoIterator<Item = String>) -> Self {
        Session { mode, suspended: false, participants: HashMap::new(), blocked: blocked.into_iter().collect(), host_keys: None }
    }

    /// Ajoute l'état réel du clavier de l'hôte au filtre des raccourcis du partage de fenêtre.
    pub fn with_host_keys(mut self, read: HostKeys) -> Self {
        self.host_keys = Some(read);
        self
    }

    /// Union des touches tenues par tous les participants et par l'hôte.
    fn held_everywhere(&self) -> BTreeSet<u16> {
        let mut held: BTreeSet<u16> = self.participants.values().flat_map(|p| p.keys.iter().copied()).collect();
        if let Some(read) = self.host_keys {
            held.extend(read());
        }
        held
    }

    pub fn mode(&self) -> Mode {
        self.mode
    }

    /// Un participant arrive sans aucun droit : l'hôte doit lui en accorder.
    pub fn join(&mut self, id: ParticipantId, account: &str) -> Result<(), Denied> {
        if self.blocked.contains(account) {
            return Err(Denied::Blocked);
        }
        self.participants.insert(id, Participant { account: account.to_owned(), ..Default::default() });
        Ok(())
    }

    pub fn effective(&self, id: ParticipantId) -> Grants {
        self.participants.get(&id).map_or(Grants::NONE, |p| p.grants.and(self.mode.ceiling()))
    }

    /// Remplace les droits ; Contrôle complet exige une confirmation distincte des risques.
    pub fn set_profile(&mut self, id: ParticipantId, profile: Profile, risks_acknowledged: bool) -> Result<Actions, Denied> {
        if profile == Profile::FullControl && !risks_acknowledged {
            return Err(Denied::NeedsConfirmation);
        }
        self.set_grants(id, profile.grants())
    }

    pub fn set_grants(&mut self, id: ParticipantId, grants: Grants) -> Result<Actions, Denied> {
        let p = self.participants.get_mut(&id).ok_or(Denied::UnknownParticipant)?;
        let before = p.grants;
        p.grants = grants;
        let mut out = Vec::new();
        if before.has(Permission::Keyboard) && !grants.has(Permission::Keyboard) {
            out.extend(std::mem::take(&mut p.keys).into_iter().map(|scancode| Message::Key { scancode, down: false }));
        }
        if before.has(Permission::Mouse) && !grants.has(Permission::Mouse) {
            out.extend(std::mem::take(&mut p.buttons).into_iter().map(|button| Message::MouseButton { button, down: false }));
        }
        if before.has(Permission::Gamepad) && !grants.has(Permission::Gamepad) {
            if let Some(pad) = p.pad {
                out.push(Message::Gamepad { pad, seq: 0, state: Default::default() });
            }
        }
        Ok(out)
    }

    pub fn assign_pad(&mut self, id: ParticipantId, pad: Option<u8>) -> Result<Actions, Denied> {
        if let Some(n) = pad {
            if n >= MAX_PADS {
                return Err(Denied::PadNotAssigned);
            }
            if self.participants.iter().any(|(other, p)| *other != id && p.pad == Some(n)) {
                return Err(Denied::PadTaken);
            }
        }
        let p = self.participants.get_mut(&id).ok_or(Denied::UnknownParticipant)?;
        let mut out = Vec::new();
        if let Some(old) = p.pad.filter(|old| Some(*old) != pad) {
            out.push(Message::Gamepad { pad: old, seq: 0, state: Default::default() });
        }
        p.pad = pad;
        p.pad_enabled = pad.is_some();
        p.pad_seq = None;
        Ok(out)
    }

    /// L'hôte désactive (ou réactive) la manette d'un participant sans la retirer.
    pub fn enable_pad(&mut self, id: ParticipantId, enabled: bool) -> Result<Actions, Denied> {
        let p = self.participants.get_mut(&id).ok_or(Denied::UnknownParticipant)?;
        p.pad_enabled = enabled && p.pad.is_some();
        Ok(match (enabled, p.pad) {
            (false, Some(pad)) => vec![Message::Gamepad { pad, seq: 0, state: Default::default() }],
            _ => Vec::new(),
        })
    }

    /// Arrêt d'urgence : plus aucune entrée distante, tout est relâché.
    pub fn suspend(&mut self) -> Actions {
        self.suspended = true;
        self.participants.values_mut().flat_map(Participant::release_all).collect()
    }

    pub fn resume(&mut self) {
        self.suspended = false;
    }

    pub fn is_suspended(&self) -> bool {
        self.suspended
    }

    pub fn leave(&mut self, id: ParticipantId) -> Actions {
        self.participants.remove(&id).map_or_else(Vec::new, |mut p| p.release_all())
    }

    /// Expulse et bloque le compte pour la suite de la session.
    pub fn block(&mut self, id: ParticipantId) -> Actions {
        if let Some(p) = self.participants.get(&id) {
            self.blocked.insert(p.account.clone());
        }
        self.leave(id)
    }

    /// Décide si un message reçu d'un participant peut être exécuté.
    pub fn authorize(&mut self, id: ParticipantId, msg: Message) -> Result<Actions, Denied> {
        let ceiling = self.mode.ceiling();
        let suspended = self.suspended;
        // partage d'une fenêtre : raccourci jugé sur les touches tenues par tout le monde
        let shortcut = match msg {
            Message::Key { scancode, down: true } if self.mode == Mode::GameShare && self.participants.contains_key(&id) => {
                is_system_shortcut(scancode, &self.held_everywhere())
            }
            _ => false,
        };
        let p = self.participants.get_mut(&id).ok_or(Denied::UnknownParticipant)?;
        let grants = p.grants.and(ceiling);
        let need = |perm: Permission| if grants.has(perm) { Ok(()) } else { Err(Denied::Missing(perm)) };
        let input = !matches!(msg, Message::Chat { .. } | Message::Ping { .. } | Message::Pong { .. } | Message::Report { .. });
        if input && suspended {
            return Err(Denied::Suspended);
        }
        match &msg {
            Message::MouseAbs { seq, .. } | Message::MouseRel { seq, .. } => {
                need(Permission::Mouse)?;
                fresh(&mut p.mouse_seq, *seq)?;
            }
            Message::MouseButton { button, down } => {
                need(Permission::Mouse)?;
                if *down {
                    if !p.buttons.contains(button) {
                        p.buttons.push(*button);
                    }
                } else {
                    p.buttons.retain(|b| b != button);
                }
            }
            Message::Wheel { .. } => need(Permission::Mouse)?,
            Message::Key { scancode, down } => {
                need(Permission::Keyboard)?;
                // partage d'une fenêtre : aucun raccourci système qui ferait sortir du jeu
                // (Windows+R → « Exécuter », Alt+Tab, Alt+F4, Alt+Espace, Ctrl+Échap…)
                if shortcut {
                    return Err(Denied::SystemShortcut);
                }
                if *down {
                    if !p.keys.contains(scancode) && p.keys.len() >= MAX_HELD_KEYS {
                        return Err(Denied::TooManyKeys);
                    }
                    p.keys.insert(*scancode);
                } else {
                    p.keys.remove(scancode);
                }
            }
            Message::KeyState { seq, held } => {
                need(Permission::Keyboard)?;
                fresh(&mut p.keys_seq, *seq)?;
                // seuls les relâchements sont déduits ; les appuis passent par le canal fiable
                let keep: BTreeSet<u16> = held.iter().copied().collect();
                let released: Vec<u16> = p.keys.difference(&keep).copied().collect();
                p.keys.retain(|k| keep.contains(k));
                return Ok(released.into_iter().map(|scancode| Message::Key { scancode, down: false }).collect());
            }
            Message::Gamepad { pad, seq, .. } => {
                need(Permission::Gamepad)?;
                if p.pad != Some(*pad) {
                    return Err(Denied::PadNotAssigned);
                }
                if !p.pad_enabled {
                    return Err(Denied::PadDisabled);
                }
                fresh(&mut p.pad_seq, *seq)?;
            }
            Message::Rumble { .. } | Message::Timing { .. } => return Err(Denied::WrongDirection),
            Message::Chat { .. } => need(Permission::TextChat)?,
            Message::Ping { .. } | Message::Pong { .. } | Message::Report { .. } => {}
        }
        Ok(vec![msg])
    }
}

/// Une donnée continue plus ancienne que la dernière reçue est ignorée (la plus récente gagne).
fn fresh(last: &mut Option<u32>, seq: u32) -> Result<(), Denied> {
    match *last {
        Some(prev) if !newer(seq, prev) => Err(Denied::Stale),
        _ => {
            *last = Some(seq);
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote_play::protocol::PadState;

    fn key(scancode: u16, down: bool) -> Message {
        Message::Key { scancode, down }
    }
    fn pad(n: u8, seq: u32) -> Message {
        Message::Gamepad { pad: n, seq, state: PadState { buttons: 1, ..Default::default() } }
    }

    #[test]
    fn everything_is_denied_by_default() {
        let mut s = Session::new(Mode::DesktopShare, []);
        s.join(1, "ami").unwrap();
        assert_eq!(s.effective(1), Grants::NONE);
        assert_eq!(s.authorize(1, key(0x1E, true)), Err(Denied::Missing(Permission::Keyboard)));
        assert_eq!(s.authorize(1, Message::MouseAbs { seq: 1, x: 0, y: 0 }), Err(Denied::Missing(Permission::Mouse)));
        assert_eq!(s.authorize(1, Message::Chat { text: "a".into() }), Err(Denied::Missing(Permission::TextChat)));
        assert_eq!(s.authorize(2, key(0x1E, true)), Err(Denied::UnknownParticipant));
    }

    /// Le Collaborateur joue aussi à la manette, écran entier ou fenêtre de jeu.
    #[test]
    fn collaborator_also_plays_with_a_pad() {
        for mode in [Mode::DesktopShare, Mode::GameShare] {
            let mut s = Session::new(mode, []);
            s.join(1, "ami").unwrap();
            s.set_profile(1, Profile::Collaborator, false).unwrap();
            assert!(s.effective(1).has(Permission::Gamepad));
            s.assign_pad(1, Some(0)).unwrap();
            assert!(s.authorize(1, pad(0, 1)).is_ok());
        }
    }

    #[test]
    fn full_control_needs_separate_confirmation() {
        let mut s = Session::new(Mode::DesktopShare, []);
        s.join(1, "ami").unwrap();
        assert_eq!(s.set_profile(1, Profile::FullControl, false), Err(Denied::NeedsConfirmation));
        assert_eq!(s.effective(1), Grants::NONE);
        s.set_profile(1, Profile::FullControl, true).unwrap();
        assert!(s.effective(1).has(Permission::Keyboard));
    }

    #[test]
    fn mode_ceiling_wins_over_grants() {
        let mut s = Session::new(Mode::LocalMultiplayer, []);
        s.join(1, "ami").unwrap();
        s.set_profile(1, Profile::FullControl, true).unwrap();
        assert!(!s.effective(1).has(Permission::Keyboard));
        assert_eq!(s.authorize(1, key(0x1E, true)), Err(Denied::Missing(Permission::Keyboard)));
        let mut w = Session::new(Mode::WatchParty, []);
        w.join(1, "ami").unwrap();
        w.set_profile(1, Profile::Player, false).unwrap();
        assert_eq!(w.effective(1).list(), vec![Permission::View, Permission::Audio]);
    }

    #[test]
    fn gamepads_must_be_assigned_enabled_and_unique() {
        let mut s = Session::new(Mode::LocalMultiplayer, []);
        s.join(1, "a").unwrap();
        s.join(2, "b").unwrap();
        s.set_profile(1, Profile::Player, false).unwrap();
        assert_eq!(s.authorize(1, pad(0, 1)), Err(Denied::PadNotAssigned));
        s.assign_pad(1, Some(0)).unwrap();
        assert_eq!(s.assign_pad(2, Some(0)), Err(Denied::PadTaken));
        assert!(s.authorize(1, pad(0, 1)).is_ok());
        assert_eq!(s.authorize(1, pad(1, 2)), Err(Denied::PadNotAssigned));
        assert_eq!(s.authorize(1, pad(0, 1)), Err(Denied::Stale));
        let released = s.enable_pad(1, false).unwrap();
        assert_eq!(released, vec![Message::Gamepad { pad: 0, seq: 0, state: PadState::default() }]);
        assert_eq!(s.authorize(1, pad(0, 3)), Err(Denied::PadDisabled));
        assert_eq!(s.authorize(1, Message::Rumble { pad: 0, large: 9, small: 9 }), Err(Denied::WrongDirection));
    }

    #[test]
    fn stale_continuous_input_is_dropped() {
        let mut s = Session::new(Mode::DesktopShare, []);
        s.join(1, "a").unwrap();
        s.set_profile(1, Profile::Collaborator, false).unwrap();
        assert!(s.authorize(1, Message::MouseAbs { seq: 10, x: 1, y: 1 }).is_ok());
        assert_eq!(s.authorize(1, Message::MouseRel { seq: 9, dx: 1, dy: 1 }), Err(Denied::Stale));
        assert!(s.authorize(1, Message::MouseRel { seq: 11, dx: 1, dy: 1 }).is_ok());
    }

    #[test]
    fn keys_are_released_on_every_exit_path() {
        let mut s = Session::new(Mode::DesktopShare, []);
        s.join(1, "a").unwrap();
        s.set_profile(1, Profile::Collaborator, false).unwrap();
        s.authorize(1, key(0x1E, true)).unwrap();
        s.authorize(1, key(0x2A, true)).unwrap();
        s.authorize(1, Message::MouseButton { button: MouseButton::Left, down: true }).unwrap();

        // resynchronisation : 0x2A n'est plus tenue
        let r = s.authorize(1, Message::KeyState { seq: 1, held: vec![0x1E] }).unwrap();
        assert_eq!(r, vec![key(0x2A, false)]);

        // retrait du clavier : 0x1E relâchée, la souris reste
        let r = s.set_profile(1, Profile::Spectator, false).unwrap();
        assert_eq!(r, vec![key(0x1E, false), Message::MouseButton { button: MouseButton::Left, down: false }]);

        s.set_profile(1, Profile::Collaborator, false).unwrap();
        s.authorize(1, key(0x10, true)).unwrap();
        assert_eq!(s.leave(1), vec![key(0x10, false)]);
    }

    #[test]
    fn emergency_stop_blocks_input_but_not_chat() {
        let mut s = Session::new(Mode::DesktopShare, []);
        s.join(1, "a").unwrap();
        s.set_grants(1, Grants::of(&[Permission::Keyboard, Permission::TextChat])).unwrap();
        s.authorize(1, key(0x1E, true)).unwrap();
        assert_eq!(s.suspend(), vec![key(0x1E, false)]);
        assert_eq!(s.authorize(1, key(0x1F, true)), Err(Denied::Suspended));
        assert!(s.authorize(1, Message::Chat { text: "pardon".into() }).is_ok());
        s.resume();
        assert!(s.authorize(1, key(0x1F, true)).is_ok());
    }

    #[test]
    fn held_keys_are_bounded() {
        let mut s = Session::new(Mode::DesktopShare, []);
        s.join(1, "a").unwrap();
        s.set_profile(1, Profile::Collaborator, false).unwrap();
        for code in 1..=MAX_HELD_KEYS as u16 {
            s.authorize(1, key(code, true)).unwrap();
        }
        assert_eq!(s.authorize(1, key(0x50, true)), Err(Denied::TooManyKeys));
        assert!(s.authorize(1, key(1, true)).is_ok(), "répétition d'une touche déjà tenue");
    }

    #[test]
    fn blocked_accounts_cannot_rejoin() {
        let mut s = Session::new(Mode::DesktopShare, ["ennemi".to_string()]);
        assert_eq!(s.join(1, "ennemi"), Err(Denied::Blocked));
        s.join(2, "ami").unwrap();
        s.block(2);
        assert_eq!(s.join(3, "ami"), Err(Denied::Blocked));
    }
    #[test]
    fn game_share_confines_keyboard_and_mouse() {
        let mut s = Session::new(Mode::GameShare, []);
        s.join(1, "ami").unwrap();
        s.set_profile(1, Profile::Collaborator, false).unwrap();
        // souris et clavier permis dans la fenêtre du jeu
        assert!(s.authorize(1, Message::MouseAbs { seq: 1, x: 10, y: 10 }).is_ok());
        assert!(s.authorize(1, key(0x1E, true)).is_ok());
        // touche Windows, Alt+Tab, Alt+F4 : refusés
        assert_eq!(s.authorize(1, key(0xE05B, true)), Err(Denied::SystemShortcut));
        assert!(s.authorize(1, key(0x38, true)).is_ok());
        assert_eq!(s.authorize(1, key(0x0F, true)), Err(Denied::SystemShortcut));
        assert_eq!(s.authorize(1, key(0x3E, true)), Err(Denied::SystemShortcut));
        // un relâchement passe toujours
        assert!(s.authorize(1, key(0xE05B, false)).is_ok());
        // écran entier (Collaborateur confirmé) : la touche Windows reste possible
        let mut d = Session::new(Mode::DesktopShare, []);
        d.join(1, "ami").unwrap();
        d.set_profile(1, Profile::Collaborator, false).unwrap();
        assert!(d.authorize(1, key(0xE05B, true)).is_ok());
    }

    fn game_share(ids: &[ParticipantId]) -> Session {
        let mut s = Session::new(Mode::GameShare, []);
        for &id in ids {
            s.join(id, &format!("ami{id}")).unwrap();
            s.set_profile(id, Profile::Collaborator, false).unwrap();
        }
        s
    }

    #[test]
    fn game_share_refuses_alt_space_and_other_alt_shortcuts() {
        let mut s = game_share(&[1]);
        assert!(s.authorize(1, key(0x39, true)).is_ok(), "Espace seul : saut dans le jeu");
        s.authorize(1, key(0x39, false)).unwrap();
        for alt in [0x38, 0xE038] {
            s.authorize(1, key(alt, true)).unwrap();
            for combo in [0x39, 0x0F, 0x3E, 0x01] {
                assert_eq!(s.authorize(1, key(combo, true)), Err(Denied::SystemShortcut), "Alt {alt:#x} + {combo:#x}");
            }
            assert!(s.authorize(1, key(0x1E, true)).is_ok(), "Alt+A reste permis");
            s.authorize(1, key(0x1E, false)).unwrap();
            s.authorize(1, key(alt, false)).unwrap();
        }
        // Ctrl+Échap, Ctrl+Alt+Suppr
        s.authorize(1, key(0x1D, true)).unwrap();
        assert_eq!(s.authorize(1, key(0x01, true)), Err(Denied::SystemShortcut));
        s.authorize(1, key(0x38, true)).unwrap();
        assert_eq!(s.authorize(1, key(0xE053, true)), Err(Denied::SystemShortcut));
        assert_eq!(s.authorize(1, key(0x53, true)), Err(Denied::SystemShortcut));
    }

    #[test]
    fn game_share_refuses_launch_media_and_power_keys() {
        let mut s = game_share(&[1]);
        for code in [0xE021, 0xE06C, 0xE032, 0xE065, 0xE06B, 0xE06D, 0xE066, 0xE06A, 0xE022, 0xE030, 0xE05F, 0xE05E, 0xE037, 0xE05D, 0xE05C] {
            assert_eq!(s.authorize(1, key(code, true)), Err(Denied::SystemShortcut), "{code:#x}");
            assert!(s.authorize(1, key(code, false)).is_ok(), "un relâchement passe toujours");
        }
        // touches étendues ordinaires : flèches, Entrée du pavé, Ctrl droit
        for code in [0xE048, 0xE01C, 0xE01D] {
            assert!(s.authorize(1, key(code, true)).is_ok(), "{code:#x}");
        }
        // écran entier : rien de tout cela n'est filtré
        let mut d = Session::new(Mode::DesktopShare, []);
        d.join(1, "ami").unwrap();
        d.set_profile(1, Profile::Collaborator, false).unwrap();
        assert!(d.authorize(1, key(0xE021, true)).is_ok());
        d.authorize(1, key(0x38, true)).unwrap();
        assert!(d.authorize(1, key(0x39, true)).is_ok());
    }

    /// A tient Alt (ou Ctrl), B appuie sur Tab (ou Échap) : Windows reçoit le raccourci complet.
    #[test]
    fn game_share_combines_keys_held_by_all_participants() {
        let mut s = game_share(&[1, 2]);
        s.authorize(1, key(0x38, true)).unwrap();
        assert_eq!(s.authorize(2, key(0x0F, true)), Err(Denied::SystemShortcut), "Alt de A + Tab de B");
        assert_eq!(s.authorize(2, key(0x3E, true)), Err(Denied::SystemShortcut), "Alt de A + F4 de B");
        assert_eq!(s.authorize(2, key(0x39, true)), Err(Denied::SystemShortcut), "Alt de A + Espace de B");
        assert!(s.authorize(2, key(0x1E, true)).is_ok());
        // A relâche Alt : Tab de B redevient une touche de jeu
        s.authorize(1, key(0x38, false)).unwrap();
        assert!(s.authorize(2, key(0x0F, true)).is_ok());
        // Ctrl de B + Échap de A
        s.authorize(2, key(0xE01D, true)).unwrap();
        assert_eq!(s.authorize(1, key(0x01, true)), Err(Denied::SystemShortcut));
        // le départ de B relâche son Ctrl : Échap de A passe
        s.leave(2);
        assert!(s.authorize(1, key(0x01, true)).is_ok());
    }

    /// Les touches tenues sur le clavier de l'hôte comptent aussi.
    #[test]
    fn game_share_combines_keys_held_by_the_host() {
        fn host_alt() -> BTreeSet<u16> {
            BTreeSet::from([0x38])
        }
        fn host_win() -> BTreeSet<u16> {
            BTreeSet::from([0xE05B])
        }
        fn host_ctrl() -> BTreeSet<u16> {
            BTreeSet::from([0x1D])
        }
        let mut s = Session::new(Mode::GameShare, []).with_host_keys(host_alt);
        s.join(1, "ami").unwrap();
        s.set_profile(1, Profile::Collaborator, false).unwrap();
        assert_eq!(s.authorize(1, key(0x0F, true)), Err(Denied::SystemShortcut), "Alt de l'hôte + Tab de l'invité");
        assert_eq!(s.authorize(1, key(0x39, true)), Err(Denied::SystemShortcut));
        assert!(s.authorize(1, key(0x1E, true)).is_ok());

        // Windows tenu chez l'hôte : toute touche ferait un raccourci (Windows+R…)
        let mut w = Session::new(Mode::GameShare, []).with_host_keys(host_win);
        w.join(1, "ami").unwrap();
        w.set_profile(1, Profile::Collaborator, false).unwrap();
        assert_eq!(w.authorize(1, key(0x13, true)), Err(Denied::SystemShortcut));
        assert!(w.authorize(1, key(0x13, false)).is_ok());

        let mut c = Session::new(Mode::GameShare, []).with_host_keys(host_ctrl);
        c.join(1, "ami").unwrap();
        c.set_profile(1, Profile::Collaborator, false).unwrap();
        assert_eq!(c.authorize(1, key(0x01, true)), Err(Denied::SystemShortcut));

        // écran entier : l'état de l'hôte n'est pas consulté
        let mut d = Session::new(Mode::DesktopShare, []).with_host_keys(host_alt);
        d.join(1, "ami").unwrap();
        d.set_profile(1, Profile::Collaborator, false).unwrap();
        assert!(d.authorize(1, key(0x0F, true)).is_ok());
    }
}
