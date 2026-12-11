import "@/screens/sheetB.css";
import { useEffect, useRef, useState } from "react";
import type { Game } from "@/domain/types";
import { requirePlatform } from "@/domain/platforms";
import { useGame } from "@/services/library";
import { stageAmbientGame } from "@/app/shellState";
import { Backdrop } from "@/components/shell/Backdrop";
import { input } from "@/input/InputController";
import { relativeDay } from "@/domain/text";
import { firstSentences } from "@/domain/sentences";
import { formatPlayTime } from "@/services/launcher";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { Achievements } from "@/components/game/Achievements";
import { GameAddons } from "@/components/game/GameAddons";
import { PlayJournalFact } from "@/components/game/PlayJournal";
import { VersionsModal, preferredVersion } from "@/components/game/Versions";
import { GameSmartConfig } from "@/components/smartconfig/GameSmartConfig";
import { ScreenLayoutKey } from "@/components/library/ScreenLayoutPrompt";
import { DualScreenKey } from "@/components/library/DualScreenKey";
import { MediaModal } from "@/components/library/MediaModal";
import { UninstallModal } from "@/components/library/UninstallModal";
import { SavesPanel } from "@/components/extras/SavesPanel";
import { PadKeyboard } from "@/components/shell/PadKeyboard";
import { FactStrip, InstallRow, MergeVersions, playtimeLabel } from "@/screens/PcGameSheet";
import { CorrectionModal, FileDetails, ID_METHODS, MissingNotice, Notice, SheetTools, VersionKey, formatSize } from "@/screens/GameScreen";
import { ICON_SLOT, useAndroidAppActions } from "@/screens/AndroidAppSheet";
import { badgeSource, isInstalled, pcInstallsOf, sourceInfo } from "@/services/pc";
import { packageOf } from "@/services/androidApps";
import { useMediaUrl } from "@/art/useMediaUrl";
import { Button } from "@/components/ui/Button";
import { themeVars } from "@/theme/platformTheme";
import { boot } from "./BottomHome";
import { remoteSend, reportLayer, resetRemoteReports, trackRemoteFocus } from "./remote";
import type { SecondSheet } from "./model";

/**
 * Fiche du jeu sur l'écran du bas (deux écrans, accueil en bas, docs/ANDROID.md §43.13). L'écran du
 * haut garde le fond, le logo, le boîtier 3D, Jouer et Favori ; ici, sur le fond du jeu : le temps
 * de jeu et le journal, les succès, SmartConfig, les outils (Images, Plus), les compléments, la
 * description et les informations du fichier. Mêmes pièces que la fiche d'un seul écran
 * (`screens/GameScreen.tsx`) : la base reste en haut, ses appels y sont relayés (`remote.ts`).
 *
 * Manette : elle reste en haut ; bas depuis Jouer amène la croix ici (touches rejouées), haut
 * depuis le haut de cette fiche la ramène sur Jouer.
 */
export default function BottomSheet({ sheet }: { sheet: SecondSheet }) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    boot().then(() => alive && setReady(true), (e) => {
      console.warn("iBox : fiche du bas", e);
      if (alive) setFailed(true);
    });
    return () => { alive = false; };
  }, []);

  // manette : touches rejouées ici depuis le haut ; l'élément choisi est marqué
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ready) return;
    resetRemoteReports();
    const detachKeys = input.attachKeyboard();
    const untrack = trackRemoteFocus();
    // haut depuis le haut de la fiche : la croix remonte sur Jouer, en haut
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowUp" || document.querySelector('[aria-modal="true"]')) return;
      const before = document.activeElement;
      window.setTimeout(() => {
        if (document.activeElement !== before) return;
        if ((scroller.current?.scrollTop ?? 0) > 4) return;
        remoteSend({ type: "sheet", action: "up" });
      }, 0);
    };
    window.addEventListener("keydown", onKey, true);
    return () => { detachKeys(); untrack(); window.removeEventListener("keydown", onKey, true); };
  }, [ready]);

  // la croix arrive d'en haut : le premier élément de la fiche est choisi
  useEffect(() => {
    if (!ready || !sheet.focus) return;
    const id = requestAnimationFrame(() => {
      const now = document.activeElement as HTMLElement | null;
      if (now && now !== document.body && now.isConnected && scroller.current?.contains(now)) return;
      scroller.current?.querySelector<HTMLElement>("[data-focusable], button:not(:disabled)")?.focus({ preventScroll: false });
    });
    return () => cancelAnimationFrame(id);
  }, [ready, sheet.focus, sheet.gameId]);

  // fenêtres ouvertes (SmartConfig, Plus, Images…) : B et Échap de la manette viennent ici
  useEffect(() => {
    if (!ready) return;
    reportLayer(false);
    const mo = new MutationObserver(() => reportLayer(false));
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-modal"] });
    return () => { mo.disconnect(); reportLayer(false); };
  }, [ready]);

  if (failed) return <div className="ibx2-nav-elsewhere"><span className="ibx2-faint">La fiche n'a pas pu se charger.</span></div>;
  if (!ready) return <div className="ibx2-nav-elsewhere" aria-busy />;
  return (
    <div className={`ibx2-sheet${sheet.focus ? "" : " is-away"}`}>
      <SheetBackdrop gameId={sheet.gameId} />
      <div ref={scroller} data-nav-root data-nav-main className="ibx2-sheet-scroll no-scrollbar">
        <SheetDetails gameId={sheet.gameId} />
      </div>
      <PadKeyboard />
    </div>
  );
}

/**
 * Fond du jeu, le même qu'en haut (illustration, sinon jaquette floutée : `Backdrop` et le jeu posé
 * comme sur la fiche), sous un voile qui garde le texte lisible.
 */
function SheetBackdrop({ gameId }: { gameId: string }) {
  const game = useGame(gameId);
  useEffect(() => (game ? stageAmbientGame(game) : undefined), [game]);
  return (
    <div aria-hidden className="ibx2-sheet-bg">
      <Backdrop />
    </div>
  );
}

function SheetDetails({ gameId }: { gameId: string }) {
  const game = useGame(gameId);
  if (!game) return null;
  // même concept pour toutes les fiches (§43.19) : PC et applications Android ont leurs repères
  if (game.platformId === "pc") return <PcDetails key={game.id} game={game} />;
  if (game.platformId === "android") return <AndroidDetails key={game.id} game={game} />;
  return <Details key={game.id} game={game} />;
}

/** Fiche du bas d'un jeu PC : temps de jeu, succès, versions (Steam, GOG…), outils, description, infos. */
function PcDetails({ game }: { game: Game }) {
  const platform = requirePlatform("pc");
  const installs = pcInstallsOf(game);
  const installed = isInstalled(game);
  const canUninstall = installs.some((i) => i.installed || i.source === "manual");
  const [correcting, setCorrecting] = useState(false);
  const [editingMedia, setEditingMedia] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uninstalling, setUninstalling] = useState(false);
  const [merging, setMerging] = useState(false);
  const rows: [string, string | undefined][] = [
    ["Développeur", game.developer],
    ["Éditeur", game.publisher],
    ["Taille", game.fileSize !== undefined && game.fileSize > 0 ? formatSize(game.fileSize) : undefined],
  ];
  return (
    <div className="ibx2-sheet-body" style={themeVars(platform)}>
      <header className="ibx2-sheet-head">
        <span className="ibx2-sheet-platform">
          <PlatformGlyph glyph={platform.glyph} size={22} strokeWidth={3} />
          PC · {installed ? "Installé" : "Non installé"}
          {game.isDemo && <span>· démo</span>}
        </span>
        <h2 data-no-i18n className="font-game ibx2-sheet-title">{game.title}</h2>
      </header>
      {game.missing && <Notice icon="lock" tone="warn">Exécutable introuvable : le jeu a peut-être été désinstallé ou déplacé.</Notice>}
      <FactStrip
        facts={[
          { icon: "clock", label: "Temps de jeu", value: playtimeLabel(game) },
          { icon: "play", label: "Dernière partie", value: game.lastPlayedAt ? relativeDay(game.lastPlayedAt) : undefined },
        ]}
        extra={<PlayJournalFact game={game} />}
      />
      {/* actions du jeu en cartes, puis les outils en pilules (§43.28) */}
      <div className="ibx2-sheet-main">
        <Achievements game={game} compact />
        {installs.length > 0 && (
          <VersionKey
            label={installs.length > 1 ? installs.map((i) => sourceInfo(badgeSource(i)).name).join(" · ") : sourceInfo(badgeSource(installs[0])).name}
            dots={installs.map((i) => sourceInfo(badgeSource(i)).color)}
          >
            <div className="flex flex-col divide-y divide-[var(--ibox-line)]">
              {installs.map((inst) => <InstallRow key={inst.id} game={game} inst={inst} several={installs.length > 1} />)}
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
            details={<FileDetails bare rows={rows} file={game.filePath || undefined} />}
          />
        )}
      </div>
      {/* trois phrases au plus, comme les consoles (§43.17) */}
      {game.description && <p data-no-i18n className="ibx2-sheet-text">{firstSentences(game.description, 3)}</p>}
      <FileDetails rows={rows} />
      {correcting && <CorrectionModal game={game} onClose={() => setCorrecting(false)} />}
      {editingMedia && game.dbId !== undefined && <MediaModal game={game} onClose={() => setEditingMedia(false)} />}
      {merging && <MergeVersions game={game} onClose={() => setMerging(false)} />}
      {saving && game.dbId !== undefined && <SavesPanel gameId={game.dbId} title={game.title} pc onClose={() => setSaving(false)} />}
      {uninstalling && <UninstallModal game={game} onClose={() => setUninstalling(false)} />}
    </div>
  );
}

/** Fiche du bas d'une application Android : temps de jeu, infos, illustrations, retrait, désinstallation. */
function AndroidDetails({ game }: { game: Game }) {
  const platform = requirePlatform("android");
  const icon = useMediaUrl(game, "logo", ICON_SLOT);
  const pkg = packageOf(game);
  const [correcting, setCorrecting] = useState(false);
  const [editingMedia, setEditingMedia] = useState(false);
  // retirée de la bibliothèque : la fiche du haut se referme
  const { busy, note, confirmRemove, setConfirmRemove, uninstall, remove } = useAndroidAppActions(game, () => remoteSend({ type: "sheet", action: "close" }));
  return (
    <div className="ibx2-sheet-body" style={themeVars(platform)}>
      <header className="ibx2-sheet-head">
        <span className="ibx2-sheet-platform">
          <PlatformGlyph glyph={platform.glyph} size={22} strokeWidth={3} />
          Android · {game.missing ? "Désinstallée" : "Installée"}
        </span>
        <span className="flex items-center gap-3">
          {icon && <img src={icon} alt="" className="size-12 shrink-0 rounded-[0.9rem]" />}
          <span className="min-w-0">
            <h2 data-no-i18n className="font-game ibx2-sheet-title">{game.title}</h2>
            {pkg && <span data-no-i18n className="block truncate font-mono text-[0.75rem] opacity-70">{pkg}</span>}
          </span>
        </span>
      </header>
      {game.missing && <Notice icon="lock" tone="warn">Cette application n'est plus installée sur l'appareil. Réinstallez-la depuis sa boutique : iBox la retrouvera à votre retour.</Notice>}
      {note && <p role="status" className="ibx2-sheet-text font-bold">{note.text}</p>}
      <FactStrip
        facts={[
          { icon: "clock", label: "Temps de jeu", value: game.playSeconds ? formatPlayTime(game.playSeconds) : game.lastPlayedAt ? undefined : "Pas encore joué" },
          { icon: "play", label: "Dernière partie", value: game.lastPlayedAt ? relativeDay(game.lastPlayedAt) : undefined },
          { icon: "sparkle", label: "Année", value: game.year },
          { icon: "grid", label: "Genre", value: game.genre },
        ]}
        extra={<PlayJournalFact game={game} />}
      />
      {game.dbId !== undefined && (
        <div className="ibx2-sheet-keys">
          <Button variant="ghost" tone="pink" icon="front" className="!h-10 !px-4" onClick={() => setEditingMedia(true)}>Illustrations</Button>
          <Button variant="ghost" tone="orange" icon="gear" className="!h-10 !px-4" onClick={() => setCorrecting(true)}>Modifier</Button>
          <Button variant="ghost" tone="teal" icon="reset" className="!h-10 !px-4" disabled={busy} onClick={() => (confirmRemove ? void remove() : setConfirmRemove(true))}>
            {confirmRemove ? "Confirmer le retrait" : "Retirer"}
          </Button>
          {!game.missing && <Button variant="ghost" tone="red" icon="trash" className="!h-10 !px-4" disabled={busy} onClick={() => void uninstall()}>Désinstaller</Button>}
        </div>
      )}
      {game.description && <p data-no-i18n className="ibx2-sheet-text">{firstSentences(game.description, 3)}</p>}
      <FileDetails rows={[["Développeur", game.developer], ["Éditeur", game.publisher]]} />
      {correcting && <CorrectionModal game={game} onClose={() => setCorrecting(false)} />}
      {editingMedia && <MediaModal game={game} onClose={() => setEditingMedia(false)} />}
    </div>
  );
}

function Details({ game }: { game: Game }) {
  const platform = requirePlatform(game.platformId);
  const version = preferredVersion(game);
  const [correcting, setCorrecting] = useState(false);
  const [editingMedia, setEditingMedia] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uninstalling, setUninstalling] = useState(false);
  const [versioning, setVersioning] = useState(false);
  const rows: [string, string | undefined][] = [
    ["Développeur", game.developer],
    ["Identifiant", game.serial],
    ["Région", game.region],
    ["Taille", game.fileSize !== undefined ? formatSize(game.fileSize) : undefined],
    ["Disques", (game.discCount ?? 0) > 1 ? String(game.discCount) : undefined],
    ["Reconnu par", game.idMethod ? ID_METHODS[game.idMethod] : undefined],
  ];
  return (
    <div className="ibx2-sheet-body" style={themeVars(platform)}>
      <header className="ibx2-sheet-head">
        <span className="ibx2-sheet-platform">
          <PlatformGlyph glyph={platform.glyph} size={22} strokeWidth={3} />
          {platform.name}
          {game.isDemo && <span>· démo</span>}
        </span>
        <h2 data-no-i18n className="font-game ibx2-sheet-title">{game.title}</h2>
      </header>
      {game.missing && <MissingNotice game={game} />}
      <FactStrip
        facts={[
          { icon: "clock", label: "Temps de jeu", value: (game.playSeconds ?? 0) > 0 ? formatPlayTime(game.playSeconds!) : game.dbId !== undefined && !game.lastPlayedAt ? "Pas encore joué" : undefined },
          { icon: "play", label: "Dernière partie", value: game.lastPlayedAt ? relativeDay(game.lastPlayedAt) : undefined },
        ]}
        extra={<PlayJournalFact game={game} />}
      />
      {/* actions du jeu en cartes (succès, SmartConfig, 2 écrans), puis les outils en pilules (§43.28) */}
      <div className="ibx2-sheet-main">
        <Achievements game={game} compact />
        {version.dbId !== undefined && <GameSmartConfig game={{ dbId: version.dbId, title: version.title, platformName: platform.name }} />}
        <DualScreenKey game={version} />
      </div>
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
            details={<FileDetails bare rows={rows} file={game.filePath} />}
          />
        )}
      </div>
      <GameAddons game={game} />
      {/* trois phrases au plus : un résumé, pas un pavé (§43.17) */}
      {game.description && <p data-no-i18n className="ibx2-sheet-text">{firstSentences(game.description, 3)}</p>}
      <FileDetails rows={rows} />
      {correcting && <CorrectionModal game={game} onClose={() => setCorrecting(false)} />}
      {editingMedia && <MediaModal game={game} onClose={() => setEditingMedia(false)} />}
      {saving && game.dbId !== undefined && <SavesPanel gameId={game.dbId} title={game.title} onClose={() => setSaving(false)} />}
      {versioning && <VersionsModal game={game} onClose={() => setVersioning(false)} />}
      {uninstalling && <UninstallModal game={version} onClose={() => setUninstalling(false)} />}
    </div>
  );
}
