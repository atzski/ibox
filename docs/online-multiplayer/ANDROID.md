# Jeu en ligne depuis iBox Android : recherche et choix (10 décembre 2026)

Suite de `docs/ANDROID.md` §35 (jeu en ligne masqué sur Android). Ce document dit, émulateur par
émulateur, ce qu'iBox Android peut piloter **sans que le joueur ouvre un émulateur pour configurer**,
avec les sources lues. La mise en œuvre est décrite dans `docs/ANDROID.md` §40.

Règle du tri : une piste n'est retenue que si iBox peut tout faire seul (réglages, adresse,
connexion). Une piste qui demande au joueur de taper une adresse dans l'émulateur est notée
« assistée » et laissée de côté pour l'instant.

## 1. Résumé

| Émulateur Android | Ouvrir un salon | Rejoindre un salon | Contre un PC | État dans iBox |
|---|---|---|---|---|
| PPSSPP (autonome) | oui | oui | oui, même série de versions | **fait** (§40) |
| RetroArch 1.22.2 (publié) | possible (§3.2) | impossible | à régler (cœurs, §3.4) | prochaine étape |
| RetroArch nightly (après 1.22.2) | possible | possible par la commande `MENU` (§3.3) | à régler | à suivre, rien de publié |
| Azahar (3DS) | assisté | assisté | oui (salles Citra) | non retenu (§5) |
| Eden et autres ports Switch (LDN) | assisté | assisté | oui (salles yuzu) | non retenu (§6) |
| Dolphin Android | non | non | - | aucun jeu en ligne dans l'application |
| Flycast Android | DCNet seulement | - | - | hors salons iBox (§7) |
| M64Plus FZ | serveur payant (Pro) | assisté | non | non retenu (§7) |
| melonDS Android | non | non | - | pas de Wi-Fi en ligne (§7) |
| Frontend libretro embarqué dans iBox | - | - | - | écarté (§8) |

Conséquence pour atzski : **les salons PSP marchent depuis la Thor**, dans les deux sens, contre un
PC ou une autre console. Pour les consoles RetroArch, la console pourra bientôt ouvrir un salon que
les PC rejoignent (§3.2) ; rejoindre depuis la console attend RetroArch (§3.3 ou §3.5).

## 2. PPSSPP Android : tout est pilotable

### 2.1 Ce que dit le code

- `PpssppActivity.java` (master) lit l'extra `org.ppsspp.ppsspp.Args` (`ARGS_EXTRA_KEY`) et le passe,
  avec le chemin du jeu, comme ligne de commande à `NativeApp.init` ; `app-android.cpp` la découpe
  (`SplitCommandLine`) et la donne à `CommandLineOptions::Parse`, qui connaît `--appendconfig`
  (`Core/CmdLine.cpp`). L'extra existe déjà dans la 1.20.4 (`ARGS_EXTRA_KEY`, même nom).
- La lecture n'a lieu qu'à la création de l'activité (« Will only work if ppsspp started from
  Activity.onCreate() », commentaire dans `app-android.cpp`) : un PPSSPP resté ouvert en arrière-plan
  ne relit rien.
- PPSSPP 2.0 est sorti le 09/12/2026 (Windows et Android le même jour) ; la 1.20.4 le 16/05/2026.

### 2.2 Choix d'iBox

iBox n'utilise pas `--appendconfig` sur Android : le fichier passé devrait être lisible par PPSSPP,
qui n'a souvent que l'accès SAF à son dossier `PSP`. iBox écrit **directement** dans
`PSP/SYSTEM/ppsspp.ini` (dossier du stockage partagé, déjà trouvé et modifié par
`android_emu_config.rs` pour le bouton de validation), relève les lignes d'origine et les remet au
retour dans iBox, comme le PC (`ppsspp.rs`, `restore`). Les réglages sont ceux du PC : Wi-Fi émulé,
serveur ad hoc `127.0.0.1`, relais forcé, ni UPnP ni serveur intégré, pseudo et adresse MAC.

Le serveur ad hoc (`adhoc.rs`) et le tunnel (`psp_tunnel.rs`) tournent dans le processus d'iBox ;
pendant la partie, le service de premier plan « Partie en cours » (`IngameService.kt`, §17.1 et §36 de
`docs/ANDROID.md`) empêche Android de geler iBox. PPSSPP se connecte en TCP à `127.0.0.1:27312` et
`:27313` : deux applications Android peuvent se parler par la boucle locale.

Compatibilité : la règle du PC s'applique telle quelle (`ppsspp::evaluate`) : 1.20.1 au moins, même
série majeur.mineur chez tous. La version vient du `versionName` du paquet Android
(`org.ppsspp.ppsspp` ou `org.ppsspp.ppssppgold`), lu par le plugin (`installed`). Un PC en 2.0 et une
Thor en 1.20.4 sont refusés avec le message habituel (« même série »).

## 3. RetroArch Android

### 3.1 Version publiée (1.22.2, 20/11/2025) : pas d'invité

Relu sur master le 10/12/2026 (fichiers dans les sources ci-dessous) :

- `frontend/drivers/platform_unix.c` : l'application démarre sans ligne de commande ; les seuls
  extras utiles sont `ROM`, `LIBRETRO`, `CONFIGFILE` (plus ceux de l'environnement, `DATADIR`,
  `SDCARD`…). Rien pour `--connect`, `--port`, `--mitm-session`.
- `retroarch.c` : l'invité n'existe que si `--connect` a appelé
  `netplay_driver_ctl(RARCH_NETPLAY_CTL_ENABLE_CLIENT)` et rempli `connect_host` (ligne 9556). Sans
  cela, `CMD_EVENT_NETPLAY_INIT` ne démarre rien, même si `netplay_ip_address` (clé
  `settings->paths.netplay_server`, `configuration.c` ligne 2320) est rempli.
- `--appendconfig` n'existe que sur la ligne de commande : rien à passer autrement sur Android.
- Commandes réseau de la 1.22.2 : `NETPLAY_HOST_TOGGLE`, `NETPLAY_GAME_WATCH`, `NETPLAY_PLAYER_CHAT`,
  `NETPLAY_PING_TOGGLE`, `NETPLAY_FADE_CHAT_TOGGLE` ; aucune ne relie à une adresse.
- La construction Android active bien `HAVE_NETWORK_CMD`, `HAVE_NETPLAYDISCOVERY` et
  `HAVE_NETWORKING` (`pkg/android/phoenix-common/jni/Android.mk`, lignes 180 à 186).

### 3.2 Hôte sur Android : faisable avec la 1.22.2

iBox passe déjà `CONFIGFILE` = son propre fichier de lancement (`android_emu_config::prepare`,
`/storage/emulated/0/iBox/RetroArch/lancement.cfg`, qui inclut la configuration principale) et y ouvre
les commandes réseau sur le port 55355 pour le menu en jeu (§36). Il suffit d'y ajouter les clés de
l'hôte du PC (`launch::host_settings` : annonce publique coupée, relais de libretro coupé, mot de
passe, places) et `netplay_ip_port`, puis d'envoyer `NETPLAY_HOST_TOGGLE` en UDP à `127.0.0.1:55355`
quand `GET_STATUS` répond `PLAYING`. La porte d'iBox (`gate.rs`) se branche ensuite sur ce port comme
sur PC, et compte les connexions (pas besoin du journal de RetroArch pour savoir qui est entré).
Le crochet est prêt : `launcher::android::launch_with` accepte des clés RetroArch en plus
(`extra_keys`) et `android_emu_config::prepare_with` les écrit.

Fait le 10/12/2026 (`docs/ANDROID.md` §40.5). Le §3.4 est réglé du côté de la console, sans
toucher au PC : la console publie le cœur sous le nom des cœurs PC (racine sans `_android`) et sans
version de cœur, ce que `compat::evaluate` du PC accepte tel quel.

### 3.3 Version de développement (nightly) : la commande `MENU`

Depuis octobre 2026 (série « MCP », commits `22ee4699` du 24/10/2026 et suivants, dernier relu
`2648aa4c` du 01/12/2026), master a des commandes réseau bien plus riches, dont :

- `MENU <show|open|close|select|up|down|left|right|a|b|type> [index]` : pilote le menu de RetroArch
  et répond avec le titre, les entrées et la sélection ; `type <texte>` remplit le clavier ouvert et
  valide (`command.c`, `command_menu`, ligne 1627).
- `GET_STATUS`, `GET_LOG` (journal en mémoire), `GET_CONFIG_PARAM`, `LOAD_CONTENT`.

Un invité Android devient donc possible **sans modifier RetroArch** : iBox ouvre le menu,
choisit Jeu en ligne › Se connecter à un hôte, tape `adresse|port`, valide, puis lit `GET_LOG` pour
savoir si la connexion a pris. Les entrées étant lues dans la réponse (et non devinées à
l'aveugle), la langue de RetroArch ne bloque pas si iBox cherche l'entrée par son identifiant de menu.
Limite : rien de cela n'est dans une version publiée ; version.all affiche toujours 1.22.2. À
reprendre dès qu'une 1.23 sort (Android et PC à la même version, §3.4).

### 3.4 Android contre PC : réglages nécessaires

Repris de `docs/ANDROID.md` §35.5, toujours vrai :

- Fichier de cœur : `snes9x_libretro.dll` / `.so` / `snes9x_libretro_android.so`. Hôte Android :
  publié sous la racine PC (`netplay::android::ra_core_file`). Invité Android (plus tard) : chercher
  le cœur `<racine>_android.so`.
- Version du cœur : illisible sur Android (dossier privé de RetroArch). Hôte Android : pas de version
  publiée, `compat::evaluate` ne compare que quand les deux côtés en ont une.
- RetroArch : même version des deux côtés ; iBox Platforms installe l'APK du site (même numéro que le
  PC), pas celui du Play Store.
- `Os` du manifeste : Android publie `other` (iNetbox n'accepte que `windows`, `linux`, `other`).

### 3.5 Contribution en amont (la voie propre pour l'invité)

Petite modification à proposer à libretro : lire dans `platform_unix.c` des extras `NETPLAY`
(`host` ou `client`), `NETPLAY_HOST`, `NETPLAY_PORT`, `NETPLAY_MITM_SESSION`, `NETPLAY_NICK`, et les
traduire exactement comme les options `--host`, `--connect`, `--port`, `--mitm-session`, `--nick` de
`retroarch_parse_input_and_config`. Une quarantaine de lignes. À proposer par atzski (aucune
contribution envoyée depuis cette session). iBox n'aurait ensuite qu'à remplir l'intent.

### 3.5 bis Invité avec la 1.22.2 : la découverte LAN de RetroArch (piste retenue)

Lu dans `network/netplay/netplay_frontend.c` (tag v1.22.2, 10/12/2026) :

- Dans Jeu en ligne › Rafraîchir la liste des hôtes LAN, RetroArch envoie en UDP à
  `255.255.255.255:55435` 4 octets `RANQ` (`DISCOVERY_QUERY_MAGIC`, ordre réseau,
  `netplay_lan_ad_client_query`).
- Un hôte répond par un `struct ad_packet` : `RANS`, `content_crc`, `port` TCP, `has_password`
  (bits 1 et 2), puis les chaînes `nick`, `frontend`, `core`, `core_version`, `retroarch_version`,
  `content`, `subsystem_name`. Entiers en ordre réseau ; tailles des chaînes dans
  `netplay_defines.h`, à relire avant d'écrire le paquet.
- Le client (`netplay_lan_ad_client_response`) vérifie la taille exacte, le `RANS`, puis que
  l'adresse d'où vient la réponse est une adresse de réseau local (`ipv4_is_lan_address`). Il ne
  vérifie pas de version. L'hôte s'affiche avec son adresse source et le `port` du paquet.
- Le mot de passe n'est **pas** lu dans la configuration du client : RetroArch le demande dans une
  boîte de saisie (`handshake_password`), puis envoie `sha256("%08X" sel + saisie)`
  (`NETPLAY_CMD_PASSWORD`).

Plan pour l'invité Android, sans modifier RetroArch :

1. iBox ouvre le pont invité habituel (tunnel ou relais vers l'hôte) sur un port TCP local, écouté sur
   toutes les adresses.
2. iBox écoute `0.0.0.0:55435` en UDP pendant la partie. À chaque `RANQ`, il répond par un
   `ad_packet` qui porte le port du pont, le nom de l'hôte, le cœur et le jeu, envoyé depuis
   l'adresse Wi-Fi de la console (une adresse de réseau local, donc acceptée).
3. iBox lance RetroArch sur le jeu, comme l'hôte. Le joueur ouvre Jeu en ligne › Hôtes LAN et choisit
   la seule entrée, au nom du salon. Il reste une action dans le menu, guidée par une notification
   d'iBox.
4. Mot de passe : le pont lit le sel dans l'en-tête de l'hôte et remplace le hachage de
   `NETPLAY_CMD_PASSWORD` par celui du vrai mot de passe. Le joueur valide la boîte de saisie vide.
   Sinon, on retire le mot de passe pour ce seul invité (le port de l'hôte n'est joignable que par la
   porte, qui filtre déjà).

À vérifier avant d'écrire : la diffusion arrive-t-elle sur la socket d'iBox (même appareil, interface
Wi-Fi) ? Sans Wi-Fi, il n'y a pas d'adresse de réseau local. Que fait la boîte de saisie avec une ligne
vide ? Le menu affiche-t-il l'entrée sans rien vérifier du cœur ?

### 3.6 Forks

Aucun fork maintenu de RetroArch Android avec un invité par intent n'a été trouvé. `RetroidNetplay`
(GitHub, DukedDroid) automatise le netplay de RetroArch pour les consoles Retroid par des fichiers de
configuration et l'interface de RetroArch : même limite (pas d'invité sans action dans le menu).

## 4. Dolphin Android

Pas de jeu en ligne dans l'application Android (ni menu, ni arguments). GameCube et Wii restent
jouables en ligne depuis un PC ou un Steam Deck seulement. Une salle Dolphin vue depuis la Thor
affiche « Pas encore sur Android ».

## 5. Azahar Android (3DS)

- Salles multijoueur arrivées sur Android avec la série 2126 (candidate de juillet 2026) ; dernière
  version 2127.1 (29/11/2026).
- Code : `NetPlayManager.kt` appelle `netPlayJoinRoom` / `netPlayCreateRoom` (JNI, `multiplayer.cpp`)
  depuis une boîte de dialogue ; l'adresse et le port proposés viennent des `SharedPreferences`
  privées d'Azahar (`NetPlayRoomAddress`, `NetPlayRoomPort`, 24872 par défaut).
  `EmulationActivity.kt` ne lit aucun extra de salle.
- Donc : iBox peut héberger une salle compatible Citra (protocole des salles, côté iBox) mais ne peut
  pas faire entrer Azahar dedans sans que le joueur tape l'adresse. Retenu quand même pour l'invité
  (10/12/2026, `docs/ANDROID.md` §40.6) : la salle est sur le PC de l'hôte, iBox ouvre le pont, le
  joueur entre 127.0.0.1 et le port.

## 6. Eden et ports Switch (LDN)

Les salles LDN (héritées de yuzu) existent sur Android ; on y entre par Multijoueur › Connexion
directe (adresse, port, pseudo, mot de passe) dans l'application. Aucun extra d'intent documenté.
Invité assisté retenu comme pour Azahar (`docs/ANDROID.md` §40.6). La version du jeu doit être
la même chez tous.

## 7. Autres

- **Flycast Android** (relu le 10/12/2026 dans flyinghead/flycast, master) :
  - GGPO est compilé dans toutes les versions hors libretro, Android compris (`core/build.h` :
    `#define USE_GGPO`, sources ggpo sans exclusion Android dans `CMakeLists.txt`).
  - Réglages dans `emu.cfg`, section `[network]` : `GGPO`, `ActAsServer`, `server` (adresse de l'autre
    joueur, `hôte[:port]`), `EnableUPnP`. Port GGPO fixe 19713 (`ggpo.cpp`, `SERVER_PORT`).
  - Mais le dossier de Flycast Android est privé par défaut (`BaseGLActivity.getDefaultHomeDir` :
    `getExternalFilesDir`, donc `Android/data/<paquet>/files`). Le joueur peut le déplacer.
  - L'intent ne lit que la ROM (`ACTION_VIEW`, `getData`) : aucun extra de réglage, pas d'équivalent
    de `-config` du PC.
  - Piste : si le dossier de Flycast est dans le stockage partagé (à chercher comme celui
    d'Azahar), iBox écrit `[network]` dans `emu.cfg` et le remet au retour, comme `ppsspp.ini`.
    Sinon, rien à piloter. À vérifier sur la Thor : où est `emu.cfg` ?
- **M64Plus FZ** : netplay par UPnP, serveur réservé à la version Pro ; protocole à lui, pas
  compatible avec Mupen64Plus ou RetroArch sur PC.
- **melonDS Android** (rafaelvcaetano/melonDS-android) : « Local Multiplayer » est en tête des
  fonctions manquantes du README. La bibliothèque native contient `src/net/LAN.cpp`, mais
  l'application ne l'expose pas. Impossible tant que l'application ne l'ajoute pas.

## 8. Frontend libretro embarqué dans iBox : écarté

Évaluation honnête :

- Faire tourner des cœurs dans iBox est faisable (LibretroDroid, la bibliothèque de Lemuroid, le
  fait en Kotlin et C++), mais ce n'est que le début : vidéo, son, manettes, sauvegardes, succès,
  deux écrans, tout ce que RetroArch fait déjà.
- Le jeu en ligne contre un PC demande le **protocole de netplay de RetroArch** à l'identique
  (poignée de main, échanges d'entrées image par image, états sauvegardés, CRC, relais) :
  des milliers de lignes de C à suivre version par version, sans test possible contre l'existant
  autrement qu'en vrai.
- Coût : plusieurs semaines, pour un résultat que §3.3 (dès la 1.23) ou §3.5 donnent presque
  gratuitement.

## Sources (lues le 10/12/2026)

- RetroArch master : `frontend/drivers/platform_unix.c`, `retroarch.c`, `command.h`, `command.c`,
  `configuration.c`, `network/netplay/netplay_frontend.c`, `pkg/android/phoenix-common/jni/Android.mk`,
  `version.all` — https://github.com/libretro/RetroArch (historique de `command.h` :
  https://github.com/libretro/RetroArch/commits/master/command.h ; versions :
  https://github.com/libretro/RetroArch/releases).
- PPSSPP : `android/src/org/ppsspp/ppsspp/PpssppActivity.java`, `android/jni/app-android.cpp`,
  `Core/CmdLine.cpp`, `docs/command-line.md` (master et tag v1.20.4) — https://github.com/hrydgard/ppsspp ;
  versions : https://github.com/hrydgard/ppsspp/releases.
- Azahar : `src/android/app/src/main/java/org/citra/citra_emu/utils/NetPlayManager.kt`,
  `activities/EmulationActivity.kt` — https://github.com/azahar-emu/azahar ; versions :
  https://github.com/azahar-emu/azahar/releases ; annonce Android :
  https://androidauthority.com/azahar-3ds-emulator-multiplayer-android-3686723 ;
  https://citra.azahar-emu.org/help/feature/multiplayer/.
- Eden : https://git.minecraftlegacy.com/null/eden/src/branch/uma/docs/user/Multiplayer.md (copie du
  guide multijoueur) ; https://www.androidauthority.com/switch-emulator-eden-update-0-1-0-3635419.
- Flycast : https://androidauthority.com/flycast-dreamcast-online-multiplayer-3522538 ;
  https://wiki.gbl.gg/w/Help:Flycast_GGPO.
- M64Plus FZ : notes de version sur APKMirror,
  https://www.apkmirror.com/apk/francisco-zurita/mupen64plus-fz-n64-emulator/.
- RetroidNetplay : https://github.com/DukedDroid/RetroidNetplay.
