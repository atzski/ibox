//! États de RetroArch depuis le menu en jeu (« Sauvegarder l'état », « Charger l'état »).
//!
//! Pour une partie lancée par iBox, RetroArch ouvre ses commandes réseau (`network_cmd_enable`,
//! UDP en local) sur un port libre, posées par `--appendconfig` et remises après la partie
//! (`launcher/retroarch_cfg.rs`, même mécanisme que le Network RetroPad). Commandes utilisées :
//! `SAVE_STATE`, `LOAD_STATE` (emplacement d'état choisi dans RetroArch) et `GET_STATUS`, dont la
//! réponse prouve que les commandes envoyées avant ont été traitées (file lue dans l'ordre).

use crate::launcher::retroarch_cfg;
use std::net::UdpSocket;
use std::path::Path;
use std::time::Duration;

/// Partie préparée : port ouvert, et clés de `retroarch.cfg` à remettre à la fin.
pub struct Prepared {
    pub port: u16,
    cfg: retroarch_cfg::Prepared,
}

pub fn settings(port: u16) -> retroarch_cfg::Settings {
    vec![("network_cmd_enable".into(), "true".into()), ("network_cmd_port".into(), port.to_string())]
}

/// Commandes réseau ouvertes pour cette partie. None : configuration réglée par le joueur
/// (`-c`, appendconfig à lui), aucun port libre, ou fichier impossible à écrire.
pub fn prepare(exe: &Path, args: &mut Vec<String>) -> Option<Prepared> {
    if retroarch_cfg::custom_config(args) {
        return None;
    }
    let port = UdpSocket::bind(("127.0.0.1", 0)).ok()?.local_addr().ok()?.port();
    let cfg = retroarch_cfg::prepare(exe, args, &retroarch_cfg::scratch_dir(exe), "ibox-ingame-menu.cfg", "etats du menu en jeu", &settings(port))?;
    Some(Prepared { port, cfg })
}

pub fn finish(prepared: Prepared) {
    retroarch_cfg::finish(prepared.cfg);
}

fn socket() -> Result<UdpSocket, String> {
    let s = UdpSocket::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
    s.set_read_timeout(Some(Duration::from_millis(1500))).map_err(|e| e.to_string())?;
    Ok(s)
}

/// Envoie une commande sans attendre de réponse.
pub fn command(port: u16, cmd: &str) -> Result<(), String> {
    socket()?.send_to(cmd.as_bytes(), ("127.0.0.1", port)).map(|_| ()).map_err(|e| e.to_string())
}

/// `GET_STATUS` : RetroArch répond une fois les commandes précédentes traitées.
fn sync(s: &UdpSocket, port: u16) -> Result<String, String> {
    s.send_to(b"GET_STATUS", ("127.0.0.1", port)).map_err(|e| e.to_string())?;
    let mut buf = [0u8; 4096];
    let (n, _) = s.recv_from(&mut buf).map_err(|_| "RetroArch ne répond pas".to_string())?;
    Ok(String::from_utf8_lossy(&buf[..n]).into_owned())
}

/// Sauvegarde dans l'emplacement d'état courant. Le jeu doit tourner (dégelé) pendant l'appel.
pub fn save_state(port: u16) -> Result<(), String> {
    let s = socket()?;
    // RetroArch vivant et un jeu chargé, avant de demander quoi que ce soit
    let status = sync(&s, port)?;
    if status.contains("CONTENTLESS") {
        return Err("aucun jeu chargé dans RetroArch".into());
    }
    s.send_to(b"SAVE_STATE", ("127.0.0.1", port)).map_err(|e| e.to_string())?;
    sync(&s, port)?;
    // l'état est pris ; son écriture sur disque se fait dans une tâche de RetroArch
    std::thread::sleep(Duration::from_millis(300));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reglages_poses_pour_la_partie() {
        assert_eq!(settings(55400), vec![("network_cmd_enable".to_string(), "true".to_string()), ("network_cmd_port".to_string(), "55400".to_string())]);
    }

    #[test]
    fn sauvegarde_avec_un_faux_retroarch() {
        let fake = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        let port = fake.local_addr().unwrap().port();
        let seen = std::thread::spawn(move || {
            let mut got = Vec::new();
            let mut buf = [0u8; 256];
            for _ in 0..3 {
                let (n, from) = fake.recv_from(&mut buf).unwrap();
                let cmd = String::from_utf8_lossy(&buf[..n]).into_owned();
                if cmd == "GET_STATUS" {
                    fake.send_to(b"GET_STATUS PLAYING snes,Mario,crc32=1234", from).unwrap();
                }
                got.push(cmd);
            }
            got
        });
        save_state(port).unwrap();
        assert_eq!(seen.join().unwrap(), vec!["GET_STATUS", "SAVE_STATE", "GET_STATUS"]);
    }

    #[test]
    fn retroarch_muet() {
        let silent = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        let port = silent.local_addr().unwrap().port();
        assert!(save_state(port).is_err());
    }
}
