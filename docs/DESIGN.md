# Identité visuelle d'iBox

Règles courtes, à appliquer telles quelles. Elles décrivent l'identité « chaleureuse » (planche
`docs/design/identite-v2.html`). En cas de doute, le code fait foi : `src/styles/tokens.css`
(couleurs, rayons, ombres, courbes), `src/styles/global.css` (touches, focus, icônes),
`src/motion/tokens.ts` (ressorts).

## 1. Couleurs

Toujours passer par un jeton, jamais de couleur en dur dans un composant (exception : scènes 3D
et vitrine, qui ont leur propre nuit, voir plus bas).

| Rôle | Jeton | Jour | Nuit |
|---|---|---|---|
| Fond « guimauve » / « cacao » | `--ibox-cream` | #FFF4F1 | #231A1E |
| Fond creusé | `--ibox-cream-deep` | #FBE6E1 | #2E2328 |
| Surface des cartes | `--ibox-white` (Tailwind `bg-white`) | blanc teinté | nuit teintée |
| Encre prune (texte) | `--ibox-ink` | #4A2E37 | #F6ECEA |
| Texte secondaire | `--ibox-ink-soft` | #7A5C66 | #C9B3BA |
| Décoratif seulement | `--ibox-ink-faint` | | |
| Trait et tranche des touches | `--key-line` | #4A2E37 | #120C0F |
| **Fraise** (action) | `--brand` | #FF6A5C | #FF6A5C |
| Texte posé sur la fraise | `--brand-on` | #3A1F28 (pas de blanc : 3:1 seulement) | |

- **Une seule couleur d'action : la fraise.** Action principale, sélection, focus, case choisie.
  Rien d'autre ne réclame l'attention.
- Les tons d'action (`--tone-*`, voir `Button.tsx` › `effectiveTone`) ne colorent que trois sens :
  **rouge** = supprimer, quitter ; **vert** = jouer, valider ; **jaune** = favori. Les autres tons
  existent pour les icônes, pas pour colorer des touches.
- Couleurs « bonbon » (`--candy-sun`, `-mint`, `-sky`, `-lilac`) : petites joies (favori, en
  ligne), jamais une surface entière.
- Une console active remplace `--accent` et `--accent-key` (`theme/platformTheme.ts`) ; la
  fraise reste la couleur de marque et du focus.
- Contraste : texte ≥ 4,5:1 dans les deux modes (valeurs notées dans `tokens.css`).
- Nuit : `light-dark(jour, nuit)` partout ; la nuit est un cacao chaud, jamais un noir pur.

## 2. Typographie

- **Fredoka** (`--font-display`, classe `font-display`) : titres, touches, étiquettes de case.
- **Nunito** (`--font-body`) : tout ce qui se lit.
- **Cal Sans** : l'heure de la barre système et les compteurs (chiffres `tabular-nums`).
- Pas de majuscules espacées, pas de texte en capitales pour « faire design ».
- Tailles en `rem` : le mode Console agrandit tout d'un seul facteur (`--mode-scale`).

## 3. Touches

Classe `.ibox-key` (composant `components/ui/Button.tsx`) :

- trait prune de 2,5 px (`--key-line`), petit reflet en haut, **tranche** pleine de 4 px dessous
  (`--lip`, 6 px pour les grandes) ;
- coins `--radius-key` (16 px), `--radius-key-lg` (20 px) ; **ronde** si la touche n'a qu'une
  icône ; la pilule est réservée aux étiquettes et aux barres (`.ibox-tray`) ;
- appui : la touche descend de la hauteur de sa tranche (la tranche disparaît), puis remonte en
  ressort ;
- touche principale = fraise (`--accent-key`) avec texte `--brand-on`.

## 4. Cases de l'accueil

Modèle `src/services/homeTiles.ts`, grille `src/components/home/HomeTiles.tsx`.

- Grille de 12 colonnes, rangées dans l'ordre de la liste (pas de trou comblé à la main).
- **La taille est une hauteur** : **Petit = 2 lignes, Moyen = 3, Grand = 4**. Seule la largeur
  dépend du contenu ; « Toute la largeur » garde la hauteur de Moyen ou de Grand. Exception :
  les cases carrées (icône, image, jeu, espace) font 2 × 3, 3 × 4 et 4 × 6, carrées à 1080p.
- Une rangée prend la hauteur de sa plus grande case.
- Coins `1.75rem` (`--radius-lg`), ombre pleine dessous (`--shadow-slab`, `0 6px 0`), pas de
  grande ombre floue ni de verre.
- Mode Console : deux cases au plus par rangée (`packRows(…, 12, 2)`).
- « Ma collection » : l'étagère 3D en vitrine sur la nuit cacao. En mode performance ou sans 3D,
  `components/home/AmbientShelf.tsx` la remplace (même esprit, sans WebGL). Elle ne dessine rien
  hors de l'accueil, hors écran, en veille ou en personnalisation.

## 5. Focus

- Anneau **fraise** (`--focus-ring`) en `outline` de 3,5 px, détaché de 3 px du bord, rayon
  `--ring-radius` posé sur l'élément ; jamais de lueur, jamais de respiration.
- L'élément choisi se soulève (`translateY(-2px) scale(1.04)` pour `.ibox-lift`, touches).
- Tout élément atteignable à la manette porte `data-focusable` et `.ibox-focusable`.

## 6. Mouvement

- **Ce qui répond à un geste est un ressort** (`SPRING` de `src/motion/tokens.ts`, interrompable) ;
  ce qui n'est qu'un fondu suit une courbe (`EASE`, `TWEEN`). Plus la surface est grande, plus le
  ressort est lent : `snappy` (pastilles, menus), `smooth` (cartes, panneaux, écrans), `gentle`
  (grandes surfaces), `pop` (confirmation ponctuelle, un seul léger dépassement), `drift` (jauges).
- En CSS : `--ease-spring` (un dépassement de 5 %), `--ease-out-soft` pour ce qui arrive,
  `--ease-in-soft` pour ce qui part ; les sorties sont plus brèves que les entrées.
- Glisser-déposer des cases (chaque étape est animée) :
  - prise : la copie naît sur la case puis se soulève (×1,06, -2°, ombre qui grandit, `snappy`) ;
  - transport : elle suit le pointeur sur un ressort court et s'incline dans le sens du geste ; sa
    place reste marquée en pointillés fraise ; les autres cases s'écartent en ressort vif ;
  - pose : elle vole jusqu'à sa place et s'ajuste en taille, puis la vraie case réapparaît avec un
    petit rebond ;
  - personnalisation : chaque case flotte doucement à son rythme (`ibox-tile-float`).
  - L'ordre visé est calculé par des fonctions pures testées : `dropTile` (moitié gauche = avant,
    moitié droite = après), `placeTile`, `grabbedMoveTarget` (manette).
- Mouvement réduit (réglage ou système) et mode performance coupent les animations décoratives
  perpétuelles ; ce qui informe (focus, déplacement d'une case) reste, sans rebond.

## 7. Icônes

- Trait encre, coins ronds, **une seule facette** éclairée (`.ibox-facet`, couleur
  `--icon-facet`), comme la face claire du logo (`components/ui/Icon.tsx`).
- Pas d'icônes de couleur pleine, pas de dégradé, pas d'emoji.

## 8. Refusé

Marqueurs « fait par une IA » retirés lors de la v2 ; ne pas les réintroduire :

- barre en dégradé en haut des fenêtres, bannières en dégradé ;
- étiquettes en majuscules espacées ;
- fond crème avec terre cuite ;
- lueurs autour du focus, focus qui « respire » ;
- verre dépoli et grands flous comme décor (coûteux sur Steam Deck) ;
- plusieurs couleurs d'action dans un même écran ;
- emoji dans les textes.

## 9. Mode Console

`services/interactionMode.ts` : automatique sur console portable reconnue ou en mode TV.

- `<html data-mode="console">` : `--mode-scale: 1.25` (texte, touches, zones d'appui).
- Deux cases au plus par rangée ; glyphes de la manette dans la barre d'aide ; touche Menu =
  centre de contrôle.
- La cible la plus faible est le Steam Deck : le mode performance (`html[data-perf="lite"]`,
  `styles/performance.css`) y est actif d'office. Tout nouvel effet doit avoir sa version
  allégée : pas de `backdrop-filter`, pas de grande ombre floue, animations perpétuelles
  coupées, 3D dessinée seulement quand elle bouge.

## 10. Thèmes

### Contrat actuel

`src/theme/appThemes.ts` : un thème (`AppTheme`) est une **palette**.

```ts
interface AppTheme { id; name; note; colors: string[] /* aperçu */; vars: Record<string, string> }
```

`applyAppTheme(id)` pose `vars` sur `<html>` (après `compat`) et `data-palette`. Le thème
d'origine `ibox` a `vars: {}` : il garde les valeurs de `tokens.css`. Les autres passent par
`v(…)`, qui dérive une vingtaine de variables de sept teintes. Une palette **ne teinte pas le
fond** : `--ibox-cream`, `--ibox-cream-deep` et `--ibox-night` prennent le fond neutre `NEUTRAL`
(blanc cassé, anthracite) et `--ibox-backdrop` vaut `none` ; le fond appartient à l'utilisateur
(jeu sélectionné, image, motif). Elle colore : teinte légère des cartes (`--ibox-tint`,
`--ibox-white` à 3 %), teintes douces
(`--ibox-sky`, `-lavender`, `-mint`, `-peach` et leurs `-soft`), accent (`--accent*`), dosage
des tons d'action (`--theme-blend`, `--theme-blend-soft`, `--theme-veil`, `--theme-deep`), et
toutes les touches : trait et tranche dans l'encre du thème
(`--key-line`, `--key-line-soft`, `--brand-outline`), surface et encre des touches secondaires
(`--key-surface`, `--key-ink`, absentes = cartes et encre d'iBox), facette des icônes
(`--icon-facet`) et anneau de focus (`--focus-ring`). Réglage `appTheme` par profil
(`services/profiles.ts`).

Ce qu'une palette **ne** change **pas** aujourd'hui : la fraise (`--brand`), l'encre des textes,
les polices, les rayons, les ombres, les sons, la forme des icônes, les scènes 3D.

### Thèmes complets (`full: true`)

Un thème complet passe par le même contrat (`vars`), avec en plus les jetons de forme, de police
et de vitrine ci-dessous, et un fichier `styles/themes/<id>.css` pour ce qui n'est pas une valeur
(survol, focus), sous `html[data-palette="<id>"]`. Premier thème complet : **Wii** (`id: "wii"`,
`styles/themes/wii.css`), jour et nuit. Second : **Wii U** (`id: "wiiu"`, `styles/themes/wiiu.css`), dont l'accueil
est `home: "pad"` (`components/home/PadHome.tsx` : icônes carrées, 5 × 3 par page, rangée de touches en couleurs).
Un jeu Wii U en `.wua` ou en dossier y montre son icône officielle, et son écran de démarrage au
lancement, lus dans le fichier du jeu (`src-tauri/src/wiiu_meta.rs`, `services/wiiuImages.ts`).
Seconde vue, « La place » (`PadPlaza.tsx`, calculs purs dans `plaza.ts`) : F, bouton du haut ou pastille du
coin. Chaque ami y a son personnage, photo de profil ronde en guise de tête, cliquable (`PlazaFriends.tsx`). Un seul canevas, arrêté hors de l'écran, et en veille ; image fixe en mouvement réduit et en mode allégé.

Un thème peut aussi choisir la **disposition de l'accueil** (`home`) : `tiles` (cases de
tailles libres, par défaut) ou `channels` (`components/home/ChannelHome.tsx` : chaînes de même
taille, 4 × 3 par page complétées par des chaînes vides, pages qui glissent, socle avec l'heure en
grand, la date et des touches rondes ; décor coloré et illustration du jeu retirés). Les deux lisent
la même disposition (`homeTiles`) et partagent la personnalisation, qui garde la grille en cases.
Le thème Wii utilise `channels`. Inspiration seulement : ni logo, ni image, ni son de la console.

Jetons ajoutés pour les thèmes (valeurs d'iBox dans `tokens.css`) :

| Jeton | Rôle |
|---|---|
| `--key-stroke`, `--key-lip`, `--key-lip-hover`, `--key-press`, `--key-shine` | trait, tranche, enfoncement et reflet des touches |
| `--radius-tile` (Tailwind `rounded-tile`) | coins des cases de l'accueil |
| `--font-clock` (Tailwind `font-clock`) | l'heure et les compteurs |
| `--vitrine-glow`, `-mid`, `-deep` | fond de la vitrine (dégradé) |
| `--vitrine-base`, `--vitrine-fog` | fond sous l'illustration et brume de la scène 3D (lus par `theme/useCssVar.ts`) |
| `--vitrine-veil` (`r g b`, séparés par des espaces), `--vitrine-vignette`, `--vitrine-floor`, `--vitrine-ledge` | voile, vignette, ombre au sol, rebord |

Les valeurs lues par la scène 3D peuvent être en `light-dark()` : `resolveLightDark` choisit
celle du mode courant. Une valeur à plusieurs composantes s'écrit sans virgule.

### Ce qu'un thème complet pourra encore remplacer

Un thème complet (Wii, Rétro) change l'univers, pas seulement les couleurs. Il doit rester un
**jeu de valeurs** appliqué au même code d'écran : aucun écran dupliqué, aucun `if (theme === …)`
dans les composants. Ce qui varie doit d'abord devenir un jeton.

| Domaine | Déjà un jeton | À exposer avant les thèmes |
|---|---|---|
| Couleurs | toutes (`tokens.css`), `--brand*` et `--key-line` compris (thème Wii) | ombres et traits encore en prune dans quelques composants (`rgba(74,46,55,…)`) |
| Formes | `--radius-*`, `--radius-key*`, `--radius-tile`, `--shadow-*`, `--key-*` | coins `1.75rem` hors de l'accueil (profil, Remote Play, réglages), forme du focus (règles CSS du thème pour l'instant) |
| Polices | `--font-display`, `--font-body`, `--font-clock` | poids et `letter-spacing` des titres ; fichiers de police propres à un thème |
| Sons | `registerSoundFile(cue, url)` remplace une cue | une table de sons par thème (les 40 `SOUND_CUES`) et l'ambiance des menus (`ambience.ts`) |
| Fonds | `--ibox-backdrop`, `--vitrine-*`, réglages `backgroundStyle`, `homeBackground` | fond par défaut du thème, motif (`.ibox-pattern-*`), fond de l'étagère de la bibliothèque (nuit fixe) |
| Icônes | `--icon-facet` | jeu d'icônes de remplacement (même noms dans `Icon.tsx`) |
| Mouvement | `SPRING`, `--ease-*` | ressorts par thème (rebond plus franc, ou pas de rebond) |

**Valeurs de repli** : un thème ne déclare que ce qu'il change ; tout jeton absent garde la
valeur d'iBox (`tokens.css`). `applyAppTheme` retire déjà les variables du thème précédent
avant d'appliquer le suivant : conserver ce principe pour les polices, sons et fonds (retour
exact au thème d'origine, sans rechargement). Une police ou un son qui ne se charge pas retombe
sur celui d'iBox. Le mode performance et le mode Console s'appliquent par-dessus tout thème.

Évolution proposée du contrat (à faire avec le premier thème, pas avant) :

```ts
interface AppTheme {
  id; name; note; colors;
  vars: Record<string, string>;          // jetons CSS, comme aujourd'hui
  fonts?: { display?: string; body?: string; clock?: string; files?: string[] };
  sounds?: Partial<Record<SoundCue, string>>;   // fichiers ; absent = son synthétisé d'iBox
  backdrop?: { css?: string; pattern?: string; vitrine?: [string, string, string] };
  icons?: "ibox" | string;               // jeu d'icônes
  motion?: Partial<typeof SPRING>;
  className?: string;                    // `data-theme` sur <html> pour les règles CSS propres
}
```

### Ce dont les deux thèmes annoncés auront besoin

**Wii** (clair, blanc et gris bleuté, cyan pour l'action) — fait pour les couleurs, formes, polices, fond et vitrine ; restent les sons et le flottement :

- couleurs : fond blanc cassé, surfaces blanches, une couleur d'action cyan qui remplace la
  fraise (donc `--brand` dans le contrat) ; encre gris anthracite ;
- formes : cases très arrondies avec un fin liseré gris, touches en pilule sans tranche
  (`--lip: 0`), focus en liseré bleu épais ;
- polices : une linéale ronde et légère pour les titres ;
- fonds : motif discret (fines rayures ou grille), pas de décor coloré ;
- sons : clics doux et courts (une table de sons à part, pas de son officiel) ;
- mouvement : ressorts souples, léger flottement des cases au repos.

**Rétro informatique** (bureau des années 80-90) :

- couleurs : gris clair de fenêtre, bleu de barre de titre, texte noir ; nuit en vert ou ambre
  sur noir ;
- formes : **coins droits** (`--radius-*: 0`), bordures en relief biseauté (ombres internes
  claire et sombre à la place de la tranche), focus en pointillés ;
- polices : police à chasse fixe ou bitmap pour les titres, lisible pour le texte ;
- fonds : couleur unie ou motif tramé ;
- icônes : un jeu pixelisé (mêmes noms) ;
- sons : bips synthétisés (le moteur Web Audio actuel suffit, avec d'autres timbres) ;
- mouvement : peu ou pas de ressort, déplacements nets (le thème choisit ses `SPRING`).

Wii et Wii U : codés (`theme/appThemes.ts`, `styles/themes/`). Rétro : pas encore codé.
