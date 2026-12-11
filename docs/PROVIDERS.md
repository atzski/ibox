# Sources de métadonnées et de jaquettes (phase 3)

Vérification faite le 12/11/2026 avant toute intégration (API, authentification, limites,
licences). Règle : aucun scraping non autorisé, aucune clé dans le code.

| Source | Apporte | Accès | Statut |
| --- | --- | --- | --- |
| **libretro-thumbnails** | jaquette avant, écran-titre, captures, logo (PNG) | `https://thumbnails.libretro.com/<Système>/Named_<Type>/<Nom>.png`, index des dossiers public, sans clé | ✅ intégré |
| **SteamGridDB** | jaquettes (« grids »), logos | API v2 `https://www.steamgriddb.com/api/v2`, en-tête `Authorization: Bearer <clé>` (401 sans clé). Clé personnelle à créer sur steamgriddb.com | ✅ intégré, clé dans le Gestionnaire d'identifiants Windows |
| **GameTDB — bases de titres** | titre localisé, synopsis, éditeur, développeur, année, genre, joueurs (GameCube, Wii, DS, 3DS) | `https://www.gametdb.com/{wiitdb,dstdb,3dstdb}.zip` (XML). L'en-tête du fichier : « *meant as a collaborative database … for anyone to use* » | ✅ intégré, crédit affiché |
| **libretro-database** (`metadat/`) | éditeur, développeur, genre, année, joueurs (N64, GB, GBC, GBA, SNES, DS, 3DS, PSP…) | fichiers DAT sur GitHub, licence **CC BY-SA 4.0** | ✅ intégré, crédit affiché |
| GameTDB — visuels | scans complets (GameCube, Wii, 3DS, Switch), galettes (GameCube, Wii) | `https://art.gametdb.com/<base>/<type>/<région>/<identifiant>`, sans clé, par l'identifiant exact du jeu | ✅ intégré (le site web, lui, reste derrière une vérification humaine) |
| **LaunchBox Games Database** | vraies boîtes de toutes les consoles : face, dos, tranche, galette ; boîtes reconstituées et créations de fans | `https://gamesdb.launchbox-app.com/Metadata.zip` (≈ 110 Mo, public, sans clé), images sur `images.launchbox-app.com` ; relu au plus tous les 30 jours | ✅ intégré, toutes les consoles depuis la 1.0.54 |
| ScreenScraper | manuels (PDF) ; images de boîte : tranche (`box-2D-side`), dos (`box-2D-back`), texture complète (`box-texture`, traitée comme un scan complet), face (`box-2D`) si elle manque | API v2 `api.screenscraper.fr/api2` : identifiants **développeur** d'iBox fournis à la compilation (`IBOX_SS_DEVID` / `IBOX_SS_DEVPASSWORD` / `IBOX_SS_SOFTNAME`, sinon `Documents\iBox-sauvegarde\signature\screenscraper.txt` lu par `build.rs`, brouillés, jamais dans les sources) + compte utilisateur facultatif (coffre du système). Jeu reconnu par CRC et taille ou numéro de série, sinon nom quasi identique. Un seul fil, quotas relus dans `ssuser`, recul après 429/430/431 (`metadata::screenscraper::gate`). Réponses gardées 30 jours (`ss_cache`) sans identifiants ; images rangées avec une référence `screenscraper://<jeu>/<type>/<région>`, jamais l'adresse. Passe après GameTDB et LaunchBox, seulement pour ce qui manque | ✅ manuels (0.1.86), images de boîte (décembre 2026) |
| Steam (manuels) | manuel officiel des jeux PC | `store.steampowered.com/manual/<appid>/` redirige vers le PDF publié par l'éditeur, sans clé | ✅ intégré (0.1.86) |
| Internet Archive | scans de manuels (collection « consolemanuals » et sous-collections par console) | `archive.org/advancedsearch.php` puis `archive.org/metadata/<id>`, sans clé | ✅ intégré (0.1.86), correspondance par titre notée : appliquée seule à partir de 0,9 |

## Manuels (0.1.86)

Un PDF par jeu dans `manuals/` (données d'iBox), table `game_manuals` (migration 016). Ordre :
import local, Steam, ScreenScraper (fichier du jeu : nom, taille, CRC, série ; sinon titre quasi
identique), Internet Archive. Recherche automatique à l'ouverture d'une fiche (réessai après
14 jours sans résultat, jamais après un retrait par l'utilisateur). Les manuels ne sont jamais
redistribués. Lecteur : pdf.js (ressources servies sous `/pdfjs/` par `vite.config.ts`), doubles
pages scannées coupées en deux. Essai réel : `cargo test --lib manuals::live -- --ignored --nocapture`
(`IBOX_MANUAL_GAMES` : liste JSON de jeux à tester). 0.1.87 : un livret dans chaque boîte (jaquette
du jeu tant que le vrai manuel n'est pas trouvé), récupération de toute la collection en arrière-plan
(`manual_fetch_all`, consoles d'abord), région du jeu prise en compte, jeux PC sur ScreenScraper
(système 138, par titre). Sur 41 jeux de console réels : 27 manuels sûrs (les boîtes Switch n'en ont pas).

## Images de boîte, console par console (1.0.54)

Fenêtre « Images du jeu » (`MediaModal.tsx`) : pour chaque console, les propositions arrivent de la
plus adaptée à la moins adaptée (`metadata/formats.rs`, `tier`), puis la fenêtre sépare celles dont
l'image n'a pas les proportions de la boîte (`src/domain/coverFit.ts`).

Ordre des propositions :

1. l'image trouvée par iBox au départ (« Trouvée par iBox ») ;
2. iiDB, images de cette console (clé de l'utilisateur) ;
3. format PC seulement : l'image officielle Steam ;
4. vrais scans de la boîte de cette console : libretro, LaunchBox (région préférée d'abord), GameTDB ;
5. boîtes reconstituées (LaunchBox « Reconstructed », pastille « Reconstituée ») ;
6. créations de fans au format de la boîte (LaunchBox « Fanart », pastille « Création de fan ») ;
7. grilles Steam et SteamGridDB (600 × 900 ; aussi 512 et 1024 carrées pour une boîte presque carrée) ;
8. vraie boîte du même jeu sur une autre console (console indiquée) ;
9. iiDB, images des autres consoles.

« Au bon format » : les proportions de l'image sont à moins de 12 % (écart logarithmique) de celles
de la jaquette de la console ou de la face de son boîtier 3D, soit exactement ce que la peinture
d'une face accepte sans bandes (`drawFit`, `art/painters.ts`). La source ne disant presque jamais
la taille, la fenêtre mesure les images au chargement (les 40 premières avant d'afficher). Les
autres sont rangées sous « Autres images » avec une phrase : jamais présentées comme adaptées,
jamais déformées (iBox les pose entières ; tranche et galette : recadrées). Tranche : bande
debout (largeur ≤ 35 % de la hauteur) ; galette : carrée ; boîtier cristal : la face carrée du
livret compte aussi.

Volumes LaunchBox mesurés le 02/12/2026 dans `Metadata.zip` (jeux ayant au moins une image du
type). « libretro » : la console a aussi ses faces chez libretro-thumbnails. « repli » : voir sous le tableau.

| Console | Boîte d’iBox | Face (mm) | Face | Dos | Tranche | Scan complet | Disque |
| --- | --- | --- | --- | --- | --- | --- | --- |
| GameCube | DVD, mini-disque | 136 × 191 | LaunchBox 769 (+109 reconstituées, 192 de fans), libretro | LaunchBox 633 | LaunchBox 329 | GameTDB | GameTDB, LaunchBox 644 (+19 de fans) |
| Wii | DVD | 136 × 191 | LaunchBox 2181 (+103 reconstituées, 163 de fans), libretro | LaunchBox 1905 | LaunchBox 714 | GameTDB | GameTDB, LaunchBox 1564 (+193 de fans) |
| Wii U | DVD bleu | 135 × 191 | LaunchBox 738 (+26 reconstituées, 231 de fans), libretro | LaunchBox 162 | LaunchBox 188 | repli | LaunchBox 151 (+31 de fans) |
| DS | boîtier large | 137 × 125 | LaunchBox 4420 (+1639 reconstituées, 298 de fans), libretro | LaunchBox 3353 | LaunchBox 2220 | repli | sans objet (carte) |
| 3DS | boîtier large | 137 × 125 | LaunchBox 1655 (+77 reconstituées, 177 de fans), libretro | LaunchBox 827 | LaunchBox 377 | GameTDB | sans objet (carte) |
| N64 | carton, paysage | 180 × 130 | LaunchBox 599 (+43 reconstituées, 310 de fans), libretro | LaunchBox 391 | LaunchBox 219 | repli | sans objet (cartouche) |
| SNES | carton, paysage | 180 × 130 | LaunchBox 2330 (+232 reconstituées, 1317 de fans), libretro | LaunchBox 1751 | LaunchBox 759 | repli | sans objet (cartouche) |
| NES | carton, portrait | 130 × 180 | LaunchBox 2704 (+297 reconstituées, 1526 de fans), libretro | LaunchBox 1687 | LaunchBox 1325 | repli | sans objet (cartouche) |
| Game Boy | carton, carré | 127 × 129 | LaunchBox 1379 (+145 reconstituées, 402 de fans), libretro | LaunchBox 889 | LaunchBox 303 | repli | sans objet (cartouche) |
| Game Boy Color | carton, carré | 127 × 129 | LaunchBox 1273 (+58 reconstituées, 313 de fans), libretro | LaunchBox 756 | LaunchBox 79 | repli | sans objet (cartouche) |
| GBA | carton, carré | 131 × 126 | LaunchBox 2100 (+151 reconstituées, 473 de fans), libretro | LaunchBox 1362 | LaunchBox 313 | repli | sans objet (cartouche) |
| Switch | boîtier étroit | 105 × 170 | LaunchBox 4207 (+770 reconstituées, 1655 de fans) | LaunchBox 640 | LaunchBox 754 | GameTDB | sans objet (carte) |
| Switch 2 | boîtier étroit | 105 × 170 | LaunchBox 130 (+17 reconstituées, 8 de fans) | LaunchBox 57 | LaunchBox 13 | repli | sans objet (carte) |
| PS1 | cristal | 142 × 125 | LaunchBox 4518 (+2137 reconstituées, 527 de fans), libretro | LaunchBox 4127 | LaunchBox 2371 | repli | LaunchBox 3549 (+343 de fans) |
| PS2 | DVD | 135 × 190 | LaunchBox 4697 (+1574 reconstituées, 350 de fans), libretro | LaunchBox 4356 | LaunchBox 2779 | repli | LaunchBox 3301 (+275 de fans) |
| PSP | boîtier UMD | 104 × 180 | LaunchBox 1997 (+500 reconstituées, 243 de fans), libretro | LaunchBox 1654 | LaunchBox 276 | repli | LaunchBox 1023 (+160 de fans) |
| PS3 | Blu-ray | 135 × 170 | LaunchBox 2501 (+239 reconstituées, 304 de fans), libretro | LaunchBox 1213 | LaunchBox 666 | repli | LaunchBox 1358 (+175 de fans) |
| PS4 | Blu-ray | 135 × 171 | LaunchBox 2794 (+285 reconstituées, 2038 de fans) | LaunchBox 664 | LaunchBox 370 | repli | LaunchBox 815 (+12 de fans) |
| PS5 | Blu-ray | 135 × 171 | LaunchBox 599 (+117 reconstituées, 454 de fans) | LaunchBox 163 | LaunchBox 131 | repli | LaunchBox 129 (+4 de fans) |
| Xbox | DVD | 135 × 190 | LaunchBox 1135 (+308 reconstituées, 166 de fans), libretro | LaunchBox 1003 | LaunchBox 969 | repli | LaunchBox 1001 (+118 de fans) |
| Xbox 360 | DVD | 135 × 190 | LaunchBox 5778 (+307 reconstituées, 183 de fans), libretro | LaunchBox 1389 | LaunchBox 1224 | repli | LaunchBox 1314 (+139 de fans) |
| Xbox Series | Blu-ray | 135 × 171 | LaunchBox 109 (+17 reconstituées, 0 de fans) | LaunchBox 4 | LaunchBox 5 | repli | LaunchBox 1 |
| Master System | carton, portrait | 130 × 180 | LaunchBox 433 (+164 reconstituées, 152 de fans), libretro | LaunchBox 368 | LaunchBox 337 | repli | sans objet (cartouche) |
| Mega Drive | carton, portrait | 130 × 180 | LaunchBox 1329 (+789 reconstituées, 1267 de fans), libretro | LaunchBox 1042 | LaunchBox 625 | repli | sans objet (cartouche) |
| Game Gear | carton, portrait | 115 × 160 | LaunchBox 392 (+20 reconstituées, 172 de fans), libretro | LaunchBox 370 | LaunchBox 351 | repli | sans objet (cartouche) |
| Saturn | boîtier haut | 127 × 195 | LaunchBox 1160 (+119 reconstituées, 296 de fans), libretro | LaunchBox 1126 | LaunchBox 1087 | repli | LaunchBox 1148 (+12 de fans) |
| Dreamcast | cristal | 142 × 125 | LaunchBox 888 (+205 reconstituées, 110 de fans), libretro | LaunchBox 733 | LaunchBox 452 | repli | LaunchBox 742 (+18 de fans) |
| Atari 2600 | carton, portrait | 130 × 180 | LaunchBox 1079 (+442 reconstituées, 494 de fans), libretro | LaunchBox 608 | LaunchBox 180 | repli | sans objet (cartouche) |
| Jaguar | carton, portrait | 130 × 180 | LaunchBox 101 (+20 reconstituées, 6 de fans), libretro | LaunchBox 74 | LaunchBox 63 | repli | sans objet (cartouche) |
| PC | DVD à bandeau | 135 × 190 | LaunchBox 31790 (+1283 reconstituées, 6076 de fans) | LaunchBox 4023 | LaunchBox 1741 | repli | LaunchBox 3392 (+1592 de fans) |
| Android | DVD à bandeau | 135 × 190 | LaunchBox 1181 (+10 reconstituées, 46 de fans) | LaunchBox 5 | LaunchBox 0 | repli | LaunchBox 1 (+5 de fans) |

Replis, et pourquoi :

- **Scan complet** : seul GameTDB en publie (GameCube, Wii, 3DS, Switch, par l'identifiant du
  jeu). LaunchBox n'a aucun « Box - Full » (0 image dans toute la base). Ailleurs la fenêtre le
  dit, et la face, le dos et la tranche se choisissent dans leur onglet.
- **Disque** des consoles à cartouche ou à carte : sans objet, iBox dessine le support. Les
  « Cart - Front » de LaunchBox sont des photos de la cartouche entière, pas une étiquette : non gardées.
- **Autres titres** : LaunchBox donne les autres noms de chaque jeu (≈ 39 500, migration 025). Un jeu
  connu sous un autre titre (« Mario Tennis 64 » au Japon) retrouve par là les boîtes de son nom
  principal (« Mario Tennis »), américaine et européenne comprises ; un nom porté par deux jeux est ignoré.
- **Boîtes d'une autre région** (Super Famicom en hauteur, boîte Saturn américaine ou européenne,
  Famicom en largeur…) : iBox n'a qu'une forme de boîte par console ; ces scans vont sous
  « Autres images ». Mesuré sur un échantillon : N64 et SNES japonaises ≈ 0,55 à 0,72 pour une
  boîte iBox de 1,38 ; Saturn américaine ≈ 0,60 et européenne ≈ 0,71 pour un boîtier cristal ;
  Game Gear ≈ 0,71 ou 0,88 selon la région.
- **Xbox Series, Switch 2, PS5** : peu de vraies boîtes existent (jeux dématérialisés) ; les
  créations de fans au format de la boîte passent avant les grilles PC. Xbox Series : boîte Xbox
  One du même jeu en secours (recherche automatique comprise).
- **PC** : les vraies boîtes LaunchBox (« Windows ») sont proposées dans la fenêtre, jamais posées
  d'office (`launchbox::auto`) : la jaquette automatique reste celle de Steam, et une collection
  Steam entière téléchargerait des milliers de scans.

Recherche automatique : les huit consoles ajoutées reçoivent leur face, leur dos et leur tranche
LaunchBox comme les autres (vrai scan, sinon reconstituée, sinon création de fan), et toutes les
consoles à disque leur galette (`job.rs`, `DISC_PLATFORMS`). La migration 024 vide le cache LaunchBox
(relu au prochain passage) et relance la recherche pour ces consoles.

La base LaunchBox n'est téléchargée par la récupération que pour une console concernée ; si elle
manque quand la fenêtre s'ouvre (après la migration, ou collection PC seule), la fenêtre la
télécharge à part et se complète toute seule (`CandidatesPage.pending`).

### libretro-thumbnails : miroir GitHub

Le 02/12/2026, `thumbnails.libretro.com` renvoyait un index vide et 404 pour toutes les images.
iBox lit alors l'index sur GitHub (`api.github.com/repos/libretro-thumbnails/<Console>/git/trees`,
60 requêtes par heure sans compte, racine gardée 10 minutes) et prend les images sur
`raw.githubusercontent.com/libretro-thumbnails/…` (seul chemin GitHub accepté par
`allowed_image_host`). Un index déjà connu n'est jamais remplacé par une réponse vide ; les liens
symboliques des dépôts sont écartés. Retour au serveur libretro dès qu'il liste à nouveau.

### Sources étudiées et non branchées

| Source | Ce qu'elle apporterait | Pourquoi pas (02/12/2026) |
| --- | --- | --- |
| GameTDB Wii U et PS3 | scans complets et galettes par identifiant | `art.gametdb.com` et `www.gametdb.com` injoignables depuis le poste le jour de la vérification : adresses non vérifiées, rien ajouté |
| TheGamesDB, IGDB, MobyGames | faces et dos | clé de projet à embarquer (interdit dans le dépôt) ou offre payante ; pas de tranche ni de galette |
| The Cover Project | jaquettes imprimables au format exact | pas d'API, aspiration du site non autorisée |
| libretro PS4 | faces | 20 images seulement |

## Conséquences pour l'interface

- La face avant du boîtier est la vraie jaquette dès qu'elle est trouvée.
- Le dos, la tranche et le disque sont les vrais scans quand une source les a (tableau
  ci-dessus) ; sinon ils restent des **habillages générés** (jamais de faux scans), construits
  à partir de la vraie jaquette : couleurs, captures d'écran réelles, synopsis réel.
- Chaque image importée par l'utilisateur (avant, dos, tranche, scan complet, disque) remplace
  l'habillage correspondant.

## Correspondances

- **Identifiant interne** (GameTDB) : correspondance exacte, appliquée automatiquement.
- **Nom No-Intro / Redump identique** (libretro) : appliquée automatiquement.
- **Même titre, autre région** : la région préférée l'emporte, appliquée automatiquement.
- **Titre approchant** : proposé, jamais appliqué sans validation (« Jaquette à choisir »).
- **SteamGridDB** (recherche par nom) : toujours proposé au choix, sauf titre identique unique.

## Crédits affichés

- Jaquettes et captures : libretro-thumbnails — illustrations © leurs éditeurs respectifs.
- Boîtes (face, dos, tranche, galette) : LaunchBox Games Database (gamesdb.launchbox-app.com).
- Informations : GameTDB (gametdb.com) ; libretro-database (CC BY-SA 4.0).
- SteamGridDB : images de la communauté steamgriddb.com.

## Sources consultées

- https://docs.libretro.com/guides/roms-playlists-thumbnails/
- https://github.com/libretro-thumbnails/libretro-thumbnails
- https://github.com/libretro/libretro-database (licence CC-BY-SA-4.0 via l'API GitHub)
- https://docs.rs/crate/steamgriddb_api/0.3.1/source/src/client.rs (authentification Bearer)
- https://www.gametdb.com (en-tête des fichiers `wiitdb.xml`, `dstdb.xml`, `3dstdb.xml`)
- https://itch.io/devlog/1012998/nostlan-v31-new-image-databases (vérification humaine GameTDB)
