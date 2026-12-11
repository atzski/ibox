//! Banc d'essai du jeu en ligne sur un seul PC (`docs/online-multiplayer/BANC.md`).
//!
//! Vrai iNetbox et vrai iRelay lancés en local par `scripts/banc-online/serveur.ts` (Node), comptes
//! de test `banc1` et `banc2` (amis) et `banc3` (inconnu). Chaque compte est un client iBox simulé au
//! niveau Rust : même code client que l'iBox (`NetApi`, `ticket`, `relay_*`, `psp_tunnel`), seules
//! les fenêtres et les émulateurs manquent. Sauté si `services/inetbox/node_modules` manque
//! (`npm ci` dans `services/inetbox`).
//!
//! `BANC_VERBEUX=1` imprime chaque étape (`cargo test --lib netplay::banc_tests -- --nocapture`).

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpStream, UdpSocket};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::remote_play::online::api::Api as RpApi;
use crate::remote_play::signaling::identity::DeviceKey;
use crate::remote_play::signaling::pinning::{Pins, Trust};

use super::adhoc;
use super::api::{Lobbies, MeUpdate, NetApi, Opening};
use super::compat;
use super::lan;
use super::ppsspp;
use super::profiles::{GameProfile, Support};
use super::psp_tunnel::{self, Ports};
use super::relay_api::{self, RelayApiError};
use super::relay_bridge;
use super::relay_link::{RelayEvent, RelayLink, Transport, Via};
use super::session::now_ms;
use super::ticket;
use super::tunnel::{self, TunnelEvent};
use super::types::{
    Code, Engine, GameRef, LobbyState, LobbyStateKind, Manifest, Phase, Role, Ticket, TicketCore, TicketGame, Visibility, FORMAT_VERSION, TICKET_KIND,
};

fn say(text: &str) {
    if std::env::var_os("BANC_VERBEUX").is_some() {
        eprintln!("[banc] {text}");
    }
}

/// iNetbox et iRelay locaux ; arrêtés à la fin de l'essai (fermeture de l'entrée standard).
struct Bench {
    child: Child,
    base: String,
    accounts: Vec<Account>,
}

#[derive(Clone)]
struct Account {
    id: String,
    token: String,
}

impl Drop for Bench {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let end = Instant::now() + Duration::from_secs(3);
        while Instant::now() < end {
            if let Ok(Some(_)) = self.child.try_wait() {
                return;
            }
            thread::sleep(Duration::from_millis(50));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Bench {
    fn start(with_relay: bool) -> Option<Bench> {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../services/inetbox");
        if !dir.join("node_modules/tsx").exists() {
            eprintln!("banc en ligne sauté : services/inetbox/node_modules absent (npm ci)");
            return None;
        }
        let mut args = vec!["--import", "tsx", "../../scripts/banc-online/serveur.ts", "--comptes", "3"];
        if !with_relay {
            args.push("--sans-relais");
        }
        let mut child = Command::new("node").args(&args).current_dir(&dir).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
        let out = child.stdout.take()?;
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let mut line = String::new();
            let _ = BufReader::new(out).read_line(&mut line);
            let _ = tx.send(line);
        });
        let line = rx.recv_timeout(Duration::from_secs(60)).ok()?;
        let v: Value = serde_json::from_str(&line).ok()?;
        let accounts = v["accounts"].as_array()?.iter().map(|a| Account { id: a["id"].as_str().unwrap().into(), token: a["token"].as_str().unwrap().into() }).collect();
        say(&format!("iNetbox local {} ; relais {}", v["base"], v["relay"]));
        Some(Bench { child, base: v["base"].as_str()?.to_string(), accounts })
    }

    fn api(&self, n: usize) -> NetApi {
        NetApi::new(&self.base, self.accounts[n].token.clone()).unwrap()
    }

    fn rp(&self, n: usize) -> RpApi {
        RpApi::new(&self.base, self.accounts[n].token.clone()).unwrap()
    }

    fn id(&self, n: usize) -> &str {
        &self.accounts[n].id
    }
}

fn fixture(name: &str) -> Manifest {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("../docs/online-multiplayer/fixtures/{name}.json"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn snes() -> GameRef {
    GameRef { platform_id: "snes".into(), title: "Banc (homebrew)".into() }
}

fn psp() -> GameRef {
    GameRef { platform_id: "psp".into(), title: "Banc PSP (homebrew)".into() }
}

fn profile() -> GameProfile {
    GameProfile { netplay: Support::Ok, max_players: 2, cores: Vec::new(), note: None }
}

/// Ticket que l'hôte signe à « Lancer », comme `session::start` (sans porte ni relais libretro).
fn host_ticket(state: &LobbyState, device: &str, manifest: &Manifest) -> Ticket {
    let now = now_ms();
    Ticket {
        v: FORMAT_VERSION,
        kind: TICKET_KIND.into(),
        lobby_id: state.id.clone(),
        host_account_id: state.host_id.clone(),
        host_device_id: device.into(),
        issued_at: now,
        expires_at: now + 10 * 60 * 1000,
        engine: manifest.engine,
        dolphin: None,
        ppsspp: manifest.ppsspp.clone(),
        emu: None,
        lan: false,
        game: TicketGame { platform_id: state.game.platform_id.clone(), title: state.game.title.clone(), fingerprint: manifest.game.fingerprint.clone().unwrap() },
        core: TicketCore { file: manifest.core.file.clone(), name: manifest.core.name.clone(), version: manifest.core.version.clone() },
        retroarch: manifest.retroarch.clone().unwrap_or_default(),
        max_players: state.max_players,
        password: "YmFuYy1vbmxpbmU".into(),
        probe_token: "AAAAAAAAAAAAAAAAAAAAAA".into(),
        direct: vec!["127.0.0.1:55435".into()],
        relay: None,
        ice: None,
    }
}

/// Clé d'appareil déclarée sur iNetbox, comme au premier lancement de Remote Play.
fn device(bench: &Bench, n: usize, seed: u8) -> (DeviceKey, String) {
    let key = DeviceKey::from_seed(&[seed; 32]);
    let id = bench.rp(n).register_device(&key, bench.id(n), &format!("PC banc {}", n + 1)).unwrap();
    (key, id)
}

/// Long-poll jusqu'à ce que `ok` soit vrai (comme la boucle de `session.rs`).
fn wait_state(api: &NetApi, lobby: &str, mut ok: impl FnMut(&LobbyState) -> bool) -> LobbyState {
    let end = Instant::now() + Duration::from_secs(20);
    let mut since = 0;
    loop {
        let s = api.poll(lobby, since, 2).unwrap();
        if ok(&s) {
            return s;
        }
        assert!(Instant::now() < end, "état du salon attendu pas venu (rév. {})", s.rev);
        since = s.rev;
    }
}

/// Scénario 1 : salon entre amis, invitation, entrée, poignée de main (manifestes, ticket signé
/// vérifié par l'invité contre la clé d'appareil de l'hôte relevée sur iNetbox), passage en jeu.
#[test]
fn banc_salon_entre_amis_et_poignee_de_main() {
    let Some(bench) = Bench::start(true) else { return };
    let (host, guest) = (bench.api(0), bench.api(1));
    let (key, device_id) = device(&bench, 0, 11);
    let manifest = fixture("manifest-host");

    let created = host.create(&snes(), 2, &manifest, &Opening::default()).unwrap();
    assert_eq!((created.state, created.members.len()), (LobbyStateKind::Waiting, 1));
    say(&format!("salon {} créé par banc1", created.id));
    host.invite(&created.id, bench.id(1)).unwrap();
    let invites = guest.invites().unwrap();
    assert_eq!(invites.iter().filter(|i| i.lobby_id == created.id).count(), 1, "invitation reçue");

    // invité : entre sans manifeste (vérification en cours), puis publie le sien une fois comparé
    let joined = guest.join(&created.id, None, Role::Play, None).unwrap();
    let host_manifest = joined.members.iter().find(|m| m.account_id == joined.host_id).and_then(|m| m.manifest.clone()).expect("manifeste de l'hôte visible");
    let mine = fixture("manifest-host");
    assert!(compat::evaluate(&host_manifest, &mine, &profile()).is_empty(), "mêmes versions : aucun problème");
    guest.update_me(&created.id, &MeUpdate { manifest: Some(mine), role: None, phase: Some(Phase::Ready), problem: Some(None) }).unwrap();
    wait_state(&host, &created.id, |s| s.members.iter().any(|m| m.account_id == bench.id(1) && m.phase == Phase::Ready));
    say("invité prêt, vu par l'hôte");

    // hôte : ticket signé, salon lancé
    let t = host_ticket(&created, &device_id, &manifest);
    let started = host.start(&created.id, &ticket::seal(&t, &device_id, &key)).unwrap();
    assert_eq!(started.state, LobbyStateKind::Playing);

    // invité : ticket relu, vérifié (signature, salon, hôte), clé épinglée au premier contact
    let seen = wait_state(&guest, &created.id, |s| s.ticket.is_some());
    let devices = guest.friend_devices(&seen.host_id).unwrap();
    let mut pins = Pins::in_memory();
    let (opened, trust) = ticket::open(seen.ticket.as_ref().unwrap(), &seen, &devices, &mut pins, now_ms()).expect("ticket accepté");
    assert_eq!((opened.lobby_id.as_str(), trust), (created.id.as_str(), Trust::FirstContact));
    // relu une deuxième fois : clé connue
    assert!(matches!(ticket::open(seen.ticket.as_ref().unwrap(), &seen, &devices, &mut pins, now_ms()).unwrap().1, Trust::Known { .. }));
    say("poignée de main : ticket vérifié, clé épinglée");

    // ticket falsifié (corps modifié) : refusé
    let mut forged = seen.ticket.clone().unwrap();
    forged.body = forged.body.replace("127.0.0.1:55435", "203.0.113.9:55435");
    assert_eq!(ticket::open(&forged, &seen, &devices, &mut Pins::in_memory(), now_ms()).unwrap_err().code, Code::TicketInvalid);

    // invité en jeu, l'hôte le voit connecté ; fin de partie et fermeture
    guest.update_me(&created.id, &MeUpdate { manifest: None, role: None, phase: Some(Phase::Playing), problem: None }).unwrap();
    host.connections(&created.id, &[bench.id(1).to_string()]).unwrap();
    let s = wait_state(&guest, &created.id, |s| s.members.iter().any(|m| m.account_id == bench.id(1) && m.connected));
    assert_eq!(s.state, LobbyStateKind::Playing);
    host.stop(&created.id).unwrap();
    host.close(&created.id).unwrap();
    let gone = guest.poll(&created.id, 0, 0);
    assert!(gone.is_err() || gone.unwrap().state == LobbyStateKind::Closed, "salon fermé pour l'invité");
}

/// Scénario 1 bis : salon public rejoint par un inconnu (`banc3`), puis vérification du ticket.
/// La route des amis (`friend_devices`) lui est fermée ; il relève les appareils de l'hôte par celle du
/// salon (`host_devices`), comme `session::guest_launch` (bogue B1 du banc, corrigé).
#[test]
fn banc_salon_public_rejoint_par_un_inconnu() {
    let Some(bench) = Bench::start(true) else { return };
    let (host, stranger) = (bench.api(0), bench.api(2));
    let (key, device_id) = device(&bench, 0, 12);
    let manifest = fixture("manifest-host");
    let open = Opening { visibility: Visibility::Public, name: Some("Banc public".into()), ..Opening::default() };
    let created = host.create(&snes(), 2, &manifest, &open).unwrap();
    let rooms = stranger.rooms().unwrap();
    assert!(rooms.iter().any(|r| r.id == created.id), "salon public listé pour un inconnu");
    stranger.join(&created.id, Some(&manifest), Role::Play, None).unwrap();
    // une adresse directe dans le ticket d'un salon public est refusée par iNetbox (§17)
    let t = host_ticket(&created, &device_id, &manifest);
    assert_eq!(host.start(&created.id, &ticket::seal(&t, &device_id, &key)).unwrap_err().code, "DIRECT_FORBIDDEN");
    let t = Ticket { direct: Vec::new(), ..t };
    host.start(&created.id, &ticket::seal(&t, &device_id, &key)).unwrap();
    let seen = wait_state(&stranger, &created.id, |s| s.ticket.is_some());
    // le ticket d'un salon public ne doit porter aucune adresse directe (§17) : c'est à l'hôte de
    // les vider (session::start) ; ici on regarde seulement ce que l'invité peut vérifier
    assert_eq!(stranger.friend_devices(&seen.host_id).unwrap_err().code, "NOT_FOUND", "route des amis fermée à l'inconnu");
    let devices = stranger.host_devices(&created.id, &seen.host_id).expect("appareils de l'hôte relevés par un membre inconnu");
    let (opened, trust) = ticket::open(seen.ticket.as_ref().unwrap(), &seen, &devices, &mut Pins::in_memory(), now_ms()).expect("ticket accepté");
    assert_eq!((opened.lobby_id.as_str(), trust), (created.id.as_str(), Trust::FirstContact));
    // hors du salon : rien
    assert!(bench.api(1).host_devices(&created.id, &seen.host_id).is_err(), "non-membre refusé");
    say("salon public : ticket vérifié par un inconnu");
    host.close(&created.id).unwrap();
}

/// Scénario 3 : relais iRelay forcé (UDP, puis WebSocket), tickets demandés à iNetbox pour un vrai
/// salon, faux émulateurs en UDP local de part et d'autre (forme d'ENet : Flycast, melonDS…).
#[test]
fn banc_relais_force() {
    let Some(bench) = Bench::start(true) else { return };
    let (host, guest) = (bench.api(0), bench.api(1));
    let mut manifest = fixture("manifest-flycast");
    manifest.os = fixture("manifest-host").os;
    let created = host.create(&GameRef { platform_id: "dreamcast".into(), title: "Banc DC".into() }, 2, &manifest, &Opening::default()).unwrap();
    host.invite(&created.id, bench.id(1)).unwrap();
    guest.join(&created.id, Some(&manifest), Role::Play, None).unwrap();

    // un inconnu hors du salon n'a pas de ticket
    assert_eq!(relay_api::ticket(&bench.base, &bench.accounts[2].token, &created.id), Err(RelayApiError::Gone));

    if std::env::var_os("BANC_HORLOGE_1MS").is_some() {
        // expérience : horloge Windows à 1 ms pour tout le processus
        #[cfg(windows)]
        unsafe {
            windows::Win32::Media::timeBeginPeriod(1);
        }
    }
    for transport in [Transport::Udp, Transport::WebSocket] {
        let th = relay_api::ticket(&bench.base, &bench.accounts[0].token, &created.id).unwrap();
        let tg = relay_api::ticket(&bench.base, &bench.accounts[1].token, &created.id).unwrap();
        assert_eq!((th.peer, tg.peer), (0, 1), "hôte 0, invité 1");
        let emulator = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        let (hl, he) = RelayLink::connect(&th, transport).unwrap();
        let (host_bridge, host_status) = relay_bridge::host(hl, he, emulator.local_addr().unwrap().port()).unwrap();
        let (gl, ge) = RelayLink::connect(&tg, transport).unwrap();
        let via = gl.via();
        assert_eq!(via, if transport == Transport::Udp { Via::Udp } else { Via::WebSocket });
        let (guest_bridge, _gs) = relay_bridge::guest(gl, ge).unwrap();
        assert!(wait_event(&host_status, &RelayEvent::Join(1)), "l'hôte voit l'invité arriver");

        let client = UdpSocket::bind(("127.0.0.1", 0)).unwrap();
        client.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        emulator.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut buf = [0u8; 2048];
        // aller-retours : mesure grossière du délai ajouté par le relais local
        let started = Instant::now();
        let rounds = 50;
        let mut from = None;
        for i in 0..rounds {
            let msg = format!("banc-{i}");
            client.send_to(msg.as_bytes(), ("127.0.0.1", guest_bridge.port)).unwrap();
            let (n, f) = emulator.recv_from(&mut buf).expect("datagramme de l'invité");
            assert_eq!(&buf[..n], msg.as_bytes());
            emulator.send_to(&buf[..n], f).unwrap();
            from = Some(f);
            let (n, _) = client.recv_from(&mut buf).expect("réponse de l'hôte");
            assert_eq!(&buf[..n], msg.as_bytes());
        }
        assert!(from.is_some());
        let per = started.elapsed() / rounds;
        say(&format!("relais forcé {via:?} : {rounds} aller-retours, {per:?} chacun"));
        assert!(per < Duration::from_millis(200), "relais local trop lent : {per:?}");
        guest_bridge.close();
        assert!(wait_event(&host_status, &RelayEvent::Leave(1)), "l'hôte voit l'invité partir");
        drop(host_bridge);
    }
    host.close(&created.id).unwrap();
    // salon fermé : plus de ticket
    assert_eq!(relay_api::ticket(&bench.base, &bench.accounts[0].token, &created.id), Err(RelayApiError::Gone));
}

/// Scénario 3 bis : iNetbox sans relais configuré : `RELAY_OFF`, l'iBox garde le tunnel d'iNetbox.
#[test]
fn banc_sans_relais_repli_sur_le_tunnel() {
    let Some(bench) = Bench::start(false) else { return };
    let host = bench.api(0);
    let created = host.create(&psp(), 2, &fixture("manifest-ppsspp"), &Opening::default()).unwrap();
    assert_eq!(relay_api::ticket(&bench.base, &bench.accounts[0].token, &created.id), Err(RelayApiError::Off));
    let (url, _token) = host.tunnel(&created.id).unwrap();
    assert!(url.starts_with("ws://127.0.0.1:") && url.ends_with("/tunnel"));
    host.close(&created.id).unwrap();
}

/// Scénario 2 (partie protocole) : PPSSPP ad hoc par le vrai tunnel d'iNetbox. Deux PSP simulées
/// (paquets adhocctl et postoffice de PPSSPP) se trouvent dans un groupe et échangent un gros paquet.
#[test]
fn banc_ppsspp_adhoc_par_le_tunnel() {
    let Some(bench) = Bench::start(true) else { return };
    let (host, guest) = (bench.api(0), bench.api(1));
    let manifest = fixture("manifest-ppsspp");
    let created = host.create(&psp(), 2, &manifest, &Opening::default()).unwrap();
    host.invite(&created.id, bench.id(1)).unwrap();
    guest.join(&created.id, Some(&manifest), Role::Play, None).unwrap();

    let any = Ports { ctl: 0, post: 0 };
    let (hu, ht) = host.tunnel(&created.id).unwrap();
    let (host_t, events) = psp_tunnel::host(&hu, &ht, any, true).unwrap();
    let (gu, gt) = guest.tunnel(&created.id).unwrap();
    let (guest_t, _ge) = psp_tunnel::guest(&gu, &gt, any).unwrap();
    assert_eq!(events.recv_timeout(Duration::from_secs(10)).unwrap(), TunnelEvent::Joined { peer: 1, account_id: bench.id(1).to_string() });

    let timeout = Some(Duration::from_secs(10));
    let mut a = TcpStream::connect(("127.0.0.1", host_t.ports.ctl)).unwrap();
    let mut b = TcpStream::connect(("127.0.0.1", guest_t.ports.ctl)).unwrap();
    a.set_read_timeout(timeout).unwrap();
    b.set_read_timeout(timeout).unwrap();
    let (ma, mb) = (mac(bench.id(0)), mac(bench.id(1)));
    a.write_all(&adhoc::tests::login(ma, "banc1", b"ULUS10391")).unwrap();
    b.write_all(&adhoc::tests::login(mb, "banc2", b"ULUS10391")).unwrap();
    assert_eq!(events.recv_timeout(Duration::from_secs(10)).unwrap(), TunnelEvent::Reached { peer: 1 });
    a.write_all(&[2, b'B', b'A', b'N', b'C', 0, 0, 0, 0]).unwrap();
    assert_eq!(read_exact(&mut a, 7)[0], 6, "groupe créé par l'hôte");
    b.write_all(&[2, b'B', b'A', b'N', b'C', 0, 0, 0, 0]).unwrap();
    let got = read_exact(&mut b, 139 + 7);
    assert_eq!((got[0], &got[129..135]), (2, &ma[..]), "l'invité voit l'hôte dans le groupe");
    say("ad hoc : les deux PSP sont dans le même groupe");

    let mut pa = TcpStream::connect(("127.0.0.1", host_t.ports.post)).unwrap();
    let mut pb = TcpStream::connect(("127.0.0.1", guest_t.ports.post)).unwrap();
    pa.set_read_timeout(timeout).unwrap();
    pa.write_all(&adhoc::tests::init(0, ma, 0x30, [0; 6], 0)).unwrap();
    pb.write_all(&adhoc::tests::init(0, mb, 0x31, [0; 6], 0)).unwrap();
    thread::sleep(Duration::from_millis(300));
    let payload: Vec<u8> = (0..9000u32).map(|i| i as u8).collect();
    let mut block = ma.to_vec();
    block.extend_from_slice(&[0, 0, 0x30, 0]);
    block.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    block.extend_from_slice(&payload);
    pb.write_all(&block).unwrap();
    let got = read_exact(&mut pa, 14 + payload.len());
    assert_eq!((&got[..6], &got[14..]), (&mb[..], &payload[..]), "paquet PDP de 9 000 octets arrivé entier");
    say("ad hoc : paquet PDP passé par iNetbox");
    host_t.close();
    guest_t.close();
    host.close(&created.id).unwrap();
}

/// Scénario 3 bis : netplay de Dolphin par le tunnel d'iNetbox. Un faux Dolphin hôte (écho UDP)
/// derrière `tunnel::host`, un faux Dolphin invité qui parle au port local de `tunnel::guest`.
#[test]
fn banc_dolphin_par_le_tunnel() {
    let Some(bench) = Bench::start(true) else { return };
    let (host, guest) = (bench.api(0), bench.api(1));
    let manifest = fixture("manifest-dolphin");
    let gc = GameRef { platform_id: "gc".into(), title: "Banc GameCube (homebrew)".into() };
    let created = host.create(&gc, 2, &manifest, &Opening::default()).unwrap();
    host.invite(&created.id, bench.id(1)).unwrap();
    guest.join(&created.id, Some(&manifest), Role::Play, None).unwrap();

    // faux Dolphin hôte : renvoie chaque datagramme à son expéditeur (la socket de l'invité côté hôte)
    let dolphin_host = UdpSocket::bind("127.0.0.1:0").unwrap();
    let dolphin_port = dolphin_host.local_addr().unwrap().port();
    thread::spawn(move || {
        let mut buf = [0u8; 2048];
        while let Ok((n, from)) = dolphin_host.recv_from(&mut buf) {
            let _ = dolphin_host.send_to(&buf[..n], from);
        }
    });

    let (hu, ht) = host.tunnel(&created.id).unwrap();
    let (host_t, events) = tunnel::host(&hu, &ht, dolphin_port).unwrap();
    let (gu, gt) = guest.tunnel(&created.id).unwrap();
    let (guest_t, _ge) = tunnel::guest(&gu, &gt).unwrap();
    assert_eq!(events.recv_timeout(Duration::from_secs(10)).unwrap(), TunnelEvent::Joined { peer: 1, account_id: bench.id(1).to_string() });

    let dolphin_guest = UdpSocket::bind("127.0.0.1:0").unwrap();
    dolphin_guest.set_read_timeout(Some(Duration::from_millis(200))).unwrap();
    let mut buf = [0u8; 2048];
    let mut rtts = Vec::new();
    // l'ouverture côté hôte peut suivre de peu `Joined` : premiers envois répétés jusqu'à l'écho
    for i in 0..60u32 {
        let msg = format!("enet {i}");
        let sent = Instant::now();
        dolphin_guest.send_to(msg.as_bytes(), ("127.0.0.1", guest_t.port)).unwrap();
        if let Ok(n) = dolphin_guest.recv(&mut buf) {
            assert_eq!(&buf[..n], msg.as_bytes());
            rtts.push(sent.elapsed());
            if rtts.len() == 20 {
                break;
            }
        }
    }
    assert_eq!(rtts.len(), 20, "échos du Dolphin hôte reçus par le tunnel");
    assert_eq!(events.recv_timeout(Duration::from_secs(2)).unwrap(), TunnelEvent::Reached { peer: 1 });
    rtts.sort();
    say(&format!("Dolphin : 20 allers-retours par le tunnel, médiane {:?}", rtts[10]));
    guest_t.close();
    host_t.close();
    host.close(&created.id).unwrap();
}

/// Scénario 3 ter : réseau local d'iNetbox (route `/lan`), System Link de xemu. Deux faux xemu
/// échangent des trames Ethernet brutes par `lan::open_raw` : diffusion, puis envoi direct.
/// (`lan::open`, Dolphin XLink Kai, prend un port fixe : un seul membre par PC, hors banc.)
#[test]
fn banc_xemu_reseau_local() {
    let Some(bench) = Bench::start(true) else { return };
    let (host, guest) = (bench.api(0), bench.api(1));
    let mut manifest = fixture("manifest-dolphin");
    manifest.engine = Engine::Xemu;
    manifest.dolphin = None;
    manifest.emu = Some("0.8.100".into());
    let xbox = GameRef { platform_id: "xbox".into(), title: "Banc Xbox (homebrew)".into() };
    let created = host.create(&xbox, 2, &manifest, &Opening::default()).unwrap();
    host.invite(&created.id, bench.id(1)).unwrap();
    guest.join(&created.id, Some(&manifest), Role::Play, None).unwrap();

    let (hu, ht) = host.lan(&created.id).unwrap();
    let (host_lan, events, h_ibox, h_emu) = lan::open_raw(&hu, &ht).unwrap();
    let (gu, gt) = guest.lan(&created.id).unwrap();
    let (guest_lan, _ge, g_ibox, g_emu) = lan::open_raw(&gu, &gt).unwrap();
    assert!(matches!(events.recv_timeout(Duration::from_secs(10)).unwrap(), TunnelEvent::Joined { .. }));

    let xemu_a = UdpSocket::bind(("127.0.0.1", h_emu)).unwrap();
    let xemu_b = UdpSocket::bind(("127.0.0.1", g_emu)).unwrap();
    for s in [&xemu_a, &xemu_b] {
        s.set_read_timeout(Some(Duration::from_millis(200))).unwrap();
    }
    let (mac_a, mac_b) = ([0x00, 0x50, 0xf2, 0, 0, 0xa1], [0x00, 0x50, 0xf2, 0, 0, 0xb2]);
    let frame = |dst: [u8; 6], src: [u8; 6], text: &str| -> Vec<u8> { [&dst[..], &src[..], &[0x88, 0x6f][..], text.as_bytes()].concat() };
    let mut buf = [0u8; 2048];
    let exchange = |from: &UdpSocket, to_port: u16, sink: &UdpSocket, f: &[u8], buf: &mut [u8]| -> bool {
        for _ in 0..30 {
            from.send_to(f, ("127.0.0.1", to_port)).unwrap();
            if let Ok(n) = sink.recv(buf) {
                return &buf[..n] == f;
            }
        }
        false
    };
    let hello = frame([0xff; 6], mac_a, "system link : qui est la ?");
    assert!(exchange(&xemu_a, h_ibox, &xemu_b, &hello, &mut buf), "diffusion de l'hôte reçue par l'invité");
    let reply = frame(mac_a, mac_b, "ici l'invite");
    assert!(exchange(&xemu_b, g_ibox, &xemu_a, &reply, &mut buf), "réponse directe de l'invité reçue par l'hôte");
    let direct = frame(mac_b, mac_a, "partie lancee");
    assert!(exchange(&xemu_a, h_ibox, &xemu_b, &direct, &mut buf), "envoi direct de l'hôte (adresse apprise)");
    say("xemu : trames Ethernet échangées par le réseau local d'iNetbox");
    guest_lan.close();
    host_lan.close();
    host.close(&created.id).unwrap();
}

/// Scénario 4 : refus de compatibilité (version différente). L'invité compare, publie le problème,
/// l'hôte le voit sur sa ligne ; même chose pour une série de PPSSPP différente.
#[test]
fn banc_refus_de_version() {
    let Some(bench) = Bench::start(true) else { return };
    let (host, guest) = (bench.api(0), bench.api(1));
    let manifest = fixture("manifest-host");
    let created = host.create(&snes(), 2, &manifest, &Opening::default()).unwrap();
    host.invite(&created.id, bench.id(1)).unwrap();
    let joined = guest.join(&created.id, None, Role::Play, None).unwrap();
    let host_manifest = joined.members.iter().find(|m| m.account_id == joined.host_id).and_then(|m| m.manifest.clone()).unwrap();

    let mut mine = manifest.clone();
    mine.retroarch = Some("1.21.0".into());
    mine.core.version = Some("1.60".into());
    let problems = compat::evaluate(&host_manifest, &mine, &profile());
    let codes: Vec<Code> = problems.iter().map(|p| p.code).collect();
    assert_eq!(codes, vec![Code::CoreVersionDiffers, Code::RaVersionDiffers]);
    assert_eq!((problems[1].expected.as_deref(), problems[1].actual.as_deref()), (Some("1.22.2"), Some("1.21.0")));
    guest.update_me(&created.id, &MeUpdate { manifest: Some(mine), role: None, phase: Some(Phase::Failed), problem: Some(Some(problems[1].code)) }).unwrap();
    let s = wait_state(&host, &created.id, |s| s.members.iter().any(|m| m.account_id == bench.id(1) && m.problem.is_some()));
    let line = s.members.iter().find(|m| m.account_id == bench.id(1)).unwrap();
    assert_eq!((line.phase, line.problem), (Phase::Failed, Some(Code::RaVersionDiffers)));
    say("refus RetroArch 1.21.0 face à 1.22.2 : vu par l'hôte");

    // RetroArch trop ancien : refusé avant même la comparaison
    let mut old = manifest.clone();
    old.retroarch = Some("1.16.0".into());
    assert!(compat::evaluate(&host_manifest, &old, &profile()).iter().any(|p| p.code == Code::RaTooOld));

    // PPSSPP : 1.19 trop ancien, 1.21 contre 1.20 refusé, 1.20.3 contre 1.20.4 accepté
    let psp_host = fixture("manifest-ppsspp");
    let codes = |m: &Manifest| ppsspp::evaluate(&psp_host, m, &profile()).iter().map(|p| p.code).collect::<Vec<_>>();
    let mut other = psp_host.clone();
    other.ppsspp = Some("1.19.3".into());
    assert_eq!(codes(&other), vec![Code::PpssppTooOld]);
    other.ppsspp = Some("1.21.0".into());
    assert_eq!(codes(&other), vec![Code::PpssppVersionDiffers]);
    other.ppsspp = Some("1.20.3".into());
    assert!(ppsspp::evaluate(&psp_host, &other, &profile()).is_empty());
    host.close(&created.id).unwrap();
}

fn wait_event(events: &Receiver<RelayEvent>, want: &RelayEvent) -> bool {
    let end = Instant::now() + Duration::from_secs(10);
    while Instant::now() < end {
        if let Ok(e) = events.recv_timeout(Duration::from_millis(100)) {
            if &e == want {
                return true;
            }
        }
    }
    false
}

fn read_exact(sock: &mut TcpStream, n: usize) -> Vec<u8> {
    let mut v = vec![0u8; n];
    sock.read_exact(&mut v).unwrap();
    v
}

/// Adresse MAC que l'iBox donne à la PSP émulée d'un compte (`ppsspp::mac_for`).
fn mac(account: &str) -> [u8; 6] {
    let text = ppsspp::mac_for(account);
    let mut out = [0u8; 6];
    for (i, part) in text.split(':').enumerate() {
        out[i] = u8::from_str_radix(part, 16).unwrap();
    }
    out
}


/// §40.7 de docs/ANDROID.md rejoué sur un PC : `ra_lan::GuestLan` ouvert vers un vrai RetroArch hôte
/// (mot de passe), pour un second vrai RetroArch. Lancé par `scripts/banc-online/ra-lan.ps1`, qui
/// démarre les deux RetroArch et valide la boîte du mot de passe vide ; ignoré sinon.
/// Entrées : BANC_RA_HOTE (port de l'hôte), BANC_RA_MDP, BANC_RA_PONT (fichier où écrire le port du
/// pont), BANC_RA_DECOUVERTE (port de découverte : 55435 est pris par le RetroArch hôte), BANC_RA_SECONDES.
#[test]
#[ignore]
fn banc_ra_lan_pont_pour_vrai_retroarch() {
    use super::ra_lan::{GuestLan, Upstream, Ad, AD_LEN, QUERY};
    let var = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("{k} manquant"));
    let host_port: u16 = var("BANC_RA_HOTE").parse().unwrap();
    let discovery: u16 = var("BANC_RA_DECOUVERTE").parse().unwrap();
    let ad = Ad { nick: "Banc 1".into(), core: "FCEUmm".into(), core_version: "(SVN) fb919fb".into(), retroarch: "1.22.2".into(), content: "croom".into(), crc: 0xa27936db, password: false, ..Ad::default() };
    let lan = GuestLan::start(Upstream::Direct { host: "127.0.0.1".into(), port: host_port }, var("BANC_RA_MDP"), ad, discovery).unwrap();
    // découverte : la réponse que la liste « Hôtes LAN » de RetroArch recevrait
    let probe = UdpSocket::bind("127.0.0.1:0").unwrap();
    probe.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
    probe.send_to(QUERY, ("127.0.0.1", discovery)).unwrap();
    let mut buf = [0u8; 1024];
    let n = probe.recv(&mut buf).unwrap();
    assert_eq!(n, AD_LEN);
    assert_eq!(u32::from_be_bytes([buf[8], buf[9], buf[10], buf[11]]) as u16, lan.port);
    std::fs::write(var("BANC_RA_PONT"), lan.port.to_string()).unwrap();
    eprintln!("[banc] ra_lan : pont sur {} ; découverte {} octets", lan.port, n);
    thread::sleep(Duration::from_secs(var("BANC_RA_SECONDES").parse().unwrap()));
    drop(lan);
}
