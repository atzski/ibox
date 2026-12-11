//! Serveur ad hoc de PPSSPP tenu par l'iBox de l'hôte (`docs/ONLINE-MULTIPLAYER.md` §8.6).
//!
//! PPSSPP (1.20.1 et plus) joue le Wi-Fi local de la PSP par deux serveurs TCP à la même adresse :
//! - **adhocctl** (port 27312, protocole « PRO » v1) : qui est là, quels groupes existent ;
//! - **aemu_postoffice** (port 27313, mode relais) : tous les paquets du jeu (PDP et PTP) passent
//!   par lui, désignés par adresse MAC et port de la PSP émulée, jamais par adresse IP.
//!
//! iBox règle chaque PPSSPP sur `127.0.0.1` en relais forcé ; chez l'hôte, ce module tient ces deux
//! serveurs pour tout le salon. Les connexions de son propre PPSSPP arrivent en TCP local, celles des
//! invités par le tunnel d'iNetbox (`psp_tunnel.rs`) : ce module ne voit que des flux d'octets
//! (`Sink` pour écrire, `feed` pour ce qui arrive) et ne connaît aucune adresse. Le champ « IP »
//! annoncé aux joueurs est un simple numéro (comme le serveur de référence d'aemu en mode relais).
//!
//! Formats relevés dans `Kethen/aemu_postoffice` (`adhocctl/packets_v1.h`,
//! `aemu_postoffice_packets.h`, `server_njs/aemu_postoffice.ts`), structures en petit-boutiste.

use std::collections::HashMap;
use std::sync::mpsc::Sender;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Ports fixes de PPSSPP (`SERVER_PORT`, `AEMU_POSTOFFICE_PORT`) : aucun réglage ne les change.
pub const CTL_PORT: u16 = 27312;
pub const POST_PORT: u16 = 27313;

// adhocctl v1
const OP_PING: u8 = 0;
const OP_LOGIN: u8 = 1;
const OP_CONNECT: u8 = 2;
const OP_DISCONNECT: u8 = 3;
const OP_SCAN: u8 = 4;
const OP_SCAN_COMPLETE: u8 = 5;
const OP_CONNECT_BSSID: u8 = 6;
const OP_CHAT: u8 = 7;
const NICK_LEN: usize = 128;
const GROUP_LEN: usize = 8;
const GAME_LEN: usize = 9;
const LOGIN_LEN: usize = 1 + 6 + NICK_LEN + GAME_LEN;
const CHAT_LEN: usize = 64;

// postoffice
const INIT_LEN: usize = 24;
const INIT_PDP: i32 = 0;
const INIT_PTP_LISTEN: i32 = 1;
const INIT_PTP_CONNECT: i32 = 2;
const INIT_PTP_ACCEPT: i32 = 3;
const INIT_PDP_UNRELIABLE: i32 = 4;
const PDP_HEADER: usize = 14;
/// `AEMU_POSTOFFICE_PDP_BLOCK_MAX` × 2, comme le serveur de référence.
const PDP_MAX: usize = 2 * 10 * 1024;
/// Une demande de connexion PTP attend que l'écoute existe 2 s, puis l'acceptation 20 s.
const LISTEN_WAIT: Duration = Duration::from_secs(2);
const ACCEPT_WAIT: Duration = Duration::from_secs(20);
/// Rien reçu sur une connexion pas encore présentée : coupée.
const INIT_WAIT: Duration = Duration::from_secs(20);
/// Données en attente pour une connexion avant qu'elle ne soit coupée (joueur qui ne lit plus).
const BUFFER_MAX: usize = 256 * 1024;

/// Où écrire ce que le serveur envoie à une connexion.
pub trait Sink: Send {
    fn send(&mut self, data: &[u8]);
    /// Le serveur ferme la connexion.
    fn close(&mut self);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Kind {
    Ctl,
    Post,
}

/// D'où vient une connexion : le PPSSPP de l'hôte, ou un invité du tunnel (son numéro).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Origin {
    Local,
    Peer(u8),
}

pub type ConnId = u64;

type Mac = [u8; 6];

#[derive(Debug, Clone)]
struct Player {
    mac: Mac,
    nick: [u8; NICK_LEN],
    game: [u8; GAME_LEN],
    group: Option<[u8; GROUP_LEN]>,
    /// Numéro annoncé à la place d'une adresse IP.
    ip: u32,
}

#[derive(Debug, Clone)]
enum Post {
    Init,
    Pdp { mac: Mac, port: u16, raw: [u8; 8] },
    Listen { mac: Mac, port: u16 },
    /// Demande en attente (`peer` : None) ou reliée à l'acceptation.
    Ptp { src: Mac, sport: u16, dst: Mac, dport: u16, peer: Option<ConnId>, connect: bool },
}

struct Conn {
    kind: Kind,
    origin: Origin,
    sink: Box<dyn Sink>,
    buf: Vec<u8>,
    player: Option<Player>,
    post: Post,
    /// Init reçu, en attente de l'écoute visée (PTP_CONNECT) jusqu'à cette heure.
    retry_until: Option<Instant>,
    deadline: Option<Instant>,
    init: Option<[u8; INIT_LEN]>,
}

struct State {
    conns: HashMap<ConnId, Conn>,
    next_id: ConnId,
    next_ip: u32,
    /// Meneur de chaque groupe (jeu, nom) : la PSP qui l'a créé.
    leaders: HashMap<([u8; GAME_LEN], [u8; GROUP_LEN]), Mac>,
}

/// Le serveur : une connexion ouverte par `open`, nourrie par `feed`, fermée par `close`.
pub struct Hub {
    state: Mutex<State>,
    /// Tchat de PPSSPP transmis (salons entre amis) ; sinon ignoré (personne ne le filtre).
    chat: bool,
    /// Une connexion adhocctl s'est présentée : ce joueur est dans le jeu.
    logins: Option<Mutex<Sender<Origin>>>,
}

impl Hub {
    pub fn new(chat: bool, logins: Option<Sender<Origin>>) -> Hub {
        Hub { state: Mutex::new(State { conns: HashMap::new(), next_id: 1, next_ip: 1, leaders: HashMap::new() }), chat, logins: logins.map(Mutex::new) }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn open(&self, kind: Kind, origin: Origin, sink: Box<dyn Sink>) -> ConnId {
        let mut s = self.lock();
        let id = s.next_id;
        s.next_id += 1;
        let deadline = Some(Instant::now() + INIT_WAIT);
        s.conns.insert(id, Conn { kind, origin, sink, buf: Vec::new(), player: None, post: Post::Init, retry_until: None, deadline, init: None });
        id
    }

    /// Octets reçus de la connexion `id`.
    pub fn feed(&self, id: ConnId, data: &[u8]) {
        let mut logged = None;
        {
            let mut s = self.lock();
            let Some(c) = s.conns.get_mut(&id) else { return };
            c.buf.extend_from_slice(data);
            if c.buf.len() > BUFFER_MAX + PDP_MAX {
                drop_conn(&mut s, id, true);
                return;
            }
            let ok = match c.kind {
                Kind::Ctl => ctl_pump(&mut s, id, self.chat, &mut logged),
                Kind::Post => post_pump(&mut s, id),
            };
            if !ok {
                drop_conn(&mut s, id, true);
            }
        }
        if let (Some(origin), Some(tx)) = (logged, &self.logins) {
            let _ = tx.lock().unwrap_or_else(|e| e.into_inner()).send(origin);
        }
    }

    /// La connexion `id` s'est fermée de l'autre côté.
    pub fn close(&self, id: ConnId) {
        drop_conn(&mut self.lock(), id, false);
    }

    /// Ferme toutes les connexions d'un invité parti.
    pub fn close_origin(&self, origin: Origin) {
        let mut s = self.lock();
        let ids: Vec<ConnId> = s.conns.iter().filter(|(_, c)| c.origin == origin).map(|(id, _)| *id).collect();
        for id in ids {
            drop_conn(&mut s, id, true);
        }
    }

    /// Délais : demandes PTP en attente, connexions muettes. À appeler souvent (100 ms).
    pub fn tick(&self) {
        let now = Instant::now();
        let mut s = self.lock();
        let retry: Vec<ConnId> = s.conns.iter().filter(|(_, c)| c.retry_until.is_some()).map(|(id, _)| *id).collect();
        for id in retry {
            if !post_pump(&mut s, id) {
                drop_conn(&mut s, id, true);
            }
        }
        let late: Vec<ConnId> = s.conns.iter().filter(|(_, c)| c.deadline.is_some_and(|d| d <= now)).map(|(id, _)| *id).collect();
        for id in late {
            drop_conn(&mut s, id, true);
        }
    }

    #[cfg(test)]
    fn count(&self) -> usize {
        self.lock().conns.len()
    }
}

fn u16le(b: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([b[at], b[at + 1]])
}

fn u32le(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn mac_of(b: &[u8]) -> Mac {
    let mut m = [0u8; 6];
    m.copy_from_slice(&b[..6]);
    m
}

fn send(s: &mut State, id: ConnId, data: &[u8]) {
    if let Some(c) = s.conns.get_mut(&id) {
        c.sink.send(data);
    }
}

/// Retire une connexion (`notify` : la fermer aussi de notre côté) et défait ce qui en dépendait.
fn drop_conn(s: &mut State, id: ConnId, notify: bool) {
    let Some(mut c) = s.conns.remove(&id) else { return };
    if notify {
        c.sink.close();
    }
    if let Some(p) = c.player.take() {
        leave_group(s, &p);
    }
    if let Post::Ptp { peer: Some(peer), .. } = c.post {
        drop_conn(s, peer, true);
    }
}

// ---- adhocctl ----

fn players_in(s: &State, game: &[u8; GAME_LEN], group: &[u8; GROUP_LEN]) -> Vec<(ConnId, Player)> {
    let mut v: Vec<(ConnId, Player)> = s.conns.iter().filter_map(|(id, c)| c.player.as_ref().filter(|p| &p.game == game && p.group.as_ref() == Some(group)).map(|p| (*id, p.clone()))).collect();
    v.sort_by_key(|(id, _)| *id);
    v
}

fn connect_packet(p: &Player) -> Vec<u8> {
    let mut v = vec![OP_CONNECT];
    v.extend_from_slice(&p.nick);
    v.extend_from_slice(&p.mac);
    v.extend_from_slice(&p.ip.to_le_bytes());
    v
}

fn leave_group(s: &mut State, p: &Player) {
    let Some(group) = p.group else { return };
    let mut notice = vec![OP_DISCONNECT];
    notice.extend_from_slice(&p.ip.to_le_bytes());
    let members = players_in(s, &p.game, &group);
    for (id, m) in &members {
        if m.mac != p.mac {
            send(s, *id, &notice);
        }
    }
    if members.iter().all(|(_, m)| m.mac == p.mac) {
        s.leaders.remove(&(p.game, group));
    }
}

/// Paquets adhocctl complets en tête du tampon ; `false` : connexion à couper.
fn ctl_pump(s: &mut State, id: ConnId, chat: bool, logged: &mut Option<Origin>) -> bool {
    loop {
        let Some(c) = s.conns.get_mut(&id) else { return true };
        let Some(&op) = c.buf.first() else { return true };
        let logged_in = c.player.is_some();
        let len = match op {
            OP_PING => 1,
            OP_LOGIN => LOGIN_LEN,
            OP_CONNECT if logged_in => 1 + GROUP_LEN,
            OP_DISCONNECT | OP_SCAN if logged_in => 1,
            OP_CHAT if logged_in => 1 + CHAT_LEN,
            _ => return false,
        };
        if c.buf.len() < len {
            return true;
        }
        let packet: Vec<u8> = c.buf.drain(..len).collect();
        c.deadline = None;
        match op {
            OP_LOGIN => {
                if logged_in {
                    return false;
                }
                let mac = mac_of(&packet[1..]);
                let mut nick = [0u8; NICK_LEN];
                nick.copy_from_slice(&packet[7..7 + NICK_LEN]);
                nick[NICK_LEN - 1] = 0;
                let mut game = [0u8; GAME_LEN];
                game.copy_from_slice(&packet[7 + NICK_LEN..]);
                // comme le serveur de référence : adresse MAC nulle (5 derniers octets) et code de jeu hors [A-Z0-9] refusés
                if mac[1..].iter().all(|b| *b == 0) || !game.iter().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit()) {
                    return false;
                }
                // même PSP déjà présente (reconnexion) : l'ancienne connexion part
                let old: Vec<ConnId> = s.conns.iter().filter(|(o, c)| **o != id && c.kind == Kind::Ctl && c.player.as_ref().is_some_and(|p| p.mac == mac)).map(|(o, _)| *o).collect();
                for o in old {
                    drop_conn(s, o, true);
                }
                let ip = s.next_ip;
                s.next_ip = s.next_ip.wrapping_add(1).max(1);
                let Some(c) = s.conns.get_mut(&id) else { return true };
                c.player = Some(Player { mac, nick, game, group: None, ip });
                *logged = Some(c.origin);
            }
            OP_CONNECT => {
                let mut group = [0u8; GROUP_LEN];
                group.copy_from_slice(&packet[1..]);
                let Some(me) = c.player.clone() else { return false };
                leave_group(s, &me);
                let mut me = me;
                me.group = Some(group);
                let members = players_in(s, &me.game, &group);
                let mine = connect_packet(&me);
                for (other, m) in &members {
                    if *other == id {
                        continue;
                    }
                    send(s, *other, &mine);
                    send(s, id, &connect_packet(m));
                }
                let leader = *s.leaders.entry((me.game, group)).or_insert(me.mac);
                let mut ack = vec![OP_CONNECT_BSSID];
                ack.extend_from_slice(&leader);
                send(s, id, &ack);
                if let Some(c) = s.conns.get_mut(&id) {
                    c.player = Some(me);
                }
            }
            OP_DISCONNECT => {
                let Some(me) = c.player.clone() else { return false };
                leave_group(s, &me);
                if let Some(p) = s.conns.get_mut(&id).and_then(|c| c.player.as_mut()) {
                    p.group = None;
                }
            }
            OP_SCAN => {
                let Some(me) = c.player.clone() else { return false };
                let mut groups: Vec<([u8; GROUP_LEN], Mac)> = s.leaders.iter().filter(|((g, _), _)| *g == me.game).map(|((_, name), leader)| (*name, *leader)).collect();
                groups.sort();
                for (name, leader) in groups {
                    let mut v = vec![OP_SCAN];
                    v.extend_from_slice(&name);
                    v.extend_from_slice(&leader);
                    send(s, id, &v);
                }
                send(s, id, &[OP_SCAN_COMPLETE]);
            }
            OP_CHAT => {
                let Some(me) = c.player.clone() else { return false };
                let Some(group) = me.group.filter(|_| chat) else { continue };
                let mut v = vec![OP_CHAT];
                v.extend_from_slice(&packet[1..]);
                if let Some(last) = v.last_mut() {
                    *last = 0;
                }
                v.extend_from_slice(&me.nick);
                for (other, _) in players_in(s, &me.game, &group) {
                    if other != id {
                        send(s, other, &v);
                    }
                }
            }
            _ => {}
        }
    }
}

// ---- postoffice ----

/// `false` : connexion à couper.
fn post_pump(s: &mut State, id: ConnId) -> bool {
    let Some(c) = s.conns.get_mut(&id) else { return true };
    if matches!(c.post, Post::Init) {
        if c.init.is_none() {
            if c.buf.len() < INIT_LEN {
                return true;
            }
            let mut init = [0u8; INIT_LEN];
            init.copy_from_slice(&c.buf[..INIT_LEN]);
            c.buf.drain(..INIT_LEN);
            c.init = Some(init);
        }
        let Some(init) = c.init else { return true };
        if !post_init(s, id, &init) {
            return false;
        }
    }
    let Some(c) = s.conns.get_mut(&id) else { return true };
    match c.post.clone() {
        Post::Init => true,
        Post::Listen { .. } => {
            c.buf.clear();
            true
        }
        Post::Pdp { raw, port, .. } => loop {
            let Some(c) = s.conns.get_mut(&id) else { return true };
            if c.buf.len() < PDP_HEADER {
                return true;
            }
            let size = u32le(&c.buf, 10) as usize;
            if size > PDP_MAX {
                return false;
            }
            if c.buf.len() < PDP_HEADER + size {
                return true;
            }
            let block: Vec<u8> = c.buf.drain(..PDP_HEADER + size).collect();
            let (to, dport) = (mac_of(&block), u16le(&block, 8));
            let target = s.conns.iter().find(|(_, t)| matches!(t.post, Post::Pdp { mac, port: p, .. } if mac == to && p == dport)).map(|(t, _)| *t);
            if let Some(t) = target {
                let mut out = Vec::with_capacity(block.len());
                out.extend_from_slice(&raw);
                out.extend_from_slice(&port.to_le_bytes());
                out.extend_from_slice(&(size as u32).to_le_bytes());
                out.extend_from_slice(&block[PDP_HEADER..]);
                send(s, t, &out);
            }
        },
        Post::Ptp { peer: Some(peer), .. } => {
            // flux PTP : recopié tel quel (les deux bouts encadrent leurs blocs de la même façon)
            let data = std::mem::take(&mut c.buf);
            if !data.is_empty() {
                send(s, peer, &data);
            }
            true
        }
        Post::Ptp { peer: None, .. } => true,
    }
}

/// Présentation d'une connexion postoffice. `false` : à couper.
fn post_init(s: &mut State, id: ConnId, init: &[u8; INIT_LEN]) -> bool {
    let kind = i32::from_le_bytes([init[0], init[1], init[2], init[3]]);
    let mut raw = [0u8; 8];
    raw.copy_from_slice(&init[4..12]);
    let (src, sport) = (mac_of(&init[4..]), u16le(init, 12));
    let (dst, dport) = (mac_of(&init[14..]), u16le(init, 22));
    let now = Instant::now();
    match kind {
        INIT_PDP | INIT_PDP_UNRELIABLE => {
            replace(s, id, |p| matches!(p, Post::Pdp { mac, port, .. } if *mac == src && *port == sport));
            set_post(s, id, Post::Pdp { mac: src, port: sport, raw }, None);
        }
        INIT_PTP_LISTEN => {
            replace(s, id, |p| matches!(p, Post::Listen { mac, port } if *mac == src && *port == sport));
            set_post(s, id, Post::Listen { mac: src, port: sport }, None);
        }
        INIT_PTP_CONNECT => {
            let listener = s.conns.iter().find(|(_, c)| matches!(c.post, Post::Listen { mac, port } if mac == dst && port == dport)).map(|(l, _)| *l);
            let Some(listener) = listener else {
                // l'écoute peut arriver juste après : réessai pendant 2 s (`tick`)
                let c = s.conns.get_mut(&id).expect("connexion présente");
                let until = *c.retry_until.get_or_insert(now + LISTEN_WAIT);
                return now < until;
            };
            replace(s, id, |p| matches!(p, Post::Ptp { src: a, sport: b, dst: c, dport: d, connect: true, .. } if *a == src && *b == sport && *c == dst && *d == dport));
            let mut req = raw.to_vec();
            req.extend_from_slice(&sport.to_le_bytes());
            send(s, listener, &req);
            set_post(s, id, Post::Ptp { src, sport, dst, dport, peer: None, connect: true }, Some(now + ACCEPT_WAIT));
        }
        INIT_PTP_ACCEPT => {
            // l'acceptation de A (src) pour la demande de B (dst)
            let waiting = s.conns.iter().find(|(_, c)| matches!(c.post, Post::Ptp { src: a, sport: b, dst: c, dport: d, peer: None, connect: true } if a == dst && b == dport && c == src && d == sport)).map(|(w, _)| *w);
            let Some(waiting) = waiting else { return false };
            let mut to_connect = raw.to_vec();
            to_connect.extend_from_slice(&sport.to_le_bytes());
            let mut to_accept = init[14..22].to_vec();
            to_accept.extend_from_slice(&dport.to_le_bytes());
            if let Some(w) = s.conns.get_mut(&waiting) {
                if let Post::Ptp { peer, .. } = &mut w.post {
                    *peer = Some(id);
                }
                w.deadline = None;
            }
            set_post(s, id, Post::Ptp { src, sport, dst, dport, peer: Some(waiting), connect: false }, None);
            send(s, waiting, &to_connect);
            send(s, id, &to_accept);
            // données déjà envoyées par le demandeur avant l'acceptation
            if !post_pump(s, waiting) {
                drop_conn(s, waiting, true);
            }
        }
        _ => return false,
    }
    true
}

fn set_post(s: &mut State, id: ConnId, post: Post, deadline: Option<Instant>) {
    if let Some(c) = s.conns.get_mut(&id) {
        c.post = post;
        c.deadline = deadline;
        c.retry_until = None;
        c.init = None;
    }
}

/// Une session de même nom existait (la PSP a recréé sa socket) : l'ancienne part.
fn replace(s: &mut State, id: ConnId, same: impl Fn(&Post) -> bool) {
    let old: Vec<ConnId> = s.conns.iter().filter(|(o, c)| **o != id && c.kind == Kind::Post && same(&c.post)).map(|(o, _)| *o).collect();
    for o in old {
        drop_conn(s, o, true);
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::{mpsc, Arc};

    /// Connexion de test : ce que le serveur lui envoie, et si elle a été fermée.
    #[derive(Clone, Default)]
    pub struct Probe(Arc<Mutex<(Vec<u8>, bool)>>);

    impl Probe {
        pub fn take(&self) -> Vec<u8> {
            std::mem::take(&mut self.0.lock().unwrap().0)
        }
        pub fn closed(&self) -> bool {
            self.0.lock().unwrap().1
        }
    }

    impl Sink for Probe {
        fn send(&mut self, data: &[u8]) {
            self.0.lock().unwrap().0.extend_from_slice(data);
        }
        fn close(&mut self) {
            self.0.lock().unwrap().1 = true;
        }
    }

    fn open(hub: &Hub, kind: Kind, origin: Origin) -> (ConnId, Probe) {
        let p = Probe::default();
        (hub.open(kind, origin, Box::new(p.clone())), p)
    }

    pub fn login(mac: Mac, nick: &str, game: &[u8; 9]) -> Vec<u8> {
        let mut v = vec![OP_LOGIN];
        v.extend_from_slice(&mac);
        let mut n = [0u8; NICK_LEN];
        n[..nick.len()].copy_from_slice(nick.as_bytes());
        v.extend_from_slice(&n);
        v.extend_from_slice(game);
        v
    }

    fn connect(group: &[u8; 8]) -> Vec<u8> {
        let mut v = vec![OP_CONNECT];
        v.extend_from_slice(group);
        v
    }

    pub fn init(kind: i32, src: Mac, sport: u16, dst: Mac, dport: u16) -> Vec<u8> {
        let mut v = kind.to_le_bytes().to_vec();
        v.extend_from_slice(&src);
        v.extend_from_slice(&[0, 0]);
        v.extend_from_slice(&sport.to_le_bytes());
        v.extend_from_slice(&dst);
        v.extend_from_slice(&[0, 0]);
        v.extend_from_slice(&dport.to_le_bytes());
        v
    }

    const A: Mac = [0x02, 1, 1, 1, 1, 1];
    const B: Mac = [0x02, 2, 2, 2, 2, 2];
    const MH: &[u8; 9] = b"ULUS10391";

    #[test]
    fn groupe_annonce_meneur_et_depart() {
        let (tx, rx) = mpsc::channel();
        let hub = Hub::new(true, Some(tx));
        let (a, pa) = open(&hub, Kind::Ctl, Origin::Local);
        let (b, pb) = open(&hub, Kind::Ctl, Origin::Peer(3));
        // présentation en deux morceaux : le paquet est attendu en entier
        let la = login(A, "Lea", MH);
        hub.feed(a, &la[..50]);
        assert!(rx.try_recv().is_err());
        hub.feed(a, &la[50..]);
        assert_eq!(rx.try_recv().unwrap(), Origin::Local);
        hub.feed(b, &login(B, "Tom", MH));
        assert_eq!(rx.try_recv().unwrap(), Origin::Peer(3));
        hub.feed(a, &connect(b"MHP2G\0\0\0"));
        let ack = pa.take();
        assert_eq!(ack, [&[OP_CONNECT_BSSID][..], &A].concat(), "A crée le groupe et le mène");
        hub.feed(b, &connect(b"MHP2G\0\0\0"));
        let got_b = pb.take();
        // B apprend A (pseudo, MAC, numéro 1), puis le meneur A
        assert_eq!(got_b[0], OP_CONNECT);
        assert_eq!(&got_b[1..4], b"Lea");
        assert_eq!(&got_b[1 + NICK_LEN..1 + NICK_LEN + 6], &A);
        assert_eq!(u32le(&got_b, 1 + NICK_LEN + 6), 1, "un numéro, pas une adresse");
        assert_eq!(&got_b[139..], &[&[OP_CONNECT_BSSID][..], &A].concat()[..]);
        // A apprend B
        let got_a = pa.take();
        assert_eq!((got_a[0], &got_a[1 + NICK_LEN..1 + NICK_LEN + 6]), (OP_CONNECT, &B[..]));
        // recherche : le groupe et son meneur
        hub.feed(b, &[OP_SCAN]);
        let scan = pb.take();
        assert_eq!(scan, [&[OP_SCAN][..], b"MHP2G\0\0\0", &A, &[OP_SCAN_COMPLETE]].concat());
        // tchat entre amis : à l'autre seulement, avec le pseudo
        let mut chat = vec![OP_CHAT];
        chat.extend_from_slice(&[b'a'; CHAT_LEN]);
        hub.feed(a, &chat);
        let c = pb.take();
        assert_eq!((c[0], c.len(), &c[1 + CHAT_LEN..1 + CHAT_LEN + 3]), (OP_CHAT, 1 + CHAT_LEN + NICK_LEN, &b"Lea"[..]));
        assert!(pa.take().is_empty());
        // B part : A est prévenu par le numéro de B
        hub.close(b);
        assert_eq!(pa.take(), [&[OP_DISCONNECT][..], &2u32.to_le_bytes()].concat());
        assert!(!pb.closed(), "fermée de l'autre côté : rien à refermer");
    }

    #[test]
    fn tchat_coupe_hors_amis_et_paquets_invalides() {
        let hub = Hub::new(false, None);
        let (a, pa) = open(&hub, Kind::Ctl, Origin::Local);
        let (b, pb) = open(&hub, Kind::Ctl, Origin::Peer(1));
        hub.feed(a, &login(A, "Lea", MH));
        hub.feed(b, &login(B, "Tom", MH));
        hub.feed(a, &connect(b"G\0\0\0\0\0\0\0"));
        hub.feed(b, &connect(b"G\0\0\0\0\0\0\0"));
        pa.take();
        pb.take();
        let mut chat = vec![OP_CHAT];
        chat.extend_from_slice(&[b'x'; CHAT_LEN]);
        hub.feed(a, &chat);
        assert!(pb.take().is_empty(), "salon public : tchat de PPSSPP non transmis");
        // groupe avant présentation, code inconnu, MAC nulle : connexion coupée
        let (c, pc) = open(&hub, Kind::Ctl, Origin::Peer(2));
        hub.feed(c, &connect(b"G\0\0\0\0\0\0\0"));
        assert!(pc.closed());
        let (d, pd) = open(&hub, Kind::Ctl, Origin::Peer(2));
        hub.feed(d, &login([0x09, 0, 0, 0, 0, 0], "x", MH));
        assert!(pd.closed());
        let (e, pe) = open(&hub, Kind::Ctl, Origin::Peer(2));
        hub.feed(e, &login([2, 3, 3, 3, 3, 3], "x", b"ulus10391"));
        assert!(pe.closed());
        // invité parti : toutes ses connexions fermées, A prévenu
        hub.close_origin(Origin::Peer(1));
        assert!(pb.closed());
        assert_eq!(pa.take()[0], OP_DISCONNECT);
        assert_eq!(hub.count(), 1);
    }

    #[test]
    fn pdp_par_mac_et_port() {
        let hub = Hub::new(true, None);
        let (a, pa) = open(&hub, Kind::Post, Origin::Local);
        let (b, pb) = open(&hub, Kind::Post, Origin::Peer(1));
        hub.feed(a, &init(INIT_PDP, A, 0x30, [0; 6], 0));
        hub.feed(b, &init(INIT_PDP, B, 0x31, [0; 6], 0));
        // A → B (port 0x31) : B reçoit l'adresse et le port de A
        let mut block = B.to_vec();
        block.extend_from_slice(&[0, 0]);
        block.extend_from_slice(&0x31u16.to_le_bytes());
        block.extend_from_slice(&5u32.to_le_bytes());
        block.extend_from_slice(b"hello");
        hub.feed(a, &block[..10]);
        hub.feed(a, &block[10..]);
        let got = pb.take();
        assert_eq!(&got[..6], &A);
        assert_eq!((u16le(&got, 8), u32le(&got, 10), &got[14..]), (0x30, 5, &b"hello"[..]));
        // port inconnu : jeté sans couper
        let mut lost = block.clone();
        lost[8] = 0x99;
        hub.feed(a, &lost);
        assert!(pb.take().is_empty() && !pa.closed());
        // bloc trop gros : coupé
        let mut huge = B.to_vec();
        huge.extend_from_slice(&[0, 0, 0x31, 0]);
        huge.extend_from_slice(&((PDP_MAX + 1) as u32).to_le_bytes());
        hub.feed(a, &huge);
        assert!(pa.closed());
        // même PSP, même port : la nouvelle session remplace l'ancienne
        let (b2, _pb2) = open(&hub, Kind::Post, Origin::Peer(1));
        hub.feed(b2, &init(INIT_PDP_UNRELIABLE, B, 0x31, [0; 6], 0));
        assert!(pb.closed());
    }

    #[test]
    fn ptp_demande_acceptation_et_flux() {
        let hub = Hub::new(true, None);
        let (l, pl) = open(&hub, Kind::Post, Origin::Local);
        hub.feed(l, &init(INIT_PTP_LISTEN, A, 0x50, [0; 6], 0));
        // B demande A:0x50 depuis son port 0x60, avec déjà des données
        let (c, pc) = open(&hub, Kind::Post, Origin::Peer(1));
        let mut first = init(INIT_PTP_CONNECT, B, 0x60, A, 0x50);
        first.extend_from_slice(&[3, 0, 0, 0, b'a', b'b', b'c']);
        hub.feed(c, &first);
        let req = pl.take();
        assert_eq!((&req[..6], u16le(&req, 8)), (&B[..], 0x60), "l'écoute apprend qui demande");
        // A accepte : chacun reçoit l'autre bout, puis les données passent
        let (acc, pacc) = open(&hub, Kind::Post, Origin::Local);
        hub.feed(acc, &init(INIT_PTP_ACCEPT, A, 0x50, B, 0x60));
        let to_c = pc.take();
        assert_eq!((&to_c[..6], u16le(&to_c, 8)), (&A[..], 0x50));
        let to_acc = pacc.take();
        assert_eq!((&to_acc[..6], u16le(&to_acc, 8), &to_acc[10..]), (&B[..], 0x60, &[3, 0, 0, 0, b'a', b'b', b'c'][..]));
        hub.feed(acc, b"\x02\0\0\0ok");
        assert_eq!(pc.take(), b"\x02\0\0\0ok");
        // fin de l'acceptation : la demande est fermée aussi
        hub.close(acc);
        assert!(pc.closed());
        // acceptation sans demande : coupée
        let (x, px) = open(&hub, Kind::Post, Origin::Local);
        hub.feed(x, &init(INIT_PTP_ACCEPT, A, 0x50, B, 0x61));
        assert!(px.closed());
    }

    #[test]
    fn demande_avant_l_ecoute_puis_delai() {
        let hub = Hub::new(true, None);
        let (c, pc) = open(&hub, Kind::Post, Origin::Peer(1));
        hub.feed(c, &init(INIT_PTP_CONNECT, B, 0x60, A, 0x50));
        assert!(!pc.closed(), "l'écoute peut arriver juste après");
        let (l, pl) = open(&hub, Kind::Post, Origin::Local);
        hub.feed(l, &init(INIT_PTP_LISTEN, A, 0x50, [0; 6], 0));
        hub.tick();
        assert_eq!(&pl.take()[..6], &B);
        // demande vers une écoute qui n'existe pas : coupée après 2 s
        let (d, pd) = open(&hub, Kind::Post, Origin::Peer(1));
        hub.feed(d, &init(INIT_PTP_CONNECT, B, 0x61, A, 0x77));
        if let Some(c) = hub.lock().conns.get_mut(&d) {
            c.retry_until = Some(Instant::now() - Duration::from_millis(1));
        }
        hub.tick();
        assert!(pd.closed());
        // type de présentation inconnu : coupée
        let (e, pe) = open(&hub, Kind::Post, Origin::Peer(1));
        hub.feed(e, &init(9, B, 1, A, 1));
        assert!(pe.closed());
    }
}
