import { SPRING } from "@/motion/tokens";
import { openOptions } from "@/input/options";
import { favoriteOption } from "@/components/game/gameOptions";
import { interfaceAsleep } from "@/services/attention";
import { Achievements } from "@/components/game/Achievements";
import { firstSentences } from "@/domain/sentences";
import "./sheetB.css";
import { PlayJournalFact } from "@/components/game/PlayJournal";
import { SavesPanel } from "@/components/extras/SavesPanel";
import { playJingle, stopJingle } from "@/services/jingles";
import { FriendsWithGame } from "@/components/social/FriendViews";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import type { Game, PcInstall } from "@/domain/types";
import { requirePlatform } from "@/domain/platforms";
import { relativeDay } from "@/domain/text";
import { stageAmbientGame, useIsDark, useReducedMotion, useScreenChrome } from "@/app/shellState";
import { useIsFavorite, useLibrary } from "@/services/library";
import { formatPlayTime } from "@/services/launcher";
import { badgeSource, canInstall, isInstalled, pcApi, pcInstallsOf, sourceInfo, storePlaytime } from "@/services/pc";
import { themeVars } from "@/theme/platformTheme";
import { mixHex } from "@/art/paint";
import { useArtPalette } from "@/art/usePalette";
import { caseFor, mediaLabel } from "@/three/cases/caseSpecs";
import { InspectController, type CaseView, type ShownSide } from "@/three/inspectController";
import { InspectViewer, use3D } from "@/three/lazy";
import { useGameManual } from "@/components/manual/useGameManual";
import { flightPending } from "@/three/handoff";
import { CoverFlight } from "@/components/game/CoverFlight";
import { useGamepad } from "@/input/gamepad";
import { useBack } from "@/input/useInput";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { InstallButton, PlayControls } from "@/components/library/PlayControls";
import { MediaModal } from "@/components/library/MediaModal";
import { UninstallModal } from "@/components/library/UninstallModal";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { sound } from "@/services/sound";
import { useSplitActive } from "@/services/secondScreen";
import { BARE_ZOOM, SPLIT_ZOOM, SplitSheet, leaveSplitSheet, remoteSheetBack, BareCaseHint, bareStepLabel, useBareCase, CorrectionModal, Dock, DockButton, DockDivider, FavoriteKey, FileDetails, GameTitle, HINT_PILL, Notice, SHEET_SURFACE, SheetTools, VersionKey, formatSize } from "./GameScreen";
import { useSettings } from "@/services/settings";
import { humanError } from "@/services/humanError";

/**
 * Fiche d'un jeu PC. La grande illustration du jeu remplit le fond (net, par
 * l'arrière-plan d'iBox) ; à gauche, le jeu dans son boîtier DVD PC en 3D
 * (s'ouvre, se retourne, montre son disque), comme pour les consoles ; à
 * droite, les informations et les versions disponibles (Steam, GOG, ajout
 * manuel…).
 */
export function PcGameSheet({ game }: { game: Game }) {
  useEffect(() => { playJingle(game.dbId); return stopJingle; }, [game.dbId]);
  const platform = requirePlatform("pc");
  const reduced = useReducedMotion();
  // boîtier en vol depuis l'étagère 3D : il se pose dans la visionneuse
  const [arriving] = useState(() => flightPending(game.id));
  // zone du boîtier : la jaquette cliquée y vole à l'ouverture de la fiche (même vol que les consoles)
  const caseZone = useRef<HTMLDivElement>(null);
  const favorite = useIsFavorite(game);
  const toggleFavorite = useLibrary((s) => s.toggleFavorite);
  const [, soft, accent] = useArtPalette(game);
  const [editingMedia, setEditingMedia] = useState(false);
  const [merging, setMerging] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [uninstalling, setUninstalling] = useState(false);
  const [saving, setSaving] = useState(false);
  // zone des touches en verre clair (même réglage que la fiche console)
  const clearSheet = useSettings((s) => s.clearSheet === true);
  const installs = pcInstallsOf(game);
  const canUninstall = installs.some((i) => i.installed || i.source === "manual");
  // infos du fichier : sous la fiche et dans « Plus » (§43.31)
  const fileRows: [string, string | undefined][] = [
    ["Développeur", game.developer],
    ["Éditeur", game.publisher],
    ["Taille", game.fileSize !== undefined && game.fileSize > 0 ? formatSize(game.fileSize) : undefined],
  ];
  const installed = isInstalled(game);

  // Le fond du jeu (bannière SteamGridDB ou jaquette floutée) s'affiche net derrière la fiche
  useEffect(() => stageAmbientGame(game), [game]);

  // boîtier 3D : ouvert, disque sorti
  const spec = caseFor("pc");
  const bare = useBareCase();
  // deux écrans, accueil en bas (§43.19) : ici le fond, le logo, le boîtier, Jouer et Favori ; le
  // reste sur l'écran du bas (`components/second/BottomSheet.tsx`), comme les consoles
  const split = useSplitActive();
  const controller = useMemo(() => new InspectController(split ? SPLIT_ZOOM : bare ? BARE_ZOOM : 1), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState(false);
  const [discOut, setDiscOut] = useState(false);
  const [onViewer, setOnViewer] = useState(false);
  useSplitSheetBack(split, open, discOut, setOpen, setDiscOut);
  useEffect(() => {
    const sync = () => setOnViewer(!!(document.activeElement as HTMLElement | null)?.closest("[data-viewer]"));
    sync();
    window.addEventListener("focusin", sync);
    return () => window.removeEventListener("focusin", sync);
  }, []);
  const backLabel = discOut ? mediaLabel(spec).putBack : open ? "Fermer" : "Retour";

  useScreenChrome({
    title: bare ? "" : game.title,
    platform,
    tint: [mixHex(accent, "#ffffff", 0.35), mixHex(soft, "#ffffff", 0.2)],
    hints: onViewer && bare
      ? [
          { keys: ["Entrée"], label: bareStepLabel(open, discOut, mediaLabel(spec)) },
          { keys: ["F"], label: "Options" },
          { keys: ["Q", "E"], label: "Jeu préc. / suiv." },
          { keys: ["Échap"], label: backLabel },
        ]
      : onViewer
      ? [
          { keys: ["←", "→"], label: "Pivoter" },
          { keys: ["Entrée"], label: open ? "Fermer" : "Ouvrir" },
          { keys: ["Q", "E"], label: "Jeu préc. / suiv." },
          { keys: ["Échap"], label: backLabel },
        ]
      : [
          { keys: ["↑", "↓", "←", "→"], label: "Naviguer" },
          { keys: ["Entrée"], label: "Valider" },
          { keys: ["Q", "E"], label: "Jeu préc. / suiv." },
          { keys: ["Échap"], label: backLabel },
        ],
  });

  const enter = (delay: number) => ({
    initial: { opacity: 0, y: reduced ? 0 : 18 },
    animate: { opacity: 1, y: 0 },
    transition: { ...SPRING.smooth, delay: reduced ? 0 : delay },
  });

  const closeCase = () => {
    // le boîtier se referme pendant le lancement, comme pour les consoles
    setDiscOut(false);
    setOpen(false);
    controller.setView("front");
  };
  if (split) {
    return (
      <SplitSheet
        game={game}
        platform={platform}
        caseZone={caseZone}
        viewer={<PcCase plain game={game} spec={spec} controller={controller} open={open} setOpen={setOpen} discOut={discOut} setDiscOut={setDiscOut} accent={accent} reduced={reduced} />}
        play={<PlayControls game={game} beforeLaunch={closeCase} />}
        favorite={favorite}
        onFavorite={() => void toggleFavorite(game)}
      />
    );
  }

  return (
    // même disposition que la fiche d'un jeu de console : le panneau à gauche, le boîtier à droite
    <div className="ibox-game relative grid h-full grid-cols-[minmax(24rem,31rem)_minmax(0,1fr)] gap-8 px-[3rem] pb-4" style={themeVars(platform)}>
      {/* ——— Informations ——— */}
      <motion.aside
        initial={{ opacity: 0, x: reduced ? 0 : -24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ ...SPRING.smooth, delay: 0.05 }}
        className={`${SHEET_SURFACE} mt-2 mb-3 flex min-h-0 flex-col overflow-y-auto px-6 pt-5 pb-5`}
        data-clear={clearSheet || undefined}
      >
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex flex-wrap items-center gap-x-2 text-[1.05rem] font-bold text-ink-soft">
            <PlatformGlyph glyph={platform.glyph} size={30} strokeWidth={3} />
            PC
            <span aria-hidden>·</span>
            <span className={installed ? "text-ink" : undefined}>{installed ? "Installé" : "Non installé"}</span>
            {game.isDemo && <span className="font-semibold">· démo</span>}
          </span>
        </div>

        {game.missing && (
          <Notice icon="lock" tone="warn">
            Exécutable introuvable : le jeu a peut-être été désinstallé ou déplacé.
          </Notice>
        )}

        {/* fiche organisée comme celle du bas de la Thor (§43.31, variante B) : titre, Jouer, actions en
            cartes, outils en pilules, repères en un panneau, description, infos */}
        <motion.div {...enter(0.1)} className="ibox-sheet-b mt-1">
          <div>
            <GameTitle game={game} />
            <FriendsWithGame title={game.title} platformId={game.platformId} />
          </div>
          {/* les versions (Steam, GOG, ajout manuel…) : une carte, comme le choix de version des consoles */}
          <div className="ibx2-sheet-main">
            {installs.length > 0 && (
              <VersionKey
                label={installs.length > 1
                  ? `Disponible sur ${installs.map((i) => sourceInfo(badgeSource(i)).name).join(" · ")}`
                  : `Version : ${sourceInfo(badgeSource(installs[0])).name}`}
                dots={installs.map((i) => sourceInfo(badgeSource(i)).color)}
              >
                <div className="flex flex-col divide-y divide-[var(--ibox-line)]">
                  {installs.map((inst) => (
                    <InstallRow key={inst.id} game={game} inst={inst} several={installs.length > 1} />
                  ))}
                </div>
              </VersionKey>
            )}
          </div>
          <div className="ibx2-sheet-keys">
            {game.dbId !== undefined && (
              <SheetTools
                game={game}
                onUninstall={canUninstall ? () => setUninstalling(true) : undefined}
                onSaves={() => setSaving(true)}
                onImages={() => setEditingMedia(true)}
                onVersions={() => setMerging(true)}
                onEdit={() => setCorrecting(true)}
                details={<FileDetails bare rows={fileRows} file={game.filePath || undefined} />}
              />
            )}
          </div>
          <FactStrip
            facts={[
              { icon: "clock", label: "Temps de jeu", value: playtimeLabel(game) },
              { icon: "play", label: "Dernière partie", value: game.lastPlayedAt ? relativeDay(game.lastPlayedAt) : undefined },
            ]}
            // le détail des parties lancées depuis iBox, au bout des repères
            extra={<PlayJournalFact game={game} />}
          />
          {/* trois phrases au plus, comme la fiche du bas (§43.17) */}
          {game.description && <p data-no-i18n className="ibox-sheet-text">{firstSentences(game.description, 3)}</p>}
          <FileDetails rows={fileRows} />
        </motion.div>
        {/* Jouer et le favori à leur place, en bas de la colonne ; collés au pied quand elle défile (§43.32) */}
        <div className="ibox-sheet-foot">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <PlayControls
                  game={game}
                  beforeLaunch={() => {
                    // le boîtier se referme pendant le lancement, comme pour les consoles
                    setDiscOut(false);
                    setOpen(false);
                    controller.setView("front");
                  }}
                />
              </div>
              <FavoriteKey favorite={favorite} onToggle={() => void toggleFavorite(game)} />
            </div>
        </div>
      </motion.aside>

      {/* ——— Boîtier DVD PC en 3D, les succès posés dessus comme pour les consoles ——— */}
      {/* jaquette cliquée dans une grille ou une rangée : elle vole jusqu'au boîtier, et y retourne au départ */}
      <CoverFlight gameId={game.id} target={caseZone} />
      <motion.div
        ref={caseZone}
        initial={{ opacity: 0, scale: reduced || arriving ? 1 : 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={SPRING.gentle}
        className="relative flex min-h-0 flex-col"
      >
        <PcCase wide game={game} spec={spec} controller={controller} open={open} setOpen={setOpen} discOut={discOut} setDiscOut={setDiscOut} accent={accent} reduced={reduced} />
        <div className="absolute top-4 left-5 z-20">
          <Achievements key={game.id} game={game} compact />
        </div>
      </motion.div>

      {editingMedia && game.dbId !== undefined && <MediaModal game={game} onClose={() => setEditingMedia(false)} />}
      {merging && <MergeVersions game={game} onClose={() => setMerging(false)} />}
      {correcting && <CorrectionModal game={game} onClose={() => setCorrecting(false)} />}
      {uninstalling && <UninstallModal game={game} onClose={() => setUninstalling(false)} />}
      {saving && game.dbId !== undefined && <SavesPanel gameId={game.dbId} title={game.title} pc onClose={() => setSaving(false)} />}
    </div>
  );
}

/**
 * Retour d'une fiche PC ou Android partagée (§43.19) : la fenêtre du bas, puis le disque, puis le
 * boîtier, puis l'accueil (croix au menu du bas). Passe avant celui du boîtier (`PcCase`).
 */
export function useSplitSheetBack(split: boolean, open: boolean, discOut: boolean, setOpen: (v: boolean) => void, setDiscOut: (v: boolean) => void) {
  useBack(() => {
    if (remoteSheetBack()) return "quiet";
    if (discOut) {
      setDiscOut(false);
      sound.play("mediaIn");
      return "quiet";
    }
    if (open) {
      setOpen(false);
      sound.play("caseClose");
      return "quiet";
    }
    return leaveSplitSheet();
  }, split);
}

export function MergeVersions({ game, onClose }: { game: Game; onClose: () => void }) {
  const games = useLibrary((s) => s.realGames);
  const reload = useLibrary((s) => s.reload);
  const [query, setQuery] = useState(game.title);
  const [selected, setSelected] = useState<Game | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const matches = games.filter((g) => g.platformId === "pc" && g.dbId !== undefined && g.id !== game.id
    && pcInstallsOf(g).length > 0 && g.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const merge = async () => {
    if (busy || game.dbId === undefined || selected?.dbId === undefined) return;
    setBusy(true);
    try {
      await pcApi.mergeGames(game.dbId, selected.dbId);
      await reload();
      onClose();
    } catch (e) {
      setError(humanError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Regrouper une version" subtitle={game.title} onClose={onClose}>
      {selected ? (
        <div className="space-y-3">
          <p>Ajouter les versions de <strong>{selected.title}</strong> à cette fiche ?</p>
          <Button autoFocusScreen disabled={busy} onClick={() => void merge()}>Confirmer le regroupement</Button>
          <Button disabled={busy} onClick={() => setSelected(null)}>Retour</Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <input data-focusable data-autofocus aria-label="Chercher un jeu PC" className="ibox-focusable rounded-lg bg-cream-deep px-3 py-2"
            value={query} onChange={(e) => setQuery(e.target.value)} />
          {matches.slice(0, 30).map((candidate) => (
            <Button key={candidate.id} onClick={() => setSelected(candidate)}>
              {candidate.title} · {pcInstallsOf(candidate).map((i) => sourceInfo(i.source).short).join(", ")}
            </Button>
          ))}
          {!matches.length && <p>Aucun autre jeu PC correspondant.</p>}
          {matches.length > 30 && <p>Précisez le titre pour afficher les autres résultats.</p>}
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-peach-deep">{error}</p>}
    </Modal>
  );
}

/**
 * Le jeu dans son boîtier DVD PC : même visionneuse que les consoles (glisser
 * pour tourner, ouvrir, voir le dos, la tranche et le disque), dans la colonne
 * de gauche ; la barre d'outils est réduite aux icônes pour tenir dans la largeur.
 */
export function PcCase({ game, spec, controller, open, setOpen, discOut, setDiscOut, accent, reduced, wide = false, plain = false }: {
  game: Game;
  spec: ReturnType<typeof caseFor>;
  controller: InspectController;
  open: boolean;
  setOpen: (v: boolean) => void;
  discOut: boolean;
  setDiscOut: (v: boolean) => void;
  accent: string;
  reduced: boolean;
  /** Grande colonne (fiche PC) : libellés de la barre des faces et aide à droite, comme les consoles. */
  wide?: boolean;
  /** Fiche partagée entre les deux écrans (§43.19) : le boîtier seul, sans aide ni barre des faces. */
  plain?: boolean;
}) {
  const dark = useIsDark();
  // colonne étroite (fiche Android) : icônes seules ; grande colonne : la barre se resserre d'elle-même
  const compact = wide ? undefined : true;
  const padActive = useGamepad((g) => g.active);
  // vue sans 3D (jaquette à plat) : rien à faire tourner
  const threeD = use3D();
  const media = mediaLabel(spec);
  const [view, setView] = useState<ShownSide>("front");
  const manual = useGameManual(game);

  const toggleOpen = () => {
    if (open) {
      setDiscOut(false);
      setOpen(false);
      sound.play("caseClose");
    } else {
      controller.setView("front");
      setView("front");
      setOpen(true);
      sound.play("caseOpen");
    }
  };
  const toggleDisc = () => {
    if (discOut) {
      setDiscOut(false);
      sound.play("mediaIn");
      return;
    }
    controller.setView("front");
    setView("front");
    if (!open) sound.play("caseOpen");
    setOpen(true);
    setDiscOut(true);
    window.setTimeout(() => sound.play("mediaOut"), open ? 0 : 260);
  };
  // sans barre des faces : mêmes gestes que la fiche console (`useBareCase`)
  const bare = useBareCase();
  const step = () => {
    if (!open) toggleOpen();
    else if (!discOut) toggleDisc();
    else {
      setDiscOut(false);
      setOpen(false);
      sound.play("mediaIn");
      window.setTimeout(() => sound.play("caseClose"), 220);
    }
  };
  const flip = () => {
    if (!open && view === "front") return show("back");
    if (open) {
      setDiscOut(false);
      setOpen(false);
      sound.play("caseClose");
    }
    controller.reset();
    setView("front");
  };  // Y sur le boîtier : ses options, comme partout (retourner, favori), docs/design/touches-manette.md
  const caseOptions = () => {
    if (!game) return;
    openOptions(document.activeElement instanceof HTMLElement ? document.activeElement : null, game.title, [
      { id: "flip", label: "Retourner", icon: "flip", run: flip },
      favoriteOption(game),
    ]);
  };

  const show = (v: CaseView) => {
    if (open && v !== "front") {
      setDiscOut(false);
      setOpen(false);
      sound.play("caseClose");
    }
    controller.setView(v);
    setView(v);
  };

  // « Retour » range d'abord le disque, puis referme le boîtier, puis quitte la fiche
  // (enregistré une fois : une fenêtre ouverte depuis la fiche garde son Retour)
  useBack(() => {
    if (discOut) {
      setDiscOut(false);
      sound.play("mediaIn");
      return "quiet";
    }
    if (open) {
      setOpen(false);
      sound.play("caseClose");
      return "quiet";
    }
    return false;
  });

  // boutons de face à jour après une rotation libre
  useEffect(() => {
    const id = window.setInterval(() => interfaceAsleep() || setView(controller.currentView()), 250);
    return () => window.clearInterval(id);
  }, [controller]);

  return (
    // le boîtier se pose directement sur l'illustration du jeu, sans voile
    <section className={plain ? "relative h-full overflow-hidden" : `relative min-h-[22rem] flex-1 overflow-hidden rounded-xl ${wide ? "@container" : ""}`}>
      <InspectViewer
        game={game}
        spec={spec}
        controller={controller}
        open={open}
        discOut={discOut}
        reduced={reduced}
        tint={accent}
        dark={dark}
        onToggleOpen={toggleOpen}
        manualOut={manual.reading}
        onOpenManual={manual.open}
        onTap={bare ? step : undefined}
        onFlip={bare ? caseOptions : undefined}
      />
      {bare && !plain && <BareCaseHint />}
      {threeD && !bare && !plain && (
        <div className={wide ? `${HINT_PILL} top-5 right-6 @max-[36rem]:hidden` : `${HINT_PILL} top-3 left-1/2 -translate-x-1/2 !text-[0.74rem]`}>
          <Icon name="reset" size="1em" /> {padActive ? "Stick droit pour tourner" : "Glisser pour tourner"}
        </div>
      )}
      {!bare && !plain && (
      <Dock>
        <DockButton compact={compact} primary icon={open ? "close" : "open"} label={open ? "Fermer" : "Ouvrir"} active={open} onClick={toggleOpen} />
        <DockDivider />
        <DockButton compact={compact} icon="front" label="Face" active={view === "front" && !open} onClick={() => show("front")} />
        <DockButton compact={compact} icon="backFace" label="Dos" active={view === "back"} onClick={() => show("back")} />
        <DockButton compact={compact} icon="spine" label="Tranche" active={view === "spine"} onClick={() => show("spine")} />
        <DockDivider />
        <DockButton compact={compact} icon="disc" label={discOut ? media.out : media.noun} active={discOut} onClick={toggleDisc} />
        {manual.available && <DockButton compact={compact} icon="manual" label="Manuel" active={manual.reading} onClick={manual.open} />}
        <DockButton
          compact={compact}
          icon="reset"
          label="Recentrer"
          onClick={() => {
            controller.reset();
            setView("front");
          }}
        />
      </Dock>
      )}
      {manual.view}
    </section>
  );
}

/** Une version du jeu : boutique, statut, choix de la version lancée, retrait. */
export function InstallRow({ game, inst, several }: { game: Game; inst: PcInstall; several: boolean }) {
  const reload = useLibrary((s) => s.reload);
  const [splitting, setSplitting] = useState(false);
  const [splitTitle, setSplitTitle] = useState(game.title);
  const [splitBusy, setSplitBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const real = game.dbId !== undefined;
  const info = sourceInfo(badgeSource(inst));
  const where = inst.source === "manual" ? inst.launchTarget : inst.installed ? inst.installDir : null;

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await reload();
      sound.play("select");
    } catch (e) {
      sound.play("error");
      setError(humanError(e));
    }
  };

  return (
    // une version par bloc : nom et état sur une ligne, emplacement dessous, actions sur leur rangée
    <div className="py-3">
      <div className="flex min-w-0 items-start gap-2.5">
      <span className="mt-1.5 h-3 w-3 shrink-0 rounded-full" style={{ background: info.color }} />
      <div className="min-w-0 flex-1">
        <div className="text-[0.95rem] font-bold text-ink">
          {info.name}
          <span className={`ml-2 text-[0.78rem] font-bold ${inst.installed ? "text-[var(--accent-deep)]" : "text-ink-faint"}`}>
            {inst.installed ? "Installé" : "Non installé"}
          </span>
          {several && inst.preferred && <span className="ml-2 text-[0.78rem] font-bold text-ink-soft">· lancé par « Jouer »</span>}
          {several && inst.hidden && <span className="ml-2 text-[0.78rem] font-bold text-ink-soft">· masquée</span>}
        </div>
        {where && <div className="truncate font-mono text-[0.74rem] text-ink-soft" title={where}>{where}</div>}
        {error && <div className="text-[0.78rem] font-bold text-peach-deep">{error}</div>}
      </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-2 pl-[1.375rem] empty:hidden [&>.ibox-btn]:!h-9 [&>.ibox-btn]:!px-3.5 [&>.ibox-btn]:text-[0.85rem]">
      {real && several && canInstall(inst) && <InstallButton installId={inst.id} source={inst.source} size="md" variant="secondary" />}
      {real && several && !inst.preferred && inst.installed && (
        <Button cue="toggle" onClick={() => void run(() => pcApi.setPreferred(inst.id))}>
          Préférer cette version
        </Button>
      )}
      {real && several && (
        <Button onClick={() => { setError(null); setSplitting(true); }}>Dissocier cette version</Button>
      )}
      {splitting && (
        <Modal title="Dissocier cette version" subtitle={info.name} onClose={() => { if (!splitBusy) setSplitting(false); }}>
          <label className="flex flex-col gap-2 font-bold">
            Titre de la nouvelle fiche
            <input data-focusable data-autofocus className="ibox-focusable rounded-lg bg-cream-deep px-3 py-2"
              value={splitTitle} disabled={splitBusy} onChange={(e) => setSplitTitle(e.target.value)} />
          </label>
          <p className="my-3 text-sm text-ink-soft">Les illustrations et l’historique restent sur la fiche actuelle.</p>
          <Button disabled={splitBusy || !splitTitle.trim()} onClick={() => {
            setSplitBusy(true);
            void run(async () => {
              await pcApi.splitInstall(inst.id, splitTitle);
              setSplitting(false);
            }).finally(() => setSplitBusy(false));
          }}>Créer la fiche séparée</Button>
          {error && <p role="alert" className="mt-2 text-peach-deep">{error}</p>}
        </Modal>
      )}
      {/* une version seule : « Masquer » en bas de fiche masque le jeu entier, pour tous les jeux */}
      {real && several && inst.hidden && (
        <Button cue="toggle" icon="reset" onClick={() => void run(() => pcApi.setHidden(inst.id, false))}>
          Réafficher
        </Button>
      )}
      {real && several && !inst.hidden && inst.source !== "manual" && (
        <Button
          cue={confirm ? "back" : "toggle"}
          icon="lock"
          onClick={() => (confirm ? void run(() => pcApi.setHidden(inst.id, true)) : setConfirm(true))}
          title="Cette version n'est plus lancée ni proposée ; le jeu reste dans la bibliothèque. « Réafficher » la rétablit."
        >
          {confirm ? "Confirmer" : "Masquer cette version"}
        </Button>
      )}
      {real && inst.source === "manual" && (
        <Button
          icon="folder"
          onClick={() => void (async () => {
            const p = await pcApi.pickExe();
            if (p) await run(() => pcApi.changeExe(inst.id, p));
          })()}
          title="Après une mise à jour qui change le programme du jeu : la fiche et le temps de jeu restent"
        >
          Changer l'exécutable…
        </Button>
      )}
      {real && inst.source === "manual" && (
        <Button
          cue={confirm ? "back" : "toggle"}
          icon="reset"
          onClick={() => (confirm ? void run(() => pcApi.removeInstall(inst.id)) : setConfirm(true))}
          title="Retire le jeu de la bibliothèque iBox ; le fichier reste sur le disque"
        >
          {confirm ? "Confirmer le retrait" : "Retirer"}
        </Button>
      )}
      </div>
    </div>
  );
}

/** Temps de jeu : celui suivi par iBox, ou celui de la boutique s'il est plus grand. */
/** Les informations connues du jeu, en pastilles ; rien n'est affiché pour ce qui manque. */
export function FactStrip({ facts, extra }: { facts: { icon: IconName; label: string; value?: string | number }[]; extra?: ReactNode }) {
  const known = facts.filter((f) => f.value !== undefined && f.value !== null && f.value !== "");
  if (known.length === 0 && !extra) return null;
  return (
    <dl className="mt-5 flex flex-wrap items-center gap-x-8 gap-y-3">
      {known.map((f) => (
        <div key={f.label} className="flex items-center gap-3">
          <Icon name={f.icon} size={28} className="shrink-0 text-ink" />
          <div className="min-w-0">
            <dt className="text-[0.66rem] font-extrabold text-ink-soft">{f.label}</dt>
            <dd className="max-w-[16rem] truncate text-[0.98rem] font-bold text-ink">{f.value}</dd>
          </div>
        </div>
      ))}
      {extra && <div className="flex items-center">{extra}</div>}
    </dl>
  );
}

export function playtimeLabel(game: Game): string | undefined {
  const store = storePlaytime(game);
  const own = game.playSeconds ?? 0;
  if (store && store * 60 > own) return `${formatPlayTime(store * 60)} (${sourceInfo(pcInstallsOf(game)[0]?.source ?? "").short})`;
  if (own) return formatPlayTime(own);
  // lancé sans temps compté (partie très courte, ancien iBox) : rien plutôt que « Pas encore joué »
  // à côté de « Dernière partie : il y a 4 semaines »
  return game.dbId !== undefined && !game.lastPlayedAt ? "Pas encore joué" : undefined;
}
