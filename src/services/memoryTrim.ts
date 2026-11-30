import { useAttention } from "./attention";
import { performanceMode } from "./budget";
import { isTauri } from "./native";
import { useSettings } from "./settings";
import { ASSETS_KEPT, ASSETS_KEPT_LITE, setAssetsKept, trimAssets } from "@/art/assets";

/**
 * Mémoire rendue quand personne ne regarde iBox (partie en cours, fenêtre masquée ou réduite) :
 * images décodées des jeux oubliées, et WebView2 en cible mémoire basse (`webview_memory.rs`),
 * qui rend au système ses caches d'images et de tuiles. Les textures 3D se libèrent d'elles-mêmes
 * (`three/useCaseTextures.ts`). Au palier allégé, moins d'images de jeux restent en mémoire.
 */
export function assetsKeptFor(lite: boolean, asleep: boolean): number {
  if (asleep) return 0;
  return lite ? ASSETS_KEPT_LITE : ASSETS_KEPT;
}

export function attachMemoryTrim(): () => void {
  let asleep = useAttention.getState().asleep;
  const apply = () => {
    setAssetsKept(assetsKeptFor(performanceMode(), asleep));
    if (asleep) trimAssets(0);
  };
  apply();
  const offAttention = useAttention.subscribe((a) => {
    if (a.asleep === asleep) return;
    asleep = a.asleep;
    apply();
    if (isTauri()) void import("@tauri-apps/api/core").then(({ invoke }) => invoke("webview_memory_low", { low: asleep })).catch(() => undefined);
  });
  const offSettings = useSettings.subscribe(apply);
  return () => {
    offAttention();
    offSettings();
  };
}
