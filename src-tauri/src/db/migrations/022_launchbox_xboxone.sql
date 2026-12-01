-- LaunchBox : les jeux Xbox One ont leur propre console (`xboxone`), cherchée seulement quand
-- un jeu Xbox Series n'a pas de boîte à lui. La base est relue au prochain passage ; la ligne
-- « launchbox-2 » des versions 1.0.48 à 1.0.50 disparaît (elle s'affichait telle quelle dans
-- Réglages › Images, à côté de l'ancienne ligne « launchbox » restée figée).
DELETE FROM ref_sources WHERE id IN ('launchbox', 'launchbox-2');
