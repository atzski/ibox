import { useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { motion, useReducedMotion } from "motion/react";
import { TWEEN } from "@/motion/tokens";
import { focusAmbientGame, useShell } from "@/app/shellState";
import { activateSplit, brandPlatformIds, consoleRows, entryGames, splitEntries, stepSplitConsoles, useSplit, SPLIT_MENU, SPLIT_SHELF, type SplitEntry } from "@/app/split";
import { brandIndex, currentItem, shown as shownOf, type ConsoleKey, type ConsoleRow } from "@/app/consoleNav";
import { useLibrary } from "@/services/library";
import { useNav } from "@/app/navigation";
import { useBack } from "@/input/useInput";
import { sound } from "@/services/sound";
import { ShelfView } from "@/three/lazy";
import { ConsoleShowcase, type Shown } from "./ConsoleShowcase";

/**
 * Écran du haut, onglet Consoles, deux écrans (docs/ANDROID.md §46) : les colonnes sont en bas, la
 * croix arrive ici (curseur invisible `data-nav-capture="xy"`) et les pilote. Haut / bas : marque
 * ou console ; droite ou A : entrer dans les consoles de la marque ; gauche ou B : revenir aux
 * marques ; A sur une console : ses jeux sur l'étagère (B y revient). Le fond est celui de
 * l'accueil (docs/design/consoles-cases.md).
 */
export function SplitConsoles() {
  const games = useLibrary((s) => s.games);
  const entries = useMemo(() => splitEntries("consoles"), [games]);
  const rows = useMemo(() => consoleRows(entries), [entries]);
  const place = useSplit((s) => s.consoles);
  const focus = useSplit((s) => s.focus);
  const reduced = useReducedMotion() ?? false;
  const item = currentItem(rows, place);
  const shelfGames = useMemo(() => entryGames(item), [item]);
  const onShelf = focus === "shelf" && item?.kind === "console" && shelfGames.length > 0;
  const row = rows[brandIndex(rows, place)];
  const shown = useMemo(() => toShown(rows, place), [rows, place]);
  const column = row?.direct ? "brands" : place.column;

  const cursor = useRef<HTMLDivElement>(null);
  const shelfBox = useRef<HTMLDivElement>(null);

  // le fond de l'accueil, tel quel : ni illustration de jeu, ni teinte propre à l'onglet. Sur
  // l'étagère, comme dans l'accueil, le fond suit la jaquette visée (`ShelfView` sans fond à elle)
  useEffect(() => {
    useShell.setState({ splitArt: null });
    if (!onShelf) focusAmbientGame(null);
  }, [onShelf]);

  // arrivée sur l'onglet : la croix au menu, la case choisie suit la place retenue
  useEffect(() => {
    useSplit.setState({ focus: "menu" });
    if (item) useSplit.setState((s) => ({ sel: { ...s.sel, consoles: Math.max(0, entries.indexOf(item)) } }));
    cursor.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const toMenu = () => requestAnimationFrame(() => cursor.current?.focus({ preventScroll: true }));
    const toShelf = () => {
      let tries = 0;
      const step = () => {
        const el = shelfBox.current?.querySelector<HTMLElement>("[data-autofocus]");
        if (el) el.focus({ preventScroll: true });
        else if (++tries < 120) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    window.addEventListener(SPLIT_MENU, toMenu);
    window.addEventListener(SPLIT_SHELF, toShelf);
    return () => {
      window.removeEventListener(SPLIT_MENU, toMenu);
      window.removeEventListener(SPLIT_SHELF, toShelf);
    };
  }, []);

  const press = (key: ConsoleKey): boolean => {
    const cue = stepSplitConsoles(key);
    if (cue === null) return false;
    sound.play(cue);
    return true;
  };

  // B : de l'étagère aux colonnes, puis des consoles aux marques ; dans les marques, le retour habituel
  useBack(() => {
    if (useSplit.getState().focus === "shelf") {
      useSplit.setState({ focus: "menu" });
      cursor.current?.focus({ preventScroll: true });
      return true;
    }
    const cue = stepSplitConsoles("back");
    if (cue === null) return false;
    return true;
  });

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const key = ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "accept" } as const)[e.key as "Enter"];
    if (!key) return;
    e.preventDefault();
    press(key);
  };

  return (
    <div className="relative flex h-full flex-col" data-split-consoles>
      {onShelf ? (
        // sans fond propre (`bare`) : le fond de l'écran passe dessous, jusque sous la barre du haut
        <motion.div
          key={`shelf:${item?.key}`}
          initial={reduced ? false : { opacity: 0, scale: 0.985 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={TWEEN.fast}
          ref={shelfBox}
          className="relative min-h-0 flex-1"
        >
          <ShelfView
            bare
            games={shelfGames}
            mixed
            reduced={reduced}
            onOpen={(g) => useNav.getState().go({ name: "game", gameId: g.id, siblings: shelfGames.map((x) => x.id) }, "shelf")}
            onExitDown={() => {
              useSplit.setState({ focus: "menu" });
              sound.play("back");
              requestAnimationFrame(() => cursor.current?.focus({ preventScroll: true }));
            }}
          />
        </motion.div>
      ) : (
        <div
          ref={cursor}
          tabIndex={-1}
          data-focusable
          data-autofocus
          data-nav-capture="xy"
          aria-label={item ? `${item.label} : ${item.sub}` : "Consoles"}
          onKeyDown={onKey}
          onFocus={() => useSplit.setState({ focus: "menu" })}
          className="relative min-h-0 flex-1 outline-none"
        >
          <ConsoleShowcase
            shown={shown}
            column={column}
            reduced={reduced}
            onOpen={() => {
              if (!item) return;
              sound.play(activateSplit("consoles", entries.indexOf(item)) ? "open" : "error");
            }}
          />
        </div>
      )}
    </div>
  );
}

/** Ce que montre l'écran du logo pour la place choisie. */
export function toShown(rows: ConsoleRow<SplitEntry>[], place: Parameters<typeof shownOf>[1]): Shown | null {
  const s = shownOf(rows, place);
  if (!s) return null;
  if (s.kind === "item") {
    if (s.item.kind === "platforms") return { kind: "platforms" };
    if (s.item.platformId) return { kind: "console", platformId: s.item.platformId, games: entryGames(s.item).length };
    return null;
  }
  return {
    kind: "brand",
    name: s.row.name,
    platformIds: brandPlatformIds(s.row.items),
    games: s.row.items.reduce((n, e) => n + entryGames(e).length, 0),
  };
}
