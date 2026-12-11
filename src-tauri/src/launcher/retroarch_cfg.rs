//! Réglages de RetroArch posés pour une partie par `--appendconfig`, puis remis comme avant.
//!
//! RetroArch **réécrit dans `retroarch.cfg`** à la fermeture les réglages lus dans un appendconfig
//! (`docs/REMOTE-PLAY.md` §17). iBox relève donc avant la partie les lignes des clés qu'il pose et
//! les remet ensuite (clé absente avant → retirée), sans toucher aux autres réglages que RetroArch
//! a écrits. Commun au Network RetroPad du Remote Play et à Online Multiplayer
//! (`docs/ONLINE-MULTIPLAYER.md` §8.3) : plusieurs fichiers d'iBox se cumulent dans un seul
//! `--appendconfig=a|b` (séparateur `|` documenté par RetroArch).

use std::path::{Path, PathBuf};

/// Réglages à poser : (clé, valeur sans guillemets).
pub type Settings = Vec<(String, String)>;

/// Lignes d'origine des clés posées (None : clé absente, valeur par défaut de RetroArch).
pub type Snapshot = Vec<(String, Option<String>)>;

/// Préfixe des fichiers écrits par iBox (reconnus pour être cumulés).
pub const FILE_PREFIX: &str = "ibox-";

fn key_of(line: &str) -> Option<&str> {
    let (k, _) = line.split_once('=')?;
    let k = k.trim();
    (!k.is_empty() && !k.starts_with('#')).then_some(k)
}

/// Texte d'un fichier appendconfig. Les valeurs sont échappées : ni guillemet ni saut de ligne.
pub fn render(title: &str, settings: &Settings) -> String {
    let mut s = format!("# iBox : {title}, retire apres la partie\n");
    for (k, v) in settings {
        let clean: String = v.chars().filter(|c| *c != '"' && *c != '\n' && *c != '\r').collect();
        s.push_str(&format!("{k} = \"{clean}\"\n"));
    }
    s
}

pub fn snapshot(cfg: &str, keys: &[String]) -> Snapshot {
    keys.iter()
        .map(|k| {
            let line = cfg.lines().find(|l| key_of(l) == Some(k.as_str())).map(str::to_string);
            (k.clone(), line)
        })
        .collect()
}

/// Remet les clés de `snap` dans `cfg` ; None si le fichier est déjà comme avant.
pub fn restore(cfg: &str, snap: &Snapshot) -> Option<String> {
    let mut out: Vec<String> = Vec::new();
    let mut placed: Vec<&str> = Vec::new();
    for line in cfg.lines() {
        match key_of(line).and_then(|k| snap.iter().find(|(s, _)| s == k)) {
            Some((k, original)) => {
                // première occurrence : la ligne d'origine à sa place ; doublons et clé absente avant : retirés
                if !placed.contains(&k.as_str()) {
                    placed.push(k);
                    if let Some(o) = original {
                        out.push(o.clone());
                    }
                }
            }
            None => out.push(line.to_string()),
        }
    }
    for (k, original) in snap {
        if let (false, Some(o)) = (placed.contains(&k.as_str()), original) {
            out.push(o.clone());
        }
    }
    let mut text = out.join("\n");
    if cfg.ends_with('\n') || (cfg.is_empty() && !text.is_empty()) {
        text.push('\n');
    }
    (text != cfg).then_some(text)
}

/// `retroarch.cfg` lu par ce RetroArch : à côté du programme (Windows, version portable), sinon
/// le dossier de configuration (Linux, Flatpak compris).
pub fn config_path(exe: &Path) -> Option<PathBuf> {
    let beside = exe.parent()?.join("retroarch.cfg");
    if cfg!(windows) || beside.is_file() {
        return Some(beside);
    }
    let dirs = crate::smartconfig::platform::UnixDirs::from_env(|k| std::env::var(k).ok())?;
    Some(dirs.for_exe(exe).config_home.join("retroarch").join("retroarch.cfg"))
}

/// Dossier où écrire les fichiers appendconfig : un dossier que RetroArch voit à coup sûr
/// (sous Linux, son propre dossier de configuration, lisible depuis le bac à sable Flatpak).
pub fn scratch_dir(exe: &Path) -> PathBuf {
    if cfg!(windows) {
        return std::env::temp_dir().join("ibox-retroarch");
    }
    config_path(exe).and_then(|p| p.parent().map(|d| d.join("ibox"))).unwrap_or_else(|| std::env::temp_dir().join("ibox-retroarch"))
}

/// L'utilisateur a réglé lui-même la configuration lue (`-c`, `--config`, ou un appendconfig qui
/// n'est pas d'iBox).
pub fn custom_config(args: &[String]) -> bool {
    args.iter().enumerate().any(|(i, a)| {
        if a == "-c" || a.starts_with("--config") {
            return true;
        }
        match appendconfig_value(args, i) {
            Some(v) => v.split('|').any(|f| !is_ibox_file(f)),
            None => false,
        }
    })
}

fn is_ibox_file(path: &str) -> bool {
    Path::new(path).file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(FILE_PREFIX))
}

/// Valeur de l'argument `i` s'il s'agit d'un `--appendconfig=…`.
fn appendconfig_value(args: &[String], i: usize) -> Option<&str> {
    args[i].strip_prefix("--appendconfig=")
}

/// Ajoute `file` à l'appendconfig des arguments (cumulé avec un appendconfig déjà présent).
pub fn add_appendconfig(args: &mut Vec<String>, file: &Path) {
    let file = file.display().to_string();
    if let Some(i) = (0..args.len()).find(|i| appendconfig_value(args, *i).is_some()) {
        let current = appendconfig_value(args, i).unwrap_or_default().to_string();
        args[i] = format!("--appendconfig={current}|{file}");
    } else {
        args.insert(0, format!("--appendconfig={file}"));
    }
}

/// Partie préparée : `retroarch.cfg` à remettre en fin de partie.
#[derive(Debug)]
pub struct Prepared {
    cfg: Option<PathBuf>,
    snap: Snapshot,
    file: PathBuf,
}

impl Prepared {
    /// Fichier appendconfig écrit pour cette partie.
    pub fn file(&self) -> &Path {
        &self.file
    }
}

/// Écrit `scratch/<file_name>` avec `settings`, relève les clés dans `retroarch.cfg` et ajoute
/// l'appendconfig aux arguments. None : fichier impossible à écrire.
pub fn prepare(exe: &Path, args: &mut Vec<String>, scratch: &Path, file_name: &str, title: &str, settings: &Settings) -> Option<Prepared> {
    debug_assert!(file_name.starts_with(FILE_PREFIX));
    let cfg = config_path(exe);
    let keys: Vec<String> = settings.iter().map(|(k, _)| k.clone()).collect();
    let snap = snapshot(&cfg.as_deref().and_then(|p| std::fs::read_to_string(p).ok()).unwrap_or_default(), &keys);
    std::fs::create_dir_all(scratch).ok()?;
    let file = scratch.join(file_name);
    std::fs::write(&file, render(title, settings)).ok()?;
    add_appendconfig(args, &file);
    Some(Prepared { cfg, snap, file })
}

/// Fin de partie : clés remises dans `retroarch.cfg`, fichier appendconfig effacé (il peut contenir
/// un mot de passe de partie).
pub fn finish(prepared: Prepared) {
    let _ = std::fs::remove_file(&prepared.file);
    let Some(cfg) = prepared.cfg else { return };
    let Ok(now) = std::fs::read_to_string(&cfg) else { return };
    if let Some(text) = restore(&now, &prepared.snap) {
        if let Err(e) = std::fs::write(&cfg, text) {
            eprintln!("iBox : retroarch.cfg non remis après la partie ({e})");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(pairs: &[(&str, &str)]) -> Settings {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn render_echappe_les_valeurs() {
        let text = render("essai", &s(&[("netplay_password", "a\"b\nc"), ("x", "1")]));
        assert_eq!(text, "# iBox : essai, retire apres la partie\nnetplay_password = \"abc\"\nx = \"1\"\n");
    }

    #[test]
    fn appendconfig_cumule_les_fichiers_d_ibox() {
        let mut args = vec!["-L".to_string(), "core".into(), "rom".into()];
        add_appendconfig(&mut args, Path::new("/t/ibox-a.cfg"));
        add_appendconfig(&mut args, Path::new("/t/ibox-b.cfg"));
        assert_eq!(args[0], format!("--appendconfig={}|{}", Path::new("/t/ibox-a.cfg").display(), Path::new("/t/ibox-b.cfg").display()));
        assert_eq!(args.len(), 4);
        assert!(!custom_config(&args));
        let user = vec!["--appendconfig=mine.cfg".to_string()];
        assert!(custom_config(&user));
        assert!(custom_config(&["-c".to_string(), "x.cfg".into()]));
    }

    #[test]
    fn prepare_puis_finish_remettent_la_configuration() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("retroarch.exe");
        let cfg = dir.path().join("retroarch.cfg");
        std::fs::write(&cfg, "video_fullscreen = \"true\"\nnetplay_public_announce = \"true\"\n").unwrap();
        let mut args = vec!["rom".to_string()];
        let settings = s(&[("netplay_public_announce", "false"), ("netplay_password", "secret")]);
        let p = prepare(&exe, &mut args, &dir.path().join("tmp"), "ibox-netplay.cfg", "essai", &settings).unwrap();
        assert!(args[0].starts_with("--appendconfig=") && args[0].ends_with("ibox-netplay.cfg"));
        assert!(std::fs::read_to_string(p.file()).unwrap().contains("netplay_password = \"secret\""));
        // RetroArch réécrit le fichier à la fermeture avec les réglages de l'appendconfig
        std::fs::write(&cfg, "video_fullscreen = \"false\"\nnetplay_public_announce = \"false\"\nnetplay_password = \"secret\"\n").unwrap();
        let file = p.file().to_path_buf();
        finish(p);
        assert_eq!(std::fs::read_to_string(&cfg).unwrap(), "video_fullscreen = \"false\"\nnetplay_public_announce = \"true\"\n");
        assert!(!file.exists(), "le fichier qui contient le mot de passe est effacé");
    }

    #[test]
    fn restore_sans_changement() {
        let snap = snapshot("a = \"1\"\n", &["a".to_string(), "b".to_string()]);
        assert_eq!(restore("a = \"1\"\n", &snap), None);
        assert_eq!(restore("a = \"2\"\nb = \"3\"\n", &snap).unwrap(), "a = \"1\"\n");
    }
}
