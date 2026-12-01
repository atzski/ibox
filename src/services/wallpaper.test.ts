import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cachedWallpaper, forgetWallpaper, rememberWallpaper } from "./wallpaper";

describe("fonds déjà lus (pas de flash sombre au retour sur l'accueil)", () => {
  const revoked: string[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    revoked.length = 0;
    vi.stubGlobal("URL", { ...URL, revokeObjectURL: (u: string) => revoked.push(u) });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("garde le fond de l'accueil et le fond général, prêts sans relecture", () => {
    rememberWallpaper("home_wallpaper_read", 1, "blob:accueil");
    rememberWallpaper("wallpaper_read", 7, "blob:general");
    expect(cachedWallpaper(1, "home_wallpaper_read")).toBe("blob:accueil");
    expect(cachedWallpaper(7, "wallpaper_read")).toBe("blob:general");
    expect(cachedWallpaper(null, "wallpaper_read")).toBeNull();
    vi.runAllTimers();
    expect(revoked).toEqual([]);
  });

  it("un nouveau choix remplace l'ancien, libéré après son fondu", () => {
    rememberWallpaper("home_wallpaper_read", 1, "blob:accueil");
    rememberWallpaper("home_wallpaper_read", 2, "blob:accueil-2");
    expect(cachedWallpaper(1, "home_wallpaper_read")).toBeNull();
    expect(cachedWallpaper(2, "home_wallpaper_read")).toBe("blob:accueil-2");
    expect(revoked).toEqual([]);
    vi.advanceTimersByTime(2000);
    expect(revoked).toEqual(["blob:accueil"]);
  });

  it("un fond retiré est libéré, l'autre fond reste", () => {
    rememberWallpaper("home_wallpaper_read", 3, "blob:retire");
    rememberWallpaper("wallpaper_read", 8, "blob:garde");
    forgetWallpaper("home_wallpaper_read");
    expect(cachedWallpaper(3, "home_wallpaper_read")).toBeNull();
    vi.advanceTimersByTime(2000);
    expect(revoked).toContain("blob:retire");
    expect(cachedWallpaper(8, "wallpaper_read")).toBe("blob:garde");
  });
});
