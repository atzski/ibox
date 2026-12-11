//! Choix des sources du sélecteur d'images selon le **format** demandé : la console
//! dont on veut la jaquette (celle du jeu par défaut, ou une autre : un portage PC
//! habillé d'une jaquette DS, un jeu Switch d'une jaquette 3DS…). Fonctions pures, testées.
//!
//! - iiDB : galerie du jeu reconnu, toutes consoles ; celles du format demandé en tête.
//! - libretro, LaunchBox : vraies boîtes de la console demandée (LaunchBox : toutes les
//!   consoles d'iBox, avec dos, tranche et galette ; aussi des boîtes reconstituées et des
//!   créations de fans, classées après les vrais scans).
//! - GameTDB (scans complets, galettes) : seulement la console du jeu (recherche par identifiant).
//! - Steam, SteamGridDB : grilles au format d'un boîtier PC (600×900). Proposées pour le
//!   format PC, et pour la console du jeu quand aucun autre format n'est demandé ; pour une
//!   boîte presque carrée (DS, Game Boy, boîtier cristal), SteamGridDB donne aussi ses
//!   grilles carrées.
//!
//! L'ordre rendu (`arrange`) va de la proposition la plus adaptée à la moins adaptée ; la
//! fenêtre sépare ensuite celles dont l'image n'a pas les proportions de la boîte
//! (`src/domain/coverFit.ts`). Tableau console par console : docs/PROVIDERS.md.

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

/// Boîte presque carrée (DS, 3DS, Game Boy, boîtier cristal PS1/Saturn/Dreamcast) : les
/// grilles carrées de SteamGridDB lui vont mieux que ses grilles verticales. `aspect` :
/// largeur / hauteur de la jaquette, donné par l'interface (`src/domain/platforms.ts`).
pub fn squarish(aspect: Option<f32>) -> bool {
    aspect.is_some_and(|a| (0.85..=1.2).contains(&a))
}

// Titre sans la mention de la version du jeu (« Super Mario 64 PC » → « Super Mario 64 »),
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

//// Rang d'une proposition pour un format (plus petit = plus adaptée) :
/// 1. image iiDB de cette console ; 2. image officielle Steam (format PC) ;
/// 3. vraie boîte de cette console (libretro, LaunchBox, GameTDB) ; 4. boîte reconstituée ;
/// 5. création de fan au format de la boîte ;
/// 6. logo ou fond iiDB d'une autre console ou sans console (juste sous les jaquettes, règle 1.0.65) ;
/// 7. grilles Steam et SteamGridDB (format PC) ; 8. vraie boîte du même jeu sur une autre console ;
/// 9. jaquettes iiDB des autres consoles. Les jaquettes de la fiche gardent toujours la tête.
pub fn tier(format: &str, c: &Candidate) -> u8 {
    let mine = c.console.as_deref() == Some(format);
    match c.provider {
        "iidb" if mine => 1,
        "iidb" if matches!(c.kind, MediaKind::Logo | MediaKind::Hero) => 6,
        "iidb" => 9,
        "steam" => if pc_like(format) { 2 } else { 7 },
        "steamgriddb" => 7,
        _ if !mine => 8,
        _ => match c.variant {
            None => 3,
            Some(super::launchbox::RECONSTRUCTED) => 4,
            Some(_) => 5,
        },
    }
}

/// Ordre final des propositions : celle trouvée par iBox au départ, puis par rang (`tier`),
/// l'ordre de chaque source étant gardé à rang égal. Une adresse n'apparaît qu'une fois.
pub fn arrange(format: &str, auto: Option<Candidate>, mut items: Vec<Candidate>) -> Vec<Candidate> {
    items.sort_by_key(|c| tier(format, c));
    let mut out: Vec<Candidate> = Vec::new();
    for c in auto.into_iter().chain(items) {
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
            variant: None,
        }
    }

    #[test]
    fn jeu_pc_au_format_pc_grilles_et_vraies_boites() {
        let p = plan("pc", "pc", MediaKind::Front);
        assert!(p.iidb && p.steam && p.steamgriddb && p.launchbox);
        assert!(!p.libretro && !p.gametdb);
        // dos, tranche et galette d'une vraie boîte PC
        for kind in [MediaKind::Back, MediaKind::Spine, MediaKind::Disc] {
            assert!(plan("pc", "pc", kind).launchbox, "{kind:?}");
        }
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
        // un jeu DS habillé au format PC : les grilles reviennent, pas les jaquettes DS de libretro
        let p = plan("ds", "pc", MediaKind::Front);
        assert!(p.steamgriddb && p.steam && !p.libretro);
        assert!(plan("android", "android", MediaKind::Front).steamgriddb);
    }

    /// Chaque console d'iBox a de vraies boîtes pour la face, le dos, la tranche et la galette.
    #[test]
    fn toutes_les_consoles_ont_leurs_vraies_boites() {
        let formats: serde_json::Value = serde_json::from_str(include_str!("../../../shared/platform-formats.json")).unwrap();
        let mut ids: Vec<&str> = formats["platforms"].as_object().unwrap().keys().map(String::as_str).collect();
        ids.push("android");
        for id in ids {
            for kind in [MediaKind::Front, MediaKind::Back, MediaKind::Spine, MediaKind::Disc] {
                assert!(plan(id, id, kind).launchbox, "{id} {kind:?}");
            }
        }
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
    fn grilles_carrees_pour_les_boites_presque_carrees() {
        assert!(squarish(Some(137.0 / 125.0)), "DS");
        assert!(squarish(Some(127.0 / 129.0)), "Game Boy");
        assert!(squarish(Some(142.0 / 125.0)), "boîtier cristal");
        assert!(!squarish(Some(2.0 / 3.0)), "PC");
        assert!(!squarish(Some(1.38)), "boîte N64, plus large");
        assert!(!squarish(None));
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
        let items = vec![
            cand("iidb", "n64", Some("n64")),
            cand("iidb", "ds1", Some("ds")),
            cand("iidb", "a", Some("ds")),
            cand("iidb", "x", None),
            cand("libretro", "lr", Some("ds")),
            cand("steamgriddb", "sg", Some("pc")),
            cand("steamgriddb", "lr", Some("pc")),
        ];
        let urls: Vec<String> = arrange("ds", Some(auto), items).into_iter().map(|c| c.url).collect();
        assert_eq!(urls, ["a", "ds1", "lr", "sg", "n64", "x"]);
    }

    /// De la plus adaptée à la moins adaptée : vrai scan, reconstituée, création de fan,
    /// grilles PC, boîte d'une autre console.
    #[test]
    fn vraies_boites_avant_reconstituees_fans_puis_grilles() {
        let with = |mut c: Candidate, v: &'static str| {
            c.variant = Some(v);
            c
        };
        let items = vec![
            cand("steamgriddb", "grille", Some("pc")),
            cand("launchbox", "autre-console", Some("ps2")),
            with(cand("launchbox", "fan", Some("saturn")), crate::metadata::launchbox::FANART),
            with(cand("launchbox", "reconstituee", Some("saturn")), crate::metadata::launchbox::RECONSTRUCTED),
            cand("launchbox", "scan-eu", Some("saturn")),
            cand("libretro", "scan-libretro", Some("saturn")),
        ];
        let urls: Vec<String> = arrange("saturn", None, items).into_iter().map(|c| c.url).collect();
        assert_eq!(urls, ["scan-eu", "scan-libretro", "reconstituee", "fan", "grille", "autre-console"]);
    }

    /// Format PC : l'image officielle Steam d'abord, puis les vraies boîtes PC, puis SteamGridDB.
    #[test]
    fn format_pc_image_steam_en_tete() {
        let items = vec![cand("launchbox", "boite-pc", Some("pc")), cand("steam", "steam", Some("pc")), cand("steamgriddb", "grille", Some("pc"))];
        let urls: Vec<String> = arrange("pc", None, items.clone()).into_iter().map(|c| c.url).collect();
        assert_eq!(urls, ["steam", "boite-pc", "grille"]);
        // même jeu habillé au format DS : l'image Steam n'est plus qu'une grille parmi d'autres
        assert!(tier("ds", &items[1]) > tier("ds", &cand("launchbox", "ds", Some("ds"))));
    }

    /// Fiche de jeu : les jaquettes d'abord, puis logos et fonds iiDB, puis le reste ;
    /// jaquette iiDB d'une autre console en dernier.
    #[test]
    fn jaquettes_puis_iidb_puis_le_reste() {
        let mut logo = cand("iidb", "logo", None);
        logo.kind = MediaKind::Logo;
        let mut fond = cand("iidb", "fond", Some("ps2"));
        fond.kind = MediaKind::Hero;
        let boite = cand("libretro", "boite", Some("gamecube"));
        let fan = Candidate { variant: Some(crate::metadata::launchbox::FANART), ..cand("launchbox", "fan", Some("gamecube")) };
        let items = vec![cand("steamgriddb", "grille", Some("pc")), logo.clone(), fond.clone(), fan, boite, cand("iidb", "iidb-gc", Some("gamecube"))];
        let urls: Vec<String> = arrange("gamecube", None, items).into_iter().map(|c| c.url).collect();
        assert_eq!(urls, ["iidb-gc", "boite", "fan", "logo", "fond", "grille"]);
        assert_eq!(tier("gamecube", &cand("iidb", "boite-ps2", Some("ps2"))), 9);
    }
}
