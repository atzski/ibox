import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { IconName } from "@/components/ui/Icon";
import type { AppLink } from "./links";
import type { SoundCue } from "./sound";

/**
 * Centre de notifications d'iBox : ce qui s'est passé en arrière-plan
 * (nouveaux jeux, actualisation, images récupérées, erreurs). Gardé sur cet
 * ordinateur, 40 au plus.
 */
export interface Notice {
  id: string;
  at: string;
  icon: IconName;
  title: string;
  body?: string;
  tone: "info" | "ok" | "warn";
  read: boolean;
  /** Ancien format : remplacé par `link`. */
  action?: "update";
  /** Où mène un clic sur la notification. */
  link?: AppLink;
  /** Image (badge d'un succès RetroAchievements). */
  image?: string;
  /** Sujet durable (avertissement d'une boutique…) : une seule notification par sujet, remplacée quand il change. */
  key?: string;
  /** Son d'arrivée, quand la notification a le sien (succès rare…). */
  cue?: SoundCue;
}

/** Destination d'une notification (anciennes notifications « update » comprises). */
export function linkOf(n: Pick<Notice, "action" | "link">): AppLink | undefined {
  return n.link ?? (n.action === "update" ? { kind: "update" } : undefined);
}

interface NotifState {
  items: Notice[];
  /** Dernier état notifié de chaque sujet durable (voir `notifyState`). Survit à « Tout effacer ». */
  states: Record<string, string>;
  push: (n: Omit<Notice, "id" | "at" | "read">) => void;
  /** Retient l'état d'un sujet ; `true` s'il diffère du dernier retenu (il faut le dire). */
  remember: (key: string, state: string | null) => boolean;
  markAllRead: () => void;
  markRead: (id: string) => void;
  remove: (id: string) => void;
  clear: () => void;
}

const MAX = 40;

/** Même sujet (`key`), ou même message répété : l'ancienne notification est remplacée. */
export const sameNotice = (a: Pick<Notice, "title" | "body" | "key">, b: Pick<Notice, "title" | "body" | "key">) =>
  a.key || b.key ? a.key === b.key : a.title === b.title && a.body === b.body;

/** Nouvel état des sujets retenus, et s'il faut notifier (`null` : le sujet disparaît, il sera redit s'il revient). */
export function nextStates(states: Record<string, string>, key: string, state: string | null): { states: Record<string, string>; changed: boolean } {
  if (state === null) {
    if (!(key in states)) return { states, changed: false };
    const { [key]: _gone, ...rest } = states;
    return { states: rest, changed: false };
  }
  if (states[key] === state) return { states, changed: false };
  return { states: { ...states, [key]: state }, changed: true };
}

export const useNotifications = create<NotifState>()(
  persist(
    (set, get) => ({
      items: [],
      states: {},
      push: (n) =>
        set((s) => {
          // même message répété, ou même sujet : on rafraîchit l'ancien plutôt que d'empiler
          const rest = s.items.filter((i) => !sameNotice(i, n));
          const item: Notice = { ...n, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at: new Date().toISOString(), read: false };
          return { items: [item, ...rest].slice(0, MAX) };
        }),
      markAllRead: () => set((s) => ({ items: s.items.map((i) => ({ ...i, read: true })) })),
      markRead: (id) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, read: true } : i)) })),
      remove: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
      remember: (key, state) => {
        const next = nextStates(get().states, key, state);
        if (next.states !== get().states) set({ states: next.states });
        return next.changed;
      },
      clear: () => set({ items: [] }),
    }),
    {
      name: "ibox.notifications",
      version: 1,
      migrate: (state) => ({
        states: (state as Partial<NotifState>).states ?? {},
        items: (state as Partial<NotifState>).items?.filter((item) =>
          !(item.title === "Boutique PC" && item.body === "Aucune installation ni aucun raccourci compatible trouvé."),
        ) ?? [],
      }),
    },
  ),
);

/**
 * Android : les alertes « Boutique PC » gardées par une version précédente (la phase 0 lisait
 * encore les boutiques PC) n'ont plus de sens sur l'appareil. Appelé une fois au démarrage.
 */
export const forgetPcStoreNotices = () =>
  useNotifications.setState((s) => ({ items: s.items.filter((i) => i.title !== "Boutique PC") }));

export const notify = (n: Omit<Notice, "id" | "at" | "read">) => {
  // réglage lu sans dépendance circulaire (Paramètres › Notifications)
  let quiet = false;
  try {
    const raw = localStorage.getItem("ibox.settings");
    const st = raw ? JSON.parse(raw)?.state : null;
    if (st?.notificationsEnabled === false) return;
    // Ne pas déranger : gardée dans le centre de notifications, sans son ni carte à l'écran
    quiet = !!st?.doNotDisturb;
    // fenêtres de téléchargement masquées (jaquettes, illustrations, jingles…)
    if (st?.downloadPopups === false && /télécharg|récupér|jingle|illustration|jaquette|image/i.test(`${n.title} ${n.body ?? ""}`)) return;
  } catch {
    /* réglages illisibles : on notifie */
  }
  useNotifications.getState().push(n);
  // un signal discret dans iBox (fenêtre cachée : la carte en bas à droite joue le sien). Android,
  // iBox derrière un émulateur : rien par-dessus le jeu, la notification d'Android a son propre son
  if (quiet) return;
  if (!hiddenOnAndroid()) void import("./sound").then(({ sound }) => sound.play(n.cue ?? (linkOf(n)?.kind === "achievements" ? "achievement" : n.tone === "warn" ? "warn" : "notify"))).catch(() => undefined);
  forwardToScreen(n);
};

/**
 * Sujet durable, relu à chaque synchronisation (avertissement d'une boutique PC…) : notifié une
 * seule fois pour un état donné, puis de nouveau seulement quand cet état change. `state` null :
 * le sujet a disparu (oublié, il sera redit s'il revient). La notification du sujet remplace
 * la précédente au lieu de s'empiler.
 */
export function notifyState(key: string, state: string | null, n: Omit<Notice, "id" | "at" | "read" | "key">) {
  if (useNotifications.getState().remember(key, state)) notify({ ...n, key });
}

/** Android, iBox en arrière-plan (partie en cours) : `data-platform` posé par `services/platform`. */
const hiddenOnAndroid = () =>
  typeof document !== "undefined" && document.visibilityState !== "visible" && document.documentElement.dataset.platform === "android";

/**
 * iBox n'est pas au premier plan (partie en cours, autre fenêtre) : la notification s'affiche
 * aussi en bas à droite de l'écran, par-dessus le jeu. Les amis ont déjà leurs propres fenêtres.
 */
function forwardToScreen(n: Omit<Notice, "id" | "at" | "read">) {
  const link = linkOf(n);
  if (link?.kind === "friends" || link?.kind === "update") return;
  if (typeof document === "undefined" || (document.visibilityState === "visible" && document.hasFocus())) return;
  void import("./native").then(({ isTauri }) => {
    if (!isTauri()) return;
    return import("@tauri-apps/api/core").then(({ invoke }) =>
      invoke("toast_notice", { title: n.title, body: n.body ?? null, icon: n.icon, tone: n.tone, link: link ?? null, image: n.image ?? null }));
  }).catch(() => undefined);
}
export const useUnreadCount = () => useNotifications((s) => s.items.filter((i) => !i.read).length);
