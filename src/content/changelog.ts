/**
 * Nouveautés de chaque version, affichées une fois après une mise à jour
 * (« Quoi de neuf »). La plus récente en premier.
 */
export interface Release {
  version: string;
  date: string;
  highlights: { icon: "shelf" | "front" | "user" | "power" | "clock" | "grid" | "disc" | "gamepad" | "sparkle" | "globe" | "trophy" | "copy" | "download" | "key" | "manual"; title: string; text: string }[];
}

export const CHANGELOG: Release[] = [
  {
    version: "1.0.66",
    date: "2026-12-11",
    highlights: [
      { icon: "front", title: "Des tranches entières", text: "La tranche des boîtiers n’est plus rognée ni décalée : elle garde toute sa largeur, sans bout de dos ou de face collé sur le bord. Vos boîtiers sont repeints au premier lancement." },
      { icon: "shelf", title: "Des fiches plus épurées", text: "La description du jeu quitte la fiche : place à la jaquette, aux actions et à vos infos de jeu." },
      { icon: "trophy", title: "Logos centrés dans Succès", text: "Dans l’onglet Succès, le logo de chaque jeu est centré et tient entier dans sa carte, sans déborder sur la progression." },
    ],
  },
  {
    version: "1.0.65",
    date: "2026-12-11",
    highlights: [
      { icon: "sparkle", title: "Un nouveau visage", text: "Une barre du haut plus compacte, avec Amis, Notifications et Paramètres réunis. Les cases glissent sous un verre flou quand l’accueil défile. La fiche du jeu range ses actions en cartes et ses outils en pilules ; son boîtier, plus grand, se tourne directement à la souris, au doigt ou au stick." },
      { icon: "gamepad", title: "Un seul schéma de manette", text: "X lance le jeu, Y ouvre les options, B maintenu revient à l’accueil, LT et RT changent de console sur l’étagère. Select maintenu ouvre Amis, Start maintenu les Notifications. L’aide montre les vrais boutons de votre manette." },
      { icon: "clock", title: "Les notifications au même endroit", text: "Messages, invitations et alertes se rangent dans l’onglet Notifications au lieu de surgir à l’écran. Chaque famille se règle ou se masque dans les Paramètres." },
      { icon: "front", title: "Des boîtiers plus justes", text: "Les tranches sont découpées en suivant l’image, sans marges ni déformation. Nouvelle source ScreenScraper pour les tranches, les dos et les boîtiers complets : ajoutez votre compte ScreenScraper dans Paramètres › Jaquettes et informations pour aller plus vite." },
      { icon: "download", title: "Émulateurs : plus de choix", text: "Chaque console propose plus d’émulateurs et de cœurs. Sous Windows et Linux, le cœur RetroArch qui manque s’installe tout seul au lancement, vérifié, puis le jeu démarre." },
      { icon: "globe", title: "Jouer en ligne", text: "Créez un salon dans iBox Community › Salons, entre amis ou ouvert à tous (public ou avec mot de passe). Chacun joue avec sa copie du jeu : RetroArch pour les consoles rétro, Dolphin pour la GameCube, PPSSPP pour la PSP. iBox vérifie que tout le monde a le même jeu, puis relie les joueurs directement quand c’est possible, sinon par un relais." },
      { icon: "user", title: "Demander à rejoindre", text: "Un ami est en partie en ligne ? Demandez à le rejoindre depuis sa présence dans le panneau Amis, son profil ou la rangée « Amis en partie » des Salons. « Inviter à jouer » demande maintenant comment jouer : en ligne, chacun avec sa copie, ou en Remote Play." },
      { icon: "gamepad", title: "Le menu en jeu", text: "Un appui bref sur le bouton Guide (ou PS) met le jeu en pause et ouvre le menu d’iBox par-dessus : sauvegarder ou charger un état, capture, « Retour sur iBox » qui garde le jeu en pause, et « Quitter le jeu » sans la question de l’émulateur. Alt+X l’ouvre aussi, jeux PC compris." },
      { icon: "copy", title: "Accueils du mur avec leurs images", text: "Un accueil partagé sur le mur d’iBox Community part avec ses images (cases Décoration, collections, images posées sur les cases Jeu) et les jaquettes de ses jeux : chez qui n’a pas un jeu, sa jaquette tient la case. Les publications du mur s’effacent au bout de trois semaines." },
      { icon: "disc", title: "Les deux écrans de la DS et de la 3DS", text: "Au premier lancement d’un jeu DS ou 3DS, iBox demande comment afficher les deux écrans, et s’en souvient pour ce jeu." },
      { icon: "download", title: "Cœurs RetroArch à la demande", text: "« Jouer » sans cœur pour la console propose de l’installer (Snes9x par exemple) depuis le serveur officiel de libretro, puis lance le jeu." },
      { icon: "front", title: "Images : une seule recherche", text: "Logo, fond, icône d’une collection, fond de l’accueil, bannière et photo de profil : un seul champ cherche partout à la fois. Les illustrations du catalogue iiDB viennent en tête (jaquettes, icônes, logos, bannières, fonds), les autres sources en dessous. Nouvelle case « Une console » sur l’accueil : la console (ou un émulateur) avec l’image de votre choix." },
      { icon: "grid", title: "L’accueil à votre taille", text: "En personnalisant l’accueil, étirez une case par sa poignée, ou choisissez sa largeur et sa hauteur à la manette (bouton Y). Les tailles Moyen, Grand et Toute la largeur restent à un appui. « Partager mon accueil » et la photo de l’accueil marchent aussi sur Steam Deck." },
      { icon: "gamepad", title: "Le Steam Deck rattrape Windows", text: "Sur Steam Deck et sous Linux : le menu en jeu (bouton Guide, ou L3 + R3 puisque Steam garde le Guide), Music in the Box pendant la partie (Vue + Y), le temps de jeu des jeux lancés depuis Steam, et les clés des services gardées dans le trousseau du système." },
      { icon: "globe", title: "Encore plus de jeux en ligne", text: "Les salons accueillent maintenant Flycast (Dreamcast, arcade), xemu (Xbox), Azahar (3DS), Eden (Switch) et melonDS (DS), avec ce qu’il faut pour jouer ensemble affiché à l’avance. Nouveau mode « Serveurs du jeu » : les serveurs recréés de la PSP, de la PS3 (RPCN) et de 46 jeux PS2 (PS Rewired). iBox règle l’émulateur pour la partie, puis le remet comme avant." },
      { icon: "grid", title: "Vos applications sur l’accueil", text: "Ajoutez une application (Android) ou un logiciel (PC) sur l’accueil : iBox propose d’office son logo du catalogue iiDB, ou son icône, ou une autre image. Discord, Chrome ou votre lanceur préféré s’ouvrent comme un jeu." },
      { icon: "user", title: "Remote Play sur ce réseau", text: "Jouez en Remote Play entre deux appareils de la maison, sans compte ni Internet : sur le PC, « Sur ce réseau » sur la fiche du jeu ; sur l’autre appareil (PC, Steam Deck ou console Android), Paramètres › Remote Play. Un code à six chiffres et votre accord devant le PC à chaque entrée." },
      { icon: "power", title: "Corrections et petits plus", text: "Jeux PC ajoutés à la main : « Changer l’exécutable… » sur la fiche, après une mise à jour qui le déplace. Remote Play : la manette des invités va directement à RetroArch, et le port s’ouvre tout seul sur la box. Notifications lisibles en thème sombre, et la fiche d’un jeu masqué s’ouvre depuis une collection." },
    ],
  },
  {
    version: "1.0.64",
    date: "2026-12-06",
    highlights: [
      { icon: "globe", title: "Le quartier d’iBox Community", text: "La Communauté tient maintenant en un seul écran. En haut, le quartier : une maison par ami, qui flotte doucement, verte en ligne, orange en jeu, violette hors ligne, avec son jeu en cours ou sa phrase au-dessus. Écrivez la vôtre d’un clic sur le crayon, et invitez un ami depuis la maison en pointillés." },
      { icon: "sparkle", title: "Ça bouge", text: "Un fil qui défile tout seul : les parties de vos amis, leurs moments et accueils partagés, les succès Steam et RetroAchievements qu’ils débloquent, et quelques nouvelles d’eux (leur collection, le jeu qu’ils mettent en avant, leur semaine de jeu). Personne n’y prend toute la place. Vos succès n’y apparaissent que si vous montrez vos jeux à vos amis." },
      { icon: "copy", title: "Le mur", text: "Moments et accueils partagés se mêlent sur un mur de post-it qui flottent et se redressent au survol, avec les réactions en autocollants et le Moment de la semaine. Un accueil indique combien de ses jeux vous avez déjà, et Essayer l’importe comme un fichier d’accueil." },
      { icon: "user", title: "Partagez votre accueil sur le mur", text: "Partager mon accueil en montre l’aperçu tout de suite, sans quitter la Communauté. Deux accueils par jour, vérifiés par la même modération que les images, et partagés sans vos fichiers personnels (fond, musique, images des collections)." },
      { icon: "download", title: "Le nouveau lanceur Epic Games", text: "Les jeux installés avec le nouveau lanceur Epic Games (en préversion) sont trouvés aussi, avec leur vrai titre, à côté de ceux de l’ancien lanceur." },
      { icon: "grid", title: "Favoris de l’accueil", text: "Changer l’ordre des favoris rejoint les outils de la case Favoris quand vous personnalisez l’accueil." },
      { icon: "power", title: "Corrections", text: "La capture (Alt+X) ne bloque plus iBox ni le jeu quand l’overlay tarde à s’afficher. Sur console portable sous SteamOS (Legion Go S), plus de faux message « WebView trop ancienne »." },
    ],
  },
  {
    version: "1.0.63",
    date: "2026-12-06",
    highlights: [
      { icon: "sparkle", title: "Un nouveau visage pour iBox", text: "De nouvelles icônes partout, en couleur et en relief : onglets, barre du haut, consoles, boutons de manette, Music in the Box et réactions de la Communauté. Le thème par défaut passe en noir et blanc, avec sept palettes pastel au choix, et le thème sombre est lisible partout." },
      { icon: "trophy", title: "Succès automatiques", text: "Connectez vos émulateurs à RetroAchievements une seule fois, dès la première configuration ou dans Services connectés : DuckStation, PCSX2, Dolphin, PPSSPP et RetroArch débloquent vos succès tout seuls. Un onglet Succès arrive aussi sur l’accueil." },
      { icon: "gamepad", title: "Manettes prêtes au lancement", text: "Avant d’ouvrir un jeu, iBox associe votre manette (et celle du joueur 2) dans PCSX2, DuckStation, Dolphin, RPCS3 et Cemu, sans jamais remplacer une manette déjà réglée." },
      { icon: "download", title: "Mises à jour et DLC Wii U et Switch", text: "Les mises à jour et contenus téléchargeables trouvés dans vos dossiers sont rattachés à leur jeu au lieu d’apparaître comme des jeux à part. La fiche du jeu les liste et les installe dans Cemu ou Eden." },
      { icon: "globe", title: "Notifications et sons refaits", text: "Les notifications ont une nouvelle allure, avec une icône par sujet, et le centre de notifications aussi. Les sons gagnent un écho doux et cinquante nouveaux sons, avec trois styles au choix dans Son › Style des effets." },
      { icon: "user", title: "Vos amis, plus simplement", text: "Votre statut se choisit en un geste : En ligne, Ne pas déranger ou Invisible. Un seul réglage montre ou cache vos jeux, et la fiche d’un jeu liste les amis qui l’ont avec leur temps de jeu et leurs succès. Votre carte de joueur prend une allure de verre." },
      { icon: "front", title: "Fiches de jeu épurées", text: "Les fiches vont à l’essentiel : temps de jeu, dernière partie et journal bien alignés, Jingle dans les outils. Les retours en arrière se font en douceur, en fondu." },
      { icon: "copy", title: "Accueils partagés plus complets", text: "Le fichier d’accueil emporte aussi les jaquettes et manuels choisis à la main, et l’icône choisie pour une collection arrive bien chez celui qui l’importe." },
      { icon: "power", title: "Corrections", text: "iBox se rouvre toujours, même fermé sans l’option Arrière-plan. Les jeux NES, Master System, Mega Drive et Game Gear en .zip sont reconnus. La musique des menus se tait en Remote Play invité. Les reflets de l’étagère 3D ne scintillent plus, et l’étoile des favoris se remplit de nouveau. Sous Linux sans Flatpak, iBox donne la commande d’installation de votre distribution." },
    ],
  },
  {
    version: "1.0.62",
    date: "2026-12-05",
    highlights: [
      { icon: "user", title: "Vos accueils en profils", text: "Dans Personnaliser l’accueil, Partager devient Profils : iBox garde votre accueil et ceux que vous importez d’autres joueurs, et vous passez de l’un à l’autre en un clic. L’accueil quitté est enregistré avec ses modifications ; un profil se supprime d’un geste. L’export et l’import sont dans la même fenêtre." },
      { icon: "power", title: "iBox revient toujours", text: "Si iBox cessait de répondre après avoir été fermé dans la zone de notification, le relancer depuis le menu Démarrer le redémarre maintenant au lieu de ne rien faire. Une fenêtre perdue hors de l’écran revient aussi au centre." },
      { icon: "sparkle", title: "Corrections", text: "Le raccourci de capture ne bloque plus iBox quand l’overlay ne peut pas s’ouvrir. À la fin d’un lancement, la notification nomme la bonne boutique (plus de « Steam a pris le relais » pour League of Legends)." },
    ],
  },
  {
    version: "1.0.61",
    date: "2026-12-05",
    highlights: [
      { icon: "sparkle", title: "Vos GIF bougent dans la Communauté", text: "Les GIF animés posés sur une image s’animent maintenant dans la publication, dans le fil comme en grand, chez tous les joueurs." },
    ],
  },
  {
    version: "1.0.60",
    date: "2026-12-05",
    highlights: [
      { icon: "sparkle", title: "Vos sauvegardes de jeu à l’abri", text: "iBox copie la sauvegarde de vos jeux à la fin de chaque partie, pour la plupart des émulateurs, sans rien vous demander. Retrouvez-les sur vos autres appareils avec Google Drive ; en cas de conflit, iBox vous montre les deux copies côte à côte." },
      { icon: "globe", title: "La communauté iBox a son onglet", text: "Un nouvel onglet Communauté, à côté d’Accueil et Consoles : partagez vos plus beaux moments de jeu avec toute la communauté iBox, et décorez vos images avec un outil de dessin et des GIF." },
      { icon: "user", title: "Votre carte de joueur vous suit", text: "Connectez-vous au même compte iNetbox sur votre PC et sur votre console portable : votre carte de joueur (photo, bannière, badge, jeux favoris) est la même partout. La modification la plus récente l’emporte." },
      { icon: "copy", title: "Partagez tout votre accueil", text: "Le fichier d’accueil partagé emporte maintenant aussi l’apparence d’iBox, le pack de thème, votre musique des menus et l’image derrière les étagères. À l’import, vous choisissez ce que vous prenez, et tout se défait d’un clic." },
      { icon: "grid", title: "Paramètres plus clairs", text: "Les Paramètres sont rangés en quatre onglets, Vous, Affichage, Jeux et Système, avec des pages par tuiles faciles à parcourir à la manette." },
      { icon: "front", title: "Des fiches de jeu harmonisées", text: "Jeux PC et jeux de console ont la même fiche, sans défilement : la jaquette vole jusqu’au boîtier et y retourne, les détails s’ouvrent dans une petite fenêtre, et tout jeu peut être masqué." },
      { icon: "key", title: "Un compte iNetbox plus sûr", text: "Plus aucune adresse e-mail n’est demandée ni conservée. Des codes de secours permettent de retrouver votre compte, vous pouvez changer de mot de passe depuis Mon compte, et la connexion attend un peu après plusieurs échecs." },
      { icon: "gamepad", title: "Remote Play plus simple", text: "Sous Windows, rejoindre la partie d’un ami passe par un lecteur natif, le pare-feu s’autorise en un clic et chaque échec est expliqué." },
    ],
  },
  {
    version: "1.0.59",
    date: "2026-12-03",
    highlights: [
      { icon: "grid", title: "Choisissez les consoles affichées", text: "Paramètres › Bibliothèque › Consoles affichées : coupez une console, ou le PC, et tous ses jeux disparaissent d’iBox. Rien n’est supprimé : rallumez-la pour les retrouver." },
      { icon: "user", title: "Les modérateurs aussi sur Discord", text: "Pour garder la Communauté sûre, chaque image publiée (en miniature) et chaque commentaire sont aussi transmis à l’équipe de modération, dans un salon Discord privé. Un contenu supprimé, par l’équipe ou par vous, y disparaît aussi." },
      { icon: "front", title: "Ombres du boîtier plus fiables", text: "Ouvrir un jeu pendant qu’un autre se referme ne fait plus disparaître l’ombre douce du boîtier 3D." },
    ],
  },
  {
    version: "1.0.58",
    date: "2026-12-03",
    highlights: [
      { icon: "user", title: "Signaler dans la Communauté", text: "Une image ou un commentaire pose problème ? Ouvrez-le et choisissez Signaler, avec un motif. Votre nom n’est jamais montré. Un contenu signalé par plusieurs joueurs est masqué en attendant l’avis de l’équipe de modération." },
      { icon: "globe", title: "Bloquer un joueur depuis le fil", text: "Bloquez l’auteur d’une image, ou n’importe quel joueur depuis son profil : vous ne voyez plus ses publications ni ses commentaires, et il ne voit plus les vôtres." },
      { icon: "key", title: "Une équipe de modération", text: "La Communauté a maintenant ses modérateurs. Ils voient les contenus signalés, jamais vos messages privés. Si l’une de vos images est masquée ou si votre accès est suspendu, iBox vous le dit." },
    ],
  },
  {
    version: "1.0.57",
    date: "2026-12-03",
    highlights: [
      { icon: "sparkle", title: "Le thème PS3", text: "Avec un pack de thème PS3 installé, l’accueil devient une croix : vos catégories en ligne, vos jeux en colonne, à la manette, au clavier ou à la souris. L’illustration du jeu choisi se fond derrière et devient nette quand vous l’ouvrez. Sans pack PS3, rien ne change." },
      { icon: "grid", title: "Une vague qui bouge", text: "Dans le thème PS3, Fond de l’accueil propose une vague animée en 13 coloris, ou celui du mois. Passer de l’un à l’autre se fait en fondu." },
      { icon: "user", title: "Votre activité sur Discord", text: "Paramètres › Système › Discord : montrez à vos amis le jeu émulé auquel vous jouez, sa console et votre temps, ou ce que vous faites dans iBox. Désactivé tant que vous ne l’activez pas, et rien ne passe par un serveur d’iBox." },
      { icon: "gamepad", title: "Remote Play : un réglage par compte", text: "« Accepter les demandes Remote Play de mes amis » suit maintenant votre compte iNetbox sur tous vos appareils. Activer Remote Play sur un autre appareil ne coupe plus les demandes." },
    ],
  },
  {
    version: "1.0.56",
    date: "2026-12-03",
    highlights: [
      { icon: "front", title: "Plus d’image d’un autre jeu", text: "En ouvrant un jeu depuis l’accueil ou une collection, l’illustration du jeu précédent n’apparaît plus un instant avant la bonne." },
      { icon: "grid", title: "Accueil Wii U plus stable", text: "Avec l’accueil en icônes, les icônes ne sont plus redessinées toutes ensemble quand vous passez de l’une à l’autre : moins de scintillement, surtout sur les consoles portables." },
    ],
  },
  {
    version: "1.0.55",
    date: "2026-12-03",
    highlights: [
      { icon: "shelf", title: "Les jeux supprimés quittent la collection", text: "Actualiser toute la collection retire maintenant d’un coup les jeux dont le fichier n’existe plus, sans passer par chaque fiche. Si un disque est débranché ou un dossier inaccessible, ses jeux restent. Aucun fichier n’est touché." },
    ],
  },
  {
    version: "1.0.54",
    date: "2026-12-02",
    highlights: [
      { icon: "front", title: "Les bonnes images pour toutes les consoles", text: "Dans Images du jeu, iBox recommande d’abord les images de la bonne console et au format de sa boîte, pour toutes les consoles et le PC : face, dos, tranche et disque. Les autres sont toutes là, juste en dessous. Les boîtes Game Boy Advance, Game Gear et Saturn prennent leurs vraies proportions. Un jeu japonais ou renommé retrouve aussi les boîtes de ses autres titres : Mario Tennis 64, celles de Mario Tennis." },
      { icon: "gamepad", title: "Remote Play : la manette du Collaborateur", text: "Un ami Collaborateur joue aussi avec sa manette, en plus du clavier et de la souris. Les sticks de la manette virtuelle sont au centre dès le branchement." },
      { icon: "power", title: "Démarrer en plein écran avec Windows", text: "Paramètres › Système › Démarrage : quand iBox se lance avec Windows, il peut s’ouvrir directement en plein écran au lieu d’attendre dans la zone de notification." },
      { icon: "grid", title: "Glissez vos favoris dans l’ordre", text: "Dans l’ordre des favoris et des jeux d’une collection, faites glisser les jeux à la souris ou au doigt. Les flèches restent là pour le clavier et la manette." },
      { icon: "disc", title: "Music in the Box plus fiable", text: "Le fondu enchaîné revient après une pause de Windows, les grandes playlists défilent mieux, et une commande qui échoue vous le dit." },
      { icon: "sparkle", title: "Des packs de thème plus riches", text: "Un pack de thème local peut maintenant apporter sa police, son logo, plusieurs sons par geste et un accueil en icônes avec une place où se promènent vos amis. Les thèmes Wii et Wii U s’affichent seulement avec un pack : sans pack, iBox reprend son apparence." },
      { icon: "download", title: "Les icônes de vos jeux Wii U", text: "Avec l’accueil en icônes, un jeu Wii U en .wua ou en dossier montre son icône et son écran de démarrage, lus dans votre propre fichier. Rien n’est téléchargé." },
    ],
  },
  {
    version: "1.0.53",
    date: "2026-12-02",
    highlights: [
      { icon: "copy", title: "Partagez votre accueil", text: "En personnalisant l’accueil, la touche Partager exporte votre accueil dans un fichier : vos cases avec leurs places et leurs tailles, vos collections, vos médias (images et GIF) et le fond. Envoyez-le à qui vous voulez : il l’importe depuis la même touche." },
      { icon: "grid", title: "Un accueil reçu s’adapte à vos jeux", text: "Les jeux d’un accueil reçu sont retrouvés dans votre bibliothèque par leur console et leur titre. Celui que vous n’avez pas laisse sa case vide, à sa place : elle se remplit le jour où vous l’ajoutez." },
      { icon: "clock", title: "Votre accueil sauvegardé avant chaque import", text: "Avant de remplacer votre accueil, iBox en enregistre une sauvegarde et garde les cinq dernières. Revenir à mon accueil d’avant annule le dernier import, fond compris." },
    ],
  },
  {
    version: "1.0.52",
    date: "2026-12-02",
    highlights: [
      { icon: "front", title: "Ajouter un jeu, tout simplement", text: "Sur la page de votre collection et de chaque console, la touche Ajouter un jeu : choisissez un fichier, iBox reconnaît sa console et le range. Il ne vous la demande que s’il hésite, sans passer par les Paramètres." },
      { icon: "sparkle", title: "Médias tournés et en miroir", text: "Dans Modifier le média, tournez l’image dans tous les sens, par pas de 15° ou d’un quart de tour, et retournez-la en miroir, de gauche à droite ou de haut en bas. Elle reste toujours dans sa case." },
      { icon: "grid", title: "Médias en petites cases", text: "En personnalisant l’accueil, une case Média se tire par ses bords, jusqu’à 1 × 1 ou 1 × 2 : l’image s’adapte à la case, et Petit, Moyen, Grand règlent toujours sa taille." },
      { icon: "copy", title: "Collections transparentes", text: "Dans la modification d’une collection, la couleur Transparent retire le fond de la carte : votre image détourée se pose directement sur l’accueil." },
    ],
  },
  {
    version: "1.0.51",
    date: "2026-12-01",
    highlights: [
      { icon: "grid", title: "Un accueil à la mesure de votre écran", text: "Sur une console portable, une TV ou avec un texte agrandi, les cases de l’accueil ne grandissent plus avec le texte : elles suivent la taille de l’écran, et on en voit environ deux fois plus. Sur un écran 1920×1080, rien ne change." },
      { icon: "sparkle", title: "Rangées plus naturelles", text: "Les rangées de l’accueil (consoles, Ajoutés récemment, Favoris) s’estompent sur les bords quand elles continuent, et la molette les fait défiler en douceur au survol. Au pavé tactile, la page défile comme avant." },
      { icon: "front", title: "Boîtes Xbox retrouvées", text: "Les jeux sortis sur Xbox Series et Xbox One retrouvent leur vraie boîte : celle de la Xbox One sert seulement quand la version Series n’en a pas. Réglages › Images n’affiche plus qu’une ligne LaunchBox." },
    ],
  },
  {
    version: "1.0.50",
    date: "2026-12-01",
    highlights: [
      { icon: "sparkle", title: "Netteté du fond de l’accueil", text: "Fond de l’accueil › une image, un jeu ou une console : choisissez sa netteté, de Très flou à Net, en cinq niveaux." },
      { icon: "grid", title: "Vos favoris dans votre ordre", text: "Sur l’accueil, la case Favoris a une touche Changer l’ordre : placez vos favoris comme vous le voulez, les nouveaux s’ajoutent à la fin." },
      { icon: "copy", title: "Vos images pour les collections", text: "Dans la modification d’une collection, Logo et Fond ont une touche Importer… : votre propre image, ou un GIF animé qui s’anime sur la carte de la collection." },
    ],
  },
  {
    version: "1.0.49",
    date: "2026-12-01",
    highlights: [
      { icon: "sparkle", title: "Plus de bande grise", text: "Les fenêtres Console du jeu et Console d’une image ISO n’ont plus de bande grise derrière Annuler et Enregistrer : seuls les boutons restent, comme dans les autres fenêtres." },
    ],
  },
  {
    version: "1.0.48",
    date: "2026-12-01",
    highlights: [
      { icon: "shelf", title: "Jaquettes 3D apaisées", text: "Le boîtier 3D d’une case Jeu ne tourbillonne plus sans fin après un retour sur l’accueil : ses petites figures reprennent leur rythme, de temps en temps." },
      { icon: "grid", title: "Rangées sans panneau", text: "Les rangées Ajoutés récemment et Favoris de l’accueil n’ont plus de panneau : leurs jaquettes flottent sur votre fond, comme les autres cases." },
      { icon: "front", title: "Vraies boîtes PS3, PS4, PS5 et Xbox", text: "L’éditeur d’images propose maintenant les vrais dos, tranches et disques de LaunchBox pour les jeux PS3, PS4, PS5, Xbox, Xbox 360 et Xbox Series (boîtes Xbox One comprises). La tranche générée par iBox n’affiche plus la jaquette en petite vignette au milieu." },
      { icon: "sparkle", title: "Finitions", text: "Les fenêtres n’ont plus de bande grise derrière leurs boutons, et le bouton Remote Play d’une fiche ne passe plus sous l’étoile des favoris." },
    ],
  },
  {
    version: "1.0.47",
    date: "2026-12-01",
    highlights: [
      { icon: "shelf", title: "Jaquettes 3D sans saccade", text: "Les boîtiers 3D des cases Jeu glissent avec leurs cases, au pixel près, même quand l’accueil défile vite : plus de boîtier en retard ni décalé sur une autre case." },
      { icon: "sparkle", title: "Plus d’écran noir au démarrage", text: "La scène des boîtiers 3D ne s’affiche qu’une fois un boîtier dessiné : le grand rectangle noir qui couvrait l’accueil au lancement disparaît." },
      { icon: "front", title: "Une arrivée en douceur", text: "La jaquette à plat d’une case Jeu laisse place à son boîtier 3D en fondu enchaîné, au lieu d’un remplacement brusque." },
    ],
  },
  {
    version: "1.0.46",
    date: "2026-12-01",
    highlights: [
      { icon: "shelf", title: "Un accueil plus fluide", text: "En revenant d’une fiche de jeu ou de console, l’accueil réapparaît aussitôt, sans se recharger. Les boîtiers 3D des cases Jeu suivent le défilement sans saccade et ne tourbillonnent plus au retour d’une fiche." },
      { icon: "sparkle", title: "Fini les écrans noirs", text: "Plus de grand rectangle noir sur l’accueil après le choix du profil, ni de flash sombre en revenant d’une fiche de console." },
      { icon: "front", title: "Des fonds dégagés", text: "Les bulles, anneaux et petits points ne s’affichent plus par-dessus votre image de fond : ils restent seulement sur le fond de couleurs." },
      { icon: "grid", title: "Logos des nouvelles consoles", text: "La PS4, la PS5 et la Xbox Series reçoivent leur logo iiDB tout seuls, sans relancer la synchronisation des illustrations." },
    ],
  },
  {
    version: "1.0.45",
    date: "2026-12-01",
    highlights: [
      { icon: "gamepad", title: "PS5, Xbox Series X|S et PS4", text: "Trois consoles complètes, avec leur fiche, leurs caractéristiques et leurs boîtiers. Un jeu en dossier est reconnu tout seul, et iBox vérifie que votre PC a ce qu’il faut avant de lancer KytyPS5, SharpEmu, XSEmu, VIctory-NVIDIA ou Foxhound. La fiche propose aussi de jouer depuis votre console (chiaki-ng, Greenlight) ou dans le cloud." },
      { icon: "sparkle", title: "Le bon émulateur pour chaque jeu", text: "Un petit « ! » sur un jeu signale qu’un autre émulateur le fait mieux tourner : version spécialisée, meilleure note sur les listes de compatibilité ou mise à jour. Un clic explique pourquoi, et « Ne plus proposer » le fait disparaître pour de bon." },
      { icon: "power", title: "Depuis mon PC", text: "Nouveau : une carte PC dans l’onglet Consoles. Jouez aux jeux de votre PC sur votre Steam Deck ou un autre PC de la maison : appairage par un code, jeu lancé sur le PC et image envoyée sur votre appareil, PC réveillé à distance et verrouillé à la fin. Encore jeune : vos retours sont les bienvenus." },
      { icon: "grid", title: "Un accueil à votre mesure", text: "Tirez les bords d’une case pour lui donner la taille de votre choix. Les cases Jeu montrent leur vrai boîtier en 3D, les consoles et la dernière aventure s’adaptent à leur case, et Ma collection propose son style (Vitrine 3D ou Étagères) directement dans ses outils. La taille choisie dans « Modifier le média » s’applique de nouveau." },
      { icon: "shelf", title: "Plus fluide", text: "Les animations sont confiées au navigateur : fiches qui s’ouvrent plus vite, jaquette qui vole sans à-coups, glissement plus doux entre l’accueil et les consoles. La lumière de la vitrine passe d’un jeu à l’autre en fondu, sans s’éteindre." },
      { icon: "key", title: "Premier lancement à jour", text: "L’assistant de configuration présente toutes les clés gratuites, dont la nouvelle clé GIPHY pour les stickers animés, et cite toutes les boutiques PC trouvées toutes seules. Les traductions en japonais et en portugais du Brésil sont maintenant complètes." },
    ],
  },
  {
    version: "1.0.44",
    date: "2026-11-30",
    highlights: [
      { icon: "user", title: "Amis en ligne plus légers", text: "iBox échange beaucoup moins de données avec iNetbox : les photos de profil et les bannières ne sont plus renvoyées à chaque actualisation, l’état de vos amis arrive en une seule requête, et l’actualisation ralentit quand iBox est réduit ou en arrière-plan. Le service des amis reste ainsi disponible pour tout le monde." },
    ],
  },
  {
    version: "1.0.43",
    date: "2026-11-30",
    highlights: [
      { icon: "grid", title: "Des cases Média à la bonne taille", text: "Une case Média redevient une petite case, et son image une incrustation discrète : Petit, Moyen et Grand règlent l’image sans qu’elle envahisse la case, et un petit sprite (Pokémon, Mario…) reste net sans devenir énorme. Les cases Média trop grandes reprennent leur petite taille." },
    ],
  },
  {
    version: "1.0.42",
    date: "2026-11-30",
    highlights: [
      { icon: "grid", title: "Cases Média plus fiables", text: "Une image, un GIF ou une icône ajoutés à l’accueil deviennent toujours une vraie case Média : Petit, Moyen et Grand règlent la taille de l’image (et non plus celle de la case), aussi dans les chaînes Wii, et Modifier ouvre bien la fenêtre du média. Les cases déjà créées sont réparées à la prochaine personnalisation." },
      { icon: "globe", title: "Traduction corrigée", text: "La description du fond « Un de vos jeux, au hasard » s’affiche entière dans votre langue." },
    ],
  },
  {
    version: "1.0.41",
    date: "2026-11-30",
    highlights: [
      { icon: "globe", title: "iBox en portugais et en japonais", text: "Deux nouvelles langues, proposées par un contributeur de la communauté et relues avec soin : le portugais du Brésil et le japonais. Les fiches des consoles, les dos des jaquettes et les dates suivent aussi la langue choisie." },
      { icon: "gamepad", title: "Une navigation qui se souvient", text: "En revenant d’une collection, d’une console ou d’un écran, vous retrouvez l’élément où vous étiez, au même endroit. La manette ne se bloque plus après la personnalisation de l’accueil, et la fenêtre Ajouter ne se referme plus toute seule." },
      { icon: "sparkle", title: "Vos fonds en grand", text: "Les fiches de jeu retrouvent leur illustration en grand derrière des panneaux en verre. Nouveau réglage « Visibilité des fonds », option de panneau transparent sur la fiche d’un jeu console, et les palettes colorent les touches sans teinter votre fond. La touche Fond revient dans la personnalisation de l’accueil." },
      { icon: "front", title: "Images du jeu au bon format", text: "Les propositions s’affichent de nouveau, au format de la boîte choisie pour la jaquette, le dos, la tranche, le scan et le disque, avec celle trouvée par iBox. Sur un jeu PC, le bandeau du boîtier se retire ou se règle (support, boutique). Les images transparentes, comme les sprites Pokémon, n’ont plus de fond blanc." },
      { icon: "grid", title: "Écrans larges et accueil", text: "iBox s’adapte aux écrans 21:9 et 32:9 : l’étagère 3D va jusqu’aux bords et l’interface reste centrée. La vitrine Ma collection est centrée dans sa case, une case Média règle la taille de son image, et Ajouter un jeu montre toute votre bibliothèque." },
      { icon: "shelf", title: "Plus léger en mémoire", text: "iBox consomme nettement moins de mémoire : textures 3D à la bonne taille, images des jeux et caches plafonnés, et moteur web économe pendant une partie. L’avertissement de la Famille Steam ne revient plus en boucle." },
    ],
  },
  {
    version: "1.0.40",
    date: "2026-11-29",
    highlights: [
      { icon: "sparkle", title: "Plus fluide, plus net", text: "Grand coup de polish : plus de barre qui clignote en bas à l’ouverture des Paramètres, plus d’écran vide entre deux pages, les textes du haut et du bas ne se croisent plus, les contours des touches sont nets et plus rien n’est rogné dans les fenêtres." },
      { icon: "front", title: "La bonne jaquette pour la bonne boîte", text: "Dans Images du jeu, choisissez la console de la jaquette : celle du jeu, ou une autre (DS, 3DS, Switch…). Les jaquettes iiDB sont de retour, et celle qu’iBox avait trouvée reste proposée quand vous en essayez une autre." },
      { icon: "sparkle", title: "Votre musique dans les menus", text: "Paramètres › Son › Musique des menus : choisissez un fichier audio de votre PC pour remplacer la musique d’iBox (et celle d’un pack). La musique se tait quand iBox est réduit, et reste silencieuse pendant l’intro." },
      { icon: "gamepad", title: "L’onglet Consoles retrouve sa place", text: "En revenant d’une console, vous retrouvez la marque et la console où vous étiez. Changer de marque est plus propre, les cartes gardent leur taille, et la touche iBox Platforms est nette et gigote de temps en temps." },
      { icon: "grid", title: "Thème Wii plus soigné", text: "À la manette, on voit toujours où l’on est. Ma collection s’intègre mieux à sa chaîne, les cases restent entières pendant la personnalisation, et les contours suivent les couleurs du thème." },
      { icon: "shelf", title: "Moins de ressources en jeu", text: "iBox se met en veille quand un jeu de votre bibliothèque est lancé en dehors d’iBox ou qu’une autre application passe en plein écran. Et ouvrir Ma collection depuis l’accueil ne laisse plus de boîtier en plan." },
    ],
  },
  {
    version: "1.0.39",
    date: "2026-11-29",
    highlights: [
      { icon: "shelf", title: "Ma collection, à votre goût", text: "La vitrine 3D de l’accueil est plus serrée, ses boîtiers s’effacent en douceur vers les bords. Vous préférez les étagères de jaquettes qui défilent ? Paramètres › Accueil › Case Ma collection : choisissez Vitrine 3D ou Étagères." },
      { icon: "sparkle", title: "Des palettes jusqu’aux boutons", text: "Avec une palette (Lagon, Forêt, Sakura…), toutes les touches prennent ses couleurs : contour, tranche, surface, icônes et halo de sélection, de jour comme de nuit. Les outils de la fiche d’un jeu retrouvent chacun leur teinte douce." },
      { icon: "grid", title: "Un accueil plus net", text: "Le fond de l’accueil n’est presque plus flou : on en profite derrière les cases. En mode Console, une rangée de l’accueil ne dépasse plus la moitié de l’écran, sans effet loupe sur Steam Deck ou Legion Go." },
      { icon: "front", title: "Le boîtier PC sans bandes floues", text: "Sur un boîtier PC, la jaquette remplit toute la face sous le bandeau, sans bandes floutées sur les côtés. Les jaquettes s’affichent aussi de nouveau quand on choisit un jeu pour une case." },
      { icon: "disc", title: "Packs de thème et 3D plus fiables", text: "La musique d’un pack joue enfin dans l’application installée. Et la 3D ne passe plus en jaquettes plates pour toute la session après deux petits incidents de carte graphique espacés." },
    ],
  },
  {
    version: "1.0.38",
    date: "2026-11-29",
    highlights: [
      { icon: "front", title: "Des jaquettes vivantes", text: "Une case Jeu montre sa jaquette seule, sans texte, au centre. Elle flotte doucement et fait de temps en temps une figure au hasard : un tour sur elle-même, un saut, un salto, un dandinement ou une toupie." },
      { icon: "sparkle", title: "Changer de pack, en douceur", text: "Choisir un pack de thème ou revenir à Default lance une petite transition sur l’aperçu du pack, puis iBox revient à l’accueil sur le son de démarrage du pack. La musique du pack remplace vraiment celle d’iBox, et tous les boutons prennent les sons du pack." },
      { icon: "grid", title: "Des chaînes plus soignées", text: "Dans le thème Wii, une décoration animée se pose au centre de sa chaîne au lieu de la déborder, une icône de collection devient une bannière, le fond des collections s’affiche de nouveau, et le survol d’une chaîne à la souris fait son petit son." },
      { icon: "sparkle", title: "Le thème Wii toujours clair", text: "Le thème Wii s’affiche toujours en clair. Votre réglage Clair ou Sombre n’est pas touché : il revient avec un autre thème." },
      { icon: "gamepad", title: "iBox Platforms se fait remarquer", text: "Dans l’onglet Consoles, la touche iBox Platforms gigote de temps en temps pour rappeler où trouver toutes les consoles et leurs émulateurs." },
    ],
  },
  {
    version: "1.0.37",
    date: "2026-11-29",
    highlights: [
      { icon: "sparkle", title: "Une nouvelle allure", text: "iBox change de visage : fond guimauve, encre prune, une seule couleur d’action, touches bonbon et police plus ronde. Les écrans passent de l’un à l’autre en fondu, la bibliothèque arrive en vague, et chaque geste a son petit mouvement." },
      { icon: "grid", title: "Un accueil à composer", text: "L’accueil se compose de cases à placer librement : glissez-les à la souris ou déplacez-les à la manette, changez leur taille, ajoutez un jeu, une collection ou une image. Les cases s’écartent et se posent sur un ressort, et la nouvelle apparence « Jaquette seule » montre un jeu seul, sa jaquette flottant au centre." },
      { icon: "front", title: "La jaquette s’envole", text: "En ouvrant un jeu depuis une grille, une rangée ou une case de l’accueil, sa jaquette s’envole jusqu’au boîtier de la fiche, puis y revient au retour." },
      { icon: "sparkle", title: "Thème Wii", text: "Un thème complet, choisi dans Paramètres › Apparence : blanc, gris clair et cyan, et un accueil en chaînes de même taille, page après page, avec l’heure en grand dans un socle en bas. Il se personnalise sur place, comme l’accueil en cases." },
      { icon: "download", title: "Packs de thème", text: "Paramètres › Apparence › Thème : ajoutez un pack depuis une archive .ibxpack ou un dossier de votre PC pour remplacer les images, les sons, la musique et le curseur d’iBox. Passez d’un pack à l’autre d’un appui, ou revenez à Default. iBox n’en fournit aucun." },
      { icon: "shelf", title: "Ma collection plus légère", text: "La vitrine 3D de l’accueil ne dessine plus rien quand on ne la voit pas. Sur Steam Deck et en mode performance, elle laisse place à une rangée de jaquettes qui défile seule, sans 3D." },
    ],
  },
  {
    version: "1.0.36",
    date: "2026-11-28",
    highlights: [
      { icon: "globe", title: "iBox parle anglais par défaut", text: "Une nouvelle installation s’ouvre dans la langue de Windows si iBox la connaît, sinon en anglais. Votre langue actuelle ne change pas. Chaque langue est désormais un simple fichier : le portugais du Brésil et le japonais arrivent bientôt grâce à un contributeur." },
      { icon: "sparkle", title: "Une intro plus soignée", text: "Le logo n’apparaît plus en bas de l’écran au démarrage, l’animation est centrée et reste dans le cadre, et elle se regarde jusqu’au bout : clics et manette n’agissent plus sur la bibliothèque pendant ce temps." },
      { icon: "grid", title: "Les boutons des collections toujours à portée", text: "En descendant dans vos collections, Organiser, Décoration et Nouvelle collection vous suivent en bas de l’écran. Dans les fenêtres des collections et des décorations, Enregistrer, Ajouter et Terminé restent visibles sans faire défiler." },
      { icon: "download", title: "Les mises à jour dans votre langue", text: "La description d’une nouvelle version, dans Paramètres › Système, s’affiche désormais dans la langue d’iBox." },
    ],
  },
  {
    version: "1.0.35",
    date: "2026-11-28",
    highlights: [
      { icon: "download", title: "Mise à jour Steam signalée", text: "Quand Steam a une mise à jour pour un jeu, le bouton Jouer de sa fiche devient « Mettre à jour » : Steam l’installe au lancement, puis lance le jeu." },
      { icon: "globe", title: "Le magasin du jeu en un clic", text: "Sous le bouton Jouer d’un jeu Steam, « Voir dans le magasin Steam » ouvre sa page dans Steam, sans connexion à votre compte dans iBox." },
      { icon: "gamepad", title: "N’importe quelle application comme lanceur", text: "Dans le choix de l’émulateur d’un jeu ou d’une console, « Ajouter une application… » permet de choisir n’importe quel programme : une recompilation avec son propre lanceur garde sa console et ses belles illustrations." },
      { icon: "shelf", title: "Retour à la collection", text: "Sur la fiche d’un jeu ouvert depuis une collection, Retour rouvre la collection et son étagère ramène le boîtier du jeu, au lieu de revenir à l’accueil sans animation." },
      { icon: "sparkle", title: "Les Pokémon en forme Méga", text: "Pour décorer l’accueil, les Pokémon qui en ont une proposent leur forme Méga, Méga X et Méga Y comprises, en 3D animée normale et chromatique." },
    ],
  },
  {
    version: "1.0.34",
    date: "2026-11-28",
    highlights: [
      { icon: "sparkle", title: "Une intro au lancement", text: "Nouvelle intro au lancement : la boîte d’iBox s’ouvre sur quelques notes de piano, des jaquettes en sortent puis y rentrent, et elle s’ouvre sur votre bibliothèque. Un clic, une touche ou un bouton de manette la passe." },
      { icon: "gamepad", title: "Plus de jeu « toujours en cours »", text: "Après quelques parties lancées depuis Steam, Epic ou GOG, iBox pouvait encore se croire en jeu, bouton Jouer bloqué sur « Un jeu est déjà en cours ». La fin de partie n’est plus perdue, et iBox revérifie toutes les cinq secondes qu’une partie tourne vraiment." },
    ],
  },
  {
    version: "1.0.33",
    date: "2026-11-28",
    highlights: [
      { icon: "gamepad", title: "Un jeu Steam ne bloque plus iBox", text: "Lancer un jeu Steam depuis iBox alors que Steam était fermé laissait iBox « en jeu » pour toujours : bouton Jouer bloqué sur « Un jeu est déjà en cours » pour tous les autres jeux. iBox rend maintenant la main dès que Steam a pris le relais." },
      { icon: "shelf", title: "LB / RB restent dans la collection", text: "Sur la fiche d’un jeu ouvert depuis une collection, LB et RB passent au jeu précédent ou suivant de cette collection, dans son ordre, et non plus à toute la bibliothèque de la console." },
      { icon: "disc", title: "Music in the Box se rouvre là où vous l’avez laissé", text: "Le lecteur se rouvre sur l’écran où il a été fermé, même après avoir relancé iBox. Si cet écran est débranché, il s’ouvre sur celui d’iBox ou du jeu." },
    ],
  },
  {
    version: "1.0.32",
    date: "2026-11-28",
    highlights: [
      { icon: "front", title: "Les jaquettes Steam s’affichent toutes seules", text: "Les jeux Steam prennent leur jaquette, leur fond et leur logo officiels, sans clé SteamGridDB ni rien à choisir : d’abord dans le cache de Steam sur votre PC, sinon sur le magasin Steam. Les jeux Steam restés en boîte blanche sont complétés à la prochaine synchronisation. L’image Steam est aussi proposée en premier dans le choix des images, et SteamGridDB reste là pour d’autres styles." },
    ],
  },
  {
    version: "1.0.31",
    date: "2026-11-28",
    highlights: [
      { icon: "gamepad", title: "Une manette plus précise", text: "Gauche et droite restent sur leur rangée, haut et bas ne sautent plus vers un bouton lointain. Dans les Paramètres, haut et bas restent dans la page ouverte. Le stick gauche ne compte plus qu’une direction à la fois, sans double appui." },
      { icon: "shelf", title: "Le focus ne se perd plus", text: "Passer de l’étagère à la grille garde le jeu choisi. Sur une fiche, les gâchettes zooment le boîtier sans déplacer la sélection. Communauté, SmartConfig, Amis et les fenêtres s’ouvrent avec la sélection sur leur contenu, et le menu « Changer d’utilisateur » se pilote à la manette." },
      { icon: "disc", title: "Music in the Box reprend où vous étiez", text: "Au lancement d’iBox, Music in the Box retrouve le même titre, au même moment et au même volume, en pause : rien ne se met à jouer tout seul." },
      { icon: "disc", title: "Music in the Box sur le bon écran", text: "Avec plusieurs écrans, le lecteur s’ouvre sur l’écran d’iBox ou du jeu en cours, et non plus sur l’écran principal de Windows." },
      { icon: "manual", title: "Images et manuels où vous voulez", text: "Paramètres › Images et données › Emplacement des fichiers : choisissez un autre dossier, sur un autre disque par exemple. Les jaquettes, illustrations et manuels déjà récupérés y sont déplacés tout de suite, avec une barre de progression : rien à retélécharger ni à réinstaller." },
      { icon: "gamepad", title: "Steam Deck : iBox se repose pendant un jeu Steam", text: "Sous Linux, iBox suit le jeu Steam lancé depuis lui : pendant la partie, ses animations, sa 3D et sa musique s’arrêtent et la manette n’agit plus dans iBox derrière le jeu. La carte « En jeu » disparaît plus vite à la fin d’une partie. En Mode Jeu, c’est Steam qui choisit l’écran affiché à la fermeture d’un jeu : pour revenir à iBox, bouton Steam puis iBox." },
    ],
  },
  {
    version: "1.0.30",
    date: "2026-11-28",
    highlights: [
      { icon: "shelf", title: "L’étagère 3D ne se coupe plus", text: "Depuis la 1.0.29, fermer deux fiches de jeu, ou changer deux fois le réglage Étagère 3D, faisait passer iBox en vue en jaquettes jusqu’à « Réessayer la 3D » : la fermeture normale d’une scène était prise pour une panne de la carte graphique. La 3D reste maintenant active. Merci aux joueurs qui l’ont signalé." },
      { icon: "globe", title: "Traductions complétées", text: "Une vingtaine de textes restaient en français dans l’interface en anglais (« Ordre d’origine » dans Paramètres › Accueil, filtres des succès, choix d’images…) : ils sont traduits." },
    ],
  },
  {
    version: "1.0.29",
    date: "2026-11-27",
    highlights: [
      { icon: "gamepad", title: "Steam Deck : vos jeux se lancent", text: "Sous Linux, iBox n’acceptait que les programmes Windows (.exe) : les émulateurs en AppImage ou en Flatpak, et les jeux PC, refusaient de se lancer. Ils se lancent maintenant, et vous pouvez choisir vous-même une AppImage ou un lanceur Flatpak dans les paramètres. Merci au joueur qui l’a signalé." },
      { icon: "gamepad", title: "Consoles portables reconnues", text: "iBox reconnaît le Steam Deck, le ROG Ally, la Legion Go, la MSI Claw et les autres portables Windows, et s’y adapte tout seul : réglages de performance à leur mesure, texte agrandi sur l’écran intégré (pas sur une télé ni un moniteur), toucher et clavier virtuel partout où l’on tape." },
      { icon: "power", title: "Plus léger et plus économe", text: "Un seul réglage Performances règle effets, flous et étagère 3D. Les jaquettes sont peintes en arrière-plan, sans bloquer l’interface, et prennent bien moins de mémoire ; le démarrage est plus rapide. En mode allégé, le décor de l’accueil reste immobile et les fonds adoucis ne font plus de carrés." },
      { icon: "grid", title: "Vue en jaquettes si la 3D manque", text: "Sans 3D utilisable (vieux PC, pilote graphique absent ou qui se réinitialise), l’étagère laisse place à une vue en jaquettes qui fait la même chose. Vous pouvez aussi la choisir dans Paramètres › Apparence › Performances." },
      { icon: "sparkle", title: "Corrections", text: "Les bases LaunchBox se mettent de nouveau à jour. Un jeu sans fiche prend un titre propre tiré de son fichier. Au retour d’un jeu, la sélection revient où vous l’aviez laissée. Changer de langue ne fait plus réapparaître « Qui joue ? ». Les vignettes des jeux PC s’affichent en entier." },
    ],
  },
  {
    version: "1.0.28",
    date: "2026-11-27",
    highlights: [
      { icon: "globe", title: "Des plugins dans votre langue", text: "Dans Paramètres › Plugins, le nom, la description et les notes de version des plugins s’affichent dans la langue d’iBox : en anglais par défaut, en français si iBox est en français. Les permissions, les messages d’installation et les fenêtres d’iClips suivent aussi la langue." },
    ],
  },
  {
    version: "1.0.27",
    date: "2026-11-27",
    highlights: [
      { icon: "disc", title: "Retour d’un cran", text: "Dans Music in the Box, Retour revient à l’écran d’avant : la fiche d’un artiste ouverte depuis une playlist ramène à la playlist, là où vous en étiez, et non au lecteur. B et Échap font de même." },
    ],
  },
  {
    version: "1.0.26",
    date: "2026-11-26",
    highlights: [
      { icon: "sparkle", title: "Chaque plugin a son icône", text: "La fenêtre d’un plugin, comme le Studio d’iClips, a maintenant son propre bouton dans la barre des tâches de Windows, avec le logo du plugin au lieu de celui d’iBox." },
    ],
  },
  {
    version: "1.0.25",
    date: "2026-11-26",
    highlights: [
      { icon: "sparkle", title: "Le son des clips se règle dans iClips", text: "Dans le Studio d’iClips, les barres Son du jeu et Micro changent vraiment ce que vous entendez pendant la lecture : iBox fournit maintenant au Studio les pistes du jeu et du micro gardées à part." },
    ],
  },
  {
    version: "1.0.24",
    date: "2026-11-26",
    highlights: [
      { icon: "sparkle", title: "« Clip ça ! » ne garde plus de clips pour rien", text: "Dans iBox installé, le moteur Vosk ne se chargeait pas et « Clip ça ! » repassait sur la reconnaissance vocale de Windows, qui gardait des clips pour rien. Vosk se charge désormais à chaque fois." },
    ],
  },
  {
    version: "1.0.23",
    date: "2026-11-26",
    highlights: [
      { icon: "front", title: "Les fiches s’ouvrent sans figer", text: "Ouvrir la fiche d’un jeu ne fige plus l’interface quand l’étagère 3D vient de se mettre en pause." },
      { icon: "sparkle", title: "Le bon jingle sur chaque fiche", text: "Une fiche ne joue plus le jingle d’un autre jeu, comme celui de Zelda sur « Callus »." },
      { icon: "shelf", title: "Retour à l’étagère sans accroc", text: "Revenir d’une fiche à l’étagère 3D se fait sans accroc : l’étagère reste vivante sous la fiche." },
    ],
  },
  {
    version: "1.0.22",
    date: "2026-11-26",
    highlights: [
      { icon: "sparkle", title: "Un nouveau moteur pour « Clip ça ! »", text: "« Clip ça ! » passe par Vosk, un moteur de reconnaissance vocale open source qui fonctionne sans Internet, livré avec iBox. Il reconnaît la phrase elle-même : « Tac », « Clic », « C’est ça » ou une conversation ne gardent plus de clip, et votre « Clip ça ! » est reconnu dès le début de l’écoute." },
      { icon: "sparkle", title: "Rien ne part tout seul", text: "La musique, un jeu ou une notification qui sortent du PC ne comptent jamais comme votre voix. Le journal logs/voix.log dit pourquoi chaque son a été gardé ou refusé." },
    ],
  },
  {
    version: "1.0.21",
    date: "2026-11-26",
    highlights: [
      { icon: "disc", title: "Seulement YouTube Music", text: "Music in the Box ne suit plus que YouTube Music : une vidéo ouverte ailleurs, sur Twitter, YouTube ou dans un onglet, ne prend plus la place de votre musique." },
    ],
  },
  {
    version: "1.0.20",
    date: "2026-11-26",
    highlights: [
      { icon: "sparkle", title: "« Clip ça ! » écoute votre voix, pas le PC", text: "« Clip ça ! » ne se fie plus au score du moteur vocal, qui confondait votre phrase avec la musique, un jeu ou une notification. iBox compare maintenant votre micro à tout ce que le PC fait sortir (enceintes, casque, écran) : seule une voix au micro, nettement au-dessus de ce son, garde un clip. Le journal logs/voix.log dit pourquoi chaque son a été refusé." },
      { icon: "sparkle", title: "Votre phrase passe du premier coup", text: "Dite normalement, même un peu bas, « Clip ça ! » est de nouveau reconnu : la règle de la 1.0.19 refusait la plupart des vraies phrases." },
    ],
  },
  {
    version: "1.0.19",
    date: "2026-11-26",
    highlights: [
      { icon: "sparkle", title: "Plus de clips au lancement", text: "Au démarrage d’iBox ou d’un jeu, les sons d’accueil et la notification « Clip ça ! vous écoute » pouvaient garder un ou deux clips tout seuls. L’écoute ignore désormais les 20 premières secondes." },
      { icon: "sparkle", title: "« Clip ça ! » n’écoute plus la musique", text: "Avec de la musique ou un jeu dans les enceintes, des sons étaient pris pour « Clip ça ! » toutes les quelques secondes. Seule la phrase dite nettement garde maintenant un clip : si elle ne passe pas, redites-la un peu plus clairement." },
    ],
  },
  {
    version: "1.0.18",
    date: "2026-11-26",
    highlights: [
      { icon: "disc", title: "Des fins de titre sans saut", text: "Dans Music in the Box, la fin d’un titre ne saute plus jusqu’au suivant sans fondu : la vraie durée du titre est utilisée, même quand YouTube Music en annonce une autre. Avec le plugin Music in the Box 1.0.12." },
      { icon: "sparkle", title: "« Clip ça ! » vous suit quand vous enchaînez", text: "Une phrase dite fort ou traînée compte de nouveau. Après six clips à la voix en deux minutes, l’écoute fait une pause de deux minutes puis reprend seule, sans rien à réactiver." },
    ],
  },
  {
    version: "1.0.17",
    date: "2026-11-26",
    highlights: [
      { icon: "sparkle", title: "« Clip ça ! » ne part plus tout seul", text: "Un son long du jeu pouvait être pris pour « Clip ça ! » et garder un clip sans que vous parliez. La phrase est courte : un son qui dure trop longtemps ne compte plus, et votre « Clip ça ! » passe toujours du premier coup." },
    ],
  },
  {
    version: "1.0.16",
    date: "2026-11-26",
    highlights: [
      { icon: "disc", title: "Un journal pour Music in the Box", text: "Music in the Box note ce que font les fondus entre les titres dans logs/music.log, pour comprendre une fin de titre qui saute. Avec le plugin Music in the Box 1.0.11." },
    ],
  },
  {
    version: "1.0.15",
    date: "2026-11-26",
    highlights: [
      { icon: "sparkle", title: "« Clip ça ! » plus facile à déclencher", text: "La phrase reconnue de justesse garde maintenant le clip du premier coup, sans avoir à la répéter. Trois clips à la voix en moins de 90 s mettent toujours l’écoute en pause, au cas où un son du PC lui ressemblerait." },
    ],
  },
  {
    version: "1.0.14",
    date: "2026-11-26",
    highlights: [
      { icon: "disc", title: "Une file d’attente pour Music in the Box", text: "Un bouton + à côté de chaque titre (recherche, albums, playlists, fiches d’artiste) l’ajoute à la file. À suivre montre la vraie file, avec les titres ajoutés, et un titre ajouté passe avant la lecture automatique. Avec le plugin Music in the Box 1.0.10." },
    ],
  },
  {
    version: "1.0.13",
    date: "2026-11-26",
    highlights: [
      { icon: "sparkle", title: "« Clip ça ! » vous entend, même en pleine partie", text: "La phrase dite au milieu du son d’un jeu est mieux reconnue : si elle n’est pas sûre du premier coup, la répéter suffit. Un dialogue de jeu ne garde toujours pas de clip, et un journal de l’écoute (sans rien de ce qui est dit) aide à comprendre un raté." },
    ],
  },
  {
    version: "1.0.12",
    date: "2026-11-25",
    highlights: [
      { icon: "sparkle", title: "« Clip ça ! » vous entend de nouveau", text: "La 1.0.11 était devenue trop stricte et ne reconnaissait presque plus la phrase. L’écoute compare maintenant ce qu’elle entend à la parole ordinaire : « Clip ça ! » dit au micro garde le clip, la musique et les dialogues d’un jeu ne déclenchent toujours rien." },
      { icon: "disc", title: "Des fondus enchaînés sans coupure", text: "Dans Music in the Box, le début du fondu entre deux titres ne fait plus entendre de micro-coupure, le titre suivant ne s’arrête plus tout seul après le fondu, aucun autre titre ne joue plus par-dessus, et la musique des menus d’iBox ne revient plus pendant l’écoute." },
      { icon: "grid", title: "L’accueil revient en haut", text: "En revenant à l’accueil depuis les succès ou un autre écran, la page repart en haut au lieu de s’arrêter au milieu." },
    ],
  },
  {
    version: "1.0.11",
    date: "2026-11-25",
    highlights: [
      { icon: "sparkle", title: "« Clip ça ! » n’entend plus que vous", text: "La musique, une sonnerie ou les dialogues d’un jeu pouvaient passer pour « Clip ça ! » et garder des clips sans fin. La voix n’accepte plus que la phrase dite clairement, et trois clips à la voix en moins de 90 s la mettent en pause, avec une notification." },
    ],
  },
  {
    version: "1.0.10",
    date: "2026-11-25",
    highlights: [
      { icon: "sparkle", title: "« Clip ça ! » ne s’emballe plus", text: "Le son de la notification d’un clip gardé pouvait être pris pour « Clip ça ! » et relancer des clips en boucle. La voix fait maintenant une courte pause après chaque clip." },
      { icon: "disc", title: "Un fondu enchaîné sans à-coups", text: "Dans Music in the Box, le fondu entre deux titres ne fait plus entendre de sons en double ni de sauts de volume. Avec le plugin Music in the Box 1.0.7." },
    ],
  },
  {
    version: "1.0.9",
    date: "2026-11-25",
    highlights: [
      { icon: "sparkle", title: "« Clip ça ! » ne s’écoute plus lui-même", text: "Quand vous regardez un clip dans iClips, sa phrase « Clip ça ! » sortie des haut-parleurs ne crée plus un nouveau clip : l’écoute se tait pendant la lecture et revient juste après, sans toucher à vos réglages. Avec le plugin iClips 0.7.1." },
      { icon: "power", title: "Le volume du micro et du son de Windows", text: "Paramètres › Système règle maintenant le volume du son de Windows et celui du micro dans vos prochains clips. Dans iClips, Réglages › Son les montre toujours, avec un curseur fin." },
    ],
  },
  {
    version: "1.0.8",
    date: "2026-11-25",
    highlights: [
      { icon: "sparkle", title: "Des clips avec le plugin iClips", text: "iBox ouvre ses clips aux plugins. Avec iClips, un Studio range vos clips, un panneau remplace l’overlay de capture en jeu, et l’on coupe, assemble, passe en vertical ou en GIF. Dites « Clip ça ! » pour garder les dernières secondes, puis glissez le clip vers Discord ou envoyez-le à un ami." },
      { icon: "disc", title: "Les .iso trouvent leur console", text: "iBox reconnaît maintenant les .iso PS3, Xbox et Xbox 360. Quand le contenu d’un .iso ne dit rien, iBox vous demande « De quelle console s’agit-il ? » au lieu de deviner, et se souvient de la réponse." },
      { icon: "grid", title: "Le mode Jaquette prend du recul", text: "Cinq niveaux d’affichage, de la grille habituelle jusqu’à plus de trente jaquettes par rangée : Ctrl + molette, touches − et +, ou stick droit à la manette. La grille reste fluide même avec une très grande bibliothèque. La barre de la bibliothèque passe en icônes, avec les logos des consoles." },
      { icon: "sparkle", title: "Une ambiance sonore dans les menus", text: "Un air original et discret, clavier doux, basse et écho, remplace la musique des menus. Il se règle dans Paramètres › Son, sous Ambiance sonore." },
      { icon: "gamepad", title: "Remote Play plus réactif", text: "L’image reste stable quand le jeu occupe tout le processeur de l’hôte, et le nouveau réglage Priorité à la réactivité garde de la marge quand la connexion limite le débit." },
      { icon: "power", title: "Steam Deck : mode performance", text: "Le mode performance (Paramètres › Affichage) garde la même interface sans ce qui coûte cher aux petites machines, et iBox se met en veille quand un jeu passe devant. L’installation sur Steam Deck tient en une ligne." },
      { icon: "disc", title: "Music in the Box enchaîne les titres", text: "Un vrai fondu enchaîné entre les titres, une suite automatique de titres proches quand la file s’arrête, et des noms d’artistes cliquables qui ouvrent leur fiche. Avec le plugin Music in the Box 1.0.6." },
      { icon: "user", title: "Communauté et collections", text: "La Communauté accepte trois publications par jour et par compte ; les places restantes s’affichent. Pendant le rangement des collections, une barre suit l’écran avec un bouton Valider." },
    ],
  },
  {
    version: "1.0.7",
    date: "2026-11-21",
    highlights: [
      { icon: "sparkle", title: "Des captures d’écran en plein écran", text: "Le raccourci de capture fige maintenant l’image avec la même technique que les clips vidéo, pour ne plus donner une image noire avec les jeux en plein écran exclusif. L’ancienne méthode reste en secours si la nouvelle n’est pas disponible sur votre PC." },
    ],
  },
  {
    version: "1.0.6",
    date: "2026-11-21",
    highlights: [
      { icon: "disc", title: "Le lecteur réduit tient sur les grands écrans", text: "Sur un écran 1440p ou 4K, la barre du lecteur réduit de Music in the Box grandit avec le texte : le titre s’affiche en entier au lieu de quelques lettres, et la pochette comme les boutons gardent leurs proportions." },
    ],
  },
  {
    version: "1.0.5",
    date: "2026-11-21",
    highlights: [
      { icon: "disc", title: "Un lecteur réduit", text: "Music in the Box se replie en une petite barre : pochette, titre qui défile, précédent, pause, suivant et progression. Bouton dans le lecteur, Menu à la manette ou R au clavier ; LB et RB changent de titre, et iBox s’en souvient à la prochaine ouverture." },
      { icon: "sparkle", title: "Des vidéos dans la recherche", text: "La recherche du panneau musique a un onglet Vidéos : sons de fans, extraits de bandes originales, remix… Quand aucun titre officiel ne correspond, iBox y passe tout seul. Avec le plugin Music in the Box 1.0.5." },
    ],
  },
  {
    version: "1.0.4",
    date: "2026-11-21",
    highlights: [
      { icon: "disc", title: "Des paroles synchronisées avec la musique", text: "Dans le panneau Music in the Box, les paroles suivent maintenant le titre ligne par ligne : la ligne chantée grandit et s’éclaire, les autres s’estompent. Cliquez sur une ligne pour y amener la lecture. Avec le plugin Music in the Box 1.0.4 ; les clips vidéo, sans horaires, gardent un défilement estimé." },
    ],
  },
  {
    version: "1.0.3",
    date: "2026-11-21",
    highlights: [
      { icon: "grid", title: "Une recherche qui trouve tout", text: "La recherche (touche /, bouton Select) retrouve vos jeux avec leur jaquette, les consoles, vos collections, les pages des Paramètres et des actions. Elle comprend les initiales (« mk8 »), les sigles (« GC ») et une faute de frappe. Entrée ouvre le meilleur résultat, X lance le jeu." },
      { icon: "shelf", title: "Au hasard : iBox choisit pour vous", text: "Sur l’étagère 3D, le bouton Au hasard (touche R) fait défiler les boîtiers jusqu’à un jeu tiré au sort, qui fait un tour sur lui-même. Aussi depuis l’accueil, le menu rapide et la recherche." },
      { icon: "clock", title: "Un journal de jeu sur chaque fiche", text: "La pastille Journal d’une fiche ouvre le détail de vos parties : temps total, plus longue partie, rythme des douze dernières semaines, puis les parties une à une. La bibliothèque gagne le tri Joués récemment." },
      { icon: "disc", title: "Votre musique jusque dans iBox", text: "Avec le plugin Music in the Box, le titre en cours s’affiche dans la barre du haut (lecture, pause, suivant) et la musique des menus se tait tant que la vôtre joue. Le panneau gagne les paroles, une radio à partir d’un titre et un démarrage rapide quand rien ne joue." },
      { icon: "key", title: "Corrections", text: "Les liens vers les Paramètres ouvrent la bonne page. Une partie lancée après minuit compte pour le bon jour dans les statistiques, et la série de jours n’est plus limitée à 60. Dans le panneau musique, on avance dans un titre au clavier et à la manette." },
    ],
  },
  {
    version: "1.0.2",
    date: "2026-11-21",
    highlights: [
      { icon: "sparkle", title: "Des sons plus chauds et plus tactiles", text: "L’appui sur un bouton descend d’une octave : un « toc » grave et rond au lieu d’une note aiguë. Chaque signal est maintenant fait de couches (un contact feutré, un corps grave, puis la note) et toute la palette est plus chaude." },
      { icon: "key", title: "Un signal quand c’est enregistré", text: "Tous les boutons Enregistrer répondent de la même façon : un son dédié et une pastille « Enregistré » dont la coche se trace au-dessus du bouton, même si la fenêtre se referme aussitôt." },
      { icon: "grid", title: "Chaque destination a sa signature", text: "Accueil, Paramètres, Amis, Notifications, Profil, Recherche, menu rapide, réduction et extinction ont chacun leur propre son, et l’entrée dans une rubrique a son élan." },
    ],
  },
  {
    version: "1.0.1",
    date: "2026-11-21",
    highlights: [
      { icon: "sparkle", title: "Un nouveau design sonore", text: "Tous les sons d’iBox ont été refaits : des lames de verre et de bois, douces et précises, accordées entre elles pour former une seule famille. Le déplacement reste discret, la validation est plus présente, l’erreur reste douce." },
      { icon: "grid", title: "Tout ce qui se clique répond", text: "Chaque bouton, onglet, case ou lien a maintenant son signal, même dans les panneaux qui restaient muets. Les fenêtres ont un son d’ouverture et un son de fermeture accordés à leur animation." },
      { icon: "trophy", title: "Des signaux qui se reconnaissent", text: "Interrupteur allumé ou éteint, favori ajouté ou retiré, suppression, notification, message d’un ami, tâche terminée, lancement d’un jeu : chacun a désormais son propre son." },
      { icon: "power", title: "Plus de claquement parasite", text: "Un petit claquement pouvait parfois accompagner l’ouverture d’un boîtier ou le rangement d’un disque : il a disparu. Les sons se taisent toujours quand iBox est masqué, et suivent le volume choisi dans Paramètres, Son." },
    ],
  },
  {
    version: "1.0.0",
    date: "2026-11-21",
    highlights: [
      { icon: "sparkle", title: "iBox 1.0 : tout bouge d’un seul geste", text: "Chaque animation d’iBox a été revue et suit désormais le même langage de mouvement : des ressorts doux pour ce qui répond à vos gestes, des fondus courts pour le reste. Écrans, cartes, menus et boutons se posent au lieu de sauter." },
      { icon: "grid", title: "Des écrans qui s’enchaînent", text: "Avancer fait entrer l’écran suivant en profondeur, revenir fait reculer le précédent. À l’ouverture, le décor arrive d’abord puis l’interface monte se poser." },
      { icon: "front", title: "Des jaquettes plus vivantes", text: "Une jaquette suit le pointeur de près puis revient se poser comme un ressort, et son reflet ne passe qu’au moment où vous la choisissez." },
      { icon: "copy", title: "Des fenêtres qui se retirent en douceur", text: "Les fenêtres de dialogue se ferment maintenant avec une courte sortie au lieu de disparaître d’un coup." },
      { icon: "power", title: "Plus léger pour la carte graphique", text: "Des animations qui tournaient en continu sans être vues ont été retirées, et le réglage Animations réduites (Paramètres, Affichage) est mieux respecté." },
    ],
  },
  {
    version: "0.1.113",
    date: "2026-11-21",
    highlights: [
      { icon: "disc", title: "Des albums dans Music in the Box", text: "La recherche du panneau musique a un troisième onglet, Albums : ouvrez un album pour voir ses titres, puis lisez-le en entier dans l’ordre ou à partir du titre de votre choix. Avec le plugin Music in the Box 1.0.2." },
    ],
  },
  {
    version: "0.1.112",
    date: "2026-11-21",
    highlights: [
      { icon: "globe", title: "La communauté iBox sur Discord", text: "iBox a maintenant son serveur Discord : aide, nouvelles versions, état d’iNetbox en direct et idées pour la suite. Rejoignez-le depuis Paramètres, Système, À propos." },
    ],
  },
  {
    version: "0.1.111",
    date: "2026-11-20",
    highlights: [
      { icon: "disc", title: "Des titres qui défilent sans s’arrêter", text: "Dans le panneau musique, un titre ou un nom d’artiste trop long pour tenir défile désormais en continu : il ne se fige plus après un redimensionnement du panneau ou l’arrivée de la police." },
    ],
  },
  {
    version: "0.1.110",
    date: "2026-11-20",
    highlights: [
      { icon: "sparkle", title: "Un verre sans raccord", text: "Le fond flouté du panneau musique est préparé une fois en petit au lieu d’être flouté en direct : plus de bande horizontale dans le verre, et moins de travail pour la carte graphique pendant que vous jouez." },
    ],
  },
  {
    version: "0.1.109",
    date: "2026-11-20",
    highlights: [
      { icon: "disc", title: "Titres aimés en un instant", text: "Dans Music in the Box, vos playlists s’affichent dès la première page de titres, et la suite arrive pendant que vous parcourez. « Titres aimés » est préparée dès l’ouverture de vos playlists." },
      { icon: "disc", title: "YouTube Music reste en coulisses", text: "La fenêtre de YouTube Music qui fait jouer la musique n’apparaît plus dans la barre des tâches ni dans Alt+Tab ; elle ne se montre que pour vous connecter." },
      { icon: "sparkle", title: "Un fond de panneau plus doux", text: "Le verre du panneau musique suit le jeu en fondu, et sa teinte glisse d’une pochette à l’autre au lieu de changer d’un coup." },
    ],
  },
  {
    version: "0.1.108",
    date: "2026-11-19",
    highlights: [
      { icon: "sparkle", title: "Plus de cadre jaune autour de l’écran", text: "L’enregistrement des clips en jeu ne fait plus apparaître de bordure jaune. Sur les Windows qui ne savent pas la masquer, les clips se mettent en pause au lieu de l’afficher." },
      { icon: "shelf", title: "Dossier Epic Games au choix", text: "Si iBox ne trouve pas Epic Games, Paramètres › PC permet de choisir son dossier à la main, comme pour Steam." },
    ],
  },
  {
    version: "0.1.107",
    date: "2026-11-19",
    highlights: [
      { icon: "sparkle", title: "Plugins", text: "Nouvel onglet Paramètres › Plugins : des extensions signées par leur créateur, publiées à part d’iBox. Leurs permissions sont affichées avant l’installation, et un plugin désactivé ne réserve ni raccourci ni fenêtre." },
      { icon: "disc", title: "Music in the Box", text: "Le premier plugin : pilotez YouTube Music ou votre lecteur Windows par-dessus vos parties, avec Alt+C ou Vue + Y à la manette. À installer depuis Paramètres › Plugins." },
      { icon: "key", title: "Raccourcis clavier réglables", text: "La capture en jeu passe à Alt+X par défaut. Paramètres › Système permet de choisir une autre combinaison, et iBox prévient quand une autre application l’utilise déjà." },
    ],
  },
  {
    version: "0.1.106",
    date: "2026-11-18",
    highlights: [
      { icon: "gamepad", title: "iBox arrive sur Steam Deck (en essai)", text: "Une version Steam Deck est publiée à côté de la version Windows, qui ne change pas. Vos amis sur Steam Deck peuvent rejoindre vos parties Remote Play : gardez iBox à jour sur ce PC." },
      { icon: "sparkle", title: "Profils graphiques", text: "Paramètres › Apparence › Rendu 3D : Automatique, Qualité, Steam Deck ou Économie. L’étagère garde son rendu ; seuls la finesse et le nombre d’images par seconde changent, pour soulager la carte graphique ou la batterie." },
      { icon: "clock", title: "Panneau des performances", text: "Paramètres › Système › Diagnostic › Afficher les performances : images par seconde, processeur, carte graphique et mémoire, et pendant Remote Play le ping, le décodage et le débit." },
    ],
  },
  {
    version: "0.1.105",
    date: "2026-11-18",
    highlights: [
      { icon: "gamepad", title: "Remote Play plus fluide chez l’invité", text: "Quand vous rejoignez la partie d’un ami, l’étagère 3D d’iBox se met en pause pendant toute la session : l’image de l’hôte a votre ordinateur pour elle seule." },
      { icon: "power", title: "Plus économe sur batterie", text: "Sur un PC portable débranché, iBox espace ses actualisations (amis, succès, boutiques) et dessine l’étagère 3D sans suréchantillonnage. Tout reprend son rythme dès que vous rebranchez." },
    ],
  },
  {
    version: "0.1.104",
    date: "2026-11-18",
    highlights: [
      { icon: "globe", title: "Des descriptions intactes en anglais", text: "Avec l’interface en anglais, la description d’un jeu restait truffée de mots traduits au hasard (« of », « and » au milieu du français). Elle s’affiche désormais telle quelle." },
      { icon: "globe", title: "Les derniers mots en français traduits", text: "« avec » sous le bouton Jouer, le compteur « pour le 100 % » des succès, l’étiquette du bouton Amis et la page Images et données passent enfin en anglais." },
      { icon: "manual", title: "Images et données à jour", text: "La case ScreenScraper « Bientôt » disparaît de Paramètres › Images et données : ScreenScraper sert déjà aux manuels, réglés dans Paramètres › Manuels." },
    ],
  },
  {
    version: "0.1.103",
    date: "2026-11-18",
    highlights: [
      { icon: "grid", title: "Des boîtes bien cadrées", text: "Dans le choix des jeux d’une collection, les boîtes plus petites (DS, 3DS, Switch…) ne laissent plus de bloc vide sous l’image : elles gardent leur vraie forme, alignées sur leur titre. Les jaquettes des cartes de collection remplissent aussi leur cadre." },
    ],
  },
  {
    version: "0.1.102",
    date: "2026-11-18",
    highlights: [
      { icon: "sparkle", title: "Un éditeur de collection repensé", text: "Tout est rangé en trois onglets, Apparence, Contenu et Icône, avec des sections colorées. L’aperçu de la carte reste visible pendant vos réglages, et les recherches de logos ou de fonds ne s’ouvrent que si vous les demandez." },
    ],
  },
  {
    version: "0.1.101",
    date: "2026-11-18",
    highlights: [
      { icon: "grid", title: "Des cartes sans voile coloré", text: "« Assombrir le fond » propose maintenant « Aucun » : le dégradé de couleur en bas des cartes de collection disparaît et l’image reste intacte." },
    ],
  },
  {
    version: "0.1.100",
    date: "2026-11-18",
    highlights: [
      { icon: "grid", title: "Des collections sans jaquettes", text: "Un nouveau style de carte, « Sans jaquettes », masque les boîtes de jeux pour ne garder que votre fond, votre logo et votre nom." },
      { icon: "sparkle", title: "Plus de place pour les stickers", text: "Dès qu’une recherche de stickers est lancée, les suggestions (Kirby, Mario…) s’effacent pour laisser toute la place aux résultats ; videz le champ pour les retrouver." },
    ],
  },
  {
    version: "0.1.99",
    date: "2026-11-18",
    highlights: [
      { icon: "sparkle", title: "Bien plus de stickers", text: "La recherche de stickers affiche maintenant des dizaines de résultats d’un coup dans des cases compactes, et en charge d’autres à mesure que vous faites défiler." },
    ],
  },
  {
    version: "0.1.98",
    date: "2026-11-18",
    highlights: [
      { icon: "sparkle", title: "Des stickers de jeux mignons", text: "Les décorations puisent maintenant dans les stickers animés de GIPHY : Kirby, Sonic, Pac-Man, Yoshi… détourés et tout public. Une clé GIPHY gratuite suffit, collée une seule fois." },
      { icon: "grid", title: "Des décorations bien dosées", text: "Une décoration n’occupe plus toute sa case : elle reste une petite incrustation, et sa taille se règle (petite, moyenne ou grande)." },
    ],
  },
  {
    version: "0.1.97",
    date: "2026-11-18",
    highlights: [
      { icon: "sparkle", title: "Des décorations 100 % jeu vidéo", text: "Les émojis quittent les décorations. À la place : les icônes de personnages et les logos transparents de n’importe quel jeu via SteamGridDB, animés compris, et pour chaque Pokémon ses rendus 3D de Pokémon HOME et son illustration officielle, en plus des sprites animés." },
    ],
  },
  {
    version: "0.1.96",
    date: "2026-11-18",
    highlights: [
      { icon: "globe", title: "Des pluriels bien accordés", text: "En anglais, les compteurs affichaient parfois « 5 gamex » : tous les nombres de jeux, consoles, images et succès s’écrivent maintenant correctement, comme le temps de jeu total dans vos statistiques." },
    ],
  },
  {
    version: "0.1.95",
    date: "2026-11-18",
    highlights: [
      { icon: "power", title: "iBox démarre sur tous les Windows", text: "Sur les éditions « N » de Windows, vendues en Europe, iBox ne se lançait pas. Il démarre désormais partout ; seuls les clips et Remote Play vous indiquent comment ajouter le module vidéo de Windows s’il manque." },
      { icon: "grid", title: "De très grandes collections, toujours fluides", text: "Avec des milliers de jeux, la grille ne revient plus au début pendant que les jaquettes arrivent, et la bibliothèque se met à jour sans figer l’écran." },
      { icon: "download", title: "Des installations qui ne restent plus bloquées", text: "Si la connexion se fige pendant le téléchargement d’un émulateur, iBox l’arrête au bout d’une minute et vous prévient, au lieu d’attendre sans fin." },
    ],
  },
  {
    version: "0.1.94",
    date: "2026-11-18",
    highlights: [
      { icon: "grid", title: "Une grille au cordeau", text: "Les collections s’alignent maintenant sur des cases carrées qui occupent toute la largeur de l’écran : une icône ou une décoration prend une case, une grande carte en prend deux. Plus de trous entre petites et grandes cartes." },
      { icon: "shelf", title: "Grandes et petites cartes se rangent ensemble", text: "Posez une grande carte sur deux petites : elles prennent sa place. Les cases visées s’allument pendant que vous la déplacez." },
    ],
  },
  {
    version: "0.1.93",
    date: "2026-11-18",
    highlights: [
      { icon: "grid", title: "Vos collections où vous voulez", text: "Avec Organiser, chaque collection ou décoration se pose dans la case de votre choix, même s’il reste des cases vides avant elle. Lâchée sur une autre carte, les deux échangent leur place." },
      { icon: "shelf", title: "Un glisser tout en douceur", text: "La carte attrapée suit maintenant la souris sans se dédoubler, puis glisse d’elle-même dans sa nouvelle case." },
      { icon: "sparkle", title: "Encore plus de décorations mignonnes", text: "Plus de 80 émojis animées (animaux, frimousses, étoiles, gourmandises…) rejoignent les Pokémon, qui passent eux aussi à 40, dont toute la famille d’Évoli." },
      { icon: "front", title: "Des boutons cohérents", text: "Les boutons des collections prennent la même forme que la barre de l’accueil : des icônes seules, avec leur nom en bulle au survol, qui ne se cache plus jamais derrière une carte." },
    ],
  },
  {
    version: "0.1.92",
    date: "2026-11-18",
    highlights: [
      { icon: "globe", title: "iBox parle anglais jusqu’au bout", text: "Les derniers textes restés en français dans l’interface anglaise sont traduits : consoles sans jeux, boutiques PC, sauvegarde de la collection, émulateurs, Remote Play et plus encore." },
      { icon: "sparkle", title: "Des Paramètres plus légers", text: "L’écran Paramètres est réorganisé en coulisses, une partie par catégorie : il reste aussi rapide à ouvrir et sera plus simple à faire évoluer." },
    ],
  },
  {
    version: "0.1.91",
    date: "2026-11-18",
    highlights: [
      { icon: "grid", title: "Toutes vos collections d’un coup d’œil", text: "Quand elles ne tiennent plus sur une ligne, vos collections passent à la ligne suivante au lieu de disparaître sur le côté : tout reste visible sur l’accueil." },
      { icon: "shelf", title: "Rangez à la souris", text: "Avec le bouton Organiser, maintenez le clic sur une collection et faites-la glisser où vous voulez : les autres s’écartent pour lui faire place. Les flèches restent là pour le clavier et la manette." },
      { icon: "sparkle", title: "Des décorations pour vos collections", text: "Le nouveau bouton étincelle ajoute une image ou un GIF seul, détouré comme les icônes : une icône iiDB, un Pokémon animé qui vous salue, ou votre propre image depuis le PC." },
      { icon: "front", title: "Un accueil plus sobre", text: "La barre de raccourcis de l’accueil ne garde que ses icônes. Leur nom s’affiche dès que vous les survolez ou les sélectionnez à la manette." },
    ],
  },
  {
    version: "0.1.90",
    date: "2026-11-18",
    highlights: [
      { icon: "power", title: "Plus solide que jamais", text: "Si un écran rencontre un problème, il propose de réessayer ou de revenir à l’accueil, et le reste d’iBox continue de fonctionner. Un incident en arrière-plan n’arrête plus l’application, et il est noté dans le rapport de problème (Paramètres › Système) pour être corrigé." },
      { icon: "sparkle", title: "Un démarrage plus léger", text: "iBox charge près de moitié moins de code au démarrage : les écrans moins fréquents (Paramètres, Communauté, Succès, Plateformes) se préparent en arrière-plan et s’ouvrent toujours aussitôt." },
      { icon: "key", title: "Sécurité renforcée", text: "Protections de l’interface resserrées, outils de Windows toujours appelés depuis leur emplacement officiel, et chaque version vérifiée par l’ensemble des tests avant d’être publiée." },
    ],
  },
  {
    version: "0.1.89",
    date: "2026-11-18",
    highlights: [
      { icon: "manual", title: "Un carnet à la bonne taille", text: "Ouvert, le manuel prend un peu plus de la moitié de la hauteur de l’écran et ne passe plus jamais sous les boutons de pages ni sous les vignettes, quelle que soit la taille de votre écran." },
    ],
  },
  {
    version: "0.1.88",
    date: "2026-11-18",
    highlights: [
      { icon: "manual", title: "Des carnets qui s’ouvrent aussitôt", text: "Pendant que vous regardez la boîte d’un jeu, son manuel se prépare en silence : un clic sur le carnet et la couverture est déjà là. Chaque page lue est gardée sur votre PC, les réouvertures sont instantanées, et la couverture puis les pages visibles passent toujours avant les vignettes." },
      { icon: "front", title: "Une page agrandie qui tient à l’écran", text: "Agrandie, une page s’affiche désormais en entier, nette, sans rien couper en haut ni en bas. Un double-clic (ou le bouton +) l’agrandit encore pour lire un détail." },
      { icon: "sparkle", title: "Un carnet bien net", text: "Le petit trait qui apparaissait à gauche au moment de tourner la première page a disparu : la tranche des pages ne se montre qu’une fois les feuilles posées." },
    ],
  },
  {
    version: "0.1.87",
    date: "2026-11-18",
    highlights: [
      { icon: "manual", title: "Un livret dans chaque boîte", text: "Comme dans la vraie vie, chaque boîte ouverte contient désormais son livret, glissé sous les clips. Cliquez dessus : le vrai manuel s’ouvre, fermé sur sa couverture, et se feuillette page après page. S’il n’a pas encore été trouvé, le livret vous propose d’en chercher un ou d’importer le vôtre." },
      { icon: "download", title: "Toute votre collection équipée", text: "iBox range maintenant tout seul, en arrière-plan, le manuel de chacun de vos jeux, nouveaux jeux compris. La recherche est bien plus large et choisit l’édition de votre jeu. Un bouton « Actualiser les manuels » dans Paramètres › Manuels relance tout, comme pour les illustrations." },
      { icon: "sparkle", title: "Des pages qui tournent en douceur", text: "Les pages se soulèvent avec leur ombre, les doubles pages scannées restent face à face, et le dos du livret n’apparaît plus à côté de la couverture : il le referme, à la toute fin." },
    ],
  },
  {
    version: "0.1.86",
    date: "2026-11-18",
    highlights: [
      { icon: "manual", title: "Les manuels entrent dans les boîtes", text: "Ouvrez la boîte d’un jeu : son manuel est glissé sous les clips, comme un vrai carnet. Cliquez dessus pour le feuilleter en double page, avec les vignettes, le zoom, le clavier ou la manette." },
      { icon: "globe", title: "Des manuels trouvés pour vous", text: "À l’ouverture d’une fiche, iBox cherche le manuel du jeu et ne l’ajoute que lorsqu’il est sûr de lui ; sinon, le bouton « Manuel » vous propose les versions trouvées. Sources et options dans Paramètres › Manuels." },
      { icon: "download", title: "Vos propres carnets", text: "Un scan de votre boîte ou un manuel numérique ? Importez n’importe quel PDF depuis le bouton « Manuel » de la fiche : il prend aussitôt place dans la boîte." },
    ],
  },
  {
    version: "0.1.85",
    date: "2026-11-18",
    highlights: [
      { icon: "shelf", title: "Une étagère tout en douceur", text: "Dans « Ma collection », les jaquettes apparaissent et s’effacent désormais en fondu sur le bord gauche de l’étagère, comme à droite, au lieu d’être coupées net." },
    ],
  },
  {
    version: "0.1.84",
    date: "2026-11-18",
    highlights: [
      { icon: "shelf", title: "Votre collection bien en vue", text: "Le jeu mis en avant derrière l’étagère de « Ma collection » ressort enfin : voile allégé, image plus nette et plus colorée. « Votre dernière aventure » laisse aussi bien mieux voir l’image du jeu, sous un voile de couleur bien plus léger." },
      { icon: "user", title: "Des visages d’amis plus nets", text: "Les photos du bouton Amis sont un peu plus grandes, cerclées et ne se mélangent plus quand elles se chevauchent." },
    ],
  },
  {
    version: "0.1.83",
    date: "2026-11-18",
    highlights: [
      { icon: "sparkle", title: "Des boutons aux couleurs de votre thème", text: "Boutons et icônes de toute l’app prennent maintenant les couleurs du thème choisi, tout en douceur ; les thèmes volontairement vifs, comme Bonbon et Agrume, gardent leur éclat." },
      { icon: "grid", title: "iBox Platforms en verre", text: "La tuile « iBox Platforms » de l’accueil devient une plaque de verre dépoli, translucide et plus douce, teintée par votre thème." },
      { icon: "front", title: "Un fond d’accueil plus doux", text: "Le grand fond de l’accueil est légèrement flouté pour laisser respirer les cases. Et « Votre dernière aventure » affiche toujours l’image du jeu, même sans grande illustration." },
    ],
  },
  {
    version: "0.1.82",
    date: "2026-11-18",
    highlights: [
      { icon: "user", title: "Vos amis en un coup d’œil", text: "Le bouton Amis de la barre du haut affiche maintenant les photos de vos amis, ceux en ligne en premier, avec leur pastille de présence et le nombre des autres." },
      { icon: "sparkle", title: "Un accueil plus sobre", text: "Les boutons de « Mes collections » se résument à leur icône, la ligne du nombre de plateformes disparaît, et le bouton pour changer d’utilisateur passe à gauche de votre profil." },
    ],
  },
  {
    version: "0.1.81",
    date: "2026-11-18",
    highlights: [
      { icon: "sparkle", title: "Votre collection change de visage", text: "La case « Ma collection » met désormais toujours en avant un de vos jeux, différent à chaque retour sur l’accueil, quel que soit le fond choisi. Et la tuile « iBox Platforms » se pare de couleurs vivantes." },
      { icon: "download", title: "Steam plus patient", text: "Quand les serveurs de Steam ont un raté (erreur 502, souvent pendant leur maintenance du mardi), iBox réessaie tout seul et vous explique la situation : vos jeux installés restent à jour, et les jeux possédés arrivent à l’actualisation suivante." },
    ],
  },
  {
    version: "0.1.80",
    date: "2026-11-17",
    highlights: [
      { icon: "sparkle", title: "Un jeu à l’honneur dans votre collection", text: "La case « Ma collection » de l’accueil met en avant un de vos jeux, tiré au hasard à chaque retour : sa grande illustration s’affiche derrière l’étagère, et le fond de l’écran retrouve son ambiance habituelle." },
      { icon: "grid", title: "Rangez vos collections", text: "Le bouton « Organiser » des collections de l’accueil permet de les remettre dans l’ordre de votre choix : glissez-les à la souris, ou déplacez-les avec les flèches au clavier et à la manette." },
    ],
  },
  {
    version: "0.1.79",
    date: "2026-11-17",
    highlights: [
      { icon: "sparkle", title: "Un de vos jeux en fond d’accueil", text: "À chaque retour sur l’accueil, iBox choisit un de vos jeux au hasard et le met en fond, flou et en bonne qualité. Vous préférez toujours le même ? Choisissez-le avec le bouton « Fond » de l’accueil ou dans les Paramètres." },
      { icon: "front", title: "Des notifications soignées", text: "Les notifications en bas à droite n’affichent plus de grand cadre sombre autour d’elles : une carte seule, avec un liseré aux couleurs de son type, une icône animée et le temps restant. Elles suivent le thème clair ou sombre de l’app." },
      { icon: "shelf", title: "Une étagère encore plus vivante", text: "Sur l’étagère de l’accueil, les jaquettes tournent, sautent ou se balancent bien plus souvent." },
    ],
  },
  {
    version: "0.1.78",
    date: "2026-11-17",
    highlights: [
      { icon: "shelf", title: "Un accueil qui vit", text: "Votre collection s’expose sur une étagère en 3D : vos jeux, debout sur leurs planches, défilent tranquillement, et de temps en temps l’une d’elles fait un tour sur elle-même ou un petit saut. Votre dernière aventure passe à droite, en carte compacte avec « Reprendre » en un geste." },
      { icon: "sparkle", title: "SmartConfig voit les réglages des PC", text: "SmartConfig lit désormais les configurations publiées par les joueurs PC sur EmuReady, et plus seulement celles des appareils mobiles : les recommandations « matériel similaire » apparaissent pour beaucoup plus de jeux. Pour un jeu Switch en XCI, l’identifiant du jeu est retrouvé auprès d’EmuReady. Les onglets Performance, Équilibré et Qualité passent de l’un à l’autre en douceur." },
      { icon: "gamepad", title: "Lichii pour la Switch 2, Fritchii pour Ocarina of Time", text: "Lichii, l'émulateur Switch 2 le plus actif, s'installe en un clic depuis la fiche de la Switch 2 et se met à jour comme les autres. Sur la fiche d'Ocarina of Time, iBox propose Fritchii, une version de Lichii faite pour ce jeu : installée et choisie pour ce jeu seulement, puis tenue à jour, sans changer l'émulateur de la console." },
      { icon: "grid", title: "De vraies alternatives", text: "Sur la fiche d’une console, les autres émulateurs ne sont plus cachés : chacun a sa carte complète, avec ce qui le distingue, l’installation en un clic et ses liens officiels." },
    ],
  },
  {
    version: "0.1.77",
    date: "2026-11-17",
    highlights: [
      { icon: "gamepad", title: "Eden pour la Switch", text: "Eden rejoint iBox Platforms pour la Nintendo Switch : installation en un clic depuis son site officiel, et SmartConfig sait appliquer les nombreuses configurations que la communauté EmuReady a testées avec lui. Lichii reste proposé en alternative." },
    ],
  },
  {
    version: "0.1.76",
    date: "2026-11-17",
    highlights: [
      { icon: "globe", title: "SmartConfig s’appuie sur EmuReady", text: "Les réglages partagés par les joueurs viennent désormais uniquement d’EmuReady, qui en rassemble déjà beaucoup : pour proposer les vôtres, publiez-les sur emuready.com. iBox ne garde aucune configuration de joueur sur ses serveurs." },
    ],
  },
  {
    version: "0.1.75",
    date: "2026-11-17",
    highlights: [
      { icon: "sparkle", title: "SmartConfig plus discret", text: "Sur la fiche d’un jeu, SmartConfig tient maintenant sur une seule pastille au-dessus de « Jouer » : son état en deux mots, et un léger halo quand une recommandation vous attend. Un clic la déplie pour optimiser, restaurer ou voir les configurations." },
    ],
  },
  {
    version: "0.1.74",
    date: "2026-11-17",
    highlights: [
      { icon: "sparkle", title: "iBox SmartConfig", text: "Less configuration. More gaming. Sur la fiche d’un jeu, SmartConfig cherche des réglages testés par d’autres joueurs pour votre émulateur, les compare à votre PC (processeur, carte graphique, écran) et vous explique pourquoi il en recommande un. Rien n’est appliqué sans vous : vous voyez d’abord la liste exacte des changements." },
      { icon: "disc", title: "Réglages par jeu, toujours réversibles", text: "SmartConfig n’écrit que dans les réglages propres au jeu, prévus par l’émulateur (Dolphin, PCSX2, DuckStation, PPSSPP, RPCS3, Azahar et RetroArch), jamais dans vos manettes, BIOS ou sauvegardes. Chaque optimisation est sauvegardée : « Restaurer » remet tout comme avant, et l’historique se consulte dans l’univers SmartConfig." },
      { icon: "globe", title: "Les réglages de la communauté", text: "Partagez une configuration qui marche bien chez vous avec votre compte iNetbox (aperçu exact avant publication), confirmez celles des autres et signalez les mauvaises. Consulter les recommandations ne demande aucun compte. Tout se règle dans Paramètres › SmartConfig, y compris les sources de données." },
    ],
  },
  {
    version: "0.1.73",
    date: "2026-11-17",
    highlights: [
      { icon: "sparkle", title: "Une iBox plus colorée", text: "Chaque action a désormais sa couleur, partout dans l’app : bleu pour ouvrir, vert pour jouer et les amis, jaune pour les favoris, violet pour les collections, rose pour les images, orange pour les réglages, rouge pour supprimer ou quitter. Les boutons ont un petit relief façon console, les fenêtres un bandeau aux couleurs du thème, et les catégories des Paramètres de vraies icônes colorées." },
      { icon: "grid", title: "Les palettes changent vraiment tout", text: "La palette choisie dans Paramètres › Apparence teinte maintenant les cartes, les menus, les filets et le fond, en mode clair comme en mode sombre. Les contrastes ont été vérifiés pour que chaque texte reste lisible." },
      { icon: "front", title: "Une fiche de jeu bien rangée", text: "Le bouton « Désinstaller » n’apparaît plus en double. Jouer et Remote Play sont côte à côte, les outils (Favoris, Collections, Sauvegardes, Images, Versions, Corriger) forment une grille régulière, et la désinstallation reste à part, en rouge, à côté des détails du fichier." },
    ],
  },
  {
    version: "0.1.72",
    date: "2026-11-17",
    highlights: [
      { icon: "disc", title: "PS2, PS1 et Saturn sans BIOS", text: "iBox Platforms recommande désormais des émulateurs libres qui n’ont besoin d’aucun BIOS : Play! pour la PlayStation 2, PCSX ReARMed pour la PlayStation et Yabause pour la Saturn. Un clic installe RetroArch et le bon cœur, et les jeux se lancent. PCSX2, DuckStation et Beetle Saturn restent proposés dans « Alternatives pour les connaisseurs », leur BIOS devient facultatif." },
      { icon: "front", title: "Des clips vidéo avec le son", text: "Les clips de l’overlay (Alt+E) deviennent de vraies vidéos MP4, encodées par la carte graphique : réglez leur durée (jusqu’à 30 secondes), leur qualité (480p, 720p ou 1080p à 60 images par seconde), et choisissez d’enregistrer le son de Windows et votre micro, dans Paramètres › Système › Overlay en jeu." },
      { icon: "globe", title: "Communauté : images seulement", text: "Pour le moment, la Communauté n’accepte que les captures d’écran : les clips vidéo restent sur votre PC, où vous pouvez les regarder et les retrouver dans le dossier des captures." },
    ],
  },
  {
    version: "0.1.71",
    date: "2026-11-17",
    highlights: [
      { icon: "download", title: "Désinstaller un jeu", text: "Un bouton « Désinstaller » sur chaque fiche supprime le jeu proprement : Steam s’en charge lui-même, sinon le désinstalleur officiel du jeu s’ouvre (fichiers, raccourcis et inscription Windows retirés). Un jeu ajouté à la main ou une ROM part à la Corbeille, jamais effacé pour de bon, et la fiche se met à jour toute seule." },
      { icon: "front", title: "Une fiche de jeu mieux rangée", text: "Jouer et Remote Play côte à côte, le favori en étoile juste à côté ; Illustrations, Modifier et Regrouper une version passent dessous en plus discret, la désinstallation à part en rouge." },
      { icon: "user", title: "Avatars et fonds de n’importe quel jeu", text: "Pour la photo de profil et la bannière, la recherche couvre tout le catalogue de jeux, pas seulement votre collection : tapez un nom, choisissez le jeu, puis l’image." },
    ],
  },
  {
    version: "0.1.70",
    date: "2026-11-17",
    highlights: [
      { icon: "trophy", title: "Un succès mis en avant qui brille", text: "Sur un profil, le succès mis en avant a sa propre carte : médaille dont l’anneau se remplit, pastille Steam ou RetroAchievements, pourcentage et barre de progression lumineuse animée. À 100 %, tout passe en or." },
    ],
  },
  {
    version: "0.1.69",
    date: "2026-11-17",
    highlights: [
      { icon: "user", title: "Profils en un clic", text: "Dans un groupe, sur une publication ou un commentaire de la Communauté, cliquez sur une photo de profil, un pseudo ou un « @pseudo » pour ouvrir le profil du joueur, même s’il n’est pas votre ami." },
      { icon: "sparkle", title: "Ajouter en ami directement", text: "Un profil public montre sa bannière, sa bio, ses jeux favoris et son succès mis en avant, avec un bouton « Ajouter en ami » : plus besoin de code-ami. Un profil privé garde tout pour ses amis et n’affiche que « Profil privé »." },
    ],
  },
  {
    version: "0.1.68",
    date: "2026-11-17",
    highlights: [
      { icon: "gamepad", title: "Remote Play bien plus réactif", text: "L’image de l’hôte s’affiche dès qu’elle est décodée, sans tampon de lissage, comme dans le cloud gaming. Elle part dès sa capture au lieu d’attendre jusqu’à une image entière, n’est plus retardée pour se caler sur le son, et chaque image reste assez petite pour traverser le réseau d’un coup." },
      { icon: "sparkle", title: "Commandes plus directes", text: "La manette de l’invité est lue 250 fois par seconde au lieu de 60, la souris part à chaque mouvement sans attendre l’image suivante, et le son est découpé en tranches de 10 ms. Sur l’hôte, capture, encodage et réseau passent en priorité devant le reste du PC." },
      { icon: "download", title: "Jeux Steam prêts tout de suite", text: "Dès que Steam a fini d’installer un jeu, sa fiche dans iBox passe d’« Installer » à « Jouer », même si iBox est resté ouvert devant pendant le téléchargement. Une désinstallation est vue de la même façon." },
    ],
  },
  {
    version: "0.1.67",
    date: "2026-11-17",
    highlights: [
      { icon: "gamepad", title: "Invitations Remote Play plus nettes", text: "Dans la liste des amis à inviter, le contour d’un ami coché n’est plus coupé en haut et en bas." },
    ],
  },
  {
    version: "0.1.66",
    date: "2026-11-17",
    highlights: [
      { icon: "power", title: "iBox s’allume avec Windows", text: "À l’ouverture de session, iBox démarre en arrière-plan, sans fenêtre ni musique, et attend dans la zone de notification : il est prêt dès que vous l’ouvrez. Activé par défaut, à couper dans Paramètres › Système › Démarrage (ou dans l’assistant de configuration)." },
      { icon: "sparkle", title: "Un démarrage plus propre", text: "Plus d’éclair de fenêtre en plein écran au démarrage avec Windows, et l’entrée de démarrage se répare toute seule après une mise à jour ou un déplacement d’iBox." },
      { icon: "gamepad", title: "Remote Play en plein écran", text: "Quand vous rejoignez un ami, son écran occupe tout votre écran. Bougez la souris pour voir l’hôte et la qualité de la connexion ; Échap, Select + Start maintenus ou le bouton central ouvrent un menu pour reprendre, envoyer votre clavier, voir les statistiques ou quitter proprement la session." },
    ],
  },
  {
    version: "0.1.65",
    date: "2026-11-17",
    highlights: [
      { icon: "gamepad", title: "Une vraie manette partout", text: "Les mêmes boutons dans tout iBox : A valide, B revient, LB / RB changent d’onglet, de vue, de catégorie ou de jeu, X lance le jeu choisi, Y le met en favori ou retourne le boîtier. La barre du bas montre les vrais boutons de votre manette, aux couleurs Xbox, PlayStation ou Nintendo." },
      { icon: "shelf", title: "Défiler beaucoup plus vite", text: "Les gâchettes sautent d’une page entière dans les grilles, les listes et les étagères (8 boîtiers d’un coup) ; un clic de stick ramène au début ou à la fin. Une direction maintenue accélère, et le stick droit fait défiler la page en douceur." },
      { icon: "grid", title: "Menu rapide", text: "Start (ou F1) ouvre un menu pour aller partout en deux appuis — accueil, collection, iBox Platforms, succès, communauté, paramètres — avec l’aide de toutes les commandes. Select (ou /) ouvre la recherche depuis n’importe quel écran, le bouton central revient à l’accueil." },
      { icon: "key", title: "Clavier virtuel", text: "Valider un champ de texte à la manette ouvre un clavier à l’écran (accents compris) : X efface, Y met une espace, Start valide. La recherche, les messages et les noms se remplissent sans clavier." },
      { icon: "front", title: "Feuilleter sa collection", text: "Sur la fiche d’un jeu, LB / RB passent au jeu précédent ou suivant de la même console. Dans les Paramètres, LB / RB changent de catégorie et B ramène d’abord à la liste ; les listes déroulantes se règlent à la croix." },
    ],
  },
  {
    version: "0.1.64",
    date: "2026-11-17",
    highlights: [
      { icon: "user", title: "Groupes de discussion", text: "Dans le panneau des amis, « Groupe » crée une discussion avec plusieurs amis (10 membres au plus) : nom du groupe, « … écrit », non lus, ajout d’amis et départ du groupe." },
      { icon: "gamepad", title: "Cases à cocher plus nettes", text: "Dans Remote Play, les confirmations sont de vraies cases iBox : grandes, lisibles et utilisables à la manette." },
    ],
  },
  {
    version: "0.1.63",
    date: "2026-11-17",
    highlights: [
      { icon: "gamepad", title: "Plusieurs amis invités d’un coup", text: "Dans Remote Play, cochez plusieurs amis puis invitez-les tous ensemble, avec les mêmes droits et le même écran partagé (jusqu’à 6 joueurs avec vous). Si une invitation échoue, iBox vous dit laquelle." },
      { icon: "sparkle", title: "Une étagère qui défile", text: "Dans iBox Platforms, les consoles sont posées côte à côte sur une étagère vitrée et défilent ensemble : la console choisie avance au centre, ses voisines restent visibles de part et d’autre." },
    ],
  },
  {
    version: "0.1.62",
    date: "2026-11-17",
    highlights: [
      { icon: "sparkle", title: "iBox Platforms plus naturel", text: "Les consoles flottent doucement sur place, sans glisser d’un côté à l’autre, et leur mouvement continue sans repartir de zéro quand vous changez de console. Elles sont aussi un peu plus petites pour mieux respirer à l’écran." },
      { icon: "gamepad", title: "Parcourir à la molette", text: "Dans iBox Platforms, chaque cran de molette passe à la console suivante ou précédente." },
      { icon: "grid", title: "Les nouvelles consoles à l’accueil", text: "Sur l’accueil, les consoles sans illustration montrent maintenant leur vraie photo : Xbox 360, Dreamcast, Mega Drive et toutes les autres." },
    ],
  },
  {
    version: "0.1.61",
    date: "2026-11-17",
    highlights: [
      { icon: "sparkle", title: "iBox Platforms", text: "Un musée des consoles dans iBox : 29 machines en vraies photographies, de l’Atari 2600 à la Switch 2, avec leur histoire, leur matériel et votre collection. Parcourez-les à la manette sur une frise chronologique, filtrez par constructeur ou par type." },
      { icon: "download", title: "L’émulateur installé pour vous", text: "Sur la fiche d’une console, « Installer » télécharge l’émulateur recommandé depuis sa source officielle, vérifie son empreinte, l’installe dans votre dossier iBox\\Emulators, l’enregistre et l’associe à la console. Progression réelle, annulation, mise à jour et retour à la version précédente." },
      { icon: "gamepad", title: "11 nouvelles consoles", text: "NES, Master System, Mega Drive, Game Gear, Saturn, Dreamcast, Atari 2600, Jaguar, Xbox, Xbox 360 et PlayStation 3 rejoignent la bibliothèque, avec leurs formats de jeux, jaquettes et profils de lancement. PS4, PS Vita et l’arcade sont à découvrir." },
      { icon: "key", title: "BIOS et prérequis expliqués", text: "Chaque fiche indique ce qui manque encore (BIOS, micrologiciel, composant Windows) et importe votre propre fichier au bon endroit. iBox ne télécharge jamais de BIOS ni de clés." },
      { icon: "front", title: "Votre jeu est presque prêt", text: "Un jeu sans émulateur propose désormais d’installer celui de sa console. Vos installations existantes sont reconnues, réutilisées et jamais remplacées sans votre accord." },
    ],
  },
  {
    version: "0.1.60",
    date: "2026-11-17",
    highlights: [
      { icon: "gamepad", title: "Remote Play jusqu’à 6 joueurs", text: "Invitez jusqu’à 5 amis dans la même partie : chacun a sa connexion directe et sa manette, branchée d’office comme une manette de plus sur l’hôte. « Inviter un ami de plus » depuis la carte de partage." },
      { icon: "key", title: "Collaborateur : la souris répond", text: "Sur la fenêtre d’un jeu, l’invité Collaborateur contrôle enfin souris et clavier, confinés à cette fenêtre (raccourcis système bloqués). Quand l’hôte arrête, l’invité revient aussitôt à iBox." },
      { icon: "user", title: "Plus d’écho Discord", text: "En appel Discord pendant une session, votre ami n’entend plus sa propre voix renvoyée : le son de Discord est retiré de ce qui lui est envoyé (Paramètres › Remote Play, activé par défaut)." },
      { icon: "power", title: "Plus rapide, plus de cartes graphiques", text: "Latence réduite (capture au plus près, encodeur en mode faible latence) et encodeurs AMD et Intel mieux pris en charge, y compris sur les PC à deux cartes graphiques." },
      { icon: "sparkle", title: "Communauté plus vivante", text: "Mentionnez un ami avec @ dans une légende ou un commentaire (il reçoit une notification), répondez aux commentaires, et profitez d’animations plus soignées." },
      { icon: "trophy", title: "Succès instantanés", text: "L’écran Succès s’ouvre déjà rempli avec vos dernières données, puis se met à jour en arrière-plan." },
      { icon: "shelf", title: "Nouveau logo, nouvelle musique", text: "iBox adopte son nouveau logo et une musique de menu originale, composée pour iBox. Au premier lancement, l’accueil montre « Votre dernière aventure » ; le dossier des jeux se choisit dans les Paramètres." },
    ],
  },
  {
    version: "0.1.59",
    date: "2026-11-17",
    highlights: [
      { icon: "gamepad", title: "Le son arrive chez l’invité", text: "En Remote Play, votre ami entend maintenant le son de votre PC (jeu, musique, vidéos), en plus de l’image. Si Windows bloque la lecture sonore, le son démarre au premier clic ou à la première touche." },
      { icon: "front", title: "Carte de partage masquable", text: "La carte Remote Play de l’hôte (code de sécurité, connexion) se masque d’un clic et laisse une petite pastille dans le coin ; un clic dessus la rouvre." },
    ],
  },
  {
    version: "0.1.58",
    date: "2026-11-17",
    highlights: [
      { icon: "gamepad", title: "Manette de l’invité connectée d’office", text: "En Remote Play, la manette de votre ami est détectée et envoyée toute seule dès qu’il la branche et appuie sur un bouton, sans rien cliquer. Son nom s’affiche en bas de l’écran." },
      { icon: "download", title: "Pilote manette installé en un clic", text: "Sur l’hôte, la manette de l’invité a besoin du pilote ViGEmBus. S’il manque, iBox propose de l’installer (Windows demande votre accord) et la manette se branche aussitôt, sans relancer la session. Aussi dans Paramètres › Remote Play." },
      { icon: "front", title: "Bandeau de partage réductible", text: "Le bandeau « Partage en cours avec » se réduit en une petite pastille dans le coin de l’écran ; un clic dessus le rouvre." },
    ],
  },
  {
    version: "0.1.57",
    date: "2026-11-17",
    highlights: [
      { icon: "globe", title: "Bouton « Remote Play » sur chaque jeu", text: "Sur la fiche d’un jeu, « Remote Play » choisit un ami iNetbox, règle ses droits (Joueur par défaut) et lance le jeu, sans passer par les paramètres. Remote Play s’active depuis ce menu." },
      { icon: "gamepad", title: "Manette de l’ami reconnue", text: "La manette de l’invité est bien transmise et apparaît comme une manette de plus sur l’hôte (P2 si l’hôte joue déjà). Session d’essai : droits « Joueur » par défaut." },
      { icon: "sparkle", title: "Lisibilité en mode sombre", text: "Commentaires des captures Communauté et résultats du diagnostic Remote Play bien lisibles en mode sombre ; nombreuses traductions anglaises ajoutées (profil, collections, sauvegardes…)." },
      { icon: "disc", title: "Boîtes de cartouches réparées", text: "L’intérieur de la boîte ouverte est visible et le rabat ne se mélange plus à la jaquette en se refermant." },
    ],
  },
  {
    version: "0.1.56",
    date: "2026-11-17",
    highlights: [
      { icon: "gamepad", title: "Remote Play (expérimental)", text: "Jouez à distance avec un ami iNetbox, directement d’ordinateur à ordinateur : invitez-le depuis Paramètres › Remote Play, il voit votre écran ou votre jeu et peut jouer avec sa manette. À activer vous-même ; désactivé par défaut." },
      { icon: "key", title: "Vous gardez la main", text: "Chaque invité commence sans aucun droit ; vous choisissez Spectateur, Joueur ou Collaborateur. Un témoin reste affiché pendant le partage, avec un arrêt d’urgence au clavier. Le partage s’arrête quand Windows se verrouille." },
      { icon: "globe", title: "Serveur iNetbox allégé", text: "iNetbox relit beaucoup moins de données à chaque mise à jour de la présence de vos amis." },
    ],
  },
  {
    version: "0.1.55",
    date: "2026-11-16",
    highlights: [
      { icon: "globe", title: "Remote Play en préparation", text: "Nouvelle page Paramètres › Remote Play : un diagnostic réel vérifie si ce PC peut héberger ou recevoir un stream (Windows, carte graphique, encodeurs, son, réseau). Le jeu à distance arrive dans une prochaine version ; il reste désactivé d’ici là." },
    ],
  },
  {
    version: "0.1.54",
    date: "2026-11-16",
    highlights: [
      { icon: "disc", title: "Jeux PC en boîtier 3D", text: "Comme sur console, chaque jeu PC a son boîtier DVD en 3D sur sa fiche : faites-le tourner, ouvrez-le, regardez le dos, la tranche et sortez le disque imprimé à son image." },
      { icon: "front", title: "Jaquettes PC soignées", text: "Bandeau « PC DVD-ROM » et boutique sur la face, dos sombre avec la bannière, le résumé et les captures du jeu, disque avec son logo." },
      { icon: "gamepad", title: "Jeu déjà lancé reconnu", text: "Ajoutez un jeu PC pendant qu’il tourne : iBox le considère aussitôt comme lancé (temps de jeu, Alt+E), sans le relancer." },
      { icon: "key", title: "Adresse e-mail lisible", text: "La ligne « Adresse e-mail » du compte iNetbox se lit enfin en mode sombre." },
    ],
  },
  {
    version: "0.1.53",
    date: "2026-11-16",
    highlights: [
      { icon: "sparkle", title: "Réactions et commentaires", text: "Dans la Communauté, réagissez aux partages de vos amis avec un émoji et commentez-les, avec des petits mots tout prêts." },
      { icon: "user", title: "Onglet Amis repensé", text: "Votre carte est plus claire : statut en un geste, trois réglages bien rangés (partie, jeux, ne pas déranger) et de grands boutons ronds ; plus de texte illisible en mode sombre." },
      { icon: "front", title: "Alt+E partout", text: "L’overlay de capture s’ouvre même quand iBox ne détecte aucun jeu : capturez n’importe quoi à l’écran." },
      { icon: "trophy", title: "Salle des trophées ajustée", text: "Votre nom n’est plus caché par le bandeau, et la pastille de niveau est plus discrète." },
    ],
  },
  {
    version: "0.1.52",
    date: "2026-11-16",
    highlights: [
      { icon: "globe", title: "Communauté plus rapide", text: "Le fil affiche des miniatures légères ; l’image entière ne se charge qu’en l’ouvrant. Chaque partage n’est téléchargé qu’une fois, puis gardé sur ce PC." },
    ],
  },
  {
    version: "0.1.51",
    date: "2026-11-16",
    highlights: [
      { icon: "key", title: "Clés API enregistrées partout", text: "Sur certains PC, le coffre Windows refusait les clés API (erreur 8). iBox réessaie autrement, puis les garde dans un coffre chiffré propre à votre session Windows." },
      { icon: "user", title: "Supprimer un joueur", text: "Paramètres › Profil › Joueurs de ce PC : supprimez un profil, ses réglages, fonds et captures. Son compte iNetbox, lui, n’est pas supprimé." },
    ],
  },
  {
    version: "0.1.50",
    date: "2026-11-16",
    highlights: [
      { icon: "globe", title: "Hub de la communauté", text: "En pleine partie, Alt+E ouvre l’overlay iBox : gardez une capture d’écran, un clip des 12 dernières secondes, puis partagez-les avec vos amis dans la Communauté." },
      { icon: "user", title: "Chaque joueur chez soi", text: "Changez d’utilisateur depuis l’accueil. Chaque profil a son compte iNetbox, ses fonds, son thème et ses réglages ; seuls les jeux restent communs." },
      { icon: "key", title: "Compte par e-mail", text: "L’inscription demande une adresse e-mail ; on peut se connecter avec, et réinitialiser un mot de passe oublié grâce à un code reçu par e-mail." },
      { icon: "gamepad", title: "Jusqu’à 8 manettes", text: "De P1 à P8 : à partir de trois manettes, une pastille compacte « P1,2 +N » déplie la liste complète." },
      { icon: "grid", title: "Jaquettes en plein écran", text: "En faisant défiler la grille, tout le haut de l’écran s’efface en douceur ; il revient dès que vous remontez." },
      { icon: "disc", title: "Boîtes qui s’ouvrent", text: "Game Boy et autres boîtes carton : le rabat s’ouvre avant que la cartouche sorte." },
      { icon: "trophy", title: "Succès mieux intégrés", text: "Pastille discrète sur les fiches console, raccourcis Succès et Fond plus petits sur l’accueil, et votre photo de profil iBox dans la salle des trophées." },
    ],
  },
  {
    version: "0.1.49",
    date: "2026-11-16",
    highlights: [
      { icon: "download", title: "Mises à jour réparées", text: "L’installation d’une mise à jour ne reste plus bloquée : iBox se met à jour d’un clic, puis redémarre tout seul." },
      { icon: "sparkle", title: "Notifications plus sûres", text: "La fenêtre de notification en bas à droite ne fige plus iBox quand elle s’ouvre pendant une partie." },
    ],
  },
  {
    version: "0.1.48",
    date: "2026-11-17",
    highlights: [
      { icon: "trophy", title: "Salle des trophées", text: "Succès Steam et RetroAchievements réunis : niveau de joueur, prochains objectifs, médailles avec leur rareté, vitrine et classement entre amis." },
      { icon: "gamepad", title: "Joueur 2", text: "Une deuxième manette pilote aussi iBox, avec son témoin P2 dans la barre du haut." },
      { icon: "user", title: "Messages en direct", text: "Les messages arrivent en quelques secondes ; on voit quand l’ami écrit, et « Vu » sous vos messages." },
      { icon: "disc", title: "Vraies galettes", text: "Les disques GameCube et Wii affichent leur vrai scan (GameTDB, LaunchBox) ; plus de titre imprimé sur un disque illustré." },
      { icon: "shelf", title: "Bibliothèque plus grande", text: "En mode Jaquettes, les barres se replient en défilant ; sur l’étagère, le logo de la console arrive en flottant." },
      { icon: "sparkle", title: "Petits plus", text: "Logos GIF animés, fichiers .bat et .cmd pour les jeux PC, jingles moins forts, 5 copies de sauvegardes par jeu, choix d’émulateur sans fermeture surprise, traduction anglaise complétée." },
    ],
  },
  {
    version: "0.1.47",
    date: "2026-11-16",
    highlights: [
      { icon: "trophy", title: "Univers des succès", text: "Nouvel écran Succès : votre profil RetroAchievements, vos jeux en cours, la vitrine des maîtrises, le classement avec les joueurs que vous suivez, et une page par jeu avec la rareté de chaque succès." },
      { icon: "sparkle", title: "Succès en direct", text: "Chaque succès débloqué pendant une partie s’affiche aussitôt, par-dessus le jeu, avec son badge." },
      { icon: "copy", title: "Doublons regroupés", text: "Réunissez les régions et révisions d’un même jeu sur une seule fiche, puis choisissez la version à lancer." },
      { icon: "front", title: "Fond de l’accueil", text: "Une galerie de fonds rien que pour l’accueil : motifs iBox, illustrations de vos jeux, galerie en ligne ou votre image." },
      { icon: "clock", title: "Notifications utiles", text: "Chaque notification mène au bon endroit d’un clic, s’affiche même en plein jeu, et les tâches en cours se réduisent pour ne plus gêner." },
      { icon: "download", title: "Mises à jour automatiques", text: "iBox vérifie tout seul les nouvelles versions et vous propose de les installer d’un clic." },
    ],
  },
  {
    version: "0.1.46",
    date: "2026-11-16",
    highlights: [
      { icon: "sparkle", title: "RetroAchievements mieux trouvés", text: "Modifiez le titre recherché ; les correspondances sont plus justes et les jeux sans succès publiés sont signalés." },
      { icon: "gamepad", title: "Nouvelle icône", text: "iBox a une nouvelle icône." },
    ],
  },
  {
    version: "0.1.45",
    date: "2026-11-15",
    highlights: [
      { icon: "grid", title: "Collections personnalisées", text: "Masquez le nom sur la carte et choisissez l’ordre des jeux." },
      { icon: "user", title: "Menu Amis corrigé", text: "Le bouton Amis ouvre à nouveau la liste." },
    ],
  },
  {
    version: "0.1.42",
    date: "2026-11-14",
    highlights: [
      { icon: "sparkle", title: "Recherche rapide stable", text: "La fenêtre garde la même taille pendant la saisie." },
    ],
  },
  {
    version: "0.1.41",
    date: "2026-11-14",
    highlights: [
      { icon: "user", title: "Réglages Amis plus clairs", text: "« Partie visible » et « Bibliothèque visible » ne se confondent plus." },
      { icon: "clock", title: "Notifications de téléchargement", text: "Masquez-les dans Paramètres → Notifications." },
      { icon: "disc", title: "Jeux 3DS .cia", text: "Les fichiers .cia sont reconnus." },
    ],
  },
  {
    version: "0.1.40",
    date: "2026-11-14",
    highlights: [
      { icon: "grid", title: "Fonds de collection appliqués", text: "Le fond choisi s'affiche pleinement sur la carte, quel que soit son style, même pour les images très lourdes." },
    ],
  },
  {
    version: "0.1.38",
    date: "2026-11-14",
    highlights: [
      { icon: "front", title: "Boîtes Game Boy au bon format", text: "Game Boy et Game Boy Color : boîtes presque carrées, jaquettes affichées sans être étirées." },
    ],
  },
  {
    version: "0.1.37",
    date: "2026-11-14",
    highlights: [
      { icon: "user", title: "Onglet Amis embelli", text: "Fonds des jeux dans votre carte et chez vos amis en jeu, boutons réorganisés." },
    ],
  },
  {
    version: "0.1.36",
    date: "2026-11-14",
    highlights: [
      { icon: "gamepad", title: "Jeux PC détectés", text: "Un jeu PC lancé par sa boutique (Epic, Steam…) apparaît « En jeu » dans Amis, pour vous et vos amis." },
    ],
  },
  {
    version: "0.1.35",
    date: "2026-11-14",
    highlights: [
      { icon: "sparkle", title: "« Quoi de neuf » plus clair", text: "Après plusieurs mises à jour d'un coup, un résumé, les dernières versions en détail et les plus anciennes regroupées." },
    ],
  },
  {
    version: "0.1.34",
    date: "2026-11-14",
    highlights: [
      { icon: "user", title: "Votre jeu dans Amis", text: "Quand vous jouez, votre carte affiche « En jeu » avec le jeu et son logo." },
    ],
  },
  {
    version: "0.1.33",
    date: "2026-11-14",
    highlights: [
      { icon: "sparkle", title: "Fondu des jingles", text: "En revenant en arrière, le jingle s'éteint en douceur." },
    ],
  },
  {
    version: "0.1.32",
    date: "2026-11-14",
    highlights: [
      { icon: "sparkle", title: "Jingles automatiques", text: "Jingles activés : chaque jeu ajouté reçoit le sien automatiquement." },
    ],
  },
  {
    version: "0.1.31",
    date: "2026-11-14",
    highlights: [
      { icon: "power", title: "Page Son réparée", text: "Paramètres → Son ne s'affiche plus en gris." },
    ],
  },
  {
    version: "0.1.30",
    date: "2026-11-14",
    highlights: [
      { icon: "disc", title: "Nouvelle console : Wii U", text: "Jeux .wux, .wud, .wua, .rpx, lancement avec Cemu, boîtier bleu et jaquettes." },
    ],
  },
  {
    version: "0.1.29",
    date: "2026-11-14",
    highlights: [
      { icon: "front", title: "Fonds de bannière fiables", text: "Les fonds SteamGridDB se téléchargent comme les illustrations des jeux." },
    ],
  },
  {
    version: "0.1.28",
    date: "2026-11-14",
    highlights: [
      { icon: "user", title: "Bannière lisible", text: "La bannière s'affiche dans l'en-tête du profil, pseudo et logo toujours lisibles." },
    ],
  },
  {
    version: "0.1.27",
    date: "2026-11-14",
    highlights: [
      { icon: "sparkle", title: "Votre musique de menu", text: "Paramètres → Son : une musique en boucle ou une playlist, dans l'ordre ou en aléatoire." },
    ],
  },
  {
    version: "0.1.26",
    date: "2026-11-14",
    highlights: [
      { icon: "front", title: "Bannière depuis un jeu", text: "Choisissez la bannière de profil parmi les fonds d'un jeu." },
    ],
  },
  {
    version: "0.1.25",
    date: "2026-11-14",
    highlights: [
      { icon: "user", title: "Profils repensés", text: "Grande bannière, photo avec halo, bio en bulle et jeux favoris en jaquettes." },
    ],
  },
  {
    version: "0.1.24",
    date: "2026-11-14",
    highlights: [
      { icon: "grid", title: "Collections plus nettes", text: "La roue dentée disparaît aussitôt l'éditeur fermé." },
    ],
  },
  {
    version: "0.1.23",
    date: "2026-11-14",
    highlights: [
      { icon: "globe", title: "Moins de requêtes iNetbox", text: "Les clics répétés et les actualisations rapprochées sont limités pour réduire la charge du serveur." },
      { icon: "gamepad", title: "Raccourci de recherche", text: "Le bouton de recherche rapide est indiqué en bas à droite de l’accueil." },
    ],
  },
  {
    version: "0.1.22",
    date: "2026-11-14",
    highlights: [
      { icon: "shelf", title: "Collections intelligentes", text: "Filtrez vos jeux automatiquement et prévisualisez la carte pendant sa personnalisation." },
      { icon: "gamepad", title: "Recherche rapide", text: "Retrouvez les jeux, consoles et collections depuis l’accueil, même à la manette." },
      { icon: "user", title: "À quoi on joue ?", text: "Comparez vos jeux avec ceux d’un ami et personnalisez votre profil avec une bannière et trois jeux favoris." },
      { icon: "disc", title: "Sauvegarde portable", text: "Exportez vos collections, réglages et jingles personnels pour les retrouver sur un autre PC." },
    ],
  },
  {
    version: "0.1.21",
    date: "2026-11-14",
    highlights: [
      { icon: "user", title: "Présence en mode sombre", text: "Boutons de présence plus contrastés en mode sombre." },
    ],
  },
  {
    version: "0.1.20",
    date: "2026-11-14",
    highlights: [
      { icon: "sparkle", title: "Jingles rétablis", text: "Les jingles ne dépendent plus des effets sonores." },
    ],
  },
  {
    version: "0.1.19",
    date: "2026-11-14",
    highlights: [
      { icon: "shelf", title: "Cartes de collection épurées", text: "Le compteur de jeux et la roue dentée apparaissent au survol ou à la sélection." },
      { icon: "user", title: "Visibilité du profil", text: "Ouvrez les profils publics depuis vos invitations. Dans votre compte iNetbox, choisissez qui peut voir le vôtre." },
    ],
  },
  {
    version: "0.1.18",
    date: "2026-11-14",
    highlights: [
      { icon: "grid", title: "Icônes de licences à parcourir", text: "Parcourez les icônes de licences iiDB pour vos collections." },
    ],
  },
  {
    version: "0.1.17",
    date: "2026-11-14",
    highlights: [
      { icon: "sparkle", title: "Soutenir iBox", text: "Paramètres → À propos → « Offrir un café »." },
    ],
  },
  {
    version: "0.1.16",
    date: "2026-11-14",
    highlights: [
      { icon: "grid", title: "Couleur des collections", text: "La couleur choisie colore le compteur de jeux et la roue dentée." },
    ],
  },
  {
    version: "0.1.15",
    date: "2026-11-14",
    highlights: [
      { icon: "front", title: "Jaquettes PC épurées", text: "Plus de bandeau en haut : l'illustration occupe toute la face." },
    ],
  },
  {
    version: "0.1.14",
    date: "2026-11-14",
    highlights: [
      { icon: "grid", title: "Icônes intactes", text: "Les icônes de licences gardent leur forme, sans coins coupés." },
    ],
  },
  {
    version: "0.1.13",
    date: "2026-11-14",
    highlights: [
      { icon: "front", title: "Boîtes PC plus fines", text: "Bandeau gris clair transparent avec un logo PC plus discret, et un bord d'ouverture détaillé sur les boîtiers (encoche, nervures, reflet)." },
    ],
  },
  {
    version: "0.1.12",
    date: "2026-11-14",
    highlights: [
      { icon: "grid", title: "Icônes de licences", text: "Donnez à une collection l'icône d'une licence iiDB (Mario, Zelda…) : la carte devient cette icône, toute simple." },
      { icon: "grid", title: "Modifier les jeux d'une collection", text: "Dans une collection ouverte, « Modifier les jeux » ajoute ou retire des jeux d'un clic." },
    ],
  },
  {
    version: "0.1.11",
    date: "2026-11-14",
    highlights: [
      { icon: "front", title: "Jaquettes PC et tranches soignées", text: "Votre logo PC choisi dans le bandeau des boîtes PC, et des tranches bien plus détaillées pour toutes les consoles (illustration, logo du jeu, année, reflet)." },
    ],
  },
  {
    version: "0.1.10",
    date: "2026-11-14",
    highlights: [
      { icon: "grid", title: "Logos et fonds à chercher", text: "Dans une collection, cherchez un logo de licence sur iiDB ou SteamGridDB et un fond sur SteamGridDB, puis réglez la taille du logo et l'assombrissement." },
    ],
  },
  {
    version: "0.1.9",
    date: "2026-11-14",
    highlights: [
      { icon: "grid", title: "Collections à votre image", text: "Logo d'un de vos jeux (iiDB, SteamGridDB), image de fond, style de carte et couleur libre : modifiez une collection avec sa roue dentée." },
      { icon: "front", title: "Jaquettes PC plus détaillées", text: "Bandeau PC, genre, éditeur et année, liseré et reflet de boîtier." },
    ],
  },
  {
    version: "0.1.8",
    date: "2026-11-14",
    highlights: [
      { icon: "sparkle", title: "Nouvelle police : Cal Sans", text: "Une écriture plus nette et plus affirmée dans toute l'interface." },
      { icon: "grid", title: "Des thèmes bien plus marqués", text: "Chaque palette colore maintenant le fond, les boutons et un décor de couleurs derrière l'interface (Paramètres → Apparence)." },
      { icon: "gamepad", title: "Icônes de consoles respectées", text: "Les icônes iiDB gardent leur forme d'origine, sans bords coupés." },
    ],
  },
  {
    version: "0.1.7",
    date: "2026-11-14",
    highlights: [
      { icon: "sparkle", title: "Vos propres jingles", text: "Sur la fiche d'un jeu, « Mon jingle » importe le son de votre choix. Il passe avant celui d'iiDB et reste même si vous retirez les sons téléchargés." },
    ],
  },
  {
    version: "0.1.6",
    date: "2026-11-14",
    highlights: [
      { icon: "sparkle", title: "Volume et suivi des jingles", text: "Réglez le volume des jingles dans Paramètres → Son, suivez leur téléchargement et soyez prévenu quand il est terminé." },
    ],
  },
  {
    version: "0.1.5",
    date: "2026-11-14",
    highlights: [
      { icon: "sparkle", title: "Jingles des jeux", text: "Ouvrez la fiche d'un jeu : sa petite musique se lance. Activez-les dans Paramètres → Son (téléchargées depuis iiDB, retirables à tout moment)." },
    ],
  },
  {
    version: "0.1.4",
    date: "2026-11-14",
    highlights: [
      { icon: "user", title: "Profils, messages, favoris", text: "Ouvrez le profil d'un ami, écrivez-lui, épinglez vos favoris et voyez les photos de profil de chacun." },
      { icon: "sparkle", title: "Notifications façon iBox", text: "Un ami lance un jeu, vous ajoute ou vous écrit : une carte apparaît en bas à droite, même iBox réduit." },
      { icon: "shelf", title: "Jeux en commun", text: "Sur la fiche d'un jeu, voyez quels amis l'ont aussi (s'ils partagent leur bibliothèque)." },
      { icon: "clock", title: "Activité des amis", text: "Ce que vos amis ont lancé ces 7 derniers jours, dans Amis → Activité." },
    ],
  },
  {
    version: "0.1.3",
    date: "2026-11-14",
    highlights: [
      { icon: "sparkle", title: "Mises à jour plus claires", text: "Le téléchargement s'affiche étape par étape, et en cas d'échec un bouton permet de réessayer." },
      { icon: "gamepad", title: "Dossier Steam au choix", text: "Si Steam n'est pas trouvé, choisissez son dossier dans Paramètres → PC." },
      { icon: "front", title: "Plus de tranches de jaquettes", text: "Les tranches sont aussi proposées depuis les autres consoles, même pour vos jeux PC." },
      { icon: "power", title: "Réduire iBox", text: "Un bouton dans la barre du haut pour réduire iBox sans l'éteindre." },
      { icon: "globe", title: "Langue dès le départ", text: "Français ou English se choisit sur le premier écran après l'installation." },
      { icon: "clock", title: "Sauvegardes de la bibliothèque", text: "Supprimez les anciennes copies depuis Paramètres → Système." },
    ],
  },
  {
    version: "0.1.2",
    date: "2026-11-14",
    highlights: [
      { icon: "gamepad", title: "Détection de Steam", text: "iBox retrouve Steam même lorsque le client est installé dans un autre dossier ou sur un autre disque." },
    ],
  },
  {
    version: "0.1.1",
    date: "2026-11-13",
    highlights: [
      { icon: "globe", title: "iBox en anglais", text: "Choisissez Français ou English dans Paramètres → Apparence." },
    ],
  },
  {
    version: "0.1.0",
    date: "2026-11-13",
    highlights: [
      { icon: "shelf", title: "Étagère 3D", text: "Une rangée par console façon carrousel, les vraies jaquettes recto-verso, les boîtiers de chaque console modélisés." },
      { icon: "user", title: "Qui joue ?", text: "Plusieurs profils sur le même PC, et un assistant pour tout configurer en quelques étapes." },
      { icon: "grid", title: "Collections et statistiques", text: "Rangez vos jeux comme vous voulez et suivez votre temps de jeu." },
      { icon: "globe", title: "iNetbox en ligne", text: "Vos amis, ce à quoi ils jouent en direct, et les invitations à jouer." },
      { icon: "power", title: "iBox en arrière-plan", text: "Il s'efface pendant que vous jouez et reste près de l'horloge." },
    ],
  },
];

/** Compare deux versions « a.b.c » (négatif si a < b). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
