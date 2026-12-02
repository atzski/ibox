import { describe, expect, it } from "vitest";
import { planFor, preselect, suggestions } from "./addGame";
import type { GameProbe } from "@/services/nativeLibrary";

const probe = (patch: Partial<GameProbe>): GameProbe => ({
  kind: "game", path: "D:\\Jeux\\Jeu.iso", title: "Jeu", size: 1, platformId: null, sure: false, candidates: [], gameId: null, folderId: null, folderPath: null, ...patch,
});

describe("« Ajouter un jeu » : que faire du fichier choisi", () => {
  it("console sûre : ajout sans question ; doute : on demande", () => {
    expect(planFor(probe({ platformId: "gba", sure: true, candidates: ["gba"] }))).toBe("add");
    expect(planFor(probe({ platformId: "ps2", sure: false, candidates: ["ps2", "gamecube"] }))).toBe("ask");
    // sûr mais sans console (ne devrait pas arriver) : on demande plutôt que d'ajouter n'importe où
    expect(planFor(probe({ sure: true, candidates: ["ps2"] }))).toBe("ask");
  });

  it("programme, dossier suivi, jeu déjà là, fichier inconnu", () => {
    expect(planFor(probe({ kind: "pc" }))).toBe("pc");
    expect(planFor(probe({ kind: "included", folderId: 3 }))).toBe("refresh");
    expect(planFor(probe({ kind: "included" }))).toBe("unknown");
    expect(planFor(probe({ kind: "known", gameId: 7 }))).toBe("known");
    expect(planFor(probe({ kind: "unknown" }))).toBe("unknown");
    expect(planFor(probe({ kind: "folder" }))).toBe("unknown");
  });

  it("présélection : la console de la page si le format lui va, sinon la plus probable", () => {
    const iso = probe({ platformId: "ps2", candidates: ["ps2", "gamecube", "wii", "psp"] });
    expect(preselect(iso)).toBe("ps2");
    expect(preselect(iso, "gamecube")).toBe("gamecube");
    expect(preselect(iso, "gba")).toBe("ps2");
    expect(preselect(iso, "all")).toBe("ps2");
    expect(preselect(probe({ candidates: ["ps1", "ps2"] }))).toBeNull();
    expect(suggestions(iso, "gamecube")).toEqual(["gamecube", "ps2"]);
    expect(suggestions(iso)).toEqual(["ps2"]);
    expect(suggestions(probe({ candidates: ["ps1", "ps2"] }))).toEqual([]);
  });
});
