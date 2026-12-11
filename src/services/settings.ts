import { DEFAULT_BLOCKS, type HomeBlock } from "./homeLayout";
import type { HomeLayout } from "./homeTiles";
import type { RiotAvatar, RiotChampionAvatar } from "./avatarProviders";
import type { SmartConfigPrefs } from "./smartconfig";
import type { SecondScreenPrefs } from "@/components/second/model";
import type { IngamePrefs } from "./androidNotify";
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

/**
 * Paramètres utilisateur persistants.
 *
 * Phase 1 : stockage local du WebView (localStorage).
 * Phase 2 : migration vers SQLite côté Rust, via la même interface de store.
 * Les clés API ne seront JAMAIS stockées ici : elles iront dans le coffre
 * d'identifiants Windows (phase 3).
 */
/** Photo de profil : style iBox, jaquette d'un jeu, icône de console, ou image importée. */
export type AvatarChoice =
  | { type: "preset"; id: string }
  | { type: "game"; gameId: string }
  | { type: "platform"; platformId: string }
  | { type: "image"; dataUrl: string }
  | RiotAvatar
  | RiotChampionAvatar;

export type MotionPreference = "system" | "full" | "reduced";
export type LibraryView = "grid" | "shelf";
export type LibrarySort = "alpha" | "added" | "played";
export type Region = "PAL" | "NTSC-U" | "NTSC-J";
export type ThemePreference = "system" | "light" | "dark";

/** Fond de l'écran d'accueil (remplace le fond général seulement là). */
/** Netteté de l'image de fond de l'accueil, du plus flou au plus net. */
export type HomeBlur = "veryBlurred" | "blurred" | "soft" | "light" | "sharp";

/** Un des deux écrans d'une console à deux écrans (AYN Thor). */
export type ScreenSide = "top" | "bottom";

export type HomeBackground =
  /** Un de vos jeux tiré au hasard à chaque retour sur l'accueil (comportement par défaut). */
  | { type: "random" }
  | { type: "platform"; platformId: string }
  | { type: "game"; gameId: string }
  | { type: "preset"; id: string }
  | { type: "file"; stamp: number; label?: string };

/** Image de la case « Ma collection » (style Étagères) : mêmes sources que le fond de l'accueil, sans les motifs. */
export type CollectionBackground = Exclude<HomeBackground, { type: "preset" }>;

/** Profil local enregistré (apparence de la carte de joueur). */
export interface LocalProfile {
  id: string;
  name: string;
  avatar: AvatarChoice | null;
  accent?: string;
  bio?: string;
  banner?: string;
  bannerImage?: string;
  bannerPosition?: number;
  badge?: string;
  platform?: string;
  game?: string;
  featuredGames?: string[];
  favoriteCovers?: Record<string, string>;
  /** Réglages propres au joueur (apparence, fonds, sons…), voir services/profiles. */
  prefs?: Partial<SettingsState>;
}

export interface SettingsState {
  /** Assistant de première configuration terminé (ou passé). */
  setupDone: boolean;
  /** Profils de ce PC ; le profil actif est recopié dans les champs profile*. */
  profiles: LocalProfile[];
  activeProfileId: string;
  /** Écran « Qui joue ? » au démarrage. */
  askProfileOnStart: boolean;
  /** Fermer la fenêtre garde iBox dans la zone de notification. */
  keepInTray: boolean;
  /** Masquer iBox pendant une partie (il revient à la fin). */
  hideOnLaunch: boolean;
  /** Montrer sur Discord ce qu'on fait dans iBox (`services/discord.ts`). Coupé tant qu'on ne le demande pas. */
  discordPresence?: boolean;
  /** Démarrage avec Windows déjà activé une première fois (l'utilisateur garde ensuite son choix). */
  autostartOffered?: boolean;
  /** Langue de l'interface : code d'un fichier `src/i18n/<code>.ts` (`en`, `pt-BR`…), ou `fr` (langue source). */
  language?: string;
  /** Dernière version dont l'écran « Quoi de neuf » a été vu. */
  lastSeenVersion?: string;
  /** Notifications d'activité des amis (connexion, jeu lancé). */
  friendAlerts?: boolean;
  /** Ancien interrupteur des notifications de téléchargement : remplacé par `noticeDisplay.tasks`. */
  downloadPopups?: boolean;
  /** Affichage de chaque famille de notifications : à l'écran, centre seulement, ou coupée (`services/notifications`). */
  noticeDisplay?: Partial<Record<import("./notifications").NoticeCategory, import("./notifications").NoticeDisplay>>;
  doNotDisturb?: boolean;
  raUsername?: string;
  /** Jingles des jeux (iiDB) acceptés et joués sur les fiches. */
  gameSounds?: boolean;
  /** Volume des jingles (0 à 1). */
  jingleVolume?: number;
  /** Interaction (services/interactionMode.ts) : absent = automatique. */
  interactionMode?: "auto" | "desktop" | "console";
  profileName: string;
  profileBio?: string;
  profileAccent?: string;
  profileBanner?: string;
  profilePlatform?: string;
  profileGame?: string;
  profileFeaturedGames?: string[];
  /** Image choisie pour un jeu favori (identifiant du jeu → JPEG en data URL, ≤ 16 000 caractères). */
  profileFavoriteCovers?: Record<string, string>;
  profileBannerImage?: string;
  profileBannerPosition?: number;
  profileBadge?: string;
  /** Date de la dernière modification de la carte (suivie par le compte iNetbox). */
  profileCardUpdatedAt?: number;
  /** Compte iNetbox avec lequel cette carte est synchronisée. */
  profileCardAccount?: string;
  avatarFavorites?: AvatarChoice[];
  riotAvatars?: boolean;
  /** Photo de profil (null : initiale sur dégradé). */
  profileAvatar: AvatarChoice | null;
  soundEnabled: boolean;
  soundVolume: number;
  /** Voix des gestes de base : bois (d'origine), bulles ou gamme (le déplacement monte la gamme). */
  soundStyle?: "bois" | "bulles" | "gamme";
  /** Ambiance sonore des menus (petit air synthétisé, `services/ambience.ts`). */
  ambienceEnabled: boolean;
  ambienceVolume: number;
  theme: ThemePreference;
  /** Plein écran (au démarrage et en cours d'utilisation, F11 pour basculer). */
  fullscreen: boolean;
  motion: MotionPreference;
  launchAnimation: boolean;
  /**
   * Écran de lancement du jeu (illustration, logo, console) à la place de l'animation du boîtier,
   * sans attente ajoutée (docs/ANDROID.md §27). Absent : activé sur Android seulement.
   */
  launchSplash?: boolean;
  preferredRegion: Region;
  libraryView: LibraryView;
  /** Recul de la grille de jaquettes : 0 (affichage d'origine) à 4 (des centaines de jeux à l'écran). */
  coverZoom?: number;
  /** Fond qui bouge lentement (illustration du jeu, parallaxe). */
  animatedBackground: boolean;
  /** Cadre de console iiDB autour des jaquettes (facultatif). */
  consoleFrames: boolean;
  /** Boîtiers 3D procéduraux d'origine au lieu des modèles physiques (Blender). */
  classicCases?: boolean;
  /** Palette de couleurs (voir theme/appThemes). */
  appTheme: string;
  /** Pack de thème local actif (identifiant, `services/themePack.ts`) ; absent : thème par défaut. */
  themePack?: string | null;
  /**
   * Le pack actif a ses images du mode sombre (`packSupportsDark`, `services/themePack.ts`) ;
   * sinon iBox reste en clair tant qu'il est actif (`useIsDark`), sans toucher au réglage `theme`.
   */
  themePackDark?: boolean;
  /** Thème déclaré par le pack choisi, s'il est bien installé (sinon `null`) : seul lui ouvre un thème réservé aux packs. */
  themePackTheme?: string | null;
  /** Musique des menus choisie (fichier gardé par `menu_music.rs`, `services/menuMusic.ts`) ; absent : celle du pack ou d'iBox. */
  menuMusic?: string | null;
  /** Nom du fichier d'origine de `menuMusic`, pour l'afficher. */
  menuMusicName?: string | null;
  /** Palette choisie avant d'activer un pack : rendue quand on revient au thème par défaut. */
  paletteBeforePack?: string;
  /** Taille de l'interface (0,9 à 1,25). */
  uiScale: number;
  clock12h: boolean;
  /** Sections de l'accueil, dans l'ordre d'affichage. */
  homeBlocks?: HomeBlock[];
  /** Accueil en cases (services/homeTiles.ts) ; absent : l'ancien accueil est migré à l'ouverture. */
  homeLayout?: HomeLayout;
  confirmQuit: boolean;
  notificationsEnabled: boolean;
  /** Fond : jeu sélectionné, image choisie, ou halos seuls. */
  backgroundStyle: "ambient" | "image" | "calm";
  /** Visibilité des fonds face aux voiles et au verre posés dessus, de 0 à 1 (`theme/backdropMix.ts`) ; absent : 0,7. */
  backdropVisibility?: number;
  /** Fiche d'un jeu : zone des touches en verre transparent, l'illustration passe au travers. */
  clearSheet?: boolean;
  /** Fond de l'accueil seulement : motif iBox, illustration d'un jeu ou d'une console, image téléchargée ou du PC. */
  homeBackground?: HomeBackground | null;
  /**
   * Deux écrans (AYN Thor, docs/ANDROID.md §43) : le fond d'un seul écran, choisi « comme Wallpaper
   * Engine ». Écran absent : il suit `homeBackground` (les deux écrans) ; `null` : l'ambiance iBox.
   */
  homeBackgroundScreens?: Partial<Record<ScreenSide, HomeBackground | null>>;
  /** Dossier où sont exportés les accueils partagés (`services/homeShareIO.ts`) ; absent : `Documents/iBox/Home`. */
  homeShareFolder?: string;
  /** Profil d'accueil à l'écran (fichier gardé par iBox, `services/homeProfiles.ts`) ; absent : aucun. */
  homeProfileActive?: string;
  /** Collections « média » créées par les derniers changements de profil, retirées au suivant. */
  homeProfileDecor?: number[];
  /** Netteté de l'image de fond de l'accueil (`HOME_BLUR`, services/homeBackgrounds.ts) ; absent : « Presque net ». */
  homeBackgroundBlur?: HomeBlur;
  /** Case « Ma collection » : vitrine 3D (boîtiers qui tournent) ou étagères de jaquettes qui défilent. Absent = vitrine. */
  collectionStyle?: "vitrine" | "shelves";
  /** Fond des cases de l'onglet Consoles (`components/consoles/tileLook.ts`) ; absent : automatique. */
  consoleTiles?: import("@/components/consoles/tileLook").ConsoleTileLook;
  /** Image derrière les étagères de la case Ma collection ; absent = un de vos jeux, au hasard. */
  collectionBackground?: CollectionBackground;
  customBackground: { type: "platform"; platformId: string } | { type: "game"; gameId: string } | { type: "file"; stamp: number } | null;
  librarySort: LibrarySort;
  /** Favoris des jeux de démonstration (ceux des vrais jeux sont en base). */
  favorites: string[];
  /** Ordre choisi pour les favoris (identifiants des jeux) ; les favoris absents suivent, dans l'ordre de la bibliothèque. */
  favoriteOrder?: string[];
  showDemoGames: boolean;
  /** Consoles masquées de la bibliothèque (« pc » masque tous les jeux PC) ; absent = toutes affichées. */
  hiddenPlatforms?: string[];
  /** Sources de métadonnées activées (les clés API sont dans le coffre Windows). */
  metadataProviders: Partial<Record<"libretro" | "steamgriddb" | "gametdb" | "libretro-db" | "launchbox" | "screenscraper", boolean>>;
  /** Récupérer jaquettes et infos des nouveaux jeux après chaque actualisation. */
  autoFetchMetadata: boolean;
  /** Sources des manuels de jeu (absentes = actives). */
  manualSources?: Partial<Record<"steam" | "screenscraper" | "archive", boolean>>;
  /** Chercher le manuel d'un jeu à l'ouverture de sa fiche (correspondances sûres seulement). */
  manualAutoFetch?: boolean;
  /** Boutiques PC synchronisées (les autres sont ignorées). */
  emulatorAlternatives?: Record<string, number[]>;
  pcConnectors: Record<string, boolean>;
  /** Bandeau des boîtiers PC réglé par jeu (« Images du jeu »), par identifiant de jeu ; absent = bandeau d'origine. */
  pcBands?: Record<string, import("@/domain/pcBand").PcBand>;
  /** Jeux de la Famille Steam (avec la clé API Web Steam). */
  steamFamily: boolean;
  /** Menu en jeu : mémoire des dernières secondes pour « Garder un clip ». */
  captureClips?: boolean;
  /** Panneau des performances (images par seconde, processeur, GPU, mémoire, Remote Play). */
  perfOverlay?: boolean;
  /**
   * Réglage Performances (`services/budget.ts`) : automatique, qualité, équilibré, allégé,
   * économie. Absent : repris des deux anciens réglages ci-dessous, puis automatique.
   */
  perfPreset?: "auto" | "quality" | "balanced" | "light" | "battery";
  /** Ancien : profil graphique des scènes 3D (lu par `presetOf` tant que `perfPreset` manque). */
  graphicsProfile?: "auto" | "quality" | "deck" | "battery";
  /** Ancien : mode performance de l'interface (lu par `presetOf` tant que `perfPreset` manque). */
  performanceMode?: "auto" | "on" | "off";
  /** Scènes 3D (`services/render3d.ts`) : `off` = vue en jaquettes partout ; absent : automatique. */
  threeD?: "auto" | "on" | "off";
  /** Clips : qualité de l'image (480p 30 i/s, 720p 30 i/s, 1080p 60 i/s, 1440p 60 i/s). */
  clipQuality?: "low" | "medium" | "high" | "max";
  /** Clips : durée gardée, 5 secondes à 2 minutes. */
  clipSeconds?: number;
  /** Clips : son de Windows (jeu compris). */
  clipSystemAudio?: boolean;
  /** Clips : micro par défaut de Windows. */
  clipMicrophone?: boolean;
  /** Clips : volumes dans le mélange (0 à 2), pistes séparées (réglables dans iClips). */
  clipSystemVolume?: number;
  clipMicVolume?: number;
  clipTracks?: boolean;
  /** Clips : mémoire tenue aussi hors des parties (bureau). Inutilisé depuis le retrait de l'overlay de capture (le menu en jeu ne s'ouvre qu'en partie). */
  clipEverywhere?: boolean;
  /** Clips : sortie écoutée et micro choisis (identifiants de Windows) ; absents : par défaut. */
  clipOutputDevice?: string | null;
  clipMicDevice?: string | null;
  /** Combinaison du menu en jeu au clavier (défaut « Alt+X ») ; coupée avec le menu en jeu (`ingameMenu`). */
  ingameKeys?: string;
  /** Music in the Box : combinaison du panneau (défaut « Alt+C »). */
  musicKeys?: string;
  /** Music in the Box : position du mini-lecteur, de 0 à 1 dans l'écran (défaut : bord droit, milieu). */
  musicPosition?: { x: number; y: number };
  /** Music in the Box : le lecteur reste affiché pendant le jeu (sinon il se ferme dès qu’on clique ailleurs). */
  musicStayOpen?: boolean;
  /** Music in the Box sur Android : éteint par l'utilisateur (Paramètres › Plugins, docs/ANDROID.md §38). */
  musicAndroidOff?: boolean;
  /** Music in the Box : mode réduit (une barre fine : pochette, titre, précédent / pause / suivant). */
  musicCompact?: boolean;
  /** Music in the Box : écran où la carte a été posée (nom Windows) ; absent : l’écran principal. */
  musicMonitor?: string;
  /**
   * Bouton de validation de la manette : auto (le bouton marqué A), inversé (le bouton marqué B), ou
   * une position imposée (anciens réglages « en bas », « à droite »).
   */
  gamepadConfirm: "auto" | "swap" | "south" | "east";
  /**
   * Manette intégrée d'une console Android (docs/design/touches-manette.md §3.1) : son firmware envoie le
   * code A depuis le bouton marqué A (« label », défaut) ou depuis le bouton du bas (« position », réglage
   * « Xbox » d'AYN ou de Retroid sur des boutons imprimés à la Nintendo). Fixé par « Appuyez sur A ».
   */
  padCodes?: "label" | "position";
  /** iBox SmartConfig (valeurs absentes : défauts de `services/smartconfig`). */
  smartConfig?: Partial<SmartConfigPrefs>;
  /** Second écran des consoles Android (valeurs absentes : défauts de `components/second/model`). */
  secondScreen?: Partial<SecondScreenPrefs>;
  /** Android : ce qui est notifié pendant une partie (défauts : `services/androidNotify`). */
  androidIngame?: Partial<IngamePrefs>;
  /** Assistant Android : consoles cochées (dossiers de Roms, émulateurs proposés). */
  setupConsoles?: string[];
  /** Assistant Android : dossier où l'arborescence d'iBox a été créée (Roms, BIOS, Media, Saves). */
  setupRoot?: string;
  /** Recommandation d'émulateur par jeu : « Ne plus proposer » (clé du jeu → identifiant de la
   *  recommandation écartée). Durable, une nouvelle recommandation différente reste proposée. */
  recommendDismissed?: Record<string, string>;
  /** Jeux dont la pastille « ! » a déjà été vue : elle ne secoue plus. */
  recommendSeen?: string[];
  /** Consoles (PS5, Xbox Series) dont l'avertissement du premier lancement a été accepté. */
  nextgenWarned?: string[];
  /** Disposition des deux écrans choisie par jeu DS ou 3DS (identifiant du jeu → `domain/dualScreen.ts`). */
  screenLayouts?: Record<string, string>;
  /** Menu en jeu au bouton Guide d'une manette Xbox (par défaut : activé). */
  ingameMenu?: boolean;
  /** Android : carte d'explication des notifications déjà montrée (une seule fois). */
  notifyAsked?: boolean;

  set: <K extends keyof Omit<SettingsState, "set" | "toggleFavorite">>(
    key: K,
    value: SettingsState[K],
  ) => void;
  toggleFavorite: (gameId: string) => void;
}

/**
 * v5 : l'ambiance sonore remplace la musique des menus. On reprend le choix de l'utilisateur
 * (musique coupée : ambiance coupée) et son volume ; les anciens réglages de musique, playlist
 * comprise, sont retirés. S'applique aux réglages comme à ceux gardés par chaque profil.
 * v6 : une seule ambiance ; le choix de variante des versions d'essai est retiré.
 */
export function musicToAmbience(prefs: Record<string, unknown>): void {
  if (prefs.ambienceEnabled === undefined && typeof prefs.musicEnabled === "boolean") prefs.ambienceEnabled = prefs.musicEnabled;
  if (prefs.ambienceVolume === undefined && typeof prefs.musicVolume === "number") prefs.ambienceVolume = prefs.musicVolume;
  for (const key of ["musicEnabled", "musicVolume", "menuPlaylist", "menuShuffle", "ambienceVariant"]) delete prefs[key];
}

/**
 * v7, refonte des Paramètres : réglages retirés, avec ce qu'ils deviennent.
 * - Mode TV (`tvMode`) : c'était le mode Console, le plein écran et une interface à 130 %. Le
 *   mode Console reste choisi (il masque aussi le curseur immobile) et la taille d'avant revient.
 * - Taille des jaquettes (`gridDensity`) : faux doublon du recul de la grille (`coverZoom`) ;
 *   « Compacte » devient le premier recul, « Confortable » l'affichage d'origine.
 * - `homeRecent`, `homeFavorites` : repris depuis longtemps par `homeBlocks` (v3).
 * S'applique aux réglages comme à ceux gardés par chaque profil.
 */
export function retireSettingsV7(prefs: Record<string, unknown>): void {
  if (prefs.tvMode === true) {
    if (prefs.interactionMode === undefined || prefs.interactionMode === "auto") prefs.interactionMode = "console";
    if (typeof prefs.tvPrevScale === "number") prefs.uiScale = prefs.tvPrevScale;
  }
  if (prefs.gridDensity === "compact" && !prefs.coverZoom) prefs.coverZoom = 1;
  for (const key of ["tvMode", "tvPrevScale", "gridDensity", "homeRecent", "homeFavorites"]) delete prefs[key];
}

// Le projet s'appelait « Project Nest » : on reprend les réglages enregistrés sous l'ancien nom.
const LEGACY_KEY = "project-nest.settings";
if (typeof localStorage !== "undefined" && !localStorage.getItem("ibox.settings")) {
  const legacy = localStorage.getItem(LEGACY_KEY);
  if (legacy) {
    localStorage.setItem("ibox.settings", legacy);
    localStorage.removeItem(LEGACY_KEY);
  }
}

/**
 * v9 : deux écrans, le menu d'iBox passe en bas (décision du 09/12/2026, docs/ANDROID.md §21). La
 * fiche du jeu était le réglage par défaut avant que ce menu existe : elle le cède une fois.
 */
export function secondMenuToNav(o: Record<string, unknown>): void {
  const second = o.secondScreen as { menu?: string } | undefined;
  if (second?.menu === "game") o.secondScreen = { ...second, menu: "nav" };
}

/** v8 : l'overlay de capture est retiré ; sa combinaison ouvre maintenant le menu en jeu. */
export function overlayToIngame(o: Record<string, unknown>): void {
  if (typeof o.captureKeys === "string" && o.ingameKeys === undefined) o.ingameKeys = o.captureKeys;
  delete o.captureKeys;
  delete o.captureHotkey;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      setupDone: false,
      profiles: [{ id: "p1", name: "Joueur", avatar: null }],
      activeProfileId: "p1",
      askProfileOnStart: true,
      keepInTray: true,
      hideOnLaunch: true,
      profileName: "Joueur",
      profileAvatar: null,
      soundEnabled: true,
      soundVolume: 0.6,
      ambienceEnabled: true,
      ambienceVolume: 0.5,
      theme: "system",
      fullscreen: true,
      motion: "system",
      launchAnimation: true,
      preferredRegion: "PAL",
      libraryView: "shelf",
      coverZoom: 0,
      animatedBackground: true,
      consoleFrames: false,
      appTheme: "ibox",
      uiScale: 1,
      clock12h: false,
      homeBlocks: DEFAULT_BLOCKS,
      confirmQuit: true,
      notificationsEnabled: true,
      backgroundStyle: "ambient",
      customBackground: null,
      librarySort: "alpha",
      favorites: ["demo-lumen-grove", "demo-starfall-bakery"],
      showDemoGames: false,
      metadataProviders: { libretro: true, steamgriddb: true, gametdb: true, "libretro-db": true, launchbox: true, screenscraper: true },
      autoFetchMetadata: true,
      gamepadConfirm: "auto",
      pcConnectors: { steam: true },
      steamFamily: true,

      set: (key, value) => set({ [key]: value } as Partial<SettingsState>),
      toggleFavorite: (gameId) =>
        set((s) => ({
          favorites: s.favorites.includes(gameId)
            ? s.favorites.filter((id) => id !== gameId)
            : [...s.favorites, gameId],
        })),
    }),
    {
      name: "ibox.settings",
      version: 9,
      migrate: (persisted) => {
        const saved = persisted as Partial<SettingsState> & { igdbAvatars?: boolean; homeRecent?: boolean; homeFavorites?: boolean };
        // v3 : sections de l'accueil ordonnées (reprend les anciens interrupteurs)
        if (!saved.homeBlocks) {
          saved.homeBlocks = DEFAULT_BLOCKS.map((b) => ({
            ...b,
            visible: b.id === "recent" ? saved.homeRecent !== false : b.id === "favorites" ? saved.homeFavorites !== false : true,
          }));
        }
        // v4 : profils, assistant de configuration, arrière-plan. Une installation
        // déjà configurée ne revoit pas l'assistant ; son profil devient le premier.
        if (saved.setupDone === undefined) saved.setupDone = true;
        // installation existante : elle reste en français
        if (!saved.language) saved.language = "fr";
        if (!saved.profiles || saved.profiles.length === 0) {
          saved.profiles = [
            {
              id: "p1",
              name: saved.profileName ?? "Joueur",
              avatar: saved.profileAvatar ?? null,
              accent: saved.profileAccent,
              bio: saved.profileBio,
              banner: saved.profileBanner,
              bannerImage: saved.profileBannerImage,
              bannerPosition: saved.profileBannerPosition,
              badge: saved.profileBadge,
              platform: saved.profilePlatform,
              game: saved.profileGame,
            },
          ];
          saved.activeProfileId = "p1";
        }
        // v5 et v6 : la musique des menus devient l'ambiance sonore, sans variante
        musicToAmbience(saved as Record<string, unknown>);
        for (const p of saved.profiles ?? []) if (p.prefs) musicToAmbience(p.prefs as Record<string, unknown>);
        // v7 : refonte des Paramètres (mode TV, taille des jaquettes, anciens interrupteurs de l'accueil)
        retireSettingsV7(saved as Record<string, unknown>);
        for (const p of saved.profiles ?? []) if (p.prefs) retireSettingsV7(p.prefs as Record<string, unknown>);
        // v8 : un seul overlay en jeu, le menu en jeu ; le raccourci de l'overlay de capture devient le sien
        overlayToIngame(saved as Record<string, unknown>);
        for (const p of saved.profiles ?? []) if (p.prefs) overlayToIngame(p.prefs as Record<string, unknown>);
        // v9 : deux écrans, menu en bas (une fois, à la place de l'ancienne fiche par défaut)
        secondMenuToNav(saved as Record<string, unknown>);
        for (const p of saved.profiles ?? []) if (p.prefs) secondMenuToNav(p.prefs as Record<string, unknown>);
        const { igdbAvatars: _removed, ...profile } = saved;
        const retired = (avatar: unknown) => (avatar as { type?: string } | null)?.type === "igdb";
        if (retired(profile.profileAvatar)) profile.profileAvatar = null;
        if (profile.avatarFavorites) profile.avatarFavorites = profile.avatarFavorites.filter((avatar) => !retired(avatar));
        return profile;
      },
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
