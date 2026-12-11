# Profils de lancement des émulateurs (phase 4)

Options vérifiées le 12/11/2026 **dans le code source** de chaque émulateur (et non sur
des forums, souvent contradictoires sur la syntaxe à un ou deux tirets).

| Profil | Consoles | Arguments | Plein écran | Source |
| --- | --- | --- | --- | --- |
| Dolphin | GameCube, Wii | `-b -e {rom}` — `-b` : « Run Dolphin without the user interface (Requires --exec…) », quitte avec le jeu | `-C Dolphin.Display.Fullscreen=True` (option de configuration `Main.Display.Fullscreen`) | `Source/Core/UICommon/CommandLineParse.cpp`, `Core/Config/MainSettings.cpp` |
| melonDS | DS | `{rom}` (argument positionnel `nds`) | `-f` / `--fullscreen` | `src/frontend/qt_sdl/CLI.cpp` |
| PCSX2 | PS2 | `-batch -- {rom}` — `-batch` : « exits after shutting down », `--` : fin des options | `-fullscreen` | `pcsx2-qt/QtHost.cpp` |
| DuckStation | PS1 | `-batch -- {rom}` | `-fullscreen` | `src/duckstation-qt/qthost.cpp` |
| PPSSPP | PSP | `--pause-menu-exit {rom}` — quitte à la fin du jeu au lieu du menu | `--fullscreen` | ppsspp.org › docs › command-line, `Windows/main.cpp` |
| mGBA | GB, GBC, GBA | `{rom}` (`usage: … [option ...] file`) | `-f` / `--fullscreen` | `src/feature/commandline.c` |
| Azahar (ou Citra, Lime3DS) | 3DS | `{rom}` en argument positionnel (`game_path = args[1]`, puis `BootGame(game_path)`) | `-f` / `--fullscreen` | github.com/azahar-emu/azahar : `src/citra_qt/citra_qt.cpp` |
| Lichii | Switch 2, Switch | `-g {rom}` (option `{"game", required_argument, 0, 'g'}`) | `-f` / `--fullscreen` (sans `-f`, un lancement avec `-g` désactive le plein écran) | github.com/zortos293/Lichii, branche `nx2` : `src/core/launch_params.cpp`, `src/yuzu/main_window.cpp` |
| RetroArch | N64, SNES, GB/GBC/GBA, DS, PS1, PSP | `-L {core} {rom}` (cœur choisi par console dans `cores/`) | `-f` / `--fullscreen` | man retroarch(6) |
| Personnalisé | autres | modèle libre, `{rom}` obligatoire | — | — |

Marqueurs : `{rom}` (fichier du jeu, argument entier), `{fullscreen}` (options de plein
écran du profil, ou rien), `{core}` (chemin du cœur RetroArch).

## Sécurité

- iBox ne télécharge **aucun** émulateur ni aucun jeu.
- Seuls des programmes `.exe` existants sont acceptés (pas de `.bat`/`.cmd`, interprétés par `cmd.exe`).
- Lancement par `std::process::Command` avec une **liste d'arguments** : aucun shell, aucune
  chaîne de commande construite à partir des noms de fichiers. Un nom comme
  `Tom & Jerry ; del *.iso` reste un argument unique et inerte (testé).
- Les cœurs RetroArch sont des noms de fichiers simples du dossier `cores` (pas de chemin, pas de `..`).
- Le dossier de travail est celui de l'émulateur (configurations portables respectées).

## Diagnostic

- Sortie en erreur dans les 6 premières secondes → message clair avec la dernière ligne
  d'erreur de l'émulateur (ex. « PCSX2 s'est fermé aussitôt (code 3) : « BIOS introuvable » »).
- Une partie compte à partir de 15 secondes (temps de jeu et nombre de parties).
- L'ambiance des menus s'efface pendant la partie et revient ensuite.

## Catalogue par console (10/12/2026)

Nombre d'émulateurs et de cœurs proposés par console (Windows et Linux : paquets d'iBox Platforms, cœurs
libretro compris ; Android : émulateurs distincts de la table d'ES-DE, RetroArch compté une fois).
Sources officielles seulement : dépôts GitHub ou forges des projets, buildbot de libretro, Flathub, Play Store.

| Console | Windows avant | Windows après | Linux avant | Linux après | Android avant | Android après |
|---|---|---|---|---|---|---|
| nes | 1 | 3 | 1 | 3 | 4 | 4 |
| snes | 1 | 3 | 1 | 3 | 2 | 2 |
| n64 | 1 | 2 | 1 | 2 | 3 | 3 |
| gamecube | 1 | 1 | 1 | 1 | 4 | 4 |
| wii | 1 | 1 | 1 | 1 | 4 | 4 |
| wiiu | 1 | 1 | 1 | 1 | 2 | 2 |
| switch | 2 | 2 | 2 | 2 | 5 | 5 |
| switch2 | 2 | 2 | 2 | 2 | 0 | 0 |
| gb | 2 | 4 | 2 | 4 | 6 | 6 |
| gbc | 2 | 4 | 2 | 4 | 6 | 6 |
| gba | 1 | 2 | 1 | 2 | 7 | 7 |
| ds | 1 | 2 | 1 | 2 | 8 | 8 |
| 3ds | 1 | 2 | 1 | 2 | 9 | 9 |
| ps1 | 2 | 3 | 2 | 3 | 6 | 6 |
| ps2 | 2 | 2 | 2 | 2 | 7 | 7 |
| ps3 | 1 | 1 | 1 | 1 | 3 | 3 |
| ps4 | 2 | 2 | 2 | 2 | 0 | 1 |
| ps5 | 2 | 2 | 2 | 2 | 0 | 0 |
| psp | 1 | 1 | 1 | 1 | 2 | 2 |
| vita | 1 | 1 | 1 | 1 | 0 | 2 |
| xbox | 1 | 1 | 1 | 1 | 3 | 3 |
| xbox360 | 1 | 1 | 1 | 1 | 3 | 3 |
| xboxseries | 3 | 3 | 0 | 0 | 0 | 0 |
| mastersystem | 1 | 2 | 1 | 2 | 4 | 4 |
| megadrive | 1 | 2 | 1 | 2 | 3 | 3 |
| gamegear | 1 | 2 | 1 | 2 | 3 | 3 |
| saturn | 2 | 2 | 2 | 2 | 3 | 3 |
| dreamcast | 1 | 2 | 1 | 2 | 3 | 3 |
| atari2600 | 1 | 2 | 1 | 2 | 2 | 2 |
| jaguar | 1 | 2 | 0 | 1 | 2 | 2 |
| arcade | 2 | 3 | 2 | 3 | 0 | 5 |
| pc | 0 | 0 | 0 | 0 | 0 | 6 |

Sans aucun émulateur : Xbox Series sous Linux et sur Android (XSEmu, VIctory et Foxhound sont des programmes
Windows), Switch 2 et PS5 sur Android. PC sous Windows et Linux : jeux lancés directement, sans émulateur.
PS4 sur Android : BachataS4 seul, expérimental.

Ajouts : quinze cœurs libretro (Snes9x, bsnes, Mesen, Nestopia UE, Mupen64Plus-Next, Gambatte, mGBA,
melonDS DS, Citra, Beetle PSX HW, PicoDrive, Flycast, Stella, Virtual Jaguar, MAME 2003-Plus), installés tout
seuls avec RetroArch ; sur Android, arcade (MAME4droid, NEO.emu, SUPER3, cœurs MAME et FBNeo), Vita (Vita3K,
EmuCoreV), PS4 (BachataS4) et PC (Winlator, GameNative, GameHub Lite, WinNative), d'après la table d'ES-DE
(`scripts/android-emulators.mjs`, variable `%INJECT%` prise en charge).

### Cœurs RetroArch installés tout seuls

- Windows et Linux : un cœur absent au lancement d'un jeu, ou à l'ouverture d'un salon en ligne, se
  télécharge depuis buildbot.libretro.com sans clic, puis le jeu démarre. Le cœur extrait est comparé au
  CRC32 publié par libretro (`.index-extended`, même vérification que la mise à jour en ligne de RetroArch).
- Android : impossible sans le joueur. Les cœurs vivent dans le dossier privé de RetroArch, et aucun intent
  officiel ne permet à une autre application de les y installer (la demande libretro/RetroArch#18402, qui
  l'ajouterait, n'est pas fusionnée). iBox retient chaque cœur qui a fait tourner un jeu
  (`android-retroarch-cores.json`) : la console passe alors à « prête », et l'état « cœur à vérifier »
  n'est plus qu'une information.
