-- iBox — schéma v28 : mises à jour et contenus additionnels (DLC) rattachés à leur jeu
-- (rôles « update » et « dlc »). SQLite ne modifie pas une contrainte CHECK : la table est recréée.

CREATE TABLE game_files_v28 (
  id            INTEGER PRIMARY KEY,
  game_id       INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  folder_id     INTEGER REFERENCES folders (id) ON DELETE SET NULL,
  path          TEXT    NOT NULL UNIQUE,
  size          INTEGER NOT NULL,
  modified_at   INTEGER,
  fingerprint   TEXT,
  role          TEXT    NOT NULL DEFAULT 'main' CHECK (role IN ('main', 'track', 'disc', 'playlist', 'update', 'dlc')),
  disc_number   INTEGER,
  status        TEXT    NOT NULL DEFAULT 'present' CHECK (status IN ('present', 'missing')),
  last_seen_at  TEXT    NOT NULL,
  crc32         TEXT
);
INSERT INTO game_files_v28 (id, game_id, folder_id, path, size, modified_at, fingerprint, role, disc_number, status, last_seen_at, crc32)
  SELECT id, game_id, folder_id, path, size, modified_at, fingerprint, role, disc_number, status, last_seen_at, crc32 FROM game_files;
DROP TABLE game_files;
ALTER TABLE game_files_v28 RENAME TO game_files;
CREATE INDEX game_files_game        ON game_files (game_id);
CREATE INDEX game_files_fingerprint ON game_files (fingerprint);
