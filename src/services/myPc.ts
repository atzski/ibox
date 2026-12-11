/**
 * « Depuis mon PC » : jouer aux jeux de son PC Windows depuis ses autres appareils, sur le réseau
 * local (Rust › remote_play::mypc, docs/PC-STREAM.md). Ce service porte les commandes natives,
 * la demande d'appairage affichée sur le PC et la partie en cours sur l'appareil.
 */
import { create } from "zustand";
import { isTauri } from "./native";
import { sound } from "./sound";
import type { GuestBackend, GuestJoin } from "./remotePlayOnline";

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export interface MyPcDevice {
  id: string;
  name: string;
  pairedAt: number;
  lastSeen: number | null;
}

export interface MyPcConfig {
  canHost: boolean;
  enabled: boolean;
  listening: number | null;
  /** Adresse de ce PC à saisir sur l'appareil si la recherche ne le trouve pas. */
  address: string | null;
  error: string | null;
  name: string;
  defaultName: string;
  lockAtEnd: boolean;
  maxKbps: number | null;
  monitor: string | null;
  matchResolution: boolean;
  hideScreen: boolean;
  monitors: MyPcMonitor[];
  devices: MyPcDevice[];
}

export interface MyPcMonitor {
  device: string;
  width: number;
  height: number;
  primary: boolean;
}

export type MyPcSettings = Pick<MyPcConfig, "enabled" | "name" | "lockAtEnd" | "maxKbps" | "monitor" | "matchResolution" | "hideScreen">;

export interface PcView {
  id: string;
  name: string;
  online: boolean;
  paired: boolean;
  addr: string | null;
  canWake: boolean;
}

export interface LinkView {
  id: string;
  name: string;
  paired: boolean;
}

export interface PcGame {
  id: number;
  title: string;
  platform: string;
  favorite: boolean;
  lastPlayed: string | null;
  hasCover: boolean;
}

export interface PairPrompt {
  id: string;
  device: string;
  code: string;
}

export const myPcApi = {
  config: () => invoke<MyPcConfig>("mypc_config"),
  setConfig: (c: MyPcSettings) => invoke<MyPcConfig>("mypc_set_config", { args: c }),
  revoke: (id: string) => invoke<MyPcConfig>("mypc_revoke", { id }),
  pairPrompt: () => invoke<PairPrompt | null>("mypc_pair_prompt"),
  pairDecide: (id: string, accept: boolean) => invoke<void>("mypc_pair_decide", { id, accept }),
  discover: () => invoke<PcView[]>("mypc_discover"),
  connect: (addr: string, id: string | null) => invoke<LinkView>("mypc_connect", { addr, id }),
  pairAccount: () => invoke<LinkView | null>("mypc_pair_account"),
  pairBegin: () => invoke<string>("mypc_pair_begin"),
  pairConfirm: (same: boolean) => invoke<LinkView>("mypc_pair_confirm", { same }),
  games: () => invoke<PcGame[]>("mypc_games"),
  cover: (id: number) => invoke<string | null>("mypc_cover", { id }),
  play: (game: number | null, width: number | null, height: number | null, fps: number | null) => invoke<{ offer: string; hostName: string }>("mypc_play", { game, width, height, fps }),
  answer: (sdp: string) => invoke<void>("mypc_answer", { sdp }),
  candidates: (candidates: string[]) => invoke<void>("mypc_candidates", { candidates }),
  stop: () => invoke<void>("mypc_stop"),
  disconnect: () => invoke<void>("mypc_disconnect"),
  wake: (id: string) => invoke<void>("mypc_wake", { id }),
  forget: (id: string) => invoke<void>("mypc_forget", { id }),
};

export const myPcBackend: GuestBackend = {
  kind: "mypc",
  answer: myPcApi.answer,
  candidates: myPcApi.candidates,
  guestState: async () => undefined,
};

/**
 * Taille de cet écran en pixels réels (le PC peut s'y adapter) et taille du flux demandée : la
 * hauteur de l'écran (bornée), 60 images par seconde.
 */
export function streamSize(): { width: number; height: number; fps: number } {
  const ratio = window.devicePixelRatio || 1;
  const w = Math.round(window.screen.width * ratio);
  const h = Math.round(window.screen.height * ratio);
  return { width: w, height: Math.max(720, Math.min(2160, h)), fps: 60 };
}

interface MyPcStore {
  /** Hôte : demande d'appairage à accepter devant ce PC. */
  prompt: PairPrompt | null;
  /** Invité : partie en cours (vue plein écran) et fin annoncée par le PC. */
  join: GuestJoin | null;
  ended: string | null | undefined;
  /** Jaquettes reçues du PC, par jeu (cache de la session). */
  covers: Record<number, string | null>;
}

export const useMyPc = create<MyPcStore>(() => ({ prompt: null, join: null, ended: undefined, covers: {} }));

/** Lance une partie sur le PC connecté et ouvre la vue de jeu. */
export async function playOnPc(game: number | null): Promise<void> {
  const { width, height, fps } = streamSize();
  const r = await myPcApi.play(game, width, height, fps);
  useMyPc.setState({
    ended: undefined,
    join: { sessionId: "mypc", offer: r.offer, hostName: r.hostName, mode: "play", safetyCode: "", trust: "verified", stunServers: [] },
  });
}

export function leavePc() {
  useMyPc.setState({ join: null, ended: undefined });
  void myPcApi.stop().catch(() => undefined);
}

/**
 * Jaquettes du PC : une file, une demande à la fois (le lien répond dans l'ordre), la plus
 * récente d'abord (la tuile qui vient d'apparaître à l'écran). Une partie lancée n'attend donc
 * jamais plus d'une jaquette en cours de route.
 */
const coverQueue: number[] = [];
let coverBusy = false;

export function wantCover(id: number) {
  const s = useMyPc.getState();
  if (s.covers[id] !== undefined || coverQueue.includes(id)) return;
  coverQueue.push(id);
  void pumpCovers();
}

/** Tuile sortie de l'écran avant son tour : sa jaquette n'est plus prioritaire. */
export function dropCover(id: number) {
  const i = coverQueue.indexOf(id);
  if (i >= 0) coverQueue.splice(i, 1);
}

async function pumpCovers() {
  if (coverBusy) return;
  coverBusy = true;
  try {
    for (let id = coverQueue.pop(); id !== undefined; id = coverQueue.pop()) {
      if (useMyPc.getState().covers[id] !== undefined) continue;
      const url = await myPcApi.cover(id).catch(() => null);
      useMyPc.setState((s) => ({ covers: { ...s.covers, [id]: url } }));
    }
  } finally {
    coverBusy = false;
  }
}

/** Nouveau PC : ses jeux sont numérotés autrement, les jaquettes déjà reçues ne valent plus. */
export function resetCovers() {
  coverQueue.length = 0;
  useMyPc.setState({ covers: {} });
}

/**
 * Écoute du natif (une fois, fenêtre principale) : demande d'appairage sur le PC, jeu à lancer
 * pour un appareil, fin de partie annoncée par le PC.
 */
export function attachMyPc(launch: (gameId: number) => void, autoPaired: (device: string) => void): () => void {
  if (!isTauri()) return () => undefined;
  let off: Array<() => void> = [];
  let closed = false;
  void (async () => {
    const { listen } = await import("@tauri-apps/api/event");
    const subs = await Promise.all([
      listen<PairPrompt | null>("mypc-pair", (e) => useMyPc.setState({ prompt: e.payload })),
      listen<{ gameId: number }>("mypc-launch", (e) => launch(e.payload.gameId)),
      listen<{ device: string }>("mypc-auto", (e) => autoPaired(e.payload.device)),
      listen<{ reason: string | null }>("mypc-ended", (e) => {
        if (!useMyPc.getState().join) return;
        useMyPc.setState({ ended: e.payload.reason ?? null });
        sound.play("myPcEnd");
      }),
    ]);
    if (closed) subs.forEach((u) => u());
    else off = subs;
    const prompt = await myPcApi.pairPrompt().catch(() => null);
    if (prompt) useMyPc.setState({ prompt });
  })();
  return () => {
    closed = true;
    off.forEach((u) => u());
  };
}
