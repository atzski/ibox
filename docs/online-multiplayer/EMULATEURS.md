# Jeu en ligne : les émulateurs, console par console

Rédigé le 10/12/2026 (session « online-emulateurs »). Suite de `ETUDE-AU-DELA-RETROARCH.md` (09/12),
qui reste la référence pour PCSX2, Xenia, RPCS3 et les services recréés. Ici : ce que chaque moteur
permet **sans que le joueur ouvre l'émulateur**, et l'ordre dans lequel iBox les branche.

Notation : **[V]** vérifié dans le code source ou la documentation cités (lus le 10/12/2026),
**[S]** supposé ou déduit, à éprouver, **[iBox]** constaté dans le code d'iBox.

---

## 1. Ce qu'iBox sait déjà faire (socle réutilisable)

| Brique | Fichier | Sert à |
|---|---|---|
| Netplay de RetroArch, porte directe, relais de libretro, UDP direct (ICE) | `netplay/gate.rs`, `relay.rs`, `ice.rs` | RetroArch |
| **Tunnel UDP** par la WebSocket d'iNetbox (`/tunnel`) : chaque émulateur parle à `127.0.0.1`, personne ne voit d'adresse | `netplay/tunnel.rs` | Dolphin, puis tous les moteurs « UDP vers un hôte » |
| **Tunnel TCP** (flux multiplexés dans la même WebSocket) | `netplay/psp_tunnel.rs` | PPSSPP (adhocctl, postoffice) |
| **Commutateur Ethernet** par la WebSocket `/lan` (adresses MAC apprises) | `netplay/lan.rs` | Dolphin (adaptateur haut débit), xemu (System Link) |
| Serveur ad hoc PRO et relais postoffice tenus par l'iBox de l'hôte | `netplay/adhoc.rs` | PPSSPP |
| Salons publics, privés, entre amis ; tchat ; signalement | iNetbox `netplay.ts`, `RoomsTab.tsx` | tous |

Conséquence : un nouveau moteur coûte peu dès qu'il parle **UDP vers une adresse** (tunnel) ou
**Ethernet en UDP** (commutateur). Ce qui coûte, c'est ce qu'il faut cliquer dans l'émulateur.

---

## 2. Matrice moteur par console

Modes : **LS** = lockstep / rollback (entrées partagées, chacun fait tourner le jeu), **LAN** =
réseau local simulé (le jeu croit être en Wi-Fi local ou en câble), **SRV** = serveur recréé (jeu en
ligne d'origine). Pilotage : **0 clic** = iBox règle et lance tout ; **1 clic** = un geste dans
l'émulateur, affiché dans le salon ; **assistant** = hors salons, iBox aide à régler.

| Console | Moteur | Mode | Pilotage par iBox | Réseau | Prérequis joueur | Jeux phares | Effort | État |
|---|---|---|---|---|---|---|---|---|
| NES, SNES, Mega Drive, Master System, Game Gear, 2600, PC Engine, arcade (FBNeo), Neo Geo | RetroArch | LS (rollback) | 0 clic : `--host`/`--connect`, appendconfig | porte, relais libretro, UDP direct | cœur (installé tout seul) | Street Fighter II, Bomberman, Contra, Mario Kart (SNES) | fait | **fait** |
| N64, PS1, Saturn, Dreamcast | RetroArch | LS, cœurs lourds | 0 clic | idem | machines rapides | GoldenEye, Crash Team Racing | fait | **fait** (déconseillé) |
| Game Boy, Game Boy Color | RetroArch, TGB Dual ou SameBoy | LS + câble link émulé dans le cœur [V FAQ libretro] | 0 clic | idem | même jeu des deux côtés | Pokémon (échanges, combats), Tetris | P | **ajouté ici** |
| Jaguar | RetroArch, Virtual Jaguar | LS | 0 clic | idem | — | Alien vs Predator (2 joueurs locaux rares) | P | ajouté ici (déconseillé) |
| GameCube | Dolphin | LS | 1 clic (Héberger / Connecter) : aucun argument de netplay [V `CommandLineParse.cpp`] | tunnel | même version de Dolphin | Mario Kart Double Dash, Smash Melee, Mario Party | fait | **fait** |
| GameCube (LAN) | Dolphin, adaptateur haut débit XLink Kai | LAN | 0 clic | commutateur | — | Mario Kart Double Dash (8 consoles), Kirby Air Ride | fait | **fait** |
| Wii | Dolphin | LS, expérimental | 1 clic ; Wiimote 1 émulée, sauvegardes et codes de l'hôte posés par `-C` pour la partie (`dolphin::wii_args`) ; version comparée avant d'entrer ; traversée de Dolphin remplacée par le tunnel ou iRelay | tunnel | une manette réglée sur la Wiimote émulée | Wii Sports, Mario Kart Wii (local) | fait | **fait** (déconseillé par le profil) |
| Wii (en ligne) | Dolphin + Wiimmfi | SRV | aucun réglage de Dolphin : il faut patcher l'image du jeu (Wiimmfi Patcher) [S 10/12/2026, aucune option dans les notes de version 2506 à 2606] | serveurs Wiimmfi | image patchée, NAND avec configuration Wi-Fi | Mario Kart Wii, Smash Brawl | M (patch d'image) | **fait** : copie patchée par iBox (§4.7) |
| PSP | PPSSPP | LAN (ad hoc) | 0 clic dans l'émulateur, menu multijoueur du jeu | serveur ad hoc chez l'hôte + tunnel TCP | PPSSPP 1.20.1+ | Monster Hunter Freedom Unite, Ridge Racer | fait | **fait** |
| Dreamcast, Naomi, Atomiswave | **Flycast** (autonome) | LS (GGPO, rollback) | **0 clic** : `-config network:GGPO=yes,...` transitoire, la partie démarre seule au chargement [V `cl.cpp`, `net_handshake.cpp`, `gui.cpp`] | tunnel, 2 joueurs | même ROM et même mémoire (Flycast vérifie le MD5 du jeu et de l'état) [V `ggpo.cpp`] | Marvel vs Capcom 2, Capcom vs SNK 2, Soul Calibur, Power Stone 2, Virtua Tennis | P | **ajouté ici** |
| Xbox | **xemu** | LAN (System Link) | **0 clic** : `-config_path` d'une copie de `xemu.toml` avec `net.backend = udp` [V `config_spec.yml`, `xemu-net.c`] | commutateur (trame Ethernet brute par datagramme [V `net/socket.c` de QEMU]) | BIOS, MCPX, disque dur (déjà exigés pour jouer) | Halo CE et Halo 2 en System Link, Crimson Skies, MechAssault | P-M | **ajouté ici** |
| 3DS | **Azahar** | LAN (salle « room ») | 1 clic chez chacun : `--multiplayer` lu puis ignoré par l'interface Qt [V `citra_qt.cpp`] ; iBox lance la salle et préremplit l'adresse | salle chez l'hôte (`--room`) + tunnel | — | Pokémon (échanges, combats), Monster Hunter 4U et Generations, Mario Kart 7 | M | **ajouté ici** |
| Switch | **Eden** | LAN (LDN par salle) | 1 clic chez chacun : `-m` n'est appliqué que par `eden-cli` [V `launch_params.cpp`, `yuzu_cmd/yuzu.cpp`] ; salle `--room` lancée par iBox | salle + tunnel | même version du jeu (mises à jour) [S] | Mario Kart 8 Deluxe, Smash Ultimate, Splatoon 2, Monster Hunter Rise | P (après Azahar) | **ajouté ici** |
| DS | **melonDS** 1.x | LAN (ENet, 16 joueurs) | 1 clic chacun : aucune option de ligne de commande [V `CLI.cpp`] ; l'invité tape `127.0.0.1` dans « Connexion directe » | tunnel, port 7064 fixe [V `LAN.cpp`] | — | Mario Kart DS, Pokémon (Union Room), New Super Mario Bros. | P | **ajouté ici** (expérimental) |
| N64 | RMG (Rosalie's Mupen GUI) | LS | plusieurs clics (navigateur de sessions) ; serveur `rmg-netplay-server` en Go, TCP+UDP 45000-45010 [V README] | serveur chez l'hôte + tunnel TCP et UDP | même MD5 de ROM, mêmes greffons [V `NetplayCommon.cpp`] | GoldenEye, Mario Kart 64, Smash 64 | M-G | à faire (RetroArch couvre déjà la N64) |
| PS3 | RPCS3 | SRV (RPCN) | assistant : compte RPCN dans `rpcn.yml`, réglages par jeu `Net` (`Internet enabled`, `PSN status`) [V `system_config.h`, `rpcn_config.cpp`] | serveur tiers, jeu en pair à pair | compte RPCN (e-mail) | Tekken 5 DR, Ridge Racer 7, Armored Core 4 | P | **fait** (« Jouer en ligne », sans salon, §4.7) |
| Switch | Ryujinx (Ryubing) | SRV (LDN par serveur, phrase de passe) | assistant | serveur LDN (port 30456, libre [V ryujinx-ldnserver]) | — | idem Eden | P | pas au catalogue d'iBox |
| PS2 | PCSX2 | SRV (DEV9, DNS) | assistant : `DEV9` (`EthEnable`, `EthApi`, `ModeDNS1`, `EthHosts`) [V `Config.h`] ; aucun netplay | serveurs tiers (PS Rewired…) | BIOS, configuration réseau créée dans le jeu | SOCOM, Killzone, ATV Offroad Fury | M | **fait** pour les jeux de PS Rewired (§4.7) |
| Xbox 360 | Xenia (fork d'AdrianCassar) | SRV + System Link | fichier de config | pair à pair, adresses visibles | machine puissante | Halo 3, Gears of War | G | à surveiller |
| PS1 | DuckStation | — | netplay GGPO fusionné en 2023 puis retiré (#3000 fermé, absent du README) [V] | — | — | — | — | rien à faire |
| Wii U | Cemu | SRV (Pretendo) | demande les fichiers d'une vraie console | — | console réelle | Mario Kart 8 | — | hors périmètre |
| Arcade | MAME, FBNeo autonomes | — | MAME n'a pas de netplay ; FBNeo autonome passe par Fightcade (GGPO) ou Kaillera | — | — | — | — | RetroArch suffit (cœur FBNeo) |
| Plusieurs | Kaillera (EmuLinker-K, serveur Kotlin libre) | LS | client Kaillera intégré à de vieux émulateurs Windows (Project64k, MAME32k) | serveur | — | — | M | écarté (clients anciens, Windows seulement) |

---

## 3. Classement par gain (jeux couverts / effort)

Effort : P = 1, M = 3, G = 8. Jeux couverts : ordre de grandeur des jeux à plusieurs de la
console que le moteur rend jouables en ligne [S].

| Rang | Moteur | Jeux couverts | Effort | Gain | Clics |
|---|---|---|---|---|---|
| 1 | RetroArch : Game Boy et Game Boy Color par câble link, Jaguar, vérification des cœurs par `savestate_features` | ~300 (GB/GBC link) | P | 300 | 0 |
| 2 | Flycast GGPO (Dreamcast, Naomi, Atomiswave) | ~150 | P | 150 | 0 |
| 3 | Azahar (3DS) | ~300 jeux à jeu local | M | 100 | 1 |
| 4 | Eden (Switch), sur la base d'Azahar | ~200 jeux LDN | P | 200 mais matériel exigeant : placé après Azahar | 1 |
| 5 | xemu System Link (Xbox) | ~56 [V XLink Kai] | P-M | 30 | 0 |
| 6 | melonDS LAN (DS) | ~150 | P | 150 mais LAN encore fragile [V FAQ] : expérimental | 1 |
| 7 | RMG netplay (N64) | ~40 (déjà couverts par RetroArch) | M-G | 8 | plusieurs |
| 8 | Assistants RPCN, Ryujinx LDN, PCSX2 DEV9 | quelques dizaines chacun | P chacun | hors salons | — |

Ordre d'écriture retenu : 1, 2, 5 (réutilise le commutateur tel quel), 3, 4, 6. RMG et les
assistants viennent après.

**État au 10/12/2026 (branche `claude/online-emulateurs-5d0ec2`)** : rangs 1 à 6 écrits et testés
(tests unitaires Rust, iNetbox et interface), **pas encore éprouvés avec deux vrais PC**.
- Natif : `src-tauri/src/netplay/engines.rs` (vérification : version `emu`, empreinte, profil ; arguments
  et fichiers de chaque émulateur), `session_engines.rs` (lancement, tunnel, salle, réseau local brut
  pour xemu), `compat.rs::restrict` (cœur RetroArch sans `deterministic` = déconseillé ou refusé).
- Formes JSON : `engine` = `flycast` | `xemu` | `azahar` | `eden` | `melonds`, version dans `emu`,
  codes `EMU_MISSING`, `EMU_VERSION_DIFFERS`, `EMU_PORT_BUSY` ; vue : `joinPort` (salle Azahar ou Eden).
  Fixture `fixtures/manifest-flycast.json`.
- iNetbox : tunnel ouvert à Flycast, Azahar, Eden, melonDS ; réseau local (`/lan`) ouvert à xemu sans
  l'option `lan` ; capacité `netplay-engines` (version du serveur laissée à 0.31.0, à monter à la publication).
- Interface : `src/components/netplay/engines.ts` (noms, consoles, exigences affichées dans Salons, geste
  restant dans l'émulateur).
- À éprouver en premier : les points [S] des §4.2 à 4.5 (clés de l'ini d'Azahar et d'Eden, MAC distinctes
  sous xemu, plusieurs invités d'une salle venus de 127.0.0.1, VMU de Flycast).
- Relais iRelay (`RELAIS.md`, branché après fusion de `maj-1064`) : quand iNetbox donne un ticket
  (`relay_api::ticket_connected`), il remplace le tunnel et le `/lan` (`session_engines.rs` : `relay_bridge::host`,
  `guest`, `switch` ; hôte Flycast et invité melonDS par un pont à port fixé, `Pair`, essayé de bout en bout).
  Ticket redemandé toutes les `refreshIn` secondes. Sur `RELAY_OFF` ou relais injoignable : tunnel d'iNetbox
  comme avant. Route affichée inchangée (« Par iNetbox »).

---

## 4. Moteur par moteur : ce qu'iBox écrit et lance

### 4.1 RetroArch : cœurs et vérification

- Le champ `savestate_features` des fichiers `.info` de libretro vaut `basic`, `serialized`
  (rembobinage) ou `deterministic` (« netplay/runahead ») [V `00_example_libretro.info`].
  Exemples : snes9x et mGBA `deterministic`, Flycast, PPSSPP et Mupen64Plus-Next `serialized`,
  Dolphin `basic` [V].
- La FAQ de libretro : tout cœur à sauvegardes d'état « devrait marcher », mais PSX, N64, Dreamcast,
  GameCube, Wii et 3DS sont trop lourds ; GB, GBA et PSP « pas possibles », **sauf le même jeu Game
  Boy et Game Boy Color par TGB Dual et SameBoy** [V netplay FAQ].
- iBox lit donc le `.info` du cœur (`compat::core_info`) : `basic` ou sans sauvegarde d'état =
  `NETPLAY_UNSUPPORTED` ; `serialized` = déconseillé (`NETPLAY_DISCOURAGED`) sauf si le profil de la
  console dit mieux ; `deterministic` = conforme au profil.
- Profils : `gb` et `gbc` passent à `ok` avec `tgbdual_libretro` et `sameboy_libretro` ; `jaguar`
  ajouté (`virtualjaguar_libretro`, déconseillé).

**Revue des cœurs (10/12/2026, profils version 3).** Source : `savestate_features` des 354 fichiers de
libretro-core-info. Avant d'entrer, iBox lit le `.info` du cœur installé (`compat::core_netplay`) :
`deterministic` = conforme, `serialized` = déconseillé (rembobinage seulement), `basic` ou pas de sauvegarde
d'état = refusé ; le plus prudent du cœur et du profil l'emporte, et la version du cœur est comparée à celle de
l'hôte. Ajouts aux listes des profils (cœurs déterministes publiés sur le buildbot) : quicknes (NES), snes9x2010
et mednafen_supafaust (SNES), genesis_plus_gx_wide (Mega Drive), gearsystem (Master System, Game Gear),
stella2023 (2600), mednafen_pce, mednafen_supergrafx et geargrafx (PC Engine), mame et fbneo_neogeo / geolith
(arcade, Neo Geo), mednafen_psx (PS1), DoubleCherryGB (câble link Game Boy, jusqu'à 16 consoles dans le cœur).
Écartés : mgba_splitscreen (link GBA, absent du buildbot le 10/12/2026), cœurs `serialized` (bsnes, Flycast,
mupen64plus, parallel_n64 : gardés en déconseillé), mame2003_plus et swanstation (`basic` : refusés par le
`.info`, gardés dans la liste pour le message). Le fichier servi par iNetbox doit être signé de nouveau
(`scripts/netplay-profiles.mjs sign`, clé hors du dépôt) pour que les iBox déjà installés reçoivent la version 3.

### 4.2 Flycast autonome (GGPO)

- Options transitoires : `-config section:clé=valeur,...` avant le fichier du jeu, « won't be saved
  to emu.cfg » [V `cl.cpp`]. Booléens `yes`/`true`/`on`/`1` [V `ini.cpp`].
- Clés `network` : `GGPO`, `ActAsServer`, `server` (`hôte[:port]`), `EnableUPnP` (vrai par défaut),
  `GGPODelay`, `GGPOAnalogAxes`, `GGPOChat` [V `option.cpp`]. GGPO : **2 joueurs**, port 19713, l'hôte
  écoute sur 19713, l'invité aussi (19712 si `server` est vide ou `127.0.0.1` seul) [V `ggpo.cpp`].
- Démarrage : `NetworkHandshake::init()` choisit GGPO dès que `GGPO=yes`, l'écran « Starting
  Network... » n'a qu'un bouton Annuler : **aucun clic** [V `net_handshake.cpp`, `gui.cpp`].
- Vérification par Flycast : protocole, MD5 du BIOS et du jeu, MD5 de l'état (mémoire, VMU) ;
  sinon « Peer verification failed » [V `ggpo.cpp`]. Les réglages analogiques doivent être égaux
  (iBox impose `GGPOAnalogAxes=0` des deux côtés).
- Tunnel : GGPO apparie les paquets à l'adresse du pair [S, bibliothèque GGPO]. L'hôte doit donc
  connaître d'avance l'adresse locale d'iBox : iBox réserve un port UDP, le donne à Flycast
  (`server=127.0.0.1:<port>`) et y attache le premier invité du tunnel.
- Écran : « Flycast vérifie le jeu et la mémoire des deux côtés ».
- À éprouver : différence de VMU ou d'EEPROM entre joueurs (refus de Flycast) ; latence par Render.

### 4.3 xemu (System Link)

- Clés : `net.enable`, `net.backend` (`nat`, `udp`, `pcap`), `net.udp.bind_addr` (défaut
  `0.0.0.0:9368`), `net.udp.remote_addr` [V `config_spec.yml`]. Le mode udp est un netdev QEMU
  `socket,udp=<distant>,localaddr=<local>` [V `xemu-net.c`] : **une trame Ethernet par datagramme,
  sans en-tête**, reçue de n'importe quelle source [V QEMU `net/socket.c`].
- Lancement : `-config_path <toml>` [V docs/cli]. iBox copie le `xemu.toml` du joueur (BIOS, disque
  dur, manettes gardés), remplace la section `[net]` et passe la copie : rien n'est touché chez le
  joueur. xemu l'enregistre peut-être en quittant [S] : c'est une copie, sans effet.
- Réseau : commutateur `lan.rs` en mode « brut » (sans le protocole XLink Kai) ; chaque membre est
  égal, l'hôte n'a rien de plus.
- À éprouver : adresse MAC distincte chez chaque joueur (lue dans l'EEPROM de chaque xemu [S]) ;
  trafic System Link de Halo par Render.

### 4.4 Azahar (3DS) et Eden (Switch) : salles

- Même famille de code (salles de Citra, reprises par yuzu puis Eden) : serveur de salle dans le
  programme lui-même (`--room`), port par défaut **24872** [V `room.h` des deux], sans annonce ni
  jeton quand `--token`/`--web-api-url` sont vides (« Hosting a private room ») [V `citra_room.cpp`].
  Options : `--room-name`, `--port`, `--max_members` (Azahar) ou `--max-members` (Eden), `--password`,
  `--preferred-app` / `--preferred-game` (obligatoire) [V]. La salle tourne tant que son entrée
  standard reste ouverte (« Close with Q+Enter ») [V].
- Rejoindre : Azahar Qt ignore `-m` [V] ; Eden Qt aussi, seul `eden-cli` l'applique [V]. iBox
  préremplit `[Multiplayer]` `ip` et `port` (avec `\default=false`, format QSettings) dans
  `qt-config.ini` [V clés d'Eden `uisettings.h`, S pour les noms exacts d'Azahar] et affiche
  « Multijoueur › Connexion directe › Connecter, adresse 127.0.0.1, port N ».
- Réseau : la salle tourne chez l'hôte sur 127.0.0.1 ; chaque invité parle au tunnel UDP (ENet [S]).
  L'hôte se connecte lui-même à sa salle en local.
- À éprouver : la salle distingue-t-elle des membres tous vus depuis 127.0.0.1 (ENet distingue adresse
  et port, comme pour Dolphin) [S] ; identifiant de console unique par joueur (refus sinon) [S].

### 4.5 melonDS (DS)

- LAN 1.x : découverte en diffusion UDP 7063, partie en ENet UDP **7064**, 16 joueurs ; ni option de
  ligne de commande ni clé d'adresse [V `LAN.cpp`, `LANDialog.cpp`, `CLI.cpp`].
- iBox : l'invité ouvre le tunnel sur 127.0.0.1:7064 (port fixe, `LAN_PORT_BUSY` s'il est pris) ;
  l'hôte clique « Héberger une partie LAN », l'invité « Connexion directe » puis `127.0.0.1`.
- Expérimental : la FAQ de melonDS dit le LAN encore instable [V].

### 4.6 RMG (N64), plus tard

Serveur `rmg-netplay-server` (Go, GPL-3.0) : WebSocket sur 45000, jeu en TCP et UDP jusqu'à 45010 ;
messages `request_create_room`, `request_join_room`, `netplay_version: 17`, MD5 de la ROM et greffons
identiques [V]. Pour iBox : télécharger le serveur, le lancer chez l'hôte, porter TCP et UDP par le
tunnel, et laisser le joueur passer par la fenêtre de sessions de RMG. Gain faible : RetroArch porte
déjà la N64. Décision du 10/12/2026 : reporté ; MAME (pas de netplay), FBNeo autonome (Fightcade) et
Kaillera (clients Windows anciens) restent écartés, RetroArch couvrant l'arcade. La traversée de Dolphin est
déjà remplacée par le tunnel d'iNetbox et le relais iRelay.


### 4.7 Serveurs recréés (`src-tauri/src/netplay/servers.rs`)

Pas de salon : le jeu retrouve son mode en ligne d'origine sur des serveurs tenus par des bénévoles. Dans
« Jouer en ligne », troisième mode « Serveurs du jeu » quand le jeu en a. iBox pose les réglages de
l'émulateur pour la partie et les remet à la fin (relevé sur disque, repris au démarrage après un arrêt).

- **PPSSPP, mode infrastructure** (1.19 et plus) [V `Core/Config.cpp`, `Core/HLE/sceNet.cpp`] : `[Network]
  EnableWlan = True`, `InfrastructureAutoDNS = True` (PPSSPP choisit le serveur de chaque jeu d'après
  `infra-dns.json`, téléchargé de metadata.ppsspp.org ou lu dans ses `assets`), `InfrastructureUsername`
  seulement s'il est vide. Jeux reconnus : `assets/infra-dns.json` de l'installation (`known_working_ids`, puis
  `other_ids`), sinon la liste relevée le 10/12/2026 (44 jeux : FIFA 06 à 10, Need for Speed, Medal of Honor
  Heroes, SOCOM, WipEout Pulse, MGS Portable Ops, MotorStorm Arctic Edge…).
- **RPCS3, RPCN** [V `rpcs3/Emu/NP/rpcn_config.cpp`, `Emu/system_config.h`, `Emu/system_utils.cpp`] :
  « Jouer en ligne » apparaît sur les jeux PS3 lancés par RPCS3 (pas de salon). Compte lu dans `rpcn.yml`
  (dossier de configuration de RPCS3) : `NPID`, `Password` et `Token` remplis, sinon iBox explique la création
  unique dans RPCS3 (Configuration › RPCN › Créer un compte, jeton reçu par e-mail ; RPCN exige un e-mail et iBox
  ne crée pas de compte à la place du joueur). Pour la partie : `Net: Internet enabled: Connected` et
  `PSN status: RPCN` dans `custom_configs/config_<TITLE_ID>.yml` s'il existe, sinon `config.yml` ; fichier
  remis à la fin (seules les deux clés si le joueur a changé un réglage entre-temps). Jeux : Tekken 5 DR,
  Ridge Racer 7, Armored Core 4… (liste de RPCN). [S] libellés exacts du menu de RPCS3.
- **PCSX2, PS Rewired** [V `pcsx2/Config.h`, `DEV9/sockets.cpp`, `DEV9/InternalServers/DHCP_Server.cpp` ;
  guide PCSX2 de psrewired.com] : « Jouer en ligne » sur les jeux PS2 de la liste de PS Rewired (46 jeux le
  10/12/2026 : SOCOM I à 3 et Combined Assault, Killzone, ATV Offroad Fury 2 à 4, Syphon Filter Omega Strain,
  Twisted Metal Head-On, Amplitude, FreQuency, Hot Shots Golf Fore, WRC 4 et Rally Evolved, Gretzky NHL…),
  reconnus par le début du titre. Pour la partie, `inis/PCSX2.ini` section `DEV9/Eth` : `EthEnable = true`,
  `EthApi = Sockets` (sans Npcap, DHCP de PCSX2 forcé), `InterceptDHCP = true`, `ModeDNS1 = Manual`,
  `DNS1 = 67.222.156.250` : le DHCP de PCSX2 donne ce DNS au jeu, qui doit seulement avoir une configuration
  réseau automatique (créée dans le jeu, gardée sur la carte mémoire). Clés remises à la fin. [S] vrai essai.
- **xemu, Insignia** (assistant) [V insignia.live, /faq, /guide/nat ; xemu.app/docs/networking] : mode « Serveurs
  du jeu » sur les jeux Xbox lancés par xemu (Insignia : 216 jeux le 10/12/2026, dont Halo 2, Project Gotham
  Racing 2, Phantasy Star Online I & II, Forza Motorsport, Star Wars Battlefront II). Compte et disque de
  configuration se font une fois sur insignia.live : rien d'automatisable de façon sûre (aucune page lue ne donne
  le DNS ni le disque), d'où l'assistant. Pour la partie, iBox lance xemu avec `-config_path` vers une copie de
  `xemu.toml` (`<données>/xemu-insignia.toml`) : réglages du joueur, sections `[net…]` remplacées par
  `enable = true`, `backend = 'nat'`. Le fichier du joueur reste intact. Insignia exige un BIOS de détail (pas de
  debug) ; port UDP 3074 conseillé (UPnP). [S] vrai essai, règles d'Insignia sur les émulateurs.
- **melonDS, WiiLink WFC** (`netplay/ds_wfc.rs`) [V `Config.cpp`, `CLI.cpp`, `SPI_Firmware.h`, `EmuInstance.cpp`,
  `Net_Slirp.cpp` ; wfc.wiilink.ca/dns] : mode « Serveurs du jeu » sur les jeux DS à Nintendo WFC (Mario Kart DS,
  Pokémon de Diamant à Noir 2, Metroid Prime Hunters, Tetris DS, Animal Crossing Wild World…). melonDS n'a ni
  réglage DNS ni option de ligne de commande ; avec son firmware intégré, iBox écrit le DNS DS de WiiLink
  (5.161.56.11) dans le premier point d'accès (« melonAP ») de `wfcsettings.bin`, à côté de `melonDS.toml`
  (0x900 octets ; point d'accès DS 1 à 0x600, DNS à +0xC8 et +0xCC, CRC16 0xA001 des octets 0x00 à 0xFD en
  +0xFE). Fichier créé s'il manque. Après la partie, seul le DNS d'avant est remis : l'identifiant WFC écrit par
  le jeu (donc le code ami) reste. Firmware externe (`Emu.ExternalBIOSEnable = true`) : rien n'est écrit,
  l'assistant donne le réglage manuel dans le menu Nintendo WFC du jeu. Le DNS de WiiLink répond à la place des
  serveurs d'origine ; sa page prévient que la méthode repose sur une faille du DS (risque nul dans
  l'émulateur). Wiimmfi DS non retenu : page de Wiimmfi inaccessible (403), DNS non vérifié. [S] vrai essai.
- **Flycast, DCNet** [V `core/cfg/option.cpp` (`network:DCNet`, défaut `yes`), `core/network/netservice.cpp`,
  `core/network/dcnet.cpp`, `core/cfg/cl.cpp` ; wiki DCNet de mars 2025] : mode « Serveurs du jeu » sur les jeux
  Dreamcast de la liste DCNet (ChuChu Rocket, Phantasy Star Online, Quake III, NFL et NBA 2K, Worms World Party,
  4x4 Evolution, Daytona USA, StarLancer, Toy Racer…), Flycast 2.5 ou plus. Lancement avec
  `-config network:Enable=yes,network:DCNet=yes,network:GGPO=no` (transitoire, `emu.cfg` intact). DCNet passe par
  le modem émulé (port 7654) ou l'adaptateur haut débit si le joueur l'a choisi (7655). Gratuit, sans compte ;
  certains jeux créent un nom et un mot de passe au premier appel. [S] vrai essai, liste à suivre.
- **Dolphin, Wiimmfi** (`netplay/wiimmfi.rs`) [V wit.wiimm.de/wit/cmd-edit.html, `DolphinTool/ConvertCommand.cpp`] :
  mode « Serveurs du jeu » sur les jeux Wii de la liste (Mario Kart Wii, Smash Brawl, Animal Crossing City Folk,
  Mario Strikers Charged, Pokémon Battle Revolution…, par les trois premiers caractères de l'identifiant). Au
  premier « Jouer en ligne », iBox télécharge Wiimm's ISO Tools 3.05a (wit.wiimm.de, HTTPS, 32 Mo au plus) dans
  `<données>/tools/wit`, puis écrit `<données>/wiimmfi/<ID6>.wbfs` : `wit copy SRC DEST --wbfs --wiimmfi`
  (`--http --domain wiimmfi.de --security-fix`). Image RVZ : d'abord `DolphinTool convert -f iso` dans un
  fichier temporaire. Espace libre vérifié avant. La copie est refaite si l'image d'origine change (taille, date) ;
  Dolphin est lancé sur la copie (argument d'image remplacé), l'original n'est jamais touché.
  Légalité : outil public de l'équipe Wiimmfi, appliqué par le joueur à sa propre copie ; le patch change les
  adresses du serveur et un correctif de sécurité, rien n'est distribué. [S] vrai essai Mario Kart Wii, options
  exactes de `wit copy`, empreinte SHA-256 de l'archive à figer après un premier téléchargement vérifié.

---

## 5. Projets existants (hors Parsec et assimilés)

| Projet | Ce qu'il fait | Ce qu'on en retient |
|---|---|---|
| Fightcade | Salons par jeu pour FBNeo, Flycast Dojo, GGPO ; relais | Le salon par jeu, la vérification de ROM avant d'entrer |
| Flycast Dojo | Fork de Flycast : codes de partie, relais de mise en relation, rediffusions ; sortie des sessions sur stdout | Code de partie à saisir = notre invitation ; Flycast officiel suffit pour iBox |
| Slippi (Melee) | Fork de Dolphin, rollback, mise en relation | Seul exemple de Dolphin sans clic : il faut un fork |
| Arkadyzja | Mise en relation pour DuckStation netplay, Flycast Dojo, MAME, FBNeo | Un lanceur peut piloter plusieurs moteurs |
| Salons publics de RetroArch, de Dolphin, salles publiques d'Azahar (annuaires tiers) | Annuaires | iBox garde son annuaire (iNetbox), adresses jamais montrées |
| XLink Kai | LAN virtuel par capture réseau | iBox le remplace pour Dolphin et xemu sans pilote |
| RPCN, Insignia, PS Rewired, Wiimmfi, WiiLink, serveur LDN de Ryujinx | Serveurs recréés | Assistants, pas des salons |

---

## 6. Compatibilités affichées dans les salons

Chaque carte de salon et chaque membre portent les exigences du moteur (texte court, traduit) :

| Moteur | Exigences affichées |
|---|---|
| RetroArch | même ROM, même cœur, RetroArch 1.17 ou plus |
| Dolphin | même disque (révision), même version de Dolphin |
| PPSSPP | même jeu, PPSSPP 1.20.1 ou plus, même série |
| Flycast | même ROM, même version de Flycast, 2 joueurs |
| xemu | même jeu, mode System Link du jeu |
| Azahar | même jeu, même version d'Azahar, un clic dans Azahar |
| Eden | même jeu et même mise à jour, même version d'Eden, un clic dans Eden |
| melonDS | même ROM, même version de melonDS, un clic chacun |

---

## 7. Sources lues le 10/12/2026

- libretro : `libretro-core-info` (`00_example`, snes9x, mgba, flycast, ppsspp, dolphin,
  mupen64plus_next), FAQ netplay et page netplay de docs.libretro.com.
- Flycast : `core/cfg/option.cpp`, `option.h`, `cl.cpp`, `cfg.cpp`, `ini.cpp`,
  `core/network/ggpo.cpp`, `net_handshake.cpp`, `naomi_network.cpp` et `.h`, `core/ui/gui.cpp`,
  `core/emulator.cpp`.
- xemu : docs networking et cli, `config_spec.yml`, `ui/xemu-net.c` ; QEMU `net/socket.c`.
- Azahar : `src/citra_qt/citra_qt.cpp`, `src/citra_room/citra_room.cpp`, `src/network/room.h`,
  `src/citra_qt/configuration/config.cpp`, page des versions.
- Eden : `src/core/launch_params.cpp`, `src/yuzu_cmd/yuzu.cpp`, `src/yuzu/main.cpp`,
  `src/dedicated_room/yuzu_room.cpp`, `src/network/room.h`, `src/yuzu/multiplayer/direct_connect.cpp`,
  `src/qt_common/config/uisettings.h`.
- melonDS : `src/net/LAN.cpp`, `src/frontend/qt_sdl/LANDialog.cpp`, `main.cpp`, `CLI.cpp`, versions.
- RMG : README, `Source/RMG/UserInterface/Dialog/Netplay/*`, README de `rmg-netplay-server`.
- RPCS3 : `rpcn_config.cpp` et `.h`, `system_config.h`. PCSX2 : `pcsx2/Config.h`. Dolphin :
  `CommandLineParse.cpp`. DuckStation : README et demandes de fusion « netplay ».
- Recherches : serveur LDN de Ryujinx (ryujinx-ldnserver, port 30456), EmuLinker-K, Flycast Dojo
  (documentation « Match Codes »), Arkadyzja.

Non lus (refus ou 404) : dépôt Ryubing, `setting_qkeys.h` d'Azahar, `Config.cpp` de PCSX2,
`xemu-settings.c`. Les points qui en dépendent sont marqués [S].
