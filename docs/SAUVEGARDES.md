# Sauvegardes de jeu

Cadrage du gestionnaire de sauvegardes (lot 0), plan du lot 1 (sauvegardes sur le PC) et
cadrage du lot 2 (synchronisation par un dossier). Rédigé le 04/12/2026 sur la base
`claude/maj-1059`, validé le jour même ; lot 1 fait (voir §7 pour ce qui a changé en le codant).

Principe : une sauvegarde ne passe d'un appareil à l'autre que si les deux utilisent le même
émulateur (ou un format compatible). iBox ne convertit rien et n'envoie rien vers une vraie
console.

## 1. Point de départ dans le code

- `src-tauri/src/library/extras.rs` (« Sauvegardes de jeu ») : `find_saves` trouve déjà, en
  lecture seule, les sauvegardes à côté du jeu (`.sav .srm .dsv .sa1 .mcr .eep`), RetroArch
  (`<exe>\saves\<nom>.srm`), melonDS, Dolphin (Wii par dossier, GameCube par fichiers `.gci`),
  PPSSPP (`SAVEDATA`), KytyPS5, XSEmu, VIctory et DuckStation (cartes `<SERIAL>_1.mcd` et `_2`).
  `saves_backup` copie le tout dans `AppData\save-backups\<id jeu>\<horodatage>` (5 gardées),
  `saves_reveal` ouvre l'Explorateur. Interface : `components/extras/SavesModal.tsx`, bouton
  « Sauvegardes » de `screens/GameScreen.tsx` (pas sur la fiche PC).
- `src-tauri/src/smartconfig/adapters/*` : `Adapter::locate` trouve déjà le **dossier de
  données** réel de Dolphin, PCSX2, DuckStation, PPSSPP, RPCS3, Azahar, Eden et RetroArch
  (portable ou non, Windows et Linux). Les règles de sauvegarde partent de ce dossier au lieu de
  deviner `Documents\…` une seconde fois.
- Fins de partie connues du natif (`launcher/commands.rs`) : fil de `game_launch` après
  `launch::watch` (et après `follow_store_game` pour un jeu de boutique), `follow_external`
  (jeu ouvert hors d'iBox, trouvé par `game_watch.rs`) et `game_adopt_running`. Un seul appel
  `saves::after_game(&app, game_id)` à ces trois endroits suffit.

## 2. Où chaque émulateur range ses sauvegardes

`<données>` = dossier rendu par `locate` (ou dossier du programme en mode portable).
Forme : **jeu** = un fichier ou dossier propre au jeu ; **carte** = un fichier partagé par
plusieurs jeux (restaurer remet aussi les autres jeux de cette carte) ; **disque** = image
qui contient toutes les sauvegardes de la console.

| Émulateur (consoles) | Emplacement | Forme | Repère du jeu | Lot 1 |
|---|---|---|---|---|
| RetroArch (multi) | `savefile_directory` de `retroarch.cfg`, sinon `<données>\saves` ; sous-dossier `<cœur>` si `sort_savefiles_enable`, `<dossier du jeu>` si `sort_savefiles_by_content_enable`. Linux : `~/.config/retroarch/saves` | jeu (`<nom du fichier>.srm`, PS1 `.srm` ou `.mcd` selon le cœur) | nom du fichier du jeu | oui |
| mGBA (GB, GBC, GBA) | à côté du jeu par défaut (`savegamePath` sinon) | jeu (`.sav`) | nom du fichier | oui (déjà) |
| SameBoy (GB, GBC) | à côté du jeu | jeu (`.sav`) | nom du fichier | oui (déjà) |
| melonDS (DS) | à côté du jeu par défaut (`SaveFilePath` de `melonDS.toml` sinon) | jeu (`.sav`) | nom du fichier | oui (déjà) |
| Mesen (NES, SNES) | `<données>\Saves` (portable) ou `Documents\Mesen2\Saves` | jeu (`<nom>.sav`) | nom du fichier | oui |
| Rosalie's Mupen GUI (N64) | `Save\Game` à côté du programme (portable), `%APPDATA%\RMG\Save\Game`, `$XDG_DATA_HOME/RMG/Save/Game` (vérifié : RMG-Core/Directories.cpp) | jeu (`.eep .sra .fla .mpk`, nom interne + empreinte) | emplacement connu, après la première partie | oui (lot 4) |
| DuckStation (PS1) | `<données>\memcards` ; type lu dans `settings.ini` `[MemoryCards] Card1Type` | `PerGameTitle` : jeu `<titre>_1.mcd` · `PerGame` : jeu `<SERIAL>_1.mcd` · `Shared` : **carte** `shared_card_1.mcd` (`Card1Path`) | série ou titre DuckStation | oui |
| PCSX2 (PS2) | `<données>\memcards` ; carte choisie dans `inis\PCSX2.ini` `[MemoryCards] Slot1_Filename` | **carte** `Mcd001.ps2` (8 Mo) par défaut ; carte « dossier » : un sous-dossier par jeu | série (`BASLUS-xxxxx` dans une carte dossier) | oui (carte) |
| Dolphin (GameCube) | `<données>\GC\<USA/EUR/JAP>\Card A\*.gci` (carte dossier) ou `<données>\GC\MemoryCardA.<rég>.raw` | dossier GCI : jeu ; fichier `.raw` : **carte** | 4 premiers caractères de l'ID | oui |
| Dolphin (Wii) | `<données>\Wii\title\00010000\<ID en hex>` | jeu (dossier) | ID du disque | oui (déjà) |
| PPSSPP (PSP) | `<carte>\PSP\SAVEDATA\<DISC_ID>*` (carte : `installed.txt` ou `memstick`) | jeu (dossiers) | `DISC_ID` | oui (déjà, à passer par `locate`) |
| Azahar (3DS) | `<données>\sdmc\Nintendo 3DS\<32×0>\<32×0>\title\00040000\<ID bas>\data` | jeu (dossier) | ID de titre (série, sinon en-tête .3ds/.cci/.cxi) ; Linux `$XDG_DATA_HOME/azahar-emu` | oui (lot 2 bis) |
| Eden et variantes (yuzu, suyu, sudachi, citron, torzu) (Switch) | `<données>\nand\user\save\0000000000000000\<utilisateur>\<ID de titre>` ; `%APPDATA%\<variante>`, `$XDG_DATA_HOME/<variante>` | jeu (dossier, un par utilisateur) | ID de titre (16 hex, lu dans les NSP/NSZ) ; XCI : emplacement connu (§11) | oui (lots 2 bis et 4) |
| Ryujinx, Ryubing (Switch) | `<données>\bis\user\save` (`%APPDATA%\Ryujinx`, `portable\` à côté du programme, `$XDG_CONFIG_HOME/Ryujinx`) | **disque** : dossiers numérotés sans identifiant de jeu, gardés ensemble | emplacement connu, après la première partie | oui (lot 4) |
| Lichii (Switch 2, Switch) | variante d'Eden (vérifié dans son code : `fs_paths.h`, dossier `lichii`) : `<données>\nand\user\save\0000000000000000\<utilisateur>\<ID de titre>` ; `%APPDATA%\lichii`, `$XDG_DATA_HOME/lichii`, `user\` à côté du programme | jeu (dossier) | ID de titre, sinon emplacement connu | oui (lot 4) |
| Cemu (Wii U) | `mlc_path` de `settings.xml`, sinon `mlc01` de `portable\`, du dossier du programme (1.x), `%APPDATA%\Cemu` ou `$XDG_DATA_HOME/Cemu` ; puis `usr\save\00050000\<ID bas>\user` | jeu (dossier) | ID de titre (série, sinon `meta\meta.xml` d'un jeu en dossier ; .wua/.wud non lus) | oui (lot 2 bis) |
| RPCS3 (PS3) | `<données>\dev_hdd0\home\<utilisateur>\savedata\<SERIAL>*` | jeu (dossiers qui commencent par la série) | série `BLUS…` | oui (tous les utilisateurs depuis le lot 4) |
| Vita3K (Vita) | `<données>\ux0\user\<n>\savedata\<TITLEID>` ; `%APPDATA%\Vita3K\Vita3K`, `$XDG_DATA_HOME/Vita3K/Vita3K` | jeu (dossier) | emplacement connu, après la première partie | oui (lot 4) |
| shadPS4 (PS4) | `<données>\user\home\<utilisateur>\savedata\<CUSA…>` (0.16 et après), avant `user\savedata\<utilisateur>\<CUSA…>` | jeu (dossier) | `CUSA…` | oui |
| KytyPS5, SharpEmu (PS5, PS4) | KytyPS5 : `<programme>\_SaveData\<titre>` ; SharpEmu : `<données>\user\savedata\<titleId>`, données = dossier du programme, sinon `%APPDATA%\SharpEmu`, `$XDG_DATA_HOME/SharpEmu` (vérifié : SaveDataStorage.cs, SharpEmuPaths.cs) | jeu | ID de titre | oui |
| XSEmu, VIctory, Foxhound (Series) | `%LOCALAPPDATA%\XCL\<titre>\saves` ; `%LOCALAPPDATA%\victory\data\<TitleId>` et `data-profile2` à `4` (vérifié : docs/saves.md de Foxhound) | jeu | ID de titre, sinon emplacement connu | oui |
| Xenia, Xenia Canary (360) | `content\<TitleID>\00000001` (master) ou `content\<profil>\<TitleID>\00000001` (Canary) ; `content` à côté du programme, `Documents\Xenia\content`, `$XDG_DATA_HOME/Xenia/content` | jeu (dossier) | emplacement connu, après la première partie (profils écartés) | oui (lot 4) |
| xemu (Xbox) | `xbox_hdd.qcow2` (chemin dans `xemu.toml`) | **disque** : toutes les sauvegardes de la console | — | copie seulement, jamais de restauration partielle |
| Flycast (Dreamcast) | `<données>\data\vmu_save_A1.bin` ; un VMU par jeu si `Dreamcast.PerGameVmu` | **carte** par défaut, jeu sinon | nom du jeu | oui |
| Stella (2600) | aucune sauvegarde de cartouche | — | — | — |
| BigPEmu (Jaguar) | `UserData` à côté du programme (`-localdata`), sinon `%APPDATA%\BigPEmu` (code fermé ; relevé par EmuDeck) | jeu (fichier, réglages et images écartés) | emplacement connu, après la première partie | oui (lot 4) |
| MAME | `nvram\<set>` à côté du programme, `nvram_directory` de `mame.ini`, `~/.mame/nvram` | jeu (dossier) | nom du set (fichier du jeu) | oui (lot 4) |
| chiaki-ng, Greenlight | jeu sur une autre machine | — | — | — |
| Personnalisé, ou émulateur sans règle | recherche et détection apprise (§2 bis) | ? | nom du fichier, série, ID de titre | oui |

Règle d'or : les chemins « à vérifier » ou « plus tard » ne sont jamais devinés en silence ;
tant qu'une règle n'est pas vérifiée dans le code source de l'émulateur (comme pour
SmartConfig), iBox passe par la recherche du §2 bis, qui demande toujours au joueur de
confirmer.

## 2 bis. Émulateurs ajoutés à la main ou sans règle

Pour un émulateur qu'iBox ne connaît pas (profil « Personnalisé ») ou dont la règle n'est pas
encore vérifiée (Lichii, BigPEmu, SharpEmu…), deux moyens, du plus sûr au plus large :

1. **Ce qui a changé pendant la partie** (le plus fiable). Au lancement, iBox note la date de
   modification des fichiers de quelques racines : dossier du jeu, dossier du programme,
   `%APPDATA%\<nom>`, `%LOCALAPPDATA%\<nom>`, `Documents\<nom>`, `Saved Games`, et sous Linux
   `~/.local/share/<nom>` et `~/.config/<nom>` (`<nom>` : nom de l'exécutable et nom donné à
   l'émulateur). À la fin de la partie, les fichiers créés ou modifiés pendant la partie sont
   des candidats. Écartés : journaux, réglages et caches (`.log .ini .cfg .toml .json .xml`,
   dossiers `shader*`, `cache`, `logs`, `screenshots`, `states`), fichiers de plus de 64 Mo.
   Coût : un parcours limité (profondeur 6, 20 000 fichiers au plus) au lancement et à la fin,
   dans un fil, jamais pendant la partie.
2. **Recherche par nom** : dans les mêmes racines, fichiers ou dossiers dont le nom contient
   le nom du fichier du jeu, sa série ou son ID de titre, de préférence sous un dossier
   `save`, `saves`, `savedata`, `memcards`, `nand`, `user`.

Les candidats ne sont **jamais** copiés ni restaurés sans accord : la fiche montre « iBox a vu
ces fichiers changer pendant votre partie : est-ce la sauvegarde ? ». Une fois confirmé, le
chemin est retenu pour ce jeu (table `save_rules`, chemin relatif à sa racine) ; si l'émulateur
range ses jeux de façon régulière (un dossier par ID de titre, un fichier par nom de jeu), la
règle est proposée pour tous les jeux de cet émulateur. Le joueur peut toujours indiquer
lui-même le fichier ou le dossier (« Ajouter un fichier »). Un fichier qui change pour tous les
jeux de l'émulateur est signalé comme **carte partagée** possible.

## 3. Jeux PC : manifeste de Ludusavi

Écrire des règles à la main pour des milliers de jeux PC est hors de portée. Le projet
[Ludusavi](https://github.com/mtkennerly/ludusavi-manifest) publie un manifeste ouvert (MIT)
tiré de PCGamingWiki : `data/manifest.yaml`, ~17,8 Mo (vérifié le 04/12/2026, moins de 3 Mo
compressé à l'envoi), une entrée par jeu :

```yaml
Hollow Knight:
  files:
    <winAppDataLocalLow>/Team Cherry/Hollow Knight:
      when: [{ os: windows }]
      tags: [save]
  steam: { id: 367520 }
```

- Récupération : téléchargé à la première demande (fiche d'un jeu PC, ou première copie
  automatique d'un jeu PC), rangé dans `AppData\saves\ludusavi\manifest.yaml`, revérifié au
  plus une fois par semaine (`ETag`). Hors ligne : la dernière copie sert. Rien n'est envoyé sur
  le jeu du joueur (simple GET du fichier public).
- Lecture : ligne à ligne (le fichier, écrit par `serde_yaml`, est régulier), sans le charger en
  mémoire ; seule l'entrée du jeu demandé est gardée, en mémoire, jusqu'au prochain
  téléchargement (~0,1 s par jeu). Correspondance : identifiant Steam
  (`pc_installs.source = 'steam'`, `external_id`) d'abord, puis titre réduit à ses lettres et
  chiffres ; un `alias` renvoie à l'entrée principale.
- Chemins : seuls les fichiers marqués `save` sont pris ; balises remplacées : `<base>` et
  `<root>` = `install_dir`, `<game>` = nom du dossier d'installation, `<home>`, `<winAppData>`,
  `<winLocalAppData>`, `<winAppDataLocalLow>`, `<winDocuments>`, `<winPublic>`,
  `<winProgramData>`, `<xdgData>`, `<xdgConfig>`, `<storeUserId>` (Steam : `*`), `<osUserName>`.
  Globs `*` et `**` résolus par `walkdir` dans une racine connue. Clés de registre
  (`registry:`) ignorées au lot 1. Linux/Steam Deck (Proton) : préfixe
  `steamapps/compatdata/<id>/pfx/drive_c/users/steamuser/…` pour les chemins Windows.
- Aucune dépendance nouvelle (pas de lecteur YAML complet).
- Jeux PC sans entrée : « Ajouter un fichier » (le joueur montre le dossier de sauvegarde ;
  la règle est gardée pour ce jeu).

## 4. Lot 1 : sauvegardes sur le PC

### Natif

Nouveau module `src-tauri/src/saves/` (sort les sauvegardes de `library/extras.rs`) :

- `rules.rs` : `find_saves` actuel + règles du §2 (par `locate`) ; chaque élément trouvé dit
  sa **forme** (`game`, `card`, `disk`) et, pour une carte, son nom.
- `ludusavi.rs` : manifeste, index, chemins du §3.
- `store.rs` : copies dans `AppData\saves\<id jeu>\<horodatage>-<n>\` avec `copie.json` :
  date, appareil (nom de l'ordinateur), taille, raison (`auto`, `manuelle`,
  `avant-restauration`, `ajout`), et pour chaque élément son chemin d'origine et sa forme.
  On garde les **N plus récentes** copies automatiques et manuelles (N = 3 par défaut, réglage
  1 à 5) ; les copies « avant restauration » ont leur propre limite (3) pour ne jamais
  chasser les autres. Les anciennes copies `save-backups` restent visibles (sans chemin
  d'origine : « Afficher » et « Supprimer » seulement).
- Copie automatique : `saves::after_game` dans un fil, 3 s après la fin du jeu (l'émulateur
  finit d'écrire), seulement si une sauvegarde a changé depuis la dernière copie (empreinte
  taille + date de modification) : une partie sans sauvegarde ne chasse pas une bonne copie.
- Commandes : `saves_list`, `saves_backup`, `saves_restore(copie)`, `saves_delete(copie)`,
  `saves_add(chemin)` (fichier ou dossier choisi), `saves_reveal`, `saves_settings`.

### Règles de sûreté

- **Rien n'est remplacé pendant que le jeu tourne** : `saves_restore` refuse si
  `LauncherState` suit une partie (iBox, boutique ou jeu ouvert hors d'iBox) ou si
  l'émulateur du jeu a un processus ouvert.
- **Avant chaque restauration**, copie de la sauvegarde actuelle (raison
  `avant-restauration`) ; si cette copie échoue, rien n'est restauré.
- Restauration atomique par élément : écrite à côté (`.ibox-tmp`), puis renommée ; un dossier
  est remplacé en entier (fichiers en trop retirés, l'ancien dossier part dans la copie de
  sûreté).
- Écriture seulement vers un chemin d'origine noté dans `copie.json` **et** encore produit
  par les règles du jeu (ou ajouté par le joueur pour ce jeu) : jamais de chemin arbitraire.
- **Carte partagée** et **disque** signalés : pastille « Carte partagée » et, à la
  restauration, confirmation « Remet aussi les sauvegardes des autres jeux de cette carte ».
  Une carte partagée n'est jamais copiée automatiquement plus d'une fois par partie de
  n'importe quel jeu qui l'utilise.

### Interface

Panneau « Sauvegardes » de la fiche (console et PC), en remplacement de `SavesModal` :

- en haut, les sauvegardes actuelles (source, taille, date, pastille de carte partagée,
  « Afficher ») ;
- puis les dernières copies (date relative, appareil, taille, raison) avec « Remettre » et
  « Supprimer » (confirmation) ;
- actions : « Faire une copie maintenant », « Ajouter un fichier », « Voir les copies » ;
  réglage « Copies gardées » (Paramètres › Bibliothèque, et rappel dans le panneau) et
  « Copie automatique à la fin d'une partie » (activée par défaut).
- Manette : liste en `data-nav-group`, chaque ligne focalisable, A = Remettre, X = Supprimer,
  Y = Copie maintenant (glyphes `PadGlyph`), confirmations dans une `Modal` navigable.
- Tous les textes en français dans le code, traduits dans `en.ts`, `ja.ts`, `pt-BR.ts`.

### Fini quand

Essayé sur RetroArch (fichier par jeu), une carte partagée (PCSX2 `Mcd001.ps2`) et un jeu PC
(manifeste Ludusavi) ; `npx tsc -b --noEmit`, `npm test`, `cargo test --lib` ; tests Rust :
règles par émulateur (dossiers temporaires), garde des N copies, refus pendant une partie,
copie avant restauration, carte signalée, chemins du manifeste.

## 5. Lot 2 (cadrage seulement) : synchroniser par un dossier

Gratuit pour le joueur, sans serveur iBox (pas de stockage sur iNetbox : le serveur Neon est
payant). Android mis de côté.

- **Dossier de synchronisation** choisi par le joueur (Paramètres › Bibliothèque ›
  Sauvegardes) : un dossier que son propre outil synchronise (Google Drive pour ordinateur,
  OneDrive, Dropbox, Syncthing). iBox y écrit `iBox Saves\<clé du jeu>\<copie>\` +
  `copie.json`, en plus de la copie locale.
- **Clé du jeu** commune aux appareils (l'identifiant SQLite diffère d'un appareil à
  l'autre) : console + série/ID de titre si connu, sinon empreinte du fichier du jeu
  (déjà calculée par le scan), sinon Steam ID, sinon titre normalisé. L'émulateur et sa forme
  sont notés : une copie d'un autre émulateur n'est **jamais** proposée.
- Écriture prudente : copie dans un dossier `.partial`, renommée à la fin ; jamais de
  verrou ni de base partagée (les outils de synchro gèrent mal SQLite) ; un fichier
  `appareils.json` par appareil (pas de fichier commun écrit par deux appareils).
- **Avant de lancer un jeu**, iBox compare la dernière copie du dossier à la sauvegarde locale
  (date de la copie, appareil, empreinte de contenu) :
  - copie distante plus récente et sauvegarde locale inchangée depuis la dernière copie
    connue → « Sauvegarde plus récente venue de Steam Deck (il y a 2 h) : la remettre ? »
    (Remettre / Jouer avec celle-ci) ;
  - les deux ont changé depuis le dernier point commun → **conflit** : les deux sont
    montrées (appareil, date, taille), le joueur choisit, l'autre reste en copie ;
  - identiques → rien.
  Les règles de sûreté du lot 1 s'appliquent (copie avant restauration, carte partagée).
- Fichiers « en conflit » créés par l'outil de synchro (`(1)`, `conflicted copy`) : ignorés et
  signalés.
- Ensuite seulement : envoi direct sur Google Drive, portée `drive.appdata` (dossier caché
  propre à l'application, rien d'autre de son Drive n'est visible), avec le même format de
  copie ; nécessite une identification OAuth et une vérification de l'application par Google.

## 6. Questions tranchées (04/12/2026)

Toutes acceptées telles quelles par le responsable du projet, détection apprise comprise.

1. N = 3 copies par jeu par défaut, plus 3 « avant restauration » séparées : d'accord ?
2. Copie automatique seulement si la sauvegarde a changé : d'accord ?
3. Manifeste Ludusavi téléchargé depuis GitHub à la première demande (≈ 3 Mo compressé),
   nouvelle dépendance YAML côté Rust : d'accord ?
4. Lot 1 limité aux règles marquées « oui » au §2 ; les « plus tard » demandent de lire l'ID de
   titre dans la ROM (Switch, 3DS, Wii U) et viendront ensuite.
5. Le panneau remplace la fenêtre `SavesModal` actuelle (même bouton « Sauvegardes ») et
   arrive aussi sur la fiche PC.
6. Détection apprise des émulateurs inconnus (§2 bis) dans le lot 1 : elle sert aussi de repli
   pour les règles « à vérifier » et « plus tard ».

## 7. Lot 1 tel que codé (04/12/2026)

- Natif : `src-tauri/src/saves/` (`rules.rs`, `ludusavi.rs`, `learn.rs`, `store.rs`,
  `commands.rs`) ; l'ancien code de `library/extras.rs` y a été déplacé. Commandes `saves_list`,
  `saves_backup`, `saves_restore`, `saves_delete`, `saves_add`, `saves_candidate`,
  `saves_forget`, `saves_reveal`, `saves_settings` (toutes `async`, travail dans
  `spawn_blocking`). Événement `saves://changed` (copie automatique faite, candidats trouvés).
- Fin de partie : `saves::commands::after_game` appelé dans `game_launch` (après le suivi d'un
  jeu de boutique), `follow_external` et `game_adopt_running`. Candidats = fichiers dont la date
  de modification est postérieure au début de la partie (pas d'instantané au lancement).
- Données : `AppData\saves\<id du jeu>\<horodatage>\` (`copie.json`, éléments dans `0/`, `1/`…),
  `saves\<id>
egles.json` (emplacements ajoutés, candidats, écartés : un fichier plutôt qu'une
  table SQLite), `saves\settings.json` (`keep`, `auto`). Anciennes copies `save-backups`
  listées (« Ancienne copie » : supprimer seulement).
- Restauration refusée si iBox lance ou suit une partie, si l'exécutable de l'émulateur tourne
  (`pc::running::exe_running`) ou si le jeu PC tourne.
- Interface : `components/extras/SavesPanel.tsx` (remplace `SavesModal`), bouton « Sauvegardes »
  des fiches console et PC. Réglages (copies gardées, copie automatique) dans le panneau et dans
  Paramètres › Bibliothèque › Sauvegardes de jeu (`SavesGroup` de `screens/settings/LibraryPage.tsx`). Manette : tout est en boutons (navigation spatiale,
  A), confirmations dans une fenêtre dont « Remettre » a le focus ; pas de raccourci X/Y
  (InputController n'a pas ces actions).
- Pas fait : règle d'un émulateur inconnu proposée pour tous ses jeux (§2 bis, seulement par
  jeu), clés de registre du manifeste, règles « plus tard ».
- Vérifié : tests Rust (`saves::`, dont le vrai manifeste avec `IBOX_LUDUSAVI=<fichier>`),
  `npx tsc -b --noEmit`, `npm test`, panneau vu dans l'aperçu web avec un faux natif. **Jamais
  essayé dans un vrai iBox** (copie de fin de partie, restauration, téléchargement du manifeste).

## 8. Lot 2 tel que codé (04/12/2026) : synchronisation par un dossier

- Réglage : Paramètres › Bibliothèque › Sauvegardes de jeu › « Dossier de synchronisation »
  (`Settings.sync_dir` dans `saves/settings.json`), avec la liste des autres appareils vus et un
  avertissement si le dossier a disparu. Refusé : un dossier dans les données d'iBox.
- Natif : `src-tauri/src/saves/sync.rs`. Rangement `<dossier>/iBox Saves/<clé>/<horodatage>-<appareil>/`
  (`copie.json` = copie + `key`, `profile`, `title`) et `iBox Saves/appareils/<appareil>.json`.
  Clé : `<console>-<SÉRIE>`, sinon `<console>-crc-<crc32>` du fichier principal, sinon
  `<console>-<titre réduit>` ; PC : `pc-steam-<id>`, sinon `pc-<titre réduit>-<année>`
  (depuis la 1.0.60, §13), sinon `pc-<titre réduit>`.
- Envoi : après chaque copie locale (fin de partie, manuelle, ajout ; jamais « avant
  restauration »), sauf si son contenu est déjà le dernier point commun. Écrit dans un dossier
  `.partial` puis renommé. Chaque appareil ne garde (et ne supprime) que ses propres copies,
  N par jeu comme en local.
- Empreinte du contenu `store::content_hash` (SHA-256 des données, sans les noms ni les
  chemins) : la même sauvegarde a la même empreinte partout. Point commun par jeu dans
  `saves/<id>/synchro.json` (`base`, `baseDate`, `ignored`).
- Avant de jouer (`services/launcher.ts` `play`, après l'avertissement PS5/Series et la
  vérification du lancement ; lecture bornée à 6 s) : `saves_sync_check` → `sync::decide` sur
  la copie la plus récente d'un autre appareil **avec le même émulateur** :
  plus récente que le dernier point commun et sauvegarde d'ici inchangée (ou absente) →
  « Sauvegarde plus récente » (Remettre et jouer / Jouer avec celle d'ici) ; les deux ont
  changé → « Deux sauvegardes différentes » (Prendre l'autre et jouer / Garder celle d'ici).
  Garder = cette copie n'est plus proposée. Question : `components/extras/SaveSyncPrompt.tsx`
  (`SaveSyncHost` dans `App.tsx`).
- Remise (`saves_sync_apply`) : mêmes règles que la restauration (refus pendant une partie,
  copie d'ici d'abord). Place ici (`sync::targets`) : sauvegarde d'ici de même nom ; sinon,
  pour un fichier RetroArch ou « à côté du jeu », nom du fichier du jeu d'ici dans le dossier
  de sauvegarde de RetroArch ou du jeu. Sans place connue (carte DuckStation par titre jamais
  créée, jeu PC jamais lancé ici…) : « lancez le jeu une fois ici », la copie sera reproposée.
- Panneau de la fiche : section « Sur vos autres appareils » (Remettre), nombre de copies en
  conflit laissées par l'outil de synchronisation (`(1)`, `conflicted copy`, `Conflit`…), ignorées.
- Pas fait : envoi direct sur Google Drive (`drive.appdata`, OAuth et vérification de
  l'application par Google), question avant un jeu ouvert hors d'iBox, Android.
- Vérifié : tests Rust `saves::sync` (clé, décision plus récente / conflit / rien, envoi et
  garde par appareil, place sur un autre appareil quand le jeu s'appelle autrement, même
  empreinte des deux côtés), `npx tsc -b --noEmit`, `npm test`. **Jamais essayé entre deux
  vrais appareils** ni avec un vrai outil de synchronisation.

## 9. Lot 2 bis : Nintendo 3DS, Switch, Wii U

- `rules.rs` : Azahar (3DS), Eden (Switch, un dossier par utilisateur), Cemu (Wii U), portables
  ou non, Windows et Linux (Flatpak compris). Chemins d'après le code de Citra, yuzu et Cemu
  (dont ces émulateurs héritent) ; test `nintendo_3ds_switch_wiiu_portables`.
- Lichii (Switch 2) et Rosalie's Mupen GUI (N64) : toujours par la détection apprise (§2 bis).
- Jamais essayé avec un vrai Azahar, Eden ou Cemu.

## 10. Lot 3 : Google Drive en direct (codé le 04/12/2026)

- Réglage : Paramètres › Bibliothèque › Sauvegardes de jeu › Google Drive (Se connecter,
  Synchroniser, Déconnecter ; dernière synchronisation, autres appareils). Remplace le dossier
  de synchronisation : un seul moyen à la fois (`Settings.drive`).
- `saves/drive.rs` : OAuth 2.0 des applications installées (PKCE S256, retour sur
  `http://127.0.0.1:<port>`, 5 minutes au plus), portée `drive.appdata` seulement. Jeton
  d'actualisation dans le coffre (`metadata::keys`, fournisseur `google-drive`) ; jeton d'accès
  en mémoire. Déconnexion : accès retiré chez Google, jeton effacé.
- Même format que le lot 2, dans `saves/drive` (dossier de synchronisation interne). Sur le
  Drive : `<clé du jeu>/<copie>.zip` (propriétés `device`, `key`) et `appareils/<appareil>.json`.
- Miroir (`plan`, testé) : envoie les copies de cet appareil, garde sur le Drive ses `keep` plus
  récentes, télécharge celles des autres (`.partial` puis renommage, `copie.json` exigé), efface
  ici celles que leur appareil a retirées. Une seule synchronisation à la fois ; copie de plus
  de 1 Go non envoyée (disque xemu).
- Quand : après chaque copie (fil), avant de lancer un jeu (pour ce jeu ; la question attend
  toujours 6 s au plus), à l'ouverture des Sauvegardes d'une fiche (fil, une fois par 30 s,
  la fiche se recharge si quelque chose a changé ici), à la connexion et sur « Synchroniser ».
- Identifiant d'application : `IBOX_GOOGLE_CLIENT_ID` et `IBOX_GOOGLE_CLIENT_SECRET` à la
  construction (`release.ps1` les lit dans `google.txt` à côté de la clé de signature, Windows
  et Linux), ou dans l'environnement pour un essai. Sans eux : « Pas disponible dans cette
  version ». À créer par l'éditeur : projet Google Cloud, écran de consentement, client
  « Application de bureau », API Google Drive activée ; validation de Google avant d'ouvrir à
  tous (sinon 100 comptes de test).
- Pas fait : Android. Jamais essayé avec un vrai compte Google.

## 11. Lot 4 : tout reconnaître, sans rien demander (04/12/2026)

- Familles d'émulateurs (`rules::fam`) : profil iBox, sinon nom du programme ajouté à la main.
  Variantes rangées comme leur famille : yuzu, suyu, sudachi, citron, torzu comme Eden (dossier
  `%APPDATA%\<variante>`) ; Citra, Lime3DS, Mandarine comme Azahar ; Ryubing comme Ryujinx.
- Emplacements connus (`rules::patterns`) : où un émulateur range les sauvegardes de tous ses
  jeux et à quel niveau commence celle d'un jeu. Switch (yuzu et variantes), 3DS, Wii U (Cemu),
  Ryujinx (tout `bis/user/save`, forme disque : dossiers sans identifiant de jeu), Xbox 360
  (Xenia master et Canary, profils écartés), Vita (Vita3K), PS3 (tous les utilisateurs), PS4
  (shadPS4, ancienne et nouvelle disposition), Project64, DeSmuME, BizHawk, Snes9x. Chemins
  recoupés avec les manifestes d'émulateurs pour Ludusavi (sharkusmanch/ludusavi-emulator-manifests,
  sans licence : faits relevés, aucune donnée copiée).
- Fin de partie sans sauvegarde connue : un fichier changé pendant la partie sous un emplacement
  connu est adopté seul (3 sauvegardes au plus, sinon ambigu → candidats à confirmer comme avant).
  Couvre les Switch en XCI, Xbox 360, Vita, Ryujinx, Wii U en .wua et les émulateurs ajoutés à
  la main.
- « Copier toutes les sauvegardes » (Paramètres › Bibliothèque, `saves_backup_all`) ; lancé seul
  quand on choisit un dossier de synchronisation ou qu'on connecte Google Drive : les
  sauvegardes déjà là partent tout de suite vers les autres appareils.
- Aiguillage : conseil unique après la première copie sans synchronisation (notification vers
  Paramètres › Bibliothèque), texte de la fiche sans sauvegarde qui dit quoi faire.
- 3DS : tout le dossier du titre (plus seulement `data`).
- Connexion Google : bouton Annuler (`saves_drive_cancel`) ; première copie et synchronisation en arrière-plan, événement `saves://drive` à la fin.
- Lichii (variante d'Eden), RMG, MAME, SharpEmu, BigPEmu, Foxhound, VIctory, XSEmu : reconnus seuls (codes sources lus, sauf BigPEmu fermé). Toutes les consoles proposées par iBox qui ont des sauvegardes sont couvertes.
- Jamais essayé avec ces émulateurs en vrai.

## 12. Jeux Steam avec Steam Cloud (04/12/2026)

Un jeu Steam dont Steam laisse `remotecache.vdf` dans `userdata/<compte>/<appid>` (signe qu'il
utilise Steam Cloud) n'est pas synchronisé par iBox : les copies restent faites sur l'appareil,
mais rien n'est exporté vers la synchronisation, aucune reprise n'est proposée, et au prochain
passage Google Drive les copies de cet appareil quittent le Drive (`drive::plan`, paramètre
`apart` ; `sync::steam_cloud`). Steam Cloud le fait déjà, et sous Proton (Steam Deck) les
emplacements diffèrent. Les jeux Steam sans Steam Cloud et les jeux hors Steam ne changent pas.
Limite : un joueur qui a coupé Steam Cloud dans Steam garde le fichier ; le jeu est alors mis à
part quand même.

## 13. Écran de conflit et renforcements (1.0.60, rapport de bêta A3 et R1)

- **Écran** (`SaveSyncPrompt.tsx`, choix dans `domain/saveConflict.ts`) : deux colonnes, « Cet
  appareil » et « Autre appareil », avec l'image du jeu, le nom de l'appareil, la date et la
  taille ; « La plus récente » sur la colonne dont la date est la plus récente. En conflit, trois
  choix : **Garder celle-ci** (`saves_sync_keep` : l'autre copie n'est plus proposée), **Prendre
  l'autre** (`saves_sync_apply` : celle d'ici part d'abord dans les copies « Avant une
  restauration », comme avant), **Garder les deux** (`saves_sync_keep_both` : celle d'ici reste,
  l'autre est rangée dans l'historique du jeu, raison « Autre appareil », remise plus tard comme
  une autre copie, gardée à part des copies ordinaires : 3 au plus, `store::import_copy`). Rien
  n'est écrasé sans copie. À la manette, « Garder les deux » a le focus (il ne perd rien) ; les
  flèches passent d'un bouton à l'autre.
- **Image du jeu** : à l'envoi, `capture.jpg` (miniature JPEG de 256 Ko au plus) est jointe à la
  copie (`Meta.capture`) : dernière capture iBox de ce jeu (menu en jeu), sinon image laissée par
  l'émulateur à côté de la sauvegarde (`Jeu.state.png` de RetroArch, `PIC1.PNG`/`ICON0.PNG` des
  dossiers PSP ; jamais pour une carte mémoire partagée). Les copies sans image (iBox plus
  ancien, rien trouvé) montrent un cadre vide. Google Drive l'emporte dans l'archive de la copie.
- **Horloge** : une copie distante datée de plus de 10 minutes dans le futur (`sync::judge`)
  donne toujours le choix complet, même quand celle d'ici n'a pas changé, avec un avertissement
  (« l'horloge d'un des deux appareils est sans doute décalée ») et sa date complète ; aucune
  colonne n'est dite la plus récente. Limite : une horloge en **retard** sur l'autre appareil ne
  se voit pas (ses copies paraissent simplement plus anciennes).
- **Clé des jeux PC sans identifiant Steam** : `pc-<titre réduit>-<année>` quand l'année de
  sortie est connue (`games.year`), pour qu'un remake et l'original de même titre ne partagent
  plus leurs sauvegardes. L'ancienne clé `pc-<titre réduit>` est encore **lue** (jamais écrite) :
  ses copies restent proposées tant que leur appareil n'a rien envoyé sous la nouvelle
  (`sync::list_game`), Google Drive passe sur les deux clés. Les deux appareils doivent avoir
  l'année : sans métadonnées sur l'un, il garde l'ancienne clé et ne voit pas les copies de
  l'autre envoyées sous la nouvelle (mettre à jour les métadonnées des deux côtés).
- Vérifié : tests Rust `saves::sync` (clés, anciennes copies lues, horloge, image de
  l'émulateur, image jointe à l'envoi) et `saves::store` (copie d'un autre appareil gardée à
  part, puis remise) ; test Vitest `domain/saveConflict.test.ts` ; écran vu dans l'aperçu web
  avec des données factices (`__ibox.useLauncher.setState({ pendingSync })`, build de
  développement), à 1280 × 800 et en largeur de téléphone, flèches comprises. **Pas essayé entre
  deux vrais appareils.**

### Plan d'essai manuel : aller-retour PC › Steam Deck › PC (R1)

Préparer : iBox 1.0.60 sur le PC et sur le Steam Deck, même compte Google Drive connecté des deux
côtés (Paramètres › Bibliothèque › Sauvegardes de jeu), mêmes émulateurs choisis pour les jeux
essayés. Noter l'heure des deux appareils avant de commencer.

1. **Aller-retour simple**, pour Dolphin, PCSX2, RetroArch, puis un jeu PC sans Steam Cloud
   (GOG ou ajout manuel) :
   - PC : jouer, sauvegarder dans le jeu, quitter. Fiche › Sauvegardes : une copie « Fin de
     partie » ; « Synchroniser maintenant » dans les réglages.
   - Deck : lancer le même jeu. Attendu : « Sauvegarde plus récente » avec l'appareil du PC, sa
     date, sa taille (et son image si une capture a été prise depuis le menu en jeu). « Remettre et jouer » :
     la partie reprend où elle était sur le PC.
   - Deck : avancer, sauvegarder, quitter. PC : lancer. Attendu : la même question, dans
     l'autre sens ; la partie reprend où elle était sur le Deck.
   - Noter pour chaque émulateur : copie trouvée, image jointe ou non, reprise correcte.
2. **Conflit volontaire** : couper le réseau des deux appareils, jouer et sauvegarder sur les
   deux, puis rebrancher et synchroniser le PC puis le Deck. Lancer sur le Deck. Attendu :
   « Deux sauvegardes différentes », deux colonnes remplies, focus sur « Garder les deux ».
   - « Garder les deux » : la partie démarre avec celle du Deck ; Fiche › Sauvegardes montre une
     copie « Autre appareil » du PC, qui se remet. La question ne revient pas.
   - Refaire le conflit, puis « Prendre l'autre » : une copie « Avant une restauration » de
     celle du Deck existe avant la remise ; la remettre rend la partie du Deck.
   - Refaire le conflit, puis « Garder celle-ci » : rien ne change, la question ne revient pas.
   - Tout faire à la manette (flèches, A, B pour annuler).
3. **Horloge décalée** : sur le PC, avancer l'heure d'un jour (réglage automatique de l'heure
   coupé), jouer et sauvegarder, synchroniser, puis remettre l'heure juste. Lancer sur le Deck.
   Attendu : choix complet même si le Deck n'a pas joué, avertissement d'horloge, date complète
   (demain) dans la colonne du PC, aucune colonne « La plus récente ».
4. **Deux jeux PC de même titre** (original et remake, années différentes dans leurs fiches,
   sans Steam) : jouer aux deux sur le PC. Sur le Deck, chacun ne propose que sa propre
   sauvegarde. Puis, avec une copie envoyée par une 1.0.59 sous l'ancienne clé : toujours
   proposée tant que cet appareil n'a rien envoyé avec la 1.0.60.
5. Noter les résultats (émulateur, sens, attendu / obtenu) dans le rapport de bêta, et ce qui
   manque ici.

