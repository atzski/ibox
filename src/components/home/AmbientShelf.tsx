import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Game } from "@/domain/types";
import { useScreenActive } from "@/app/shellState";
import { CoverImage } from "@/components/game/CoverImage";
import { useInterfaceSleep } from "@/services/performance";
import "./ambientShelf.css";

/**
 * Vitrine légère de « Ma collection » (mode performance, ou 3D coupée) : la même étagère qui vit,
 * sans WebGL. Une rangée de jaquettes sur la nuit cacao glisse d'un cran toutes les 3 s environ,
 * parfois en courte course, et la jaquette arrivée au milieu fait souvent une petite figure
 * (saut, dandinement, demi-tour). Tout passe par `transform` et `opacity` (composition seule, ni
 * flou ni ombre portée) ; une dizaine d'éléments au plus, vignettes à petite taille.
 *
 * Arrêtée (aucune minuterie) hors de l'accueil, en veille, hors écran ou en personnalisation
 * (`paused`), et immobile en mouvement réduit.
 */

/** Jaquettes visibles de chaque côté de celle du milieu. */
const RADIUS = 4;
const FIGURES = ["hop", "wiggle", "turn"] as const;
type Figure = (typeof FIGURES)[number];

/**
 * Emplacements montés autour de la position `at` (pure, testée) : décalage par rapport au milieu,
 * clé stable d'un pas à l'autre (position absolue) et jeu montré. Les emplacements extrêmes sont
 * invisibles : une jaquette qui entre ou sort s'y fond au lieu d'apparaître d'un coup.
 */
export function ambientSlots(at: number, n: number): { offset: number; key: number; index: number; edge: boolean }[] {
  if (n <= 0) return [];
  const radius = Math.min(RADIUS, Math.floor((n - 1) / 2));
  const out: { offset: number; key: number; index: number; edge: boolean }[] = [];
  for (let o = -radius - 1; o <= radius + 1; o++) {
    if (radius === 0 && o !== 0) continue;
    const k = at + o;
    out.push({ offset: o, key: k, index: ((k % n) + n) % n, edge: Math.abs(o) > radius });
  }
  return out;
}

export function AmbientShelf({ games, reduced, paused = false, bare = false }: { games: Game[]; reduced: boolean; paused?: boolean; /** deux écrans : sans fond, celui de la page passe dessous */ bare?: boolean }) {
  const active = useScreenActive();
  const asleep = useInterfaceSleep((s) => s.asleep);
  const n = games.length;
  // part d'un des premiers jeux (jaquettes déjà prêtes), avec des boîtiers des deux côtés
  const [at, setAt] = useState(() => (n > 7 ? 4 + Math.floor(Math.random() * Math.max(1, Math.min(n - 4, 18) - 4)) : 0));
  const [figure, setFigure] = useState<{ kind: Figure; id: number } | null>(null);
  const last = useRef<Figure | null>(null);

  const running = !reduced && !paused && active && !asleep && n >= 2;
  useEffect(() => {
    if (!running) return;
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => timers.push(window.setTimeout(fn, ms));
    const play = () => {
      let kind = FIGURES[Math.floor(Math.random() * FIGURES.length)];
      if (kind === last.current) kind = FIGURES[(FIGURES.indexOf(kind) + 1) % FIGURES.length];
      last.current = kind;
      setFigure((f) => ({ kind, id: (f?.id ?? 0) + 1 }));
    };
    const step = () => {
      setFigure(null);
      setAt((a) => a + 1);
    };
    const next = () => {
      later(() => {
        if (!document.hidden) {
          const roll = Math.random();
          if (roll < 0.1) {
            const steps = 2 + Math.floor(Math.random() * 3);
            for (let s = 1; s <= steps; s++) later(step, (s - 1) * 260);
            later(play, steps * 260 + 450);
          } else {
            step();
            if (roll < 0.65) later(play, 650);
          }
        }
        next();
      }, 2800 + Math.random() * 800);
    };
    next();
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [running]);

  return (
    <div
      className="ibox-ambient-shelf absolute inset-0 overflow-hidden"
      style={bare ? undefined : { background: "radial-gradient(ellipse 55% 70% at 50% 58%, var(--vitrine-glow) 0%, var(--vitrine-mid) 55%, var(--vitrine-deep) 100%)" }}
      aria-hidden
    >
      {/* le rebord de l'étagère : un trait de lumière sous les jaquettes */}
      <div className="ibox-ambient-ledge" />
      {ambientSlots(at, n).map(({ offset, key, index, edge }) => {
        const g = games[index];
        const centre = offset === 0;
        const fig = centre && figure ? figure : null;
        return (
          <div key={key} className="ibox-ambient-slot" data-centre={centre || undefined} data-edge={edge || undefined} style={{ "--o": offset, "--a": Math.abs(offset) } as CSSProperties}>
            <div key={fig?.id ?? 0} className={fig ? `ibox-ambient-${fig.kind}` : undefined}>
              <CoverImage game={g} thumb={240} sheen={false} rounded="rounded-[0.5rem]" className="h-full" />
            </div>
          </div>
        );
      })}
    </div>
  );
}
