import { useEffect, useState } from "react";
import type { Game } from "@/domain/types";
import { isTauri } from "./native";

/**
 * Images officielles d'un jeu Wii U, lues dans le fichier du jeu par `src-tauri/src/wiiu_meta.rs` :
 * icône du menu et écran de démarrage. `null` pour les autres consoles, les formats chiffrés et la
 * version web.
 */
export type WiiuImage = "icon" | "boot";

/** Icônes (128 px) gardées pour la session : l'accueil les remontre à chaque retour. */
const icons = new Map<number, Promise<string | null>>();

async function read(gameId: number, kind: WiiuImage): Promise<string | null> {
  const { invoke } = await import("@tauri-apps/api/core");
  const bytes = await invoke<ArrayBuffer>("wiiu_image", { gameId, kind });
  return bytes.byteLength ? URL.createObjectURL(new Blob([bytes], { type: "image/png" })) : null;
}

function icon(gameId: number): Promise<string | null> {
  let p = icons.get(gameId);
  if (!p) {
    p = read(gameId, "icon").catch(() => {
      // disque débranché, fichier en cours de copie : on réessaiera au prochain affichage
      icons.delete(gameId);
      return null;
    });
    icons.set(gameId, p);
  }
  return p;
}

/** Adresse locale de l'image, ou `null`. `enabled` faux : rien n'est lu. */
export function useWiiuImage(game: Game | undefined, kind: WiiuImage, enabled = true): string | null {
  const id = enabled && game?.platformId === "wiiu" && isTauri() ? game.dbId : undefined;
  const [image, setImage] = useState<{ id: number; url: string | null } | null>(null);
  useEffect(() => {
    if (id === undefined) return;
    let alive = true;
    let made: string | null = null;
    const p = kind === "icon" ? icon(id) : read(id, kind).catch(() => null);
    void p.then((url) => {
      if (alive) {
        if (kind === "boot") made = url;
        setImage({ id, url });
      } else if (kind === "boot" && url) URL.revokeObjectURL(url);
    });
    return () => {
      alive = false;
      // l'écran de démarrage (plus d'un Mo) ne sert qu'au lancement : oublié tout de suite (un second
      // lancement ne doit pas reprendre une adresse libérée), libéré après le fondu de sortie
      if (made) {
        const url = made;
        setImage(null);
        window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      }
    };
  }, [id, kind]);
  return image && image.id === id ? image.url : null;
}
