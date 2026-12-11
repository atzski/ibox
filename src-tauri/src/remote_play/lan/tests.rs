//! Échange complet d'un appareil avec un PC simulé (même suite de messages que `host::Conn`).

use std::net::{TcpListener, TcpStream};
use std::sync::atomic::Ordering;
use std::sync::mpsc::{self, Sender};
use std::sync::Arc;
use std::time::Duration;

use super::lan_addr;
use crate::remote_play::mypc::guest::{Link, OnEnded};
use crate::remote_play::mypc::wire::{self, Channel, FrameReader, Msg, Side};
use crate::remote_play::signaling::identity::{self, DeviceKey};

/// PC simulé : poignée de main, demande `Join`, code, accord (ou refus), offre, fin.
fn fake_host(listener: TcpListener, host: DeviceKey, accept: bool, code_out: Sender<(String, bool)>) {
    let (mut s, _) = listener.accept().unwrap();
    s.set_read_timeout(Some(Duration::from_millis(200))).unwrap();
    let mut r = FrameReader::default();
    let next = |s: &mut TcpStream, r: &mut FrameReader| loop {
        if let Some(f) = r.poll(s, wire::MAX_FRAME).unwrap() {
            return f;
        }
    };
    let Msg::Hello { key: gk, nonce: gn, .. } = Msg::decode(&next(&mut s, &mut r)).unwrap() else { panic!() };
    let hn = wire::random_hex(16);
    let me = host.public_b64();
    wire::write_frame(&mut s, &Msg::Hello { v: 1, key: me.clone(), name: "Salon".into(), nonce: hn.clone(), sig: Some(host.sign(&wire::hello_data(&gn, &gk))) }.encode()).unwrap();
    let Msg::Auth { sig } = Msg::decode(&next(&mut s, &mut r)).unwrap() else { panic!() };
    let guest = identity::parse_public(&gk).unwrap();
    identity::verify(&guest, &wire::auth_data(&hn, &me), &sig).unwrap();
    let mut ch = Channel::new(wire::session_id(&gk, &me, &gn, &hn), Side::Host, guest);
    wire::write_frame(&mut s, &ch.seal(&host, &Msg::Welcome { paired: false, mac: None })).unwrap();
    let mut commit = String::new();
    let mut nonce = String::new();
    loop {
        let Ok(m) = ch.open(&next(&mut s, &mut r)) else { return };
        let reply = match m {
            Msg::Join { watch, commit: c } => {
                commit = c;
                nonce = wire::random_hex(16);
                let _ = code_out.send((String::new(), watch));
                Some(Msg::PairNonce { nonce: nonce.clone() })
            }
            Msg::PairReveal { nonce: secret } => {
                assert_eq!(wire::pair_commit(&secret), commit);
                code_out.send((wire::pair_code(&me, &gk, &secret, &nonce), false)).unwrap();
                None
            }
            Msg::PairConfirm { same } if same && accept => {
                wire::write_frame(&mut s, &ch.seal(&host, &Msg::PairResult { ok: true, reason: None })).unwrap();
                Some(Msg::Offer { sdp: "v=0".into() })
            }
            Msg::PairConfirm { .. } => Some(Msg::PairResult { ok: false, reason: Some("Refusé sur le PC.".into()) }),
            Msg::Answer { .. } => Some(Msg::Started),
            Msg::Stop => Some(Msg::Ended { reason: Some("Alex a quitté la session.".into()) }),
            Msg::Ping => Some(Msg::Pong),
            _ => return,
        };
        if let Some(reply) = reply {
            wire::write_frame(&mut s, &ch.seal(&host, &reply)).unwrap();
        }
    }
}

fn start(accept: bool) -> (Arc<Link>, String, Arc<DeviceKey>, mpsc::Receiver<(String, bool)>, mpsc::Receiver<Option<String>>, std::thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let host = DeviceKey::from_seed(&[21; 32]);
    let host_pub = host.public_b64();
    let (code_tx, code_rx) = mpsc::channel();
    let t = std::thread::spawn(move || fake_host(listener, host, accept, code_tx));
    let (end_tx, end_rx) = mpsc::channel();
    let on_ended: OnEnded = Arc::new(move |r| {
        let _ = end_tx.send(r);
    });
    let guest = Arc::new(DeviceKey::from_seed(&[22; 32]));
    let link = Link::connect_with(addr, guest.clone(), "Thor", None, on_ended, "injoignable").unwrap();
    (link, host_pub, guest, code_rx, end_rx, t)
}

#[test]
fn appareil_accepte_puis_session() {
    let (link, host_pub, guest, codes, ended, t) = start(true);
    assert_eq!(link.host_name, "Salon");
    let secret = wire::random_hex(16);
    let Msg::PairNonce { nonce } = link.request(&Msg::Join { watch: true, commit: wire::pair_commit(&secret) }, Duration::from_secs(5)).unwrap() else { panic!() };
    // le PC reçoit bien la demande de spectateur
    assert_eq!(codes.recv_timeout(Duration::from_secs(5)).unwrap(), (String::new(), true));
    link.send(&Msg::PairReveal { nonce: secret.clone() }).unwrap();
    let mine = wire::pair_code(&host_pub, &guest.public_b64(), &secret, &nonce);
    // même code des deux côtés
    assert_eq!(codes.recv_timeout(Duration::from_secs(5)).unwrap().0, mine);
    link.send(&Msg::PairConfirm { same: true }).unwrap();
    assert_eq!(link.reply(Duration::from_secs(5)).unwrap(), Msg::PairResult { ok: true, reason: None });
    assert_eq!(link.reply(Duration::from_secs(5)).unwrap(), Msg::Offer { sdp: "v=0".into() });
    link.playing.store(true, Ordering::Relaxed);
    assert_eq!(link.request(&Msg::Answer { sdp: "v=0".into() }, Duration::from_secs(5)).unwrap(), Msg::Started);
    // l'appareil quitte : la fin annoncée par le PC remonte à l'interface
    link.send(&Msg::Stop).unwrap();
    assert_eq!(ended.recv_timeout(Duration::from_secs(5)).unwrap(), Some("Alex a quitté la session.".into()));
    link.close();
    let _ = t.join();
}

#[test]
fn refus_devant_le_pc() {
    let (link, _, _, codes, _, t) = start(false);
    let secret = wire::random_hex(16);
    let Msg::PairNonce { .. } = link.request(&Msg::Join { watch: false, commit: wire::pair_commit(&secret) }, Duration::from_secs(5)).unwrap() else { panic!() };
    link.send(&Msg::PairReveal { nonce: secret }).unwrap();
    let _ = codes.recv_timeout(Duration::from_secs(5));
    let _ = codes.recv_timeout(Duration::from_secs(5));
    link.send(&Msg::PairConfirm { same: true }).unwrap();
    assert_eq!(link.reply(Duration::from_secs(5)).unwrap(), Msg::PairResult { ok: false, reason: Some("Refusé sur le PC.".into()) });
    link.close();
    let _ = t.join();
}

#[test]
fn adresses_saisies() {
    assert_eq!(lan_addr("192.168.1.20").unwrap(), "192.168.1.20:47633".parse().unwrap());
    assert_eq!(lan_addr(" 10.0.0.2:5000 ").unwrap(), "10.0.0.2:5000".parse().unwrap());
    assert!(lan_addr("").is_err());
}
