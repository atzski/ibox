-- Manuel choisi par l'utilisateur dans les résultats d'une recherche : il était enregistré comme
-- un manuel trouvé automatiquement. Le partage de l'accueil (`.ibxhome`) n'emporte que les choix
-- de l'utilisateur ; les manuels choisis avant cette version ne sont pas reconnus.
ALTER TABLE game_manuals ADD COLUMN chosen INTEGER NOT NULL DEFAULT 0;
