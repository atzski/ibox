import { describe, expect, it } from "vitest";
import { explainFailure, MSG_FIREWALL_HERE, MSG_GENERIC, MSG_NO_STUN, MSG_NOTHING_FROM_FRIEND, MSG_NOTHING_FROM_PC, MSG_PEER_ANSWERS, MSG_SYMMETRIC } from "./remotePlayNetwork";
import type { GuestDiagnosis, GuestNetwork } from "./nativeGuest";

const open = { checked: true, blocked: 0, allowed: 1 };
const net = (n: Partial<GuestNetwork>): GuestNetwork => ({ natV4: "consistent", natV6: null, ipv6: false, hostIpv6: false, ...n });
const diag = (n: Partial<GuestNetwork> | null, peerPackets: number | null): GuestDiagnosis => ({ network: n ? net(n) : null, peerPackets });

describe("explication d'un échec de connexion directe", () => {
  it("le blocage du pare-feu de ce PC passe avant tout", () => {
    expect(explainFailure(diag({ natV4: "symmetric" }, 0), { checked: true, blocked: 1, allowed: 0 })).toBe(MSG_FIREWALL_HERE);
  });

  it("aucun serveur STUN : UDP sortant bloqué", () => {
    expect(explainFailure(diag({ natV4: "noResponse" }, 0), open)).toBe(MSG_NO_STUN);
    expect(explainFailure(diag({ natV4: "noResponse", natV6: "noResponse", ipv6: true }, 0), open)).toBe(MSG_NO_STUN);
  });

  it("NAT symétrique, sauf si une IPv6 commune existe", () => {
    expect(explainFailure(diag({ natV4: "symmetric" }, 0), open)).toBe(MSG_SYMMETRIC);
    expect(explainFailure(diag({ natV4: "symmetric", natV6: "open", ipv6: true, hostIpv6: true }, 0), open)).toBe(MSG_NOTHING_FROM_FRIEND);
  });

  it("rien reçu de l'hôte, ou l'hôte répond sans que le lien aboutisse", () => {
    expect(explainFailure(diag({}, 0), open)).toBe(MSG_NOTHING_FROM_FRIEND);
    expect(explainFailure(diag({}, 0), open, true)).toBe(MSG_NOTHING_FROM_PC);
    expect(explainFailure(diag({}, 42), open)).toBe(MSG_PEER_ANSWERS);
  });

  it("réseau local (pas de STUN) et invité du WebView : message général", () => {
    expect(explainFailure(diag({ natV4: null }, 12), open, true)).toBe(MSG_GENERIC);
    expect(explainFailure(null, open)).toBe(MSG_GENERIC);
  });
});
