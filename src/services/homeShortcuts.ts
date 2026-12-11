/**
 * Cases Application et Système de l'accueil (Android, docs/ANDROID.md §25) : ce qu'elles ouvrent.
 *
 * Chaque raccourci est une suite d'étapes essayées dans l'ordre par le natif (`android_shortcut_open`,
 * `AppsPlugin.openSteps`) : la première qui ouvre quelque chose gagne. Ainsi Discord ouvre
 * l'application, sinon sa page du Play Store ; « Jouer au PC » ouvre les PC de l'utilisateur dans iBox
 * (Consoles › PC, §31), Moonlight et Steam Link à l'appui long. La table est ici (pure, testée) ; le natif ne connaît que des étapes
 * vérifiées (`src-tauri/src/android_apps/shortcuts.rs`).
 *
 * Hors Android (aperçu du navigateur, version d'essai sur PC), l'ouverture est simulée : une
 * notification dit ce qui se serait ouvert.
 */
import { isTauri } from "./native";
import { notify } from "./notifications";
import type { SystemTileId, Tile } from "./homeTiles";
import { OPEN_MUSIC, androidMusic } from "./musicAndroid";

/** Une étape : ouvrir une application, une page de réglages, une catégorie d'applications… */
export type ShortcutStep =
  | { kind: "app"; value: string } // application (nom du paquet), par son intent de lancement
  | { kind: "settings"; value: SettingsPanel } // page ou panneau des Paramètres d'Android
  | { kind: "category"; value: AppCategory } // application par défaut d'une catégorie (navigateur, galerie…)
  | { kind: "web"; value: string } // adresse https, dans le navigateur
  | { kind: "market"; value: string } // page d'une application dans le Play Store (ou sur le web)
  | { kind: "folder"; value: string } // dossier, dans l'application Fichiers d'Android
  | { kind: "maker"; value: "" }; // réglages du fabricant (AYN, Retroid, Anbernic), trouvés par le natif

export type SettingsPanel =
  | "main" | "wifi" | "bluetooth" | "storage" | "battery" | "display" | "sound" | "airplane" | "brightness"
  | "panelWifi" | "panelVolume" | "panelInternet";
export type AppCategory = "browser" | "gallery" | "files" | "music" | "market";

export const SETTINGS_PANELS: readonly SettingsPanel[] = ["main", "wifi", "bluetooth", "storage", "battery", "display", "sound", "airplane", "brightness", "panelWifi", "panelVolume", "panelInternet"];
export const APP_CATEGORIES: readonly AppCategory[] = ["browser", "gallery", "files", "music", "market"];

/** Paquets connus. */
export const PKG = {
  discord: "com.discord",
  moonlight: "com.limelight",
  steamLink: "com.valvesoftware.steamlink",
  playStore: "com.android.vending",
  vlc: "org.videolan.vlc",
  mxPlayer: "com.mxtech.videoplayer.ad",
  youtube: "com.google.android.youtube",
  photos: "com.google.android.apps.photos",
  files: "com.google.android.documentsui",
  filesAosp: "com.android.documentsui",
  chrome: "com.android.chrome",
} as const;

/** Un choix de l'appui long (Paramètres : Wi-Fi, Bluetooth… ; Jouer au PC : Moonlight, Steam Link). */
export interface ShortcutChoice {
  label: string;
  steps: ShortcutStep[];
  /** Application à proposer seulement si elle est installée. */
  needs?: string;
}

export interface SystemShortcut {
  label: string;
  /** Petit texte sous le nom, dans la liste d'ajout. */
  hint: string;
  steps: ShortcutStep[];
  /** Appui long : autres pages. */
  more?: ShortcutChoice[];
  /** Ouvre une fenêtre d'iBox au lieu d'une autre application (réglages rapides). */
  panel?: boolean;
  /** Ouvre un écran d'iBox au lieu d'une autre application (`mypc` : Consoles › PC, docs/ANDROID.md §31). */
  screen?: "mypc";
}

/** Dossier « iBox » de l'appareil : le dossier commun des dossiers de jeux (pure). */
export function commonFolder(paths: string[]): string | undefined {
  const parts = paths.filter(Boolean).map((p) => p.replace(/\\/g, "/").replace(/\/+$/, "").split("/"));
  if (!parts.length) return undefined;
  const first = parts[0];
  let n = first.length;
  for (const p of parts.slice(1)) {
    let i = 0;
    while (i < n && i < p.length && p[i] === first[i]) i++;
    n = i;
  }
  const common = first.slice(0, n).join("/");
  // la racine d'un volume seule (« /storage/emulated/0 » coupé trop court) n'apprend rien : on garde le premier dossier
  return common.split("/").filter(Boolean).length >= 3 ? common : first.join("/");
}

/** Table des raccourcis (pure) ; `folder` : dossier des jeux pour la case Fichiers. */
export function systemShortcut(id: SystemTileId, folder?: string): SystemShortcut {
  switch (id) {
    case "discord":
      return { label: "Discord", hint: "L'application, ou sa page pour l'installer", steps: [{ kind: "app", value: PKG.discord }, { kind: "market", value: PKG.discord }] };
    case "browser":
      return { label: "Navigateur", hint: "Le navigateur par défaut", steps: [{ kind: "category", value: "browser" }, { kind: "app", value: PKG.chrome }, { kind: "web", value: "https://www.google.com" }] };
    case "settings":
      return {
        label: "Paramètres", hint: "Les Paramètres d'Android ; appui long : Wi-Fi, Bluetooth…",
        steps: [{ kind: "settings", value: "main" }],
        more: [
          { label: "Wi-Fi", steps: [{ kind: "settings", value: "wifi" }] },
          { label: "Bluetooth", steps: [{ kind: "settings", value: "bluetooth" }] },
          { label: "Stockage", steps: [{ kind: "settings", value: "storage" }] },
          { label: "Batterie", steps: [{ kind: "settings", value: "battery" }] },
          { label: "Affichage", steps: [{ kind: "settings", value: "display" }] },
        ],
      };
    case "quick":
      return { label: "Réglages rapides", hint: "Wi-Fi, son, luminosité, batterie, mode avion", steps: [], panel: true };
    case "maker":
      return { label: "Réglages de la console", hint: "Les réglages du fabricant (AYN, Retroid, Anbernic)", steps: [{ kind: "maker", value: "" }] };
    case "music":
      return { label: "Music in the Box", hint: "Votre musique pendant que vous jouez", steps: [] };
    case "gallery":
      return { label: "Galerie", hint: "Photos et captures d'écran", steps: [{ kind: "category", value: "gallery" }, { kind: "app", value: PKG.photos }] };
    case "files":
      return {
        label: "Fichiers", hint: "Le dossier de vos jeux",
        steps: [...(folder ? [{ kind: "folder" as const, value: folder }] : []), { kind: "category", value: "files" }, { kind: "app", value: PKG.files }, { kind: "app", value: PKG.filesAosp }],
      };
    case "video":
      return {
        label: "Vidéo", hint: "VLC, MX Player ou YouTube",
        steps: [{ kind: "app", value: PKG.vlc }, { kind: "app", value: PKG.mxPlayer }, { kind: "app", value: PKG.youtube }, { kind: "category", value: "gallery" }],
        more: [
          { label: "VLC", steps: [{ kind: "app", value: PKG.vlc }], needs: PKG.vlc },
          { label: "MX Player", steps: [{ kind: "app", value: PKG.mxPlayer }], needs: PKG.mxPlayer },
          { label: "YouTube", steps: [{ kind: "app", value: PKG.youtube }], needs: PKG.youtube },
        ],
      };
    case "pcStream":
      return {
        label: "Jouer au PC", hint: "Vos PC avec iBox ; appui long : Moonlight, Steam Link",
        steps: [],
        screen: "mypc",
        more: [
          { label: "Moonlight", steps: [{ kind: "app", value: PKG.moonlight }, { kind: "market", value: PKG.moonlight }] },
          { label: "Steam Link", steps: [{ kind: "app", value: PKG.steamLink }, { kind: "market", value: PKG.steamLink }] },
        ],
      };
    case "store":
      return { label: "Boutique", hint: "Le Play Store", steps: [{ kind: "app", value: PKG.playStore }, { kind: "category", value: "market" }] };
  }
}

/** Étapes d'une case Application : l'application, sinon sa page dans le Play Store. */
export const appSteps = (pkg: string): ShortcutStep[] => [{ kind: "app", value: pkg }, { kind: "market", value: pkg }];

/** Nom d'une case Application ou Système. */
export function shortcutLabel(tile: Pick<Tile, "type" | "config">): string {
  if (tile.type === "system" && tile.config?.system) return systemShortcut(tile.config.system).label;
  return tile.config?.label ?? tile.config?.pkg ?? pcAppName(tile.config?.path) ?? "Application";
}

// ——— natif ———

/** Ce que le natif a trouvé : applications installées parmi celles demandées, réglages du fabricant. */
export interface ShortcutProbe {
  installed: string[];
  maker: { label: string } | null;
  /** Music in the Box existe sur l'appareil (Android : `ANDROID_MUSIC`, docs/ANDROID.md §30). */
  music: boolean;
}

export interface QuickState {
  /** Wi-Fi allumé (`null` : inconnu). */
  wifi: boolean | null;
  /** Nom du réseau, quand Android le donne. */
  network: string | null;
  volume: number;
  volumeMax: number;
  /** Luminosité de l'écran, de 0 à 255. */
  brightness: number;
  /** iBox peut changer la luminosité (autorisation « Modifier les paramètres système »). */
  canWriteBrightness: boolean;
  battery: number | null;
  charging: boolean;
  airplane: boolean;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new Error(typeof e === "string" ? e : e instanceof Error ? e.message : "Erreur inattendue.");
  }
}

/** Paquets connus à demander au natif (Moonlight, Discord…). */
export const PROBED: string[] = [...new Set(Object.values(PKG))];

/** Aperçu du navigateur : une Thor où Discord, Moonlight et VLC sont installés. */
const PREVIEW_PROBE: ShortcutProbe = { installed: [PKG.discord, PKG.moonlight, PKG.vlc, PKG.playStore, PKG.photos, PKG.files], maker: { label: "Réglages AYN" }, music: false };
let previewQuick: QuickState = { wifi: true, network: "Maison", volume: 9, volumeMax: 15, brightness: 160, canWriteBrightness: true, battery: 82, charging: false, airplane: false };

export async function probeShortcuts(packages: string[] = PROBED): Promise<ShortcutProbe> {
  if (!isTauri()) return PREVIEW_PROBE;
  // Music in the Box est intégré à iBox sur Android (docs/ANDROID.md §30), Rust n'en sait rien
  return call<ShortcutProbe>("android_shortcut_probe", { packages }).then((p) => ({ ...p, music: androidMusic() }));
}

/** Ouvre la première étape possible ; renvoie l'étape ouverte (`null` : aucune). */
export async function openSteps(steps: ShortcutStep[], label: string): Promise<ShortcutStep | null> {
  if (!steps.length) return null;
  if (!isTauri()) {
    notify({ icon: "apps", tone: "info", title: `Aperçu : ${label}`, body: describe(steps[0]) });
    return steps[0];
  }
  const { opened } = await call<{ opened: number | null }>("android_shortcut_open", { steps });
  const step = opened === null || opened === undefined ? null : steps[opened] ?? null;
  if (import.meta.env.VITE_IBOX_ESSAI === "1" && step) notify({ icon: "apps", tone: "info", title: `Version d'essai : ${label}`, body: describe(step) });
  return step;
}

/** Ce qu'une étape ouvrirait (simulation, messages). */
export function describe(step: ShortcutStep): string {
  switch (step.kind) {
    case "app": return `Ouvrirait l'application ${step.value}.`;
    case "settings": return `Ouvrirait les Paramètres d'Android (${step.value}).`;
    case "category": return `Ouvrirait l'application par défaut (${step.value}).`;
    case "web": return `Ouvrirait ${step.value}.`;
    case "market": return `Ouvrirait la page de ${step.value} dans le Play Store.`;
    case "folder": return `Ouvrirait le dossier ${step.value} dans Fichiers.`;
    case "maker": return "Ouvrirait les réglages du fabricant.";
  }
}

/**
 * Ouvre une case Application ou Système. Le retour dans iBox est celui d'Android (Retour, ou
 * l'accueil puis iBox) : rien à suivre, aucune partie ne commence. `quick` : le panneau d'iBox.
 */
export async function openShortcutTile(tile: Pick<Tile, "type" | "config">, folder?: string): Promise<void> {
  const label = shortcutLabel(tile);
  if (tile.type === "system" && tile.config?.system === "quick") {
    window.dispatchEvent(new Event(OPEN_QUICK));
    return;
  }
  if (tile.type === "system" && tile.config?.system === "music") {
    window.dispatchEvent(new Event(OPEN_MUSIC));
    return;
  }
  // Jouer au PC : les PC de l'utilisateur dans iBox (Moonlight et Steam Link à l'appui long)
  if (tile.type === "system" && tile.config?.system && systemShortcut(tile.config.system).screen === "mypc") {
    const { useNav } = await import("@/app/navigation");
    useNav.getState().go({ name: "platform", platformId: "pc" });
    return;
  }
  // logiciel du PC (raccourci du menu Démarrer, application du bureau Linux)
  if (tile.type === "app" && tile.config?.path) {
    if (!isTauri()) { notify({ icon: "apps", tone: "info", title: `Aperçu : ${label}`, body: `Ouvrirait ${tile.config.path}.` }); return; }
    await call("pc_app_open", { path: tile.config.path }).catch((e) => notify({ icon: "alert", tone: "warn", title: label, body: e instanceof Error ? e.message : String(e) }));
    return;
  }
  const steps = tile.type === "app" && tile.config?.pkg ? appSteps(tile.config.pkg) : tile.config?.system ? systemShortcut(tile.config.system, folder).steps : [];
  try {
    const step = await openSteps(steps, label);
    if (!step) notify({ icon: "alert", tone: "warn", title: label, body: "Rien sur cet appareil ne peut ouvrir ce raccourci." });
    else if (step.kind === "market" && isTauri()) notify({ icon: "store", tone: "info", title: label, body: "Pas encore installée : sa page s'ouvre dans le Play Store." });
  } catch (e) {
    notify({ icon: "alert", tone: "warn", title: label, body: e instanceof Error ? e.message : String(e) });
  }
}

/** Dossier des jeux (case Fichiers) : le dossier commun des dossiers de la bibliothèque. */
export async function gamesFolder(): Promise<string | undefined> {
  const { useLibrary } = await import("./library");
  return commonFolder(useLibrary.getState().folders.filter((f) => f.enabled && !f.single).map((f) => f.path));
}

/** Ouvre une case (Fichiers : sur le dossier des jeux). */
export function openTile(tile: Pick<Tile, "type" | "config">): void {
  void gamesFolder().then((folder) => openShortcutTile(tile, folder));
}

/** Appui long (ou Y) sur une case : la fenêtre de ses autres choix (`ShortcutHost`). */
export function askMore(tile: Pick<Tile, "type" | "config">): void {
  window.dispatchEvent(new CustomEvent(SHORTCUT_MORE, { detail: tile }));
}

/** Événement de `window` : ouvre le panneau des réglages rapides (`QuickSettings`). */
export const OPEN_QUICK = "ibox:quick-settings";
/** Événement de `window` : appui long sur une case (`detail` : la case), choix de l'appui long. */
export const SHORTCUT_MORE = "ibox:shortcut-more";

export async function quickState(): Promise<QuickState> {
  if (!isTauri()) return previewQuick;
  return call<QuickState>("android_quick_state");
}

/**
 * Règle le son (pas de 0 à `volumeMax`), la luminosité (0 à 255), la luminosité automatique (0 / 1)
 * ou la veille de l'écran (ms, onglet Console des Paramètres).
 */
export async function quickSet(what: "volume" | "brightness" | "brightnessAuto" | "screenTimeout", value: number): Promise<QuickState> {
  if (!isTauri()) {
    previewQuick = { ...previewQuick, [what]: Math.round(value) };
    return previewQuick;
  }
  return call<QuickState>("android_quick_set", { what, value: Math.round(value) });
}

/** Icône réelle d'une application (PNG en data URL), gardée le temps de la session. */
const icons = new Map<string, Promise<string | null>>();
export function appIcon(pkg: string): Promise<string | null> {
  let p = icons.get(pkg);
  if (!p) {
    p = isTauri()
      ? call<{ icon: string | null }>("android_app_icon", { packageName: pkg }).then((r) => (r.icon ? `data:image/png;base64,${r.icon}` : null)).catch(() => null)
      : Promise.resolve(null);
    icons.set(pkg, p);
  }
  return p;
}

/** Applications qu'on peut mettre en case (aperçu du navigateur : quelques exemples). */
export interface InstalledApp { packageName: string; label: string; game: boolean }
export async function installedApps(): Promise<InstalledApp[]> {
  if (!isTauri()) {
    return [
      { packageName: "com.discord", label: "Discord", game: false },
      { packageName: "com.limelight", label: "Moonlight", game: false },
      { packageName: "org.videolan.vlc", label: "VLC", game: false },
      { packageName: "com.spotify.music", label: "Spotify", game: false },
      { packageName: "com.essai.notes", label: "Bloc-notes", game: false },
    ];
  }
  const { androidAppsApi } = await import("./androidApps");
  const list = await androidAppsApi.list();
  return list.map((a) => ({ packageName: a.packageName, label: a.label, game: a.game })).sort((a, b) => a.label.localeCompare(b.label));
}

// ——— logiciels du PC (cases Application sur Windows et Linux) ———

/** Nom d'un logiciel d'après son chemin (`…\Discord.lnk` → Discord). */
export function pcAppName(path: string | undefined): string | undefined {
  const file = path?.split(/[\\/]/).pop();
  return file?.replace(/\.(lnk|url|exe|desktop|appimage)$/i, "") || undefined;
}

export interface PcApp { path: string; label: string }

/** Logiciels du PC : raccourcis du menu Démarrer (Windows), applications du bureau (Linux). */
export async function pcApps(): Promise<PcApp[]> {
  if (!isTauri()) {
    const menu = "C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\";
    return ["Discord", "Google Chrome", "Spotify", "OBS Studio"].map((label) => ({ path: `${menu}${label}.lnk`, label }));
  }
  return call<PcApp[]>("pc_apps_list");
}
