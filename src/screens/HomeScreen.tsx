import { compat } from "@/theme/cssCompat";
import { logUiError } from "@/services/crashLog";
import { EASE, SPRING } from "@/motion/tokens";
import { motion } from "motion/react";
import { CollectionsHost, GamesOrderModal } from "@/components/extras/CollectionsRow";
import { JacketStageLayer, ShelfView } from "@/three/lazy";
import { JacketStageContext } from "@/three/jacketStage";
import { rootRem, useBoxSize } from "@/app/useBoxSize";
import { HomeGrid, ORDER_FAVORITES, RowTile } from "@/components/home/HomeTiles";
import { useScrollRow } from "@/components/home/useScrollRow";
import { ConsolesView } from "@/components/home/ConsolesView";
import { ChannelHome } from "@/components/home/ChannelHome";
import { PadHome } from "@/components/home/PadHome";
import { XmbHome } from "@/components/home/XmbHome";
import { CollectionShowcase } from "@/components/home/CollectionShowcase";
import { useAppTheme } from "@/theme/useAppTheme";
import { playHomeTabSound } from "@/services/themePack";
import { CUSTOMIZE_HOME, HOME_TABS, useHomeTab, usePadView } from "@/app/homeTab";
import { preloadable } from "@/app/preloadable";
import { useCollections } from "@/services/extras";
import type { Tile } from "@/services/homeTiles";
import { WhatsNew } from "@/components/extras/WhatsNew";
import { Suspense, useMemo, useRef, useState, useEffect, type ReactNode } from "react";
import { useAttractMode } from "@/app/attract";
import { useLibrary, countByPlatform, isFavorite, lastPlayed, orderFavorites, recentlyAdded } from "@/services/library";
import { useSettings } from "@/services/settings";
import { useHomeShotCache } from "@/services/community";
import { useNav } from "@/app/navigation";
import { ON_BOTTOM_PAGE } from "@/services/screenBackground";
import { useScreenChrome, focusAmbientGame, useReducedMotion, useScreenActive } from "@/app/shellState";
import { PLATFORMS, requirePlatform } from "@/domain/platforms";
import type { Game } from "@/domain/types";
import { useCommands } from "@/input/commands";
import { relativeDay } from "@/domain/text";
import { themeVars } from "@/theme/platformTheme";
import { useLauncher } from "@/services/launcher";
import { usePlayState } from "@/components/library/PlayControls";
import { CoverImage } from "@/components/game/CoverImage";
import { getArtUrl } from "@/art/covers";
import { useMediaUrl } from "@/art/useMediaUrl";
import { ConsoleIcon } from "@/components/consoles/ConsoleIcon";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { input } from "@/input/InputController";
import { sound } from "@/services/sound";
import { useOffscreenPause } from "@/motion/offscreen";
import { usePerformanceMode } from "@/services/performance";
import { useSoftenedImage } from "@/art/soften";
import { capabilities, platformOnDevice } from "@/services/capabilities";
import { PlatformsLogo } from "@/components/home/PlatformsLogo";
import { SplitStage } from "@/components/home/SplitStage";
import { TabStage } from "@/components/shell/TabStage";
import { ShortcutHost } from "@/components/home/ShortcutTile";
import { currentSplitLayout, customizeBottomHome, useSplitLayout } from "@/services/secondScreen";
import { CUSTOMIZE_CONSOLES } from "@/components/consoles/tileLook";

// onglets iBox Community et Succès : chargés à la demande, comme l'écran du même nom (`App`)
const CommunityBody = preloadable(() => import("@/screens/CommunityScreen"), (m) => m.CommunityBody).Component;
const AchievementsBody = preloadable(() => import("@/screens/AchievementsScreen"), (m) => m.AchievementsBody).Component;

/**
 * Cases propres à l'accueil (Ma collection, Lancé récemment, Ajoutés récemment, Favoris, Consoles) :
 * le même rendu pour l'accueil de l'écran du haut et celui de l'écran du bas (deux écrans,
 * `components/second/BottomHome.tsx`, docs/ANDROID.md §34).
 */
export function useHomeRenderTile(editing: boolean) {
  const games = useLibrary((s) => s.games);
  const native = useLibrary((s) => s.native);
  const folders = useLibrary((s) => s.folders);
  const status = useLibrary((s) => s.status);
  const favorites = useSettings((s) => s.favorites);
  const favoriteOrder = useSettings((s) => s.favoriteOrder);
  const collectionStyle = useSettings((s) => s.collectionStyle ?? "vitrine");
  const go = useNav((s) => s.go);
  const last = lastPlayed(games);
  // assez de jaquettes pour remplir la rangée sur un écran large (21:9) ; elle défile au-delà
  const recent = recentlyAdded(games, 16);
  // Sans historique de jeu, on met en avant le dernier ajout
  const hero = last ?? recent[0];
  const realGames = useMemo(() => games.filter((g) => !g.isDemo), [games]);
  const welcome = native && status === "ready" && folders.length === 0;
  const favs = orderFavorites(games.filter((g) => isFavorite(g, favorites)), favoriteOrder);
  // les grandes cases du haut (étagère qui défile, illustrations qui dérivent) s'arrêtent
  // quand l'accueil a défilé plus bas
  const [heroRef, heroOff] = useOffscreenPause<HTMLDivElement>();

  const renderTile = (tile: Tile): ReactNode => {
    switch (tile.type) {
      case "showcase":
        return (
          <div ref={heroRef} className="h-full">
            {collectionStyle === "shelves" ? (
              <CollectionShowcase games={realGames.length ? realGames : games} paused={heroOff || editing} onOpen={() => go({ name: "library", platformId: "all" })} />
            ) : (
              <CollectionShelfTile games={realGames.length ? realGames : games} paused={heroOff || editing} onOpen={() => go({ name: "library", platformId: "all" })} />
            )}
          </div>
        );
      case "lastPlayed":
        return hero ? <LastAdventureTile game={hero} label={last || welcome || hero.isDemo ? "Lancé récemment" : "Dernier ajout"} /> : null;
      case "recent":
        return <RowTile icon="clock" label="Ajoutés récemment" games={recent} fill={8} empty="Les jeux ajoutés arriveront ici." />;
      case "favorites":
        return <RowTile icon="star" label="Favoris" games={favs} drift empty={<span className="flex items-center gap-2"><Icon name="star" /> Étoilez un jeu depuis sa fiche.</span>} />;
      case "consoles":
        return <ConsolesStrip />;
      default:
        return null;
    }
  };
  return { renderTile, hero, games, realGames, favs };
}

export function HomeScreen() {
  const [orderingFavs, setOrderingFavs] = useState(false);
  // « Changer l'ordre » des favoris : dans les outils de leur case, en personnalisant l'accueil
  useEffect(() => {
    const open = () => setOrderingFavs(true);
    window.addEventListener(ORDER_FAVORITES, open);
    return () => window.removeEventListener(ORDER_FAVORITES, open);
  }, []);
  const [editing, setEditing] = useState(false);
  const tab = useHomeTab((s) => s.tab);
  const setTab = useHomeTab((s) => s.set);
  // changer d'onglet remonte la page en douceur : sinon la page plus courte qui arrive
  // ramènerait le défilement d'un coup (saut) en remplaçant la longue grille
  const scroller = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const shownTab = useRef(tab);
  useEffect(() => {
    // seulement à un vrai changement d'onglet, et seulement si la page est défilée : au montage
    // de l'écran, lire ou fixer le défilement forçait une mise en page complète (mesuré : ~50 ms
    // par écran, processeur bridé)
    if (shownTab.current === tab) return;
    shownTab.current = tab;
    const el = scroller.current;
    if (el && el.scrollTop > 0) el.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
  }, [tab, reducedMotion]);
  const setSearch = useCommands((s) => s.setSearch);
  const collectionsReady = useCollections((s) => s.loaded);
  // le crayon « Personnaliser » vit à côté des onglets (barre du haut)
  useEffect(() => { useHomeTab.setState({ customizing: editing, canCustomize: collectionsReady }); }, [editing, collectionsReady]);
  useEffect(() => () => useHomeTab.setState({ customizing: false, canCustomize: false }), []);
  // diagnostic : l'accueil démonté en pleine personnalisation (elle se perd avec lui)
  const editingRef = useRef(editing);
  editingRef.current = editing;
  useEffect(() => () => { if (editingRef.current) logUiError("home-edit:unmounted", new Error("unmount")); }, []);
  // thème complet en chaînes (Wii) ou en icônes (Wii U) : même disposition, autre mise en page
  const homeKind = useAppTheme().home ?? "tiles";
  const channels = homeKind === "channels" || homeKind === "pad";
  // en croix (PS3) : elle se personnalise sur la grille en cases, dont elle suit l'ordre
  const xmb = homeKind === "xmb";
  const padView = usePadView((s) => s.view);
  // deux écrans, accueil en bas (AYN Thor) : en haut, les jeux de ce qui est choisi en bas
  // (`app/split.ts`) ; accueil en haut : l'accueil habituel, la fiche du jeu en bas (§34)
  const split = useSplitLayout() === "bottom";
  // accueil gardé en vie sous une fiche (`App`, `keptHome`) : ses touches globales se taisent
  const shown = useScreenActive();
  // photo de l'accueil gardée pour « Partager mon accueil » (iBox Community), sans changer d'onglet
  const homeLayout = useSettings((s) => s.homeLayout);
  useHomeShotCache(shown && tab === "home" && !editing && capabilities().capture, homeLayout);

  // Paramètres › Accueil › Personnaliser
  useEffect(() => {
    // deux écrans, accueil en bas : la personnalisation s'ouvre en bas, où est l'accueil (§39)
    // onglet Consoles (un écran) : le crayon choisit le fond des cases (§46.8)
    const open = () => {
      if (useHomeTab.getState().tab === "consoles" && currentSplitLayout() !== "bottom") return void window.dispatchEvent(new Event(CUSTOMIZE_CONSOLES));
      if (customizeBottomHome()) return;
      setTab("home");
      setEditing(true);
    };
    window.addEventListener(CUSTOMIZE_HOME, open);
    return () => window.removeEventListener(CUSTOMIZE_HOME, open);
  }, [setTab]);

  // LB / RB (Q / E) : onglets Accueil, Consoles, iBox Community et Succès (en boucle)
  useEffect(() => {
    // en croix, LB / RB changent de catégorie (`XmbHome`)
    if (editing || !shown || (xmb && tab === "home")) return;
    return input.onTab((delta) => {
      const at = HOME_TABS.indexOf(useHomeTab.getState().tab);
      const next = HOME_TABS[(at + delta + HOME_TABS.length) % HOME_TABS.length];
      playHomeTabSound(next);
      setTab(next);
      return "quiet";
    });
  }, [editing, setTab, shown, xmb, tab]);

  // X : sur un jeu d'une rangée, il le lance (GameCard) ; partout ailleurs (onglet Consoles,
  // chaînes, cases), il ouvre la recherche, comme / et Select. L'aide suit l'élément choisi.
  // croix sur un jeu (« game: ») ou sur l'étagère de Ma collection : leurs touches dans l'aide
  const [onGame, setOnGame] = useState<"game" | "shelf" | null>(null);
  useEffect(() => {
    if (!shown) return;
    const sync = () => {
      const el = document.activeElement;
      const id = el instanceof HTMLElement && el.closest("[data-nav-main]") ? (el.dataset.focusId ?? "") : "";
      // étagère de la case (un écran, mode inversé) ou du haut de la Thor : data-nav-capture ; le bouton
      // de l'écran du bas, non
      setOnGame(id.startsWith("game:") ? "game" : (id === "collection-tile" || id === "shelf") && el instanceof HTMLElement && el.dataset.navCapture ? "shelf" : null);
    };
    sync();
    window.addEventListener("focusin", sync);
    return () => window.removeEventListener("focusin", sync);
  }, [shown]);

  useScreenChrome({
    hints: editing
      ? [
          { keys: ["Entrée"], label: "Saisir, poser" },
          // à la manette, Y (F) ouvre les options de la case : taille, retirer (avec confirmation) ;
          // au clavier, [ ] et Suppr restent (sans bouton : la barre ne les montre pas à la manette)
          ...(channels ? [] : [{ keys: ["[", "]"], label: "Taille" }]),
          { keys: ["Suppr"], label: "Retirer" },
          { keys: ["F"], label: "Options" },
          { keys: ["Échap"], label: "Terminé" },
        ]
      : [
          // trois indications au plus, ce qui n'est pas évident (docs/design/touches-manette.md §3.2)
          // étagère de Ma collection : Haut et Bas quittent la case, LT et RT changent de console (§55)
          onGame === "shelf" ? { keys: ["Pg↑", "Pg↓"], label: "Console" } : { keys: ["Q", "E"], label: xmb && tab === "home" ? "Catégorie" : "Onglets" },
          ...(onGame
            ? [{ keys: ["X"], label: "Jouer" }, { keys: ["F"], label: "Options" }]
            : homeKind === "pad" && tab === "home" ? [{ keys: ["F"], label: padView === "plaza" ? "Retour au menu" : "La place" }] : [{ keys: ["/"], label: "Recherche" }, { keys: ["F2"], label: "Amis" }]),
        ],
  });

  const { renderTile, hero, games, realGames, favs } = useHomeRenderTile(editing);

  // L'accueil prend les couleurs et le fond du jeu mis en avant ; au repos, vitrine
  const reduced = useReducedMotion();
  useAttractMode(realGames.length >= 2 ? realGames : games, shown && !reduced && !editing && !xmb && !split && tab === "home");
  useEffect(() => {
    if (hero) focusAmbientGame(hero);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hero?.id]);

  // page affichée (la personnalisation ramène toujours la grille) ; le passage d'une page à l'autre
  // suit l'ordre des onglets (`TabStage`, components/shell)
  const page = editing ? "home" : tab;

  // deux écrans, accueil en bas : Accueil et Consoles montrent en haut la case choisie en bas ;
  // Community et Succès gardent leur page. Une seule scène d'onglets pour les quatre : on passe de
  // l'une à l'autre avec la même transition qu'ailleurs (avant : changement sec vers Community)
  if (split && !editing) {
    return (
      <div className="relative h-full">
        <WhatsNew />
        <CollectionsHost />
        <ShortcutHost />
        <TabStage page={page} className="h-full">
          {page === "home" || page === "consoles" ? <SplitStage tab={page} /> : scrollPage(page)}
        </TabStage>
      </div>
    );
  }

  if (xmb && !editing && tab === "home") {
    return (
      <div className="h-full">
        <WhatsNew />
        <CollectionsHost />
        <ShortcutHost />
        <XmbHome onSearch={() => setSearch(true)} canCustomize={collectionsReady} />
      </div>
    );
  }

  if (channels && (editing || tab === "home")) {
    const Themed = homeKind === "pad" ? PadHome : ChannelHome;
    return (
      <div className="h-full">
        <WhatsNew />
        <CollectionsHost />
        <ShortcutHost />
        <Themed onSearch={() => setSearch(true)} editing={editing} onEditingChange={setEditing} canCustomize={collectionsReady} />
      </div>
    );
  }

  // corps d'une page d'onglet
  function pageBody(p: typeof page) {
    return p === "consoles" ? (
      <ConsolesView />
    ) : p === "community" ? (
      // suspendu sur place au premier chargement : le reste de l'accueil ne s'efface pas
      <Suspense fallback={null}><CommunityBody embedded /></Suspense>
    ) : p === "achievements" ? (
      <Suspense fallback={null}><AchievementsBody embedded /></Suspense>
    ) : (
      <HomeGrid renderTile={renderTile} editing={editing} onEditingChange={setEditing} />
    );
  }

  // la page qui défile (grille, Consoles, Community, Succès) ; `only` : une seule page, sans scène
  // d'onglets ni hôtes (deux écrans : c'est la scène du dessus qui fait la transition)
  function scrollPage(only?: typeof page) {
    return (
    // `overflow-x-hidden` : la page d'un onglet glisse en arrivant (`TabStage`) ; sans lui, une barre de défilement
    // horizontale apparaissait en bas de l'accueil le temps du glissement
    // jaquettes 3D des cases Jeu : une seule scène par-dessus la grille (sans gestes), même fondu en haut et en bas
    <JacketStageContext.Provider value>
    {/* un seul écran : la page remonte sous la barre et y défile derrière son verre (§43.29) */}
    <div className={`relative h-full ${only ? "" : "ibox-home-page"}`}>
    {/* Consoles, écrans plus larges que le 21:9 : la page déborde de la scène jusqu'aux bords de l'écran
        (contenu inchangé, marges égales) pour que le carrousel se fonde dans le décor (.ibox-stage-bleed) */}
    <div ref={scroller} className={`ibox-home-scroll relative h-full overflow-x-hidden overflow-y-auto pb-8 no-scrollbar ${only ? "[mask-image:linear-gradient(to_bottom,transparent_0,black_1.1rem,black_calc(100%-1.5rem),transparent)]" : "[mask-image:linear-gradient(to_bottom,black_calc(100%-1.5rem),transparent)]"} ${(only ?? page) === "consoles" ? "-mx-[var(--stage-inset)] px-[var(--stage-inset)]" : ""}`}>
      {!only && <WhatsNew />}
      {!only && <CollectionsHost />}
      {!only && <ShortcutHost />}
      {orderingFavs && (
        <GamesOrderModal
          title="Ordre des favoris"
          games={favs}
          onClose={() => setOrderingFavs(false)}
          onSave={(ordered) => useSettings.getState().set("favoriteOrder", ordered.map((g) => g.id))}
        />
      )}
      {/* Accueil ↔ Consoles ↔ iBox Community ↔ Succès : la page glisse du côté de l'onglet choisi */}
      {only ? pageBody(only) : <TabStage page={page}>{pageBody(page)}</TabStage>}
      {/* boîtiers 3D des cases Jeu : dans la zone qui défile, ils glissent avec leurs cases
          (hauteur et place tenues par la scène, `JacketStage` › `Anchor`) */}
      <div data-jacket-wrap aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-20 h-full">
        <JacketStageLayer />
      </div>
    </div>
    </div>
    </JacketStageContext.Provider>
    );
  }

  return scrollPage();
}

/**
 * Rangée des consoles (case de l'accueil) : iBox Platforms puis chaque console, par leur icône iiDB
 * seule (docs/ANDROID.md §55), sans nom ni carte de couleur. Les photos de consoles restent dans
 * iBox Platforms. Même rangée sur Windows, Steam Deck et Android (écran du haut comme du bas).
 */
function ConsolesStrip() {
  const games = useLibrary((s) => s.games);
  const go = useNav((s) => s.go);
  const counts = useMemo(() => countByPlatform(games), [games]);
  const platforms = useMemo(
    () => PLATFORMS.filter((p) => platformOnDevice(p.id)).sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0)),
    [counts],
  );
  // case plus haute que deux rangées de consoles (taille libre) : elles passent sur plusieurs lignes,
  // centrées, et la case défile en hauteur ; sinon une rangée qui défile en largeur
  const [box, size] = useBoxSize<HTMLDivElement>();
  const wrap = size.h > 19 * rootRem();
  // rangée : fondu sur les bords et molette au survol (pas en plusieurs lignes, qui défilent en hauteur)
  useScrollRow(box, !wrap);
  return (
    <div ref={box} data-nav-group="home-platforms" className={`ibx-strip h-full px-2 [scrollbar-width:none] ${wrap ? "flex flex-wrap content-center items-center justify-center overflow-x-hidden overflow-y-auto py-2" : "flex items-center overflow-x-auto"}`}>
      <StripIcon label="iBox Platforms" focusId="all-platforms" onOpen={() => go({ name: "platforms" })}>
        <PlatformsLogo className="ibx-strip-platforms" />
      </StripIcon>
      {platforms.map((p) => {
        const count = counts.get(p.id) ?? 0;
        return (
          <StripIcon key={p.id} label={`${p.name}, ${count === 1 ? "1 jeu" : `${count} jeux`}`} focusId={`platform:${p.id}`} quiet={count === 0} onOpen={() => go({ name: "library", platformId: p.id })}>
            <ConsoleIcon platformId={p.id} />
          </StripIcon>
        );
      })}
    </div>
  );
}

/** Une icône de la rangée : seule, sans plaque ; elle se soulève au focus. */
function StripIcon({ label, focusId, quiet = false, onOpen, children }: { label: string; focusId: string; quiet?: boolean; onOpen: () => void; children: ReactNode }) {
  return (
    <button
      data-focusable
      data-focus-id={focusId}
      onClick={() => { sound.play("enter"); onOpen(); }}
      aria-label={label}
      className={`ibox-focusable ibx-strip-item [--ring-radius:22%]${quiet ? " is-quiet" : ""}`}
    >
      {children}
    </button>
  );
}

/** « Votre dernière aventure », en petite carte : jaquette, titre, reprise en un geste. */
function LastAdventureTile({ game, label }: { game: Game; label: string }) {
  const play = useLauncher((s) => s.play);
  const { reason: playReason } = usePlayState(game);
  const go = useNav((s) => s.go);
  const platform = requirePlatform(game.platformId);
  const reduced = useReducedMotion();
  const hero = useMediaUrl(game, "hero");
  // repli automatique : la jaquette du jeu sert de fond quand il n'a pas de grande illustration
  const [cover, setCover] = useState<string | null>(null);
  useEffect(() => {
    setCover(null);
    let alive = true;
    getArtUrl(game, "front").then((u) => alive && setCover(u)).catch(() => undefined);
    return () => { alive = false; };
  }, [game]);
  // mode performance : jaquette adoucie une fois (bitmap réduit) au lieu d'un filtre de flou animé
  const lite = usePerformanceMode();
  const softCover = useSoftenedImage(lite && !hero ? cover : null, 5, 1, 340);
  const deep =compat(`color-mix(in oklab, ${platform.theme.deep} 82%, #0f1420)`);
  // case haute et étroite (taille libre) : la jaquette, plus grande, passe au-dessus du texte
  const [box, size] = useBoxSize<HTMLElement>();
  const tall = size.h > size.w * 1.25 && size.h > 22 * rootRem();

  return (
    <motion.section
      ref={box}
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING.smooth}
      className="ibox-sweep relative isolate flex h-full flex-col overflow-hidden rounded-xl p-6 text-[#ffffff] shadow-md [container-type:size] [text-shadow:0_1px_10px_rgba(0,0,0,0.45)]"
      style={{ ...themeVars(platform), background: deep }}
    >
      {/* fond : illustration du jeu si elle existe, sinon sa jaquette floutée */}
      <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        {hero ? (
          <motion.img
            key={hero}
            src={hero}
            alt=""
            draggable={false}
            initial={{ opacity: 0, scale: reduced ? 1 : 1.06 }}
            animate={{ opacity: 0.92, scale: 1 }}
            transition={{ duration: 1.2, ease: EASE.out }}
            className="ibox-kenburns h-full w-full object-cover object-[center_30%]"
          />
        ) : (
          // pas de grande illustration : la jaquette remplit la case, juste adoucie (reconnaissable)
          <motion.div
            key={game.id}
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.95 }}
            transition={{ duration: 1.2, ease: EASE.out }}
            className={`absolute inset-[-8%] blur-[5px] saturate-[1.15] ${reduced ? "" : "ibox-kenburns"}`}
          >
            {cover && softCover !== undefined && <img src={softCover ?? cover} alt="" draggable={false} className="h-full w-full object-cover object-[center_25%]" />}
          </motion.div>
        )}
        {/* voile léger : l'image reste bien visible, une ombre neutre en bas garde le texte lisible */}
        <div className="absolute inset-0" style={{ background: compat(`linear-gradient(180deg, color-mix(in oklab, ${deep} 12%, transparent) 0%, color-mix(in oklab, ${deep} 28%, transparent) 45%, color-mix(in oklab, ${deep} 62%, transparent) 100%)`) }} />
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,0.18)_0%,transparent_30%,rgba(0,0,0,0.38)_100%)]" />
      </div>

      <div className="text-[0.75rem] font-extrabold text-[#ffffffd9]">{label}</div>

      <div className={`mt-3 flex min-h-0 flex-1 gap-4 ${tall ? "flex-col justify-end" : "items-end"}`}>
        <motion.div
          animate={reduced ? undefined : { y: [0, -5, 0] }}
          transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
          // la jaquette grandit avec la case (taille libre), sans écraser le texte ; case large (21:9) :
          // elle prend toute la hauteur libre au lieu de rester petite au milieu d'une grande zone vide
          // au doigt (et à la souris), la jaquette ouvre la fiche comme « Voir le jeu » : c'était la plus
          // grande cible de la case et elle ne faisait rien. Pas d'arrêt de plus pour la manette.
          onClick={() => go({ name: "game", gameId: game.id })}
          className={`shrink-0 cursor-pointer [transform:rotateZ(-2deg)] ${tall ? "" : "h-full min-h-[7.5rem] self-end"}`}
          style={
            tall
              ? { width: "clamp(5.6rem, min(34cqh, 62cqw), 13rem)" }
              : { aspectRatio: String(platform.layout.coverAspect), maxWidth: "min(30cqw, 16rem)", maxHeight: `calc(min(30cqw, 16rem) / ${platform.layout.coverAspect})` }
          }
        >
          <CoverImage game={game} className="shadow-lg" rounded="rounded-[0.7rem]" />
        </motion.div>
        <div className="min-w-0 pb-1">
          <h2 className="font-game line-clamp-3 text-[1.25rem] leading-tight">{game.title}</h2>
          <div className="mt-2 flex flex-wrap gap-1.5 text-[0.75rem] font-bold text-[#ffffffd9]">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#ffffff26] px-2.5 py-0.5 backdrop-blur-sm">
              <PlatformGlyph glyph={platform.glyph} size={14} strokeWidth={3} />
              {platform.shortName}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#ffffff26] px-2.5 py-0.5 backdrop-blur-sm">
              <Icon name="clock" size="1em" />
              {game.lastPlayedAt ? `Joué ${relativeDay(game.lastPlayedAt)}` : `Ajouté ${relativeDay(game.addedAt)}`}
            </span>
          </div>
        </div>
      </div>

      <div className="mt-5 flex items-center gap-2">
        <Button
          variant="primary"
          icon="play"
          autoFocusScreen
          data-focus-id="hero-open"
          disabled={!!playReason}
          badge={game.isDemo ? "Démo" : undefined}
          title={playReason ?? `Lancer ${game.title}`}
          className={`flex-1 ${playReason ? "" : "ibox-beckon"}`}
          onClick={() => void play(game.dbId!, game.title)}
        >
          {/* un jeu jamais lancé ne se « reprend » pas */}
          {game.lastPlayedAt || game.isDemo ? "Reprendre" : "Jouer"}
        </Button>
        <Button icon="open" aria-label="Voir le jeu" title="Voir le jeu" onClick={() => go({ name: "game", gameId: game.id })} />
      </div>
    </motion.section>
  );
}

/**
 * « Ma collection » : la vraie étagère 3D en vitrine. Elle vit seule (une petite scène de temps en
 * temps) ; la croix, le doigt et la souris s'y promènent dès l'arrivée, A ouvre la fiche du jeu du
 * milieu (§43.21). Sur l'accueil de l'écran du bas, c'est un bouton : son étagère s'ouvre en haut.
 */
function CollectionShelfTile({ games, paused, onOpen }: { games: Game[]; paused: boolean; onOpen: () => void }) {
  const reduced = useReducedMotion();
  const go = useNav((s) => s.go);
  const count = games.filter((g) => !g.isDemo).length || games.length;
  const label = `Ma collection, ${count} jeu${count > 1 ? "x" : ""}`;
  const tag = (
    <span className="pointer-events-none absolute top-4 left-5 z-10 flex items-center gap-2 rounded-full bg-white/90 py-1.5 pr-3.5 pl-2.5 font-display text-[1.05rem] font-semibold text-ink shadow-[0_3px_0_color-mix(in_srgb,var(--key-line)_18%,transparent)]">
      <Icon name="shelf" size="1.1em" />
      Ma collection
      <span className="font-clock text-ink-soft tabular-nums">{count}</span>
    </span>
  );
  if (!ON_BOTTOM_PAGE && games.length > 1) {
    return (
      <div className="relative isolate block h-full w-full overflow-hidden rounded-tile shadow-[var(--shadow-slab)]">
        <ShelfView
          ambient
          steer={{ label: `${label}. Gauche et droite pour parcourir, gâchettes pour changer de console, A pour ouvrir le jeu.` }}
          // une rangée par console, comme l'étagère du haut de la Thor : LT et RT en changent (§55)
          games={games}
          reduced={reduced}
          paused={paused}
          onOpen={(g) => go({ name: "game", gameId: g.id, siblings: games.map((x) => x.id) }, "collection-tile")}
        />
        {tag}
      </div>
    );
  }
  return (
    <button
      data-focusable
      data-focus-id="collection-tile"
      data-autofocus="fallback"
      onClick={() => { sound.play("select"); onOpen(); }}
      aria-label={label}
      className="ibox-focusable ibox-lift relative isolate block h-full w-full overflow-hidden rounded-tile text-left shadow-[var(--shadow-slab)] [--ring-radius:var(--radius-tile)]"
    >
      {games.length > 0 && <ShelfView ambient mixed games={games} reduced={reduced} paused={paused} onOpen={onOpen} />}
      {tag}
    </button>
  );
}
