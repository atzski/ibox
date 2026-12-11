import { usePlatform } from "./platform";
import { isTauri } from "./native";
import { tr } from "@/i18n";
import { useSettings } from "./settings";

/**
 * Music in the Box sur Android (docs/ANDROID.md §30) : pas de plugin ni de panneau flottant.
 * YouTube Music tourne dans une seconde WebView du plugin natif `ibox-music` ; iBox le pilote
 * avec les mêmes commandes que sur PC (`music_state`, `music_control`, `music_ytm_call`).
 * L'interface est une fenêtre d'iBox (`components/music/AndroidMusic.tsx`), la notification et
 * les contrôles média d'Android viennent de `MusicService.kt`.
 */

/**
 * Livré dans cette version d'Android ? Décidé le 9/12 : pas dans la première sortie, en phase 4
 * (docs/ANDROID.md §22.6, §30). `false` retire tout (case de l'accueil, pastille, panneau de
 * l'écran du bas) et ferme la page.
 */
export const ANDROID_MUSIC = true;

/** Événement de `window` : ouvre la fenêtre Music in the Box (`AndroidMusicHost`). */
export const OPEN_MUSIC = "ibox:music-open";

/** Music in the Box est-il livré sur cet appareil (Android, `ANDROID_MUSIC`) ? Page Plugins. */
export function androidMusicShipped(): boolean {
  return ANDROID_MUSIC && usePlatform.getState().android === true;
}

/** Music in the Box est-il disponible ici (livré, et pas éteint dans Paramètres › Plugins) ? */
export function androidMusic(): boolean {
  return androidMusicShipped() && useSettings.getState().musicAndroidOff !== true;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

let enabling: { on: boolean; done: Promise<boolean> } | null = null;

/**
 * Allume (ou éteint) Music in the Box côté natif selon `androidMusic()`, une fois par changement :
 * éteint, la page YouTube Music se ferme (`music_android_enable`). Renvoie l'état obtenu.
 */
export function enableAndroidMusic(): Promise<boolean> {
  if (!isTauri() || usePlatform.getState().android !== true) return Promise.resolve(false);
  const on = androidMusic();
  if (enabling?.on !== on) enabling = { on, done: call("music_android_enable", { on }).then(() => on, () => false) };
  return enabling.done;
}

export function openAndroidMusic(): void {
  window.dispatchEvent(new Event(OPEN_MUSIC));
}

/**
 * Montre YouTube Music en plein écran par-dessus iBox (connexion Google, parcours du site), ou le
 * cache. Le bouton « Revenir à iBox », Retour et B le cachent aussi, côté natif. Caché, la page
 * est chargée et pilotable.
 */
export async function showYouTubeMusic(visible: boolean): Promise<void> {
  await enableAndroidMusic();
  await call("music_ytm_open", { visible, back: tr("Revenir à iBox") });
}
