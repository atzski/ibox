/**
 * Partage de l'accueil, côté application : lit l'accueil affiché dans les réglages, les collections
 * et la bibliothèque pour l'exporter, et applique un fichier reçu (collections créées, images
 * copiées par `home_share.rs`, disposition et fond posés). Le format et ses règles sont dans
 * `homeShare.ts`. Rien ne passe par un serveur : un fichier, d'un dossier du PC à un autre.
 */
import { useCollections, useCollectionStyles } from "./extras";
import {
  HOME_SHARE_EXT, buildShare, lightShare, sharedGames, importedBackground, importedLayout, importedShelf, importedStyle, lookOf, missingArt, withArt, withoutArt, parseShare, planGameChoices, planImport,
  type GameChoicesPlan, type HomeBefore, type ImportPlan, type PlannedCollection, type ShareArt, type SharedGameChoice, type ShareLook,
} from "./homeShare";
import { manualOptions } from "./manuals";
import type { HomeLayout } from "./homeTiles";
import { tr } from "@/i18n";
import { useLibrary } from "./library";
import { isTauri } from "./native";
import { useSettings } from "./settings";
import { activatePack, refreshPacks, usePackLibrary } from "./themePack";
import { forgetWallpaper } from "./wallpaper";

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) throw new Error("Disponible dans l'application iBox.");
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new Error(typeof e === "string" ? e : e instanceof Error ? e.message : "Erreur inattendue.");
  }
}

/** Un fichier `.ibxhome` ouvert : où il est, ce qu'il donnera ici, et s'il apporte une image de fond. */
export interface OpenedHome {
  path: string;
  wallpaper: boolean;
  /** le fichier contient l'image des étagères de Ma collection */
  shelf: boolean;
  /** le fichier contient la musique des menus */
  music: boolean;
  plan: ImportPlan;
  /** images et manuels choisis à la main pour des jeux, joints au fichier */
  games?: GameChoicesPlan;
}

/** Ce que l'import remplace en plus de l'accueil (choisi dans la fenêtre d'import). */
export interface ApplyOptions {
  /** apparence et pack de thème */
  look: boolean;
  /** musique des menus */
  music: boolean;
}

/** Dossier des exports : celui choisi par le joueur, sinon `Documents/iBox/Home`. */
export async function shareFolder(): Promise<string> {
  return useSettings.getState().homeShareFolder || call<string>("home_share_folder");
}

/** Fait choisir un autre dossier d'export ; il est retenu pour les fois suivantes. */
export async function chooseShareFolder(current: string): Promise<string | null> {
  if (!isTauri()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({ directory: true, multiple: false, defaultPath: current || undefined, title: tr("Choisir le dossier des accueils exportés") });
  if (typeof picked !== "string") return null;
  useSettings.getState().set("homeShareFolder", picked);
  return picked;
}

/** L'accueil de ce PC tel qu'il part dans un fichier : sa description, ses images à joindre, son fond. */
function describeHome(layout: HomeLayout, name: string) {
  const s = useSettings.getState();
  const share = buildShare({
    name,
    author: s.profileName,
    now: Date.now(),
    layout,
    collections: useCollections.getState().list,
    styles: useCollectionStyles.getState().styles,
    games: useLibrary.getState().games,
    background: s.homeBackground,
    blur: s.homeBackgroundBlur,
    showcase: s.collectionStyle,
    shelf: s.collectionBackground,
    look: lookOf(s),
    pack: s.themePack ? { id: s.themePack, name: usePackLibrary.getState().packs.find((p) => p.id === s.themePack)?.manifest.name ?? s.themePack } : null,
    music: s.menuMusic ? { name: s.menuMusicName ?? undefined } : null,
  });
  return {
    name: share.name,
    manifest: JSON.stringify(share),
    art: share.collections.filter((c) => c.art.length).map((c) => ({ id: c.key, kinds: c.art })),
    wallpaper: share.background?.type === "file",
    shelf: share.shelf?.type === "file",
    music: s.menuMusic ?? null,
  };
}

/** L'accueil affiché, allégé pour le mur d'iBox Community : sa description et le nombre de jeux posés dessus. */
export function describeLightHome(layout: HomeLayout, name: string): { manifest: string; games: number } {
  const share = lightShare(JSON.parse(describeHome(layout, name).manifest));
  return { manifest: JSON.stringify(share), games: sharedGames(share).length };
}

/**
 * Écrit l'accueil affiché (`layout` : la disposition à l'écran, brouillon compris) ; renvoie le chemin du fichier.
 * `games` : joindre aussi les images et manuels choisis à la main pour chaque jeu.
 */
/** Accueil du mur d'iBox Community (description déjà reçue) écrit en `.ibxhome` puis ouvert comme un fichier. */
export async function openCommunityHome(id: string, manifest: string): Promise<OpenedHome> {
  return readHome(await call<string>("home_share_community", { id, manifest }));
}

export async function exportHome(layout: HomeLayout, name: string, folder: string, games = false): Promise<string> {
  return call<string>("home_share_export", { folder, ...describeHome(layout, name), games });
}

/** Ce que joindrait un export avec les choix des jeux. */
export interface GameChoicesSummary {
  games: number;
  images: number;
  manuals: number;
  /** octets des fichiers joints (images importées, PDF) */
  bytes: number;
}

export async function gameChoicesSummary(): Promise<GameChoicesSummary | null> {
  if (!isTauri()) return null;
  return call<GameChoicesSummary>("home_share_games_summary").catch(() => null);
}

/** Bilan de l'application des choix des jeux. */
export interface GameChoicesReport {
  games: number;
  images: number;
  manuals: number;
  /** gardés : l'utilisateur avait déjà fait son propre choix ici */
  kept: number;
  failed: number;
}

/**
 * Applique aux jeux retrouvés ici les images et manuels choisis joints au fichier. `replace` :
 * remplacer aussi ce que l'utilisateur a déjà choisi sur cet appareil. Téléchargements compris : peut être long.
 */
export async function applyGameChoices(opened: OpenedHome, replace: boolean): Promise<GameChoicesReport | null> {
  if (!opened.games?.targets.length) return null;
  const report = await call<GameChoicesReport>("home_share_apply_games", { path: opened.path, targets: opened.games.targets, replace, options: manualOptions() });
  await useLibrary.getState().reload().catch(() => undefined);
  return report;
}

/** Sauvegardes automatiques de l'accueil (une avant chaque import, les 5 dernières gardées) : leur dossier et leur nombre. */
export async function homeBackups(): Promise<{ folder: string; count: number }> {
  if (!isTauri()) return { folder: "", count: 0 };
  return call<{ folder: string; count: number }>("home_share_backups").catch(() => ({ folder: "", count: 0 }));
}

/** Date d'une sauvegarde, lisible dans un nom de fichier : « 2026-12-02 14h05m09 ». */
export function backupStamp(d: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}h${two(d.getMinutes())}m${two(d.getSeconds())}`;
}

export const revealExport = (path: string): Promise<void> => call<void>("home_share_reveal", { path });

/**
 * Fait choisir un fichier `.ibxhome` et le lit, sans rien changer encore. `null` : rien de choisi.
 * `from` : dossier où s'ouvre le sélecteur (les sauvegardes automatiques), sinon celui des exports.
 */
export async function openHome(from?: string): Promise<OpenedHome | null> {
  if (!isTauri()) throw new Error("Disponible dans l'application iBox.");
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({
    multiple: false,
    defaultPath: from || (await shareFolder().catch(() => "")) || undefined,
    title: tr("Choisir un accueil iBox"),
    filters: [{ name: tr("Accueil iBox"), extensions: [HOME_SHARE_EXT] }],
  });
  if (typeof picked !== "string") return null;
  return readHome(picked);
}

/** Lit un fichier `.ibxhome` connu (profil d'accueil gardé), sans rien changer. */
export async function readHome(picked: string): Promise<OpenedHome> {
  const file = await call<{ manifest: string; wallpaper: boolean; shelf?: boolean; music?: boolean; games?: { games: SharedGameChoice[] } | null }>("home_share_read", { path: picked });
  if (!usePackLibrary.getState().loaded) await refreshPacks().catch(() => undefined);
  const share = parseShare(file.manifest);
  // musique annoncée mais absente du fichier : on n'en parle pas
  if (share.music && !file.music) delete share.music;
  const plan = planImport(share, {
    games: useLibrary.getState().games,
    collections: useCollections.getState().list,
    styles: useCollectionStyles.getState().styles,
    packs: usePackLibrary.getState().packs.map((p) => ({ id: p.id, name: p.manifest.name })),
  });
  const choices = Array.isArray(file.games?.games) ? planGameChoices(file.games.games, useLibrary.getState().games) : undefined;
  return { path: picked, wallpaper: file.wallpaper, shelf: !!file.shelf, music: !!file.music, plan, games: choices?.total ? choices : undefined };
}

const ARTS: ShareArt[] = ["logo", "hero", "icon"];

/**
 * Remplace l'accueil par celui du fichier. Avant tout changement, l'accueil à l'écran (`current`,
 * brouillon de la personnalisation compris) est sauvegardé dans un fichier `.ibxhome` : sans cette
 * sauvegarde, rien n'est importé. L'accueil d'avant est aussi gardé pour y revenir d'un geste
 * (`restoreHome`). Si quelque chose échoue en route, les collections déjà créées sont retirées et
 * l'accueil n'a pas changé.
 * Renvoie les collections « média » (cases image ou vidéo) créées par l'import.
 */
export async function applyHome({ path, wallpaper, shelf, music, plan }: OpenedHome, current: HomeLayout, options: ApplyOptions = { look: true, music: true }): Promise<number[]> {
  const { share } = plan;
  // décrit avant la création des collections de l'import : la sauvegarde ne contient que l'accueil d'avant
  const backup = describeHome(current, tr(`Sauvegarde du ${backupStamp(new Date())}`));
  const settings = useSettings.getState();
  const collections = useCollections.getState();
  const existing = collections.list.map((c) => c.id);
  const before: HomeBefore = {
    at: Date.now(),
    name: share.name,
    layout: settings.homeLayout,
    background: settings.homeBackground,
    blur: settings.homeBackgroundBlur,
    showcase: settings.collectionStyle,
    created: [],
  };
  if (share.shelf) before.shelf = settings.collectionBackground ?? null;
  const withLook = options.look && !!share.look;
  const withMusic = options.music && music && !!share.music;
  if (withLook) {
    before.look = lookOf(settings);
    before.pack = settings.themePack ?? null;
  }
  if (withMusic) before.menuMusic = { file: settings.menuMusic ?? null, name: settings.menuMusicName ?? null };
  const ids = new Map<number, number>();
  const created: { planned: PlannedCollection; id: number }[] = [];
  let applied: { art: string[]; wallpaper: boolean; shelf?: boolean; music?: string | null; backup: string };
  try {
    for (const planned of plan.collections) {
      if (planned.reuse !== undefined) { ids.set(planned.source.key, planned.reuse); continue; }
      const id = await collections.create(planned.source.name, planned.source.color);
      created.push({ planned, id });
      ids.set(planned.source.key, id);
      // la base range le dernier ajouté en tête : ajoutés à rebours, les jeux retrouvent l'ordre de l'auteur
      for (const gameId of [...planned.gameIds].reverse()) await collections.setGame(id, gameId, true);
    }
    before.created = created.map((c) => c.id);
    const styles = useCollectionStyles.getState().styles;
    const reused = plan.collections
      .map((planned) => ({ planned, kinds: missingArt(planned, planned.reuse === undefined ? undefined : styles[planned.reuse]) }))
      .filter((r) => r.kinds.length);
    applied = await call<{ art: string[]; wallpaper: boolean; shelf?: boolean; music?: string | null; backup: string }>("home_share_apply", {
      path,
      art: [
        ...created.map((c) => ({ key: c.planned.source.key, id: c.id })),
        ...reused.map((r) => ({ key: r.planned.source.key, id: r.planned.reuse, kinds: r.kinds })),
      ],
      wallpaper: wallpaper && share.background?.type === "file",
      shelf: shelf && share.shelf?.type === "file",
      music: withMusic,
      before: JSON.stringify(before),
      backup,
    });
    // le nom de la musique copiée n'est connu qu'ici : l'accueil d'avant le retient pour l'oublier au retour
    if (applied.music) {
      before.importedMusic = applied.music;
      await call<void>("home_share_note_before", { before: JSON.stringify(before) }).catch(() => undefined);
    }
  } catch (e) {
    for (const c of created) await useCollections.getState().remove(c.id).catch(() => undefined);
    throw e;
  }

  const now = Date.now();
  const { setStyle } = useCollectionStyles.getState();
  for (const { planned, id } of created) {
    const art = ARTS.filter((kind) => applied.art.includes(`${id}-${kind}`));
    if (planned.source.style.decor && !art.includes("icon")) {
      // un média sans son image n'a rien à montrer : ni collection, ni case
      ids.delete(planned.source.key);
      await useCollections.getState().remove(id).catch(() => undefined);
      continue;
    }
    setStyle(id, importedStyle(planned, art, now));
  }
  // collections d'ici reprises par leur nom : les images reçues qui leur manquaient (icône iiDB…)
  const reusedArt: { id: number; kinds: ShareArt[] }[] = [];
  for (const planned of plan.collections) {
    const id = planned.reuse;
    if (id === undefined) continue;
    const kinds = ARTS.filter((kind) => planned.source.art.includes(kind) && applied.art.includes(`${id}-${kind}`));
    if (!kinds.length) continue;
    setStyle(id, withArt(useCollectionStyles.getState().styles[id], kinds, now));
    reusedArt.push({ id, kinds });
  }
  if (reusedArt.length) {
    before.reusedArt = reusedArt;
    await call<void>("home_share_note_before", { before: JSON.stringify(before) }).catch(() => undefined);
  }

  const games = useLibrary.getState().games;
  const made = created.map((c) => c.id).filter((id) => [...ids.values()].includes(id));
  if (applied.wallpaper) forgetWallpaper("home_wallpaper_read");
  if (applied.shelf) forgetWallpaper("collection_wallpaper_read");
  useSettings.setState((s) => ({
    homeLayout: importedLayout(share, ids, games, existing),
    homeBackground: importedBackground(share, games, now, applied.wallpaper),
    homeBackgroundBlur: share.blur,
    collectionStyle: share.showcase,
    ...(share.shelf ? { collectionBackground: importedShelf(share, games, now, !!applied.shelf) } : {}),
    // les collections sont communes aux joueurs de ce PC : chez les autres, celles de cet accueil
    // ne s'invitent pas sur le leur (elles restent à portée par « Ajouter »)
    profiles: made.length
      ? s.profiles.map((p) => (p.id === s.activeProfileId || !p.prefs?.homeLayout
        ? p
        : { ...p, prefs: { ...p.prefs, homeLayout: { ...p.prefs.homeLayout, hiddenCollections: [...new Set([...p.prefs.homeLayout.hiddenCollections, ...made])] } } }))
      : s.profiles,
  }));
  if (applied.music) {
    useSettings.setState({ menuMusic: applied.music, menuMusicName: share.music?.name || tr("Musique de l’accueil importé") });
  }
  if (withLook) await applyLook(share.look!, share.pack === undefined ? undefined : plan.summary.pack?.installed ?? (share.pack === null ? null : undefined));
  return created.filter((c) => c.planned.source.style.decor && made.includes(c.id)).map((c) => c.id);
}

/**
 * Pose une apparence reçue (ou celle d'avant un import). `pack` : identifiant d'un pack installé
 * ici, `null` pour le thème par défaut, `undefined` pour laisser le pack tel qu'il est.
 */
async function applyLook(look: ShareLook, pack: string | null | undefined): Promise<void> {
  const s = useSettings.getState();
  const patch: Partial<typeof s> = {};
  if (look.theme) patch.theme = look.theme;
  if (look.uiScale !== undefined) patch.uiScale = look.uiScale;
  if (look.backgroundStyle) patch.backgroundStyle = look.backgroundStyle;
  if (look.backdropVisibility !== undefined) patch.backdropVisibility = look.backdropVisibility;
  if (look.libraryView) patch.libraryView = look.libraryView;
  if (look.coverZoom !== undefined) patch.coverZoom = look.coverZoom;
  if (look.librarySort) patch.librarySort = look.librarySort;
  for (const key of ["clearSheet", "consoleFrames", "classicCases", "animatedBackground"] as const) {
    if (look[key] !== undefined) patch[key] = look[key];
  }
  useSettings.setState(patch);
  const keepPack = pack === undefined ? s.themePack ?? null : pack;
  if (keepPack === null) {
    // thème par défaut : quitter le pack rend la palette d'avant, puis la palette reçue la remplace
    if (s.themePack) await activatePack(null);
    if (look.palette) useSettings.getState().set("appTheme", look.palette);
    return;
  }
  // un pack reste ou arrive : la palette reçue devient celle « à soi », rendue en quittant le pack
  if (look.palette) useSettings.getState().set("paletteBeforePack", look.palette);
  if (keepPack !== (s.themePack ?? null)) {
    if (!s.themePack && look.palette) useSettings.getState().set("appTheme", look.palette);
    await activatePack(keepPack);
  }
}

/** L'accueil d'avant le dernier import, s'il est encore gardé. */
export async function homeBefore(): Promise<HomeBefore | null> {
  if (!isTauri()) return null;
  try {
    const raw = await call<string | null>("home_share_before");
    const before = raw ? (JSON.parse(raw) as HomeBefore) : null;
    return before && typeof before.at === "number" && Array.isArray(before.created) ? before : null;
  } catch {
    return null;
  }
}

/** Revient à l'accueil d'avant le dernier import : disposition, fond, et retrait de ce qu'il avait créé. */
export async function restoreHome(): Promise<boolean> {
  const before = await homeBefore();
  if (!before) return false;
  const wallpaper = await call<boolean>("home_share_restore");
  if (wallpaper) forgetWallpaper("home_wallpaper_read");
  const bg = before.background;
  if (before.shelf !== undefined) {
    const shelfBack = await call<boolean>("home_share_restore_shelf").catch(() => false);
    if (shelfBack) forgetWallpaper("collection_wallpaper_read");
    const old = before.shelf;
    useSettings.setState({ collectionBackground: old && old.type === "file" && shelfBack ? { ...old, stamp: Date.now() } : old ?? undefined });
  }
  if (before.look) await applyLook(before.look, before.pack === undefined ? undefined : before.pack !== null && !usePackLibrary.getState().packs.some((p) => p.id === before.pack) ? undefined : before.pack);
  if (before.menuMusic) {
    useSettings.setState({ menuMusic: before.menuMusic.file, menuMusicName: before.menuMusic.name });
    if (before.importedMusic && before.importedMusic !== before.menuMusic.file) await call<void>("menu_music_clear", { name: before.importedMusic }).catch(() => undefined);
  }
  useSettings.setState({
    homeLayout: before.layout,
    // image de fond remise : nouvelle date, pour que l'accueil la relise
    homeBackground: bg && bg.type === "file" && wallpaper ? { ...bg, stamp: Date.now() } : bg,
    homeBackgroundBlur: before.blur,
    collectionStyle: before.showcase,
  });
  for (const { id, kinds } of before.reusedArt ?? []) {
    for (const kind of kinds) await call<void>("collection_art_clear", { id, kind }).catch(() => undefined);
    useCollectionStyles.getState().setStyle(id, withoutArt(useCollectionStyles.getState().styles[id], kinds));
  }
  const gone = before.created.filter((id) => useCollections.getState().list.some((c) => c.id === id));
  for (const id of gone) await useCollections.getState().remove(id).catch(() => undefined);
  if (gone.length) {
    useCollectionStyles.setState((st) => {
      const styles = { ...st.styles };
      for (const id of gone) delete styles[id];
      return { styles };
    });
  }
  await call<void>("home_share_forget").catch(() => undefined);
  return true;
}
