//! Cemu : sans `controllerProfiles/controller0.xml`, aucune manette n'est associée
//! (`InputManager::load` renvoie faux, aucune configuration automatique). iBox crée ce fichier,
//! seulement s'il manque, avec le Wii U GamePad sur la manette XInput 0 et la disposition par
//! défaut de Cemu (`VPADController::set_default_mapping`, branche XInput).
//!
//! Format de `InputManager::save` ; uuid « 0 » et nom « Controller 1 » de
//! `XInputController(index)` ; numéros des commandes : `VPADController::ButtonId` (A = 1…) et
//! `Buttons2` de `api/Controller.h` (bits XInput : haut = 0… A = 12 ; axes à partir de 38).

use super::Render;
use std::path::{Path, PathBuf};

/// (commande du GamePad, entrée de la manette XInput).
const MAPPINGS: &[(u32, u32)] = &[
    (1, 13),  // A ← B (même position)
    (2, 12),  // B ← A
    (3, 15),  // X ← Y
    (4, 14),  // Y ← X
    (5, 8),   // L ← LB
    (6, 9),   // R ← RB
    (7, 42),  // ZL ← gâchette gauche (kTriggerXP)
    (8, 43),  // ZR ← gâchette droite (kTriggerYP)
    (9, 4),   // + ← Start
    (10, 5),  // - ← Back
    (11, 0),  // croix : haut
    (12, 1),  // bas
    (13, 2),  // gauche
    (14, 3),  // droite
    (15, 6),  // clic du stick gauche
    (16, 7),  // clic du stick droit
    (17, 39), // stick gauche haut (kAxisYP)
    (18, 45), // bas (kAxisYN)
    (19, 44), // gauche (kAxisXN)
    (20, 38), // droite (kAxisXP)
    (21, 41), // stick droit haut (kRotationYP)
    (22, 47), // bas (kRotationYN)
    (23, 46), // gauche (kRotationXN)
    (24, 40), // droite (kRotationXP)
];

/// Dossier de configuration de Cemu : dossier `portable` à côté du programme, ancienne
/// installation portable (`settings.xml` à côté du programme), sinon `%APPDATA%\Cemu`.
/// Cemu doit avoir été ouvert une fois (`settings.xml` présent).
pub fn locate(exe: &Path, appdata: Option<PathBuf>) -> Result<PathBuf, String> {
    let dir = exe.parent().ok_or("emplacement de Cemu invalide")?;
    let candidates = [Some(dir.join("portable")), Some(dir.to_path_buf()), appdata.map(|a| a.join("Cemu"))];
    candidates
        .into_iter()
        .flatten()
        .find(|c| c.join("settings.xml").is_file())
        .ok_or_else(|| "Cemu pas encore ouvert une fois".to_string())
}

pub fn xml() -> String {
    let mut s = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<emulated_controller>\n\t<type>Wii U GamePad</type>\n\t<controller>\n\t\t<api>XInput</api>\n\t\t<uuid>0</uuid>\n\t\t<display_name>Controller 1</display_name>\n\t\t<rumble>0</rumble>\n");
    for group in ["axis", "rotation", "trigger"] {
        s.push_str(&format!("\t\t<{group}>\n\t\t\t<deadzone>0.15</deadzone>\n\t\t\t<range>1</range>\n\t\t</{group}>\n"));
    }
    s.push_str("\t\t<mappings>\n");
    for (mapping, button) in MAPPINGS {
        s.push_str(&format!("\t\t\t<entry>\n\t\t\t\t<mapping>{mapping}</mapping>\n\t\t\t\t<button>{button}</button>\n\t\t\t</entry>\n"));
    }
    s.push_str("\t\t</mappings>\n\t</controller>\n</emulated_controller>\n");
    s
}

/// Fichier créé seulement s'il manque : un profil existant appartient au joueur.
pub fn render(current: Option<&[u8]>) -> Render {
    Ok(current.is_none().then(|| xml().into_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profil_cree_seulement_s_il_manque() {
        let out = String::from_utf8(render(None).unwrap().unwrap()).unwrap();
        assert!(out.contains("<type>Wii U GamePad</type>"));
        assert!(out.contains("<api>XInput</api>\n\t\t<uuid>0</uuid>"));
        assert!(out.contains("<mapping>1</mapping>\n\t\t\t\t<button>13</button>"));
        assert!(out.contains("<mapping>17</mapping>\n\t\t\t\t<button>39</button>"));
        assert_eq!(out.matches("<entry>").count(), 24);
        assert_eq!(render(Some(b"<emulated_controller/>")).unwrap(), None);
    }

    #[test]
    fn dossier_de_cemu() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("Cemu.exe");
        let appdata = dir.path().join("AppData");
        assert!(locate(&exe, Some(appdata.clone())).is_err());
        std::fs::create_dir_all(appdata.join("Cemu")).unwrap();
        std::fs::write(appdata.join("Cemu").join("settings.xml"), "<content/>").unwrap();
        assert_eq!(locate(&exe, Some(appdata.clone())).unwrap(), appdata.join("Cemu"));
        // installation portable prioritaire
        std::fs::write(dir.path().join("settings.xml"), "<content/>").unwrap();
        assert_eq!(locate(&exe, Some(appdata.clone())).unwrap(), dir.path());
        std::fs::create_dir_all(dir.path().join("portable")).unwrap();
        std::fs::write(dir.path().join("portable").join("settings.xml"), "<content/>").unwrap();
        assert_eq!(locate(&exe, Some(appdata)).unwrap(), dir.path().join("portable"));
    }
}
