import { create } from "zustand";
import type { SecondRemote } from "@/components/second/model";

/**
 * Session d'invité en cours (Remote Play entre amis, ou Depuis mon PC), vue de l'extérieur de
 * `GuestView` : l'écran du bas de la Thor la montre (latence, menu, discussion avec l'hôte) et ses
 * touchers reviennent ici (docs/ANDROID.md §37). Sans second écran, seul `GuestView` s'en sert.
 */

export interface GuestLive {
  host: string;
  mypc: boolean;
  /** Remote Play en réseau local : pas d'ami iNetbox, donc pas de discussion. */
  lan?: boolean;
  play: boolean;
  latencyMs: number | null;
  quality: string;
  color: string;
  fps: number | null;
  bitrateKbps: number | null;
  pad: string | null;
  menu: boolean;
  ended: boolean;
}

export interface ChatLine {
  id: string;
  mine: boolean;
  body: string;
  at: number;
  /** Envoi en cours ou refusé (message tapé en bas). */
  pending?: boolean;
  failed?: boolean;
}

/** Ce que l'écran du bas peut demander à la vue de l'invité. */
export interface GuestActions {
  menu: () => void;
  leave: () => void;
}

interface GuestLiveStore {
  live: GuestLive | null;
  actions: GuestActions | null;
  /** Ami qui héberge (Remote Play seulement) : la discussion se fait avec lui. */
  friendId: string | null;
  /** Derniers messages échangés avec l'hôte ; `null` : pas de discussion (Depuis mon PC, hors ligne). */
  chat: ChatLine[] | null;
}

export const useGuestLive = create<GuestLiveStore>(() => ({ live: null, actions: null, friendId: null, chat: null }));

/** Messages gardés pour l'écran du bas. */
export const CHAT_KEEP = 12;
const CHAT_POLL_MS = 3000;

interface Message {
  id: string;
  mine: boolean;
  body: string;
  createdAt: number;
}

/** Fusionne des messages reçus dans la liste (sans doublon, dans l'ordre, les plus récents gardés). */
export function mergeChat(list: ChatLine[] | null, incoming: ChatLine[], keep = CHAT_KEEP): ChatLine[] {
  const base = (list ?? []).filter((m) => !incoming.some((n) => n.id === m.id));
  return [...base, ...incoming].sort((a, b) => a.at - b.at).slice(-keep);
}

/**
 * Discussion avec l'hôte tant que la session dure : relève régulière de la conversation iNetbox
 * (mêmes appels que le panneau Amis). Renvoie l'arrêt.
 */
export function attachGuestChat(friendId: string): () => void {
  let live = true;
  let timer = 0;
  let after = 0;
  useGuestLive.setState({ friendId, chat: null });
  const poll = async (first: boolean) => {
    try {
      const { call } = await import("@/services/inetbox");
      const r = await call<{ items: Message[] }>("conversation", first ? undefined : { after }, friendId);
      if (!live) return;
      const lines = r.items.map((m) => ({ id: m.id, mine: m.mine, body: m.body, at: m.createdAt }));
      after = Math.max(after, ...r.items.map((m) => m.createdAt));
      useGuestLive.setState((s) => ({ chat: first ? lines.slice(-CHAT_KEEP) : mergeChat(s.chat, lines) }));
    } catch {
      if (live && first) useGuestLive.setState((s) => ({ chat: s.chat ?? [] }));
    }
    if (live) timer = window.setTimeout(() => void poll(false), CHAT_POLL_MS);
  };
  void poll(true);
  return () => {
    live = false;
    window.clearTimeout(timer);
    useGuestLive.setState({ friendId: null, chat: null });
  };
}

/** Message tapé sur l'écran du bas, envoyé à l'hôte. */
export async function sayToHost(text: string): Promise<void> {
  const body = text.trim().slice(0, 1000);
  const friendId = useGuestLive.getState().friendId;
  if (!body || !friendId) return;
  const temp: ChatLine = { id: `local-${Date.now()}`, mine: true, body, at: Date.now(), pending: true };
  useGuestLive.setState((s) => ({ chat: mergeChat(s.chat, [temp]) }));
  const swap = (line: ChatLine | null) =>
    useGuestLive.setState((s) => ({ chat: (s.chat ?? []).map((m) => (m.id === temp.id ? (line ?? { ...m, pending: false, failed: true }) : m)) }));
  try {
    const { call } = await import("@/services/inetbox");
    const r = await call<{ id: string; createdAt: number }>("sendMessage", { friendId, body });
    swap({ id: r.id, mine: true, body, at: r.createdAt });
  } catch {
    swap(null);
  }
}

/** État de la session pour l'écran du bas ; `null` hors session. */
export function remoteSecond(): SecondRemote | null {
  const { live, chat } = useGuestLive.getState();
  if (!live) return null;
  return { ...live, chat: live.mypc || live.lan ? null : chat };
}

/** Toucher de l'écran du bas pendant la session. */
export function runRemoteCommand(action: "menu" | "leave" | "say", text?: string): void {
  const { actions } = useGuestLive.getState();
  if (action === "say") return void sayToHost(text ?? "");
  if (action === "menu") actions?.menu();
  else actions?.leave();
}
