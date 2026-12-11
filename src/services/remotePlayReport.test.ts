import { describe, expect, it } from "vitest";
import type { HostStats } from "./remotePlay";
import type { GuestStats } from "./remotePlayGuest";
import { guestReport, hostReport, scrub } from "./remotePlayReport";

const hostStats: HostStats = {
  state: "connected",
  connected: true,
  error: null,
  connectMs: 840,
  elapsedS: 312,
  rttMs: 21.4,
  lossPct: 0.31,
  packetsLost: 12,
  jitterMs: 1.2,
  bweKbps: 18000,
  targetKbps: 15000,
  sentKbps: 14200,
  fps: 60,
  frames: 18000,
  keyframes: 3,
  plis: 2,
  firs: 0,
  nacks: 5,
  bitrateChanges: 4,
  encoder: "NVIDIA NVENC H.264",
  resolution: [1920, 1080],
  encodeMsP50: 1.6,
  encodeMsMax: 4.2,
  captureWaitMsP50: 2,
  sendQueueMsP50: 0.4,
  sendQueueMsMax: 3,
  hostMsP50: 4.1,
  hostMsMax: 9.8,
  inputMsP50: 0.3,
  inputMsMax: 1.1,
  framesSkipped: 0,
  guestLatencyMs: 38,
  guestDisplayMs: 12,
  localCandidate: "192.168.1.20:50000",
  remoteCandidate: "203.0.113.7:61000",
  path: "internet",
  natV4: "consistent",
  natV6: null,
  portMap: "mapped",
  inputs: { received: 900, rejected: 0, denied: 0, injected: 900, failed: 0, pings: 300 },
};

const guestStats: GuestStats = {
  state: "connected",
  rttMs: 22,
  pingMs: 24,
  fps: 60,
  bitrateKbps: 14000,
  jitterMs: 1,
  packetsLost: 3,
  lossPct: 0.1,
  jitterBufferMs: 6,
  decodeMs: 2.3,
  framesDropped: 1,
  freezeCount: 0,
  resolution: "1920x1080",
  decoder: "WebCodecs H.264",
  hardwareDecoder: true,
  captureToDisplayMs: 40,
  latency: { totalMs: 38, hostMs: 4, networkMs: 22, guestMs: 12 },
  minimalBuffer: true,
};

describe("rapport d'essai Remote Play", () => {
  it("masque les adresses IP et les noms", () => {
    expect(scrub("échec vers 203.0.113.7:61000 et [2001:db8::1]:5000")).toBe("échec vers [ip] et [ip]");
    expect(scrub("Camille a terminé la session.", ["Camille"])).toBe("[friend] a terminé la session.");
    expect(scrub("coupure à 10:19:00")).toBe("coupure à 10:19:00");
  });

  it("résume l'hôte sans adresse ni nom", () => {
    const text = hostReport({
      version: "1.0.65",
      os: "Windows 11 (26100)",
      stage: "live",
      error: "Camille a terminé la session.",
      names: ["Camille"],
      elapsedS: 312,
      stats: hostStats,
      padDriver: false,
      guestPadWaiting: true,
      extraGuests: 0,
    });
    expect(text).toContain("iBox 1.0.65 · host · Windows 11 (26100)");
    expect(text).toContain("Connection: direct, Internet · NAT IPv4 consistent · IPv6 -");
    expect(text).toContain("Router port (UPnP): opened");
    expect(text).toContain("Video: 1920x1080 · 60 fps · sent 14.2 Mbit/s");
    expect(text).toContain("Encoder: NVIDIA NVENC H.264 · median 1.6 ms");
    expect(text).toContain("Guest controller driver: ViGEmBus (missing, a guest controller is waiting)");
    expect(text).toContain("Error: [friend] a terminé la session.");
    expect(text).not.toMatch(/Camille|192\.168|203\.0\.113/);
  });

  it("indique la voie de la manette de l'invité", () => {
    const base = { version: "1.0.65", os: "Windows 11", stage: "live", error: null, stats: null, extraGuests: 0 };
    const line = (extra: Partial<Parameters<typeof hostReport>[0]>) =>
      hostReport({ ...base, padDriver: true, guestPadWaiting: false, ...extra }).split("\n").find((l) => l.startsWith("Guest controller driver"));
    expect(line({ retroarch: true, retropadPlayers: [2] })).toBe("Guest controller driver: Network RetroPad (RetroArch, player 2) · ViGEmBus not used");
    expect(line({ padDriver: false, retroarch: true, retropadPlayers: [2, 3] })).toBe(
      "Guest controller driver: Network RetroPad (RetroArch, players 2, 3) · ViGEmBus missing",
    );
    expect(line({ retroarch: true })).toBe("Guest controller driver: ViGEmBus (OK) · Network RetroPad ready (RetroArch)");
    expect(line({})).toBe("Guest controller driver: ViGEmBus (OK)");
    expect(line({ padDriver: null })).toBe("Guest controller driver: ViGEmBus (unknown)");
  });

  it("résume un invité qui n'a pas pu se connecter", () => {
    const text = guestReport({
      version: "1.0.65",
      os: "SteamOS",
      stage: "failed",
      error: "Aucune route vers l'hôte.",
      engine: "native",
      mode: "play",
      stats: null,
      network: { natV4: "symmetric", natV6: null, ipv6: false, hostIpv6: true },
      peerPackets: 0,
      pad: null,
      firewallBlocked: null,
    });
    expect(text).toContain("guest (player)");
    expect(text).toContain("Network: NAT IPv4 symmetric · IPv6 - · IPv6 here no, on host yes");
    expect(text).toContain("Packets from host: 0");
    expect(text).toContain("Connection: no statistics");
    expect(text).toContain("Controller: none detected");
  });

  it("résume un invité connecté", () => {
    const text = guestReport({
      version: "1.0.65",
      os: "Windows",
      stage: "live",
      error: null,
      engine: "native",
      mode: "play",
      stats: guestStats,
      network: null,
      peerPackets: null,
      pad: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e)",
      firewallBlocked: 0,
    });
    expect(text).toContain("Latency: image 38 ms (host 4 / network 22 / here 12 ms)");
    expect(text).toContain("Decoder: WebCodecs H.264, hardware");
    expect(text).toContain("Windows firewall: OK");
    expect(text).toContain("Controller: Xbox Wireless Controller");
  });
});
