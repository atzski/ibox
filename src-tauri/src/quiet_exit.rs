//! Fermeture sans question : « Quitter le jeu » du menu en jeu (`ingame/`) demande à
//! l'émulateur de se fermer, et certains demandaient « Voulez-vous quitter maintenant ? »
//! (Azahar, 09/12/2026). Juste avant le lancement, iBox coupe cette confirmation dans la
//! configuration de l'émulateur. Même philosophie que les écrans (`dual_screen.rs`) : écriture
//! ciblée, copie de sûreté `<fichier>.ibox-avant-fermeture` avant la première modification,
//! fichier absent (émulateur jamais ouvert) laissé tel quel, et l'émulateur se lance comme avant
//! si rien ne peut être préparé. C'est un réglage de l'émulateur : il vaut aussi hors d'iBox.
//!
//! Réglages (code source des émulateurs, décembre 2026) :
//! - Azahar : `qt-config.ini`, `[UI] confirmClose` (+ `confirmClose\default=false`) ;
//! - Eden : `qt-config.ini`, `[UI] confirmStop` (0 toujours, 1 selon le jeu, 2 jamais) ;
//! - Dolphin : `Config/Dolphin.ini`, `[Interface] ConfirmStop` ;
//! - PCSX2 : `inis/PCSX2.ini`, `[UI] ConfirmShutdown` ;
//! - DuckStation : `settings.ini`, `[Main] ConfirmPowerOff`.
//!
//! RetroArch, melonDS et PPSSPP ne posent pas de question à la fermeture de leur fenêtre.

use crate::pads::{apply_file_as, Outcome, Render};
use crate::smartconfig::adapters::{self, Install};
use crate::smartconfig::ini::Ini;
use std::path::{Path, PathBuf};

pub const BACKUP_SUFFIX: &str = ".ibox-avant-fermeture";

/// Fichier (sous le dossier de configuration) et réglages à écrire.
fn spec(profile_id: &str) -> Option<(&'static [&'static str], &'static [(&'static str, &'static str, &'static str)])> {
    Some(match profile_id {
        "azahar" => (&["qt-config.ini"], &[("UI", "confirmClose\\default", "false"), ("UI", "confirmClose", "false")]),
        "eden" => (&["qt-config.ini"], &[("UI", "confirmStop\\default", "false"), ("UI", "confirmStop", "2")]),
        "dolphin" => (&["Config", "Dolphin.ini"], &[("Interface", "ConfirmStop", "False")]),
        "pcsx2" => (&["inis", "PCSX2.ini"], &[("UI", "ConfirmShutdown", "false")]),
        "duckstation" => (&["settings.ini"], &[("Main", "ConfirmPowerOff", "false")]),
        _ => return None,
    })
}

/// Coupe la confirmation de fermeture de l'émulateur. N'échoue jamais.
pub fn prepare(profile_id: &str, exe: &Path) -> Outcome {
    let Some((file, settings)) = spec(profile_id) else {
        return Outcome::Skipped(format!("{profile_id} : pas de question à la fermeture connue"));
    };
    let Some(adapter) = adapters::by_id(profile_id) else {
        return Outcome::Skipped(format!("{profile_id} : adaptateur absent"));
    };
    let install = Install { profile_id: profile_id.into(), exe: exe.to_path_buf(), version: None, core: None };
    match crate::smartconfig::platform::locate(adapter.as_ref(), &install) {
        Ok(loc) => {
            let path = file.iter().fold(loc.config_root, |p: PathBuf, part| p.join(part));
            apply_file_as(&path, BACKUP_SUFFIX, |cur| render(cur, settings))
        }
        Err(e) => Outcome::Skipped(e),
    }
}

/// Le fichier avec la confirmation coupée ; rien à écrire si elle l'est déjà. Un fichier absent
/// n'est pas créé : l'émulateur repartirait de ses réglages d'usine.
fn render(current: Option<&[u8]>, settings: &[(&str, &str, &str)]) -> Render {
    let mut ini = Ini::parse(current.ok_or("configuration absente (émulateur jamais ouvert)")?)?;
    if settings.iter().all(|(s, k, v)| ini.get(s, k).is_some_and(|cur| cur.eq_ignore_ascii_case(v))) {
        return Ok(None);
    }
    for (s, k, v) in settings {
        ini.set(s, k, v);
    }
    Ok(Some(ini.to_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn after(profile: &str, before: &str) -> Ini {
        let (_, settings) = spec(profile).unwrap();
        Ini::parse(&render(Some(before.as_bytes()), settings).unwrap().unwrap()).unwrap()
    }

    #[test]
    fn azahar_et_eden_ne_demandent_plus() {
        let az = after("azahar", "[UI]\r\nconfirmClose\\default=true\r\nconfirmClose=true\r\ntheme=default\r\n");
        assert_eq!(az.get("UI", "confirmClose").as_deref(), Some("false"));
        assert_eq!(az.get("UI", "confirmClose\\default").as_deref(), Some("false"));
        assert_eq!(az.get("UI", "theme").as_deref(), Some("default"));
        let eden = after("eden", "[UI]\r\nconfirmStop\\default=true\r\nconfirmStop=0\r\n");
        assert_eq!(eden.get("UI", "confirmStop").as_deref(), Some("2"));
    }

    #[test]
    fn dolphin_pcsx2_duckstation() {
        let d = after("dolphin", "[Interface]\nConfirmStop = True\nLanguage = fr\n");
        assert_eq!(d.get("Interface", "ConfirmStop").as_deref(), Some("False"));
        assert_eq!(d.get("Interface", "Language").as_deref(), Some("fr"));
        assert_eq!(after("pcsx2", "[UI]\nConfirmShutdown = true\n").get("UI", "ConfirmShutdown").as_deref(), Some("false"));
        // réglage jamais écrit par l'émulateur : ajouté dans sa section
        assert_eq!(after("duckstation", "[Main]\nSettingsVersion = 3\n").get("Main", "ConfirmPowerOff").as_deref(), Some("false"));
    }

    #[test]
    fn deja_coupee_ou_fichier_absent() {
        let (_, settings) = spec("pcsx2").unwrap();
        assert_eq!(render(Some(b"[UI]\nConfirmShutdown = false\n"), settings), Ok(None));
        assert!(render(None, settings).is_err());
        assert!(spec("retroarch").is_none());
        assert!(matches!(prepare("retroarch", Path::new("x")), Outcome::Skipped(_)));
    }
}
