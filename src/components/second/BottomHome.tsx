import { useEffect, useRef, useState } from "react";
import { HomeGrid, ORDER_FAVORITES } from "@/components/home/HomeTiles";
import { useHomeRenderTile } from "@/screens/HomeScreen";
import { CollectionsHost, GamesOrderModal } from "@/components/extras/CollectionsRow";
import { ShortcutHost } from "@/components/home/ShortcutTile";
import { FolderBrowserHost } from "@/components/android/FolderBrowser";
import { PadKeyboard } from "@/components/shell/PadKeyboard";
import { JacketStageLayer } from "@/three/lazy";
import { JacketStageContext } from "@/three/jacketStage";
import { useNav, type Route } from "@/app/navigation";
import { useLibrary } from "@/services/library";
import { useLauncher } from "@/services/launcher";
import { useSettings } from "@/services/settings";
import { useCollections, useCollectionStyles } from "@/services/extras";
import { loadPlatform } from "@/services/platform";
import { artApi, usePlatformArtStore } from "@/services/platformArt";
import { input } from "@/input/InputController";
import { markedTile, remoteSend, reportLayer, resetRemoteReports, trackRemoteFocus } from "./remote";
import type { SecondRevs, ShelfTarget } from "./model";

/**
 * Accueil de l'écran du bas (deux écrans, accueil en bas, docs/ANDROID.md §34) : la vraie grille de
 * l'accueil d'iBox (`HomeGrid`, mêmes cases que l'écran du haut d'un seul écran : vitrine 3D ou
 * étagères, Lancé récemment, rangées de jaquettes, cases Jeu, Console, Média…), son fond et sa
 * personnalisation complète, à l'échelle du petit écran. Les pages et les parties s'ouvrent en haut
 * (`remote.ts`), la base reste en haut.
 *
 * Le haut montre, le bas pilote (§43) : une collection, Ma collection ou une console ouvrent leur
 * étagère 3D sur l'écran du haut, et cet accueil reste là pour passer de l'une à l'autre.
 */

/** Ouvre en haut l'étagère d'une case ; la croix y passe. */
function openOnTop(target: ShelfTarget) {
  remoteSend({ type: "split", action: "open", target, from: markedTile() });
}

let booted: Promise<void> | null = null;
/** Réglages relus depuis le stockage partagé : ce n'est pas un changement fait ici. */
let rehydrating = false;

async function rehydrateSettings() {
  rehydrating = true;
  try {
    await Promise.all([useSettings.persist.rehydrate(), useCollectionStyles.persist.rehydrate()]);
  } finally {
    rehydrating = false;
  }
}

export function boot(): Promise<void> {
  booted ??= (async () => {
    await loadPlatform();
    // ce qui s'ouvre s'ouvre en haut : fiche, bibliothèque, iBox Platforms, partie
    useNav.setState({
      go: (route: Route, focusId?: string) => {
        // Ma collection, une console : leur étagère 3D en haut, plutôt que la page de la bibliothèque
        if (route.name === "library") {
          const platformId = (route as { platformId?: string }).platformId;
          return openOnTop(!platformId || platformId === "all" ? { kind: "all" } : { kind: "console", platformId });
        }
        remoteSend({ type: "nav", op: "go", route: route as Route & { name: string }, focusId });
      },
      home: () => remoteSend({ type: "nav", op: "home" }),
    });
    useLauncher.setState({ play: async (gameId: number, title: string) => remoteSend({ type: "play", dbId: gameId, title }) });
    // réglages et styles changés ici (disposition, favoris, fond…) : relus en haut
    let timer: number | undefined;
    const changed = () => {
      if (rehydrating) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => remoteSend({ type: "sync", what: "settings" }), 150);
    };
    useSettings.subscribe(changed);
    useCollectionStyles.subscribe(changed);
    // la bibliothèque telle qu'en haut, sans ses tâches de fond (boutiques, applications d'Android) :
    // elles tournent déjà en haut ; hors application (aperçu), la bibliothèque de démonstration
    const lib = useLibrary.getState();
    // les images iiDB des consoles (icônes de la rangée Consoles, onglet Consoles) : sans elles, le
    // bas retombait sur les photos et les cartes de couleur. La liste seule : la synchronisation
    // iiDB reste l'affaire du haut
    void artApi.list().then(([rows, links]) => usePlatformArtStore.setState({ rows, links, loaded: true }), () => undefined);
    await Promise.all([lib.native ? lib.reload() : lib.load(), useCollections.getState().load()]);
    useLibrary.setState({ status: "ready" });
  })().catch((e) => {
    booted = null;
    throw e;
  });
  return booted;
}

export default function BottomHome({ revs, editing, onEditingChange, searching = false, away = false, shown = null }: {
  revs: SecondRevs | undefined;
  editing: boolean;
  onEditingChange: (on: boolean) => void;
  /** Recherche ouverte dans la barre du bas : B et Échap y vont. */
  searching?: boolean;
  /** La croix est sur l'étagère du haut : l'accueil se met en retrait, sauf la case montrée en haut. */
  away?: boolean;
  /** Case dont l'étagère est ouverte en haut. */
  shown?: string | null;
}) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    boot().then(() => alive && setReady(true), (e) => {
      console.warn("iBox : accueil du bas", e);
      if (alive) setFailed(true);
    });
    return () => { alive = false; };
  }, []);

  // données changées en haut : relues ici
  const seen = useRef<SecondRevs | undefined>(revs);
  useEffect(() => {
    const before = seen.current;
    seen.current = revs;
    if (!ready || !revs || !before) return;
    if (revs.library !== before.library) void useLibrary.getState().reload();
    if (revs.collections !== before.collections) void useCollections.getState().load();
    if (revs.settings !== before.settings) void rehydrateSettings();
  }, [revs, ready]);

  // manette : touches rejouées ici depuis le haut ; l'élément choisi est marqué et annoncé
  useEffect(() => {
    if (!ready) return;
    resetRemoteReports();
    const detachKeys = input.attachKeyboard();
    const untrack = trackRemoteFocus();
    input.focusInitial();
    // Haut depuis le haut de l'accueil (la croix ne bouge plus) : elle monte sur l'étagère du haut,
    // Bas sous sa dernière rangée ou B la ramènent ici (§43.20)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowUp" || editingRef.current || document.querySelector('[aria-modal="true"]')) return;
      const before = document.activeElement;
      window.setTimeout(() => {
        if (document.activeElement !== before) return;
        if ((document.querySelector(".ibx2-home-scroll")?.scrollTop ?? 0) > 4) return;
        remoteSend({ type: "split", action: "up" });
      }, 0);
    };
    window.addEventListener("keydown", onKey, true);
    return () => { detachKeys(); untrack(); window.removeEventListener("keydown", onKey, true); };
  }, [ready]);
  const editingRef = useRef(editing);
  editingRef.current = editing;

  // personnalisation et fenêtres ouvertes : B et Échap de la manette viennent alors ici
  useEffect(() => {
    if (!ready) return;
    reportLayer(editing, searching);
    const mo = new MutationObserver(() => reportLayer(editing, searching));
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-modal"] });
    return () => mo.disconnect();
  }, [ready, editing, searching]);
  useEffect(() => () => reportLayer(false), []);

  if (failed) return <div className="ibx2-nav-elsewhere"><span className="ibx2-faint">L'accueil n'a pas pu se charger.</span></div>;
  if (!ready) return <div className="ibx2-nav-elsewhere" aria-busy />;
  return <BottomGrid editing={editing} onEditingChange={onEditingChange} away={away && !editing} shown={shown} />;
}

function BottomGrid({ editing, onEditingChange, away, shown }: { editing: boolean; onEditingChange: (on: boolean) => void; away: boolean; shown: string | null }) {
  const { renderTile, favs } = useHomeRenderTile(editing);
  const [orderingFavs, setOrderingFavs] = useState(false);
  useEffect(() => {
    const open = () => setOrderingFavs(true);
    window.addEventListener(ORDER_FAVORITES, open);
    return () => window.removeEventListener(ORDER_FAVORITES, open);
  }, []);
  // la case montrée en haut garde sa lumière et son anneau quand l'accueil se met en retrait
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = root.current;
    if (!host) return;
    host.querySelectorAll("[data-shown]").forEach((el) => el.removeAttribute("data-shown"));
    if (!away || !shown) return;
    const box = Array.from(host.querySelectorAll<HTMLElement>("[data-tile-box]")).find((el) => el.dataset.tileBox === shown);
    box?.setAttribute("data-shown", "");
  }, [away, shown]);
  return (
    <JacketStageContext.Provider value>
      <div ref={root} className={`ibx2-home${away ? " is-away" : ""}`}>
        <div data-nav-root data-nav-main className="ibx2-home-scroll no-scrollbar">
          <CollectionsHost onOpen={(id) => openOnTop({ kind: "collection", id })} />
          <ShortcutHost />
          {orderingFavs && (
            <GamesOrderModal
              title="Ordre des favoris"
              games={favs}
              onClose={() => setOrderingFavs(false)}
              onSave={(ordered) => useSettings.getState().set("favoriteOrder", ordered.map((g) => g.id))}
            />
          )}
          <HomeGrid renderTile={renderTile} editing={editing} onEditingChange={onEditingChange} />
          <div data-jacket-wrap aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-20 h-full">
            <JacketStageLayer />
          </div>
        </div>
        <FolderBrowserHost />
        <PadKeyboard />
      </div>
    </JacketStageContext.Provider>
  );
}
