-- LaunchBox pour toutes les consoles (NES, Master System, Mega Drive, Game Gear, Saturn,
-- Dreamcast, Atari 2600, Jaguar, Windows) et avec l'origine de chaque image : vrai scan (''),
-- boîte reconstituée (« reconstructed ») ou création de fan (« fanart »). La table (un cache)
-- est recréée et la base LaunchBox sera relue au prochain passage.
DROP TABLE ref_launchbox_images;
CREATE TABLE ref_launchbox_images (
  db_id    INTEGER NOT NULL,
  kind     TEXT NOT NULL CHECK (kind IN ('front', 'back', 'spine', 'full', 'disc')),
  region   TEXT,
  file     TEXT NOT NULL,
  variant  TEXT NOT NULL DEFAULT '' CHECK (variant IN ('', 'reconstructed', 'fanart'))
);
CREATE INDEX ref_launchbox_images_game ON ref_launchbox_images (db_id);
DELETE FROM ref_sources WHERE id = 'launchbox';
-- Les jeux de ces consoles sont recherchés à nouveau à la prochaine récupération : vraies
-- boîtes des consoles ajoutées, vraies galettes des consoles à disque qui n'en avaient pas.
UPDATE games SET jacket_checked_at = NULL
 WHERE platform_id IN ('nes', 'mastersystem', 'megadrive', 'gamegear', 'saturn', 'dreamcast', 'atari2600', 'jaguar',
                       'ps3', 'ps4', 'ps5', 'xbox', 'xbox360', 'xboxseries');
