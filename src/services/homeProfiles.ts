/**
 * Profils d'accueil (« Profils » de la personnalisation) : les accueils gardés par iBox, le sien et
 * ceux reçus d'autres joueurs, chacun dans un fichier `.ibxhome` du dossier du joueur
 * (`home_share.rs`). Passer de l'un à l'autre est un import ordinaire (`applyHome`), précédé de
 * l'enregistrement de l'accueil quitté dans son profil : rien de ce qui a changé depuis n'est perdu.
 *
 * Les cases image ou vidéo d'un accueil importé deviennent des collections « média », jamais
 * reprises d'un import à l'autre : celles créées par un changement de profil sont retirées au
 * changement suivant (leur profil les a emportées dans son fichier), sans quoi elles s'empileraient.
 */
import { tr } from "@/i18n";
import { useCollections } from "./extras";
import { parseShare } from "./homeShare";
import { applyHome, exportHome, readHome, type ApplyOptions, type OpenedHome } from "./homeShareIO";
import type { HomeLayout } from "./homeTiles";
import { isTauri } from "./native";
import { useSettings } from "./settings";

export interface HomeProfile {
  path: string;
  name: string;
  author?: string;
  createdAt: number;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) throw new Error("Disponible dans l'application iBox.");
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new Error(typeof e === "string" ? e : e instanceof Error ? e.message : "Erreur inattendue.");
  }
}

/** Même fichier, quelle que soit l'écriture du chemin (Windows ne distingue pas les majuscules). */
export const sameFile = (a?: string | null, b?: string | null): boolean =>
  !!a && !!b && a.replace(/\//g, "\\").toLowerCase() === b.replace(/\//g, "\\").toLowerCase();

/** Profil actif en tête, puis par nom. */
export function sortProfiles(list: HomeProfile[], active?: string | null): HomeProfile[] {
  return [...list].sort((a, b) => Number(sameFile(b.path, active)) - Number(sameFile(a.path, active)) || a.name.localeCompare(b.name));
}

/** Profils gardés ; un fichier qui n'est pas un accueil iBox valide est ignoré. */
export async function listProfiles(): Promise<HomeProfile[]> {
  if (!isTauri()) return [];
  const files = await call<{ path: string; manifest: string }[]>("home_profiles_list");
  const out: HomeProfile[] = [];
  for (const f of files) {
    try {
      const share = parseShare(f.manifest);
      out.push({ path: f.path, name: share.name, ...(share.author ? { author: share.author } : {}), createdAt: share.createdAt });
    } catch {
      /* fichier abîmé : ignoré */
    }
  }
  return sortProfiles(out, useSettings.getState().homeProfileActive);
}

/** Enregistre l'accueil à l'écran comme nouveau profil, qui devient le profil actif. */
export async function saveProfile(layout: HomeLayout, name: string): Promise<string> {
  const path = await exportHome(layout, name, await call<string>("home_profiles_folder"));
  useSettings.getState().set("homeProfileActive", path);
  return path;
}

/**
 * Avant de quitter l'accueil à l'écran : il est enregistré dans son profil (réécrit avec ses
 * modifications), ou devient le profil « Mon accueil » s'il n'en avait pas.
 */
async function keepCurrent(layout: HomeLayout): Promise<void> {
  const active = (await listProfiles()).find((p) => sameFile(p.path, useSettings.getState().homeProfileActive));
  const path = await exportHome(layout, active?.name ?? tr("Mon accueil"), await call<string>("home_profiles_folder"));
  if (active) await call<void>("home_profile_delete", { path: active.path }).catch(() => undefined);
  useSettings.getState().set("homeProfileActive", path);
}

/** Retire les médias créés par le précédent changement de profil (son fichier les garde). */
async function dropPreviousMedia(): Promise<void> {
  const ids = useSettings.getState().homeProfileDecor ?? [];
  for (const id of ids) await useCollections.getState().remove(id).catch(() => undefined);
}

/** Passe au profil `target` : l'accueil quitté est enregistré, puis remplacé (fond, apparence, musique compris). */
export async function switchProfile(target: HomeProfile, layout: HomeLayout): Promise<void> {
  const opened = await readHome(target.path);
  await keepCurrent(layout);
  const media = await applyHome(opened, layout, { look: true, music: true });
  await dropPreviousMedia();
  // l'accueil d'avant est dans son profil : « Revenir à mon accueil d'avant » (Partager) n'a plus lieu d'être
  await call<void>("home_share_forget").catch(() => undefined);
  useSettings.setState({ homeProfileActive: target.path, homeProfileDecor: media });
}

/**
 * Import d'un accueil reçu (fenêtre « Profils ») : l'accueil quitté est enregistré dans son profil, et le
 * fichier reçu est gardé parmi les profils, pour y revenir. Les médias d'avant restent : « Revenir à
 * mon accueil d'avant » en a besoin ; ils seront retirés au prochain changement de profil.
 */
export async function importAsProfile(opened: OpenedHome, layout: HomeLayout, options: ApplyOptions): Promise<void> {
  await keepCurrent(layout);
  const media = await applyHome(opened, layout, options);
  const kept = await call<string>("home_profile_keep", { path: opened.path }).catch(() => null);
  const s = useSettings.getState();
  useSettings.setState({ homeProfileActive: kept ?? undefined, homeProfileDecor: [...(s.homeProfileDecor ?? []), ...media] });
}

/** Supprime un profil gardé ; l'accueil à l'écran ne change pas. */
export async function deleteProfile(profile: HomeProfile): Promise<void> {
  await call<void>("home_profile_delete", { path: profile.path });
  if (sameFile(profile.path, useSettings.getState().homeProfileActive)) useSettings.getState().set("homeProfileActive", undefined);
}
