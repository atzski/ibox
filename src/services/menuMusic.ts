/**
 * Musique des menus choisie par l'utilisateur (Paramètres › Son › Musique des menus).
 *
 * Le fichier est recopié dans les données d'iBox (`src-tauri/src/menu_music.rs`) ; le réglage
 * `menuMusic` du profil garde son nom. Elle remplace l'air d'iBox et passe avant la musique d'un
 * pack de thème, avec les mêmes fondus, pauses (jeu, fenêtre réduite, intro) et volume
 * (« Volume de l'ambiance »). Retirer le choix rend la musique du pack, sinon l'air d'iBox.
 */
import { useEffect, useState } from "react";
import { create } from "zustand";
import { isTauri } from "./native";
import { useSettings } from "./settings";
import { music } from "./music";
import { usePlatform } from "./platform";

export const AUDIO_EXTENSIONS = ["mp3", "ogg", "oga", "opus", "wav", "flac", "m4a", "aac", "webm"];

/** Dernière erreur de lecture (fichier illisible), montrée dans les Paramètres. */
export const useMenuMusicError = create<{ error: string | null }>(() => ({ error: null }));

let current: string | null = null;
let blob: string | null = null;

async function load(name: string | null): Promise<void> {
  if (name === current) return;
  current = name;
  useMenuMusicError.setState({ error: null });
  if (!name || !isTauri()) {
    await music.setCustomTrack(null).catch(() => undefined);
    if (blob) URL.revokeObjectURL(blob);
    blob = null;
    return;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const bytes = await invoke<ArrayBuffer>("menu_music_read", { name });
    if (current !== name) return;
    const url = URL.createObjectURL(new Blob([bytes]));
    await music.setCustomTrack(url);
    if (blob) URL.revokeObjectURL(blob);
    blob = url;
  } catch (e) {
    if (current !== name) return;
    useMenuMusicError.setState({ error: `Musique illisible : ${e instanceof Error ? e.message : String(e)}` });
    music.holdForTrack(false);
  }
}

/** À monter une fois (App) : suit le réglage du profil, au démarrage comme au changement de profil. */
export function useMenuMusicRuntime(): void {
  const name = useSettings((s) => s.menuMusic ?? null);
  useEffect(() => void load(name), [name]);
}

/** Choisit un fichier audio du PC ; renvoie son nom, ou `null` si rien n'a été choisi. */
export async function pickMenuMusic(): Promise<string | null> {
  if (!isTauri()) return null;
  let picked: string | null;
  if (usePlatform.getState().android) {
    // Android : sélecteur d'iBox, qui donne un vrai chemin (le système donnerait une adresse `content://`)
    const { androidApi } = await import("./android");
    picked = await androidApi.pickFile({ title: "Choisir la musique des menus", exts: AUDIO_EXTENSIONS });
  } else {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const chosen = await open({ multiple: false, title: "Choisir la musique des menus", filters: [{ name: "Musique", extensions: AUDIO_EXTENSIONS }] });
    picked = typeof chosen === "string" ? chosen : null;
  }
  if (!picked) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  const s = useSettings.getState();
  const name = await invoke<string>("menu_music_set", { path: picked, previous: s.menuMusic ?? null });
  const original = picked.split(/[\\/]/).pop() ?? picked;
  s.set("menuMusic", name);
  s.set("menuMusicName", original);
  return original;
}

/** Revient à la musique du pack ou à l'air d'iBox. */
export async function clearMenuMusic(): Promise<void> {
  const s = useSettings.getState();
  const name = s.menuMusic;
  s.set("menuMusic", null);
  s.set("menuMusicName", null);
  if (name && isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("menu_music_clear", { name }).catch(() => undefined);
  }
}

/** Petit état d'attente pour la touche « Choisir… ». */
export function useBusy(): [boolean, <T>(p: Promise<T>) => Promise<T>] {
  const [busy, setBusy] = useState(false);
  const run = async <T,>(p: Promise<T>): Promise<T> => {
    setBusy(true);
    try {
      return await p;
    } finally {
      setBusy(false);
    }
  };
  return [busy, run];
}
