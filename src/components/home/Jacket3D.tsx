import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Game } from "@/domain/types";
import { CoverImage } from "@/components/game/CoverImage";
import { caseFor } from "@/three/cases/caseSpecs";
import { JacketStageContext, registerJacket, type JacketHandle } from "@/three/jacketStage";
import { useJacket3D } from "@/three/lazy";
import { AnimatedJacket } from "./AnimatedJacket";

/**
 * Jaquette d'une case Jeu. Sous la grille en cases, avec la 3D : le vrai boîtier du jeu, dessiné par
 * la scène partagée (`three/scenes/JacketStage`) sur l'emplacement posé ici. Sinon (accueil en
 * chaînes, sans 3D, mode allégé, personnalisation) : la jaquette animée à plat.
 *
 * `onLive` : le boîtier est à l'écran (la case ne garde plus d'image pour le vol 2D vers la fiche).
 */
export function GameJacket({ game, editing, onLive }: { game: Game; editing?: boolean; onLive?: (live: boolean) => void }) {
  const stage = useContext(JacketStageContext);
  const on = useJacket3D();
  if (!stage || !on || editing) return <AnimatedJacket game={game} />;
  return <Jacket3D game={game} onLive={onLive} />;
}

/**
 * Emplacement du boîtier : la face avant à plat, au format du boîtier, à sa place de repos. Le
 * boîtier 3D part exactement de là (de face), puis l'image s'efface en fondu pendant qu'il se met
 * à vivre : pas de saut. Elle revient si la scène s'arrête.
 */
function Jacket3D({ game, onLive }: { game: Game; onLive?: (live: boolean) => void }) {
  const spec = caseFor(game.platformId);
  const aspect = spec.width / spec.height;
  const slot = useRef<HTMLSpanElement>(null);
  const [live, setLive] = useState(false);
  const [gone, setGone] = useState(false);
  const notify = useRef(onLive);
  notify.current = onLive;

  // inscrit par jeu, pas par objet : une bibliothèque relue (synchro, jaquettes, écran du bas qui
  // suit le haut) donne de nouveaux objets pour les mêmes jeux. Réinscrire retirait le boîtier,
  // vidait la scène un instant (plus aucune jaquette comptée), puis la recréait de zéro : image
  // revenue, fondu, intro, figures repoussées. Les jaquettes de l'accueil clignotaient et ne
  // bougeaient presque plus (essai Android à deux écrans, 10/12/2026).
  const handle = useRef<JacketHandle | null>(null);
  const latest = useRef(game);
  latest.current = game;
  useLayoutEffect(() => {
    const el = slot.current;
    if (!el) return;
    const h = registerJacket({ game: latest.current, el, host: el.closest<HTMLElement>("button, [data-focusable]"), setLive });
    handle.current = h;
    return () => {
      handle.current = null;
      h.release();
    };
  }, [game.id, game.platformId]);
  useLayoutEffect(() => {
    handle.current?.update(game);
  }, [game]);
  useEffect(() => {
    notify.current?.(live);
    if (!live) setGone(false);
  }, [live]);
  useEffect(() => () => notify.current?.(false), []);

  return (
    <span className="grid size-full place-items-center">
      <span ref={slot} className="relative block" style={{ width: `min(70cqw, calc(78cqh * ${aspect}))`, aspectRatio: String(aspect) }}>
        {/* gardée montée : elle revient d'un coup (sans fondu ni rechargement) quand le boîtier
            s'efface, par exemple au défilement de l'accueil */}
        <span
          className={`absolute inset-0 ${live ? "transition-opacity duration-500 ease-out" : ""}`}
          style={{ opacity: live ? 0 : 1, visibility: live && gone ? "hidden" : undefined }}
          onTransitionEnd={() => live && setGone(true)}
        >
          <CoverImage game={game} className="size-full" rounded="rounded-[0.35rem]" sheen={false} thumb={480} />
        </span>
      </span>
    </span>
  );
}
