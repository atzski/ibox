import type { AvatarChoice, SettingsState } from "./settings";

/**
 * Carte de joueur suivie par le compte iNetbox (iNetbox 0.23.0) : le PC et la
 * console connectés au même compte gardent la même carte. La modification la
 * plus récente gagne ; les jeux favoris sont retrouvés par titre et console.
 * Le reste de l'accueil passe par l'export et l'import (`homeShare.ts`).
 */

/** Clé d'un jeu, identique chez tous les amis : console + titre simplifié. */
export function gameKey(platformId: string, title: string) {
  const t = title.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  return `${platformId}|${t}`.slice(0, 220);
}

/** Champs de la carte en plus du profil public (nom local, bannière, badge, console). */
export interface CardFields { name?: string; banner?: string; bannerPosition?: number; badge?: string; platform?: string }
/** Carte complète du compte (`GET /v1/me/card`, réservée à son propriétaire). */
export interface RemoteCard {
  card: CardFields;
  avatar: AvatarChoice | null;
  bio: string;
  accent: string | null;
  banner: string | null;
  featuredGames: { title: string; platformId: string }[];
  profileUpdatedAt: number | null;
}

/** Réglages qui forment la carte : une modification change sa date. */
export const CARD_KEYS = [
  "profileName", "profileAvatar", "profileAccent", "profileBio", "profileBanner", "profileBannerImage",
  "profileBannerPosition", "profileBadge", "profilePlatform", "profileFeaturedGames", "profileGame", "profileFavoriteCovers",
] as const satisfies readonly (keyof SettingsState)[];

export type CardPlan = "push" | "pull" | "ask" | "none";

/**
 * Que faire en se connectant : envoyer la carte de l'appareil, reprendre celle
 * du compte, ou demander (première connexion d'un appareil qui a déjà sa carte).
 */
export function planCardSync(o: { remote: number | null; local?: number; linked: boolean; customized: boolean }): CardPlan {
  if (o.remote === null) return "push";
  if (!o.linked) return o.customized ? "ask" : "pull";
  const local = o.local ?? 0;
  if (o.remote > local) return "pull";
  if (local > o.remote) return "push";
  return "none";
}

/** L'appareil a déjà sa propre carte (autre chose que le joueur par défaut). */
export function customized(s: Pick<SettingsState, "profileName" | "profileAvatar" | "profileBio" | "profileBannerImage" | "profileFeaturedGames" | "profileCardUpdatedAt">) {
  return s.profileCardUpdatedAt != null || (s.profileName ?? "Joueur") !== "Joueur" || !!s.profileAvatar ||
    !!s.profileBio?.trim() || !!s.profileBannerImage || !!s.profileFeaturedGames?.length;
}

/** Champs `card` envoyés au compte (bornés comme le serveur les accepte). */
export function cardOf(s: Pick<SettingsState, "profileName" | "profileBanner" | "profileBannerPosition" | "profileBadge" | "profilePlatform">): CardFields {
  const card: CardFields = {};
  const name = s.profileName?.trim().slice(0, 24);
  if (name) card.name = name;
  if (s.profileBanner && s.profileBanner.length <= 200) card.banner = s.profileBanner;
  if (typeof s.profileBannerPosition === "number" && Number.isFinite(s.profileBannerPosition)) card.bannerPosition = Math.min(100, Math.max(0, s.profileBannerPosition));
  if (s.profileBadge && s.profileBadge.length <= 60) card.badge = s.profileBadge;
  if (s.profilePlatform && /^[a-z0-9_-]{1,40}$/.test(s.profilePlatform)) card.platform = s.profilePlatform;
  return card;
}

/** Réglages à poser pour reprendre la carte du compte ; les favoris absents de la bibliothèque sont ignorés. */
export function cardSettings(remote: RemoteCard, games: readonly { id: string; title: string; platformId: string }[]): Partial<SettingsState> {
  const byKey = new Map(games.map((g) => [gameKey(g.platformId, g.title), g.id]));
  const featured = [...new Set(remote.featuredGames.flatMap((f) => byKey.get(gameKey(f.platformId, f.title)) ?? []))].slice(0, 3);
  const c = remote.card ?? {};
  return {
    ...(c.name ? { profileName: c.name } : {}),
    profileAvatar: remote.avatar ?? null,
    profileBio: remote.bio || undefined,
    profileAccent: remote.accent ?? undefined,
    profileBannerImage: remote.banner ?? undefined,
    profileBanner: c.banner,
    profileBannerPosition: c.bannerPosition,
    profileBadge: c.badge,
    profilePlatform: c.platform,
    profileFeaturedGames: featured,
    profileGame: featured[0],
    profileFavoriteCovers: undefined,
    profileCardUpdatedAt: remote.profileUpdatedAt ?? undefined,
  };
}
