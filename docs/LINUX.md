# iBox sous Linux et sur le Steam Deck : menu en jeu

Écart L1 de l'alignement des plateformes (`docs/design/alignement-plateformes.md`), traité le
10/12/2026. Le menu en jeu est celui de Windows (1.0.65) : même page (`IngameMenu.tsx`), même
logique (`src-tauri/src/ingame/mod.rs`). Seuls les moyens changent (`ingame/linux.rs`).

Rien n'a pu être essayé sur un vrai Deck ni sur un bureau Linux : la partie Linux compile pour la
cible `x86_64-unknown-linux-gnu`, ses tests purs sont écrits, et les essais à faire sont listés
au § 6.

## 1. Ce qui marche comme sous Windows

- Reprendre, Retour sur iBox (le jeu reste en pause, Home ou « Reprendre » le remet), Commandes
  de la console, Quitter le jeu (avec confirmation).
- Sauvegarder et charger l'état de RetroArch : ses commandes réseau sont ouvertes pour la partie,
  comme sous Windows (`launcher/commands.rs`, `ingame/retroarch.rs`). Le fichier `appendconfig`
  va dans le dossier de configuration de RetroArch, Flatpak compris
  (`launcher/retroarch_cfg.rs`), et le Flatpak de RetroArch partage le réseau de l'hôte.
- Filets de sécurité : le jeu reprend quand le menu se ferme, si la page ne répond plus, et au
  démarrage suivant d'iBox s'il s'était fermé jeu gelé (`ingame-frozen.json`).
- Seuls les jeux lancés par iBox avec un émulateur sont concernés.

## 2. Manette : evdev

`linux.rs` lit `/dev/input/event*` sans bloquer, toutes les 40 ms (16 ms menu ouvert). Une
manette est un appareil qui a `BTN_SOUTH`. Les boutons sont lus par position (`BTN_SOUTH` = bas,
`BTN_EAST` = droite), la croix par `BTN_DPAD_*` ou par `ABS_HAT0X/Y`, le stick gauche ramené à
l'échelle d'XInput (`EVIOCGABS`). L'état est relu à l'ouverture et après `SYN_DROPPED`
(`EVIOCGKEY`) : une touche déjà tenue compte, et le jeu ne reprend qu'une fois tout relâché. Les
manettes branchées pendant la partie sont trouvées (nouvel examen toutes les 2 s).

Haut et gauche ne suivent pas la même règle selon le pilote : xpad, Steam Input et hid-steam
envoient X sous `BTN_NORTH` et Y sous `BTN_WEST`, hid-playstation et hid-nintendo suivent la
position. Le menu ne se sert ni de X ni de Y (croix, stick, bas, droite, Guide, L3 + R3), il
n'est donc pas touché ; règle complète dans `linux_pad.rs` (session linux-alignement).

Famille (glyphes, côté qui valide) d'après le fabricant : Microsoft et Valve en Xbox, Sony en
PlayStation, Nintendo en Nintendo, les autres en générique.

Accès : systemd donne aux joysticks la règle `uaccess` (l'utilisateur de la session les lit sans
droits particuliers). Aucune dépendance ajoutée : `libc` seulement.

### Le bouton Steam appartient à Steam

Quand Steam est ouvert (Mode Jeu, et souvent Mode Bureau), il lit lui-même les manettes et garde
le bouton Steam ou Guide : la manette virtuelle de Steam Input ne le transmet pas, et le Deck ne
présente plus sa manette intégrée à evdev. Sous Linux, **L3 + R3** (les deux sticks enfoncés
ensemble, appui bref, sans autre bouton) ouvre donc aussi le menu. Les combinaisons avec Vue sont
écartées : EmuDeck s'en sert déjà dans RetroArch (Vue + Start quitte le jeu). Le bouton Guide
d'une manette que Steam ne prend pas marche toujours.

## 3. Gel du jeu : SIGSTOP et SIGCONT

L'arbre du jeu est lu dans `/proc` (PID parent de `/proc/<pid>/stat`), à partir du processus
lancé par iBox : lanceur Flatpak, `bwrap` et l'émulateur compris. Chaque processus reçoit
`SIGSTOP`, puis `SIGCONT` à la reprise, seulement si sa date de démarrage (champ 22) est
toujours la même. « Sauvegarder l'état » dégèle le jeu le temps que RetroArch réponde, puis le
regèle. « Quitter le jeu » envoie `SIGTERM` à tout l'arbre (RetroArch se ferme proprement),
puis `SIGKILL` après 10 s.

La capacité « commandes réseau de RetroArch » (`PAUSE_TOGGLE`) aurait gelé RetroArch seul : le
gel par signal couvre tous les émulateurs, comme `NtSuspendProcess` sous Windows.

## 4. Overlay

### Mode Bureau (KDE Plasma) et autres bureaux

La fenêtre `overlay` (transparente, toujours au-dessus) se montre par-dessus le jeu, comme sous
Windows. Le menu ne s'ouvre pas quand iBox lui-même a le focus (il gère Guide).

Limites connues, à vérifier :
- KDE place une fenêtre plein écran active au-dessus des fenêtres « toujours au-dessus ». Le menu
  prend le focus à l'ouverture, ce qui suffit d'ordinaire.
- Sous Wayland natif, GTK ne peut ni rester au-dessus ni prendre le focus de lui-même. Le Mode
  Bureau du Deck est en X11 ; ailleurs, lancer iBox avec `GDK_BACKEND=x11` si le menu reste
  caché.

### Mode Jeu (gamescope)

gamescope n'affiche qu'une application à la fois, choisie par Steam (`docs/STEAMDECK.md` § 4) ;
une fenêtre ne peut pas se mettre devant d'elle-même. Il dessine en revanche par-dessus tout une
fenêtre marquée `GAMESCOPE_EXTERNAL_OVERLAY`, transparence comprise : c'est ce que fait
l'indicateur de performances de Steam (mangoapp). À chaque ouverture, iBox marque sa fenêtre
`overlay` avec `xprop` (titre propre « iBox menu en jeu », `ingame::mark_gamescope_overlay`).

Conséquences :
- Une telle fenêtre ne reçoit ni clavier, ni souris, ni toucher : le menu se pilote **à la
  manette seulement** (les boutons lui arrivent par iBox, `ingame://input`), ce qui est le cas
  normal en Mode Jeu.
- Une seule fenêtre de ce genre est dessinée : l'indicateur de performances peut disparaître le
  temps du menu.
- Sans `xprop` (noté dans le journal), l'overlay reste une fenêtre ordinaire de l'application :
  gamescope peut la montrer à la place du jeu gelé, sur fond noir, puis remontrer le jeu à la
  fermeture. C'est la bascule vers iBox puis retour.
- « Retour sur iBox » demande à montrer la fenêtre principale ; gamescope choisit seul ce qui est
  affiché parmi les fenêtres d'iBox : à vérifier.

## 5. Ce qui manque, imposé

- Pas de capture ni de clip dans le menu : `capture` reste faux sous Linux (Steam fait captures
  et enregistrements). La page les masque (`useCapability("capture")`).
- Pas de raccourci clavier global (Alt+X) : absent sous gamescope et Wayland (`globalShortcuts`).
- Réglages : Paramètres › Système › « Menu en jeu » (capacité `ingameMenu`, séparée de `capture`),
  avec le seul interrupteur du menu.

## 6. Essais à faire

Sur un Steam Deck, iBox ajouté à Steam, un jeu RetroArch (Flatpak ou EmuDeck) et un autre
émulateur (PCSX2 ou Dolphin) :

1. **Mode Jeu, L3 + R3** : le jeu se fige (image et son), le menu s'affiche par-dessus le jeu,
   transparent. Si le fond est noir : `xprop` manque ou gamescope ignore la marque ; le noter.
2. Navigation à la croix et au stick, A valide, B revient ; le jeu ne reçoit pas le A de
   « Reprendre ».
3. Sauvegarder l'état, puis Charger l'état : RetroArch affiche ses messages et l'état revient.
4. Quitter le jeu : l'émulateur se ferme sans question, iBox revient (ou Steam, voir
   `docs/STEAMDECK.md` § 4).
5. Retour sur iBox : ce qui s'affiche ; puis Home remet le jeu.
6. Indicateur de performances de Steam allumé : ouvrir et fermer le menu, il doit revenir.
7. Mode Bureau, manette Xbox ou PlayStation branchée, Steam fermé : bouton Guide ou PS ; glyphes
   PlayStation pour une manette Sony. Puis Steam ouvert : L3 + R3.
8. Jeu en plein écran en Mode Bureau : le menu passe-t-il devant ?
9. Fermer iBox de force menu ouvert (`kill`), le relancer : le jeu reprend.
10. L3 + R3 pendant un jeu qui s'en sert (course) : vérifier que l'appui long ou combiné à un
    autre bouton n'ouvre rien.
