/**
 * Accueil en cases : la grille, le mode personnalisation et les cases simples (jeu, rangées,
 * titre, espace). Le modèle (types, tailles, migration, validation) vit dans
 * `services/homeTiles.ts` ; les cases propres à l'accueil (Ma collection, Lancé récemment,
 * consoles) sont fournies par `screens/HomeScreen.tsx` via `renderTile`.
 */
import { logUiError } from "@/services/crashLog";
import { useConsoleMode } from "@/services/interactionMode";
import { rootRem, useBoxSize } from "@/app/useBoxSize";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useSpring, useTransform, useVelocity } from "motion/react";
import { createPortal } from "react-dom";
import { AnimatedJacket } from "./AnimatedJacket";
import { GameJacket } from "./Jacket3D";
import { useScrollRow } from "./useScrollRow";
import { flyJacket } from "@/three/jacketStage";
import { SPRING, TWEEN } from "@/motion/tokens";
import { useSettings } from "@/services/settings";
import { useCollections, useCollectionStyles } from "@/services/extras";
import { useLibrary } from "@/services/library";
import { useNav } from "@/app/navigation";
import { useReducedMotion } from "@/app/shellState";
import { useBack } from "@/input/useInput";
import { sound } from "@/services/sound";
import { saved as savedPulse } from "@/services/saved";
import { Button } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Modal, MODAL_ACTIONS } from "@/components/ui/Modal";
import { GameCard } from "@/components/game/GameCard";
import { CoverImage } from "@/components/game/CoverImage";
import { useMediaUrl } from "@/art/useMediaUrl";
import { useCutout } from "@/art/alpha";
import { requirePlatform } from "@/domain/platforms";
import type { Game } from "@/domain/types";
import { CollectionTile, ImagePicker, editCollection, editDecor, type DecorPick } from "@/components/extras/CollectionsRow";
import { HomeBackgroundPicker } from "./HomeBackgroundPicker";
import { CollectionBackgroundPicker } from "./CollectionBackgroundPicker";
import { HomeShareKey } from "./HomeShareDialog";
import { absentRef, tileGame } from "@/services/homeShare";
import { usePlatform } from "@/services/platform";
import {
  GAME_PAGE, IMAGE_SCALES, MAX_IMAGE, SINGLE, firstPage, nextPage, scaleOf, scaleTile, scaleDecorTiles, DECOR_SCALE_EVENT, type ImageScale, cellOf, defaultLayout, defaultSize, gridRows, insertTile, moveTileTo, newTileId, normalizeLayout, nudgeTile, packRows, removeTile, resizeTile, sizesOf, spanOf, updateTile,
  freeLimits, homeRowHeight, resizeTileTo, showsJacket, smallCell, stretchCell, topLimit, withoutFree, type Cell, type Edges, type FreeLimits,
  type CollectionRef, type GameVisual, type HomeLayout, type Tile, type TileSize, type TileType,
} from "@/services/homeTiles";

/** Une case qui change de place y glisse sur un ressort souple, avec un soupçon de dépassement. */
const TILE_MOVE = { type: "spring" as const, stiffness: 340, damping: 28, mass: 0.9 };
/** Pendant un glisser-déposer, les cases s'écartent plus vivement. */
const TILE_MOVE_FAST = { type: "spring" as const, stiffness: 520, damping: 34, mass: 0.7 };

const NOM: Record<TileType, string> = {
  showcase: "Ma collection",
  lastPlayed: "Lancé récemment",
  recent: "Ajoutés récemment",
  favorites: "Favoris",
  collection: "Collection",
  image: "Média",
  game: "Jeu",
  consoles: "Consoles",
  title: "Titre",
  spacer: "Espace vide",
};
const ICONE: Record<TileType, IconName> = {
  showcase: "shelf", lastPlayed: "play", recent: "clock", favorites: "star", collection: "grid", image: "image",
  game: "front", consoles: "gamepad", title: "edit", spacer: "minus",
};
const TAILLE: Record<TileSize, string> = { S: "Petit", M: "Moyen", L: "Grand", XL: "Toute la largeur" };
const SCALE_SIZE: Record<ImageScale, TileSize> = { s: "S", m: "M", l: "L" };
/** Taille de l'image d'une case Média (celle de la décoration pour une disposition d'avant). */
const imageScale = (tile: Tile): ImageScale => scaleOf(tile, tile.config?.collectionId !== undefined ? useCollectionStyles.getState().styles[tile.config.collectionId]?.decorSize : undefined);

/** La disposition de l'accueil, toujours valide, et sa sauvegarde. */
export function useHomeLayout(): { layout: HomeLayout; ready: boolean; save: (l: HomeLayout) => void } {
  const saved = useSettings((s) => s.homeLayout);
  const blocks = useSettings((s) => s.homeBlocks);
  const set = useSettings((s) => s.set);
  const list = useCollections((s) => s.list);
  const loaded = useCollections((s) => s.loaded);
  const styles = useCollectionStyles((s) => s.styles);
  const layout = useMemo(() => {
    // collections pas encore chargées : on garde les cases telles qu'enregistrées (sinon elles
    // passeraient pour supprimées)
    const refs: CollectionRef[] = loaded
      ? list.map((c) => ({ id: c.id, decor: !!styles[c.id]?.decor, wide: !(styles[c.id]?.decor || styles[c.id]?.iconStamp), decorSize: styles[c.id]?.decorSize }))
      : ((saved?.tiles ?? []).filter((t) => t.config?.collectionId !== undefined).map((t) => ({ id: t.config!.collectionId!, decor: t.type === "image" })));
    return normalizeLayout(saved, refs, saved ? undefined : blocks);
  }, [saved, blocks, list, loaded, styles]);
  return { layout, ready: loaded, save: (l) => set("homeLayout", l) };
}

// ——— cases simples ———

/**
 * Rangée de jaquettes (Ajoutés récemment, Favoris) : le titre en icône, les jeux sans texte. Les
 * jaquettes prennent la hauteur de la case (taille libre comprise) : plus grandes dans une case
 * plus haute, et sur plusieurs lignes dès qu'il y a la place, la rangée défilant toujours en largeur.
 */
/** Événement : ouvrir la fenêtre d'ordre des favoris (outils de la case Favoris, mode Personnaliser). */
export const ORDER_FAVORITES = "ibox:order-favorites";

export function RowTile({ icon, label, games, empty, fill, action }: { icon: IconName; label: string; games: Game[]; empty?: ReactNode; fill?: number; /** touche discrète à droite du titre */ action?: ReactNode }) {
  // `fill` : au moins ce nombre de jaquettes, et autant que la case en montre sans défiler (écran
  // large) ; sans lui, toute la liste défile
  const [area, box] = useBoxSize<HTMLDivElement>();
  // la rangée elle-même : fondu sur les bords et molette au survol
  const row = useRef<HTMLDivElement>(null);
  useScrollRow(row, games.length > 0);
  const rem = rootRem();
  const gap = rem;
  // hauteur d'une jaquette pour une largeur : la plus haute des boîtes montrées
  const tall = games.slice(0, 24).reduce((m, g) => Math.max(m, 1 / requirePlatform(g.platformId).layout.coverAspect), 1.4);
  // marges de la rangée (anneau de focus, ombre, petit saut au survol) retirées de la hauteur
  const inner = box.h - 1.9 * rem;
  // une case moins haute (rangées à la mesure de l'écran) : les jaquettes rapetissent pour y tenir
  const base = box.h ? Math.min(8.4 * rem, Math.max(4.5 * rem, inner / tall)) : 8.4 * rem;
  const lines = box.h ? Math.max(1, Math.floor((inner + gap) / (base * tall + gap))) : 1;
  const width = box.h ? Math.max(base, Math.min(12.5 * rem, (inner - (lines - 1) * gap) / lines / tall)) : base;
  const perLine = box.w ? Math.max(1, Math.floor((box.w - 1.5 * rem + gap) / (width + gap))) : 0;
  const shown = fill ? games.slice(0, Math.max(fill, perLine * lines)) : games;
  return (
    // sans panneau, comme les autres cases posées sur le fond (titre, consoles, jeu) : les jaquettes
    // flottent sur l'image de l'accueil ; une ombre légère garde le titre lisible sur un fond clair
    <section aria-label={label} className="flex h-full flex-col px-5 pt-3.5 pb-4">
      <h2 className="mb-2.5 flex shrink-0 items-center gap-2 font-display text-[1.2rem] font-semibold text-ink [text-shadow:0_1px_3px_color-mix(in_srgb,var(--ibox-white)_55%,transparent)]">
        <Icon name={icon} size="1.1em" />
        <span className="truncate">{label}</span>
        {action && <span className="ml-auto shrink-0 [text-shadow:none]">{action}</span>}
      </h2>
      <div ref={area} className="min-h-0 flex-1">
        {games.length ? (
          // la rangée défile en largeur, donc rogne : marges assez larges pour l'anneau de focus et
          // l'ombre des jaquettes (coupés net à gauche et en bas), compensées pour ne rien déplacer ;
          // jaquettes à leur taille maximale dans une case plus haute (4K) : collées sous le titre
          <div
            ref={row}
            data-nav-group={`row-${label}`}
            className={`-mx-2 -mb-2 h-[calc(100%+0.5rem)] gap-4 overflow-x-auto overflow-y-hidden px-3 pt-2 pb-3 [scrollbar-width:none] grid auto-cols-max grid-flow-col content-start items-end`}
            style={lines > 1 ? { gridTemplateRows: `repeat(${lines}, auto)` } : undefined}
          >
            {shown.map((g) => <GameCard key={g.id} game={g} width={`${Math.round(width)}px`} showMeta={false} />)}
          </div>
        ) : (
          <div className="grid h-full place-items-center px-2 text-center text-[0.95rem] font-semibold text-ink-soft">{empty}</div>
        )}
      </div>
    </section>
  );
}

/** Un jeu seul : jaquette, logo, illustration ou image choisie, le nom en dessous si voulu. */
export function GameTile({ tile, editing }: { tile: Tile; editing?: boolean }) {
  // case venue d'un accueil partagé : le jeu est retrouvé par console et titre (services/homeShare.ts)
  const game = useLibrary((s) => tileGame(s.games, tile.config?.gameId));
  const go = useNav((s) => s.go);
  const [live3D, setLive3D] = useState(false);
  // jeu absent de la bibliothèque : la case reste vide, à sa place ; son titre se lit au survol
  if (!game) return <div title={absentRef(tile.config?.gameId)?.title} className="grid h-full place-items-center rounded-tile border-2 border-dashed border-ink/15 text-ink-faint"><Icon name="front" size="2em" /></div>;
  const visual = tile.config?.visual ?? "cover";
  // jaquette : rien d'autre qu'elle, au centre et animée (l'ancienne « Jaquette seule » aussi)
  const jacket = showsJacket(visual);
  const showName = !jacket && tile.config?.showName !== false;
  return (
    <button
      data-focusable={editing ? undefined : true}
      tabIndex={editing ? -1 : undefined}
      // jaquette à plat : elle s'envole jusqu'au boîtier de la fiche (components/game/CoverFlight) ;
      // boîtier 3D : c'est lui qui s'envole (three/jacketStage)
      data-cover-flight={jacket && !live3D ? game.id : undefined}
      onClick={() => {
        sound.play("enter");
        if (live3D) flyJacket(game.id);
        go({ name: "game", gameId: game.id });
      }}
      aria-label={game.title}
      className="ibox-focusable ibox-lift group flex h-full w-full flex-col items-center justify-center gap-2 rounded-tile [--ring-radius:var(--radius-tile)]"
    >
      <span className="grid min-h-0 w-full flex-1 place-items-center [container-type:size]">
        {jacket ? <GameJacket game={game} editing={editing} onLive={setLive3D} /> : <GameVisualView game={game} visual={visual} image={tile.config?.image} fill={isFree(tile)} />}
      </span>
      {showName && <span className="font-game max-w-full truncate px-1 text-[1rem] text-ink">{game.title}</span>}
    </button>
  );
}

/**
 * Logo, illustration ou image d'une case Jeu. Aux tailles toutes faites : une tuile carrée. En
 * taille libre (`fill`) : la tuile prend toute la case, quelle que soit sa forme (bandeau, colonne).
 */
function GameVisualView({ game, visual, image, fill }: { game: Game; visual: GameVisual; image?: string; fill?: boolean }) {
  const theme = requirePlatform(game.platformId).theme;
  const logo = useMediaUrl(game, "logo");
  const hero = useMediaUrl(game, "hero");
  // bonbon : la couleur de la console, cerclée de prune comme les touches
  const shape = fill ? "size-full rounded-[clamp(1rem,14cqmin,2.2rem)]" : "aspect-square w-[min(100cqw,100cqh)] rounded-[22%]";
  // images posées en absolu dans la plaque : une hauteur en % dans une grille auto n'est pas fiable
  // (l'image débordait de la plaque dans une case de taille libre)
  const candy = `${shape} relative shadow-[inset_0_0_0_var(--key-stroke-plus)_var(--key-line),0_4px_0_var(--key-line)] overflow-hidden grid place-items-center`;
  if (visual === "image" && image) return <TileImage image={image} candy={candy} soft={theme.soft} fill={fill} />;
  if (visual === "logo")
    return (
      <span className={candy} style={{ background: theme.primary }}>
        {logo ? <img src={logo} alt="" draggable={false} className="absolute top-[11%] left-[10%] h-[78%] w-[80%] object-contain drop-shadow-[0_2px_3px_rgba(0,0,0,0.35)]" /> : <span className="font-game line-clamp-3 px-3 text-center text-white" style={{ fontSize: "clamp(0.95rem, 11cqmin, 2rem)" }}>{game.title}</span>}
      </span>
    );
  if (visual === "hero" && hero)
    return <span className={candy}><img src={hero} alt="" draggable={false} className="absolute inset-0 size-full object-cover" /></span>;
  // jaquette : seule, centrée, animée (figures au hasard), ou vrai boîtier 3D (`GameJacket`)
  return <AnimatedJacket game={game} />;
}

/**
 * Image choisie pour une case Jeu. Détourée (sprite, sticker, PNG ou WebP transparent) : seule,
 * sans plaque dessous, comme une décoration, un petit sprite agrandi net. Opaque (photo) : sur
 * le bonbon arrondi aux couleurs de la console, comme avant.
 */
function TileImage({ image, candy, soft, fill }: { image: string; candy: string; soft: string; fill?: boolean }) {
  const info = useCutout(image);
  const box = fill ? "size-full" : "aspect-square w-[min(100cqw,100cqh)]";
  // rien tant que l'analyse n'a pas répondu (quelques ms) : pas de plaque qui apparaît puis disparaît
  if (!info) return <span className={box} />;
  if (info.cutout)
    return (
      <span className={`relative ${box}`}>
        <img src={image} alt="" draggable={false} style={{ imageRendering: info.pixel ? "pixelated" : undefined }}
          className="absolute top-[4%] left-[4%] size-[92%] object-contain drop-shadow-[0_6px_10px_rgba(10,20,40,0.28)]" />
      </span>
    );
  // photo : posée sur la plaque ; en taille libre elle remplit la plaque (comme une illustration)
  return (
    <span className={candy} style={{ background: soft }}>
      <img src={image} alt="" draggable={false} className={fill ? "absolute inset-0 size-full object-cover" : "absolute top-[11%] left-[11%] size-[78%] object-contain"} />
    </span>
  );
}

export function TitleTile({ text }: { text?: string }) {
  return (
    // le texte suit la largeur de la case (taille libre) : jamais plus de deux lignes, jamais hors de la case
    <h2 className="flex h-full min-w-0 items-center gap-3 px-2 font-display font-semibold text-ink [container-type:inline-size]">
      <span aria-hidden className="size-4 shrink-0 rotate-45 rounded-[5px] bg-[var(--brand)] shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line)]" />
      <span className="line-clamp-2 min-w-0 leading-[1.15] [overflow-wrap:anywhere]" style={{ fontSize: "clamp(1.05rem, 8.5cqw, 1.7rem)" }}>{text || "Titre"}</span>
    </h2>
  );
}

// ——— la personnalisation (commune à la grille en cases et à l'accueil en chaînes) ———

type Dir = "left" | "right" | "up" | "down";

/** Ce que la disposition sait de la case portée, pour la viser (pointeur, prise, grille). */
export interface AimContext {
  base: HomeLayout;
  id: string;
  x: number;
  y: number;
  /** écart entre le pointeur et le coin de la case au moment de la prise */
  offX: number;
  offY: number;
  grid: HTMLElement;
}

/**
 * Mode personnalisation de l'accueil, commun à la grille en cases (`HomeGrid`) et à l'accueil en
 * chaînes (`ChannelHome`) : brouillon et « Défaire », case choisie et case saisie (manette,
 * clavier), glisser-déposer avec sa copie qui suit le pointeur et se pose, outils de la case, ajout,
 * éditeurs, retour à l'origine. Chaque disposition ne fournit que sa façon de déplacer une case
 * (`nudge` à la manette, `aim` en glissant, `landing` pour la pose) et dessine ses cases avec
 * `EditableTile`, la barre (`bar`) et les fenêtres (`overlays`).
 */
/**
 * Une case Collection dont la collection est une décoration (image, GIF) est une case Média : la
 * décoration est créée comme une collection, son style « décoration » n'arrive qu'après l'envoi de
 * l'image, et sa case naissait en case Collection (taille de la case au lieu de l'image, « Modifier »
 * ouvrant l'éditeur de collection). Renvoie la même disposition si rien ne change.
 */
export function promoteDecorTiles(layout: HomeLayout): HomeLayout {
  const styles = useCollectionStyles.getState().styles;
  let changed = false;
  const tiles = layout.tiles.map((t) => {
    if (t.type !== "collection" || t.config?.collectionId === undefined || !styles[t.config.collectionId]?.decor) return t;
    changed = true;
    // la case Média naît à sa taille d'origine, pas à la taille libre de la case Collection
    return { ...withoutFree(t), type: "image" as const, size: "S" as const };
  });
  return changed ? { ...layout, tiles } : layout;
}

export function useHomeEditor({ editing, onEditingChange, nudge, aim: aimAt, landing, sizes = true, free = false, first }: {
  editing: boolean;
  onEditingChange: (v: boolean) => void;
  nudge: (layout: HomeLayout, id: string, dir: Dir) => HomeLayout;
  aim: (ctx: AimContext) => HomeLayout | null;
  /** place finale de la case posée (sinon : sa boîte `[data-tile-box]` dans la grille, hors transformations) */
  landing?: (id: string, grid: HTMLElement) => { left: number; top: number; width: number; height: number } | null;
  /** la disposition a-t-elle des tailles (Petit, Moyen, Grand) ? */
  sizes?: boolean;
  /** taille libre : poignées sur les bords des cases, Maj + flèches pour une case saisie (grille en cases) */
  free?: boolean;
  /** première case choisie à l'ouverture */
  first?: (layout: HomeLayout) => string | null;
}) {
  const { layout, save } = useHomeLayout();
  const reduced = useReducedMotion();
  // partage par fichier : pas sur Android pour le moment (choix de dossier et de fichier différents)
  const canShare = usePlatform((p) => !p.android);
  const [draft, setDraft] = useState<HomeLayout | null>(null);
  // brouillon lu sans attendre un rendu (visée du glisser-déposer)
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [history, setHistory] = useState<HomeLayout[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  /** case saisie au clavier ou à la manette : les flèches la déplacent */
  const [grabbed, setGrabbed] = useState<string | null>(null);
  /** case attrapée à la souris (clic maintenu) */
  const [dragId, setDragId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [gameEditor, setGameEditor] = useState<Tile | "new" | null>(null);
  const [titleEditor, setTitleEditor] = useState<Tile | "new" | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const current = draft ?? layout;

  /** style de la case Ma collection à l'ouverture : « Annuler » le remet */
  const styleAtStart = useRef(useSettings.getState().collectionStyle);
  // entrée et sortie du mode personnalisation
  useEffect(() => {
    if (editing && !draft) { styleAtStart.current = useSettings.getState().collectionStyle; const start = promoteDecorTiles(layout); setDraft(start); setHistory([]); setSelected(first ? first(start) : start.tiles[0]?.id ?? null); }
    if (!editing && draft) { setDraft(null); setGrabbed(null); setDragId(null); closeDialogs(); rz.current = null; setResizing(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);
  // taille choisie dans « Modifier le média » pendant la personnalisation : le brouillon la prend
  // aussi (sinon « Terminé » remettait l'ancienne taille de la case)
  useEffect(() => {
    if (!editing) return;
    const on = (e: Event) => {
      const { id, scale } = (e as CustomEvent<{ id: number; scale: ImageScale }>).detail;
      setDraft((d) => (d ? scaleDecorTiles(d, id, scale) : d));
    };
    window.addEventListener(DECOR_SCALE_EVENT, on);
    return () => window.removeEventListener(DECOR_SCALE_EVENT, on);
  }, [editing]);
  const closeDialogs = () => { setAdding(false); setGameEditor(null); setTitleEditor(null); setConfirmReset(false); };
  const finish = (keep: boolean, why = keep ? "done" : "cancel") => {
    // diagnostic (« Ajouter un jeu » fermait toute la personnalisation sur un iBox installé) :
    // une sortie pendant qu'une fenêtre est ouverte est notée avec sa cause et sa pile
    if (adding || gameEditor || titleEditor) logUiError("home-edit:exit-with-dialog", new Error(why));
    if (keep && draft) { save(draft); savedPulse(); }
    else if (!keep && useSettings.getState().collectionStyle !== styleAtStart.current) useSettings.getState().set("collectionStyle", styleAtStart.current);
    sound.play(keep ? "save" : "back");
    // aucune fenêtre ne survit à la personnalisation (elle restait ouverte, puis se refermait
    // toute seule ou bloquait « Ajouter » à la personnalisation suivante)
    closeDialogs();
    onEditingChange(false);
  };
  // Retour (Échap, B) : pose d'abord la case saisie, sinon termine et garde, comme « Terminé ».
  // Enregistré une fois par personnalisation : il était réenregistré à chaque rendu de l'accueil
  // (effet sans dépendances), donc passait au-dessus de la fenêtre ouverte (« Ajouter », « Ajouter
  // un jeu ») dès que l'accueil se redessinait (bibliothèque mise à jour…). Le Retour de la
  // fenêtre fermait alors toute la personnalisation et laissait la fenêtre ouverte dans le vide
  // (logs/crash.log : home-edit:exit-with-dialog, « back »).
  useBack(() => {
    // bord tiré en cours : Retour annule ce geste seulement (la case reprend sa taille)
    const r = rz.current;
    if (r) { rz.current = null; setDraft(r.base); setResizing(null); sound.play("back"); return "quiet"; }
    if (grabbed) { setGrabbed(null); sound.play("drop"); return "quiet"; }
    finish(true, "back");
    return true;
  }, editing);

  const change = (next: HomeLayout) => { if (!draft) return; setHistory((h) => [...h.slice(-49), draft]); setDraft(next); };
  const undo = () => { const prev = history[history.length - 1]; if (!prev) return; setHistory((h) => h.slice(0, -1)); setDraft(prev); sound.play("back"); };
  const add = (tile: Tile) => { change(insertTile(current, tile, selected)); setSelected(tile.id); sound.play("save"); };
  const focusTile = (id: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-tile="${id}"]`)?.focus());

  // une collection devenue décoration (son style arrive après sa création) : sa case devient une case Média
  const styles = useCollectionStyles((s) => s.styles);
  useEffect(() => {
    if (!draft) return;
    const next = promoteDecorTiles(draft);
    if (next !== draft) setDraft(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styles, draft]);

  // une collection créée pendant la personnalisation apparaît dans le brouillon
  const list = useCollections((s) => s.list);
  const known = useRef(new Set(list.map((c) => c.id)));
  useEffect(() => {
    const fresh = list.filter((c) => !known.current.has(c.id));
    known.current = new Set(list.map((c) => c.id));
    if (!draft || !fresh.length) return;
    const styles = useCollectionStyles.getState().styles;
    let next = draft;
    for (const c of fresh) {
      const tile: Tile = { id: newTileId(), type: styles[c.id]?.decor ? "image" : "collection", size: "M", config: { collectionId: c.id } };
      next = insertTile(next, tile, selected);
      setSelected(tile.id);
    }
    change(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);

  /** Case saisie : la disposition dit où elle va (`nudge`). */
  const moveGrabbed = (id: string, dir: Dir) => {
    if (!draft) return;
    const next = nudge(draft, id, dir);
    if (next === draft) { sound.play("tap"); return; }
    setHistory((h) => [...h.slice(-49), draft]);
    setDraft(next);
    sound.play("move");
    focusTile(id);
  };

  const onTileKey = (e: React.KeyboardEvent, tile: Tile) => {
    if (!draft) return;
    const dir = ({ ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" } as const)[e.key as "ArrowLeft"];
    // case saisie, Maj + flèches : elle s'agrandit (droite, bas) ou rapetisse (gauche, haut) d'une case
    if (grabbed === tile.id && dir && e.shiftKey && free) {
      e.preventDefault();
      e.stopPropagation();
      const lim = freeLimits(tile);
      const d = dir as Dir;
      const across = d === "left" || d === "right";
      const step = d === "right" || d === "down" ? 1 : -1;
      const cell = lim && stretchCell(cellOf(tile), across ? { r: true } : { b: true }, across ? step : 0, across ? 0 : step, lim);
      const next = cell ? resizeTileTo(current, tile.id, cell) : current;
      if (next === current) { sound.play("tap"); return; }
      change(next);
      sound.play("move");
      focusTile(tile.id);
      return;
    }
    if (grabbed === tile.id && dir) { e.preventDefault(); e.stopPropagation(); moveGrabbed(tile.id, dir); return; }
    const choices = sizesOf(tile.type);
    const k = choices.indexOf(tile.size);
    // case Média : [ et ] règlent la taille de l'image, pas celle de la case
    const sc = tile.type === "image" ? IMAGE_SCALES.indexOf(imageScale(tile)) : -1;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); change(removeTile(current, tile.id)); setGrabbed(null); sound.play("off"); }
    else if (sc >= 0 && e.key === "[" && sc > 0) change(scaleTile(current, tile.id, IMAGE_SCALES[sc - 1]));
    else if (sc >= 0 && e.key === "]" && sc < IMAGE_SCALES.length - 1) change(scaleTile(current, tile.id, IMAGE_SCALES[sc + 1]));
    else if (sc >= 0) return;
    else if (sizes && e.key === "[" && k > 0) change(resizeTile(current, tile.id, choices[k - 1]));
    else if (sizes && e.key === "]" && k < choices.length - 1) change(resizeTile(current, tile.id, choices[k + 1]));
  };

  // glisser-déposer : clic maintenu (ou glissé de quelques pixels) ; une copie légère de la case
  // suit le pointeur (ou le doigt) sur un ressort, sa place reste marquée et les autres s'écartent
  const press = useRef<{ id: string; x: number; y: number; timer: number; moved: boolean; offX: number; offY: number; w: number; h: number } | null>(null);
  const justDragged = useRef(false);
  // la case attrapée, lue sans attendre un nouveau rendu (les mouvements rapides arrivent avant)
  const dragRef = useRef<string | null>(null);
  /** disposition au moment de la prise : chaque visée part d'elle (les écarts ne s'accumulent pas) */
  const dragBase = useRef<HomeLayout | null>(null);
  const [ghost, setGhost] = useState<{ type: TileType; landing: boolean } | null>(null);
  /** case qui vient d'être posée : elle réapparaît avec un petit rebond */
  const [landed, setLanded] = useState<string | null>(null);
  const gx = useMotionValue(0);
  const gy = useMotionValue(0);
  const gw = useMotionValue(0);
  const gh = useMotionValue(0);
  // ressort court : la copie colle au pointeur sans à-coups, avec juste assez d'inertie pour paraître vivante
  const sx = useSpring(gx, { stiffness: 900, damping: 55, mass: 0.45 });
  const sy = useSpring(gy, { stiffness: 900, damping: 55, mass: 0.45 });
  // elle s'incline dans le sens du geste, comme un objet qu'on porte, et se redresse à l'arrêt
  const tilt = useSpring(useTransform(useVelocity(sx), [-2400, 0, 2400], [-9, 0, 9], { clamp: true }), { stiffness: 260, damping: 22 });
  const pointerY = useRef(0);
  const gridRef = useRef<HTMLDivElement>(null);

  // taille libre : on tire un bord (ou un coin) d'une case. Un cadre suit le pointeur au pixel près
  // (ressort court), la case et ses voisines suivent sur la grille, case par case, sur leurs ressorts
  const [resizing, setResizing] = useState<{ id: string; w: number; h: number } | null>(null);
  const rz = useRef<{
    id: string; edges: Edges; px: number; py: number; start: Cell; box: { left: number; top: number; width: number; height: number };
    base: HomeLayout; m: GridMetrics; lim: FreeLimits; key: string; cx: number; cy: number; minTop: number;
  } | null>(null);
  const fx = useMotionValue(0);
  const fy = useMotionValue(0);
  const fw = useMotionValue(0);
  const fh = useMotionValue(0);
  const FRAME = { stiffness: 1100, damping: 62, mass: 0.4 };
  const sfx = useSpring(fx, FRAME);
  const sfy = useSpring(fy, FRAME);
  const sfw = useSpring(fw, FRAME);
  const sfh = useSpring(fh, FRAME);
  /** Le cadre et la case suivent le pointeur (`cx`, `cy`), mesuré dans la grille : le défilement ne le décale pas. */
  const resizeTo = (cx: number, cy: number) => {
    const r = rz.current;
    const grid = gridRef.current;
    if (!r || !grid) return;
    r.cx = cx;
    r.cy = cy;
    const g = grid.getBoundingClientRect();
    const dx = cx - g.left - r.px;
    const dy = cy - g.top - r.py;
    const { stepX, stepY, gapX, gapY, left: inL, right: inR, top: inT } = r.m;
    const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
    const minW = r.lim.minW * stepX - gapX, minH = r.lim.minH * stepY - gapY, maxH = r.lim.maxH * stepY - gapY;
    let { left, top, width, height } = r.box;
    if (r.edges.r) width = clamp(r.box.width + dx, minW, inR - left);
    if (r.edges.l) { const right = left + width; width = clamp(r.box.width - dx, minW, right - inL); left = right - width; }
    if (r.edges.b) height = clamp(r.box.height + dy, minH, maxH);
    if (r.edges.t) { const bottom = top + height; height = clamp(r.box.height - dy, minH, Math.min(maxH, bottom - inT - r.minTop * stepY)); top = bottom - height; }
    fx.set(g.left + left);
    fy.set(g.top + top);
    fw.set(width);
    fh.set(height);
    const cell = stretchCell(r.start, r.edges, dx / stepX, dy / stepY, r.lim, r.minTop);
    const key = `${cell.x},${cell.y},${cell.w},${cell.h}`;
    if (key === r.key) return;
    r.key = key;
    setResizing({ id: r.id, w: cell.w, h: cell.h });
    const next = resizeTileTo(r.base, r.id, cell);
    setDraft((d) => (d && next !== d ? next : d));
    sound.play("tap");
  };
  const startResize = (e: React.PointerEvent, tile: Tile, edges: Edges) => {
    const grid = gridRef.current;
    const lim = freeLimits(tile);
    const box = grid?.querySelector<HTMLElement>(`[data-tile-box="${tile.id}"]`);
    if (!editing || !draft || !grid || !lim || !box || e.button !== 0 || dragRef.current || rz.current) return;
    e.preventDefault();
    e.stopPropagation();
    const g = grid.getBoundingClientRect();
    const b = { left: box.offsetLeft, top: box.offsetTop, width: box.offsetWidth, height: box.offsetHeight };
    const start = cellOf(draft.tiles.find((t) => t.id === tile.id) ?? tile);
    rz.current = { id: tile.id, edges, px: e.clientX - g.left, py: e.clientY - g.top, start, box: b, base: draft, m: gridMetrics(grid), lim, key: `${start.x},${start.y},${start.w},${start.h}`, cx: e.clientX, cy: e.clientY, minTop: topLimit(draft.tiles, tile.id) };
    for (const [v, s, n] of [[fx, sfx, g.left + b.left], [fy, sfy, g.top + b.top], [fw, sfw, b.width], [fh, sfh, b.height]] as const) { v.jump(n); s.jump(n); }
    pointerY.current = e.clientY;
    setResizing({ id: tile.id, w: start.w, h: start.h });
    setSelected(tile.id);
    setGrabbed(null);
    sound.play("open");
  };
  useEffect(() => {
    if (!resizing) return;
    const move = (e: PointerEvent) => { if (!rz.current) return; pointerY.current = e.clientY; resizeTo(e.clientX, e.clientY); };
    const up = () => {
      const r = rz.current;
      if (!r) return;
      rz.current = null;
      // « Défaire » ne retient qu'une vraie nouvelle taille (un bord pris puis relâché ne compte pas)
      const changed = r.key !== `${r.start.x},${r.start.y},${r.start.w},${r.start.h}`;
      if (changed) setHistory((h) => [...h.slice(-49), r.base]);
      sound.play(changed ? "drop" : "tap");
      // le cadre se pose sur la place définitive de la case (mesurée une fois la grille reposée), puis s'efface
      window.setTimeout(() => {
        const grid = gridRef.current;
        const land = grid ? boxLanding(r.id, grid) : null;
        if (land) { fx.set(land.left); fy.set(land.top); fw.set(land.width); fh.set(land.height); }
        window.setTimeout(() => setResizing((s) => (s?.id === r.id && !rz.current ? null : s)), reduced || !land ? 0 : 260);
      }, reduced ? 0 : 60);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!resizing]);
  const startDrag = (id: string) => {
    const p = press.current;
    if (!draft || dragRef.current || !p) return;
    dragRef.current = id;
    dragBase.current = draft;
    setHistory((h) => [...h.slice(-49), draft]);
    const tile = draft.tiles.find((t) => t.id === id);
    // la copie naît exactement sur la case, puis se soulève
    sx.jump(p.x - p.offX);
    sy.jump(p.y - p.offY);
    gx.set(p.x - p.offX);
    gy.set(p.y - p.offY);
    gw.jump(p.w);
    gh.jump(p.h);
    setGhost({ type: tile?.type ?? "spacer", landing: false });
    setDragId(id);
    setSelected(id);
    setGrabbed(null);
    sound.play("open");
  };
  const onPointerDown = (e: React.PointerEvent, id: string) => {
    if (!editing || e.button !== 0 || (e.target as Element).closest("button")) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const p = {
      id, x: e.clientX, y: e.clientY, moved: false, offX: e.clientX - r.left, offY: e.clientY - r.top, w: r.width, h: r.height,
      timer: window.setTimeout(() => press.current === p && startDrag(id), 220),
    };
    press.current = p;
  };
  // près du haut ou du bas de l'écran, l'accueil défile tout seul pendant qu'on tient une case
  const resizingId = resizing?.id ?? null;
  useEffect(() => {
    if (!dragId && !resizingId) return;
    const scroller = (() => {
      let el = gridRef.current?.parentElement ?? null;
      while (el && !(el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY !== "visible")) el = el.parentElement;
      return el;
    })();
    let raf = 0;
    const tick = () => {
      const y = pointerY.current, edge = 110, h = window.innerHeight;
      const speed = y < edge ? -(edge - y) / 6 : y > h - edge ? (y - (h - edge)) / 6 : 0;
      // plus de défilement une fois la case lâchée (pendant qu'elle se pose)
      if (speed && scroller && dragRef.current) scroller.scrollTop += speed;
      // bord tiré près du bas ou du haut : l'accueil défile et la case suit le pointeur immobile
      if (speed && scroller && rz.current) {
        const before = scroller.scrollTop;
        scroller.scrollTop += speed;
        if (scroller.scrollTop !== before) resizeTo(rz.current.cx, rz.current.cy);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragId, resizingId]);
  /** La case portée prend la place que vise la disposition (`aim`), depuis la disposition de départ. */
  const lastAim = useRef(0);
  const aim = (x: number, y: number, force = false) => {
    const id = dragRef.current;
    const grid = gridRef.current;
    const base = dragBase.current;
    const p = press.current;
    if (!id || !grid || !base || !p) return;
    const now = performance.now();
    if (!force && now - lastAim.current < 50) return;
    lastAim.current = now;
    const next = aimAt({ base, id, x, y, offX: p.offX, offY: p.offY, grid });
    // pas de son ici : un à la prise, un à la pose, rien pendant le transport
    if (next) setDraft((d) => (d && next !== d ? next : d));
  };
  useEffect(() => {
    if (!editing) return;
    const move = (e: PointerEvent) => {
      const p = press.current;
      if (!p) return;
      if (!dragRef.current) {
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) { window.clearTimeout(p.timer); startDrag(p.id); }
        else return;
      }
      p.moved = true;
      gx.set(e.clientX - p.offX);
      gy.set(e.clientY - p.offY);
      pointerY.current = e.clientY;
      aim(e.clientX, e.clientY);
    };
    const up = (e: PointerEvent) => {
      const p = press.current;
      if (p) window.clearTimeout(p.timer);
      if (dragRef.current) {
        const id = dragRef.current;
        aim(e.clientX, e.clientY, true);
        justDragged.current = true;
        dragRef.current = null;
        dragBase.current = null;
        // pose : la copie vole jusqu'à la place définitive (mesurée une fois la grille reposée),
        // s'y ajuste en taille et en angle, puis la vraie case réapparaît avec un rebond
        setGhost((g) => (g ? { ...g, landing: true } : g));
        window.setTimeout(() => {
          const grid = gridRef.current;
          const r = grid ? (landing ?? boxLanding)(id, grid) : null;
          const land = () => {
            setDragId(null);
            setGhost(null);
            setLanded(id);
            sound.play("select");
            window.setTimeout(() => setLanded((l) => (l === id ? null : l)), 520);
          };
          if (!r || reduced) return land();
          const spring = { type: "spring" as const, stiffness: 420, damping: 32, mass: 0.8 };
          gx.set(r.left);
          gy.set(r.top);
          void animate(gw, r.width, spring);
          void animate(gh, r.height, spring).then(land);
        }, reduced ? 0 : 60);
      }
      press.current = null;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  });

  const modify = (tile: Tile) => {
    if (tile.type === "game") setGameEditor(tile);
    else if (tile.type === "title") setTitleEditor(tile);
    else if (tile.type === "collection" && tile.config?.collectionId !== undefined) editCollection(tile.config.collectionId);
    else if (tile.type === "image" && tile.config?.collectionId !== undefined) editDecor(tile.config.collectionId);
  };
  const modifiable = (t: Tile) => t.type === "game" || t.type === "title" || t.type === "collection" || t.type === "image";

  /** Outils de la case choisie (tailles si la disposition en a, Modifier, Retirer). */
  const tools = (tile: Tile): ReactNode =>
    editing && selected === tile.id && !dragId && !resizing ? (
      <TileTools
        tile={tile}
        onSize={sizes && tile.type !== "image" ? (z) => { change(resizeTile(current, tile.id, z)); sound.play("select"); } : undefined}
        // case Média : Petit, Moyen, Grand règlent l'image, la case reste à sa place (aussi en chaînes)
        scale={tile.type === "image" ? imageScale(tile) : undefined}
        onScale={tile.type === "image" ? (s) => { change(scaleTile(current, tile.id, s)); sound.play("select"); } : undefined}
        onModify={modifiable(tile) ? () => modify(tile) : undefined}
        onRemove={() => { change(removeTile(current, tile.id)); setGrabbed(null); sound.play("off"); }}
      />
    ) : null;

  /** Poignées des bords de la case (taille libre) : sur la case choisie, et au survol des autres. */
  const handles = (tile: Tile): ReactNode =>
    editing && free && !dragId && freeLimits(tile) && (!resizing || resizing.id === tile.id) ? (
      <ResizeHandles chosen={selected === tile.id} active={resizing?.id === tile.id} onStart={(e, edges) => startResize(e, tile, edges)} />
    ) : null;

  const openAdd = () => { sound.play("open"); setAdding(true); };

  const bar = (
    <AnimatePresence initial={false}>
      {editing && (
        <motion.div
          key="edit-bar"
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12, transition: TWEEN.exit }}
          transition={SPRING.smooth}
          className="sticky top-0 z-30 px-[3rem] pt-2 pb-1"
        >
          <div data-nav-group="home-edit-bar" className="flex items-center gap-2.5 rounded-full bg-white py-2 pr-2 pl-5 shadow-[0_4px_0_light-dark(color-mix(in_srgb,var(--key-line)_12%,transparent),rgba(0,0,0,0.35))]">
            <h2 className="mr-2 font-display text-[1.15rem] font-semibold text-ink">Personnaliser l'accueil</h2>
            <Button variant="primary" icon="plus" autoFocusScreen onClick={openAdd}>Ajouter</Button>
            <Button variant="ghost" icon="reset" disabled={!history.length} onClick={undo}>Défaire</Button>
            <HomeBackgroundKey />
            {/* accueil remplacé (import, retour à celui d'avant) : on sort sans rien enregistrer ni remettre */}
            {canShare && <HomeShareKey layout={current} onReplaced={() => { closeDialogs(); onEditingChange(false); }} />}
            <span className="flex-1" />
            <Button variant="ghost" onClick={() => setConfirmReset(true)}>Disposition d'origine</Button>
            <Button onClick={() => finish(false)} cue={null}>Annuler</Button>
            <Button variant="primary" icon="check" onClick={() => finish(true)} cue={null}>Terminé</Button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  const overlays = (
    <>
      {/* la case attrapée, en copie légère qui suit le pointeur (ni scène 3D ni image lourde) */}
      {/* posée, elle s'efface en fondu pendant que la vraie case réapparaît dessous (pas de saut) */}
      {createPortal(
        <AnimatePresence>
        {ghost && (
        <motion.div
          key="ghost"
          exit={{ opacity: 0, transition: { duration: 0.2, ease: [0.4, 0, 0.2, 1] } }}
          style={{ x: sx, y: sy, width: gw, height: gh, rotate: tilt }}
          className="pointer-events-none fixed top-0 left-0 z-[300]"
        >
          <motion.div
            initial={{ scale: 1, rotate: 0, y: 0, boxShadow: "inset 0 0 0 3px var(--key-line), 0 4px 0 rgba(74,46,55,0.18)" }}
            animate={ghost.landing
              ? { scale: 1, rotate: 0, y: 0, boxShadow: "inset 0 0 0 3px var(--key-line), 0 4px 0 rgba(74,46,55,0.18)" }
              : { scale: 1.06, rotate: -2, y: -8, boxShadow: "inset 0 0 0 3px var(--key-line), 0 30px 46px -14px rgba(74,46,55,0.55)" }}
            transition={SPRING.snappy}
            className="grid h-full w-full place-items-center rounded-tile bg-white"
          >
            <span className="flex flex-col items-center gap-3 text-ink">
              <span className="grid size-16 place-items-center rounded-full bg-cream-deep shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line-soft)]">
                <Icon name={ICONE[ghost.type]} size="1.8em" />
              </span>
              <span className="font-display text-[1.2rem] font-semibold">{NOM[ghost.type]}</span>
            </span>
          </motion.div>
        </motion.div>
        )}
        </AnimatePresence>,
        document.body,
      )}
      {/* taille libre : le cadre qui suit le bord tiré, avec la taille visée en cases */}
      {createPortal(
        <AnimatePresence>
          {resizing && (
            <motion.div
              key="resize-frame"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: 0.12 } }}
              exit={{ opacity: 0, transition: { duration: 0.22, ease: [0.4, 0, 0.2, 1] } }}
              style={{ x: sfx, y: sfy, width: sfw, height: sfh }}
              className="pointer-events-none fixed top-0 left-0 z-[300] grid place-items-center rounded-tile border-[3px] border-[var(--brand)] bg-[color-mix(in_srgb,var(--brand)_9%,transparent)] shadow-[0_18px_34px_-16px_color-mix(in_srgb,var(--key-line)_55%,transparent)]"
            >
              <motion.span
                key={`${resizing.w}x${resizing.h}`}
                initial={reduced ? false : { scale: 0.86, opacity: 0.6 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={SPRING.snappy}
                data-no-i18n
                className="rounded-full bg-[var(--brand)] px-3.5 py-1 font-display text-[1.05rem] font-semibold text-[var(--brand-on)] tabular-nums shadow-[0_3px_0_color-mix(in_srgb,var(--key-line)_35%,transparent)]"
              >
                {resizing.w} × {resizing.h}
              </motion.span>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
      {adding && (
        <AddTileDialog
          present={new Set(current.tiles.map((t) => t.type))}
          onClose={() => setAdding(false)}
          onPick={(type) => {
            setAdding(false);
            if (type === "game") setGameEditor("new");
            else if (type === "title") setTitleEditor("new");
            else if (type === "collection") editCollection(null);
            else if (type === "image") editDecor(null);
            else add({ id: SINGLE.has(type) ? type : newTileId(), type, size: defaultSize(type) });
          }}
        />
      )}
      {gameEditor && (
        <GameTileEditor
          tile={gameEditor === "new" ? null : gameEditor}
          onClose={() => setGameEditor(null)}
          onSave={(t) => { if (gameEditor === "new") add(t); else change(updateTile(current, t)); setGameEditor(null); }}
        />
      )}
      {titleEditor && (
        <TitleEditor
          tile={titleEditor === "new" ? null : titleEditor}
          onClose={() => setTitleEditor(null)}
          onSave={(t) => { if (titleEditor === "new") add(t); else change(updateTile(current, t)); setTitleEditor(null); }}
        />
      )}
      {confirmReset && (
        <Modal title="Revenir à l'accueil d'origine ?" onClose={() => setConfirmReset(false)} width="32rem">
          <p className="text-[0.95rem] font-semibold text-ink-soft">Vos cases sont remplacées par celles d'iBox. Vos jeux et vos collections ne sont pas touchés, et « Défaire » reste possible jusqu'à « Terminé ».</p>
          <div className={MODAL_ACTIONS}>
            <Button variant="ghost" autoFocusScreen onClick={() => setConfirmReset(false)}>Garder le mien</Button>
            <Button variant="primary" onClick={() => {
              // l'accueil d'origine ne montre pas les collections : elles restent à portée par « Ajouter »
              const base = defaultLayout();
              change({ ...base, hiddenCollections: useCollections.getState().list.map((c) => c.id) });
              setSelected(base.tiles[0].id);
              setConfirmReset(false);
            }}>Revenir à l'origine</Button>
          </div>
        </Modal>
      )}
    </>
  );

  /** Ce qu'il faut à `EditableTile` pour une case. */
  const tileState = (tile: Tile) => ({
    chosen: editing && selected === tile.id,
    held: dragId === tile.id || grabbed === tile.id,
    grabbedHere: grabbed === tile.id,
    dragging: dragId === tile.id,
    landed: landed === tile.id,
    moving: !!dragId || !!resizing,
    onPointerDown: (e: React.PointerEvent) => onPointerDown(e, tile.id),
    onClick: () => {
      if (justDragged.current) { justDragged.current = false; return; }
      // un premier appui choisit la case, un second la saisit (flèches, croix) ; un troisième la pose
      if (selected === tile.id) { setGrabbed((g) => (g === tile.id ? null : tile.id)); sound.play(grabbed === tile.id ? "drop" : "grab"); }
      else { setSelected(tile.id); setGrabbed(null); sound.play("select"); }
    },
    onFocus: () => { if (selected !== tile.id) { setSelected(tile.id); setGrabbed(null); } },
    onKeyDown: (e: React.KeyboardEvent) => {
      // la case est un `div` : Entrée (et le bouton A, qui l'envoie) n'y fait pas de clic toute seule
      if (e.key === "Enter" && e.target === e.currentTarget && !e.repeat) { e.preventDefault(); (e.currentTarget as HTMLElement).click(); return; }
      onTileKey(e, tile);
    },
    label: `${NOM[tile.type]}${tile.type === "image" ? `, ${TAILLE[SCALE_SIZE[imageScale(tile)]].toLowerCase()}` : sizes ? `, ${isFree(tile) ? "sur mesure" : TAILLE[tile.size].toLowerCase()}` : ""}${grabbed === tile.id ? (free && freeLimits(tile) ? ", saisie : flèches pour déplacer, Maj et flèches pour agrandir" : ", saisie : flèches pour déplacer") : ""}`,
  });

  return { current, draft, draftRef, dragId, grabbed, resizing, gridRef, bar, overlays, tools, handles, tileState, openAdd, finish, reduced };
}

export type HomeEditor = ReturnType<typeof useHomeEditor>;

/**
 * « Fond » de la barre de personnalisation : ouvre la galerie des fonds de l'accueil (la même que
 * le centre de contrôle et Paramètres › Apparence). Son état vit ici, pas dans `useHomeEditor` :
 * ouvrir la fenêtre ne refait pas le rendu de l'éditeur, dont le Retour resterait sinon prioritaire
 * sur celui de la fenêtre. Le fond se voit en direct derrière la personnalisation.
 */
function HomeBackgroundKey() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" icon="image" onClick={() => { sound.play("open"); setOpen(true); }}>Fond</Button>
      {open && <HomeBackgroundPicker onClose={() => setOpen(false)} />}
    </>
  );
}

/** La case a-t-elle une taille libre (tirée par ses bords) ? */
const isFree = (t: Tile) => t.w !== undefined && t.h !== undefined && !!freeLimits(t);

/** Pas de la grille en pixels (colonne + écart, rangée + écart) et bords de sa zone utile, mesurés dans la grille. */
interface GridMetrics { stepX: number; stepY: number; gapX: number; gapY: number; left: number; right: number; top: number }
function gridMetrics(grid: HTMLElement): GridMetrics {
  const cs = getComputedStyle(grid);
  const padL = parseFloat(cs.paddingLeft), padR = parseFloat(cs.paddingRight), padT = parseFloat(cs.paddingTop);
  const gapX = parseFloat(cs.columnGap) || 0, gapY = parseFloat(cs.rowGap) || 0;
  const colW = (grid.clientWidth - padL - padR - 11 * gapX) / 12;
  const rowH = parseFloat(cs.getPropertyValue("--home-row")) || parseFloat(getComputedStyle(document.documentElement).fontSize) * 5;
  return { stepX: colW + gapX, stepY: rowH + gapY, gapX, gapY, left: padL, right: grid.clientWidth - padR, top: padT };
}

/** Poignées : un trait au milieu de chaque bord, un point à chaque coin (un coin tire deux bords). */
const HANDLES: { edges: Edges; at: string; pill: string }[] = [
  { edges: { t: true }, at: "top-0 left-1/2 h-7 w-16 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize", pill: "h-2.5 w-11" },
  { edges: { b: true }, at: "bottom-0 left-1/2 h-7 w-16 -translate-x-1/2 translate-y-1/2 cursor-ns-resize", pill: "h-2.5 w-11" },
  { edges: { l: true }, at: "left-0 top-1/2 h-14 w-7 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize", pill: "h-11 w-2.5" },
  { edges: { r: true }, at: "right-0 top-1/2 h-14 w-7 translate-x-1/2 -translate-y-1/2 cursor-ew-resize", pill: "h-11 w-2.5" },
  { edges: { t: true, l: true }, at: "top-0 left-0 size-7 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize", pill: "size-3.5" },
  { edges: { t: true, r: true }, at: "top-0 right-0 size-7 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize", pill: "size-3.5" },
  { edges: { b: true, l: true }, at: "bottom-0 left-0 size-7 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize", pill: "size-3.5" },
  { edges: { b: true, r: true }, at: "bottom-0 right-0 size-7 translate-x-1/2 translate-y-1/2 cursor-nwse-resize", pill: "size-3.5" },
];

/**
 * Poignées de la taille libre, posées sur les bords de la case : des touches blanches cerclées de
 * prune comme le reste, qui grossissent et prennent la couleur d'action sous le pointeur. Visibles
 * sur la case choisie, et au survol des autres.
 */
function ResizeHandles({ chosen, active, onStart }: { chosen: boolean; active: boolean; onStart: (e: React.PointerEvent, edges: Edges) => void }) {
  return (
    <div aria-hidden className={`pointer-events-none absolute inset-0 z-[9] transition-opacity duration-200 ${chosen || active ? "opacity-100" : "opacity-0 group-hover/tile:opacity-100"}`}>
      {HANDLES.map((h, i) => (
        <span key={i} onPointerDown={(e) => onStart(e, h.edges)} className={`group/handle pointer-events-auto absolute grid touch-none place-items-center ${h.at}`}>
          <span className={`block rounded-full bg-white shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line),0_3px_0_color-mix(in_srgb,var(--key-line)_35%,transparent)] transition-[scale,background-color] duration-200 ease-[var(--ease-spring)] group-hover/handle:scale-125 group-hover/handle:bg-[var(--brand)] group-active/handle:scale-110 ${h.pill}`} />
        </span>
      ))}
    </div>
  );
}

/** Pose par défaut : la boîte `[data-tile-box]` de la case dans la grille (positions de mise en page, sans les transformations en cours). */
function boxLanding(id: string, grid: HTMLElement) {
  const box = grid.querySelector<HTMLElement>(`[data-tile-box="${id}"]`);
  const g = grid.getBoundingClientRect();
  return box ? { left: g.left + box.offsetLeft, top: g.top + box.offsetTop, width: box.offsetWidth, height: box.offsetHeight } : null;
}

/**
 * Case en personnalisation : choisie au premier appui, saisie au second (flèches pour la déplacer),
 * attrapée au clic maintenu ; sa place reste marquée en pointillés pendant qu'on la porte.
 */
export function EditableTile({ editor, tile, children, active = true }: { editor: HomeEditor; tile: Tile; children: ReactNode; active?: boolean }) {
  const s = editor.tileState(tile);
  // hors personnalisation (`active` faux) : mêmes éléments, sans focus ni gestes. Envelopper la case
  // seulement en personnalisation changeait l'arbre : la case entière (vitrine 3D, Lancé
  // récemment…) était démontée puis reconstruite à l'entrée et à la sortie, la vitrine restait vide
  if (!active) {
    return (
      <div className="relative h-full">
        <motion.div layout={false} className="h-full">
          <div className="h-full">{children}</div>
        </motion.div>
      </div>
    );
  }
  return (
    <div
      data-focusable
      data-tile={tile.id}
      data-nav-capture={s.grabbedHere ? "xy" : undefined}
      tabIndex={0}
      role="button"
      aria-label={s.label}
      aria-pressed={s.chosen}
      onPointerDown={s.onPointerDown}
      onClick={s.onClick}
      onFocus={s.onFocus}
      onKeyDown={s.onKeyDown}
      className={`ibox-focusable relative h-full rounded-tile transition-transform duration-300 ease-[var(--ease-spring)] [--ring-radius:var(--radius-tile)] ${s.dragging ? "cursor-grabbing" : "cursor-grab"} ${s.grabbedHere ? "scale-[1.03] -rotate-[0.6deg]" : ""}`}
    >
      {/* correction d'échelle : le contenu ne s'étire pas pendant que la case change de taille */}
      <motion.div layout={!editor.reduced} transition={{ layout: s.moving ? TILE_MOVE_FAST : TILE_MOVE }} className="h-full">
        <div inert className={`pointer-events-none h-full transition-opacity duration-200 ${s.dragging ? "opacity-0" : ""} ${s.landed ? "ibox-tile-land" : ""}`}>{children}</div>
      </motion.div>
      {/* place de la case attrapée : un creux en pointillés de la couleur d'action */}
      {s.dragging && <span aria-hidden className="pointer-events-none absolute inset-0 rounded-tile border-[3px] border-dashed border-[var(--brand)] bg-[color-mix(in_srgb,var(--brand)_10%,transparent)]" />}
      <span aria-hidden className={`pointer-events-none absolute inset-0 rounded-tile ${s.dragging ? "hidden" : s.held ? "shadow-[0_0_0_4px_var(--ibox-cream),0_0_0_8px_var(--brand),0_22px_30px_-12px_color-mix(in_srgb,var(--key-line)_45%,transparent)]" : s.chosen ? "shadow-[0_0_0_4px_var(--ibox-cream),0_0_0_8px_var(--brand)]" : "shadow-[inset_0_0_0_var(--key-stroke)_color-mix(in_srgb,var(--ibox-ink)_22%,transparent)]"} ${tile.type === "spacer" ? "border-2 border-dashed border-ink/25" : ""}`} />
    </div>
  );
}

// ——— la grille en cases ———

export function HomeGrid({ renderTile, editing, onEditingChange }: {
  /** cases propres à l'accueil (Ma collection, Lancé récemment, consoles) ; `null` pour les autres */
  renderTile: (tile: Tile) => ReactNode;
  editing: boolean;
  onEditingChange: (v: boolean) => void;
}) {
  // mode Console : deux cases par rangée au plus, assez grandes pour l'écran d'une console portable
  const consoleMode = useConsoleMode();
  /**
   * La case attrapée prend la case de grille sous elle : colonne et rangée arrondies depuis le coin
   * de la copie qu'on porte (là où on la voit), les autres s'écartent puis tout remonte. Calculée à
   * partir de la disposition de départ, pour que la visée ne dérive pas pendant le geste.
   * Mode Console (cases à la suite) : elle prend la place de la case survolée.
   */
  const aimGrid = ({ base, id, x, y, offX, offY, grid }: AimContext): HomeLayout | null => {
    const g = grid.getBoundingClientRect();
    if (consoleMode) {
      const over = base.tiles.find((t) => {
        if (t.id === id) return false;
        const el = grid.querySelector<HTMLElement>(`[data-tile-box="${t.id}"]`);
        if (!el) return false;
        const lx = x - g.left, ly = y - g.top;
        return lx >= el.offsetLeft && lx <= el.offsetLeft + el.offsetWidth && ly >= el.offsetTop && ly <= el.offsetTop + el.offsetHeight;
      });
      return over ? moveTileTo(base, id, cellOf(over).x, cellOf(over).y) : null;
    }
    const m = gridMetrics(grid);
    return moveTileTo(base, id, (x - offX - g.left - m.left) / m.stepX, (y - offY - g.top - m.top) / m.stepY);
  };
  const editor = useHomeEditor({ editing, onEditingChange, nudge: nudgeTile, aim: aimGrid, free: !consoleMode });
  const { current, dragId, grabbed, resizing, reduced } = editor;
  // pendant qu'on porte ou agrandit une case : de la place en bas pour l'y poser, la grille en filigrane
  const handling = !!(dragId || grabbed || resizing);
  // mode Console : les cases à la suite, dans l'ordre de lecture de la grille (deux par rangée)
  const rows = useMemo(() => (consoleMode ? packRows(current.tiles, 12, 2) : []), [current.tiles, consoleMode]);
  // Bureau : la grille, avec de la place en bas pendant qu'on porte une case (pour l'y poser)
  const usedRows = gridRows(current.tiles);
  // hauteur des rangées selon l'écran (`homeRowHeight`), posée en variable sur la grille
  useLayoutEffect(() => {
    const grid = editor.gridRef.current;
    if (!grid) return;
    const apply = () => {
      const cs = getComputedStyle(grid);
      const h = homeRowHeight({
        width: grid.clientWidth,
        padL: parseFloat(cs.paddingLeft) || 0,
        padR: parseFloat(cs.paddingRight) || 0,
        gapX: parseFloat(cs.columnGap) || 0,
        viewportH: window.innerHeight,
        rem: rootRem(),
      });
      if (h > 0) grid.style.setProperty("--home-row", `${h}px`);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(grid);
    window.addEventListener("resize", apply);
    return () => { ro.disconnect(); window.removeEventListener("resize", apply); };
  }, [editor.gridRef]);

  return (
    <>
      {editor.bar}

      {/* toutes les cases sont sœurs : une case qui change de place ou de rangée garde son identité
          et glisse jusqu'à sa nouvelle place ; les rangées viennent des largeurs (une rangée remplit
          exactement la largeur, à la hauteur de sa plus grande case) */}
      <div
        ref={editor.gridRef}
        data-nav-group="home-tiles"
        className={`relative gap-6 px-[3rem] pt-3 pb-6 ${consoleMode ? "flex flex-wrap content-start" : "grid grid-cols-12"} ${editing ? "touch-none select-none" : ""}`}
        style={consoleMode ? undefined : { gridTemplateRows: `repeat(${Math.max(1, usedRows + (handling ? 4 : 0))}, var(--home-row, 5rem))` }}
      >
        {/* pendant qu'on porte une case : la grille apparaît en filigrane, pour viser une place */}
        {!consoleMode && editing && (
          <motion.div
            aria-hidden
            initial={false}
            animate={{ opacity: handling ? 1 : 0 }}
            transition={{ duration: 0.25 }}
            className="pointer-events-none grid grid-cols-12 gap-6"
            style={{ gridColumn: "1 / -1", gridRow: "1 / -1", gridTemplateRows: `repeat(${Math.max(1, usedRows + (handling ? 4 : 0))}, var(--home-row, 5rem))` }}
          >
            {Array.from({ length: 12 * Math.max(1, usedRows + (handling ? 4 : 0)) }, (_, i) => (
              <span key={i} className="rounded-[1rem] border-2 border-dashed border-[color-mix(in_srgb,var(--ibox-ink)_10%,transparent)]" />
            ))}
          </motion.div>
        )}
        <AnimatePresence initial={false}>
        {(consoleMode
          ? rows.flatMap((row) => {
              const total = row.tiles.reduce((sum, t) => sum + t.cols, 0);
              const n = row.tiles.length;
              // une rangée tient toujours dans l'écran de la console (on en voit au moins une et demie) :
              // une grande case ne devient plus une loupe sur un écran de 7-8 pouces
              const height = `min(calc(${row.rows} * 5rem + ${row.rows - 1} * 1.5rem), max(12rem, 46dvh))`;
              // Console : les deux cases d'une rangée se partagent toute la largeur
              return row.tiles.map(({ tile, cols }) => ({ tile, place: { width: `calc((100% - ${(n - 1) * 1.5}rem) * ${cols / total} - 0.5px)`, height } as React.CSSProperties }));
            })
          : current.tiles.map((tile) => {
              // Bureau : chaque case à sa place de la grille, à sa taille exacte
              const c = cellOf(tile);
              return { tile, place: { gridColumn: `${c.x + 1} / span ${c.w}`, gridRow: `${c.y + 1} / span ${c.h}` } as React.CSSProperties };
            })
        ).map(({ tile, place }) => {
              const content = renderTile(tile) ?? builtIn(tile, editing);
              const { held, chosen } = editor.tileState(tile);
              const order = current.tiles.indexOf(tile);
              return (
                <motion.div
                  key={tile.id}
                  // animation de place : seulement en personnalisation (les cases ne bougent pas
                  // ailleurs) ; sinon chaque rendu de l'accueil mesurait toute la grille
                  layout={!reduced && editing}
                  initial={{ opacity: 0, scale: 0.82 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8, transition: { duration: 0.2, ease: "easeIn" } }}
                  transition={{ layout: dragId || resizing ? TILE_MOVE_FAST : TILE_MOVE, scale: TILE_MOVE, opacity: { duration: 0.22 } }}
                  style={{ ...place, zIndex: held ? 5 : chosen ? 4 : undefined }}
                  data-tile-box={tile.id}
                  className="group/tile relative min-w-0 shrink-0"
                >
                  {/* en personnalisation, chaque case flotte doucement, chacune à son rythme */}
                  <div className={`h-full ${editing && !held && !reduced && resizing?.id !== tile.id ? "ibox-tile-float" : ""}`} style={editing ? { animationDelay: `${(order % 7) * -0.41}s` } : undefined}>
                  <EditableTile editor={editor} tile={tile} active={editing}>{(editing || tile.type !== "spacer") && content}</EditableTile>
                  {editor.tools(tile)}
                  {editor.handles(tile)}
                  </div>
                </motion.div>
              );
        })}
        </AnimatePresence>
        {editing && current.tiles.length === 0 && (
          <button data-focusable onClick={editor.openAdd} className="ibox-focusable grid h-[11.5rem] place-items-center rounded-tile border-2 border-dashed border-ink/25 text-ink-soft">
            <Icon name="plus" size="2.2em" />
          </button>
        )}
      </div>

      {editor.overlays}
    </>
  );
}

function builtIn(tile: Tile, editing: boolean): ReactNode {
  switch (tile.type) {
    case "collection":
    case "image":
      // case Média réduite (1 × 1, 1 × 2…) : son image prend plus de place dans la case
      return tile.config?.collectionId !== undefined ? <CollectionTile collectionId={tile.config.collectionId} editing={editing} scale={tile.config.scale} small={tile.type === "image" && smallCell(tile)} /> : null;
    case "game":
      return <GameTile tile={tile} editing={editing} />;
    case "title":
      return <TitleTile text={tile.config?.text} />;
    default:
      return null;
  }
}

/** Outils de la case choisie : taille, modifier, retirer (on la déplace en la faisant glisser, ou saisie). */
function TileTools({ tile, onSize, scale, onScale, onModify, onRemove }: {
  tile: Tile; onSize?: (z: TileSize) => void; scale?: ImageScale; onScale?: (s: ImageScale) => void; onModify?: () => void; onRemove: () => void;
}) {
  const sizes = onSize ? sizesOf(tile.type) : [];
  // toujours sur une ligne : dans le coin de la case si elle y tient, sinon en bulle sous la case
  // (dans une petite case, la barre s'empilait en colonne par-dessus les cases voisines)
  const bar = useRef<HTMLDivElement>(null);
  const [outside, setOutside] = useState(false);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const el = bar.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    const fit = () => {
      const out = el.offsetWidth > host.clientWidth - 20 || host.clientHeight < 7 * rootRem();
      setOutside(out);
      // en bulle : centrée sous la case, mais jamais hors de l'écran (case au bord de la grille)
      const h = host.getBoundingClientRect();
      const half = el.offsetWidth / 2;
      const centre = h.left + h.width / 2;
      const margin = 16;
      setShift(out ? Math.max(margin + half - centre, Math.min(0, window.innerWidth - margin - half - centre)) : 0);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      ref={bar}
      data-nav-group={`tools-${tile.id}`}
      className={`absolute z-20 flex flex-nowrap gap-1.5 ${outside
        ? "top-[calc(100%+0.6rem)] left-1/2 -translate-x-1/2 rounded-full bg-white p-1.5 shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line-soft),0_12px_24px_-10px_color-mix(in_srgb,var(--key-line)_55%,transparent)]"
        : "top-2.5 right-2.5"}`}
      style={outside && shift ? { marginLeft: shift } : undefined}
    >
      {onScale && IMAGE_SCALES.map((s) => (
        <button key={s} data-focusable aria-pressed={scale === s} aria-label={`Taille de l'image : ${TAILLE[SCALE_SIZE[s]].toLowerCase()}`} onClick={() => onScale(s)} className="ibox-focusable ibox-key h-9 shrink-0 px-3 text-[0.85rem]">
          {TAILLE[SCALE_SIZE[s]]}
        </button>
      ))}
      {tile.type === "showcase" && <CollectionStyleKeys />}
      {/* Favoris : l'ordre des jeux se règle ici, en personnalisant l'accueil (HomeScreen ouvre la fenêtre) */}
      {tile.type === "favorites" && (
        <button data-focusable onClick={() => window.dispatchEvent(new Event(ORDER_FAVORITES))} className="ibox-focusable ibox-key h-9 shrink-0 px-3 text-[0.85rem]">Changer l’ordre</button>
      )}
      {sizes.length > 1 && sizes.map((z) => (
        <button key={z} data-focusable aria-pressed={tile.size === z && !isFree(tile)} onClick={() => onSize?.(z)} className="ibox-focusable ibox-key h-9 shrink-0 px-3 text-[0.85rem]">
          {TAILLE[z]}
        </button>
      ))}
      {onModify && <button data-focusable onClick={onModify} className="ibox-focusable ibox-key h-9 shrink-0 px-3 text-[0.85rem]">Modifier</button>}
      <ToolKey icon="x" label="Retirer de l'accueil" danger onClick={onRemove} />
    </div>
  );
}

/**
 * Case Ma collection : son style (vitrine 3D ou étagères de jaquettes qui défilent), le même
 * réglage que Réglages › Accueil, choisi ici sans quitter la personnalisation.
 */
function CollectionStyleKeys() {
  const style = useSettings((s) => s.collectionStyle ?? "vitrine");
  const pick = (v: "vitrine" | "shelves") => {
    if (v === style) return;
    useSettings.getState().set("collectionStyle", v);
    sound.play("select");
  };
  return (
    <>
      <button data-focusable aria-pressed={style === "vitrine"} onClick={() => pick("vitrine")} className="ibox-focusable ibox-key h-9 shrink-0 px-3 text-[0.85rem]">Vitrine 3D</button>
      <button data-focusable aria-pressed={style === "shelves"} onClick={() => pick("shelves")} className="ibox-focusable ibox-key h-9 shrink-0 px-3 text-[0.85rem]">Étagères</button>
      {style === "shelves" && <CollectionImageKey />}
      <span aria-hidden className="mx-0.5 w-px self-stretch bg-[color-mix(in_srgb,var(--key-line)_25%,transparent)]" />
    </>
  );
}

/** « Image » de la case Ma collection (style Étagères) : ouvre sa galerie ; état gardé ici, comme `HomeBackgroundKey`. */
function CollectionImageKey() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button data-focusable onClick={() => { sound.play("open"); setOpen(true); }} className="ibox-focusable ibox-key flex h-9 items-center gap-1.5 px-3 text-[0.85rem]">
        <Icon name="image" size="1.05em" />
        Image
      </button>
      {open && <CollectionBackgroundPicker onClose={() => setOpen(false)} />}
    </>
  );
}

function ToolKey({ icon, label, onClick, danger }: { icon: IconName; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button data-focusable aria-label={label} title={label} onClick={onClick}
      className={`ibox-focusable ibox-key grid size-9 place-items-center rounded-full! [--ring-radius:999px] ${danger ? "text-[var(--tone-red-ink)]" : ""}`}>
      <Icon name={icon} size="1.05em" />
    </button>
  );
}

// ——— ajouter une case ———

const VEDETTES: { type: TileType; icon: IconName; label: string }[] = [
  { type: "game", icon: "front", label: "Un jeu" },
  { type: "collection", icon: "grid", label: "Une collection" },
  { type: "image", icon: "image", label: "Média" },
];
const AUTRES: TileType[] = ["showcase", "lastPlayed", "recent", "favorites", "consoles", "title", "spacer"];

function AddTileDialog({ present, onClose, onPick }: { present: Set<TileType>; onClose: () => void; onPick: (t: TileType) => void }) {
  return (
    <Modal title="Ajouter" onClose={onClose} width="52rem">
      <div data-nav-group="add-featured" className="grid grid-cols-3 gap-4">
        {VEDETTES.map((v, i) => (
          <button key={v.type} data-focusable data-autofocus={i === 0 || undefined} onClick={() => { sound.play("open"); onPick(v.type); }}
            className="ibox-focusable ibox-lift flex flex-col items-center gap-3 rounded-tile bg-[var(--accent-soft)] px-4 py-6 [--ring-radius:var(--radius-tile)]">
            <span className="grid size-16 place-items-center rounded-full bg-white text-ink shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line-soft),0_4px_0_var(--key-line)]">
              <Icon name={v.icon} size="1.8em" />
            </span>
            <span className="font-display text-[1.15rem] font-semibold text-ink">{v.label}</span>
          </button>
        ))}
      </div>
      <div data-nav-group="add-others" className="mt-5 grid grid-cols-4 gap-3">
        {AUTRES.map((t) => {
          const taken = SINGLE.has(t) && present.has(t);
          return (
            <button key={t} data-focusable disabled={taken} onClick={() => { sound.play("select"); onPick(t); }}
              className="ibox-focusable ibox-lift flex items-center gap-3 rounded-[1.4rem] bg-cream-deep px-3 py-3 text-left [--ring-radius:1.4rem] disabled:opacity-40">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-ink shadow-[inset_0_0_0_2px_var(--key-line-soft)]">
                <Icon name={ICONE[t]} size="1.15em" />
              </span>
              <span className="font-display text-[0.98rem] font-semibold text-ink">{NOM[t]}</span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

// ——— case jeu : aperçu en direct, choix du jeu, de l'image, de la taille ———

const VISUELS: { v: GameVisual; label: string }[] = [
  { v: "cover", label: "Jaquette" },
  { v: "logo", label: "Logo" },
  { v: "hero", label: "Illustration" },
  { v: "image", label: "Autre image" },
];

function GameTileEditor({ tile, onClose, onSave }: { tile: Tile | null; onClose: () => void; onSave: (t: Tile) => void }) {
  const games = useLibrary((s) => s.realGames);
  const [draft, setDraft] = useState<Tile>(() => tile ?? { id: newTileId(), type: "game", size: "M", config: { gameId: games[0]?.id, visual: "cover", showName: true } });
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = draft.config ?? {};
  const set = (patch: Partial<NonNullable<Tile["config"]>>) => setDraft((d) => ({ ...d, config: { ...d.config, ...patch } }));
  // recherche sur toute la bibliothèque ; la grille se monte par pages au défilement (ou quand la
  // manette atteint la dernière rangée), jamais toute d'un coup : des centaines de jaquettes
  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? games.filter((g) => g.title.toLowerCase().includes(q)) : games;
  }, [games, query]);
  const [limit, setLimit] = useState(() => firstPage(games.findIndex((g) => g.id === tile?.config?.gameId)));
  useEffect(() => setLimit((l) => (query ? GAME_PAGE : l)), [query]);
  const shown = matching.slice(0, limit);
  const more = () => setLimit((l) => nextPage(l, matching.length));
  const [cols, rows] = spanOf(draft);

  const pickImage = async (pick: DecorPick) => {
    setError(null);
    if (pick.kind === "url") { set({ visual: "image", image: pick.url }); setPicking(false); return; }
    // image du PC : gardée dans la disposition, donc légère
    const data = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(pick.file);
    }).catch(() => "");
    URL.revokeObjectURL(pick.thumb);
    if (!data || data.length >= MAX_IMAGE) { setError("Cette image est trop lourde : 1 Mo au plus."); sound.play("error"); return; }
    set({ visual: "image", image: data });
    setPicking(false);
  };

  if (picking) {
    return (
      // fenêtre à part (clé) : elle s'ouvre et se ferme par-dessus l'éditeur, sans réutiliser la sienne
      <Modal key="picker" title="Choisir une image" onClose={() => setPicking(false)} width="46rem">
        <ImagePicker onPicked={(p) => void pickImage(p)} />
        {error && <p role="alert" className="mt-3 text-[0.9rem] font-bold text-[var(--tone-red-ink)]">{error}</p>}
        <div className={MODAL_ACTIONS}><Button variant="ghost" onClick={() => setPicking(false)}>Retour</Button><span /></div>
      </Modal>
    );
  }
  return (
    <Modal key="editor" title={tile ? "Modifier la case" : "Ajouter un jeu"} onClose={onClose} width="62rem">
      <div className="grid grid-cols-[18rem_minmax(0,1fr)] gap-6">
        {/* aperçu : ce qu'on voit est ce qu'on aura, aux proportions de la case */}
        <div className="sticky top-0 grid h-[22rem] place-items-center self-start rounded-tile bg-cream-deep p-5">
          <div inert style={{ width: `${Math.min(100, cols * 25)}%`, aspectRatio: `${cols * 1.3} / ${rows}` }}>
            <GameTile tile={draft} editing />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <div>
            <label htmlFor="tile-game-search" className="mb-2 block font-display text-[1.05rem] font-semibold text-ink">Quel jeu ?</label>
            <div className="relative">
              <Icon name="search" className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-ink-soft" />
              <input id="tile-game-search" data-focusable value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher dans vos jeux" autoComplete="off"
                className="ibox-focusable h-12 w-full rounded-2xl bg-cream-deep pr-4 pl-11 font-bold text-ink outline-none [--ring-radius:1rem]" />
            </div>
            <div data-nav-group="tile-games" className="mt-3 grid max-h-[15rem] grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-3 overflow-x-hidden overflow-y-auto p-2"
              onScroll={(e) => { const el = e.currentTarget; if (el.scrollTop + el.clientHeight > el.scrollHeight - 240) more(); }}>
              {shown.map((g, i) => (
                <button key={g.id} data-focusable aria-pressed={c.gameId === g.id} title={g.title} aria-label={g.title} onClick={() => set({ gameId: g.id })}
                  // manette ou clavier sur les dernières jaquettes montées : la page suivante arrive
                  onFocus={i >= shown.length - 12 ? more : undefined}
                  className={`ibox-focusable rounded-[0.8rem] [--ring-radius:0.8rem] ${c.gameId === g.id ? "shadow-[0_0_0_3px_var(--ibox-white),0_0_0_6px_var(--brand)]" : ""}`}>
                  <CoverImage game={g} className="aspect-[3/4.2] w-full" rounded="rounded-[0.7rem]" thumb={240} />
                </button>
              ))}
              {!shown.length && <p className="col-span-full py-6 text-center font-semibold text-ink-soft">Aucun jeu ne correspond.</p>}
            </div>
          </div>
          <Choices label="Son image" value={c.visual === "jacket" ? "cover" : c.visual ?? "cover"} options={VISUELS.map((x) => ({ value: x.v, label: x.label }))}
            onChange={(v) => (v === "image" ? setPicking(true) : set({ visual: v }))} />
          {/* taille libre (tirée par les bords) : « Sur mesure », jusqu'à ce qu'on choisisse une taille toute faite */}
          <Choices<TileSize | "free">
            label="Taille"
            value={isFree(draft) ? "free" : draft.size}
            options={[...sizesOf("game").map((z) => ({ value: z as TileSize | "free", label: TAILLE[z] })), ...(isFree(draft) ? [{ value: "free" as const, label: "Sur mesure" }] : [])]}
            onChange={(z) => z !== "free" && setDraft((d) => withoutFree({ ...d, size: z }))}
          />
          {c.visual !== "jacket" && (c.visual ?? "cover") !== "cover" && <Choices label="Son nom" value={c.showName === false ? "non" : "oui"} options={[{ value: "oui", label: "Affiché" }, { value: "non", label: "Caché" }]} onChange={(v) => set({ showName: v === "oui" })} />}
          <div className={MODAL_ACTIONS}>
            <Button variant="ghost" onClick={onClose}>Annuler</Button>
            <Button variant="primary" icon="check" disabled={!c.gameId} onClick={() => onSave(draft)}>{tile ? "Enregistrer" : "Ajouter à l'accueil"}</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function Choices<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div>
      <div className="mb-2 font-display text-[1.05rem] font-semibold text-ink">{label}</div>
      <div data-nav-group={`choices-${label}`} className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button key={o.value} data-focusable aria-pressed={value === o.value} onClick={() => { sound.play("select"); onChange(o.value); }} className="ibox-focusable ibox-key h-11 px-4 text-[0.95rem]">
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function TitleEditor({ tile, onClose, onSave }: { tile: Tile | null; onClose: () => void; onSave: (t: Tile) => void }) {
  const [text, setText] = useState(tile?.config?.text ?? "");
  return (
    <Modal title="Titre" onClose={onClose} width="30rem">
      <input data-focusable autoFocus value={text} maxLength={40} onChange={(e) => setText(e.target.value)} placeholder="Soirées à deux"
        className="ibox-focusable h-12 w-full rounded-2xl bg-cream-deep px-4 font-display text-[1.15rem] font-semibold text-ink outline-none [--ring-radius:1rem]" />
      <div className={MODAL_ACTIONS}>
        <Button variant="ghost" onClick={onClose}>Annuler</Button>
        <Button variant="primary" icon="check" onClick={() => onSave({ id: tile?.id ?? newTileId(), type: "title", size: "XL", config: { text: text.trim() || "Titre" } })}>
          {tile ? "Enregistrer" : "Ajouter à l'accueil"}
        </Button>
      </div>
    </Modal>
  );
}
