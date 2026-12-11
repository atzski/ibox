import { PlatformFace, usePlatformTileView } from "./PlatformTile";
import { useScreenOptions } from "@/input/options";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { motion } from "motion/react";
import type { Game } from "@/domain/types";
import { requirePlatform } from "@/domain/platforms";
import { useMediaUrl } from "@/art/useMediaUrl";
import { useNav } from "@/app/navigation";
import { useHomeTab, usePadView } from "@/app/homeTab";
import { useBack } from "@/input/useInput";
import { useReducedMotion, useScreenActive } from "@/app/shellState";
import { CoverImage } from "@/components/game/CoverImage";
import { GameHero, GameLogo, openCollection, SHADE, styleFor, useCollectionArt, useCollectionGames } from "@/components/extras/CollectionsRow";
import { compat } from "@/theme/cssCompat";
import { Icon, type IconName } from "@/components/ui/Icon";
import { useCollections, useCollectionStyles } from "@/services/extras";
import { useInetbox } from "@/services/inetbox";
import { lastPlayed, recentlyAdded, useLibrary } from "@/services/library";
import { absentRef, tileGame } from "@/services/homeShare";
import { music } from "@/services/music";
import { sound } from "@/services/sound";
import { useWiiuImage } from "@/services/wiiuImages";
import { ShortcutArt, openTile } from "./ShortcutTile";
import { shortcutLabel } from "@/services/homeShortcuts";
import { channelTiles, nudgeChannel, showsJacket, type Tile } from "@/services/homeTiles";
import { playPackEvent, playPackStartup, usePackImage, useThemePack, type PackImage } from "@/services/themePack";
import { aimChannel, channelLanding, channelPages } from "./ChannelHome";
import { EditableTile, useHomeEditor } from "./HomeTiles";
import { useWheelTurn } from "@/app/useWheelTurn";
import { PadPlaza } from "./PadPlaza";
import "./padHome.css";

/**
 * Accueil en icônes (thème complet `home: "pad"`, thème Wii U) : les cases de la disposition
 * deviennent des icônes carrées, 5 × 3 par page, complétées par des places vides. Les pages voisines
 * dépassent sous les flèches. En bas, une rangée fixe de touches en couleurs.
 *
 * Une seconde vue, la place (`PadPlaza`), s'échange avec le menu (pastille du coin, F ou bouton du
 * haut) : l'une sort par le bas, l'autre entre par le bas, comme sur la console.
 *
 * Même disposition et même ordre que les chaînes (`channelTiles`), même personnalisation
 * (`useHomeEditor`). Durées relevées sur la console : une page tourne en 0,37 s. Sans pack, tout est
 * dessiné par iBox.
 */
export const PAD_COLUMNS = 5;
export const PAD_PAGE = 15;

/** Icône choisie après un changement de page au clavier : même rangée, au bord par lequel on entre, sinon la plus proche (pure). */
export function padEntry(page: (unknown | null)[], row: number, delta: 1 | -1): number {
  const col = (i: number) => (delta > 0 ? i % PAD_COLUMNS : PAD_COLUMNS - 1 - (i % PAD_COLUMNS));
  let best = -1;
  let score = Infinity;
  page.forEach((t, i) => {
    if (!t) return;
    const s = Math.abs(Math.floor(i / PAD_COLUMNS) - row) * 10 + col(i);
    if (s < score) { score = s; best = i; }
  });
  return best;
}

export function PadHome({ onSearch, editing, onEditingChange, canCustomize }: {
  onSearch: () => void;
  editing: boolean;
  onEditingChange: (v: boolean) => void;
  /** collections chargées : la personnalisation peut s'ouvrir */
  canCustomize: boolean;
}) {
  const editor = useHomeEditor({
    editing,
    onEditingChange,
    nudge: (l, id, dir) => nudgeChannel(l, id, dir, PAD_COLUMNS),
    aim: aimChannel,
    landing: channelLanding,
    sizes: false,
    first: (l) => channelTiles(l)[0]?.id ?? null,
  });
  const pages = useMemo(() => channelPages(channelTiles(editor.current), PAD_PAGE), [editor.current]);
  const [page, setPage] = useState(0);
  const at = Math.min(page, pages.length - 1);
  const reduced = useReducedMotion();
  const active = useScreenActive();
  const go = useNav((s) => s.go);
  const grid = useRef<HTMLDivElement>(null);

  const startup = useThemePack((s) => s.startup);
  useEffect(() => { if (active && startup) playPackStartup(); }, [active, startup]);

  useEffect(() => {
    if (!active) return;
    document.documentElement.dataset.home = "pad";
    return () => { delete document.documentElement.dataset.home; };
  }, [active]);

  const chosen = usePadView((s) => s.view);
  const setView = usePadView((s) => s.set);
  // la personnalisation se fait toujours sur le menu
  const plaza = chosen === "plaza" && !editing;
  // montée à la première visite, puis gardée (son dessin s'arrête quand elle n'est pas à l'écran)
  const [visited, setVisited] = useState(plaza);
  const root = useRef<HTMLDivElement>(null);
  const focusView = useRef(false);
  const swap = () => {
    if (editing) return;
    sound.play("swap");
    const go = () => {
      focusView.current = true;
      setView(plaza ? "menu" : "plaza");
    };
    if (visited) return go();
    // première visite : montée sous l'écran d'abord, sinon elle apparaîtrait déjà en place, sans glisser
    setVisited(true);
    window.setTimeout(go, 40);
  };
  useEffect(() => {
    if (!focusView.current) return;
    focusView.current = false;
    // la vue quittée devient inerte : on choisit tout de suite quelque chose dans l'autre
    const at = plaza ? "[data-plaza-cube] button" : ".ibox-pad-page:not([inert]) .ibox-pad-icon";
    (root.current?.querySelector<HTMLElement>(at) ?? root.current?.querySelector<HTMLElement>(".ibox-pad-swap"))?.focus({ preventScroll: true });
  }, [plaza]);
  useBack(() => { swap(); return "quiet"; }, plaza && active);
  // Y : la place (ou le retour au menu) est une option de l'écran (docs/design/touches-manette.md)
  useScreenOptions(() => [{ id: "plaza", label: plaza ? "Retour au menu" : "La place", icon: "home", run: swap }], active && !editing);
  // la place a sa musique, si le pack en donne une
  useEffect(() => {
    music.setAlt(plaza && active);
    return () => music.setAlt(false);
  }, [plaza, active]);

  /** icône à choisir une fois la nouvelle page active (l'ancienne devient inerte) */
  const entry = useRef<number | null>(null);
  const turn = (delta: 1 | -1, row?: number): boolean => {
    const next = at + delta;
    if (next < 0 || next >= pages.length) return false;
    sound.play("pageTurn");
    entry.current = row === undefined ? null : padEntry(pages[next], row, delta);
    setPage(next);
    return true;
  };
  useEffect(() => {
    const i = entry.current;
    entry.current = null;
    if (i === null || i < 0) return;
    // `preventScroll` : la bande des pages glisse par transformation, le navigateur ne doit pas la défiler
    grid.current?.querySelector<HTMLElement>(`[data-slot="${at}-${i}"] button`)?.focus({ preventScroll: true });
  }, [at]);

  const onWheel = useWheelTurn((d) => turn(d));

  /** Gauche et droite au bord d'une page, et Page précédente / suivante : on tourne la page. */
  const onKeyDown = (e: KeyboardEvent) => {
    if (editing) return;
    const slot = (e.target as HTMLElement).closest<HTMLElement>("[data-slot]");
    if (!slot) return;
    const i = Number(slot.dataset.slot!.split("-")[1]);
    const col = i % PAD_COLUMNS;
    const row = Math.floor(i / PAD_COLUMNS);
    // rien d'autre à droite (ou à gauche) sur cette rangée : la page est finie
    const more = (d: 1 | -1) => {
      for (let c = col + d; c >= 0 && c < PAD_COLUMNS; c += d) if (pages[at][row * PAD_COLUMNS + c]) return true;
      return false;
    };
    const delta = e.key === "PageDown" || (e.key === "ArrowRight" && !more(1)) ? 1 : e.key === "PageUp" || (e.key === "ArrowLeft" && !more(-1)) ? -1 : 0;
    if (!delta) return;
    if (!turn(delta, row)) {
      // Page préc. / suiv. au bout : un petit son, rien ne bouge ; les flèches, elles, vont vers la touche d'à côté
      if (e.key.startsWith("Page")) { e.preventDefault(); sound.play("limit"); }
      return;
    }
    // touche traitée ici : le moteur de navigation ne la voit plus, c'est à nous de passer en mode clavier
    e.preventDefault();
    document.documentElement.dataset.input = "keyboard";
  };

  // images du pack : sans elles, tout est dessiné par iBox (`padHome.css`)
  const art: Record<string, string | undefined> = {
    "slot-glass": usePackImage("slotGlass"),
    "select-frame": usePackImage("selectFrame"),
    "active-frame": usePackImage("activeFrame"),
    "plaza-floor": usePackImage("plazaFloor"),
    "plaza-cube": usePackImage("plazaCube"),
  };
  // le fond du pack est posé par `Backdrop` (tout l'écran) : les formes d'iBox lui laissent la place
  const packBackground = usePackImage("background");
  const given = Object.keys(art).filter((k) => art[k]);
  const skin = Object.fromEntries(given.map((k) => [`--pack-${k}`, `url("${art[k]}")`])) as CSSProperties;

  const cell = (tile: Tile | null, i: number, pi: number) => {
    const low = i >= PAD_PAGE - PAD_COLUMNS;
    if (!tile) {
      return (
        <div key={`vide-${pi}-${i}`} className="ibox-pad-slot" data-slot={`${pi}-${i}`}>
          {editing && (
            <button data-focusable aria-label="Ajouter" onClick={editor.openAdd} className="ibox-focusable ibox-pad-add grid size-full place-items-center [--ring-radius:var(--pad-radius)]">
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
        layout={editing && !reduced}
        className="ibox-pad-slot"
        data-slot={`${pi}-${i}`}
        data-low={low ? "" : undefined}
        data-tile-box={tile.id}
        style={{ zIndex: held ? 5 : chosen ? 4 : undefined }}
      >
        {editing ? <EditableTile editor={editor} tile={tile}><PadFace tile={tile} /></EditableTile> : <PadFace tile={tile} />}
        {editor.tools(tile)}
      </motion.div>
    );
  };

  return (
    <div ref={root} className="ibox-pad h-full" data-view={plaza ? "plaza" : "menu"} data-pack={given.join(" ") || undefined} style={skin}>
      {!packBackground && <PadSky />}
      {visited && (
        <div className="ibox-pad-view" data-side="plaza" inert={!plaza}>
          <PadPlaza open={plaza} shown={plaza && active} face={(g) => <PadGame game={g} />} />
        </div>
      )}
      <div className="ibox-pad-view flex flex-col" data-side="menu" inert={plaza}>
      {editor.bar}
      {editing ? (
        // personnalisation : toutes les pages l'une sous l'autre, pour porter une icône de l'une à l'autre
        <div className="ibox-pad-area relative min-h-0 flex-1">
          <div ref={editor.gridRef} data-nav-group="home-pad-edit" className="absolute inset-0 touch-none overflow-y-auto overscroll-contain select-none">
            {pages.map((p, pi) => (
              <section key={pi} aria-label={`Page ${pi + 1}`} className="ibox-pad-page ibox-pad-page-edit">{p.map((t, i) => cell(t, i, pi))}</section>
            ))}
          </div>
        </div>
      ) : (
        <div
          className="ibox-pad-area relative min-h-0 flex-1"
          onWheel={onWheel}
        >
          {pages.length > 1 && (
            <div className="ibox-pad-pager">
              <PadArrow side="left" off={at === 0} onClick={() => turn(-1)} />
              <div className="ibox-pad-dots" aria-hidden>{pages.map((_, pi) => <i key={pi} data-on={pi === at ? "" : undefined} />)}</div>
              <PadArrow side="right" off={at === pages.length - 1} onClick={() => turn(1)} />
            </div>
          )}
          <div ref={grid} onKeyDown={onKeyDown} className="ibox-pad-strip" data-still={reduced ? "" : undefined} style={{ "--pad-at": at } as CSSProperties}>
            {pages.map((p, pi) => (
              <div key={pi} data-nav-group={`pad-${pi}`} inert={pi !== at} className="ibox-pad-page">{p.map((t, i) => cell(t, i, pi))}</div>
            ))}
          </div>
        </div>
      )}
      <PadRow
        editing={editing}
        onFriends={() => { sound.play("friends"); window.dispatchEvent(new Event("ibox:open-friends")); }}
        onCommunity={() => { sound.play("profile"); go({ name: "community" }); }}
        onLibrary={() => { sound.play("enter"); go({ name: "library", platformId: "all" }); }}
        onSearch={() => { sound.play("search"); onSearch(); }}
        onCustomize={canCustomize ? () => { if (editing) editor.finish(true); else { sound.play("open"); onEditingChange(true); } } : undefined}
        onSettings={() => { sound.play("settings"); go({ name: "settings" }); }}
      />
      </div>
      {!editing && <PadSwap plaza={plaza} onClick={swap} />}
      {editor.overlays}
    </div>
  );
}

/** Pastille du coin : échange le menu et la place. */
function PadSwap({ plaza, onClick }: { plaza: boolean; onClick: () => void }) {
  const art = usePackImage("swap");
  return (
    <button data-focusable aria-label={plaza ? "Retour au menu" : "La place"} onClick={onClick} className="ibox-focusable ibox-pad-swap" data-art={art ? "" : undefined}>
      {art ? <img src={art} alt="" draggable={false} /> : (
        <svg viewBox="0 0 40 40" aria-hidden>
          <rect x="4" y="3" width="32" height="15" rx="2" />
          <rect x="8" y="26" width="24" height="11" rx="4" />
          <path d="M20 10v20M15 14l5-5 5 5M15 27l5 5 5-5" />
        </svg>
      )}
      <span className="ibox-pad-balloon" aria-hidden>{plaza ? "Retour au menu" : "La place"}</span>
    </button>
  );
}

/** Formes en relief qui dérivent derrière les icônes (croix, rond, triangle, carré) ; fixes en mouvement réduit, absentes en mode allégé. */
const SHAPES = ["M25 25 75 75M75 25 25 75", "M50 20a30 30 0 1 1-.1 0", "M50 22 80 76H20Z", "M24 24H76V76H24Z"];
function PadSky() {
  return (
    <div className="ibox-pad-sky" aria-hidden>
      {Array.from({ length: 12 }, (_, i) => (
        <svg key={i} viewBox="0 0 100 100" style={{ left: `${(i * 37 + 6) % 94}%`, top: `${(i * 53 + 9) % 86}%`, animationDelay: `${-i * 3.1}s` }}>
          <path d={SHAPES[i % 4]} />
        </svg>
      ))}
    </div>
  );
}

/** Flèche de page, à côté des points : à la souris et au doigt (manette et clavier tournent la page au bord des icônes). */
function PadArrow({ side, off, onClick }: { side: "left" | "right"; off: boolean; onClick: () => void }) {
  const art = usePackImage(side === "left" ? "arrowLeft" : "arrowRight");
  return (
    <button disabled={off} aria-label={side === "left" ? "Page précédente" : "Page suivante"} onClick={onClick} className="ibox-focusable ibox-pad-arrow" data-side={side}>
      {art ? <img src={art} alt="" draggable={false} /> : (
        <svg viewBox="0 0 50 100" aria-hidden>
          <path d="M4 4Q18 50 4 96Q7 99 12 94L45 55Q49 50 45 45L12 6Q7 1 4 4Z" />
        </svg>
      )}
    </button>
  );
}

// ——— icônes ———
// `decoding="sync"` : redessinée, une icône est là tout de suite, jamais un cadre vide d'abord

/** Une icône : un seul élément focalisable ; choisie, elle grossit dans son cadre et sa bulle donne le titre. */
function PadIcon({ label, onOpen, children, tint, focusId, bare }: {
  label: string;
  onOpen: () => void;
  children: ReactNode;
  tint?: string;
  focusId?: string;
  /** image déjà découpée (icône iiDB) : montrée entière, sans les coins du cadre */
  bare?: boolean;
}) {
  return (
    <button
      data-focusable
      data-focus-id={focusId}
      aria-label={label}
      onClick={() => { sound.play("enter"); onOpen(); playPackEvent("arrive"); }}
      className="ibox-focusable ibox-pad-icon"
    >
      <span className="ibox-pad-frame" aria-hidden />
      <span className="ibox-pad-art" data-bare={bare ? "" : undefined} style={tint ? { background: tint } : undefined}>
        {children}
        <span className="ibox-pad-start" aria-hidden>Ouvrir</span>
      </span>
      <span className="ibox-pad-balloon" aria-hidden>{label}</span>
    </button>
  );
}

/** Icône d'iBox (favoris, consoles…) : celle du pack, sinon un pictogramme blanc sur une couleur. */
function Glyph({ icon, slot }: { icon: IconName; slot: PackImage }) {
  const art = usePackImage(slot);
  if (art) return <img src={art} alt="" decoding="sync" draggable={false} className="absolute inset-0 size-full object-cover" />;
  return <span className="absolute inset-0 grid place-items-center text-[#ffffff]"><Icon name={icon} size="calc(var(--pad-slot) * 0.46)" /></span>;
}

function PadFace({ tile }: { tile: Tile }) {
  const games = useLibrary((s) => s.games);
  const go = useNav((s) => s.go);
  const setTab = useHomeTab((s) => s.set);
  const library = () => go({ name: "library", platformId: "all" });
  switch (tile.type) {
    case "showcase":
      return <PadIcon label="Ma collection" focusId="collection-tile" tint="var(--pad-blue)" onOpen={library}><Glyph icon="shelf" slot="tileCollection" /></PadIcon>;
    case "recent":
      return <PadIcon label="Ajoutés récemment" tint="var(--pad-teal)" onOpen={library}><Glyph icon="clock" slot="tileRecent" /></PadIcon>;
    case "favorites":
      return <PadIcon label="Favoris" tint="var(--pad-yellow)" onOpen={() => go({ name: "library", platformId: "all", favorites: true })}><Glyph icon="star" slot="tileFavorites" /></PadIcon>;
    case "consoles":
      return <PadIcon label="Consoles" tint="var(--pad-grey)" onOpen={() => setTab("consoles")}><Glyph icon="gamepad" slot="tileConsoles" /></PadIcon>;
    case "lastPlayed": {
      const g = lastPlayed(games) ?? recentlyAdded(games)[0];
      return g ? <PadGame game={g} /> : null;
    }
    case "game": {
      const g = tileGame(games, tile.config?.gameId);
      if (g) return <PadGame game={g} tile={tile} />;
      // jeu d'un accueil reçu, absent d'ici : sa jaquette jointe par l'auteur, éteinte, sinon une place vide
      const cover = tile.config?.cover;
      if (cover) {
        return (
          <PadIcon label={absentRef(tile.config?.gameId)?.title ?? ""} tint="var(--pad-grey)" onOpen={library}>
            <img src={cover} alt="" decoding="sync" draggable={false} className="absolute inset-0 size-full object-cover opacity-55 grayscale-[0.6]" />
          </PadIcon>
        );
      }
      return <span className="grid size-full place-items-center text-ink-faint"><Icon name="front" size="2em" /></span>;
    }
    case "platform":
      return <PlatformPad tile={tile} />;
    case "app":
    case "system":
      return (
        <PadIcon label={shortcutLabel(tile)} bare onOpen={() => openTile(tile)}>
          <span className="absolute inset-0 grid place-items-center [container-type:size]"><ShortcutArt tile={tile} size="min(100cqw, 100cqh)" /></span>
        </PadIcon>
      );
    case "collection":
    case "image":
      return tile.config?.collectionId !== undefined ? <PadCollection id={tile.config.collectionId} /> : null;
    default:
      return null;
  }
}

/**
 * Un jeu en icône carrée : l'image choisie pour sa case, son logo sur la couleur de la console, sinon
 * l'icône officielle d'un jeu Wii U (lue dans son fichier), sinon sa jaquette recadrée.
 */
function PadGame({ game, tile }: { game: Game; tile?: Tile }) {
  const go = useNav((s) => s.go);
  const logo = useMediaUrl(game, "logo");
  const hero = useMediaUrl(game, "hero");
  const visual = tile?.config?.visual ?? "cover";
  const official = useWiiuImage(game, "icon", showsJacket(visual));
  const image = visual === "image" ? tile?.config?.image : visual === "hero" ? hero : official;
  return (
    <PadIcon label={game.title} tint={requirePlatform(game.platformId).theme.primary} onOpen={() => go({ name: "game", gameId: game.id })}>
      {image ? (
        <img src={image} alt="" decoding="sync" draggable={false} className="absolute inset-0 size-full object-cover" />
      ) : visual === "logo" && logo ? (
        <img src={logo} alt="" decoding="sync" draggable={false} className="absolute inset-[10%] size-[80%] object-contain" />
      ) : showsJacket(visual) || !logo ? (
        <CoverImage game={game} thumb={320} decoding="sync" sheen={false} rounded="" className="!absolute inset-0 !aspect-auto size-full" />
      ) : (
        <img src={logo} alt="" decoding="sync" draggable={false} className="absolute inset-[10%] size-[80%] object-contain" />
      )}
    </PadIcon>
  );
}

/**
 * Une collection, avec les images choisies pour elle (comme sa carte des autres accueils) : son icône
 * en plein cadre, sinon son fond et son logo, sinon sa couleur et son nom. Jamais ses jaquettes : à
 * cette taille, une grille à moitié vide ne disait rien. Une décoration reste une image posée sur la
 * place vide, tournée ou en miroir si elle l'est.
 */
function PadCollection({ id }: { id: number }) {
  const collection = useCollections((s) => s.list.find((c) => c.id === id));
  const style = useCollectionStyles((s) => s.styles[id]);
  const icon = useCollectionArt(id, "icon", style?.iconStamp);
  const ownHero = useCollectionArt(id, "hero", style?.heroStamp);
  const ownLogo = useCollectionArt(id, "logo", style?.logoStamp);
  const gamesOf = useCollectionGames();
  if (!collection) return null;
  if (style?.decor) {
    // tournée, elle se réduit juste assez pour tenir encore dans sa place
    const rad = ((style.decorTurn ?? 0) * Math.PI) / 180;
    const fit = 1 / (Math.abs(Math.cos(rad)) + Math.abs(Math.sin(rad)));
    const turn = { rotate: `${style.decorTurn ?? 0}deg`, scale: `${style.decorFlipX ? -fit : fit} ${style.decorFlipY ? -fit : fit}` };
    return icon ? <img src={icon} alt={collection.name} decoding="sync" draggable={false} style={turn} className="absolute inset-[9%] size-[82%] object-contain" /> : null;
  }
  const open = () => openCollection(id);
  if (style?.iconStamp) {
    // l'icône a déjà son cadre et ses coins : on la voit entière, sans bordure ni découpe en plus
    return (
      <PadIcon label={collection.name} bare onOpen={open}>
        {icon && <img src={icon} alt="" decoding="sync" draggable={false} className="absolute inset-0 size-full object-contain" />}
      </PadIcon>
    );
  }
  const { logo, hero: found, look } = styleFor(style, gamesOf(collection));
  // carte « unie » : pas d'illustration prise dans les jeux, seulement un fond vraiment choisi
  const hero = look === "plain" && !style?.heroGameId ? undefined : found;
  const c = collection.color;
  const shade = SHADE[style?.shade ?? (style?.noColor ? "none" : "medium")];
  const background = !!(ownHero || style?.heroStamp || hero);
  return (
    <PadIcon label={collection.name} tint={style?.noColor ? "transparent" : compat(`linear-gradient(150deg, ${c}, color-mix(in oklab, ${c} 60%, #1b2030))`)} onOpen={open}>
      {ownHero ? (
        <img src={ownHero} alt="" decoding="sync" draggable={false} className="absolute inset-0 size-full object-cover" />
      ) : (
        !style?.heroStamp && hero && <GameHero game={hero} decoding="sync" className="absolute inset-0 size-full" />
      )}
      {background && shade > 0 && <span className="absolute inset-0" style={{ background: compat(`linear-gradient(180deg, transparent 20%, color-mix(in oklab, ${style?.noColor ? "#0b0f1d" : c} ${100 - shade}%, #0b0f1d) 100%)`) }} />}
      {ownLogo ? (
        <img src={ownLogo} alt="" decoding="sync" draggable={false} className="ibox-pad-logo" />
      ) : !style?.logoStamp && logo ? (
        <GameLogo game={logo} decoding="sync" className="ibox-pad-logo" />
      ) : (
        !style?.logoStamp && !style?.hideName && <span data-no-i18n className="ibox-pad-name">{collection.name}</span>
      )}
    </PadIcon>
  );
}

// ——— rangée du bas ———

function PadRow({ editing, onFriends, onCommunity, onLibrary, onSearch, onCustomize, onSettings }: {
  editing: boolean;
  onFriends: () => void;
  onCommunity: () => void;
  onLibrary: () => void;
  onSearch: () => void;
  onCustomize?: () => void;
  onSettings: () => void;
}) {
  const waiting = useInetbox((s) => s.invitations.filter((i) => !i.outgoing).length + s.unread.reduce((n, u) => n + u.unread, 0));
  return (
    <nav data-nav-group="pad-row" className="ibox-pad-row">
      <PadKey slot="rowFriends" label="Amis" icon="user" color="var(--pad-orange)" onClick={onFriends} badge={waiting} off={editing} />
      <PadKey slot="rowCommunity" label="iBox Community" icon="community" color="var(--pad-green)" onClick={onCommunity} off={editing} />
      <PadKey slot="rowLibrary" label="Bibliothèque" icon="shelf" color="var(--pad-yellow)" onClick={onLibrary} off={editing} />
      <PadKey slot="rowSearch" label="Rechercher" icon="search" color="var(--pad-blue)" onClick={onSearch} off={editing} />
      {onCustomize && <PadKey slot="rowCustomize" label={editing ? "Terminé" : "Personnaliser l'accueil"} caption={editing ? "Terminé" : "Personnaliser"} icon={editing ? "check" : "edit"} color="var(--pad-teal)" onClick={onCustomize} pressed={editing} />}
      <PadKey slot="rowSettings" label="Paramètres" icon="gear" color="var(--pad-grey)" onClick={onSettings} off={editing} />
    </nav>
  );
}

function PadKey({ slot, label, caption = label, icon, color, onClick, badge, pressed, off }: {
  /** image du pack pour cette touche */
  slot: PackImage;
  label: string;
  /** libellé court, toujours visible sous la touche */
  caption?: string;
  icon: IconName;
  color: string;
  onClick: () => void;
  badge?: number;
  pressed?: boolean;
  /** éteinte pendant la personnalisation : quitter l'accueil perdrait le brouillon */
  off?: boolean;
}) {
  const art = usePackImage(slot);
  return (
    <button data-focusable aria-label={label} aria-pressed={pressed} disabled={off} onClick={onClick} className="ibox-focusable ibox-pad-key" style={{ "--key": color } as CSSProperties}>
      {/* « Terminé » garde sa coche : l'image du pack dirait encore « Personnaliser » */}
      {art && !pressed ? <img src={art} alt="" draggable={false} className="ibox-pad-key-art" /> : <span className="ibox-pad-key-face"><Icon name={icon} size="2.3rem" /></span>}
      {!!badge && <span className="ibox-pad-badge" data-no-i18n>{badge > 9 ? "9+" : badge}</span>}
      {/* libellé visible sous la touche (avant : une bulle seulement au survol ou au focus) */}
      <span className="ibox-pad-key-caption" aria-hidden>{caption}</span>
    </button>
  );
}

/** Case Console sur l'accueil à la manette : l'image entière, comme une icône d'application. */
function PlatformPad({ tile }: { tile: Tile }) {
  const v = usePlatformTileView(tile);
  return (
    <PadIcon label={v.label} bare onOpen={v.open}>
      <span className="absolute inset-0 grid place-items-center [container-type:size]"><PlatformFace src={v.src} color={v.color} label={v.label} /></span>
    </PadIcon>
  );
}
