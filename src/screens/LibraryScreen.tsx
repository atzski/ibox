import { SPRING, TWEEN } from "@/motion/tokens";
import { useScreenOptions } from "@/input/options";
import { neighborPlatform } from "@/app/libraryNav";
import { useCallback, useEffect, useMemo, useRef, useState, type UIEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useLibrary, compareGames, countByPlatform, isFavorite } from "@/services/library";
import { useSettings, type LibraryView } from "@/services/settings";
import { rememberedFocus, useNav } from "@/app/navigation";
import { useIsDark, useReducedMotion, useScreenActive, useScreenChrome, useShell } from "@/app/shellState";
import { getPlatform, PLATFORMS } from "@/domain/platforms";
import { matchesQuery } from "@/domain/text";
import { input } from "@/input/InputController";
import { CoverGrid, CoverZoomControl } from "@/components/library/CoverGrid";
import { clampZoom, stepZoom } from "@/domain/coverZoom";
import { AddPcGameModal } from "@/components/pc/PcParts";
import { AddGameModal } from "@/components/library/AddGameModal";
import { AddAndroidAppsModal } from "@/components/android/AddAndroidApps";
import { syncAndroidApps } from "@/services/androidApps";
import { PC_DEMO_GAMES } from "@/domain/pcDemo";
import { isInstalled } from "@/services/pc";
import type { Game } from "@/domain/types";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { ConsoleHeader } from "@/components/platform/ConsoleHeader";
import { ConsoleHighlights } from "@/components/platform/ConsoleHighlights";
import { Button, Segmented } from "@/components/ui/Button";
import { IconBar, IconBarButton } from "@/components/ui/IconBar";
import { Icon } from "@/components/ui/Icon";
import { EmptyState } from "@/components/ui/Section";
import { IsoPendingButton } from "@/components/library/IsoConsoleModal";
import { ShelfView, use3D } from "@/three/lazy";
import { sound } from "@/services/sound";
import { usePlatform } from "@/services/platform";

/**
 * Bibliothèque : grille de jaquettes (mode A) ou étagère 3D (mode B).
 * Recherche, tri, favoris et filtre console partagent le même état.
 */
export function LibraryScreen({ platformId, shelfGameId, favorites: favoritesOnly }: { platformId: string | "all"; shelfGameId?: string; favorites?: boolean }) {
  const games = useLibrary((s) => s.games);
  const { libraryView: view, librarySort: sort, favorites, set } = useSettings();
  const isPc = platformId === "pc";
  // applications Android : pas de dossier à scanner, ajout depuis les applications installées
  const isAndroid = platformId === "android";
  // Chaque console s'ouvre sur l'étagère 3D (« Jaquettes » reste à un clic, ou L / R).
  // Le PC n'a pas de boîtier physique : grande grille de jaquettes.
  useEffect(() => {
    if (!isPc && useNav.getState().direction === 1) useSettings.getState().set("libraryView", "shelf");
  }, [isPc]);
  const [pcCategory, setPcCategory] = useState<PcCategory>("all");
  // recul de la grille de jaquettes : 0 = affichage d'origine, puis de plus en plus de jeux à l'écran
  const zoom = clampZoom(useSettings((st) => st.coverZoom));
  const stepZoomBy = useCallback((delta: number) => {
    const settings = useSettings.getState();
    const current = clampZoom(settings.coverZoom);
    const next = stepZoom(current, delta);
    if (next === current) return;
    sound.play("tab");
    settings.set("coverZoom", next);
  }, []);
  const [addingPc, setAddingPc] = useState(false);
  // « Ajouter un jeu » : un fichier choisi ici, sans passer par les Paramètres (sur Android, par le
  // sélecteur de fichiers d'iBox : docs/ANDROID.md §38). Pas dans PC ni Applications Android.
  const [addingGame, setAddingGame] = useState(false);
  const canAddGame = useLibrary((s) => s.native) && !isPc && !isAndroid;
  const [addingApps, setAddingApps] = useState(false);
  const [appsSyncing, setAppsSyncing] = useState(false);
  const reduced = useReducedMotion();
  const dark = useIsDark();
  const { go, replace } = useNav();
  const [query, setQuery] = useState("");
  // le filtre suit la frappe avec un court délai : l'étagère 3D ne se recalcule pas à chaque lettre
  const [filterQuery, setFilterQuery] = useState("");
  useEffect(() => {
    if (!query.trim()) return setFilterQuery(query);
    const id = window.setTimeout(() => setFilterQuery(query), 150);
    return () => window.clearTimeout(id);
  }, [query]);
  // ouverte depuis une case Favoris de l'accueil (thèmes Wii, Wii U) : déjà filtrée
  const [onlyFavs, setOnlyFavs] = useState(!!favoritesOnly);
  const [onlyReview, setOnlyReview] = useState(false);
  const native = useLibrary((s) => s.native);
  const hasFolders = useLibrary((s) => s.folders.length > 0);
  const scanRunning = useLibrary((s) => s.scan.running);
  const startScan = useLibrary((s) => s.startScan);
  const syncPc = useLibrary((s) => s.syncPc);
  const pcSyncing = useLibrary((s) => s.pcSync.running);

  const platform = platformId === "all" ? undefined : getPlatform(platformId);
  const counts = useMemo(() => countByPlatform(games), [games]);
  const realPc = useMemo(() => games.filter((g) => g.platformId === "pc" && !g.isDemo), [games]);
  const pcDemo = isPc && realPc.length === 0;
  const pool = isPc ? (pcDemo ? PC_DEMO_GAMES : realPc) : games;

  // Consoles proposées dans le filtre : celles qui ont des jeux + la console courante
  const filterPlatforms = useMemo(
    () => PLATFORMS.filter((p) => (counts.get(p.id) ?? 0) > 0 || p.id === platformId),
    [counts, platformId],
  );

  const visible = useMemo(() => {
    const list = pool.filter(
      (g) =>
        (platformId === "all" || g.platformId === platformId) &&
        (!isPc || inPcCategory(g, pcCategory, favorites)) &&
        (!onlyFavs || isFavorite(g, favorites)) &&
        (!onlyReview || g.needsReview || g.missing || g.mediaStatus === "ambiguous") &&
        matchesQuery(`${g.title} ${g.publisher ?? ""} ${g.genre ?? ""}`, filterQuery),
    );
    return list.sort(compareGames(sort));
  }, [pool, platformId, onlyFavs, onlyReview, favorites, filterQuery, sort, isPc, pcCategory]);
  const filtering = !!filterQuery.trim() || onlyFavs || onlyReview;
  // étagère : la scène reste montée quand le filtre ne trouve rien (dernière liste gardée dessous)
  const lastShelf = useRef(visible);
  if (visible.length > 0) lastShelf.current = visible;
  const [restoreFocus] = useState(() => useNav.getState().direction === -1
    ? rememberedFocus({ name: "library", platformId })
    : undefined);
  // la grille repart du haut seulement si l'utilisateur change de console, de filtre, de recherche
  // ou de tri : une relecture des données (jaquettes trouvées, synchro Steam…) garde sa place
  const gridResetKey = `${platformId}|${isPc ? pcCategory : ""}|${onlyFavs}|${onlyReview}|${filterQuery}|${sort}`;
  const reviewCount = useMemo(
    () => games.filter((g) => (platformId === "all" || g.platformId === platformId) && (g.needsReview || g.missing || g.mediaStatus === "ambiguous")).length,
    [games, platformId],
  );

  const total = isPc ? pool.length : platformId === "all" ? games.length : (counts.get(platformId) ?? 0);
  const effView = isPc ? "grid" : view;
  // mode sans 3D : l'étagère est en jaquettes (FlatShelf), F y marque un favori
  const threeD = use3D();
  // grille : l'en-tête se compacte et les filtres se replient dès qu'on fait défiler
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => setScrolled(false), [platformId, effView]);
  // lecture immersive : en descendant, tout le haut s'efface (seuls Retour, titre et
  // Accueil restent) ; il revient dès qu'on remonte, qu'on vise le haut ou qu'on y navigue
  const { hidden, onGridScroll } = useImmersiveChrome(effView === "grid", `${platformId}:${effView}`, (top) => {
    if (!scrolled && top > 32) setScrolled(true);
    else if (scrolled && top < 4) setScrolled(false);
  });
  // Android (écrans de 540 points de haut) : une seule ligne d'outils, la recherche d'abord. Les
  // pastilles de consoles (l'onglet Consoles s'en charge) et les raccourcis « Récemment joués,
  // Favoris, Ajoutés » (le tri et l'étoile font de même) ne tenaient pas sur la ligne : la
  // recherche y était écrasée en un point (docs/ANDROID.md §48)
  const android = usePlatform((p) => p.android === true);
  // l'étagère de toute la collection a ses propres onglets de consoles
  const showPills = !android && !(effView === "shelf" && platformId === "all") && !scrolled;

  useScreenChrome({
    title: platform ? platform.name : "Toute la collection",
    platform: platform ?? null,
    // trois indications au plus (docs/design/touches-manette.md §3.2) ; au clavier, R reste « Au hasard »
    hints: visible.length === 0 ? [
      { keys: ["Q", "E"], label: "Console" },
      ...(isPc ? [] : [{ keys: ["F"], label: "Options" }]),
    ] : [
      { keys: ["X"], label: "Jouer" },
      { keys: ["F"], label: "Options" },
      { keys: ["Q", "E"], label: "Console" },
      ...(effView === "shelf" && visible.length > 1 ? [{ keys: ["R"], label: "Au hasard" }] : []),
      ...(effView === "grid" ? [{ keys: ["−", "+"], label: "Reculer / avancer" }] : []),
    ],
  });

  // Q / E (L1 / R1) : la console voisine, comme on passe d'un onglet à l'autre ; la vue (grille,
  // étagère) est une option de l'écran, sous Y (docs/design/touches-manette.md)
  const screenActive = useScreenActive();
  const order = filterPlatforms.map((p) => p.id);
  const orderKey = order.join();
  useEffect(
    () =>
      screenActive
        ? input.onTab((d) => {
            const next = neighborPlatform(orderKey.split(","), platformId, d);
            if (!next || next === platformId) return "quiet";
            switchPlatform(next);
            return "quiet";
          })
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orderKey, platformId, screenActive],
  );
  const toggleView = () => {
    // le jeu choisi sur l'étagère reste le jeu sélectionné dans la grille
    carried.current = document.querySelector('[data-focus-id="shelf"]')?.getAttribute("aria-activedescendant")?.replace(/^shelf-/, "game:");
    sound.play("view");
    set("libraryView", view === "grid" ? "shelf" : "grid");
  };
  useScreenOptions(
    () => (isPc ? [] : [{ id: "view", label: view === "grid" ? "Voir en étagère" : "Voir en grille", icon: view === "grid" ? "shelf" : "grid", run: toggleView }]),
    screenActive,
  );

  // Changement de vue : l'étagère (ou la grille) qui avait le focus disparaît avec lui. On le
  // replace dans la nouvelle vue, sinon plus rien n'est sélectionné et le premier appui est perdu.
  const carried = useRef<string | undefined>(undefined);
  const shownView = useRef(effView);
  useEffect(() => {
    if (shownView.current === effView) return;
    shownView.current = effView;
    const prefer = carried.current;
    carried.current = undefined;
    // l'ancienne vue reste montée le temps de sa sortie : on attend qu'elle ait rendu le focus
    let tries = 90;
    let id = 0;
    const settle = () => {
      const active = document.activeElement as HTMLElement | null;
      const lost = !active || active === document.body || !active.isConnected;
      // (vue changée depuis le menu Y : le focus est encore dans le menu qui se ferme)
      const leaving = !lost && (!active.closest("[data-nav-main]") || (active.matches('[data-focus-id="shelf"]') ? effView !== "shelf" : !!active.closest('[data-nav-group="library-grid"]') && effView !== "grid"));
      if (lost) input.focusInitial(prefer);
      else if (leaving && tries-- > 0) id = requestAnimationFrame(settle);
    };
    id = requestAnimationFrame(settle);
    return () => cancelAnimationFrame(id);
  }, [effView]);

  const switchPlatform = (id: string) => {
    if (id === platformId) return;
    sound.play("tab");
    replace({ name: "library", platformId: id });
  };

  return (
    <div className="flex h-full flex-col px-[3rem] pb-3">
      <motion.div
        initial={false}
        // pas de flou : sur un en-tête aussi large il se recalcule à chaque image pendant le défilement
        animate={hidden ? { height: 0, opacity: 0, y: -18 } : { height: "auto", opacity: 1, y: 0 }}
        transition={reduced ? { duration: 0 } : SPRING.gentle}
        inert={hidden}
        // ibox-lib-head : en-tête replié sur une ligne sur les petits écrans Android (styles/android.css)
        className={hidden ? "ibox-lib-head shrink-0 overflow-hidden" : "ibox-lib-head shrink-0"}
      >
      {/* En-tête */}
      <ConsoleHeader platform={platform} total={total} shown={filtering ? visible.length : undefined} compact={effView === "shelf" || scrolled}>
        {!isPc && (
        <Segmented<LibraryView>
          label="Mode d'affichage"
          value={view}
          onChange={(v) => set("libraryView", v)}
          cue="view"
          iconOnly
          options={[
            { value: "shelf", label: threeD ? "Étagère 3D" : "Étagère", icon: "shelf" },
            { value: "grid", label: "Jaquettes", icon: "grid" },
          ]}
        />
        )}
        {canAddGame && (
          <Button variant="primary" icon="plus" cue="open" onClick={() => setAddingGame(true)}>
            Ajouter un jeu
          </Button>
        )}
        {isPc && native && (
          <Button variant="primary" icon="plus" onClick={() => setAddingPc(true)}>
            Ajouter un jeu PC
          </Button>
        )}
        {isAndroid && native && (
          <Button variant="primary" icon="plus" onClick={() => setAddingApps(true)}>
            Ajouter des applications
          </Button>
        )}
      </ConsoleHeader>

      {/* Barre d'outils */}
      <div className={`${scrolled ? "mt-3" : "mt-4"} flex flex-wrap items-center gap-3 transition-[margin]`} data-nav-group="library-tools">
        <label className="flex h-11 w-[17rem] items-center gap-2 rounded-full bg-white px-4 shadow-[var(--shadow-slab-sm)] focus-within:ring-2 focus-within:ring-[var(--accent)]">
          <Icon name="search" className="text-ink-soft" />
          <input
            data-focusable
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher un jeu…"
            aria-label="Rechercher un jeu"
            className="w-full bg-transparent text-[0.95rem] font-semibold text-ink outline-none placeholder:text-ink-faint"
          />
        </label>
        <Segmented
          label="Tri"
          value={sort}
          onChange={(v) => set("librarySort", v)}
          iconOnly
          options={[
            { value: "alpha", label: "A → Z", icon: "sortAlpha" },
            { value: "added", label: "Ajout récent", icon: "clock" },
            { value: "played", label: "Joués récemment", icon: "play" },
          ]}
        />
        {/* actions en icônes seules : leur nom s'affiche au survol ou au focus de la manette */}
        <IconBar>
          {!isPc && <IconBarButton icon="star" label="Favoris" active={onlyFavs} cue="toggle" onClick={() => setOnlyFavs((v) => !v)} tint="var(--tone-yellow-ink)" />}
          {(reviewCount > 0 || onlyReview) && (
            <IconBarButton icon="sparkle" label={`À vérifier (${reviewCount})`} title="Jeux à identifier ou introuvables" active={onlyReview} badge={reviewCount}
              cue="toggle" onClick={() => setOnlyReview((v) => !v)} />
          )}
          {!isPc && !isAndroid && <IsoPendingButton />}
          {native && isAndroid && (
            <IconBarButton icon="reset" label={appsSyncing ? "Lecture des applications…" : "Actualiser"} title="Relit les applications installées"
              disabled={appsSyncing} onClick={() => { setAppsSyncing(true); void syncAndroidApps().finally(() => setAppsSyncing(false)); }} />
          )}
          {native && isPc && (
            <IconBarButton icon="reset" label={pcSyncing ? "Lecture des boutiques…" : "Actualiser"} title="Relit les jeux installés des boutiques activées"
              disabled={pcSyncing} onClick={() => void syncPc()} />
          )}
          {native && hasFolders && !isPc && !isAndroid && (
            <IconBarButton icon="reset" label={scanRunning ? "Actualisation…" : "Actualiser"} disabled={scanRunning} onClick={() => void startScan()} />
          )}
        </IconBar>
        {effView === "grid" && total > 0 && <CoverZoomControl level={zoom} onStep={stepZoomBy} />}

        {showPills && (
          <IconBar className="ml-auto flex-wrap">
            <IconBarButton icon="grid" label="Toutes les consoles" active={platformId === "all"} tint={platformId === "all" ? "var(--brand)" : undefined} cue={null} onClick={() => switchPlatform("all")} />
            {filterPlatforms.map((p) => (
              <IconBarButton
                key={p.id}
                label={p.shortName}
                title={p.name}
                active={platformId === p.id}
                cue={null}
                onClick={() => switchPlatform(p.id)}
                glyph={<span className={`grid place-items-center ${platformId === p.id ? "text-[var(--brand)]" : "text-ink"}`}><PlatformGlyph glyph={p.glyph} size={22} /></span>}
              />
            ))}
          </IconBar>
        )}
        {scrolled && !android && filterPlatforms.length > 0 && (
          <button data-focusable onClick={() => setScrolled(false)} className="ibox-focusable ml-auto inline-flex h-9 items-center gap-2 rounded-full bg-white px-3.5 shadow-[var(--shadow-slab-sm)] text-[0.85rem] font-bold text-ink-soft [--ring-radius:999px] hover:text-ink">
            <Icon name="grid" size="1em" /> {platform ? platform.shortName : "Toutes les consoles"}
          </button>
        )}
      </div>

      {isPc && (
        <div className="mt-3 flex flex-wrap items-center gap-3" data-nav-group="pc-filters">
          <Segmented<PcCategory>
            label="Catégorie"
            value={pcCategory}
            onChange={setPcCategory}
            options={PC_CATEGORIES.map(([value, label]) => ({ value, label }))}
          />
        </div>
      )}
      {pcDemo && (
        <div role="note" className="mt-3 flex items-center gap-3 rounded-lg bg-[var(--accent-soft)] px-4 py-2.5 text-[0.86rem] font-semibold text-accent-text">
          <Icon name="sparkle" />
          Jeux de démonstration : votre bibliothèque PC est vide.
          {native ? " Ajoutez un jeu avec « Ajouter un jeu PC », ou activez une boutique dans Paramètres › Jeux › Sources de jeux." : ""}
        </div>
      )}
      {addingPc && <AddPcGameModal onClose={() => setAddingPc(false)} />}
      {addingGame && <AddGameModal platformId={platformId === "all" ? undefined : platformId} onClose={() => setAddingGame(false)} />}
      {addingApps && <AddAndroidAppsModal onClose={() => setAddingApps(false)} />}

      {/* Zone secondaire : raccourcis d'une grande bibliothèque (pas pendant une recherche) */}
      {effView !== "shelf" && platform && !query && !pcDemo && total >= 8 && !scrolled && !android && <ConsoleHighlights platform={platform} games={pool} />}
      </motion.div>

      {/* Contenu */}
      <div className={`relative ${scrolled ? "mt-2" : "mt-4"} min-h-0 flex-1`}>
        {total === 0 ? (
          <EmptyState
            icon={platform ? <PlatformGlyph glyph={platform.glyph} size={64} /> : <Icon name="grid" size="3rem" />}
            title={`Aucun jeu ${platform?.shortName ?? ""} pour l'instant`}
            body={
              native && isAndroid
                ? "Les jeux installés sur l'appareil apparaissent ici d'eux-mêmes. Ajoutez d'autres applications à la main si besoin."
                : native
                ? "Ajoutez un jeu, ou le dossier qui contient vos jeux : iBox reconnaît leur console."
                : "La gestion des dossiers est disponible dans l'application Windows. Les jeux de démonstration se trouvent dans la bibliothèque GameCube."
            }
          >
            {native && isAndroid ? (
              <Button variant="primary" icon="plus" autoFocusScreen onClick={() => setAddingApps(true)}>
                Ajouter des applications
              </Button>
            ) : native ? (
              <>
                {canAddGame && (
                  <Button variant="primary" icon="plus" cue="open" autoFocusScreen onClick={() => setAddingGame(true)}>
                    Ajouter un jeu
                  </Button>
                )}
                <Button variant={canAddGame ? "soft" : "primary"} icon="folder" autoFocusScreen={!canAddGame} onClick={() => go({ name: "settings", category: "library" })}>
                  Gérer les dossiers
                </Button>
              </>
            ) : (
              <Button variant="primary" icon="chevronRight" autoFocusScreen onClick={() => go({ name: "library", platformId: "gamecube" })}>
                Voir la GameCube
              </Button>
            )}
          </EmptyState>
        ) : visible.length === 0 && !(effView === "shelf" && lastShelf.current.length > 0) ? (
          <EmptyState
            icon={<Icon name="search" size="3rem" />}
            title="Aucun résultat"
            body={onlyFavs || onlyReview ? "Aucun jeu ne correspond à ces filtres." : "Essayez un autre titre, éditeur ou genre."}
          >
            <Button
              icon="reset"
              autoFocusScreen
              onClick={() => {
                setQuery("");
                setOnlyFavs(false);
                setOnlyReview(false);
              }}
            >
              Réinitialiser les filtres
            </Button>
          </EmptyState>
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            {effView === "grid" ? (
              <CoverGrid
                key={`grid-${platformId}`}
                games={visible}
                cardRem={platform?.layout.gridCardWidth ?? 11.5}
                pc={isPc}
                level={zoom}
                onStep={stepZoomBy}
                resetKey={gridResetKey}
                restoreFocus={restoreFocus}
                reduced={reduced}
                onScroll={onGridScroll}
              />
            ) : (
              <motion.div
                key={`shelf-${platformId}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={TWEEN.base}
                className="absolute inset-0 overflow-hidden rounded-[1.75rem] shadow-[var(--shadow-slab)]"
              >
                {/* même scène pendant la recherche : seuls les boîtiers changent (avant, elle se remontait
                    et restait vide une seconde à la première lettre) */}
                <div className="absolute inset-0" inert={visible.length === 0 || undefined}>
                  <ShelfView games={visible.length > 0 ? visible : lastShelf.current} mixed={!!filterQuery.trim()} returnGameId={shelfGameId} reduced={reduced} dark={dark} onOpen={(g) => go({ name: "game", gameId: g.id }, g.id)} />
                </div>
                {visible.length === 0 && (
                  <div className="absolute inset-0 z-10 grid place-items-center bg-cream">
                    <EmptyState
                      icon={<Icon name="search" size="3rem" />}
                      title="Aucun résultat"
                      body={onlyFavs || onlyReview ? "Aucun jeu ne correspond à ces filtres." : "Essayez un autre titre, éditeur ou genre."}
                    >
                      <Button
                        icon="reset"
                        autoFocusScreen
                        onClick={() => {
                          setQuery("");
                          setOnlyFavs(false);
                          setOnlyReview(false);
                        }}
                      >
                        Réinitialiser les filtres
                      </Button>
                    </EmptyState>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        )}
      </div>
    </div>
  );
}

/**
 * Haut d'écran escamotable de la grille : se replie après un vrai mouvement vers le
 * bas, revient après un vrai mouvement vers le haut (pas au moindre tressaillement),
 * quand la souris s'attarde en haut de l'écran, ou quand le focus quitte la grille.
 */
function useImmersiveChrome(enabled: boolean, resetKey: string, onTop: (top: number) => void) {
  const [hidden, setHidden] = useState(false);
  const memo = useRef({ last: 0, up: 0, down: 0 });
  const setShell = useShell((s) => s.set);
  const screenActive = useScreenActive();
  const active = enabled && hidden && screenActive;

  useEffect(() => {
    memo.current = { last: 0, up: 0, down: 0 };
    setHidden(false);
  }, [resetKey]);
  useEffect(() => setShell({ immersive: active }), [active, setShell]);
  useEffect(() => () => setShell({ immersive: false }), [setShell]);

  useEffect(() => {
    if (!active) return;
    const reveal = () => {
      memo.current.up = 0;
      memo.current.down = 0;
      setHidden(false);
    };
    let timer: number | undefined;
    const onMove = (e: PointerEvent) => {
      // la souris qui s'attarde tout en haut fait revenir les boutons
      if (e.clientY < 72) timer ??= window.setTimeout(reveal, 220);
      else if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
    };
    const onFocus = (e: FocusEvent) => {
      if (!(e.target as Element | null)?.closest?.("[data-cover-scroll-root]")) reveal();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("focusin", onFocus);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("focusin", onFocus);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [active]);

  const onGridScroll = (e: UIEvent<HTMLElement>, jump = false) => {
    const top = e.currentTarget.scrollTop;
    onTop(top);
    const m = memo.current;
    const d = top - m.last;
    m.last = top;
    // défilement posé par la grille (changement de recul) : ce n'est pas un geste de lecture,
    // le haut de l'écran ne bouge pas
    if (jump && top >= 24) {
      m.up = m.down = 0;
      return;
    }
    if (top < 24) {
      m.up = m.down = 0;
      if (hidden) setHidden(false);
      return;
    }
    if (d > 0) {
      m.down += d;
      m.up = 0;
      if (!hidden && m.down > 56 && top > 140) setHidden(true);
    } else if (d < 0) {
      m.up -= d;
      m.down = 0;
      if (hidden && m.up > 110) setHidden(false);
    }
  };
  return { hidden: active, onGridScroll };
}

type PcCategory = "all" | "installed" | "notInstalled" | "played" | "added" | "favorites";

const PC_CATEGORIES: [PcCategory, string][] = [
  ["all", "Tous les jeux"],
  ["installed", "Installés"],
  ["notInstalled", "Non installés"],
  ["played", "Récemment joués"],
  ["added", "Récemment ajoutés"],
  ["favorites", "Favoris"],
];

const RECENT_DAYS = 30;

/** Catégories de la bibliothèque PC. */
function inPcCategory(g: Game, cat: PcCategory, favorites: string[]): boolean {
  const recent = (iso?: string) => !!iso && Date.now() - Date.parse(iso) < RECENT_DAYS * 86_400_000;
  switch (cat) {
    case "installed":
      return isInstalled(g);
    case "notInstalled":
      return !isInstalled(g);
    case "played":
      return !!g.lastPlayedAt;
    case "added":
      return recent(g.addedAt);
    case "favorites":
      return isFavorite(g, favorites);
    default:
      return true;
  }
}
