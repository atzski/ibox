import { describe, expect, it } from "vitest";
import { planPrune, textureScale, VITRINE_SCALE } from "./useCaseTextures";
import { ASSETS_KEPT, ASSETS_KEPT_LITE, assetsCached, cappedSize, loadAssets, setAssetsKept, trimAssets } from "@/art/assets";
import { assetsKeptFor } from "@/services/memoryTrim";
import type { Game } from "@/domain/types";
import { DEMO_GAMES } from "@/domain/demoLibrary";

const unused = (onGpu = true) => ({ users: 0, ready: true, onGpu });
const used = { users: 1, ready: true, onGpu: true };

describe("textures des boîtiers", () => {
  it("libère les inutilisés les plus anciens au-delà du plafond", () => {
    const plan = planPrune([unused(), unused(), used, unused(), unused()], 2, 1);
    // quatre inutilisés pour deux places : les deux plus anciens partent
    expect(plan.free).toEqual([0, 1]);
    // des deux gardés, seul le plus récent garde sa copie graphique
    expect(plan.gpu).toEqual([3]);
  });

  it("ne touche ni aux boîtiers affichés ni à ceux qui se peignent", () => {
    const plan = planPrune([used, { users: 0, ready: false, onGpu: true }, used], 0, 0);
    expect(plan).toEqual({ free: [], gpu: [] });
  });

  it("ne rend pas deux fois une copie graphique déjà rendue", () => {
    expect(planPrune([unused(false), unused(), unused()], 8, 1).gpu).toEqual([1]);
  });

  it("vitrine de l'accueil : faces deux fois moins fines que l'étagère", () => {
    const g = { textures: 1, inspectTextures: 1.6 };
    expect(textureScale("shelf", g)).toBe(1);
    expect(textureScale("inspect", g)).toBe(1.6);
    expect(textureScale("vitrine", g)).toBe(VITRINE_SCALE);
    expect(textureScale("vitrine", { textures: 0.7, inspectTextures: 1.1 })).toBe(0.35);
  });
});

describe("images décodées des jeux", () => {
  it("réduit une image trop grande en gardant ses proportions", () => {
    expect(cappedSize(600, 900, 1800)).toBeNull();
    expect(cappedSize(2000, 3000, 1800)).toEqual({ w: 1200, h: 1800 });
    expect(cappedSize(3840, 1240, 1800)).toEqual({ w: 1800, h: 581 });
  });

  it("ne garde que les derniers jeux, le plus récemment relu en dernier", async () => {
    setAssetsKept(3);
    trimAssets(0);
    const game = (i: number): Game => ({ ...DEMO_GAMES[0], id: `g${i}`, media: [] });
    for (let i = 0; i < 6; i++) await loadAssets(game(i));
    expect(assetsCached()).toBe(3);
    // relu : redevient le plus récent, et n'est pas le prochain à partir
    const again = loadAssets(game(3));
    await loadAssets(game(9));
    expect(loadAssets(game(3))).toBe(again);
    setAssetsKept(ASSETS_KEPT);
  });

  it("veille : plus rien ; palier allégé : moins de jeux", () => {
    expect(assetsKeptFor(false, false)).toBe(ASSETS_KEPT);
    expect(assetsKeptFor(true, false)).toBe(ASSETS_KEPT_LITE);
    expect(assetsKeptFor(false, true)).toBe(0);
  });
});
