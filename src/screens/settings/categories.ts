import type { Tone } from "@/components/ui/Button";
import type { IconName } from "@/components/ui/Icon";
import type { Capabilities, Capability } from "@/services/capabilities";

/**
 * Paramètres, à trois niveaux : quatre onglets (Vous, Affichage, Jeux, Système), chacun ouvre
 * ses pages en tuiles, et une tuile ouvre sa page. Données seules (aucun composant) : l'écran des
 * Paramètres, la recherche universelle, l'accueil XMB et tous les liens « Ouvrir les paramètres »
 * partagent la même liste, et un identifiant inconnu ne compile pas.
 */
export type SettingsTabId = "you" | "display" | "games" | "console" | "system";

export type SettingsCategoryId =
  | "profile" | "inetbox" | "services" | "notifications"
  | "theme" | "backgrounds" | "home" | "covers" | "screen" | "sound"
  | "sources" | "library" | "consoles" | "smartconfig" | "images" | "manuals"
  | "wifi" | "bluetooth" | "deviceScreen" | "battery" | "launcher" | "device"
  | "controls" | "ingame" | "remoteplay" | "plugins" | "language" | "startup" | "storage" | "help";

export interface SettingsTab {
  id: SettingsTabId;
  label: string;
  hint: string;
  icon: IconName;
  /** Onglet absent sans cette capacité (onglet Console : Android seulement). */
  needs?: Capability;
}

export interface SettingsCategory {
  id: SettingsCategoryId;
  tab: SettingsTabId;
  label: string;
  hint: string;
  icon: IconName;
  /** couleur vive de l'icône (code couleur commun, voir tokens.css) */
  hue: Tone;
  /** Mots que l'on tape pour trouver cette page dans la recherche (en plus du nom et de l'indication). */
  keywords: string;
  /** Page absente sans cette capacité (Android, voir `services/capabilities.ts`). */
  needs?: Capability;
  /** Indication propre à Android, quand celle du bureau cite ce qui n'y existe pas. */
  hintAndroid?: string;
}

export const SETTINGS_TABS: SettingsTab[] = [
  { id: "you", label: "Vous", hint: "Profil, comptes et notifications", icon: "user" },
  { id: "display", label: "Affichage", hint: "Thème, fonds, écran et son", icon: "sparkle" },
  { id: "games", label: "Jeux", hint: "Bibliothèque, consoles et données", icon: "disc" },
  { id: "console", label: "Console", hint: "", icon: "handheld", needs: "consoleSettings" },
  { id: "system", label: "Système", hint: "Manette, en jeu, démarrage et aide", icon: "gear" },
];

export const SETTINGS_CATEGORIES: SettingsCategory[] = [
  // Vous
  { id: "profile", tab: "you", label: "Profil et joueurs", hint: "Votre carte de joueur et les joueurs de ce PC", hintAndroid: "Votre carte de joueur et les joueurs de cet appareil", icon: "user", hue: "pink", keywords: "avatar pseudo photo statistiques temps de jeu qui joue démarrage" },
  { id: "inetbox", tab: "you", label: "iNetbox et amis", hint: "Compte en ligne, amis et joueurs bloqués", icon: "globe", hue: "purple", keywords: "connexion mot de passe en ligne confidentialité" },
  { id: "services", tab: "you", label: "Services connectés", hint: "Vos comptes et clés : RetroAchievements, Steam, iiDB…", icon: "key", hue: "teal", keywords: "clé API RetroAchievements Steam SteamGridDB iiDB ScreenScraper GIPHY Discord succès Google Drive sauvegardes" },
  { id: "notifications", tab: "you", label: "Notifications", hint: "Ce qu'iBox vous annonce", icon: "clock", hue: "yellow", keywords: "alertes amis téléchargements historique SmartConfig ne pas déranger silence pop-ups" },
  // Affichage
  { id: "theme", tab: "display", label: "Thème et couleurs", hint: "Mode clair ou sombre, pack de thème, palette", icon: "sparkle", hue: "purple", keywords: "thème sombre clair palette pack couleurs" },
  { id: "backgrounds", tab: "display", label: "Fonds d'écran", hint: "Fond général et fond de l'accueil", icon: "front", hue: "blue", keywords: "fond image illustration visibilité animé transparent" },
  { id: "home", tab: "display", label: "Écran d'accueil", hint: "Cases, Ma collection et stickers", icon: "home", hue: "yellow", keywords: "accueil cases blocs vitrine collection stickers" },
  { id: "covers", tab: "display", label: "Jaquettes et icônes", hint: "Cadres de console et icônes des consoles", icon: "grid", hue: "green", keywords: "cadre jaquettes icônes consoles" },
  { id: "screen", tab: "display", label: "Écran et performances", hint: "Taille, plein écran, 3D et animations", icon: "chip", hue: "orange", keywords: "taille télévision TV plein écran performances 3D étagère boîtiers animations second écran double écran" },
  { id: "sound", tab: "display", label: "Son", hint: "Ambiance, effets et jingles", icon: "sound", hue: "pink", keywords: "volume jingles audio bruitages ambiance musique" },
  // Jeux
  { id: "sources", tab: "games", label: "Sources de jeux", hint: "Dossiers de jeux et boutiques PC", hintAndroid: "Dossiers de jeux", icon: "folder", hue: "green", keywords: "dossiers scan actualiser roms démonstration Steam Epic GOG boutiques" },
  { id: "library", tab: "games", label: "Bibliothèque", hint: "Région, doublons et jeux masqués", icon: "shelf", hue: "blue", keywords: "région doublons versions masqués" },
  { id: "consoles", tab: "games", label: "Consoles et émulateurs", hint: "Émulateur, lancement et sauvegardes de chaque console", icon: "gamepad", hue: "red", keywords: "émulateurs arguments Dolphin RetroArch consoles affichées masquer" },
  { id: "smartconfig", tab: "games", label: "SmartConfig", hint: "Réglages d'émulateurs adaptés à votre PC", hintAndroid: "Réglages d'émulateurs adaptés à votre appareil", icon: "tune", hue: "orange", keywords: "optimisation performances EmuReady", needs: "smartConfig" },
  { id: "images", tab: "games", label: "Jaquettes et informations", hint: "Sources d'images et illustrations des consoles", icon: "front", hue: "blue", keywords: "SteamGridDB métadonnées couvertures iiDB illustrations cache" },
  { id: "manuals", tab: "games", label: "Manuels", hint: "Carnets des jeux et leurs sources", icon: "manual", hue: "yellow", keywords: "notices livrets PDF" },
  // Console (Android seulement, docs/ANDROID.md §51 ; contenu : ConsolePage.tsx)
  { id: "wifi", tab: "console", label: "Wi-Fi", hint: "", icon: "wifi", hue: "blue", keywords: "réseau internet connexion signal avion hors ligne point d'accès", needs: "consoleSettings" },
  { id: "bluetooth", tab: "console", label: "Bluetooth", hint: "", icon: "bluetooth", hue: "blue", keywords: "appairer associer manette casque écouteurs enceinte sans fil", needs: "consoleSettings" },
  { id: "deviceScreen", tab: "console", label: "Écran et son", hint: "", icon: "brightness", hue: "yellow", keywords: "luminosité automatique veille mise en veille extinction écran volume son lumières LED RGB sticks couleur", needs: "consoleSettings" },
  { id: "battery", tab: "console", label: "Batterie", hint: "", icon: "battery", hue: "green", keywords: "charge autonomie économiseur énergie température mode performance ventilateur", needs: "consoleSettings" },
  { id: "launcher", tab: "console", label: "Lanceur", hint: "", icon: "home", hue: "orange", keywords: "démarrage accueil lanceur launcher applications apps Android paramètres", needs: "consoleSettings" },
  { id: "device", tab: "console", label: "Appareil", hint: "", icon: "chip", hue: "purple", keywords: "date heure fuseau langue du système ne pas déranger mise à jour système AYN Retroid Anbernic à propos modèle", needs: "consoleSettings" },
  // Système
  { id: "controls", tab: "system", label: "Manette", hint: "Utilisation, boutons et raccourcis", icon: "gamepad", hue: "green", keywords: "commandes touches clavier Xbox PlayStation interaction console bureau raccourci" },
  { id: "ingame", tab: "system", label: "En jeu", hint: "Overlay, clips et panneau des performances", hintAndroid: "Notifications pendant les parties, panneau des performances", icon: "play", hue: "red", keywords: "overlay capture clips vidéo enregistrement performances images par seconde" },
  { id: "remoteplay", tab: "system", label: "Remote Play", hint: "Jouer à distance avec vos amis", icon: "play", hue: "blue", keywords: "streaming inviter diagnostic", needs: "remotePlay" },
  { id: "plugins", tab: "system", label: "Plugins", hint: "Extensions signées : installer, activer, mettre à jour", icon: "sparkle", hue: "purple", hintAndroid: "Music in the Box : marche, réglages et ouverture", keywords: "Music in the Box extensions musique YouTube Music", needs: "plugins" },
  { id: "language", tab: "system", label: "Langue et heure", hint: "Langue de l'interface et format de l'heure", icon: "globe", hue: "teal", keywords: "langue anglais français heure horloge 12 24" },
  { id: "startup", tab: "system", label: "Démarrage et mises à jour", hint: "Lancer avec Windows, arrière-plan, version", hintAndroid: "Quitter, mises à jour", icon: "power", hue: "orange", keywords: "démarrage Windows arrière-plan zone de notification quitter mise à jour version Steam" },
  { id: "storage", tab: "system", label: "Stockage et sauvegardes", hint: "Emplacement des fichiers, sauvegardes d'iBox et des jeux", icon: "database", hue: "green", keywords: "emplacement dossier disque stockage déplacer sauvegardes restaurer saves copies Google Drive synchronisation" },
  { id: "help", tab: "system", label: "Aide et à propos", hint: "Rapport de problème, assistant, version", icon: "sparkle", hue: "pink", keywords: "aide rapport de problème diagnostic assistant à propos mentions légales soutenir" },
];

/**
 * Anciens identifiants (avant la refonte des Paramètres) : liens gardés dans l'historique des
 * notifications, liens externes. Chacun ouvre la page qui a repris son contenu.
 */
const LEGACY: Record<string, SettingsCategoryId> = {
  display: "theme",
  secondscreen: "screen",
  pc: "sources",
  system: "help",
};

/** Onglets présents sur l'appareil, dans l'ordre. */
export const visibleSettingsTabs = (caps: Capabilities): SettingsTab[] => SETTINGS_TABS.filter((t) => !t.needs || caps[t.needs]);

/** Catégories présentes sur l'appareil, dans l'ordre (avec leur indication pour l'appareil). */
export const visibleSettingsCategories = (caps: Capabilities): SettingsCategory[] =>
  SETTINGS_CATEGORIES.filter((c) => !c.needs || caps[c.needs]).map((c) => (c.hintAndroid && !caps.desktopWindow ? { ...c, hint: c.hintAndroid } : c));

export const isSettingsCategory = (id: unknown): id is SettingsCategoryId => SETTINGS_CATEGORIES.some((c) => c.id === id);

/** Identifiant de page, actuel ou ancien (voir `LEGACY`), ramené à une page existante. */
export const resolveSettingsCategory = (id: unknown): SettingsCategoryId | undefined =>
  isSettingsCategory(id) ? id : typeof id === "string" && id in LEGACY ? LEGACY[id] : undefined;

export const tabOf = (id: SettingsCategoryId): SettingsTabId => SETTINGS_CATEGORIES.find((c) => c.id === id)!.tab;
