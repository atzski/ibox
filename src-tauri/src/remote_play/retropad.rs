//! Network RetroPad : la manette d'un invité Remote Play arrive directement dans RetroArch, sans
//! le pilote ViGEmBus (docs/REMOTE-PLAY.md §17).
//!
//! RetroArch écoute, pour chaque joueur N activé par `network_remote_enable_user_pN`, le port UDP
//! `network_remote_base_port + N - 1` (55400 par défaut). Seuls les joueurs 2 à 6 sont ouverts :
//! le joueur 1 reste la manette de l'hôte, et une session compte au plus 5 invités.
//!
//! Ici : la préparation du lancement (fichier `--appendconfig`, clés de `retroarch.cfg` remises
//! après la partie) et le registre des joueurs attribués aux invités. Les paquets eux-mêmes sont
//! dans `input::retropad`.

use std::path::Path;
use std::sync::Mutex;

use crate::launcher::retroarch_cfg::{self, Settings};

/// Port du joueur 1 (`network_remote_base_port`, valeur par défaut de RetroArch, posée par iBox).
pub const BASE_PORT: u16 = 55400;
/// Premier joueur donné à un invité : le joueur 1 est l'hôte.
pub const FIRST_PLAYER: u8 = 2;
/// Dernier joueur ouvert (5 invités au plus).
pub const LAST_PLAYER: u8 = 6;

/// Port UDP où RetroArch écoute le joueur `player` (numéroté à partir de 1).
pub fn port(player: u8) -> u16 {
    BASE_PORT + u16::from(player.saturating_sub(1))
}

/// Réglages posés pour la partie. RetroArch réécrit à la fermeture les réglages d'un
/// `--appendconfig` dans `retroarch.cfg` : iBox remet ensuite ces clés comme avant
/// (`launcher::retroarch_cfg`, commun avec Online Multiplayer).
fn settings() -> Settings {
    let mut s = vec![("network_remote_enable".to_string(), "true".to_string()), ("network_remote_base_port".to_string(), BASE_PORT.to_string())];
    s.extend((FIRST_PLAYER..=LAST_PLAYER).map(|p| (format!("network_remote_enable_user_p{p}"), "true".to_string())));
    s
}

fn keys() -> Vec<String> {
    settings().into_iter().map(|(k, _)| k).collect()
}

/// Contenu du fichier passé par `--appendconfig`.
pub fn append_config() -> String {
    retroarch_cfg::render("manettes des invites Remote Play (Network RetroPad)", &settings())
}

pub use retroarch_cfg::Snapshot;

pub fn snapshot(cfg: &str) -> Snapshot {
    retroarch_cfg::snapshot(cfg, &keys())
}

/// Remet les clés de `snap` dans `cfg` ; None si le fichier est déjà comme avant.
pub fn restore(cfg: &str, snap: &Snapshot) -> Option<String> {
    retroarch_cfg::restore(cfg, snap)
}

/// Lancement de RetroArch préparé pour le Network RetroPad.
#[derive(Debug)]
pub struct Prepared(retroarch_cfg::Prepared);

/// Ajoute `--appendconfig` aux arguments de RetroArch (cumulé avec celui d'Online Multiplayer).
/// None : configuration réglée par l'utilisateur (`-c`, appendconfig à lui) ou fichier impossible
/// à écrire ; la manette de l'invité passera alors par ViGEmBus.
pub fn prepare(exe: &Path, args: &mut Vec<String>, scratch: &Path) -> Option<Prepared> {
    if retroarch_cfg::custom_config(args) {
        return None;
    }
    retroarch_cfg::prepare(exe, args, scratch, "ibox-network-retropad.cfg", "manettes des invites Remote Play (Network RetroPad)", &settings()).map(Prepared)
}

/// Fin de partie : clés remises dans `retroarch.cfg`, manettes des invités rendues à ViGEmBus.
pub fn finish(prepared: Prepared, pid: u32) {
    let mut running = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
    if *running == Some(pid) {
        *running = None;
    }
    drop(running);
    retroarch_cfg::finish(prepared.0);
}

/// Processus RetroArch lancé par iBox avec le Network RetroPad ouvert.
static RUNNING: Mutex<Option<u32>> = Mutex::new(None);
/// Joueurs donnés aux invités (bit `p - FIRST_PLAYER`).
static SEATS: Mutex<u8> = Mutex::new(0);

pub fn started(pid: u32) {
    *RUNNING.lock().unwrap_or_else(|e| e.into_inner()) = Some(pid);
}

/// Un jeu lancé par iBox dans RetroArch écoute le Network RetroPad.
pub fn running() -> bool {
    RUNNING.lock().map(|r| r.is_some()).unwrap_or(false)
}

/// Joueur de RetroArch tenu par un invité ; rendu à la destruction.
#[derive(Debug)]
pub struct Seat(u8);

impl Seat {
    pub fn player(&self) -> u8 {
        self.0
    }
}

impl Drop for Seat {
    fn drop(&mut self) {
        *SEATS.lock().unwrap_or_else(|e| e.into_inner()) &= !(1 << (self.0 - FIRST_PLAYER));
    }
}

/// Premier joueur libre (2, 3…) si RetroArch écoute ; None sinon ou si tous sont pris.
pub fn take_seat() -> Option<Seat> {
    if !running() {
        return None;
    }
    let mut seats = SEATS.lock().unwrap_or_else(|e| e.into_inner());
    let player = (FIRST_PLAYER..=LAST_PLAYER).find(|p| *seats & (1 << (p - FIRST_PLAYER)) == 0)?;
    *seats |= 1 << (player - FIRST_PLAYER);
    Some(Seat(player))
}

/// Joueurs actuellement tenus par des invités (rapport d'essai, bandeau de l'hôte).
pub fn players() -> Vec<u8> {
    let seats = *SEATS.lock().unwrap_or_else(|e| e.into_inner());
    (FIRST_PLAYER..=LAST_PLAYER).filter(|p| seats & (1 << (p - FIRST_PLAYER)) != 0).collect()
}

/// Essais qui touchent au registre (processus RetroArch, joueurs) : un à la fois.
#[cfg(test)]
pub(crate) static TEST_LOCK: Mutex<()> = Mutex::new(());

#[cfg(test)]
pub(crate) fn finish_for_tests() {
    *RUNNING.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ports_follow_the_player_number() {
        assert_eq!(port(1), 55400);
        assert_eq!(port(2), 55401);
        assert_eq!(port(6), 55405);
    }

    #[test]
    fn append_config_opens_players_two_to_six_only() {
        let c = append_config();
        assert!(c.contains("network_remote_enable = \"true\""));
        assert!(c.contains("network_remote_base_port = \"55400\""));
        assert!(!c.contains("user_p1 "));
        for p in 2..=6 {
            assert!(c.contains(&format!("network_remote_enable_user_p{p} = \"true\"")));
        }
        assert!(!c.contains("user_p7"));
    }

    #[test]
    fn restore_puts_the_keys_back_as_they_were() {
        let before = "video_fullscreen = \"true\"\nnetwork_remote_enable = \"false\"\ninput_max_users = \"8\"\n";
        let snap = snapshot(before);
        // RetroArch a réécrit le fichier à la fermeture, avec les clés de l'appendconfig
        let after = "video_fullscreen = \"false\"\nnetwork_remote_base_port = \"55400\"\nnetwork_remote_enable = \"true\"\n\
                     input_max_users = \"8\"\nnetwork_remote_enable_user_p2 = \"true\"\nnetwork_remote_enable_user_p6 = \"true\"\n";
        let fixed = restore(after, &snap).unwrap();
        // ses autres réglages sont gardés tels que RetroArch les a écrits
        assert_eq!(fixed, "video_fullscreen = \"false\"\nnetwork_remote_enable = \"false\"\ninput_max_users = \"8\"\n");
        assert_eq!(restore(&fixed, &snap), None);
    }

    #[test]
    fn restore_keeps_a_users_own_network_retropad_settings() {
        let before = "network_remote_enable = \"true\"\nnetwork_remote_base_port = \"55500\"\nnetwork_remote_enable_user_p2 = \"false\"\n";
        let snap = snapshot(before);
        let after = "network_remote_enable = \"true\"\nnetwork_remote_base_port = \"55400\"\nnetwork_remote_enable_user_p2 = \"true\"\nnetwork_remote_enable_user_p3 = \"true\"\n";
        assert_eq!(restore(after, &snap).unwrap(), before);
        // fichier inchangé (config_save_on_exit désactivé par l'utilisateur) : rien à écrire
        assert_eq!(restore(before, &snap), None);
    }

    #[test]
    fn prepare_adds_appendconfig_unless_the_config_is_custom() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("retroarch.exe");
        std::fs::write(dir.path().join("retroarch.cfg"), "network_remote_enable = \"false\"\n").unwrap();
        let mut args = vec!["-f".to_string(), "-L".into(), "core.dll".into(), "rom.sfc".into()];
        let p = prepare(&exe, &mut args, &dir.path().join("tmp")).unwrap();
        assert!(args[0].starts_with("--appendconfig=") && args[0].ends_with("ibox-network-retropad.cfg"));
        assert_eq!(&args[1..], ["-f", "-L", "core.dll", "rom.sfc"]);
        let appended = std::fs::read_to_string(dir.path().join("tmp/ibox-network-retropad.cfg")).unwrap();
        assert_eq!(appended, append_config());

        let _g = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        started(4242);
        assert!(running());
        std::fs::write(dir.path().join("retroarch.cfg"), "network_remote_enable = \"true\"\nnetwork_remote_enable_user_p2 = \"true\"\n").unwrap();
        finish(p, 4242);
        assert!(!running());
        assert_eq!(std::fs::read_to_string(dir.path().join("retroarch.cfg")).unwrap(), "network_remote_enable = \"false\"\n");

        let mut custom = vec!["-c".to_string(), "mine.cfg".into(), "rom.sfc".into()];
        assert!(prepare(&exe, &mut custom, &dir.path().join("tmp")).is_none());
        assert_eq!(custom.len(), 3);
    }

    #[test]
    fn seats_go_to_players_two_and_up_and_come_back() {
        let _g = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        assert!(take_seat().is_none(), "RetroArch ne tourne pas : ViGEmBus");
        started(7);
        let a = take_seat().unwrap();
        let b = take_seat().unwrap();
        assert_eq!((a.player(), b.player()), (2, 3));
        assert_eq!(players(), vec![2, 3]);
        drop(a);
        let c = take_seat().unwrap();
        assert_eq!(c.player(), 2);
        let rest: Vec<Seat> = std::iter::from_fn(take_seat).collect();
        assert_eq!(rest.iter().map(Seat::player).collect::<Vec<_>>(), vec![4, 5, 6]);
        drop((b, c, rest));
        assert!(players().is_empty());
        *RUNNING.lock().unwrap() = None;
    }
}
