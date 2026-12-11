# Manettes prêtes au lancement

Les jeux se lancent en plein écran : le joueur ne doit jamais avoir à ouvrir les réglages d'un émulateur pour pouvoir jouer à la manette. Avant chaque lancement d'un jeu console, iBox associe la manette du joueur 1 (et du joueur 2 quand deux manettes sont connectées) dans la configuration des émulateurs qui ne le font pas d'eux-mêmes.

Code : `src-tauri/src/pads/` (appelé par `game_launch`, `launcher/commands.rs`) ; l'interface transmet le nombre de manettes connectées (`services/launcher.ts`, `useGamepad`).

## Règles

- **Aucune manette vue par l'interface** : rien n'est touché (joueur au clavier).
- **Jamais d'écrasement** : une manette déjà associée par le joueur (ou par iBox lors d'un lancement précédent) laisse le fichier intact. Un autre accessoire choisi par le joueur (pistolet, vraie Wiimote, DualSense…) aussi.
- **Écriture ciblée** : seules les sections de manette concernées changent, le reste du fichier est conservé à l'octet près (même outil que SmartConfig, `smartconfig/ini.rs`).
- **Copie de sûreté** : avant la première modification, le fichier est copié en `<fichier>.ibox-avant-manettes` (cette copie n'est jamais remplacée : elle garde l'état d'avant iBox). Écriture atomique.
- **Émulateur jamais ouvert** : rien n'est écrit tant que l'émulateur n'a pas créé sa configuration (sinon PCSX2 repartirait de ses réglages par défaut au premier lancement et effacerait l'association). Le premier jeu lancé avec un émulateur neuf démarre donc sans association ; elle est faite au lancement suivant (voir « Limites »).
- Aucun réglage dans l'interface : la préparation est silencieuse et n'empêche jamais un lancement (raison écrite dans la console d'iBox si elle n'a pas pu se faire).

## Tableau par émulateur

Légende : **Automatique** = l'émulateur utilise seul une manette XInput/SDL ; **iBox** = configuré par iBox au lancement ; **Non** = impossible pour l'instant (raison donnée). « Source » : lu dans le code source de l'émulateur ; « Doc » : d'après sa documentation ou son comportement connu, non relu dans le code.

| Émulateur | Consoles | Manette | Comment | Plein écran au lancement |
|---|---|---|---|---|
| RetroArch (et cœurs) | nombreuses | Automatique | profils intégrés XInput et SDL (`input_autodetect_builtin`) en plus du dossier `autoconfig` (Doc) | oui (`-f`) |
| PPSSPP | PSP | Automatique | association par défaut des manettes XInput (Windows) et SDL (Doc) | oui (`--fullscreen`) |
| PCSX2 | PS2 | **iBox** | `inis/PCSX2.ini`, `[Pad1]`/`[Pad2]` : associations `SDL-0/…` ajoutées à côté du clavier (par défaut, seul le clavier est associé : `SetDefaultControllerConfig`) (Source) | oui (`-fullscreen`) |
| DuckStation | PS1 | **iBox** | `settings.ini`, `[Pad1]`/`[Pad2]`, mêmes règles que PCSX2, noms SDL `A`/`B`/`X`/`Y` (Source) | oui (`-fullscreen`) |
| Dolphin | GameCube, Wii | **iBox** (Windows) | `Config/GCPadNew.ini` `[GCPad1]`/`[GCPad2]` et `Config/WiimoteNew.ini` `[Wiimote1]` (Wiimote émulée + Nunchuk, pointeur au stick droit, secousse sur B) sur `XInput/N/Gamepad` ; remplace l'association au clavier par défaut (Source) | oui (`-C Dolphin.Display.Fullscreen=True`) |
| RPCS3 | PS3 | **iBox** (Windows) | `config/input_configs/global/Default.yml` : joueur au clavier ou sans manette → `Handler: XInput`, `Device: XInput Pad #N` (Source) | oui (`--no-gui --fullscreen`) |
| Cemu | Wii U | **iBox** (Windows) | `controllerProfiles/controller0.xml` créé s'il manque : Wii U GamePad sur la manette XInput 0, disposition par défaut de Cemu (Source) | oui (`-f`) |
| xemu | Xbox | Automatique | la première manette est associée au port 1 (Doc) | oui (`-full-screen`) |
| Xenia Canary | Xbox 360 | Automatique | XInput natif (Doc) | oui (`--fullscreen`) |
| mGBA | GB, GBC, GBA | Automatique | associations par défaut des manettes SDL (`mSDLInitBindingsGBA`) et première manette libre donnée au joueur (Source) | oui (`-f`) |
| Mesen | NES, SNES | Automatique | associations Xbox par défaut (Doc) | oui (`--fullscreen`) |
| Flycast | Dreamcast | Automatique | associations SDL par défaut, première manette sur le port A (Doc) | oui (`window:fullscreen=yes`) |
| Stella | Atari 2600 | Automatique | associations par défaut des manettes (Doc) | oui (`-fullscreen 1`) |
| SameBoy | GB, GBC | Automatique | manettes SDL (Doc) | oui (`--fullscreen`) |
| shadPS4 | PS4 | Automatique | manette SDL avec associations par défaut (Doc) | oui (`-f true`) |
| BigPEmu | Jaguar | Automatique | XInput par défaut (Doc) | non vérifié (aucune option connue ; plein écran réglé dans BigPEmu) |
| MAME | arcade | Automatique | joystick 1 au joueur 1 par défaut (Doc) | oui (plein écran par défaut sous Windows) |
| Rosalie's Mupen GUI | N64 | À vérifier | profil d'entrée par défaut du greffon RMG-Input non relu | oui (`-f`) |
| Azahar | 3DS | **Non** | une association SDL désigne la manette par son GUID SDL (`engine:sdl,guid:…`) : un GUID inconnu crée une manette fantôme, sans repli sur la première manette (`GetJoysticksByGUID`). iBox ne peut pas lire ce GUID (l'API Gamepad du navigateur ne le donne pas) | oui (`-f`) |
| Eden, Lichii, Fritchii | Switch, Switch 2 | **Non** | même raison qu'Azahar (`GetSDLJoystickByGUID` sans repli, base yuzu) | oui (`-f`) |
| melonDS | DS | **Non** | associations en numéros bruts de joystick SDL, qui dépendent du pilote (XInput, HIDAPI, RawInput) ; recommandé : le cœur melonDS DS de RetroArch (automatique) | oui (`-f`) |
| Vita3K | PS Vita | Automatique | manettes SDL (Doc) ; jeux lancés depuis Vita3K | sans objet |
| KytyPS5, SharpEmu, XSEmu, VIctory, Foxhound | PS5, Xbox Series | Non vérifié | émulateurs expérimentaux, gestion des manettes non documentée | KytyPS5 oui (`--fullscreen`) ; autres non (aucune option connue) |
| chiaki-ng, Greenlight | jeu à distance | sans objet | applications compagnes, gèrent leurs manettes | sans objet |

## Linux et Steam Deck

PCSX2 et DuckStation sont préparés aussi sous Linux (mêmes noms SDL, dossiers trouvés par `smartconfig::platform::locate`, Flatpak compris). Dolphin, RPCS3 et Cemu restent Windows seulement : sous Linux ils désignent la manette par son nom SDL ou evdev (« SDL/0/Steam Deck Controller »…), qui varie selon l'appareil ; à faire quand ce nom pourra être lu de façon fiable. Sur Steam Deck, Steam Input présente de toute façon une manette virtuelle XInput/SDL.

## Limites

- **Premier lancement d'un émulateur neuf** : la configuration n'existe pas encore, iBox n'écrit rien (PCSX2 : assistant de premier lancement ; Dolphin, RPCS3, Cemu : dossier introuvable). Piste : écrire une configuration initiale à l'installation par iBox Platforms.
- **Manettes non vues par l'interface** : l'API Gamepad de WebView2 n'expose une manette qu'après un premier appui. Un jeu lancé à la souris sans avoir touché la manette part sans association (elle sera faite au lancement suivant).
- **Dolphin** : la Wiimote émulée est configurée avec le Nunchuk ; les jeux qui demandent la Wiimote seule à l'horizontale ou la manette Classique gardent un réglage à faire dans Dolphin. Le bouton Home utilise « Guide » (présent si XInput l'expose).
- **Joueur 3 et suivants** : non préparés.

## Essais avec une vraie manette (à faire)

Rien de ce qui précède n'a pu être essayé avec une vraie manette ni avec les émulateurs installés (tests automatiques seulement : `cargo test --lib pads::`). À vérifier, manette Xbox puis DualSense, joueur 1 puis 2 :

1. PCSX2 : un jeu PS2 répond à la manette après un lancement depuis iBox ; le clavier fonctionne toujours ; vibrations.
2. DuckStation : idem, port 2 quand deux manettes sont branchées.
3. Dolphin : manette GameCube (sticks, gâchettes analogiques, vibrations) ; Wii avec Nunchuk (pointeur au stick droit, secousse) ; Home.
4. RPCS3 : `XInput Pad #1` reconnu, bouton PS sur Guide.
5. Cemu : `controller0.xml` accepté par Cemu (s'il est refusé, Cemu l'ignore : supprimer le fichier).
6. Lignes « Automatique » : confirmer, au moins pour mGBA, Mesen, Flycast, xemu, shadPS4, Stella, SameBoy, BigPEmu, MAME, RMG.
7. Plein écran : BigPEmu, SharpEmu, XSEmu, VIctory, Foxhound.

## Menu en jeu (bouton Guide)

Code : `src-tauri/src/ingame/` (`hid.rs` pour les manettes non XInput). Un appui bref, seul, sur le bouton central ouvre le menu d'iBox pendant une partie lancée avec un émulateur ; au clavier, Alt+X par défaut (Réglages › Système › Menu en jeu et clips, `ingameKeys`). C'est le seul overlay en jeu d'iBox : l'ancien overlay de capture (Alt+X à tout moment, jeux PC compris) est retiré depuis le 09/12/2026. Jamais sur un jeu PC (un anti-triche n'aimerait pas être gelé). Le menu garde une capture (image figée à l'ouverture) ou un clip des dernières secondes avant la pause (fenêtre exclue des captures).

« Retour sur iBox » (reprise rapide) : le menu se ferme sans reprendre le jeu, qui reste gelé (`PARKED`) pendant qu'on est dans iBox ; une carte « En pause : <jeu> » s'affiche en bas (`ParkedGame.tsx`). Home, Guide ou PS (ou Alt+X) dans iBox remet le jeu devant, la carte permet aussi Reprendre ou Quitter. Les boutons du menu n'ont plus de phrase sous leur nom (demande de atzski, 09/12/2026).

« Quitter le jeu » sans question : avant le lancement, iBox coupe la confirmation de fermeture de l'émulateur (`quiet_exit.rs` : Azahar `confirmClose`, Eden `confirmStop=2`, Dolphin `ConfirmStop`, PCSX2 `ConfirmShutdown`, DuckStation `ConfirmPowerOff` ; copie `.ibox-avant-fermeture`). Réglage de l'émulateur, valable aussi hors d'iBox.

Plein écran exclusif : un jeu qui tient l'écran (`SHQueryUserNotificationState` = 3) cachait le menu, montré et au premier plan pourtant (seul le son d'ouverture s'entendait, Azahar le 09/12/2026). Le jeu n'est donc gelé qu'après l'ouverture : il a 150 ms à 1,2 s pour rendre l'écran, sinon il est réduit (comme Alt+Tab) puis gelé ; il revient en grand à la reprise (`sys::leave_exclusive`, `sys::focus`).

| Manette | Lue par | Bouton du menu | Remarques |
|---|---|---|---|
| Xbox et compatibles XInput, manettes virtuelles de Steam Input ou DS4Windows | `XInputGetStateEx` | Guide | 4 manettes au plus |
| DualShock 4, DualSense (USB, Bluetooth) | Raw Input, rapports décodés | PS | rapports simples et complets (ouverts par SDL ou Steam) |
| Manette Pro Switch, Joy-Con | Raw Input, rapports décodés | Home | Bluetooth ; en USB, la manette n'envoie rien tant qu'un logiciel (Steam, SDL) ne l'a pas réveillée |
| Autres manettes HID (8BitDo en D-input…) | Raw Input, analyse HID de Windows | bouton 13 s'il existe | les quatre premiers boutons valident, pas de bouton retour |

Lecture partagée : l'émulateur garde la manette. Les boutons partent vers le menu par position avec la famille de la manette : l'interface valide avec le bon bouton (A Nintendo à droite) et montre les bons glyphes. Le panneau « Commandes » montre les boutons de la console par position (`src/domain/consoleControls.ts`), disposition par défaut des émulateurs.

Rien de cela n'a été essayé avec une vraie manette (tests automatiques seulement : `cargo test --lib ingame`). À vérifier : Guide sur Xbox, PS sur DualSense en USB puis Bluetooth avec PCSX2 ouvert, Home sur manette Pro, une manette 8BitDo en D-input. Dolphin : Home de la Wiimote est aussi sur Guide, un appui ouvre les deux.