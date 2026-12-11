//! Profils de jeu déclaratifs (`docs/ONLINE-MULTIPLAYER.md` §7.4) : données seulement.
//!
//! Fichier `src-tauri/resources/netplay-profiles.json`, inclus au binaire : réglage par console
//! (`netplay`, `maxPlayers`, cœurs conseillés, note) et par jeu, désigné par le CRC que RetroArch
//! calcule (champs présents seulement ; le reste vient de la console).
//!
//! Une version plus récente peut venir d'iNetbox, signée (`signed_profiles`, §7.5) : elle remplace
//! alors celle-ci pour toute la session ; sinon ce fichier embarqué sert.

use std::collections::HashMap;
use std::sync::{Arc, OnceLock, RwLock};

use serde::{Deserialize, Serialize};

use super::types::MAX_PLAYERS_LIMIT;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Support {
    Ok,
    Discouraged,
    Unsupported,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameProfile {
    pub netplay: Support,
    /// Joueurs au plus (2 à 16).
    pub max_players: u8,
    /// Cœurs conseillés (noms de fichier sans extension), du meilleur au moins bon.
    pub cores: Vec<String>,
    pub note: Option<String>,
}

/// Réglage d'un jeu : seuls les champs présents remplacent ceux de la console.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GameOverride {
    netplay: Option<Support>,
    max_players: Option<u8>,
    cores: Option<Vec<String>>,
    note: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct Profiles {
    /// Format des données ; seul `FORMAT` est compris.
    v: u32,
    /// Numéro de publication, croissant : un fichier servi n'est pris que s'il dépasse celui en place.
    #[serde(default)]
    pub(super) version: u64,
    default: GameProfile,
    pub(super) platforms: HashMap<String, GameProfile>,
    /// Clé : CRC en hexadécimal majuscule.
    games: HashMap<String, GameOverride>,
    /// Consoles jouées en ligne par Dolphin (son propre netplay, hors RetroArch).
    #[serde(default)]
    dolphin: HashMap<String, GameProfile>,
    /// Consoles jouées en ligne par PPSSPP (mode ad hoc de la PSP, hors RetroArch).
    #[serde(default)]
    ppsspp: HashMap<String, GameProfile>,
    /// Jeux GameCube à mode réseau local (adaptateur haut débit), par les 3 premiers caractères de
    /// l'identifiant du disque (toutes régions) : consoles reliées au plus.
    #[serde(default, rename = "dolphinLan")]
    dolphin_lan: HashMap<String, LanGame>,
    /// Autres moteurs (`docs/online-multiplayer/EMULATEURS.md`) : moteur (`flycast`, `xemu`,
    /// `azahar`, `eden`, `melonds`), puis console. Ignoré par un iBox d'avant.
    #[serde(default)]
    engines: HashMap<String, HashMap<String, GameProfile>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LanGame {
    max_players: u8,
}

/// Format des profils compris par cet iBox.
pub(super) const FORMAT: u32 = 1;
/// Texte d'une note : au plus, en caractères.
const NOTE_MAX: usize = 300;

const PROFILES_JSON: &str = include_str!("../../resources/netplay-profiles.json");

fn embedded() -> &'static Arc<Profiles> {
    static CELL: OnceLock<Arc<Profiles>> = OnceLock::new();
    CELL.get_or_init(|| Arc::new(serde_json::from_str(PROFILES_JSON).expect("netplay-profiles.json invalide")))
}

/// Numéro de publication du fichier livré avec cet iBox.
pub(super) fn embedded_version() -> u64 {
    embedded().version
}

/// Profils en place : ceux reçus d'iNetbox (signés) s'il y en a, sinon ceux de l'application.
pub struct Store {
    remote: RwLock<Option<Arc<Profiles>>>,
}

impl Store {
    pub(super) const fn new() -> Store {
        Store { remote: RwLock::new(None) }
    }

    pub(super) fn current(&self) -> Arc<Profiles> {
        self.remote.read().ok().and_then(|g| g.clone()).unwrap_or_else(|| embedded().clone())
    }

    /// Numéro en place ; un fichier servi doit le dépasser.
    pub(super) fn version(&self) -> u64 {
        self.current().version
    }

    pub(super) fn install(&self, profiles: Profiles) {
        if let Ok(mut g) = self.remote.write() {
            *g = Some(Arc::new(profiles));
        }
    }
}

pub(super) static STORE: Store = Store::new();

fn profiles() -> Arc<Profiles> {
    STORE.current()
}

/// Défaut d'un fichier de profils (codes internes, jamais affichés).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Flaw {
    Format,
    MaxPlayers,
    Cores,
    Crc,
    Note,
    Empty,
}

fn check_profile(p: &GameProfile) -> Result<(), Flaw> {
    if !(2..=MAX_PLAYERS_LIMIT).contains(&p.max_players) {
        return Err(Flaw::MaxPlayers);
    }
    check_cores(&p.cores)?;
    check_note(p.note.as_deref())
}

fn check_cores(cores: &[String]) -> Result<(), Flaw> {
    let ok = cores.len() <= 8 && cores.iter().all(|c| !c.is_empty() && c.len() <= 64 && c.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '_'));
    if ok { Ok(()) } else { Err(Flaw::Cores) }
}

fn check_note(note: Option<&str>) -> Result<(), Flaw> {
    if note.is_some_and(|n| n.chars().count() > NOTE_MAX) { Err(Flaw::Note) } else { Ok(()) }
}

/// Règles qu'un fichier de profils doit suivre, embarqué ou servi (le servi est refusé en entier).
pub(super) fn validate(all: &Profiles) -> Result<(), Flaw> {
    if all.v != FORMAT {
        return Err(Flaw::Format);
    }
    if all.platforms.is_empty() {
        return Err(Flaw::Empty);
    }
    check_profile(&all.default)?;
    for p in all.platforms.values().chain(all.dolphin.values()).chain(all.ppsspp.values()).chain(all.engines.values().flat_map(|m| m.values())) {
        check_profile(p)?;
    }
    for (crc, o) in &all.games {
        if !(crc.len() == 8 && crc.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_lowercase())) {
            return Err(Flaw::Crc);
        }
        if o.max_players.is_some_and(|m| !(2..=MAX_PLAYERS_LIMIT).contains(&m)) {
            return Err(Flaw::MaxPlayers);
        }
        if let Some(c) = &o.cores {
            check_cores(c)?;
        }
        check_note(o.note.as_deref())?;
    }
    Ok(())
}

/// Profil d'un jeu : réglage propre au jeu (désigné par son CRC) sinon celui de la console.
pub fn for_game(platform_id: &str, crc: Option<&str>) -> GameProfile {
    let all = profiles();
    let mut p = all.platforms.get(platform_id).cloned().unwrap_or_else(|| all.default.clone());
    if let Some(o) = crc.and_then(|c| all.games.get(&c.to_ascii_uppercase())) {
        if let Some(n) = o.netplay {
            p.netplay = n;
        }
        if let Some(m) = o.max_players {
            p.max_players = m;
        }
        if let Some(c) = &o.cores {
            p.cores = c.clone();
        }
        if o.note.is_some() {
            p.note = o.note.clone();
        }
    }
    p.max_players = p.max_players.clamp(2, MAX_PLAYERS_LIMIT);
    p
}

/// Profil d'une console jouée en ligne par Dolphin ; `Unsupported` pour une console qu'il ne fait pas.
pub fn for_dolphin(platform_id: &str) -> GameProfile {
    let mut p = profiles().dolphin.get(platform_id).cloned().unwrap_or(GameProfile { netplay: Support::Unsupported, max_players: 2, cores: Vec::new(), note: None });
    p.max_players = p.max_players.clamp(2, MAX_PLAYERS_LIMIT);
    p
}

/// Profil d'une console jouée en ligne par PPSSPP ; `Unsupported` pour une autre console que la PSP.
pub fn for_ppsspp(platform_id: &str) -> GameProfile {
    let mut p = profiles().ppsspp.get(platform_id).cloned().unwrap_or(GameProfile { netplay: Support::Unsupported, max_players: 2, cores: Vec::new(), note: None });
    p.max_players = p.max_players.clamp(2, MAX_PLAYERS_LIMIT);
    p
}

/// Profil d'une console jouée en ligne par un autre moteur (`engine` : `flycast`, `xemu`…) ;
/// `Unsupported` pour une console que ce moteur ne fait pas en ligne.
pub fn for_engine(engine: &str, platform_id: &str) -> GameProfile {
    let mut p = profiles()
        .engines
        .get(engine)
        .and_then(|m| m.get(platform_id))
        .cloned()
        .unwrap_or(GameProfile { netplay: Support::Unsupported, max_players: 2, cores: Vec::new(), note: None });
    p.max_players = p.max_players.clamp(2, MAX_PLAYERS_LIMIT);
    p
}

/// Consoles reliées au plus en réseau local pour ce disque GameCube (`data` de son empreinte,
/// « ID.disque.révision ») ; `None` : pas de mode LAN connu.
pub fn lan_players(disc: &str) -> Option<u8> {
    let id = disc.get(..3)?;
    profiles().dolphin_lan.get(id).map(|g| g.max_players.clamp(2, MAX_PLAYERS_LIMIT))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fichier_valide_et_bornes() {
        let all = embedded();
        assert_eq!(validate(all), Ok(()));
        assert!(all.version >= 1);
        assert!(all.platforms.len() > 10);
        for (id, p) in &all.platforms {
            assert!((2..=MAX_PLAYERS_LIMIT).contains(&p.max_players), "{id}");
            assert!(p.cores.iter().all(|c| !c.contains('.')), "{id} : cœurs sans extension");
        }
        for crc in all.games.keys() {
            assert!(crc.len() == 8 && crc.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_lowercase()), "{crc}");
        }
    }

    #[test]
    fn console_jeu_et_defaut() {
        let snes = for_game("snes", None);
        assert_eq!((snes.netplay, snes.max_players), (Support::Ok, 4));
        assert_eq!(snes.cores.first().map(String::as_str), Some("snes9x_libretro"));
        assert_eq!(for_game("gba", None).netplay, Support::Unsupported);
        assert_eq!(for_game("n64", None).netplay, Support::Discouraged);
        assert_eq!(for_game("ps1", None).netplay, Support::Discouraged);
        // jeu de référence : Mario Kart 64 garde l'avis de la console, nombre de joueurs du jeu
        let mk = for_game("n64", Some("3e5055b6"));
        assert_eq!((mk.netplay, mk.max_players), (Support::Discouraged, 4));
        assert!(mk.note.is_some());
        // console inconnue : défaut
        let other = for_game("inconnue", Some("00000000"));
        assert_eq!((other.netplay, other.max_players, other.cores.len()), (Support::Ok, 2, 0));
    }

    #[test]
    fn consoles_de_dolphin() {
        assert_eq!((for_dolphin("gamecube").netplay, for_dolphin("gamecube").max_players), (Support::Ok, 4));
        let wii = for_dolphin("wii");
        assert_eq!(wii.netplay, Support::Discouraged);
        assert!(wii.note.is_some());
        assert_eq!(for_dolphin("snes").netplay, Support::Unsupported);
    }

    #[test]
    fn psp_par_ppsspp() {
        let psp = for_ppsspp("psp");
        assert_eq!((psp.netplay, psp.max_players), (Support::Ok, 4));
        assert_eq!(for_ppsspp("gamecube").netplay, Support::Unsupported);
    }

    #[test]
    fn portables_et_autres_moteurs() {
        // câble link de TGB Dual et SameBoy (FAQ netplay de libretro)
        let gb = for_game("gb", None);
        assert_eq!((gb.netplay, gb.max_players), (Support::Ok, 2));
        assert_eq!(gb.cores.first().map(String::as_str), Some("tgbdual_libretro"));
        assert_eq!(for_game("gbc", None).netplay, Support::Ok);
        assert_eq!(for_game("3ds", None).netplay, Support::Unsupported, "3DS : par Azahar, pas RetroArch");
        assert_eq!((for_engine("flycast", "dreamcast").netplay, for_engine("flycast", "dreamcast").max_players), (Support::Ok, 2));
        assert_eq!(for_engine("xemu", "xbox").max_players, 16);
        assert_eq!(for_engine("azahar", "3ds").netplay, Support::Ok);
        assert_eq!(for_engine("eden", "switch").netplay, Support::Discouraged);
        assert_eq!(for_engine("melonds", "ds").netplay, Support::Discouraged);
        assert_eq!(for_engine("flycast", "snes").netplay, Support::Unsupported);
        assert_eq!(for_engine("inconnu", "xbox").netplay, Support::Unsupported);
    }

    #[test]
    fn jeux_gamecube_en_reseau_local() {
        assert_eq!(lan_players("GM4E01.0.0"), Some(8));
        assert_eq!(lan_players("GM4P01.0.0"), Some(8), "toutes régions");
        assert_eq!(lan_players("GKYJ01.0.0"), Some(4));
        assert_eq!(lan_players("GMPE01.0.0"), None, "Mario Party 4 : pas de LAN");
        assert_eq!(lan_players("G"), None);
    }
}
