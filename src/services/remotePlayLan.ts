/**
 * Remote Play en réseau local (Rust › remote_play::lan, docs/REMOTE-PLAY.md §18) : un appareil du
 * même réseau rejoint la partie d'un PC Windows, sans compte iNetbox ni Internet. L'hôte ouvre sa
 * partie au réseau ; l'appareil la trouve, demande à entrer, et le même code à 6 chiffres
 * s'affiche des deux côtés : il n'entre que si la personne devant le PC accepte.
 */
import { create } from "zustand";
import { isTauri } from "./native";
import { sound } from "./sound";
import type { GuestProfile } from "./remotePlay";
import type { GuestBackend, GuestJoin, SourceChoice } from "./remotePlayOnline";

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** Partie de ce PC ouverte au réseau local (hôte). */
export interface LanState {
  open: boolean;
  profile: GuestProfile | null;
  source: string | null;
  /** Adresse à saisir sur l'appareil si la recherche ne trouve pas le PC. */
  address: string | null;
}

/** Appareil qui demande à entrer, à accepter devant le PC. */
export interface LanPrompt {
  id: string;
  device: string;
  code: string;
  watch: boolean;
}

/** Partie ouverte trouvée sur le réseau. */
export interface LanHost {
  id: string;
  name: string;
  addr: string;
  game: string | null;
  mode: "play" | "watch";
  seats: number;
}

/** Demande envoyée par cet appareil : code à comparer avec celui du PC. */
export interface LanRequest {
  addr: string;
  hostName: string;
  code: string;
  watch: boolean;
  /** `confirming` : code confirmé, en attente de l'accord donné devant le PC. */
  stage: "compare" | "confirming";
}

export const lanApi = {
  open: (profile: GuestProfile, source: SourceChoice, confirmed = false) => invoke<LanState>("remote_play_lan_open", { args: { profile, source, confirmed } }),
  close: () => invoke<LanState>("remote_play_lan_close"),
  state: () => invoke<LanState>("remote_play_lan_state"),
  prompt: () => invoke<LanPrompt | null>("remote_play_lan_prompt"),
  decide: (id: string, accept: boolean) => invoke<void>("remote_play_lan_decide", { id, accept }),
  discover: () => invoke<LanHost[]>("remote_play_lan_discover"),
  join: (addr: string, watch: boolean) => invoke<{ code: string; hostName: string }>("remote_play_lan_join", { addr, watch }),
  confirm: (same: boolean) => invoke<GuestJoin>("remote_play_lan_confirm", { same }),
  answer: (sdp: string) => invoke<void>("remote_play_lan_answer", { sdp }),
  candidates: (candidates: string[]) => invoke<void>("remote_play_lan_candidates", { candidates }),
  leave: () => invoke<void>("remote_play_lan_leave"),
};

export const lanBackend: GuestBackend = {
  kind: "lan",
  answer: lanApi.answer,
  candidates: lanApi.candidates,
  guestState: async () => undefined,
};

interface LanStore {
  /** Hôte : partie ouverte au réseau. */
  state: LanState | null;
  /** Hôte : demande à accepter. */
  prompt: LanPrompt | null;
  /** Appareil : demande en cours. */
  request: LanRequest | null;
  /** Appareil : session en cours. */
  join: GuestJoin | null;
  /** Fin annoncée par le PC (`undefined` tant que la session continue). */
  ended: string | null | undefined;
  error: string | null;
}

export const useRemotePlayLan = create<LanStore>(() => ({ state: null, prompt: null, request: null, join: null, ended: undefined, error: null }));

const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : String((e as { message?: string })?.message ?? e));

/** Demande à rejoindre une partie (trouvée ou saisie par adresse). */
export async function requestJoin(addr: string, watch: boolean): Promise<void> {
  useRemotePlayLan.setState({ error: null });
  try {
    const r = await lanApi.join(addr, watch);
    useRemotePlayLan.setState({ request: { addr, hostName: r.hostName, code: r.code, watch, stage: "compare" } });
  } catch (e) {
    useRemotePlayLan.setState({ error: errText(e) });
    throw e;
  }
}

/** Code comparé : `same` faux annule. Sinon attend l'accord du PC, puis ouvre la vue de jeu. */
export async function confirmJoin(same: boolean): Promise<void> {
  const req = useRemotePlayLan.getState().request;
  if (!req) return;
  if (!same) {
    useRemotePlayLan.setState({ request: null });
    void lanApi.confirm(false).catch(() => undefined);
    return;
  }
  useRemotePlayLan.setState({ request: { ...req, stage: "confirming" } });
  try {
    const join = await lanApi.confirm(true);
    useRemotePlayLan.setState({ request: null, join, ended: undefined, error: null });
  } catch (e) {
    useRemotePlayLan.setState({ request: null, error: errText(e) });
  }
}

export function cancelJoin(): void {
  useRemotePlayLan.setState({ request: null });
  void lanApi.leave().catch(() => undefined);
}

export function leaveLan(): void {
  useRemotePlayLan.setState({ join: null, ended: undefined });
  void lanApi.leave().catch(() => undefined);
}

/** Écoute des évènements natifs (couche globale) ; renvoie la fonction de détachement. */
export function attachRemotePlayLan(): () => void {
  if (!isTauri()) return () => undefined;
  let alive = true;
  const offs: (() => void)[] = [];
  void lanApi.state().then((state) => alive && useRemotePlayLan.setState({ state }), () => undefined);
  void lanApi.prompt().then((prompt) => alive && useRemotePlayLan.setState({ prompt }), () => undefined);
  void import("@tauri-apps/api/event").then(async ({ listen }) => {
    const add = async <T>(name: string, f: (p: T) => void) => {
      const off = await listen<T>(name, (e) => f(e.payload));
      if (alive) offs.push(off);
      else off();
    };
    await add<LanPrompt | null>("rp-lan-prompt", (prompt) => {
      if (prompt) sound.play("open");
      useRemotePlayLan.setState({ prompt });
    });
    await add<LanState>("rp-lan-state", (state) => useRemotePlayLan.setState({ state }));
    await add<{ reason: string | null }>("rp-lan-ended", (p) => {
      if (useRemotePlayLan.getState().join) useRemotePlayLan.setState({ ended: p.reason ?? null });
    });
  });
  return () => {
    alive = false;
    offs.forEach((off) => off());
  };
}
