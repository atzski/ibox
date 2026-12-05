import { useEffect, useState } from "react";
import { create } from "zustand";
import { isTauri } from "./native";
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
  id: string; kind: "screenshot" | "clip"; game: string | null; platformId: string | null; caption: string;
  size: number; createdAt: number; hasThumb?: boolean; authorId: string; authorName: string; avatar: AvatarChoice | null; mine: boolean;
  reactions?: Partial<Record<ReactionKey, number>>; myReaction?: ReactionKey | null; commentCount?: number;
  /** Masquée par la modération : seul son auteur la voit encore. */
  hidden?: "reports" | "moderation" | null;
}
export interface ShareComment {
  id: string; body: string; createdAt: number; authorId: string; authorName: string; avatar: AvatarChoice | null; mine: boolean; canDelete: boolean;
  /** Réponse : commentaire d'origine (un seul niveau). */
  parentId?: string | null;
  hidden?: "reports" | "moderation" | null;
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
  hidden: "reports" | "moderation" | null; authorId: string; authorName: string; reports: { reason: string; note: string; createdAt: number }[];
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
  settings: (clips: boolean, hotkey: boolean, clip: ClipSettings, outputDevice?: string | null, micDevice?: string | null) =>
    (isTauri() ? invoke<void>("capture_settings", { clips, hotkey, clip, outputDevice: outputDevice ?? null, micDevice: micDevice ?? null }) : Promise.resolve()),
};

export const community = {
  feed: () => call<FeedAnswer>("shares").then((r) => {
    useModeration.setState({ supported: r.moderation !== undefined, role: r.moderation?.role ?? null, open: r.moderation?.open ?? 0, suspension: r.suspension ?? null });
    return r.items;
  }),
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
