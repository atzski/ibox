import { useEffect, useState } from "react";
import { isTauri } from "./native";
import { metadataApi } from "./metadata";

/**
 * Fond d'écran personnel : l'image choisie est copiée par iBox dans son dossier
 * de données (l'original n'est ni déplacé ni modifié), puis relue ici.
 */
export const wallpaperApi = {
  /** Ouvre le sélecteur, copie l'image et renvoie vrai si un fond a été posé. */
  async choose(): Promise<boolean> {
    const path = await metadataApi.pickImage();
    if (!path) return false;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("wallpaper_set", { path });
    return true;
  },
  async clear(): Promise<void> {
    if (!isTauri()) return;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("wallpaper_clear");
    forgetWallpaper("wallpaper_read");
  },
};

/** Fond propre à l'écran d'accueil (copie locale, PC ou galerie en ligne). */
export const homeWallpaperApi = {
  async chooseFile(): Promise<boolean> {
    const path = await metadataApi.pickImage();
    if (!path) return false;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("home_wallpaper_set", { path });
    return true;
  },
  async fromUrl(url: string): Promise<void> {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("home_wallpaper_from_url", { url });
  },
  async clear(): Promise<void> {
    if (!isTauri()) return;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("home_wallpaper_clear");
    forgetWallpaper("home_wallpaper_read");
  },
};

/** Image de la case Ma collection (copie locale, PC ou galerie en ligne). */
export const collectionWallpaperApi = {
  async chooseFile(): Promise<boolean> {
    const path = await metadataApi.pickImage();
    if (!path) return false;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("collection_wallpaper_set", { path });
    return true;
  },
  async fromUrl(url: string): Promise<void> {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("collection_wallpaper_from_url", { url });
  },
  async clear(): Promise<void> {
    if (!isTauri()) return;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("collection_wallpaper_clear");
    forgetWallpaper("collection_wallpaper_read");
  },
};

/** Commandes de lecture des images choisies (fond général, fond de l'accueil, case Ma collection). */
export type WallpaperRead = "wallpaper_read" | "home_wallpaper_read" | "collection_wallpaper_read";

/**
 * Images de fond déjà lues et décodées, par commande et par choix (`stamp`) : l'accueil et le fond
 * général. Le fond change de source à chaque passage entre l'accueil et un autre écran ; relire
 * l'image à chaque fois laissait l'écran sans image le temps de la lecture (flash sombre au retour
 * d'une fiche, 1.0.45). Deux entrées suffisent : une ancienne est libérée après son fondu.
 */
const decoded = new Map<string, string>();
const KEEP = 2;
const keyOf = (command: string, stamp: number) => `${command}|${stamp}`;

/** Adresse déjà prête pour ce fond, s'il a été lu (sans relecture). */
export function cachedWallpaper(stamp: number | null, command: WallpaperRead): string | null {
  return stamp === null ? null : (decoded.get(keyOf(command, stamp)) ?? null);
}

/** Garde l'adresse d'un fond lu ; la plus ancienne au-delà de deux est libérée après son fondu. */
export function rememberWallpaper(command: string, stamp: number, url: string): void {
  const key = keyOf(command, stamp);
  decoded.delete(key);
  decoded.set(key, url);
  // un nouveau choix pour la même commande remplace l'ancien
  for (const [k, u] of decoded) {
    if (k !== key && k.startsWith(`${command}|`)) {
      decoded.delete(k);
      setTimeout(() => URL.revokeObjectURL(u), 2000);
    }
  }
  while (decoded.size > KEEP) {
    const [k, u] = decoded.entries().next().value as [string, string];
    decoded.delete(k);
    setTimeout(() => URL.revokeObjectURL(u), 2000);
  }
}

/** Fond retiré : son image décodée est libérée (elle restait en mémoire jusqu'au redémarrage). */
export function forgetWallpaper(command: string): void {
  for (const [k, u] of decoded) {
    if (k.startsWith(`${command}|`)) {
      decoded.delete(k);
      setTimeout(() => URL.revokeObjectURL(u), 2000);
    }
  }
}

/** Adresse locale du fond personnel ; `stamp` change à chaque nouveau choix. */
export function useWallpaperUrl(stamp: number | null, command: WallpaperRead = "wallpaper_read"): string | null {
  const [url, setUrl] = useState<string | null>(() => cachedWallpaper(stamp, command));
  useEffect(() => {
    if (stamp === null || !isTauri()) {
      setUrl(null);
      return;
    }
    // déjà lu : l'image revient tout de suite, sans écran vide
    const ready = cachedWallpaper(stamp, command);
    if (ready) {
      setUrl(ready);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const bytes = await invoke<ArrayBuffer>(command);
        const made = URL.createObjectURL(new Blob([bytes]));
        const img = new Image();
        img.src = made;
        await img.decode().catch(() => undefined);
        // gardée même si l'écran a changé entre-temps : le prochain passage la trouvera prête
        rememberWallpaper(command, stamp, made);
        if (alive) setUrl(made);
      } catch {
        if (alive) setUrl(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [stamp, command]);
  return url;
}
