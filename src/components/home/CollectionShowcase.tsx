/**
 * Case « Ma collection », style « Étagères » (Réglages › Accueil) : le nombre de jeux qui monte,
 * deux étagères de jaquettes vues de biais qui défilent lentement en sens contraires, et derrière,
 * l'illustration d'un jeu tiré au hasard. Style d'origine de la case, gardé au choix à côté de la
 * vitrine 3D.
 */
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { EASE } from "@/motion/tokens";
import type { Game } from "@/domain/types";
import { hasMedia, useMediaUrl } from "@/art/useMediaUrl";
import { getArtUrl } from "@/art/covers";
import { useSoftenedImage } from "@/art/soften";
import { interfaceAsleep, usePerformanceMode } from "@/services/performance";
import { useReducedMotion } from "@/app/shellState";
import { CoverImage } from "@/components/game/CoverImage";
import { Icon } from "@/components/ui/Icon";
import { sound } from "@/services/sound";
import { useSettings } from "@/services/settings";
import { usePlatformArt } from "@/services/platformArt";
import { useWallpaperUrl } from "@/services/wallpaper";

/**
 * Compteur qui monte jusqu'au total à l'arrivée sur l'accueil. Composant à part : ses cinquante
 * mises à jour ne redessinent que le nombre, pas l'étagère et ses jaquettes.
 */
function CountUp({ target, reduced }: { target: number; reduced: boolean }) {
  const [value, setValue] = useState(reduced ? target : 0);
  useEffect(() => {
    if (reduced) {
      setValue(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 900);
      setValue(Math.round(target * (1 - Math.pow(1 - t, 3))));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, reduced]);
  return <>{value}</>;
}

/** Jaquettes par rangée au plus (chaque rangée est dupliquée pour boucler sans couture). */
const MARQUEE_PER_ROW = 18;

/**
 * La bibliothèque répartie sur deux étagères. Ordre stable (pas de mélange à chaque rendu), jeux
 * réels d'abord ; une petite collection est répétée pour remplir la rangée.
 */
function useMarqueeRows(games: Game[]): Game[][] {
  return useMemo(() => {
    const real = games.filter((g) => !g.isDemo);
    const pool = (real.length >= 3 ? real : games).slice().sort((a, b) => a.sortTitle.localeCompare(b.sortTitle));
    if (pool.length === 0) return [];
    const rows: Game[][] = [[], []];
    pool.forEach((g, i) => rows[i % 2].push(g));
    return rows.map((row, r) => {
      const base = row.length > 0 ? row : pool;
      const filled: Game[] = [];
      // au moins 8 jaquettes par rangée pour couvrir la largeur
      for (let i = 0; filled.length < Math.max(8, Math.min(base.length, MARQUEE_PER_ROW)); i++) filled.push(base[(i + r * 2) % base.length]);
      return filled;
    });
  }, [games]);
}

type ShelfFx = { row: number; index: number; kind: "spin" | "hop" | "wobble"; token: number };

/**
 * Vie de l'étagère : toutes les 0,9 à 2,3 secondes, une jaquette prise au hasard tourne sur
 * elle-même, saute ou se balance. Rien quand les animations sont réduites ou la case en pause.
 */
function useShelfFx(rows: Game[][], off: boolean): ShelfFx | null {
  const [fx, setFx] = useState<ShelfFx | null>(null);
  useEffect(() => {
    if (off || rows.length === 0) return;
    let timer = 0;
    let clear = 0;
    let token = 0;
    const kinds: ShelfFx["kind"][] = ["spin", "spin", "hop", "wobble"];
    const next = () => {
      timer = window.setTimeout(() => {
        if (document.visibilityState === "visible" && !interfaceAsleep()) {
          const row = Math.floor(Math.random() * rows.length);
          const index = Math.floor(Math.random() * rows[row].length);
          window.clearTimeout(clear);
          setFx({ row, index, kind: kinds[Math.floor(Math.random() * kinds.length)], token: ++token });
          // effet retiré à la fin : la même jaquette pourra le rejouer plus tard
          clear = window.setTimeout(() => setFx(null), 1300);
        }
        next();
      }, 900 + Math.random() * 1400);
    };
    next();
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(clear);
    };
  }, [rows, off]);
  return fx;
}

/** Jeu tiré au hasard à chaque arrivée sur l'accueil, de préférence avec une grande illustration. */
function useRandomFeatured(games: Game[]): Game | null {
  const pool = useMemo(() => {
    const real = games.filter((g) => !g.isDemo);
    const heroes = real.filter((g) => hasMedia(g, "hero"));
    if (heroes.length > 0) return heroes;
    // sans grande illustration, la jaquette d'une application Android n'est qu'une grosse icône
    const covers = real.filter((g) => g.platformId !== "android");
    return covers.length > 0 ? covers : real;
  }, [games]);
  const [id, setId] = useState<string | null>(null);
  const ready = pool.length > 0;
  useEffect(() => {
    if (ready && !id) setId(pool[Math.floor(Math.random() * pool.length)].id);
    // un tirage par affichage de l'accueil, dès que la bibliothèque est chargée
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  return pool.find((g) => g.id === id) ?? null;
}

export function CollectionShowcase({ games, paused = false, onOpen }: { games: Game[]; /** Case hors écran : plus de jaquette qui saute. */ paused?: boolean; onOpen: () => void }) {
  const reduced = useReducedMotion();
  const rows = useMarqueeRows(games);
  const random = useRandomFeatured(games);
  // image choisie (Personnaliser › Image, Réglages › Écran d'accueil) : un jeu, une console ou une
  // image gardée par iBox ; sans choix, un de vos jeux au hasard
  const bg = useSettings((s) => s.collectionBackground);
  const chosenGame = useMemo(() => (bg?.type === "game" ? (games.find((g) => g.id === bg.gameId) ?? null) : null), [bg, games]);
  const featured = bg?.type === "platform" || bg?.type === "file" ? null : (chosenGame ?? random);
  const platformArt = usePlatformArt(bg?.type === "platform" ? bg.platformId : "", "platform_hero");
  const fileArt = useWallpaperUrl(bg?.type === "file" ? bg.stamp : null, "collection_wallpaper_read");
  const chosenArt = bg?.type === "platform" ? platformArt : bg?.type === "file" ? fileArt : null;
  const featuredHero = useMediaUrl(featured ?? undefined, "hero");
  // repli : la jaquette, si le jeu n'a pas (ou plus) de grande illustration lisible
  const [featuredCover, setFeaturedCover] = useState<string | null>(null);
  useEffect(() => {
    setFeaturedCover(null);
    if (!featured || hasMedia(featured, "hero")) return;
    let alive = true;
    getArtUrl(featured, "front").then((u) => alive && setFeaturedCover(u)).catch(() => undefined);
    return () => { alive = false; };
  }, [featured]);
  const lite = usePerformanceMode();
  const softFeatured = useSoftenedImage(lite && !featuredHero ? featuredCover : null, 10, 1, 900);
  // mode allégé : la jaquette de repli est adoucie une fois, sans filtre de flou
  const featuredArt = chosenArt ?? featuredHero ?? (softFeatured === undefined ? null : (softFeatured ?? featuredCover));
  const fx = useShelfFx(rows, reduced || paused);
  const count = games.filter((g) => !g.isDemo).length || games.length;
  return (
    <button
      data-focusable
      data-focus-id="collection-tile"
      // focus de secours : « Reprendre » désactivé (jeu qui ne se lance pas) ou absent
      data-autofocus="fallback"
      onClick={() => { sound.play("select"); onOpen(); }}
      aria-label={`Ma collection, ${count} jeu${count > 1 ? "x" : ""}`}
      className="ibox-focusable ibox-lift ibox-collection-tile group relative isolate flex h-full w-full overflow-hidden rounded-tile text-left shadow-[var(--shadow-slab)] [--ring-radius:var(--radius-tile)]"
      style={{ background: "linear-gradient(150deg, var(--ibox-sky-soft) 0%, var(--ibox-lavender-soft) 60%, var(--ibox-peach-soft) 100%)" }}
    >
      {/* visuel du jeu tiré au hasard, derrière l'étagère : net mais adouci, fondu en douceur */}
      <AnimatePresence>
        {featuredArt && (
          <motion.img
            key={featuredArt}
            aria-hidden
            src={featuredArt}
            alt=""
            draggable={false}
            initial={{ opacity: 0, scale: reduced ? 1 : 1.06 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.1, ease: EASE.out }}
            className={`pointer-events-none absolute inset-0 -z-10 h-full w-full object-cover object-[center_30%] saturate-[1.25] ${chosenArt || featuredHero ? "" : lite ? "scale-125" : "scale-125 blur-[10px]"} ${reduced || paused ? "" : "ibox-kenburns"}`}
          />
        )}
      </AnimatePresence>
      {featuredArt && (
        <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(180deg,transparent,color-mix(in_srgb,var(--ibox-white)_20%,transparent))]" />
      )}
      <span aria-hidden className="ibox-collection-orbits" />

      {/* la bibliothèque rangée sur une étagère vue de biais : les jaquettes, debout sur leurs
          planches, glissent lentement ; reflets et ombres donnent le relief */}
      <div aria-hidden className="ibox-shelf3d pointer-events-none absolute inset-y-0 right-0 left-[24%]">
        <div className="ibox-shelf3d-scene">
          {rows.map((row, r) => (
            <div key={r} className="ibox-shelf3d-row">
              <div className="ibox-shelf3d-viewport">
                <div
                  className={`flex w-max shrink-0 items-end ${reduced ? "" : "ibox-marquee"}`}
                  data-reverse={r % 2 === 1 || undefined}
                  style={{ ["--marquee-duration" as string]: `${80 + r * 18}s`, animationPlayState: paused ? "paused" : undefined }}
                >
                  {/* deux copies identiques : la boucle tombe pile au milieu, sans à-coup */}
                  {[0, 1].map((copy) =>
                    row.map((g, i) => (
                      <div
                        key={`${copy}-${i}`}
                        className={`ibox-shelf3d-item ${fx && fx.row === r && fx.index === i ? `ibox-shelf3d-${fx.kind}` : ""}`}
                      >
                        <div className="ibox-shelf3d-box">
                          <CoverImage game={g} rounded="rounded-[0.35rem]" sheen={false} />
                        </div>
                      </div>
                    )),
                  )}
                </div>
              </div>
              <div className="ibox-shelf3d-plank" />
            </div>
          ))}
        </div>
      </div>

      {/* lisibilité du texte : voile clair à gauche */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,color-mix(in_srgb,var(--ibox-white)_82%,transparent)_0%,color-mix(in_srgb,var(--ibox-white)_48%,transparent)_24%,transparent_40%)]" />

      <div className="relative flex h-full w-[15rem] shrink-0 flex-col justify-between p-7">
        <div>
          <div className="text-[0.8rem] font-extrabold text-lavender-deep">Ma collection</div>
          <div className="mt-2 font-display text-[3.4rem] leading-none font-semibold text-ink tabular-nums"><CountUp target={count} reduced={reduced} /></div>
          <div className="mt-1 text-[0.95rem] font-bold text-ink-soft">{count === 1 ? "jeu dans la collection" : "jeux, toutes consoles"}</div>
        </div>
        <div className="flex items-center gap-3 font-display text-[1.05rem] font-semibold text-ink">
          Parcourir tout
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white shadow-sm transition-transform group-hover:translate-x-1 group-focus:translate-x-1">
            <Icon name="chevronRight" />
          </span>
        </div>
      </div>
    </button>
  );
}
