//! Disposition des deux écrans (Nintendo DS, 3DS), choisie par jeu avant le lancement.
//!
//! L'interface pose la question au premier lancement d'un jeu DS ou 3DS et garde la réponse ;
//! iBox l'écrit dans la configuration de l'émulateur juste avant de l'ouvrir. Même philosophie
//! que les manettes (`pads`) : écriture ciblée, copie de sûreté `<fichier>.ibox-avant-ecrans`
//! avant la première modification, écriture atomique, et un émulateur qu'on ne peut pas
//! préparer se lance comme avant.
//!
//! Formats relevés dans le code source (décembre 2026) :
//! - melonDS (`src/frontend/qt_sdl/Config.cpp`, `src/frontend/ScreenLayout.h`) : `melonDS.toml`,
//!   table `[Instance0.Window0]`, `ScreenLayout` (0 naturel, 1 vertical, 2 horizontal,
//!   3 hybride) et `ScreenSizing` (0 égal, 1 haut agrandi, 2 bas agrandi, 3 auto, 4 haut seul,
//!   5 bas seul). melonDS réécrit tout le fichier en quittant : il n'est touché qu'avant le
//!   lancement. Dossier : `portable\` à côté du programme s'il existe, sinon le programme lui-même
//!   (versions Windows portables), sinon `%LOCALAPPDATA%\melonDS` (Linux : `~/.config/melonDS`).
//! - Azahar (`src/common/settings.h`, `src/citra_qt/configuration/config.cpp`) : `qt-config.ini`,
//!   `[Layout]` `layout_option` (bureau : 0 empilés, 1 un seul écran, 2 grand écran, 3 côte à
//!   côte, 4 fenêtres séparées, 5 hybride, 6 personnalisé), `small_screen_position` (1 = au
//!   milieu à droite). Réglage global, accompagné de `nom\default=false` comme l'écrit Azahar.
//!   Un fichier par jeu (`custom\<ID>.ini`, `use_global=false`) garde la priorité.

use crate::pads::{apply_file_as, Outcome};
use crate::smartconfig::adapters::{self, Install};
use crate::smartconfig::ini::Ini;
use std::path::{Path, PathBuf};

/// Suffixe de la copie de sûreté faite avant la première modification d'un fichier.
pub const BACKUP_SUFFIX: &str = ".ibox-avant-ecrans";

/// Dispositions proposées (mêmes identifiants que `src/domain/dualScreen.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Layout {
    /// L'un au-dessus de l'autre, même taille.
    Stacked,
    /// Côte à côte, même taille.
    Side,
    /// Écran du jeu agrandi, écran tactile en petit à droite.
    Large,
    /// Écran du jeu seul.
    Single,
    /// Deux fenêtres, la seconde pour un second moniteur (PC) : écran tactile DS, écran du bas
    /// 3DS, GamePad Wii U (projets « 2 écrans », `dual_projects`).
    Two,
}

impl Layout {
    pub fn parse(id: &str) -> Option<Self> {
        Some(match id {
            "stacked" => Self::Stacked,
            "side" => Self::Side,
            "large" => Self::Large,
            "single" => Self::Single,
            "two" => Self::Two,
            _ => return None,
        })
    }

    /// melonDS : (`ScreenLayout`, `ScreenSizing`).
    fn melonds(self) -> (i64, i64) {
        match self {
            Self::Stacked => (1, 0),
            Self::Side => (2, 0),
            Self::Large => (2, 1),
            Self::Single | Self::Two => (0, 4),
        }
    }

    /// Azahar Android : `layout_option` (`display/ScreenLayout.kt` : 0 d'origine, 1 un seul
    /// écran, 2 grand écran, 3 côte à côte ; même numérotation que le bureau pour ces quatre).
    pub fn android_azahar(self) -> u32 {
        self.azahar()
    }

    /// Azahar : `layout_option` (numérotation du bureau).
    fn azahar(self) -> u32 {
        match self {
            Self::Stacked => 0,
            Self::Single => 1,
            Self::Large => 2,
            Self::Side => 3,
            // bureau : fenêtres séparées ; Android n'a pas cette valeur (deux écrans : « dual »)
            Self::Two => 4,
        }
    }
}

/// Émulateurs dont iBox sait régler la disposition des écrans.
pub fn supported(profile_id: &str) -> bool {
    matches!(profile_id, "melonds" | "azahar" | "cemu")
}

/// Écrit la disposition choisie dans la configuration de l'émulateur. N'échoue jamais.
pub fn prepare(profile_id: &str, exe: &Path, layout: &str) -> Outcome {
    prepare_on(profile_id, exe, layout, None)
}

/// Comme `prepare`, avec le coin haut gauche du second moniteur (fenêtre GamePad de Cemu).
pub fn prepare_on(profile_id: &str, exe: &Path, layout: &str, second: Option<(i32, i32)>) -> Outcome {
    let Some(layout) = Layout::parse(layout) else {
        return Outcome::Skipped(format!("disposition inconnue : {layout}"));
    };
    match profile_id {
        "melonds" => match melonds_config(exe, &env_dirs()) {
            Some(path) => apply_file_as(&path, BACKUP_SUFFIX, |cur| render_melonds(cur, layout)),
            None => Outcome::Skipped("melonDS pas encore ouvert une fois".into()),
        },
        "azahar" => {
            let install = Install { profile_id: "azahar".into(), exe: exe.to_path_buf(), version: None, core: None };
            let Some(adapter) = adapters::by_id("azahar") else {
                return Outcome::Skipped("adaptateur Azahar absent".into());
            };
            match crate::smartconfig::platform::locate(adapter.as_ref(), &install) {
                Ok(loc) => apply_file_as(&loc.config_root.join("qt-config.ini"), BACKUP_SUFFIX, |cur| render_azahar(cur, layout)),
                Err(e) => Outcome::Skipped(e),
            }
        }
        "cemu" => match crate::pads::cemu::locate(exe, std::env::var_os("APPDATA").map(PathBuf::from)) {
            Ok(dir) => apply_file_as(&dir.join("settings.xml"), BACKUP_SUFFIX, |cur| render_cemu(cur, layout == Layout::Two, second)),
            Err(e) => Outcome::Skipped(e),
        },
        _ => Outcome::Skipped(format!("{profile_id} : disposition des écrans non gérée")),
    }
}

/// Dossiers de configuration du système (lus une fois, passés aux fonctions testées).
struct Dirs {
    local_appdata: Option<PathBuf>,
    config_home: Option<PathBuf>,
    home: Option<PathBuf>,
}

fn env_dirs() -> Dirs {
    let var = |k: &str| std::env::var_os(k).map(PathBuf::from);
    Dirs {
        local_appdata: var("LOCALAPPDATA"),
        config_home: var("XDG_CONFIG_HOME").or_else(|| var("HOME").map(|h| h.join(".config"))),
        home: var("HOME"),
    }
}

/// `melonDS.toml` de cette installation, d'après l'environnement (jeu en ligne DS, `netplay::ds_wfc`).
pub(crate) fn melonds_config_path(exe: &Path) -> Option<PathBuf> {
    melonds_config(exe, &env_dirs())
}

/// Fichier `melonDS.toml` de cette installation : le premier qui existe (melonDS le crée à
/// sa première ouverture).
fn melonds_config(exe: &Path, dirs: &Dirs) -> Option<PathBuf> {
    let exe_dir = exe.parent()?;
    let mut candidates = vec![exe_dir.join("portable").join("melonDS.toml"), exe_dir.join("melonDS.toml")];
    if let Some(d) = &dirs.local_appdata {
        candidates.push(d.join("melonDS").join("melonDS.toml"));
    }
    if let Some(d) = &dirs.config_home {
        candidates.push(d.join("melonDS").join("melonDS.toml"));
    }
    if let Some(h) = &dirs.home {
        candidates.push(h.join(".var/app/net.kuribo64.melonDS/config/melonDS/melonDS.toml"));
    }
    candidates.into_iter().find(|p| p.is_file())
}

/// `melonDS.toml` avec la disposition de la première fenêtre. Le reste du fichier est gardé tel
/// quel ; un fichier illisible n'est pas touché (melonDS repartirait de ses réglages d'usine).
fn render_melonds(current: Option<&[u8]>, layout: Layout) -> crate::pads::Render {
    let text = std::str::from_utf8(current.ok_or("melonDS.toml absent")?).map_err(|_| "melonDS.toml illisible")?;
    let mut doc: toml_edit::DocumentMut = text.parse().map_err(|e| format!("melonDS.toml illisible : {e}"))?;
    let (screen_layout, sizing) = layout.melonds();
    // indexer une valeur qui n'est pas une table ferait paniquer toml_edit : vérifié avant
    let table_or_none = |i: Option<&toml_edit::Item>| i.is_none_or(|i| i.is_none() || i.is_table_like());
    let instance = doc.get("Instance0");
    if !table_or_none(instance) || !table_or_none(instance.and_then(|i| i.get("Window0"))) {
        return Err("melonDS.toml : Instance0.Window0 inattendu".into());
    }
    if !table_or_none(instance.and_then(|i| i.get("Window1"))) {
        return Err("melonDS.toml : Instance0.Window1 inattendu".into());
    }
    let window = &mut doc["Instance0"]["Window0"];
    window["ScreenLayout"] = toml_edit::value(screen_layout);
    window["ScreenSizing"] = toml_edit::value(sizing);
    // seconde fenêtre (EmuInstance.cpp : `Window1.Enabled` la rouvre au démarrage) : l'écran tactile
    // seul ; melonDS garde sa place (`Geometry`) une fois posée sur le second moniteur
    let two = layout == Layout::Two;
    if two || doc["Instance0"].get("Window1").is_some() {
        let w1 = &mut doc["Instance0"]["Window1"];
        w1["Enabled"] = toml_edit::value(two);
        if two {
            w1["ScreenLayout"] = toml_edit::value(0);
            w1["ScreenSizing"] = toml_edit::value(5);
        }
    }
    Ok(Some(doc.to_string().into_bytes()))
}

/// `qt-config.ini` avec la disposition choisie (et, pour le grand écran, le petit écran au
/// milieu à droite comme sur l'aperçu).
fn render_azahar(current: Option<&[u8]>, layout: Layout) -> crate::pads::Render {
    let mut ini = Ini::parse(current.ok_or("qt-config.ini absent")?)?;
    ini.set("Layout", "layout_option\\default", "false");
    ini.set("Layout", "layout_option", &layout.azahar().to_string());
    if layout == Layout::Large {
        ini.set("Layout", "small_screen_position\\default", "false");
        ini.set("Layout", "small_screen_position", "1");
    }
    Ok(Some(ini.to_bytes()))
}

/// Cemu (`gui/wxgui/wxCemuConfig.cpp`) : `open_pad` ouvre la fenêtre du GamePad au démarrage,
/// `pad_position` (x, y) la place, `pad_maximized` l'agrandit sur son moniteur. Le reste de
/// `settings.xml` est gardé tel quel ; sans racine `<content>`, rien n'est touché.
fn render_cemu(current: Option<&[u8]>, open: bool, second: Option<(i32, i32)>) -> crate::pads::Render {
    let mut xml = String::from_utf8(current.ok_or("settings.xml absent")?.to_vec()).map_err(|_| "settings.xml illisible")?;
    if !xml.contains("</content>") {
        return Err("settings.xml : racine <content> absente".into());
    }
    set_xml(&mut xml, "open_pad", if open { "true" } else { "false" });
    if let (true, Some((x, y))) = (open, second) {
        set_xml(&mut xml, "pad_position", &format!("<x>{x}</x><y>{y}</y>"));
        set_xml(&mut xml, "pad_maximized", "true");
    }
    Ok(Some(xml.into_bytes()))
}

/// Remplace le contenu de `<tag>…</tag>` (première occurrence), ou l'ajoute avant `</content>`.
fn set_xml(xml: &mut String, tag: &str, inner: &str) {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    if let Some(start) = xml.find(&open) {
        if let Some(len) = xml[start..].find(&close) {
            xml.replace_range(start + open.len()..start + len, inner);
            return;
        }
    }
    if let Some(end) = xml.rfind("</content>") {
        xml.insert_str(end, &format!("\t{open}{inner}{close}\n"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deux_fenetres() {
        assert_eq!(Layout::parse("two"), Some(Layout::Two));
        assert!(supported("cemu"));
        let toml = "[Instance0.Window0]\nScreenLayout = 2\nScreenSizing = 1\n";
        let doc: toml_edit::DocumentMut = text(render_melonds(Some(toml.as_bytes()), Layout::Two)).parse().unwrap();
        assert_eq!(doc["Instance0"]["Window0"]["ScreenSizing"].as_integer(), Some(4), "écran du haut seul");
        assert_eq!(doc["Instance0"]["Window1"]["Enabled"].as_bool(), Some(true));
        assert_eq!(doc["Instance0"]["Window1"]["ScreenSizing"].as_integer(), Some(5), "écran tactile seul");
        let back: toml_edit::DocumentMut = text(render_melonds(Some(doc.to_string().as_bytes()), Layout::Large)).parse().unwrap();
        assert_eq!(back["Instance0"]["Window1"]["Enabled"].as_bool(), Some(false), "retour à une fenêtre");
        let ini = Ini::parse(text(render_azahar(Some(b"[Layout]\r\nlayout_option=0\r\n"), Layout::Two)).as_bytes()).unwrap();
        assert_eq!(ini.get("Layout", "layout_option").as_deref(), Some("4"));
    }

    #[test]
    fn cemu_fenetre_du_gamepad() {
        let before = "<?xml version=\"1.0\"?>\n<content>\n\t<open_pad>false</open_pad>\n\t<fullscreen>true</fullscreen>\n</content>\n";
        let after = text(render_cemu(Some(before.as_bytes()), true, Some((1920, 0))));
        assert!(after.contains("<open_pad>true</open_pad>") && after.contains("<fullscreen>true</fullscreen>"), "{after}");
        assert!(after.contains("<pad_position><x>1920</x><y>0</y></pad_position>") && after.contains("<pad_maximized>true</pad_maximized>"), "{after}");
        assert_eq!(after.matches("<open_pad>").count(), 1);
        let off = text(render_cemu(Some(after.as_bytes()), false, None));
        assert!(off.contains("<open_pad>false</open_pad>"));
        assert!(render_cemu(Some(b"<autre/>"), true, None).is_err());
        assert!(render_cemu(None, true, None).is_err());
    }

    fn text(r: crate::pads::Render) -> String {
        String::from_utf8(r.unwrap().unwrap()).unwrap()
    }

    #[test]
    fn identifiants_des_dispositions() {
        for id in ["stacked", "side", "large", "single"] {
            assert!(Layout::parse(id).is_some(), "{id}");
        }
        assert_eq!(Layout::parse("hybride"), None);
        assert!(supported("melonds") && supported("azahar") && !supported("retroarch"));
        assert!(matches!(prepare("melonds", Path::new("x"), "inconnue"), Outcome::Skipped(_)));
    }

    #[test]
    fn melonds_garde_le_reste_du_fichier() {
        let before = "LastROMFolder = \"D:/roms\"\n\n[Instance0]\nJoystickID = 0\n\n[Instance0.Window0]\nScreenLayout = 0 # naturel\nScreenSizing = 3\nIntegerScaling = true\n\n[Instance0.Window1]\nScreenLayout = 0\n";
        let after = text(render_melonds(Some(before.as_bytes()), Layout::Large));
        let doc: toml_edit::DocumentMut = after.parse().unwrap();
        let w0 = &doc["Instance0"]["Window0"];
        assert_eq!((w0["ScreenLayout"].as_integer(), w0["ScreenSizing"].as_integer()), (Some(2), Some(1)));
        assert_eq!(w0["IntegerScaling"].as_bool(), Some(true));
        assert_eq!(doc["Instance0"]["Window1"]["ScreenLayout"].as_integer(), Some(0), "seule la première fenêtre change");
        assert_eq!(doc["LastROMFolder"].as_str(), Some("D:/roms"));
        assert_eq!(doc["Instance0"]["JoystickID"].as_integer(), Some(0));
    }

    #[test]
    fn melonds_sans_table_de_fenetre_et_fichier_casse() {
        let after = text(render_melonds(Some(b"[Instance0]\nJoystickID = 0\n"), Layout::Single));
        let doc: toml_edit::DocumentMut = after.parse().unwrap();
        assert_eq!(doc["Instance0"]["Window0"]["ScreenSizing"].as_integer(), Some(4));
        assert!(render_melonds(Some(b"[Instance0\nx = "), Layout::Side).is_err());
        assert!(render_melonds(Some(b"[Instance0]\nWindow0 = 3\n"), Layout::Side).is_err());
        assert!(render_melonds(None, Layout::Side).is_err());
    }

    #[test]
    fn azahar_ecrit_la_disposition_globale() {
        let before = "[Layout]\r\nlayout_option\\default=true\r\nlayout_option=0\r\n\r\n[Renderer]\r\nresolution_factor=2\r\n";
        let after = text(render_azahar(Some(before.as_bytes()), Layout::Side));
        let ini = Ini::parse(after.as_bytes()).unwrap();
        assert_eq!(ini.get("Layout", "layout_option").as_deref(), Some("3"));
        assert_eq!(ini.get("Layout", "layout_option\\default").as_deref(), Some("false"));
        assert_eq!(ini.get("Renderer", "resolution_factor").as_deref(), Some("2"));
        assert_eq!(ini.get("Layout", "small_screen_position"), None);
        let large = Ini::parse(text(render_azahar(Some(before.as_bytes()), Layout::Large)).as_bytes()).unwrap();
        assert_eq!(large.get("Layout", "layout_option").as_deref(), Some("2"));
        assert_eq!(large.get("Layout", "small_screen_position").as_deref(), Some("1"));
    }

    #[test]
    fn fichier_melonds_trouve_par_ordre_de_priorite() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("melonDS").join("melonDS.exe");
        let local = dir.path().join("Local");
        let dirs = Dirs { local_appdata: Some(local.clone()), config_home: None, home: None };
        assert_eq!(melonds_config(&exe, &dirs), None, "jamais ouvert : rien à préparer");
        std::fs::create_dir_all(local.join("melonDS")).unwrap();
        std::fs::write(local.join("melonDS").join("melonDS.toml"), "").unwrap();
        assert_eq!(melonds_config(&exe, &dirs), Some(local.join("melonDS").join("melonDS.toml")));
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::write(exe.with_file_name("melonDS.toml"), "").unwrap();
        assert_eq!(melonds_config(&exe, &dirs), Some(exe.with_file_name("melonDS.toml")), "le fichier à côté du programme passe avant");
    }
}
