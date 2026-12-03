//! Présence Discord (bureau seulement) : ce que l'utilisateur fait dans iBox, affiché sur son profil
//! Discord s'il l'a demandé (Paramètres › Système). iBox parle à l'application Discord ouverte sur le
//! même ordinateur (canal `discord-ipc-N`) : aucun serveur, aucun jeton. Discord fermé : rien ne se passe.
//!
//! L'interface décide du texte (`services/discord.ts`) ; ici, un seul fil garde la connexion, espace
//! les envois et se reconnecte si Discord redémarre. Couper le canal efface la présence.
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{Error, ErrorKind, Read, Result, Write};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Identifiant public de l'application « iBox » sur Discord (pas un secret).
const CLIENT_ID: &str = "1572108055414317147";
/// Discord accepte 5 changements par 20 s ; le dernier état demandé part toujours.
const SPACING: Duration = Duration::from_secs(4);
/// Même état renvoyé de temps en temps : découvre un Discord fermé, puis rouvert.
const REFRESH: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Activity {
    details: String,
    state: Option<String>,
    /// Début, en millisecondes depuis 1970 : Discord compte le temps écoulé.
    start: Option<u64>,
}

trait Pipe: Read + Write + Send {}
impl<T: Read + Write + Send> Pipe for T {}

/// Discord refuse un texte de moins de 2 ou de plus de 128 caractères.
fn text(raw: &str) -> Option<String> {
    let t: String = raw.trim().chars().take(128).collect();
    (t.chars().count() >= 2).then_some(t)
}

fn payload(a: &Activity, nonce: u64) -> Value {
    let mut activity = json!({
        "type": 0,
        "details": text(&a.details).unwrap_or_else(|| "Using iBox".into()),
        "assets": { "large_image": "logo", "large_text": "iBox" },
    });
    if let Some(s) = a.state.as_deref().and_then(text) {
        activity["state"] = json!(s);
    }
    if let Some(start) = a.start {
        activity["timestamps"] = json!({ "start": start });
    }
    json!({ "cmd": "SET_ACTIVITY", "nonce": nonce.to_string(), "args": { "pid": std::process::id(), "activity": activity } })
}

fn send(pipe: &mut dyn Pipe, op: u32, body: &[u8]) -> Result<()> {
    // une seule écriture : en-tête et contenu ne doivent pas être lus séparément
    let mut frame = Vec::with_capacity(8 + body.len());
    frame.extend_from_slice(&op.to_le_bytes());
    frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
    frame.extend_from_slice(body);
    pipe.write_all(&frame)?;
    pipe.flush()
}

/// Réponse suivante de Discord ; ses « ping » reçoivent leur « pong ».
fn receive(pipe: &mut dyn Pipe) -> Result<Value> {
    loop {
        let mut head = [0u8; 8];
        pipe.read_exact(&mut head)?;
        let op = u32::from_le_bytes([head[0], head[1], head[2], head[3]]);
        let len = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as usize;
        if len > 1 << 20 {
            return Err(Error::new(ErrorKind::InvalidData, "trame trop longue"));
        }
        let mut body = vec![0u8; len];
        pipe.read_exact(&mut body)?;
        match op {
            1 => return serde_json::from_slice(&body).map_err(|e| Error::new(ErrorKind::InvalidData, e)),
            3 => send(pipe, 4, &body)?,
            _ => return Err(Error::new(ErrorKind::ConnectionAborted, String::from_utf8_lossy(&body).into_owned())),
        }
    }
}

fn exchange(pipe: &mut dyn Pipe, op: u32, body: &Value) -> Result<Value> {
    send(pipe, op, body.to_string().as_bytes())?;
    receive(pipe)
}

#[cfg(windows)]
fn open() -> Option<Box<dyn Pipe>> {
    (0..10).find_map(|i| {
        let f = std::fs::OpenOptions::new().read(true).write(true).open(format!(r"\\.\pipe\discord-ipc-{i}")).ok()?;
        Some(Box::new(f) as Box<dyn Pipe>)
    })
}

/// Linux : Discord du système, en Flatpak (Steam Deck) ou en Snap.
#[cfg(not(windows))]
fn open() -> Option<Box<dyn Pipe>> {
    let base = std::env::var_os("XDG_RUNTIME_DIR").map_or_else(std::env::temp_dir, std::path::PathBuf::from);
    let dirs = ["", "app/com.discordapp.Discord", ".flatpak/com.discordapp.Discord/xdg-run", "snap.discord", "app/dev.vencord.Vesktop", ".flatpak/dev.vencord.Vesktop/xdg-run"];
    dirs.iter().flat_map(|d| (0..10).map(move |i| (d, i))).find_map(|(d, i)| {
        let s = std::os::unix::net::UnixStream::connect(base.join(d).join(format!("discord-ipc-{i}"))).ok()?;
        s.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
        s.set_write_timeout(Some(Duration::from_secs(5))).ok()?;
        Some(Box::new(s) as Box<dyn Pipe>)
    })
}

fn connect() -> Option<Box<dyn Pipe>> {
    let mut pipe = open()?;
    let ready = exchange(pipe.as_mut(), 0, &json!({ "v": 1, "client_id": CLIENT_ID })).ok()?;
    (ready["evt"] == "READY").then_some(pipe)
}

fn run(rx: Receiver<Option<Activity>>) {
    let mut wanted: Option<Activity> = None;
    let mut pipe: Option<Box<dyn Pipe>> = None;
    let mut nonce = 0u64;
    // une demande reçue pendant l'espacement attend d'être envoyée
    let mut due = false;
    loop {
        if !due {
            // rien à montrer : le fil dort jusqu'à la prochaine demande, sans aucun réveil
            let next = if wanted.is_none() { rx.recv().map_err(|_| RecvTimeoutError::Disconnected) } else { rx.recv_timeout(REFRESH) };
            match next {
                Ok(a) => wanted = a,
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
        due = false;
        let Some(activity) = wanted.as_ref() else {
            pipe = None;
            continue;
        };
        if pipe.is_none() {
            pipe = connect();
        }
        if let Some(p) = pipe.as_mut() {
            nonce += 1;
            if exchange(p.as_mut(), 1, &payload(activity, nonce)).is_err() {
                pipe = None;
            }
        }
        // écrans traversés à la suite : seul le dernier partira ; un retrait, lui, n'attend pas
        let until = Instant::now() + SPACING;
        while let Some(left) = until.checked_duration_since(Instant::now()) {
            match rx.recv_timeout(left) {
                Ok(a) => {
                    if a.is_none() {
                        pipe = None;
                    }
                    wanted = a;
                    due = true;
                }
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    }
}

static WORKER: OnceLock<Mutex<Sender<Option<Activity>>>> = OnceLock::new();

/// Présence à montrer, ou rien (réglage coupé, iBox caché). Le fil n'existe qu'à partir de la première.
#[tauri::command]
pub fn discord_presence(activity: Option<Activity>) {
    if activity.is_none() && WORKER.get().is_none() {
        return;
    }
    let tx = WORKER.get_or_init(|| {
        let (tx, rx) = channel();
        std::thread::spawn(move || run(rx));
        Mutex::new(tx)
    });
    if let Ok(tx) = tx.lock() {
        let _ = tx.send(activity);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    /// Faux Discord : réponses déjà écrites, envois d'iBox gardés.
    struct Fake {
        replies: Cursor<Vec<u8>>,
        sent: Vec<u8>,
    }
    impl Read for Fake {
        fn read(&mut self, buf: &mut [u8]) -> Result<usize> {
            self.replies.read(buf)
        }
    }
    impl Write for Fake {
        fn write(&mut self, buf: &[u8]) -> Result<usize> {
            self.sent.extend_from_slice(buf);
            Ok(buf.len())
        }
        fn flush(&mut self) -> Result<()> {
            Ok(())
        }
    }
    fn frame(op: u32, body: &str) -> Vec<u8> {
        [&op.to_le_bytes()[..], &(body.len() as u32).to_le_bytes()[..], body.as_bytes()].concat()
    }

    #[test]
    fn answers_pings_and_stops_on_close() {
        let mut p = Fake { replies: Cursor::new([frame(3, "x"), frame(1, r#"{"evt":"READY"}"#), frame(2, "bye")].concat()), sent: vec![] };
        assert_eq!(receive(&mut p).unwrap()["evt"], "READY");
        assert_eq!(p.sent, frame(4, "x"));
        assert!(receive(&mut p).is_err());
        assert!(receive(&mut p).is_err(), "canal coupé");
    }

    #[test]
    fn texts_fit_discord_limits() {
        let a = Activity { details: "é".repeat(300), state: Some(" ".into()), start: Some(5) };
        let v = payload(&a, 1)["args"]["activity"].clone();
        assert_eq!(v["details"].as_str().unwrap().chars().count(), 128);
        assert!(v.get("state").is_none());
        assert_eq!(v["timestamps"]["start"], 5);
    }

    /// Vrai Discord ouvert : `cargo test --lib discord::tests::live -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn live() {
        let mut p = connect().expect("Discord fermé ?");
        let a = Activity { details: "Browsing the home screen".into(), state: None, start: None };
        println!("{}", exchange(p.as_mut(), 1, &payload(&a, 1)).unwrap());
    }
}
