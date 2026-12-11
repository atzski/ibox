//! Chemins après un déplacement : base d'iBox, fichiers de réglages d'iBox et des émulateurs.
//!
//! Une paire `(ancien, nouveau)` remplace un dossier par un autre ; seuls les chemins égaux au
//! dossier ou qui commencent par « dossier + séparateur » changent (« ROMs » ne touche pas
//! « ROMs2 »). Appliquer deux fois une paire ne change rien la seconde fois : une reprise après
//! interruption peut tout refaire.

use rusqlite::{params, Connection};

fn is_sep(c: char) -> bool {
    c == '/' || c == '\\'
}

/// `path` déplacé de `old` vers `new`, ou `None` s'il n'est pas dans `old`.
pub fn rebase(path: &str, old: &str, new: &str) -> Option<String> {
    let old = old.trim_end_matches(is_sep);
    let new = new.trim_end_matches(is_sep);
    if old.is_empty() {
        return None;
    }
    let rest = path.strip_prefix(old)?;
    if rest.is_empty() {
        return Some(new.to_string());
    }
    if rest.starts_with(is_sep) {
        return Some(format!("{new}{rest}"));
    }
    None
}

/// Premier dossier de `pairs` qui contient `path`, appliqué.
pub fn rebase_any(path: &str, pairs: &[(String, String)]) -> Option<String> {
    pairs.iter().find_map(|(old, new)| rebase(path, old, new))
}

/// Tables qui gardent des chemins de fichiers : dossiers suivis, fichiers des jeux, fichiers illisibles.
const TABLES: &[(&str, &str)] = &[("folders", "id"), ("game_files", "id"), ("unreadable_files", "rowid")];

/// Met à jour les chemins de la bibliothèque ; renvoie le nombre de lignes changées.
pub fn rebase_db(conn: &Connection, pairs: &[(String, String)]) -> rusqlite::Result<usize> {
    let tx = conn.unchecked_transaction()?;
    let mut changed = 0;
    for (table, key) in TABLES {
        let rows: Vec<(i64, String)> = {
            let mut stmt = tx.prepare(&format!("SELECT {key}, path FROM {table}"))?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        for (id, path) in rows {
            if let Some(new) = rebase_any(&path, pairs) {
                if new != path {
                    changed += tx.execute(&format!("UPDATE {table} SET path = ?1 WHERE {key} = ?2"), params![new, id])?;
                }
            }
        }
    }
    tx.commit()?;
    Ok(changed)
}

/// Texte d'un fichier de réglages (retroarch.cfg, ppsspp.ini, es_settings.xml…) dont les
/// chemins sont déplacés. `None` si rien ne change.
pub fn rebase_text(text: &str, pairs: &[(String, String)]) -> Option<String> {
    let mut out = text.to_string();
    let mut changed = false;
    for (old, new) in pairs {
        let old = old.trim_end_matches(is_sep);
        let new = new.trim_end_matches(is_sep);
        if old.is_empty() || old == new {
            continue;
        }
        let mut result = String::with_capacity(out.len());
        let mut rest = out.as_str();
        while let Some(at) = rest.find(old) {
            let after = &rest[at + old.len()..];
            // fin du chemin : séparateur, guillemet, fin de ligne ou de valeur
            let ends = after.chars().next().is_none_or(|c| is_sep(c) || matches!(c, '"' | '\'' | '\r' | '\n' | ' ' | '<' | ';'));
            // début du chemin : pas au milieu d'un autre (« /x/ROMs » dans « /y/x/ROMs »)
            let before = if at > 0 { rest[..at].chars().last() } else { result.chars().last() };
            let starts = before.is_none_or(|c| !(c.is_alphanumeric() || is_sep(c) || c == '.' || c == '-' || c == '_'));
            result.push_str(&rest[..at]);
            if ends && starts {
                result.push_str(new);
                changed = true;
            } else {
                result.push_str(old);
            }
            rest = after;
        }
        result.push_str(rest);
        out = result;
    }
    changed.then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
    }

    #[test]
    fn chemins_deplaces() {
        assert_eq!(rebase("/storage/emulated/0/ROMs/snes/a.sfc", "/storage/emulated/0/ROMs", "/storage/1A2B-3C4D/ROMs").as_deref(), Some("/storage/1A2B-3C4D/ROMs/snes/a.sfc"));
        assert_eq!(rebase("/storage/emulated/0/ROMs", "/storage/emulated/0/ROMs/", "/sd/ROMs").as_deref(), Some("/sd/ROMs"));
        assert_eq!(rebase("/storage/emulated/0/ROMs2/a", "/storage/emulated/0/ROMs", "/sd/ROMs"), None);
        assert_eq!(rebase("C:\\Roms\\snes\\a.sfc", "C:\\Roms", "E:\\Carte SD\\Roms").as_deref(), Some("E:\\Carte SD\\Roms\\snes\\a.sfc"));
    }

    #[test]
    fn reglages_des_emulateurs() {
        let cfg = "savefile_directory = \"/storage/emulated/0/RetroArch/saves\"\nrgui_browser_directory = \"/storage/emulated/0/ROMs\"\nother = \"/storage/emulated/0/ROMs2\"\n";
        let p = pairs(&[("/storage/emulated/0/ROMs", "/storage/1A2B-3C4D/ROMs"), ("/storage/emulated/0/RetroArch/saves", "/storage/1A2B-3C4D/RetroArch/saves")]);
        let out = rebase_text(cfg, &p).unwrap();
        assert!(out.contains("savefile_directory = \"/storage/1A2B-3C4D/RetroArch/saves\""));
        assert!(out.contains("rgui_browser_directory = \"/storage/1A2B-3C4D/ROMs\""));
        assert!(out.contains("\"/storage/emulated/0/ROMs2\""));
        // deux fois : rien de plus
        assert_eq!(rebase_text(&out, &p), None);
        let xml = "<string name=\"ROMDirectory\" value=\"/storage/emulated/0/ROMs\" />";
        assert_eq!(rebase_text(xml, &p).unwrap(), "<string name=\"ROMDirectory\" value=\"/storage/1A2B-3C4D/ROMs\" />");
    }

    #[test]
    fn base_mise_a_jour_et_reprise() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE folders (id INTEGER PRIMARY KEY, path TEXT UNIQUE);
             CREATE TABLE game_files (id INTEGER PRIMARY KEY, path TEXT UNIQUE);
             CREATE TABLE unreadable_files (path TEXT PRIMARY KEY);
             INSERT INTO folders (path) VALUES ('/i/ROMs/snes'), ('/i/Autre');
             INSERT INTO game_files (path) VALUES ('/i/ROMs/snes/a.sfc'), ('/i/Autre/b.iso');
             INSERT INTO unreadable_files (path) VALUES ('/i/ROMs/snes/c.zip');",
        )
        .unwrap();
        let p = pairs(&[("/i/ROMs/snes", "/sd/ROMs/snes")]);
        assert_eq!(rebase_db(&conn, &p).unwrap(), 3);
        assert_eq!(rebase_db(&conn, &p).unwrap(), 0);
        let f: Vec<String> = conn.prepare("SELECT path FROM game_files ORDER BY id").unwrap().query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
        assert_eq!(f, ["/sd/ROMs/snes/a.sfc", "/i/Autre/b.iso"]);
    }
}
