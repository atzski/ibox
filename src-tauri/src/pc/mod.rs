//! Plateforme PC : une seule collection, alimentée par plusieurs sources
//! (ajout manuel aujourd'hui ; boutiques connecteur par connecteur).
//!
//! Garanties : aucun jeu n'est déplacé, modifié ni supprimé sur le disque ;
//! « Retirer » n'enlève qu'une entrée de la bibliothèque. Aucun mot de passe
//! n'est demandé ni stocké ; aucune protection n'est contournée.

pub mod connectors;
pub mod epic;
pub mod gog;
pub mod heroic;
pub mod lutris;
pub mod running;
pub mod steam;
pub mod steam_shortcut;
pub mod apps;
mod shortcuts;
mod xbox;
pub mod vdf;

use crate::library::time::now_iso;
use crate::library::{repo, LibraryError};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::path::Path;

pub const PLATFORM: &str = "pc";

type Result<T> = std::result::Result<T, LibraryError>;

/// Installation (ou version) d'un jeu PC, chez une source donnée.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PcInstall {
    pub id: i64,
    pub source: String,
    pub source_name: &'static str,
    pub external_id: String,
    pub launch_kind: String,
    pub launch_target: Option<String>,
    pub install_dir: Option<String>,
    pub installed: bool,
    pub preferred: bool,
    pub hidden: bool,
    pub playtime_minutes: Option<i64>,
    /// Jeu de la Famille Steam (possédé par un autre membre).
    pub family: bool,
}

fn invalid(msg: impl Into<String>) -> LibraryError {
    LibraryError::Media(msg.into())
}

/// Ajoute un jeu PC à partir d'un exécutable choisi par l'utilisateur.
pub fn add_manual(conn: &mut Connection, exe_path: &str, title: &str) -> Result<i64> {
    let title = title.trim();
    if title.is_empty() {
        return Err(LibraryError::EmptyTitle);
    }
    let p = Path::new(exe_path);
    let meta = runnable_file(exe_path)?;
    let key = manual_key(exe_path);
    let exists: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM pc_installs WHERE source = 'manual' AND lower(replace(external_id, '/', '\\')) = ?1)",
        [&key],
        |r| r.get(0),
    )?;
    if exists {
        return Err(invalid("Cet exécutable est déjà dans votre bibliothèque PC."));
    }

    let now = now_iso();
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO games (platform_id, title, sort_title, added_at, id_method, id_confidence, user_locked)
         VALUES (?1, ?2, ?3, ?4, 'manual', 1.0, 1)",
        params![PLATFORM, title, repo::sort_title(title), now],
    )?;
    let game_id = tx.last_insert_rowid();
    tx.execute(
        "INSERT INTO game_files (game_id, folder_id, path, size, last_seen_at) VALUES (?1, NULL, ?2, ?3, ?4)",
        params![game_id, exe_path, meta.len() as i64, now],
    )
    .map_err(|_| invalid("Ce fichier fait déjà partie de votre collection."))?;
    tx.execute(
        "INSERT INTO pc_installs (game_id, source, external_id, launch_kind, launch_target, install_dir, installed, preferred, added_at, last_seen_at)
         VALUES (?1, 'manual', ?2, 'exe', ?2, ?3, 1, 1, ?4, ?4)",
        params![game_id, exe_path, p.parent().map(|d| d.to_string_lossy().to_string()), now],
    )?;
    tx.commit()?;
    Ok(game_id)
}

fn manual_key(exe_path: &str) -> String {
    exe_path.replace('/', "\\").to_lowercase()
}

/// Vérifie qu'un fichier choisi à la main peut lancer un jeu ; rend ses métadonnées.
fn runnable_file(exe_path: &str) -> Result<std::fs::Metadata> {
    let p = Path::new(exe_path);
    // Windows : programme (.exe) ou fichier de commandes (.bat, .cmd) qui lance le jeu ;
    // Linux : tout fichier exécutable (AppImage rendue exécutable au besoin, script, programme),
    // la même règle que pour le lancement (`launcher::repo::validate_exe`)
    let runnable = if cfg!(unix) {
        p.is_file() && crate::launcher::repo::validate_exe(exe_path).is_ok()
    } else {
        p.extension().and_then(|e| e.to_str())
            .is_some_and(|e| ["exe", "bat", "cmd"].iter().any(|ok| e.eq_ignore_ascii_case(ok)))
    };
    if !runnable && p.is_file() && cfg!(unix) {
        return Err(invalid("Choisissez un programme exécutable : AppImage, script ou programme Linux."));
    }
    if !runnable && !cfg!(unix) {
        return Err(invalid("Choisissez un programme (.exe) ou un fichier de commandes (.bat, .cmd)."));
    }
    let meta = std::fs::metadata(p).map_err(|_| invalid(format!("Fichier introuvable : {exe_path}")))?;
    if !meta.is_file() {
        return Err(invalid(format!("Fichier introuvable : {exe_path}")));
    }
    Ok(meta)
}

/// Remplace l'exécutable d'un jeu ajouté à la main (mise à jour qui change de dossier
/// ou de nom de fichier) : la fiche, son temps de jeu et ses réglages restent.
pub fn change_exe(conn: &mut Connection, install_id: i64, exe_path: &str) -> Result<()> {
    let meta = runnable_file(exe_path)?;
    let tx = conn.transaction()?;
    let (game_id, old): (i64, String) = tx.query_row(
        "SELECT game_id, external_id FROM pc_installs WHERE id = ?1 AND source = 'manual'",
        [install_id], |r| Ok((r.get(0)?, r.get(1)?)),
    ).optional()?.ok_or(invalid("Seuls les jeux ajoutés à la main peuvent changer d'exécutable."))?;
    let key = manual_key(exe_path);
    let taken: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM pc_installs WHERE source = 'manual' AND id <> ?2
                         AND lower(replace(external_id, '/', '\\')) = ?1)",
        params![key, install_id], |r| r.get(0),
    )?;
    if taken {
        return Err(invalid("Cet exécutable est déjà dans votre bibliothèque PC."));
    }
    let now = now_iso();
    let dir = Path::new(exe_path).parent().map(|d| d.to_string_lossy().to_string());
    tx.execute(
        "UPDATE pc_installs SET external_id = ?2, launch_target = ?2, install_dir = ?3, installed = 1, last_seen_at = ?4
         WHERE id = ?1",
        params![install_id, exe_path, dir, now],
    )?;
    let moved = tx.execute(
        "UPDATE game_files SET path = ?3, size = ?4, last_seen_at = ?5 WHERE game_id = ?1 AND path = ?2 COLLATE NOCASE",
        params![game_id, old, exe_path, meta.len() as i64, now],
    ).map_err(|_| invalid("Ce fichier fait déjà partie de votre collection."))?;
    if moved == 0 {
        tx.execute(
            "INSERT INTO game_files (game_id, folder_id, path, size, last_seen_at) VALUES (?1, NULL, ?2, ?3, ?4)",
            params![game_id, exe_path, meta.len() as i64, now],
        ).map_err(|_| invalid("Ce fichier fait déjà partie de votre collection."))?;
    }
    tx.commit()?;
    Ok(())
}

pub fn installs(conn: &Connection, game_id: i64) -> Result<Vec<PcInstall>> {
    let mut stmt = conn.prepare(
        "SELECT id, source, external_id, launch_kind, launch_target, install_dir, installed, preferred, hidden, playtime_minutes, family
         FROM pc_installs WHERE game_id = ?1 ORDER BY preferred DESC, installed DESC, id",
    )?;
    let rows = stmt.query_map([game_id], |r| {
        let source: String = r.get(1)?;
        Ok(PcInstall {
            id: r.get(0)?,
            source_name: connectors::source_name(&source),
            source,
            external_id: r.get(2)?,
            launch_kind: r.get(3)?,
            launch_target: r.get(4)?,
            install_dir: r.get(5)?,
            installed: r.get(6)?,
            preferred: r.get(7)?,
            hidden: r.get(8)?,
            playtime_minutes: r.get(9)?,
            family: r.get(10)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Choisit la version lancée par « Jouer ».
/// Regroupe deux fiches PC explicitement choisies. Les identifiants des versions
/// restent stables pour que la prochaine synchronisation retrouve le même jeu.
pub fn merge_games(conn: &mut Connection, keep: i64, other: i64) -> Result<()> {
    let tx = conn.transaction()?;
    let valid: i64 = tx.query_row(
        "SELECT count(*) FROM games WHERE id IN (?1, ?2) AND platform_id = 'pc'
         AND EXISTS (SELECT 1 FROM pc_installs WHERE game_id = games.id)",
        params![keep, other], |r| r.get(0),
    )?;
    if valid != 2 {
        return Err(LibraryError::Media("Sélectionnez deux fiches PC distinctes.".into()));
    }
    tx.execute(
        "UPDATE games SET favorite = max(favorite, (SELECT favorite FROM games WHERE id = ?2)),
         last_played_at = coalesce(max(last_played_at, (SELECT last_played_at FROM games WHERE id = ?2)),
             last_played_at, (SELECT last_played_at FROM games WHERE id = ?2)) WHERE id = ?1",
        params![keep, other],
    )?;
    tx.execute("UPDATE pc_installs SET game_id = ?1, preferred = 0 WHERE game_id = ?2", params![keep, other])?;
    tx.execute("UPDATE game_files SET game_id = ?1, role = 'track' WHERE game_id = ?2", params![keep, other])?;
    tx.execute("UPDATE play_sessions SET game_id = ?1 WHERE game_id = ?2", params![keep, other])?;
    let next_slot: i64 = tx.query_row(
        "SELECT coalesce(max(slot) + 1, 0) FROM media WHERE game_id = ?1", [keep], |r| r.get(0),
    )?;
    tx.execute("UPDATE media SET game_id = ?1, slot = slot + ?3 WHERE game_id = ?2",
        params![keep, other, next_slot])?;
    tx.execute("UPDATE OR IGNORE game_links SET game_id = ?1 WHERE game_id = ?2", params![keep, other])?;
    tx.execute("DELETE FROM games WHERE id = ?1", [other])?;
    tx.commit()?;
    Ok(())
}

pub fn split_install(conn: &mut Connection, install_id: i64, title: &str) -> Result<i64> {
    let title = title.trim();
    if title.is_empty() {
        return Err(LibraryError::EmptyTitle);
    }
    let tx = conn.transaction()?;
    let (game_id, source, external_id): (i64, String, String) = tx.query_row(
        "SELECT i.game_id, i.source, i.external_id FROM pc_installs i JOIN games g ON g.id = i.game_id
         WHERE i.id = ?1 AND g.platform_id = 'pc'
           AND (SELECT count(*) FROM pc_installs WHERE game_id = g.id) > 1",
        [install_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    ).optional()?.ok_or(LibraryError::Media("Cette fiche doit contenir plusieurs versions.".into()))?;
    tx.execute(
        "INSERT INTO games (platform_id, title, sort_title, added_at, id_method, id_confidence)
         SELECT platform_id, ?2, ?3, ?4, 'manual', 1.0 FROM games WHERE id = ?1",
        params![game_id, title, repo::sort_title(title), now_iso()],
    )?;
    let new_id = tx.last_insert_rowid();
    let path = if source == "manual" { external_id } else { format!("{source}://app/{external_id}") };
    let moved = tx.execute(
        "UPDATE game_files SET game_id = ?2, role = 'main' WHERE game_id = ?1 AND path = ?3 COLLATE NOCASE",
        params![game_id, new_id, path],
    )?;
    if moved != 1 {
        return Err(LibraryError::Media("Le fichier associé à cette version est introuvable dans la collection.".into()));
    }
    tx.execute("UPDATE pc_installs SET game_id = ?2, preferred = 1 WHERE id = ?1", params![install_id, new_id])?;
    tx.execute(
        "UPDATE game_files SET role = 'main' WHERE id = (
            SELECT f.id FROM game_files f JOIN pc_installs i ON i.game_id = f.game_id
             AND f.path = (CASE WHEN i.source = 'manual' THEN i.external_id ELSE i.source || '://app/' || i.external_id END) COLLATE NOCASE
            WHERE f.game_id = ?1 ORDER BY i.preferred DESC, i.installed DESC, i.id LIMIT 1
         ) AND NOT EXISTS (SELECT 1 FROM game_files WHERE game_id = ?1 AND role = 'main')",
        [game_id],
    )?;
    tx.execute(
        "UPDATE pc_installs SET preferred = 1 WHERE id = (
            SELECT id FROM pc_installs WHERE game_id = ?1 ORDER BY hidden, installed DESC, id LIMIT 1
         ) AND NOT EXISTS (SELECT 1 FROM pc_installs WHERE game_id = ?1 AND preferred = 1)",
        [game_id],
    )?;
    tx.commit()?;
    Ok(new_id)
}

pub fn set_preferred(conn: &Connection, install_id: i64) -> Result<()> {
    let game_id: i64 = conn
        .query_row("SELECT game_id FROM pc_installs WHERE id = ?1", [install_id], |r| r.get(0))
        .optional()?
        .ok_or(LibraryError::NotFound)?;
    conn.execute("UPDATE pc_installs SET preferred = (id = ?2) WHERE game_id = ?1", params![game_id, install_id])?;
    Ok(())
}

/// Retire une installation de la bibliothèque (rien n'est supprimé du disque).
/// Le jeu disparaît de la collection s'il n'en a plus aucune. Renvoie `true` dans ce cas.
pub fn remove_install(conn: &mut Connection, install_id: i64) -> Result<bool> {
    let tx = conn.transaction()?;
    let gone = drop_install(&tx, install_id)?;
    tx.commit()?;
    Ok(gone)
}

/// Retire une installation ; la fiche part avec elle si c'était la dernière (`true`).
fn drop_install(tx: &rusqlite::Transaction, install_id: i64) -> Result<bool> {
    let (game_id, target): (i64, Option<String>) = tx
        .query_row("SELECT game_id, launch_target FROM pc_installs WHERE id = ?1", [install_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or(LibraryError::NotFound)?;
    tx.execute("DELETE FROM pc_installs WHERE id = ?1", [install_id])?;
    let left: i64 = tx.query_row("SELECT count(*) FROM pc_installs WHERE game_id = ?1", [game_id], |r| r.get(0))?;
    let gone = left == 0;
    if gone {
        tx.execute("DELETE FROM games WHERE id = ?1 AND platform_id = ?2", params![game_id, PLATFORM])?;
    } else if let Some(t) = target {
        // l'entrée de fichier de cette installation n'est plus utile
        tx.execute("DELETE FROM game_files WHERE game_id = ?1 AND path = ?2 AND role = 'main'
                    AND (SELECT count(*) FROM game_files WHERE game_id = ?1 AND role = 'main') > 1", params![game_id, t])?;
    }
    Ok(gone)
}

/// Méthode de lancement d'un jeu PC.
#[derive(Debug)]
pub struct PcLaunch {
    pub exe: String,
    pub args: Vec<String>,
    /// Nom affiché (« Ajout manuel », « Steam »…).
    pub by: String,
    /// Lancé par une boutique : le processus rend la main aussitôt, la boutique suit la partie.
    pub detached: bool,
}

/// Ouvre un lien de boutique (`com.epicgames.launcher://…`, `goggalaxy://…`) avec
/// l'application que Windows lui associe : gestionnaire de liens de Windows
/// (`rundll32 url.dll,FileProtocolHandler`), sans ligne de commande shell.
/// (L'Explorateur ne comprend pas ces liens et ouvrait le dossier Documents.)
/// Linux (Steam Deck) : `xdg-open`, qui confie le lien au programme qui l'a déclaré (Heroic…).
pub(crate) fn url_handler(uri: &str) -> (String, Vec<String>) {
    if !cfg!(windows) {
        return ("xdg-open".into(), vec![uri.to_string()]);
    }
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    let exe = Path::new(&root).join("System32").join("rundll32.exe").to_string_lossy().to_string();
    (exe, vec!["url.dll,FileProtocolHandler".into(), uri.to_string()])
}

fn digits(s: &str) -> bool {
    !s.is_empty() && s.len() <= 20 && s.chars().all(|c| c.is_ascii_digit())
}

pub fn launch_target(conn: &Connection, game_id: i64) -> std::result::Result<PcLaunch, String> {
    let list: Vec<_> = installs(conn, game_id).map_err(|e| e.to_string())?
        .into_iter().filter(|i| !i.hidden).collect();
    let Some(inst) = list.iter().find(|i| i.installed).or(list.first()) else {
        return Err("Aucune installation connue pour ce jeu.".into());
    };
    if !inst.installed {
        return Err(format!("Ce jeu n'est pas installé : utilisez « Installer » ({}).", inst.source_name));
    }
    match (inst.launch_kind.as_str(), &inst.launch_target) {
        ("protocol", _) if inst.source == "gog" => {
            // méthode des raccourcis de GOG Galaxy
            if !digits(&inst.external_id) {
                return Err("Identifiant GOG invalide.".into());
            }
            let client = gog::client().ok_or("GOG Galaxy est introuvable sur cet ordinateur.")?;
            let dir = inst.install_dir.clone().ok_or("Dossier du jeu inconnu : actualisez la bibliothèque.")?;
            Ok(PcLaunch {
                exe: client.to_string_lossy().to_string(),
                args: vec!["/command=runGame".into(), format!("/gameId={}", inst.external_id), format!("/path={dir}")],
                by: "GOG Galaxy".into(),
                detached: true,
            })
        }
        ("protocol", Some(aumid)) if inst.source == "xbox" => xbox::launch(aumid),
        ("protocol", Some(uri)) if matches!(inst.source.as_str(), "ubisoft" | "ea") => {
            if !shortcuts::game_protocol(uri).is_some_and(|(source, id)| source == inst.source && id == inst.external_id) {
                return Err("Le raccourci du jeu est invalide. Actualisez la collection PC.".into());
            }
            let (exe, args) = url_handler(uri);
            Ok(PcLaunch { exe, args, by: inst.source_name.to_string(), detached: true })
        }
        ("protocol", Some(uri)) if inst.source == "lutris" => {
            let uri = lutris::checked_uri(uri).ok_or("Lien Lutris invalide.")?;
            let (exe, args) = url_handler(uri);
            Ok(PcLaunch { exe, args, by: "Lutris".into(), detached: true })
        }
        ("protocol", Some(uri)) if inst.source == "heroic" => {
            let uri = heroic::checked_uri(uri).ok_or("Lien Heroic invalide.")?;
            let (exe, args) = url_handler(uri);
            Ok(PcLaunch { exe, args, by: "Heroic".into(), detached: true })
        }
        ("protocol", Some(uri)) if inst.source == "epic" => {
            let uri = epic::checked_uri(uri).ok_or("Lien Epic invalide.")?;
            let (exe, args) = url_handler(uri);
            Ok(PcLaunch { exe, args, by: "Epic Games".into(), detached: true })
        }
        ("exe", Some(exe)) => {
            let args: Vec<String> = conn
                .query_row("SELECT args FROM pc_installs WHERE id = ?1", [inst.id], |r| r.get::<_, String>(0))
                .ok()
                .and_then(|a| serde_json::from_str(&a).ok())
                .unwrap_or_default();
            Ok(PcLaunch { exe: exe.clone(), args, by: inst.source_name.to_string(), detached: shortcuts::SOURCES.contains(&inst.source.as_str()) })
        }
        ("protocol", _) if inst.source == "steam" => {
            // option documentée de Steam : steam.exe -applaunch <id> (jamais de ligne de commande shell)
            if !inst.external_id.chars().all(|c| c.is_ascii_digit()) {
                return Err("Identifiant Steam invalide.".into());
            }
            let (exe, mut args) = steam::executable().ok_or("Steam est introuvable sur cet ordinateur : installez-le ou relancez-le.")?;
            args.extend(["-applaunch".into(), inst.external_id.clone()]);
            Ok(PcLaunch {
                exe,
                args,
                by: "Steam".into(),
                detached: true,
            })
        }
        _ => Err(format!("Le lancement via {} arrive à une prochaine étape.", inst.source_name)),
    }
}

/// Ouvre la fenêtre d'installation de la boutique pour une version non installée.
/// iBox ne télécharge rien lui-même : la boutique s'en charge, avec le compte du joueur.
pub fn install_target(conn: &Connection, install_id: i64) -> std::result::Result<PcLaunch, String> {
    let (game_id, source): (i64, String) = conn
        .query_row("SELECT game_id, source FROM pc_installs WHERE id = ?1", [install_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|_| "Version introuvable.".to_string())?;
    let inst = installs(conn, game_id)
        .map_err(|e| e.to_string())?
        .into_iter()
        .find(|i| i.id == install_id)
        .ok_or("Version introuvable.")?;
    match source.as_str() {
        "steam" if digits(&inst.external_id) => {
            let (exe, mut args) = steam::executable().ok_or("Steam est introuvable sur cet ordinateur.")?;
            args.push(format!("steam://install/{}", inst.external_id));
            Ok(PcLaunch {
                exe,
                args,
                by: "Steam".into(),
                detached: true,
            })
        }
        "gog" if digits(&inst.external_id) => {
            gog::client().ok_or("GOG Galaxy est introuvable sur cet ordinateur.")?;
            let (exe, args) = url_handler(&format!("goggalaxy://openGameView/gog_{}", inst.external_id));
            Ok(PcLaunch {
                exe,
                args,
                by: "GOG Galaxy".into(),
                detached: true,
            })
        }
        "epic" => {
            let uri = inst.launch_target.as_deref().and_then(epic::install_uri).ok_or("Lien Epic invalide.")?;
            let (exe, args) = url_handler(&uri);
            Ok(PcLaunch { exe, args, by: "Epic Games".into(), detached: true })
        }
        _ => Err(format!("L'installation via {} n'est pas prise en charge.", inst.source_name)),
    }
}

/// Liste JSON des installations d'un jeu (incluse dans la liste de la bibliothèque).
pub const INSTALLS_JSON_SQL: &str = "(SELECT json_group_array(json_object(
        'id', i.id, 'source', i.source, 'externalId', i.external_id, 'launchKind', i.launch_kind,
        'launchTarget', i.launch_target, 'installDir', i.install_dir,
        'installed', json(CASE i.installed WHEN 1 THEN 'true' ELSE 'false' END),
        'preferred', json(CASE i.preferred WHEN 1 THEN 'true' ELSE 'false' END),
        'hidden', json(CASE i.hidden WHEN 1 THEN 'true' ELSE 'false' END),
        'playtimeMinutes', i.playtime_minutes,
        'family', json(CASE i.family WHEN 1 THEN 'true' ELSE 'false' END)))
      FROM pc_installs i WHERE i.game_id = g.id)";

// ——— Synchronisation des boutiques ———

/// Un jeu vu chez une source lors d'une synchronisation.
#[derive(Debug, Clone, Default)]
pub struct SourceEntry {
    pub external_id: String,
    pub title: String,
    pub install_dir: Option<String>,
    pub installed: bool,
    pub launch_target: String,
    pub shortcut_args: Option<Vec<String>>,
    /// Date ISO 8601.
    pub last_played: Option<String>,
    pub playtime_minutes: Option<i64>,
    /// Famille Steam : `Some(true)` partagé par un autre membre, `Some(false)` possédé,
    /// `None` inconnu (l'information déjà enregistrée est gardée).
    pub family: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ScanItem {
    pub title: String,
    pub status: &'static str,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSummary {
    pub source: String,
    pub seen: usize,
    pub added: usize,
    pub updated: usize,
    /// Jeux connus qui ne sont plus installés (gardés, marqués « non installé »).
    pub uninstalled: usize,
    /// Jeux retirés de la collection : la source ne les voit plus et leur dossier
    /// d'installation a été supprimé du disque (`install_deleted`).
    pub removed: usize,
    /// Jeux possédés mais non installés, parmi ceux lus.
    pub not_installed: usize,
    /// Jeux de la Famille Steam, parmi ceux lus.
    pub family: usize,
    /// Jeux dont il faut chercher les jaquettes : ajoutés, ou jamais passés par la
    /// recherche d'images (ex. jeux Steam remis en file par une mise à jour).
    pub new_game_ids: Vec<i64>,
    /// Partie de la lecture qui n'a pas abouti (ex. jeux possédés Steam), en clair.
    pub warning: Option<String>,
    pub items: Vec<ScanItem>,
}

/// Date ISO 8601 (UTC) depuis des secondes Unix, sans dépendance.
fn time_from_unix(secs: i64) -> Option<String> {
    if secs <= 0 {
        return None;
    }
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // algorithme de Howard Hinnant (jours civils)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    Some(format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", rem / 3600, (rem % 3600) / 60, rem % 60))
}

/// Le dossier d'installation a vraiment été supprimé : il est introuvable alors que le dossier
/// qui le contenait est lisible. Un disque débranché (parent absent, ou point de montage vide
/// hors de Windows) ne compte pas : ses jeux restent, marqués non installés.
fn install_deleted(dir: &str) -> bool {
    let dir = Path::new(dir);
    let Some(parent) = dir.parent().filter(|p| !p.as_os_str().is_empty()) else { return false };
    let readable = parent.is_dir() && (cfg!(windows) || std::fs::read_dir(parent).is_ok_and(|mut d| d.next().is_some()));
    readable && std::fs::symlink_metadata(dir).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
}

/// Range les jeux vus chez une source dans la collection : ajoute les nouveaux,
/// met à jour les connus, marque « non installés » ceux qui ont disparu. Un jeu que la
/// source ne voit plus et dont le dossier d'installation a été supprimé quitte la
/// collection (comme un jeu de console supprimé, `library::scan`) ; un jeu masqué le reste.
pub fn sync_source(conn: &mut Connection, source: &str, entries: &[SourceEntry]) -> Result<SyncSummary> {
    let now = now_iso();
    let mut sum = SyncSummary {
        source: source.into(),
        seen: entries.len(),
        not_installed: entries.iter().filter(|e| !e.installed).count(),
        family: entries.iter().filter(|e| e.family == Some(true)).count(),
        items: entries.iter().map(|e| ScanItem {
            title: e.title.clone(),
            status: if e.installed { "installed" } else { "unverified" },
            reason: (!e.installed && matches!(source, "ea" | "ubisoft"))
                .then(|| "Raccourci trouvé, dossier d’installation non confirmé.".into()),
        }).collect(),
        ..Default::default()
    };
    let tx = conn.transaction()?;
    for e in entries {
        let known: Option<(i64, i64)> = tx
            .query_row("SELECT id, game_id FROM pc_installs WHERE source = ?1 AND external_id = ?2", params![source, e.external_id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        let played = e.last_played.clone();
        let kind = if e.shortcut_args.is_some() { "exe" } else { "protocol" };
        let args = serde_json::to_string(e.shortcut_args.as_deref().unwrap_or_default()).expect("string array");
        match known {
            Some((install_id, game_id)) => {
                tx.execute(
                    "UPDATE pc_installs SET installed = ?2, install_dir = ?3, launch_target = ?4, playtime_minutes = ?5, last_seen_at = ?6,
                       family = coalesce(?7, family), launch_kind = ?8, args = ?9 WHERE id = ?1",
                    params![install_id, e.installed, e.install_dir, e.launch_target, e.playtime_minutes, now, e.family, kind, args],
                )?;
                if let Some(p) = &played {
                    tx.execute(
                        "UPDATE games SET last_played_at = ?2 WHERE id = ?1 AND (last_played_at IS NULL OR last_played_at < ?2)",
                        params![game_id, p],
                    )?;
                }
                sum.updated += 1;
            }
            None => {
                let title = e.title.trim();
                tx.execute(
                    "INSERT INTO games (platform_id, title, sort_title, added_at, last_played_at, id_method, id_confidence)
                     VALUES (?1, ?2, ?3, ?4, ?5, 'database', 1.0)",
                    params![PLATFORM, title, repo::sort_title(title), now, played],
                )?;
                let game_id = tx.last_insert_rowid();
                tx.execute(
                    "INSERT INTO game_files (game_id, folder_id, path, size, last_seen_at) VALUES (?1, NULL, ?2, 0, ?3)",
                    params![game_id, format!("{source}://app/{}", e.external_id), now],
                )?;
                tx.execute(
                    "INSERT INTO pc_installs (game_id, source, external_id, launch_kind, args, launch_target, install_dir, installed, preferred, playtime_minutes, added_at, last_seen_at, family)
                     VALUES (?1, ?2, ?3, ?10, ?11, ?4, ?5, ?6, 1, ?7, ?8, ?8, ?9)",
                    params![game_id, source, e.external_id, e.launch_target, e.install_dir, e.installed, e.playtime_minutes, now, e.family.unwrap_or(false), kind, args],
                )?;
                sum.added += 1;
                sum.new_game_ids.push(game_id);
            }
        }
    }
    // jeux connus de cette source qui ne sont plus vus : retirés si leur dossier a été
    // supprimé du disque, sinon gardés et marqués non installés
    let seen: Vec<&str> = entries.iter().map(|e| e.external_id.as_str()).collect();
    let mut stmt = tx.prepare("SELECT id, external_id, installed, install_dir FROM pc_installs WHERE source = ?1")?;
    let unseen: Vec<(i64, bool, Option<String>)> = stmt
        .query_map([source], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, bool>(2)?, r.get::<_, Option<String>>(3)?)))?
        .filter_map(|r| r.ok())
        .filter(|(_, ext, _, _)| !seen.contains(&ext.as_str()))
        .map(|(id, _, installed, dir)| (id, installed, dir))
        .collect();
    drop(stmt);
    for (id, installed, dir) in &unseen {
        if dir.as_deref().is_some_and(install_deleted) {
            drop_install(&tx, *id)?;
            sum.removed += 1;
        } else if *installed {
            tx.execute("UPDATE pc_installs SET installed = 0 WHERE id = ?1", [id])?;
            sum.uninstalled += 1;
        }
    }
    let mut stmt = tx.prepare(
        "SELECT DISTINCT g.id FROM games g JOIN pc_installs i ON i.game_id = g.id
         WHERE i.source = ?1 AND g.meta_fetched_at IS NULL ORDER BY g.id",
    )?;
    let pending: Vec<i64> = stmt.query_map([source], |r| r.get(0))?.filter_map(|r| r.ok()).collect();
    drop(stmt);
    for id in pending {
        if !sum.new_game_ids.contains(&id) {
            sum.new_game_ids.push(id);
        }
    }
    tx.commit()?;
    Ok(sum)
}

/// Page du jeu dans le magasin de sa boutique, si iBox sait l'ouvrir.
pub fn store_target(source: &str, external_id: &str) -> Option<String> {
    match source {
        "steam" if !external_id.is_empty() && external_id.bytes().all(|b| b.is_ascii_digit()) => Some(format!("steam://store/{external_id}")),
        _ => None,
    }
}

/// Jeux Steam : installés (fichiers locaux) et, avec la clé de l'utilisateur,
/// possédés (API Web officielle) puis, si demandé, ceux de la Famille Steam
/// (bibliothèques publiques des autres membres). `None` si Steam n'est pas installé.
/// Lu hors de la base : aucune requête réseau ne bloque la bibliothèque.
pub fn steam_entries(include_family: bool) -> Option<(Vec<SourceEntry>, Option<String>)> {
    let root = steam::root()?;
    let apps = steam::scan(&root);
    let mut times: std::collections::HashMap<String, i64> = std::collections::HashMap::new();
    let owners: std::collections::BTreeSet<&str> = apps.iter().filter_map(|a| a.owner.as_deref()).collect();
    for owner in owners {
        for (k, v) in steam::playtimes(&root, owner) {
            times.entry(k).and_modify(|m| *m = (*m).max(v)).or_insert(v);
        }
    }
    let mut entries: Vec<SourceEntry> = apps
        .iter()
        .map(|a| SourceEntry {
            external_id: a.appid.clone(),
            title: a.name.clone(),
            install_dir: Some(a.install_dir.to_string_lossy().to_string()),
            installed: a.installed,
            launch_target: format!("steam://rungameid/{}", a.appid),
            shortcut_args: None,
            last_played: a.last_played.and_then(time_from_unix),
            playtime_minutes: times.get(&a.appid).copied(),
            family: None,
        })
        .collect();

    let mut warning = None;
    match crate::metadata::keys::get(steam::KEY) {
        Ok(None) => {}
        Err(_) => warning = Some("Coffre Windows inaccessible : jeux Steam possédés non lus.".to_string()),
        Ok(Some(key)) => match steam::account(&root, &apps) {
            None => warning = Some("Compte Steam introuvable : connectez-vous une fois à Steam sur cet ordinateur.".to_string()),
            Some(account) => match steam::owned_games(&key, &account, true) {
                Err(e) => warning = Some(e),
                Ok(owned) => {
                    merge_owned(&mut entries, owned);
                    if include_family {
                        warning = add_family(&mut entries, &root, &key, &account);
                    }
                }
            },
        },
    }
    Some((entries, warning))
}

/// Ajoute les jeux possédés non installés ; complète le temps de jeu des autres.
fn merge_owned(entries: &mut Vec<SourceEntry>, owned: Vec<steam::OwnedGame>) {
    for g in owned {
        let minutes = (g.playtime_minutes > 0).then_some(g.playtime_minutes);
        if let Some(e) = entries.iter_mut().find(|e| e.external_id == g.appid) {
            e.playtime_minutes = e.playtime_minutes.max(minutes);
            e.family = Some(false);
            continue;
        }
        entries.push(SourceEntry {
            launch_target: format!("steam://rungameid/{}", g.appid),
            external_id: g.appid,
            title: g.name,
            install_dir: None,
            installed: false,
            last_played: g.last_played.and_then(time_from_unix),
            shortcut_args: None,
            playtime_minutes: minutes,
            family: Some(false),
        });
    }
}

/// Famille Steam : jeux des autres membres (bibliothèques publiques, API Web officielle).
/// Renvoie un avertissement si des membres n'ont pas pu être lus.
fn add_family(entries: &mut Vec<SourceEntry>, root: &Path, key: &str, account: &str) -> Option<String> {
    let members = steam::family_members(root, account);
    if members.is_empty() {
        return None;
    }
    let mut unread = 0;
    let mut shared: Vec<steam::OwnedGame> = Vec::new();
    for m in &members {
        // jeux gratuits exclus : ils ne se partagent pas, chacun peut les installer
        match steam::owned_games(key, m, false) {
            Ok(games) => shared.extend(games),
            Err(_) => unread += 1,
        }
    }
    merge_family(entries, shared);
    family_warning(unread, members.len())
}

/// Avertissement des membres illisibles. Le texte ne dépend que des deux nombres : l'interface
/// ne le notifie de nouveau que s'il change (`notifyPcWarnings`).
fn family_warning(unread: usize, total: usize) -> Option<String> {
    match unread {
        0 => None,
        1 => Some(format!("Famille Steam : 1 membre sur {total} n'a pas pu être lu (bibliothèque privée) ; ses jeux ne sont pas listés.")),
        n => Some(format!("Famille Steam : {n} membres sur {total} n'ont pas pu être lus (bibliothèque privée) ; leurs jeux ne sont pas listés.")),
    }
}

/// Ajoute les jeux partagés par la famille que l'utilisateur ne possède pas.
fn merge_family(entries: &mut Vec<SourceEntry>, shared: Vec<steam::OwnedGame>) {
    for g in shared {
        if let Some(e) = entries.iter_mut().find(|e| e.external_id == g.appid) {
            // installé ici sans être à l'utilisateur : prêté par la famille
            if e.family.is_none() {
                e.family = Some(true);
            }
            continue;
        }
        entries.push(SourceEntry {
            launch_target: format!("steam://rungameid/{}", g.appid),
            external_id: g.appid,
            title: g.name,
            installed: false,
            family: Some(true),
            ..Default::default()
        });
    }
}

/// Jeux GOG Galaxy (possédés, installés ou non). `None` si Galaxy est absent.
pub fn gog_entries() -> Option<std::result::Result<Vec<SourceEntry>, String>> {
    let db = gog::db_path()?;
    Some(gog::read(&db).map(|games| {
        games
            .into_iter()
            .map(|g| SourceEntry {
                launch_target: format!("goggalaxy://openGameView/gog_{}", g.product_id),
                installed: g.install_dir.as_deref().is_some_and(|d| Path::new(d).is_dir()),
                external_id: g.product_id,
                title: g.title,
                install_dir: g.install_dir,
                last_played: g.last_played,
                shortcut_args: None,
                playtime_minutes: g.playtime_minutes,
                family: None,
            })
            .collect()
    }))
}

/// Jeux Epic installés. `None` si le lanceur Epic est absent.
pub fn epic_entries() -> Option<Vec<SourceEntry>> {
    Some(
        epic::scan_all()?
            .into_iter()
            .map(|g| SourceEntry {
                external_id: g.app_name,
                title: g.title,
                installed: g.installed && g.install_dir.as_deref().is_some_and(|d| Path::new(d).is_dir()),
                install_dir: g.install_dir,
                launch_target: g.launch_uri,
                shortcut_args: None,
                last_played: None,
                playtime_minutes: None,
                family: None,
            })
            .collect(),
    )
}

/// Jeux installés avec Lutris (Linux). `None` si Lutris est absent.
pub fn lutris_entries() -> Option<std::result::Result<Vec<SourceEntry>, String>> {
    let db = lutris::db_path()?;
    Some(lutris::read(&db).map(|games| {
        games
            .into_iter()
            .map(|g| SourceEntry {
                external_id: g.id.to_string(),
                launch_target: g.launch_uri(),
                installed: g.directory.as_deref().map_or(true, |d| Path::new(d).is_dir()),
                title: g.name,
                install_dir: g.directory,
                shortcut_args: None,
                last_played: g.last_played.and_then(time_from_unix),
                playtime_minutes: g.playtime_minutes,
                family: None,
            })
            .collect()
    }))
}

/// Jeux Epic, GOG et Amazon installés par Heroic (Linux). `None` si Heroic est absent.
pub fn heroic_entries() -> Option<Vec<SourceEntry>> {
    let config = heroic::config_dir()?;
    let home = crate::paths::home();
    Some(
        heroic::scan(&config, home.as_deref())
            .into_iter()
            .map(|g| SourceEntry {
                external_id: g.external_id(),
                launch_target: g.launch_uri(),
                installed: Path::new(&g.install_dir).is_dir(),
                title: g.title,
                install_dir: Some(g.install_dir),
                shortcut_args: None,
                last_played: None,
                playtime_minutes: None,
                family: None,
            })
            .collect(),
    )
}

/// Masque (ou réaffiche) une installation : un outil ou un logiciel qui n'est pas un jeu.
pub fn set_hidden(conn: &Connection, install_id: i64, hidden: bool) -> Result<()> {
    let n = conn.execute("UPDATE pc_installs SET hidden = ?2 WHERE id = ?1", params![install_id, hidden])?;
    if n == 0 {
        return Err(LibraryError::NotFound);
    }
    Ok(())
}

// ——— Commandes ———

pub mod commands {
    use super::*;
    use crate::library::commands::LibraryState;
    use std::path::PathBuf;
    use tauri::{AppHandle, Manager, State};

    type Res<T> = std::result::Result<T, String>;

    /// Jeu PC en cours (même lancé hors d'iBox) : identifiant et titre.
    #[tauri::command]
    pub fn pc_running_game(lib: State<LibraryState>) -> Option<(i64, String)> {
        lib.with(|c| Ok(running::detect(c))).ok().flatten()
    }

    #[tauri::command]
    pub fn pc_connectors() -> Vec<connectors::ConnectorInfo> {
        connectors::all().iter().map(|c| c.info()).collect()
    }

    #[tauri::command]
    pub fn pc_set_steam_folder(app: AppHandle, folder: PathBuf) -> Res<()> {
        let file = app.path().app_data_dir().map_err(|e| e.to_string())?.join("steam-folder.txt");
        steam::set_manual_root(&file, folder)
    }

    /// Dossier choisi comme dossier de jeux : s'il s'agit de Steam (son dossier ou une
    /// bibliothèque), il est rangé comme tel et `Some(« root » | « library »)` est rendu ;
    /// `None` pour un dossier ordinaire, à analyser comme les autres.
    #[tauri::command]
    pub fn pc_add_steam_folder(app: AppHandle, path: PathBuf) -> Res<Option<&'static str>> {
        let Some(kind) = steam::classify(&path) else { return Ok(None) };
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        steam::add_folder(&kind, &dir.join("steam-libraries.txt"), &dir.join("steam-folder.txt"))?;
        Ok(Some(match kind {
            steam::SteamFolder::Root(_) => "root",
            steam::SteamFolder::Library(_) => "library",
        }))
    }

    #[tauri::command]
    pub fn pc_set_epic_folder(app: AppHandle, folder: PathBuf) -> Res<()> {
        let file = app.path().app_data_dir().map_err(|e| e.to_string())?.join("epic-folder.txt");
        epic::set_manual_dir(&file, folder)
    }

    #[tauri::command]
    pub fn pc_add_manual(state: State<LibraryState>, exe_path: String, title: String) -> Res<i64> {
        state.with(|c| add_manual(c, &exe_path, &title))
    }

    #[tauri::command]
    pub fn pc_installs(state: State<LibraryState>, game_id: i64) -> Res<Vec<PcInstall>> {
        state.with(|c| installs(c, game_id))
    }

    #[tauri::command]
    pub fn pc_set_preferred(state: State<LibraryState>, install_id: i64) -> Res<()> {
        state.with(|c| set_preferred(c, install_id))
    }

    #[tauri::command]
    pub fn pc_merge_games(state: State<LibraryState>, keep: i64, other: i64) -> Res<()> {
        state.with(|c| merge_games(c, keep, other))
    }

    #[tauri::command]
    pub fn pc_split_install(state: State<LibraryState>, install_id: i64, title: String) -> Res<i64> {
        state.with(|c| split_install(c, install_id, &title))
    }

    #[tauri::command]
    pub fn pc_change_exe(state: State<LibraryState>, install_id: i64, exe_path: String) -> Res<()> {
        state.with(|c| change_exe(c, install_id, &exe_path))
    }

    /// Android : aucune boutique PC sur l'appareil. Sans cette version vide, la lecture des
    /// raccourcis Windows échouait à chaque démarrage (« Dossier Windows introuvable »).
    #[cfg(target_os = "android")]
    #[tauri::command]
    pub async fn pc_sync(enabled: Vec<String>) -> Res<Vec<SyncSummary>> {
        let _ = enabled;
        Ok(Vec::new())
    }

    /// Synchronise les boutiques activées qui savent lister leurs jeux.
    #[cfg(not(target_os = "android"))]
    #[tauri::command]
    pub async fn pc_sync(app: tauri::AppHandle, enabled: Vec<String>) -> Res<Vec<SyncSummary>> {
        use tauri::Manager;
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<LibraryState>();
            let on = |id: &str| enabled.iter().any(|e| e == id);
            let mut out = Vec::new();
            if on("steam") {
                if let Some((entries, warning)) = steam_entries(on("steam-family")) {
                    let mut s = state.with(|c| sync_source(c, "steam", &entries))?;
                    s.warning = warning;
                    out.push(s);
                }
            }
            if on("epic") {
                if let Some(entries) = epic_entries() {
                    out.push(state.with(|c| sync_source(c, "epic", &entries))?);
                }
            }
            if on("lutris") {
                match lutris_entries() {
                    None => {}
                    Some(Ok(entries)) => out.push(state.with(|c| sync_source(c, "lutris", &entries))?),
                    // lecture impossible : rien n'est marqué désinstallé, l'erreur est dite
                    Some(Err(w)) => out.push(SyncSummary { source: "lutris".into(), warning: Some(w), ..Default::default() }),
                }
            }
            if on("heroic") {
                if let Some(entries) = heroic_entries() {
                    out.push(state.with(|c| sync_source(c, "heroic", &entries))?);
                }
            }
            if on("gog") {
                match gog_entries() {
                    None => {}
                    Some(Ok(entries)) => out.push(state.with(|c| sync_source(c, "gog", &entries))?),
                    // lecture impossible : rien n'est marqué désinstallé, l'erreur est dite
                    Some(Err(w)) => out.push(SyncSummary { source: "gog".into(), warning: Some(w), ..Default::default() }),
                }
            }
            if shortcuts::SOURCES.iter().any(|id| on(id)) {
                match shortcuts::scan() {
                    Ok(mut report) => {
                        for &id in shortcuts::SOURCES.iter().filter(|id| on(id)) {
                            if id == "xbox" {
                                match xbox::scan() {
                                    Ok(packaged) => report.games.entry(id).or_default().extend(packaged),
                                    Err(warning) => {
                                        out.push(SyncSummary { source: id.into(), warning: Some(warning), ..Default::default() });
                                        continue;
                                    }
                                }
                            }
                            let entries = report.games.get(id).map(Vec::as_slice).unwrap_or_default();
                            let mut summary = state.with(|c| sync_source(c, id, entries))?;
                            summary.items.extend(report.ignored.remove(id).unwrap_or_default());
                            out.push(summary);
                        }
                    }
                    Err(warning) => {
                        for &id in shortcuts::SOURCES.iter().filter(|id| on(id)) {
                            out.push(SyncSummary { source: id.into(), warning: Some(warning.clone()), ..Default::default() });
                        }
                    }
                }
            }
            Ok(out)
        })
        .await
        .map_err(|e| e.to_string())?
    }

    /// Empreinte de l'état des jeux Steam (`appid` entièrement installés, triés) : lecture des
    /// seuls manifestes, assez légère pour être faite toutes les quelques secondes. iBox relance
    /// la synchronisation complète quand elle change (installation finie dans Steam…).
    #[cfg(not(target_os = "android"))]
    #[tauri::command]
    pub async fn pc_steam_installed() -> Res<Vec<String>> {
        tauri::async_runtime::spawn_blocking(|| {
            let Some(root) = steam::root() else { return Vec::new() };
            let mut ids: Vec<String> = steam::scan(&root).into_iter().filter(|a| a.installed).map(|a| a.appid).collect();
            ids.sort();
            ids.dedup();
            ids
        })
        .await
        .map_err(|e| e.to_string())
    }

    /// Android : pas de Steam sur l'appareil.
    #[cfg(target_os = "android")]
    #[tauri::command]
    pub async fn pc_steam_installed() -> Res<Vec<String>> {
        Ok(Vec::new())
    }

    /// Mise à jour Steam en attente pour ce jeu (fiche : « Mettre à jour » au lieu de « Jouer »).
    #[tauri::command]
    pub async fn pc_steam_update_pending(app_id: String) -> Res<bool> {
        if cfg!(target_os = "android") {
            return Ok(false);
        }
        tauri::async_runtime::spawn_blocking(move || steam::root().is_some_and(|root| steam::update_pending(&root, &app_id)))
            .await
            .map_err(|e| e.to_string())
    }

    /// Ouvre la page du jeu dans le magasin de sa boutique (Steam : dans le client Steam, sans
    /// connexion de compte dans iBox).
    #[tauri::command]
    pub fn pc_open_store(state: State<LibraryState>, install_id: i64) -> Res<()> {
        let (source, id): (String, String) = state.with(|c| {
            Ok(c.query_row("SELECT source, external_id FROM pc_installs WHERE id = ?1", [install_id], |r| Ok((r.get(0)?, r.get(1)?)))?)
        })?;
        let target = store_target(&source, &id).ok_or("Pas de page de magasin pour ce jeu.")?;
        crate::shell::open_target(target)
    }

    /// Ouvre la fenêtre d'installation de la boutique. Renvoie le nom de la boutique.
    #[tauri::command]
    pub fn pc_install(state: State<LibraryState>, install_id: i64) -> Res<String> {
        let plan = state.with(|c| Ok(install_target(c, install_id)))?;
        let plan = plan?;
        std::process::Command::new(&plan.exe)
            .args(&plan.args)
            .spawn()
            .map_err(|e| format!("{} n'a pas pu être ouvert : {e}", plan.by))?;
        Ok(plan.by)
    }

    /// Clé API Web Steam : vérifiée auprès de Steam, puis rangée dans le coffre Windows.
    #[tauri::command]
    pub async fn pc_steam_key_set(key: String) -> Res<usize> {
        let key = key.trim().to_string();
        if !steam::valid_key(&key) {
            return Err("Une clé API Web Steam compte 32 caractères (chiffres et lettres A à F).".into());
        }
        tauri::async_runtime::spawn_blocking(move || {
            let root = steam::root().ok_or("Steam est introuvable sur cet ordinateur.")?;
            let account = steam::account(&root, &steam::scan(&root))
                .ok_or("Compte Steam introuvable : connectez-vous une fois à Steam sur cet ordinateur.")?;
            let owned = steam::owned_games(&key, &account, true)?;
            crate::metadata::keys::set(steam::KEY, &key).map_err(|e| e.to_string())?;
            Ok(owned.len())
        })
        .await
        .map_err(|e| e.to_string())?
    }

    #[tauri::command]
    pub fn pc_steam_key_delete() -> Res<()> {
        crate::metadata::keys::delete(steam::KEY).map_err(|e| e.to_string())
    }

    #[tauri::command]
    pub fn pc_set_hidden(state: State<LibraryState>, install_id: i64, hidden: bool) -> Res<()> {
        state.with(|c| set_hidden(c, install_id, hidden))
    }

    #[tauri::command]
    pub fn pc_remove_install(state: State<LibraryState>, install_id: i64) -> Res<bool> {
        state.with(|c| remove_install(c, install_id))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    #[test]
    fn family_warning_depends_only_on_counts() {
        assert_eq!(family_warning(0, 4), None);
        assert_eq!(
            family_warning(1, 4).as_deref(),
            Some("Famille Steam : 1 membre sur 4 n'a pas pu être lu (bibliothèque privée) ; ses jeux ne sont pas listés.")
        );
        assert_eq!(
            family_warning(2, 4).as_deref(),
            Some("Famille Steam : 2 membres sur 4 n'ont pas pu être lus (bibliothèque privée) ; leurs jeux ne sont pas listés.")
        );
        assert_eq!(family_warning(1, 4), family_warning(1, 4));
    }

    fn exe(dir: &Path, rel: &str) -> String {
        let p = dir.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, b"MZ").unwrap();
        // Linux (CI, Steam Deck) : un programme doit avoir le droit d'exécution
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        p.to_string_lossy().to_string()
    }

    #[test]
    fn ajout_manuel_lancement_et_retrait() {
        let tmp = tempfile::tempdir().unwrap();
        let mut conn = db::open_in_memory().unwrap();
        let path = exe(tmp.path(), "Hollow Lantern/HollowLantern.exe");
        let id = add_manual(&mut conn, &path, "Hollow Lantern").unwrap();

        // le jeu apparaît dans la bibliothèque, console PC, avec son installation
        let games = repo::list_games(&conn).unwrap();
        let g = games.iter().find(|g| g.id == id).unwrap();
        assert_eq!(g.platform_id, "pc");
        assert_eq!(installs(&conn, id).unwrap().len(), 1);

        // lancement direct de l'exécutable
        let l = launch_target(&conn, id).unwrap();
        assert_eq!(l.exe, path);
        assert!(l.args.is_empty() && !l.detached);
        assert_eq!(l.by, "Ajout manuel");

        // pas de doublon ; un programme obligatoire (un document n'en est jamais un) ; un titre obligatoire
        assert!(add_manual(&mut conn, &path, "Encore").is_err());
        let notes = tmp.path().join("notes.txt");
        std::fs::write(&notes, b"x").unwrap();
        assert!(add_manual(&mut conn, &notes.to_string_lossy(), "Notes").is_err());
        assert!(add_manual(&mut conn, &exe(tmp.path(), "B/b.exe"), "  ").is_err());
        // Windows : fichiers de commandes acceptés, PowerShell refusé (Linux : la règle est le droit
        // d'exécution, vérifiée par `launcher::repo::tests::programmes_linux`)
        #[cfg(windows)]
        {
            assert!(add_manual(&mut conn, &exe(tmp.path(), "C/start.bat"), "Avec .bat").is_ok());
            assert!(add_manual(&mut conn, &exe(tmp.path(), "D/run.CMD"), "Avec .cmd").is_ok());
            assert!(add_manual(&mut conn, &exe(tmp.path(), "E/script.ps1"), "PowerShell").is_err());
        }

        // retirer : le fichier reste sur le disque, le jeu quitte la bibliothèque
        let inst = installs(&conn, id).unwrap()[0].id;
        assert!(remove_install(&mut conn, inst).unwrap());
        assert!(Path::new(&path).is_file());
        assert!(repo::list_games(&conn).unwrap().iter().all(|g| g.id != id));
    }

    #[test]
    fn changer_l_executable_garde_la_fiche_et_le_temps() {
        let tmp = tempfile::tempdir().unwrap();
        let mut conn = db::open_in_memory().unwrap();
        let old = exe(tmp.path(), "Jeu v1.0/jeu.exe");
        let id = add_manual(&mut conn, &old, "Jeu").unwrap();
        conn.execute("INSERT INTO play_sessions (game_id, started_at, ended_at, seconds) VALUES (?1, 'a', 'b', 3600)", [id]).unwrap();
        let inst = installs(&conn, id).unwrap()[0].id;

        let new = exe(tmp.path(), "Jeu v1.2/jeu-1.2.exe");
        change_exe(&mut conn, inst, &new).unwrap();
        assert_eq!(launch_target(&conn, id).unwrap().exe, new);
        let i = &installs(&conn, id).unwrap()[0];
        assert_eq!(i.id, inst);
        assert_eq!(i.install_dir.as_deref(), Path::new(&new).parent().map(|d| d.to_string_lossy().to_string()).as_deref());
        let secs: i64 = conn.query_row("SELECT sum(seconds) FROM play_sessions WHERE game_id = ?1", [id], |r| r.get(0)).unwrap();
        assert_eq!(secs, 3600);
        let files: Vec<String> = conn.prepare("SELECT path FROM game_files WHERE game_id = ?1").unwrap()
            .query_map([id], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
        assert_eq!(files, vec![new.clone()]);

        // l'ancien chemin redevient libre ; un exécutable déjà pris par un autre jeu est refusé
        let other = add_manual(&mut conn, &old, "Autre").unwrap();
        let other_inst = installs(&conn, other).unwrap()[0].id;
        assert!(change_exe(&mut conn, other_inst, &new).is_err());
        // même fichier : accepté sans rien casser ; un document : refusé
        change_exe(&mut conn, inst, &new).unwrap();
        let notes = tmp.path().join("notes.txt");
        std::fs::write(&notes, b"x").unwrap();
        assert!(change_exe(&mut conn, inst, &notes.to_string_lossy()).is_err());
    }

    #[test]
    fn merge_keeps_versions_and_survives_rescan() {
        let mut conn = crate::db::open_in_memory().unwrap();
        let steam = entry("105600", "Terraria", true);
        let gog = entry("123", "Terraria", true);
        let keep = sync_source(&mut conn, "steam", &[steam]).unwrap().new_game_ids[0];
        let other = sync_source(&mut conn, "gog", &[gog.clone()]).unwrap().new_game_ids[0];
        assert!(merge_games(&mut conn, keep, keep).is_err());
        merge_games(&mut conn, keep, other).unwrap();
        assert_eq!(repo::list_games(&conn).unwrap().len(), 1);
        assert_eq!(installs(&conn, keep).unwrap().len(), 2);
        let version = installs(&conn, keep).unwrap().into_iter().find(|v| v.source == "gog").unwrap();
        set_preferred(&conn, version.id).unwrap();
        assert_eq!(installs(&conn, keep).unwrap()[0].id, version.id);
        assert_eq!(sync_source(&mut conn, "gog", &[gog]).unwrap().added, 0);
    }

    #[test]
    fn split_original_version_keeps_both_games_visible_after_sync() {
        let mut conn = crate::db::open_in_memory().unwrap();
        let steam = entry("105600", "Terraria", true);
        let gog = entry("123", "Terraria", true);
        let keep = sync_source(&mut conn, "steam", &[steam.clone()]).unwrap().new_game_ids[0];
        let other = sync_source(&mut conn, "gog", &[gog.clone()]).unwrap().new_game_ids[0];
        let install = installs(&conn, keep).unwrap()[0].id;
        assert!(split_install(&mut conn, install, "Terraria").is_err());
        merge_games(&mut conn, keep, other).unwrap();
        let separate = split_install(&mut conn, install, "Terraria Steam").unwrap();
        assert_eq!(installs(&conn, separate).unwrap()[0].id, install);
        assert!(installs(&conn, keep).unwrap()[0].preferred);
        assert_eq!(repo::list_games(&conn).unwrap().len(), 2);
        assert_eq!(sync_source(&mut conn, "steam", &[steam]).unwrap().added, 0);
        assert_eq!(sync_source(&mut conn, "gog", &[gog]).unwrap().added, 0);
    }

    fn entry(id: &str, title: &str, installed: bool) -> SourceEntry {
        SourceEntry {
            external_id: id.into(),
            title: title.into(),
            // bibliothèque sur un disque absent (un vrai G:\SteamLibrary existe parfois sur la machine de test)
            install_dir: Some(std::env::temp_dir().join("ibox-disque-absent").join("steamapps").join("common").join(title).to_string_lossy().into()),
            installed,
            launch_target: format!("steam://rungameid/{id}"),
            shortcut_args: None,
            last_played: time_from_unix(1_791_551_557),
            playtime_minutes: Some(754),
            family: None,
        }
    }

    #[test]
    fn famille_steam_jeux_partages() {
        let mut conn = db::open_in_memory().unwrap();
        let og = |id: &str, name: &str| steam::OwnedGame { appid: id.into(), name: name.into(), playtime_minutes: 0, last_played: None };
        // installé ici : un jeu à moi, un jeu prêté par la famille
        let mut entries = vec![entry("1966720", "Lethal Company", true), entry("105600", "Terraria", true)];
        merge_owned(&mut entries, vec![og("1966720", "Lethal Company")]);
        merge_family(&mut entries, vec![og("105600", "Terraria"), og("1966720", "Lethal Company"), og("620", "Portal 2")]);
        let fam = |id: &str| entries.iter().find(|e| e.external_id == id).unwrap().family;
        assert_eq!(fam("1966720"), Some(false), "possédé : reste à l'utilisateur");
        assert_eq!(fam("105600"), Some(true), "installé, prêté par la famille");
        assert_eq!(fam("620"), Some(true), "partagé, non installé");
        let sum = sync_source(&mut conn, "steam", &entries).unwrap();
        assert_eq!((sum.added, sum.family), (3, 2));

        // sans la famille (lecture sans clé) : l'information enregistrée est gardée
        sync_source(&mut conn, "steam", &[entry("105600", "Terraria", true)]).unwrap();
        let games = repo::list_games(&conn).unwrap();
        let terraria = games.iter().find(|g| g.title == "Terraria").unwrap();
        assert!(installs(&conn, terraria.id).unwrap()[0].family);
        // installation par Steam, comme un jeu possédé
        let portal = games.iter().find(|g| g.title == "Portal 2").unwrap();
        let inst = installs(&conn, portal.id).unwrap()[0].id;
        match install_target(&conn, inst) {
            Ok(p) => assert_eq!(p.args, ["steam://install/620"]),
            Err(e) => assert!(e.contains("Steam est introuvable"), "{e}"),
        }
    }

    #[test]
    fn jeux_possedes_non_installes_et_installation() {
        let mut conn = db::open_in_memory().unwrap();
        let mut entries = vec![entry("1966720", "Lethal Company", true)];
        merge_owned(
            &mut entries,
            vec![
                steam::OwnedGame { appid: "1966720".into(), name: "Lethal Company".into(), playtime_minutes: 900, last_played: None },
                steam::OwnedGame { appid: "620".into(), name: "Portal 2".into(), playtime_minutes: 0, last_played: None },
            ],
        );
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].playtime_minutes, Some(900), "temps de jeu complété");
        let sum = sync_source(&mut conn, "steam", &entries).unwrap();
        assert_eq!((sum.added, sum.not_installed), (2, 1));

        let portal = repo::list_games(&conn).unwrap().into_iter().find(|g| g.title == "Portal 2").unwrap();
        // « Jouer » refusé avec une explication ; « Installer » ouvre Steam
        assert!(launch_target(&conn, portal.id).unwrap_err().contains("Installer"));
        let inst = installs(&conn, portal.id).unwrap()[0].id;
        match install_target(&conn, inst) {
            Ok(p) => assert_eq!(p.args, ["steam://install/620"]),
            Err(e) => assert!(e.contains("Steam est introuvable"), "{e}"),
        }
    }

    #[test]
    fn epic_et_gog_lancement_et_installation() {
        let mut conn = db::open_in_memory().unwrap();
        let uri = "com.epicgames.launcher://apps/ns%3Aitem%3ASugar?action=launch&silent=true";
        let e = SourceEntry {
            external_id: "Sugar".into(),
            title: "Rocket League".into(),
            install_dir: Some("C:/Games/rl".into()),
            installed: true,
            launch_target: uri.into(),
            shortcut_args: None,
            last_played: None,
            playtime_minutes: None,
            family: None,
        };
        sync_source(&mut conn, "epic", &[e.clone()]).unwrap();
        let rl = repo::list_games(&conn).unwrap().into_iter().find(|g| g.title == "Rocket League").unwrap();
        let l = launch_target(&conn, rl.id).unwrap();
        assert!(l.detached);
        assert_eq!(l.args.last().unwrap(), uri);
        // Windows : gestionnaire de liens de Windows ; Linux : xdg-open
        assert_eq!(l.exe.to_lowercase().ends_with("rundll32.exe"), cfg!(windows));
        let inst = installs(&conn, rl.id).unwrap()[0].id;
        assert_eq!(install_target(&conn, inst).unwrap().args.last().unwrap(), "com.epicgames.launcher://apps/ns%3Aitem%3ASugar?action=install");

        // GOG : identifiant numérique obligatoire
        let g = SourceEntry { external_id: "12; calc".into(), launch_target: String::new(), ..e };
        sync_source(&mut conn, "gog", &[g]).unwrap();
        let bad = installs(&conn, rl.id + 1).unwrap()[0].id;
        assert!(install_target(&conn, bad).is_err());
    }

    #[test]
    fn heroic_lancement_par_lien_verifie() {
        let mut conn = db::open_in_memory().unwrap();
        let e = SourceEntry {
            external_id: "gog/1207658924".into(),
            title: "Unreal Tournament 2004".into(),
            install_dir: Some("/home/deck/Games/Heroic/UT2004".into()),
            installed: true,
            launch_target: "heroic://launch/gog/1207658924".into(),
            ..Default::default()
        };
        sync_source(&mut conn, "heroic", &[e.clone()]).unwrap();
        let ut = repo::list_games(&conn).unwrap().into_iter().find(|g| g.title == "Unreal Tournament 2004").unwrap();
        let l = launch_target(&conn, ut.id).unwrap();
        assert!(l.detached && l.by == "Heroic");
        assert_eq!(l.args.last().unwrap(), "heroic://launch/gog/1207658924");
        // lien altéré : refusé
        let bad = SourceEntry { external_id: "gog/x".into(), title: "Autre".into(), launch_target: "heroic://launch/gog/1;rm".into(), ..e };
        sync_source(&mut conn, "heroic", &[bad]).unwrap();
        let other = repo::list_games(&conn).unwrap().into_iter().find(|g| g.title == "Autre").unwrap();
        assert!(launch_target(&conn, other.id).is_err());
    }

    #[test]
    fn synchronisation_ajoute_met_a_jour_et_garde_les_desinstalles() {
        let mut conn = db::open_in_memory().unwrap();
        let first = sync_source(&mut conn, "steam", &[entry("1966720", "Lethal Company", true), entry("1012840", "Autre jeu", true)]).unwrap();
        assert_eq!((first.added, first.updated, first.uninstalled), (2, 0, 0));
        assert_eq!(first.new_game_ids.len(), 2);

        // deuxième passage : rien de neuf, un jeu désinstallé (gardé, marqué non installé)
        let second = sync_source(&mut conn, "steam", &[entry("1966720", "Lethal Company", true)]).unwrap();
        assert_eq!((second.added, second.updated, second.uninstalled), (0, 1, 1));
        // jaquettes jamais cherchées : redonnées à chaque passage, jusqu'à la recherche
        assert_eq!(second.new_game_ids.len(), 2);
        conn.execute("UPDATE games SET meta_fetched_at = 'x' WHERE id = ?1", [first.new_game_ids[0]]).unwrap();
        let again = sync_source(&mut conn, "steam", &[entry("1966720", "Lethal Company", true)]).unwrap();
        assert_eq!(again.new_game_ids, vec![first.new_game_ids[1]]);
        let games = repo::list_games(&conn).unwrap();
        assert_eq!(games.iter().filter(|g| g.platform_id == "pc").count(), 2, "dossier sur un disque absent : rien n'est supprimé");

        let lethal = games.iter().find(|g| g.title == "Lethal Company").unwrap();
        assert_eq!(lethal.last_played_at.as_deref(), Some("2026-10-09T13:12:37Z"));
        let inst = installs(&conn, lethal.id).unwrap();
        assert_eq!(inst[0].playtime_minutes, Some(754));

        // lancement par Steam (si Steam est installé sur la machine de test)
        match launch_target(&conn, lethal.id) {
            Ok(l) => assert!(l.detached && l.args == ["-applaunch", "1966720"] && l.exe.ends_with("steam.exe")),
            Err(e) => assert!(e.contains("Steam est introuvable"), "{e}"),
        }

        // masquer : la synchronisation suivante ne le réaffiche pas
        set_hidden(&conn, inst[0].id, true).unwrap();
        sync_source(&mut conn, "steam", &[entry("1966720", "Lethal Company", true)]).unwrap();
        assert!(installs(&conn, lethal.id).unwrap()[0].hidden);
    }

    #[test]
    fn jeu_supprime_du_disque_retire_disque_debranche_garde() {
        let lib = std::env::temp_dir().join(format!("ibox-pc-suppr-{}", std::process::id()));
        let common = lib.join("steamapps").join("common");
        std::fs::create_dir_all(common.join("Garde")).unwrap();
        // un autre jeu reste dans le dossier : hors de Windows, un dossier vide peut être un
        // point de montage d'un disque débranché, ses jeux ne sont alors pas retirés
        std::fs::create_dir_all(common.join("Autre jeu")).unwrap();
        let at = |id: &str, title: &str, dir: std::path::PathBuf| SourceEntry { install_dir: Some(dir.to_string_lossy().into()), ..entry(id, title, true) };
        let mut conn = db::open_in_memory().unwrap();
        let first = sync_source(&mut conn, "steam", &[
            at("1", "Supprimé", common.join("Supprimé")),
            at("2", "Garde", common.join("Garde")),
            at("3", "Disque débranché", lib.join("absent").join("steamapps").join("common").join("X")),
        ]).unwrap();
        assert_eq!(first.added, 3);
        // plus aucun ne vu : « Supprimé » n'a plus de dossier (son parent existe) ; « Garde » a
        // encore le sien ; le troisième est sur un disque absent
        let second = sync_source(&mut conn, "steam", &[]).unwrap();
        assert_eq!((second.removed, second.uninstalled), (1, 2));
        let titles: Vec<String> = repo::list_games(&conn).unwrap().into_iter().filter(|g| g.platform_id == "pc").map(|g| g.title).collect();
        assert!(!titles.contains(&"Supprimé".to_string()) && titles.len() == 2, "{titles:?}");
        // un jeu déjà marqué non installé, puis supprimé, part au passage suivant
        std::fs::remove_dir_all(common.join("Garde")).unwrap();
        assert_eq!(sync_source(&mut conn, "steam", &[]).unwrap().removed, 1);
        std::fs::remove_dir_all(&lib).unwrap();
    }

    #[test]
    fn page_du_magasin_steam_seulement() {
        assert_eq!(store_target("steam", "367520").as_deref(), Some("steam://store/367520"));
        assert_eq!(store_target("steam", "1;calc"), None);
        assert_eq!(store_target("epic", "abc"), None);
    }

    #[test]
    fn dates_unix_en_iso() {
        assert_eq!(time_from_unix(0), None);
        assert_eq!(time_from_unix(1_791_551_557).as_deref(), Some("2026-10-09T13:12:37Z"));
        assert_eq!(time_from_unix(951_782_400).as_deref(), Some("2000-02-29T00:00:00Z"));
    }
}
