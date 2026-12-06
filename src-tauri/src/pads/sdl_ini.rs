//! PCSX2 et DuckStation : même système d'entrées (même auteur). Par défaut, seul le clavier est
//! associé au port 1 (`SetDefaultControllerConfig` → `MapController(…, "Keyboard")`) ; une
//! manette SDL n'est utilisable qu'après « association automatique » dans les réglages.
//!
//! iBox ajoute les associations SDL du joueur N à la section `[PadN]` (`Pad{}` dans
//! `Pad::GetConfigSection` / `Controller::GetSettingsSection`), *à côté* de celles du clavier :
//! les deux émulateurs lisent toutes les lignes d'une même clé (`si.GetStringList` dans
//! `InputManager::AddPadBindings`), le clavier reste donc utilisable.
//!
//! `SDL-0` désigne le joueur SDL 0 (PCSX2 : `SDL_GetGamepadPlayerIndex` ; DuckStation : un
//! identifiant décimal est résolu par numéro de joueur même avec les identifiants persistants).
//! Noms des boutons : `SDLInputSource.cpp` (PCSX2 : FaceSouth…, DuckStation : A, B, X, Y),
//! noms des commandes : `PadDualshock2.cpp`, `analog_controller.cpp`.

use super::Render;
use crate::smartconfig::ini::Ini;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Pcsx2,
    DuckStation,
}

/// Une association déjà faite vers une manette (par le joueur ou par iBox) : rien n'est touché.
const PAD_SOURCES: [&str; 4] = ["SDL-", "XInput-", "DInput-", "GameInput-"];

impl Kind {
    pub fn settings_path(self, root: &Path) -> PathBuf {
        match self {
            Kind::Pcsx2 => root.join("inis").join("PCSX2.ini"),
            Kind::DuckStation => root.join("settings.ini"),
        }
    }

    fn name(self) -> &'static str {
        match self {
            Kind::Pcsx2 => "PCSX2",
            Kind::DuckStation => "DuckStation",
        }
    }

    /// Type de manette posé sur un port vide.
    fn pad_type(self) -> &'static str {
        match self {
            Kind::Pcsx2 => "DualShock2",
            Kind::DuckStation => "AnalogController",
        }
    }

    /// Types dont les commandes portent les noms associés ici.
    fn compatible(self, t: &str) -> bool {
        match self {
            Kind::Pcsx2 => t.eq_ignore_ascii_case("DualShock2"),
            Kind::DuckStation => ["AnalogController", "DigitalController"].iter().any(|x| t.eq_ignore_ascii_case(x)),
        }
    }

    /// Port vide (PCSX2 : `NotConnected`, ancien `None` ; DuckStation : `None`).
    fn disconnected(self, t: &str) -> bool {
        ["None", "NotConnected"].iter().any(|x| t.eq_ignore_ascii_case(x))
    }

    /// Boutons de face : bas, droite, gauche, haut.
    fn faces(self) -> [&'static str; 4] {
        match self {
            Kind::Pcsx2 => ["FaceSouth", "FaceEast", "FaceWest", "FaceNorth"],
            Kind::DuckStation => ["A", "B", "X", "Y"],
        }
    }
}

/// (commande de la manette PlayStation, entrée SDL sans le préfixe `SDL-N/`), d'après
/// `GetGenericBindingMapping` des deux émulateurs.
pub fn bindings(kind: Kind) -> Vec<(&'static str, &'static str)> {
    let [south, east, west, north] = kind.faces();
    vec![
        ("Up", "DPadUp"),
        ("Right", "DPadRight"),
        ("Down", "DPadDown"),
        ("Left", "DPadLeft"),
        ("Triangle", north),
        ("Circle", east),
        ("Cross", south),
        ("Square", west),
        ("Select", "Back"),
        ("Start", "Start"),
        ("L1", "LeftShoulder"),
        ("R1", "RightShoulder"),
        ("L2", "+LeftTrigger"),
        ("R2", "+RightTrigger"),
        ("L3", "LeftStick"),
        ("R3", "RightStick"),
        ("LUp", "-LeftY"),
        ("LRight", "+LeftX"),
        ("LDown", "+LeftY"),
        ("LLeft", "-LeftX"),
        ("RUp", "-RightY"),
        ("RRight", "+RightX"),
        ("RDown", "+RightY"),
        ("RLeft", "-RightX"),
        ("Analog", "Guide"),
        ("LargeMotor", "LargeMotor"),
        ("SmallMotor", "SmallMotor"),
    ]
}

/// Nouveau contenu du fichier de réglages principal (`None` : manettes déjà associées).
pub fn render(kind: Kind, current: Option<&[u8]>, players: u32) -> Render {
    // fichier créé par l'émulateur à sa première ouverture : sans lui (ou sans numéro de version
    // chez PCSX2), l'émulateur repartirait des réglages par défaut et effacerait l'association
    let bytes = current.ok_or_else(|| format!("{} pas encore ouvert une fois", kind.name()))?;
    let mut ini = Ini::parse(bytes)?;
    if kind == Kind::Pcsx2 && ini.get("UI", "SettingsVersion").is_none() {
        return Err("PCSX2 pas encore configuré (assistant de premier lancement)".into());
    }
    if ini.get("InputSources", "SDL").is_some_and(|v| v.eq_ignore_ascii_case("false")) {
        return Err(format!("{} : manettes SDL désactivées par le joueur", kind.name()));
    }
    let mut changed = false;
    for p in 0..players {
        let section = format!("Pad{}", p + 1);
        if ini.entries(&section).iter().any(|(_, v)| PAD_SOURCES.iter().any(|s| v.contains(s))) {
            continue;
        }
        match ini.get(&section, "Type") {
            Some(t) if kind.compatible(&t) => {}
            Some(t) if !kind.disconnected(&t) => continue, // autre accessoire choisi par le joueur
            _ => ini.set(&section, "Type", kind.pad_type()),
        }
        for (key, input) in bindings(kind) {
            ini.append(&section, key, &format!("SDL-{p}/{input}"));
        }
        changed = true;
    }
    Ok(changed.then(|| ini.to_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(r: Render) -> String {
        String::from_utf8(r.unwrap().expect("modifié")).unwrap()
    }

    #[test]
    fn pcsx2_clavier_conserve_et_manette_ajoutee() {
        let before = "[UI]\nSettingsVersion = 1\n\n[InputSources]\nSDL = true\n\n[Pad1]\nType = DualShock2\nCross = Keyboard/X\nUp = Keyboard/Up\n\n[Pad2]\nType = None\n\n[Hotkeys]\nToggleFullscreen = Keyboard/Alt & Keyboard/Return\n";
        let out = text(render(Kind::Pcsx2, Some(before.as_bytes()), 2));
        // clavier intact, manette ajoutée à la suite
        assert!(out.contains("Cross = Keyboard/X\nUp = Keyboard/Up\nUp = SDL-0/DPadUp\n"));
        assert!(out.contains("Cross = SDL-0/FaceSouth\n"));
        assert!(out.contains("L2 = SDL-0/+LeftTrigger\n"));
        assert!(out.contains("LUp = SDL-0/-LeftY\n"));
        assert!(out.contains("Analog = SDL-0/Guide\n"));
        // joueur 2 : port branché et seconde manette
        assert!(out.contains("[Pad2]\nType = DualShock2\nUp = SDL-1/DPadUp\n"));
        assert!(out.contains("Cross = SDL-1/FaceSouth\n"));
        // reste du fichier inchangé
        assert!(out.contains("[Hotkeys]\nToggleFullscreen = Keyboard/Alt & Keyboard/Return\n"));
        let ini = Ini::parse(out.as_bytes()).unwrap();
        assert_eq!(ini.entries("Pad1").iter().filter(|(k, _)| k == "Cross").count(), 2);
        // second lancement : déjà associé, rien ne change
        assert_eq!(render(Kind::Pcsx2, Some(out.as_bytes()), 2).unwrap(), None);
    }

    #[test]
    fn pcsx2_choix_du_joueur_respectes() {
        // manette déjà associée par le joueur (XInput) : rien
        let mapped = "[UI]\nSettingsVersion = 1\n[Pad1]\nType = DualShock2\nCross = XInput-0/A\n";
        assert_eq!(render(Kind::Pcsx2, Some(mapped.as_bytes()), 1).unwrap(), None);
        // autre accessoire sur le port 1 (pistolet) : rien
        let gun = "[UI]\nSettingsVersion = 1\n[Pad1]\nType = Guncon2\n";
        assert_eq!(render(Kind::Pcsx2, Some(gun.as_bytes()), 1).unwrap(), None);
        // source SDL coupée par le joueur, fichier absent, assistant pas terminé : refus expliqués
        assert!(render(Kind::Pcsx2, Some(b"[UI]\nSettingsVersion = 1\n[InputSources]\nSDL = false\n"), 1).is_err());
        assert!(render(Kind::Pcsx2, None, 1).is_err());
        assert!(render(Kind::Pcsx2, Some(b"[Pad1]\nType = DualShock2\n"), 1).is_err());
    }

    #[test]
    fn duckstation_noms_propres_et_port_2() {
        let before = "[Main]\r\nSettingsVersion = 3\r\n\r\n[Pad1]\r\nType = AnalogController\r\nCross = Keyboard/X\r\n\r\n[Pad2]\r\nType = None\r\n";
        let out = text(render(Kind::DuckStation, Some(before.as_bytes()), 2));
        assert!(out.contains("Cross = Keyboard/X\r\nUp = SDL-0/DPadUp\r\n"));
        assert!(out.contains("Cross = SDL-0/A\r\n"));
        assert!(out.contains("Circle = SDL-0/B\r\n"));
        assert!(out.contains("Square = SDL-0/X\r\n"));
        assert!(out.contains("Triangle = SDL-0/Y\r\n"));
        assert!(out.contains("[Pad2]\r\nType = AnalogController\r\n"));
        assert!(out.contains("Cross = SDL-1/A\r\n"));
        // un seul joueur demandé : le port 2 reste vide
        let one = text(render(Kind::DuckStation, Some(before.as_bytes()), 1));
        assert!(one.contains("[Pad2]\r\nType = None\r\n"));
        // manette numérique : mêmes noms, type conservé
        let digital = "[Main]\nSettingsVersion = 3\n[Pad1]\nType = DigitalController\n";
        let out = text(render(Kind::DuckStation, Some(digital.as_bytes()), 1));
        assert!(out.contains("Type = DigitalController\n"));
        // identifiant persistant déjà choisi par le joueur : rien
        let persistent = "[Main]\nSettingsVersion = 3\n[Pad1]\nType = AnalogController\nCross = SDL-030000005e0400008e02-0/A\n";
        assert_eq!(render(Kind::DuckStation, Some(persistent.as_bytes()), 1).unwrap(), None);
        // DuckStation n'exige pas la version de PCSX2
        assert!(render(Kind::DuckStation, Some(b"[Pad1]\n"), 1).unwrap().is_some());
    }

    #[test]
    fn chemins_des_reglages() {
        let root = Path::new("C:/Emu/PCSX2");
        assert_eq!(Kind::Pcsx2.settings_path(root), root.join("inis").join("PCSX2.ini"));
        assert_eq!(Kind::DuckStation.settings_path(root), root.join("settings.ini"));
        assert_eq!(bindings(Kind::Pcsx2).len(), 27);
    }
}
