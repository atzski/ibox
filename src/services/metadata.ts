import { byteUnits, defaultLang, uiLocale } from "@/i18n";
import { isTauri } from "./native";
import { useSettings, type Region } from "./settings";
import { usePlatform } from "./platform";

/**
 * Commandes natives des métadonnées et jaquettes (Rust › metadata::commands).
 * Les clés API ne transitent qu'à l'enregistrement : l'interface ne les relit jamais.
 */
export type MediaKind = "front" | "back" | "spine" | "full" | "disc" | "logo" | "title" | "screenshot" | "hero";
export type ProviderId = "libretro" | "steamgriddb" | "gametdb" | "libretro-db" | "launchbox" | "screenscraper";

/** Sources ajoutées après coup : actives tant que l'utilisateur ne les a pas coupées. */
const NEW_PROVIDERS: Partial<Record<ProviderId, boolean>> = { launchbox: true, screenscraper: true };

export interface MediaRef {
  kind: MediaKind;
  slot: number;
  source: "libretro" | "steamgriddb" | "user" | string;
  width: number | null;
  height: number | null;
  addedAt: string;
}

export interface Candidate {
  provider: "libretro" | "steamgriddb" | "steam" | "iidb" | "launchbox" | "gametdb" | "screenscraper";
  kind: MediaKind;
  url: string;
  thumb: string;
  label: string;
  width: number | null;
  height: number | null;
  score: number;
  /** Jeu SteamGridDB d'origine : son fond et son logo sont ajoutés avec la jaquette. */
  sourceGame: number | null;
  /** Console dont l'image habille la boîte (identifiant iBox), si elle est connue. */
  console: string | null;
  /** Boîte reconstituée ou création de fan (LaunchBox) ; absent pour un vrai scan ou une image officielle. */
  variant?: "reconstructed" | "fanart" | null;
}

/** Propositions pour un format : la console dont on veut la jaquette. */
export interface CandidatesPage {
  items: Candidate[];
  /** Console des propositions (celle du jeu par défaut). */
  format: string;
  /** Image trouvée par iBox (« Trouvée par iBox »), actuelle ou remplacée depuis. */
  autoUrl: string | null;
  /** Adresse d'origine de l'image actuelle, si elle vient d'une source. */
  currentUrl: string | null;
  /** Sources qui n'ont pas répondu. */
  notes: string[];
  /** La base des vraies boîtes (LaunchBox) se télécharge : redemander un peu plus tard. */
  pending?: boolean;
}

export interface JobProgress {
  phase: "refs" | "games";
  done: number;
  total: number;
  current: string | null;
}

export interface JobSummary {
  games: number;
  metadata: number;
  images: number;
  ambiguous: number;
  notFound: number;
  errors: string[];
}

export interface MetadataStatus {
  steamgriddbKey: boolean;
  /** identifiants ScreenScraper compilés dans cette version (sinon : source absente) */
  screenscraperAvailable: boolean;
  /** compte ScreenScraper relié par le joueur */
  screenscraperLogin: string | null;
  sources: { id: string; fetchedAt: string; items: number }[];
  cacheBytes: number;
  mediaCount: number;
}

export interface FetchOptions {
  providers: ProviderId[];
  region: Region;
  /** Langue de l'interface : titres et résumés GameTDB en français seulement en français. */
  language: string;
}

/** Options courantes, d'après les réglages de l'utilisateur. */
export function currentFetchOptions(): FetchOptions {
  const s = useSettings.getState();
  return {
    providers: (Object.entries({ ...NEW_PROVIDERS, ...s.metadataProviders }) as [ProviderId, boolean][]).filter(([, on]) => on).map(([id]) => id),
    region: s.preferredRegion,
    // pas encore de langue enregistrée : celle que l'interface affiche (système, sinon anglais)
    language: s.language ?? defaultLang(),
  };
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) throw new Error("Disponible uniquement dans l'application Windows.");
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new Error(typeof e === "string" ? e : e instanceof Error ? e.message : "Erreur inattendue.");
  }
}

export const metadataApi = {
  fetch: (gameIds: number[] | null, opts: { force?: boolean; refreshRefs?: boolean } = {}) =>
    call<JobSummary>("metadata_fetch", {
      gameIds,
      force: opts.force ?? false,
      refreshRefs: opts.refreshRefs ?? false,
      options: currentFetchOptions(),
    }),
  cancel: () => call<void>("metadata_cancel"),
  status: () => call<MetadataStatus>("metadata_status"),
  /**
   * Propositions, de la plus adaptée à la moins adaptée ; `query` : autre nom ou lien d'une
   * page SteamGridDB ; `format` : console dont on veut la jaquette (celle du jeu si absent) ;
   * `aspect` : largeur / hauteur de sa jaquette (grilles carrées pour les boîtes presque carrées).
   */
  candidates: async (gameId: number, kind: MediaKind, query?: string, format?: string, aspect?: number) => {
    // aperçu web de développement : propositions simulées (aucune source n'est appelée)
    if (import.meta.env.DEV && !isTauri()) return (await import("./metadataDemo")).demoCandidates(kind, format ?? "pc", query);
    return call<CandidatesPage>("media_candidates", { gameId, kind, options: currentFetchOptions(), query: query?.trim() || null, format: format ?? null, aspect: aspect ?? null });
  },
  apply: (gameId: number, kind: MediaKind, c: Candidate) =>
    call<MediaRef>("media_apply", { gameId, kind, url: c.url, provider: c.provider, sourceGame: c.sourceGame ?? null }),
  importFile: (gameId: number, kind: MediaKind, path: string) => call<MediaRef>("media_import", { gameId, kind, path }),
  /** Image depuis un lien direct (https) collé par l'utilisateur. */
  importUrl: (gameId: number, kind: MediaKind, url: string) => call<MediaRef>("media_import_url", { gameId, kind, url }),
  remove: (gameId: number, kind: MediaKind, slot = 0) => call<void>("media_remove", { gameId, kind, slot }),
  /** Octets d'une image du cache. */
  read: (gameId: number, kind: MediaKind, slot = 0) => call<ArrayBuffer>("media_read", { gameId, kind, slot }),
  clearCache: () => call<number>("media_clear_cache"),
  setKey: (provider: "steamgriddb", key: string) => call<void>("provider_key_set", { provider, key }),
  deleteKey: (provider: "steamgriddb") => call<void>("provider_key_delete", { provider }),

  async onProgress(cb: (p: JobProgress) => void): Promise<() => void> {
    if (!isTauri()) return () => undefined;
    const { listen } = await import("@tauri-apps/api/event");
    return listen<JobProgress>("meta://progress", (e) => cb(e.payload));
  },

  /** Sélecteur d'image locale (PNG, JPEG, WebP). */
  async pickImage(): Promise<string | null> {
    if (!isTauri()) return null;
    // Android : sélecteur d'iBox, qui donne un vrai chemin (le système donnerait une adresse `content://`)
    if (usePlatform.getState().android) {
      const { androidApi } = await import("./android");
      return androidApi.pickFile({ title: "Choisir une image", exts: ["png", "jpg", "jpeg", "webp", "gif"] });
    }
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({
      multiple: false,
      title: "Choisir une image",
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
    });
    return typeof picked === "string" ? picked : null;
  },
};

export function formatBytes(bytes: number): string {
  const units = byteUnits();
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toLocaleString(uiLocale(), { maximumFractionDigits: v < 10 && u > 0 ? 1 : 0 })} ${units[u]}`;
}
