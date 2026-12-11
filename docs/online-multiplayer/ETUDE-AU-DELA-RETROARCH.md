# Jouer en ligne au-delà de RetroArch : étude

Étude du 09/12/2026, sans code. Le sujet : comment les salons d'iBox Community pourraient couvrir
les consoles que le netplay de RetroArch ne couvre pas, c'est-à-dire GameCube, Wii, PS2, PSP, DS,
3DS, Xbox, Xbox 360 et PS3.

Point de départ : `docs/ONLINE-MULTIPLAYER.md` (§1.6 relais, §5 routes, §6 ticket, §7 compatibilité,
§17 salons publics), `src-tauri/resources/netplay-profiles.json` (v1), iNetbox 0.29.0.

Notation utilisée partout :

- **[V]** : vérifié dans la source citée (lien dans la section Sources, lue le 09/12/2026).
- **[S]** : supposé, déduit ou appris par ailleurs, à vérifier avant de s'en servir.
- **[iBox]** : constaté dans le code d'iBox.

---

## 1. Ce que l'étude change aux hypothèses de départ

| Hypothèse | Verdict |
|---|---|
| Dolphin = partage des manettes | **Confirmée.** Netplay en pas à pas (lockstep), même version de Dolphin exigée, même jeu (région et révision) [V]. |
| Réseau local simulé pour PPSSPP, Azahar, xemu, Xenia, PCSX2 | **À nuancer.** Vrai pour PPSSPP (ad hoc), Azahar (salles de jeu local sans fil) et xemu (System Link par tunnel UDP) [V]. Le Xenia en ligne est surtout une émulation du Xbox Live en pair à pair, dans un fork (AdrianCassar), qui fait aussi du System Link [V]. Pour PCSX2, l'adaptateur réseau (DEV9) sert surtout à joindre les serveurs recréés. Le LAN entre plusieurs PC passe par XLink Kai, en mode PCAP [V]. |
| Serveurs recréés (Wiimmfi, RPCN) | **RPCN confirmé** : intégré à RPCS3, serveur officiel `np.rpcs3.net` [V]. **Wiimmfi corrigé** : sous Dolphin, il faut patcher le jeu et importer la NAND d'une vraie Wii ou Wii U [V]. C'est trop de contraintes pour un parcours grand public. On a ajouté Insignia (Xbox, compatible xemu) [V], PS Rewired et d'autres (PS2) [V], et les serveurs d'infrastructure de PPSSPP [V]. |
| « Une console portable n'a qu'un joueur » (profils DS, 3DS, PSP) | **Faux pour l'usage.** PSP, DS et 3DS ont un jeu local sans fil très utilisé (Monster Hunter, Pokémon, Mario Kart). PPSSPP et Azahar savent le faire passer par internet [V]. Seul melonDS n'est pas prêt [V]. La note des profils est à réécrire. |

Constat d'architecture **[iBox]** : le relais des salons actuels est celui de libretro (`*.relay.retroarch.com`,
protocole `RATS`, §1.6). iNetbox n'a pas de relais à lui (aucune route de relais dans `services/inetbox/src`).
Le Remote Play a une pile WebRTC (`str0m`) avec des serveurs STUN, mais pas de TURN
(`remote_play/config.rs`). Pour tout moteur autre que RetroArch, **le relais est donc à construire**. C'est
le point le plus important de l'étude : la règle « jamais l'adresse de l'hôte à un inconnu » (§17)
interdit le pair à pair natif de Dolphin, PPSSPP en mode direct, Xenia et RPCS3 dans un salon public.

---

## 2. Tableau récapitulatif par console

Effort : P = petit (jours), M = moyen (1 à 3 semaines), G = gros (plus d'un mois ou maintenance
durable). Les efforts sont des estimations [S].

| Console | Émulateur (déjà au catalogue iBox) | Type de jeu en ligne | Pilotage sans menus | Réseau, relais | Steam Deck | Effort | Valeur |
|---|---|---|---|---|---|---|---|
| GameCube | Dolphin | Partage des manettes (lockstep) | Partiel : réglages par `-C`, mais pas d'argument pour héberger ou rejoindre [V] | Pair à pair, UDP (ENet), port 2626 ; serveur de traversée UDP 6262/6226, sans relais [V] ; tunnel iBox nécessaire | Flatpak ; fenêtre Qt de netplay peu pratique en Game Mode [S] | M (tunnel) + M (fenêtre de netplay) | Très haute |
| Wii | Dolphin | Partage des manettes, « expérimental » [V] ; Wiimmfi possible mais lourd [V] | Idem GameCube | Idem | Idem | Inclus avec GameCube | Haute (Wii Sports, Mario Kart Wii en local), moins fiable |
| PSP | PPSSPP | Ad hoc simulé (serveur PRO Adhoc), relais aemu_postoffice depuis 1.20.1, serveurs d'infrastructure [V] | Bon : `--appendconfig=FICHIER.ini` [V] | Ad hoc direct : redirection de ports ou UPnP ; relais : aucune redirection [V] ; serveur relais en ENet, pas sur Render [S] | Flatpak [S] | P (serveur public) à M (serveur à nous) | Haute (Monster Hunter, Ridge Racer) |
| DS | melonDS | Local instable, LAN « don't hold your breath », netplay à faire [V] ; WFC recréé (Wiimmfi, WiiLink) selon wikis communautaires [V] | Faible | — | — | Rien pour l'instant | Faible aujourd'hui |
| 3DS | Azahar | Jeu local sans fil par salle (room) [V] | Faible : `--multiplayer` existe mais est ignoré par l'interface Qt [V] | Salle en étoile, UDP 24872 par défaut [V] ; tunnel iBox possible [S] | Flatpak et AppImage [V] | M (après le tunnel) | Haute (Pokémon, Monster Hunter, Mario Kart 7) |
| PS2 | PCSX2 | Serveurs recréés par DNS (DEV9 en Sockets) [V] ; LAN par XLink Kai (PCAP) [V] ; pas de partage des manettes [S] | Moyen : réglages DEV9 dans l'ini [S sur les noms de clés] | Serveurs tiers ; LAN = XLink Kai (tiers, compte) | Flatpak [S] ; PCAP demande des droits [S] | M (assistant serveurs recréés) | Moyenne (quelques dizaines de jeux) |
| Xbox | xemu | System Link par tunnel UDP (trames Ethernet) [V] ; Insignia (Xbox Live recréé) [V] | Bon : `-config_path` + clés `net.*` [V] | Tunnel point à point vers une adresse [V] ; iBox peut jouer le commutateur [S] | Flatpak `app.xemu.xemu` [V] | M (après le tunnel) | Moyenne à haute (Halo en System Link) |
| Xbox 360 | Xenia (fork netplay) | Xbox Live et System Link émulés, pair à pair, Xenia Web Services [V] | Moyen : fichier de config (`network_mode`, `api_address`, `upnp`) [V] | Pair à pair, UPnP ; adresses visibles [V] | Builds netplay Windows sur le buildbot [V], Linux annoncé par le fork [V], non éprouvé [S] | G | Moyenne (matériel exigeant) |
| PS3 | RPCS3 | Serveur recréé RPCN, intégré [V] | Moyen : `rpcn.yml`, mais il contient le mot de passe RPCN [V] | Serveur RPCN (port 31313) ; jeu en pair à pair avec UPnP conseillé [V] | AppImage, Flatpak [S] | P | Moyenne (matchmaking par jeu) |

---

## 3. Émulateur par émulateur

### 3.1 Dolphin (GameCube, Wii)

1. **Type.** Partage des manettes en lockstep : « all players must create an identical emulated
   environment » [V]. Modes de délai : délai équitable (par défaut), Host Input Authority, Golf Mode
   (incompatible avec les Wiimotes) [V]. Sauvegardes : aucune, celles de l'hôte en lecture, ou en
   lecture et écriture ; synchronisation de toutes les sauvegardes Wii et des codes AR/Gecko [V]. Le netplay
   Wii est « much more temperamental » et à traiter comme expérimental. Il faut des Wiimotes
   émulées, et elles sont « very sensitive to desyncs » [V]. Profitent surtout : les jeux à plusieurs sur un même écran
   (Mario Kart Double Dash, Smash Bros Melee et Brawl, Mario Party, Wii Sports) [S, par nature].
   Recherche de parties publiques : serveur d'index `https://lobby.dolphin-emu.org` (désactivé par défaut) [V].
2. **Pilotage.** Aucun argument pour héberger ou rejoindre. La ligne de commande ne gère que `-e`,
   `-n`, `-u`, `-C`, `-b`, `-s`, `-m`, `-d`, `-l`, `-c`, `-v`, `-a` [V]. La demande « Implement command
   line arguments for netplay » (#5697) reste ouverte, et #12573 en est un doublon [V]. En revanche,
   `-C <Système>.<Section>.<Clé>=<Valeur>` écrit dans une couche « ligne de commande » qui n'est jamais
   enregistrée sur disque [V]. Les clés de netplay sont dans `System::Main`, section `NetPlay` :
   `TraversalChoice` (défaut `direct`), `HostPort`, `ConnectPort`, `ListenPort` (2626), `Address`
   (`127.0.0.1`), `Nickname`, `HostCode`, `UseUPNP` (faux), `BufferSize`, `SyncSaves`, `WriteSaveData`,
   `SyncAllWiiSaves`, `SyncCodes`, `NetworkMode`, `UseIndex`… [V]. Le préfixe à passer serait `Main.NetPlay.<Clé>` [S].
   iBox peut donc **préremplir** les fenêtres d'hôte et d'invité. Le joueur doit quand même cliquer
   (hôte : « Héberger », choix du jeu, « Démarrer » ; invité : « Connecter ») [S, d'après le guide].
3. **Réseau.** Port direct 2626 [V]. Serveur de traversée `stun.dolphin-emu.org`, UDP 6262 et 6226. Il
   ne fait que coordonner le perçage du NAT ; aucun code de relais du trafic de jeu dans `TraversalServer.cpp` [V]. Avec un
   NAT strict chez l'hôte, il faut rediriger un port [V]. Le trafic va **directement** de pair à pair : les
   joueurs voient l'adresse de l'hôte. Pour un salon public, il faut un **tunnel iBox** (§5). Le
   serveur de traversée est sous licence CC0 et pourrait être hébergé, mais il est en UDP : pas sur Render [V pour l'UDP].
4. **Steam Deck.** Dolphin est sur Flathub et iBox l'installe déjà par Flatpak (`emulators/flatpak.rs`)
   [iBox]. Le netplay entre Windows et Deck devrait marcher, car les deux sont en x86-64 (un recompilateur différent, par exemple
   AArch64 contre x86-64, désynchronise) [V]. Risques : la fenêtre de netplay est une boîte de dialogue Qt
   à manipuler à la souris dans gamescope [S], et la version Flathub avance sans iBox, alors que la
   même version est exigée [V].
5. **Maturité, licence, risques.** Fonction mûre et ancienne (navigateur de serveurs depuis 5.0-8478 [V]),
   GPL-2.0-or-later [V]. Risques : version identique obligatoire [V], ISO identiques [V], carte mémoire
   désynchronisée si la synchronisation des sauvegardes est coupée [V]. Pas de BIOS pour GameCube et Wii. Une NAND
   réelle n'est nécessaire que pour Wiimmfi [V].
6. **Effort et valeur.** Moyen pour une version « préremplie + tunnel ». Gros si l'on veut un lancement
   sans aucun clic : il faudrait un correctif de Dolphin, à proposer en amont plutôt que maintenir un
   fork. Valeur très haute : c'est la console la plus demandée pour le jeu à plusieurs sur un même écran [S].

### 3.2 PCSX2 (PS2)

1. **Type.** Pas de partage des manettes dans PCSX2 : aucune trace dans la documentation ni dans le code lu [S].
   L'adaptateur réseau DEV9 propose `PCAP_Bridged`, `PCAP_Switched`, `TAP` et `Sockets` [V]. Il permet de joindre des
   **serveurs recréés** en remplaçant le DNS. Exemple : PS Rewired demande le mode Sockets en Wi-Fi (PCAP
   Switched sinon) et le DNS primaire `67.222.156.250` [V]. PCSX2 a une liste d'hôtes interne
   (`EthHosts` : `Url`, `Address`, `Enabled`) et un mode DNS `Internal` [V]. iBox pourrait donc rediriger les
   noms sans toucher aux réglages réseau du jeu [S, déduit des champs]. Le **LAN** (56 jeux System Link
   selon XLink Kai [V]) passe par XLink Kai, en PCAP Switched avec Npcap [V].
2. **Pilotage.** Les champs sont connus (`EthEnable`, `EthApi`, `InterceptDHCP`, `ModeDNS1`, `EthHosts`, `HddEnable`) [V].
   Les noms exacts des clés de l'ini sont dans `Config.cpp`, non lu [S]. La page de la ligne de commande était
   vide le jour de la lecture : options supposées `-batch`, `-fullscreen`, `-nogui`, `--` [S]. Le profil
   réseau se règle souvent dans le jeu lui-même, avec un test de connexion [V, guide PS Rewired]. iBox ne peut
   pas tout piloter.
3. **Réseau.** Serveurs tiers, rien à héberger. XLink Kai est un service tiers, avec un compte. Pas de relais iBox
   pertinent, sauf à réinventer XLink Kai [S].
4. **Steam Deck.** Flatpak `net.pcsx2.PCSX2` [S]. Le mode Sockets ne demande aucun droit. PCAP demande des
   capacités réseau sous Linux et Npcap sous Windows [S, V pour Npcap].
5. **Maturité, licence, risques.** GPL-3.0+ [V, en-tête de `Config.h`]. BIOS obligatoire [V, guide XLink Kai].
   Disque dur virtuel pour certains jeux [S]. Chaque serveur recréé couvre peu de jeux et peut fermer.
6. **Effort et valeur.** Moyen pour un « assistant serveurs recréés » (liste de jeux, DNS par jeu, hôtes). Valeur moyenne.
   Ce n'est pas un usage de salon : on y trouve des inconnus du monde entier, pas ses amis.

### 3.3 PPSSPP (PSP)

1. **Type.** Ad hoc, c'est-à-dire le Wi-Fi local de la PSP, redirigé par internet via un serveur PRO Adhoc [V].
   Mode infrastructure vers des serveurs recréés, configurés automatiquement depuis 1.19.3 [V]. **Relais**
   aemu_postoffice depuis 1.20.1 [V] (1.20.3 publiée le 03/03/2026 [V]). Jeux cités qui supportent le relais : la
   série Monster Hunter, la série Ridge Racer, Call of Duty: Road to Victory ; Syphon Filter corrigé en 1.20.1 [V].
2. **Pilotage.** `--appendconfig=FICHIER.ini` fusionne un fichier de réglages au lancement [V]. iBox peut donc
   écrire un ini temporaire : réseau activé, adresse du serveur ad hoc, relais, décalage de ports,
   pseudo. Les **noms des clés** ne sont pas documentés [S, à lire dans `Core/Config.cpp`]. Aucun clic n'est nécessaire dans
   l'émulateur. Les joueurs se retrouvent ensuite dans le menu multijoueur du jeu lui-même.
3. **Réseau.** Sans relais : pair à pair avec UPnP ou DMZ, port TCP 27312 pour le serveur PRO Adhoc,
   ports de jeu + décalage (10000 par défaut, identique chez tous) [V]. Avec relais : « does not require
   port-forwarding/UPnP/DMZ », le trafic passe d'abord par le serveur [V]. Tous les joueurs doivent avoir le même réglage de
   relais [V]. Il n'est **pas dit** que le relais masque les adresses [V : non trouvé]. Par construction, chacun ne parle qu'au
   serveur [S]. Serveurs publics : Games Nexus, CVN-Play, socom.cc, myneighborsushicat.com [V]. Le serveur
   aemu_postoffice est open source (GPL-3.0, ENet) et s'héberge soi-même [V]. Il demande un hébergeur UDP ou TCP
   brut : pas Render [S]. Piste : un service à part chez un hébergeur qui ouvre UDP, ou tunnel iBox (§5).
4. **Steam Deck.** Flatpak [S], aucun pilote réseau particulier.
5. **Maturité, licence, risques.** Projet très mûr. La même version de PPSSPP est conseillée chez tous [V]. Sur
   un serveur public, l'isolement est faible : des inconnus jouant au même jeu peuvent se voir [S]. Licence GPL-2.0+ [S].
   Pas de BIOS.
6. **Effort et valeur.** Petit avec un serveur public choisi par le joueur. Moyen avec un serveur à nous ou
   le tunnel iBox. Valeur haute (Monster Hunter Freedom Unite est un classique du jeu à plusieurs en ligne).

### 3.4 melonDS (DS)

1. **Type.** Deux instances sur la même machine : « currently unstable » [V]. LAN ajouté en 1.0 RC, avec la
   mention « don't hold your breath » [V]. Netplay dans la liste des choses à faire [V]. En ligne : point
   d'accès émulé (melonAP) [V]. Les wikis communautaires disent que Wiimmfi et WiiLink WFC marchent [V, source communautaire].
2. **Pilotage, réseau.** Rien d'utile à piloter pour des salons aujourd'hui. Il faut le BIOS et le firmware d'une vraie DS
   pour démarrer par le firmware [V].
3. **Licence.** GPL-3.0 [V]. Dernière version 1.1 [V].
4. **Effort et valeur.** Rien à faire maintenant. À revoir quand le LAN ou le netplay de melonDS sera stable.

### 3.5 Azahar (3DS)

1. **Type.** Jeu local sans fil simulé par une **salle** (room), un serveur que n'importe qui peut héberger [V].
   Serveur dédié `citra-room` (options `--room-name`, `--port`, `--max-members` 2 à 16, `--password`, `--ban-list-file`…) [V,
   page d'archive Citra de 2024]. Port par défaut **24872** (`DefaultRoomPort`) [V]. Le téléchargement
   local (Download Play, DLP) en LLE sert à certains jeux comme Mario Kart 7 [V]. Pas de Pretendo sans vraie console : une seule
   source, non officielle, l'affirme [S].
2. **Pilotage.** L'option `-m` / `--multiplayer` est lue puis **ignorée** par l'interface Qt (« not yet
   implemented for the Qt frontend ») [V]. Le joueur doit passer par « Multijoueur > Connexion
   directe ». iBox pourrait préremplir l'adresse et le pseudo dans la config Qt [S sur les clés].
3. **Réseau.** Topologie en étoile autour de la salle [S, d'après le fonctionnement décrit]. ENet en UDP [S]. Une salle
   hébergée chez l'hôte demande une redirection UDP. Notre propre serveur de salles demanderait un hébergeur UDP. Avec le tunnel
   iBox (§5), les invités se connectent à `127.0.0.1` et l'hôte lance la salle depuis Azahar [S].
   Le navigateur public dépend d'un service tiers : Azahar n'a pas d'annuaire officiel [S, presse].
4. **Steam Deck.** Flatpak recommandé et AppImage, dont une version Wayland [V].
5. **Maturité, licence, risques.** Version 2127.1 de fin novembre 2026 [V]. Passée de GPLv2+ à GPLv3+ en 2127.0 [V].
   Version identique à exiger par prudence [S].
6. **Effort et valeur.** Moyen une fois le tunnel fait, car il se réutilise tel quel. Valeur haute : échanges et combats
   Pokémon, Monster Hunter 4U et Generations.

### 3.6 xemu (Xbox)

1. **Type.** Trois modes réseau : NAT, tunnel UDP, pont (pcap) [V]. Le tunnel encapsule tout le trafic de la
   carte réseau émulée dans de l'UDP, vers une autre instance de xemu ou une vraie Xbox [V]. C'est le
   **System Link** (LAN) par internet. Le projet annonce des serveurs gratuits, sans en donner l'adresse (Discord) [V].
   **Insignia** remplace le Xbox Live d'origine, fonctionne avec xemu (après enregistrement depuis son assistant) [V],
   et revendique 43 jeux Xbox sur sa page d'accueil [V].
2. **Pilotage.** `-config_path <toml>`, `-dvd_path <iso>`, `-full-screen` [V]. Clés `net.enable`,
   `net.backend` (`nat`, `udp`, `pcap`), `net.udp.bind_addr` (défaut `0.0.0.0:9368`), `net.udp.remote_addr` [V].
   iBox peut lancer chaque joueur avec un toml qui pointe vers `127.0.0.1:<port iBox>`, sans aucun clic [S, déduit].
3. **Réseau.** Une seule adresse distante, donc point à point [V pour la clé]. À plus de deux, iBox doit jouer le
   **commutateur Ethernet** : il reçoit les trames de chaque xemu et les renvoie aux autres [S]. Insignia
   conseille de rediriger le port UDP 3074 [V].
4. **Steam Deck.** Flatpak `app.xemu.xemu` (disque dur à placer dans le dossier du Flatpak), AppImage [V].
5. **Maturité, licence, risques.** Version 0.8.140 [V]. Fichiers à fournir par le joueur : boot ROM MCPX, BIOS
   (une BIOS retail non modifiée ne lance pas de jeu), image de disque dur [V]. Licence GPL-2.0 [S].
6. **Effort et valeur.** Moyen une fois le tunnel fait. Valeur moyenne à haute (Halo en System Link, jusqu'à 16
   consoles [S]).

### 3.7 Xenia et Xenia Canary (Xbox 360)

1. **Type.** Le netplay n'est **pas** dans Xenia Canary : son README renvoie au fork d'AdrianCassar
   (« Experimental Netplay ») [V]. Ce fork émule le Xbox Live (sessions via un serveur Xenia Web Services) et
   le System Link, y compris par XLink Kai, avec UPnP [V]. La v6.0.0 annonce « over 500 games in some capacity » [V].
2. **Pilotage.** Clés de config : `network_mode` (hors ligne, System Link, Xbox Live), `api_address`, `upnp`,
   `bind_interface`, `friends_xuids` [V]. Elles s'écrivent avant le lancement [S].
3. **Réseau.** Xenia Web Services : API REST (NestJS) qui donne les adresses pour du **pair à pair**, avec Node
   et MongoDB, port 36000, licence MIT [V]. Il pourrait tourner sur Render avec une base externe [S]. Le
   trafic de jeu reste direct : les adresses sont visibles, donc incompatible avec un salon public sans tunnel [S].
4. **Steam Deck.** Le buildbot ne montre le netplay que sous Windows [V]. Le fork annonce des builds Linux [V]. La tenue sur
   Deck n'est pas éprouvée, et le matériel est juste pour la 360 [S].
5. **Maturité, licence, risques.** Fork d'un fork, expérimental, licence BSD 3 clauses pour Xenia [V]. Compatibilité très
   variable selon les jeux [V].
6. **Effort et valeur.** Gros pour une valeur moyenne. À surveiller, pas à entreprendre.

### 3.8 RPCS3 (PS3)

1. **Type.** **RPCN**, « a server that implements multiplayer functionality for RPCS3 » : salles,
   matchmaking, classements, stockage [V]. Ne marche pas avec une vraie PS3 [V]. Serveur officiel
   `np.rpcs3.net`, port 31313 [V]. Compte créé dans RPCS3 : nom, mot de passe, e-mail, puis jeton reçu par e-mail
   [V, guides communautaires]. Jeux cités dans la presse : Armored Core 4, Ridge Racer 7, Tekken 5 [V, PC Gamer].
2. **Pilotage.** `rpcn.yml` dans le dossier de config : `host`, `npid`, `password`, `token`, `hosts`,
   `ipv6_support` [V]. iBox ne doit **pas** manipuler ce mot de passe. Il peut vérifier qu'un compte est configuré et
   régler, jeu par jeu, « réseau connecté », « statut PSN : RPCN » et UPnP [V, guide Tekken ; S sur les clés].
   Ligne de commande `--no-gui` [S].
3. **Réseau.** Serveur RPCN tiers (AGPL-3.0, auto-hébergeable [V]). Le jeu passe en pair à pair : UPnP conseillé [V, guides]. Rien
   à héberger chez nous.
4. **Steam Deck.** AppImage et Flatpak [S]. Les jeux PS3 sont lourds pour le Deck [S].
5. **Risques.** Firmware PS3 à installer [S]. Le matchmaking a lieu dans le jeu : un salon iBox ne fait que réunir des amis
   (« rendez-vous sur RPCN dans tel jeu ») [S].
6. **Effort et valeur.** Petit (assistant et vérifications). Valeur moyenne.

### 3.9 Services recréés

- **Wiimmfi** (Wii, DS) : sous Dolphin, il faut patcher le jeu avec le Wiimmfi Patcher et importer la NAND d'une vraie console
  par « Import BootMii NAND Backup ». Délai de 7 jours, MEM1 limité à 32 Mo pour Mario Kart Wii [V]. État 2026 non
  vérifié : site inaccessible à la lecture.
- **WiiLink** : « open source replacement for Nintendo's servers for both WiiConnect24 and Nintendo Wi-Fi
  Connection » [V]. Dolphin intègre WiiLink pour **WiiConnect24** (clé `Core.EnableWiiLink`, désactivée par défaut, PR #11903
  fusionnée en 2023) [V]. Ce n'est pas le jeu en ligne (WFC). La prise en charge de WiiLink WFC par Dolphin et melonDS n'est pas vérifiée [S].
- **Insignia** (Xbox) : voir §3.6.
- **Serveurs PS2** (PS Rewired, obsrv.org pour Outbreak…) : voir §3.2.
- **Pretendo** (3DS, Wii U) : les pages officielles n'ont pas pu être lues. D'après une source tierce, il faut une vraie
  3DS reliée à Azahar par Artic Setup Tool [S]. Hors salons. Wii U (Cemu, au catalogue iBox) : hors du périmètre demandé.

Conclusion pour les services recréés : ce sont des **assistants de configuration**, pas des salons. On y joue
avec des inconnus sur des serveurs tiers. iBox peut aider à régler le DNS et les comptes, mais pas réunir des amis
dans une partie.

---

## 4. Ordre de chantier conseillé

1. **Tunnel de salon iBox** (socle commun, M). Sans lui, aucun moteur hors RetroArch ne respecte la règle
   du §17. Il sert ensuite à Dolphin, Azahar et xemu, puis éventuellement à PPSSPP.
2. **Dolphin, GameCube d'abord, Wii en « expérimental »** (M). Plus forte valeur et netplay le plus mûr. Le seul
   frein est la fenêtre de netplay à cliquer. En parallèle, proposer en amont l'argument héberger/rejoindre (#5697).
3. **PPSSPP** (P à M). Grâce à `--appendconfig`, presque rien à cliquer. Commencer par un serveur relais
   public choisi dans iBox, réservé aux salons entre amis. Passer ensuite par le tunnel ou un serveur à nous
   pour les salons publics.
4. **Azahar** (M). Réutilise le tunnel. Un clic côté invité tant que `--multiplayer` n'est pas branché dans l'interface Qt.
5. **xemu** (M). Tunnel + commutateur Ethernet dans iBox. Aucun clic dans l'émulateur.
6. **Assistants « serveurs recréés »** (P chacun) : RPCN (RPCS3), Insignia (xemu), PS Rewired et consorts (PCSX2).
   Ils passent hors salons, dans la fiche du jeu.
7. **À surveiller** : Xenia (fork netplay), melonDS (LAN et netplay), Wiimmfi et WiiLink pour Dolphin.

Profils à corriger dès maintenant (données seulement) : PSP, DS et 3DS ne sont pas « à un joueur ». Le
nouveau champ dirait « autre moteur prévu » plutôt que « non pris en charge ».

---

## 5. Le tunnel de salon iBox (prérequis)

Principe [S, à prototyper] : chaque émulateur parle à `127.0.0.1:<port local>`, comme la porte du §8.2
pour RetroArch. iBox transporte les datagrammes UDP jusqu'à l'iBox de l'hôte, qui les remet à
l'émulateur local de l'hôte. Pour l'émulateur, tout le monde est en local. Personne ne voit d'adresse.

Deux transports possibles :

| Transport | Pour | Contre |
|---|---|---|
| **WebSocket par iNetbox** (Render accepte les WebSocket [S]) | Aucune nouvelle infrastructure, adresses jamais révélées, marche derrière tous les NAT | TCP : un paquet perdu retarde les suivants ; trajet allongé par la région du serveur ; trafic sortant de Render à surveiller |
| **Canal de données WebRTC non fiable** (`str0m`, déjà dans le Remote Play [iBox]) | Vrai UDP, direct entre amis | Le pair à pair révèle les adresses : pour un salon public, il faut un TURN, en UDP, donc hors Render (TURN payant ou petit serveur) |

Recommandation : le **WebSocket d'abord**, pour tous les salons (amis, publics, privés). Le WebRTC direct
viendrait ensuite, seulement entre amis, si la latence l'exige. Le netplay de Dolphin n'envoie que les entrées des
manettes, quelques ko/s [S]. La synchronisation des sauvegardes au départ pèse quelques Mo [S]. Le trafic System Link de xemu est
plus lourd et reste à mesurer [S].

Côté iNetbox : une route `GET /v1/netplay/lobbies/:id/tunnel` (montée en WebSocket), réservée aux membres
du salon, qui ne fait que recopier les octets entre l'hôte et chaque invité. Mêmes limites que le reste
(durée de vie du salon, membres exclus coupés). Tramage minimal : identifiant d'invité + datagramme.

---

## 6. Esquisse d'intégration : Dolphin dans les salons existants

Tout ce qui suit est une proposition [S]. Rien n'est écrit.

**Données.** `netplay-profiles.json` passe en `v: 2` avec un champ `engine` par console :
`"gamecube": { "netplay": "ok", "engine": "dolphin", "maxPlayers": 4 }`,
`"wii": { "netplay": "discouraged", "engine": "dolphin", "maxPlayers": 4, "note": "Netplay Wii expérimental, Wiimotes émulées seulement." }`.

**Manifeste (§7.1), v2.**
```json
{ "v": 2, "engine": "dolphin", "os": "windows", "dolphin": "2512",
  "game": { "found": true, "fingerprint": { "gameId": "GM4E01", "revision": 0, "disc": 0, "size": 1459978240, "crc": null } },
  "status": "ready", "problem": null }
```
Empreinte : identifiant du disque (6 caractères), révision et numéro de disque, lus dans l'en-tête de
l'ISO. Pour les RVZ, GCZ et WIA, l'en-tête du disque est stocké dans le fichier [S]. Dolphin compare lui-même les jeux
à la connexion [S, `SyncIdentifier`]. iBox vérifie avant, pour un message clair.

**Règles (§7.3), nouvelles.** `DOLPHIN_MISSING` (bloquant, avec la touche « Installer Dolphin », déjà au
catalogue), `DOLPHIN_VERSION_DIFFERS` (**bloquant**, car Dolphin refuse [V]). iBox impose un même canal (version stable) sur
Windows et sur Flathub, `GAME_NOT_FOUND`, `GAME_DIFFERENT` (« vous avez la révision 1, Léa la révision 0 »).

**Ticket (§6), `v: 2`.** `engine: "dolphin"`, `dolphin: "2512"`, jeu, `tunnel: { "lobbyId", "token" }`, réglages
de l'hôte (`BufferSize`, sauvegardes). Jamais de `direct` hors amis, comme aujourd'hui (`DIRECT_FORBIDDEN`).

**Lancement.**
- Hôte : iBox ouvre le tunnel, puis lance Dolphin avec
  `-C Main.NetPlay.TraversalChoice=direct -C Main.NetPlay.HostPort=<port local> -C Main.NetPlay.Nickname=<pseudo> -C Main.NetPlay.UseUPNP=False`.
  Un bandeau iBox par-dessus indique : « Dans Dolphin : clic droit sur le jeu > Héberger une session NetPlay, puis Démarrer
  quand tout le monde est là ».
- Invité : iBox ouvre le tunnel sur un port local, puis lance Dolphin avec `-C Main.NetPlay.Address=127.0.0.1
  -C Main.NetPlay.ConnectPort=<port local> -C Main.NetPlay.Nickname=<pseudo>`. Il ne reste qu'à cliquer
  « Connecter ».
- Ces réglages ne sont pas enregistrés par Dolphin (couche ligne de commande) [V] : rien à remettre en état, contrairement
  à l'`appendconfig` de RetroArch.

**Suivi.** Phases `launched` et `playing` comme pour RetroArch. Le décompte des connexions vient du tunnel (qui
est connecté), affiché par `PUT …/connections`.

**Écrans.** Rien de nouveau dans l'onglet Salons. La carte montre l'icône de Dolphin, et « Créer un salon » propose les
jeux GameCube et Wii dont l'émulateur est Dolphin.

**Phase 2.** Proposer en amont `--netplay-host <port>` et `--netplay-join <adresse:port>` (demande #5697 ouverte). C'est la
seule façon d'avoir un parcours sans clic, utilisable à la manette sur le Deck. Maintenir un Dolphin patché pour Windows et
Linux coûterait trop cher.

**À éprouver.** Dolphin accepte-t-il plusieurs invités qui arrivent tous de `127.0.0.1` sur des ports différents (ENet distingue
adresse et port) [S] ? Quelle est la latence ajoutée par Render ? La fenêtre de netplay est-elle utilisable dans gamescope ?

---

## 7. Sources

Dolphin
- [Guide netplay officiel](https://dolphin-emu.org/docs/guides/netplay-guide/)
- [NetplaySettings.cpp (clés et valeurs par défaut)](https://github.com/dolphin-emu/dolphin/blob/master/Source/Core/Core/Config/NetplaySettings.cpp)
- [TraversalServer.cpp](https://github.com/dolphin-emu/dolphin/blob/master/Source/Core/Common/TraversalServer.cpp)
- [CommandLineParse.cpp](https://github.com/dolphin-emu/dolphin/blob/master/Source/Core/UICommon/CommandLineParse.cpp)
- [DolphinQt Main.cpp](https://github.com/dolphin-emu/dolphin/blob/master/Source/Core/DolphinQt/Main.cpp)
- [Demande #12573](https://bugs.dolphin-emu.org/issues/12573) et [demande #5697](https://bugs.dolphin-emu.org/issues/5697)
- [Wiki Dolphin : Wiimmfi](https://wiki.dolphin-emu.org/index.php?title=Wiimmfi)
- [PR #11903 (WiiLink pour WiiConnect24)](https://github.com/dolphin-emu/dolphin/pull/11903) et [MainSettings.cpp](https://github.com/dolphin-emu/dolphin/blob/master/Source/Core/Core/Config/MainSettings.cpp)

PPSSPP
- [Wiki : How to play multiplayer games with PPSSPP](https://github.com/hrydgard/ppsspp/wiki/How-to-play-multiplayer-games-with-PPSSPP)
- [Multijoueur, démarrage rapide](https://www.ppsspp.org/docs/multiplayer/quickstart)
- [Ad-Hoc Multiplayer](https://www.ppsspp.org/docs/multiplayer/how-to-play)
- [Réglages réseau](https://www.ppsspp.org/docs/settings/network)
- [Ligne de commande](https://www.ppsspp.org/docs/reference/command-line/)
- [Annonce 1.20](https://www.ppsspp.org/blog/1-20-release-announcement/)
- [Serveurs d'infrastructure](https://ppsspp.org/docs/multiplayer/infrastructure-servers)
- [aemu_postoffice](https://github.com/Kethen/aemu_postoffice)

melonDS
- [FAQ](https://melonds.kuribo64.net/faq.php), [dépôt et versions](https://github.com/melonDS-emu/melonDS/releases), [billet « Fun with custom WFC servers »](https://melonds.kuribo64.net/comments.php?id=58&last)

Azahar
- [Aide multijoueur (archive Citra)](https://citra.azahar-emu.org/help/feature/multiplayer/)
- [Dépôt](https://github.com/azahar-emu/azahar) et [versions](https://github.com/azahar-emu/azahar/releases)
- [citra_qt.cpp (options de lancement)](https://github.com/azahar-emu/azahar/blob/master/src/citra_qt/citra_qt.cpp)
- [room.h (port par défaut)](https://github.com/azahar-emu/azahar/blob/master/src/network/room.h)

xemu
- [Réseau](https://xemu.app/docs/networking/), [ligne de commande](https://xemu.app/docs/cli/), [fichiers requis](https://xemu.app/docs/required-files/), [téléchargement](https://xemu.app/docs/download/)
- [config_spec.yml](https://github.com/xemu-project/xemu/blob/master/config_spec.yml)
- [Insignia](https://insignia.live/), [guide de connexion](https://insignia.live/connect), [Wikipedia](https://en.wikipedia.org/wiki/Insignia_(Xbox))

Xenia
- [Xenia Canary](https://github.com/xenia-canary/xenia-canary), [fork netplay](https://github.com/AdrianCassar/xenia-canary) et [versions](https://github.com/AdrianCassar/xenia-canary/releases)
- [Xenia Web Services](https://github.com/AdrianCassar/Xenia-WebServices)
- [XLink Kai et Xenia](https://www.teamxlink.co.uk/wiki/Xenia_XLink_Kai_Setup)

RPCS3
- [Serveur RPCN](https://github.com/RipleyTom/rpcn) et [rpcn.cfg](https://github.com/RipleyTom/rpcn/blob/master/rpcn.cfg)
- [rpcn_config.cpp](https://github.com/RPCS3/rpcs3/blob/master/rpcs3/Emu/NP/rpcn_config.cpp)
- [Guide Tekken PS3 netplay (communautaire)](https://rentry.co/tekkenps3netplay)
- [PC Gamer : matchmaking RPCN](https://pcgamer.com/gaming-industry/the-playstation-3-emulator-now-supports-online-matchmaking-for-some-2000s-greats-including-armored-core-4-ridge-racer-7-and-tekken-5)

PCSX2
- [Config.h (DEV9)](https://github.com/PCSX2/pcsx2/blob/master/pcsx2/Config.h)
- [PS Rewired : réglage de PCSX2](https://psrewired.com/guides/pcsx2)
- [XLink Kai et PCSX2](https://www.teamxlink.co.uk/wiki/PCSX2_XLink_Kai_Setup)

Services recréés
- [WiiLink](https://wiilink.ca/), [wiki WiiLink WFC](https://wiilink.wiki.gg/wiki/WiiLink_WFC)
- [Gametechwiki : Nintendo Wi-Fi Connection](https://emulation.gametechwiki.com/index.php/Nintendo_Wi-Fi_Connection) (communautaire)

Pages non lisibles le 09/12/2026 (refus d'accès automatique) : wiki RPCS3, rpcs3.net/rpcn, wiimmfi.de,
pretendo.network, page « Online play » de gametechwiki, page réseau et page ligne de commande de pcsx2.net.
Les points qui en dépendent sont marqués [S].
