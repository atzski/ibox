# iBox Online Multiplayer — conception de la première version (RetroArch)

Rédigé le 07/12/2026. Statut : **conception à valider**, aucun code écrit.

Online Multiplayer = chaque joueur fait tourner **sa propre copie** du jeu ; seules les entrées et
l'état du jeu circulent, jamais de vidéo (Remote Play, qui diffuse l'image de l'hôte, reste à part).
Décisions de départ (coffre, `Décisions.md`, 07/12/2026) : aucun trafic de jeu par les serveurs
d'iBox ; iNetbox ne porte que du léger (quelques Ko) ; première version = orchestration seulement,
pour RetroArch ; profils de jeu déclaratifs avec `max_players` ; Windows et Steam Deck d'abord.

## 1. Ce que RetroArch fait déjà (vérifié dans ses sources)

Sources lues : `retroarch.c`, `network/netplay/netplay_frontend.c`, `netplay_private.h`,
`netplay_protocol.h`, `config.def.h`, `tasks/task_content.c` aux étiquettes v1.9.0, v1.10.0,
v1.10.3, v1.14.0, v1.15.0, v1.16.0, v1.17.0, v1.19.1, v1.20.0, v1.21.0, v1.22.2 et `master`
(github.com/libretro/RetroArch, GPL : on reprend le protocole et les idées, jamais le code).
Documentation : docs.libretro.com/guides/netplay-faq et docs.libretro.com/development/retroarch/netplay.

### 1.1 Ligne de commande, version par version

| Option | Rôle | Versions |
|---|---|---|
| `-H`, `--host` | héberger (joueur 1) | 1.9.0 → master |
| `-C`, `--connect=HÔTE` | rejoindre | 1.9.0 → master |
| `--port=PORT` | port d'écoute (hôte) ou de l'hôte (client), 55435 par défaut | 1.9.0 → master |
| `--nick=NOM` | pseudo affiché dans les messages de RetroArch | 1.9.0 → master |
| `--check-frames=N` | fréquence des contrôles de synchronisation | 1.9.0 → master |
| `--mitm-session=ID` | rejoindre une session de relais | **1.17.0** → master (absent en 1.16.0) |
| `--stateless` | ancien mode sans état | ≤ 1.10.3, retiré en 1.14.0 |
| `--appendconfig=F` | réglages ajoutés par-dessus `retroarch.cfg` | 1.9.0 → master |
| `--log-file=F` (avec `--verbose`) | journal dans un fichier | 1.9.0 → master |

**Pas d'option pour le mot de passe, l'annonce publique, le relais ou le mode spectateur** : ces
réglages passent par `--appendconfig` (`netplay_password`, `netplay_public_announce`,
`netplay_use_mitm_server`, `netplay_mitm_server`, `netplay_start_as_spectator`,
`netplay_max_connections`, `netplay_nat_traversal`, `netplay_check_frames`). Rappel du piège déjà
rencontré (`docs/REMOTE-PLAY.md` §17) : RetroArch **réécrit les clés d'un appendconfig dans
`retroarch.cfg`** à la fermeture ; iBox doit relever et remettre ces clés après la partie.

### 1.2 Valeurs par défaut de la 1.22.2 qui comptent

`netplay_public_announce = true` (un hôte est **publié dans le salon public** de lobby.libretro.com
par défaut), `netplay_use_mitm_server = false`, `netplay_mitm_server = "nyc"`,
`netplay_nat_traversal = false`, `netplay_check_frames = 600`, `netplay_max_connections = 3`,
`netplay_start_as_spectator = false`, `netplay_allow_pausing = false`. Maximum : 16 manettes,
32 connexions (`MAX_INPUT_DEVICES`, `MAX_CLIENTS`). Le jeu en réseau passe en **TCP**.

### 1.3 Ce que RetroArch vérifie à la connexion (`netplay_handshake_*`)

| Différence | Réaction de RetroArch 1.22.2 |
|---|---|
| Nom du cœur (`library_name`) | **refus** (« Different cores », la connexion est coupée) |
| Plateforme ou boutisme, pour les cœurs qui le déclarent | **refus** |
| Version du cœur (`library_version`) | avertissement seulement |
| Version de RetroArch (empreinte de l'implémentation) | avertissement seulement |
| CRC du contenu | **avertissement seulement** (« Content CRC32s differ »), la partie démarre |
| Mot de passe faux ou absent (si l'hôte en a un) | refus |

Conclusion : RetroArch ne protège que du mauvais cœur. Un jeu différent ou un cœur d'une autre
version démarre quand même et se désynchronise : **la vérification d'avant-partie est à iBox**.

### 1.4 Le CRC de RetroArch (`task_content.c`, `content_get_crc`)

- Contenu chargé en mémoire depuis une archive, ou après un patch automatique (`.ips`, `.bps`,
  `.ups` à côté du jeu) : CRC32 **des données décompressées ou patchées**.
- Sinon : CRC32 des **64 premiers Mio** du fichier passé à RetroArch (pour un `.cue` ou un `.m3u`,
  c'est donc le CRC du petit fichier texte, pas des pistes).
- Contenu de type « média » : CRC = 0, pas de contrôle.

### 1.5 Désynchronisation

Tous les `check_frames` (600 par défaut), l'hôte envoie le CRC de l'état sauvegardé ; un client qui
diffère redemande un état complet (resynchronisation automatique). Si le tout premier contrôle
diffère, RetroArch suppose que le cœur ne produit pas d'états stables et **coupe les contrôles**.
Un nouveau venu reçoit l'état de l'hôte : on peut rejoindre une partie en cours.

### 1.6 Relais public (MITM, « tunnel »)

Serveurs : `nyc`, `madrid`, `saopaulo`, `singapore` (1.22.2 et master), plus `custom`. L'adresse
réelle vient de `https://lobby.libretro.com/tunnel?name=madrid` (réponse du 07/12/2026 :
`tunnel_addr=europe-west1.relay.retroarch.com`, `tunnel_port=55435`). Protocole (TCP) : l'hôte
envoie `RATS` + 12 octets nuls et reçoit `RATS` + 12 octets d'identifiant de session ; le serveur
lui signale chaque client par `RATL` + identifiant de lien ; l'hôte ouvre alors une nouvelle
connexion au relais, demande l'adresse du client (`RATA`) et envoie l'identifiant de lien ; il
répond aux `RATP` (ping). Le client, lui, se connecte au relais et envoie `RATS` + identifiant de
session. **L'identifiant n'est jamais écrit dans le journal** : RetroArch ne le transmet qu'à
lobby.libretro.com, par l'annonce publique. Plusieurs retours (forum libretro, wiki Batocera) disent
ces relais parfois indisponibles.

### 1.7 Le salon public de RetroArch

`https://lobby.libretro.com/list` (lu le 07/12/2026) publie pour chaque salle : pseudo, pays,
jeu, CRC, cœur et sa version, version de RetroArch, système, **adresse IP publique de l'hôte**,
port, identifiant de session de relais, présence d'un mot de passe.

## 2. Ce que font les meilleurs (idées retenues)

| Qui | Idée retenue | Source |
|---|---|---|
| Fightcade | défi lancé depuis la liste des joueurs, l'émulateur et le bon jeu se lancent seuls des deux côtés ; un seul bouton | en.wikipedia.org/wiki/Fightcade, emulation.gametechwiki.com/index.php/Fightcade |
| Fightcade | « Test game » : vérifier seul que le jeu démarre avant de défier | même source |
| RetroBat | statut par jeu : même ROM, ROM différente, version inconnue, cœur absent ; indexation par CRC | wiki.retrobat.org/advanced-features/netplay |
| Batocera | jeux grisés quand le cœur ou la version du jeu diffère | wiki.batocera.org/netplay |
| Salons Steam | le salon est un objet éphémère côté serveur, seul le propriétaire écrit ses données, détruit quand il est vide ; invitation par la liste d'amis ; lancement direct dans le salon (`+connect_lobby`) | partner.steamgames.com/doc/features/multiplayer/matchmaking |
| Parsec | rejoindre un ami d'un clic depuis sa liste d'amis, l'hôte garde la main sur les droits | support.parsec.app (Hosting and Permissions) |

Ce qu'aucun d'eux ne fait et que nous pouvons faire : **prendre le fichier et le cœur qui
correspondent à ceux de l'hôte** dans la bibliothèque de l'invité, et **choisir seul entre
connexion directe et relais** sans que personne ne règle un port.

## 3. Vue d'ensemble

```
 iBox hôte ──────── iNetbox (salon, invitations, ticket signé : quelques Ko) ──────── iBox invités
    │                                                                                    │
    │ lance                                                                       lance  │
 RetroArch hôte  ◄── 127.0.0.1 ──  Porte iBox (hôte) ◄══ TCP direct (UPnP, IPv6, LAN) ══ RetroArch invité
  (--host, port local)                       ▲                                           │
                                             ╚══ relais public libretro (RATS/RATL) ◄════╝ (--mitm-session)
```

Le trafic de jeu va de RetroArch à RetroArch, directement ou par le relais public de libretro.
iNetbox ne voit que le salon. La **porte** est un petit composant Rust de l'hôte : elle reçoit
les connexions de l'extérieur (directes ou relayées) et les recopie vers le RetroArch local.

## 4. Flux complet

### 4.1 Créer le salon (hôte)
1. Fiche d'un jeu dont l'émulateur est RetroArch › **Jouer en ligne**. Bouton masqué si le profil
   du jeu dit « netplay impossible » (§7.3) ; avertissement si « déconseillé ».
2. iBox calcule le **manifeste** de l'hôte (§7) : RetroArch et sa version, fichier du cœur et sa
   version, empreinte du jeu. Problème bloquant chez l'hôte (cœur absent…) : message, pas de salon.
3. `POST /v1/netplay/lobbies` → identifiant du salon. Le salon s'ouvre (écran §9.2).

### 4.2 Inviter
4. **Inviter des amis** : liste des amis en ligne ; `POST …/invites`. L'invité reçoit une
   notification (même canal que les invitations existantes, relevé toutes les 10 s, ou tout de
   suite si iBox est au premier plan sur l'écran Amis) : « Léa vous invite à jouer à Super Bomberman
   en ligne » › Rejoindre / Refuser.

### 4.3 Vérifier la compatibilité (chez chaque invité, sans rien télécharger)
5. **Rejoindre** : iBox cherche dans la bibliothèque de l'invité le fichier dont l'empreinte est
   celle de l'hôte (§7.2), vérifie RetroArch et le **cœur de l'hôte** (même fichier de cœur, même
   s'il n'est pas celui que l'invité utilise d'habitude), puis publie son manifeste avec un statut :
   `ready` ou un code de problème (§10). Le salon montre ce statut à tous, en direct (long-poll).
6. Problème réparable sur place : bouton à côté du message (« Choisir le fichier du jeu… » avec
   contrôle de l'empreinte, « Mettre à jour RetroArch » par le téléchargement déjà présent dans
   iBox, « Installer le cœur » plus tard, §13).

### 4.4 Lancer
7. L'hôte appuie sur **Lancer** (actif dès qu'un invité est prêt ; les invités non prêts restent
   dans le salon et pourront entrer en cours de partie).
8. Hôte, en parallèle (2,5 s au plus) : port TCP choisi au hasard pour la porte, ouverture UPnP
   (code existant `remote_play/transport/portmap.rs`, étendu au TCP), adresses IPv4 publique et
   IPv6 globale, adresse locale ; **session de relais** ouverte par la porte sur le serveur le plus
   proche (temps de connexion TCP mesuré aux 4 relais, une fois par jour, mis en cache).
9. Hôte : RetroArch démarre en hôte, porte écoutée en local seulement (§8.1). La porte attend que
   RetroArch écoute (connexion locale réussie, 20 s au plus), puis iBox publie le **ticket signé**
   (§6) : `POST …/start`.
10. Chaque invité vérifie la signature du ticket (clé d'appareil de l'hôte, épinglée, §11), puis
    **sonde** la porte en direct : toutes les adresses du ticket en parallèle, 2 s au plus, message
    `IBXP` + jeton de sondage (§8.2). La première réponse valide gagne (réseau local d'abord).
    Aucune réponse : relais. Les deux échouent : message clair (§10), RetroArch n'est pas lancé.
11. Invité : RetroArch démarre avec le cœur et le fichier trouvés, `--connect` vers l'adresse
    retenue ou vers le relais avec `--mitm-session`. Statut publié : `launched`, puis `connected`
    quand la porte de l'hôte voit la connexion (l'hôte le publie pour tous).

### 4.5 Pendant la partie
12. RetroArch gère tout : entrées, retour en arrière, resynchronisation. iBox suit les processus,
    la porte (connexions ouvertes et fermées) et le journal de RetroArch (§8.4).
13. Un invité qui arrive après le lancement suit les étapes 5, 10 et 11 : RetroArch hôte lui
    envoie l'état en cours, il entre dans la partie.

### 4.6 Fin
14. L'hôte quitte le jeu : iBox ferme la porte, le port UPnP et la session de relais, publie
    `DELETE /v1/netplay/lobbies/:id` ; les invités voient « Léa a terminé la partie ». Leur
    RetroArch continue seul (comportement de RetroArch) : iBox propose « Quitter le jeu ».
15. Un invité quitte : son RetroArch se ferme, `DELETE …/members/me`, la place se libère.
16. Clés de `retroarch.cfg` remises comme avant la partie, des deux côtés (§8.3).

### 4.7 Reconnexion
17. Invité coupé (réseau, plantage de RetroArch) : le salon reste ouvert, le ticket aussi. iBox
    propose **Revenir dans la partie** : nouvelle sonde, nouveau lancement, RetroArch hôte renvoie
    l'état. Pas de reconnexion à chaud dans un RetroArch encore ouvert en v1 (aucune commande
    fiable pour cela dans RetroArch).
18. Hôte coupé : la partie est finie pour tous (l'état vit chez l'hôte) ; le salon repasse en
    attente, l'hôte peut relancer.
19. iNetbox redémarre (salons en mémoire) : la partie en cours continue (elle ne passe pas par
    lui) ; seules les arrivées sont impossibles. iBox affiche « Salon perdu, la partie continue ».

## 5. Messages iNetbox (nouvelles routes, rien de modifié)

Module `services/inetbox/src/netplay.ts`, **en mémoire** (aucune table, aucune migration, comme la
boîte aux lettres du Remote Play) ; motifs repris de `remoteplay.ts` : fenêtres de limite,
long-poll de 25 s au plus, un seul long-poll par membre, purge toutes les 15 s, réponses 404 qui ne
révèlent rien. Amitié acceptée et absence de blocage exigées à chaque invitation et entrée.

| Route | Qui | Corps (borne) | Effet |
|---|---|---|---|
| `POST /v1/netplay/lobbies` | hôte | jeu (console, titre), `maxPlayers` 2–16, manifeste (≤ 1 Ko) | crée le salon (un seul par hôte, le nouveau remplace l'ancien) |
| `GET /v1/netplay/lobbies/:id?since=REV&wait=25` | membres | — | état du salon (≤ 8 Ko) dès que `rev` change |
| `POST /v1/netplay/lobbies/:id/invites` | hôte | `friendId` | invitation (30 min, 3 par ami/min, 10 par compte/10 min) |
| `GET /v1/netplay/invites` | tous | — | invitations reçues valables |
| `DELETE /v1/netplay/invites/:id` | invité | — | refus |
| `POST /v1/netplay/lobbies/:id/join` | invité invité | manifeste (≤ 1 Ko) | entre (refusé si plein : `LOBBY_FULL`) |
| `PUT /v1/netplay/lobbies/:id/me` | membre | manifeste et/ou phase (`ready`, `probing`, `launched`, `playing`, `failed` + code) | met à jour sa ligne |
| `POST /v1/netplay/lobbies/:id/start` | hôte | ticket signé (≤ 4 Ko) | état `playing`, ticket visible des membres seulement |
| `PUT /v1/netplay/lobbies/:id/connections` | hôte | liste des membres connectés vus par la porte | affichage commun |
| `DELETE /v1/netplay/lobbies/:id/members/:accountId` | hôte, ou soi (`me`) | — | exclure, ou partir |
| `DELETE /v1/netplay/lobbies/:id` | hôte | — | fin du salon |

Durées : salon sans long-poll de l'hôte pendant 2 min → fermé ; durée de vie maximale 6 h ;
membre sans long-poll pendant 2 min → retiré. Plafond global de salons (5 000) comme
`RP.maxSessions`. Annonce de capacité dans `/health` : `netplay-lobby`. Ancien iBox : routes
ignorées, rien ne change. Volume : une partie = quelques dizaines de requêtes de moins de 8 Ko.

### 5.1 Contrat exact des réponses

Erreurs : `{ "error": { "code", "message" } }`. Salon absent, fermé ou dont on n'est pas membre :
404. Formes : `docs/online-multiplayer/fixtures/`.
- `POST /lobbies` `{ game, maxPlayers, manifest }` → 201 `LobbyState` (hôte premier membre, `play`).
- `GET /lobbies/:id?since=REV&wait=S` → 200 `LobbyState` dès que `rev > since`, sinon au bout de `wait`.
- `POST /lobbies/:id/invites` `{ friendId }` → 201 `{ id }`. `GET /invites` → `{ items: Invite[] }`.
  `DELETE /invites/:id` → 204.
- `POST /lobbies/:id/join` `{ manifest: Manifest | null, role }` → 200 `LobbyState` (`null` : vérification
  en cours, l'invité ne connaît le manifeste de l'hôte qu'une fois entré) ; invitation valable (consommée)
  ou déjà membre ; 409 `LOBBY_FULL` si les joueurs `play` sont déjà `maxPlayers` (spectateurs à part,
  8 au plus).
- `PUT /lobbies/:id/me` `{ manifest?, role?, phase?, problem? }` → 200 `LobbyState`.
- `POST /lobbies/:id/start` (hôte) `{ ticket }` → 200, `state = playing` ; un nouveau `start` remplace
  le ticket. `POST /lobbies/:id/stop` (hôte) → 200, `state = waiting`, ticket retiré.
- `PUT /lobbies/:id/connections` (hôte) `{ connected: [accountId] }` → 200.
- `DELETE /lobbies/:id/members/:accountId|me` → 204. `DELETE /lobbies/:id` (hôte) → 204.

## 6. Ticket de session

Écrit par l'iBox hôte, signé avec sa **clé d'appareil Ed25519** (celle du Remote Play, coffre
Windows, déclarée par `POST /v1/remote-play/devices`), opaque pour le serveur hormis sa taille.

```json
{
  "v": 1,
  "kind": "ibox-netplay-ticket",
  "lobbyId": "uuid",
  "hostAccountId": "uuid",
  "hostDeviceId": "uuid",
  "issuedAt": 1765140000000,
  "expiresAt": 1765161600000,
  "game": { "platformId": "snes", "title": "Super Bomberman", "fingerprint": { "crc": "1A2B3C4D", "size": 1048576, "data": null, "patch": null } },
  "core": { "file": "snes9x_libretro", "name": "Snes9x", "version": "1.62.3" },
  "retroarch": "1.22.2",
  "maxPlayers": 4,
  "password": "base64url, 18 octets aléatoires",
  "probeToken": "base64url, 16 octets aléatoires",
  "direct": ["192.168.1.20:51734", "[2a01:e0a::1]:51734", "88.12.34.56:51734"],
  "relay": { "server": "madrid", "addr": "europe-west1.relay.retroarch.com", "port": 55435, "session": "base64 de 12 octets" }
}
```

Enveloppe : `{ "body": "<JSON ci-dessus>", "signature": "<Ed25519 base64url>" }`, même
vérification que le Remote Play (`online::sides`) : expéditeur = compte de l'hôte, appareil actif
de ce compte, signature vérifiée **avant** l'épinglage TOFU, clé changée = refus (`KEY_CHANGED`).
`direct` peut être vide (pas d'UPnP, pas d'IPv6), `relay` peut être nul (relais indisponible) ;
les deux absents = l'hôte ne lance pas, message `NO_ROUTE`.

## 7. Compatibilité

### 7.1 Manifeste (publié par chaque membre)

```json
{ "v": 1, "os": "windows", "retroarch": "1.22.2",
  "core": { "file": "snes9x_libretro", "version": "1.62.3", "installed": true },
  "game": { "found": true, "fingerprint": { "crc": "1A2B3C4D", "size": 1048576, "data": null, "patch": null } },
  "status": "ready", "problem": null }
```

Rien d'autre (aucun chemin, aucun nom de fichier local, aucune liste de bibliothèque).

### 7.2 Empreinte du jeu : alignée sur RetroArch, pas de BLAKE3

- `crc` = **le CRC que RetroArch calculera** (§1.4) : archive `.zip`, CRC du premier fichier lu
  dans le répertoire central (aucune décompression) ; `.7z`, CRC stocké dans l'en-tête ; fichier
  simple, CRC32 des 64 premiers Mio.
- `size` = taille des données (décompressées pour une archive).
- `data` = pour `.cue`, `.gdi`, `.m3u` (où le CRC de RetroArch ne voit que du texte) : CRC32 des
  64 premiers Mio du premier fichier de données référencé (premier disque pour `.m3u`).
- `patch` = CRC32 du patch `.ips`/`.bps`/`.ups` posé à côté du jeu, s'il y en a un (RetroArch
  l'applique tout seul, donc deux joueurs au même fichier mais patch différent se désynchronisent).
- Calcul **à la demande** (création du salon, recherche chez l'invité), mis en cache dans la base
  avec taille et date de modification ; recalcul si l'une change.
- Recherche chez l'invité : même console, puis même `size`, puis CRC des seuls candidats ; repli
  sur les autres fichiers de la console si aucun candidat de même taille (archives). En pratique :
  quelques fichiers lus, moins d'une seconde pour une cartouche, quelques secondes pour un disque.
- Égalité exigée sur tous les champs non nuls. Bonus : le CRC est celui des fichiers DAT No-Intro
  (déjà lus par `metadata/libretro_meta.rs`), on peut nommer la version exacte du jeu dans le
  message (« vous avez la version Europe, Léa la version USA »).

### 7.3 Règles

| Vérification | Bloquant ? | Message (§10) |
|---|---|---|
| RetroArch configuré dans iBox | oui | `RA_MISSING` |
| RetroArch ≥ 1.17.0 (relais) | oui | `RA_TOO_OLD` |
| Fichier du cœur de l'hôte présent | oui | `CORE_MISSING` |
| Jeu de même empreinte trouvé | oui | `GAME_NOT_FOUND` ou `GAME_DIFFERENT` |
| Profil du jeu : netplay impossible | oui | `NETPLAY_UNSUPPORTED` |
| Salon plein (`maxPlayers`) | oui | `LOBBY_FULL` |
| Version du cœur différente (fichier `.info`, `display_version`) | non, avertissement, l'hôte peut lancer | `CORE_VERSION_DIFFERS` |
| Version de RetroArch différente | non, avertissement | `RA_VERSION_DIFFERS` |
| Profil du jeu : netplay déconseillé | non, avertissement | `NETPLAY_DISCOURAGED` |

Les versions différentes ne bloquent pas : RetroArch lui-même les accepte, et bloquer forcerait les
amis à des mises à jour synchronisées pour des parties qui marchent souvent. L'avertissement dit
le risque (« des décalages peuvent apparaître ») et la resynchronisation de RetroArch le limite.

### 7.4 Profils de jeu (données seulement)

Fichier `src-tauri/resources/netplay-profiles.json`, livré avec iBox (même confiance que
l'application). Clés : par console (`netplay: ok|discouraged|unsupported`, `maxPlayers`, cœurs
conseillés) et par jeu, désigné par son CRC (`maxPlayers`, `netplay`, note). Valeurs de départ
tirées de la FAQ libretro (GB/GBC/GBA/PSP non pris en charge sauf exceptions ; PSX, N64,
Dreamcast déconseillés pour les performances). Format prévu pour une diffusion ultérieure par
iNetbox avec signature Ed25519 d'une clé de publication hors ligne ; pas en v1.

### 7.5 Profils signés servis par iNetbox (après la v1, 09/12/2026)

But : corriger un profil (jeu qui se désynchronise, nombre de joueurs faux, cœur conseillé) sans
publier un nouvel iBox. Données seulement, jamais de code : le fichier a exactement la forme de
`netplay-profiles.json` (§7.4) et passe par les mêmes règles (`profiles::validate`).

**Format.** `GET /v1/netplay/profiles` (route publique, sans compte) rend l'enveloppe
`{ "format": 1, "body": "<texte JSON des profils>", "signature": "<Ed25519, base64url>" }`. La
signature porte sur `ibox-netplay-profiles/1` + saut de ligne + `body` (préfixe propre : elle ne vaut
pour rien d'autre). `body` contient `v` (format des données, 1) et `version`, numéro de
publication entier et croissant ; le fichier embarqué a le sien (`"version": 1` aujourd'hui).
iNetbox lit `services/inetbox/netplay-profiles.signed.json` au démarrage et le sert tel quel
(`Cache-Control: public, max-age=3600`, ETag) ; absent : 404 `NOT_FOUND`. Si la variable
`NETPLAY_PROFILES_KEYS` (clés **publiques**, séparées par des virgules) est réglée sur Render, le
serveur refuse aussi un fichier mal signé (404, journal `netplay_profiles`).

**Chez iBox** (`src-tauri/src/netplay/signed_profiles.rs`). Au démarrage, en arrière-plan : reprise
du cache `netplay-profiles.signed.json` du dossier des données (revérifié), puis demande à
iNetbox après 30 s et toutes les 12 h. Un fichier n'est pris que si : la signature vient d'une clé
de `PUBLISHER_KEYS` ; le contenu est valide ; `version` dépasse celle en place (embarquée ou en
cache). Il est alors écrit dans le cache et remplace les profils pour toute la session. Sinon
(réseau absent, 404, signature fausse ou absente, format inconnu, version pas plus récente) les
profils en place restent : cache valide, sinon embarqués. Un cache devenu invalide (iBox plus
récent avec un embarqué plus neuf, fichier abîmé) est effacé. Si `PUBLISHER_KEYS` était vide,
iBox ne demanderait rien. Clé de publication créée le 09/12/2026 : clé publique
`5HlELsGVymYp3GmVxRB_tqGh_VUE6WNgXMKyJCanufU`, clé privée
`Documents\iBox-sauvegarde\signature\ibox-netplay-profiles.key` sur le PC de atzski. Dans un build
de développement seulement, `IBOX_NETPLAY_PROFILES_KEY=<clé publique de test>` ajoute une clé.

**Mode d'emploi (atzski).**
1. Une seule fois (fait le 09/12/2026), créer la clé de publication hors du dépôt et hors du coffre, par exemple
   `node scripts/netplay-profiles.mjs keygen "%USERPROFILE%\Documents\iBox-sauvegarde\signature"`
   (écrit `ibox-netplay-profiles.key`, refuse d'écraser, refuse le dépôt et le coffre). Recopier la
   clé publique affichée dans `PUBLISHER_KEYS` (`signed_profiles.rs`) : elle n'arrive chez les
   joueurs qu'avec la version d'iBox suivante. Sauvegarder la clé privée ailleurs aussi : perdue,
   il faut une nouvelle clé et un nouvel iBox. Facultatif : la mettre aussi dans
   `NETPLAY_PROFILES_KEYS` sur Render.
2. Corriger `src-tauri/resources/netplay-profiles.json` et **augmenter `version`**.
3. `node scripts/netplay-profiles.mjs sign --key <chemin>\ibox-netplay-profiles.key` : vérifie les
   règles, exige une version plus haute que le fichier déjà signé, signe, se revérifie et écrit
   `services/inetbox/netplay-profiles.signed.json`.
4. Contrôle : `node scripts/netplay-profiles.mjs verify --pub <clé publique>`.
5. Commit, puis déploiement d'iNetbox comme d'habitude (patch de `services/inetbox`, le fichier
   signé compris, voir la note Publication du coffre). Les iBox le prennent dans les 12 h ou au
   prochain démarrage. Le même fichier embarqué part avec l'iBox suivant (même `version` : rien
   ne change pour ceux qui ont déjà le fichier servi).
6. Revenir en arrière = signer l'ancien contenu sous un numéro **plus haut** (un numéro plus bas
   est toujours refusé, c'est la protection contre un ancien fichier rejoué).

Changer de format (`v: 2`) : un iBox qui ne le comprend pas le refuse et garde ses profils ; il
faudra alors une autre route (`/v1/netplay/profiles?v=2` par exemple) pour servir les deux.
Rotation de clé : ajouter la nouvelle clé publique à `PUBLISHER_KEYS`, attendre que les iBox
soient à jour, puis signer avec elle. Essais : `signed_profiles::tests` (signature valide,
falsifiée, absente ; versions ; cache ; enveloppe produite par le script,
`docs/online-multiplayer/fixtures/netplay-profiles-signed.json`, clé de test publique à côté),
`src/build/netplayProfiles.test.ts`, `services/inetbox/test/netplayprofiles.test.ts`.

## 8. Orchestration de RetroArch

### 8.1 Arguments

Hôte : `-L <cœur> <jeu> --host --port=<port local> --nick=<pseudo iBox> --appendconfig=<f> --verbose --log-file=<journal>`
Invité direct : `-L <cœur de l'hôte> <jeu trouvé> --connect=<adresse> --port=<port> --nick=<pseudo> --appendconfig=<f> --verbose --log-file=<journal>`
Invité relayé : idem avec `--connect=<relais> --port=<port du relais> --mitm-session=<session>`.

Le port local de l'hôte est choisi libre au hasard (pas 55435, pour ne pas croiser un autre
RetroArch) ; RetroArch écoute sur toutes les interfaces mais le port n'est **pas** ouvert sur la
box (seule la porte l'est) et le mot de passe protège du réseau local.

### 8.2 La porte (hôte, `src-tauri/src/netplay/gate.rs`)

- Écoute TCP sur le port ouvert par UPnP et en IPv6. Lit les 4 premiers octets : `IBXP` + jeton =
  sonde d'un iBox invité, réponse `IBXO` puis fermeture (mesure du temps aller-retour au passage) ;
  tout autre début (`RANP`, l'en-tête de RetroArch) = client RetroArch, recopié tel quel vers
  `127.0.0.1:<port local>`.
- Relais : session `RATS`, réponses aux `RATP`, et pour chaque `RATL` une connexion de lien
  recopiée vers le RetroArch local (protocole du §1.6). Une session de relais par salon, ouverte
  au lancement, refermée à la fin.
- Compte les connexions (qui est entré, qui est parti) pour l'affichage et le rapport.
- Sans travail sur les données : recopie d'octets, `TCP_NODELAY` des deux côtés, aucune
  inspection au-delà des 4 premiers octets.

### 8.3 Fichier appendconfig et remise en état

Un seul fichier écrit par iBox, partagé avec le Network RetroPad du Remote Play (aujourd'hui
`remote_play/retropad.rs` renonce si un `--appendconfig` est déjà là) : le relevé et la remise
des clés deviennent un module commun `launcher/retroarch_cfg.rs`.
Hôte : `netplay_public_announce = "false"` (essentiel, §1.2), `netplay_use_mitm_server = "false"`
(la porte s'occupe du relais), `netplay_nat_traversal = "false"` (iBox ouvre le port),
`netplay_password`, `netplay_max_connections` = `maxPlayers − 1` + 2 places de marge,
`netplay_start_as_spectator = "false"`. Invité : `netplay_password`,
`netplay_start_as_spectator` selon son choix (Jouer ou Regarder). Toutes ces clés sont relevées
avant et remises après la partie (clé absente avant → retirée), comme au §17 du Remote Play. Le
mot de passe ne reste donc pas dans `retroarch.cfg`.
Steam Deck (Flatpak) : fichier dans le dossier de configuration de l'application Flatpak, que le
bac à sable voit à coup sûr.

### 8.4 Suivi

Processus (code de sortie, durée : la sortie en moins de 15 s est une erreur de lancement), porte
(connexions) et journal de RetroArch lu en continu : lignes `[Netplay]` connues (« Different
cores », plateforme, mot de passe, échec de connexion, « CRCs mismatch »). Ces messages peuvent
être traduits dans la langue de RetroArch : leur lecture n'est qu'un plus ; les états sûrs viennent
de la porte et des processus.

### 8.5 Dolphin (GameCube, Wii déconseillée)

Suit `online-multiplayer/ETUDE-AU-DELA-RETROARCH.md`. Un jeu dont l'émulateur est Dolphin crée un
salon `engine: "dolphin"` (manifeste, ticket et liste publique le portent ; absent = RetroArch).

- **Empreinte** : `crc` = CRC32 des 8 premiers octets de l'en-tête, `data` = « ID.disque.révision »,
  `size` = 0. En-tête lu dans ISO, RVZ, WIA, WBFS, CISO (pas GCZ). Version de Dolphin exigée
  identique (`DOLPHIN_VERSION_DIFFERS`, bloquant) ; absent : `DOLPHIN_MISSING`.
- **Lancement** : Dolphin n'a aucun argument pour héberger ou rejoindre ; iBox passe
  `-C Dolphin.NetPlay.*` (couche CommandLine, jamais enregistrée) : traversal coupé, port, adresse
  `127.0.0.1`, pseudo, UPnP et index coupés, dossier du jeu ajouté à la liste. Le joueur finit dans
  Dolphin (hôte : clic droit › « Héberger avec NetPlay » puis « Démarrer » ; invité : Outils ›
  Démarrer NetPlay › « Connecter ») ; le salon affiche ces gestes.
- **Réseau** : toujours par le tunnel iNetbox (`GET /v1/netplay/lobbies/:id/tunnel`, WebSocket) :
  aucune adresse montrée, pas de connexion directe. Hôte : trames `[pair u8][datagramme]` et
  messages `open`/`close` ; invité : datagramme brut, rendu à un port UDP local
  (`src-tauri/src/netplay/tunnel.rs`). Coupure : `TUNNEL_LOST`. Limites : 4 Kio par trame,
  15 pairs, 2 Mo/s par salon.

### 8.6 PPSSPP (PSP, mode ad hoc)

Un jeu PSP lancé par PPSSPP crée un salon `engine: "ppsspp"` (champ `ppsspp` = version dans le
manifeste et le ticket). PPSSPP n'a pas de netplay : il joue le mode ad hoc de la PSP (multijoueur
local) en parlant à un serveur « PRO ad hoc ». **L'iBox de l'hôte est ce serveur** ; aucune adresse
n'est montrée, tout passe par le même tunnel iNetbox que Dolphin.

- **Serveur** (`netplay/adhoc.rs`, dans iBox) : adhocctl, protocole PRO v1, port TCP 27312 (connexion,
  groupes, liste des réseaux, départs) et relais `aemu_postoffice`, port TCP 27313 (PDP et PTP du jeu,
  par adresse MAC et port). Ces deux ports sont fixes dans PPSSPP. En mode relais, l'« adresse IP » de
  chaque joueur est un numéro, jamais une vraie adresse. Le chat ad hoc ne passe qu'entre amis
  (salon « amis »), jamais dans un salon public.
- **Tunnel** (`netplay/psp_tunnel.rs`) : chaque iBox écoute 127.0.0.1:27312 et :27313 ; chez l'hôte ces
  connexions vont au serveur, chez l'invité chacune devient un flux porté par le WebSocket du salon.
  Trame de flux : `[flux u16][op u8][seq u8][données]` (ouvrir adhocctl, ouvrir relais, données par
  morceaux de 4000 octets, fermer). iNetbox jette une trame au-delà de 2 Mo/s : le numéro de séquence
  le voit et ferme le flux (le jeu voit un joueur partir) au lieu de corrompre le flux TCP. Ports déjà
  pris (autre PPSSPP, serveur ad hoc) : `PPSSPP_PORTS_BUSY`.
- **Réglages** : `--appendconfig` avec `[Network]` EnableWlan, EnableAdhocServer=False,
  proAdhocServer=127.0.0.1, AdhocServerRelayMode=1 (relais toujours), AdhocUseUdp=False,
  EnableUPnP=False, et `[SystemParam]` NickName (pseudo iBox), MacAddress (dérivée du compte,
  administrée localement). PPSSPP enregistre ces clés dans `ppsspp.ini` et l'ini du jeu : iBox note
  les anciennes valeurs avant, les remet à la fin, et garde la note sur disque
  (`ppsspp-online-restore.json`) pour les remettre au démarrage suivant après un plantage.
- **Compatibilité** : PPSSPP 1.20.1 ou plus récent (premier avec le mode relais,
  `PPSSPP_TOO_OLD`), même série majeur.mineur chez tous (`PPSSPP_VERSION_DIFFERS`, bloquant) ;
  absent : `PPSSPP_MISSING`. Empreinte : PARAM.SFO lu dans l'ISO, le CSO ou l'EBOOT.PBP, `data` =
  « DISC_ID DISC_VERSION » (`ULUS10391 1.01`), `crc` = CRC32 de ce texte, `size` = 0.
- **Geste du joueur** : aucun dans PPSSPP. Chacun ouvre le mode multijoueur local du jeu, comme sur
  une vraie PSP ; le salon l'affiche une fois le jeu lancé. iNetbox 0.31.0 (moteur `ppsspp` accepté
  par le tunnel) : pas encore déployé.

## 9. Écrans

1. **Fiche du jeu** : bouton « Jouer en ligne » à côté de « Jouer » (RetroArch seulement).
2. **Salon** (panneau plein écran, navigable à la manette) : en-tête du jeu ; places 1 à
   `maxPlayers` (hôte en 1) avec, pour chaque membre, avatar, nom et statut coloré (« Prêt »,
   « Jeu introuvable », « Cœur manquant », « Version différente », « Connexion… », « En jeu ») ;
   « Inviter des amis » ; « Lancer » (hôte) ; « Jouer » ou « Regarder » (invité) ; « Quitter le
   salon ». Ligne de connexion après le lancement : « Connexion directe, 24 ms » ou « Par le relais
   public de libretro (Madrid) ».
3. **Invitation** : notification (`toast.rs`) puis fenêtre « Rejoindre / Refuser ».
4. **Lancement** : étapes visibles (« Ouverture du port », « Lancement du jeu chez Léa »,
   « Connexion de Tom »), chacune avec son échec possible.
5. **Fin** : bandeau « Partie terminée » ou message d'échec avec l'action utile.
6. **Essayer seul** (repris de Fightcade) : lance le jeu avec le même cœur et la même
   configuration, sans réseau, pour vérifier qu'il démarre.

Textes en français, traduits en anglais, japonais et portugais du Brésil (`src/i18n`).

## 10. Cas d'échec et messages

| Code | Quand | Message (fr) | Action proposée |
|---|---|---|---|
| `RA_MISSING` | RetroArch absent | « RetroArch n'est pas installé dans iBox. » | Installer RetroArch |
| `RA_TOO_OLD` | < 1.17.0 | « RetroArch 1.17 ou plus récent est nécessaire pour jouer en ligne (vous avez 1.15). » | Mettre à jour |
| `CORE_MISSING` | cœur de l'hôte absent | « Il vous manque le cœur Snes9x utilisé par Léa. » | invité : installé tout seul ; hôte : « Installer le cœur » (§17, cœurs à la demande) |
| `GAME_NOT_FOUND` | aucun fichier de même console | « Super Bomberman n'est pas dans votre bibliothèque. » | Choisir le fichier… |
| `GAME_DIFFERENT` | trouvé mais autre empreinte | « Vous avez une autre version de Super Bomberman (Europe ; Léa : USA). » | Choisir le fichier… |
| `NETPLAY_UNSUPPORTED` | profil | « Ce jeu ne peut pas se jouer en ligne avec RetroArch. » | — |
| `LOBBY_FULL` | `maxPlayers` atteint | « La partie est complète (4 joueurs). » | Regarder |
| `LOBBY_GONE` | salon fermé ou expiré | « Ce salon n'existe plus. » | — |
| `CORE_VERSION_DIFFERS` | avertissement | « Vos versions de Snes9x diffèrent : des décalages peuvent apparaître. » | — |
| `RA_VERSION_DIFFERS` | avertissement | « Vos versions de RetroArch diffèrent (1.22.2 et 1.21.0). » | — |
| `NO_ROUTE` | ni port ni relais chez l'hôte | « Impossible d'ouvrir la partie à vos amis : votre box refuse l'ouverture automatique et le relais public ne répond pas. » | Réessayer ; aide « ouvrir un port » |
| `HOST_UNREACHABLE` | sonde directe et relais échouent chez l'invité | « Impossible de joindre la partie de Léa, ni directement ni par le relais. » | Réessayer |
| `HOST_LAUNCH_FAILED` | RetroArch hôte quitte ou n'écoute pas en 20 s | « Le jeu n'a pas démarré chez vous. » | Essayer seul ; voir le journal |
| `GUEST_LAUNCH_FAILED` | idem chez l'invité | « Le jeu n'a pas démarré. » | Essayer seul |
| `CONNECT_TIMEOUT` | RetroArch invité lancé mais aucune connexion vue en 30 s | « Votre jeu s'est ouvert mais n'a pas rejoint la partie. » | Revenir dans la partie |
| `CORE_REFUSED` | journal « Different cores » | « RetroArch a refusé la connexion : cœurs différents. » | — |
| `PLATFORM_REFUSED` | journal plateforme / boutisme | « Ce cœur ne permet pas de jouer entre Windows et Steam Deck. » | — |
| `KEY_CHANGED` | ticket signé par une autre clé | « L'appareil de Léa a changé : vérifiez avec elle avant de rejoindre. » | Comparer le code de sécurité |
| `TICKET_INVALID` | signature, expiration | « Invitation invalide ou expirée. » | — |
| `HOST_LEFT` | salon fermé pendant la partie | « Léa a terminé la partie. » | Quitter le jeu |
| `DESYNC` | « CRCs mismatch » répété | (pendant la partie) « Décalage détecté, RetroArch resynchronise. » | — |
| `INETBOX_DOWN` | serveur injoignable | « Le service en ligne d'iBox ne répond pas ; une partie déjà lancée continue. » | Réessayer |
| `INETBOX_DOWN` avec `actual: "outdated"` | serveur qui répond mais refuse la demande (400 `INVALID_INPUT`, route inconnue) : plus ancien que cet iBox | « Le service en ligne d'iBox n'a pas encore cette fonction : il doit être mis à jour. Réessayez plus tard. » | Réessayer |

## 11. Sécurité et vie privée

- Jamais d'annonce dans le salon public de RetroArch (`netplay_public_announce = false` forcé) :
  l'adresse IP, le pseudo et le jeu ne sont publiés nulle part.
- Mot de passe RetroArch aléatoire par salon, connu des seuls membres ; retiré de `retroarch.cfg`.
- Ticket signé par la clé d'appareil de l'hôte : un serveur iNetbox compromis ne peut pas envoyer
  un invité vers un faux hôte (qui pourrait lui envoyer des états de jeu piégés pour un cœur).
- Connexion directe : l'invité voit l'adresse IP de l'hôte, comme au Remote Play ; même
  avertissement unique avant la première partie. Par le relais, aucun des deux ne voit l'autre.
- Port ouvert sur la box seulement pendant la partie, bail court, refermé à la fin (comme
  `portmap.rs`).
- Aucune adresse, aucun mot de passe, aucun ticket dans les journaux d'iBox ni dans iNetbox.

## 12. Ce que j'ai écarté et pourquoi

1. **Empreintes BLAKE3 au scan** (conception précédente). RetroArch ne connaît que le CRC32 ; une
   empreinte à nous, différente de la sienne, ne dirait pas ce que RetroArch verra, et le hachage
   complet de bibliothèques de plusieurs To au scan coûte cher pour une fonction utilisée sur
   quelques jeux. Retenu : le CRC de RetroArch (plus `data` et `patch` là où il est aveugle),
   calculé à la demande et mis en cache. Collision CRC32 entre deux fichiers de même console et
   même taille chez des amis : négligeable ; la malveillance d'un ami n'est pas dans le modèle.
2. **Laisser RetroArch utiliser le relais lui-même** (`netplay_use_mitm_server`). Il ne
   communique l'identifiant de session qu'au salon public, qui publie l'adresse IP de l'hôte au
   monde entier ; et le choix direct ou relais serait figé au lancement de l'hôte. La porte fait
   les deux à la fois et choisit par invité.
3. **Annonce publique protégée par mot de passe, puis lecture de `lobby.libretro.com/list`**.
   Même fuite d'adresse, de pseudo et de jeu, et dépendance à un service de plus.
4. **Relais à nous** (TURN, TCP). Coût de bande passante refusé (décision du 07/12/2026).
5. **Perçage de NAT en TCP** (ouverture simultanée). Fragile, mal pris en charge par les box et
   Windows ; le netplay de RetroArch est en TCP, on ne peut pas reprendre le perçage UDP de
   Fightcade sans proxy UDP (prévu plus tard, avec str0m).
6. **Sonder directement le RetroArch de l'hôte** au lieu de la porte : une connexion ouverte puis
   fermée sans poignée de main produit des messages chez l'hôte et ne prouve pas qu'on a joint le
   bon PC. Le jeton de sondage le prouve.
7. **Relancer l'invité par le relais après un échec direct** (au lieu de sonder avant) : jeu
   rechargé deux fois, fenêtre qui clignote, plus lent qu'une sonde de 2 s.
8. **Lire la version exacte du cœur en chargeant sa DLL dans iBox** (`retro_get_system_info`) : un
   cœur qui plante ferait tomber iBox ; le fichier `.info` suffit, et RetroArch refuse lui-même un
   mauvais cœur.
9. **Bloquer sur une version différente** de cœur ou de RetroArch : RetroArch l'accepte et la
   partie marche souvent ; avertir sans bloquer.
10. **Chiffrer le ticket pour chaque invité** : il faudrait des clés d'échange en plus des clés de
    signature ; le mot de passe ne protège qu'une partie de quelques heures entre amis et la
    signature empêche déjà la redirection. À revoir si iNetbox portait un jour des secrets durables.
11. **Réutiliser la boîte aux lettres du Remote Play** : elle est 1 pour 1 et ses messages vivent
    60 s ; un salon a N membres et un état qui dure. On reprend ses motifs (mémoire, long-poll,
    limites), pas ses routes.
12. **Salons dans Neon** : un salon dure quelques heures ; la mémoire suffit, sans migration ni
    écriture en base. Coût : un redémarrage de Render ferme les salons (la partie continue).
13. **Salon public, navigation de parties d'inconnus** (comme le salon de RetroArch ou RetroBat) :
    hors périmètre, entre amis seulement.
14. **Commandes réseau de RetroArch** (UDP 55355) pour reconnecter à chaud : aucune commande de
    connexion netplay fiable dans la 1.22.2 ; relancer est plus sûr.
15. **Profils de jeu téléchargés depuis iNetbox dès la v1** : rien ne l'exige encore ; livrés avec
    iBox, format prêt pour la signature.

## 13. Après la v1 (dans l'ordre pressenti)

« Demander à rejoindre » depuis la présence d'un ami en partie ; profils
signés servis par iNetbox ; proxy UDP et transport str0m (perçage de NAT, IPv6 direct) ; Dolphin,
PPSSPP ; LAN virtuel ; Android plus tard.

## 14. Découpage pour l'écriture (étape C)

Socle commun d'abord (moi) : types partagés TypeScript et Rust (`Manifest`, `Fingerprint`,
`Ticket`, `LobbyState`, codes du §10), exemples JSON de référence dans
`docs/online-multiplayer/fixtures/` lus par les tests des deux côtés. Puis, en parallèle, dans des
fichiers disjoints :
1. **Serveur** : `services/inetbox/src/netplay.ts`, branchement dans `app.ts`, tests.
2. **Compatibilité** : `src-tauri/src/netplay/fingerprint.rs`, `manifest.rs`, `profiles.rs`,
   migration du cache d'empreintes, `resources/netplay-profiles.json`.
3. **Porte** : `src-tauri/src/netplay/gate.rs` (sonde, chemin direct, recopie), TCP dans
   `portmap.rs` ; puis, dans un second temps, `src-tauri/src/netplay/relay.rs`.
4. **Orchestration** : `launcher/retroarch_cfg.rs` (commun avec le Network RetroPad),
   arguments et suivi de RetroArch, `src-tauri/src/netplay/session.rs` (machine d'états, appels
   iNetbox, ticket signé), commandes Tauri.
5. **Écrans** : `src/components/netplay/`, `src/services/netplay.ts`, traductions.

### 14.1 Remarques de atzski à la validation (07/12/2026)

1. **Relais en dernier.** Le protocole du relais (RATS/RATL) n'est pas documenté officiellement et
   ses serveurs sont tenus par des bénévoles. Le chemin direct (UPnP TCP, IPv6, réseau local) et
   toute la chaîne qui l'utilise viennent d'abord : une v1 sans relais doit être livrable seule,
   avec le message « connexion directe impossible » (`NO_ROUTE` chez l'hôte, `HOST_UNREACHABLE`
   chez l'invité). Le relais vit dans son propre module (`netplay/relay.rs`) ; le retirer ne casse
   rien (ticket avec `relay: null`).
2. **Essai réel dès l'assemblage.** Rien n'est publiable avant un essai à deux PC sur deux accès
   Internet. Une fois les lots fusionnés : procédure d'essai pas à pas (§16, sur le modèle de
   `docs/REMOTE-PLAY.md` §15.5) et liste exacte de ce qui reste non essayé.

## 15. À éprouver en vrai (rien de tout cela n'est encore fait)

Deux PC sur deux accès Internet ; UPnP réel en TCP ; IPv6 de bout en bout ; relais public réel
(session ouverte par la porte, puis RetroArch invité avec `--mitm-session`) ; RetroArch 1.17 à
1.22 de part et d'autre ; Windows contre Steam Deck (Flatpak, appendconfig dans le bac à sable) ;
partie à 3 et 4 ; arrivée en cours de partie ; coupure et retour d'un invité ; redémarrage
d'iNetbox pendant une partie ; journal de RetroArch dans une autre langue que l'anglais.

## 16. Essai réel à deux PC : procédure pour atzski

Rien n'est publiable avant cet essai (§14.1). Compter une heure. Noter pour chaque étape : la route
affichée dans le salon (Réseau local, Direct, Relais), le message éventuel, et joindre le journal de
RetroArch de chaque côté : `%TEMP%\ibox-retroarch\ibox-netplay-host.log` (hôte) et
`…\ibox-netplay-guest.log` (invité) ; sur Steam Deck, `~/.var/app/org.libretro.RetroArch/config/ibox/`.

**Avant de commencer.**
- iNetbox 0.27.0 déployé (routes `/v1/netplay`, ajoutées sans rien changer aux autres ; patch vers
  `atzski/inetbox-server`). Vérifier : `/health` cite la capacité `netplay-lobby`.
- Sur les deux PC : iBox construit depuis cette branche (sans publier), comptes iNetbox amis,
  RetroArch 1.17 ou plus, le même cœur (par exemple Snes9x) et la même ROM, rangée dans la bibliothèque.
- PC A = hôte, sur la box de la maison. PC B = invité.

1. **Même réseau local.** B sur le même réseau que A. Sur A : fiche du jeu › Jouer en ligne ›
   inviter B. Sur B : accepter la notification. Attendu : les deux lignes passent au vert (même
   jeu, même cœur), A lance ; RetroArch s'ouvre des deux côtés en quelques secondes, B est joueur 2
   et les deux manettes bougent leur personnage. Route attendue : Réseau local.
2. **Deux accès Internet.** B passe sur le partage de connexion 4G/5G d'un téléphone (autre accès,
   et c'est le cas le plus dur). Refaire l'étape 1. Attendu : route Direct (UPnP de la box de A, ou
   IPv6). Si la box de A n'a pas l'UPnP : le message « connexion directe impossible » doit
   s'afficher clairement chez B, sans RetroArch ouvert pour rien. Noter lequel des deux arrive.
3. **Jouer dix minutes** dans le cas de l'étape 2 : ressenti du délai, à-coups, désynchronisation
   (message « Prepare for desync » de RetroArch, ou les deux écrans qui divergent).
4. **Retour.** Pendant la partie, fermer RetroArch chez B, puis « Revenir dans la partie » dans le
   salon : B doit revenir. Puis A ferme RetroArch : chez B, la partie se termine avec un message
   et le salon reste ouvert (A peut relancer).
5. **Échecs voulus, avant lancement.** Chez B, tour à tour : autre version de la ROM (attendu :
   « jeu différent », Lancer reste possible pour les autres mais B est bloqué) ; cœur absent
   (« cœur manquant ») ; rôle Regarder (B suit la partie sans manette).
6. **Vie privée.** Pendant une partie, ouvrir https://lobby.libretro.com/list : A ne doit **pas**
   y figurer. Après la partie, dans RetroArch de A et de B (Réglages › Réseau) : les réglages de jeu
   en ligne sont revenus à leurs valeurs d'avant (mot de passe vide, annonce publique comme avant).
7. **Steam Deck** (si disponible) en invité, puis en hôte : refaire l'étape 2.
8. **Relais** : UPnP coupé sur la box de A, B en 4G. Attendu :
   route Relais, partie jouable ; noter le serveur choisi et le délai ressenti.

**Ce qui reste non essayé tant que cette procédure n'a pas tourné** : tout ce qui touche au réseau
réel (UPnP, IPv6, NAT de la 4G ; le relais n'a été éprouvé que seul, session et recopie sur le
serveur madrid, jamais dans une partie), le lancement de RetroArch par la session (il n'a été
éprouvé que par des essais sans RetroArch), la lecture du journal de RetroArch dans les versions
1.17 à 1.22, le Flatpak du Steam Deck, les parties à 3 ou 4.
Les écrans n'ont été vus que dans les essais vitest, jamais dans l'application.
À noter : l'adresse des relais est lue sur lobby.libretro.com/tunnel en HTTP (le serveur ne répond pas
en HTTPS) ; un réseau hostile pourrait détourner vers un faux relais, qui verrait passer le trafic de
jeu (RetroArch ne le chiffre pas) sans pouvoir rejoindre la partie faute du mot de passe du ticket.

## 17. Salons publics et privés (iBox Community › Salons)

Trois visibilités à la création d'un salon (`visibility` de `POST /v1/netplay/lobbies`, défaut `friends`) :

- `friends` : comportement d'origine, sur invitation seulement (`assertFriend`, blocages vérifiés).
- `public` : listé dans `GET /v1/netplay/rooms`, ouvert à tout compte iNetbox.
- `private` : listé avec un cadenas ; mot de passe (4 à 32 caractères) haché par scrypt
  (`hashPassword`), vérifié à l'entrée, jamais renvoyé ni journalisé.

Nom facultatif (40 caractères) pour les salons listés, passé par Bibox (`assertCleanProfileText` :
mots interdits, téléphone, e-mail et liens refusés). Entrée sans invitation :
`POST /v1/netplay/lobbies/:id/join` avec `password` pour un salon privé ; une invitation de l'hôte
reste valable et dispense du mot de passe.

Jaquette : `cover` facultatif à la création, renvoyé dans la liste. iBox y met l'adresse d'origine
de la jaquette affichée chez l'hôte (`media.source_ref`, emplacement 0), jamais un fichier à lui.
Seulement en https depuis une source d'images connue (`COVER_HOSTS` côté serveur,
`api::cover_allowed` et `roomCover` côté iBox : libretro et son miroir GitHub, SteamGridDB, GameTDB,
LaunchBox, iisu) : une image d'ailleurs révélerait l'adresse IP de ceux qui regardent la liste.
La carte montre sa propre jaquette si le joueur a le jeu, sinon celle de l'hôte, sinon le
pictogramme de la console (aussi quand l'image ne charge pas).

Réglages : `PATCH /v1/netplay/lobbies/:id` (hôte) change `name`, `visibility`, `password` (nouveau mot de
passe, privé seulement ; exigé en passant en privé, sinon l'ancien est gardé), `maxPlayers` (entre le
nombre de joueurs présents et `capacity`, les places du jeu à la création) et `cover`. La visibilité ne
change qu'entre deux parties (`409 PLAYING`) : le ticket d'une partie entre amis peut porter l'adresse
de l'hôte. Côté iBox : touche « Réglages » du salon (`RoomSetup.tsx`), la jaquette est relue dans la
bibliothèque en ouvrant le salon.

Créer depuis l'onglet : « Créer un salon » choisit un jeu de la bibliothèque lancé par RetroArch, puis la
visibilité (public par défaut) et rappelle les règles ; même création que la fiche (`netplay_host_create`).

Tchat : `POST /v1/netplay/lobbies/:id/chat` avec `{ text }` (300 caractères, Bibox) ou `{ quick }`
(phrases toutes faites `QUICK`, traduites chez chacun) ; membres seulement, compte suspendu refusé hors
`friends`. Les 50 derniers messages sont dans l'état du salon (`chat`), en mémoire, effacés avec lui.
`DELETE …/chat/:messageId` : l'auteur ou l'hôte. Pas de limite propre au tchat : seule la protection
générale d'iNetbox s'applique (60 messages par minute et par compte sur cette route). Côté iBox :
`RoomChat.tsx` (masquer les messages d'un joueur pour la session, signaler dans un salon ouvert).

Sécurité :

- **Jamais l'adresse de l'hôte à un inconnu.** Hors `friends`, iBox ouvre la porte sans UPnP et vide
  `direct` : le ticket ne porte que le relais (`relay`, `--mitm-session`). iNetbox refuse au départ
  (`400 DIRECT_FORBIDDEN`) un ticket dont `direct` n'est pas une liste vide.
- L'hôte renvoie un joueur (`DELETE …/members/:id`) : il ne revient plus par la liste
  (`403 BANNED`), sauf nouvelle invitation.
- Blocages : un salon dont un membre est bloqué (dans un sens ou dans l'autre) n'apparaît pas et ne
  s'ouvre pas. Un compte suspendu de la Communauté ne crée ni ne rejoint de salon ouvert.
- Signalement : `POST /v1/netplay/lobbies/:id/report` (`reason` des motifs de la modération,
  `accountId` facultatif pour un joueur). Le salon disparaît de la liste de qui le signale ; trois
  comptes de plus d'un jour (ou le motif « minors ») le retirent de la liste pour tous. Alerte Discord
  de la modération (identifiants seulement, ni pseudo ni texte) au premier signalement et au retrait.
- Limites par compte : 10 salons créés par 10 min, 12 essais d'entrée sans invitation par minute
  (mots de passe faux compris), 20 signalements par jour.

Côté iBox : `netplay_rooms`, `netplay_join_room`, `netplay_report` (`commands.rs`), onglet
`components/netplay/RoomsTab.tsx` (relu toutes les 10 s ; « Vous avez ce jeu » calculé localement
avec `gameKey` et l'émulateur du jeu), choix de la visibilité dans `Opening.tsx` (fiche › Jouer en
ligne, et « Jouer avec <ami> » › En ligne). Page de développement contre un iNetbox local :
`dev/salons/` (mode d'emploi en tête de `vite.config.mjs`). iNetbox 0.29.0 (`netplay-rooms`,
`netplay-room-chat`), déployé le 09/12/2026 (inetbox-server 9c3bc02).

### Cœurs installés à la demande

Un cœur libretro qui manque s'installe depuis buildbot.libretro.com (`emulators/cores.rs`, nom
vérifié `[a-z0-9_]…_libretro`, placé dans le dossier `cores` du RetroArch du jeu). « Jouer » sans
cœur pour la console : le message propose « Installer Snes9x » (cœur conseillé : profils du jeu en
ligne d'abord, puis suggestions de RetroArch), qui l'installe, le choisit pour la console et
relance le jeu. Hôte : même touche dans le message `CORE_MISSING`, puis la création du salon
reprend. Invité : le cœur de l'hôte s'installe tout seul en rejoignant (une fois par salon,
`installing` dans la vue pendant le téléchargement), puis le jeu est revérifié. Les BIOS restent à
fournir par le joueur.

## Demander à rejoindre (après la v1, §13)

Depuis la présence d'un ami en partie en ligne, demander à entrer dans son salon ; l'hôte accepte ou
refuse ; accepté, l'invité entre **comme par une invitation** (vérification de compatibilité, ticket
signé, lancement : rien de neuf après l'acceptation).

iNetbox (`netplay.ts`, en mémoire comme les invitations, aucune route existante changée ; capacité
`netplay-join-requests` dans `/health`) :

| Route | Qui | Effet |
|---|---|---|
| `GET /v1/netplay/friends` | tous | salons ouverts dont l'**hôte** est un ami accepté, sans blocage (avec aucun membre), **en ligne et qui partage son jeu** (`share_online`, `share_game`, présence de moins de 90 s, pas invisible) : `{ items: FriendLobby[] }` (`friendIds` : amis présents qui partagent, `member`, `request`) |
| `POST /v1/netplay/lobbies/:id/requests` | ami de l'hôte | 201 `{ id, expiresAt }` ; une demande par salon et par compte (la nouvelle remplace l'ancienne), 10 min ; 404 qui ne révèle rien (pas ami, invisible, bloqué, salon fermé), 409 `ALREADY_MEMBER` / `LOBBY_FULL`, 403 `BANNED` (renvoyé par l'hôte) ; 10 demandes par compte et 3 par salon toutes les 10 min (`RATE_LIMITED`), essais refusés compris |
| `GET /v1/netplay/requests` | tous | `{ incoming, outgoing }` : en attente pour les salons dont on est l'hôte ; envoyées, avec leur réponse (`pending`, `accepted` + `inviteId`, `refused`) |
| `POST /v1/netplay/requests/:id/accept` | hôte | crée l'invitation habituelle (30 min, amitié revérifiée, renvoi levé) : `{ inviteId, expiresAt }` |
| `DELETE /v1/netplay/requests/:id` | hôte ou demandeur | hôte : refusée (gardée pour que le demandeur le lise) ; demandeur : retirée |

Les demandes tombent avec le salon, à expiration, ou dès que le demandeur est entré. Un ami invité
d'un salon dont l'hôte n'est pas notre ami n'en montre pas : passer par les Salons publics.
Formes : `fixtures/friend-lobby.json`, `fixtures/join-request.json`.

iBox :
- Natif (`netplay/session.rs`) : la relève des invitations (10 s) relève aussi les demandes, **seulement**
  quand on héberge un salon ou qu'une demande à soi attend une réponse. Nouvelle demande reçue :
  notification (`toast.rs`, au-dessus du jeu ; clic : le salon s'ouvre) et événement `netplay://requests`.
  L'invitation née d'une demande acceptée n'est pas notifiée (le demandeur entre tout seul).
  Commandes `netplay_friend_lobbies`, `netplay_ask_join`, `netplay_join_requests`, `netplay_answer_request`.
- Interface : `components/netplay/AskToJoin.tsx`. Bouton « Demander à rejoindre » (puis « Annuler la
  demande », « Ouvrir le salon » une fois entré, « Partie complète ») dans le panneau Amis (ligne
  dépliée d'un ami), le profil d'un ami, et la rangée « Amis en partie » en tête d'iBox Community ›
  Salons (relue toutes les 15 s tant qu'elle est affichée). Hôte : demandes dans le salon (Accepter,
  Refuser) et dans le **menu en jeu** (« Laisser entrer Tom », « Refuser Tom »). Accepté : entrée par
  `netplay_join` avec l'invitation ; refusé : « Léa n'a pas accepté votre demande pour le moment. »
- Pas encore essayé à deux PC ; iNetbox avec ces routes pas encore déployé.

## 18. Connexion directe en UDP (perçage de NAT, IPv6)

Suite du §13 (« proxy UDP et transport str0m »). Aujourd'hui l'invité RetroArch joint l'hôte par
TCP direct (réseau local, port ouvert par UPnP, IPv6 entrant) ou par le relais de libretro. Le TCP
direct échoue sans UPnP et souvent en IPv6 (les box filtrent l'entrant IPv6 par défaut) ; le relais
ajoute un détour et dépend de bénévoles. Le perçage de NAT en UDP passe dans la plupart de ces cas.

### 18.1 Bibliothèque : str0m, déjà dans iBox

- **str0m 0.25** (MIT/Apache-2.0), déjà compilé pour le Remote Play : `wincrypto` sous Windows,
  `rust-crypto` sous Linux (Steam Deck). Aucune nouvelle dépendance, rien à livrer en plus.
- On s'en sert **sans média** : ICE (perçage), DTLS (chiffrement, authentifié par l'empreinte du
  certificat), SCTP (canal de données fiable et ordonné). Un seul `DataChannel` « netplay » par
  invité porte le flux TCP de RetroArch tel quel.
- Repris du Remote Play : `stun.rs` (candidats publics depuis la socket même), ouverture des
  sockets IPv4 + IPv6 et ouverture UDP par UPnP (`open_sockets`, déplacé de `transport/host.rs`,
  réservé à Windows, vers un module commun Windows + Linux), diagnostic du NAT
  (`ice_failure_message`), serveurs STUN du réglage Remote Play (Cloudflare, Google), tampons
  UDP de 4 Mo, signature des messages (`signaling::envelope`, clés d'appareil, épinglage).
- Écartés : `IceAgent` seul (public dans str0m) + fiabilité et chiffrement à nous : plus de code
  à nous pour ce que SCTP et DTLS font déjà. Gardé comme plan B (§18.7, risque 1). webrtc-rs :
  dépendance lourde en plus de str0m. TURN : pas de relais à nous (décision du 07/12/2026).

### 18.2 Chemin des paquets

```
RetroArch invité ─TCP─► 127.0.0.1:<p> mandataire invité ═ str0m (ICE/DTLS/SCTP, UDP) ═► mandataire hôte ─TCP─► 127.0.0.1:<port local> RetroArch hôte
```

- **Invité** : le mandataire écoute sur `127.0.0.1` seulement, port libre ; RetroArch est lancé avec
  `--connect=127.0.0.1 --port=<p>` (mot de passe du ticket inchangé). Une seule connexion acceptée.
- **Hôte** : une connexion str0m par invité (comme un `Host` par invité au Remote Play) ; à
  l'ouverture du canal, le mandataire ouvre une connexion TCP vers le RetroArch local (même cible
  que la porte). L'hôte sait **quel compte** est derrière chaque connexion : l'attribution ne
  devine plus par l'adresse (`attribute`), le salon marque ce membre connecté.
- Recopie : lectures TCP de 16 Kio au plus = un message SCTP ; `TCP_NODELAY` ; contre-pression par
  la file SCTP (au-delà de 1 Mio en attente, on cesse de lire RetroArch, qui ralentit tout seul).
  Fin d'un côté : quand RetroArch ferme, ce qui reste part, puis un message **texte** `eof` (les
  données de RetroArch sont toujours binaires) ; l'autre bout ferme sa connexion TCP après avoir
  écrit ce qu'il avait reçu. Fermer le canal SCTP ne suffit pas : str0m signale la fermeture chez
  soi avant de l'avoir envoyée, l'autre bout ne l'apprenait qu'à la fin de la connexion ICE
  (vu par l'essai local). Délai de lecture de 250 ms avec reprise (piège Windows du `shutdown` qui
  ne réveille pas un `read`, cf. `gate::splice`).
- Une boucle str0m par connexion (`netplay/ice.rs`), sans attente active : paquets UDP et octets
  de RetroArch arrivent par un canal `mpsc` qui la réveille aussitôt (motif de l'hôte Remote Play) ;
  le délai d'attente ne règle que les minuteries de str0m (retransmissions, ICE).

### 18.3 Ordre des essais de route (invité RetroArch, salon entre amis)

1. Sonde TCP du ticket comme aujourd'hui (2,5 s) : **réseau local** → TCP direct, sans mandataire.
2. Sonde réussie sur une adresse publique (UPnP, IPv6 entrant) → **TCP direct** : rien de plus
   simple ni de plus rapide (TCP du système).
3. Sinon, si le ticket annonce `ice` : **UDP direct** (offre envoyée par iNetbox, 10 s au plus).
   La paire retenue par ICE donne le libellé : IPv6 sans NAT, ou NAT percé (IPv4).
4. Sinon **relais de libretro** (inchangé), sinon `HOST_UNREACHABLE` avec le diagnostic du NAT
   des deux côtés (« NAT symétrique chez vous et chez l'hôte » au lieu d'un échec muet).

Le perçage ne commence qu'après l'échec de la sonde : 2,5 s de plus dans ce cas seulement, mais
aucune connexion str0m ouverte pour rien chez l'hôte. Dolphin garde le tunnel d'iNetbox (voir
question 2). Salons publics et privés : **jamais de perçage** (règle du §17 : des inconnus ne
voient pas d'adresse), relais seul comme aujourd'hui. Coupure UDP en pleine partie : RetroArch voit
la connexion fermée, c'est la reconnexion du §4.7 (pas de bascule à chaud).

Ce qu'affiche le salon (`RouteKind::Udp` + `udp: { family: "v4" | "v6", nat: bool }`, temps
aller-retour de la paire ICE) : « Direct UDP (IPv6), 24 ms », « Direct UDP, NAT percé, 31 ms »,
« Réseau local (UDP) » ; chez l'hôte, la route de chaque invité sur sa ligne de membre.

### 18.4 Ce qui change dans iNetbox

Nouvelle route, rien de modifié (pas de nouvelle table, mémoire seulement, comme les salons) :

- `POST /v1/netplay/lobbies/:id/signal` `{ to, kind: "offer" | "answer" | "bye", data }` ;
  `data` opaque ≤ 8 Kio (enveloppe signée). Refus : pas membre (`NOT_MEMBER`), ni l'expéditeur ni
  le destinataire n'est l'hôte (`FORBIDDEN`), destinataire parti (`NOT_MEMBER`), salon public ou
  privé (`SIGNAL_FRIENDS_ONLY`), trop de messages (`RATE_LIMITED` : limite générale d'iNetbox, 30
  écritures par minute et par compte sur la route), file pleine (16 par destinataire).
- `GET /v1/netplay/lobbies/:id/signal?wait=25` : attente longue, rend et vide la file du
  demandeur ; messages effacés au bout de 60 s ; file supprimée avec le salon ou au départ du membre.
- Rien dans les journaux du serveur. Tests dans `test/signal.test.ts`.
- Compatibilité : nouveau champ facultatif `ice: { v: 1 }` dans le ticket (opaque pour le
  serveur) ; un ancien invité l'ignore, un nouvel invité face à un ancien hôte ne perce pas ; route
  absente (ancien iNetbox, 404) = étape 3 sautée. Déployer iNetbox avant de publier l'iBox.

Échange : l'invité envoie l'offre (il sait quand il est prêt), l'hôte crée sa connexion str0m et
répond (`netplay/signal.rs` : corps signé avec le préfixe `ibox-netplay-signal/1`, tentative
aléatoire reprise par la réponse, 2 min de validité) ; candidats complets dans l'offre et la réponse (STUN fait avant, pas de candidats au fil de
l'eau : un aller-retour par iNetbox suffit) ; « bye » à l'abandon.

### 18.5 Sécurité et vie privée

- Offre et réponse **signées** par la clé d'appareil (comme le ticket, `online::sides`) : un
  iNetbox compromis ne peut pas glisser sa propre empreinte DTLS ni ses adresses. L'hôte vérifie
  que l'offre vient d'un appareil actif d'un membre du salon ; l'invité, que la réponse vient de
  l'appareil épinglé de l'hôte.
- Flux **chiffré** par DTLS (le TCP direct d'aujourd'hui est en clair).
- Adresses : l'ami voit les adresses IP (locales et publique), comme en TCP direct ; même
  avertissement unique avant la première partie. Jamais hors des salons entre amis (refusé par
  iNetbox et non tenté par iBox). Aucune adresse, offre ni réponse dans les journaux d'iBox.
- Mandataires : écoute sur `127.0.0.1` seulement ; l'hôte ne se connecte qu'à
  `127.0.0.1:<port de RetroArch>` ; au plus `maxPlayers − 1 + 2` connexions str0m, offres
  acceptées seulement pendant une partie lancée ; connexion fermée après 15 s sans ICE.
- Serveurs STUN : voient l'adresse publique, comme pour le Remote Play.

### 18.6 Découpage

1. `netplay/ice.rs` (Windows + Linux, pas Android) : connexion str0m données seules, mandataires
   invité et hôte, sonnette, diagnostic. Essai local des deux bouts : deux connexions sur
   `127.0.0.1` (candidats locaux), faux RetroArch en écho, 1 Mo aller-retour et fermeture propre de
   chaque côté.
2. iNetbox : route `/signal` et ses tests ; `api.rs` (appels, codes d'erreur traduits).
3. `session.rs` : étape 3 du §18.3, connexions de l'hôte, attribution, route par membre ;
   `types.rs` (`RouteKind::Udp`, champ `ice` du ticket).
4. Écrans : libellés de route (`messages.ts`), traductions en, ja, pt-BR (erreurs natives
   comprises).

### 18.6.1 Fait (09/12/2026, branche `claude/online-nat-3cce60`)

`netplay/ice.rs`, `netplay/signal.rs`, branchement dans `session.rs` (`host_signals`,
`guest_try_udp`), route `/signal` d'iNetbox, libellés de route, message `HOST_UNREACHABLE` + `nat`
(NAT symétrique chez l'invité). Essais locaux : 1 Mo aller-retour entre un faux RetroArch invité et
un RetroArch hôte en écho, fermeture de chaque côté, SDP trop longs, signatures (falsification,
clé changée, rejeu). **Rien d'essayé à deux accès Internet** (§18.9).

### 18.7 Risques

1. **SCTP de str0m 0.25 : retransmission minimale de 1 s** (`sctp-proto`, non réglable par
   str0m). Pendant le jeu RetroArch envoie à chaque image (60/s), donc une perte est réparée par
   la retransmission rapide (≈ un aller-retour + 50 ms) ; seule une perte en fin de rafale attend
   1 s. À mesurer avec pertes simulées (clumsy, 1 à 3 %). Plan B si c'est gênant : `IceAgent`
   seul + petite fiabilité à nous (délai = 2 × aller-retour) + chiffrement ChaCha20-Poly1305 dont
   les clés passent dans l'offre signée.
2. NAT symétrique des deux côtés (certains réseaux mobiles, CGNAT) : le perçage échoue, relais.
3. Le routeur du PC de développement ne fait pas de *hairpinning* : seul un essai à deux accès
   Internet valide le perçage (piège du Remote Play). L'essai local ne prouve que le mandataire.
4. Pare-feu Windows : la règle de blocage d'`iBox.exe` laissée par un « Annuler » bloque aussi
   l'UDP ; réutiliser la détection et le retrait de `remote_play/firewall.rs`.
5. Une partie de 4 = 3 connexions str0m chez l'hôte : CPU négligeable (quelques Ko/s), à vérifier.

### 18.8 Validation (atzski, 09/12/2026)

1. Ordre : **TCP direct d'abord**, puis UDP (§18.3), validé.
2. Dolphin : son trafic (UDP) pourrait passer par le même transport en canal non fiable, au lieu du
   tunnel d'iNetbox (moins de latence, moins de bande passante pour le serveur). Proposé **plus
   tard**, dans un second lot ; le tunnel reste le repli.

### 18.9 Essai réel à deux accès Internet

Préalable : iNetbox avec la route `/signal` (déployé, ou local pour l'essai), les deux iBox
construits depuis cette branche, amis entre eux, RetroArch et le même jeu des deux côtés, salon
**entre amis**. Second accès : partage de connexion d'un téléphone (4G/5G) sur le PC invité.

1. **UDP seul, NAT percé** : sur la box de l'hôte, désactiver UPnP (la porte TCP n'est alors plus
   ouverte, et l'UDP perce sans port ouvert). L'hôte crée le salon et lance ; l'invité
   rejoint. Attendu chez l'invité : ligne « Connexion directe UDP, NAT percé, N ms » (ou
   « (IPv6) » si les deux accès ont l'IPv6) ; chez l'hôte, l'invité marqué connecté. Jouer 5 min,
   noter les à-coups.
2. **Ordre des routes** : UPnP réactivé, même essai. Attendu : « Connexion directe, N ms » (TCP,
   la sonde passe d'abord).
3. **Fin de partie** : l'invité quitte RetroArch → l'hôte voit l'invité déconnecté en moins de 3 s ;
   relancer, puis l'hôte quitte → l'invité voit la fin.
4. **Repli** : sur le PC invité, bloquer l'UDP sortant d'`iBox.exe` dans le pare-feu Windows (règle
   temporaire) ; rejoindre. Attendu : passage au relais de libretro en 20 s au plus (8 s pour la réponse, 10 s pour ICE) (« Par le relais
   public… »), ou `HOST_UNREACHABLE` sans relais. Retirer la règle.
5. **Pertes** (risque 1) : sur l'invité, clumsy 1 % puis 3 % de pertes en UDP sur le port affiché
   par `netstat -ano | findstr iBox` ; noter si le jeu gèle plus d'une demi-seconde.
6. Renvoyer à Claude : captures de la ligne de route des deux côtés, `logs` d'iBox des deux PC,
   journaux `netplay-*.log` de RetroArch, et ce qui a gêné.

