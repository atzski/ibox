# Partage de l'accueil (`.ibxhome`)

Un joueur exporte son accueil dans un fichier, un autre l'importe. Tout est manuel : le fichier est
écrit dans un dossier du PC et envoyé par ses propres moyens (Discord, clé USB). **Rien ne passe par
iNetbox ni par un serveur.** Les packs de thème (`.ibxpack`, docs/THEME-PACKS.md) ne sont pas
concernés : ils se partagent à part et ne changent pas la disposition.

Code : `src/services/homeShare.ts` (format, règles, fonctions pures, testées),
`src/services/homeShareIO.ts` (réglages, collections, appels natifs),
`src-tauri/src/home_share.rs` (archive, images, accueil d'avant),
`src/components/home/HomeShareDialog.tsx` (touche « Partager » de la personnalisation de l'accueil).

## Ce que contient le fichier

Une archive zip :

| Entrée | Contenu |
|---|---|
| `home.json` | la description de l'accueil (`HomeShare`) |
| `art/<numéro>-<logo\|hero\|icon>` | images des collections et des médias (image ou GIF), telles qu'iBox les garde |
| `wallpaper` | image de fond de l'accueil, si c'est un fichier |
| `games.json` | choix des jeux, si l'export les joint (voir plus bas) |
| `games/<n>-<type>`, `games/<n>-manual` | image importée ou PDF importé du jeu `<n>` de `games.json` |

`home.json` reprend les cases (type, taille, place, taille libre, ordre des chaînes), les collections
posées sur l'accueil (nom, couleur, style, règle, jeux), les cases Jeu et leur apparence (image
choisie comprise), le fond et sa netteté, et le style de « Ma collection ».

Rien n'y est propre au PC de l'auteur : une disposition enregistrée ne connaît que des numéros
locaux, le fichier désigne une collection par sa description et un jeu par **sa console et son
titre**. Les jeux eux-mêmes n'y sont jamais.

## À l'import

- Résumé affiché avant tout changement.
- **Sauvegarde automatique** : avant de toucher à quoi que ce soit, l'accueil à l'écran (brouillon
  de la personnalisation compris) est écrit dans un vrai fichier `.ibxhome`,
  `<données>/home-share/backups/Sauvegarde du <date>.ibxhome` (par profil). Si cette écriture
  échoue, rien n'est importé. Les 5 plus récentes sont gardées (`KEPT_BACKUPS`) ; « Partager » ›
  « Mes sauvegardes… » ouvre ce dossier, et une sauvegarde se réimporte comme n'importe quel accueil.
- Retour d'un geste au dernier accueil : il est aussi gardé tel quel (`home-share/before.json`, avec
  son image de fond) : « Partager » › « Revenir à mon accueil d'avant ». Ce retour est exact (mêmes
  collections, mêmes médias) ; réimporter une sauvegarde recrée les médias.
- Un jeu est retrouvé par console et titre (`titleKey` : sans accents, casse, ponctuation ni
  mentions de région). Jeu absent : la case reste à sa place (identifiant `absent|console|titre`),
  avec la jaquette jointe par l'auteur (`config.cover`, JPEG de 220 px de haut en data URL, 150 Ko
  pour tout l'accueil, posée par `withCovers`), éteinte et marquée « Pas dans votre bibliothèque »,
  sinon vide ; elle devient la vraie case si le jeu est ajouté plus tard (`tileGame`).
- Médias : toujours recréés, avec leur image. Collections : créées avec les jeux retrouvés ; si une
  collection du même nom existe déjà, c'est elle qui est montrée, sans être modifiée.
- Les collections déjà présentes et absentes de l'accueil reçu sont notées comme retirées de
  l'accueil (elles existent toujours, « Ajouter » les remet).
- Les collections sont communes aux profils du PC : celles créées par l'import sont masquées
  d'office sur l'accueil des autres profils.

## Choix des jeux (jaquettes et manuels choisis)

Facultatif, à l'export (« Joindre mes jaquettes et manuels choisis ») comme à l'import (« Prendre
aussi ses jaquettes et manuels choisis »). Code : `src-tauri/src/game_choices.rs` (liste, archive,
application), `planGameChoices` dans `homeShare.ts` (correspondance des jeux).

- **Seulement les choix de l'utilisateur** : images épinglées (`media.pinned`, sélecteur) ou de
  source `user` (fichier, lien) ; manuels importés (`source = 'user'`), choisis dans une recherche
  (`game_manuals.chosen`, migration 027 : les choix d'avant ne sont pas reconnus) ou refusés
  (`manual_lookups` `dismissed`). Ce qu'iBox a trouvé seul ne part pas : l'autre appareil le retrouve.
- **Léger quand c'est possible** : une image d'une base en ligne part par son adresse (hôtes
  d'images autorisés) et un manuel trouvé chez une source par sa référence (jamais son adresse de
  téléchargement, qui peut contenir des identifiants). Seuls les fichiers de l'utilisateur sont joints.
- **À l'import** : un jeu est retrouvé par console et titre, comme les cases Jeu ; un jeu absent
  est ignoré. Par défaut, une image ou un manuel déjà choisi sur l'appareil est gardé
  (« Remplacer aussi ceux que j'ai déjà choisis » pour l'écraser). Une image remplacée reste
  proposée dans « Images du jeu » (« Trouvée par iBox »). Un manuel par référence est recherché de
  nouveau chez sa source, si elle est activée ici. Bilan affiché à la fin.
- **Profils d'accueil** : la copie gardée dans les profils ne contient pas ces entrées ; passer
  d'un profil à l'autre ne touche pas aux jeux. Les sauvegardes automatiques non plus.
- Le retour « Revenir à mon accueil d'avant » ne défait pas les choix des jeux appliqués.

## Sécurité d'un fichier reçu

`parseShare` relit chaque champ un par un (types, longueurs, valeurs permises) et ignore le reste ;
la disposition obtenue passe ensuite par `normalizeLayout`. Côté natif, seules les entrées attendues
sont lues, chaque lecture est bornée (une entrée peut mentir sur sa taille) et chaque image est
reconnue à ses premiers octets (PNG, JPEG, WebP, GIF). L'image d'une case Jeu n'est acceptée
qu'embarquée (`data:image/…`) ou en `https://`.

## Limites

- Format `1` ; un fichier d'un format plus récent est refusé avec une demande de mise à jour.
- Windows et Linux ; la touche « Partager » est masquée sur Android.
- `home.json` : 48 Mo ; une image de collection : 25 Mo ; le fond : 40 Mo.
- Un export n'écrase jamais un fichier : `Nom.ibxhome`, puis `Nom (2).ibxhome`.

## Mur d'iBox Community

- Un accueil partagé sur le mur part avec sa description (`wallShare` : tout sauf la musique, jaquettes
  dans la place qui reste sous 256 Ko) et un zip joint (`wall_files`, 12 Mo au plus) : images des
  collections et des cases Décoration, fond, étagères, puis images de PC des cases Jeu (`tile/<id>`,
  sorties de la description par `detachTileImages`, marquées `imageFile`, remises en data URL à la
  réception par `inline_tiles`) ; ce qui ne tient plus est laissé de côté. « Partager mon accueil »
  le dit avant l'envoi (`home_share_wall_check`, `wallReportLines`).
- iNetbox 0.26.0 garde ce zip (`shares.layout_files`, `GET /v1/shares/:id/files`) ; sans lui (accueils
  publiés avant), la description reste allégée comme avant (`lightLayout`).
- À la réception, `write_community` ne recopie du zip que `art/<n>-<logo|hero|icon>`, `wallpaper` et
  `shelf` reconnus comme images ; l'import suit ensuite le chemin d'un fichier `.ibxhome`.
