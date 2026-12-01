-- Fichiers de jeux PS5 / Xbox Series dans un format qu'aucun émulateur ne lit (.pkg, .ffpkg,
-- .exfat, .ffpfs, .xvc, .msixvc) : repérés au scan pour l'expliquer sur la fiche de la console,
-- jamais ajoutés à la bibliothèque. Réécrits à chaque scan du dossier.
CREATE TABLE unreadable_files (
  path        TEXT    PRIMARY KEY,
  folder_id   INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  platform_id TEXT    NOT NULL,
  ext         TEXT    NOT NULL,
  seen_at     TEXT    NOT NULL
);
