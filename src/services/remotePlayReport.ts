/**
 * Rapport d'essai Remote Play : un résumé texte de la session, copié dans le presse-papiers pour
 * être collé sur Discord. Toujours en anglais (lu par l'équipe, quelle que soit la langue du
 * joueur). Ne contient jamais d'adresse IP, de nom de compte, de nom d'ami ni de nom de jeu :
 * seulement des mesures, des états et les messages d'erreur d'iBox.
 */
import { getAppInfo } from "./native";
import { usePlatform } from "./platform";
import { remotePlayApi, type HostStats } from "./remotePlay";
import type { GuestStats } from "./remotePlayGuest";
import type { GuestNetwork } from "./nativeGuest";

/**
 * Version d'iBox et système, pour l'en-tête du rapport. `host` : ajoute la version de Windows et
 * la carte graphique (diagnostic de l'hôte), sans jamais échouer.
 */
export async function reportSystem(host = false): Promise<{ version: string; os: string }> {
  const info = await getAppInfo().catch(() => null);
  const p = usePlatform.getState();
  let os = p.steamDeck ?? (p.os === "windows" ? "Windows" : "Linux");
  if (p.gameMode) os += ", Game Mode";
  if (host) {
    const d = await remotePlayApi.diagnoseHost().catch(() => null);
    if (d) {
      const gpu = d.gpus[0]?.name;
      os = `${d.windowsLabel} (${d.windowsBuild})${gpu ? ` · ${gpu}` : ""}`;
    }
  }
  return { version: info?.version ?? "?", os };
}

const num = (v: number | null | undefined, digits = 0, unit = "") =>
  v === null || v === undefined || Number.isNaN(v) ? "-" : `${v.toFixed(digits)}${unit}`;

const PATH: Record<string, string> = { internet: "direct, Internet", lan: "direct, local network", loopback: "this PC" };
const NAT: Record<string, string> = { open: "open", consistent: "consistent", symmetric: "symmetric", noResponse: "no STUN response" };

const PORT_MAP: Record<string, string> = {
  mapped: "opened",
  off: "off in settings",
  noGateway: "no UPnP router answered",
  refused: "refused by the router",
  noPublicAddress: "router has no public address (double NAT or carrier NAT)",
};

const path = (p: string | null | undefined) => (p ? (PATH[p] ?? p) : "-");
const nat = (n: string | null | undefined) => (n ? (NAT[n] ?? n) : "-");

/**
 * Retire d'un message les adresses IP (v4 ou v6, avec port) et les noms donnés (ami, hôte),
 * remplacés par `[ip]` et `[friend]`.
 */
export function scrub(text: string, names: readonly string[] = []): string {
  let out = text
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, "[ip]")
    // IPv6 : « :: » ou au moins 4 « : » (une heure comme 10:19:00 n'en a que 2)
    .replace(/\[?(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}\]?(?::\d+)?/gi, (m) =>
      m.includes("::") || (m.match(/:/g)?.length ?? 0) >= 4 ? "[ip]" : m,
    );
  for (const name of names) {
    const n = name.trim();
    if (n) out = out.split(n).join("[friend]");
  }
  return out;
}

interface Common {
  version: string;
  os: string;
  /** Noms à masquer dans les messages (ami, hôte). */
  names?: readonly string[];
  /** Étape de la session (`live`, `failed`…) ou `null` si inconnue. */
  stage: string | null;
  error: string | null;
  elapsedS?: number | null;
}

export interface HostReportInput extends Common {
  stats: HostStats | null;
  /** Pilote ViGEmBus : répond, absent, ou inconnu. */
  padDriver: boolean | null;
  guestPadWaiting: boolean;
  /** Un jeu lancé par iBox dans RetroArch écoute le Network RetroPad. */
  retroarch?: boolean;
  /** Joueurs de RetroArch tenus par des invités (Network RetroPad, sans ViGEmBus). */
  retropadPlayers?: readonly number[];
  /** Invités en plus du premier. */
  extraGuests: number;
}

export interface GuestReportInput extends Common {
  /** `native` (str0m + WebCodecs) ou `webview` (WebRTC du WebView). */
  engine: string | null;
  mode: "play" | "watch";
  stats: GuestStats | null;
  network: GuestNetwork | null;
  peerPackets: number | null;
  /** Manette vue par iBox (nom du modèle seulement). */
  pad: string | null;
  firewallBlocked: number | null;
}

function head(role: string, i: Common): string[] {
  const lines = [`iBox ${i.version} · ${role} · ${i.os}`];
  const state = i.stage ? `Session: ${i.stage}` : "Session: -";
  lines.push(i.elapsedS ? `${state} · ${Math.round(i.elapsedS)} s` : state);
  if (i.error) lines.push(`Error: ${scrub(i.error, i.names)}`);
  return lines;
}

/** Voie de la manette des invités : Network RetroPad (RetroArch) ou ViGEmBus. */
function padRoute(i: HostReportInput): string {
  const players = i.retropadPlayers ?? [];
  const vigem = i.padDriver === null ? "unknown" : i.padDriver ? "OK" : i.guestPadWaiting ? "missing, a guest controller is waiting" : "missing";
  if (players.length > 0) {
    return `Network RetroPad (RetroArch, player${players.length > 1 ? "s" : ""} ${players.join(", ")}) · ViGEmBus ${i.padDriver ? "not used" : vigem}`;
  }
  return `ViGEmBus (${vigem})${i.retroarch ? " · Network RetroPad ready (RetroArch)" : ""}`;
}

export function hostReport(i: HostReportInput): string {
  const lines = head("host", i);
  const s = i.stats;
  if (s) {
    lines.push(`Connection: ${s.connected ? path(s.path) : `not connected (${s.state})`} · NAT IPv4 ${nat(s.natV4)} · IPv6 ${nat(s.natV6)}`);
    if (s.portMap) lines.push(`Router port (UPnP): ${PORT_MAP[s.portMap] ?? s.portMap}`);
    if (s.error) lines.push(`Transport error: ${scrub(s.error, i.names)}`);
    if (s.connectMs !== null) lines.push(`Connected in ${num(s.connectMs, 0, " ms")}`);
    lines.push(
      `Latency: image ${num(s.guestLatencyMs, 0, " ms")} · this PC ${num(s.hostMsP50, 1, " ms")} (max ${num(s.hostMsMax, 1, " ms")}) · round trip ${num(s.rttMs, 1, " ms")} · jitter ${num(s.jitterMs, 1, " ms")}`,
    );
    const res = s.resolution ? `${s.resolution[0]}x${s.resolution[1]}` : "-";
    lines.push(`Video: ${res} · ${num(s.fps, 0)} fps · sent ${num(s.sentKbps / 1000, 1, " Mbit/s")} (target ${num(s.targetKbps / 1000, 1)}, estimate ${num(s.bweKbps === null ? null : s.bweKbps / 1000, 1)})`);
    lines.push(`Encoder: ${s.encoder ?? "-"} · median ${num(s.encodeMsP50, 1, " ms")} (max ${num(s.encodeMsMax, 1, " ms")}) · skipped frames ${s.framesSkipped}`);
    lines.push(`Loss: ${num(s.lossPct, 2, " %")} · keyframes ${s.keyframes} · PLI ${s.plis} · NACK ${s.nacks} · bitrate changes ${s.bitrateChanges}`);
    const inp = s.inputs;
    lines.push(`Inputs: received ${inp.received} · injected ${inp.injected} · refused ${inp.rejected + inp.denied} · failed ${inp.failed} · input delay ${num(s.inputMsP50, 1, " ms")}`);
  } else {
    lines.push("Connection: no statistics");
  }
  lines.push(`Guest controller driver: ${padRoute(i)}`);
  if (i.extraGuests > 0) lines.push(`Extra guests: ${i.extraGuests}`);
  return lines.join("\n");
}

export function guestReport(i: GuestReportInput): string {
  const lines = head(`guest (${i.mode === "play" ? "player" : "spectator"})`, i);
  lines.push(`Receiver: ${i.engine ?? "-"}`);
  const n = i.network;
  if (n) lines.push(`Network: NAT IPv4 ${nat(n.natV4)} · IPv6 ${nat(n.natV6)} · IPv6 here ${n.ipv6 ? "yes" : "no"}, on host ${n.hostIpv6 ? "yes" : "no"}`);
  if (i.peerPackets !== null) lines.push(`Packets from host: ${i.peerPackets}`);
  if (i.firewallBlocked !== null) lines.push(`Windows firewall: ${i.firewallBlocked > 0 ? `${i.firewallBlocked} rule(s) blocking iBox` : "OK"}`);
  const s = i.stats;
  if (s) {
    const l = s.latency;
    lines.push(`Connection: ${s.state}`);
    lines.push(`Latency: image ${num(l.totalMs ?? s.captureToDisplayMs, 0, " ms")} (host ${num(l.hostMs)} / network ${num(l.networkMs)} / here ${num(l.guestMs, 0, " ms")}) · round trip ${num(s.rttMs, 1, " ms")} · input ping ${num(s.pingMs, 1, " ms")}`);
    lines.push(`Video: ${s.resolution ?? "-"} · ${num(s.fps, 0)} fps · ${num(s.bitrateKbps === null ? null : s.bitrateKbps / 1000, 1, " Mbit/s")}`);
    const hw = s.hardwareDecoder === null ? "" : s.hardwareDecoder ? ", hardware" : ", software";
    lines.push(`Decoder: ${s.decoder ?? "-"}${hw} · decode ${num(s.decodeMs, 1, " ms")} · jitter buffer ${num(s.jitterBufferMs, 0, " ms")}`);
    lines.push(`Loss: ${num(s.lossPct, 2, " %")} · lost packets ${num(s.packetsLost)} · dropped frames ${num(s.framesDropped)} · freezes ${num(s.freezeCount)}`);
  } else {
    lines.push("Connection: no statistics");
  }
  if (i.mode === "play") lines.push(`Controller: ${i.pad ? i.pad.replace(/\s*\(.*\)\s*$/, "") : "none detected"}`);
  return lines.join("\n");
}
