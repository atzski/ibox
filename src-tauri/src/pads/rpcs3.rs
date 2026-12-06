//! RPCS3 : sans fichier de manettes, le joueur 1 est au clavier (`cfg_input::load` →
//! `pad_handler::keyboard`), les autres sans manette. iBox passe le joueur au gestionnaire XInput
//! dans `config/input_configs/global/Default.yml` (`get_input_config_dir`, configuration
//! `Default`) : `Handler: XInput`, `Device: XInput Pad #N` (numéro à partir de 1,
//! `xinput_pad_handler::GetDeviceNumber`), commandes de `init_config` écrites en clair.
//!
//! Un joueur dont le gestionnaire n'est ni `Keyboard` ni `Null` a été réglé par le joueur (ou
//! par iBox) : jamais touché. Une configuration active autre que `Default`
//! (`active_input_configurations.yml`) est laissée à son propriétaire.

use super::Render;

/// Commandes de la manette PS3 → noms XInput de RPCS3 (valeurs par défaut de `init_config`).
const CONFIG: &[(&str, &str)] = &[
    ("Left Stick Left", "LS X-"),
    ("Left Stick Down", "LS Y-"),
    ("Left Stick Right", "LS X+"),
    ("Left Stick Up", "LS Y+"),
    ("Right Stick Left", "RS X-"),
    ("Right Stick Down", "RS Y-"),
    ("Right Stick Right", "RS X+"),
    ("Right Stick Up", "RS Y+"),
    ("Start", "Start"),
    ("Select", "Back"),
    ("PS Button", "Guide"),
    ("Square", "X"),
    ("Cross", "A"),
    ("Circle", "B"),
    ("Triangle", "Y"),
    ("Left", "Left"),
    ("Down", "Down"),
    ("Right", "Right"),
    ("Up", "Up"),
    ("R1", "RB"),
    ("R2", "RT"),
    ("R3", "RS"),
    ("L1", "LB"),
    ("L2", "LT"),
    ("L3", "LS"),
];

fn block(player: u32) -> Vec<String> {
    let mut v = vec![format!("Player {player} Input:"), "  Handler: XInput".into(), format!("  Device: XInput Pad #{player}"), "  Config:".into()];
    v.extend(CONFIG.iter().map(|(k, x)| format!("    {k}: {x}")));
    v.push("  Buddy Device: \"\"".into());
    v
}

fn unquote(s: &str) -> &str {
    let s = s.trim();
    s.strip_prefix('"').and_then(|r| r.strip_suffix('"')).unwrap_or(s)
}

/// La configuration globale utilisée est bien `Default` (fichier absent : oui).
pub fn uses_default_config(active: Option<&[u8]>) -> bool {
    let Some(text) = active.and_then(|b| std::str::from_utf8(b).ok()) else { return true };
    text.lines().filter_map(|l| l.trim().strip_prefix("global:")).all(|v| unquote(v) == "Default" || unquote(v).is_empty())
}

/// `Default.yml` avec les joueurs 1 à `players` sur leur manette XInput.
pub fn render(current: Option<&[u8]>, players: u32) -> Render {
    let text = match current {
        Some(b) => std::str::from_utf8(b).map_err(|_| "Default.yml illisible (encodage)".to_string())?,
        None => "",
    };
    let crlf = text.contains("\r\n");
    let mut lines: Vec<String> = text.lines().map(str::to_string).collect();
    let mut changed = false;
    for player in 1..=players {
        let head = format!("Player {player} Input:");
        match lines.iter().position(|l| l.trim_end() == head) {
            Some(a) => {
                let b = lines[a + 1..].iter().position(|l| !l.is_empty() && !l.starts_with(' ')).map(|i| a + 1 + i).unwrap_or(lines.len());
                let handler = lines[a + 1..b].iter().find_map(|l| l.strip_prefix("  Handler:")).map(unquote).unwrap_or_default().to_string();
                if !(handler.is_empty() || handler == "Keyboard" || handler == "Null") {
                    continue;
                }
                lines.splice(a..b, block(player));
            }
            None => lines.extend(block(player)),
        }
        changed = true;
    }
    if !changed {
        return Ok(None);
    }
    let nl = if crlf { "\r\n" } else { "\n" };
    let mut out = lines.join(nl);
    out.push_str(nl);
    Ok(Some(out.into_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(r: Render) -> String {
        String::from_utf8(r.unwrap().expect("modifié")).unwrap()
    }

    #[test]
    fn clavier_remplace_par_xinput_autres_joueurs_intacts() {
        let before = "Player 1 Input:\n  Handler: Keyboard\n  Device: Keyboard\n  Config:\n    Left Stick Left: A\n    Cross: X\n  Buddy Device: \"\"\nPlayer 2 Input:\n  Handler: DualSense\n  Device: DualSense Pad #1\n  Config:\n    Cross: Cross\nPlayer 3 Input:\n  Handler: \"Null\"\n";
        let out = text(render(Some(before.as_bytes()), 2));
        assert!(out.starts_with("Player 1 Input:\n  Handler: XInput\n  Device: XInput Pad #1\n  Config:\n    Left Stick Left: LS X-\n"));
        assert!(out.contains("    Cross: A\n"));
        assert!(!out.contains("Left Stick Left: A\n"));
        // joueur 2 réglé par le joueur (DualSense) : intact ; joueur 3 inchangé
        assert!(out.contains("Player 2 Input:\n  Handler: DualSense\n  Device: DualSense Pad #1\n  Config:\n    Cross: Cross\nPlayer 3 Input:\n  Handler: \"Null\"\n"));
        assert_eq!(render(Some(out.as_bytes()), 2).unwrap(), None);
    }

    #[test]
    fn fichier_absent_et_joueur_2() {
        let out = text(render(None, 2));
        assert!(out.starts_with("Player 1 Input:\n  Handler: XInput\n"));
        assert!(out.contains("Player 2 Input:\n  Handler: XInput\n  Device: XInput Pad #2\n"));
        assert_eq!(out.matches("Buddy Device").count(), 2);
        // CRLF conservé
        let crlf = text(render(Some(b"Player 1 Input:\r\n  Handler: Null\r\n"), 1));
        assert!(crlf.starts_with("Player 1 Input:\r\n  Handler: XInput\r\n"));
        assert!(crlf.ends_with("  Buddy Device: \"\"\r\n"));
    }

    #[test]
    fn configuration_active_personnalisee() {
        assert!(uses_default_config(None));
        assert!(uses_default_config(Some(b"Active Configurations:\n  global: Default\n")));
        assert!(!uses_default_config(Some(b"Active Configurations:\n  global: \"Salon\"\n")));
        assert!(uses_default_config(Some(b"Active Configurations:\n  BLUS30443: Course\n")));
    }
}
