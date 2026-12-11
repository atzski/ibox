# Relais réseau d'iBox (iRelay)

Conception et contrat du 10/12/2026, branche `claude/online-relais-24b0ae`. Suite de
`ETUDE-AU-DELA-RETROARCH.md` (§5) et de `docs/ONLINE-MULTIPLAYER.md` (§8.5, §8.6, §17, §18).

Notation : **[V]** vérifié dans la source citée (§9), **[S]** supposé, **[iBox]** constaté dans le code.

**Rien n'est déployé.** Le service est écrit et éprouvé en local. Le déploiement attend le feu vert de
atzski (§8).

---

## 1. Le problème

- La règle des salons publics (§17) : **jamais l'adresse de l'hôte à un inconnu**. Seul RetroArch a un
  relais tout fait, celui de libretro (`RATS`, §1.6).
- iNetbox a déjà un **tunnel WebSocket** par salon (`/v1/netplay/lobbies/:id/tunnel`, 0.30.0) et un
  **commutateur Ethernet** (`/lan`, 0.31.0), utilisés par Dolphin et PPSSPP [iBox]. Ils marchent, mais :
  - ils passent par **TCP** : un paquet perdu retarde tous les suivants (ENet, le System Link de xemu
    et le jeu sans fil d'Azahar sont faits pour de l'UDP qui perd) ;
  - ils passent par **Render**, qui n'ouvre pas d'UDP public et dont le trafic sortant est compté (plan
    Pro : 25 Go par mois, toute l'activité d'iNetbox comprise) [iBox, Publication.md] ;
  - un salon xemu à 4 (trames Ethernet complètes) peut à lui seul peser plusieurs centaines de Ko/s [S].

Il faut donc un relais **UDP**, hors de Render, que tous les moteurs partagent.

## 2. Ce qui existe ailleurs (recherche)

| Projet | Ce qu'il fait | Ce qu'on en retient |
|---|---|---|
| **aemu / aemu_postoffice** (PPSSPP, Kethen) | Deux serveurs TCP : `adhocctl` (27312, mise en relation) et le relais « postoffice » (27313) depuis PPSSPP 1.20 ; serveur en Node.js, passé en TypeScript début 2026 ; un correctif récent empêche un client malveillant de faire tomber le serveur par des envois trop gros [V] | Un relais **par jeu** en Node tient la charge. Les bornes de taille sont vitales. iBox tient déjà ces deux serveurs chez l'hôte (`adhoc.rs`) [iBox] : PPSSPP n'a besoin que d'un transport. |
| **pro_adhoc_server** (PRO Online) | Ancêtre d'aemu, serveur `adhocctl` seul, le trafic de jeu reste direct [V, fork annoncé par aemu] | Rien à héberger de plus. |
| **Salles Citra / Azahar** (`citra-room`) | Serveur ENet (UDP, 24872), chaque membre envoie ses paquets à la salle, qui les renvoie à tous ; 16 membres au plus [V] | Topologie **en étoile avec diffusion** : c'est exactement un commutateur. Notre relais doit savoir faire « à tous ». |
| **Ryujinx LDN** | Serveur maître TCP (port 30456 dans l'implémentation communautaire) avec mode relais, et un mode direct en UPnP ; `ryu_ldn_nx` relie une vraie Switch au même serveur [V] | Même idée : un relais générique de trames locales, plus un mode direct facultatif. Switch hors périmètre aujourd'hui. |
| **Serveur de traversée Dolphin** | UDP 6262/6226, coordonne seulement le perçage du NAT, ne relaie rien [V, étude §3.1] | Il ne cache pas l'adresse : inutilisable en salon public. |
| **Tunnel UDP de xemu** | Encapsule les trames de la carte réseau émulée vers **une** adresse distante [V, étude §3.6] | Point à point : à plus de deux, il faut un commutateur (le relais en est un). |
| **RPCN** (RPCS3) | Serveur recréé, auto-hébergeable (AGPL), jeu en pair à pair avec UPnP [V, étude §3.8] | Rien à relayer chez nous : assistant de configuration. |
| **TURN** (RFC 8656, coturn) | Relais UDP générique ; identifiants temporaires « API REST » : nom = horodatage d'expiration, mot de passe = HMAC du nom par un secret partagé entre le service web et le serveur TURN [V] | **Le modèle de ticket** : le relais ne connaît aucun compte, il vérifie une signature et une date. Mais TURN est fait pour du pair à pair WebRTC (allocations, permissions par adresse), trop lourd pour des émulateurs qui parlent UDP en clair. |
| **DERP** (Tailscale) | Relais de dernier recours, sur HTTPS, adresse les pairs par clé publique et non par IP ; le client garde le plus proche d'après la latence [V] | Adresser les membres par **numéro**, jamais par IP ; repli sur un flux HTTPS quand l'UDP est bloqué ; carte des relais servie par le serveur central. |
| **ZeroTier** | Racines + relais quand le direct échoue, réseau Ethernet virtuel complet [S] | Trop général : il faudrait un pilote réseau chez le joueur. Écarté. |

## 3. Choix d'architecture

**Un seul relais générique, par salon, en UDP, avec repli WebSocket. Pas de serveur dédié par moteur.**

- Un salon = un **commutateur à numéros** : hôte = 0, invités = 1 à 254, 255 = « tous les autres ».
  - En étoile (Dolphin, PPSSPP, Azahar hébergé chez l'hôte) : les invités écrivent à 0, l'hôte répond à
    chaque numéro. C'est le tramage du tunnel d'iNetbox [iBox], sans en changer la logique.
  - En diffusion (xemu System Link, réseau local Dolphin) : chacun écrit à 255 ou à un numéro.
- Les serveurs propres aux moteurs (salle Azahar, `adhocctl` et postoffice de PPSSPP) tournent **chez
  l'hôte**, dans l'émulateur ou dans iBox [iBox, `adhoc.rs`]. Le relais ne transporte que des octets :
  aucun code d'émulateur à maintenir sur le serveur, aucune version à suivre.
- **Authentification par ticket de salon** (modèle TURN REST) : iNetbox, qui connaît les salons et les
  membres, signe un ticket court (HMAC-SHA256, secret partagé). Le relais ne connaît ni compte ni base
  de données ; il vérifie la signature, la date et le numéro.
- **Repli WebSocket** sur le même service (`wss://…/v1/relay`) quand l'UDP est bloqué (réseaux
  d'entreprise, certains Wi-Fi publics). Les paquets y sont identiques.
- Le **tunnel WebSocket d'iNetbox reste** le repli quand aucun relais n'est configuré
  (`RELAY_OFF`) : rien de ce qui marche aujourd'hui ne casse.
- Écrit en **TypeScript/Node** dans `services/inetbox/src/relay/` (même dépôt, mêmes outils, mêmes tests
  qu'iNetbox), lancé comme un **processus à part** (`npm run relay`) chez un hébergeur qui ouvre l'UDP.
  Node suffit : aemu_postoffice tient la même charge en Node [V]. Si un jour il faut plus, le protocole
  se réécrit en Rust sans changer les clients.

```text
 Dolphin/Azahar/xemu ──UDP local──► iBox invité ══ UDP (ou WSS) ══► iRelay ══► iBox hôte ──UDP local──► émulateur hôte
                                         ▲                                         ▲
                                         └──── ticket signé ◄── iNetbox ──► ticket signé
```

## 4. Contrat iNetbox (à brancher côté moteurs)

### `POST /v1/netplay/lobbies/:id/relay`

Réservé aux membres d'un salon ouvert (même contrôle que `/tunnel`). Corps vide. Réponse `200` :

```json
{
  "relay": { "id": "fra1", "udp": "relay-fra1.example.net:24600", "ws": "wss://relay-fra1.example.net/v1/relay" },
  "ticket": "v1.k1.eyJ…<charge>.…<signature>",
  "peer": 0,
  "maxPeers": 16,
  "ttl": 120,
  "refreshIn": 45
}
```

- `peer` : 0 pour l'hôte, 1 à 254 pour un invité, **stable** pour un même compte tant que le salon vit
  (une reconnexion garde son numéro).
- Le relais d'un salon est choisi à la première demande et ne change plus : tous les membres
  tombent sur le même.
- Redemander un ticket avant `ttl` (conseillé : toutes les `refreshIn` secondes) et l'envoyer au relais
  par `REFRESH`. Un membre retiré du salon n'obtient plus de ticket : le relais le coupe au plus tard
  à l'expiration du sien (120 s).
- Erreurs : `404 RELAY_OFF` (aucun relais configuré : utiliser le tunnel d'iNetbox), `404`/`410` salon
  inconnu ou fermé, `403` non membre, `429` trop de demandes (30 par minute et par compte).
- Fonction annoncée dans `/health` : `netplay-relay`.

### Ticket

`v1.<kid>.<charge en base64url>.<signature en base64url>` ; signature = HMAC-SHA256(secret[kid],
`v1.<kid>.<charge>`). Charge JSON : `{ "l": salon, "p": numéro, "m": membres max, "r": id du relais,
"e": expiration (secondes Unix) }`. Pas de compte, pas de pseudo, pas d'adresse. Le client n'a pas à
lire la charge : il la recopie.

Plusieurs clés (`kid`) sont acceptées à la fois : on change de secret sans couper les salons.

## 5. Protocole iRelay v1 (UDP et WebSocket)

Chaque paquet commence par `0x49` (« I »), `0x01` (version), puis un octet de type. Entiers en gros-boutiste.
`session` = 8 octets donnés par le relais à l'accueil.

Client vers relais :

| Type | Nom | Corps |
|---|---|---|
| `0x01` | HELLO | ticket (ASCII, 600 octets au plus) |
| `0x02` | PING | session, nonce (u32) |
| `0x03` | REFRESH | session, nouveau ticket |
| `0x04` | BYE | session |
| `0x10` | DATA | session, destinataire (u8 : numéro, 255 = tous les autres), données |

Relais vers client :

| Type | Nom | Corps |
|---|---|---|
| `0x81` | WELCOME | session, mon numéro (u8), membres max (u8), secondes avant expiration (u32), présents (32 octets, un bit par numéro) |
| `0x82` | PONG | nonce (u32), présents (32 octets) |
| `0x83` | REFRESHED | secondes avant expiration (u32) |
| `0x84` | JOIN | numéro (u8) |
| `0x85` | LEAVE | numéro (u8) |
| `0x90` | DATA | expéditeur (u8), données |
| `0xFF` | ERROR | code (u8) |

Codes d'erreur : 1 `BAD_TICKET`, 2 `EXPIRED`, 3 `FULL`, 4 `WRONG_RELAY`, 5 `RATE_LIMITED`,
6 `UNKNOWN_SESSION`, 7 `REPLACED`, 8 `BUSY` (relais plein).

Règles :

- Après HELLO, la session est liée à **l'adresse source** (UDP) ou à la connexion (WebSocket). Un paquet
  d'une autre adresse avec la bonne session est ignoré ; le client refait HELLO (changement de réseau,
  NAT qui renumérote). Un nouveau HELLO du même numéro **remplace** l'ancien (`REPLACED` à l'ancien).
- PING toutes les 5 s ; sans paquet pendant 30 s, le membre est retiré (`LEAVE` aux autres). PONG porte
  la liste des présents : un JOIN ou un LEAVE perdu se rattrape au PONG suivant.
- Données : 1 400 octets au plus par paquet DATA en UDP (sous la MTU de 1 500 avec les en-têtes
  IP, UDP et iRelay). 4 096 en WebSocket. Au-delà, le paquet est jeté.
- Le relais ne renvoie jamais à une adresse non authentifiée plus d'octets qu'il n'en a reçu (WELCOME,
  49 octets, est plus court que tout HELLO valide ; ERROR fait 4 octets) : pas d'amplification.
- Aucune adresse, aucun contenu, aucun identifiant de salon dans les journaux : des compteurs seulement.

### Limites (réglables par variables d'environnement)

| Limite | Défaut |
|---|---|
| Débit par membre (entrant) | 512 Ko/s, rafale 1 Mo ; 2 000 paquets/s |
| Débit par salon (sortant, diffusion comptée par destinataire) | 4 Mo/s |
| Débit total du relais (sortant) | 60 Mo/s (plafond de facture) |
| Membres par salon | celui du ticket, 16 au plus |
| Salons / sessions simultanés | 2 000 / 8 000 |
| HELLO par adresse IP | 20 par 10 s |
| Silence avant retrait | 30 s |

Au-delà d'un débit, les paquets sont **jetés** (comme un vrai réseau) ; au-delà de 10 jets par
seconde, un `ERROR RATE_LIMITED` part, au plus une fois par seconde.

## 6. Client Rust (`src-tauri/src/netplay/relay_*.rs`)

- `relay_proto.rs` : codage et décodage des paquets, sans réseau (vecteurs partagés avec le serveur :
  `services/inetbox/test/fixtures/relay-vectors.json`).
- `relay_link.rs` : une connexion au relais.
  - `RelayLink::connect(&RelayTicket, Transport)` (`Udp`, `WebSocket`, ou `Auto` = UDP puis WebSocket
    si aucun WELCOME en 3 s) ;
  - `send(dest, &[u8])`, `events() -> Receiver<RelayEvent>` (`Data { from, bytes }`, `Join(n)`,
    `Leave(n)`, `Lost`), `peer()`, `present()`, `rtt()`, `close()` ;
  - `refresh(ticket)` : ticket neuf demandé à iNetbox par l'appelant (`relay_api::ticket`), à passer
    toutes les `refreshIn` secondes ; le lien refait seul HELLO s'il perd le relais.
- `relay_api.rs` : `ticket(base, token, lobby) -> Result<RelayTicket, RelayApiError>`
  (`RelayApiError::Off` = pas de relais, prendre le tunnel d'iNetbox).
- `relay_bridge.rs` : ponts prêts pour les émulateurs UDP, même forme que `tunnel.rs` :
  - `host(link, emulator_port)` : une socket UDP locale par invité vers `127.0.0.1:<port de l'émulateur>` ;
  - `guest(link) -> local_port` : l'émulateur invité se connecte à `127.0.0.1:<local_port>` ;
  - `switch(link, emulator_port)` : réseau local (xemu `net.udp.remote_addr`), trames vers 255.

Ce que fait la session « moteurs » pour un émulateur UDP : demander le ticket, ouvrir `RelayLink`
(`Auto`), puis `host` ou `guest` (ou `switch`), lancer l'émulateur vers le port local, rafraîchir le
ticket. Sur `RelayApiError::Off`, prendre `tunnel.rs` comme aujourd'hui.

## 7. Moteurs couverts

| Moteur | Mode | Transport conseillé |
|---|---|---|
| Dolphin (GameCube, Wii) | étoile, `host`/`guest` | UDP |
| Dolphin en réseau local (BBA) | `switch` | UDP |
| Azahar (3DS, salle chez l'hôte) | étoile | UDP |
| xemu (System Link) | `switch` | UDP |
| PPSSPP ad hoc (flux TCP portés par `psp_tunnel.rs`) | étoile | WebSocket (un flux TCP ne supporte pas la perte) |
| RetroArch | relais de libretro, inchangé | — |
| Xenia (fork netplay), PCSX2, RPCS3 | hors relais (serveurs tiers ou pair à pair) | — |

## 8. Déploiement (préparé, non fait)

Rien n'est en ligne. Tout ce qui suit attend le feu vert de atzski.

### 8.1 Où et pourquoi

- **iNetbox reste sur Render** (Francfort, service iNetbox, dépôt privé
  `atzski/inetbox-server`, déploiement par patch `-p3`, voir le coffre, Publication.md). Il gagne la route
  `POST /v1/netplay/lobbies/:id/relay` et la fonction `netplay-relay`. Sans `RELAY_SECRETS` et
  `RELAY_SERVERS`, la route répond `RELAY_OFF` et iBox garde le tunnel : déployer iNetbox avant le relais
  ne change rien pour les joueurs.
- **Le relais va sur un petit serveur virtuel en Allemagne** : Render n'ouvre pas d'UDP public. Hetzner
  Cloud à Falkenstein ou Nuremberg (à quelques millisecondes de Render et Neon à Francfort), Debian 12,
  2 vCPU, 4 Go, IPv4. Fly.io reste possible (`fly.toml.example`, UDP sur `fly-global-services`) mais
  facture chaque gigaoctet sortant et l'adresse IPv4 dédiée qu'exige l'UDP.
- **Un nom de domaine** pour le TLS du repli WebSocket : `relay-fra1.<domaine>`, enregistrement A (et AAAA)
  vers l'adresse du serveur. Caddy obtient le certificat tout seul (il lui faut le port 80 ouvert). Sans
  domaine à soi, un nom du type `<ip-en-tirets>.sslip.io` marche aussi avec Caddy, mais moins proprement.

### 8.2 Fichiers (`services/inetbox/relay/`)

| Fichier | Rôle |
|---|---|
| `deploy-relay.ps1` | depuis ce PC : `Secret`, `Install`, `Deploy`, `Check`, `Status`, `Rollback`, `Stop` |
| `server-setup.sh` | sur le serveur (lancé par le précédent) : paquets, pare-feu, Caddy, service, versions |
| `inetbox-patch.ps1` | prépare le commit d'iNetbox pour Render dans un clone temporaire ; pousse seulement avec `-Push` |
| `irelay.service` | service systemd (utilisateur `irelay`, système en lecture seule, redémarrage auto) |
| `Caddyfile.example` | TLS et proxy vers `127.0.0.1:8080` (repli WebSocket et `/health`) |
| `Dockerfile.relay`, `fly.toml.example` | variante Fly.io ou conteneur |
| `relay.env.example` | relais local (`npm run relay:dev`) |

Et `npm run relay:check` (`src/relay/check.ts`) : vérifie un relais de l'extérieur, voir 8.4.

Disposition sur le serveur : `/opt/irelay/releases/<date>/` (trois versions gardées), `/opt/irelay/current`
(lien vers celle en service), `/etc/irelay.env` (`RELAY_ID`, `RELAY_SECRETS`, droits 600). Pare-feu `ufw` :
22/tcp, 80/tcp, 443/tcp, 24600/udp, rien d'autre. Le port 8080 du relais n'écoute que sur `127.0.0.1`.

Le secret partagé vit dans `services/inetbox/.env.relay-check` sur ce PC (ignoré par git, à recopier dans le
gestionnaire de mots de passe), sur le serveur dans `/etc/irelay.env`, et sur Render dans `RELAY_SECRETS`.
Il passe au serveur par l'entrée standard de `ssh`, jamais sur une ligne de commande.

### 8.3 Jour J

Préalables, faits une fois par atzski dans les consoles : serveur créé (Debian 12, clé SSH de ce PC),
nom `relay-fra1.<domaine>` pointé vers son adresse. Puis, depuis `services/inetbox/relay/` sur la branche
fusionnée :

```powershell
# 0. Version d'iNetbox : 0.31.0 -> 0.32.0 dans src/app.ts et les 3 essais qui l'attendent
#    (netplay, remoteplay, security), commit dans iBox.
# 1. iNetbox sur Render (route du relais, encore RELAY_OFF) ; -From = dernier commit iBox déployé
.\inetbox-patch.ps1 -From d3a1500b -Push
# 2. Secret partagé
.\deploy-relay.ps1 -Action Secret
# 3. Relais : installation complète, puis vérification de l'extérieur
.\deploy-relay.ps1 -Action Install -Server root@<ip> -Domain relay-fra1.<domaine>
```

4. Sur Render, service iNetbox, Environment : `RELAY_SECRETS` = la valeur de `.env.relay-check` (après
   `RELAY_SECRETS=`), `RELAY_SERVERS` = la ligne affichée par l'étape 3
   (`[{"id":"fra1","udp":"relay-fra1.<domaine>:24600","ws":"wss://relay-fra1.<domaine>/v1/relay"}]`).
   Enregistrer : Render redémarre le service (environ 1 minute).
5. Essai réel à deux accès Internet (procédure du §16 de `ONLINE-MULTIPLAYER.md`, salon Dolphin), puis une
   partie PPSSPP. Pendant la partie, `.\deploy-relay.ps1 -Action Status -Server root@<ip>` doit montrer
   des joueurs et des octets qui montent ; sinon iBox est resté sur le tunnel (ticket refusé ou relais
   injoignable).

Mises à jour suivantes du relais : `.\deploy-relay.ps1 -Action Deploy -Server root@<ip> -Domain
relay-fra1.<domaine>` (nouvelle version à côté de l'ancienne, bascule, retour automatique si `/health` ne
répond pas dans les 20 s).

### 8.4 Vérifications après déploiement

`.\deploy-relay.ps1 -Action Check -Domain relay-fra1.<domaine>` (lancé aussi à la fin d'`Install` et de
`Deploy`) passe par `npm run relay:check` :

1. `https://relay-fra1.<domaine>/health` : `service: irelay`, version, identifiant ;
2. deux faux joueurs (hôte et invité) signent leurs tickets avec le secret, entrent dans un salon jetable
   et s'échangent des données en **UDP**, en **WebSocket**, puis **l'un en UDP et l'autre en WebSocket** ;
   aller-retour médian affiché (attendu : 15 à 40 ms depuis la France) ;
3. ``<iNetbox>/health` (adresse dans inetbox.txt)` annonce `netplay-relay`.

Sortie `Tout passe.` et code 0, sinon une ligne `ÉCHEC` par point. Essayé le 10/12/2026 contre un relais
local : les trois échanges passent ; avec un mauvais secret, le relais répond `ERROR 1` (ticket faux).

À vérifier en plus à la main, une fois : le pare-feu (`ufw status` dans `-Action Status`), le certificat
(le navigateur ouvre `https://relay-fra1.<domaine>/health` sans alerte), et que `/etc/irelay.env` est en 600.

### 8.5 Surveillance

- **`/health` du relais**, public, sans adresse ni salon : `lobbies`, `sessions` (en ce moment),
  `peakLobbies`, `peakSessions`, `uptime`, `packetsIn`, `bytesIn`, `packetsOut`, `bytesOut`, `dropped`
  (paquets jetés par les limites), `refused` (HELLO refusés). Compteurs depuis le dernier démarrage.
- **Journal** : une ligne `irelay_stats` toutes les 5 minutes (mêmes compteurs), lue par
  `.\deploy-relay.ps1 -Action Status -Server root@<ip>`, qui montre aussi l'état des services et le trafic
  du mois relevé par `vnstat` (celui que compte l'hébergeur).
- **Alerte de panne** : ajouter `https://relay-fra1.<domaine>/health` au message `#status` du bot Discord
  (il interroge déjà `/health` d'iNetbox toutes les 5 minutes), ou un moniteur HTTP gratuit. Suite à faire
  dans le dépôt du bot, pas ici.

Seuils qui doivent faire regarder :

| Signe | Lecture | Geste |
|---|---|---|
| `dropped` dépasse 1 % de `packetsOut` | limites trop serrées pour un moteur, ou relais saturé | relever `RELAY_PEER_KBPS` / `RELAY_LOBBY_KBPS` dans `/etc/irelay.env`, redémarrer |
| `refused` grimpe vite sans joueurs | quelqu'un frappe à la porte (tickets faux) | rien tant que le débit tient ; sinon changer de secret |
| `sessions` proche de 8 000 ou processeur au plafond | succès | serveur plus gros, ou deuxième relais (`ams1`) dans `RELAY_SERVERS` |
| trafic du mois au-delà de 15 To (`vnstat`) | proche des 20 To inclus | lire 8.7 ; `RELAY_TOTAL_MBPS` borne le débit |
| `/health` muet | relais arrêté | `-Action Status`, puis `Rollback` ou `Stop` (8.6) |

### 8.6 Retour arrière

Du plus léger au plus lourd :

1. **Mauvaise version du relais** : `.\deploy-relay.ps1 -Action Rollback -Server root@<ip>` remet la version
   précédente en moins d'une minute (`Deploy` le fait déjà seul si `/health` ne répond pas). Essayé le
   10/12/2026 avec des services simulés : version cassée rejetée, version précédente rétablie.
2. **Ne plus passer par le relais** : sur Render, effacer `RELAY_SERVERS` et enregistrer. La route répond
   `RELAY_OFF`, les nouvelles parties prennent le tunnel d'iNetbox comme avant. Les parties en cours sur le
   relais ne reçoivent plus de nouveau ticket et s'arrêtent au plus tard 120 s après ; relancées, elles
   passent par le tunnel.
3. **Couper tout de suite** : `.\deploy-relay.ps1 -Action Stop -Server root@<ip>`. Les parties en cours
   perdent le relais aussitôt (`Lost`). À faire avec l'étape 2, sinon iBox continue de demander des
   tickets pour un relais muet ; il retombe alors sur le tunnel, mais plus lentement.
4. **Mauvaise version d'iNetbox** : dans le clone d'`atzski/inetbox-server`, `git revert` du commit et
   push ; ou, sur Render, « Rollback » vers le déploiement précédent. La version 0.31.0 ne connaît pas la
   route : iBox la prend pour `RELAY_OFF` (même repli).
5. **Secret dévoilé** : `RELAY_SECRETS=k2:<nouveau>,k1:<ancien>` des deux côtés (la première clé signe),
   attendre 2 minutes, retirer `k1`. Aucune coupure.
6. **Abandon** : étapes 2 et 3, puis supprimer le serveur dans la console Hetzner. Rien d'autre n'en dépend.

### 8.7 Coût et bande passante

Bande passante par joueur (ce que le relais lui renvoie), **ordres de grandeur à confirmer** par
`bytesOut` après les premières semaines :

| Moteur | Trafic | Sortant par joueur |
|---|---|---|
| Dolphin (entrées de manette) | 60 paquets/s, petits | 5 à 20 Ko/s |
| PPSSPP ad hoc | selon le jeu | 10 à 100 Ko/s |
| Azahar (sans fil local 3DS), melonDS | trames Wi-Fi | 50 à 200 Ko/s |
| xemu (liaison système) | trames Ethernet, 30 à 60/s | 30 à 100 Ko/s |

Avec 50 Ko/s par joueur en moyenne, une heure de jeu d'un joueur fait environ 180 Mo sortants :

| Activité par mois | Sortant du relais | Dans les 20 To inclus |
|---|---|---|
| 100 heures-joueur | ~18 Go | 0,1 % |
| 1 000 heures-joueur | ~180 Go | 0,9 % |
| 10 000 heures-joueur | ~1,8 To | 9 % |

Le trafic entrant est du même ordre ; il n'est pas facturé chez Hetzner. Le processeur suit le nombre de
paquets (60 par seconde et par joueur environ, autant en sortie) : quelques centaines de joueurs simultanés
tiennent sur 2 vCPU. Le plafond `RELAY_TOTAL_MBPS` (60 Mo/s par défaut) borne la facture même en cas d'abus.

Prix (relevés le 10/12/2026, **à relire le jour venu**) :

- **Hetzner CX23** (2 vCPU, 4 Go) : environ 5,50 € par mois hors taxes après la hausse de juin 2026,
  plus 0,50 € pour l'IPv4, soit environ 6 € ; ou CAX11 (ARM) vers 6,50 €. Trafic inclus annoncé à 20 To
  dans l'UE, dépassement facturé au téraoctet. Des articles d'octobre 2026 signalent que ces offres
  « économiques » n'étaient pas toujours commandables ; la gamme au-dessus (CPX) coûte quelques euros de plus.
- **Fly.io** : petite machine à quelques dollars, IPv4 dédiée (exigée par l'UDP) à 2 $ par mois, et le
  trafic sortant facturé au gigaoctet : 180 Go par mois coûteraient alors quelques dollars de plus.
- **Côté Render** : presque rien. Un ticket fait moins d'un kilo-octet, demandé toutes les 45 s par joueur.
  Le relais **retire** au contraire du trafic à Render : aujourd'hui les parties passent par le tunnel
  WebSocket d'iNetbox, qui compte dans les 25 Go sortants inclus du plan Pro.

Budget à prévoir : **environ 6 à 10 € par mois** pour le relais, sans dépassement tant que l'activité reste
sous plusieurs dizaines de milliers d'heures-joueur par mois.

## 9. Sources (lues le 10/12/2026)

- aemu_postoffice et aemu : [dépôt aemu](https://github.com/kethen/aemu), [notes de version de
  aemu_postoffice](https://newreleases.io/project/github/Kethen/aemu_postoffice/release/2026-03-15),
  [wiki PPSSPP, multijoueur](https://github.com/hrydgard/ppsspp/wiki/How-to-play-multiplayer-games-with-PPSSPP),
  [Ad-Hoc Multiplayer](https://www.ppsspp.org/docs/multiplayer/how-to-play)
- Citra / Azahar : [aide multijoueur](https://citra.azahar-emu.org/help/feature/multiplayer/),
  [annonce du réseau](https://citra.azahar-emu.org/entry/announcing-networking-support/),
  [image citra-room](https://hub.docker.com/r/k4rian/citra-room)
- Ryujinx LDN : [serveur communautaire](https://awesome.ecosyste.ms/projects/github.com%2Ftsrberry%2Fryujinx-ldnserver),
  [ryu_ldn_nx, architecture](https://ethiquema.github.io/ryu_ldn_nx/guides/architecture/),
  [protocole RyuLdn](https://ethiquema.github.io/ryu_ldn_nx/reference/protocol/),
  [ldn_mitm](https://www.github.com/spacemeowx2/ldn_mitm)
- TURN : [coturn, `use-auth-secret`](https://manpages.ubuntu.com/manpages/noble/man1/coturn.1.html),
  [brouillon « A REST API For Access To TURN Services »](https://datatracker.ietf.org/doc/html/draft-uberti-behave-turn-rest)
- DERP : [Tailscale, DERP servers](https://tailscale.com/kb/1232/derp-servers),
  [paquet Go `derp`](https://pkg.go.dev/tailscale.com/derp)
- Fly.io : [UDP et TCP](https://fly.io/docs/networking/udp-and-tcp)
- Dolphin, xemu, RPCS3 : sources de `ETUDE-AU-DELA-RETROARCH.md` §7.
- Prix Hetzner (relevés le 10/12/2026) : [ajustement de prix, Hetzner](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/),
  [hausses de 2026, Northflank](https://northflank.com/blog/hetzner-cloud-server-price-increases),
  [offres économiques et disponibilité, Bitdoze](https://www.bitdoze.com/hetzner-cloud-cost-optimized-plans/)
