import { PlatformFace, usePlatformTileView } from "./PlatformTile";
import { uiLocale } from "@/i18n";
import { useWheelTurn } from "@/app/useWheelTurn";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { create } from "zustand";
import type { Game } from "@/domain/types";
import { PLATFORMS, requirePlatform } from "@/domain/platforms";
import { useNav } from "@/app/navigation";
import { useHomeTab } from "@/app/homeTab";
import { useReducedMotion, useScreenActive } from "@/app/shellState";
import { CoverImage } from "@/components/game/CoverImage";
import { CollectionTile, openCollection, useCollectionArt } from "@/components/extras/CollectionsRow";
import { useCollections, useCollectionStyles } from "@/services/extras";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { Icon, type IconName } from "@/components/ui/Icon";
import { useInterfaceSleep } from "@/services/performance";
import { countByPlatform, isFavorite, lastPlayed, orderFavorites, recentlyAdded, useLibrary } from "@/services/library";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";
import { platformOnDevice } from "@/services/capabilities";
import { SPRING } from "@/motion/tokens";
import { IMAGE_FILL, channelTiles, dropChannel, isTurned, nudgeChannel, scaleOf, turnedWidth, type HomeLayout, type ImageScale, type ImageTurn, type Tile } from "@/services/homeTiles";
import { playPackEvent, playPackJingle, playPackStartup, usePackFrames, usePackImage, useThemePack, type PackImage } from "@/services/themePack";
import { AmbientShelf } from "./AmbientShelf";
import { ShortcutFace, openTile } from "./ShortcutTile";
import { shortcutLabel } from "@/services/homeShortcuts";
import { EditableTile, GameTile, useHomeEditor, type AimContext } from "./HomeTiles";
import "./channelHome.css";

/** Une chaîne qui change de place y glisse (mêmes ressorts que les cases). */
const CHANNEL_MOVE = { type: "spring" as const, stiffness: 340, damping: 28, mass: 0.9 };
const CHANNEL_MOVE_FAST = { type: "spring" as const, stiffness: 520, damping: 34, mass: 0.7 };

/**
 * Accueil en chaînes (thème complet `home: "channels"`, voir `theme/appThemes.ts`) : les cases de
 * la disposition deviennent des chaînes de même taille, 4 × 3 par page, complétées par des chaînes
 * vides ; au-delà de douze, les pages glissent (flèches, ou molette). En bas, un socle avec l'heure
 * en grand, la date et des touches rondes (Paramètres, Rechercher, Personnaliser, Communauté).
 *
 * Même disposition que l'accueil en cases (`homeTiles`) et même personnalisation
 * (`useHomeEditor`) : le crayon du socle personnalise les chaînes sur place (choisir, saisir et
 * déplacer à la manette, glisser-déposer, ajouter, modifier, retirer) ; les pages s'y empilent.
 * Aucune scène 3D : la vitrine y est la version légère.
 *
 * Un pack de thème local (`services/themePack.ts`) peut remplacer le fond, les chiffres de
 * l'horloge, les touches rondes, les flèches et l'animation des chaînes vides ; sans lui, tout est
 * dessiné par iBox.
 */

export const PER_PAGE = 12;

/** Chaînes (déjà ordonnées, `channelTiles`) par pages de douze (quinze icônes pour `PadHome`), complétées par des places vides (pure). */
export function channelPages(list: Tile[], perPage = PER_PAGE): (Tile | null)[][] {
  const pages: (Tile | null)[][] = [];
  for (let i = 0; i < Math.max(1, list.length); i += perPage) {
    const page: (Tile | null)[] = list.slice(i, i + perPage);
    while (page.length < perPage) page.push(null);
    pages.push(page);
  }
  return pages;
}

/** Glisser-déposer : la chaîne portée se place avant la chaîne survolée (moitié gauche) ou après. */
export function aimChannel({ base, id, x, y }: AimContext): HomeLayout | null {
  const over = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-tile-box]");
  const overId = over?.dataset.tileBox;
  if (!over || !overId || overId === id) return null;
  const r = over.getBoundingClientRect();
  return dropChannel(base, id, overId, x > r.left + r.width / 2);
}

/** Pose : la place de la chaîne à l'écran (les pages ne sont pas des enfants directs de la grille). */
export function channelLanding(id: string) {
  const r = document.querySelector<HTMLElement>(`[data-tile-box="${id}"]`)?.getBoundingClientRect();
  return r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
}

export function ChannelHome({ onSearch, editing, onEditingChange, canCustomize }: {
  onSearch: () => void;
  editing: boolean;
  onEditingChange: (v: boolean) => void;
  /** collections chargées : la personnalisation peut s'ouvrir */
  canCustomize: boolean;
}) {
  // même personnalisation que la grille en cases, rangée en chaînes de même taille (sans tailles)
  const editor = useHomeEditor({
    editing,
    onEditingChange,
    nudge: nudgeChannel,
    aim: aimChannel,
    landing: channelLanding,
    sizes: false,
    first: (l) => channelTiles(l)[0]?.id ?? null,
  });
  const pages = useMemo(() => channelPages(channelTiles(editor.current)), [editor.current]);
  const [page, setPage] = useState(0);
  const at = Math.min(page, pages.length - 1);
  const reduced = useReducedMotion();
  const active = useScreenActive();
  const go = useNav((s) => s.go);

  // jingle d'arrivée du pack, une fois par session, dès qu'il est prêt
  const startup = useThemePack((s) => s.startup);
  useEffect(() => { if (active && startup) playPackStartup(); }, [active, startup]);

  // l'heure vit dans le socle : la barre du haut n'affiche plus la sienne
  useEffect(() => {
    if (!active) return;
    document.documentElement.dataset.home = "channels";
    return () => { delete document.documentElement.dataset.home; };
  }, [active]);

  // hauteur d'une page : en personnalisation, les pages s'empilent et gardent la taille de l'écran
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const [pageH, setPageH] = useState(0);
  useEffect(() => {
    if (!area || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { if (!editing) setPageH(area.clientHeight); });
    ro.observe(area);
    if (!editing) setPageH(area.clientHeight);
    return () => ro.disconnect();
  }, [area, editing]);

  const turn = (to: number) => {
    const next = Math.max(0, Math.min(pages.length - 1, to));
    if (next === at) return;
    sound.play("move");
    setPage(next);
  };

  // un fond d'accueil choisi (Fond de l'accueil) remplace le motif du pack, comme dans les autres thèmes
  const packBackground = usePackImage("background");
  const chosen = useSettings((st) => st.homeBackground);
  const background = chosen && chosen.type !== "random" ? undefined : packBackground;
  const shape = usePackImage("channelShape");
  const border = usePackImage("channelBorder");
  const empty = usePackFrames("channelEmpty");
  const emptyStyle = empty ? (Object.fromEntries(empty.slice(0, 4).map((u, i) => [`--empty-${i}`, `url("${u}")`])) as CSSProperties) : undefined;

  const cell = (tile: Tile | null, i: number, pi: number) => {
    if (!tile) {
      return (
        <div
          key={`vide-${pi}-${i}`}
          className={`ibox-channel ibox-channel-empty ${empty ? "ibox-channel-static" : ""}`}
          style={{ ...emptyStyle, animationDelay: `${-((i * 7) % 5) * 0.11}s` }}
        >
          {editing && (
            <button data-focusable aria-label="Ajouter une chaîne" onClick={editor.openAdd} className="ibox-focusable ibox-channel-add grid h-full w-full place-items-center rounded-tile [--ring-radius:var(--radius-tile)]">
              <Icon name="plus" size="2em" />
            </button>
          )}
        </div>
      );
    }
    const { held, chosen } = editor.tileState(tile);
    return (
      <motion.div
        key={tile.id}
        layout={!reduced}
        transition={{ layout: editor.dragId ? CHANNEL_MOVE_FAST : CHANNEL_MOVE }}
        className="ibox-channel"
        data-tile-box={tile.id}
        style={{ zIndex: held ? 5 : chosen ? 4 : undefined }}
      >
        {editing ? (
          <EditableTile editor={editor} tile={tile}>
            <ChannelFace tile={tile} visible={false} />
          </EditableTile>
        ) : (
          <ChannelFace tile={tile} visible={pi === at} />
        )}
        {editor.tools(tile)}
      </motion.div>
    );
  };

  const onWheel = useWheelTurn((d) => turn(at + d));

  return (
    <div
      className="ibox-channels flex h-full flex-col"
      style={{
        ...(background ? { backgroundImage: `url("${background}")` } : {}),
        ...(shape ? { "--pack-channel-shape": `url("${shape}")` } : {}),
        ...(border ? { "--pack-channel-border": `url("${border}")` } : {}),
      } as CSSProperties}
      data-pack-background={background ? "" : undefined}
      data-pack-shape={shape && border ? "" : undefined}
    >
      {editor.bar}
      <div
        ref={setArea}
        className={`relative min-h-0 flex-1 px-[max(4.5%,calc((100%-var(--w169)*0.91)/2))] pt-3 pb-4 ${editing ? "touch-none overflow-y-auto overscroll-contain select-none" : "overflow-hidden"}`}
        onWheel={editing ? undefined : onWheel}
      >
        {editing ? (
          // personnalisation : toutes les pages l'une sous l'autre, pour porter une chaîne de l'une à l'autre
          <div ref={editor.gridRef} data-nav-group="home-channels-edit" className="flex flex-col gap-6">
            {pages.map((p, pi) => (
              <section key={pi} aria-label={`Page ${pi + 1}`} className="flex flex-col gap-2" style={pageH ? { height: pageH - 16 } : undefined}>
                {pages.length > 1 && <h3 className="ibox-channel-page font-display">Page {pi + 1}</h3>}
                <div className="grid min-h-0 flex-1 grid-cols-4 grid-rows-3 gap-[1.1rem]">{p.map((tile, i) => cell(tile, i, pi))}</div>
              </section>
            ))}
          </div>
        ) : (
          <>
            <motion.div className="flex h-full" animate={{ x: `${-at * 100}%` }} transition={reduced ? { duration: 0 } : SPRING.gentle}>
              {pages.map((p, pi) => (
                <div key={pi} data-nav-group={`channels-${pi}`} inert={pi !== at} className="grid h-full w-full shrink-0 grid-cols-4 grid-rows-3 gap-[1.1rem] pr-[1.1rem]">
                  {p.map((tile, i) => cell(tile, i, pi))}
                </div>
              ))}
            </motion.div>
            {at > 0 && <PageArrow side="left" onClick={() => turn(at - 1)} />}
            {at < pages.length - 1 && <PageArrow side="right" onClick={() => turn(at + 1)} />}
          </>
        )}
      </div>
      <Dock
        onSettings={() => { sound.play("settings"); go({ name: "settings" }); }}
        onSearch={() => { sound.play("search"); onSearch(); }}
        editing={editing}
        onCustomize={canCustomize ? () => { if (editing) editor.finish(true); else { sound.play("open"); onEditingChange(true); } } : undefined}
        onCommunity={() => { sound.play("friends"); go({ name: "community" }); }}
      />
      {editor.overlays}
      <ChannelZoom />
    </div>
  );
}

function PageArrow({ side, onClick }: { side: "left" | "right"; onClick: () => void }) {
  const art = usePackImage(side === "left" ? "arrowLeft" : "arrowRight");
  return (
    <button
      data-focusable
      aria-label={side === "left" ? "Page précédente" : "Page suivante"}
      onClick={onClick}
      className={`ibox-focusable ibox-channel-arrow absolute top-1/2 z-10 grid -translate-y-1/2 place-items-center [--ring-radius:999px] ${side === "left" ? "left-1" : "right-1"}`}
    >
      {art ? (
        <img src={art} alt="" draggable={false} className="h-[70%] w-[70%] object-contain" />
      ) : (
        <svg viewBox="0 0 24 32" className="h-[58%] w-[58%]" aria-hidden>
          <path d={side === "left" ? "M19 3 L5 16 L19 29" : "M5 3 L19 16 L5 29"} fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
      )}
    </button>
  );
}

// ——— faces des chaînes ———

/**
 * Ouverture d'une chaîne : un voile blanc part de la chaîne et grandit jusqu'à couvrir l'écran,
 * puis l'écran demandé s'ouvre dessous (coupé en mouvement réduit).
 */
const useChannelZoom = create<{ rect: DOMRect | null; run: ((then: () => void, from: Element) => void) }>((set) => ({
  rect: null,
  run: (then, from) => {
    const rect = from.getBoundingClientRect();
    set({ rect });
    window.setTimeout(then, 300);
    window.setTimeout(() => set({ rect: null }), 650);
  },
}));

function ChannelZoom() {
  const rect = useChannelZoom((s) => s.rect);
  return (
    <AnimatePresence>
      {rect && (
        <motion.div
          key="zoom"
          aria-hidden
          className="ibox-channel-zoom pointer-events-none fixed z-[400]"
          initial={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height, borderRadius: 28, opacity: 1 }}
          animate={{ left: 0, top: 0, width: "100vw", height: "100vh", borderRadius: 0, opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.3 } }}
          transition={{ type: "spring", stiffness: 260, damping: 30, mass: 0.9 }}
        />
      )}
    </AnimatePresence>
  );
}

/** Survol d'une chaîne : un son de déplacement, pas plus d'un toutes les 90 ms (balayage rapide). */
let lastTick = 0;
function hoverTick(): void {
  const now = performance.now();
  if (now - lastTick < 90) return;
  lastTick = now;
  sound.play("move");
}

/** Chaîne : un seul élément focalisable qui remplit le cadre. */
function ChannelButton({ label, onOpen, children, title, focusId, jingle }: {
  label: string;
  onOpen: () => void;
  children: ReactNode;
  title?: ReactNode;
  focusId?: string;
  /** jingle du pack joué dans l'écran ouvert, après le son d'arrivée */
  jingle?: string;
}) {
  const reduced = useReducedMotion();
  const zoom = useChannelZoom((s) => s.run);
  return (
    <button
      data-focusable
      data-focus-id={focusId}
      aria-label={label}
      // survol à la souris : le petit son de déplacement, comme quand la manette passe d'une chaîne à l'autre
      onPointerEnter={(e) => { if (e.pointerType === "mouse") hoverTick(); }}
      onClick={(e) => {
        // appui sur une chaîne, puis son d'arrivée dans l'écran qu'elle ouvre
        sound.play("enter");
        const open = () => {
          onOpen();
          playPackEvent("arrive");
          if (jingle) playPackJingle(jingle);
        };
        if (reduced) open();
        else zoom(open, e.currentTarget);
      }}
      className="ibox-focusable ibox-channel-face relative block h-full w-full overflow-hidden text-left [--ring-radius:var(--radius-tile)]"
    >
      {children}
      {title && <span className="ibox-channel-title">{title}</span>}
    </button>
  );
}

function ChannelFace({ tile, visible }: { tile: Tile; visible: boolean }) {
  const games = useLibrary((s) => s.games);
  const favorites = useSettings((s) => s.favorites);
  const favoriteOrder = useSettings((s) => s.favoriteOrder);
  const go = useNav((s) => s.go);
  const reduced = useReducedMotion();
  const asleep = useInterfaceSleep((s) => s.asleep);
  const real = useMemo(() => games.filter((g) => !g.isDemo), [games]);
  const shown = real.length ? real : games;

  switch (tile.type) {
    case "showcase":
      return (
        <ChannelButton label="Ma collection" focusId="collection-tile" jingle="collection" onOpen={() => go({ name: "library", platformId: "all" })} title={<><Icon name="shelf" size="1em" /> Ma collection</>}>
          {shown.length > 0 && <AmbientShelf games={shown} reduced={reduced} paused={!visible || asleep} />}
        </ChannelButton>
      );
    case "lastPlayed": {
      const g = lastPlayed(games) ?? recentlyAdded(games)[0];
      return g ? <GameFace game={g} caption={g.lastPlayedAt ? "Reprendre" : "Dernier ajout"} /> : null;
    }
    case "recent":
      return <CoversFace label="Ajoutés récemment" icon="clock" games={recentlyAdded(games, 6)} onOpen={() => go({ name: "library", platformId: "all" })} />;
    case "favorites":
      return <CoversFace label="Favoris" icon="star" games={orderFavorites(games.filter((g) => isFavorite(g, favorites)), favoriteOrder).slice(0, 6)} onOpen={() => go({ name: "library", platformId: "all", favorites: true })} />;
    case "consoles":
      return <ConsolesFace />;
    case "game":
      return <GameTile tile={tile} />;
    case "platform":
      return <PlatformChannel tile={tile} />;
    case "app":
    case "system":
      return (
        <ChannelButton label={shortcutLabel(tile)} onOpen={() => openTile(tile)} title={shortcutLabel(tile)}>
          <ShortcutFace tile={tile} />
        </ChannelButton>
      );
    case "collection":
    case "image":
      return tile.config?.collectionId !== undefined ? <CollectionFace id={tile.config.collectionId} scale={tile.config.scale} /> : null;
    default:
      return null;
  }
}

/**
 * Collection ou décoration dans une chaîne. Les cases de l'accueil en cases sont pensées carrées :
 * dans une chaîne large, une décoration (image, GIF) est réduite au centre, et une icône iiDB devient
 * une bannière (l'icône floutée en fond, l'icône nette au centre). Les autres collections gardent leur
 * carte (fond choisi, jaquettes).
 */
function CollectionFace({ id, scale }: { id: number; scale?: ImageScale }) {
  const collection = useCollections((s) => s.list.find((c) => c.id === id));
  const style = useCollectionStyles((s) => s.styles[id]);
  const icon = useCollectionArt(id, "icon", style?.iconStamp);
  const [pixel, setPixel] = useState(false);
  const [ratio, setRatio] = useState(1);
  if (!collection) return null;
  // petit sprite (pixel art) : agrandi net, sans flou
  const onLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    setPixel(Math.max(w, h) <= 160);
    if (w > 0 && h > 0) setRatio(w / h);
  };
  if (style?.decor) {
    const part = IMAGE_FILL[scaleOf({ config: { scale } }, style.decorSize)];
    const o: ImageTurn = { turn: style.decorTurn, flipX: style.decorFlipX, flipY: style.decorFlipY };
    if (isTurned(o)) {
      // tournée ou en miroir (fenêtre « Modifier le média ») : elle tient dans la même part de la
      // chaîne quel que soit l'angle ; le flottement et l'ombre restent sur un calque droit
      return (
        <div className="ibox-channel-decor relative grid place-items-center [container-type:size]" aria-label={collection.name} role="img">
          {icon && (
            <span className="ibox-channel-decor-turn" style={{ height: `${Math.round(part * 100)}%` }}>
              <img src={icon} alt="" draggable={false} onLoad={onLoad} className="ibox-channel-decor-turned" style={{
                imageRendering: pixel ? "pixelated" : undefined,
                width: turnedWidth(o.turn ?? 0, ratio, 0.9, part),
                aspectRatio: String(ratio),
                rotate: `${o.turn ?? 0}deg`,
                scale: `${o.flipX ? -1 : 1} ${o.flipY ? -1 : 1}`,
              }} />
            </span>
          )}
        </div>
      );
    }
    return (
      <div className="ibox-channel-decor relative grid place-items-center" aria-label={collection.name} role="img">
        {/* Petit, Moyen, Grand : hauteur de l'image dans la chaîne (un sprite grandit, net) */}
        {icon && <img src={icon} alt="" draggable={false} onLoad={onLoad} style={{ imageRendering: pixel ? "pixelated" : undefined, height: `${Math.round(IMAGE_FILL[scaleOf({ config: { scale } }, style.decorSize)] * 100)}%` }} className="ibox-channel-decor-img" />}
      </div>
    );
  }
  if (style?.iconStamp && icon) {
    return (
      <ChannelButton label={collection.name} onOpen={() => openCollection(id)}>
        <img src={icon} alt="" draggable={false} aria-hidden className="absolute inset-0 size-full scale-150 object-cover opacity-55 blur-2xl" />
        <div className="ibox-channel-gloss absolute inset-0" />
        <img src={icon} alt="" draggable={false} onLoad={onLoad} style={{ imageRendering: pixel ? "pixelated" : undefined, ...(scale ? { width: `${IMAGE_FILL[scale] * 100}%`, height: `${IMAGE_FILL[scale] * 100}%`, objectFit: "contain", maxWidth: "none", maxHeight: "none" } : {}) }} className="ibox-channel-icon" />
      </ChannelButton>
    );
  }
  // une carte de collection est faite de deux boutons (la carte et sa roue « Modifier ») :
  // un conteneur les garde ensemble, sinon la roue s'étirait sur toute la chaîne et cachait le fond
  return (
    <div className="ibox-channel-collection relative overflow-hidden">
      <CollectionTile collectionId={id} />
    </div>
  );
}

/** Un jeu : sa jaquette debout sur un fond tiré d'elle (flou), son nom dessous ; son disque tourne derrière (pack). */
function GameFace({ game, caption }: { game: Game; caption: string }) {
  const go = useNav((s) => s.go);
  const discWii = usePackImage("discWii");
  const discGc = usePackImage("discGamecube");
  const disc = game.platformId === "wii" ? discWii : game.platformId === "gamecube" ? discGc : undefined;
  return (
    <ChannelButton label={`${caption} : ${game.title}`} onOpen={() => go({ name: "game", gameId: game.id })} title={caption}>
      <div className="absolute inset-0 scale-125 opacity-60 blur-xl">
        <CoverImage game={game} thumb={120} sheen={false} rounded="" className="h-full w-full" />
      </div>
      <div className="ibox-channel-gloss absolute inset-0" />
      <div className="absolute inset-x-0 bottom-[12%] top-[26%] flex items-end justify-center gap-3 px-[8%]">
        <span className="relative h-full shrink-0">
          {disc && <img src={disc} alt="" draggable={false} className="ibox-channel-disc" />}
          <CoverImage game={game} thumb={240} sheen={false} rounded="rounded-[0.4rem]" className="relative h-full shadow-[0_4px_10px_rgba(0,0,0,0.25)]" />
        </span>
        <span className={`ibox-channel-name min-w-0 flex-1 self-center ${disc ? "pl-[12%]" : ""}`}>{game.title}</span>
      </div>
    </ChannelButton>
  );
}

/** Plusieurs jeux : jaquettes en éventail sur un fond clair. */
function CoversFace({ label, icon, games, onOpen }: { label: string; icon: IconName; games: Game[]; onOpen: () => void }) {
  return (
    <ChannelButton label={label} onOpen={onOpen} title={<><Icon name={icon} size="1em" /> {label}</>}>
      <div className="absolute inset-x-[6%] bottom-[10%] top-[30%] flex items-end justify-center">
        {games.length === 0 && <Icon name={icon} size="2.6em" className="ibox-channel-faint self-center" />}
        {games.map((g, i) => (
          <div key={g.id} className="h-full" style={{ marginLeft: i ? "-7%" : 0, zIndex: games.length - i, transform: `rotate(${(i - (games.length - 1) / 2) * 3}deg)` }}>
            <CoverImage game={g} thumb={160} sheen={false} rounded="rounded-[0.35rem]" className="h-full shadow-[0_3px_8px_rgba(0,0,0,0.22)]" />
          </div>
        ))}
      </div>
    </ChannelButton>
  );
}

/** Consoles : les glyphes des consoles les plus fournies ; ouvre l'onglet Consoles. */
function ConsolesFace() {
  const games = useLibrary((s) => s.games);
  const setTab = useHomeTab((s) => s.set);
  const top = useMemo(() => {
    const counts = countByPlatform(games);
    return PLATFORMS.filter((p) => platformOnDevice(p.id)).sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0)).slice(0, 4);
  }, [games]);
  return (
    <ChannelButton label="Consoles" onOpen={() => setTab("consoles")} title={<><Icon name="gamepad" size="1em" /> Consoles</>}>
      <div className="absolute inset-x-[8%] bottom-[12%] top-[32%] grid grid-cols-4 place-items-center gap-2">
        {top.map((p) => (
          <span key={p.id} className="grid aspect-square w-full max-w-[4.2rem] place-items-center rounded-full text-[var(--accent)] shadow-[inset_0_0_0_2px_var(--key-line-soft)]" title={requirePlatform(p.id).name}>
            <PlatformGlyph glyph={p.glyph} size="62%" />
          </span>
        ))}
      </div>
    </ChannelButton>
  );
}

// ——— socle ———

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function Dock({ onSettings, onSearch, onCustomize, onCommunity, editing }: { onSettings: () => void; onSearch: () => void; onCustomize?: () => void; onCommunity: () => void; editing: boolean }) {
  const now = useNow();
  const clock12h = useSettings((s) => s.clock12h === true);
  const h = now.getHours();
  const hours = clock12h ? String(h % 12 || 12) : String(h).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  const date = now.toLocaleDateString(uiLocale(), { weekday: "short", day: "numeric", month: "numeric" });
  const digits = useClockDigits();
  const colon = usePackImage("clockColon");
  const am = usePackImage("clockAm");
  const pm = usePackImage("clockPm");
  const ampm = h < 12 ? am : pm;
  const mainArt = usePackImage("buttonMain");
  const mailArt = usePackImage("buttonMail");
  const roundArt = usePackImage("buttonRound");
  const mailIcon = usePackImage("iconMail");
  return (
    <div className="ibox-dock relative shrink-0">
      <svg className="ibox-dock-shape absolute inset-0 h-full w-full" viewBox="0 0 1000 160" preserveAspectRatio="none" aria-hidden>
        <path className="ibox-dock-fill" d="M0 14 H250 C330 14 330 70 410 70 H590 C670 70 670 14 750 14 H1000 V160 H0 Z" />
        <path className="ibox-dock-line" d="M0 14 H250 C330 14 330 70 410 70 H590 C670 70 670 14 750 14 H1000" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="relative grid h-full grid-cols-[1fr_auto_1fr] items-center px-[4%]">
        <div className="flex items-center gap-4">
          <DockButton big label="Paramètres" onClick={onSettings} art={mainArt}>{!mainArt && <span className="ibox-dock-brand">iBox</span>}</DockButton>
          <DockButton label="Rechercher" onClick={onSearch}><Icon name="search" size="1.25em" /></DockButton>
          {onCustomize && (
            <DockButton label={editing ? "Terminé" : "Personnaliser l'accueil"} onClick={onCustomize} pressed={editing}>
              <Icon name={editing ? "check" : "edit"} size="1.2em" />
            </DockButton>
          )}
        </div>
        <div className="flex flex-col items-center self-start pt-[0.2rem]">
          {digits ? (
            <div className="ibox-dock-clock ibox-dock-clock-art" role="img" aria-label={`${hours}:${minutes}`}>
              {[...hours].map((c, i) => <PackMask key={`h${i}`} src={digits[Number(c)]} className="ibox-clock-digit" />)}
              {colon ? <PackMask src={colon} className="ibox-clock-colon" /> : <span className="ibox-dock-colon">:</span>}
              {[...minutes].map((c, i) => <PackMask key={`m${i}`} src={digits[Number(c)]} className="ibox-clock-digit" />)}
              {clock12h && (ampm ? <PackMask src={ampm} className="ibox-clock-ampm" /> : <span className="ibox-dock-ampm">{h < 12 ? "AM" : "PM"}</span>)}
            </div>
          ) : (
            <div className="ibox-dock-clock tabular-nums" aria-label={`${hours}:${minutes}`}>
              {hours}<span className="ibox-dock-colon">:</span>{minutes}
              {clock12h && <span className="ibox-dock-ampm">{h < 12 ? "AM" : "PM"}</span>}
            </div>
          )}
          <div className="ibox-dock-date" data-no-i18n>{date}</div>
        </div>
        <div className="flex items-center justify-end">
          <DockButton big label="iBox Community" onClick={onCommunity} art={mailArt ?? roundArt}>
            {mailIcon ? <PackMask src={mailIcon} className="ibox-dock-mail" /> : !mailArt && <Icon name="chat" size="1.9em" />}
          </DockButton>
        </div>
      </div>
    </div>
  );
}

/** Les dix chiffres de l'horloge du pack, s'il les a tous. */
function useClockDigits(): string[] | null {
  const list = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => usePackImage(`clock${d}` as PackImage));
  return list.every(Boolean) ? (list as string[]) : null;
}

/** Image du pack utilisée comme pochoir : elle prend la couleur du thème (jour, nuit). */
function PackMask({ src, className }: { src: string; className: string }) {
  return <span aria-hidden className={`ibox-pack-mask ${className}`} style={{ maskImage: `url("${src}")`, WebkitMaskImage: `url("${src}")` }} />;
}

function DockButton({ label, onClick, children, big, art, pressed }: { label: string; onClick: () => void; children: ReactNode; big?: boolean; art?: string; pressed?: boolean }) {
  return (
    <button
      data-focusable
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={`ibox-focusable ibox-dock-button grid place-items-center rounded-full [--ring-radius:999px] ${big ? "ibox-dock-button-big" : ""} ${art ? "ibox-dock-button-art" : ""}`}
      style={art ? { backgroundImage: `url("${art}")` } : undefined}
    >
      {children}
    </button>
  );
}

/** Case Console en chaîne : l'image de la console (ou de l'émulateur) sur sa chaîne. */
function PlatformChannel({ tile }: { tile: Tile }) {
  const v = usePlatformTileView(tile);
  return (
    <ChannelButton label={v.label} onOpen={v.open} title={v.label}>
      <span className="grid size-full place-items-center p-[8%] [container-type:size]"><PlatformFace src={v.src} color={v.color} label={v.label} /></span>
    </ChannelButton>
  );
}
