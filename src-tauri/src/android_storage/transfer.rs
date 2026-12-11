//! Déplacement de la bibliothèque d'un stockage à l'autre : copie vérifiée, reprise, nettoyage.
//!
//! Règles (docs/ANDROID.md §23) :
//! - chaque fichier est écrit sous un nom provisoire (`.ibox-part`), relu et comparé à la source
//!   (taille et empreinte xxh3), puis seulement renommé : un fichier à son nom définitif est une
//!   copie vérifiée ;
//! - un fichier qui existe déjà à destination n'est jamais écrasé, sauf dans un dossier créé par
//!   ce déplacement (`owned`) ; identique, il compte comme copié ; différent, le déplacement s'arrête ;
//! - la source n'est effacée qu'après la copie de tout, la vérification et la mise à jour des chemins,
//!   fichier par fichier, et seulement si sa copie est là ;
//! - le journal (`android-move.json`) dit où en est le déplacement : une interruption (iBox fermé,
//!   batterie, carte retirée) se reprend là où elle s'est arrêtée.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use xxhash_rust::xxh3::Xxh3;

pub const PART: &str = "ibox-part";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Games,
    Media,
    Saves,
}

/// Un dossier (ou un jeu seul) à déplacer.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub kind: Kind,
    /// Console (jeux), nom de l'émulateur (sauvegardes).
    pub label: String,
    pub from: PathBuf,
    pub to: PathBuf,
    /// Destination absente ou vide au moment du plan : tout ce qui s'y trouve vient de ce déplacement.
    pub owned: bool,
    pub bytes: u64,
    pub files: u64,
    /// Raison pour laquelle cet élément reste en place (rien n'est fait), en français.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocked: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// Copie en cours (la source est intacte).
    Copy,
    /// Tout est copié et vérifié ; chemins en cours de mise à jour.
    Switch,
    /// Chemins mis à jour ; effacement des sources.
    Clean,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Journal {
    pub from_volume: String,
    pub to_volume: String,
    pub items: Vec<Item>,
    pub phase: Phase,
    pub started_at: String,
}

impl Journal {
    pub fn active(&self) -> impl Iterator<Item = &Item> {
        self.items.iter().filter(|i| i.blocked.is_none())
    }

    pub fn bytes(&self) -> u64 {
        self.active().map(|i| i.bytes).sum()
    }

    pub fn load(path: &Path) -> Option<Journal> {
        serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
    }

    /// Écrit le journal d'un coup (fichier provisoire puis renommage).
    pub fn save(&self, path: &Path) -> io::Result<()> {
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(self).map_err(io::Error::other)?)?;
        fs::rename(tmp, path)
    }
}

#[derive(Debug)]
pub enum Error {
    Cancelled,
    Io(PathBuf, io::Error),
    /// La copie relue ne correspond pas à la source.
    Verify(PathBuf),
    /// Un autre fichier porte déjà ce nom à destination.
    Conflict(PathBuf),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Cancelled => write!(f, "Déplacement mis en pause : il reprendra là où il s'est arrêté."),
            Error::Io(p, e) => write!(f, "{} : {e}", p.display()),
            Error::Verify(p) => write!(f, "La copie de {} ne correspond pas à l'original (carte SD défectueuse ou retirée ?). L'original est intact.", p.display()),
            Error::Conflict(p) => write!(f, "Un autre fichier porte déjà ce nom : {}. Rien n'a été écrasé ; renommez ou retirez l'un des deux, puis reprenez.", p.display()),
        }
    }
}

type Res<T> = std::result::Result<T, Error>;

fn io_at(path: &Path) -> impl FnOnce(io::Error) -> Error + '_ {
    move |e| Error::Io(path.to_path_buf(), e)
}

/// Fichiers d'un élément : (chemin relatif, taille). Un jeu seul est son propre fichier (relatif vide).
pub fn files_of(from: &Path) -> Vec<(PathBuf, u64)> {
    if from.is_file() {
        return vec![(PathBuf::new(), fs::metadata(from).map(|m| m.len()).unwrap_or(0))];
    }
    walkdir::WalkDir::new(from)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .filter(|e| e.path().extension().is_none_or(|x| x != PART))
        .filter_map(|e| Some((e.path().strip_prefix(from).ok()?.to_path_buf(), e.metadata().ok()?.len())))
        .collect()
}

fn join(base: &Path, rel: &Path) -> PathBuf {
    if rel.as_os_str().is_empty() {
        base.to_path_buf()
    } else {
        base.join(rel)
    }
}

/// Empreinte d'un fichier (xxh3 128 bits) en le relisant entièrement.
pub fn digest(path: &Path) -> io::Result<u128> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Xxh3::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            return Ok(hasher.digest128());
        }
        hasher.update(&buf[..n]);
    }
}

/// Suivi : octets traités, arrêt demandé.
pub struct Ctl<'a> {
    pub cancel: &'a AtomicBool,
    pub progress: &'a mut dyn FnMut(u64, &Path),
}

/// Copie `src` en `dest` : nom provisoire, empreinte pendant l'écriture, relecture, renommage.
fn copy_verified(src: &Path, dest: &Path, ctl: &mut Ctl) -> Res<()> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(io_at(parent))?;
    }
    let mut part_name = dest.file_name().unwrap_or_default().to_os_string();
    part_name.push(format!(".{PART}"));
    let part = dest.with_file_name(part_name);
    let result = (|| {
        let mut input = fs::File::open(src).map_err(io_at(src))?;
        let mut output = fs::File::create(&part).map_err(io_at(&part))?;
        let mut hasher = Xxh3::new();
        let mut buf = vec![0u8; 1 << 20];
        loop {
            if ctl.cancel.load(Ordering::Relaxed) {
                return Err(Error::Cancelled);
            }
            let n = input.read(&mut buf).map_err(io_at(src))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            output.write_all(&buf[..n]).map_err(io_at(&part))?;
            (ctl.progress)(n as u64, src);
        }
        output.sync_all().map_err(io_at(&part))?;
        drop(output);
        let want = hasher.digest128();
        if digest(&part).map_err(io_at(&part))? != want || fs::metadata(&part).map(|m| m.len()).ok() != fs::metadata(src).map(|m| m.len()).ok() {
            return Err(Error::Verify(src.to_path_buf()));
        }
        if let Ok(modified) = fs::metadata(src).and_then(|m| m.modified()) {
            let _ = fs::File::options().write(true).open(&part).and_then(|f| f.set_modified(modified));
        }
        fs::rename(&part, dest).map_err(io_at(dest))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&part);
    }
    result
}

/// Copie un élément ; ce qui est déjà copié (reprise) est sauté.
pub fn copy_item(item: &Item, ctl: &mut Ctl) -> Res<()> {
    for (rel, size) in files_of(&item.from) {
        if ctl.cancel.load(Ordering::Relaxed) {
            return Err(Error::Cancelled);
        }
        let src = join(&item.from, &rel);
        let dest = join(&item.to, &rel);
        if let Ok(meta) = fs::metadata(&dest) {
            if item.owned && meta.len() == size {
                // copie vérifiée d'une passe précédente (nom définitif = vérifiée)
                (ctl.progress)(size, &src);
                continue;
            }
            if !item.owned {
                // dossier qui existait déjà : identique, on le garde ; sinon, on n'écrase rien
                let same = meta.len() == size && digest(&dest).ok().is_some_and(|d| digest(&src).ok() == Some(d));
                if !same {
                    return Err(Error::Conflict(dest));
                }
                (ctl.progress)(size, &src);
                continue;
            }
            // dossier à nous, taille différente : copie interrompue d'une autre façon, on la refait
            fs::remove_file(&dest).map_err(io_at(&dest))?;
        }
        copy_verified(&src, &dest, ctl)?;
    }
    Ok(())
}

/// Avant d'effacer quoi que ce soit : chaque fichier de la source a sa copie, de même taille.
pub fn check_item(item: &Item) -> Res<()> {
    for (rel, size) in files_of(&item.from) {
        let dest = join(&item.to, &rel);
        match fs::metadata(&dest) {
            Ok(m) if m.len() == size => {}
            _ => return Err(Error::Verify(join(&item.from, &rel))),
        }
    }
    Ok(())
}

/// Efface la source, fichier par fichier, seulement là où la copie est en place.
/// Renvoie le nombre de fichiers laissés (copie absente, fichier ouvert…).
pub fn clean_item(item: &Item) -> u64 {
    let mut left = 0;
    for (rel, size) in files_of(&item.from) {
        let src = join(&item.from, &rel);
        let copied = fs::metadata(join(&item.to, &rel)).is_ok_and(|m| m.len() == size);
        if !copied || fs::remove_file(&src).is_err() {
            left += 1;
        }
    }
    if item.from.is_dir() {
        // dossiers vides, du plus profond au plus haut (un dossier non vide reste)
        let mut dirs: Vec<PathBuf> = walkdir::WalkDir::new(&item.from).into_iter().filter_map(Result::ok).filter(|e| e.file_type().is_dir()).map(|e| e.into_path()).collect();
        dirs.sort_by_key(|d| std::cmp::Reverse(d.components().count()));
        for d in dirs {
            let _ = fs::remove_dir(&d);
        }
    }
    left
}

/// Abandon pendant la copie : efface ce que ce déplacement a créé (dossiers `owned`, fichiers
/// provisoires). La source n'a pas été touchée.
pub fn undo_item(item: &Item) {
    if item.owned {
        if item.to.is_dir() {
            let _ = fs::remove_dir_all(&item.to);
        } else {
            let _ = fs::remove_file(&item.to);
        }
    } else if item.to.is_dir() {
        for e in walkdir::WalkDir::new(&item.to).into_iter().filter_map(Result::ok) {
            if e.path().extension().is_some_and(|x| x == PART) {
                let _ = fs::remove_file(e.path());
            }
        }
    }
}

/// Destination absente ou vide.
pub fn empty_or_missing(path: &Path) -> bool {
    match fs::read_dir(path) {
        Ok(mut it) => it.next().is_none(),
        Err(_) => !path.exists(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ibox-move-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn fill(root: &Path) {
        fs::create_dir_all(root.join("snes/sous")).unwrap();
        fs::write(root.join("snes/a.sfc"), vec![7u8; 3_000_000]).unwrap();
        fs::write(root.join("snes/sous/b.sfc"), b"jeu b").unwrap();
        fs::write(root.join("snes/c.sfc"), b"jeu c").unwrap();
    }

    fn item(from: &Path, to: &Path, owned: bool) -> Item {
        let files = files_of(from);
        Item { kind: Kind::Games, label: "snes".into(), from: from.into(), to: to.into(), owned, bytes: files.iter().map(|f| f.1).sum(), files: files.len() as u64, blocked: None }
    }

    #[test]
    fn copie_verifiee_puis_nettoyage() {
        let d = tmp("ok");
        fill(&d.join("int"));
        let it = item(&d.join("int/snes"), &d.join("sd/snes"), true);
        let cancel = AtomicBool::new(false);
        let mut done = 0u64;
        let mut progress = |n: u64, _: &Path| done += n;
        copy_item(&it, &mut Ctl { cancel: &cancel, progress: &mut progress }).unwrap();
        assert_eq!(done, it.bytes);
        assert_eq!(fs::read(d.join("sd/snes/sous/b.sfc")).unwrap(), b"jeu b");
        assert!(d.join("int/snes/a.sfc").exists(), "la source reste tant que rien n'est validé");
        check_item(&it).unwrap();
        assert_eq!(clean_item(&it), 0);
        assert!(!d.join("int/snes").exists());
        assert_eq!(digest(&d.join("sd/snes/a.sfc")).unwrap(), {
            let mut h = Xxh3::new();
            h.update(&vec![7u8; 3_000_000]);
            h.digest128()
        });
    }

    #[test]
    fn reprise_apres_interruption() {
        let d = tmp("reprise");
        fill(&d.join("int"));
        let it = item(&d.join("int/snes"), &d.join("sd/snes"), true);
        // première passe arrêtée pendant l'écriture du premier fichier
        let cancel = AtomicBool::new(false);
        let mut stop = |_: u64, _: &Path| cancel.store(true, Ordering::Relaxed);
        assert!(matches!(copy_item(&it, &mut Ctl { cancel: &cancel, progress: &mut stop }), Err(Error::Cancelled)));
        // et ce qu'une coupure brutale peut laisser : un fichier provisoire, un fichier tronqué
        fs::create_dir_all(d.join("sd/snes")).unwrap();
        fs::write(d.join("sd/snes/a.sfc.ibox-part"), b"moitie").unwrap();
        fs::write(d.join("sd/snes/c.sfc"), b"j").unwrap();
        let cancel2 = AtomicBool::new(false);
        let mut copied = 0u64;
        let mut count = |n: u64, _: &Path| copied += n;
        copy_item(&it, &mut Ctl { cancel: &cancel2, progress: &mut count }).unwrap();
        assert_eq!(copied, it.bytes, "chaque octet compté une fois");
        assert_eq!(fs::read(d.join("sd/snes/c.sfc")).unwrap(), b"jeu c", "la copie tronquée est refaite");
        check_item(&it).unwrap();
        assert_eq!(files_of(&d.join("sd/snes")).len(), 3, "aucun fichier provisoire compté");
    }

    #[test]
    fn arret_au_milieu_garde_la_source_et_rien_de_faux() {
        let d = tmp("arret");
        fill(&d.join("int"));
        let it = item(&d.join("int/snes"), &d.join("sd/snes"), true);
        let cancel = AtomicBool::new(false);
        let mut progress = |n: u64, _: &Path| {
            if n > 0 {
                cancel.store(true, Ordering::Relaxed)
            }
        };
        let r = copy_item(&it, &mut Ctl { cancel: &cancel, progress: &mut progress });
        assert!(matches!(r, Err(Error::Cancelled)));
        assert!(check_item(&it).is_err(), "copie incomplète : rien ne peut être effacé");
        assert_eq!(clean_item(&Item { to: d.join("ailleurs"), ..it.clone() }), 3, "sans copie, la source reste");
        assert!(d.join("int/snes/a.sfc").exists());
        // aucun fichier à son nom définitif n'est incomplet
        for (rel, _) in files_of(&d.join("sd/snes")) {
            assert_eq!(fs::read(d.join("sd/snes").join(&rel)).unwrap(), fs::read(d.join("int/snes").join(&rel)).unwrap());
        }
    }

    #[test]
    fn jamais_d_ecrasement_hors_de_nos_dossiers() {
        let d = tmp("conflit");
        fill(&d.join("int"));
        fs::create_dir_all(d.join("sd/snes")).unwrap();
        fs::write(d.join("sd/snes/c.sfc"), b"autre jeu").unwrap();
        let it = item(&d.join("int/snes"), &d.join("sd/snes"), false);
        let cancel = AtomicBool::new(false);
        let r = copy_item(&it, &mut Ctl { cancel: &cancel, progress: &mut |_, _| {} });
        assert!(matches!(r, Err(Error::Conflict(_))));
        assert_eq!(fs::read(d.join("sd/snes/c.sfc")).unwrap(), b"autre jeu");
        // fichier identique déjà là : accepté
        fs::write(d.join("sd/snes/c.sfc"), b"jeu c").unwrap();
        copy_item(&it, &mut Ctl { cancel: &cancel, progress: &mut |_, _| {} }).unwrap();
        // abandon : nos fichiers provisoires partent, le dossier qui existait reste
        undo_item(&it);
        assert!(d.join("sd/snes/c.sfc").exists());
    }

    #[test]
    fn jeu_seul_et_journal() {
        let d = tmp("seul");
        fs::create_dir_all(d.join("int")).unwrap();
        fs::write(d.join("int/jeu.iso"), b"iso").unwrap();
        let it = item(&d.join("int/jeu.iso"), &d.join("sd/jeu.iso"), true);
        copy_item(&it, &mut Ctl { cancel: &AtomicBool::new(false), progress: &mut |_, _| {} }).unwrap();
        assert_eq!(clean_item(&it), 0);
        assert_eq!(fs::read(d.join("sd/jeu.iso")).unwrap(), b"iso");
        let j = Journal { from_volume: "/i".into(), to_volume: "/sd".into(), items: vec![it], phase: Phase::Copy, started_at: "t".into() };
        let path = d.join("android-move.json");
        j.save(&path).unwrap();
        let back = Journal::load(&path).unwrap();
        assert_eq!(back.phase, Phase::Copy);
        assert_eq!(back.bytes(), 3);
    }
}
