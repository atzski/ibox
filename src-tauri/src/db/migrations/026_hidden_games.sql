-- Jeu masqué par l'utilisateur depuis sa fiche (« Masquer ») : il quitte la bibliothèque sans être
-- supprimé ; une actualisation ne le fait pas revenir. Réaffichage dans Réglages › Jeux › Bibliothèque.
-- Les jeux PC gardent aussi le masquage par installation (`pc_installs.hidden`).
ALTER TABLE games ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
