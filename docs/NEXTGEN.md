# PlayStation 5, Xbox Series X|S et PS4 en bibliothèque

Chantier de la 1.0.45 (branche `claude/nextgen-ps5-xbox`, partie de la 1.0.44 `ef625b9`).
Décisions produit validées avec atzski le 30/11/2026 : voir le résumé §1. Ce document dit comment elles sont
appliquées, ce qui a été vérifié sur les projets externes, et les choix faits en cours de route.

## 1. Décisions (rappel)

- PS5 et Xbox Series X|S deviennent des consoles **complètes** (bibliothèque et lancement), la PS4 aussi.
- PS5 : KytyPS5 recommandé, SharpEmu en alternative. PS4 : shadPS4 recommandé, SharpEmu (mode PS4) en alternative.
- Xbox Series : une seule fiche (S et X), XSEmu (version « Core ») recommandé. VIctory-NVIDIA et Foxhound sont des
  versions spécialisées pour GTA VI, proposées sur la fiche du jeu seulement.
- Recommandation par jeu : pastille « ! » à côté de « avec X », fenêtre « Mieux jouer à … ». Remplace
  `GameEmulatorOffer.tsx`. Sources : champ `games` du catalogue, puis listes de compatibilité de KytyPS5 et SharpEmu.
- Hors chantier : SmartConfig (aucun adaptateur), AnyPS5. iBox lit ce que l'utilisateur possède : ni jeux, ni clés,
  ni micrologiciel, aucune aide au déchiffrement.
- « Remote Play » reste le nom du jeu à distance entre amis d'iBox ; le streaming depuis une console s'appelle
  « Depuis ma console ».

## 2. Projets externes, vérifiés le 30/11/2026

Liste fixe des dépôts d'origine (aucun autre téléchargement) :

| Paquet iBox | Dépôt | Licence | Activité | Fichier Windows retenu | Fichier Linux | Lancement |
|---|---|---|---|---|---|---|
| `kytyps5` | `KytyPS5/KytyPS5` | GPL-2.0 | 12 985 étoiles, version du jour (`KytyPS5-2026-11-30-8b857b3`) | `KytyPS5-<date>-<hash>-Windows-x64.zip` (27,7 Mo, SHA-256 publié par GitHub) | `…-Linux-x86_64.tar.gz` (43 Mo) | `kyty_emulator.exe --game <dossier, eboot.bin ou .zar>` |
| `sharpemu` | `sharpemu/sharpemu` | GPL-2.0 | 6 738 étoiles, `v0.0.8-release.2` du jour | `sharpemu-<ver>-win-x64.zip` (82 Mo) | `sharpemu-<ver>-linux-x64.tar.gz` | `SharpEmu.exe <…\eboot.bin>` |
| `xsemu` | `zortos293/XSEmu` | GPL-3.0 | 1 480 étoiles, `v0.2.5` du jour | `XSEmuCore-windows.zip` (15,7 Mo : `XSEmu.exe`, `dxcompiler.dll`, `dxil.dll`, `version.json`) | aucun | `XSEmu.exe run <dossier du jeu>` |
| `victory-nvidia` | `trustno1-coder/VIctory-NVIDIA` | GPL-3.0 | 10 759 étoiles, `v2026.11.30.03` du jour | `victory.exe` (exécutable seul, 16,8 Mo) | aucun | `victory.exe play <game_scarlett_master.exe>` |
| `foxhound` | `readmet3xt-lab/foxhound` | GPL-3.0 | 1 505 étoiles, `v0.8.2` du jour | `foxhound-windows-x64.zip` (4,5 Mo : `Foxhound.exe`, `victory.exe`) | aucun | `Foxhound.exe --game <dossier> --play` (lu dans `launcher/Launcher.cs`) |
| `chiaki-ng` | `chiaki-ng/chiaki-ng` (ancien `streetpea/chiaki-ng`, redirigé) | AGPL-3.0 | `v1.10.1` du 03/11 | `chiaki-ng-win_x64-MSYS2-portable-<ver>.zip` (`chiaki-ng-Win/chiaki.exe`) | `chiaki-ng.AppImage_x86_64` | ouvert seul, programme séparé |
| `greenlight` | `unknownskl/greenlight` | MIT | `v2.4.2` du 05/06, dépôt actif | `Greenlight-<ver>-win.zip` (`Greenlight.exe`) | `Greenlight-<ver>.AppImage` | ouvert seul |

Faits relevés dans les sources :

- **KytyPS5** (`src/main.cpp`) : `--game` accepte un dossier, un fichier ELF (dont `eboot.bin`, le dossier parent
  devient `/app0`) ou une archive `.zar` contenant `eboot.bin`. Aucun format `.pkg`, `.ffpkg`, `.exfat`, `.ffpfs`.
  DLC : `--addcont-dir <dossier>` ; `common/additionalContent.cpp` y cherche récursivement des `sce_sys/param.json`
  **sans** `applicationCategoryType` dont le `contentId` porte l'identifiant du jeu (caractères 7 à 15). La mise à
  jour automatique est dans `kyty_launcher` / `kyty_updater` seulement : iBox lance `kyty_emulator.exe`
  directement, la version reste donc celle installée par iBox. Sauvegardes : `_SaveData/<titleId>/` relatif au
  dossier courant, c'est-à-dire le dossier de l'émulateur (iBox lance toujours depuis ce dossier).
- **Compatibilité KytyPS5** : `https://kytyps5.github.io/data/compatibility.json` (134 Ko), objet
  `{"PPSAxxxxx": {status, reports, comment, platforms: {windows|linux|macos: {status, reports, comment, version}}}}`.
  Le 30/11 : 526 jeux, 329 `InGame`, 72 `MainMenu`, 69 `Logo`, 56 `DoesntBoot`, aucun « Playable ».
- **SharpEmu** : pas de JSON publié (le site renvoie sa page d'accueil pour toute adresse inconnue). Les rapports sont
  des fichiers `src/content/compat/<os>/<titleId>.md` du dépôt `sharpemu/sharpemu-site`, avec un en-tête YAML
  (`titleId`, `status` parmi `nothing|boots|menus|ingame|playable`, `testedVersion`, `testedDate`, `os`). Un rapport
  par jeu et par système (120 fichiers Windows, 9 PS4 `CUSA`). iBox télécharge l'archive du dépôt
  (`codeload.github.com/…/tar.gz/refs/heads/main`, 2,8 Mo) et lit ces en-têtes.
  Le zip Windows contient un titre de démonstration homebrew (`demo/`, `titleId` `SEMU00001`), qui a servi de modèle
  réel de `param.json`.
- **XSEmu** (`crates/xcl/src/launcher.rs`, `config.rs`) : dossier de données
  `%LOCALAPPDATA%\XCL\<Identity Name nettoyé>\` (ou le nom du dossier), `xcl.toml` y est créé au premier lancement ;
  `device_type = "lockhart"` (Series S) ou `"anaconda"` (Series X). `MicrosoftGame.config` peut être en UTF-16 avec
  BOM ; ses commentaires XML sont ignorés. Le nom affiché est `ShellVisuals DefaultDisplayName` sauf `ms-resource:`.
  Prérequis : SM 6.6 + mesh shaders (D3D12), Gaming Services (`System32\xgameruntime.dll`), DXC (**livré dans le zip**,
  donc vérifié mais rien à installer), Agility SDK sous Windows 10 (`D3D12\` à côté de `XSEmu.exe`,
  `%LOCALAPPDATA%\XCL\D3D12\` ou `XCL_D3D12_DIR`), BCPack facultatif (`XCL_BCPACK_TABLES`).
- **GTA VI** : l'identifiant **7952987A** est le `TitleId` de son `MicrosoftGame.config` (SCID
  `00000000-0000-0000-0000-00007952987a` dans `crates/victory-gpu/src/save_share.rs` de VIctory-NVIDIA, dossier de
  données `<data>\7952987A`). Le champ `games` porte donc le `TitleId` (8 chiffres hexadécimaux), que le scanner range
  comme identifiant du jeu (`serial`).
- **VIctory-NVIDIA et Foxhound** demandent tous deux une carte **NVIDIA GeForce RTX** (README de VIctory-NVIDIA :
  « You need … an NVIDIA GeForce RTX card »). Adaptation du plan : les deux sont filtrés sur NVIDIA RTX. Si la carte
  n'a pas pu être lue, VIctory-NVIDIA reste proposé avec la mention « Carte NVIDIA RTX requise », Foxhound non.
- **Versions spécialisées PS5** : `Erlou93/KytyPS5-Erlou` (dernière version le 11/11, 101 étoiles, livre son propre
  lanceur et un guide PDF), `mn3ema/KytyPS5-Frank` (31 étoiles, archive de 337 Mo), `ceremony88/KytyPS5-DemonsSouls-FrameGen`
  (inactif depuis le 14/10). **Aucune n'est ajoutée** (doute sur le sérieux et l'activité) : le mécanisme est prêt.
- Ne jamais proposer : `rainer32303/GTA6-KytyPS5`, `Tankglalearn60/PS5-EMULATOR-FOR-FREE-ONLY-WINDOWS`, shadps5.com,
  `shadps5-emu/shadPS5`, versions mobiles, miroirs. Le test `depots_interdits_absents` le vérifie.
- Sony ferme l'application PS Plus pour PC le 10/12/2026 : pas de bloc « Dans le cloud » pour la PS5.

## 3. Architecture

### 3.1 Jeux « un dossier = un jeu » (`src-tauri/src/scanner/folder_game.rs`)

Un jeu en dossier est enregistré par son **fichier repère**, comme le jeu Switch extrait l'est par `exefs/main` :

| Console | Règle | Fichier repère (`game_files.path`) |
|---|---|---|
| PS5 | `eboot.bin` + `sce_sys/param.json`, `titleId` de 4 lettres + 5 chiffres (hors `CUSA`), `applicationCategoryType` présent | `<dossier>/eboot.bin` |
| PS4 | `eboot.bin` + `sce_sys/param.sfo` (lu par le lecteur PARAM.SFO de la PS3), `TITLE_ID` `CUSA…` | `<dossier>/eboot.bin` |
| Xbox Series | `MicrosoftGame.config` dont un `Executable` a `TargetDeviceFamily="Scarlett"` | `<dossier>/MicrosoftGame.config` |
| PS5 `.zar` | archive ZArchive (`param.json` lu si possible, sinon nom du fichier) | le `.zar` |

Ainsi, tout ce qui identifie un jeu par son fichier (empreinte, déplacement, « jeu manquant », réconciliation,
versions) marche sans migration. Seuls changent : le parcours, l'identification, le lancement (`{dir}`), la
suppression (le dossier entier part à la Corbeille) et la taille affichée.

- **Arrêt de la descente** : `walk::collect` reconnaît un dossier de jeu à l'entrée (`filter_entry`) et n'y descend
  pas. Un dossier de DLC (`sce_sys/param.json` sans `applicationCategoryType`) n'est pas un jeu et n'est pas parcouru.
- **Mises à jour et DLC** : après le parcours, les dossiers PS5/PS4 de même `titleId` d'un même dossier racine
  forment un seul jeu : le principal est celui de `contentVersion`/`APP_VER` la plus haute (dump fusionné
  ou mise à jour complète), les autres et les DLC sont rattachés (`role = 'track'`, déjà autorisé par le `CHECK`).
  Au lancement, KytyPS5 reçoit `--addcont-dir` vers le dossier parent quand des DLC du jeu y sont trouvés.
- **Titre** : `localizedParameters[<langue de l'interface>]`, puis `en-US`, puis `defaultLanguage`, puis
  `titleName`. La langue est transmise par `library_scan(lang)`. Xbox : `DefaultDisplayName`, sinon `Identity Name`
  lisible, sinon nom du dossier ; jamais une chaîne `ms-resource:`.
- **Images locales** : `sce_sys/icon0.png` (et `pic0.png`/`pic1.png`) côté PlayStation, logos de `ShellVisuals`
  côté Xbox : proposés comme images de secours par la chaîne de jaquettes existante.
- **Formats non lisibles** (`.pkg`, `.ffpkg`, `.exfat`, `.ffpfs` PS5 ; `.xvc`, `.msixvc` Xbox) : comptés pendant le
  parcours dans une table `unreadable_files` (nom, console, extension) et affichés sur la fiche console, jamais
  ajoutés à la bibliothèque.

### 3.2 Consoles et lancement

- `platforms.ts` : `ps4`, `ps5`, `xboxseries` (nouveau `caseKind` `"blu-ray"` et `"xbox-series"`, jaquettes mesurées).
- `platformCatalog.ts` : fiches PS5 et Xbox Series X|S, PS4 en `full`.
- Catalogue natif : `Archive::TarGz` et `Archive::Exe` (exécutable seul, copié tel quel), paquets du §2, champ
  `windows_only` (XSEmu, VIctory-NVIDIA, Foxhound masqués sous Linux et Android). Profils : `kytyps5`, `sharpemu`,
  `xsemu`, `victory`, `foxhound`, `chiaki`, `greenlight`. Nouveaux jetons d'arguments : `{dir}` (dossier du jeu) et
  `{titleexe}` (exécutable Scarlett nommé dans `MicrosoftGame.config`).
- Prérequis vérifiés (même affichage que les BIOS) : PS5 Vulkan 1.3 (avertissement seulement, `vkEnumerateInstanceVersion`
  via `vulkan-1.dll`), Xbox SM 6.6 et mesh shaders (`ID3D12Device::CheckFeatureSupport`), Gaming Services, DXC,
  Agility SDK sous Windows 10 (installable depuis nuget.org, paquet officiel `Microsoft.Direct3D.D3D12`, empreinte
  figée), BCPack (facultatif, « À fournir »).
- Réglage « Se comporter comme une Series S / Series X » par jeu : écrit dans `xcl.toml` avant le lancement. Par
  défaut **Series X** ; Series S si la carte graphique a moins de 8 Go de mémoire vidéo dédiée (le profil Series X
  attend 10 Go de mémoire « GPU-optimal » côté console, une carte de 6 à 8 Go sature en premier).
- Sauvegardes : KytyPS5 `<émulateur>/_SaveData/<titleId>`, XSEmu `%LOCALAPPDATA%\XCL\<titre>\` (dossier `saves`),
  VIctory `%LOCALAPPDATA%\victory\data\<TitleId>`. SharpEmu : emplacement non documenté, non branché.

### 3.3 Recommandation par jeu

- Natif `src-tauri/src/compat/` : téléchargement depuis les deux adresses fixes, au plus une fois par jour, cache
  dans les données d'iBox, taille maximale (2 Mo pour KytyPS5, 8 Mo pour l'archive SharpEmu), JSON et en-têtes
  validés, valeurs inconnues écartées, repli hors ligne sur la dernière copie. Commande `compat_lists` (arrière-plan).
- Domaine pur `src/domain/recommend.ts` : échelle Jouable 4 > En jeu 3 > Menu 2 > Logo 1 > Ne démarre pas 0,
  table explicite des libellés, état par système courant, égalité → KytyPS5, pastille si version spécialisée ou
  écart d'au moins un niveau, filtres matériel (RTX, Windows seulement), « Ne plus proposer » (réglage persistant
  `recommendDismissed`), secousse une seule fois par jeu (`recommendSeen`).
- Interface : `components/library/RecommendBadge.tsx` (pastille, icône `alert`), `RecommendModal.tsx` (fenêtre).
  `GameEmulatorOffer.tsx` est supprimé ; Fritchii passe par la pastille.

### 3.4 Fiche console

« Y jouer aujourd'hui » : **Sur ce PC** (panneau existant + pastille « Expérimental »), **Depuis ma console**
(chiaki-ng ou Greenlight par le catalogue, programme séparé), **Dans le cloud** (Xbox : xbox.com/play).
« Votre collection » : résumé de compatibilité, formats non lisibles, rappel « Vos jeux Xbox sur PC ».
Avertissement au premier lancement d'un jeu PS5 ou Xbox Series, une fois par console.

## 4. Choix faits seul (à relire)

- Un homebrew PS5 (`titleId` de 4 lettres + 5 chiffres autre que `PPSA`, comme `SEMU00001`) est accepté : c'est un
  jeu que l'utilisateur possède, et KytyPS5 comme SharpEmu le lancent.
- VIctory-NVIDIA filtré sur NVIDIA RTX comme Foxhound (fait du README).
- Aucune version spécialisée PS5 ajoutée.
- Série S par défaut sous 8 Go de mémoire vidéo.

- Boîtiers PS4, PS5, Xbox Series : modèle physique des boîtiers DVD (`ps2.glb`) aux cotes d'un Blu-ray de jeu
  (135 × 171 × 13 mm, jaquette 130 × 170), plastique bleu ou vert. Cotes tirées du gabarit des jaquettes, pas
  mesurées sur un vrai boîtier ; pas de modèle Blender dédié comme pour la Switch 2.
- Agility SDK (Windows 10) : vérifié, pas installé par iBox (la version attendue par XSEmu n'est pas documentée) ;
  le prérequis renvoie à la page de Microsoft.
- Images livrées avec le jeu (`pic0.png` en fond, `icon0.png` ou logo Xbox en jaquette) : seulement là où la chaîne de
  jaquettes n'a rien trouvé.

## 5. Bilan (30/11/2026)

**Ce qui marche (vérifié)**
- Scan : PS5 (`eboot.bin` + `param.json`), PS4 (`param.sfo`), Xbox Series (`MicrosoftGame.config` Scarlett), `.zar` ;
  descente arrêtée, mise à jour réunie au jeu, DLC ignorés comme jeux et passés à KytyPS5, Xbox One / PC écartés,
  formats illisibles comptés, nom dans la langue de l'interface, déplacement, « introuvable », suppression du dossier
  entier (test `jeux_en_dossier_ps5_ps4_xbox_series`, `jeu_en_dossier_supprime_en_entier`).
- Catalogue : `.tar.gz` et exécutable seul ; noms des fichiers relevés le 30/11 ; dépôts interdits absents.
- Plans de lancement : `--game`, `run <dossier>`, `play <exe>`, `--game <dossier> --play`, refus de `.zar` hors
  KytyPS5 (test `plans_des_jeux_en_dossier`, qui a trouvé un vrai défaut : VIctory aurait été refusé).
- Listes de compatibilité réelles lues : 526 jeux KytyPS5, 119 SharpEmu (`compat::tests::listes_reelles`).
- Recommandation : table des niveaux, seuil d'un niveau, égalité → KytyPS5, filtres RTX et Windows, choix à la main
  respecté, « Ne plus proposer », mise à jour d'une version spécialisée (Fritchii) (`recommend.test.ts`).
- Essai réel `vrai_nextgen` : les cinq émulateurs téléchargés depuis leur dépôt, empreinte SHA-256 vérifiée,
  extraits, exécutable trouvé. Sur un jeu synthétique : KytyPS5 (code 321), SharpEmu (code 3) et VIctory-NVIDIA
  (« malformed image ») se ferment aussitôt et iBox l'explique ; **XSEmu et Foxhound restent ouverts** (le lanceur de
  Foxhound affiche sa fenêtre) : l'utilisateur ferme leur fenêtre, iBox suit la session normalement.
- Aperçu de développement (natif simulé) : fiche PS5 (trois blocs, résumé de compatibilité, formats illisibles),
  fiche d'un jeu PS5 avec la pastille et sa secousse, fenêtre « Mieux jouer à … », « Ne plus proposer », fiche de GTA VI
  (VIctory-NVIDIA et Foxhound), avertissement du premier lancement, choix Series S / X.
- Tests : `cargo test --lib` 672, `npm test` 528, `tsc` sans erreur ; suite Linux dans WSL (`linux-build.sh test`) 636 tests verts.

**Pas vérifié**
- Aucun vrai jeu PS5, PS4 ou Xbox Series : rien ne prouve qu'un jeu se lance ; seuls les échecs sur jeu synthétique
  le sont.
- Requête Direct3D 12 / Vulkan sur une autre carte que celle de ce PC ; Windows 10 ; Steam Deck (KytyPS5, SharpEmu en
  `.tar.gz`) ; l'iBox installé (rien essayé hors de l'aperçu).
- Rendu en anglais vérifié par les tests seulement ; thème clair de la fiche non regardé.

**Risques**
- Projets très jeunes (XSEmu, VIctory, Foxhound : moins de deux semaines) : noms de fichiers et options peuvent changer ;
  le test `fichiers_des_releases_ps5_et_xbox` et l'essai réel le diront.
- XSEmu et Foxhound exécutent le code du jeu sans isolation : l'avertissement le dit une fois par console.
- La 1.0.45 est aussi visée par d'autres branches (`claude/accueil-1045`, `claude/fluidite-1045`) : fusion à prévoir.
