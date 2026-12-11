import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type WheelEvent } from "react";
import { openOptions } from "@/input/options";
import { favoriteOption } from "@/components/game/gameOptions";
import type { Game, GlyphId } from "@/domain/types";
import { PLATFORMS, requirePlatform } from "@/domain/platforms";
import { useNav } from "@/app/navigation";
import { CUSTOMIZE_HOME } from "@/app/homeTab";
import { useReducedMotion, useScreenActive } from "@/app/shellState";
import { hasMedia } from "@/art/useMediaUrl";
import { useBack, useTab } from "@/input/useInput";
import { useCommands } from "@/input/commands";
import { CoverImage } from "@/components/game/CoverImage";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { GameHero, GameLogo, useCollectionGames } from "@/components/extras/CollectionsRow";
import { Icon, type IconName } from "@/components/ui/Icon";
import { useCollections, useCollectionStyles } from "@/services/extras";
import { tr } from "@/i18n";
import { absentRef, tileGame } from "@/services/homeShare";
import { playJingle, stopJingle } from "@/services/jingles";
import { useLauncher } from "@/services/launcher";
import { compareGames, isFavorite, lastPlayed, orderFavorites, recentlyAdded, useLibrary } from "@/services/library";
import { capabilities } from "@/services/capabilities";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";
import { playPackEvent, playPackStartup, usePackImage, useThemePack, type PackImage } from "@/services/themePack";
import { visibleSettingsCategories } from "@/screens/settings/categories";
import { HomeBackgroundPicker } from "./HomeBackgroundPicker";
import { useHomeLayout } from "./HomeTiles";
import { columnKey, useXmb, xmbSlot, xmbTiles, xmbWindow } from "./xmb";
import "./xmbHome.css";

/** Une ligne de la croix : un jeu, une action, ou un dossier qui s'ouvre sur place. */
interface XmbItem {
  id: string;
  label: string;
  sub?: string;
  icon?: IconName;
  glyph?: GlyphId;
  color?: string;
  game?: Game;
  /** jaquette jointe à un accueil reçu, pour un jeu absent d'ici (montrée éteinte) */
  cover?: string;
  open?: () => void;
  items?: XmbItem[];
  /** nom donné par l'utilisateur ou titre : jamais traduit */
  raw?: boolean;
}

interface XmbCategory { id: "profile" | "settings" | "home" | "games" | "consoles" | "collections" | "friends"; label: string; icon: IconName; items: XmbItem[] }

const gameItem = (g: Game): XmbItem => ({
  id: `game:${g.id}`,
  label: g.title,
  sub: requirePlatform(g.platformId).name,
  game: g,
  raw: true,
  open: () => useNav.getState().go({ name: "game", gameId: g.id }),
});

const folderOf = (id: string, label: string, games: Game[], look: Partial<XmbItem>): XmbItem => ({
  id, label, sub: String(games.length), items: games.map(gameItem), ...look,
});

function useCategories(onSearch: () => void, onBackground: () => void, canCustomize: boolean): XmbCategory[] {
  const all = useLibrary((s) => s.games);
  const favorites = useSettings((s) => s.favorites);
  const favoriteOrder = useSettings((s) => s.favoriteOrder);
  const collections = useCollections((s) => s.list);
  const styles = useCollectionStyles((s) => s.styles);
  const gamesOf = useCollectionGames();
  const { layout } = useHomeLayout();
  const search = useRef(onSearch);
  search.current = onSearch;
  const background = useRef(onBackground);
  background.current = onBackground;

  return useMemo(() => {
    const go = useNav.getState().go;
    const library: XmbItem = { id: "library", label: "Toute la collection", sub: all.length > 1 ? `${all.length} jeux` : `${all.length} jeu`, icon: "shelf", open: () => go({ name: "library", platformId: "all" }) };
    const recent = folderOf("recent", "Ajoutés récemment", recentlyAdded(all, 30), { icon: "clock" });
    const favs = folderOf("favorites", "Favoris", orderFavorites(all.filter((g) => isFavorite(g, favorites)), favoriteOrder), { icon: "star" });
    const collectionItems = collections.filter((c) => !styles[c.id]?.decor).map((c) => folderOf(`collection:${c.id}`, c.name, gamesOf(c), { icon: "folder", color: c.color, raw: true }));

    const home: XmbItem[] = [];
    for (const tile of xmbTiles(layout)) {
      if (tile.type === "showcase") home.push({ ...library, label: "Ma collection" });
      else if (tile.type === "recent") home.push(recent);
      else if (tile.type === "favorites") home.push(favs);
      else if (tile.type === "consoles") home.push({ id: "to-consoles", label: "Consoles", icon: "gamepad", open: () => useXmb.setState({ cat: "consoles", folder: null }) });
      else if (tile.type === "lastPlayed" || tile.type === "game") {
        const g = tile.type === "game" ? tileGame(all, tile.config?.gameId) : (lastPlayed(all) ?? recentlyAdded(all)[0]);
        if (g) home.push(gameItem(g));
        else {
          // jeu d'un accueil reçu, absent d'ici : sa jaquette, si l'auteur l'a jointe
          const ref = absentRef(tile.config?.gameId);
          if (ref && tile.config?.cover) home.push({ id: `absent:${tile.id}`, label: ref.title, sub: tr("Pas dans votre bibliothèque"), cover: tile.config.cover, raw: true });
        }
      } else if (tile.type === "platform") {
        // case Console : sa bibliothèque (un émulateur n'a pas sa place dans la croix)
        const p = tile.config?.platformId ? PLATFORMS.find((x) => x.id === tile.config?.platformId) : undefined;
        if (p) home.push({ id: `platform:${tile.id}`, label: p.name, icon: "gamepad", open: () => go({ name: "library", platformId: p.id }) });
      } else if (tile.type === "collection") {
        const c = collectionItems.find((i) => i.id === `collection:${tile.config?.collectionId}`);
        if (c) home.push(c);
      }
    }
    // le même jeu peut être dans deux cases : une seule ligne
    const seen = new Set<string>();
    const homeItems = home.filter((i) => !seen.has(i.id) && !!seen.add(i.id));

    const byPlatform = new Map<string, Game[]>();
    for (const g of [...all].sort(compareGames("alpha"))) {
      const list = byPlatform.get(g.platformId);
      if (list) list.push(g);
      else byPlatform.set(g.platformId, [g]);
    }
    const consoles = PLATFORMS.filter((p) => byPlatform.has(p.id)).map((p) => folderOf(`console:${p.id}`, p.name, byPlatform.get(p.id)!, { glyph: p.glyph, raw: true }));

    const list: XmbCategory[] = [
      {
        id: "profile", label: "Profil", icon: "user", items: [
          { id: "control", label: "Centre de contrôle", icon: "tune", open: () => useCommands.getState().setControl(true) },
          { id: "achievements", label: "Succès", icon: "trophy", open: () => go({ name: "achievements" }) },
          ...(canCustomize ? [{ id: "customize", label: "Personnaliser l'accueil", icon: "edit" as const, open: () => window.dispatchEvent(new Event(CUSTOMIZE_HOME)) }] : []),
          { id: "background", label: "Fond de l’accueil", icon: "image", open: () => background.current() },
        ],
      },
      { id: "settings", label: "Paramètres", icon: "gear", items: visibleSettingsCategories(capabilities()).map((c) => ({ id: `settings:${c.id}`, label: c.label, sub: c.hint, icon: c.icon, open: () => go({ name: "settings", category: c.id }) })) },
      { id: "home", label: "Accueil", icon: "home", items: homeItems },
      { id: "games", label: "Jeux", icon: "disc", items: [library, { id: "search", label: "Rechercher", icon: "search", open: () => search.current() }, favs, ...[...all].sort(compareGames("played")).map(gameItem)] },
      { id: "consoles", label: "Consoles", icon: "gamepad", items: [...consoles, { id: "platforms", label: "iBox Platforms", icon: "chip", raw: true, open: () => go({ name: "platforms" }) }] },
      { id: "collections", label: "Collections", icon: "folder", items: collectionItems },
      {
        id: "friends", label: "Amis", icon: "chat", items: [
          { id: "open-friends", label: "Amis", icon: "user", open: () => window.dispatchEvent(new Event("ibox:open-friends")) },
          { id: "community", label: "iBox Community", icon: "community", open: () => go({ name: "community" }) },
        ],
      },
    ];
    return list.filter((c) => c.items.length > 0);
    // `gamesOf` est recréée à chaque rendu : ses données (jeux, styles) sont déjà suivies
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, favorites, favoriteOrder, collections, styles, layout, canCustomize]);
}

/**
 * Accueil en croix (thème complet `home: "xmb"`, thème PS3) : les catégories en ligne, les éléments de
 * la catégorie choisie en colonne. La croix ne bouge pas, ce sont les lignes qui glissent dessous. Un
 * seul élément est atteignable par le moteur de navigation (la ligne choisie) ; les flèches sont
 * traitées ici, sauf ↑ sur la première ligne, qui rejoint la barre du haut.
 *
 * La personnalisation se fait sur la grille habituelle (`HomeScreen`) : la catégorie Accueil en suit l'ordre.
 */
export function XmbHome({ onSearch, canCustomize }: { onSearch: () => void; canCustomize: boolean }) {
  const [picking, setPicking] = useState(false);
  const categories = useCategories(onSearch, () => setPicking(true), canCustomize);
  const chosen = useXmb((s) => s.cat);
  const folderId = useXmb((s) => s.folder);
  const rows = useXmb((s) => s.rows);
  const active = useScreenActive();
  const reduced = useReducedMotion();
  const root = useRef<HTMLDivElement>(null);

  const at = Math.max(0, categories.findIndex((c) => c.id === chosen));
  const cat = categories[at];
  const folder = folderId ? cat.items.find((i) => i.id === folderId && i.items?.length) : undefined;
  const items = folder?.items ?? cat.items;
  const key = columnKey(cat.id, folder?.id ?? null);
  const row = Math.min(rows[key] ?? 0, items.length - 1);
  const current = items[row];

  const startup = useThemePack((s) => s.startup);
  useEffect(() => { if (active && startup) playPackStartup(); }, [active, startup]);
  useEffect(() => {
    if (!active) return;
    document.documentElement.dataset.home = "xmb";
    return () => { delete document.documentElement.dataset.home; };
  }, [active]);
  useEffect(() => { useXmb.setState({ game: current.game ?? null }); }, [current.game]);
  useEffect(() => () => useXmb.setState({ game: null }), []);

  // jingle du jeu sur lequel on s'arrête, en fondu ; rien tant qu'on n'a pas bougé (arrivée sur
  // l'accueil, retour d'une fiche), ni quand un jeu se lance
  const moved = useRef(false);
  const jingle = current.game?.dbId;
  const idle = useLauncher((s) => s.phase === "idle");
  useEffect(() => {
    if (!active || !idle || !moved.current) return;
    if (jingle === undefined) return stopJingle();
    playJingle(jingle, false, true);
  }, [jingle, active, idle]);
  useEffect(() => {
    if (active && idle) return;
    moved.current = false;
    // fiche ouverte : elle reprend le jingle du même jeu, ou l'arrête elle-même
    const route = useNav.getState().stack.at(-1);
    if (!idle || route?.name !== "game") stopJingle();
  }, [active, idle]);
  useEffect(() => stopJingle, []);

  // la ligne choisie garde le focus quand elle change ; jamais volé à la barre du haut ou à une fenêtre
  useEffect(() => {
    const focused = document.activeElement;
    if (!active || (focused && focused !== document.body && !root.current?.contains(focused))) return;
    if (document.querySelector('[aria-modal="true"]')) return;
    root.current?.querySelector<HTMLElement>("[data-focusable]")?.focus({ preventScroll: true });
  }, [key, row, current.id, active]);

  const setRow = (next: number): boolean => {
    const to = Math.max(0, Math.min(items.length - 1, next));
    if (to === row) { sound.play("limit"); return false; }
    sound.play("move");
    moved.current = true;
    useXmb.setState((s) => ({ rows: { ...s.rows, [key]: to } }));
    return true;
  };
  const setCat = (next: number) => {
    if (next < 0 || next >= categories.length) return sound.play("limit");
    if (next === at) return;
    sound.play("tab");
    moved.current = true;
    useXmb.setState({ cat: categories[next].id, folder: null });
  };
  const leave = () => { sound.play("back"); useXmb.setState({ folder: null }); };
  // Retour : sort du dossier, sinon remonte en haut de la colonne (premier élément, « Toute la collection » dans Jeux)
  const top = () => { sound.play("back"); moved.current = true; useXmb.setState((s) => ({ rows: { ...s.rows, [key]: 0 } })); };
  useBack(() => { if (folder) leave(); else top(); return "quiet"; }, active && (!!folder || row > 0));
  useTab((d) => { setCat(at + d); return "quiet"; }, active);

  const open = (item: XmbItem) => {
    if (item.items) {
      if (!item.items.length) return sound.play("limit");
      sound.play("open");
      moved.current = true;
      useXmb.setState({ folder: item.id });
      return;
    }
    sound.play("enter");
    item.open?.();
    playPackEvent("arrive");
  };

  const onGameKey = (k: string, game: Game): boolean => {
    // Y : options du jeu (favori…), comme partout (docs/design/touches-manette.md)
    if (k === "f") {
      const anchor = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!openOptions(anchor, game.title, [favoriteOption(game)])) sound.play("limit");
      return true;
    }
    if (k !== "x") return false;
    const { phase, play } = useLauncher.getState();
    if (game.dbId === undefined || game.missing || phase === "animating" || phase === "starting" || phase === "running") sound.play("error");
    else { sound.play("select"); void play(game.dbId, game.title); }
    return true;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    switch (e.key) {
      case "ArrowUp": if (row === 0) return; setRow(row - 1); break;
      case "ArrowDown": setRow(row + 1); break;
      case "ArrowLeft": if (folder) leave(); else setCat(at - 1); break;
      case "ArrowRight": if (!folder) setCat(at + 1); else sound.play("limit"); break;
      case "PageUp": setRow(row - 8); break;
      case "PageDown": setRow(row + 8); break;
      case "Home": setRow(0); break;
      case "End": setRow(items.length - 1); break;
      default:
        if (e.repeat || !current.game || !onGameKey(e.key.toLowerCase(), current.game)) return;
    }
    // touche traitée ici : le moteur de navigation ne la voit plus, c'est à nous de passer en mode clavier
    e.preventDefault();
    document.documentElement.dataset.input = "keyboard";
  };

  const wheelAt = useRef(0);
  const onWheel = (e: WheelEvent) => {
    if (Math.abs(e.deltaY) < 8 || e.timeStamp - wheelAt.current < 90) return;
    wheelAt.current = e.timeStamp;
    const next = row + (e.deltaY > 0 ? 1 : -1);
    if (next >= 0 && next < items.length) setRow(next);
  };

  const [from, to] = xmbWindow(row, items.length);
  return (
    <>
    <div
      ref={root}
      data-nav-group="xmb"
      data-no-cover-flight=""
      data-still={reduced ? "" : undefined}
      data-folder={folder ? "" : undefined}
      className="ibox-xmb"
      onKeyDown={onKeyDown}
      onWheel={onWheel}
    >
      <nav className="ibox-xmb-bar" style={{ "--at": at } as CSSProperties}>
        {categories.map((c, i) => (
          <button key={c.id} tabIndex={-1} aria-label={c.label} aria-current={i === at} data-on={i === at ? "" : undefined} className="ibox-xmb-cat" style={{ "--i": i } as CSSProperties} onClick={() => (i !== at ? setCat(i) : folder ? leave() : row > 0 && top())}>
            <CategoryIcon category={c} />
            <span>{c.label}</span>
          </button>
        ))}
      </nav>
      {folder && (
        <button tabIndex={-1} className="ibox-xmb-parent" aria-label="Retour" onClick={leave}>
          <Icon name="back" size="1.2rem" />
          <ItemIcon item={folder} />
        </button>
      )}
      <div key={key} className="ibox-xmb-column">
        {items.slice(from, to).map((item, n) => {
          const i = from + n;
          const on = i === row;
          return (
            <button
              key={item.id}
              data-focusable={on ? "" : undefined}
              data-autofocus={on ? "" : undefined}
              data-focus-id={on ? item.id : undefined}
              tabIndex={on ? 0 : -1}
              data-on={on ? "" : undefined}
              className="ibox-focusable ibox-xmb-item"
              style={{ "--slot": xmbSlot(i, row) } as CSSProperties}
              onClick={() => (on ? open(item) : setRow(i))}
            >
              <ItemIcon item={item} />
              <span className="ibox-xmb-text">
                <span className="ibox-xmb-label" data-no-i18n={item.raw ? "" : undefined}>{item.label}</span>
                {on && item.sub && <span className="ibox-xmb-sub" data-no-i18n={item.raw ? "" : undefined}>{item.sub}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </div>
    {/* hors de la croix : ses touches n'arrivent pas à `onKeyDown` */}
    {picking && <HomeBackgroundPicker onClose={() => setPicking(false)} />}
    </>
  );
}

const CATEGORY_ART: Record<XmbCategory["id"], PackImage> = {
  profile: "xmbProfile", settings: "xmbSettings", home: "xmbHome", games: "xmbGames",
  consoles: "xmbConsoles", collections: "xmbCollections", friends: "xmbFriends",
};

/** Icône d'une catégorie : celle du pack, sinon le pictogramme d'iBox. */
function CategoryIcon({ category }: { category: XmbCategory }) {
  const art = usePackImage(CATEGORY_ART[category.id]);
  return art ? <img src={art} alt="" decoding="sync" draggable={false} className="size-[3.6rem] object-contain" /> : <Icon name={category.icon} size="3.1rem" />;
}

const ITEM_ART: Record<string, PackImage> = {
  library: "xmbLibrary", search: "xmbSearch", recent: "xmbFolder", favorites: "xmbFolder", "to-consoles": "xmbConsoles",
  control: "xmbWrench", achievements: "xmbTrophy", customize: "xmbTheme", background: "xmbTheme", platforms: "xmbConsole",
  "open-friends": "xmbFriends", community: "xmbCommunity",
  "settings:inetbox": "xmbNetwork", "settings:display": "xmbTheme", "settings:sound": "xmbSound",
  "settings:controls": "xmbController", "settings:remoteplay": "xmbRemote", "settings:consoles": "xmbConsole",
};

/** Emplacement du pack pour une ligne sans jeu ; une console garde son pictogramme. */
const itemArt = (id: string): PackImage =>
  ITEM_ART[id] ?? (id.startsWith("collection:") ? "xmbFolder" : "xmbWrench");

/** Pictogramme d'une ligne : celui du pack, sinon celui d'iBox. */
function ItemGlyph({ item }: { item: XmbItem }) {
  const art = usePackImage(itemArt(item.id));
  if (art) return <img src={art} alt="" decoding="sync" draggable={false} className="size-[3.4rem] object-contain" />;
  return <span style={item.color ? { color: item.color } : undefined}><Icon name={item.icon ?? "folder"} size="2.7rem" /></span>;
}

/** Image d'une ligne : l'illustration et le logo du jeu, sinon sa jaquette ; un pictogramme pour le reste. */
function ItemIcon({ item }: { item: XmbItem }) {
  const g = item.game;
  return (
    <span className="ibox-xmb-icon" aria-hidden>
      {g && hasMedia(g, "hero") ? (
        <span className="ibox-xmb-wide">
          <GameHero game={g} decoding="sync" className="absolute inset-0 size-full" />
          <GameLogo game={g} decoding="sync" className="absolute inset-[12%] size-[76%]" />
        </span>
      ) : item.cover ? (
        <span className="ibox-xmb-cover"><img src={item.cover} alt="" decoding="sync" draggable={false} className="absolute inset-0 size-full object-cover opacity-55 grayscale-[0.6]" /></span>
      ) : g ? (
        <span className="ibox-xmb-cover"><CoverImage game={g} thumb={320} decoding="sync" sheen={false} rounded="" className="!absolute inset-0 !aspect-auto size-full" /></span>
      ) : item.glyph ? (
        <PlatformGlyph glyph={item.glyph} size="3rem" />
      ) : (
        <ItemGlyph item={item} />
      )}
    </span>
  );
}
