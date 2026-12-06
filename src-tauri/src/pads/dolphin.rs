//! Dolphin : la manette GameCube du port 1 et la Wiimote émulée 1 sont associées au clavier par
//! défaut (`GCPadEmu.cpp`, `WiimoteEmu.cpp` : « `X` », « `Click 0` »…). iBox les associe à la
//! manette XInput du joueur (`XInput/<n>/Gamepad`, noms de `XInput.cpp` : « Button A », « Pad N »,
//! « Left Y+ » = stick vers le haut, « Trigger L », « Motor L »).
//!
//! Fichiers `Config/GCPadNew.ini` (`[GCPad1]`…) et `Config/WiimoteNew.ini` (`[Wiimote1]`) ; clés
//! `<groupe>/<commande>` (`ControlGroup::SaveConfig`), groupes de `GCPadEmu.h`, `WiimoteEmu.h`,
//! `Nunchuk.h`. Une section dont l'appareil (`Device`) n'est pas le clavier a été réglée par le
//! joueur (ou par iBox) : jamais touchée. Une section au clavier est remplacée (copie de sûreté
//! faite avant), ce qui n'arrive que si l'interface voit une manette au lancement.

use super::Render;
use crate::smartconfig::ini::Ini;

/// Appareil par défaut de Dolphin sous Windows.
pub const KEYBOARD: &str = "DInput/0/Keyboard Mouse";

fn device(p: u32) -> String {
    format!("XInput/{p}/Gamepad")
}

fn parse(current: Option<&[u8]>) -> Result<Ini, String> {
    match current {
        Some(b) => Ini::parse(b),
        None => Ok(Ini::empty_lf()),
    }
}

/// La section désigne déjà un autre appareil que le clavier.
fn has_device(ini: &Ini, section: &str) -> bool {
    ini.get(section, "Device").is_some_and(|d| !d.trim().is_empty() && !d.trim().eq_ignore_ascii_case(KEYBOARD))
}

fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
    list.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
}

/// Manette GameCube : disposition des boutons de face comme sur la manette d'origine
/// (B à gauche de A → bouton X de la manette Xbox), Z sur RB.
pub fn gcpad_entries(p: u32) -> Vec<(String, String)> {
    let mut v = vec![("Device".to_string(), device(p))];
    v.extend(pairs(&[
        ("Buttons/A", "`Button A`"),
        ("Buttons/B", "`Button X`"),
        ("Buttons/X", "`Button B`"),
        ("Buttons/Y", "`Button Y`"),
        ("Buttons/Z", "`Shoulder R`"),
        ("Buttons/Start", "Start"),
        ("Main Stick/Up", "`Left Y+`"),
        ("Main Stick/Down", "`Left Y-`"),
        ("Main Stick/Left", "`Left X-`"),
        ("Main Stick/Right", "`Left X+`"),
        ("C-Stick/Up", "`Right Y+`"),
        ("C-Stick/Down", "`Right Y-`"),
        ("C-Stick/Left", "`Right X-`"),
        ("C-Stick/Right", "`Right X+`"),
        ("Triggers/L", "`Trigger L`"),
        ("Triggers/R", "`Trigger R`"),
        ("Triggers/L-Analog", "`Trigger L`"),
        ("Triggers/R-Analog", "`Trigger R`"),
        ("D-Pad/Up", "`Pad N`"),
        ("D-Pad/Down", "`Pad S`"),
        ("D-Pad/Left", "`Pad W`"),
        ("D-Pad/Right", "`Pad E`"),
        ("Rumble/Motor", "`Motor L` | `Motor R`"),
    ]));
    v
}

/// Wiimote émulée tenue avec le Nunchuk (disposition la plus courante) : pointeur sur le stick
/// droit, secousse sur B (Xbox), Nunchuk sur le stick gauche, C et Z sur LB et LT.
pub fn wiimote_entries(p: u32) -> Vec<(String, String)> {
    let mut v = vec![("Device".to_string(), device(p)), ("Source".to_string(), "1".to_string())];
    v.extend(pairs(&[
        ("Buttons/A", "`Button A`"),
        ("Buttons/B", "`Trigger R`"),
        ("Buttons/1", "`Button X`"),
        ("Buttons/2", "`Button Y`"),
        ("Buttons/-", "Back"),
        ("Buttons/+", "Start"),
        ("Buttons/Home", "Guide"),
        ("D-Pad/Up", "`Pad N`"),
        ("D-Pad/Down", "`Pad S`"),
        ("D-Pad/Left", "`Pad W`"),
        ("D-Pad/Right", "`Pad E`"),
        ("IR/Up", "`Right Y+`"),
        ("IR/Down", "`Right Y-`"),
        ("IR/Left", "`Right X-`"),
        ("IR/Right", "`Right X+`"),
        ("Shake/X", "`Button B`"),
        ("Shake/Y", "`Button B`"),
        ("Shake/Z", "`Button B`"),
        ("Rumble/Motor", "`Motor L` | `Motor R`"),
        ("Extension", "Nunchuk"),
        ("Nunchuk/Buttons/C", "`Shoulder L`"),
        ("Nunchuk/Buttons/Z", "`Trigger L`"),
        ("Nunchuk/Stick/Up", "`Left Y+`"),
        ("Nunchuk/Stick/Down", "`Left Y-`"),
        ("Nunchuk/Stick/Left", "`Left X-`"),
        ("Nunchuk/Stick/Right", "`Left X+`"),
        ("Nunchuk/Shake/X", "`Shoulder R`"),
        ("Nunchuk/Shake/Y", "`Shoulder R`"),
        ("Nunchuk/Shake/Z", "`Shoulder R`"),
    ]));
    v
}

/// `GCPadNew.ini` : manettes GameCube des joueurs 1 à `players`.
pub fn render_gcpad(current: Option<&[u8]>, players: u32) -> Render {
    let mut ini = parse(current)?;
    let mut changed = false;
    for p in 0..players {
        let section = format!("GCPad{}", p + 1);
        if has_device(&ini, &section) {
            continue;
        }
        ini.replace_section(&section, &gcpad_entries(p));
        changed = true;
    }
    Ok(changed.then(|| ini.to_bytes()))
}

/// `WiimoteNew.ini` : Wiimote émulée du joueur 1 seulement (une vraie Wiimote ou une Wiimote
/// désactivée, `Source` différent de 1, restent telles quelles).
pub fn render_wiimote(current: Option<&[u8]>) -> Render {
    let mut ini = parse(current)?;
    let section = "Wiimote1";
    if has_device(&ini, section) || ini.get(section, "Source").is_some_and(|s| s.trim() != "1") {
        return Ok(None);
    }
    ini.replace_section(section, &wiimote_entries(0));
    Ok(Some(ini.to_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(r: Render) -> String {
        String::from_utf8(r.unwrap().expect("modifié")).unwrap()
    }

    #[test]
    fn manette_gamecube_remplace_le_clavier_seulement() {
        let before = "[GCPad1]\nDevice = DInput/0/Keyboard Mouse\nButtons/A = `X`\nMain Stick/Modifier = `Shift`\n\n[GCPad2]\nDevice = SDL/0/DualSense Wireless Controller\nButtons/A = `Button S`\n";
        let out = text(render_gcpad(Some(before.as_bytes()), 2));
        assert!(out.starts_with("[GCPad1]\nDevice = XInput/0/Gamepad\nButtons/A = `Button A`\n"));
        assert!(!out.contains("`Shift`"));
        assert!(out.contains("Main Stick/Up = `Left Y+`\n"));
        assert!(out.contains("Triggers/L-Analog = `Trigger L`\n"));
        // section du joueur 2 réglée par le joueur : intacte
        assert!(out.ends_with("\n\n[GCPad2]\nDevice = SDL/0/DualSense Wireless Controller\nButtons/A = `Button S`\n"));
        // second lancement : rien
        assert_eq!(render_gcpad(Some(out.as_bytes()), 2).unwrap(), None);
    }

    #[test]
    fn fichier_absent_cree_avec_les_joueurs_demandes() {
        let out = text(render_gcpad(None, 2));
        assert!(out.starts_with("[GCPad1]\nDevice = XInput/0/Gamepad\n"));
        assert!(out.contains("\n\n[GCPad2]\nDevice = XInput/1/Gamepad\n"));
        assert!(!out.contains('\r'));
        let one = text(render_gcpad(None, 1));
        assert!(!one.contains("GCPad2"));
        assert_eq!(Ini::parse(one.as_bytes()).unwrap().entries("GCPad1").len(), gcpad_entries(0).len());
    }

    #[test]
    fn wiimote_emulee_avec_nunchuk() {
        let before = "[Wiimote1]\nDevice = DInput/0/Keyboard Mouse\nSource = 1\nButtons/A = `Click 0`\nExtension = Nunchuk\n[Wiimote2]\nSource = 0\n";
        let out = text(render_wiimote(Some(before.as_bytes())));
        assert!(out.contains("Device = XInput/0/Gamepad\nSource = 1\nButtons/A = `Button A`\n"));
        assert!(out.contains("IR/Up = `Right Y+`\n"));
        assert!(out.contains("Nunchuk/Stick/Up = `Left Y+`\n"));
        assert!(!out.contains("Click 0"));
        assert!(out.contains("[Wiimote2]\nSource = 0\n"));
        assert_eq!(render_wiimote(Some(out.as_bytes())).unwrap(), None);
        // vraie Wiimote choisie par le joueur : rien
        assert_eq!(render_wiimote(Some(b"[Wiimote1]\nSource = 2\n")).unwrap(), None);
        assert!(text(render_wiimote(None)).starts_with("[Wiimote1]\nDevice = XInput/0/Gamepad\n"));
    }
}
