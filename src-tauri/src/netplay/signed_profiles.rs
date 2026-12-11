//! Profils de jeu servis par iNetbox, signés (`docs/ONLINE-MULTIPLAYER.md` §7.5).
//!
//! `GET /v1/netplay/profiles` rend une enveloppe `{ format, body, signature }` : `body` est le texte
//! exact d'un fichier de profils (même forme que `resources/netplay-profiles.json`), `signature` la
//! signature Ed25519 de `CONTEXT + "\n" + body` par la clé de publication, gardée hors ligne.
//! iNetbox ne fait que servir ce fichier : un serveur compromis ne peut rien y changer.
//!
//! Données seulement, aucun code. Le fichier n'est pris que si la signature vient d'une clé de
//! `PUBLISHER_KEYS`, que son contenu suit les règles de `profiles::validate` et que son numéro de
//! publication (`version`) dépasse celui en place (embarqué ou cache) : un ancien fichier signé
//! rejoué ne fait pas revenir en arrière. À défaut (réseau, signature, version), les profils en
//! place restent : ceux du cache s'il est valide, sinon ceux livrés avec iBox.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::remote_play::signaling::identity;

use super::profiles::{self, Flaw, Profiles, Store};

/// Préfixe signé avec le corps : une signature de profils ne vaut pour rien d'autre.
pub const CONTEXT: &str = "ibox-netplay-profiles/1";
/// Format de l'enveloppe.
pub const ENVELOPE_FORMAT: u32 = 1;
/// Taille maximale de l'enveloppe.
pub const MAX_BYTES: usize = 256 * 1024;
/// Copie de la dernière enveloppe acceptée, dans le dossier des données d'iBox.
pub const CACHE_FILE: &str = "netplay-profiles.signed.json";
/// Première demande après le démarrage, puis intervalle.
const FIRST_DELAY: Duration = Duration::from_secs(30);
const REFRESH: Duration = Duration::from_secs(12 * 3600);

/// Clés publiques de publication (Ed25519, base64url sans remplissage, 43 caractères).
/// Sans clé, aucun fichier servi ne serait accepté et iBox ne le demanderait même pas.
/// Clé privée hors ligne (`ibox-netplay-profiles.key`, créée le 09/12/2026). Mode d'emploi : §7.5.
pub const PUBLISHER_KEYS: &[&str] = &["5HlELsGVymYp3GmVxRB_tqGh_VUE6WNgXMKyJCanufU"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Envelope {
    pub format: u32,
    pub body: String,
    pub signature: String,
}

/// Raison d'un refus (journal seulement).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reject {
    TooLarge,
    Malformed,
    NoKey,
    BadSignature,
    Invalid(Flaw),
    /// Numéro de publication pas plus récent que celui en place.
    Stale { version: u64, floor: u64 },
}

fn signed_bytes(body: &str) -> Vec<u8> {
    format!("{CONTEXT}\n{body}").into_bytes()
}

/// Clés acceptées : celles de l'application ; dans un build de développement seulement,
/// `IBOX_NETPLAY_PROFILES_KEY` en ajoute une (essais avec une clé de test).
pub fn trusted_keys() -> Vec<String> {
    let mut keys: Vec<String> = PUBLISHER_KEYS.iter().map(|k| k.to_string()).collect();
    if cfg!(debug_assertions) {
        if let Ok(k) = std::env::var("IBOX_NETPLAY_PROFILES_KEY") {
            if !k.trim().is_empty() {
                keys.push(k.trim().to_string());
            }
        }
    }
    keys
}

/// Ouvre une enveloppe : signature d'une clé connue, contenu valide, numéro au-delà de `floor`.
pub fn open(raw: &[u8], keys: &[String], floor: u64) -> Result<Profiles, Reject> {
    if raw.len() > MAX_BYTES {
        return Err(Reject::TooLarge);
    }
    let env: Envelope = serde_json::from_slice(raw).map_err(|_| Reject::Malformed)?;
    if env.format != ENVELOPE_FORMAT {
        return Err(Reject::Malformed);
    }
    if keys.is_empty() {
        return Err(Reject::NoKey);
    }
    let data = signed_bytes(&env.body);
    let signed = keys.iter().any(|k| identity::parse_public(k).is_ok_and(|key| identity::verify(&key, &data, &env.signature).is_ok()));
    if !signed {
        return Err(Reject::BadSignature);
    }
    let all: Profiles = serde_json::from_str(&env.body).map_err(|_| Reject::Invalid(Flaw::Format))?;
    profiles::validate(&all).map_err(Reject::Invalid)?;
    if all.version <= floor {
        return Err(Reject::Stale { version: all.version, floor });
    }
    Ok(all)
}

/// Démarrage : reprend le cache s'il est toujours valide et plus récent que l'embarqué ; sinon l'efface.
pub fn load_cache(store: &Store, dir: &Path, keys: &[String]) -> Option<u64> {
    let path = dir.join(CACHE_FILE);
    let raw = std::fs::read(&path).ok()?;
    match open(&raw, keys, profiles::embedded_version()) {
        Ok(all) => {
            let v = all.version;
            store.install(all);
            Some(v)
        }
        Err(reason) => {
            eprintln!("iBox : profils en ligne du cache écartés ({reason:?})");
            let _ = std::fs::remove_file(&path);
            None
        }
    }
}

/// Résultat d'une actualisation.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    /// Aucune clé de publication : rien demandé.
    NoKey,
    /// Rien de publié sur iNetbox (404).
    NotPublished,
    /// Réseau ou serveur indisponible : profils en place gardés.
    Unreachable,
    Rejected(Reject),
    Installed(u64),
}

/// Actualise : `fetch` rend l'enveloppe servie (`None` : rien de publié). Une enveloppe acceptée
/// est écrite dans le cache puis mise en place.
pub fn refresh_with(store: &Store, dir: &Path, keys: &[String], fetch: impl FnOnce() -> Result<Option<Vec<u8>>, ()>) -> Outcome {
    if keys.is_empty() {
        return Outcome::NoKey;
    }
    let raw = match fetch() {
        Ok(Some(raw)) => raw,
        Ok(None) => return Outcome::NotPublished,
        Err(()) => return Outcome::Unreachable,
    };
    match open(&raw, keys, store.version()) {
        Ok(all) => {
            let v = all.version;
            let tmp = dir.join(format!("{CACHE_FILE}.tmp"));
            if std::fs::create_dir_all(dir).is_ok() && std::fs::write(&tmp, &raw).is_ok() {
                let _ = std::fs::rename(&tmp, dir.join(CACHE_FILE));
            }
            store.install(all);
            Outcome::Installed(v)
        }
        Err(reason) => Outcome::Rejected(reason),
    }
}

pub fn url() -> String {
    format!("{}/v1/netplay/profiles", crate::inetbox::service_url().trim_end_matches('/'))
}

/// Demande l'enveloppe à iNetbox (route publique, sans compte).
fn fetch(url: &str) -> Result<Option<Vec<u8>>, ()> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(20))
        .connect_timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("iBox/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| ())?;
    let parsed = reqwest::Url::parse(url).map_err(|_| ())?;
    let resp = crate::client_proof::attach(client.get(parsed.clone()), "GET", &parsed).send().map_err(|_| ())?;
    match resp.status().as_u16() {
        404 => Ok(None),
        200 => {
            let mut buf = Vec::new();
            resp.take(MAX_BYTES as u64 + 1).read_to_end(&mut buf).map_err(|_| ())?;
            Ok(Some(buf))
        }
        _ => Err(()),
    }
}

/// Démarrage d'iBox : cache tout de suite, puis iNetbox après 30 s et toutes les 12 h, en arrière-plan.
pub fn start(dir: PathBuf) {
    let keys = trusted_keys();
    if keys.is_empty() {
        // aucune clé : le cache ne pourrait pas être vérifié, l'embarqué sert
        return;
    }
    let _ = std::thread::Builder::new().name("netplay-profiles".into()).spawn(move || {
        load_cache(&profiles::STORE, &dir, &keys);
        std::thread::sleep(FIRST_DELAY);
        let url = url();
        loop {
            match refresh_with(&profiles::STORE, &dir, &keys, || fetch(&url)) {
                Outcome::Installed(v) => eprintln!("iBox : profils en ligne {v} en place"),
                Outcome::Rejected(r) => eprintln!("iBox : profils en ligne refusés ({r:?})"),
                _ => {}
            }
            std::thread::sleep(REFRESH);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
    use base64::Engine;
    use ed25519_dalek::{Signer, SigningKey};

    fn key(seed: u8) -> SigningKey {
        SigningKey::from_bytes(&[seed; 32])
    }

    fn public(k: &SigningKey) -> String {
        B64.encode(k.verifying_key().to_bytes())
    }

    /// Fichier embarqué avec un autre numéro de publication.
    fn body(version: u64) -> String {
        let mut v: serde_json::Value = serde_json::from_str(include_str!("../../resources/netplay-profiles.json")).unwrap();
        v["version"] = version.into();
        v["platforms"]["snes"]["maxPlayers"] = 2.into();
        serde_json::to_string(&v).unwrap()
    }

    fn envelope(body: &str, k: &SigningKey) -> Vec<u8> {
        let signature = B64.encode(k.sign(&signed_bytes(body)).to_bytes());
        serde_json::to_vec(&Envelope { format: 1, body: body.into(), signature }).unwrap()
    }

    fn keys() -> Vec<String> {
        vec![public(&key(7))]
    }

    #[test]
    fn signature_valide_acceptee() {
        let all = open(&envelope(&body(5), &key(7)), &keys(), 1).unwrap();
        assert_eq!(all.version, 5);
        // une seconde clé connue (rotation) suffit
        let both = vec![public(&key(9)), public(&key(7))];
        assert!(open(&envelope(&body(5), &key(7)), &both, 1).is_ok());
    }

    #[test]
    fn signature_falsifiee_refusee() {
        let good = envelope(&body(5), &key(7));
        // corps changé après la signature
        let mut env: Envelope = serde_json::from_slice(&good).unwrap();
        env.body = env.body.replace("\"maxPlayers\":2", "\"maxPlayers\":3");
        assert_ne!(env.body, body(5));
        assert_eq!(open(&serde_json::to_vec(&env).unwrap(), &keys(), 1).err(), Some(Reject::BadSignature));
        // signé par une clé inconnue
        assert_eq!(open(&envelope(&body(5), &key(8)), &keys(), 1).err(), Some(Reject::BadSignature));
        // signature d'un autre usage (sans le préfixe)
        let raw = B64.encode(key(7).sign(body(5).as_bytes()).to_bytes());
        let other = serde_json::to_vec(&Envelope { format: 1, body: body(5), signature: raw }).unwrap();
        assert_eq!(open(&other, &keys(), 1).err(), Some(Reject::BadSignature));
    }

    #[test]
    fn signature_absente_refusee() {
        let empty = serde_json::to_vec(&Envelope { format: 1, body: body(5), signature: String::new() }).unwrap();
        assert_eq!(open(&empty, &keys(), 1).err(), Some(Reject::BadSignature));
        let missing = serde_json::to_vec(&serde_json::json!({ "format": 1, "body": body(5) })).unwrap();
        assert_eq!(open(&missing, &keys(), 1).err(), Some(Reject::Malformed));
        // fichier de profils brut, sans enveloppe
        assert_eq!(open(body(5).as_bytes(), &keys(), 1).err(), Some(Reject::Malformed));
        // aucune clé de publication dans l'application
        assert_eq!(open(&envelope(&body(5), &key(7)), &[], 1).err(), Some(Reject::NoKey));
    }

    #[test]
    fn version_et_contenu() {
        assert_eq!(open(&envelope(&body(1), &key(7)), &keys(), 1).err(), Some(Reject::Stale { version: 1, floor: 1 }));
        assert_eq!(open(&envelope(&body(3), &key(7)), &keys(), 4).err(), Some(Reject::Stale { version: 3, floor: 4 }));
        // format inconnu, bien signé
        let future = body(5).replacen("\"v\":1", "\"v\":2", 1);
        assert_eq!(open(&envelope(&future, &key(7)), &keys(), 1).err(), Some(Reject::Invalid(Flaw::Format)));
        // valeur hors bornes, bien signée
        let wild = body(5).replace("\"maxPlayers\":2", "\"maxPlayers\":40");
        assert_eq!(open(&envelope(&wild, &key(7)), &keys(), 1).err(), Some(Reject::Invalid(Flaw::MaxPlayers)));
        let mut env: Envelope = serde_json::from_slice(&envelope(&body(5), &key(7))).unwrap();
        env.format = 2;
        assert_eq!(open(&serde_json::to_vec(&env).unwrap(), &keys(), 1).err(), Some(Reject::Malformed));
        assert_eq!(open(&vec![b' '; MAX_BYTES + 1], &keys(), 1).err(), Some(Reject::TooLarge));
    }

    #[test]
    fn actualisation_cache_et_repli() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new();
        let embedded = profiles::embedded_version();
        assert_eq!(store.version(), embedded);
        // sans clé, rien n'est demandé
        assert_eq!(refresh_with(&store, dir.path(), &[], || panic!("aucune demande")), Outcome::NoKey);
        // réseau absent, rien publié, signature fausse : l'embarqué reste
        assert_eq!(refresh_with(&store, dir.path(), &keys(), || Err(())), Outcome::Unreachable);
        assert_eq!(refresh_with(&store, dir.path(), &keys(), || Ok(None)), Outcome::NotPublished);
        let forged = envelope(&body(embedded + 1), &key(8));
        assert_eq!(refresh_with(&store, dir.path(), &keys(), || Ok(Some(forged))), Outcome::Rejected(Reject::BadSignature));
        assert_eq!(store.version(), embedded);
        assert!(!dir.path().join(CACHE_FILE).exists());
        // fichier signé et plus récent : en place et en cache
        let v = embedded + 1;
        assert_eq!(refresh_with(&store, dir.path(), &keys(), || Ok(Some(envelope(&body(v), &key(7))))), Outcome::Installed(v));
        assert_eq!(store.version(), v);
        assert_eq!(store.current().platforms["snes"].max_players, 2);
        // le même fichier rejoué ne change rien
        assert!(matches!(refresh_with(&store, dir.path(), &keys(), || Ok(Some(envelope(&body(v), &key(7))))), Outcome::Rejected(Reject::Stale { .. })));
        // redémarrage : le cache est repris
        let next = Store::new();
        assert_eq!(load_cache(&next, dir.path(), &keys()), Some(v));
        assert_eq!(next.version(), v);
        // cache abîmé : écarté et effacé, l'embarqué sert
        std::fs::write(dir.path().join(CACHE_FILE), b"{\"format\":1,\"body\":\"{}\",\"signature\":\"x\"}").unwrap();
        let after = Store::new();
        assert_eq!(load_cache(&after, dir.path(), &keys()), None);
        assert_eq!(after.version(), embedded);
        assert!(!dir.path().join(CACHE_FILE).exists());
    }

    /// Enveloppe produite par `scripts/netplay-profiles.mjs sign` avec une clé de test (Node → Rust).
    #[test]
    fn enveloppe_du_script_de_signature() {
        let raw = include_bytes!("../../../docs/online-multiplayer/fixtures/netplay-profiles-signed.json");
        let test_key = include_str!("../../../docs/online-multiplayer/fixtures/netplay-profiles-test-key.pub.txt").trim().to_string();
        let all = open(raw, &[test_key.clone()], 0).unwrap();
        assert!(all.version >= 1);
        assert_eq!(open(raw, &keys(), 0).err(), Some(Reject::BadSignature));
        assert!(!PUBLISHER_KEYS.contains(&test_key.as_str()), "la clé de test ne doit jamais être une clé de publication");
    }
}
