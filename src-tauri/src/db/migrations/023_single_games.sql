-- Jeu ajouté à la main, un fichier à la fois (« Ajouter un jeu » de la bibliothèque) : une source
-- comme un dossier suivi, mais qui ne désigne qu'un fichier (`path` = ce fichier). L'actualisation
-- ne lit que lui, jamais les autres fichiers de son dossier. `platform_id`, quand il est là, est
-- la console choisie par l'utilisateur pour ce jeu précis.
ALTER TABLE folders ADD COLUMN single INTEGER NOT NULL DEFAULT 0;
