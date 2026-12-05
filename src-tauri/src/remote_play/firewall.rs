//! Pare-feu Windows et Remote Play : détecter une règle qui bloque iBox, et l'autoriser en un clic.
//!
//! La première fois qu'iBox ouvre une socket, Windows demande s'il faut l'autoriser. « Annuler »
//! enregistre une règle **de blocage** pour `iBox.exe`, et un blocage l'emporte toujours sur une
//! autorisation. La connexion directe échoue ensuite sans autre explication. Lecture des règles :
//! module NetSecurity de PowerShell, sans droits d'administrateur. Correction : une seule invite de
//! Windows (UAC), qui retire les blocages visant iBox et ajoute une autorisation entrante.

use serde::Serialize;

/// Nom de la règle ajoutée par iBox (remplacée à chaque correction, jamais en double).
pub const RULE_NAME: &str = "iBox (Remote Play)";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FirewallStatus {
    /// Vérification possible (Windows, module NetSecurity présent).
    pub checked: bool,
    /// Règles actives qui bloquent iBox (entrée ou sortie).
    pub blocked: u32,
    /// Règles actives qui autorisent iBox en entrée.
    pub allowed: u32,
}

/// Chaîne PowerShell entre apostrophes.
fn quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// Script de lecture : nombre de règles actives de blocage et d'autorisation visant `program`.
pub fn status_script(program: &str) -> String {
    format!(
        "$ErrorActionPreference='SilentlyContinue';$r=@(Get-NetFirewallApplicationFilter -Program {} | Get-NetFirewallRule | Where-Object {{ $_.Enabled -eq 'True' }});\
         [pscustomobject]@{{blocked=@($r|Where-Object {{ $_.Action -eq 'Block' }}).Count;allowed=@($r|Where-Object {{ $_.Action -eq 'Allow' -and $_.Direction -eq 'Inbound' }}).Count}}|ConvertTo-Json -Compress",
        quote(program)
    )
}

/// Script de correction (lancé en administrateur) : retire les blocages visant `program`, remplace
/// la règle d'iBox par une autorisation entrante sur tous les profils réseau.
pub fn allow_script(program: &str) -> String {
    let p = quote(program);
    let name = quote(RULE_NAME);
    format!(
        "$ErrorActionPreference='SilentlyContinue';\
         Get-NetFirewallApplicationFilter -Program {p} | Get-NetFirewallRule | Where-Object {{ $_.Action -eq 'Block' }} | Remove-NetFirewallRule;\
         Get-NetFirewallRule -DisplayName {name} | Remove-NetFirewallRule;\
         $ErrorActionPreference='Stop';\
         New-NetFirewallRule -DisplayName {name} -Direction Inbound -Program {p} -Action Allow -Profile Any | Out-Null"
    )
}

/// Script encodé pour `-EncodedCommand` (UTF-16LE en base64) : aucun souci de guillemets.
pub fn encoded(script: &str) -> String {
    use base64::Engine;
    let bytes: Vec<u8> = script.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

#[cfg(windows)]
fn powershell(args: &[&str]) -> Result<std::process::Output, String> {
    use std::os::windows::process::CommandExt;
    std::process::Command::new(crate::shell::windows_tool(r"System32\WindowsPowerShell\v1.0\powershell.exe"))
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"])
        .args(args)
        .creation_flags(0x08000000)
        .output()
        .map_err(|e| e.to_string())
}

#[cfg(windows)]
fn program() -> Result<String, String> {
    std::env::current_exe().map(|p| p.display().to_string()).map_err(|e| e.to_string())
}

#[cfg(windows)]
pub fn status() -> FirewallStatus {
    let Ok(program) = program() else { return FirewallStatus::default() };
    let Ok(out) = powershell(&["-EncodedCommand", &encoded(&status_script(&program))]) else { return FirewallStatus::default() };
    #[derive(serde::Deserialize)]
    struct Counts {
        blocked: u32,
        allowed: u32,
    }
    match serde_json::from_slice::<Counts>(String::from_utf8_lossy(&out.stdout).trim().as_bytes()) {
        Ok(c) => FirewallStatus { checked: true, blocked: c.blocked, allowed: c.allowed },
        Err(_) => FirewallStatus::default(),
    }
}

#[cfg(not(windows))]
pub fn status() -> FirewallStatus {
    FirewallStatus::default()
}

/// Invite de Windows (accord de l'utilisateur), puis nouvel état. Bloquant.
#[cfg(windows)]
pub fn allow() -> Result<FirewallStatus, String> {
    let program = program()?;
    let outer = format!(
        "$p = Start-Process -FilePath {} -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','{}'; exit $p.ExitCode",
        quote(&crate::shell::windows_tool(r"System32\WindowsPowerShell\v1.0\powershell.exe").display().to_string()),
        encoded(&allow_script(&program))
    );
    let out = powershell(&["-Command", &outer])?;
    let err = String::from_utf8_lossy(&out.stderr).to_lowercase();
    if err.contains("cancel") || err.contains("annul") {
        return Err("autorisation refusée dans l'invite de Windows".into());
    }
    let after = status();
    if after.checked && after.blocked == 0 && after.allowed > 0 {
        Ok(after)
    } else if !out.status.success() {
        Err(format!("le pare-feu n'a pas pu être modifié (code {})", out.status.code().unwrap_or(-1)))
    } else {
        Ok(after)
    }
}

#[cfg(not(windows))]
pub fn allow() -> Result<FirewallStatus, String> {
    Err("réglage propre à Windows".into())
}

#[tauri::command]
pub async fn remote_play_firewall_status() -> FirewallStatus {
    tauri::async_runtime::spawn_blocking(status).await.unwrap_or_default()
}

#[tauri::command]
pub async fn remote_play_firewall_allow() -> Result<FirewallStatus, String> {
    tauri::async_runtime::spawn_blocking(allow).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scripts_proteges_des_apostrophes() {
        let s = allow_script(r"C:\Users\O'Neil\AppData\Local\iBox\ibox.exe");
        assert!(s.contains(r"'C:\Users\O''Neil\AppData\Local\iBox\ibox.exe'"));
        assert!(s.contains("Remove-NetFirewallRule"));
        assert!(s.contains("-Direction Inbound"));
        assert!(status_script("C:\\x.exe").contains("ConvertTo-Json"));
    }

    #[test]
    fn encodage_utf16_base64() {
        // « ab » en UTF-16LE : 61 00 62 00
        assert_eq!(encoded("ab"), "YQBiAA==");
    }

    /// Lecture réelle des règles de ce PC (aucune modification).
    /// `cargo test --lib remote_play::firewall::tests::etat_reel -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn etat_reel() {
        println!("{:?}", status());
    }
}
