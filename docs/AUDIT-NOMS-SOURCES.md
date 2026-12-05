# Audit des noms de sources dans l'interface (1.0.60)

Demande : les noms des bases et services de données (iiDB/iiSU, SteamGridDB, ScreenScraper, GIPHY,
LaunchBox, GameTDB, libretro-thumbnails/-database, Internet Archive, Riot Data Dragon) ne restent
visibles que là où l'on configure une source et dans les crédits, mentions légales et licences.
Ailleurs, le texte est reformulé sans le nom, en gardant le sens.

Règle appliquée :

- **Garder** : Paramètres › Vous › Services connectés (`ServicesPage`, partie « compte » d'`IidbPanel`),
  Paramètres › Jeux › Jaquettes et informations : panneau des sources (`MetadataPanel`, cases à
  cocher, état et progression de la mise à jour des bases), Paramètres › Manuels (`ManualSettings`),
  assistant de premier démarrage : cartes des clés API (`SetupWizard`), erreurs de clé
  (`BadKey`/`MissingKey` du natif : elles disent quelle clé corriger dans Services connectés),
  crédits et licences (`legal.ts`, ligne de crédit CC BY-SA d'iiDB, « Powered by GIPHY » exigé par
  les conditions de GIPHY), rapport de diagnostic (texte technique copié pour le support).
- **Garder aussi** (ce ne sont pas des sources de données) : boutiques et lanceurs PC (Steam, Epic,
  Riot Games, Lutris…), cœurs libretro des émulateurs (`emulatorTexts.ts`), « Pokémon HOME » (nom
  d'un jeu, style de rendu), mots-clés de recherche des Paramètres (jamais affichés).
- **Garder** : notes de version déjà publiées (`changelog.ts`) : historique, on ne réécrit pas ce qui
  a été annoncé.
- **Retirer** : tout le reste (fiches de jeu, éditeur d'images, Réglages d'affichage, son, profil,
  accueil, notifications, messages d'erreur hors clé).

Les clés de traduction des textes retirés sont remplacées par les nouvelles dans `en.ts`, `ja.ts` et
`pt-BR.ts` ; les anciennes clés qui ne servent plus nulle part sont supprimées.

## Interface (TypeScript)

| Fichier:ligne | Texte actuel | Décision | Nouveau texte |
|---|---|---|---|
| src/screens/settings/DisplayPage.tsx:100 | Cadre iiDB de la console autour des jaquettes | retirer | Cadre de la console autour des jaquettes |
| src/screens/settings/DisplayPage.tsx:518 | Galerie iiDB ou image de votre appareil / PC… | retirer | Galerie en ligne ou image de votre appareil / PC… |
| src/screens/settings/HomePage.tsx:17 | Les stickers animés demandent une clé GIPHY : Vous › Services connectés. | retirer | Les stickers animés demandent une clé gratuite : Vous › Services connectés. |
| src/screens/settings/ProfilePage.tsx:41 | Icônes Riot Data Dragon proposées parmi les photos, chargées à la demande, sans clé | retirer | Icônes officielles du jeu proposées parmi les photos, chargées à la demande, sans clé |
| src/screens/settings/SoundPage.tsx:81 | {0} jingle(s) ajouté(s), {1} jeu(x) sans son dans iiDB. | retirer | … sans son disponible. |
| src/screens/settings/SoundPage.tsx:84 | Une petite musique… (sons iiDB, téléchargés sur cet appareil / ce PC) | retirer | (sons téléchargés sur cet appareil / ce PC) |
| src/screens/settings/LibraryPage.tsx:345 | Illustrations iiDB (titre de groupe) | retirer | Illustrations des consoles |
| src/screens/settings/categories.ts:53 | Vos comptes et clés : RetroAchievements, Steam, iiDB… | garder | entrée de Services connectés (configuration) |
| src/screens/settings/categories.ts:53,67 | mots-clés de recherche | garder | jamais affichés |
| src/screens/GameScreen.tsx:234 | Pas de jaquette : ajoutez votre clé SteamGridDB gratuite pour la récupérer. | retirer | Pas de jaquette : ajoutez la clé gratuite de la galerie en ligne pour la récupérer. |
| src/components/assets/IidbPanel.tsx:71,92-93,143-148 | Connecté à iiDB…, iiDB (projet iiSU) fournit…, Clé API iiDB, Connecter iiDB | garder | partie « compte », dans Services connectés |
| src/components/assets/IidbPanel.tsx:82 | iiDB est disponible dans l'application Windows. | garder (compte) / retirer (consoles) | Les illustrations des consoles sont disponibles dans l'application Windows. |
| src/components/assets/IidbPanel.tsx:130 | Reliez iiDB pour recevoir les illustrations des consoles. | retirer | Ajoutez la clé des illustrations dans Services connectés pour recevoir celles des consoles. |
| src/components/assets/IidbPanel.tsx:206 | crédit iiDB + licence CC BY-SA 4.0 | garder | crédit et licence |
| src/components/assets/IidbPanel.tsx:223 | Introuvable dans iiDB | retirer | Introuvable dans le catalogue |
| src/components/assets/IidbPanel.tsx:291 | Plateforme iiDB correspondante | retirer | Plateforme correspondante du catalogue |
| src/components/assets/IidbPanel.tsx:317 | Lancez une recherche pour voir les plateformes iiDB. | retirer | Lancez une recherche pour voir les plateformes du catalogue. |
| src/components/assets/GamesArtPanel.tsx:46 | {0} image(s) iiDB | retirer | {0} image(s) téléchargée(s) |
| src/components/assets/GamesArtPanel.tsx:51-53 | Complète ce qui manque… avec les images iiDB… où iiDB apparaît désormais. | retirer | … avec les images de la galerie en ligne… où elles apparaissent aussi. |
| src/components/assets/GamesArtPanel.tsx:143 | Associer des jeux à iiDB | retirer | Associer des jeux au catalogue |
| src/components/library/MediaModal.tsx:89 | vraies boîtes LaunchBox et GameTDB, ou une jaquette SteamGridDB pour habiller le dos en attendant | retirer | vraies boîtes scannées, ou une jaquette de la galerie en ligne pour habiller le dos en attendant |
| src/components/library/MediaModal.tsx:91 | vraies galettes LaunchBox et GameTDB | retirer | vraies galettes scannées |
| src/components/library/MediaModal.tsx:397 | Autre nom, ou lien d'une page SteamGridDB | retirer | Autre nom, ou lien d'une page de la galerie en ligne |
| src/components/library/MediaModal.tsx:409 | iBox télécharge la base des vraies boîtes (LaunchBox, une fois par mois)… | retirer | … (une fois par mois)… |
| src/components/library/MediaModal.tsx:463 | … collez le lien de la page du jeu sur SteamGridDB (par ex. steamgriddb.com/game/…). | retirer | … dans la galerie en ligne (par ex. steamgriddb.com/game/…). L'adresse d'exemple reste : c'est elle qui dit quoi coller. |
| src/components/library/MetadataPanel.tsx (tout) | noms des sources, index libretro | garder | réglage des sources de jaquettes |
| src/components/home/HomeBackgroundPicker.tsx:272-273 | Des milliers d'illustrations de jeux, issues de la communauté SteamGridDB… | retirer | Des milliers d'illustrations de jeux, partagées par une communauté de fans… |
| src/components/home/HomeBackgroundPicker.tsx:285 | Ajoutez votre clé SteamGridDB (gratuite) dans Paramètres › Vous › Services connectés pour utiliser la galerie en ligne. | retirer | Ajoutez la clé gratuite de la galerie en ligne dans Paramètres › Vous › Services connectés pour l'utiliser. |
| src/components/home/CollectionBackgroundPicker.tsx:186 | En ligne · SteamGridDB | retirer | En ligne |
| src/components/home/CollectionBackgroundPicker.tsx:188 | même message de clé que ci-dessus | retirer | idem |
| src/components/extras/CollectionsRow.tsx:1306 | Powered by GIPHY | garder | attribution exigée par GIPHY |
| src/components/start/SetupWizard.tsx:409-448 | cartes Clé API iiDB, Clé SteamGridDB, Clé API GIPHY | garder | configuration des clés |
| src/components/start/SetupWizard.tsx:356 | … Riot et itch.io … | garder | boutiques PC |
| src/components/manual/ManualSettings.tsx (tout) | ScreenScraper, Internet Archive… | garder | réglage des sources de manuels |
| src/screens/settings/ServicesPage.tsx (tout) | iiDB, SteamGridDB, GIPHY, ScreenScraper… | garder | Services connectés |
| src/content/legal.ts (tout) | toutes les sources | garder | mentions légales et crédits |
| src/content/changelog.ts | notes des versions publiées | garder | historique |
| src/content/decorations.ts:54-55 | Rendu Pokémon HOME | garder | nom de jeu |
| src/domain/emulatorTexts.ts:36-42 | Cœur libretro… | garder | émulation, pas une source de données |
| src/services/platformArt.ts:167 | notification « {0} image(s) iiDB » | retirer | {0} image(s) téléchargée(s) |
| src/services/platformArt.ts:283 | notification « Images des jeux (iiDB) » | retirer | Images des jeux |
| src/services/platformArt.ts:293 | IIDB_CREDIT | garder | crédit |
| src/services/jingles.ts:125 | notification « {0} jeu(x) sans son dans iiDB. » | retirer | {0} jeu(x) sans son disponible. |
| src/services/avatarProviders.ts:15 | Catalogue Riot invalide. | retirer | Catalogue des portraits invalide. |
| src/services/avatarProviders.ts:19 | Le catalogue Riot ne contient aucune icône lisible. | retirer | Le catalogue des portraits ne contient aucune icône lisible. |
| src/services/avatarProviders.ts:33 | Data Dragon · HTTP {0} | retirer | Portraits · HTTP {0} |
| src/services/avatarProviders.ts:39 | Aucune version Data Dragon disponible. | retirer | Aucune version des portraits disponible. |
| src/services/diagnostic.ts:41 | Clé SteamGridDB enregistrée : … | garder | rapport technique |

## Natif (Rust)

| Fichier:ligne | Texte actuel | Décision | Nouveau texte |
|---|---|---|---|
| src-tauri/src/assets/iidb.rs:37 | Clé iiDB invalide : vérifiez-la dans votre profil iiSU. | garder | erreur de clé, dit où la corriger |
| src-tauri/src/assets/iidb.rs:38 | iiDB refuse cette opération pour ce compte. | retirer | Le catalogue d'illustrations refuse cette opération pour ce compte. |
| src-tauri/src/assets/iidb.rs:39 | Limite de requêtes iiDB atteinte : réessayez dans {s} s. | retirer | Limite de requêtes du catalogue d'illustrations atteinte : réessayez dans {s} s. |
| src-tauri/src/assets/iidb.rs:40 | Service iiDB indisponible pour le moment. | retirer | Catalogue d'illustrations indisponible pour le moment. |
| src-tauri/src/assets/iidb.rs:41 | Requête iiDB refusée : {m} | retirer | Requête refusée par le catalogue d'illustrations : {m} |
| src-tauri/src/assets/iidb.rs:42 | iiDB ne répond pas : vérifiez la connexion Internet. | retirer | Le catalogue d'illustrations ne répond pas : vérifiez la connexion Internet. |
| src-tauri/src/assets/iidb.rs:43 | Réponse iiDB inattendue. | retirer | Réponse inattendue du catalogue d'illustrations. |
| src-tauri/src/assets/mod.rs:396 | Connectez d'abord iiDB (Paramètres › Sources graphiques). | retirer | Ajoutez d'abord la clé des illustrations (Paramètres › Vous › Services connectés). |
| src-tauri/src/assets/mod.rs:509 | Cette console n'est pas encore associée à iiDB. | retirer | Cette console n'est pas encore associée au catalogue. |
| src-tauri/src/assets/mod.rs:687 | le catalogue iiDB (libellé d'erreur réseau) | retirer | le catalogue d'illustrations |
| src-tauri/src/assets/mod.rs:689-690 | Catalogue iiDB illisible. | retirer | Catalogue d'illustrations illisible. |
| src-tauri/src/assets/games.rs:615 | iiDB {slot} (nom d'une proposition sans titre) | retirer | Galerie · {slot} |
| src-tauri/src/metadata/commands.rs:203 | note « iiDB : {e} » (éditeur d'images, « Sans réponse : ») | retirer | Galerie des illustrations : {e} |
| src-tauri/src/metadata/commands.rs:216 | LaunchBox : base des vraies boîtes indisponible pour l'instant | retirer | Base des vraies boîtes indisponible pour l'instant |
| src-tauri/src/metadata/commands.rs:274 | note « libretro : {e} » | retirer | Jaquettes scannées : {e} |
| src-tauri/src/metadata/commands.rs:304,317 | GameTDB · {région} (· retouchée / · HD) | retirer | Scan · {région}… |
| src-tauri/src/metadata/commands.rs:354 | note « SteamGridDB : {e} » | retirer | Galerie en ligne : {e} |
| src-tauri/src/metadata/commands.rs:526-527 | noms des clés vérifiées | garder | configuration des clés |
| src-tauri/src/metadata/commands.rs:616 | Adresse SteamGridDB invalide. | retirer | Adresse d'image invalide. |
| src-tauri/src/metadata/steamgriddb.rs:38 | libellé réseau « SteamGridDB » | retirer | la galerie en ligne |
| src-tauri/src/metadata/steamgriddb.rs:34,41 | MissingKey / BadKey « SteamGridDB » | garder | erreur de clé |
| src-tauri/src/metadata/steamgriddb.rs:40 | réponse SteamGridDB inattendue | retirer | réponse inattendue de la galerie en ligne |
| src-tauri/src/metadata/giphy.rs:66 | libellé réseau « GIPHY » | retirer | les stickers animés |
| src-tauri/src/metadata/giphy.rs:68,92 | BadKey / MissingKey « GIPHY » | garder | erreur de clé |
| src-tauri/src/metadata/job.rs:95-116, gametdb.rs, launchbox.rs, libretro_*.rs | libellés de la mise à jour des bases et ses erreurs | garder | affichés dans le panneau des sources (configuration) |
| src-tauri/src/manuals/commands.rs:183 | préfixe d'erreur « ScreenScraper : » (fiche, recherche de manuel) | retirer | Scans de manuels : |
| src-tauri/src/manuals/commands.rs:189 | préfixe d'erreur « Internet Archive : » | retirer | Archives de manuels : |
| src-tauri/src/manuals/commands.rs:177 | préfixe « Steam : » | garder | boutique du joueur |
| src-tauri/src/manuals/archive.rs:202,240 | l'Internet Archive (libellé réseau) | retirer | les archives de manuels |
| src-tauri/src/manuals/screenscraper.rs:104 | ScreenScraper est fermé pour maintenance, réessayez plus tard | retirer | Les scans de manuels sont en maintenance, réessayez plus tard |
| src-tauri/src/manuals/screenscraper.rs:105 | ScreenScraper refuse cette version d'iBox | retirer | Le service des scans de manuels refuse cette version d'iBox |
| src-tauri/src/manuals/screenscraper.rs:107 | ScreenScraper est saturé ou votre quota du jour est atteint… | retirer | Le service des scans de manuels est saturé ou votre quota du jour est atteint… |
| src-tauri/src/manuals/screenscraper.rs:167,179,207 | libellé réseau « ScreenScraper » (recherche) | retirer | les scans de manuels |
| src-tauri/src/manuals/screenscraper.rs:58,103,133 | MissingKey / BadKey « ScreenScraper » | garder | erreur de compte |
| src-tauri/src/manuals/screenscraper.rs:130 | le compte ScreenScraper | garder | vérification du compte (Paramètres › Manuels) |
| src-tauri/src/pc/shortcuts.rs:187 | Le manifeste Riot est illisible. | garder | lanceur Riot Games (boutique PC) |

## Restes connus

- Les clés anglaises, japonaises et brésiliennes des textes retirés qui ne servent plus sont supprimées ;
  les clés déjà mortes avant ce chantier (anciens écrans) sont laissées telles quelles.
- L'exemple d'adresse `steamgriddb.com/game/…` reste dans l'éditeur d'images : c'est un mode d'emploi.
