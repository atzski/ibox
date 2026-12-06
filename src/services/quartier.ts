import { call, useInetbox, type InetFriend } from "./inetbox";
import type { SharedCapture } from "./community";
import type { AvatarChoice } from "./settings";

/**
 * Le quartier d'iBox Community : une maison par ami (et la sienne), colorée selon son état, avec
 * sa phrase ou son jeu au-dessus ; « Ça bouge » raconte ce qui s'y passe (parties, partages, succès).
 */
export type HouseState = "online" | "game" | "offline";
export const HOUSE_LINE_MAX = 60;

export function houseState(f: Pick<InetFriend, "status" | "gameTitle">): HouseState {
  if (f.status === "offline") return "offline";
  return f.gameTitle ? "game" : "online";
}

/** Ordre des maisons : en jeu, puis en ligne, puis favoris, puis par nom. */
export function houseOrder<T extends Pick<InetFriend, "status" | "gameTitle" | "favorite" | "displayName">>(friends: readonly T[]): T[] {
  const rank = { game: 0, online: 1, offline: 2 } as const;
  return [...friends].sort((a, b) => rank[houseState(a)] - rank[houseState(b)] || Number(!!b.favorite) - Number(!!a.favorite) || a.displayName.localeCompare(b.displayName));
}

/** Sa phrase : enregistrée sur son compte iNetbox (vide pour l'effacer). */
export const setHouseLine = (line: string) => useInetbox.getState().act("profile", { houseLine: line.replace(/\s+/g, " ").trim().slice(0, HOUSE_LINE_MAX) });

export interface ActivityPlay { friendId: string; displayName: string; avatar: AvatarChoice | null; gameTitle: string; platformId: string | null; startedAt: number }
export interface ActivityAchievement { friendId: string; displayName: string; avatar: AvatarChoice | null; source: "steam" | "ra"; gameTitle: string; platformId: string | null; title: string; unlockedAt: number }
export interface Activity { items: ActivityPlay[]; achievements: ActivityAchievement[] }

/** Parties et succès récents des amis (les succès : iNetbox 0.25.0). */
export const fetchActivity = () => call<Partial<Activity>>("activity").then((r): Activity => ({ items: r.items ?? [], achievements: r.achievements ?? [] }));

/** Ce que la fiche d'un ami apprend au quartier (`/v1/friends/:id/profile`). */
export interface FriendProfile {
  games?: number | null;
  featuredGames?: { title: string; platformId: string }[];
  achievementHighlight?: { source: string; title: string; earned: number; total: number } | null;
}

/** Fiches de quelques amis (six au plus), lues en même temps ; une fiche illisible est simplement absente. */
export async function fetchProfiles(ids: readonly string[]): Promise<Record<string, FriendProfile>> {
  const answers = await Promise.allSettled(ids.slice(0, 6).map((id) => call<FriendProfile>("friendProfile", undefined, id)));
  const out: Record<string, FriendProfile> = {};
  answers.forEach((a, i) => { if (a.status === "fulfilled" && a.value) out[ids[i]] = a.value; });
  return out;
}

export type FactIcon = "quote" | "shelf" | "star" | "trophy" | "gamepad" | "online";
type Who = { id: string; who: string; whoId: string; avatar: AvatarChoice | null; at: number };
export type Happening =
  | Who & { kind: "play"; game: string; platformId: string | null }
  | Who & { kind: "achievement"; game: string; title: string; source: "steam" | "ra" }
  | Who & { kind: "moment" | "home"; game: string | null; shareId: string }
  /** Une info sur un ami : sa phrase, sa collection, son jeu mis en avant, sa semaine… */
  | Who & { kind: "fact"; icon: FactIcon; what: string; subject?: string };

const WEEK_MS = 7 * 24 * 3600 * 1000;

/**
 * Une info au hasard sur chaque ami (`random` : tirage entre 0 et 1, fixé par le test), pour que
 * « Ça bouge » ne soit pas qu'une liste d'événements.
 */
export function friendFacts(friends: readonly InetFriend[], profiles: Readonly<Record<string, FriendProfile>>, activity: Activity, now: number, random: () => number = Math.random): Happening[] {
  const out: Happening[] = [];
  for (const f of friends) {
    const base = { id: `f:${f.id}`, who: f.displayName, whoId: f.id, avatar: f.avatar ?? null, at: now, kind: "fact" as const };
    const p = profiles[f.id];
    const choices: Happening[] = [];
    const line = f.houseLine?.trim();
    if (line) choices.push({ ...base, icon: "quote", what: "", subject: line });
    if (p?.games && p.games > 1) choices.push({ ...base, icon: "shelf", what: `a ${p.games} jeux dans sa collection` });
    const featured = p?.featuredGames?.[0]?.title;
    if (featured) choices.push({ ...base, icon: "star", what: "met en avant", subject: featured });
    const h = p?.achievementHighlight;
    if (h?.title && h.total > 0) choices.push({ ...base, icon: "trophy", what: `a ${h.earned} succès sur ${h.total} dans`, subject: h.title });
    const week = new Set(activity.items.filter((x) => x.friendId === f.id && x.startedAt > now - WEEK_MS).map((x) => x.gameTitle)).size;
    if (week > 1) choices.push({ ...base, icon: "gamepad", what: `a joué à ${week} jeux cette semaine` });
    if (!choices.length && f.status !== "offline" && !f.gameTitle) choices.push({ ...base, icon: "online", what: "est dans le quartier" });
    if (choices.length) out.push(choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))]);
  }
  return out;
}

/** Remet les éléments dans un ordre où la même personne ne revient pas deux fois de suite (quand c'est possible). */
export function spread<T extends { whoId: string }>(items: readonly T[]): T[] {
  const rest = [...items];
  const out: T[] = [];
  while (rest.length) {
    const prev = out[out.length - 1]?.whoId;
    const i = Math.max(0, rest.findIndex((x) => x.whoId !== prev));
    out.push(rest.splice(i, 1)[0]);
  }
  return out;
}

/** Trois événements par personne au plus, et pas plus de deux du même genre. */
const PER_PERSON = 3;
const PER_KIND = 2;

/**
 * « Ça bouge » : ce qui s'est passé dans le quartier cette semaine, le plus récent d'abord, mêlé
 * d'infos sur les amis (`facts`, une tous les trois événements). Une seule partie par ami et par
 * jeu ; les partages du mur viennent des amis et de soi ; personne ne revient deux fois de suite.
 */
export function happenings(activity: Activity, wall: readonly SharedCapture[], quartier: ReadonlySet<string>, now: number, limit = 24, facts: readonly Happening[] = []): Happening[] {
  const since = now - WEEK_MS;
  const out: Happening[] = [];
  const played = new Set<string>();
  for (const p of activity.items) {
    const key = `${p.friendId}|${p.gameTitle}`;
    if (p.startedAt < since || played.has(key)) continue;
    played.add(key);
    out.push({ id: `p:${key}`, kind: "play", who: p.displayName, whoId: p.friendId, avatar: p.avatar, at: p.startedAt, game: p.gameTitle, platformId: p.platformId });
  }
  for (const a of activity.achievements) {
    if (a.unlockedAt < since) continue;
    out.push({ id: `a:${a.friendId}|${a.source}|${a.gameTitle}|${a.title}`, kind: "achievement", who: a.displayName, whoId: a.friendId, avatar: a.avatar, at: a.unlockedAt, game: a.gameTitle, title: a.title, source: a.source });
  }
  for (const s of wall) {
    if (s.createdAt < since || s.hidden || !(s.mine || quartier.has(s.authorId))) continue;
    out.push({ id: `s:${s.id}`, kind: s.kind === "layout" ? "home" : "moment", who: s.authorName, whoId: s.authorId, avatar: s.avatar, at: s.createdAt, game: s.kind === "layout" ? s.caption : s.game, shareId: s.id });
  }
  const count = new Map<string, number>();
  const kept = out.sort((a, b) => b.at - a.at).filter((h) => {
    const person = count.get(h.whoId) ?? 0;
    const kind = count.get(`${h.whoId}|${h.kind}`) ?? 0;
    if (person >= PER_PERSON || kind >= PER_KIND) return false;
    count.set(h.whoId, person + 1);
    count.set(`${h.whoId}|${h.kind}`, kind + 1);
    return true;
  });
  const mixed: Happening[] = [];
  let f = 0;
  kept.forEach((h, i) => {
    mixed.push(h);
    if (i % 3 === 1 && f < facts.length) mixed.push(facts[f++]);
  });
  mixed.push(...facts.slice(f));
  return spread(mixed).slice(0, limit);
}

/** Moment de la semaine : l'image la plus aimée des sept derniers jours (au moins une réaction). */
export function momentOfTheWeek(wall: readonly SharedCapture[], now: number): string | null {
  let best: { id: string; score: number; at: number } | null = null;
  for (const s of wall) {
    if (s.kind === "layout" || s.hidden || s.createdAt < now - WEEK_MS) continue;
    const score = Object.values(s.reactions ?? {}).reduce((n, v) => n + (v ?? 0), 0) + (s.commentCount ?? 0);
    if (score > 0 && (!best || score > best.score || (score === best.score && s.createdAt > best.at))) best = { id: s.id, score, at: s.createdAt };
  }
  return best?.id ?? null;
}
