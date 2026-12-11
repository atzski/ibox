import type { Game } from "@/domain/types";
import { getPlatform } from "@/domain/platforms";
import { hasMedia } from "@/art/useMediaUrl";
import { metadataApi, type MediaKind } from "./metadata";

/**
 * Image d'un jeu pour l'onglet Succès de l'écran du bas (docs/ANDROID.md §47) : le fond choisi sur sa
 * fiche, flouté, et son logo par-dessus, en une seule petite image (`data:` JPEG, 16:9). Faite ici,
 * en haut, une fois par jeu : l'écran du bas n'a pas accès aux images de la base.
 * Sans fond ni jaquette : rien (la case garde sa couleur).
 */
export interface AchievementArt { url: string; logo: boolean }

const made = new Map<string, Promise<AchievementArt | undefined>>();

async function bitmap(game: Game, kind: MediaKind): Promise<ImageBitmap | null> {
  if (game.dbId === undefined || !hasMedia(game, kind)) return null;
  try {
    return await createImageBitmap(new Blob([await metadataApi.read(game.dbId, kind)]));
  } catch {
    return null;
  }
}

export function achievementArt(game: Game, width = 224): Promise<AchievementArt | undefined> {
  const size = width;
  const height = Math.round((width * 9) / 16);
  const stamp = (kind: MediaKind) => game.media?.find((m) => m.kind === kind && m.slot === 0)?.addedAt ?? "";
  const key = `${game.dbId}|${width}|${stamp("hero")}|${stamp("front")}|${stamp("logo")}`;
  let p = made.get(key);
  if (!p) {
    p = (async () => {
      const back = (await bitmap(game, "hero")) ?? (await bitmap(game, "front"));
      if (!back) return undefined;
      const logo = await bitmap(game, "logo");
      const c = document.createElement("canvas");
      c.width = size;
      c.height = height;
      const ctx = c.getContext("2d");
      if (!ctx) return undefined;
      const theme = getPlatform(game.platformId)?.theme;
      const tint = ctx.createLinearGradient(0, 0, size, height);
      tint.addColorStop(0, theme?.primary ?? "#B9A6E8");
      tint.addColorStop(1, theme?.deep ?? "#6A54B4");
      ctx.fillStyle = tint;
      ctx.fillRect(0, 0, size, height);
      // fond : couvre la case, un peu plus grand pour que le flou n'ait pas de bord clair
      const s = Math.max(size / back.width, height / back.height) * 1.2;
      ctx.filter = `blur(${Math.round(size / 28)}px) saturate(1.15)`;
      ctx.drawImage(back, (size - back.width * s) / 2, (height - back.height * s) / 2, back.width * s, back.height * s);
      ctx.filter = "none";
      // voile léger : le logo et le nom de la case restent lisibles
      const veil = ctx.createLinearGradient(0, 0, 0, height);
      veil.addColorStop(0, "rgba(10,8,20,0.10)");
      veil.addColorStop(1, "rgba(10,8,20,0.35)");
      ctx.fillStyle = veil;
      ctx.fillRect(0, 0, size, height);
      if (logo) {
        // logo entier, un peu au-dessus du centre (le bas garde la progression)
        const bw = size * 0.7, bh = height * 0.5;
        const k = Math.min(bw / logo.width, bh / logo.height);
        const w = logo.width * k, h = logo.height * k;
        ctx.shadowColor = "rgba(0,0,0,0.45)";
        ctx.shadowBlur = size / 22;
        ctx.shadowOffsetY = size / 90;
        ctx.drawImage(logo, (size - w) / 2, height * 0.4 - h / 2, w, h);
      }
      back.close();
      logo?.close();
      return { url: c.toDataURL("image/jpeg", 0.82), logo: !!logo };
    })().catch(() => undefined);
    made.set(key, p);
    if (made.size > 160) made.delete(made.keys().next().value as string);
  }
  return p;
}
