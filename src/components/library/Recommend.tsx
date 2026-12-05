import { useEffect, useMemo, useRef, useState } from "react";
import type { Game } from "@/domain/types";
import { getPlatform } from "@/domain/platforms";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import { EMULATOR_TEXT } from "@/domain/emulatorTexts";
import { LEVEL_LABEL, LISTED, gameKey, monthOf, packageOfProfile, recommend, reportFor, type Candidate, type FoundReport, type Recommendation } from "@/domain/recommend";
import { launcherApi, useLauncher, type Emulator } from "@/services/launcher";
import { useLibrary } from "@/services/library";
import { emulatorsApi, formatBytes, installedOf, packageOf, useEmulators, type EmulatorPackage } from "@/services/emulators";
import { useNextgen } from "@/services/nextgen";
import { usePlatform } from "@/services/platform";
import { useSettings } from "@/services/settings";
import { isTauri } from "@/services/native";
import { sound } from "@/services/sound";
import { tr, uiLocale } from "@/i18n";
import { humanError } from "@/services/humanError";

/**
 * Recommandation d'émulateur par jeu (docs/NEXTGEN.md §3.3) : une pastille « ! » à côté de
 * « avec X », seulement quand iBox conseille mieux pour ce jeu (version spécialisée, ou un autre
 * émulateur mieux noté sur les listes de compatibilité). Elle propose ; l'utilisateur décide.
 * Remplace l'ancien encart `GameEmulatorOffer` (Fritchii pour Ocarina of Time).
 */
export function useRecommendation(game: Game, emulator: Emulator | null, perGame: boolean): Recommendation | null {
  const overview = useEmulators((s) => s.overview);
  const latest = useEmulators((s) => s.latest);
  const lists = useNextgen((s) => s.lists);
  const gpu = useNextgen((s) => s.gpu);
  const os = usePlatform((p) => (p.os === "linux" ? "linux" : "windows"));
  const android = usePlatform((p) => !!p.android);
  const dismissed = useSettings((s) => s.recommendDismissed?.[gameKey(game.platformId, game.serial, game.dbId)] ?? null);
  const serial = game.serial?.trim().toUpperCase() ?? null;
  // chargements en arrière-plan, seulement pour les jeux concernés
  const special = useMemo(() => (serial ? overview?.packages.filter((p) => p.games.includes(serial) && p.platforms.includes(game.platformId)) ?? [] : []), [overview, serial, game.platformId]);
  const listed = !!LISTED[game.platformId];
  useEffect(() => {
    if (!overview) void useEmulators.getState().load();
  }, [overview]);
  useEffect(() => {
    if (listed) useNextgen.getState().loadLists();
    if (special.some((p) => p.windowsOnly)) useNextgen.getState().loadGpu();
  }, [listed, special]);
  const current = emulator ? emulator.packageId ?? packageOfProfile(emulator.profileId) : null;
  const installed = installedOf(overview, current);
  // version spécialisée en usage : sa dernière version (mise en cache une heure)
  const usingSpecial = !!current && special.some((p) => p.id === current);
  useEffect(() => {
    if (usingSpecial && installed && current) void useEmulators.getState().checkLatest(current);
  }, [usingSpecial, installed, current]);
  return useMemo(() => {
    if (!isTauri() || android || game.dbId === undefined || game.missing || !overview) return null;
    const v = current ? latest[current]?.version : null;
    const updates = current && v && installed && v !== installed.version ? { [current]: v } : undefined;
    return recommend({ platformId: game.platformId, serial, currentPackage: current, perGame, packages: overview.packages, lists, os, gpu, updates, dismissed });
  }, [android, game.dbId, game.missing, game.platformId, overview, current, latest, installed, serial, perGame, lists, os, gpu, dismissed]);
}

/** État discret de l'émulateur actuel pour ce jeu (« En jeu », « Pas encore testé »), s'il a une liste. */
export function useCurrentCompat(game: Game, emulator: Emulator | null): string | null {
  const lists = useNextgen((s) => s.lists);
  const loaded = useNextgen((s) => s.listsLoaded);
  const os = usePlatform((p) => (p.os === "linux" ? "linux" : "windows"));
  const listed = LISTED[game.platformId];
  useEffect(() => {
    if (listed) useNextgen.getState().loadLists();
  }, [listed]);
  const pkg = emulator ? emulator.packageId ?? packageOfProfile(emulator.profileId) : null;
  if (!listed || !pkg || !listed.includes(pkg) || !loaded) return null;
  const r = reportFor(lists, pkg, game.serial, os);
  return r ? LEVEL_LABEL[r.level] : "Pas encore testé";
}

const KIND_LABEL: Record<Candidate["kind"], string> = {
  special: "Version spécialisée",
  better: "Mieux noté pour ce jeu",
  update: "Nouvelle version",
};

/** Pastille « ! » : petite, aux couleurs de la console, une courte secousse la première fois. */
export function RecommendBadge({ game, rec }: { game: Game; rec: Recommendation }) {
  const [open, setOpen] = useState(false);
  const key = gameKey(game.platformId, game.serial, game.dbId);
  const seen = useSettings((s) => s.recommendSeen?.includes(key) ?? false);
  // secousse une seule fois par jeu : notée vue dès son apparition
  const shake = useRef(!seen);
  useEffect(() => {
    if (seen) return;
    const t = window.setTimeout(() => {
      const list = useSettings.getState().recommendSeen ?? [];
      if (!list.includes(key)) useSettings.getState().set("recommendSeen", [...list.slice(-499), key]);
    }, 900);
    return () => window.clearTimeout(t);
  }, [seen, key]);
  const theme = getPlatform(game.platformId)?.theme;
  const label = rec.items[0]?.kind === "update" ? tr("Nouvelle version disponible pour ce jeu") : tr("iBox conseille mieux pour ce jeu");
  return (
    <>
      <button
        data-focusable
        aria-label={label}
        title={label}
        onClick={() => {
          sound.play("open");
          setOpen(true);
        }}
        className={`ibox-focusable ibox-rec-badge ${shake.current ? "ibox-rec-badge--shake" : ""} inline-flex h-[1.45rem] w-[1.45rem] shrink-0 items-center justify-center rounded-full [--ring-radius:999px]`}
        style={{ background: theme?.soft ?? "var(--accent-soft)", color: theme?.deep ?? "var(--accent-deep)", ["--rec-glow" as string]: theme?.primary ?? "var(--accent)" }}
      >
        <Icon name="alert" size="0.95rem" strokeWidth={2.6} />
      </button>
      {open && <RecommendModal game={game} rec={rec} onClose={() => setOpen(false)} />}
    </>
  );
}

function reasonOf(c: Candidate, rec: Recommendation, pkgs: EmulatorPackage[]): string {
  const name = (id: string | null) => (id ? packageOf({ packages: pkgs } as never, id)?.name ?? id : "");
  if (c.kind === "update") return tr("Une version plus récente de cette version spécialisée est disponible.");
  if (c.kind === "special") return EMULATOR_TEXT[c.packageId]?.about ?? tr("Version faite pour ce jeu.");
  const r = c.report as FoundReport;
  const level = tr(LEVEL_LABEL[r.level]);
  const count = r.reports > 1 ? tr(`${level} d'après ${r.reports} rapports`) : tr(`${level} d'après 1 rapport`);
  const cur = rec.current.report && rec.current.packageId ? ` (${name(rec.current.packageId)} : ${tr(LEVEL_LABEL[rec.current.report.level])})` : "";
  const month = monthOf(r.date ?? r.listDate, uiLocale());
  const source = month ? tr(`liste de ${name(c.packageId)}, ${month}`) : tr(`liste de ${name(c.packageId)}`);
  return `${count}${cur} · ${source}`;
}

export function RecommendModal({ game, rec, onClose }: { game: Game; rec: Recommendation; onClose: () => void }) {
  const overview = useEmulators((s) => s.overview);
  const emulators = useLauncher((s) => s.emulators);
  const platformMap = useLauncher((s) => s.platformMap);
  const pkgs = overview?.packages ?? [];
  const curPkg = packageOf(overview, rec.current.packageId);
  const curEmu = emulators.find((e) => e.id === (game.emulatorId ?? platformMap[game.platformId]));
  const curName = curEmu?.name ?? curPkg?.name ?? tr("aucun émulateur");
  const curState = rec.current.report ? ` · ${tr(LEVEL_LABEL[rec.current.report.level])}` : "";
  const dismiss = () => {
    const s = useSettings.getState();
    s.set("recommendDismissed", { ...(s.recommendDismissed ?? {}), [gameKey(game.platformId, game.serial, game.dbId)]: rec.id });
    sound.play("select");
    onClose();
  };
  return (
    <Modal title={tr(`Mieux jouer à ${game.title}`)} onClose={onClose} width="38rem">
      <p className="mb-4 text-[0.92rem] font-semibold text-ink-soft">
        <span>Actuellement :</span> <span className="font-bold text-ink" data-no-i18n>{curName}</span>
        <span>{game.emulatorId != null ? " (choisi pour ce jeu)" : " (émulateur de la console)"}</span>
        {curState}
      </p>
      <div className="flex flex-col gap-3" data-nav-group="recommend">
        {rec.items.map((c) => {
          const pkg = packageOf(overview, c.packageId);
          return pkg ? <RecommendCard key={c.packageId} game={game} candidate={c} pkg={pkg} reason={reasonOf(c, rec, pkgs)} first={c === rec.items[0]} onDone={onClose} /> : null;
        })}
      </div>
      <div className="mt-5 flex justify-end">
        <Button variant="ghost" icon="close" onClick={dismiss}>
          Ne plus proposer pour ce jeu
        </Button>
      </div>
    </Modal>
  );
}

function RecommendCard({ game, candidate, pkg, reason, first, onDone }: { game: Game; candidate: Candidate; pkg: EmulatorPackage; reason: string; first: boolean; onDone: () => void }) {
  const overview = useEmulators((s) => s.overview);
  const progress = useEmulators((s) => s.progress[pkg.id]);
  const emulators = useLauncher((s) => s.emulators);
  const reload = useLibrary((s) => s.reload);
  const gpu = useNextgen((s) => s.gpu);
  const [size, setSize] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const useAfter = useRef(false);
  const installed = installedOf(overview, pkg.id);
  const registered = emulators.find((e) => e.packageId === pkg.id);
  const running = !!progress && !["done", "error", "cancelled"].includes(progress.stage);
  const update = candidate.kind === "update";

  useEffect(() => {
    if (installed && !update) return;
    let live = true;
    void emulatorsApi.release(pkg.id).then((r) => live && setSize(r.size), () => undefined);
    return () => {
      live = false;
    };
  }, [pkg.id, installed, update]);

  const choose = async (emulatorId: number) => {
    await launcherApi.setGame(game.dbId!, emulatorId);
    await Promise.all([reload(), useLauncher.getState().load()]);
  };

  useEffect(() => {
    if (!progress) return;
    const { clearProgress } = useEmulators.getState();
    if (progress.stage === "done") {
      const id = progress.emulatorId;
      const wanted = useAfter.current;
      useAfter.current = false;
      clearProgress(pkg.id);
      if (wanted && id != null) {
        void choose(id).then(() => {
          sound.play("success");
          onDone();
        }, (e) => setError(humanError(e)));
      } else if (update) onDone();
    } else if (progress.stage === "error") {
      useAfter.current = false;
      setError(progress.message ?? tr("L'installation a échoué. Vérifiez votre connexion, puis réessayez."));
      clearProgress(pkg.id);
    } else if (progress.stage === "cancelled") {
      useAfter.current = false;
      clearProgress(pkg.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progress?.stage]);

  const start = (thenUse: boolean) => {
    setError(null);
    useAfter.current = thenUse;
    void useEmulators.getState().install(pkg.id);
  };
  const rtxNote = (pkg.id === "victory-nvidia" || pkg.id === "foxhound") && !gpu?.rtx;

  return (
    <div className="rounded-2xl bg-cream-deep/70 px-4 py-3.5">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="text-[1rem] font-extrabold text-ink" data-no-i18n>{pkg.name}</span>
        <span className="rounded-full bg-white px-2 py-0.5 text-[0.72rem] font-bold text-ink-soft">{KIND_LABEL[candidate.kind]}</span>
        <span className="rounded-full bg-sky-soft px-2 py-0.5 text-[0.72rem] font-bold text-sky-deep">Source officielle</span>
      </div>
      <p className="mt-1.5 text-[0.86rem] font-semibold text-ink-soft">{reason}</p>
      {rtxNote && <p className="mt-1 text-[0.8rem] font-bold text-peach-deep">Carte NVIDIA RTX requise.</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[0.78rem] font-semibold text-ink-faint">
        {size != null && <span>{tr(`Téléchargement : ${formatBytes(size)}`)}</span>}
        <button
          data-focusable
          className="ibox-focusable rounded-full px-1 font-bold text-accent-text underline-offset-2 hover:underline [--ring-radius:999px]"
          onClick={() => void emulatorsApi.openUrl(pkg.homepage).catch(() => undefined)}
        >
          Voir la source
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {running ? (
          <span className="text-[0.84rem] font-bold text-ink-soft">
            {progress!.stage === "downloading" && progress!.total
              ? tr(`Téléchargement de ${pkg.name} : ${formatBytes(progress!.received)} sur ${formatBytes(progress!.total)}`)
              : tr(`Installation de ${pkg.name}…`)}
          </span>
        ) : update ? (
          <Button variant="primary" icon="download" onClick={() => start(false)}>
            Mettre à jour
          </Button>
        ) : !installed || !registered ? (
          <Button variant="primary" icon="download" autoFocusScreen={first} onClick={() => start(true)}>
            Installer et utiliser pour ce jeu
          </Button>
        ) : (
          <Button
            variant="primary"
            icon="check"
            autoFocusScreen={first}
            onClick={() =>
              void choose(registered.id).then(() => {
                sound.play("select");
                onDone();
              })
            }
          >
            Utiliser pour ce jeu
          </Button>
        )}
      </div>
      {error && <p className="mt-2 text-[0.8rem] font-bold text-peach-deep">{error}</p>}
    </div>
  );
}
