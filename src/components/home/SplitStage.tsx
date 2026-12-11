import { useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { ShortcutArt } from "./ShortcutTile";
import { shortcutLabel } from "@/services/homeShortcuts";
import type { Tile } from "@/services/homeTiles";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { SPRING, TWEEN } from "@/motion/tokens";
import type { HomeTab } from "@/app/homeTab";
import { focusAmbientGame, showAmbientArt, useScreenActive, useShell } from "@/app/shellState";
import { activateSplit, entryGames, isSingleEntry, leaveShelf, showsShelfOnMenu, moreSplit, moveInGrid, searchEntry, splitEntries, useSplit, SPLIT_MENU, SPLIT_SHELF, type SplitEntry } from "@/app/split";
import { useLibrary } from "@/services/library";
import { useSettings } from "@/services/settings";
import { useCollections } from "@/services/extras";
import { EmptyCollection, editCollectionGames, useCollectionLook } from "@/components/extras/CollectionsRow";
import { getPlatform } from "@/domain/platforms";
import { consoleInfo } from "@/domain/platformCatalog";
import { SplitConsoles } from "@/components/consoles/SplitConsoles";
import { LogoPlate } from "@/components/consoles/ConsoleShowcase";
import { cardKeyDown } from "@/components/game/GameCard";
import { GameJacket } from "@/components/home/Jacket3D";
import { JacketStageLayer, ShelfView } from "@/three/lazy";
import { JacketStageContext } from "@/three/jacketStage";
import { useNav } from "@/app/navigation";
import { useMediaUrl } from "@/art/useMediaUrl";
import { playTime } from "@/components/second/model";
import { useBack } from "@/input/useInput";
import { sound } from "@/services/sound";
import { pushKeyToBottom } from "@/services/secondScreen";

/**
 * Écran du haut quand l'accueil est en bas (AYN Thor, `app/split.ts`) : les jeux de ce qui est
 * choisi en bas, en grand. Tant que la croix est au menu, elle arrive au curseur (ce bloc, qui garde
 * le focus et ne montre rien). Onglet Accueil : les touches partent à la vraie grille de l'accueil du
 * bas (`components/second/BottomHome.tsx`, §34), qui annonce en retour la case et le jeu choisis.
 * Consoles : deux colonnes en bas, le logo de la console ici (`SplitConsoles`, §46).
 */
export function SplitStage({ tab }: { tab: HomeTab }) {
  return tab === "consoles" ? <SplitConsoles /> : <SplitStageHome tab={tab} />;
}

function SplitStageHome({ tab }: { tab: HomeTab }) {
  const games = useLibrary((s) => s.games);
  const layout = useSettings((s) => s.homeLayout);
  const favorites = useSettings((s) => s.favorites);
  const collections = useCollections((s) => s.list);
  const entries = useMemo(() => splitEntries(tab), [tab, games, layout, favorites, collections]);
  const sel = useSplit((s) => Math.max(0, Math.min(entries.length - 1, s.sel[tab] ?? 0)));
  const focus = useSplit((s) => s.focus);
  // accueil du bas (§43) : étagère ouverte en haut (collection, Ma collection, console, résultats),
  // et recherche menée en bas, dont les jeux trouvés s'affichent ici au fur et à mesure
  const opened = useSplit((s) => (s.focus === "shelf" ? s.open : null));
  const query = useSplit((s) => (tab === "home" ? s.search : null));
  const searching = useMemo(() => searchEntry(query), [query, games]);
  const entry = opened?.entry ?? searching ?? entries[sel];
  // mêmes jeux, même liste : une case rouverte (A sur Ma collection, toucher en bas, retour) ne
  // rebâtit pas l'étagère (nouvelles rangées, jaquettes relues), §43.20
  const freshGames = useMemo(() => entryGames(entry), [entry, games, favorites, collections]);
  const keptGames = useRef(freshGames);
  if (freshGames !== keptGames.current && (freshGames.length !== keptGames.current.length || freshGames.some((g, i) => g !== keptGames.current[i]))) keptGames.current = freshGames;
  const shelfGames = keptGames.current;
  const ambient = useShell((s) => s.ambientGame);
  // accueil du bas : un jeu choisi dans une rangée (Ajoutés récemment, Favoris…) est montré seul
  const pickedId = useSplit((s) => (tab === "home" && !opened && !searching ? s.picked : null));
  const picked = useMemo(() => (pickedId ? games.find((g) => g.id === pickedId) : undefined), [pickedId, games]);
  const hero = picked ?? (focus === "shelf" && ambient && shelfGames.some((g) => g.id === ambient.id) ? ambient : shelfGames[0]);
  // case Console de l'accueil, au menu : le logo de la console plutôt que le premier jeu
  const consoleId = entry?.kind === "console" && focus === "menu" ? entry.platformId : undefined;
  const consolePlatform = consoleId ? getPlatform(consoleId) : undefined;

  const cursor = useRef<HTMLDivElement>(null);
  const shelfBox = useRef<HTMLDivElement>(null);

  // au menu, l'arrière-plan suit le premier jeu de la case (sur l'étagère, la jaquette visée) ;
  // pas sous une fiche : son fond est celui de son jeu (retour de partie, §43.11)
  const active = useScreenActive();
  useEffect(() => {
    // une étagère montrée : c'est elle qui donne le fond (sa jaquette du milieu), §43.20
    if (shelfShown) return;
    if (focus === "menu" && active && !useShell.getState().ambientStage) focusAmbientGame(consoleId ? null : (shelfGames[0] ?? null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, shelfGames, consoleId, active]);

  // une console : le fond prend ses couleurs (halo de `Backdrop`), rendues en la quittant
  useEffect(() => {
    if (!consolePlatform) return;
    const before = useShell.getState().ambientPlatform;
    useShell.setState({ ambientPlatform: consolePlatform });
    return () => useShell.setState({ ambientPlatform: before });
  }, [consolePlatform]);


  // un autre onglet (LB / RB en haut, ou toucher en bas) : retour au menu
  useEffect(() => {
    useSplit.setState({ focus: "menu" });
    cursor.current?.focus({ preventScroll: true });
  }, [tab]);

  useEffect(() => {
    const toMenu = () => requestAnimationFrame(() => cursor.current?.focus({ preventScroll: true }));
    // l'étagère 3D se charge à part (`three/lazy`) : on lui passe la croix dès qu'elle est là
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

  // B sur l'étagère : la croix revient au menu du bas. Accueil du bas en personnalisation ou avec
  // une fenêtre ouverte : B y va (fermer, Terminé)
  // (la croix en haut d'abord : une recherche ouverte en bas attend son retour)
  const backToMenu = () => {
    leaveShelf();
    sound.play("back");
    requestAnimationFrame(() => cursor.current?.focus({ preventScroll: true }));
  };
  useBack(() => {
    const { remote, focus: now } = useSplit.getState();
    if (now === "shelf") {
      leaveShelf();
      cursor.current?.focus({ preventScroll: true });
      // collection vide : le menu revient au rendu suivant
      requestAnimationFrame(() => cursor.current?.focus({ preventScroll: true }));
      return true;
    }
    if (tab === "home" && (remote.editing || remote.open)) {
      pushKeyToBottom("Escape");
      return "quiet";
    }
    return false;
  });

  const onCursorKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // accueil du bas : la vraie grille se parcourt en bas, avec son propre moteur de navigation
    if (tab === "home" && BOTTOM_KEYS.has(e.key)) {
      e.preventDefault();
      pushKeyToBottom(e.key);
      return;
    }
    const dir = ({ ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" } as const)[e.key as "ArrowLeft"];
    if (dir) {
      e.preventDefault();
      const next = moveInGrid(sel, entries.length, dir);
      if (next === sel) return sound.play("limit");
      useSplit.setState((s) => ({ sel: { ...s.sel, [tab]: next } }));
      sound.play("move");
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (useSplit.getState().editing) return;
      sound.play(activateSplit(tab, sel) ? "open" : "error");
    }
  };

  const platform = hero ? getPlatform(hero.platformId) : undefined;
  const logo = useMediaUrl(hero, "logo");
  // un seul jeu trouvé par la recherche : montré comme une case Jeu (son boîtier, sa fiche)
  const single = isSingleEntry(entry) || !!picked || (entry?.kind === "search" && shelfGames.length === 1);
  const onShelf = focus === "shelf" && !isSingleEntry(entry) && !picked && shelfGames.length > 0;
  // une étagère montrée en haut (Ma collection, une collection, une recherche) : vivante et libre
  const shelfShown = !consoleId && showsShelfOnMenu(entry, shelfGames.length, !!picked);
  // collection vide ouverte avec A ou un toucher : ses boutons à la place de l'étagère (§43.16)
  // collection choisie : son logo à la place de son nom, son image de fond sur tout l'écran (§43.24)
  const collection = entry?.kind === "collection" ? collections.find((c) => c.id === entry.collectionId) : undefined;
  const look = useCollectionLook(collection, shelfGames);
  useEffect(() => {
    showAmbientArt(active ? look.hero : null);
  }, [look.hero, active]);
  useEffect(() => () => showAmbientArt(null), []);
  const emptyCollection = focus === "shelf" && entry?.kind === "collection" && !shelfGames.length
    ? useCollections.getState().list.find((c) => c.id === entry.collectionId)
    : undefined;
  // des jeux viennent d'y être ajoutés : l'étagère prend la place des boutons, avec la croix
  const wasEmpty = useRef(false);
  useEffect(() => {
    if (wasEmpty.current && !emptyCollection && onShelf) window.dispatchEvent(new CustomEvent(SPLIT_SHELF));
    wasEmpty.current = !!emptyCollection;
  }, [emptyCollection, onShelf]);
  const reduced = useReducedMotion() ?? false;
  const favorite = useSettings((s) => (hero ? s.favorites.includes(hero.id) : false));

  // au menu, la croix va au menu du bas ; X joue le jeu montré, Y le met en favori (comme une jaquette)
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // accueil du bas en personnalisation, ou avec une fenêtre ouverte (clavier de la manette,
    // éditeur) : toutes ses touches y vont (saisir, effacer, espace, majuscules, taille, retirer)
    // (B et Échap passent par `useBack`, plus haut : relayés ici aussi, ils partiraient deux fois)
    const remote = useSplit.getState().remote;
    if (tab === "home" && (remote.editing || remote.open) && e.key.length >= 1 && !TAB_KEYS.has(e.key) && e.key !== "Escape" && e.key !== "Backspace") {
      e.preventDefault();
      pushKeyToBottom(e.key);
      return;
    }
    // application ou raccourci : Y propose ses autres choix (Paramètres : Wi-Fi, Bluetooth…)
    if (entry?.kind === "shortcut" && e.key.toLowerCase() === "f") {
      e.preventDefault();
      sound.play(moreSplit(tab, sel) ? "open" : "limit");
      return;
    }
    if (hero && (e.key.toLowerCase() === "x" || e.key.toLowerCase() === "f")) return cardKeyDown(e, hero, favorite);
    onCursorKey(e);
  };

  return (
    // le fond de l'accueil choisi pour cet écran passe dessous (`Backdrop`, §43). Un jeu seul : son vrai boîtier 3D
    // (`GameJacket`, la scène partagée de l'accueil) ; une collection : l'étagère 3D de la vitrine,
    // puis avec A l'étagère de la bibliothèque (navigable, retournement, X pour jouer, vol vers la fiche)
    <JacketStageContext.Provider value>
      <div className="relative flex h-full flex-col" style={{ color: "#fff" }}>
        {/* vitrine 3D de la case (Ma collection, une collection, une recherche), puis la même étagère
            pilotée après A : déjà là, elle prend la main sans se recharger ni rejouer son arrivée
            (§43.14) ; gardée montée d'une case à l'autre (un seul contexte WebGL) */}
        {entry && (onShelf || shelfShown) && (
          // toujours la vraie étagère, même cadre et même caméra que la croix y soit ou non : A, un
          // toucher ou Haut depuis le bas lui donnent seulement la main (§43.20)
          <motion.div
            ref={shelfBox}
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={TWEEN.fast}
            className="absolute inset-0"
            onPointerDownCapture={() => {
              if (useSplit.getState().focus !== "shelf") useSplit.setState({ focus: "shelf" });
            }}
          >
            <ShelfView
              idle={!onShelf}
              bare
              games={shelfGames}
              // Ma collection : une rangée par console (comme la bibliothèque) ; sinon une seule rangée
              mixed={entry.kind !== "showcase"}
              reduced={reduced}
              // recherche : la rangée part du jeu le plus proche de ce qui est tapé
              returnGameId={entry.kind === "search" ? shelfGames[0]?.id : undefined}
              // LB / RB sur la fiche : les jeux de cette étagère, dans son ordre ; au retour, la croix
              // revient sur l'étagère, au boîtier du jeu
              // A deux fois depuis l'étagère : la fiche, puis le jeu (la fiche s'ouvre sur « Jouer »)
              onOpen={(g) => {
                useNav.getState().go({ name: "game", gameId: g.id, siblings: shelfGames.map((x) => x.id) }, "shelf");
                focusPlayOnSheet();
              }}
              // bas sous la dernière rangée : la main revient au menu du bas, comme B
              onExitDown={backToMenu}
            />
          </motion.div>
        )}
        {emptyCollection && (
          <div ref={shelfBox} className="absolute inset-0">
            <EmptyCollection collection={emptyCollection} light onAddGames={() => editCollectionGames(emptyCollection.id)} />
          </div>
        )}
        {!emptyCollection && (
          // la croix au menu du bas : ce point reçoit ses touches (relayées en bas). Étagère montrée :
          // transparent au doigt ; croix sur l'étagère : le nom de la case reste, sans rien de saisissable
          <div
            ref={cursor}
            {...(onShelf ? {} : { tabIndex: -1, "data-focusable": true, "data-autofocus": true, "data-nav-capture": "xy", onKeyDown: onKey })}
            aria-label={entry ? `${entry.label} : ${entry.sub}` : "Menu de l'écran du bas"}
            onFocus={() => useSplit.setState({ focus: "menu" })}
            className={`relative min-h-0 flex-1 outline-none ${onShelf || shelfShown ? "pointer-events-none" : ""}`}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                // (une étagère : son nom seulement, qui ne bouge pas quand la jaquette visée change)
                key={(entry?.key ?? "none") + (single ? hero?.id ?? "" : "")}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: TWEEN.exit }}
                transition={SPRING.smooth}
                className="pointer-events-none absolute inset-0 flex flex-col px-[3.5%] pb-[2%]"
              >
                {entry?.kind === "shortcut" && entry.shortcut ? (
                  <ShortcutHero tile={entry.shortcut} />
                ) : consolePlatform ? (
                  <ConsoleHero platformId={consolePlatform.id} name={consolePlatform.name} count={shelfGames.length} />
                ) : hero && single ? (
                  <div className="flex min-h-0 flex-1 items-center gap-[5%] pl-[2%]">
                    {/* le boîtier du jeu, en grand : il tourne doucement et vole vers la fiche avec A */}
                    <div className="h-[86%] w-[34%] shrink-0" style={{ containerType: "size" }}>
                      <GameJacket game={hero} />
                    </div>
                    <div className="min-w-0 flex-1 [filter:drop-shadow(0_3px_10px_rgba(0,0,0,0.55))]">
                      {logo ? (
                        <img src={logo} alt="" draggable={false} className="max-h-[9rem] max-w-[min(90%,28rem)] object-contain" />
                      ) : (
                        <h2 className="line-clamp-2 font-display text-[2.6rem] leading-tight font-bold" data-raw>{hero.title}</h2>
                      )}
                      <div className="mt-3 text-[0.95rem] font-bold tracking-wide uppercase opacity-90" data-raw>
                        {[platform?.name, hero.year].filter(Boolean).join(" · ")}
                      </div>
                      {hero.description && <p className="mt-1 line-clamp-3 max-w-[44ch] text-[1rem] opacity-90" data-raw>{hero.description}</p>}
                      <div className="mt-2 text-[0.9rem] font-bold opacity-90">Temps de jeu : {playTime(hero.playSeconds)}</div>
                    </div>
                  </div>
                ) : (
                  <div className="min-h-0 flex-1" />
                )}
                <div className="flex items-end justify-between gap-6 [filter:drop-shadow(0_2px_8px_rgba(0,0,0,0.6))]">
                  <div className="min-w-0">
                    {look.hasLogo ? (
                      // logo encore en lecture : sa place, sans le nom qui sauterait juste après
                      look.logo ? <img src={look.logo} alt={entry?.label} draggable={false} className="mb-1 max-h-[4.5rem] max-w-[min(60vw,22rem)] object-contain object-left" /> : <div className="h-[4.5rem]" aria-label={entry?.label} />
                    ) : (
                      <div className="truncate font-display text-[1.5rem] leading-tight font-bold" data-raw={entry && RAW_LABELS.has(entry.kind) ? true : undefined}>{entry?.label ?? "Votre accueil est vide."}</div>
                    )}
                    {entry && <div className="text-[0.95rem] font-bold opacity-85" data-raw={entry.kind === "game" || entry.kind === "lastPlayed" ? true : undefined}>{entry.sub}</div>}
                  </div>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        )}
        {/* boîtiers 3D (`GameJacket`) : la scène partagée de l'accueil, par-dessus */}
        <div data-jacket-wrap aria-hidden className="pointer-events-none absolute inset-0 z-20">
          <JacketStageLayer />
        </div>
      </div>
    </JacketStageContext.Provider>
  );
}

/** Noms venus des données (jeu, collection, ami, texte tapé) : jamais traduits. */
const RAW_LABELS = new Set<SplitEntry["kind"]>(["game", "lastPlayed", "collection", "search", "friend", "raGame"]);

/**
 * Fiche ouverte depuis l'étagère du haut : la croix part sur « Jouer » (A, puis A, lance le jeu),
 * pas sur le boîtier 3D, premier `data-autofocus` de la fiche (et son chargement avant lui). On
 * attend que le bouton existe, sans reprendre la main si le joueur a déjà bougé ailleurs.
 */
function focusPlayOnSheet() {
  let tries = 90;
  const step = () => {
    const now = document.activeElement as HTMLElement | null;
    const waiting = !now || now === document.body || !!now.closest("[data-viewer], [role='status'], [data-focus-id='shelf']");
    if (!waiting) return;
    const play = Array.from(document.querySelectorAll<HTMLButtonElement>("button[data-autofocus]")).find(
      (b) => !b.disabled && b.offsetParent !== null && !b.closest("[inert], [aria-hidden='true']"),
    );
    if (play) play.focus({ preventScroll: true });
    else if (--tries > 0) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Touches de la manette rejouées dans l'accueil du bas (croix, A). */
const BOTTOM_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter", "PageUp", "PageDown", "Home", "End"]);
/** LB / RB : onglets, toujours tenus en haut. */
const TAB_KEYS = new Set(["q", "Q", "e", "E"]);

/** Case Application ou Système au menu : son bonbon en grand et son nom (l'icône dit ce qu'elle ouvre, §43.15). */
function ShortcutHero({ tile }: { tile: Pick<Tile, "type" | "config"> }) {
  return (
    <div className="flex min-h-0 flex-1 items-center gap-[5%] pl-[4%]">
      <div className="grid h-[62%] aspect-square shrink-0 place-items-center [container-type:size] [filter:drop-shadow(0_14px_22px_rgba(0,0,0,0.45))]">
        <ShortcutArt tile={tile} size="min(100cqw, 100cqh)" />
      </div>
      <div className="min-w-0 flex-1 [filter:drop-shadow(0_3px_10px_rgba(0,0,0,0.55))]">
        <h2 className="line-clamp-2 font-display text-[2.6rem] leading-tight font-bold" data-raw={tile.type === "app" || undefined}>{shortcutLabel(tile)}</h2>
      </div>
    </div>
  );
}

/** Case Console de l'accueil au menu : le logo de la console sur sa plaque de verre (§46), son fabricant et son année. */
function ConsoleHero({ platformId, name, count }: { platformId: string; name: string; count: number }) {
  const info = consoleInfo(platformId);
  return (
    <div className="flex min-h-0 flex-1 items-center gap-[5%] pl-[2%]">
      <div className="flex w-[44%] shrink-0 justify-center [&_.ibx-cs-plate]:w-full [&_.ibx-cs-plate]:mb-0">
        <LogoPlate platformId={platformId} name={name} />
      </div>
      <div className="min-w-0 flex-1 [filter:drop-shadow(0_3px_10px_rgba(0,0,0,0.55))]">
        <h2 className="line-clamp-2 font-display text-[2.6rem] leading-tight font-bold" data-raw>{name}</h2>
        {info && (
          <div className="mt-3 text-[0.95rem] font-bold tracking-wide uppercase opacity-90" data-raw>
            {[info.manufacturer, info.year].join(" · ")}
          </div>
        )}
        <div className="mt-2 text-[0.9rem] font-bold opacity-90">{count === 1 ? "1 jeu" : `${count} jeux`}</div>
      </div>
    </div>
  );
}
