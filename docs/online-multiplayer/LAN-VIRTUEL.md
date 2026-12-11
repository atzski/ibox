# LAN virtuel des salons (étude et conception, §13 de `ONLINE-MULTIPLAYER.md`)

Rédigé le 09/12/2026. Statut : conception validée par atzski le 09/12/2026 ; **étape 1 écrite** (§8), pas encore essayée à deux PC ni déployée.
Marques : [V] vérifié dans une source ou dans le code d'iBox, [S] supposé, à confirmer en essai.

But : les membres d'un salon iBox partagent un réseau local virtuel, pour les jeux qui ne savent
jouer qu'en LAN. Deux familles très différentes se cachent derrière ce mot ; la conclusion de
l'étude est de les traiter séparément.

## 1. Cas d'usage réels

| Famille | Exemples | Ce qu'il faut |
|---|---|---|
| **Émulateurs à carte réseau émulée** | Dolphin : adaptateur haut débit GameCube (Mario Kart: Double Dash!! jusqu'à 8 consoles, Kirby Air Ride, 1080° Avalanche) ; xemu : System Link Xbox (Halo, 56 jeux, cf. étude §xemu) | Transporter des **trames Ethernet** que l'émulateur sait déjà envoyer à un programme local, sans pilote [V Dolphin, V xemu] |
| **Jeux PC en LAN** | Warcraft III, Age of Empires II (anciennes éditions), Diablo II, Minecraft Java (« Ouvrir au réseau local »), Unreal Tournament, Call of Duty 2/4, Halo CE PC | Une vraie **carte réseau virtuelle** dans Windows : le jeu ouvre ses sockets sur le système, iBox ne voit rien passer sans pilote |

Hors périmètre : PPSSPP ad hoc et Azahar ont leur propre serveur (session PPSSPP) ; les jeux PC
récents passent par Steam ou par une adresse IP saisie (le tunnel suffit) ; les jeux en IPX
(StarCraft d'origine, vieux DOS) demandent du niveau 2 sous Windows, abandonné (§5).

## 2. Approches étudiées

### 2.1 Commutateur Ethernet dans iBox, sans pilote (émulateurs) — **retenu, étape 1**

- **Dolphin**, mode « Broadband Adapter (XLink Kai) » [V, `XLINK_KAI_BBA.cpp`] : Dolphin envoie en
  UDP vers une adresse réglable `connect;<id>;dolphin;…`, attend `connected`, puis échange des
  trames Ethernet brutes précédées de `e;e;` ; il renvoie les `keepalive;` reçus ; `disconnect;<id>;`
  à l'arrêt. iBox joue ce « client XLink Kai » sur `127.0.0.1:<port>` : aucun logiciel tiers, aucun
  compte XLink Kai. Réglage par la couche `-C` déjà utilisée (`netplay/dolphin.rs`) [S sur les noms
  exacts : `Dolphin.Core.SerialPort1`, `Dolphin.Core.BBA_XLINK_IP`].
- **xemu**, mode « UDP Tunnel » [V, xemu.app/docs/networking] : trames Ethernet encapsulées en UDP
  vers une adresse distante (protocole l2tunnel) ; iBox se met en face sur `127.0.0.1` [S sur les
  clés `net.*` et sur « une trame par datagramme », à lire dans les sources]. xemu n'est pas encore
  dans iBox : vient après Dolphin.
- iBox est le **commutateur** : il apprend quelle adresse MAC est chez quel membre (comme un switch)
  et envoie chaque trame au bon membre, ou à tous pour une diffusion. Seules des trames d'émulateur
  circulent ; **le système de personne n'est touché**.
- Droits : **aucun**. Windows, Linux et Steam Deck (UDP local seulement, Flatpak compris).

### 2.2 Carte réseau virtuelle Wintun (jeux PC, Windows) — **possible, étape 2 à décider**

- Wintun (projet WireGuard) : pilote **de niveau 3** (paquets IPv4/IPv6, pas d'Ethernet) [V],
  Windows 7 à 11, x64, ARM64 [V]. Le `wintun.dll` signé se redistribue tel quel sous une licence
  plus permissive que la GPL 2 jointe à l'archive [V, texte exact à relire avant d'en embarquer un] ;
  interdit de renommer ou modifier le fichier ou le pilote [V]. C'est ce qu'utilise Tailscale.
- **Droits administrateur** : créer la carte installe un pilote, donc administrateur [S, quasi sûr :
  WireGuard, Tailscale et ZeroTier tournent tous en service SYSTEM]. Lancer iBox en administrateur
  est exclu (glisser-déposer, AppData, sécurité). Il faut donc **un petit service Windows « iBox LAN »**
  installé une fois avec l'invite UAC, qui crée la carte, la configure et échange les paquets avec
  iBox par un tube nommé réservé à l'utilisateur. Désinstallable depuis les réglages et avec iBox.
- Piège connu : Windows n'envoie la diffusion `255.255.255.255` que par une seule carte (celle de
  plus faible métrique) [S, constaté par Hamachi, ZeroTier, Radmin] ; le service baisse la métrique de
  la carte iBox pendant la partie seulement, sans toucher à la route par défaut.
- TAP-Windows6 (OpenVPN, niveau 2, aurait servi l'IPX) : GPL 2, pilote vieillissant, mêmes droits ;
  écarté au profit de Wintun. Npcap : licence qui interdit la redistribution sans contrat OEM, écarté.

### 2.3 Linux et Steam Deck

`/dev/net/tun` demande `CAP_NET_ADMIN` [V, noyau]. SteamOS a une racine en lecture seule, le Flatpak
n'a pas accès à TUN et le mode Jeu n'affiche aucune demande polkit [S]. **Pas de carte virtuelle sur
Steam Deck** ; l'étape 1 (émulateurs) y marche entièrement. Sur un Linux de bureau, un assistant avec
`setcap` serait possible plus tard ; pas prévu.

### 2.4 Relais de diffusion UDP sans pilote (jeux PC) — **écarté**

Idée : écouter les annonces UDP d'un jeu, les rejouer chez les autres depuis des adresses de bouclage
(`127.0.0.k`), et recopier les connexions. Écarté : beaucoup de jeux écrivent **leur propre adresse
IP dans l'annonce** et s'y connectent ensuite (adresse injoignable) ; il faudrait connaître les ports
de chaque jeu à l'avance ; on ne voit pas les diffusions envoyées sur la carte physique sans pilote
[S] ; résultat différent pour chaque jeu, impossible à promettre aux joueurs. Ce que cette idée
apporterait, la carte Wintun le fait proprement.

## 3. Adresses

- Étape 1 : aucune adresse IP ; les émulateurs choisissent leurs MAC et IP dans le jeu émulé. iBox
  refuse une trame dont la MAC source est déjà apprise chez un autre membre (usurpation).
- Étape 2 : un /24 par salon dans `10.209.0.0/16`, troisième octet tiré au hasard puis vérifié contre
  les routes de la machine (VPN d'entreprise, box en 10.x) ; hôte `.1`, invités dans l'ordre d'entrée.
  Plage annoncée dans le ticket signé (§6 du doc principal, champ `lan`). IPv6 désactivé sur la carte
  (pas de découverte automatique de Windows). Pas de DHCP : le service fixe l'adresse.

## 4. Transport

- Réutiliser le **tunnel WebSocket d'iNetbox** (`netplay/tunnel.rs`, route `/tunnel`) [V] : déjà
  réservé aux membres, adresses jamais révélées, marche derrière tous les NAT. Une trame Ethernet
  (1 514 octets) tient dans la limite de 4 Kio [V].
- Changement côté iNetbox (à déployer, **pas sans l'accord de atzski**) : aujourd'hui le tunnel est
  en étoile, les invités ne parlent qu'à l'hôte [V]. Pour un LAN, chaque trame passerait deux fois
  par Render (invité → hôte → invité). Proposé : mode `lan` de la même route, où la trame porte un
  **destinataire** (`[dest u8][trame]`, `0` = hôte, `255` = tous) et iNetbox la remet directement.
  L'apprentissage des MAC reste dans iBox (iNetbox ne lit rien d'autre que l'octet de destination).
  Route ouverte aux salons `engine: dolphin` avec `lan: true`, puis aux salons PC.
- Débit : plafond actuel 2 Mo/s par salon [V]. À mesurer sur Mario Kart: Double Dash!! à 4 et 8 [S :
  quelques dizaines de Ko/s par console]. Le coût de sortie de Render est le vrai risque : un
  compteur par salon est déjà en place, garder les journaux de volume (sans contenu).
- Latence : TCP par la région du serveur (perte = retard en chaîne). Acceptable pour les jeux à
  tolérance LAN-sur-Internet (MKDD se joue ainsi sur XLink Kai [S]) ; médiocre pour un FPS PC. La
  couche LAN est écrite derrière une interface « envoyer / recevoir une trame » pour passer plus tard
  sur le **transport direct str0m** (session « connexion directe ») sans rien changer d'autre.

## 5. Sécurité : seuls les membres, rien d'autre de l'ordinateur

- Étape 1 : rien à exposer ; seul le port UDP local de l'émulateur reçoit des trames, sur
  `127.0.0.1`. Tunnel réservé aux membres du salon, exclusion = coupure [V].
- Étape 2, règles du service (c'est la partie sensible) :
  1. Carte laissée en profil réseau **Public** (jamais « Privé » : cela ouvrirait le partage de
     fichiers, le Bureau à distance et la découverte réseau aux membres).
  2. **Filtre dans le service** : un paquet entrant n'est remis à Windows que s'il vise un port
     ouvert **par le jeu lancé par iBox** (arbre de processus, lu dans les tables TCP/UDP de
     Windows), ou s'il répond à une connexion sortante de ce jeu. Tout le reste (SMB 445, RPC 135,
     NetBIOS, 3389, mDNS, LLMNR, SSDP…) est jeté avant Windows.
  3. Règle de pare-feu Windows créée par le service pour l'exécutable du jeu, limitée à
     l'interface iBox, retirée à la fin.
  4. Carte active seulement pendant la partie ; service muet le reste du temps ; tube nommé avec ACL
     de l'utilisateur courant ; aucune commande du tube ne permet d'autre adresse ni d'autre route.
  5. Étape 2 réservée aux salons **amis et privés** au départ (pas aux salons publics d'inconnus).
- Rien dans les journaux : ni trame, ni adresse, ni pseudo associé à une MAC (même règle que §11).

## 6. Risques

- **Antivirus** : un service SYSTEM non signé qui installe un pilote réseau est le profil exact des
  faux positifs (BitDefender signale déjà les installeurs). Fort risque de plaintes tant que l'iBox
  n'est pas signé. Étape 1 : aucun risque de ce genre.
- Charge de support : pare-feu, conflits avec Hamachi, ZeroTier, Radmin ou un VPN, jeux qui prennent
  la première carte venue. Chaque jeu PC devrait être essayé à deux PC avant d'être annoncé.
- Coût de bande passante de Render si le LAN est très utilisé (étape 2 surtout).
- Latence par iNetbox pour les jeux rapides, tant que le transport direct n'existe pas.
- Dolphin : le mode XLink Kai doit être lu en vrai (essai à deux PC) ; noms des clés `-C` à
  confirmer.

## 7. Conclusion et découpage proposé

1. **Étape 1, raisonnable (M)** : commutateur Ethernet d'iBox pour Dolphin (adaptateur haut débit en
   mode XLink Kai), mode `lan` de la route `/tunnel` d'iNetbox. Pas de pilote, pas d'administrateur,
   Windows et Steam Deck. Profils : jeux GameCube LAN marqués `lan: true` (MKDD, Kirby Air Ride,
   1080°), salon jusqu'à 8. xemu suivra quand il sera dans iBox, avec le même commutateur.
2. **Étape 2, lourde (L à XL), à décider plus tard** : carte Wintun et service « iBox LAN » pour les
   jeux PC, Windows seulement. Faisable, mais je ne la recommande **pas maintenant** : administrateur,
   service SYSTEM non signé (antivirus), filtre de sécurité à écrire et éprouver, et latence TCP par
   iNetbox tant que le transport direct str0m n'est pas là. À reprendre après la signature du code
   et la connexion directe.
3. Écarté : relais de diffusion sans pilote (§2.4), TAP et Npcap (§2.2), LAN virtuel sur Steam Deck
   (§2.3).

## 8. Étape 1 telle qu'écrite (09/12/2026)

- **Choix de l'hôte** : fiche d'un jeu GameCube › Jouer en ligne › « Mode de jeu » (Netplay ou Réseau
  local), proposé seulement si le disque est dans `dolphinLan` de `netplay-profiles.json` (3 premiers
  caractères de l'identifiant, toutes régions : GM4 8 consoles, GKY 4, GTE 4 ; commande
  `netplay_lan_support`). Le salon prend autant de places que de consoles.
- **Où vit le choix** : `lan: true` dans le manifeste de l'hôte et dans le ticket signé. iNetbox en
  déduit le salon LAN (`lanOf`), sans nouveau champ de création ; liste des salons : `lan: true`.
- **iNetbox** (`netplay.ts`, à déployer, fonction `netplay-lan`) : WebSocket `GET /v1/netplay/lobbies/:id/lan`,
  membres seulement, salon LAN seulement (`NO_LAN` sinon). Message `hello` (mon numéro, membres déjà
  là), puis `open` et `close`. Trame `[destinataire][trame]`, 255 = tous les autres ; remise
  `[expéditeur][trame]`. Plafond de 2 Mo/s par salon, chaque destinataire compté.
- **iBox** (`src-tauri/src/netplay/lan.rs`) : client XLink Kai sur `127.0.0.1:34523` (port fixé par
  Dolphin ; pris : `LAN_PORT_BUSY`) et commutateur (apprentissage des MAC, diffusion, usurpation
  refusée, 1 024 adresses au plus). Dolphin est lancé sur le jeu (`-b -e`) avec `-C` :
  `Core.SerialPort1=10` (EthernetXLink), `Core.BBA_XLINK_IP=127.0.0.1`, `Core.BBA_XLINK_CHAT_OSD=False`,
  `Core.BBA_MAC=00:09:bf:…` tiré à chaque partie (vérifiés dans les sources de Dolphin ; la
  sérialisation entière de l'énumération reste à voir en vrai).
- **Partie** : l'hôte voit un membre « connecté » dès sa première trame ; l'invité passe « en jeu » à
  son premier échange, sans délai maximal (le mode LAN se choisit dans le jeu).
- **À faire en vrai** : essai à deux PC (Mario Kart: Double Dash!!, puis 3 ou 4 consoles), débit
  réel, déploiement d'iNetbox avec l'accord de atzski.
