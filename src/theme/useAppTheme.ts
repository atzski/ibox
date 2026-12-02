import { useSettings } from "@/services/settings";
import { APP_THEMES, effectiveTheme, type AppTheme } from "./appThemes";

/** Thème choisi (palette d'origine si l'identifiant est inconnu). */
export function useAppTheme(): AppTheme {
  const id = useSettings(effectiveTheme);
  return APP_THEMES.find((t) => t.id === id) ?? APP_THEMES[0];
}
