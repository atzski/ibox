import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./native";
import { create } from "zustand";
import { call, useInetbox, type InetUser } from "./inetbox";
import { CARD_KEYS, cardOf, cardSettings, customized, gameKey, planCardSync, type RemoteCard } from "./profileSync";
import { useSettings, type AvatarChoice } from "./settings";
import { useLibrary } from "./library";
import { getArtCanvas } from "@/art/covers";
import type { Game } from "@/domain/types";
import { storePlaytime } from "./pc";
import { matchRaProgress, syncRaProgress } from "./achievementProgress";

/**
 * Social « vivant » : photo de profil visible des amis, jeux en commun (si
 * l'utilisateur partage sa bibliothèque), notifications en bas à droite.
 */

export { gameKey };

/** Petite image JPEG carrée (photo de profil partagée). */
function square(source: CanvasImageSource, w: number, h: number, size = 96) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const side = Math.min(w, h);
  c.getContext("2d")!.drawImage(source, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
  return c.toDataURL("image/jpeg", 0.82);
}

/** Version partageable de la photo de profil (les images locales deviennent une miniature). */
export async function shareableAvatar(choice: AvatarChoice | null, size = 96): Promise<AvatarChoice | null> {
  if (!choice) return null;
  if (choice.type === "image") {
    const img = new Image();
    img.src = choice.dataUrl;
    await img.decode();
    return { type: "image", dataUrl: square(img, img.naturalWidth, img.naturalHeight, size) };
  }
  if (choice.type === "game") {
    const game = useLibrary.getState().realGames.find((g) => g.id === choice.gameId);
    if (!game) return null;
    const canvas = await getArtCanvas(game, "front");
    return { type: "image", dataUrl: square(canvas, canvas.width, canvas.height, size) };
  }
  return choice;
}

/**
 * Carte de joueur suivie par le compte (`profileSync.ts`). À la première
 * connexion d'un appareil qui a déjà sa propre carte, iBox demande laquelle garder.
 */
export const useCardQuestion = create<{ account: string | null }>(() => ({ account: null }));
/** Compte dont la carte a été comparée à celle de l'appareil (l'envoi peut suivre). */
let reconciled = "";
/** Carte du compte en cours d'application : pas de nouvelle date. */
let applying = false;
let pulling = false;

/** Reprend la carte du compte (photo en bonne qualité comprise). */
async function pullCard(user: InetUser): Promise<boolean> {
  if (pulling) return false;
  // les favoris sont retrouvés dans la bibliothèque : attendre qu'elle soit lue
  if (useLibrary.getState().status !== "ready") return false;
  pulling = true;
  try {
    const remote = await call<RemoteCard>("profileCard");
    if (useInetbox.getState().user?.id !== user.id) return false;
    applying = true;
    try { useSettings.setState({ ...cardSettings(remote, useLibrary.getState().realGames), profileCardAccount: user.id }); }
    finally { applying = false; }
    reconciled = user.id;
    return true;
  } catch { return false; }
  finally { pulling = false; }
}

/** Compare la carte de l'appareil et celle du compte ; vrai quand l'envoi peut suivre. */
async function reconcileCard(user: InetUser): Promise<boolean> {
  if (user.profileUpdatedAt === undefined || reconciled === user.id) return true;
  if (useCardQuestion.getState().account !== null) return false;
  const s = useSettings.getState();
  const plan = planCardSync({ remote: user.profileUpdatedAt, local: s.profileCardUpdatedAt, linked: s.profileCardAccount === user.id, customized: customized(s) });
  if (plan === "ask") { useCardQuestion.setState({ account: user.displayName }); return false; }
  if (plan === "pull") { await pullCard(user); return false; }
  useSettings.setState({ profileCardAccount: user.id, profileCardUpdatedAt: s.profileCardUpdatedAt ?? Date.now() });
  reconciled = user.id;
  return true;
}

/** Réponse à la question de la première connexion. */
export async function answerCardQuestion(useAccount: boolean) {
  const user = useInetbox.getState().user;
  useCardQuestion.setState({ account: null });
  if (!user) return;
  // reprendre celle du compte : la date locale la plus ancienne possible, la reprise suit
  if (useAccount) { useSettings.setState({ profileCardAccount: user.id, profileCardUpdatedAt: 0 }); lastAvatar = ""; await syncAvatar(); return; }
  // garder celle de l'appareil : elle devient la plus récente et remplace celle du compte
  useSettings.setState({ profileCardAccount: user.id, profileCardUpdatedAt: Date.now() });
  reconciled = user.id;
  lastAvatar = "";
  await syncAvatar();
}

let lastAvatar = "";
/** Dernière photo en bonne qualité envoyée (compte → photo) : elle ne repart que si elle change. */
let lastFull = "";
let lastLibrary = "";
let libraryTimer: number | undefined;
let appearanceRevision = 0;

const covers = new WeakMap<Game, Promise<string | undefined>>();
function featuredCover(game: Game) {
  const cached = covers.get(game);
  if (cached) return cached;
  const pending = getArtCanvas(game, "front").then((source) => {
    const canvas = document.createElement("canvas");
    for (const height of [224, 160, 112]) {
      canvas.height = height;
      canvas.width = Math.max(1, Math.round(height * source.width / source.height));
      canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
      const cover = canvas.toDataURL("image/jpeg", 0.75);
      if (cover.length <= 16000) return cover;
    }
  }).catch(() => { covers.delete(game); return undefined; });
  covers.set(game, pending);
  return pending;
}

async function syncAvatar() {
  const user = useInetbox.getState().user;
  if (!user || !useInetbox.getState().socialSupported) return;
  const revision = ++appearanceRevision;
  const settings = useSettings.getState();
  const games = useLibrary.getState().realGames;
  const featured = (settings.profileFeaturedGames ?? (settings.profileGame ? [settings.profileGame] : []))
    .flatMap((id) => games.find((game) => game.id === id) ?? []).slice(0, 3);
  if (!games.length && (settings.profileFeaturedGames?.length || settings.profileGame) && useLibrary.getState().status !== "ready") return;
  // carte suivie par le compte : comparer d'abord, puis envoyer seulement si l'appareil est en avance
  const tracked = user.profileUpdatedAt !== undefined;
  if (tracked) {
    if (!await reconcileCard(user)) return;
    const remoteAt = useInetbox.getState().user?.profileUpdatedAt ?? -1;
    const localAt = useSettings.getState().profileCardUpdatedAt ?? 0;
    if (remoteAt > localAt) { await pullCard(user); return; }
    if (localAt === remoteAt) return;
  }
  const [shared, full, featuredGames] = await Promise.all([
    shareableAvatar(settings.profileAvatar).catch(() => null),
    tracked ? shareableAvatar(settings.profileAvatar, 256).catch(() => null) : null,
    Promise.all(featured.map(async (game) => ({ title: game.title.slice(0, 160), platformId: game.platformId, cover: settings.profileFavoriteCovers?.[game.id] ?? await featuredCover(game) }))),
  ]);
  if (revision !== appearanceRevision || useInetbox.getState().user?.id !== user.id) return;
  const appearance = user.privacy.publicProfile !== undefined
    ? { avatar: shared, bio: (settings.profileBio ?? "").trim().slice(0, 120), accent: settings.profileAccent ?? "#88CBF5" }
    : { avatar: shared };
  const base = user.featuredGames !== undefined
    ? { ...appearance, banner: settings.profileBannerImage ?? null, featuredGames }
    : appearance;
  const latest = useSettings.getState();
  const payload = tracked
    ? { ...base, card: cardOf(latest), profileUpdatedAt: latest.profileCardUpdatedAt ?? Date.now() }
    : base;
  // photo en bonne qualité (~30 Ko) : seulement si elle a changé. Même miniature que celle du compte,
  // ou même photo déjà envoyée : le compte l'a déjà, le serveur garde celle qu'il a.
  const fullKey = `${user.id}|${JSON.stringify(full)}`;
  const known = fullKey === lastFull || JSON.stringify(shared ?? null) === JSON.stringify(useInetbox.getState().user?.avatar ?? null);
  const sent = tracked && !known ? { ...payload, avatarFull: full } : payload;
  const json = JSON.stringify(payload);
  if (json === lastAvatar) return;
  lastAvatar = json;
  try {
    const next = await call<typeof user>("profile", sent);
    if (tracked) lastFull = fullKey;
    useInetbox.setState((s) => s.user?.id === user.id ? { user: { ...s.user, avatar: next.avatar, card: next.card, profileUpdatedAt: next.profileUpdatedAt } } : s);
    // un autre appareil a modifié la carte entre-temps : la sienne est gardée, on la reprend
    if (tracked && (next.profileUpdatedAt ?? 0) > (useSettings.getState().profileCardUpdatedAt ?? 0)) await pullCard(next);
  } catch { if (lastAvatar === json) lastAvatar = ""; }
}

function syncLibrary() {
  window.clearTimeout(libraryTimer);
  libraryTimer = window.setTimeout(() => {
    const user = useInetbox.getState().user;
    if (!user?.privacy.shareLibrary || !useInetbox.getState().socialSupported) { lastLibrary = ""; return; }
    const games = [...new Set(useLibrary.getState().realGames.map((g: Game) => gameKey(g.platformId, g.title)))].slice(0, 5000);
    // le temps de jeu compte aussi : une partie de plus renvoie les statistiques
    const json = JSON.stringify([games, useLibrary.getState().realGames.map((g: Game) => Math.round((g.playSeconds ?? 0) / 60))]);
    if (json === lastLibrary) return;
    lastLibrary = json;
    call("library", { games })
      // puis temps de jeu et succès (un iNetbox plus ancien ne connaît pas cette route : ignoré)
      .then(() => libraryStatsFor(useLibrary.getState().realGames))
      .then((stats) => (stats.length ? call("libraryStats", { stats }) : undefined))
      .catch(() => { lastLibrary = ""; });
  }, 3000);
}

type LibraryStat = [key: string, seconds: number, earned: number | null, total: number | null];

/**
 * Temps de jeu et succès RetroAchievements de chaque jeu partagé (fiche d'un jeu : les amis qui
 * l'ont aussi). Plusieurs versions du même jeu : le plus long temps, la meilleure progression.
 */
export function libraryStats(games: Game[], ra: Parameters<typeof matchRaProgress>[0] = []): LibraryStat[] {
  const out = new Map<string, LibraryStat>();
  for (const g of games) {
    const key = gameKey(g.platformId, g.title);
    const store = g.platformId === "pc" ? (storePlaytime(g) ?? 0) * 60 : 0;
    const seconds = Math.max(0, Math.round(Math.max(g.playSeconds ?? 0, store)));
    const progress = matchRaProgress(ra, g.platformId, g.title);
    const prev = out.get(key);
    const earned = progress ? progress.earned : null;
    out.set(key, [
      key,
      Math.max(seconds, prev?.[1] ?? 0),
      earned !== null && (prev?.[2] ?? -1) < earned ? earned : (prev?.[2] ?? null),
      earned !== null && (prev?.[2] ?? -1) < earned ? progress!.total : (prev?.[3] ?? null),
    ]);
  }
  return [...out.values()].filter((s) => s[1] > 0 || s[2] !== null).slice(0, 5000);
}

async function libraryStatsFor(games: Game[]): Promise<LibraryStat[]> {
  const user = useSettings.getState().raUsername;
  const ra = user ? await syncRaProgress(user).catch(() => []) : [];
  return libraryStats(games, ra);
}

function syncToasts() {
  const s = useSettings.getState();
  // famille « Amis » réglée sur le centre seulement : plus de carte, la nouvelle reste dans le centre
  const friendsOnScreen = (s.noticeDisplay?.friends ?? "screen") === "screen";
  void invoke("toast_enabled", { enabled: s.notificationsEnabled !== false && !s.doNotDisturb, friends: s.friendAlerts !== false && friendsOnScreen }).catch(() => undefined);
}

/** Notification cliquée : iBox revient et ouvre ce qui la concerne. */
export interface ToastPayload {
  kind: "game" | "request" | "message" | "invite" | "update" | "notice" | "clip";
  friendId: string;
  name: string;
  avatar?: AvatarChoice | null;
  gameTitle?: string;
  platformId?: string;
  body?: string;
  /** Clic sur « Accepter » d'une demande d'ami. */
  accept?: boolean;
  /** Notifications d'iBox (kind « notice ») : pictogramme, ton et destination. */
  icon?: import("@/components/ui/Icon").IconName;
  tone?: "info" | "ok" | "warn";
  link?: import("./links").AppLink | null;
  image?: string | null;
  /** Clip gardé (kind « clip », iClips) : son nom. */
  clip?: string;
  /** Invitation Remote Play (kind « invite »). */
  remotePlay?: boolean;
  /** Invitation Online Multiplayer (kind « invite », jeu RetroArch en ligne). */
  netplay?: boolean;
  inviteId?: string;
  /** Demande à rejoindre reçue par l'hôte (kind « invite », `netplay`) : clic, le salon s'ouvre pour répondre. */
  joinRequest?: boolean;
  requestId?: string;
  mode?: "watch" | "play";
}
export type FriendsTarget = { view: "requests" } | { view: "add" } | { view: "chat"; friendId: string } | { view: "profile"; friendId: string } | { view: "list" };

/** Rouvre une nouvelle depuis sa carte ou depuis le centre de notifications. */
export const openToast = (p: ToastPayload) => onToastClick(p);

/**
 * Nouvelle montrée en bas à droite → gardée dans le centre de notifications (sans son : la carte
 * a joué le sien). L'activité des amis suit le réglage « Activité des amis » ; famille coupée : rien.
 */
async function logToast(p: ToastPayload & { fromCenter?: boolean }) {
  const s = useSettings.getState();
  if (s.notificationsEnabled === false || (p.kind === "game" && s.friendAlerts === false)) return;
  const [{ noticeFromToast }, { categoryOf, displayOf, useNotifications }] = await Promise.all([import("./toastLog"), import("./notifications")]);
  const n = noticeFromToast(p);
  if (!n || displayOf(categoryOf(n), s) === "off") return;
  useNotifications.getState().push(n);
}

function onToastClick(p: ToastPayload) {
  if (p.kind === "clip") {
    // le Studio du plugin qui garde les clips (iClips)
    void import("./plugins").then(async ({ listPlugins, openPluginScreen }) => {
      const list = await listPlugins(false).catch(() => null);
      const plugin = list?.plugins.find((x) => x.screen && x.installed?.enabled && x.permissions.includes("clips"));
      if (plugin) await openPluginScreen(plugin.id, useSettings.getState().language ?? "en").catch(() => undefined);
    });
    return;
  }
  if (p.kind === "update" || p.kind === "notice") {
    const link = p.kind === "update" ? { kind: "update" as const } : p.link;
    if (link) void import("./links").then(({ openLink }) => openLink(link));
    return;
  }
  if (p.kind === "invite" && p.netplay && p.joinRequest) {
    void import("./netplay").then(({ useNetplay }) => useNetplay.setState({ shown: true }));
    return;
  }
  if (p.kind === "invite" && p.netplay && p.inviteId) {
    const inviteId = p.inviteId;
    void import("./netplay").then(({ openNetplayInvite }) => openNetplayInvite(inviteId));
    return;
  }
  if (p.kind === "invite" && p.remotePlay && p.inviteId) {
    const inviteId = p.inviteId;
    void import("./remotePlayOnline").then(({ openInvite }) => openInvite(inviteId));
    return;
  }
  let target: FriendsTarget = { view: "list" };
  if (p.kind === "request") {
    if (p.accept) void useInetbox.getState().act("accept", undefined, p.friendId);
    else target = { view: "requests" };
  } else if (p.kind === "message") target = { view: "chat", friendId: p.friendId };
  else if (p.kind === "game") target = { view: "profile", friendId: p.friendId };
  window.dispatchEvent(new CustomEvent("ibox:open-friends", { detail: target }));
}

export function attachSocial() {
  if (!isTauri()) return () => undefined;
  syncToasts();
  const offSettings = useSettings.subscribe((s, p) => {
    // carte modifiée sur cet appareil (pas un changement de joueur ni la reprise du compte) : nouvelle date
    if (!applying && s.activeProfileId === p.activeProfileId && s.profileCardUpdatedAt === p.profileCardUpdatedAt && CARD_KEYS.some((k) => s[k] !== p[k])) {
      useSettings.setState({ profileCardUpdatedAt: Date.now() });
    }
    if (s.activeProfileId !== p.activeProfileId) reconciled = "";
    if (s.notificationsEnabled !== p.notificationsEnabled || s.friendAlerts !== p.friendAlerts || s.doNotDisturb !== p.doNotDisturb || s.noticeDisplay !== p.noticeDisplay) syncToasts();
    if (s.profileAvatar !== p.profileAvatar || s.profileBio !== p.profileBio || s.profileAccent !== p.profileAccent || s.profileBannerImage !== p.profileBannerImage || s.profileFeaturedGames !== p.profileFeaturedGames || s.profileFavoriteCovers !== p.profileFavoriteCovers || s.profileGame !== p.profileGame) void syncAvatar();
  });
  const offSocial = useInetbox.subscribe((s, p) => {
    if (s.user?.id !== p.user?.id) { reconciled = ""; useCardQuestion.setState({ account: null }); }
    if (s.user?.id !== p.user?.id || s.socialSupported !== p.socialSupported || (s.user?.featuredGames === undefined) !== (p.user?.featuredGames === undefined)) { lastAvatar = ""; lastLibrary = ""; void syncAvatar(); }
    // carte modifiée depuis un autre appareil (relue à chaque actualisation)
    else if (s.user?.profileUpdatedAt !== p.user?.profileUpdatedAt) void syncAvatar();
    if (s.status === "online" && p.status !== "online") void syncAvatar();
    if (s.user?.privacy.shareLibrary !== p.user?.privacy.shareLibrary || s.socialSupported !== p.socialSupported) syncLibrary();
  });
  const offLibrary = useLibrary.subscribe((s, p) => {
    if (s.realGames !== p.realGames) syncLibrary();
    if (s.realGames !== p.realGames || (s.status === "ready" && p.status !== "ready")) void syncAvatar();
  });
  let offClick: (() => void) | undefined;
  let offLog: (() => void) | undefined;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<ToastPayload>("toast-click", (e) => onToastClick(e.payload))).then((off) => { offClick = off; });
  void import("@tauri-apps/api/event").then(({ listen }) => listen<ToastPayload>("toast-log", (e) => void logToast(e.payload))).then((off) => { offLog = off; });
  return () => { offSettings(); offSocial(); offLibrary(); offClick?.(); offLog?.(); };
}
