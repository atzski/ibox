import { byteUnits, uiLocale } from "@/i18n";
import { openOptions } from "@/input/options";
import { favoriteOption } from "@/components/game/gameOptions";
import { saved } from "@/services/saved";
import "./gameTools.css";
import "./sheetB.css";
import { firstSentences } from "@/domain/sentences";
import { interfaceAsleep } from "@/services/attention";
import { SPRING, TWEEN } from "@/motion/tokens";
import { Achievements } from "@/components/game/Achievements";
import { JinglePicker } from "@/components/game/JinglePicker";
import { GameAddons } from "@/components/game/GameAddons";
import { isTauri } from "@/services/native";
import { PlayJournalFact } from "@/components/game/PlayJournal";
import { VersionPicker, VersionsModal, familyOf, preferredVersion, versionLabel } from "@/components/game/Versions";
import { Popover } from "@/components/ui/Popover";
import { useIconTip } from "@/components/ui/IconBar";
import { playJingle, stopJingle } from "@/services/jingles";
import { FriendsWithGame } from "@/components/social/FriendViews";
import { createContext, forwardRef, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { CoverFlight } from "@/components/game/CoverFlight";
import { AnimatePresence, motion } from "motion/react";
import { setGameHidden, useGame, useIsFavorite, useLibrary } from "@/services/library";
import { stageAmbientGame, useIsDark, useScreenChrome, useReducedMotion } from "@/app/shellState";
import { trimStyle, useImageInfo } from "@/art/imageTone";
import { useMediaUrl } from "@/art/useMediaUrl";
import { requirePlatform } from "@/domain/platforms";
import { caseFor, mediaLabel } from "@/three/cases/caseSpecs";
import { InspectController, type CaseView, type ShownSide } from "@/three/inspectController";
import { InspectViewer, use3D } from "@/three/lazy";
import { fingerInput } from "@/input/finger";
import { useGamepad } from "@/input/gamepad";
import { FactStrip, PcGameSheet } from "./PcGameSheet";
import { AndroidAppSheet } from "./AndroidAppSheet";
import { themeVars } from "@/theme/platformTheme";
import { mixHex } from "@/art/paint";
import { useArtPalette } from "@/art/usePalette";
import { metadataApi } from "@/services/metadata";
import { useNav } from "@/app/navigation";
import { useGameSiblings } from "./gameSiblings";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { Button, Segmented } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { UninstallModal } from "@/components/library/UninstallModal";
import { MediaModal } from "@/components/library/MediaModal";
import { SavesPanel } from "@/components/extras/SavesPanel";
import { PlayControls } from "@/components/library/PlayControls";
import { GameSmartConfig } from "@/components/smartconfig/GameSmartConfig";
import { DualPlayMark, DualScreenKey } from "@/components/library/DualScreenKey";
import { ScreenLayoutKey } from "@/components/library/ScreenLayoutPrompt";
import { useGameManual } from "@/components/manual/useGameManual";
import { formatPlayTime } from "@/services/launcher";
import { relativeDay } from "@/domain/text";
import { PlatformPicker } from "@/components/platform/PlatformPicker";
import { Icon, type IconName } from "@/components/ui/Icon";
import { EmptyState } from "@/components/ui/Section";
import { sound } from "@/services/sound";
import { useBack } from "@/input/useInput";
import { useCapability } from "@/services/capabilities";
import { useSettings } from "@/services/settings";
import type { Game, Platform } from "@/domain/types";
import { humanError } from "@/services/humanError";
import { pushKeyToBottom, useSplitActive } from "@/services/secondScreen";
import { SHEET_UP, SPLIT_MENU, useSplit } from "@/app/split";

export function GameScreen({ gameId, siblings }: { gameId: string; siblings?: string[] }) {
  const game = useGame(gameId);
  useGameSiblings(game, siblings);
  if (!game) {
    return (
      <EmptyState icon={<Icon name="disc" size="3rem" />} title="Jeu introuvable" body="Ce jeu ne fait plus partie de la collection." />
    );
  }
  // le PC n'a pas de boîtier physique : fiche immersive dédiée
  if (game.platformId === "pc") return <PcGameSheet game={game} />;
  // application Android : même fiche immersive, boîtier DVD « ANDROID »
  if (game.platformId === "android") return <AndroidAppSheet game={game} />;
  return <GameSheet game={game} />;
}

function GameSheet({ game }: { game: Game }) {
  useEffect(() => { playJingle(game.dbId); return stopJingle; }, [game.dbId]);
  const platform = requirePlatform(game.platformId);
  const spec = caseFor(platform);
  const media = mediaLabel(spec);
  const padActive = useGamepad((g) => g.active);
  // pas de barre des faces sous le boîtier, qui prend la place (`useBareCase`)
  const bare = useBareCase();
  const compactDock = bare && window.innerWidth < 1000;
  // jaquette à plat (sans 3D) sur cet écran étroit : la pastille des succès, en entier, couvrait
  // son bandeau du haut ; elle n'y garde que son anneau (libellé au focus)
  const threeD = use3D();
  const ringOnly = compactDock && !threeD;
  const keyboard = useCapability("keyboard");
  const reduced = useReducedMotion();
  const dark = useIsDark();
  const favorite = useIsFavorite(game);
  // infos du fichier : sous la fiche et dans « Plus » (§43.31)
  const fileRows: [string, string | undefined][] = [
    ["Développeur", game.developer],
    ["Identifiant", game.serial],
    ["Région", game.region],
    ["Taille", game.fileSize !== undefined ? formatSize(game.fileSize) : undefined],
    ["Disques", (game.discCount ?? 0) > 1 ? String(game.discCount) : undefined],
    ["Reconnu par", game.idMethod ? ID_METHODS[game.idMethod] : undefined],
  ];
  const toggleFavorite = useLibrary((s) => s.toggleFavorite);
  // zone des touches en verre clair (touche en haut du panneau, ou Paramètres › Apparence)
  const clearSheet = useSettings((s) => s.clearSheet === true);
  // deux écrans, accueil en bas (§43.13) : ici le fond, le logo, le boîtier, Jouer et Favori ; le
  // reste de la fiche est sur l'écran du bas (`components/second/BottomSheet.tsx`)
  const split = useSplitActive();
  const splitRef = useRef(split);
  splitRef.current = split;
  const controller = useMemo(() => new InspectController(split ? SPLIT_ZOOM : bare ? BARE_ZOOM : 1), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState(false);
  // zone du boîtier : la jaquette cliquée y vole à l'ouverture de la fiche
  const caseZone = useRef<HTMLElement>(null);
  const [discOut, setDiscOut] = useState(false);
  const [view, setView] = useState<ShownSide>("front");
  const [correcting, setCorrecting] = useState(false);
  const [editingMedia, setEditingMedia] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uninstalling, setUninstalling] = useState(false);
  const [versioning, setVersioning] = useState(false);
  const [versionId, setVersionId] = useState<string>();
  const version = familyOf(game).find((v) => v.id === versionId) ?? preferredVersion(game);
  const manual = useGameManual(game);

  const [, soft, accent] = useArtPalette(game);
  // Fond du jeu (SteamGridDB « hero », sinon jaquette floutée) : affiché net par l'arrière-plan
  useEffect(() => stageAmbientGame(game), [game]);
  const go = useNav((s) => s.go);
  const noCover = game.dbId !== undefined && !(game.media ?? []).some((m) => m.kind === "front" || m.kind === "full");
  const [sgdbKey, setSgdbKey] = useState<boolean | null>(null);
  useEffect(() => {
    if (!noCover) return;
    void metadataApi
      .status()
      .then((s) => setSgdbKey(s.steamgriddbKey))
      .catch(() => setSgdbKey(null));
  }, [noCover]);

  // La barre d'aide suit l'élément sélectionné : boîtier 3D ou boutons (Jouer…)
  const [onViewer, setOnViewer] = useState(false);
  useEffect(() => {
    const sync = () => setOnViewer(!!(document.activeElement as HTMLElement | null)?.closest("[data-viewer]"));
    sync();
    window.addEventListener("focusin", sync);
    return () => window.removeEventListener("focusin", sync);
  }, []);

  const backLabel = discOut ? media.putBack : open ? "Fermer" : "Retour";
  useScreenChrome({
    // sur Android le titre n'est que dans le panneau : la barre garde le retour seul
    title: bare ? "" : game.title,
    platform,
    tint: [mixHex(accent, "#ffffff", 0.35), mixHex(soft, "#ffffff", 0.2)],
    hints: onViewer && bare
      ? [
          { keys: ["Entrée"], label: bareStepLabel(open, discOut, media) },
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

  // Sons « physiques » : charnière pour les boîtiers, plateau pour les boîtes
  const openCue = spec.model === "box" ? "trayOpen" : "caseOpen";
  const closeCue = spec.model === "box" ? "trayClose" : "caseClose";

  const toggleOpen = () => {
    if (open) {
      setDiscOut(false);
      setOpen(false);
      sound.play(closeCue);
    } else {
      controller.setView("front");
      setView("front");
      setOpen(true);
      sound.play(openCue);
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
    if (!open) sound.play(openCue);
    setOpen(true);
    setDiscOut(true);
    window.setTimeout(() => sound.play("mediaOut"), open ? 0 : 260);
  };

  const show = (v: CaseView) => {
    if (open && v !== "front") {
      setDiscOut(false);
      setOpen(false);
      sound.play(closeCue);
    }
    controller.setView(v);
    setView(v);
  };

  // Android, sans barre des faces : un toucher (ou A) fait avancer le boîtier — ouvrir, sortir le
  // disque, le ranger en refermant —, Y le retourne puis le recentre
  const step = () => {
    if (!open) toggleOpen();
    else if (!discOut) toggleDisc();
    else {
      setDiscOut(false);
      setOpen(false);
      sound.play("mediaIn");
      window.setTimeout(() => sound.play(closeCue), 220);
    }
  };
  const flip = () => {
    if (!open && view === "front") return show("back");
    if (open) {
      setDiscOut(false);
      setOpen(false);
      sound.play(closeCue);
    }
    controller.reset();
    setView("front");
  };  // Y sur le boîtier : ses options, comme partout (retourner, favori), docs/design/touches-manette.md
  const caseOptions = () => {
    if (!game) return;
    openOptions(document.activeElement instanceof HTMLElement ? document.activeElement : null, game.title, [
      { id: "flip", label: bareFlipLabel(open, view), icon: "flip", run: flip },
      favoriteOption(game),
    ]);
  };


  // « Retour » range d'abord le disque, puis referme la boîte, puis quitte l'écran
  // (enregistré une fois : une fenêtre ouverte depuis la fiche garde son Retour)
  useBack(() => {
    // fiche du bas avec une fenêtre ouverte (SmartConfig, Plus…) : B la referme, en bas
    if (splitRef.current && remoteSheetBack()) return "quiet";
    if (discOut) {
      setDiscOut(false);
      sound.play("mediaIn");
      return "quiet";
    }
    if (open) {
      setOpen(false);
      sound.play(closeCue);
      return "quiet";
    }
    // on referme la fiche du jeu
    if (splitRef.current) return leaveSplitSheet();
    if (!useNav.getState().back()) return false;
    sound.play("sheetClose");
    return "quiet";
  });

  // Synchronise l'état des boutons de face après une rotation libre
  useEffect(() => {
    const id = window.setInterval(() => interfaceAsleep() || setView(controller.currentView()), 250);
    return () => window.clearInterval(id);
  }, [controller]);

  const viewer = (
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
  );
  const beforeLaunch = () => {
    // le boîtier se referme pendant l'animation de lancement
    setDiscOut(false);
    setOpen(false);
    controller.setView("front");
    setView("front");
  };

  if (split) {
    return (
      <SplitSheet
        game={game}
        platform={platform}
        caseZone={caseZone}
        viewer={viewer}
        play={<><DualPlayMark game={version} /><PlayControls game={version} beforeLaunch={beforeLaunch} /></>}
        favorite={favorite}
        onFavorite={() => void toggleFavorite(game)}
      >
        {manual.view}
      </SplitSheet>
    );
  }

  return (
    <div className="ibox-game relative grid h-full grid-cols-[minmax(24rem,31rem)_minmax(0,1fr)] gap-8 px-[3rem] pb-4" style={themeVars(platform)}>
      {/* ——— Informations ——— */}
      <motion.aside
        initial={{ opacity: 0, x: -24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ ...SPRING.smooth, delay: 0.05 }}
        className={`${SHEET_SURFACE} mt-2 mb-3 flex min-h-0 flex-col overflow-y-auto px-6 pt-5 pb-5`}
        data-clear={clearSheet || undefined}
      >
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex w-fit items-center gap-2.5 text-[1.05rem] font-bold text-ink-soft">
            <PlatformGlyph glyph={platform.glyph} size={30} strokeWidth={3} />
            {platform.name}
            {game.isDemo && <span className="font-semibold">· démo</span>}
          </span>
        </div>

        {game.missing && <MissingNotice game={game} />}
        {noCover && sgdbKey === false && !game.missing && (
          <Notice icon="key" tone="accent">
            Pas de jaquette : ajoutez la clé gratuite de la galerie en ligne pour la récupérer.{" "}
            <button data-focusable onClick={() => go({ name: "settings", category: "images" })} className="ibox-focusable font-extrabold underline underline-offset-2 [--ring-radius:8px]">
              Ajouter la clé
            </button>
          </Notice>
        )}
        {game.mediaStatus === "ambiguous" && !game.missing && (
          <Notice icon="front" tone="accent">
            Plusieurs jaquettes possibles : choisissez la bonne dans « Images ».
          </Notice>
        )}
        {game.needsReview && !game.missing && (
          <Notice icon="sparkle" tone="accent">
            Console incertaine : vérifiez-la avec « Modifier ».
          </Notice>
        )}

        {/* fiche organisée comme celle du bas de la Thor (§43.31, variante B) : titre, Jouer, actions en
            cartes, outils en pilules, repères en un panneau, description, infos */}
        <div className="ibox-sheet-b mt-1">
        <div>
          <GameTitle game={game} />
          <FriendsWithGame title={game.title} platformId={game.platformId} />
        </div>
        {/* la version lancée (régions, révisions), SmartConfig et les 2 écrans : des cartes égales */}
        <div className="ibx2-sheet-main">
          {familyOf(game).length > 1 && (
            <VersionKey label={`Version : ${versionLabel(version)}`}>
              <VersionPicker game={game} value={version} onChange={(v) => setVersionId(v.id)} />
            </VersionKey>
          )}
          {version.dbId !== undefined && <GameSmartConfig game={{ dbId: version.dbId, title: version.title, platformName: platform.name }} />}
          <DualScreenKey game={version} />
        </div>
        {/* outils du jeu : mêmes touches et même ordre que la fiche PC, en pilules */}
        <div className="ibx2-sheet-keys">
          {version.dbId !== undefined && <ScreenLayoutKey gameId={version.dbId} title={version.title} platformId={version.platformId} />}
          {game.dbId !== undefined && (
            <SheetTools
              game={game}
              onUninstall={!version.missing && version.dbId !== undefined ? () => setUninstalling(true) : undefined}
              versions={game.variants?.length ? game.variants.length + 1 : undefined}
              onSaves={() => setSaving(true)}
              onImages={() => setEditingMedia(true)}
              onVersions={() => setVersioning(true)}
              onEdit={() => setCorrecting(true)}
              details={<FileDetails bare rows={fileRows} file={game.filePath} />}
            />
          )}
        </div>
        <FactStrip
          facts={[
            { icon: "clock", label: "Temps de jeu", value: (game.playSeconds ?? 0) > 0 ? formatPlayTime(game.playSeconds!) : game.dbId !== undefined && !game.lastPlayedAt ? "Pas encore joué" : undefined },
            { icon: "play", label: "Dernière partie", value: game.lastPlayedAt ? relativeDay(game.lastPlayedAt) : undefined },
          ]}
          // le détail des parties lancées depuis iBox, au bout des repères
          extra={<PlayJournalFact game={game} />}
        />
        {/* mises à jour et DLC Wii U / Switch rattachés au jeu, à installer dans l'émulateur */}
        <GameAddons game={game} />
        {/* trois phrases au plus, comme la fiche du bas (§43.17) */}
        {game.description && <p data-no-i18n className="ibox-sheet-text">{firstSentences(game.description, 3)}</p>}
        <FileDetails rows={fileRows} />
        </div>
        {/* Jouer et le favori à leur place, en bas de la colonne ; collés au pied quand elle défile (§43.32) */}
        <div className="ibox-sheet-foot">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <PlayControls
                game={version}
                beforeLaunch={() => {
                  // le boîtier se referme pendant l'animation de lancement
                  setDiscOut(false);
                  setOpen(false);
                  controller.setView("front");
                  setView("front");
                }}
              />
            </div>
            <FavoriteKey favorite={favorite} onToggle={() => void toggleFavorite(game)} />
          </div>
        </div>

        {correcting && <CorrectionModal game={game} onClose={() => setCorrecting(false)} />}
        {editingMedia && <MediaModal game={game} onClose={() => setEditingMedia(false)} />}
        {saving && game.dbId !== undefined && <SavesPanel gameId={game.dbId} title={game.title} onClose={() => setSaving(false)} />}
        {versioning && <VersionsModal game={game} onClose={() => setVersioning(false)} />}
        {uninstalling && <UninstallModal game={version} onClose={() => setUninstalling(false)} />}
        {manual.view}
      </motion.aside>

      {/* ——— Boîtier 3D ——— */}
      <CoverFlight gameId={game.id} target={caseZone} />
      <motion.section
        ref={caseZone}
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={SPRING.gentle}
        // le boîtier se pose directement sur l'illustration du jeu, sans voile
        className="@container relative min-h-0 overflow-hidden rounded-xl"
      >
        <>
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
            <div className="absolute top-4 left-5 z-20">
              <Achievements key={game.id} game={game} compact ringOnly={ringOnly} />
            </div>
            {/* colonne étroite : l'aide au geste, accessoire, laisse la place à la pastille des succès */}
            {bare && <BareCaseHint />}
            {!bare && (
            <div className={`${HINT_PILL} top-5 right-6 @max-[36rem]:hidden`}>
              <Icon name="reset" size="1em" /> {padActive ? "Stick droit pour tourner · gâchettes pour zoomer" : keyboard ? "Glisser pour tourner · molette pour zoomer" : "Glisser pour tourner"}
            </div>
            )}
            {!bare && (
            <Dock>
              <DockButton compact={compactDock} icon={open ? "close" : "open"} label={open ? "Fermer" : "Ouvrir"} active={open} onClick={toggleOpen} primary />
              <DockDivider />
              <DockButton compact={compactDock} icon="front" label="Face" active={view === "front" && !open} onClick={() => show("front")} />
              <DockButton compact={compactDock} icon="backFace" label="Dos" active={view === "back"} onClick={() => show("back")} />
              <DockButton compact={compactDock} icon="spine" label="Tranche" active={view === "spine"} onClick={() => show("spine")} />
              <DockDivider />
              <DockButton compact={compactDock} icon="disc" label={discOut ? media.out : media.noun} active={discOut} onClick={toggleDisc} />
              {manual.available && <DockButton compact={compactDock} icon="manual" label="Manuel" active={manual.reading} onClick={manual.open} />}
              <DockButton
                compact={compactDock}
                icon="reset"
                label="Recentrer"
                onClick={() => {
                  controller.reset();
                  setView("front");
                }}
              />
            </Dock>
            )}
        </>
      </motion.section>
    </div>
  );
}

/**
 * Fiche sans barre des faces sous le boîtier (Android, demande de atzski du 10/12/2026 : « ça prend
 * de la place pour rien ») : le boîtier prend la place, et ses gestes passent sur lui — toucher ou A
 * pour avancer (ouvrir, sortir le disque, ranger), Y pour retourner puis recentrer, glisser ou stick
 * droit pour tourner, gâchettes pour zoomer, toucher le livret pour le manuel.
 */
/** Touches que la croix rejoue sur la fiche du bas (§43.13). */
/**
 * Haut d'une fiche partagée entre les deux écrans (§43.13, consoles ; §43.19, PC et applications
 * Android) : rien à faire défiler, le boîtier prend la place ; le logo (ou le titre) en haut à
 * gauche, Jouer et Favori dessous, puis le passage vers la fiche du bas.
 */
export function SplitSheet({ game, platform, caseZone, viewer, play, favorite, onFavorite, children }: {
  game: Game;
  platform: Platform;
  caseZone: RefObject<HTMLElement | null>;
  viewer: ReactNode;
  play: ReactNode;
  favorite: boolean;
  onFavorite: () => void;
  children?: ReactNode;
}) {
  const logo = useMediaUrl(game, "logo");
  const logoInfo = useImageInfo(logo);
  return (
    <div className="ibox-game relative flex h-full flex-col px-[3rem] pb-2" style={themeVars(platform)}>
      <CoverFlight gameId={game.id} target={caseZone} />
      <motion.section
        ref={caseZone as RefObject<HTMLElement>}
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={SPRING.gentle}
        className="@container relative min-h-0 flex-1 overflow-hidden rounded-xl"
      >
        {viewer}
        <div className="pointer-events-none absolute top-1 left-0 z-20 max-w-[40%]">
          {logo ? (
            <img
              src={logo}
              alt={game.title}
              draggable={false}
              style={trimStyle(logoInfo)}
              className={`block max-h-[6rem] max-w-full object-contain object-left ${logoInfo.tone === "light" ? "drop-shadow-[0_3px_12px_rgba(20,28,45,0.55)]" : "drop-shadow-[0_6px_16px_rgba(20,30,50,0.2)]"}`}
            />
          ) : (
            <h1 data-no-i18n className="font-game line-clamp-2 text-[2.2rem] leading-[1.05] text-ink [filter:drop-shadow(0_3px_10px_rgba(0,0,0,0.45))]">{game.title}</h1>
          )}
        </div>
      </motion.section>
      <div className="relative z-10 flex items-start justify-center gap-3 pt-2">
        <div className="relative w-[min(24rem,56%)] min-w-0">{play}</div>
        <FavoriteKey favorite={favorite} onToggle={onFavorite} />
      </div>
      <SheetBridge />
      {children}
    </div>
  );
}

/** Fiche partagée : une fenêtre ouverte en bas (SmartConfig, Plus…) se referme d'abord, en bas. */
export function remoteSheetBack(): boolean {
  const { remote } = useSplit.getState();
  if (!remote.open && !remote.editing) return false;
  pushKeyToBottom("Escape");
  return true;
}

/** Fiche partagée refermée : retour à l'accueil, la croix au menu de l'écran du bas (§43.13). */
export function leaveSplitSheet(): boolean | "quiet" {
  if (!useNav.getState().back()) return false;
  sound.play("sheetClose");
  useSplit.setState({ focus: "menu", sheetBottom: false });
  window.setTimeout(() => window.dispatchEvent(new CustomEvent(SPLIT_MENU)), 60);
  return "quiet";
}

const SHEET_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter", "PageUp", "PageDown", "Home", "End"]);

/**
 * Passage vers la fiche du bas (deux écrans, §43.13) : un fil sous Jouer et Favori. Bas depuis
 * eux y amène la croix, qui pilote alors la fiche du bas (touches rejouées là-bas) ; haut depuis le
 * haut de la fiche du bas la ramène sur Jouer (`SHEET_UP`).
 */
function SheetBridge() {
  useEffect(() => {
    const up = () => {
      const play = Array.from(document.querySelectorAll<HTMLButtonElement>(".ibox-game button[data-autofocus]")).find((b) => !b.disabled);
      (play ?? document.querySelector<HTMLElement>(".ibox-game button:not(:disabled)"))?.focus({ preventScroll: true });
    };
    window.addEventListener(SHEET_UP, up);
    return () => {
      window.removeEventListener(SHEET_UP, up);
      useSplit.setState({ sheetBottom: false });
    };
  }, []);
  return (
    <div
      tabIndex={-1}
      data-focusable
      data-nav-capture="xy"
      aria-label="Fiche du jeu, écran du bas"
      onFocus={() => useSplit.setState({ sheetBottom: true })}
      onBlur={() => useSplit.setState({ sheetBottom: false })}
      onKeyDown={(e) => {
        if (!SHEET_KEYS.has(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        // (`focus` n'arrive pas toujours, fenêtre en arrière-plan : la touche suffit)
        if (!useSplit.getState().sheetBottom) useSplit.setState({ sheetBottom: true });
        pushKeyToBottom(e.key);
      }}
      className="h-1.5 w-full shrink-0 outline-none"
    />
  );
}

/**
 * Fiche sans barre des faces sous le boîtier : toutes les versions depuis le 11/12/2026 (Android,
 * Windows, Steam Deck alignés, §45.12). Gardé comme hook : la fiche PC et celle des applications
 * Android s'en servent, et un retour à une version avec barre n'aurait qu'ici à changer.
 */
export function useBareCase(): boolean {
  return true;
}
/** Zoom de repos du boîtier sans barre : environ 1,4 fois plus grand dans la même zone. */
export const BARE_ZOOM = 0.86;
/** Deux écrans (§43.13) : le boîtier seul sur l'écran du haut, en grand. */
export const SPLIT_ZOOM = 0.66;
export function bareStepLabel(open: boolean, discOut: boolean, media: { noun: string }): string {
  return !open ? "Ouvrir" : !discOut ? media.noun : "Refermer";
}
export function bareFlipLabel(open: boolean, view: ShownSide): string {
  return !open && view === "front" ? "Dos" : "Recentrer";
}

/** Fiches déjà ouvertes avec l'aide aux gestes, cette session : elle n'apparaît que les premières fois. */
let bareHintsShown = 0;

/**
 * Aide aux gestes sous le boîtier sans barre (la manette a la barre d'aide) : au doigt ou à la souris,
 * quelques secondes, aux premières fiches de la session ; partie dès qu'on touche le boîtier ou
 * qu'une touche (clavier, manette) reprend la main. Souris : clic pour avancer, glisser pour voir le
 * dos et la tranche, molette pour zoomer.
 */
export function BareCaseHint() {
  const padActive = useGamepad((g) => g.active);
  const [finger] = useState(fingerInput);
  const [show, setShow] = useState(() => bareHintsShown < 3);
  useEffect(() => {
    if (!show) return;
    bareHintsShown++;
    const t = window.setTimeout(() => setShow(false), 4200);
    const gone = () => setShow(false);
    window.addEventListener("pointerdown", gone, { once: true });
    window.addEventListener("keydown", gone, { once: true });
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pointerdown", gone);
      window.removeEventListener("keydown", gone);
    };
  }, [show]);
  return (
    <AnimatePresence>
      {show && !padActive && (
        <motion.div
          key="aide"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0, transition: { ...SPRING.smooth, delay: 0.6 } }}
          exit={{ opacity: 0, transition: TWEEN.exit }}
          className={`${HINT_PILL} bottom-2.5 left-1/2 -translate-x-1/2`}
        >
          <Icon name="reset" size="1em" /> {finger ? "Touchez pour ouvrir · glissez pour tourner" : "Cliquez pour ouvrir · glissez pour tourner · molette pour zoomer"}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * Fichier introuvable : le jeu a pu être déplacé (une actualisation le
 * retrouve dans vos dossiers) ou supprimé (elle le retire). On peut aussi le
 * retirer ici, par exemple disque débranché — la base seulement, aucun fichier n'est touché.
 */
export function MissingNotice({ game }: { game: Game }) {
  const removeMissingGame = useLibrary((s) => s.removeMissingGame);
  const startScan = useLibrary((s) => s.startScan);
  const scanning = useLibrary((s) => s.scan.running);
  const back = useNav((s) => s.back);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Notice icon="lock" tone="warn">
      Fichier introuvable : il a peut-être été déplacé, ou le disque est débranché.
      <div className="mt-3 flex flex-wrap gap-2">
        <Button icon="reset" disabled={scanning || busy} onClick={() => void startScan()}>
          {scanning ? "Recherche…" : "Actualiser"}
        </Button>
        {game.dbId !== undefined &&
          (confirm ? (
            <>
              <Button
               
                icon="x"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    await removeMissingGame(game.dbId!);
                    sound.play("back");
                    back();
                  } catch (e) {
                    setError(humanError(e));
                    setBusy(false);
                  }
                }}
              >
                Confirmer le retrait
              </Button>
              <Button cue="back" disabled={busy} onClick={() => setConfirm(false)}>
                Annuler
              </Button>
            </>
          ) : (
            <Button icon="x" onClick={() => setConfirm(true)}>
              Retirer de la bibliothèque
            </Button>
          ))}
      </div>
      {confirm && <div className="mt-2 text-[0.8rem] font-semibold opacity-80">Seule la fiche est retirée ; aucun fichier n'est supprimé.</div>}
      {error && <div className="mt-2 text-[0.8rem] font-bold">{error}</div>}
    </Notice>
  );
}

/** Surface de la fiche : verre teinté posé sur l'illustration du jeu (screens/gameTools.css), sans flou. */
export const SHEET_SURFACE = "ibox-glass rounded-[1.75rem]";
/** Rappel des gestes sur la visionneuse 3D : petite pastille de verre. */
export const HINT_PILL = "ibox-glass ibox-glass-dense pointer-events-none absolute z-10 flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[0.78rem] font-bold text-ink-soft";

/**
 * Panneau transparent : la zone des touches de la fiche passe en verre clair, l'illustration du
 * jeu se voit au travers. Rangé dans le menu « Plus » de la fiche ; le choix est gardé (réglage
 * `clearSheet`, aussi dans Paramètres › Apparence › Fond d'écran).
 */
export function useClearSheetTool(): ToolSpec {
  const on = useSettings((s) => s.clearSheet === true);
  const set = useSettings((s) => s.set);
  return {
    hue: "purple",
    icon: "image",
    label: on ? "Panneau opaque" : "Panneau transparent",
    onClick: () => {
      sound.play("toggle");
      set("clearSheet", !on);
    },
  };
}

/** Studio du jeu (développeur · éditeur), sous le titre ; rien s'il est inconnu. */
/** Favori : la touche étoile, toujours juste à droite de « Jouer » (jaune : c'est son sens). */
export function FavoriteKey({ favorite, onToggle }: { favorite: boolean; onToggle: () => void }) {
  const label = favorite ? "Retirer des favoris" : "Ajouter aux favoris";
  // l'étoile rebondit quand on l'ajoute (pas à l'ouverture d'une fiche déjà en favori)
  const [pops, setPops] = useState(0);
  const was = useRef(favorite);
  useEffect(() => {
    if (favorite && !was.current) setPops((n) => n + 1);
    was.current = favorite;
  }, [favorite]);
  return (
    <Button size="lg" tone="yellow" cue={favorite ? "unfavorite" : "favorite"} aria-pressed={favorite} aria-label={label} title={label} onClick={onToggle} className="!w-14 !px-0">
      <Icon key={pops} name="star" filled={favorite} size="1.4em" className={pops > 0 && favorite ? "ibox-fav-pop" : undefined} />
    </Button>
  );
}

/** Détails techniques d'une fiche : une liste sobre sous un filet, rien pour ce qui manque. */
export function FileDetails({ rows, file, bare = false }: { rows: [string, string | undefined][]; file?: string; bare?: boolean }) {
  const known = rows.filter((r): r is [string, string] => !!r[1]);
  return (
    <dl className={`${bare ? "pt-1" : "mt-4 border-t border-[var(--ibox-line)] pt-3"} grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[0.84rem] text-ink-soft`}>
      {known.map(([label, value]) => (
        <Tech key={label} label={label} value={value} />
      ))}
      {file && <Tech label="Fichier" value={file} mono />}
    </dl>
  );
}

function Tech({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <>
      <dt className="font-bold">{label}</dt>
      <dd data-no-i18n className={`min-w-0 break-all text-ink ${mono ? "font-mono text-[0.76rem]" : "font-semibold"}`}>{value}</dd>
    </>
  );
}

/**
 * Titre d'une fiche : le logo officiel du jeu quand il existe (proportions
 * respectées, marges vides ignorées, jamais recoloré), avec le nom en texte
 * dessous pour la lisibilité ; sinon le nom en grand.
 */
export function GameTitle({ game }: { game: Game }) {
  const logo = useMediaUrl(game, "logo");
  const info = useImageInfo(logo);
  const reduced = useReducedMotion();
  if (!logo) return <h1 data-no-i18n className="font-game mt-3 text-[2.7rem] leading-[1.04] text-ink">{game.title}</h1>;
  return (
    <div className="mt-4">
      <motion.img
        key={logo}
        src={logo}
        alt=""
        draggable={false}
        style={trimStyle(info)}
        initial={{ opacity: 0, y: reduced ? 0 : 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...SPRING.gentle, delay: 0.08 }}
        className={`block max-h-[7rem] max-w-[90%] object-contain object-left [@media(max-height:860px)]:max-h-[3.6rem] ${info.tone === "light" ? "drop-shadow-[0_3px_12px_rgba(20,28,45,0.55)]" : "drop-shadow-[0_6px_16px_rgba(20,30,50,0.2)]"}`}
      />
      <h1 data-no-i18n className="font-game mt-2 text-[1.5rem] leading-tight text-ink [@media(max-height:860px)]:mt-1 [@media(max-height:860px)]:text-[1.15rem]">{game.title}</h1>
    </div>
  );
}

export const ID_METHODS: Record<NonNullable<Game["idMethod"]>, string> = {
  header: "En-tête du fichier",
  folder: "Dossier",
  filename: "Nom et extension",
  database: "Base de données",
  manual: "Correction manuelle",
};

export function formatSize(bytes: number): string {
  const units = byteUnits();
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toLocaleString(uiLocale(), { maximumFractionDigits: v < 10 && u > 0 ? 1 : 0 })} ${units[u]}`;
}

export function Notice({ icon, tone, children }: { icon: IconName; tone: "warn" | "accent"; children: ReactNode }) {
  return (
    <div
      role="note"
      className={`mt-4 flex items-start gap-3 rounded-lg px-4 py-3 text-[0.88rem] font-semibold ${
        tone === "warn" ? "bg-peach-soft text-peach-deep" : "bg-[var(--accent-soft)] text-accent-text"
      }`}
    >
      <Icon name={icon} className="mt-0.5 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * Outils d'une fiche de jeu, console ou PC : deux touches seulement sous « Jouer ». « Images »
 * reste à portée (on habille son jeu d'un geste) ; « Plus » ouvre une petite fenêtre animée qui
 * regroupe tout le reste en grandes touches (Jingle, Sauvegardes, Versions, Modifier, Détails,
 * Masquer, Désinstaller). Jingle, Détails et Masquer s'ouvrent dans la même fenêtre, avec un retour.
 */
export function SheetTools({ game, versions, details, onSaves, onImages, onVersions, onEdit, onUninstall }: {
  game: Game;
  /** Nombre de versions regroupées sous la fiche. */
  versions?: number;
  /** Contenu de la fenêtre « Détails ». */
  details: ReactNode;
  onSaves: () => void;
  onImages: () => void;
  onVersions: () => void;
  onEdit: () => void;
  /** Absent : le jeu ne peut pas être désinstallé d'ici. */
  onUninstall?: () => void;
}) {
  const moreKey = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"tools" | "jingle" | "details" | "hide">("tools");
  const clearSheet = useClearSheetTool();
  if (game.dbId === undefined) return null;
  const close = () => { setOpen(false); setView("tools"); };
  const run = (action: () => void) => () => { close(); action(); };
  const many = versions && versions > 1 ? versions : undefined;
  const tools: ToolSpec[] = [
    ...(isTauri() ? [{ hue: "blue", icon: "sound", label: "Jingle", onClick: () => setView("jingle") } as ToolSpec] : []),
    { hue: "teal", icon: "disc", label: "Sauvegardes", onClick: run(onSaves) },
    { hue: "orange", icon: "copy", label: "Versions", badge: many, onClick: run(onVersions) },
    { hue: "pink", icon: "gear", label: "Modifier", onClick: run(onEdit) },
    { hue: "green", icon: "database", label: "Détails", onClick: () => setView("details") },
    { ...clearSheet, onClick: run(clearSheet.onClick) },
    { icon: "lock", label: "Masquer", onClick: () => setView("hide") },
    ...(onUninstall ? [{ icon: "trash", label: "Désinstaller", danger: true, onClick: run(onUninstall) } as ToolSpec] : []),
  ];
  const title = view === "jingle" ? "Jingle" : view === "details" ? "Détails" : view === "hide" ? "Masquer ce jeu ?" : "Outils";
  return (
    <div className="ibox-game-tools mt-3 flex flex-wrap items-center gap-1.5">
      <ToolKey hue="purple" icon="front" label="Images" onClick={onImages} />
      <ToolKey ref={moreKey} hue="blue" icon="apps" label="Plus" badge={many} anchor={moreKey} expanded={open} onClick={() => setOpen(true)} />
      {open && (
        <Popover anchor={moreKey} title={title} width={view === "tools" ? "22rem" : "26rem"} onClose={close}>
          {view === "tools" && <ToolGrid tools={tools} />}
          {view !== "tools" && (
            <div className="flex flex-col gap-3">
              {view === "jingle" && <JinglePicker dbId={game.dbId} title={game.title} />}
              {view === "details" && details}
              {view === "hide" && <HidePanel game={game} onCancel={() => setView("tools")} />}
              {view !== "hide" && (
                <div><Button size="md" icon="back" cue="back" onClick={() => setView("tools")}>Retour</Button></div>
              )}
            </div>
          )}
        </Popover>
      )}
    </div>
  );
}

export interface ToolSpec { hue?: string; icon: IconName; label: string; badge?: number; danger?: boolean; onClick: () => void }

/** Grandes touches de la fenêtre « Plus » : elles apparaissent l'une après l'autre. */
function ToolGrid({ tools }: { tools: ToolSpec[] }) {
  const reduced = useReducedMotion();
  return (
    <div className="ibox-game-tools-grid grid grid-cols-3 gap-2 pt-1">
      {tools.map((t, i) => (
        <motion.button
          key={t.label}
          type="button"
          data-focusable
          data-hue={t.hue}
          onClick={() => { sound.play("select"); t.onClick(); }}
          initial={reduced ? false : { opacity: 0, scale: 0.85, y: 6 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ ...SPRING.snappy, delay: reduced ? 0 : 0.02 + i * 0.03 }}
          className={`ibox-focusable relative flex aspect-[1/0.9] flex-col items-center justify-center gap-1.5 rounded-2xl text-[0.8rem] font-extrabold [--ring-radius:1rem] ${t.danger ? "text-peach-deep" : "text-ink"}`}
        >
          <span className="grid size-10 place-items-center rounded-full"><Icon name={t.icon} size="1.25em" /></span>
          <span>{t.label}</span>
          {t.badge !== undefined && (
            <span data-no-i18n aria-hidden className="absolute top-1.5 right-1.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-[var(--hue,var(--accent-key))] px-1 text-[0.62rem] font-extrabold text-white">{t.badge}</span>
          )}
        </motion.button>
      ))}
    </div>
  );
}

/** Touche ronde d'outil : icône teintée, nom et rôle dans une bulle au survol. */
const ToolKey = forwardRef<HTMLButtonElement, {
  hue?: string;
  icon: IconName;
  label: string;
  onClick: () => void;
  anchor?: RefObject<HTMLButtonElement | null>;
  expanded?: boolean;
  danger?: boolean;
  badge?: number;
}>(function ToolKey({ hue, icon, label, onClick, anchor, expanded, danger, badge }, outer) {
  // au survol, le nom seul
  const { ref, bind, hide, bubble } = useIconTip<HTMLButtonElement>(<span>{label}</span>);
  return (
    <Button
      ref={(el) => {
        ref.current = el;
        if (anchor) anchor.current = el;
        if (typeof outer === "function") outer(el);
        else if (outer) outer.current = el;
      }}
      data-hue={hue}
      variant="soft"
      tone={danger ? "red" : undefined}
      aria-label={label}
      aria-haspopup={anchor ? "dialog" : undefined}
      aria-expanded={anchor ? expanded : undefined}
      className="relative !size-11 !px-0 [--radius-key:999px]"
      {...bind}
      onClick={() => {
        hide();
        onClick();
      }}
    >
      <Icon name={icon} size="1.2em" />
      {badge !== undefined && (
        <span aria-hidden className="absolute -top-1 -right-1 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-[var(--hue,var(--accent-key))] px-1 text-[0.62rem] font-extrabold text-white">
          {badge}
        </span>
      )}
      {bubble}
    </Button>
  );
});

/**
 * Versions du jeu, juste au-dessus de « Jouer » (console : la version lancée ; PC : Steam, GOG,
 * ajout manuel…) : une pastille qui résume, et la liste complète dans une petite fenêtre.
 */
export function VersionKey({ label, dots, children }: { label: string; dots?: string[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { ref, bind, hide, bubble } = useIconTip<HTMLButtonElement>("Voir les versions et leurs actions");
  return (
    <>
      <button
        ref={ref}
        type="button"
        data-focusable
        aria-haspopup="dialog"
        aria-expanded={open}
        {...bind}
        onClick={() => {
          hide();
          sound.play("toggle");
          setOpen(true);
        }}
        className="ibox-focusable ibox-key flex h-10 max-w-full min-w-0 items-center gap-2 rounded-full! px-3.5 text-left text-[0.86rem] font-bold text-ink [--ring-radius:999px]"
      >
        {dots && dots.length > 0 && (
          <span className="flex shrink-0 -space-x-1">
            {dots.map((c, i) => (
              <span key={i} className="h-2.5 w-2.5 rounded-full ring-2 ring-[var(--ibox-white)]" style={{ background: c }} />
            ))}
          </span>
        )}
        <span className="min-w-0 truncate">{label}</span>
        <Icon name="chevronUp" size="0.95em" className="shrink-0 text-ink-soft" />
        {bubble}
      </button>
      {open && (
        <Popover anchor={ref} title="Versions du jeu" width="30rem" onClose={() => setOpen(false)}>
          {children}
        </Popover>
      )}
    </>
  );
}

/**
 * « Masquer » : le jeu quitte la bibliothèque sans que rien ne soit supprimé (fichiers,
 * temps de jeu, images) ; une actualisation ne le fait pas revenir. Réaffichage dans
 * Paramètres › Jeux › Bibliothèque › Jeux masqués. Confirmation dans une petite fenêtre.
 */
/** Confirmation de « Masquer », dans la fenêtre « Plus ». */
function HidePanel({ game, onCancel }: { game: Game; onCancel: () => void }) {
  const back = useNav((s) => s.back);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hide = async () => {
    setBusy(true);
    setError(null);
    try {
      await setGameHidden(game, true);
      sound.play("select");
      back();
    } catch (e) {
      sound.play("error");
      setError(humanError(e));
      setBusy(false);
    }
  };
  return (
    <>
      <p className="text-[0.86rem] font-semibold text-ink-soft">
        Le jeu quitte la bibliothèque sans être supprimé ; réaffichez-le dans Paramètres › Jeux › Bibliothèque.
      </p>
      {error && <p role="alert" className="text-[0.8rem] font-bold text-peach-deep">{error}</p>}
      <div className="flex gap-2 [&>button]:!h-10 [&>button]:!px-4">
        <Button variant="primary" icon="lock" disabled={busy} onClick={() => void hide()}>Masquer</Button>
        <Button cue="back" disabled={busy} onClick={onCancel}>Annuler</Button>
      </div>
    </>
  );
}

/** Correction manuelle : console, titre, région. Conservée lors des actualisations suivantes. */
export function CorrectionModal({ game, onClose }: { game: Game; onClose: () => void }) {
  const correctGame = useLibrary((s) => s.correctGame);
  const [title, setTitle] = useState(game.title);
  const [platformId, setPlatformId] = useState(game.platformId);
  const [region, setRegion] = useState<Game["region"] | null>(game.region ?? null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await correctGame(game, { title: title.trim(), platformId, region: region ?? null });
      saved();
      onClose();
    } catch (e) {
      sound.play("error");
      setError(humanError(e));
      setSaving(false);
    }
  };

  const suggested = [game.platformId, ...(game.alternatives ?? [])].filter((v, i, a) => a.indexOf(v) === i);

  return (
    <Modal
      title="Modifier le jeu"
      subtitle="Vos corrections sont conservées lors des prochaines actualisations."
      onClose={onClose}
      width="44rem"
    >
      <label className="block">
        <span className="text-[0.75rem] font-extrabold text-ink-soft">Titre</span>
        <input
          data-focusable
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={160}
          className="mt-2 h-12 w-full rounded-full bg-cream-deep px-5 text-[1rem] font-bold text-ink outline-none focus:ring-2 focus:ring-[var(--accent)]"
        />
      </label>

      <div className="mt-5">
        <span className="text-[0.75rem] font-extrabold text-ink-soft">Région</span>
        <div className="mt-2">
          <Segmented<string>
            label="Région"
            value={region ?? "none"}
            onChange={(v) => setRegion(v === "none" ? null : (v as Game["region"]))}
            options={[
              { value: "PAL", label: "Europe" },
              { value: "NTSC-U", label: "États-Unis" },
              { value: "NTSC-J", label: "Japon" },
              { value: "none", label: "Inconnue" },
            ]}
          />
        </div>
      </div>

      <div className="mt-5">
        <span className="text-[0.75rem] font-extrabold text-ink-soft">Console</span>
        <div className="mt-2">
          <PlatformPicker value={platformId} suggested={suggested} onChange={(id) => id && setPlatformId(id)} />
        </div>
      </div>

      {error && (
        <div role="alert" className="mt-4 rounded-lg bg-peach-soft px-4 py-3 text-[0.9rem] font-bold text-peach-deep">
          {error}
        </div>
      )}

      <div className="pointer-events-none sticky bottom-0 mt-6 flex justify-end gap-3 pt-3 [&>*]:pointer-events-auto">
        <Button onClick={onClose} cue="back">
          Annuler
        </Button>
        <Button variant="primary" icon="sparkle" disabled={saving || !title.trim()} onClick={() => void save()}>
          {saving ? "Enregistrement…" : "Enregistrer"}
        </Button>
      </div>
    </Modal>
  );
}

export function Meta({ label, value }: { label: string; value?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.72rem] font-extrabold text-ink-soft">{label}</dt>
      <dd className="truncate text-[0.98rem] font-bold text-ink">{value ?? "—"}</dd>
    </div>
  );
}

/** La barre des faces ne tient pas dans sa colonne (fenêtre étroite, texte agrandi) : icônes seules. */
const DockCompact = createContext(false);

export function Dock({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  // largeur de la barre avec ses libellés, relevée tant qu'elle les affiche
  const full = useRef(0);
  useEffect(() => {
    const dock = ref.current;
    const zone = dock?.parentElement;
    if (!dock || !zone) return;
    const check = () => {
      setCompact((was) => {
        if (!was) full.current = dock.scrollWidth;
        return full.current + 24 > zone.clientWidth;
      });
    };
    const ro = new ResizeObserver(check);
    ro.observe(zone);
    ro.observe(dock);
    return () => ro.disconnect();
  }, []);
  return (
    <DockCompact.Provider value={compact}>
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING.smooth, delay: 0.25 }}
      data-nav-group="inspect-dock"
      className="ibox-glass ibox-glass-dense absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full p-1.5"
    >
      {children}
    </motion.div>
    </DockCompact.Provider>
  );
}

export function DockDivider() {
  return <span className="mx-1 h-7 w-px bg-ink/10" />;
}

export function DockButton({
  icon,
  label,
  onClick,
  active,
  primary,
  compact: forced,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  active?: boolean;
  primary?: boolean;
  /** Icône seule (colonne étroite) : le libellé reste en infobulle et pour les lecteurs d'écran. */
  compact?: boolean;
}) {
  const compact = useContext(DockCompact) || forced;
  return (
    <button
      data-focusable
      aria-pressed={active}
      aria-label={compact ? label : undefined}
      title={compact ? label : undefined}
      onClick={() => {
        sound.play("toggle");
        onClick();
      }}
      // la touche principale (Ouvrir) est un bonbon fraise ; les faces, des touches à l'encre
      className={`ibox-focusable ibox-btn flex h-11 shrink-0 items-center gap-2 text-[0.9rem] whitespace-nowrap [--radius-key:999px] ${compact ? "w-11 justify-center" : "px-4"} ${
        primary
          ? "ibox-btn-primary"
          : active
            ? "bg-[var(--accent-soft)] text-ink"
            : "text-ink hover:bg-[color-mix(in_srgb,var(--ibox-ink)_8%,transparent)]"
      }`}
    >
      <Icon name={icon} size="1.2em" />
      {!compact && label}
    </button>
  );
}
