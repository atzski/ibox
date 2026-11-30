//! Choix des sources du sélecteur d'images selon le **format** demandé : la console
//! dont on veut la jaquette (celle du jeu par défaut, ou une autre : un portage PC
//! habillé d'une jaquette DS, un jeu Switch d'une jaquette 3DS…). Fonctions pures, testées.
//!
//! - iiDB : galerie du jeu reconnu, toutes consoles ; celles du format demandé en tête.
//! - libretro, LaunchBox : vraies boîtes de la console demandée.
//! - GameTDB (scans complets, galettes) : seulement la console du jeu (recherche par identifiant).
//! - Steam, SteamGridDB : grilles au format d'un boîtier PC (600×900). Proposées pour le
//!   format PC, et pour la console du jeu quand aucun autre format n'est demandé.

use super::{libretro_system, Candidate, MediaKind};

/// Consoles dont le boîtier est un boîtier DVD PC (`SPECS.android = SPECS.pc`).
pub fn pc_like(platform: &str) -> bool {
    matches!(platform, "pc" | "android")
}

/// Sources à interroger pour un type d'image et un format.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Plan {
    pub iidb: bool,
    pub libretro: bool,
    pub launchbox: bool,
    pub gametdb: bool,
    pub steam: bool,
    pub steamgriddb: bool,
}

pub fn plan(game_platform: &str, format: &str, kind: MediaKind) -> Plan {
    use MediaKind as K;
    let own = format == game_platform;
    let pc = pc_like(format);
    Plan {
        iidb: matches!(kind, K::Front | K::Logo | K::Hero),
        libretro: libretro_system(format).is_some() && super::libretro_thumbs::KINDS.contains(&kind),
        launchbox: super::launchbox::supports(format) && matches!(kind, K::Front | K::Back | K::Spine | K::Full | K::Disc),
        gametdb: own && (kind == K::Full || (kind == K::Disc && super::gametdb::has_discs(format))),
        steam: pc && super::steam_art::KINDS.contains(&kind),
        // un dos peut venir d'une jaquette SteamGridDB (en attendant le vrai)
        steamgriddb: (own || pc) && matches!(kind, K::Front | K::Logo | K::Hero | K::Back),
    }
}

/// Titre sans la mention de la version du jeu (« Super Mario 64 PC » → « Super Mario 64 »),
/// qui écarterait la vraie boîte. Inchangé s'il ne resterait presque rien.
pub fn strip_version(title: &str) -> String {
    const TAILS: [&str; 10] = ["pc port", "pc edition", "pc version", "port", "pc", "windows", "steam edition", "recomp", "recompiled", "remastered"];
    let mut t = title.trim().trim_end_matches(|c: char| c == ')' || c == ']').to_string();
    let sep = |c: char| c == ' ' || c == '(' || c == '[' || c == '-' || c == ':';
    loop {
        let Some(cut) = TAILS.iter().find_map(|tail| {
            let cut = t.len().checked_sub(tail.len())?;
            (t.is_char_boundary(cut) && t[cut..].eq_ignore_ascii_case(tail) && t[..cut].ends_with(sep)).then_some(cut)
        }) else {
            break;
        };
        t.truncate(cut);
        t = t.trim_end_matches(sep).to_string();
    }
    if t.chars().filter(|c| c.is_alphanumeric()).count() < 2 { title.to_string() } else { t }
}

/// Titre à chercher chez une autre console : sans la mention de la version du jeu.
pub fn title_for_format(title: &str, game_platform: &str, format: &str) -> String {
    if format == game_platform { title.to_string() } else { strip_version(title) }
}

/// Titres essayés, dans l'ordre, pour trouver la vraie boîte (fenêtre « Images du jeu » et
/// recherche automatique) : pour la console du jeu, le titre exact puis sans mention de
/// version ; pour une autre console, sans mention de version seulement.
pub fn title_variants(title: &str, game_platform: &str, format: &str) -> Vec<String> {
    let mut out = vec![title_for_format(title, game_platform, format)];
    let bare = strip_version(title);
    if !out.contains(&bare) {
        out.push(bare);
    }
    out
}

/// Ordre final des propositions : celle trouvée par iBox au départ, les images iiDB
/// du format demandé, les vraies boîtes (libretro, LaunchBox, GameTDB), Steam,
/// SteamGridDB, puis les images iiDB des autres consoles. Une adresse n'apparaît qu'une fois.
pub fn arrange(format: &str, auto: Option<Candidate>, iidb: Vec<Candidate>, boxes: Vec<Candidate>, grids: Vec<Candidate>) -> Vec<Candidate> {
    let (mine, others): (Vec<_>, Vec<_>) = iidb.into_iter().partition(|c| c.console.as_deref() == Some(format));
    let mut out: Vec<Candidate> = Vec::new();
    for c in auto.into_iter().chain(mine).chain(boxes).chain(grids).chain(others) {
        if !out.iter().any(|o| o.url == c.url) {
            out.push(c);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cand(provider: &'static str, url: &str, console: Option<&str>) -> Candidate {
        Candidate {
            provider,
            kind: MediaKind::Front,
            url: url.into(),
            thumb: url.into(),
            label: url.into(),
            width: None,
            height: None,
            score: 1.0,
            source_game: None,
            console: console.map(Into::into),
        }
    }

    #[test]
    fn jeu_pc_au_format_pc_grilles_steamgriddb() {
        let p = plan("pc", "pc", MediaKind::Front);
        assert!(p.iidb && p.steam && p.steamgriddb);
        assert!(!p.libretro && !p.launchbox && !p.gametdb);
    }

    #[test]
    fn jeu_pc_au_format_ds_vraies_boites_ds_sans_grilles_pc() {
        let p = plan("pc", "ds", MediaKind::Front);
        assert!(p.iidb && p.libretro && p.launchbox);
        assert!(!p.steam && !p.steamgriddb, "les grilles PC (600×900) ne vont pas sur un boîtier DS");
        let p = plan("pc", "3ds", MediaKind::Front);
        assert!(p.libretro && p.launchbox && !p.steamgriddb);
        let p = plan("pc", "switch", MediaKind::Front);
        assert!(p.launchbox && !p.libretro && !p.steamgriddb, "pas de jaquettes Switch chez libretro");
    }

    #[test]
    fn jeu_de_console_garde_ses_sources_et_steamgriddb_en_secours() {
        let p = plan("ds", "ds", MediaKind::Front);
        assert!(p.iidb && p.libretro && p.launchbox && p.steamgriddb && !p.steam);
        // un jeu DS habillé au format PC : les grilles reviennent, pas les boîtes DS
        let p = plan("ds", "pc", MediaKind::Front);
        assert!(p.steamgriddb && p.steam && !p.libretro && !p.launchbox);
        assert!(plan("android", "android", MediaKind::Front).steamgriddb);
    }

    #[test]
    fn scans_complets_seulement_pour_la_console_du_jeu() {
        assert!(plan("wii", "wii", MediaKind::Full).gametdb);
        // galettes : GameTDB pour GameCube et Wii seulement, LaunchBox partout où il a la console
        assert!(plan("wii", "wii", MediaKind::Disc).gametdb && plan("wii", "wii", MediaKind::Disc).launchbox);
        assert!(!plan("ps2", "ps2", MediaKind::Disc).gametdb && plan("ps2", "ps2", MediaKind::Disc).launchbox);
        assert!(!plan("pc", "pc", MediaKind::Disc).steamgriddb && !plan("pc", "pc", MediaKind::Disc).iidb);
        assert!(!plan("wii", "gamecube", MediaKind::Full).gametdb);
        assert!(!plan("wii", "wii", MediaKind::Front).gametdb);
        assert!(!plan("pc", "pc", MediaKind::Spine).steamgriddb);
        assert!(plan("pc", "pc", MediaKind::Back).steamgriddb);
        assert!(!plan("pc", "pc", MediaKind::Back).iidb);
    }

    #[test]
    fn titre_sans_mention_de_version_pour_une_autre_console() {
        assert_eq!(title_for_format("Super Mario 64 PC", "pc", "ds"), "Super Mario 64");
        assert_eq!(title_for_format("Super Mario 64 (PC Port)", "pc", "n64"), "Super Mario 64");
        assert_eq!(title_for_format("Zelda: Majora's Mask - Recompiled", "pc", "n64"), "Zelda: Majora's Mask");
        assert_eq!(title_for_format("Super Mario 64 PC", "pc", "pc"), "Super Mario 64 PC", "format du jeu : titre intact");
        assert_eq!(title_for_format("Tetris Deport", "pc", "gb"), "Tetris Deport", "fin de mot seulement");
        assert_eq!(title_for_format("PC", "pc", "ds"), "PC");
    }

    #[test]
    fn titres_essayes_pour_la_vraie_boite() {
        // jeu rangé sous DS mais nommé « … PC » : la boîte DS se trouve sans la mention
        assert_eq!(title_variants("Super Mario 64 PC", "ds", "ds"), ["Super Mario 64 PC", "Super Mario 64"]);
        assert_eq!(title_variants("Super Mario 64 PC", "pc", "ds"), ["Super Mario 64"]);
        assert_eq!(title_variants("Pikmin", "gamecube", "gamecube"), ["Pikmin"]);
    }

    #[test]
    fn ordre_des_propositions() {
        let auto = cand("iidb", "a", Some("ds"));
        let iidb = vec![cand("iidb", "n64", Some("n64")), cand("iidb", "ds1", Some("ds")), cand("iidb", "a", Some("ds")), cand("iidb", "x", None)];
        let boxes = vec![cand("libretro", "lr", Some("ds"))];
        let grids = vec![cand("steamgriddb", "sg", Some("pc")), cand("steamgriddb", "lr", Some("pc"))];
        let urls: Vec<String> = arrange("ds", Some(auto), iidb, boxes, grids).into_iter().map(|c| c.url).collect();
        assert_eq!(urls, ["a", "ds1", "lr", "sg", "n64", "x"]);
    }
}
