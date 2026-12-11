# « Depuis mon PC » : jouer aux jeux de son PC sur un autre appareil (étude, 1.0.45)

> État : **P1, réveil et P2 implémentés** (§9, §10) ; (plan validé par atzski le 2026-12-01), testés en unitaires et
> par un échange complet avec un PC simulé ; **jamais essayés entre deux appareils** (§9.4).
> Branche `claude/pc-stream-1045-10381d`, partie de `claude/maj-1045` (dc3e438), à y fusionner.
> Sources consultées le 2026-12-01 (§8). Ce qui vient d'un forum ou de la pratique du client
> Steam, et non d'une page officielle, est marqué « (non officiel) ».

## 0. En une phrase

Une carte **PC** dans l'onglet Consoles. Sur le PC de jeu, elle rend ce PC joignable par **mes
propres appareils** (Steam Deck, autre PC, plus tard Android et TV). Sur ces appareils, elle
montre les PC trouvés sur le réseau, leurs jeux, et « Jouer » lance le jeu **sur le PC** puis
affiche son image ici. Le moteur est celui de Remote Play, sans rien refaire.

### Nom : « Depuis mon PC »

- « Remote Play » reste le jeu **entre amis** (invitation iNetbox, droits limités, par Internet).
- Le streaming d'une console s'appelle déjà « Depuis ma console » (PS5 avec chiaki-ng, Xbox avec
  Greenlight, `NextgenSections.tsx`, décision du 30/11). « Depuis mon PC » est le même geste pour un
  PC : on joue ici à ce qui tourne là-bas, sur **ses** appareils. Même famille de mots, aucun nom
  de marque (ni « Remote Play » de Sony et Valve, ni « Steam Link »), et clair sans explication.
- Traductions : en « From my PC », pt-BR « Do meu PC », ja « マイPCから ».
- La carte elle-même s'appelle simplement « PC » (comme les autres consoles), le bloc de la fiche
  « Depuis mon PC ».

## 1. Ce que fait Steam (Remote Play / Steam Link)

| Sujet | Steam | Source |
|---|---|---|
| Découverte | le client cherche les PC qui font tourner Steam sur le réseau local ; l'hôte doit être allumé, Steam ouvert et connecté. Ports UDP 27031 et 27036, TCP 27036 et 27037. Isolation des clients (Wi-Fi invité) à désactiver ; réseaux publics, d'entreprise et d'école non pris en charge | aide Steam « Remote Play », « réglages réseau conseillés » |
| Appairage | même compte Steam sur deux PC : rien à faire. Appli Steam Link : elle affiche un code à 4 chiffres à saisir sur le PC (Réglages › Remote Play › « Associer Steam Link »). Code de connexion facultatif en plus, distinct | boutique Steam ; forums (non officiel) |
| Hors du réseau local | même mécanisme hors de chez soi : liaison directe si possible, sinon **relais Valve** (Steam Datagram Relay, centres de données Valve ou partenaires) ; erreurs « Impossible de joindre le relais » fréquentes | presse 2019, doc Steamworks SDR, forums |
| Encodeur | encodage matériel activable par marque (NVIDIA, AMD, Intel QuickSync) dans « Options avancées de l'hôte », repli logiciel (nombre de fils réglable). Valve : NVIDIA matériel > logiciel > AMD matériel. Le calque de performances indique l'encodeur utilisé | aide Steam |
| Qualité, débit | côté client : Rapide / Équilibré / Beau, limite de débit (automatique), limite de résolution, décodage matériel ; côté hôte : « Prioriser le trafic réseau » | aide Steam ; client (non officiel) |
| Ce qui est capturé | l'écran de l'hôte (bureau ou jeu plein écran) ; à l'hôte, Steam passe en Big Picture quand le client est un téléviseur ou un Steam Link ; « Remote Play Together » ne montre que le jeu, jamais le bureau | boutique Steam ; client (non officiel) |
| Écran de l'hôte | il reste allumé et montre le jeu ; option « Adapter la résolution du bureau au client » (connue pour réduire la résolution à tort ou mal gérer plusieurs écrans) ; « Jouer le son sur l'hôte » | forums (non officiel) |
| Manettes | manettes du client transmises, manettes virtuelles côté hôte par Steam Input ; chaque appareil a sa session | Steamworks |
| Réveil | le boîtier Steam Link envoie un paquet Wake-on-LAN si aucun Steam ne répond ; marche sur le réseau local, rarement par Internet ; sortie de veille et d'arrêt inégales selon la carte mère | forums (non officiel) |
| Mesures | « calque de performances du streaming » : graphique encodage / réseau / décodage, pertes de paquets, débit ; « latence d'affichage » = capture + encodage + réseau + décodage + envoi à la carte graphique | aide Steam ; forums (non officiel) |

**Moonlight / Sunshine (Apollo)** : bonnes pratiques retenues.
- Découverte automatique par mDNS (UDP 5353), ajout manuel par adresse IP en secours.
- Appairage : Moonlight affiche un code, on le saisit sur l'hôte. Depuis Sunshine 0.22, le
  Wake-on-LAN n'est permis qu'aux appareils appairés.
- Liste d'« applications » côté hôte (Bureau, Steam Big Picture, jeux ajoutés à la main).
- Encodeurs : nvenc, quicksync, amdvce, puis logiciel ; « le premier disponible ». HEVC et AV1
  annoncés selon les capacités de l'encodeur. NVENC « split encode » : moins de latence pour un
  peu d'efficacité.
- Résolution de l'hôte changée pour celle demandée par le client ; Apollo crée un **écran
  virtuel** (pilote SudoVDA, Windows seulement) à la résolution et à la fréquence du client.
- Câble conseillé côté hôte, Wi-Fi 5 GHz côté client. HDR en bêta (HEVC Main 10).
- Calque de statistiques (Ctrl+Alt+Maj+S).

## 2. Ce qu'iBox a déjà (rien à refaire)

| Brique | Où | État |
|---|---|---|
| Capture WGC (écran ou fenêtre), sans copie processeur | `remote_play/capture/` | fait, mesuré |
| Encodage H.264 Media Foundation : NVENC, AMF, QuickSync essayés sur une vraie image, repli logiciel Microsoft | `remote_play/encode/` | fait ; NVIDIA mesuré (1,3–1,9 ms en 1080p), AMD/Intel non mesurés |
| Transport str0m (ICE, DTLS, SRTP, SCTP), débit adaptatif, NACK, IDR à la demande, `playout-delay` 0/0 | `remote_play/transport/` | fait, mesuré sur un seul PC |
| Réseau local direct | `transport/host.rs` `Network::Lan` | fait, mais offre et réponse **copiées-collées à la main** |
| Son WASAPI → Opus, flux séparé de l'image | `remote_play/audio.rs` | fait (son complet ; « jeu seulement » à faire) |
| Clavier, souris (codes de balayage), manettes ViGEm, vibrations, arrêt d'urgence | `remote_play/input/`, `pad_driver.rs` | fait |
| Mode **`PersonalAccess`** (vue, son, manettes, clavier, souris, presse-papiers, changer d'écran) | `permissions.rs` | **existe déjà**, utilisé seulement par les tests |
| Identité d'appareil Ed25519, enveloppes signées, épinglage, code de sécurité | `remote_play/signaling/` | fait |
| Invité Windows (WebView2, WebRTC de Chromium) | `services/remotePlayGuest.ts`, `RemotePlayOnline.tsx` | fait |
| Invité Steam Deck (str0m natif + WebCodecs) | `remote_play/guest/`, `nativeGuest.ts` | codé, **jamais essayé sur un Deck** ; clavier et souris manquent |
| Mesures capture → affichage, part hôte / réseau / invité, images perdues | `Timing`/`Report` (§15 de `REMOTE-PLAY.md`) | fait |
| Jeux du PC (Steam, Epic, GOG, Xbox, Heroic…) et lancement de tout jeu de la bibliothèque | `pc/`, `launcher/` (`game_launch`) | fait |
| Fenêtre du jeu lancé retrouvée par son processus | `sources::window_of`, `pc/running.rs` | fait |
| Appareils d'un compte iNetbox (clés publiques) | `GET /v1/remote-play/devices` | route existante |
| Fiche de console, onglet Consoles | `domain/platformCatalog.ts` (`CONSOLES`), `PlatformsScreen.tsx` | fait ; le PC est une plateforme de bibliothèque (`platforms.ts`, `id: "pc"`) mais **pas** une carte de l'onglet Consoles |

## 3. Ce qui manque

1. **Découverte sur le réseau local.** Aujourd'hui rien : ni annonce, ni recherche.
2. **Signalisation automatique sur le réseau local.** L'échange SDP se fait par copier-coller.
3. **Appairage de ses propres appareils** et liste des appareils autorisés (révocables).
4. **Catalogue et lancement à distance** : l'invité doit voir les jeux de l'hôte (titres,
   jaquettes) et demander « lance ce jeu ».
5. **La carte PC** dans l'onglet Consoles, sa fiche, sa photo, le bloc « Depuis mon PC ».
6. **Réveil** (Wake-on-LAN) et **écran de l'hôte** (résolution, écran éteint, verrouillage à la fin).
7. **Invité Android** (téléphones, TV, Thor) : aucun Remote Play sur Android aujourd'hui.
8. **Hors du réseau local** entre ses propres appareils : les invitations iNetbox exigent un ami
   (`assertFriend`), on ne peut pas s'inviter soi-même.
9. Encodeur : **rien ne manque pour démarrer** (NVENC/AMF/QSV + repli). HEVC, AV1 et
   l'intra-refresh restent des améliorations.

## 4. Conception proposée

### 4.1 Rôles
- **Hôte** = iBox Windows du PC de jeu, réglage « Jouer depuis mes autres appareils »
  (désactivé par défaut, comme Remote Play). iBox doit être ouvert (réduit suffit) et la session
  Windows ouverte et déverrouillée : WGC ne voit pas l'écran de verrouillage, Steam non plus.
- **Invité** = iBox sur Steam Deck, autre PC Windows, plus tard Android.

### 4.2 Découverte (réseau local)
- Annonce UDP en diffusion sur un port fixe d'iBox (proposé : 47630), toutes les 2 s pendant que
  l'invité cherche (question → réponse, pas d'annonce permanente). Réponse : nom du PC choisi par
  l'utilisateur, identifiant d'appareil, empreinte de sa clé publique, port de signalisation,
  version du protocole, adresse MAC de la carte réseau (pour le réveil). Rien d'autre (pas la
  liste des jeux, pas le compte).
- Pourquoi pas mDNS : Windows et Chromium utilisent déjà 5353 ; un question/réponse sur un port
  à nous est plus simple, sans dépendance, et marche pareil sur Deck et Android. mDNS pourra
  s'ajouter si un réseau filtre la diffusion.
- Ajout manuel par adresse IP, comme Moonlight.

### 4.3 Appairage
- **Même compte iNetbox des deux côtés** : l'invité lit les clés des appareils de son compte
  (`GET /v1/remote-play/devices`, route existante, aucun changement serveur). Si la clé annoncée
  par le PC en fait partie et n'est pas révoquée, le PC est reconnu ; l'hôte, lui, vérifie la clé
  de l'invité de la même façon. Une seule confirmation sur l'hôte la première fois. C'est le
  modèle de Steam (« même compte, rien à faire »).
- **Sans compte ou compte différent** : comparaison d'un **code à 6 chiffres** affiché des deux
  côtés (comme l'appairage Bluetooth « comparaison numérique ») : engagement puis révélation de
  nonces, code dérivé des deux clés et des deux nonces, ce qui empêche un intermédiaire de
  fabriquer le même code. L'utilisateur accepte **sur le PC hôte** (il prouve qu'il est devant).
  À la manette sur le Deck : un seul bouton « Le code est le même ».
- Après appairage : clé épinglée des deux côtés (`signaling/pinning.rs`), appareil listé dans
  Réglages › Depuis mon PC › Appareils autorisés, révocable. Clé changée = refus, comme Remote Play.
- L'acceptation dit clairement ce qu'on donne : « Cet appareil pourra utiliser ce PC comme si
  vous étiez devant : clavier, souris et manettes. »

### 4.4 Signalisation sur le réseau local
- Petit service TCP de l'hôte sur le port annoncé, écoutant **seulement** quand le réglage est
  activé. Messages = les enveloppes signées existantes (`online::sides` HostSide/GuestSide,
  `ibox-rp-signal/1`), la « boîte aux lettres » iNetbox étant remplacée par cette connexion
  directe. Le contenu n'est pas secret (SDP), mais il est signé et lié à l'empreinte DTLS : le
  média et les DataChannels restent chiffrés par DTLS-SRTP comme aujourd'hui.
- Taille bornée, une connexion à la fois par appareil, appareils non appairés limités à
  l'appairage, délai entre essais d'appairage ratés.
- Pare-feu Windows : au premier démarrage du service, Windows demande l'autorisation pour les
  réseaux privés (comme pour Steam). Le diagnostic le dit ; jamais d'ajout de règle en silence.

### 4.5 Catalogue et lancement
- Une fois la connexion WebRTC établie **sans vidéo** (salon), un DataChannel `library`
  (fiable, JSON borné) sert à : liste des jeux de l'hôte (identifiant, titre, plateforme,
  dernière partie, favoris), jaquette à la demande (WebP réduite, mise en cache chez l'invité
  par empreinte), « Lancer », « Quitter le jeu », état (« en cours sur le PC »).
- Toute la bibliothèque de l'hôte est proposée : jeux PC **et** jeux émulés, lancés par
  l'iBox de l'hôte avec ses émulateurs et ses réglages. C'est le point fort face à Steam, qui ne
  liste que Steam.
- « Jouer » = l'hôte lance par le même chemin que son propre bouton Jouer (`game_launch`), puis
  la vidéo démarre. Capture : **l'écran** où s'ouvre le jeu (comme Steam), pas la fenêtre : les
  lanceurs, les écrans de démarrage, l'alt-tab et le plein écran exclusif cassent la capture de
  fenêtre. Mode `PersonalAccess`, entrées sur tout le bureau.
- « Bureau » en entrée spéciale (comme Moonlight) pour tout le reste.
- Fin de partie : on revient à la liste ; « Quitter » coupe le flux, le jeu continue ou se
  ferme selon le choix.

### 4.6 Écran de l'hôte et réveil
- Résolution : option « Adapter l'écran du PC à l'appareil » (`ChangeDisplaySettingsEx`,
  rétablie à la fin et à l'arrêt d'urgence). Désactivée par défaut, Steam a des soucis connus.
- « Éteindre l'écran du PC pendant la partie » : mise en veille de l'écran ; **à vérifier** que
  WGC continue de livrer des images. Pas d'écran virtuel (pilote à signer, même problème que
  ViGEm) : écarté.
- « Verrouiller le PC à la fin » (`LockWorkStation`), proposé par défaut : le PC n'est jamais
  laissé ouvert derrière soi.
- Wake-on-LAN : l'invité garde l'adresse MAC du PC appairé et envoie le paquet magique en
  diffusion sur le réseau local (« Réveiller le PC »), puis attend sa réponse. Réservé aux PC
  appairés, comme Sunshine. Le réglage du BIOS et de Windows est expliqué, pas fait par iBox.

### 4.7 Latence (déjà acquise et à gagner)
Déjà là : cadence en jetons, sondage du débit, `playout-delay` 0/0, son séparé, priorité du
processus, manette lue toutes les 4 ms. Pour ses propres appareils en réseau local :
- débit de départ plus haut qu'entre amis (réseau local : 30 Mbit/s en 1080p60, plafond selon
  l'appareil), débit adaptatif inchangé ;
- résolution et fréquence de **l'appareil** (Deck 1280×800, 60 ou 90 Hz pour le Deck OLED),
  réduction faite par le GPU de l'hôte (existe) ;
- conseil affiché si l'invité est en Wi-Fi 2,4 GHz ou si l'hôte n'est pas câblé ;
- calque de mesures réduit (comme Steam) : latence capture → affichage avec la part hôte / réseau
  / appareil, images perdues, débit, encodeur, réseau direct ; tout existe, il faut l'afficher.
- Plus tard : HEVC (meilleure image à débit égal, décodage VA-API du Deck), intra-refresh pour
  lisser les images clés, SDK NVENC direct si Media Foundation limite.

### 4.8 Interface
- **Onglet Consoles** : carte « PC » (nouvelle entrée de `CONSOLES`, fabricant « Windows »,
  photo détourée d'une tour générique **sans marque**, à créer dans la DA).
- **Fiche, sur le PC hôte** : la bibliothèque du PC (existe), bloc « Depuis mon PC » :
  interrupteur « Jouer depuis mes autres appareils », appareils autorisés, « Appairer un appareil ».
- **Fiche, sur un invité** : PC trouvés (allumé, en veille, déjà utilisé), « Réveiller »,
  puis la liste de ses jeux en jaquettes, « Jouer ». Pendant la partie : la vue d'invité
  existante (menu de session, statistiques).
- Réglages › Depuis mon PC : nom du PC, appareils, options d'écran, débit maximal.
- Tous les textes en fr, en, ja, pt-BR dans le même commit.

## 5. Choix écartés

| Option | Pourquoi non |
|---|---|
| Installer Sunshine/Apollo + Moonlight comme chiaki-ng pour la PS5 | deux logiciels de plus, interface hors d'iBox, double emploi avec un moteur déjà fait et mesuré ; reste une piste de secours si le moteur maison échoue sur un matériel |
| Relais à la manière de Valve (SDR) | iBox n'a pas de relais et n'en veut pas en silence (`REMOTE-PLAY.md` §6) |
| Écran virtuel (SudoVDA) | pilote noyau à signer et à livrer ; même impasse que ViGEm |
| Signalisation par iNetbox même en réseau local | dépend d'Internet et d'un serveur pour deux appareils dans la même pièce |
| Capture de la fenêtre du jeu seulement | lanceurs, écrans de démarrage, plein écran exclusif et alt-tab la cassent ; l'utilisateur est chez lui, l'écran entier convient |

## 6. Risques

1. **Un seul PC pour les essais.** Tout ce qui est réseau à deux appareils (découverte, appairage,
   latence réelle, Deck) ne peut être validé qu'en tests unitaires, en boucle locale et dans
   un essai de bout en bout sur ce PC. L'essai réel est pour atzski, avec un protocole écrit.
2. **Invité Steam Deck jamais essayé sur un Deck** (D3–D5) : c'est le premier appareil visé.
3. **Contrôle complet sur le réseau local** : un appareil appairé tient clavier et souris. Gardes :
   appairage confirmé sur l'hôte, révocation, indicateur et arrêt d'urgence existants, service
   éteint par défaut, verrouillage à la fin.
4. **Plein écran exclusif** : WGC peut donner une image noire ; le repli DXGI Desktop Duplication
   n'est pas fait (`REMOTE-PLAY.md` §9).
5. **Pare-feu, Wi-Fi invité, isolation des clients** : comme Steam, à diagnostiquer et expliquer.
6. **Wake-on-LAN** : dépend du BIOS, de la carte réseau et du démarrage rapide de Windows.
7. **AMD et Intel** non mesurés (aucune carte ici).
8. **Android** : WebView Android a WebRTC, l'invité WebView2 pourrait servir presque tel quel,
   mais rien de Remote Play ne compile ni ne tourne sur Android aujourd'hui.

## 7. Phases

| Phase | Contenu | Pour la 1.0.45 ? |
|---|---|---|
| **P1 — Carte PC et réseau local** | carte et fiche PC ; réglage hôte ; découverte UDP ; appairage (même compte + code à 6 chiffres) ; signalisation TCP signée ; salon + catalogue + jaquettes + lancement ; capture de l'écran en `PersonalAccess` ; invité Windows et Deck ; calque de mesures ; verrouillage à la fin ; textes 4 langues ; tests | **oui** (recommandé) |
| P2 — Confort | Wake-on-LAN, adapter la résolution, écran éteint, clavier et souris de l'invité Deck, HEVC | Wake-on-LAN possible en 1.0.45 (petit) ; le reste ensuite |
| ~~P3 — Android et TV~~ | **écarté le 2026-12-01** (choix d'atzski : un système consoles → PC seulement) | non ; **consoles Android reprises le 2026-12-09** (appareil seulement, `docs/ANDROID.md` §29) |
| ~~P4 — Hors de chez soi~~ | **écarté le 2026-12-01** (coût serveur) | non |

Tests prévus (P1) : Rust — format des annonces et réponses, appairage (engagement, code, refus
d'une clé changée, d'un appareil révoqué, limite d'essais), enveloppes LAN, catalogue borné,
messages `library` malformés ; bout en bout sur ce PC : hôte réel ↔ invité str0m en boucle
locale avec découverte et signalisation automatiques (comme `online::e2e_tests`), invité
spectateur imposé (ses entrées reviendraient sur ce PC). TypeScript : service et écrans.
Vérifications : `npx tsc -b --noEmit`, `npm test`, `cargo test --lib`,
`node scripts/i18n-missing.mjs` à 0.

## 8. Sources (consultées le 2026-12-01)

- Aide Steam, Remote Play : https://help.steampowered.com/en/faqs/view/0689-74B8-92AC-10F2
- Aide Steam, réglages réseau conseillés : https://help.steampowered.com/en/faqs/view/3E3D-BE6B-787D-A5D2
- Boutique Steam, Remote Play : https://store.steampowered.com/streaming/
- Steamworks, Remote Play : https://partner.steamgames.com/doc/features/remoteplay
- Steamworks, Steam Datagram Relay : https://partner.steamgames.com/doc/features/multiplayer/steamdatagramrelay
- PC Gamer, Remote Play hors de chez soi (2019) : https://www.pcgamer.com/steam-in-home-streaming-is-now-available-outside-the-home
- Forums Steam (appairage Steam Link, Wake-on-LAN, résolution de l'hôte, calque) :
  https://steamcommunity.com/groups/homestream (non officiel)
- Moonlight, guide d'installation : https://github.com/moonlight-stream/moonlight-docs/wiki/Setup-Guide
- Sunshine, configuration : https://docs.lizardbyte.dev/projects/sunshine/latest/md_docs_2configuration.html
- Sunshine, journal des versions (0.22 : Wake-on-LAN réservé aux appareils appairés) :
  https://docs.lizardbyte.dev/projects/sunshine/v0.23.1/history/changelog.html
- Apollo (écran virtuel SudoVDA) : https://github.com/ClassicOldSong/Apollo

## 9. Implémentation P1 + réveil (2026-12-01)

### 9.1 Où

| Partie | Fichier |
|---|---|
| Format, trames, canal signé, code d'appairage, paquet magique (sans E/S) | `src-tauri/src/remote_play/mypc/wire.rs` |
| Appareils autorisés (hôte), PC appairés (invité), réglages : `mypc.json` | `mypc/store.rs` |
| Service du PC (Windows) : découverte UDP 47630, TCP 47631, appairage, catalogue, partie | `mypc/host.rs` |
| Lien de l'appareil : découverte, poignée de main, requêtes, ping, réveil | `mypc/guest.rs` |
| Commandes `mypc_*`, démarrage au lancement si activé | `mypc/mod.rs`, `lib.rs` |
| Session d'hôte partagée avec Remote Play (une seule, indicateur, arrêt d'urgence) | `online::claim_local_host` / `attach_local_host` / `release_local_host` |
| Contrôle complet permis seulement en `Mode::PersonalAccess` | `transport/host.rs` (`Host::start`) |
| Service, store, écoute des évènements | `src/services/myPc.ts` |
| Fiche PC › « Depuis mon PC » (hôte et appareil) | `src/components/mypc/MyPcPanel.tsx` |
| Demande d'appairage sur le PC, lancement du jeu, vue de jeu | `src/components/mypc/MyPcLayer.tsx` |
| Vue invité de Remote Play réutilisée (signalisation injectée) | `RemotePlayOnline.tsx` (`GuestView`, `GuestBackend`) |
| Carte PC de l'onglet Consoles | `domain/platformCatalog.ts` (`id: "pc"`, `kind: "computer"`), `PlatformSheet.tsx` |

### 9.2 Écarts avec le plan (§4)

- **Salon sur la connexion TCP signée, pas sur un DataChannel** : liste des jeux, jaquettes et
  lancement passent avant toute connexion WebRTC, par le même canal que l'offre SDP. Plus simple
  (un seul canal, le même pour WebView2 et l'invité natif du Deck). Chaque message est signé par
  la clé d'appareil, lié à la session, au sens et numéroté (intégrité, anti-rejeu) ; il n'est
  **pas chiffré** : la liste des jeux est lisible par qui écoute le réseau local. Image, son et
  commandes restent chiffrés (DTLS-SRTP).
- **Appairage par code seulement** : la reconnaissance automatique « même compte iNetbox » n'est
  pas faite (il faudrait déclarer la clé du Deck à iNetbox) ; reste en P2.
- **Calque de mesures** : celui du menu de session existant (latence de l'image, part hôte /
  réseau / appareil, images/s, débit, pertes), pas de nouveau calque.
- **Capture** : écran principal seulement (le jeu doit s'ouvrir dessus).
- **Photo** de la carte PC : illustration provisoire dessinée (`public/platforms/pc.webp`), à
  remplacer par une vraie photo libre ou une image générée, sur choix d'atzski.

### 9.3 Déroulé

1. PC : Consoles › PC › « Jouer depuis mes autres appareils » (désactivé par défaut). iBox écoute
   UDP 47630 (découverte) et TCP 47631 (repli sur un port libre). Windows demande l'accès réseau.
2. Appareil : Consoles › PC › « Chercher mes PC » (diffusion + adresses connues), ou adresse IP.
3. Connexion : `Hello` (clé, nonce) → `Hello` signé par le PC → `Auth` signé par l'appareil →
   `Welcome { paired, mac }`. Un PC connu dont la clé change est refusé.
4. Appairage : `PairCommit` (engagement) → `PairNonce` → `PairReveal` → code à 6 chiffres affiché
   des deux côtés ; l'appareil confirme (`PairConfirm`) **et** la personne devant le PC accepte.
   Échec : 5 s d'attente avant un nouvel essai ; une demande à la fois.
5. Jeux : `Games` → `GameList` (jeux présents, versions regroupées exclues), `Cover` à la demande.
6. Partie : `Play { game, height, fps }` → le PC lance le jeu comme le bouton Jouer, démarre l'hôte
   (`Network::Lan`, écran principal, `FullControl` + `PersonalAccess`, 20 → 40 Mbit/s, hauteur de
   l'écran de l'appareil) → `Offer` → réponse du WebView ou de l'invité natif → `Answer` →
   `Started`. Fin : `Stop`, déconnexion, arrêt d'urgence ou fin du flux → `Ended`. Windows se
   verrouille quand l'appareil **quitte le PC** (connexion fermée), si l'option est active (par
   défaut) et qu'une partie a démarré ; jamais entre deux jeux, ni après « Terminer » ou un arrêt
   d'urgence décidé devant le PC. Appairage refusé pendant une partie (la fenêtre d'iBox
   passerait devant le jeu) ; un appareil non autorisé est déconnecté après 30 s sans message.
   La liste des jeux est bornée à 5 000 (derniers joués et favoris d'abord).
7. Réveil : l'appareil garde l'adresse matérielle donnée par le PC ; « Réveiller » envoie le
   paquet magique (diffusion générale et /24, ports 9 et 7).

### 9.4 À essayer à deux appareils (atzski)

Rien de réseau n'a pu être vérifié avec un seul PC. Protocole :
1. Sur le PC de jeu (build de cette branche) : Consoles › PC › activer ; accepter l'invite du
   pare-feu Windows (réseau privé).
2. Sur un second PC Windows ou le Deck (même réseau, même version) : Consoles › PC › Chercher.
   Le PC doit apparaître en moins de 2 s. Sinon : ajouter par adresse IP.
3. Appairer : même code des deux côtés ; essayer aussi « Il est différent » et « Refuser ».
4. Ouvrir, choisir un jeu : il se lance sur le PC, l'image arrive ; manette, clavier
   (« Envoyer mon clavier »), souris ; menu › Statistiques : relever la latence de l'image.
5. Quitter : le PC se verrouille. Mettre le PC en veille, « Réveiller » depuis l'appareil.
6. Arrêt d'urgence sur le PC pendant une partie : l'appareil revient à iBox avec un message.

Tests : `cargo test --lib remote_play::mypc` (11 : trames, découverte, canal signé, rejeu,
altération, code, paquet magique, réglages, et un échange complet avec un PC simulé), plus les
suites complètes (`cargo test --lib`, `npm test`).

## 10. Phase 2 (2026-12-01)

atzski : « un système consoles → PC » seulement ; Android et le jeu hors de chez soi sont écartés
(coût serveur). P2 retenue, sauf HEVC.

| Point | Fait | Où |
|---|---|---|
| Choix de l'écran partagé (PC à plusieurs écrans) | réglage « Écran partagé », par nom Windows (`\\.\DISPLAY2`), principal par défaut | `mypc/display.rs`, `Store::monitor` |
| Adapter l'écran du PC à l'appareil | désactivé par défaut ; l'appareil envoie sa taille (`Play.width/height`), le PC prend le plus petit mode de même forme qui suffit, à la fréquence actuelle ou en dessous (`pick_mode`, testé), en changement temporaire (`CDS_FULLSCREEN` : Windows le rétablit si iBox s'arrête), rétabli à la fin avant le verrouillage | `ResolutionGuard` |
| Masquer l'écran du PC | désactivé par défaut ; fenêtre `mypc-screen` noire, au-dessus de tout, transparente aux clics, **exclue de la capture** (`WDA_EXCLUDEFROMCAPTURE`, comme le fond de Music in the Box) ; jamais montrée si Windows refuse l'exclusion. Elle affiche l'appareil et le raccourci d'arrêt d'urgence | `host.rs` `show_screen`, `components/mypc/MyPcScreen.tsx` |
| Appairage sans code, même compte iNetbox | l'appareil vérifie que la clé du PC est sur son compte (`GET /v1/remote-play/devices`, route existante) puis envoie `PairAccount` ; le PC vérifie à son tour la clé de l'appareil sur son compte. Aucune question devant le PC, mais une notification ; révocable. Sinon : code à 6 chiffres | `online::own_device_keys`, `MyPc::account_keys`, `mypc_pair_account` |
| Clavier et souris de l'invité Deck | déjà faits (`STEAMDECK.md`, « Parité avec Windows ») | — |
| HEVC | **non fait** : il faudrait la mise en paquets H.265 côté str0m, le décodage HEVC dans WebView2 et dans WebKitGTK du Deck, rien de vérifiable ici ; en réseau local, 40 Mbit/s en H.264 suffisent | — |

Non vérifiés (un seul PC, et l'écran d'atzski ne doit pas changer pendant qu'il travaille) : le
changement de résolution réel, l'exclusion du cache dans le flux reçu par l'appareil, l'effet du
cache sur la latence d'un jeu plein écran (il peut empêcher le « flip » direct du jeu), et
l'appairage par compte entre deux appareils. Ajouts au protocole d'essai (§9.4) : activer les deux
options, vérifier sur l'appareil que l'image remplit l'écran et qu'aucun noir n'apparaît, et
devant le PC que le cache couvre tout ; se connecter avec deux appareils du même compte.

## 11. Finitions (2026-12-01)

- Lien de l'appareil : un échange à la fois (`Link::exclusive`) ; les jaquettes passent par une
  file côté interface (une demande à la fois, la tuile visible la plus récente d'abord, abandon
  si elle sort de l'écran) : une partie lancée attend au plus une jaquette.
- Fiche PC : cartes et interrupteurs des Réglages (`Group`, `Row`, `Toggle`) ; « Mes PC » d'abord,
  « Ce PC » ensuite. Nom du PC, qualité de l'image (Économe 15, Équilibrée 40, Maximale
  80 Mbit/s au plus) et adresse IP de ce PC (à saisir sur l'appareil si la recherche échoue).
- Recherche relancée toute seule toutes les 6 s tant que la liste est à l'écran ; après
  « Réveiller », le PC est cherché pendant une minute, avec un conseil (BIOS, carte réseau)
  s'il ne revient pas.
- Jeux : nombre de jeux, favoris marqués, tuile aux couleurs de la console sans jaquette,
  « Réessayer » si la liste n'arrive pas. Vue de jeu : « Revenir aux jeux du PC ».
- Rendu vérifié dans l'aperçu avec un natif simulé (pas dans l'application réelle).
