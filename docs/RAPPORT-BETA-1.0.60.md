# Rapport de bêta-test, iBox 1.0.60

Date : 4 décembre 2026. Branche testée : `claude/maj-1059` (commit `1f4ff534`, fiches harmonisées comprises).
Pour l'équipe de développement : chaque point est à valider ou à refuser. Rien n'a été corrigé.

## Méthode et limites

- **Interface** : aperçu web (Vite) dans le navigateur intégré, au clavier et à la souris, en 1280 × 720, 1280 × 800 (Deck), 1024 × 600 et 2560 × 1080 (21:9). Accueil (trois onglets), bibliothèque (étagère, recherche, tri), fiche de jeu, recherche globale, centre de contrôle, personnalisation du profil, amis, notifications, toutes les pages des Paramètres. Les thèmes complets PS3 (accueil en croix), Wii (chaînes) et Wii U (icônes et place) ont été forcés dans les réglages, car ils ne s'obtiennent que par un pack.
- **Code** : lecture ciblée de ce que le navigateur ne peut pas exercer : packs de thème, plugins (signature, catalogue, mise à jour), lancement, sauvegardes et synchronisation, serveur iNetbox (authentification, limites, partages), Remote Play (filtre des entrées), fenêtre YouTube Music.
- **Vérifications** : `npx tsc -b --noEmit` sans erreur ; `npm test` : 81 fichiers, 620 tests, tous verts. `cargo test` non lancé : une autre session modifiait le même worktree.
- **Non testé en vrai** : aucune manette physique dans le navigateur (la navigation à la manette est déduite du clavier et du code) ; ni émulateur, ni lancement, ni Android, ni Steam Deck réel ; l'aperçu ne contient que des jeux de démonstration.
- Pendant l'essai, une autre session éditait `PcGameSheet.tsx` dans le même worktree : les rechargements de page qui en ont résulté ne sont pas comptés comme des bugs.
- La mise à l'échelle a déjà été auditée (commit `ad309c6a`) et l'harmonisation des fiches est traitée ailleurs : ces sujets ne sont repris que là où ce rapport apporte du nouveau.

Gravité : **Haute** (sécurité, perte de données ou blocage), **Moyenne** (fonction faussée ou gênante au quotidien), **Basse** (finition, cohérence).

## Synthèse par priorité

| # | Gravité | Sujet | Endroit |
|---|---|---|---|
| C1 | Haute | Récupération de compte iNetbox sans preuve de propriété | `InetboxPanel.tsx:49-57`, `accounts.ts:52-54` |
| C2 | Moyenne | Le clavier sort de l'assistant de démarrage et agit sur l'accueil caché derrière | `SetupWizard.tsx:79-86`, `App.tsx:582-584` |
| C3 | Moyenne | Pendant le vol de la jaquette, un canevas plein écran avale tous les clics | `FlightLayer.tsx:40-41` |
| C4 | Moyenne | Remote Play, partage d'une fenêtre : le filtre des raccourcis système a des trous | `permissions.rs:134-150`, `:325-332` |
| C5 | Moyenne | Communauté : raccourci « Alt + E » et « 12 secondes » écrits en dur | `CommunityScreen.tsx:67` |
| C6 | Moyenne | Plugins : les permissions affichées ne sont pas celles accordées | `plugins/mod.rs:376`, `PluginsPage.tsx:225-233` |
| C7 | Moyenne | iNetbox : verrou global de hachage, connexion bloquable pour tous | `security.ts:7-15`, `accounts.ts:9` |
| C8 | Basse | iNetbox : pas de limite par identifiant sur la connexion | `accounts.ts:42-49` |
| C9 | Basse | Fenêtre YouTube Music : navigation libre, script injecté partout | `music/ytm.rs:75-91` |
| C10 | Basse | Temps de jeu tronqué quand un second jeu prend la main | `launcher/commands.rs:112-118`, `:155-158` |
| C11 | Basse | Erreurs techniques brutes affichées à l'utilisateur | `SystemPage.tsx:472`, `:494`, `:506` |
| C12 | Basse | Emoji dans À propos, contre la règle du projet | `SystemPage.tsx:289` |
| C13 | Basse | Recherche globale : Échap à presser deux fois | palette de recherche |
| C14 | Basse | Bibliothèque : l'étagère 3D se vide à chaque lettre tapée | `LibraryScreen.tsx` |
| C15 | Basse | `/health` publie l'état de la configuration de modération | `app.ts:68-71` |
| C16 | Basse | Incohérences de textes et de libellés (liste détaillée) | divers |
| C17 | Basse | Finitions visuelles (badges, toasts, thèmes complets) | divers |
| R1-R7 | | Renforcements de systèmes existants | voir plus bas |
| A1-A8 | | Ajouts et pistes d'amélioration | voir plus bas |
| I1-I6 | | Idées | voir plus bas |

---

## 1. Corrections

### C1. Récupération de compte iNetbox sans preuve de propriété (Haute)

- **Constat** : depuis la 1.0.60, il n'y a plus d'adresse e-mail. « Mot de passe oublié ? » envoie vers le Discord : « indiquez votre identifiant : un responsable vous aidera à retrouver votre compte ». Côté serveur, `/v1/auth/forgot` et `/v1/auth/reset` répondent seulement « plus d'e-mail ». Aucun moyen ne permet au responsable de vérifier que la personne est bien propriétaire du compte. Un identifiant est public : il apparaît sur la carte de joueur, dans les amis et dans les mentions.
- **Risque** : prise de contrôle par ingénierie sociale (« j'ai perdu mon mot de passe, mon identifiant est X »), avec accès aux amis, aux messages de groupe, aux invitations Remote Play et à la carte publique.
- **Reproduire** : Paramètres › Vous › iNetbox et amis › Connexion › « Mot de passe oublié ? ».
- **Code** : `src/components/social/InetboxPanel.tsx:49-57`, `services/inetbox/src/accounts.ts:52-54`.
- **Proposition** :
  - **Codes de secours** : à la création du compte, 8 à 10 codes à usage unique, à imprimer ou copier, avec rappel dans les Paramètres. Ils sont hachés côté serveur comme les mots de passe.
  - **Réinitialisation depuis un appareil déjà connecté** : une session active sur un autre PC ou sur le Deck peut changer le mot de passe.
  - Tant que rien de cela n'existe : écrire une procédure de modération qui interdit toute réinitialisation sans preuve. Les preuves possibles : une session encore ouverte, la liste des amis, la date de création du compte.

### C2. Le clavier sort de l'assistant de démarrage (Moyenne)

- **Constat** : l'assistant est posé par-dessus l'accueil, qui reste monté et accessible au clavier. Il n'a ni `role="dialog"` ni `aria-modal`, et l'accueil n'est pas rendu `inert`. Avec Tab, le focus quitte l'assistant et atteint les touches de la barre du haut cachées derrière. Entrée ouvre alors les Paramètres sous l'assistant, sans que rien ne se voie.
- **Reproduire** : remettre `setupDone` à `false` (Paramètres › Système › Aide › Assistant › Relancer). Sur la page Bienvenue, appuyer 8 fois sur Tab : le focus est sur « Paramètres » de la barre du haut (vérifié avec `document.activeElement`). Entrée ouvre les Paramètres sous l'assistant.
- **Code** : `src/components/start/SetupWizard.tsx:79-86` (conteneur du portail), `src/app/App.tsx:582-584` (assistant et choix du profil montés à côté de l'interface active).
- **Proposition** : poser `inert` sur `[data-nav-main]` tant que l'assistant ou `ProfileGate` est affiché, et ajouter `role="dialog"`, `aria-modal="true"` et `aria-labelledby` au conteneur. À vérifier aussi pour les autres panneaux plein écran (centre de contrôle, personnalisation du profil). La recherche globale, elle, est déjà un vrai dialogue.

### C3. Le vol de la jaquette bloque les clics pendant son trajet (Moyenne)

- **Constat** : à l'ouverture d'une fiche depuis la bibliothèque, la couche du vol (`fixed inset-0 z-[60]`) est bien en `pointer-events-none`. Mais le `<Canvas>` de react-three-fiber place lui-même `pointer-events: auto` sur son conteneur et sur le canevas. Pendant tout le vol, l'écran entier avale les clics : Retour, Accueil, Paramètres, la touche Jouer. En mode développement, à froid, le vol a duré plusieurs secondes : deux clics sur Paramètres ont été perdus. Le boîtier en vol apparaît d'abord petit, au centre de l'écran entier plutôt que dans la colonne de droite, puis se pose.
- **Reproduire** : Ma collection › Fiche. Pendant le vol, `document.elementFromPoint` au centre de la touche Paramètres renvoie un `CANVAS` dont le conteneur est la couche du vol (mesure à 800 ms). Après le vol, le même point renvoie bien la touche.
- **Code** : `src/three/scenes/FlightLayer.tsx:40-41`.
- **Proposition** : `style={{ pointerEvents: "none" }}` sur le `<Canvas>`, ou `eventSource` vers un élément inerte. Vérifier ensuite au banc (`scripts/bench-design.mjs`) que le vol reste sous 100 ms une fois les shaders compilés. Prévoir aussi une durée maximale : au-delà, la jaquette se pose directement.

### C4. Remote Play, partage d'une fenêtre : trous dans le filtre des raccourcis (Moyenne)

Le mode « partage du jeu » refuse les raccourcis qui feraient sortir de la fenêtre (touche Windows, Alt+Tab, Alt+F4, Ctrl+Échap). Le clavier n'est injecté que si la fenêtre partagée est au premier plan (`input/win.rs:191`), ce qui limite les dégâts. Il reste toutefois quatre trous :

1. **Alt+Espace** n'est pas filtré. Il ouvre le menu système de la fenêtre du jeu, qui appartient à la même fenêtre racine, puis Flèches et Entrée permettent de choisir « Fermer » ou « Réduire ». Un invité peut ainsi fermer le jeu de l'hôte.
2. **Touches de lancement d'applications** : Calculatrice `0xE021`, Courrier `0xE06C`, Accueil du navigateur `0xE032`, Recherche `0xE065`, Mon PC `0xE06B`. Elles passent `valid_scancode` et ouvrent un programme chez l'hôte. Le focus change ensuite, ce qui coupe la suite, mais le programme est lancé.
3. **Combinaison entre participants** : les touches tenues sont suivies **par participant** (`p.keys`). Si l'invité A tient Alt et que l'invité B appuie sur Tab, aucun des deux n'enfreint la règle, mais Windows reçoit Alt+Tab. Il en va de même avec Ctrl tenu par l'un et Échap appuyé par l'autre.
4. Les touches tenues par l'hôte lui-même ne sont pas prises en compte : Alt tenu chez l'hôte plus Tab d'un invité donne aussi Alt+Tab.

- **Code** : `src-tauri/src/remote_play/permissions.rs:134-150` (`is_system_shortcut`), `:325-332` (contrôle fait sur `p.keys` seulement).
- **Proposition** : calculer les modificateurs sur l'**union** des touches tenues par tous les participants, et y ajouter si possible l'état réel du clavier (`GetAsyncKeyState` sur Alt, Ctrl et Win). Ajouter Alt+Espace et la plage des touches de lancement et de navigateur, à refuser dans ce mode. Ajouter les tests correspondants à côté de `game_share_confines_keyboard_and_mouse`. Ces risques ne sont pas listés dans les « risques résiduels connus » de `docs/REMOTE-PLAY.md`.

### C5. Communauté : raccourci et durée de clip écrits en dur (Moyenne)

- **Constat** : l'onglet Communauté annonce « appuyez sur Alt + E : l'overlay iBox fige l'écran […] il garde aussi les 12 dernières secondes en clip ». Or le raccourci par défaut est **Alt+X** (commentaire de `settings.ts:235`, et Paramètres › Système › En jeu affiche Alt X). Il est en plus modifiable, et la durée du clip est réglable de 5 s à 2 min (10 s, 15 s… mais jamais 12). De plus, E est déjà la touche d'onglet suivant sur l'accueil.
- **Reproduire** : accueil › onglet Communauté (E deux fois), puis comparer avec Paramètres › Système › En jeu.
- **Code** : `src/screens/CommunityScreen.tsx:67`.
- **Proposition** : lire le raccourci et `clipSeconds` dans les réglages, avec un petit composant d'affichage de raccourci commun à toute l'application (voir A6). La clé de traduction anglaise change en conséquence.

### C6. Plugins : les permissions affichées ne sont pas celles accordées (Moyenne)

- **Constat** : la fenêtre de confirmation montre `p.permissions`, c'est-à-dire la liste du **catalogue**, qui n'est pas signée. Le serveur, lui, accorde `m.permissions`, la liste du **manifeste** signé du paquet (`registry::Installed { granted: m.permissions.clone() }`). Rien ne vérifie que les deux listes concordent. Lors d'une **mise à jour**, toute nouvelle permission est accordée sans être signalée comme nouvelle.
- **Risque** : faible tant qu'il n'existe qu'un éditeur (atzski). Il devient réel dès qu'il y en a d'autres, ou si le catalogue iNetbox est compromis : on affiche « peut faire A » et on accorde A, B et C.
- **Code** : `src-tauri/src/plugins/mod.rs:376`, `src/screens/settings/PluginsPage.tsx:225-233`, `src-tauri/src/plugins/install.rs:51-60` (contrôle id et version, mais pas les permissions).
- **Proposition** : dans `install`, refuser le paquet si `manifest.permissions` n'est pas inclus dans les permissions du catalogue. À la mise à jour, afficher « Nouvelles permissions » à part, et n'accorder que les anciennes tant que l'utilisateur n'a pas confirmé. Refuser aussi une version inférieure à celle installée (protection contre le retour arrière), sauf choix explicite.

### C7. iNetbox : la connexion peut être bloquée pour tout le monde (Moyenne)

- **Constat** : `derive()` refuse tout nouveau hachage dès que 2 sont en cours, quel que soit l'appelant (`503 AUTH_BUSY`). Avec scrypt N=32768, r=8, p=3, un hachage coûte de l'ordre de la centaine de millisecondes. La limite de 10 essais par minute s'applique par IP : une poignée d'adresses qui enchaînent des connexions ratées occupent le verrou en continu, et plus personne ne peut se connecter ni créer de compte.
- **Code** : `services/inetbox/src/security.ts:7-15`, `services/inetbox/src/accounts.ts:9`.
- **Proposition** : une file d'attente bornée, par exemple 2 en cours et 20 en attente avec un délai maximal, au lieu d'un refus immédiat. Ajouter une limite globale des connexions **échouées** par IP, plus courte. Mesurer le coût réel de scrypt sur l'instance Render et ajuster N si nécessaire.

### C8. iNetbox : pas de limite par identifiant (Basse)

- **Constat** : la seule limite de connexion est de 10 par minute **par IP**. Une attaque répartie sur de nombreuses adresses peut tester des mots de passe sur un même identifiant sans ralentissement. Les mots de passe font au moins 12 caractères, ce qui limite le risque.
- **Code** : `services/inetbox/src/accounts.ts:42-49`.
- **Proposition** : compter les échecs par identifiant, avec un délai progressif (par exemple 5 échecs donnent 1 min, puis 5 min…), sans bloquer définitivement le compte. Avertir l'utilisateur à sa prochaine connexion : « N tentatives échouées depuis votre dernière visite ».

### C9. Fenêtre YouTube Music : navigation libre (Basse)

- **Constat** : la fenêtre `ytm` ouvre `https://music.youtube.com/` sans aucun `on_navigation`. Un lien, une redirection ou une connexion tierce peut l'emmener sur n'importe quel site. Le script du plugin (`initialization_script`) est alors injecté dans chaque page atteinte. La fenêtre n'a pas d'IPC Tauri (elle n'est pas dans les capacités), donc le risque reste limité.
- **Code** : `src-tauri/src/music/ytm.rs:75-91`.
- **Proposition** : liste blanche de navigation (`music.youtube.com`, `accounts.google.com`, `consent.youtube.com`, `www.youtube.com` pour la connexion). Tout le reste s'ouvre dans le navigateur par défaut. Dans le script du pont, ne s'activer que si `location.hostname === "music.youtube.com"`.

### C10. Temps de jeu tronqué quand un second jeu prend la main (Basse)

- **Constat** : `watch_pid` s'arrête dès qu'un autre suivi commence (`state.follow` change). Si un jeu Steam est détecté pendant une partie d'émulateur, ou l'inverse, la session du premier jeu est close à cet instant alors que le jeu continue. Le reste de son temps de jeu est perdu.
- **Code** : `src-tauri/src/launcher/commands.rs:112-118` et `:155-158`.
- **Proposition** : suivre chaque processus jusqu'à sa vraie fin, en séparant « jeu au premier plan » (pour l'interface et la musique) et « sessions ouvertes » (pour le temps de jeu). À défaut, documenter la limite.

### C11. Erreurs techniques brutes affichées (Basse)

- **Constat** : Paramètres › Vous › Services connectés affiche « TypeError: Cannot read properties of undefined (reading 'invoke') » sous RetroAchievements. Dans l'aperçu web, c'est l'absence de Tauri. Mais ce même chemin affiche telle quelle n'importe quelle erreur native ou réseau (`String(error)`), en anglais et dans un vocabulaire technique.
- **Code** : `src/screens/settings/SystemPage.tsx:472`, `:494`, `:506` (même motif ailleurs : à chercher avec `String(error)` et `String(e)`).
- **Proposition** : un utilitaire `humanError(e)` qui traduit les codes connus (réseau, clé refusée, coffre Windows indisponible), propose un texte générique traduit sinon, et garde le détail dans le rapport de problème. Dans l'aperçu web, masquer la section comme les autres (« Disponible dans l'application Windows »).

### C12. Emoji dans À propos (Basse)

- **Constat** : la carte « Soutenir iBox » affiche un emoji tasse de café. La règle du projet est : pas d'emoji dans les textes d'iBox.
- **Code** : `src/screens/settings/SystemPage.tsx:289`.
- **Proposition** : une icône SVG maison, dans le style des autres.

### C13. Recherche globale : Échap à presser deux fois (Basse)

- **Constat** : avec le curseur dans le champ, le premier Échap ne ferme rien (le texte reste) ; il faut un second appui. L'aide en bas indique pourtant « Échap Fermer ».
- **Reproduire** : accueil › X › taper « cube » › Échap : la fenêtre reste ouverte. Échap une seconde fois : elle se ferme.
- **Proposition** : un seul Échap ferme, ou au moins vide le champ dès le premier appui (comportement habituel d'un champ de recherche), et l'aide le dit.

### C14. Bibliothèque : l'étagère 3D se vide à chaque lettre (Basse)

- **Constat** : dans « Toute la collection » en vue étagère, chaque lettre tapée dans « Rechercher un jeu » remonte la scène. L'étagère reste vide environ une seconde, puis le boîtier réapparaît. L'en-tête garde « 5 jeux » alors que le filtre n'en montre qu'un (le compteur « 1 / 1 » est juste). L'aide du bas (Jouer, Retourner…) reste affichée sur l'écran « Aucun résultat ».
- **Proposition** : filtrer les jeux de la scène sans la remonter, avec un délai de frappe d'environ 150 ms ; afficher « 1 jeu sur 5 » dans l'en-tête pendant un filtre ; masquer les aides sans objet.

### C15. `/health` publie l'état de la configuration (Basse)

- **Constat** : la route publique `/health` renvoie `discordModeration: "no-secret"` et `moderationAlerts: "invalid" | "missing"`. Un tiers apprend ainsi que la modération ou les alertes sont mal configurées.
- **Code** : `services/inetbox/src/app.ts:68-71`.
- **Proposition** : garder `status`, `version` et `features` en public ; déplacer le reste derrière un jeton d'administration ou dans les journaux.

### C16. Incohérences de textes et de libellés (Basse)

| Où | Constat | Proposition |
|---|---|---|
| Communauté et panneau Amis | « Connectez-vous à iNetbox / Se connecter » d'un côté, « Rejoindre iNetbox » de l'autre, pour la même action | un seul libellé |
| Paramètres › Affichage › Thème | le thème d'origine s'appelle « Default », en anglais, alors que `docs/THEME-PACKS.md` dit « Par défaut » | « Par défaut » (traduit) |
| Paramètres › Système › Manette | les sticks sont notés « LS / RS » à une ligne puis « R » seul à deux autres (« Défiler la page, tourner le boîtier », « Jaquettes : reculer / avancer ») ; « Accueil » n'a aucun raccourci clavier (« — ») | noter « RS » partout ; donner un raccourci clavier à Accueil (par exemple Origine) |
| Paramètres › Affichage › Jaquettes et icônes | ordre des consoles décousu : … Switch 2, PC, PS1…PS5, Xbox Series, **NES**, Xbox, Xbox 360, Master System… | grouper par constructeur, puis par date, comme l'onglet Consoles |
| Recherche globale | « cube » ne trouve que la console GameCube, pas ses 5 jeux ; l'aide propose « X Jouer » sur une ligne de console | ajouter « Jeux de cette console » sous le résultat de console ; masquer « Jouer » hors des jeux |
| Accueil PS3 | « Ma collection » suivi de « 5 » seul | « 5 jeux » |
| Paramètres › Vous › Profil | « Collection 0 jeux, Favoris 0 » quand l'accueil montre 5 jeux et 2 favoris (aperçu web, jeux de démonstration) ; aussi « 0 jeux » au lieu de « 0 jeu » | à vérifier dans l'application ; accorder le singulier |
| Notifications | « Ne pas déranger » n'existe que dans la présence (panneau Amis) ; ni Paramètres › Notifications ni le centre de contrôle ne le proposent, alors qu'il coupe aussi les sons | ajouter l'interrupteur dans ces deux endroits, utilisable même sans compte iNetbox |

### C17. Finitions visuelles (Basse)

- **Accueil, rangées en petite fenêtre (1024 × 600)** : la pastille « Démo » et l'étoile de favori recouvrent le titre et la bande de console des petites jaquettes (« Starfa… » illisible). Les placer hors de la zone du titre, ou réduire les pastilles sous une certaine taille.
- **Accueil en 21:9 (2560 × 1080)** : la case « Lancé récemment » garde une petite jaquette au milieu d'une grande zone vide ; la rangée Favoris passe sous le dégradé et sous la barre d'aide. Agrandir la jaquette avec la case.
- **Toast « Enregistré »** (personnalisation du profil) : il se pose sur « Changer l'ordre » de la rangée Favoris. Le placer au-dessus de la barre d'aide, hors du contenu.
- **Démarrage à froid (dev)** : environ 10 s avant l'affichage des jaquettes de l'accueil (cases vides, touches grisées). À mesurer sur la version publiée ; si l'écart persiste, montrer des formes d'attente dans les cases.
- **Thème Wii** : deux crayons (barre du haut et socle) et deux recherches (Q de la barre et loupe du socle). Garder une seule commande de chaque.
- **Thème Wii U** : les icônes du bas (profil, messages, bibliothèque, recherche, personnalisation, réglages) n'ont aucun libellé visible ; seule une infobulle les explique. Afficher le libellé de l'icône choisie.
- **Onglets de l'accueil** : une fois, juste après le chargement, la page Consoles s'est affichée alors que la pastille et `aria-selected` restaient sur Accueil (vérifié 1,5 s après). Ce n'est pas reproduit ensuite. À surveiller : un état d'onglet tenu à deux endroits ?
- **Développement seulement** : depuis un worktree, la police japonaise `noto-sans-jp` renvoie 403, car `node_modules` est hors de la racine servie par Vite. Ajouter le dossier parent à `server.fs.allow`.

---

## 2. Renforcements de systèmes existants

### R1. Sauvegardes et Google Drive : tests qui manquent avant la publication (Haute)

Le code de synchronisation est propre : dates en UTC, détection de conflit sur un point commun, copies conflictuelles ignorées, jeux Steam Cloud exclus. Mais d'après l'état du chantier, **la reprise sur Steam Deck, les conflits et les émulateurs autres que Dolphin n'ont jamais été vérifiés en vrai**. À faire avant la 1.0.60 :
- aller-retour PC › Deck › PC sur trois émulateurs (Dolphin, PCSX2, RetroArch) et sur un jeu PC sans Steam Cloud ;
- conflit volontaire : jouer hors ligne sur les deux appareils, puis vérifier le choix proposé et la copie « Avant restauration » ;
- horloge décalée d'un appareil : `decide` compare des dates de deux machines, donc une horloge en avance fait passer une ancienne sauvegarde pour la plus récente. Afficher l'appareil et la date dans le choix, et ne jamais écraser sans copie préalable (déjà le cas) ;
- clé d'un jeu PC sans identifiant Steam : `pc-<titre normalisé>`. Deux jeux de même titre (remake et original) partageraient la même sauvegarde. Ajouter l'exécutable ou l'éditeur à la clé, ou demander confirmation au premier envoi.

### R2. Remote Play : tests du filtre (Moyenne)

En plus de C4 : un test par raccourci refusé, un test à deux participants (union des touches tenues), et un test avec les touches de lancement. Documenter ensuite dans `docs/REMOTE-PLAY.md` ce qui reste possible par conception en partage d'écran entier (déjà fait) et en partage de fenêtre (à ajouter).

### R3. Plugins : chaîne de confiance (Moyenne)

La signature ed25519 et l'empreinte SHA-256 vérifiées avant extraction sont de très bon niveau. À compléter :
- protection contre le retour arrière (C6) ;
- liste de révocation (identifiant et version, ou clé d'éditeur), lue avec le catalogue, pour retirer à distance une version compromise ;
- le catalogue d'essai accepte `http://` via `IBOX_PLUGINS_CATALOG` : le réserver aux builds de développement.

### R4. Accessibilité des fenêtres par-dessus (Moyenne)

Généraliser C2 : un composant unique de couche modale qui pose `role="dialog"`, `aria-modal`, `inert` sur le reste, rend le focus à la fermeture et réagit à Échap. Il servirait à l'assistant, au choix du profil, au centre de contrôle, à la personnalisation, aux amis et aux notifications. Ajouter un test Vitest ou Playwright : « Tab ne quitte jamais la couche ouverte ».

### R5. Messages d'erreur (Basse)

Voir C11. Une seule fonction de présentation des erreurs, traduites, avec un lien « Copier le détail » pour le support.

### R6. Packs de thème (Basse)

L'installation est solide : chemins vérifiés, liens symboliques ignorés, limites de taille et de nombre de fichiers, extensions filtrées. Deux points :
- les SVG d'un pack deviennent des URL `blob:` de même origine. Aujourd'hui, ils ne servent qu'en `<img>` ou en CSS, ce qui ne pose pas de problème. Il faut garder cette règle, ou nettoyer les SVG (retirer `<script>` et `on*`) à l'installation, pour qu'un usage futur en `<object>` ou en ouverture directe ne devienne pas une faille ;
- un thème `packOnly` est appliqué « en confiance » tant que `themePackTheme` n'est pas relu (`appThemes.ts:301`). Avec un pack absent ou illisible, on garde un instant un thème sans ses images. Revenir immédiatement à « iBox » si la lecture échoue.

### R7. Diagnostic et rapports (Basse)

« Créer le rapport » existe. On peut y ajouter : la version du WebView2, la carte graphique, l'état des sauvegardes (dernier envoi, conflits en attente) et les 50 dernières erreurs humanisées de R5. Cela aidera la modération Discord, et la récupération de compte (C1) si elle reste manuelle.

---

## 3. Ajouts et pistes d'amélioration

- **A1. Codes de secours iNetbox** (voir C1) : écran « Mes codes de secours » dans Paramètres › Vous › iNetbox, régénérables, avec avertissement quand il en reste moins de trois.
- **A2. Recherche plus riche** : jeux d'une console (« cube » › les 5 jeux GameCube), genre, studio, année, réglages par mots-clés (« raccourci », « clip »). Les résultats de réglages existent déjà en partie : les mettre en avant.
- **A3. Écran de conflit de sauvegarde** : deux colonnes (cet appareil / autre appareil), avec date, appareil, taille et capture du jeu si l'émulateur en fournit une. Choix « Garder les deux » qui range l'autre copie dans l'historique.
- **A4. Validateur de pack de thème** : une commande ou une page « Vérifier un pack » qui liste les emplacements reconnus, les fichiers ignorés et les images manquantes, sans installer. iBox continue de ne fournir aucun pack : c'est un outil pour leurs auteurs.
- **A5. Tests de bout en bout** : un petit jeu de scénarios Playwright sur l'aperçu web (assistant au clavier, ouverture et retour d'une fiche, recherche, changement d'onglet), lancé avec `npm test`. Il aurait attrapé C2, C3 et C13.
- **A6. Composant « raccourci »** : un seul composant qui affiche une combinaison selon l'appareil (touches clavier, ou glyphes de la manette branchée) à partir des réglages. Il évite les textes figés comme C5.
- **A7. Ne pas déranger programmé** : plages horaires, et activation automatique en jeu plein écran.
- **A8. Remote Play derrière NAT strict** : un relais TURN facultatif, désactivé par défaut et clairement signalé (l'IP n'est plus exposée, au prix d'un passage par un serveur). Limite connue dans `docs/REMOTE-PLAY.md`.

## 4. Idées

- **I1. Mode « salon » au démarrage** : si une manette est détectée et que l'écran est un téléviseur (taille d'interface « Télévision »), ouvrir directement l'onglet Consoles avec une navigation simplifiée.
- **I2. Historique de jeu visuel** : une frise des sessions (déjà en base, `play_sessions`) dans le profil, avec les captures de la Communauté posées dessus.
- **I3. Suggestions « ce soir »** : sur l'accueil, deux jeux peu lancés depuis longtemps, tirés de la bibliothèque, avec leur jingle.
- **I4. Défis entre amis** : à partir de RetroAchievements, « premier à débloquer X » entre amis iNetbox, avec une notification et une case dans la Communauté.
- **I5. Thèmes complets et marques** : les thèmes « Wii », « Wii U » et « PS3 » portent des noms de marques et imitent des interfaces existantes. Pour une application publique, il serait plus prudent de leur donner des noms neutres (« Chaînes », « Place », « Croix ») et de laisser les packs fournir le reste. À valider par l'équipe.
- **I6. Profils enfants** : un profil limité aux consoles choisies, sans iNetbox ni Remote Play, avec une durée de jeu par jour.

---

## Annexe : ce qui fonctionne bien

- Onglets de l'accueil (Q et E en boucle), XMB du thème PS3 (catégories, colonnes, navigation aux flèches), chaînes Wii, menu et place Wii U.
- Recherche sûre : du HTML tapé reste du texte. Nom de profil limité à 24 caractères ; un nom vide revient à « Joueur ».
- Plugins : signature et empreinte vérifiées avant toute extraction ; installation refusée si le manifeste ne correspond pas au paquet signé.
- Packs de thème : extraction sûre (`enclosed_name`, chemins relatifs, ni lien ni exécutable).
- Lancement des jeux sans shell ; `.bat` et `.cmd` refusés.
- iNetbox : jetons dans le coffre Windows, scrypt, en-têtes `no-store` et `nosniff`, images vérifiées par signature d'octets, cache privé, journaux sans secrets.
- CSP stricte (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`).
