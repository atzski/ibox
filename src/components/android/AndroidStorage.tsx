import { useCallback, useEffect, useState } from "react";
import { Button, Segmented } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Icon } from "@/components/ui/Icon";
import { Group, Toggle } from "@/screens/settings/ui";
import { formatSize } from "@/services/storage";
import { humanError } from "@/services/humanError";
import { sound } from "@/services/sound";
import { saved } from "@/services/saved";
import { androidApi } from "@/services/android";
import { useLibrary } from "@/services/library";
import {
  androidStorageApi,
  consoleName,
  defaultTarget,
  takeOverExisting,
  usedRatio,
  type Existing,
  type MoveKinds,
  type MovePlan,
  type MoveProgress,
  type MoveResult,
  type StorageOverview,
  type VolumeInfo,
} from "@/services/androidStorage";

/**
 * Paramètres › Stockage et sauvegardes, sur Android (docs/ANDROID.md §23) : place de chaque
 * stockage et ce qu'iBox y occupe, déplacement de la bibliothèque entre mémoire interne et carte
 * SD, reprise d'une installation existante (ES-DE, dossiers déjà rangés).
 */
export function AndroidStorage() {
  const [overview, setOverview] = useState<StorageOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [move, setMove] = useState<{ from: string; to: string } | null>(null);

  const refresh = useCallback(() => {
    androidStorageApi
      .overview()
      .then((o) => (setOverview(o), setError(null)))
      .catch((e: unknown) => setError(humanError(e)));
  }, []);
  useEffect(refresh, [refresh]);

  const volumes = overview?.volumes ?? [];
  return (
    <>
      <Group title="Espace de stockage" icon="database">
        {!overview && !error && <p className="py-3 text-[0.9rem] font-semibold text-ink-soft">…</p>}
        {error && <p className="py-3 text-[0.9rem] font-semibold text-ink-soft">{error}</p>}
        {volumes.map((v) => (
          <VolumeCard
            key={v.path}
            volume={v}
            single={volumes.length < 2}
            onNewGames={() =>
              void androidStorageApi
                .setNewGames(v.path)
                .then(() => (saved(), refresh()))
                .catch((e: unknown) => setError(humanError(e)))
            }
            onMove={() => {
              const to = defaultTarget(volumes, v.path);
              if (to) setMove({ from: v.path, to: to.path });
            }}
          />
        ))}
        {overview && volumes.length < 2 && (
          <p className="pt-3 text-[0.8rem] font-semibold text-ink-soft">Aucune carte SD détectée. Insérez-en une pour y ranger des jeux ou y déplacer la bibliothèque.</p>
        )}
      </Group>

      {overview?.pending && !move && (
        <Group title="Déplacement interrompu" icon="sync">
          <p className="py-2 text-[0.9rem] font-semibold text-ink-soft">
            {`${labelOf(volumes, overview.pending.from)} → ${labelOf(volumes, overview.pending.to)} · ${formatSize(overview.pending.bytes)}`}
          </p>
          <p className="text-[0.82rem] font-semibold text-ink-soft">
            {overview.pending.phase === "copy"
              ? "La copie s'est arrêtée avant la fin. Rien n'a été effacé : vos jeux sont toujours à leur place d'origine."
              : "Tout est copié et vérifié ; il reste à finir le rangement."}
          </p>
          <div className="flex justify-end gap-2 border-none pt-3">
            {overview.pending.phase === "copy" && (
              <Button
                variant="ghost"
                onClick={() =>
                  void androidStorageApi
                    .abandon()
                    .then(refresh)
                    .catch((e: unknown) => setError(humanError(e)))
                }
              >
                Abandonner
              </Button>
            )}
            <Button variant="primary" icon="play" onClick={() => setMove({ from: overview.pending!.from, to: overview.pending!.to })}>
              Reprendre
            </Button>
          </div>
        </Group>
      )}

      <ExistingGroup onDone={refresh} />

      {move && overview && <MoveModal volumes={volumes} from={move.from} to={move.to} onChange={(from, to) => setMove({ from, to })} onClose={() => (setMove(null), refresh())} />}
    </>
  );
}

const labelOf = (volumes: VolumeInfo[], path: string) => volumes.find((v) => v.path === path)?.label ?? path;

const LEVEL_NOTE: Record<VolumeInfo["level"], string | null> = {
  ok: null,
  low: "Place bientôt insuffisante : un gros jeu risque de ne plus tenir.",
  critical: "Presque plein : sauvegardes et captures peuvent échouer. Libérez de la place ou déplacez des jeux.",
};

function VolumeCard({ volume: v, single, onNewGames, onMove }: { volume: VolumeInfo; single: boolean; onNewGames: () => void; onMove: () => void }) {
  const [open, setOpen] = useState(false);
  const used = usedRatio(v);
  const ibox = v.gamesBytes + v.mediaBytes + v.savesBytes;
  const iboxRatio = v.total ? Math.min(used, ibox / v.total) : 0;
  const note = LEVEL_NOTE[v.level];
  return (
    <div className="py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[0.98rem] font-bold text-ink">{v.label}</div>
          <div className="text-[0.8rem] font-semibold text-ink-soft">
            {v.total !== null && v.free !== null ? `${formatSize(v.free)} libres sur ${formatSize(v.total)}` : "Place inconnue"}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {!single && ibox > 0 && (
            <Button icon="folder" onClick={onMove}>
              Déplacer…
            </Button>
          )}
          {!single &&
            (v.newGames ? (
              <span className="inline-flex h-11 items-center gap-1.5 px-2 text-[0.85rem] font-bold text-ink-soft">
                <Icon name="check" size="1.1em" />
                Nouveaux jeux ici
              </span>
            ) : (
              <Button onClick={onNewGames}>Nouveaux jeux ici</Button>
            ))}
        </div>
      </div>
      <div className="relative mt-2.5 h-3 overflow-hidden rounded-full bg-cream-deep" role="img" aria-label={`${Math.round(used * 100)} %`}>
        <div className={`absolute inset-y-0 left-0 rounded-full ${v.level === "critical" ? "bg-[var(--ibox-red,#e5484d)]" : v.level === "low" ? "bg-[var(--ibox-orange,#f5a524)]" : "bg-ink-soft/40"}`} style={{ width: `${used * 100}%` }} />
        <div className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)]" style={{ width: `${iboxRatio * 100}%` }} />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.8rem] font-semibold text-ink-soft">
        {/* seulement ce qui occupe de la place (formatSize arrondit 0 à 1 Mo) */}
        {v.gamesBytes > 0 && <span>{`Jeux : ${formatSize(v.gamesBytes)}`}</span>}
        {v.mediaBytes > 0 && <span>{`Images et manuels : ${formatSize(v.mediaBytes)}`}</span>}
        {v.savesBytes > 0 && <span>{`Sauvegardes : ${formatSize(v.savesBytes)}`}</span>}
        {ibox === 0 && <span>Rien d'iBox ici</span>}
        {v.consoles.length > 0 && (
          <button type="button" className="ibox-focusable font-bold text-ink underline-offset-2 hover:underline" onClick={() => (sound.play("select"), setOpen((o) => !o))}>
            {open ? "Masquer le détail" : "Détail par console"}
          </button>
        )}
      </div>
      {note && <p className="mt-2 rounded-lg bg-cream-deep px-4 py-2.5 text-[0.82rem] font-bold text-ink">{note}</p>}
      {open && (
        <ul className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-x-4 gap-y-1 text-[0.82rem] font-semibold text-ink">
          {v.consoles.map((c) => (
            <li key={c.platform} className="flex justify-between gap-2">
              <span className="truncate">{consoleName(c.platform)}</span>
              <span className="shrink-0 text-ink-soft">{`${c.games} · ${formatSize(c.bytes)}`}</span>
            </li>
          ))}
          {v.saves.map((s) => (
            <li key={s.path} className="flex justify-between gap-2">
              <span className="truncate">{`Sauvegardes ${s.emulator}`}</span>
              <span className="shrink-0 text-ink-soft">{formatSize(s.bytes)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ——— Déplacer la bibliothèque ———

type Step =
  | { kind: "plan"; plan: MovePlan | null; error: string | null }
  | { kind: "moving"; progress: MoveProgress | null; pausing: boolean }
  | { kind: "done"; result: MoveResult }
  | { kind: "failed"; message: string; paused: boolean };

const KIND_LABEL = { games: "Jeux", media: "Images et manuels", saves: "Sauvegardes" } as const;

function MoveModal({ volumes, from, to, onChange, onClose }: { volumes: VolumeInfo[]; from: string; to: string; onChange: (from: string, to: string) => void; onClose: () => void }) {
  const [kinds, setKinds] = useState<MoveKinds>({ games: true, media: true, saves: true });
  const [step, setStep] = useState<Step>({ kind: "plan", plan: null, error: null });

  useEffect(() => {
    setStep({ kind: "plan", plan: null, error: null });
    androidStorageApi
      .plan(from, to, kinds)
      .then((plan) => setStep({ kind: "plan", plan, error: null }))
      .catch((e: unknown) => setStep({ kind: "plan", plan: null, error: humanError(e) }));
  }, [from, to, kinds]);

  const run = async () => {
    setStep({ kind: "moving", progress: null, pausing: false });
    const off = await androidStorageApi.onProgress((progress) => setStep((s) => (s.kind === "moving" ? { ...s, progress } : s)));
    try {
      const result = await androidStorageApi.run(from, to, kinds);
      sound.play("success");
      setStep({ kind: "done", result });
      saved();
      // chemins changés dans la base : la bibliothèque relit dossiers et jeux
      if (kinds.games) void useLibrary.getState().startScan();
    } catch (e) {
      const message = humanError(e);
      if (!/pause/i.test(message)) sound.play("error");
      setStep({ kind: "failed", message, paused: /pause/i.test(message) });
    } finally {
      off();
    }
  };

  const moving = step.kind === "moving";
  const others = volumes.filter((v) => v.path !== from);
  const plan = step.kind === "plan" ? step.plan : null;
  return (
    <Modal title={step.kind === "done" ? "Bibliothèque déplacée" : "Déplacer la bibliothèque"} subtitle={moving ? "Vous pouvez mettre en pause : le déplacement reprendra là où il s'est arrêté." : undefined} onClose={onClose} locked={moving} width="44rem">
      {step.kind === "plan" && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Segmented label="Depuis" value={from} options={volumes.map((v) => ({ value: v.path, label: v.label }))} onChange={(f) => onChange(f, f === to ? (defaultTarget(volumes, f)?.path ?? to) : to)} />
            <span className="font-bold text-ink-soft">→</span>
            {others.length > 1 ? (
              <Segmented label="Vers" value={to} options={others.map((v) => ({ value: v.path, label: v.label }))} onChange={(t) => onChange(from, t)} />
            ) : (
              <span className="font-bold text-ink">{labelOf(volumes, to)}</span>
            )}
          </div>
          {!plan?.resume && (
            <div className="mt-3 flex flex-col divide-y-2 divide-[var(--ibox-cream)]">
              {(Object.keys(KIND_LABEL) as (keyof MoveKinds)[]).map((k) => (
                <div key={k} className="flex items-center justify-between gap-4 py-2.5">
                  <span className="text-[0.92rem] font-bold text-ink">{KIND_LABEL[k]}</span>
                  <Toggle checked={kinds[k]} onChange={(on) => setKinds((s) => ({ ...s, [k]: on }))} label={KIND_LABEL[k]} />
                </div>
              ))}
            </div>
          )}
          {step.error && <p className="mt-3 text-[0.9rem] font-semibold text-ink">{step.error}</p>}
          {!plan && !step.error && <p className="mt-3 text-[0.9rem] font-semibold text-ink-soft">Préparation…</p>}
          {plan && <PlanSummary plan={plan} />}
          <div className="mt-5 flex justify-end gap-2">
            <Button cue="back" onClick={onClose}>
              Annuler
            </Button>
            <Button variant="primary" icon="folder" autoFocusScreen disabled={!plan || !plan.enough || !plan.items.some((i) => !i.blocked)} onClick={() => void run()}>
              {plan?.resume ? "Reprendre" : "Déplacer"}
            </Button>
          </div>
        </>
      )}
      {step.kind === "moving" && (
        <>
          <MoveBar progress={step.progress} />
          <div className="mt-5 flex justify-end">
            <Button
              disabled={step.pausing || step.progress?.phase !== "copy"}
              onClick={() => {
                setStep((s) => (s.kind === "moving" ? { ...s, pausing: true } : s));
                void androidStorageApi.cancel();
              }}
            >
              {step.pausing ? "Mise en pause…" : "Pause"}
            </Button>
          </div>
        </>
      )}
      {step.kind === "failed" && (
        <>
          <p className="text-[0.92rem] font-semibold text-ink">{step.message}</p>
          {!step.paused && <p className="mt-2 text-[0.85rem] font-semibold text-ink-soft">Rien n'a été effacé. Vous pourrez reprendre une fois le problème réglé.</p>}
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={onClose}>Fermer</Button>
            <Button variant="primary" icon="play" onClick={() => void run()}>
              Reprendre
            </Button>
          </div>
        </>
      )}
      {step.kind === "done" && <MoveDone result={step.result} onClose={onClose} />}
    </Modal>
  );
}

function PlanSummary({ plan }: { plan: MovePlan }) {
  const active = plan.items.filter((i) => !i.blocked);
  const blocked = plan.items.filter((i) => i.blocked);
  return (
    <div className="mt-3 space-y-2">
      {active.length === 0 ? (
        <p className="text-[0.9rem] font-semibold text-ink-soft">Rien à déplacer sur ce stockage.</p>
      ) : (
        <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg bg-cream-deep px-4 py-3 text-[0.82rem] font-semibold text-ink">
          {active.map((i) => (
            <li key={i.from} className="flex justify-between gap-3">
              <span className="truncate">{i.kind === "games" ? consoleName(i.label) : i.kind === "saves" ? `Sauvegardes ${i.label}` : i.label === "Images" ? "Images" : "Manuels"}</span>
              <span className="shrink-0 text-ink-soft">{formatSize(i.bytes)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className={`text-[0.88rem] font-bold ${plan.enough ? "text-ink-soft" : "text-ink"}`}>
        {plan.free === null
          ? `${formatSize(plan.needed)} à copier.`
          : plan.enough
            ? `${formatSize(plan.needed)} à copier, ${formatSize(plan.free)} libres.`
            : `Place insuffisante : ${formatSize(plan.needed)} à copier, ${formatSize(plan.free)} libres.`}
      </p>
      <p className="text-[0.82rem] font-semibold text-ink-soft">Chaque fichier est copié puis relu et comparé à l'original. Les originaux ne sont effacés qu'à la fin, une fois tout vérifié.</p>
      {plan.configs.length > 0 && (
        <p className="text-[0.82rem] font-semibold text-ink-soft">{`Réglages mis à jour : ${[...new Set(plan.configs.map((c) => c.emulator))].join(", ")}.`}</p>
      )}
      {blocked.map((i) => (
        <p key={i.from} className="text-[0.82rem] font-semibold text-ink-soft">
          {i.blocked}
        </p>
      ))}
    </div>
  );
}

const PHASE_LABEL = { copy: "Copie et vérification", switch: "Mise à jour des chemins", clean: "Effacement des originaux" } as const;

function MoveBar({ progress }: { progress: MoveProgress | null }) {
  const pct = progress && progress.total > 0 ? Math.min(100, (progress.done / progress.total) * 100) : 0;
  return (
    <div role="status" aria-live="polite">
      <p className="mb-2 text-[0.92rem] font-bold text-ink">{progress ? PHASE_LABEL[progress.phase] : "Préparation…"}</p>
      <div className="h-2.5 overflow-hidden rounded-full bg-cream-deep">
        <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300" style={{ width: `${pct}%` }} />
      </div>
      {progress?.phase === "copy" && progress.total > 0 && <p className="mt-2 text-[0.85rem] font-semibold text-ink-soft">{`${formatSize(progress.done)} sur ${formatSize(progress.total)}`}</p>}
      {progress?.file && (
        <p data-no-i18n className="mt-1 truncate text-[0.78rem] font-semibold text-ink-soft">
          {progress.file}
        </p>
      )}
    </div>
  );
}

function MoveDone({ result, onClose }: { result: MoveResult; onClose: () => void }) {
  const [saf, setSaf] = useState(result.safNeeded);
  const authorize = async (path: string) => {
    try {
      await androidApi.pickFolder(path);
      setSaf((list) => list.filter((p) => p !== path));
    } catch {
      /* annulé : reste dans la liste */
    }
  };
  return (
    <>
      <p className="text-[0.92rem] font-semibold text-ink-soft">{`${formatSize(result.bytes)} déplacés, vérifiés, et les originaux effacés.`}</p>
      {result.configs.length > 0 && <p className="mt-2 text-[0.85rem] font-semibold text-ink-soft">{`Réglages mis à jour : ${[...new Set(result.configs.map((c) => c.emulator))].join(", ")}.`}</p>}
      {result.configsFailed.length > 0 && (
        <p className="mt-2 text-[0.85rem] font-semibold text-ink">{`À changer vous-même dans ${[...new Set(result.configsFailed.map((c) => c.emulator))].join(", ")} : iBox n'a pas pu écrire leurs réglages.`}</p>
      )}
      {result.left > 0 && <p className="mt-2 text-[0.85rem] font-semibold text-ink">{`${result.left} fichiers n'ont pas pu être effacés de l'ancien emplacement (ouverts ailleurs ?) : leur copie est en place, vous pouvez les supprimer vous-même.`}</p>}
      {result.blocked.map((i) => (
        <p key={i.from} className="mt-2 text-[0.82rem] font-semibold text-ink-soft">
          {i.blocked}
        </p>
      ))}
      {saf.length > 0 && (
        <div className="mt-3 rounded-lg bg-cream-deep px-4 py-3">
          <p className="text-[0.85rem] font-semibold text-ink">Pour que les émulateurs ouvrent ces jeux et les fichiers à côté, Android demande de confirmer chaque dossier une fois.</p>
          {saf.map((p) => (
            <div key={p} className="mt-2 flex items-center justify-between gap-3">
              <span data-no-i18n className="truncate text-[0.8rem] font-semibold text-ink-soft">
                {p}
              </span>
              <Button onClick={() => void authorize(p)}>
                Autoriser
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="mt-5 flex justify-end">
        <Button variant="primary" icon="check" autoFocusScreen onClick={onClose}>
          Terminé
        </Button>
      </div>
    </>
  );
}

// ——— Reprendre une installation existante ———

function ExistingGroup({ onDone }: { onDone: () => void }) {
  const [found, setFound] = useState<Existing | null>(null);
  const [busy, setBusy] = useState<"scan" | "apply" | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);

  const search = async () => {
    setBusy("scan");
    setMessage(null);
    try {
      const f = await androidStorageApi.existingScan();
      setFound(f);
      setChosen(new Set(f.folders.filter((x) => !x.known).map((x) => x.path)));
    } catch (e) {
      setMessage(humanError(e));
    } finally {
      setBusy(null);
    }
  };

  const apply = async () => {
    if (!found) return;
    setBusy("apply");
    setMessage(null);
    try {
      const r = await takeOverExisting(found, () => useLibrary.getState().startScan(), found.folders.filter((f) => !f.known && chosen.has(f.path)));
      sound.play("success");
      setMessage(`${r.added} dossiers ajoutés tels quels, ${r.images} images reprises d'ES-DE. Aucun fichier n'a été déplacé.`);
      setFound(null);
      onDone();
    } catch (e) {
      setMessage(humanError(e));
    } finally {
      setBusy(null);
    }
  };

  const fresh = found?.folders.filter((f) => !f.known) ?? [];
  const images = found?.media.reduce((n, m) => n + m.images, 0) ?? 0;
  return (
    <Group title="Reprendre une installation existante" icon="sync" note="Vos jeux sont déjà rangés (ES-DE, dossiers par console) ? iBox les reprend tels quels, sans rien déplacer ni écraser.">
      {!found && (
        <div className="flex items-center justify-between gap-4 py-3">
          <span className="text-[0.85rem] font-semibold text-ink-soft">ROMs, BIOS et images téléchargées par ES-DE, sur la mémoire interne et les cartes SD.</span>
          <Button variant="primary" icon="folder" disabled={busy !== null} onClick={() => void search()}>
            {busy === "scan" ? "Recherche…" : "Chercher"}
          </Button>
        </div>
      )}
      {found && (
        <div className="py-3">
          <p className="text-[0.88rem] font-bold text-ink">{found.esde.length > 0 ? "ES-DE trouvé : ses réglages indiquent où sont vos jeux et vos images." : "ES-DE n'est pas installé : iBox a cherché les dossiers rangés par console."}</p>
          {fresh.length === 0 && found.folders.length === 0 && <p className="mt-2 text-[0.85rem] font-semibold text-ink-soft">Aucun dossier de jeux rangé par console trouvé.</p>}
          {found.folders.length > 0 && (
            <ul className="mt-2 flex flex-col divide-y-2 divide-[var(--ibox-cream)]">
              {found.folders.map((f) => (
                <li key={f.path} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <div className="text-[0.9rem] font-bold text-ink">{`${consoleName(f.platform)} · ${f.games} jeu${f.games > 1 ? "x" : ""}`}</div>
                    <div data-no-i18n className="truncate text-[0.76rem] font-semibold text-ink-soft">
                      {f.path}
                    </div>
                  </div>
                  {f.known ? (
                    <span className="shrink-0 text-[0.78rem] font-bold text-ink-soft">Déjà dans iBox</span>
                  ) : (
                    <Toggle checked={chosen.has(f.path)} label={consoleName(f.platform)} onChange={(on) => setChosen((s) => { const n = new Set(s); if (on) n.add(f.path); else n.delete(f.path); return n; })} />
                  )}
                </li>
              ))}
            </ul>
          )}
          {found.bios.length > 0 && <p className="mt-2 text-[0.82rem] font-semibold text-ink-soft">{`BIOS : ${found.bios.map((b) => b.path).join(", ")}`}</p>}
          {images > 0 && <p className="mt-1 text-[0.82rem] font-semibold text-ink-soft">{`${images} images téléchargées par ES-DE : copiées dans iBox pour les jeux qui n'en ont pas.`}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <Button cue="back" onClick={() => setFound(null)}>
              Annuler
            </Button>
            <Button variant="primary" icon="check" disabled={busy !== null || (chosen.size === 0 && images === 0)} onClick={() => void apply()}>
              {busy === "apply" ? "Reprise…" : "Reprendre"}
            </Button>
          </div>
        </div>
      )}
      {message && <p className="py-2 text-[0.85rem] font-semibold text-ink-soft">{message}</p>}
    </Group>
  );
}
