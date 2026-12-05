import { useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { byteUnits, uiLocale } from "@/i18n";
import { SPRING } from "@/motion/tokens";
import { useNav } from "@/app/navigation";
import { useReducedMotion } from "@/app/shellState";
import { planFor, preselect, suggestions } from "@/domain/addGame";
import { fileNameOf, folderOf } from "@/domain/isoQueue";
import { getPlatform } from "@/domain/platforms";
import { useLibrary } from "@/services/library";
import { nativeLibrary, type GameProbe } from "@/services/nativeLibrary";
import { pcApi } from "@/services/pc";
import { useLauncher } from "@/services/launcher";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";
import { Button } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Modal, MODAL_ACTIONS } from "@/components/ui/Modal";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { PlatformPicker } from "@/components/platform/PlatformPicker";
import { suggestTitle } from "@/components/pc/PcParts";
import { humanError } from "@/services/humanError";

/**
 * « Ajouter un jeu » : on choisit un fichier, iBox reconnaît sa console et le range dans la
 * collection ; il ne demande que s'il hésite (format commun à plusieurs consoles). Un programme
 * devient un jeu PC, un fichier d'un dossier déjà suivi actualise ce dossier, un jeu déjà là est
 * montré : chaque cas a sa réponse ici, sans passer par les Paramètres. Rien n'est copié ni modifié.
 */
type Stage =
  | { name: "pick" }
  | { name: "busy"; path: string; label: string }
  | { name: "ask"; probe: GameProbe; platformId: string | null }
  | { name: "pc"; probe: GameProbe; title: string }
  | { name: "done"; title: string; platformId: string; gameId: number }
  | { name: "known"; probe: GameProbe }
  | { name: "unknown"; probe: GameProbe };

export function AddGameModal({ platformId, onClose }: {
  /** console de la page d'où l'on vient : présélectionnée si iBox hésite et que le format lui va */
  platformId?: string;
  onClose: () => void;
}) {
  const [stage, setStage] = useState<Stage>({ name: "pick" });
  const [error, setError] = useState<string | null>(null);
  const go = useNav((s) => s.go);
  const reduced = useReducedMotion();
  const busy = stage.name === "busy";

  const fail = (e: unknown) => {
    sound.play("error");
    setError(humanError(e));
    setStage({ name: "pick" });
  };
  const done = (title: string, platform: string, gameId: number) => {
    sound.play("save");
    setStage({ name: "done", title, platformId: platform, gameId });
  };

  /** Ajoute le fichier (console choisie, ou reconnue par iBox). */
  const add = async (probe: GameProbe, platform: string | null) => {
    setError(null);
    setStage({ name: "busy", path: probe.path, label: "Ajout à votre collection…" });
    try {
      const added = await useLibrary.getState().addGameFile(probe.path, platform);
      done(added.title, added.platformId, added.gameId);
    } catch (e) {
      fail(e);
    }
  };

  /** Programme : ajouté comme jeu PC, sous le titre confirmé. */
  const addPc = async (probe: GameProbe, title: string) => {
    setError(null);
    setStage({ name: "busy", path: probe.path, label: "Ajout à votre collection…" });
    try {
      const id = await pcApi.addManual(probe.path, title);
      await useLibrary.getState().reload();
      // jaquette, fond et logo ; jeu déjà ouvert : iBox le considère lancé, sans le relancer
      void useLibrary.getState().fetchMetadata([id]);
      void useLauncher.getState().adoptRunning();
      done(title.trim(), "pc", id);
    } catch (e) {
      fail(e);
    }
  };

  /** Examine le fichier choisi, puis agit : ajout direct, question, ou explication. */
  const consider = async (path: string) => {
    setError(null);
    setStage({ name: "busy", path, label: "Lecture du fichier…" });
    try {
      const probe = await nativeLibrary.probeGame(path);
      switch (planFor(probe)) {
        case "add":
          return await add(probe, null);
        case "ask":
          sound.play("open");
          return setStage({ name: "ask", probe, platformId: preselect(probe, platformId) });
        case "pc":
          return setStage({ name: "pc", probe, title: suggestTitle(probe.path) });
        case "known":
          return setStage({ name: "known", probe });
        case "refresh": {
          // dans un dossier déjà suivi : on actualise ce dossier, le jeu y apparaît
          setStage({ name: "busy", path: probe.path, label: "Actualisation du dossier…" });
          const summary = await useLibrary.getState().startScan([probe.folderId!]);
          // .iso à la console incertaine : la question habituelle des .iso se pose dès que cette
          // fenêtre se ferme (elle attend son tour, jamais par-dessus une autre)
          if (summary?.isoNew) return onClose();
          const after = await nativeLibrary.probeGame(path);
          if (after.kind === "known" && after.gameId !== null) return done(after.title, after.platformId ?? "", after.gameId);
          return setStage({ name: "unknown", probe: after });
        }
        default:
          sound.play("error");
          return setStage({ name: "unknown", probe });
      }
    } catch (e) {
      fail(e);
    }
  };

  const pickFile = async () => {
    setError(null);
    const path = await nativeLibrary.pickGameFile().catch(() => null);
    if (path) await consider(path);
  };

  /** Tout un dossier : suivi par iBox, comme dans Paramètres › Bibliothèque. */
  const pickFolder = async () => {
    setError(null);
    try {
      const path = await nativeLibrary.pickFolder();
      if (!path) return;
      const folder = await useLibrary.getState().addFolder(path);
      sound.play("select");
      onClose();
      // dossier Steam : ses jeux arrivent par la boutique (notification), rien à analyser
      if (folder) void useLibrary.getState().startScan([folder.id]);
    } catch (e) {
      fail(e);
    }
  };

  const see = (dbId: number) => {
    const game = useLibrary.getState().realGames.find((g) => g.dbId === dbId);
    onClose();
    go({ name: "game", gameId: game?.id ?? `lib-${dbId}` });
  };

  const again = <Button icon="folder" disabled={busy} onClick={() => void pickFile()}>Autre fichier…</Button>;

  return (
    <Modal
      title="Ajouter un jeu"
      subtitle="Choisissez le fichier du jeu : iBox reconnaît sa console et le range dans votre collection. Le fichier n'est ni copié ni modifié."
      onClose={() => { if (!busy) onClose(); }}
      width="42rem"
      locked={busy}
    >
      {stage.name === "pick" && (
        <div className="flex flex-col gap-4">
          <button
            type="button"
            data-focusable
            data-autofocus
            onClick={() => void pickFile()}
            className="ibox-focusable ibox-lift group flex w-full flex-col items-center gap-3 rounded-[1.75rem] border-2 border-dashed border-ink/20 bg-cream-deep/60 px-6 py-9 text-center transition-colors [--ring-radius:1.75rem] hover:border-[var(--brand)]"
          >
            <span className="grid size-16 place-items-center rounded-full bg-white text-ink shadow-[inset_0_0_0_2.5px_var(--key-line-soft),0_4px_0_var(--key-line)] transition-transform duration-300 ease-[var(--ease-spring)] group-hover:scale-110">
              <Icon name="plus" size="1.8em" />
            </span>
            <span className="font-display text-[1.25rem] font-semibold text-ink">Choisir un fichier…</span>
            <span className="max-w-[27rem] text-[0.88rem] font-semibold text-ink-soft">Jeu de console (ROM, image disque) ou programme PC. iBox ne vous demande la console que s’il hésite.</span>
          </button>
          {error && <div role="alert" className="rounded-lg bg-peach-soft px-4 py-3 text-[0.9rem] font-bold text-peach-deep">{error}</div>}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-cream-deep px-4 py-3">
            <span className="flex min-w-0 items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-ink-soft"><Icon name="folder" size="1.15em" /></span>
              <span className="min-w-0">
                <span className="block text-[0.95rem] font-bold text-ink">Plusieurs jeux d’un coup ?</span>
                <span className="block text-[0.82rem] font-semibold text-ink-soft">iBox suit un dossier et y trouve tous vos jeux.</span>
              </span>
            </span>
            <Button icon="folder" onClick={() => void pickFolder()}>Ajouter un dossier…</Button>
          </div>
        </div>
      )}

      {stage.name === "busy" && (
        <div role="status" className="flex flex-col items-center gap-3 px-6 py-10 text-center">
          <span className="grid size-16 place-items-center rounded-full bg-cream-deep text-ink">
            <Icon name="reset" size="1.7em" className={reduced ? "" : "animate-spin [animation-duration:1.4s]"} />
          </span>
          <span className="font-display text-[1.15rem] font-semibold text-ink">{stage.label}</span>
          <span data-no-i18n className="max-w-full truncate font-mono text-[0.8rem] text-ink-soft" title={stage.path}>{fileNameOf(stage.path)}</span>
        </div>
      )}

      {stage.name === "ask" && (
        <div>
          <FileCard icon="disc" title={stage.probe.title} path={stage.probe.path} size={stage.probe.size} />
          <p className="mt-3 flex items-center gap-2 text-[0.88rem] font-bold text-accent-text">
            <Icon name="sparkle" />
            Ce format est commun à plusieurs consoles : dites à iBox où ranger ce jeu.
          </p>
          <div className="mt-4">
            <PlatformPicker
              value={stage.platformId}
              suggested={suggestions(stage.probe, platformId)}
              only={stage.probe.candidates}
              onChange={(id) => setStage({ ...stage, platformId: id })}
            />
          </div>
          <div className={MODAL_ACTIONS}>
            {again}
            <Button variant="primary" icon="plus" cue={null} disabled={!stage.platformId} onClick={() => void add(stage.probe, stage.platformId)}>Ajouter</Button>
          </div>
        </div>
      )}

      {stage.name === "pc" && (
        <div className="flex flex-col gap-4">
          <FileCard icon="play" title={stage.title || fileNameOf(stage.probe.path)} path={stage.probe.path} size={stage.probe.size} note="Jeu PC" />
          <label className="flex flex-col gap-1.5">
            <span className="text-[0.75rem] font-extrabold text-ink-soft">Titre du jeu</span>
            <input
              data-focusable
              data-autofocus
              value={stage.title}
              onChange={(e) => setStage({ ...stage, title: e.target.value })}
              className="ibox-focusable h-11 rounded-full bg-cream-deep px-4 text-[0.95rem] font-semibold text-ink [--ring-radius:999px]"
            />
          </label>
          <div className={MODAL_ACTIONS}>
            {again}
            <Button variant="primary" icon="plus" cue={null} disabled={!stage.title.trim()} onClick={() => void addPc(stage.probe, stage.title)}>Ajouter</Button>
          </div>
        </div>
      )}

      {stage.name === "done" && (
        <div>
          <Outcome
            tone="ok"
            icon="check"
            title={stage.title}
            line="Ajouté à votre collection"
            platformId={stage.platformId}
            note={useSettings.getState().autoFetchMetadata ? "Sa jaquette et ses infos arrivent d’elles-mêmes." : undefined}
          />
          <div className={MODAL_ACTIONS}>
            <Button icon="plus" onClick={() => { setStage({ name: "pick" }); void pickFile(); }}>Ajouter un autre jeu</Button>
            <Button variant="primary" icon="chevronRight" autoFocusScreen cue="enter" onClick={() => see(stage.gameId)}>Voir le jeu</Button>
          </div>
        </div>
      )}

      {stage.name === "known" && (
        <div>
          <Outcome tone="info" icon="front" title={stage.probe.title} line="Déjà dans votre collection" platformId={stage.probe.platformId ?? ""} />
          <div className={MODAL_ACTIONS}>
            {again}
            <Button variant="primary" icon="chevronRight" autoFocusScreen cue="enter" onClick={() => see(stage.probe.gameId!)}>Voir le jeu</Button>
          </div>
        </div>
      )}

      {stage.name === "unknown" && (
        <div>
          <FileCard icon="alert" title={fileNameOf(stage.probe.path)} path={stage.probe.path} size={stage.probe.size} />
          <p className="mt-4 text-[1rem] font-bold text-ink">iBox ne reconnaît pas ce fichier comme un jeu.</p>
          <p className="mt-1 text-[0.88rem] font-semibold text-ink-soft">Il lit les ROM et images disque des consoles qu’il connaît, et les programmes PC.</p>
          <div className={MODAL_ACTIONS}>
            <Button variant="ghost" onClick={onClose}>Fermer</Button>
            <Button variant="primary" icon="folder" autoFocusScreen onClick={() => void pickFile()}>Choisir un autre fichier…</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Le fichier dont on parle : titre lu, nom, taille et dossier. */
function FileCard({ icon, title, path, size, note }: { icon: IconName; title: string; path: string; size: number; note?: string }) {
  return (
    <div className="flex items-center gap-4 rounded-lg bg-cream-deep px-4 py-3">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white text-accent-text">
        <Icon name={icon} size="1.4em" />
      </span>
      <div data-no-i18n className="min-w-0 flex-1">
        <div className="truncate text-[1.05rem] font-extrabold text-ink">{title}</div>
        <div className="truncate font-mono text-[0.78rem] text-ink-soft" title={path}>
          {fileNameOf(path)}{size > 0 ? ` · ${formatSize(size)}` : ""}
        </div>
        <div className="truncate font-mono text-[0.78rem] text-ink-soft" title={folderOf(path)}>{folderOf(path)}</div>
      </div>
      {note && <span className="shrink-0 rounded-full bg-white px-3 py-1 text-[0.8rem] font-extrabold text-ink-soft">{note}</span>}
    </div>
  );
}

/** Issue d'un ajout : le jeu, sa console, ce qui s'est passé. */
function Outcome({ tone, icon, title, line, platformId, note }: { tone: "ok" | "info"; icon: IconName; title: string; line: string; platformId: string; note?: string }): ReactNode {
  const platform = getPlatform(platformId);
  const reduced = useReducedMotion();
  return (
    <div role="status" className="flex flex-col items-center gap-2.5 px-6 pt-6 pb-2 text-center">
      <motion.span
        initial={reduced ? false : { scale: 0.5, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={SPRING.pop}
        className={`grid size-16 place-items-center rounded-full ${tone === "ok" ? "bg-[var(--accent)] text-white" : "bg-cream-deep text-ink"}`}
      >
        <Icon name={icon} size="1.9em" />
      </motion.span>
      <span data-no-i18n className="mt-1 max-w-full truncate font-display text-[1.35rem] font-semibold text-ink">{title}</span>
      <span className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[0.95rem] font-bold text-ink-soft">
        <span>{line}</span>
        {platform && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-cream-deep px-3 py-1 text-ink">
            <PlatformGlyph glyph={platform.glyph} size={18} />
            <span data-no-i18n>{platform.name}</span>
          </span>
        )}
      </span>
      {note && <span className="text-[0.82rem] font-semibold text-ink-faint">{note}</span>}
    </div>
  );
}

function formatSize(bytes: number): string {
  const units = byteUnits();
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toLocaleString(uiLocale(), { maximumFractionDigits: v < 10 && u > 0 ? 1 : 0 })} ${units[u]}`;
}
