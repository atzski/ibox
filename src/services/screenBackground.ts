import { useSettings, type HomeBackground, type ScreenSide, type SettingsState } from "./settings";
import { useSplitLayout } from "./secondScreen";

/**
 * Fond de l'accueil sur deux écrans (AYN Thor, docs/ANDROID.md §43) : chaque écran montre le fond
 * choisi pour les deux, ou le sien s'il en a un (« comme Wallpaper Engine »).
 */

/** Page de l'écran du bas (une WebView à part, `?screen=second`). */
export const ON_BOTTOM_PAGE = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("screen") === "second";

/** Écran où s'affiche cette page : le bas, le haut quand le second écran sert, sinon aucun (un seul écran). */
export function useScreenSide(): ScreenSide | null {
  const layout = useSplitLayout();
  if (ON_BOTTOM_PAGE) return "bottom";
  return layout === "off" ? null : "top";
}

/** Cet écran a-t-il son propre fond (sinon il suit celui des deux) ? */
export function ownsBackground(s: Pick<SettingsState, "homeBackgroundScreens">, side: ScreenSide | null): boolean {
  return !!side && s.homeBackgroundScreens?.[side] !== undefined;
}

/** Fond de l'accueil de cet écran (même objet que le réglage : sûr dans un sélecteur). */
export function screenBackground(s: Pick<SettingsState, "homeBackground" | "homeBackgroundScreens">, side: ScreenSide | null): HomeBackground | null | undefined {
  return ownsBackground(s, side) ? s.homeBackgroundScreens![side!] : s.homeBackground;
}

/** Fond de l'accueil de l'écran où s'affiche cette page. */
export function useScreenBackground(): { side: ScreenSide | null; background: HomeBackground | null | undefined; own: boolean } {
  const side = useScreenSide();
  const background = useSettings((s) => screenBackground(s, side));
  const own = useSettings((s) => ownsBackground(s, side));
  return { side, background, own };
}
