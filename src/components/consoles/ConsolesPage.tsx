import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useReducedMotion } from "motion/react";
import { brandPlatformIds, consoleRows, entryGames, setConsolePlace, splitEntries, useSplit, type SplitEntry } from "@/app/split";
import { brandIndex, CONSOLE_GRID_COLS, currentItem, pickIndex, placeOnBrand, stepConsoles, type ConsoleKey } from "@/app/consoleNav";
import { getPlatform } from "@/domain/platforms";
import type { Platform } from "@/domain/types";
import { useNav } from "@/app/navigation";
import { useLibrary } from "@/services/library";
import { useBack } from "@/input/useInput";
import { input } from "@/input/InputController";
import { sound } from "@/services/sound";
import { ArtworkPicker } from "@/components/assets/ArtworkPicker";
import { ConsoleColumns } from "./ConsoleColumns";
import { ConsoleShowcase } from "./ConsoleShowcase";
import { toShown } from "./SplitConsoles";
import { CUSTOMIZE_CONSOLES, stepLook, type ConsoleTileLook } from "./tileLook";
import { useSettings } from "@/services/settings";

/**
 * Onglet Consoles sur un seul écran, sur toutes les plateformes (Windows, Steam Deck, téléphone,
 * console à un écran, accueil en haut sur la Thor) : la colonne des marques et la grille des
 * consoles à gauche, la carte du logo à droite (docs/ANDROID.md §46, docs/design/consoles-cases.md).
 * Mêmes règles et même place retenue que sur deux écrans. Le fond est celui de l'accueil. A sur une
 * console ouvre sa bibliothèque.
 */
export function ConsolesPage() {
  const games = useLibrary((s) => s.games);
  const entries = useMemo(() => splitEntries("consoles"), [games]);
  const rows = useMemo(() => consoleRows(entries), [entries]);
  const place = useSplit((s) => s.consoles);
  const reduced = useReducedMotion() ?? false;
  const brand = brandIndex(rows, place);
  const row = rows[brand];
  const item = currentItem(rows, place);
  const column = row?.direct ? "brands" : place.column;
  const shown = useMemo(() => toShown(rows, place), [rows, place]);
  const [picking, setPicking] = useState<Platform | null>(null);
  // fond des cases (§46.8) : crayon du panneau ou de la barre du haut ; gauche / droite le changent
  const look = useSettings((s) => s.consoleTiles ?? "auto");
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(false);
  editingRef.current = editing;
  const setLook = (next: ConsoleTileLook) => {
    if (next === useSettings.getState().consoleTiles) return;
    useSettings.getState().set("consoleTiles", next);
    sound.play("move");
  };
  useEffect(() => {
    const open = () => {
      setEditing(true);
      sound.play("open");
      box.current?.focus({ preventScroll: true });
    };
    window.addEventListener(CUSTOMIZE_CONSOLES, open);
    return () => window.removeEventListener(CUSTOMIZE_CONSOLES, open);
  }, []);

  // la page remplit la hauteur sous la barre (pas de défilement de page : les colonnes défilent)
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  // format de l'écran (docs/ANDROID.md §46.9) : 4:3 (RG405M…) sans la carte ; petit écran (RP4…) serré
  const [format, setFormat] = useState<"wide" | "small" | "narrow">("wide");
  // 4:3 sans la carte : la grille a toute la largeur, une colonne de plus
  const cols = format === "narrow" ? CONSOLE_GRID_COLS + 1 : CONSOLE_GRID_COLS;
  useLayoutEffect(() => {
    const fit = () => {
      const el = box.current;
      if (!el) return;
      const h = Math.max(220, window.innerHeight - el.getBoundingClientRect().top - 10);
      setHeight(h);
      const w = el.getBoundingClientRect().width;
      setFormat(w / window.innerHeight < 1.55 ? "narrow" : window.innerHeight < 430 ? "small" : "wide");
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const open = (target: SplitEntry | undefined) => {
    if (!target) return sound.play("error");
    if (target.kind === "platforms") {
      sound.play("enter");
      return useNav.getState().go({ name: "platforms" });
    }
    if (target.platformId && entryGames(target).length) {
      sound.play("open");
      // au retour, la croix revient sur l'onglet (pas sur une case « platform:… » absente d'ici :
      // les flèches faisaient défiler la page au lieu de bouger dans les consoles)
      return useNav.getState().go({ name: "library", platformId: target.platformId }, "consoles-columns");
    }
    sound.play("error");
  };

  const press = (key: ConsoleKey): boolean => {
    if (editingRef.current) {
      const now = useSettings.getState().consoleTiles ?? "auto";
      if (key === "left" || key === "right") {
        const next = stepLook(now, key === "left" ? -1 : 1);
        if (next === now) sound.play("limit");
        else setLook(next);
      } else if (key === "accept" || key === "back") {
        setEditing(false);
        sound.play("back");
      } else sound.play("limit");
      return true;
    }
    const step = stepConsoles(rows, useSplit.getState().consoles, key, cols);
    if (step.type === "pass") return false;
    // tout en haut des marques ou de la grille : la croix remonte aux onglets, comme ailleurs dans iBox
    if (step.type === "limit" && key === "up" && input.move("up")) return true;
    if (step.type === "limit") sound.play("limit");
    else if (step.type === "move") {
      setConsolePlace(step.place, entries);
      sound.play(step.sound);
    } else open(currentItem(rows, useSplit.getState().consoles));
    return true;
  };

  // B : des consoles aux marques ; dans les marques, le retour habituel
  useBack(() => (editingRef.current || (useSplit.getState().consoles.column === "consoles" && !row?.direct)) && press("back") ? "quiet" : false);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const key = ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "accept" } as const)[e.key as "Enter"];
    if (!key) return;
    e.preventDefault();
    press(key);
  };

  const items = row && !row.direct ? row.items : [];
  // une marque : ses consoles en dossier, les plus fournies d'abord
  const brands = useMemo(() => rows.map((r) => ({
    name: r.name,
    consoles: r.direct ? 0 : r.items.length,
    games: r.items.reduce((t, e) => t + entryGames(e).length, 0),
    direct: r.direct,
    platformIds: r.direct ? undefined : brandPlatformIds(r.items),
  })), [rows]);
  const pick = pickIndex(rows, place);

  return (
    <div
      ref={box}
      tabIndex={-1}
      data-focusable
      data-autofocus
      data-nav-capture="xy"
      data-focus-id="consoles-columns"
      aria-label={item ? `${item.label} : ${item.sub}` : "Consoles"}
      onKeyDown={onKey}
      data-format={format}
      className={`ibx-cs-page grid outline-none ${format === "narrow" ? "grid-cols-[minmax(0,1fr)] px-1 pt-1" : format === "small" ? "grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)] gap-2 px-1 pt-1" : "grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)] gap-4 px-2 pt-2"}`}
      style={{ height: height ?? undefined }}
    >
      <div className="flex min-h-0">
        <ConsoleColumns
          brands={brands}
          brand={brand}
          column={column}
          items={items.map((e) => {
            const n = entryGames(e).length;
            return { key: e.key, label: e.label, short: e.platformId ? getPlatform(e.platformId)?.shortName : undefined, sub: e.sub, count: n, color: e.color, platformId: e.platformId, empty: !n };
          })}
          title={format === "narrow"}
          logos
          cols={cols}
          pick={pick}
          reduced={reduced}
          look={look}
          editing={editing}
          onEdit={() => {
            sound.play(editing ? "back" : "open");
            setEditing(!editing);
          }}
          onLook={setLook}
          onBrand={(i) => {
            if (rows[i]?.direct && i === brand) return open(rows[i].items[0]);
            setConsolePlace(placeOnBrand(rows, useSplit.getState().consoles, i), entries);
            sound.play("move");
          }}
          onItem={(i) => {
            if (i === pick && column === "consoles") return open(items[i]);
            const now = useSplit.getState().consoles;
            setConsolePlace({ ...now, column: "consoles", brand, picks: { ...now.picks, [row.name]: i } }, entries);
            sound.play("move");
          }}
        />
      </div>
      {format !== "narrow" && <ConsoleShowcase
        shown={shown}
        column={column}
        reduced={reduced}
        compact
        onOpen={() => open(item)}
        onEditLogo={(id) => {
          const p = getPlatform(id);
          if (!p) return;
          sound.play("open");
          setPicking(p);
        }}
      />}
      {picking && <ArtworkPicker platform={picking} slot="platform_logo" onClose={() => setPicking(null)} />}
    </div>
  );
}
