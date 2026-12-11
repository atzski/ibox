# Banc d'essai du jeu en ligne (un seul PC)

Banc du 10/12/2026, branche `claude/banc-online-f3ccae`. But : éprouver le jeu en ligne d'iBox
(salons, poignée de main, relais iRelay, tunnel d'iNetbox, émulateurs) sans deuxième machine.

Notation : **[A]** automatisé et passé, **[M]** manuel (checklist §4), **[X]** constat de panne (§5).

---

## 1. Ce que contient le banc

| Pièce | Fichier | Rôle |
|---|---|---|
| Serveurs locaux | `scripts/banc-online/serveur.ts` | vrai iNetbox (base PGlite en mémoire) et vrai iRelay sur `127.0.0.1`, mêmes clés ; comptes `banc1` et `banc2` (amis), `banc3` (inconnu) ; imprime une ligne JSON (adresse, relais, jetons) |
| Clients simulés | `src-tauri/src/netplay/banc_tests.rs` | un client iBox par compte, au niveau Rust, avec le **code client réel** (`NetApi`, `ticket`, `compat`, `relay_api`, `relay_link`, `relay_bridge`, `psp_tunnel`) ; seuls les fenêtres et les émulateurs manquent |
| Lanceur | `scripts/banc-online.ps1` | `-Essais` (défaut), `-Serveur`, `-Construire`, `-Lancer` |

Les deux clients ont des profils séparés : chaque compte a son jeton, sa clé d'appareil Remote Play
(graine différente) et ses épinglages (`Pins::in_memory`). Rien n'est écrit sur le disque, ni dans
l'AppData : la base d'iNetbox est en mémoire et disparaît avec le processus.

### Lancer

```powershell
pwsh -NoProfile -File scripts/banc-online.ps1
```

Équivaut à `cargo test --lib netplay::banc_tests -- --nocapture --test-threads 1` avec `BANC_VERBEUX=1`
(étapes imprimées en `[banc] …`). Sans `services/inetbox/node_modules`, les essais du banc se sautent
(comme l'essai iRelay existant) : le script lance `npm ci` d'abord. Durée : une dizaine de secondes
une fois compilé.

Pour des essais à la main (deux vrais iBox) :

```powershell
pwsh -NoProfile -File scripts/banc-online.ps1 -Serveur
```

Port fixe 4390, comptes dans `Documents\iBox-banc-online\comptes.json` (mot de passe de test
commun, propre au banc). Puis, dans une autre fenêtre, `-Construire` (deux builds d'essai
`app.ibox.banc1` et `app.ibox.banc2`, compilés avec `IBOX_INETBOX_URL=http://127.0.0.1:4390`) et
`-Lancer` (tâches planifiées uniques, DevTools sur 9341 et 9342). L'iBox installé n'est jamais lancé
ni lu.

## 2. Scénarios automatisés

| Scénario | Essai | Ce qui est vérifié |
|---|---|---|
| Salon entre amis, poignée de main | `banc_salon_entre_amis_et_poignee_de_main` | création, invitation reçue, entrée sans manifeste puis manifeste publié, `compat::evaluate` sans problème, « prêt » vu par l'hôte, ticket signé par la clé d'appareil déclarée sur iNetbox, vérifié par l'invité (premier contact puis clé connue), ticket modifié refusé, passage en jeu, connexions, arrêt, fermeture |
| Salon public, inconnu | `banc_salon_public_rejoint_par_un_inconnu` | salon listé pour un inconnu, entrée, ticket ; vérification du ticket par l'inconnu (voir §5, B1) |
| Relais forcé | `banc_relais_force` | tickets iRelay demandés à iNetbox pour un vrai salon (hôte 0, invité 1, inconnu refusé), transport **UDP** puis **WebSocket** forcés, ponts `relay_bridge` de part et d'autre de faux émulateurs UDP, 50 aller-retours, arrivée et départ vus par l'hôte, plus de ticket une fois le salon fermé |
| iNetbox sans relais | `banc_sans_relais_repli_sur_le_tunnel` | `RELAY_OFF` rendu comme `RelayApiError::Off`, adresse du tunnel donnée |
| PPSSPP ad hoc (protocole) | `banc_ppsspp_adhoc_par_le_tunnel` | tunnel d'iNetbox réel (authentification, membre du salon, plafond de débit), serveur ad hoc de l'hôte (`adhoc.rs`), deux PSP simulées (paquets adhocctl et postoffice de PPSSPP) : présentation, groupe, l'invité voit l'hôte, paquet PDP de 9 000 octets arrivé entier |
| Dolphin par le tunnel | `banc_dolphin_par_le_tunnel` | salon Dolphin (manifeste `manifest-dolphin`), vrai tunnel d'iNetbox, `tunnel::host` devant un faux Dolphin hôte (écho UDP), `tunnel::guest` pour un faux Dolphin invité : `Joined`, 20 allers-retours, `Reached` |
| xemu, réseau local d'iNetbox | `banc_xemu_reseau_local` | salon xemu, route `/lan`, deux `lan::open_raw` (System Link) : trame diffusée par l'hôte reçue par l'invité, réponse directe, envoi direct de l'hôte. `lan::open` (Dolphin, XLink Kai) prend un port fixe : un seul membre par PC, hors banc |
| Invité RetroArch par la découverte LAN | `banc_ra_lan_pont_pour_vrai_retroarch` (ignoré, lancé par `scripts/banc-online/ra-lan.ps1`) | §40.7 de `docs/ANDROID.md` sans la Thor : vrai RetroArch hôte avec mot de passe, `ra_lan::GuestLan` vers lui (réponse de 688 octets à `RANQ`, port du pont), second vrai RetroArch sur le pont, boîte du mot de passe validée vide. `-Direct` : témoin, même chose sans le pont, l'hôte doit refuser |
| Refus de compatibilité | `banc_refus_de_version` | RetroArch 1.21.0 face à 1.22.2 et cœur différent : `CORE_VERSION_DIFFERS` et `RA_VERSION_DIFFERS`, publiés et vus par l'hôte (`failed`) ; RetroArch 1.16 : `RA_TOO_OLD` ; PPSSPP 1.19 face à 1.20 : `PPSSPP_VERSION_DIFFERS`, 1.20.3 face à 1.20.4 accepté |

## 3. Émulateurs et homebrews

Relevé du PC le 10/12/2026 : **PPSSPP 1.20.4** (`G:\PPSSPP`), Dolphin 2409, melonDS 1.1, Eden,
Azahar (données), Cemu. RetroArch n'est pas installé ; le banc a sa copie portable (autorisée par
atzski le 10/12/2026), seulement depuis le buildbot de libretro :

- `https://buildbot.libretro.com/stable/1.22.2/windows/x86_64/RetroArch.7z`, 202 509 078 octets
  (SHA-256 `b2139b1d0f9d4526dc6b5ce23cbb3efdc766096fa6f2c3df016818b486ac6372`), RetroArch 1.22.2 ;
- `https://buildbot.libretro.com/nightly/windows/x86_64/latest/fceumm_libretro.dll.zip`, 658 058 octets
  (SHA-256 `838a2f811f08d562a32e54f738e7c23623dc3fa39f8eda94a31bd7a3f51ba457`), cœur FCEUmm (GPL-2.0).

Archives dans `Documents\iBox-banc-online\telechargement-retroarch`, extraites dans
`Documents\iBox-banc-online\retroarch\RetroArch-Win64` (cœur dans `cores\`), avec le `tar` de Windows.
Rien d'installé dans le système.

Homebrews : dossier de test hors dépôt, `Documents\iBox-banc-online\roms`. Seulement des homebrews
libres, depuis leur source officielle (page de l'auteur ou dépôt GitHub de l'auteur).

## 4. Checklist manuelle (deux vrais iBox)

Prérequis : `-Serveur` lancé, `-Construire` puis `-Lancer`. Se connecter avec `banc1` dans l'iBox
banc 1 et `banc2` dans l'iBox banc 2 (identifiants dans `comptes.json`). Chaque iBox d'essai démarre
sur l'accueil de première installation : on peut le passer, ou tout faire par DevTools avec
`scripts/banc-online/cdp.mjs` (commandes Tauri, même chemin que l'interface) :

```powershell
node scripts/banc-online/cdp.mjs 9341 eval "invoke('emulator_add', {exePath:'C:/…/PPSSPPWindows64.exe'})"
```

Pour ne jamais toucher à la configuration d'un émulateur de atzski, le banc travaille sur une copie
portable (PPSSPP : l'exe et `assets` copiés dans `Documents\iBox-banc-online\ppsspp`, sans
`installed.txt`, donc carte mémoire dans `memstick\`).

1. **Salon et poignée de main.** banc 1 : Salons, créer un salon entre amis sur un jeu à deux,
   inviter banc2. banc 2 : l'invitation arrive, Rejoindre. Attendu : la ligne de banc2 passe à « Prêt »
   chez l'hôte, aucune pastille de problème.
2. **RetroArch.** Les deux iBox réglés sur le même RetroArch portable et le même cœur libre, même
   homebrew NES ou SNES. banc 1 : Lancer. Attendu : deux fenêtres RetroArch, banc2 « En jeu »,
   la manette du joueur 2 agit dans les deux fenêtres. Sur un seul PC la route est « Réseau local »
   (porte en `127.0.0.1`) ; le relais de libretro ne se force pas ici (il passe par Internet).
3. **PPSSPP ad hoc.** Sur un seul PC, deux PPSSPP ne peuvent pas tous deux joindre `127.0.0.1:27312`
   par des iBox différents : le serveur ad hoc de l'hôte et l'écoute de l'invité prennent le même port
   (§5, B3). Ce scénario demande deux PC, ou deux comptes Windows ne suffisent pas non plus (même pile
   réseau). Le protocole est couvert par l'essai automatisé.
4. **Relais forcé.** Pour Flycast ou melonDS : iNetbox local avec relais (défaut de `-Serveur`).
   Attendu : route « Par iNetbox ». Avec `--sans-relais` dans `serveur.ts`, repli sur le tunnel.
5. **Refus de version.** Régler chez banc 2 un autre RetroArch (ou un autre cœur). Rejoindre.
   Attendu : pastille « Versions différentes » chez l'invité et sur sa ligne chez l'hôte ; Lancer
   reste possible pour les autres membres.

## 5. Résultats et constats

Passage du 10/12/2026 sur la base `977eab5d` (1.0.65, non publiée), iNetbox 0.31.0 du dépôt ; RetroArch, Dolphin, xemu, `ra_lan` et essais instables le même jour après la fusion de `maj-1064` (`7d84c39d`).

| Scénario | Résultat |
|---|---|
| Salon entre amis, poignée de main | **[A] passe** : invitation, entrée, manifestes, ticket signé vérifié (premier contact puis clé connue), ticket modifié refusé, en jeu, fermeture |
| Salon public, inconnu | **[X] B1, corrigé** : ticket vérifié par l'inconnu (`host_devices`) |
| Ticket d'un salon public avec une adresse directe | **[A] passe** : iNetbox refuse (`DIRECT_FORBIDDEN`), la règle du §17 tient côté serveur |
| Relais forcé UDP | **[A] passe** : 50 aller-retours, 0,4 à 0,8 ms chacun en local |
| Relais forcé WebSocket | **[A] passe** ; **[X] B2, corrigé** : 31 ms par aller-retour en local, 0,6 ms après |
| iNetbox sans relais | **[A] passe** : `RELAY_OFF`, repli sur le tunnel |
| PPSSPP ad hoc, protocole par le vrai tunnel | **[A] passe** : groupe formé, paquet de 9 000 octets entier |
| Refus de version (RetroArch, cœur, PPSSPP) | **[A] passe** : codes attendus, problème vu par l'hôte |
| Deux vrais iBox, salon entre amis PPSSPP (CrossCraft) | **passe** : création, invitation reçue (relève de fond, 5 s), entrée, jeu de l'invité retrouvé par empreinte, les deux « Prêt » ; Lancer : PPSSPP de l'hôte ouvert, route « tunnel », ticket vérifié chez l'invité |
| Deux vrais iBox, invité PPSSPP sur le même PC | **[X] B3 attendu** : `PPSSPP_PORTS_BUSY`, message propre, rien de lancé |
| Deux vrais iBox, salon public rejoint par `banc3` | **[X] B1 confirmé** : « Ce salon n'existe plus. » chez l'inconnu alors que la partie est en cours (capture `Documents\iBox-banc-online\B1-salon-public-inconnu.png`) |
| Réglages PPSSPP remis après la partie | **[X] B4, corrigé** : PPSSPP jamais lancé, les réglages de la partie restaient |
| Deux vrais iBox, salon entre amis RetroArch (Concentration Room, FCEUmm) | **passe** : poignée de main, les deux « Prêt », Lancer : deux RetroArch ouverts, invité en route « Réseau local » (27 ms de sonde), chaîne TCP établie RetroArch invité → porte de l'iBox hôte → RetroArch hôte. L'hôte affiche la route « relais madrid » : c'est le relais public de libretro qu'il ouvre aussi par défaut (`netplay::relay`), pas un défaut. Le jeu n'est pas vérifié à l'œil (RetroArch en plein écran) |
| Dolphin par le tunnel (protocole) | **[A] passe** : 20 allers-retours, médiane 31 ms en local (B2 retrouvé) |
| xemu, réseau local d'iNetbox | **[A] passe** : diffusion, réponse et envoi direct |
| `ra_lan` avec deux vrais RetroArch (§40.7, points 1 et 2) | **passe** : réponse à la découverte de 688 octets au port du pont ; mot de passe vide validé chez l'invité, le pont réécrit le hachage, la connexion tient et l'invité est en jeu (captures `Documents\iBox-banc-online\ra-lan`). Témoin `-Direct` : même saisie sans le pont, l'hôte coupe. Reste à l'œil : l'entrée dans « Rafraîchir la liste des hôtes LAN » (le port 55435 est pris par le RetroArch hôte sur un seul PC) et le point 4 (relais public de libretro) |
| Essais instables `gate` et `psp_tunnel` | `psp_tunnel` **corrigé** ; `gate` **[X] B5**, voir ci-dessous |
| PPSSPP réel | **[X] B3** (limite d'un seul PC), voir ci-dessous |

### B1. Salon public ou privé : l'inconnu ne peut pas vérifier le ticket (corrigé le 10/12/2026)

Correction : route `GET /v1/netplay/lobbies/:id/host-devices` d'iNetbox (membres d'un salon ouvert, même forme
que la route des amis, fonction `netplay-host-devices` dans `/health`), `Lobbies::host_devices` côté iBox, appelé
par `session::guest_launch` pour tous les moteurs, PC et Android ; iNetbox plus ancien (`UNKNOWN_ROUTE`) : repli
sur `friend_devices`, donc salons entre amis inchangés. Essais : `services/inetbox/test/hostdevices.test.ts`,
`banc_salon_public_rejoint_par_un_inconnu` (échoue désormais si l'inconnu ne vérifie pas le ticket).
**Le serveur en ligne doit être mis à jour le jour J** (avec le relais) : sans lui, les salons publics
restent bloqués.

Constat d'origine :

`session::guest_launch` relève les appareils de l'hôte par `Lobbies::friend_devices`, qui appelle
`GET /v1/remote-play/friends/:id/devices`. iNetbox n'y répond qu'entre amis (`assertFriend`) : pour un
inconnu, 404 `NOT_FOUND`, que `NetApi` traduit en « Le salon n'existe plus. ». L'échec arrive avant le
choix du moteur : **aucun salon public ou privé ne peut démarrer entre inconnus**, quel que soit
l'émulateur (RetroArch, Dolphin, PPSSPP, moteurs de `session_engines`, Android). Les salons entre amis
ne sont pas touchés.

Piste : une route iNetbox réservée aux membres du salon, par exemple
`GET /v1/netplay/lobbies/:id/host-devices` (appareils actifs de l'hôte), une méthode
`Lobbies::host_devices`, et dans `guest_launch` un repli sur `friend_devices` quand la route manque
(`UNKNOWN_ROUTE`, iNetbox plus ancien). L'épinglage reste le même (premier contact puis clé connue).
L'essai `banc_salon_public_rejoint_par_un_inconnu` imprime le constat ; une fois corrigé, remplacer sa
branche `Err` par un échec.

### B2. Tunnel WebSocket : jusqu'à 15,6 ms d'attente par datagramme sortant sous Windows (moyen)

`tunnel::pump` lit la WebSocket avec un délai de 4 ms (`POLL`) avant d'envoyer ce qui attend dans le
canal. Sous Windows, ce délai est arrondi à l'horloge du système (15,6 ms par défaut) : chaque
datagramme sortant peut attendre une période entière. Mesure en local par le relais iRelay en
WebSocket : **31 ms par aller-retour** (deux envois), contre 0,5 ms en UDP ; **8 ms** avec l'horloge à
1 ms (`timeBeginPeriod(1)`, `BANC_HORLOGE_1MS=1` dans l'essai). Le même `pump` sert au tunnel
d'iNetbox (Dolphin, PPSSPP, Flycast, melonDS, Azahar, Eden) et au repli WebSocket d'iRelay : jusqu'à
~30 ms ajoutés à chaque aller-retour de jeu, en plus du réseau.

Pistes : écrire sans attendre la lecture (fil d'écriture séparé, ou socket non bloquante et attente
sur le canal), ou à défaut `timeBeginPeriod(1)` pendant la partie avec un `POLL` d'1 ms.

Corrigé le 10/12/2026 : `pump` attend les évènements au lieu d'un délai de lecture. La socket est non
bloquante ; le fil attend à la fois la socket et un réveil local (un octet UDP envoyé à soi-même par
chaque trame mise en file), par `WSAPoll` sous Windows et `poll` ailleurs. Mesure du banc (relais
forcé WebSocket, 50 aller-retours, trois passes) : **31,1 à 31,4 ms avant, 0,53 à 0,64 ms après** (UDP :
0,3 à 0,8 ms). Essai `pump_envoie_sans_attendre_l_horloge` (moins de 8 ms exigés en local) ; TLS vérifié
contre un écho public (`pump_tls_echo_public`, ignoré par défaut). Sert au tunnel d'iNetbox et au repli
WebSocket d'iRelay.

### B3. Deux PPSSPP sur un seul PC (limite du banc, pas un bogue)

PPSSPP joint toujours l'ad hoc sur les ports 27312 et 27313 ; iBox y tient le serveur de l'hôte et,
chez l'invité, l'écoute du tunnel, les deux sur `127.0.0.1`. Deux iBox sur le même PC se disputent
ces ports (l'invité obtient `PortsBusy`). Le protocole est couvert par l'essai automatique ; une vraie
partie PPSSPP demande deux PC (ou un PC et la Thor).

### B4. PPSSPP jamais lancé : réglages de la partie gardés pour de bon (corrigé ici)

Constaté sur les vrais iBox : avec un PPSSPP neuf (pas encore de `memstick\PSP\SYSTEM`), après une
partie en ligne, `ppsspp.ini` gardait `EnableWlan = True`, `proAdhocServer = 127.0.0.1`,
`AdhocServerRelayMode = 1`, le pseudo et l'adresse MAC de la partie. Cause :
`netplay::ppsspp::system_dir` passe par `smartconfig` (`locate`), qui refuse un dossier absent
(« lancez PPSSPP une fois ») ; rien n'est relevé, et PPSSPP enregistre à la sortie les valeurs de
`--appendconfig`. Cas courant : PPSSPP installé par iBox puis lancé la première fois pour une partie en
ligne (mode ad hoc et mode infrastructure de `servers.rs`). Avec une carte mémoire existante, les clés
sont bien retirées (vérifié trois fois, y compris en quittant le salon avant de fermer PPSSPP).

Correctif minime : `smartconfig::adapters::ppsspp::expected_root` (carte mémoire attendue, même
absente) en repli dans `netplay::ppsspp::system_dir`. Essai `premier_lancement_reglages_retires_apres`.

### B5. Essais réseau instables quand plusieurs processus de test tournent en même temps (petit)

Mesure : `netplay::` seul, 30 passes, **0 échec** ; 8 processus de test en parallèle (deux worktrees qui
lancent `cargo test` en même temps, par exemple), **20 échecs sur 80**, surtout
`gate::tests::recopie_dans_les_deux_sens_avec_le_debut` (15), parfois `retroarch_absent_connexion_refermee`,
`relay`, `tunnel`, `ice`.

- `psp_tunnel::tests::trame_perdue_ferme_le_flux` : délai fixe de 100 ms entre deux écritures. Sous
  charge, l'invité lisait les deux d'un coup, une seule trame (jetée) partait, pas de trou, pas de
  fermeture. **Corrigé** : l'essai attend que le faux iNetbox ait compté la présentation
  (`fake_inetbox_counted`). Plus aucun échec sous la même charge.
- `gate` : c'est `Closed` qui manque (gate.rs:657, délai de 3 s). La pompe côté client ne voit la
  fermeture du client qu'à la fermeture de la porte, même avec une lecture à 5 s au lieu de 250 ms :
  ce n'est donc pas le délai de lecture. Piste vérifiée sous Windows : une écoute sur `0.0.0.0:P` (la
  porte) et une autre sur `127.0.0.1:P` (faux RetroArch, ou port « libre » de
  `free_local_port` repris par un autre processus) coexistent, et une connexion vers `127.0.0.1:P` va à
  la plus précise. Entre processus de test, des connexions peuvent donc se croiser. Côté produit, un
  programme qui écoute sur `127.0.0.1:P` détourne les connexions locales de la porte.
  Piste de correctif : `SO_EXCLUSIVEADDRUSE` sur les écoutes de la porte (création de la socket avant
  `bind`, donc `socket2` ou `windows-sys`), et des ports d'essai réservés plutôt que libérés. Non fait
  ici (dépendance et code de la porte) : pour la session des moteurs.

### Autres remarques

- **Session iNetbox partagée entre builds.** La session est rangée dans le coffre Windows sous une clé
  tirée de l'adresse du serveur et du profil (`inetbox.rs`, `credential`), pas de l'identifiant de
  l'app : deux builds d'essai branchés sur la même adresse partagent le même compte. Le banc écrit
  l'adresse du banc 2 avec une barre finale. Sans effet pour les joueurs (un seul iBox par PC).
- **Délai de démarrage.** Chaque essai relance Node et tsx (2 à 3 s) ; les 8 essais prennent 25 à
  70 s.
- **RetroArch invité.** Quand l'hôte a un mot de passe, RetroArch ouvre toujours la boîte de saisie,
  même avec `netplay_password` réglé dans sa configuration : c'est bien ce que `ra_lan` attend.
- **iBox d'essai et RetroArch.** `netplay_leave` ne ferme pas RetroArch ; le banc l'arrête lui-même.
- **Homebrews retenus** : CrossCraft Classic (PSP, MPL-2.0,
  `github.com/CrossCraft/CrossCraft-Classic`, version 1.3) pour l'entrée d'un jeu PSP dans les salons ;
  Concentration Room de Damian Yerrick (NES, GPL-3.0, `github.com/pinobatch/croom-nes`, version 0.02a,
  `croom.nes`, 24 592 octets, deux joueurs) pour RetroArch, dans `roms\nes\croom`.
