-- Autres noms des jeux LaunchBox (titre japonais, européen, ancien titre…) : « Mario Tennis 64 »
-- retrouve la boîte de « Mario Tennis ». Cache, rempli à la prochaine lecture de la base.
CREATE TABLE ref_launchbox_names (
  db_id      INTEGER NOT NULL,
  title_key  TEXT NOT NULL,
  PRIMARY KEY (db_id, title_key)
) WITHOUT ROWID;
CREATE INDEX ref_launchbox_names_key ON ref_launchbox_names (title_key);
DELETE FROM ref_sources WHERE id = 'launchbox';
