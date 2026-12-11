import { describe, expect, it, vi } from "vitest";
import { defaultTarget, takeOverExisting, usedRatio, type Existing, type VolumeInfo } from "./androidStorage";

const vol = (path: string, free: number | null, total: number | null = 100): VolumeInfo => ({
  path, label: path, primary: path === "/int", removable: path !== "/int", total, free, level: "ok",
  consoles: [], gamesBytes: 0, mediaBytes: 0, saves: [], savesBytes: 0, newGames: false,
});

describe("stockage Android", () => {
  it("part occupée, bornée", () => {
    expect(usedRatio(vol("/int", 25))).toBe(0.75);
    expect(usedRatio(vol("/int", null))).toBe(0);
    expect(usedRatio(vol("/int", 150))).toBe(0);
  });

  it("destination par défaut : l'autre stockage qui a le plus de place", () => {
    const list = [vol("/int", 10), vol("/sd1", 40), vol("/sd2", 80)];
    expect(defaultTarget(list, "/int")?.path).toBe("/sd2");
    expect(defaultTarget(list, "/sd2")?.path).toBe("/sd1");
    expect(defaultTarget([vol("/int", 10)], "/int")).toBeUndefined();
  });

  it("reprise : dossiers nouveaux seulement, scan puis images", async () => {
    const calls: string[] = [];
    vi.doMock("@tauri-apps/api/core", () => ({
      invoke: async (cmd: string, args: Record<string, unknown>) => {
        calls.push(cmd);
        if (cmd === "android_existing_apply") return { added: (args.folders as unknown[]).map(() => "x"), bios: null };
        if (cmd === "android_existing_media") return { games: 1, images: 3 };
        throw new Error(cmd);
      },
    }));
    const found: Existing = {
      esde: [], roots: [],
      folders: [{ path: "/sd/ROMs/psx", platform: "ps1", games: 2, known: false }, { path: "/sd/ROMs/snes", platform: "snes", games: 4, known: true }],
      bios: [{ path: "/int/RetroArch/system", files: 3 }],
      media: [{ path: "/int/ES-DE/downloaded_media", systems: { psx: 3 }, images: 3 }],
    };
    const scan = vi.fn(async () => { calls.push("scan"); });
    const r = await takeOverExisting(found, scan);
    expect(r).toEqual({ added: 1, images: 3 });
    expect(calls).toEqual(["android_existing_apply", "scan", "android_existing_media"]);
    vi.doUnmock("@tauri-apps/api/core");
  });
});
