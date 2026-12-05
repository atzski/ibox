import { describe, expect, it } from "vitest";
import { conflictView } from "./saveConflict";
import type { SyncOffer } from "@/services/extras";

const offer = (over: Partial<SyncOffer> = {}, ready = true): SyncOffer => ({
  kind: "conflict",
  remote: { id: "20261205-100000-Deck", date: "2026-12-05T10:00:00Z", device: "Steam Deck", size: 8192, reason: "auto", items: [], ready },
  remoteCapture: null,
  local: { size: 8000, modified: "2026-12-05T09:00:00Z", capture: null },
  device: "PC-SALON",
  clockAhead: false,
  ...over,
});

describe("écran de conflit de sauvegarde", () => {
  it("conflit : trois choix, « Garder les deux » a le focus (rien n'est perdu)", () => {
    const v = conflictView(offer());
    expect(v.conflict).toBe(true);
    expect(v.choices).toEqual(["keep", "take", "both"]);
    expect(v.focus).toBe("both");
    expect(v.newest).toBe("remote");
  });

  it("copie plus récente sans conflit : deux choix, « Remettre » a le focus", () => {
    const v = conflictView(offer({ kind: "newer" }));
    expect(v.conflict).toBe(false);
    expect(v.choices).toEqual(["keep", "take"]);
    expect(v.focus).toBe("take");
  });

  it("horloge suspecte : choix complet, aucune colonne dite « la plus récente »", () => {
    const v = conflictView(offer({ kind: "newer", clockAhead: true }));
    expect(v.conflict).toBe(true);
    expect(v.choices).toContain("both");
    expect(v.newest).toBeNull();
  });

  it("celle d'ici plus récente, ou absente", () => {
    expect(conflictView(offer({ local: { size: 1, modified: "2026-12-05T11:00:00Z", capture: null } })).newest).toBe("local");
    expect(conflictView(offer({ local: null })).newest).toBe("remote");
  });

  it("place inconnue ici : seulement « Jouer »", () => {
    const v = conflictView(offer({}, false));
    expect(v.choices).toEqual([]);
    expect(v.focus).toBe("play");
  });
});
