//! Preuve « iBox officiel » envoyée à iNetbox avec chaque requête.
//!
//! La clé (`id:secret`) n'existe que dans les iBox compilés par scripts/release.ps1 (build.rs) :
//! un iBox recompilé depuis le code public n'en a pas, et iNetbox le refuse. En-tête
//! `x-ibox-client: <id>.<horodatage ms>.<HMAC-SHA256 hex>` sur `<horodatage>.<MÉTHODE>.<chemin>`
//! (chemin sans la requête). Vérifié par `services/inetbox/src/client-proof.ts`.
use sha2::{Digest, Sha256};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

pub(crate) const HEADER: &str = "x-ibox-client";

// Doit rester identique à `MASK` dans build.rs.
const MASK: &[u8] = b"iBox-carnets-7f3a";

/// Adresse d'iNetbox de cette compilation (vide : pas de serveur en ligne).
pub(crate) const SERVICE: &str = env!("IBOX_INETBOX_SERVICE");

fn key() -> Option<&'static (String, Vec<u8>)> {
    static KEY: OnceLock<Option<(String, Vec<u8>)>> = OnceLock::new();
    KEY.get_or_init(|| {
        let packed = env!("IBOX_CLIENT_KEY_PACKED");
        let bytes: Vec<u8> = (0..packed.len() / 2)
            .filter_map(|i| u8::from_str_radix(&packed[2 * i..2 * i + 2], 16).ok())
            .enumerate()
            .map(|(i, b)| b ^ MASK[i % MASK.len()])
            .collect();
        let text = String::from_utf8(bytes).ok()?;
        let (id, secret) = text.split_once(':')?;
        (!id.is_empty() && !secret.is_empty()).then(|| (id.to_string(), secret.as_bytes().to_vec()))
    })
    .as_ref()
}

fn hmac(key: &[u8], message: &[u8]) -> [u8; 32] {
    let mut block = [0u8; 64];
    if key.len() > 64 {
        block[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(block.map(|b| b ^ 0x36));
    inner.update(message);
    let mut outer = Sha256::new();
    outer.update(block.map(|b| b ^ 0x5c));
    outer.update(inner.finalize());
    outer.finalize().into()
}

fn sign(id: &str, secret: &[u8], at: u128, method: &str, path: &str) -> String {
    let mac = hmac(secret, format!("{at}.{}.{path}", method.to_ascii_uppercase()).as_bytes());
    let hex: String = mac.iter().map(|b| format!("{b:02x}")).collect();
    format!("{id}.{at}.{hex}")
}

/// Valeur de l'en-tête pour `method` sur `path` (chemin de l'URL, sans `?…`) ;
/// `None` dans un iBox sans clé (compilation hors publication).
pub(crate) fn proof(method: &str, path: &str) -> Option<String> {
    let (id, secret) = key()?;
    let at = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis();
    Some(sign(id, secret, at, method, path))
}

/// Ajoute la preuve à une requête reqwest (bloquante) vers iNetbox.
pub(crate) fn attach(request: reqwest::blocking::RequestBuilder, method: &str, url: &reqwest::Url) -> reqwest::blocking::RequestBuilder {
    match proof(method, url.path()) {
        Some(value) => request.header(HEADER, value),
        None => request,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hmac_rfc4231_cas_2() {
        let mac = hmac(b"Jefe", b"what do ya want for nothing?");
        let hex: String = mac.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
    }

    #[test]
    fn forme_de_la_preuve() {
        // même valeur attendue dans services/inetbox/test/client-proof.test.ts
        let value = sign("k1", b"secret-de-test", 1_700_000_000_000, "get", "/v1/me");
        assert_eq!(value, format!("k1.1700000000000.{}", {
            let mac = hmac(b"secret-de-test", b"1700000000000.GET./v1/me");
            mac.iter().map(|b| format!("{b:02x}")).collect::<String>()
        }));
        assert!(value.starts_with("k1.1700000000000."));
        assert_eq!(value.len(), "k1.1700000000000.".len() + 64);
    }
}
