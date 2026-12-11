fn main() {
    screenscraper_dev();
    inetbox_client();
    delay_load_media_foundation();
    tauri_build::build()
}

/// Media Foundation (clips, Remote Play) manque sur les éditions « N » de Windows : importé
/// directement, il empêchait iBox de démarrer. Chargé à la demande, il n'est requis qu'à
/// l'usage ; `remote_play::encode::mf::media_foundation_available` vérifie avant tout appel.
fn delay_load_media_foundation() {
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("msvc") {
        return;
    }
    for dll in ["mfplat.dll", "mfreadwrite.dll"] {
        println!("cargo:rustc-link-arg=/DELAYLOAD:{dll}");
    }
    println!("cargo:rustc-link-arg=delayimp.lib");
}

/// Identifiants développeur ScreenScraper : fournis au moment de la compilation
/// (`IBOX_SS_DEVID`, `IBOX_SS_DEVPASSWORD`, `IBOX_SS_SOFTNAME`, posés par scripts/release.ps1),
/// sinon lus dans `Documents\iBox-sauvegarde\signature\screenscraper.txt` (lignes « # » et vides
/// ignorées ; puis devid, devpassword, softname facultatif). Jamais présents dans les sources :
/// ils sont brouillés pour ne pas apparaître en clair dans l'exécutable. Sans eux, la source
/// ScreenScraper (manuels et images de boîte) est simplement absente.
fn screenscraper_dev() {
    for var in ["IBOX_SS_DEVID", "IBOX_SS_DEVPASSWORD", "IBOX_SS_SOFTNAME"] {
        println!("cargo:rerun-if-env-changed={var}");
    }
    let file = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(|home| {
        std::path::Path::new(&home).join("Documents").join("iBox-sauvegarde").join("signature").join("screenscraper.txt")
    });
    if let Some(file) = &file { println!("cargo:rerun-if-changed={}", file.display()); }
    let lines: Vec<String> = file
        .and_then(|f| std::fs::read_to_string(f).ok())
        .map(|t| t.lines().map(|l| l.trim().trim_start_matches('\u{feff}')).filter(|l| !l.is_empty() && !l.starts_with('#')).map(String::from).collect())
        .unwrap_or_default();
    let pick = |var: &str, index: usize| {
        std::env::var(var).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).or_else(|| lines.get(index).cloned()).unwrap_or_default()
    };
    let (id, pw) = (pick("IBOX_SS_DEVID", 0), pick("IBOX_SS_DEVPASSWORD", 1));
    let soft = Some(pick("IBOX_SS_SOFTNAME", 2)).filter(|s| !s.is_empty()).unwrap_or_else(|| "iBox".into());
    let packed = if id.is_empty() || pw.is_empty() {
        String::new()
    } else {
        format!("{id}\n{pw}\n{soft}").bytes().enumerate().map(|(i, b)| format!("{:02x}", b ^ MASK[i % MASK.len()])).collect()
    };
    println!("cargo:rustc-env=IBOX_SS_DEV_PACKED={packed}");
}

/// Adresse d'iNetbox et clé des iBox officiels : jamais dans les sources. Lues dans
/// `IBOX_INETBOX_URL` et `IBOX_CLIENT_KEY` (posés par scripts/release.ps1), sinon dans
/// `Documents\iBox-sauvegarde\signature\inetbox.txt` (ligne 1 : adresse, ligne 2 : `id:secret`).
/// Sans elles, l'iBox compilé n'a pas de serveur en ligne. La clé est brouillée dans l'exécutable.
fn inetbox_client() {
    println!("cargo:rerun-if-env-changed=IBOX_INETBOX_URL");
    println!("cargo:rerun-if-env-changed=IBOX_CLIENT_KEY");
    let file = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(|home| {
        std::path::Path::new(&home).join("Documents").join("iBox-sauvegarde").join("signature").join("inetbox.txt")
    });
    if let Some(file) = &file { println!("cargo:rerun-if-changed={}", file.display()); }
    let lines: Vec<String> = file
        .and_then(|f| std::fs::read_to_string(f).ok())
        .map(|t| t.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')).map(String::from).collect())
        .unwrap_or_default();
    let pick = |var: &str, index: usize| {
        std::env::var(var).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).or_else(|| lines.get(index).cloned()).unwrap_or_default()
    };
    let url = pick("IBOX_INETBOX_URL", 0);
    let key = pick("IBOX_CLIENT_KEY", 1);
    let packed: String = key.bytes().enumerate().map(|(i, b)| format!("{:02x}", b ^ MASK[i % MASK.len()])).collect();
    println!("cargo:rustc-env=IBOX_INETBOX_SERVICE={url}");
    println!("cargo:rustc-env=IBOX_CLIENT_KEY_PACKED={packed}");
}

// Doit rester identique à `manuals::screenscraper::MASK`.
const MASK: &[u8] = b"iBox-carnets-7f3a";
