import { useEffect, useState } from "react";
import { create } from "zustand";
import { isTauri } from "./native";
import { capabilities } from "./capabilities";
import { call } from "./inetbox";
import type { AvatarChoice } from "./settings";

/**
 * Communauté : captures prises avec l'overlay (Alt+X par défaut en jeu), gardées sur ce PC
 * par profil, et partagées sur iNetbox seulement sur demande.
 */
export interface LocalCapture { name: string; kind: "screenshot" | "clip"; game?: string | null; platformId?: string | null; at: number; size: number }
/** Réglages des clips vidéo (voir `clips.rs`). */
export interface ClipSettings { quality: "low" | "medium" | "high" | "max"; seconds: number; systemAudio: boolean; microphone: boolean; systemVolume: number; micVolume: number; tracks: boolean; everywhere: boolean }
export const CLIP_SECONDS_CHOICES = [5, 10, 15, 30, 60, 120] as const;

export interface SharedCapture {
  /** `layout` : accueil partagé dans le mur (iNetbox 0.25.0), son titre dans `caption` */
  id: string; kind: "screenshot" | "clip" | "layout"; game: string | null; platformId: string | null; caption: string;
  size: number; createdAt: number; hasThumb?: boolean; authorId: string; authorName: string; avatar: AvatarChoice | null; mine: boolean;
  reactions?: Partial<Record<ReactionKey, number>>; myReaction?: ReactionKey | null; commentCount?: number;
  /** Masquée par la modération : seul son auteur la voit encore. */
  hidden?: "reports" | "moderation" | "filter" | null;
  /** Accueil : nombre de jeux posés dessus. */
  layoutGames?: number;
}
export interface ShareComment {
  id: string; body: string; createdAt: number; authorId: string; authorName: string; avatar: AvatarChoice | null; mine: boolean; canDelete: boolean;
  /** Réponse : commentaire d'origine (un seul niveau). */
  parentId?: string | null;
  hidden?: "reports" | "moderation" | "filter" | null;
}

/** Motifs de signalement : clés stables côté serveur. */
export const REPORT_REASONS = [
  { key: "minors", label: "Mise en danger de mineurs" },
  { key: "sexual", label: "Contenu sexuel" },
  { key: "violence", label: "Violence ou contenu choquant" },
  { key: "hate", label: "Haine ou discrimination" },
  { key: "harassment", label: "Harcèlement ou menaces" },
  { key: "personal_data", label: "Informations personnelles" },
  { key: "spam", label: "Spam ou arnaque" },
  { key: "other", label: "Autre raison" },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]["key"];
export type ModerationTarget = "share" | "comment";
export type ModerationRole = "owner" | "moderator";
export interface ModerationItem {
  target: ModerationTarget; id: string; shareId: string; game: string | null; text: string; hasThumb: boolean; createdAt: number;
  hidden: "reports" | "moderation" | "filter" | null; authorId: string; authorName: string; reports: { reason: string; note: string; createdAt: number }[];
}
export interface ModerationPage {
  role: ModerationRole; items: ModerationItem[];
  suspensions: { id: string; name: string; until: number | null; note: string; createdAt: number }[];
  team: { id: string; name: string; role: ModerationRole }[];
  /** Modération depuis Discord (iNetbox 0.21.0) : absent sur un serveur plus ancien. */
  discord?: { available: boolean; linked: boolean };
  log: { id: string; action: string; target: string; note: string; createdAt: number; moderator: string | null; subject: string | null }[];
}
interface FeedAnswer {
  quota?: ShareQuota; layoutQuota?: ShareQuota;
  items: SharedCapture[]; moderation?: { role: ModerationRole; open: number } | null; suspension?: { until: number | null; note: string } | null;
}
interface ModerationState { supported: boolean; role: ModerationRole | null; open: number; suspension: { until: number | null; note: string } | null }
export const NO_MODERATION: ModerationState = { supported: false, role: null, open: 0, suspension: null };
/** Ce que le fil dit du compte : rôle dans l'équipe, suspension. `supported` : serveur 0.20.0 ou plus récent. */
export const useModeration = create<ModerationState>(() => NO_MODERATION);

export const moderation = {
  report: (target: ModerationTarget, id: string, reason: ReportReason, note: string) => call<void>("report", { target, id, reason, note }),
  page: () => call<ModerationPage>("moderation").then((p) => {
    useModeration.setState({ role: p.role, open: p.items.filter((x) => x.reports.length > 0).length });
    return p;
  }),
  act: (target: ModerationTarget, id: string, action: "hide" | "restore" | "remove") => call<void>("moderate", { target, id, action, note: "" }),
  suspend: (id: string, days: 1 | 7 | 30 | null, note: string) => call<void>("suspend", { days, note }, id),
  unsuspend: (id: string) => call<void>("unsuspend", undefined, id),
  grant: (id: string) => call<void>("grantModerator", undefined, id),
  revoke: (id: string) => call<void>("revokeModerator", undefined, id),
  /** Code à usage unique (10 minutes) à taper dans /link sur le serveur Discord. */
  discordCode: () => call<{ code: string; expiresAt: number }>("discordLink"),
  discordUnlink: () => call<void>("discordUnlink"),
};

/** Publications des dernières 24 heures (iNetbox 0.18.0 : trois par jour glissant). */
export interface ShareQuota { limit: number; used: number; resetAt: number | null }

/** Phrase sous le bouton Partager : places restantes, ou attente avant la prochaine publication. */
export function quotaText(quota: ShareQuota | null, now: number): string | null {
  if (!quota) return null;
  const left = quota.limit - quota.used;
  if (left > 0 || quota.resetAt === null) return left === 1 ? "Encore 1 publication possible aujourd’hui" : `Encore ${left} publications possibles aujourd’hui`;
  const minutes = Math.max(1, Math.ceil((quota.resetAt - now) / 60_000));
  return minutes < 60
    ? `Trois publications par jour au plus : la prochaine sera possible dans ${minutes} min.`
    : `Trois publications par jour au plus : la prochaine sera possible dans ${Math.ceil(minutes / 60)} h.`;
}
/** Même phrase pour les accueils partagés (deux par jour). */
export function layoutQuotaText(quota: ShareQuota | null, now: number): string | null {
  if (!quota) return null;
  const left = quota.limit - quota.used;
  if (left > 0 || quota.resetAt === null) return left === 1 ? "Encore 1 accueil possible aujourd’hui" : `Encore ${left} accueils possibles aujourd’hui`;
  const minutes = Math.max(1, Math.ceil((quota.resetAt - now) / 60_000));
  return minutes < 60
    ? `Deux accueils par jour au plus : le prochain sera possible dans ${minutes} min.`
    : `Deux accueils par jour au plus : le prochain sera possible dans ${Math.ceil(minutes / 60)} h.`;
}
export const quotaFull = (quota: ShareQuota | null, now: number) => !!quota && quota.used >= quota.limit && quota.resetAt !== null && quota.resetAt > now;

/** Réactions de la Communauté : clés stables côté serveur, émoji et nom côté iBox. */
export const REACTIONS = [
  { key: "love", emoji: "❤️", label: "J’adore" },
  { key: "fire", emoji: "🔥", label: "Le feu" },
  { key: "lol", emoji: "😂", label: "Trop drôle" },
  { key: "wow", emoji: "😮", label: "Waouh" },
  { key: "gg", emoji: "🏆", label: "GG" },
  { key: "clap", emoji: "👏", label: "Bravo" },
] as const;
export type ReactionKey = (typeof REACTIONS)[number]["key"];
export type ReactionSummary = { reactions: Partial<Record<ReactionKey, number>>; myReaction: ReactionKey | null };

/** Petits mots tout prêts pour commenter d'un clic (ou d'un bouton de manette). */
export const QUICK_COMMENTS = ["GG ! 🏆", "Trop fort 🔥", "Magnifique ✨", "Haha 😂", "Quel moment ! 😮", "On s’en fait une ? 🎮"];

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export type ComposedPost = { game?: string | null; platform?: string | null; caption?: string; mentions?: string[] };

/** JSON lisible dans un en-tête HTTP : tout caractère hors ASCII imprimable devient une séquence d'échappement. */
export function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(/[^ -~]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

export const captures = {
  list: () => (isTauri() ? invoke<LocalCapture[]>("captures_list") : Promise.resolve([])),
  remove: (name: string) => invoke<void>("captures_delete", { name }),
  folder: () => invoke<void>("captures_folder"),
  share: (name: string, caption?: string, mentions: string[] = []) => invoke<{ id: string }>("community_share", { name, caption: caption ?? null, mentions }),
  /** Publication composée (capture annotée) : PNG brut, et jeu, légende et mentions en en-tête. */
  /** `thumb` : miniature du fil déjà prête (PNG animé), placée après l'image ; sinon faite par le natif. */
  shareImage: async (png: Uint8Array, post: ComposedPost, thumb?: Uint8Array | null) => {
    if (!isTauri()) throw { message: "Disponible dans l’application Windows." };
    const { invoke } = await import("@tauri-apps/api/core");
    let body = png;
    if (thumb?.length) {
      body = new Uint8Array(png.length + thumb.length);
      body.set(png);
      body.set(thumb, png.length);
    }
    return invoke<{ id: string }>("community_share_image", body, { headers: { "x-post": asciiJson(thumb?.length ? { ...post, thumb: thumb.length } : post) } });
  },
  settings: (clips: boolean, clip: ClipSettings, outputDevice?: string | null, micDevice?: string | null) =>
    (isTauri() ? invoke<void>("capture_settings", { clips, clip, outputDevice: outputDevice ?? null, micDevice: micDevice ?? null }) : Promise.resolve()),
};

const moderationOf = (r: FeedAnswer) =>
  useModeration.setState({ supported: r.moderation !== undefined, role: r.moderation?.role ?? null, open: r.moderation?.open ?? 0, suspension: r.suspension ?? null });
const layouts = new Map<string, Promise<string>>();

/** Photo de l'accueil prête à partager (le temps de revenir dans iBox Community, qui se démonte entre-temps). */
export interface HomeDraft { preview: Uint8Array; thumb: Uint8Array; url: string }
export const useHomeDraft = create<{ draft: HomeDraft | null; set: (d: HomeDraft | null) => void }>((set, get) => ({
  draft: null,
  set: (draft) => {
    const old = get().draft;
    if (old && old !== draft) URL.revokeObjectURL(old.url);
    set({ draft });
  },
}));

/**
 * Dernière photo de l'accueil, prise quand l'onglet Accueil reste affiché un instant (dix minutes au
 * plus entre deux, ou dès que l'accueil change). Gardée en mémoire seulement : « Partager mon accueil »
 * l'ouvre aussitôt, sans changer d'onglet ; rien ne part tant que le joueur ne partage pas.
 */
const useHomeShot = create<{ shot: { preview: Uint8Array; thumb: Uint8Array; at: number; layout: unknown } | null }>(() => ({ shot: null }));
let shooting = false;
const SHOT_MAX_AGE = 10 * 60_000;

export function useHomeShotCache(active: boolean, layout: unknown) {
  useEffect(() => {
    if (!active || !isTauri()) return;
    const current = useHomeShot.getState().shot;
    if (current && current.layout === layout && Date.now() - current.at < SHOT_MAX_AGE) return;
    const timer = setTimeout(async () => {
      // seulement iBox au premier plan, sans fenêtre par-dessus l'accueil
      if (shooting || document.visibilityState !== "visible" || !document.hasFocus() || document.querySelector("[role=dialog]")) return;
      shooting = true;
      try {
        const shot = await community.homeSnapshot();
        URL.revokeObjectURL(shot.url);
        useHomeShot.setState({ shot: { preview: shot.preview, thumb: shot.thumb, at: Date.now(), layout } });
      } catch {
        // pas de photo cette fois : « Partager mon accueil » passera par l'onglet Accueil
      } finally {
        shooting = false;
      }
    }, 1800);
    return () => clearTimeout(timer);
  }, [active, layout]);
}

/** La photo gardée, prête pour la fenêtre de partage (son adresse est libérée avec le brouillon). */
export function takeHomeShot(): HomeDraft | null {
  const shot = useHomeShot.getState().shot;
  if (!shot) return null;
  return { preview: shot.preview, thumb: shot.thumb, url: URL.createObjectURL(new Blob([shot.preview as BlobPart], { type: "image/jpeg" })) };
}

export const community = {
  feed: () => call<FeedAnswer>("shares").then((r) => { moderationOf(r); return r.items; }),
  /** Mur d'iBox Community : images et accueils partagés, et ce qu'il reste à publier aujourd'hui. */
  wall: () => call<FeedAnswer>("wall").then((r) => { moderationOf(r); return { items: r.items, quota: r.quota ?? null, layoutQuota: r.layoutQuota ?? null }; }),
  /** Description d'un accueil du mur (JSON), gardée en mémoire : elle ne change jamais. */
  layout: (id: string) => {
    let hit = layouts.get(id);
    if (!hit) {
      hit = invoke<string>("community_layout", { id });
      hit.catch(() => layouts.delete(id));
      layouts.set(id, hit);
    }
    return hit;
  },
  /**
   * Photo de l'accueil à l'écran : aperçu et miniature JPEG. Capture de la fenêtre là où iBox sait la
   * faire (Windows) ; ailleurs (Android, Linux), la page se repeint elle-même (`homePhoto.ts`, §39) ;
   * accueil sur l'écran du bas : c'est sa page qui se photographie.
   */
  homeSnapshot: async (): Promise<HomeDraft> => {
    const draft = (preview: Uint8Array, thumb: Uint8Array): HomeDraft =>
      ({ preview, thumb, url: URL.createObjectURL(new Blob([preview as BlobPart], { type: "image/jpeg" })) });
    const { currentSplitLayout, requestBottomShot } = await import("./secondScreen");
    if (currentSplitLayout() === "bottom") {
      const { fromBase64 } = await import("./homePhoto");
      const shot = await requestBottomShot();
      return draft(fromBase64(shot.preview), fromBase64(shot.thumb));
    }
    if (!capabilities().capture) {
      const { photographPage } = await import("./homePhoto");
      const shot = await photographPage();
      return draft(shot.preview, shot.thumb);
    }
    const bytes = new Uint8Array(await invoke<ArrayBuffer>("home_snapshot"));
    const size = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
    return draft(bytes.slice(4, 4 + size), bytes.slice(4 + size));
  },
  /** Accueil partagé dans le mur : aperçu, description allégée et miniature à la suite, tailles et titre en en-tête. */
  /** `files` : images qu'iBox joint depuis le disque (collections, cases Décoration, fond, étagères). */
  shareLayout: async (title: string, manifest: string, games: number, draft: HomeDraft, files?: { art: { id: number; kinds: string[] }[]; wallpaper: boolean; shelf: boolean }, tiles: { id: string; bytes: Uint8Array }[] = []) => {
    if (!isTauri()) throw { message: "Disponible dans l’application Windows." };
    const { invoke } = await import("@tauri-apps/api/core");
    const layout = new TextEncoder().encode(manifest);
    // images des cases Jeu à la fin du corps, annoncées dans `files.tiles` (iBox les met dans le zip joint)
    const extra = files ? tiles : [];
    const body = new Uint8Array(draft.preview.length + layout.length + draft.thumb.length + extra.reduce((n, t) => n + t.bytes.length, 0));
    body.set(draft.preview);
    body.set(layout, draft.preview.length);
    let at = draft.preview.length + layout.length;
    body.set(draft.thumb, at);
    at += draft.thumb.length;
    for (const t of extra) { body.set(t.bytes, at); at += t.bytes.length; }
    const sent = files ? { ...files, tiles: extra.map((t) => ({ id: t.id, size: t.bytes.length })) } : undefined;
    const post = { title, games, preview: draft.preview.length, layout: layout.length, thumb: draft.thumb.length, ...(sent ? { files: sent } : {}) };
    return invoke<{ id: string }>("community_share_layout", body, { headers: { "x-post": asciiJson(post) } });
  },
  /** Publications du jour ; null avec un serveur plus ancien (sans limite quotidienne). */
  quota: () => call<{ quota?: ShareQuota }>("shares").then((r) => r.quota ?? null),
  remove: (id: string) => call<void>("deleteShare", undefined, id),
  react: (id: string, emoji: ReactionKey | null) =>
    emoji ? call<ReactionSummary>("react", { emoji }, id) : call<ReactionSummary>("unreact", undefined, id),
  comments: (id: string) => call<{ items: ShareComment[] }>("comments", undefined, id).then((r) => r.items),
  comment: (id: string, body: string, opts: { parentId?: string; mentions?: string[] } = {}) =>
    call<{ id: string }>("comment", { body, ...(opts.parentId ? { parentId: opts.parentId } : {}), ...(opts.mentions?.length ? { mentions: opts.mentions } : {}) }, id),
  removeComment: (id: string) => call<void>("deleteComment", undefined, id),
};

/**
 * Adresse locale (blob) d'une capture du PC ou d'un partage, libérée au démontage.
 * `thumb` : miniature légère du partage (fil), gardée en cache disque comme l'image.
 */
export function useCaptureUrl(source: { local: string } | { shared: string; thumb?: boolean } | null): string | null {
  const key = source ? ("local" in source ? `l:${source.local}` : `s:${source.shared}:${source.thumb ? 1 : 0}`) : "";
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!source || !isTauri()) return;
    let alive = true;
    let made: string | null = null;
    void (async () => {
      try {
        const bytes = "local" in source
          ? await invoke<ArrayBuffer>("captures_read", { name: source.local })
          : await invoke<ArrayBuffer>("community_media", { id: source.shared, thumb: !!source.thumb });
        if (!alive) return;
        const name = "local" in source ? source.local : "";
        const head = new Uint8Array(bytes.slice(0, 3));
        const type = name.endsWith(".mp4") ? "video/mp4" : name.endsWith(".gif") || head[0] === 0x47 ? "image/gif" : head[0] === 0xff ? "image/jpeg" : "image/png";
        made = URL.createObjectURL(new Blob([bytes], { type }));
        setUrl(made);
      } catch {
        if (alive) setUrl(null);
      }
    })();
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return url;
}

export function formatBytes(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`;
}
