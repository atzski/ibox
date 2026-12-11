import { useEffect, useRef, useState } from "react";
import { useScreenOptions } from "@/input/options";
import { AnimatePresence, motion } from "motion/react";
import { Icon } from "@/components/ui/Icon";
import { ErrorBoundary, ScreenFallback } from "@/components/shell/ErrorBoundary";
import { input } from "@/input/InputController";
import { isTextField } from "@/input/gamepad";
import { EASE, SPRING, TWEEN } from "@/motion/tokens";
import { requestDraw } from "@/app/draw";
import { sound } from "@/services/sound";
import { useDeviceProfileAttributes } from "@/services/deviceProfile";
import type { ConsolePlace } from "@/components/second/model";
import { contextOf, setConsoleContext } from "./context";
import { runScreenDetail, runScreenTab, useFocusOnShow } from "./focus";
import { Legend, type LegendItem } from "./legend";
import { consoleRouteKey, nextPlace, placeOf, rememberedConsoleFocus, useConsoleNav, useConsoleRoute, type ConsoleRoute } from "./nav";
import { PLACES, useConsoleToast } from "./places";
import { StatusBar } from "./StatusBar";
import { StartMenu } from "./StartMenu";
import { PlaceStub } from "./screens/PlaceStub";
import "./console.css";

/**
 * Interface console d'iBox (Android ; `?console=1` en développement), montée par `App.tsx` à la
 * place des écrans du bureau : mêmes services, mêmes stores, mêmes fenêtres par-dessus (assistant,
 * « Qui joue ? », modales). Conception : docs/ANDROID-INTERFACE.md.
 *
 * Boutons (§2.3) : A choisit ou joue, B revient, X fiche, Y chercher, L1 / R1 voisin ou lieu,
 * Start menu, Select au hasard. La manette arrive ici comme partout dans iBox, en touches
 * synthétiques (`input/gamepad.ts`) : Start = F1, Select = /, Y = f, X = x. La coquille les prend
 * avant le contrôleur du bureau, qui ouvrirait son menu rapide et sa recherche.
 */
export default function ConsoleShell() {
  const route = useConsoleRoute();
  const direction = useConsoleNav((s) => s.direction);
  const place = placeOf(route);
  const [menu, setMenu] = useState(false);
  // écrans et format de l'appareil, posés sur <html> (data-screens, data-form) pour console.css
  useDeviceProfileAttributes();
  const menuRef = useRef(menu);
  menuRef.current = menu;

  useEffect(() => {
    document.documentElement.dataset.console = "on";
    return () => void delete document.documentElement.dataset.console;
  }, []);

  // B : écran précédent, puis l'accueil depuis la racine d'un autre lieu ; jamais de sortie d'iBox
  useEffect(() => input.onBack(() => {
    const nav = useConsoleNav.getState();
    if (nav.back()) return true;
    const top = nav.stack[nav.stack.length - 1];
    if (placeOf(top) === "home") return false;
    nav.place("home");
    return "quiet";
  }), []);

  // L1 / R1 : l'écran s'en sert (console, jeu voisin), sinon lieu suivant
  useEffect(() => input.onTab((delta) => {
    if (runScreenTab(delta)) return;
    const next = nextPlace(placeOf(useConsoleNav.getState().stack.at(-1)!), delta);
    sound.play(PLACES[next].cue);
    useConsoleNav.getState().place(next);
    return "quiet";
  }), []);

  // Y : « Au hasard » (autrefois sur Select) est une option de l'écran
  useScreenOptions(() => [{ id: "draw", label: "Au hasard", icon: "shuffle", run: () => { useConsoleNav.getState().place("library"); requestDraw(); } }]);

  // Start, Select, X et bouton central : la grammaire de la console
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
      if (isTextField(e.target as Element | null) && e.isTrusted) return;
      const open = menuRef.current;
      if (e.key === "F1") {
        if (!open && !input.isMainRoot()) return;
        e.preventDefault();
        sound.play(open ? "close" : "menu");
        setMenu(!open);
        return;
      }
      if (open || !input.isMainRoot()) return;
      const nav = useConsoleNav.getState();
      const go = (p: ConsolePlace) => {
        sound.play(PLACES[p].cue);
        nav.place(p);
      };
      switch (e.key) {
        // Select : la recherche, comme partout dans iBox ; Y (F) laisse passer : options de l'écran
        // (docs/design/touches-manette.md)
        case "/":
          if (placeOf(nav.stack.at(-1)!) === "search") return;
          go("search");
          break;
        case "x":
        case "X":
          if (!runScreenDetail()) return;
          break;
        case "BrowserHome":
          go("home");
          break;
        default:
          return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  // ce que vise la croix : contexte de l'écran du bas
  useEffect(() => setConsoleContext({ kind: "place", place }), [place]);
  const onFocus = (e: React.FocusEvent) => setConsoleContext(contextOf(e.target as Element, place));

  return (
    <>
      <div className="ibx-c-shell" data-nav-root data-nav-main onFocus={onFocus} inert={menu}>
        <StatusBar />
        <main className="ibx-c-main">
          <AnimatePresence mode="wait" custom={direction} initial={false}>
            <motion.div
              key={consoleRouteKey(route)}
              custom={direction}
              variants={screenVariants}
              initial="enter"
              animate="center"
              exit="exit"
              className="ibx-c-screen"
            >
              <ScreenHost route={route} />
            </motion.div>
          </AnimatePresence>
        </main>
        <Legend fallback={FALLBACK_LEGEND[place]} />
        <Toast />
      </div>
      <AnimatePresence>{menu && <StartMenu key="menu" onClose={() => setMenu(false)} />}</AnimatePresence>
    </>
  );
}

/** Légende d'un lieu tant que son écran n'en déclare pas (`useLegend`). */
const FALLBACK_LEGEND: Record<ConsolePlace, LegendItem[]> = {
  // Select cherche, Y ouvre les options (au hasard…), comme dans tout iBox (docs/design/touches-manette.md)
  home: [{ k: "confirm", label: "Choisir" }, { k: "select", label: "Chercher" }, { k: "north", label: "Options" }],
  library: [{ k: "confirm", label: "Jouer" }, { k: ["lb", "rb"], label: "Console" }, { k: "north", label: "Options" }],
  search: [{ k: "confirm", label: "Ouvrir" }, { k: "back", label: "Retour" }],
  settings: [{ k: "confirm", label: "Choisir" }, { k: "back", label: "Retour" }],
};

/** Même idée de profondeur que le bureau (`App.tsx`) : avancer entre par la droite, revenir par la gauche. */
const screenVariants = {
  enter: (dir: number) => (dir < 0 ? { opacity: 0, x: -18, scale: 1.012 } : { opacity: 0, x: 30, scale: 0.988 }),
  center: { opacity: 1, x: 0, scale: 1, transition: { ...SPRING.smooth, opacity: TWEEN.fast } },
  exit: (dir: number) => ({ opacity: 0, x: dir < 0 ? 12 : -16, scale: dir < 0 ? 0.992 : 1.006, transition: { duration: dir < 0 ? 0.09 : 0.12, ease: EASE.in } }),
};

function ScreenHost({ route }: { route: ConsoleRoute }) {
  return (
    <ErrorBoundary where={`console ${route.name}`} fallback={(retry) => <ScreenFallback onRetry={retry} onHome={route.name === "home" ? undefined : () => useConsoleNav.getState().place("home")} />}>
      <Screen route={route} />
      <FocusOnShow route={route} />
    </ErrorBoundary>
  );
}

function FocusOnShow({ route }: { route: ConsoleRoute }) {
  useFocusOnShow(rememberedConsoleFocus(route));
  return null;
}

/**
 * Écrans de la couche : lieux vides au lot 0, remplis par les lots 1 à 5 (docs/ANDROID-INTERFACE.md
 * §4.2). Chaque lot ne change que sa ligne ; les commentaires qui les séparent évitent les conflits
 * de fusion entre lots.
 */
function Screen({ route }: { route: ConsoleRoute }) {
  switch (route.name) {
    // lot 1 : accueil
    case "home": return <PlaceStub place="home" />;
    // lot 1 : bibliothèque
    case "library": return <PlaceStub place="library" />;
    // lot 2 : fiche d'un jeu
    case "game": return <PlaceStub place="library" />;
    // lot 4 : recherche
    case "search": return <PlaceStub place="search" />;
    // lot 5 : réglages
    case "settings": return <PlaceStub place="settings" />;
    // fin des écrans
  }
}

function Toast() {
  const toast = useConsoleToast((s) => s.toast);
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.id}
          className="ibx-c-toast"
          role="status"
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0, transition: SPRING.snappy }}
          exit={{ opacity: 0, y: -6, transition: TWEEN.exit }}
        >
          <Icon name={toast.icon} size="1.2rem" />
          {toast.text}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
