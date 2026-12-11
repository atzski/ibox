/**
 * Packs de thème locaux (docs/THEME-PACKS.md) : images, sons, musique et curseur pris dans un
 * dossier ou une archive `.ibxpack` du PC de l'utilisateur, installés côte à côte par
 * `src-tauri/src/theme_pack.rs`. iBox n'en fournit aucun.
 *
 * Un seul pack est actif à la fois (réglage `themePack` du profil). L'activer choisit aussi le
 * thème qu'il déclare (`theme`) et garde la palette d'avant (`paletteBeforePack`) ; revenir au
 * thème par défaut la rend, avec les sons, le curseur et les images d'iBox. Changer de pack
 * retire d'abord tout ce que le précédent avait posé. Tout élément absent garde le rendu d'iBox.
 */
import { create } from "zustand";
import { useSettings } from "./settings";
import { isTauri } from "./native";
import { sound, SOUND_CUES, type SoundCue } from "./sound";
import { music } from "./music";
import { useNav, type Route } from "@/app/navigation";
import { useIsDark } from "@/app/shellState";
import { introPending } from "@/intro/intro";
import { effectiveTheme } from "@/theme/appThemes";
import { usePlatform } from "./platform";

/** Emplacements d'image reconnus (voir docs/THEME-PACKS.md). */
export const PACK_IMAGES = [
  "background",
  "clock0", "clock1", "clock2", "clock3", "clock4", "clock5", "clock6", "clock7", "clock8", "clock9",
  "clockColon",
  "clockAm",
  "clockPm",
  "channelEmpty",
  "channelShape",
  "channelBorder",
  "discWii",
  "discGamecube",
  "arrowLeft",
  "arrowRight",
  "buttonMain",
  "buttonMail",
  "buttonRound",
  "iconMail",
  "iconCard",
  // accueil en icônes (thème Wii U)
  "slotGlass",
  "selectFrame",
  "activeFrame",
  "swap",
  "tileCollection",
  "tileConsoles",
  "tileFavorites",
  "tileRecent",
  "rowFriends",
  "rowCommunity",
  "rowLibrary",
  "rowSearch",
  "rowCustomize",
  "rowSettings",
  "plazaFloor",
  "plazaCube",
  "plazaPeople",
  "plazaBodies",
  // accueil en croix (thème PS3) : icônes des catégories
  "xmbProfile",
  "xmbSettings",
  "xmbHome",
  "xmbGames",
  "xmbConsoles",
  "xmbCollections",
  "xmbFriends",
  // et de leurs lignes
  "xmbFolder",
  "xmbLibrary",
  "xmbSearch",
  "xmbTrophy",
  "xmbCommunity",
  "xmbWrench",
  "xmbTheme",
  "xmbSound",
  "xmbNetwork",
  "xmbRemote",
  "xmbController",
  "xmbConsole",
] as const;
export type PackImage = (typeof PACK_IMAGES)[number];

/**
 * Images montrées telles quelles, sur de grandes surfaces (ni pochoir, ni couleur du thème) :
 * claires dans un pack clair, il leur faut une version pour le mode sombre (`imagesDark`).
 */
export const PACK_IMAGES_LIT: readonly PackImage[] = ["background", "buttonMain", "buttonMail", "buttonRound", "slotGlass", "swap", "plazaFloor", "plazaCube"];

export interface PackCursor {
  file: string;
  /** point actif, en pixels de l'image */
  x?: number;
  y?: number;
}

export interface PackManifest {
  /** identifiant (minuscules, chiffres, tirets) ; sinon tiré du nom par iBox à l'installation */
  id?: string;
  name: string;
  version: 1;
  author?: string;
  description?: string;
  /** image d'aperçu montrée dans les Paramètres */
  preview?: string;
  /** logo montré en grand pendant le chargement du pack, à la place de l'aperçu et du nom */
  logo?: string;
  /** police des textes (normal et gras) ; un caractère absent prend celle d'iBox */
  font?: { regular?: string; bold?: string };
  /** Thème d'iBox auquel le pack s'applique (absent : tous). */
  theme?: string;
  images?: Partial<Record<PackImage, string | string[]>>;
  /**
   * Mêmes emplacements, pour le mode sombre ; un emplacement absent garde l'image de `images`.
   * Un pack qui a des images de `PACK_IMAGES_LIT` sans leur version sombre garde iBox en clair.
   */
  imagesDark?: Partial<Record<PackImage, string | string[]>>;
  /** un fichier, ou plusieurs (16 au plus) tirés au hasard */
  sounds?: Partial<Record<SoundCue, string | string[]>>;
  cursor?: { default?: PackCursor; grab?: PackCursor };
  /**
   * `menu` : piste en boucle à la place de l'ambiance ; `plaza` : la même sur la place (thème Wii U),
   * en fondu avec `menu` ; `startup` : jingle à l'arrivée sur l'accueil.
   */
  music?: { menu?: string; plaza?: string; startup?: string };
  /**
   * Moments propres à l'accueil : `arrive` = arrivée dans l'écran ouvert depuis une chaîne ;
   * `tabHome`, `tabConsoles` = passage à l'onglet Accueil ou Consoles (à la place du son des onglets).
   */
  events?: { arrive?: string; tabHome?: string; tabConsoles?: string };
  /**
   * Jingles d'écran, joués à l'arrivée (après le son du geste), en fondu, coupés en fondu si on
   * quitte l'écran : par nom d'écran (`community`, `settings`, `achievements`…), et `collection`
   * pour la chaîne « Ma collection ».
   */
  jingles?: Record<string, string>;
}

/** `pack.json` lu tel quel → manifeste sûr : emplacements et sons inconnus ignorés (pure, testée). */
export function parseManifest(text: string): PackManifest | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 300;
  const imageMap = (v: unknown): NonNullable<PackManifest["images"]> => {
    const out: NonNullable<PackManifest["images"]> = {};
    if (typeof v !== "object" || !v) return out;
    for (const [k, f] of Object.entries(v)) {
      if (!(PACK_IMAGES as readonly string[]).includes(k)) continue;
      if (str(f)) out[k as PackImage] = f;
      else if (Array.isArray(f) && f.length && f.length <= (k === "plazaPeople" ? 128 : 16) && f.every(str)) out[k as PackImage] = f;
    }
    return out;
  };
  const images = imageMap(r.images);
  const imagesDark = imageMap(r.imagesDark);
  const sounds: PackManifest["sounds"] = {};
  if (typeof r.sounds === "object" && r.sounds) {
    for (const [k, v] of Object.entries(r.sounds)) if ((SOUND_CUES as readonly string[]).includes(k) && (str(v) || (Array.isArray(v) && v.length > 0 && v.length <= 16 && v.every(str)))) sounds[k as SoundCue] = v;
  }
  const cur = (v: unknown): PackCursor | undefined => {
    if (typeof v !== "object" || v === null || !str((v as PackCursor).file)) return undefined;
    const c = v as PackCursor;
    const n = (x: unknown) => (typeof x === "number" && x >= 0 && x < 256 ? x : 0);
    return { file: c.file, x: n(c.x), y: n(c.y) };
  };
  const c = typeof r.cursor === "object" && r.cursor ? (r.cursor as Record<string, unknown>) : {};
  const mu = typeof r.music === "object" && r.music ? (r.music as Record<string, unknown>) : {};
  const fo = typeof r.font === "object" && r.font ? (r.font as Record<string, unknown>) : {};
  const ev = typeof r.events === "object" && r.events ? (r.events as Record<string, unknown>) : {};
  return {
    id: typeof r.id === "string" && /^[a-z0-9][a-z0-9-]{0,47}$/.test(r.id) ? r.id : undefined,
    name: str(r.name) ? r.name : "Pack de thème",
    version: 1,
    author: str(r.author) ? r.author.slice(0, 80) : undefined,
    description: str(r.description) ? r.description.slice(0, 200) : undefined,
    preview: str(r.preview) ? r.preview : undefined,
    logo: str(r.logo) ? r.logo : undefined,
    font: str(fo.regular) ? { regular: fo.regular, bold: str(fo.bold) ? fo.bold : undefined } : undefined,
    theme: str(r.theme) ? r.theme : undefined,
    images,
    imagesDark,
    sounds,
    cursor: { default: cur(c.default), grab: cur(c.grab) },
    music: { menu: str(mu.menu) ? mu.menu : undefined, plaza: str(mu.plaza) ? mu.plaza : undefined, startup: str(mu.startup) ? mu.startup : undefined },
    jingles: Object.fromEntries(Object.entries(typeof r.jingles === "object" && r.jingles ? (r.jingles as Record<string, unknown>) : {}).filter((e): e is [string, string] => /^[a-z]{2,20}$/i.test(e[0]) && str(e[1]))),
    events: {
      arrive: str(ev.arrive) ? ev.arrive : undefined,
      tabHome: str(ev.tabHome) ? ev.tabHome : undefined,
      tabConsoles: str(ev.tabConsoles) ? ev.tabConsoles : undefined,
    },
  };
}

/**
 * Le pack a-t-il de quoi s'afficher en mode sombre ? Oui si chacune de ses images montrées telles
 * quelles (`PACK_IMAGES_LIT`) a sa version dans `imagesDark` ; un pack sans ces images (sons,
 * pochoirs) suit le mode sans rien demander. Pure, testée.
 */
export function packSupportsDark(m: PackManifest): boolean {
  return PACK_IMAGES_LIT.every((slot) => !m.images?.[slot] || !!m.imagesDark?.[slot]);
}

interface PackState {
  manifest: PackManifest | null;
  /** URL locales des images, par emplacement (plusieurs pour une animation) */
  images: Partial<Record<PackImage, string[]>>;
  /** URL locales des images du mode sombre (emplacements qui en ont une) */
  imagesDark: Partial<Record<PackImage, string[]>>;
  /** Le pack est-il appliqué (thème correspondant) ? */
  active: boolean;
  error: string | null;
  /** jingle d'arrivée du pack (URL locale) */
  startup: string | null;
  /** sons des moments de l'accueil (URL locales) */
  events: { arrive?: string; tabHome?: string; tabConsoles?: string };
  /** jingles d'écran (URL locales) */
  jingles: Record<string, string>;
}

export const useThemePack = create<PackState>(() => ({ manifest: null, images: {}, imagesDark: {}, active: false, error: null, startup: null, events: {}, jingles: {} }));

/** Dernier son de moment joué : un jingle attend qu'il se termine. */
let lastEvent: HTMLAudioElement | null = null;

/** Joue le son d'un moment du pack (réglage des effets sonores respecté) ; `false` si le pack n'en a pas. */
export function playPackEvent(name: keyof PackState["events"]): boolean {
  const url = useThemePack.getState().events[name];
  if (!url) return false;
  const { soundEnabled, soundVolume } = useSettings.getState();
  if (!soundEnabled || soundVolume <= 0) return true;
  const el = new Audio(url);
  el.volume = Math.min(1, soundVolume * 0.8);
  lastEvent = el;
  void el.play().catch(() => undefined);
  return true;
}

/** Passage à l'onglet Accueil ou Consoles : le son du pack s'il en a un, sinon celui des onglets. */
export function playHomeTabSound(tab: "home" | "consoles" | "community" | "achievements"): void {
  // iBox Community et les Succès n'ont pas de son de pack : le son des onglets
  if (tab === "community" || tab === "achievements" || !playPackEvent(tab === "home" ? "tabHome" : "tabConsoles")) sound.play("tab");
}

let startupPlayed = false;
/** Jingle d'arrivée du pack, une fois par session (accueil en chaînes), l'ambiance baissée pendant ce temps. */
export function playPackStartup(): void {
  if (!useThemePack.getState().startup || startupPlayed || startupWait) return;
  // il attend que l'accueil soit vraiment là : intro d'iBox finie, « Qui joue ? » et premier
  // lancement passés, fenêtre visible, puis une courte pause
  let calm = 0;
  startupWait = window.setInterval(() => {
    const url = useThemePack.getState().startup;
    if (!url || startupPlayed) return stopStartupWait();
    const ready = !introPending() && !document.hidden && useSettings.getState().setupDone && !document.querySelector(".ibox-gate") && topRoute()?.name === "home";
    calm = ready ? calm + 1 : 0;
    if (calm < STARTUP_CALM_TICKS) return;
    stopStartupWait();
    startupPlayed = true;
    const { soundEnabled, soundVolume } = useSettings.getState();
    if (!soundEnabled || soundVolume <= 0) return;
    const el = new Audio(url);
    el.volume = Math.min(1, soundVolume * 0.8);
    const restore = music.duck();
    el.onended = () => restore();
    void el.play().catch(() => restore());
  }, 250);
}

/** Jingle de démarrage tout de suite (changement de pack : on arrive sur l'accueil à cet instant). */
export function playPackStartupNow(): void {
  stopStartupWait();
  startupPlayed = true;
  const url = useThemePack.getState().startup;
  const { soundEnabled, soundVolume } = useSettings.getState();
  if (!url || !soundEnabled || soundVolume <= 0) return;
  const el = new Audio(url);
  el.volume = Math.min(1, soundVolume * 0.8);
  const restore = music.duck();
  el.onended = () => restore();
  void el.play().catch(() => restore());
}

/** Pauses de 250 ms sans rien devant l'accueil avant le jingle de démarrage. */
const STARTUP_CALM_TICKS = 3;
let startupWait = 0;
function stopStartupWait(): void {
  window.clearInterval(startupWait);
  startupWait = 0;
}

/**
 * Image d'un emplacement si le pack est appliqué (première image d'une animation) : celle du mode
 * sombre quand iBox est en sombre et que le pack en a une, sinon celle de `images`.
 */
export function usePackImage(slot: PackImage): string | undefined {
  return usePackFrames(slot)?.[0];
}
export function usePackFrames(slot: PackImage): string[] | undefined {
  const dark = useIsDark();
  return useThemePack((s) => (s.active ? (dark && s.imagesDark[slot]) || s.images[slot] : undefined));
}

// ——— bibliothèque des packs ———

export interface InstalledPack {
  id: string;
  manifest: PackManifest;
  /** aperçu (URL locale), s'il y en a un */
  preview?: string;
  logo?: string;
}

/** Packs installés (Paramètres › Apparence). */
export const usePackLibrary = create<{ packs: InstalledPack[]; loaded: boolean }>(() => ({ packs: [], loaded: false }));

/** Pack de développement de la version web (jamais en production) : `localStorage["ibox.devThemePack"]` = adresse du dossier. */
const devBase = (): string | null => {
  if (!import.meta.env.DEV || isTauri()) return null;
  try {
    return localStorage.getItem("ibox.devThemePack");
  } catch {
    return null;
  }
};

async function listRaw(): Promise<{ id: string; manifest: string }[]> {
  const base = devBase();
  if (base) {
    const res = await fetch(`${base}/pack.json`);
    if (!res.ok) return [];
    const text = await res.text();
    return [{ id: parseManifest(text)?.id ?? "dev", manifest: text }];
  }
  if (!isTauri()) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<{ id: string; manifest: string }[]>("theme_pack_list");
}

/** URL locales créées, par usage : le pack appliqué, et les aperçus de la liste. */
const made: Record<"applied" | "previews", string[]> = { applied: [], previews: [] };
async function fileUrl(id: string, file: string, bucket: keyof typeof made = "applied"): Promise<string> {
  const base = devBase();
  if (base) return `${base}/${file.split("/").map(encodeURIComponent).join("/")}`;
  const { invoke } = await import("@tauri-apps/api/core");
  const bytes = await invoke<ArrayBuffer>("theme_pack_read", { id, file });
  const type = file.toLowerCase().endsWith(".svg") ? "image/svg+xml" : undefined;
  const url = URL.createObjectURL(new Blob([bytes], type ? { type } : undefined));
  made[bucket].push(url);
  return url;
}

function release(bucket: keyof typeof made): void {
  made[bucket].splice(0).forEach((u) => URL.revokeObjectURL(u));
}

/** Relit la liste des packs installés (et leurs aperçus). */
export async function refreshPacks(): Promise<void> {
  const raw = await listRaw().catch(() => []);
  release("previews");
  const packs: InstalledPack[] = [];
  for (const r of raw) {
    const manifest = parseManifest(r.manifest);
    if (!manifest) continue;
    // aperçu : celui déclaré, sinon une image parlante du pack
    const img = manifest.images ?? {};
    const guess = manifest.preview ?? [img.channelEmpty, img.background, img.buttonMain].map((x) => (Array.isArray(x) ? x[0] : x)).find(Boolean);
    const preview = guess ? await fileUrl(r.id, guess, "previews").catch(() => undefined) : undefined;
    const logo = manifest.logo ? await fileUrl(r.id, manifest.logo, "previews").catch(() => undefined) : undefined;
    packs.push({ id: r.id, manifest, preview, logo });
  }
  usePackLibrary.setState({ packs, loaded: true });
}

// ——— application ———

let loadedFor: string | null = null;

/** Police du pack, posée sous un nom fixe (`styles/themePack.css`). */
let fonts: FontFace[] = [];
function clearFont(): void {
  delete document.documentElement.dataset.packFont;
  fonts.splice(0).forEach((f) => document.fonts.delete(f));
}

/** Réglages qui centrent les capitales dans leur ligne : beaucoup de polices les posent trop haut ou trop bas dans les boutons. */
async function centered(bytes: ArrayBuffer): Promise<FontFaceDescriptors> {
  const probe = await new FontFace("iBox Pack mesure", bytes.slice(0)).load();
  document.fonts.add(probe);
  try {
    const g = document.createElement("canvas").getContext("2d");
    if (!g) return {};
    g.font = '1000px "iBox Pack mesure"';
    const m = g.measureText("H");
    const line = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
    const ascent = (line + m.actualBoundingBoxAscent) / 2;
    if (!(line > 500 && line < 2500)) return {};
    return { ascentOverride: `${(ascent / 10).toFixed(1)}%`, descentOverride: `${((line - ascent) / 10).toFixed(1)}%`, lineGapOverride: "0%" };
  } finally {
    document.fonts.delete(probe);
  }
}

/** Lue en octets : la politique de sécurité n'autorise pas les polices par adresse `blob:`. */
async function loadFont(font: PackManifest["font"], url: (file: string) => Promise<string>, current: () => boolean): Promise<void> {
  if (!font?.regular) return;
  const read = async (file: string, weight: string) => {
    const res = await fetch(await url(file));
    if (!res.ok) throw new Error(`Police introuvable : ${file}`);
    const bytes = await res.arrayBuffer();
    return new FontFace("iBox Pack", bytes, { weight, ...(await centered(bytes)) }).load();
  };
  const faces = await Promise.all([read(font.regular, font.bold ? "100 599" : "100 900"), ...(font.bold ? [read(font.bold, "600 900")] : [])]);
  if (!current()) return;
  clearFont();
  fonts = faces;
  faces.forEach((f) => document.fonts.add(f));
  document.documentElement.dataset.packFont = "";
}

/** Retire tout ce qu'un pack avait posé : sons, musique, curseur, jingles, images. */
function clearApplied(): void {
  const root = document.documentElement;
  delete root.dataset.packCursor;
  clearFont();
  root.style.removeProperty("--pack-cursor");
  root.style.removeProperty("--pack-cursor-grab");
  sound.clearSoundFiles();
  music.holdForTrack(false);
  void music.setTrack(null).catch(() => undefined);
  void music.setAltTrack(null).catch(() => undefined);
  stopPackJingle();
  stopStartupWait();
  detachJingles?.();
  detachJingles = null;
}

/** Applique le pack actif du profil (ou aucun). Rappelée quand le pack ou le thème change. */
export async function loadThemePack(): Promise<void> {
  const id = useSettings.getState().themePack ?? null;
  let mine: string | null = null;
  try {
    if (!usePackLibrary.getState().loaded) await refreshPacks();
    const pack = id ? usePackLibrary.getState().packs.find((p) => p.id === id) : undefined;
    // pack choisi mais absent du disque : son thème réservé s'en va aussi (le choix reste, il reviendra avec le pack)
    const granted = pack?.manifest.theme ?? null;
    if ((useSettings.getState().themePackTheme ?? null) !== granted) useSettings.getState().set("themePackTheme", granted);
    const key = pack ? `${pack.id}|${JSON.stringify(pack.manifest)}` : null;
    if (key === loadedFor) {
      if (!key) music.holdForTrack(false);
      return;
    }
    loadedFor = mine = key;
    clearApplied();
    release("applied");
    if (!pack) {
      // pas (ou plus) de pack : l'air d'iBox n'a rien à attendre (voir music.attach)
      music.holdForTrack(false);
      useThemePack.setState({ manifest: null, images: {}, imagesDark: {}, active: false, error: null, startup: null, events: {}, jingles: {} });
      return;
    }
    const { manifest } = pack;
    // le pack a pu changer sur le disque (réinstallé avec ses images sombres) : le mode suit
    const darkReady = packSupportsDark(manifest);
    if (useSettings.getState().themePackDark !== darkReady) useSettings.getState().set("themePackDark", darkReady);
    const url = (file: string) => fileUrl(pack.id, file);
    // la musique du pack d'abord : l'air d'iBox se tait dès maintenant, la piste se lit en parallèle
    const menu = manifest.music?.menu;
    let trackError: string | null = null;
    const plaza = menu ? manifest.music?.plaza : undefined;
    // la seconde piste d'abord (facultative) : arrivée après, elle ferait repartir la musique du début
    const second = async () => {
      if (!plaza) return;
      const u = await url(plaza);
      if (loadedFor === key) await music.setAltTrack(u);
    };
    const track = menu
      ? (music.holdForTrack(true),
        second()
          .catch(() => undefined)
          .then(() => url(menu))
          .then((u) => (loadedFor === key ? music.setTrack(u) : undefined))
          .catch((e) => {
            trackError = `Musique du pack illisible (${menu}) : ${e instanceof Error ? e.message : String(e)}`;
            music.holdForTrack(false);
          }))
      : (music.holdForTrack(false), Promise.resolve());
    const missing: string[] = [];
    const urls = async (map: PackManifest["images"]): Promise<PackState["images"]> => {
      const out: PackState["images"] = {};
      await Promise.all(
        Object.entries(map ?? {}).map(async ([slot, files]) => {
          const list = Array.isArray(files) ? files : [files];
          // un fichier illisible ne retire que son emplacement (ou son image, dans une foule)
          const got = await Promise.all(list.map((f) => url(f).catch(() => (missing.push(f), null))));
          const ok = got.filter((u): u is string => u !== null);
          if (ok.length && (ok.length === list.length || slot.startsWith("plaza"))) out[slot as PackImage] = ok;
        }),
      );
      return out;
    };
    const [images, imagesDark] = await Promise.all([
      urls(manifest.images),
      urls(manifest.imagesDark),
      // police illisible : celle du thème reste
      loadFont(manifest.font, url, () => loadedFor === key).catch(() => undefined),
    ]);
    // un autre pack a été choisi pendant la lecture : on s'arrête là
    if (loadedFor !== key) return;
    await Promise.all(
      Object.entries(manifest.sounds ?? {}).map(([cue, file]) =>
        Promise.all((Array.isArray(file) ? file : [file]).map(url)).then((u) => (loadedFor === key ? sound.registerSoundFile(cue as SoundCue, u) : undefined)).catch(() => undefined),
      ),
    );
    if (loadedFor !== key) return;
    const root = document.documentElement;
    const cursor = async (c: PackCursor | undefined, prop: string) => {
      if (!c) return false;
      const u = await url(c.file).catch(() => null);
      if (!u || loadedFor !== key) return false;
      root.style.setProperty(prop, `url("${u}") ${c.x ?? 0} ${c.y ?? 0}, auto`);
      return true;
    };
    if (await cursor(manifest.cursor?.default, "--pack-cursor")) root.dataset.packCursor = "";
    await cursor(manifest.cursor?.grab ?? manifest.cursor?.default, "--pack-cursor-grab");
    const event = (file?: string) => (file ? url(file).catch(() => undefined) : Promise.resolve(undefined));
    const startup = (await event(manifest.music?.startup)) ?? null;
    const [arrive, tabHome, tabConsoles] = await Promise.all([event(manifest.events?.arrive), event(manifest.events?.tabHome), event(manifest.events?.tabConsoles)]);
    const jingles = Object.fromEntries(
      (await Promise.all(Object.entries(manifest.jingles ?? {}).map(async ([k, f]) => [k, await event(f)] as const))).filter((e): e is readonly [string, string] => !!e[1]),
    );
    await track;
    if (loadedFor !== key) return;
    // le pack vient d'être choisi (ou iBox de démarrer) : son jingle se rejoue à l'arrivée sur l'accueil
    startupPlayed = false;
    useThemePack.setState({ manifest, images, imagesDark, active: true, error: trackError ?? (missing.length ? `Images du pack illisibles : ${missing.slice(0, 5).join(", ")}` : null), startup, events: { arrive, tabHome, tabConsoles }, jingles });
    attachJingles();
  } catch (e) {
    // un autre pack a pris la suite : son chargement ne doit rien perdre
    if (loadedFor !== mine) return;
    loadedFor = null;
    clearApplied();
    useThemePack.setState({ manifest: null, images: {}, imagesDark: {}, active: false, error: e instanceof Error ? e.message : String(e), startup: null, events: {}, jingles: {} });
  }
}

/**
 * Active un pack (ou revient au thème par défaut avec `null`). Activer prend le thème du pack et
 * garde la palette d'avant ; revenir la rend. Les palettes sont masquées tant qu'un pack est actif.
 */
export async function activatePack(id: string | null): Promise<void> {
  const s = useSettings.getState();
  if (id) {
    const pack = usePackLibrary.getState().packs.find((p) => p.id === id);
    if (!pack) return;
    // la palette « à soi » : celle d'avant le premier pack (passer d'un pack à l'autre ne l'écrase pas)
    if (!s.themePack) s.set("paletteBeforePack", effectiveTheme(s));
    if (pack.manifest.theme) s.set("appTheme", pack.manifest.theme);
    // pack sans thème : il ne garde pas un thème réservé au pack d'avant
    else if (effectiveTheme({ appTheme: s.appTheme }) !== (s.appTheme ?? "ibox")) s.set("appTheme", s.themePack ? (s.paletteBeforePack ?? "ibox") : "ibox");
    // avant le pack lui-même : pas un instant en sombre avec un pack qui n'a que des images claires
    s.set("themePackDark", packSupportsDark(pack.manifest));
    s.set("themePackTheme", pack.manifest.theme ?? null);
    s.set("themePack", id);
  } else {
    if (s.themePack) s.set("appTheme", s.paletteBeforePack ?? "ibox");
    s.set("themePack", null);
    s.set("themePackTheme", null);
  }
  await loadThemePack();
}

/** Installe un pack (archive `.ibxpack` ou dossier) choisi sur le PC, puis l'active. Renvoie son nom. */
/** Fichier ou dossier d'un pack. Android : sélecteur d'iBox (vrai chemin, pas d'adresse `content://`). */
async function pickPack(from: "file" | "folder"): Promise<string | null> {
  if (usePlatform.getState().android) {
    const { androidApi } = await import("./android");
    return from === "file"
      ? androidApi.pickFile({ title: "Choisir un pack de thème", exts: ["ibxpack", "zip"] })
      : androidApi.pickAnyFolder("Choisir le dossier d'un pack de thème");
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open(
    from === "file"
      ? { multiple: false, title: "Choisir un pack de thème", filters: [{ name: "Pack de thème iBox", extensions: ["ibxpack", "zip"] }] }
      : { directory: true, multiple: false, title: "Choisir le dossier d'un pack de thème" },
  );
  return typeof picked === "string" ? picked : null;
}

export async function installPack(from: "file" | "folder"): Promise<string | null> {
  if (!isTauri()) return null;
  const picked = await pickPack(from);
  if (typeof picked !== "string") return null;
  const { invoke } = await import("@tauri-apps/api/core");
  const id = await invoke<string>("theme_pack_install", { path: picked });
  await refreshPacks();
  // réinstaller le pack actif : on le relit (même identifiant, fichiers nouveaux)
  loadedFor = null;
  await switchPack(id, true);
  return usePackLibrary.getState().packs.find((p) => p.id === id)?.manifest.name ?? id;
}

/** Désinstalle un pack ; s'il était actif, revient d'abord au thème par défaut. */
export async function removePack(id: string): Promise<void> {
  if (useSettings.getState().themePack === id) await activatePack(null);
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("theme_pack_remove", { id });
  }
  await refreshPacks();
}

// ——— jingles d'écran ———

const FADE_IN_MS = 450;
const FADE_OUT_MS = 650;
const STOP_MS = 380;
/** Après un son de bouton (sans son de moment en cours), le jingle laisse passer ce délai. */
const AFTER_BUTTON_MS = 160;

const topRoute = (): Route | undefined => {
  const { stack } = useNav.getState();
  return stack[stack.length - 1];
};

interface Playing {
  el: HTMLAudioElement;
  route: Route | undefined;
  restore: () => void;
  fading: boolean;
  ramp: number;
}
let playing: Playing | null = null;
/** Jingle prévu (en attente de la fin du son du geste) : annulé si autre chose arrive entre-temps. */
let pending = 0;

/** Volume amené de sa valeur à `to` en `ms`, puis `done`. */
function ramp(p: Playing, to: number, ms: number, done?: () => void): void {
  window.clearInterval(p.ramp);
  const from = p.el.volume;
  const start = performance.now();
  p.ramp = window.setInterval(() => {
    const k = Math.min(1, (performance.now() - start) / ms);
    // courbe douce (fin d'entrée et début de sortie sans à-coup)
    const e = k * k * (3 - 2 * k);
    p.el.volume = Math.max(0, Math.min(1, from + (to - from) * e));
    if (k >= 1) {
      window.clearInterval(p.ramp);
      done?.();
    }
  }, 30);
}

function finish(p: Playing): void {
  window.clearInterval(p.ramp);
  p.el.pause();
  p.el.removeAttribute("src");
  p.restore();
  if (playing === p) playing = null;
}

/** Coupe le jingle en cours, en fondu. */
export function stopPackJingle(): void {
  pending++;
  const p = playing;
  if (!p || p.fading) return;
  p.fading = true;
  ramp(p, 0, STOP_MS, () => finish(p));
}

/**
 * Joue le jingle `key` du pack pour l'écran courant, après le son du geste qui y mène : fondu
 * d'entrée, fondu de sortie avant la fin, arrêt en fondu si on quitte l'écran entre-temps.
 */
export function playPackJingle(key: string): void {
  const url = useThemePack.getState().jingles[key];
  if (!url) return;
  stopPackJingle();
  const { soundEnabled, soundVolume } = useSettings.getState();
  if (!soundEnabled || soundVolume <= 0) return;
  const route = topRoute();
  const mine = ++pending;
  let started = false;
  const start = () => {
    // une seule fois : fin du son du geste ou filet de sécurité, le premier des deux
    if (started) return;
    started = true;
    if (mine !== pending || topRoute() !== route || document.hidden) return;
    const el = new Audio(url);
    el.volume = 0;
    const p: Playing = { el, route, restore: music.duck(), fading: false, ramp: 0 };
    playing = p;
    const target = Math.min(1, soundVolume * 0.75);
    el.addEventListener("timeupdate", () => {
      // fondu de sortie avant la fin (sans attendre une coupure sèche)
      if (!p.fading && Number.isFinite(el.duration) && el.duration - el.currentTime < FADE_OUT_MS / 1000) {
        p.fading = true;
        ramp(p, 0, Math.max(120, (el.duration - el.currentTime) * 1000), () => finish(p));
      }
    });
    el.addEventListener("ended", () => finish(p));
    void el.play().then(() => ramp(p, target, FADE_IN_MS)).catch(() => finish(p));
  };
  // après le son du geste : la fin du son de moment en cours (arrivée dans une chaîne), sinon un court délai
  const ev = lastEvent;
  if (ev && !ev.ended && !ev.paused) {
    ev.addEventListener("ended", start, { once: true });
    window.setTimeout(start, 2500);
  } else {
    window.setTimeout(start, AFTER_BUTTON_MS);
  }
}

let detachJingles: (() => void) | null = null;

/** Suit l'écran courant : jingle à l'arrivée sur un écran qui en a un, arrêt en fondu quand on le quitte. */
function attachJingles(): void {
  detachJingles?.();
  let last = topRoute();
  const offNav = useNav.subscribe((s) => {
    const top = s.stack[s.stack.length - 1];
    if (top === last) return;
    last = top;
    if (playing && playing.route !== top) stopPackJingle();
    if (top && top.name !== "home" && useThemePack.getState().jingles[top.name]) playPackJingle(top.name);
  });
  const onHidden = () => { if (document.hidden) stopPackJingle(); };
  document.addEventListener("visibilitychange", onHidden);
  detachJingles = () => {
    offNav();
    document.removeEventListener("visibilitychange", onHidden);
  };
}

// ——— changement de pack : transition et retour à l'accueil ———

export interface PackSwitchState {
  phase: "idle" | "cover" | "reveal";
  name: string;
  preview?: string;
  logo?: string;
  /** centre du rideau : la carte choisie */
  x: number;
  y: number;
}

export const usePackSwitch = create<PackSwitchState>(() => ({ phase: "idle", name: "", x: 0, y: 0 }));

const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/**
 * Change de pack (ou revient à `null`, Default) avec une transition : un rideau part de la carte
 * choisie et couvre l'écran sur l'aperçu du pack, le pack s'applique dessous, iBox revient à
 * l'accueil, puis le rideau s'ouvre sur le son de démarrage du pack. `force` : même si ce pack est
 * déjà actif (réinstallation).
 */
/** Nom du thème d'origine (texte d'interface, traduit ; les noms de packs, eux, ne le sont pas). */
export const DEFAULT_PACK_NAME = "Par défaut";

export async function switchPack(id: string | null, force = false): Promise<void> {
  const s = useSettings.getState();
  if (!force && (s.themePack ?? null) === id) return;
  if (usePackSwitch.getState().phase !== "idle") return;
  const reduced = s.motion === "reduced" || (s.motion !== "full" && typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const pack = id ? usePackLibrary.getState().packs.find((p) => p.id === id) : undefined;
  const r = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement.getBoundingClientRect() : null;
  usePackSwitch.setState({
    phase: "cover",
    name: pack?.manifest.name ?? DEFAULT_PACK_NAME,
    preview: pack?.preview,
    logo: pack?.logo,
    x: r ? r.left + r.width / 2 : window.innerWidth / 2,
    y: r ? r.top + r.height / 2 : window.innerHeight / 2,
  });
  try {
    await wait(reduced ? 120 : 520);
    const start = performance.now();
    await activatePack(id);
    // retour à l'accueil, comme une console qu'on rallume sur son menu
    useNav.getState().home();
    await wait(Math.max(0, (reduced ? 200 : 700) - (performance.now() - start)));
  } finally {
    usePackSwitch.setState({ phase: "reveal" });
    if (id) playPackStartupNow();
    else sound.play("home");
    await wait(reduced ? 150 : 620);
    usePackSwitch.setState({ phase: "idle" });
  }
}
