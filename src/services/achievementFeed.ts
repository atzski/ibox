import { call, useInetbox } from "./inetbox";

/**
 * Succès débloqués récemment (Steam, RetroAchievements), envoyés à iNetbox pour « Ça bouge » dans
 * iBox Community. Seulement si le joueur partage son jeu ; iNetbox ne garde qu'une semaine.
 */
export interface UnlockedAchievement { source: "steam" | "ra"; game: string; platformId?: string; title: string; unlockedAt: number }

const WEEK_MS = 7 * 24 * 3600 * 1000;
const sent = new Set<string>();
let waiting: UnlockedAchievement[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

const keyOf = (a: UnlockedAchievement) => `${a.source}|${a.game}|${a.title}`;

/** Ce qui reste à envoyer : récent, pas encore parti, titres tenus aux longueurs du serveur. */
export function freshAchievements(list: readonly UnlockedAchievement[], already: ReadonlySet<string>, now: number): UnlockedAchievement[] {
  const out = new Map<string, UnlockedAchievement>();
  for (const a of list) {
    const game = a.game.trim().slice(0, 160);
    const title = a.title.trim().slice(0, 160);
    if (!game || !title || !Number.isFinite(a.unlockedAt) || a.unlockedAt < now - WEEK_MS) continue;
    const item: UnlockedAchievement = { source: a.source, game, title, unlockedAt: Math.min(Math.round(a.unlockedAt), now), ...(a.platformId ? { platformId: a.platformId.slice(0, 40) } : {}) };
    const key = keyOf(item);
    if (!already.has(key)) out.set(key, item);
  }
  return [...out.values()].sort((a, b) => b.unlockedAt - a.unlockedAt);
}

/** Envoi groupé (un toutes les 30 secondes au plus, 20 succès par envoi). */
export function reportAchievements(list: readonly UnlockedAchievement[]): void {
  const user = useInetbox.getState().user;
  if (!user?.privacy.shareGame) return;
  const fresh = freshAchievements(list, sent, Date.now());
  if (!fresh.length) return;
  for (const a of fresh) sent.add(keyOf(a));
  waiting.push(...fresh);
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    const items = waiting.slice(0, 20);
    waiting = [];
    // échec (serveur ancien, hors ligne) : sans gravité, ces succès repartiront au prochain lancement
    void call<void>("shareAchievements", { items }).catch(() => { for (const a of items) sent.delete(keyOf(a)); });
  }, 30_000);
}

/** Date d'un succès RetroAchievements (« 2026-12-05 21:04:11 », heure UTC). */
export const raTime = (date: string): number => Date.parse(date.includes("T") ? date : `${date.replace(" ", "T")}Z`);
