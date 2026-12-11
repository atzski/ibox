import { memo, useEffect, useState } from "react";
import type { Game } from "@/domain/types";
import { getPlatform } from "@/domain/platforms";
import { useMediaUrl } from "@/art/useMediaUrl";
import "./achievements.css";

/**
 * Habillage d'un jeu dans Succès (docs/ANDROID.md §47) : le fond choisi sur sa fiche, flouté, et
 * son logo choisi, au lieu de la jaquette (« les jaquettes, ça fait désordonné »).
 *
 * Le flou est fait une fois, dans un petit canevas (96 × 54), puis l'image est agrandie : aucun
 * filtre CSS à recalculer pendant le défilement, même avec des centaines de jeux (60-120 Hz).
 */
const blurred = new Map<string, Promise<string | null>>();

function blurOnce(key: string, src: string): Promise<string | null> {
  let p = blurred.get(key);
  if (!p) {
    p = new Promise<string | null>((resolve) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        try {
          const w = 96, h = 54;
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          const ctx = c.getContext("2d");
          if (!ctx) return resolve(null);
          // couvre le canevas (comme object-fit: cover), un peu plus grand pour que le flou n'ait pas de bord clair
          const s = Math.max(w / img.width, h / img.height) * 1.18;
          const dw = img.width * s, dh = img.height * s;
          ctx.filter = "blur(3px) saturate(1.15)";
          ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
          resolve(c.toDataURL("image/jpeg", 0.8));
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
    blurred.set(key, p);
    if (blurred.size > 400) blurred.delete(blurred.keys().next().value as string);
  }
  return p;
}

/** Fond flouté d'un jeu : son « Fond », sinon sa jaquette (floutée, elle ne fait plus que la couleur). */
function useBlurredBackdrop(game: Game | undefined): string | null {
  const hero = useMediaUrl(game, "hero");
  const front = useMediaUrl(hero ? undefined : game, "front");
  const src = hero ?? front;
  const ref = (game?.media ?? []).find((m) => m.kind === (hero ? "hero" : "front") && m.slot === 0);
  const key = src && game ? `${game.dbId}|${hero ? "hero" : "front"}|${ref?.addedAt ?? ""}` : null;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!key || !src) { setUrl(null); return; }
    let alive = true;
    void blurOnce(key, src).then((u) => alive && setUrl(u));
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return url;
}

/** Couleurs de secours : celles de la console du jeu. */
export function gameTint(game: Game | undefined, steam: boolean): [string, string] {
  if (steam) return ["#2A475E", "#171A21"];
  const p = game ? getPlatform(game.platformId) : undefined;
  return p ? [p.theme.primary, p.theme.deep] : ["#B9A6E8", "#6A54B4"];
}

/**
 * Fond (flouté) et logo d'un jeu, en calque décoratif (la carte pose son texte par-dessus).
 * Sans logo : le titre, en grand. Sans fond : un dégradé aux couleurs de la console, et l'icône
 * du jeu (RetroAchievements) floutée par CSS s'il n'est pas dans la bibliothèque.
 */
export const GameArt = memo(function GameArt({ game, title, icon, steam = false, titleClass = "text-[1.25rem]", top = "0.75rem", bottom = "2.6rem", side = "11%" }: {
  game?: Game;
  title: string;
  /** Icône distante (RetroAchievements) : dernier recours pour la couleur du fond. */
  icon?: string;
  steam?: boolean;
  titleClass?: string;
  /**
   * Zone libre du logo, marge comprise : sous ce qui est posé en haut de la carte (badge), au-dessus
   * de son pied (texte, barre), et de chaque côté. Le logo y est centré et y tient entier.
   */
  top?: string;
  bottom?: string;
  side?: string;
}) {
  const backdrop = useBlurredBackdrop(game);
  const logo = useMediaUrl(game, "logo");
  const [a, b] = gameTint(game, steam);
  const [logoOk, setLogoOk] = useState(true);
  useEffect(() => setLogoOk(true), [logo]);
  return (
    <span aria-hidden className="absolute inset-0 overflow-hidden" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}>
      {backdrop ? (
        <img src={backdrop} alt="" draggable={false} className="ibox-art-in absolute inset-0 size-full scale-105 object-cover" />
      ) : icon && !game ? (
        <img src={icon} alt="" draggable={false} loading="lazy" className="absolute inset-0 size-full scale-150 object-cover opacity-70 blur-xl" />
      ) : null}
      {/* voile : le logo et le texte restent lisibles sur n'importe quel fond */}
      <span className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(10,8,20,0.08),rgba(10,8,20,0.18)_45%,rgba(10,8,20,0.62))]" />
      {/*
        * La boîte couvre exactement la zone libre ; l'image la remplit et `object-fit: contain` la
        * centre et la réduit : large, haute ou carrée, elle ne déborde jamais (pas de pourcentage de
        * hauteur sur une piste de grille, qui laissait les grands logos à leur taille naturelle).
        */}
      <span className="absolute grid place-items-center" style={{ top, bottom, left: side, right: side }}>
        {logo && logoOk ? (
          <img src={logo} alt="" draggable={false} onError={() => setLogoOk(false)}
            className="ibox-art-in absolute inset-0 size-full object-contain object-center drop-shadow-[0_3px_10px_rgba(0,0,0,0.45)]" />
        ) : (
          <span data-no-i18n className={`line-clamp-2 text-center font-display leading-tight font-semibold text-[#fff] drop-shadow-[0_2px_8px_rgba(0,0,0,0.55)] ${titleClass}`}>{title}</span>
        )}
      </span>
    </span>
  );
});
