import { useCallback, useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Switch } from "@/components/ui/Switch";
import { relativeDay } from "@/domain/text";
import { formatSize, savesApi, type RemoteCopy, type SaveCopy, type SaveItem, type SavesReport, type SaveSettings, type CopyReason } from "@/services/extras";
import { sound } from "@/services/sound";
import { usePlatform } from "@/services/platform";
import { androidApi } from "@/services/android";

const REASONS: Record<CopyReason, string> = {
  auto: "Fin de partie",
  manual: "Copie manuelle",
  added: "Sauvegarde ajoutée",
  beforeRestore: "Avant une restauration",
  legacy: "Ancienne copie",
  otherDevice: "Autre appareil",
};

const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const parentDir = (p: string) => p.split(/[\\/]/).slice(0, -1).join("\\");
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** La copie touche-t-elle une carte mémoire partagée, ou tout le disque d'une console ? */
function sharedKind(c: SaveCopy): "card" | "disk" | null {
  if (c.items.some((i) => i.shape === "disk")) return "disk";
  if (c.items.some((i) => i.shape === "card")) return "card";
  return null;
}

function SharedBadge({ shape }: { shape: SaveItem["shape"] }) {
  if (shape === "game") return null;
  return (
    <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-peach/25 px-2 py-0.5 align-middle text-[0.72rem] font-bold text-peach-deep">
      <Icon name="alert" size={12} />
      {shape === "card" ? "Carte partagée" : "Disque de la console"}
    </span>
  );
}

/**
 * Panneau « Sauvegardes » d'une fiche (console ou PC) : sauvegardes actuelles, copies gardées
 * par iBox (remettre, supprimer), copie maintenant, ajout d'un fichier ou d'un dossier,
 * fichiers à confirmer pour un émulateur inconnu. Tout est atteignable à la manette (boutons).
 * Les règles de sûreté sont natives (src-tauri/src/saves) : rien n'est remis pendant une partie,
 * la sauvegarde actuelle est copiée avant chaque restauration.
 */
export function SavesPanel({ gameId, title, pc = false, onClose }: { gameId: number; title: string; pc?: boolean; onClose: () => void }) {
  const [data, setData] = useState<SavesReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [restoring, setRestoring] = useState<SaveCopy | null>(null);
  const [deleting, setDeleting] = useState<SaveCopy | null>(null);
  const [taking, setTaking] = useState<RemoteCopy | null>(null);
  // Android : pas d'explorateur de fichiers à ouvrir, ni de sélecteur de fichier qui rende un
  // chemin ; un dossier se choisit avec le sélecteur d'iBox (docs/ANDROID.md §33)
  const android = usePlatform((p) => !!p.android);

  const refresh = useCallback(() => {
    savesApi.list(gameId).then(setData, (e) => setMsg({ ok: false, text: errorText(e) }));
  }, [gameId]);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    let off: (() => void) | undefined;
    let alive = true;
    void savesApi.onChanged((id) => id === gameId && refresh()).then((f) => (alive ? (off = f) : f()));
    return () => {
      alive = false;
      off?.();
    };
  }, [gameId, refresh]);

  /** Lance une action ; `done` : message de réussite. */
  const run = async (action: () => Promise<SavesReport | unknown>, done?: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await action();
      if (r && typeof r === "object" && "copies" in r) setData(r as SavesReport);
      else refresh();
      if (done) {
        setMsg({ ok: true, text: done });
        sound.play("select");
      }
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const pick = async (directory: boolean) => {
    if (android) {
      // sélecteur d'iBox : un fichier de n'importe quel format (docs/ANDROID.md §38), ou un dossier
      const path = directory
        ? await androidApi.pickPlainFolder("Dossier de sauvegarde", null)
        : await androidApi.pickFile({ title: "Fichier de sauvegarde", exts: ["*"] });
      if (path) await run(() => savesApi.add(gameId, path), "Sauvegarde ajoutée et copiée.");
      return;
    }
    const { open } = await import("@tauri-apps/plugin-dialog");
    const path = await open({ multiple: false, directory, title: directory ? "Dossier de sauvegarde" : "Fichier de sauvegarde" });
    if (typeof path === "string") await run(() => savesApi.add(gameId, path), "Sauvegarde ajoutée et copiée.");
  };

  const setSettings = (s: SaveSettings) => run(async () => {
    const next = await savesApi.settings(s);
    setData((d) => (d ? { ...d, settings: next } : d));
    return next;
  });

  const settings = data?.settings;
  const playing = !!data?.playing;

  return (
    <Modal title="Sauvegardes" subtitle={title} onClose={onClose} width="46rem" locked={busy}>
      {playing && (
        <p className="mb-4 flex items-center gap-2 rounded-2xl bg-peach/20 px-4 py-3 text-[0.88rem] font-bold text-peach-deep">
          <Icon name="clock" className="shrink-0" />
          Partie en cours : aucune sauvegarde ne peut être remise avant la fin du jeu.
        </p>
      )}

      <h3 className="mb-2 text-[0.8rem] font-extrabold tracking-wide text-ink-soft uppercase">Sauvegarde actuelle</h3>
      {!data ? (
        <div className="ibox-shimmer h-20 rounded-2xl" />
      ) : data.items.length === 0 ? (
        <p className="rounded-2xl bg-cream-deep/60 px-5 py-4 text-[0.9rem] font-semibold text-ink-soft">
          {pc
            ? "Aucune sauvegarde trouvée pour ce jeu. Montrez-la à iBox avec « Ajouter un fichier » ou « Ajouter un dossier »."
            : android
              ? "Aucune sauvegarde trouvée pour l'instant. iBox lit les sauvegardes rangées dans le stockage partagé (RetroArch/saves, PSP, Azahar, DraStic, à côté du jeu). Un émulateur qui les garde dans son dossier privé (Android/data) les cache à iBox : choisissez dans ses réglages un dossier de sauvegarde du stockage partagé, puis « Ajouter un dossier »."
              : "Aucune sauvegarde trouvée pour l'instant. Jouez une partie et sauvegardez dans le jeu : iBox reconnaîtra seul la sauvegarde dans les dossiers de votre émulateur, ou vous demandera quels fichiers garder s'il hésite."}
        </p>
      ) : (
        <ul className="flex flex-col gap-2" data-nav-group="saves-items">
          {data.items.map((s) => (
            <li key={s.path} className="flex items-center gap-3 rounded-2xl bg-cream-deep/60 px-4 py-3">
              <Icon name={s.folder ? "folder" : "disc"} className="shrink-0 text-accent-text" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold text-ink" title={s.path}>
                  <span data-no-i18n>{fileName(s.path)}</span>
                  <SharedBadge shape={s.shape} />
                </p>
                <p className="text-[0.8rem] font-semibold text-ink-soft">
                  <span>{s.source}</span> · <span data-no-i18n>{formatSize(s.size)}</span>
                  {s.modified && (
                    <>
                      {" · "}
                      <span>{relativeDay(s.modified)}</span>
                    </>
                  )}
                </p>
              </div>
              {data.added.includes(s.path) && (
                <Button variant="ghost" icon="x" disabled={busy} onClick={() => void run(() => savesApi.forget(gameId, s.path))}>
                  Retirer
                </Button>
              )}
              {!android && (
                <Button icon="folder" onClick={() => void savesApi.reveal(gameId, s.path)}>
                  Afficher
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {data?.note && (
        <p className="mt-2 text-[0.8rem] font-semibold text-ink-soft">
          Liste des sauvegardes des jeux PC indisponible pour l'instant (hors ligne ?).{" "}
          <span className="text-ink-faint" data-no-i18n>
            {data.note}
          </span>
        </p>
      )}

      {!!data?.candidates.length && (
        <section className="mt-5 rounded-2xl border-2 border-accent/30 px-4 py-3">
          <h3 className="font-extrabold text-ink">Est-ce la sauvegarde ?</h3>
          <p className="mb-3 text-[0.85rem] font-semibold text-ink-soft">
            iBox a vu ces fichiers changer pendant votre dernière partie. Gardez ceux qui sont la sauvegarde du jeu : iBox les copiera ensuite à chaque fin de partie.
          </p>
          <ul className="flex flex-col gap-2" data-nav-group="saves-candidates">
            {data.candidates.map((c) => (
              <li key={c.path} className="flex flex-wrap items-center gap-2 rounded-xl bg-cream-deep/60 px-3 py-2">
                <div className="min-w-0 flex-1" title={c.path}>
                  <p className="truncate font-bold text-ink" data-no-i18n>
                    {fileName(c.path)}
                  </p>
                  <p className="truncate text-[0.75rem] font-semibold text-ink-faint" data-no-i18n>
                    {parentDir(c.path)} · {formatSize(c.size)}
                  </p>
                </div>
                <Button variant="primary" icon="check" disabled={busy} onClick={() => void run(() => savesApi.candidate(gameId, c.path, true), "Sauvegarde ajoutée et copiée.")}>
                  Oui, la garder
                </Button>
                <Button icon="x" disabled={busy} onClick={() => void run(() => savesApi.candidate(gameId, c.path, false))}>
                  Non
                </Button>
                {!android && (
                  <Button variant="ghost" icon="folder" onClick={() => void savesApi.reveal(gameId, c.path)}>
                    Afficher
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!!data?.remote.length && (
        <>
          <h3 className="mt-5 mb-2 text-[0.8rem] font-extrabold tracking-wide text-ink-soft uppercase">Sur vos autres appareils</h3>
          <ul className="flex flex-col gap-2" data-nav-group="saves-remote">
            {data.remote.map((c) => {
              const shared = sharedKind(c);
              return (
                <li key={c.id} className="flex items-center gap-3 rounded-2xl bg-accent/10 px-4 py-3">
                  <Icon name="globe" className="shrink-0 text-accent-text" />
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-ink">
                      <span data-no-i18n>{c.device}</span> · <span>{relativeDay(c.date)}</span> <span data-no-i18n>{clock(c.date)}</span>
                      {shared && <SharedBadge shape={shared} />}
                    </p>
                    <p className="text-[0.8rem] font-semibold text-ink-soft">
                      <span>{REASONS[c.reason]}</span> · <span data-no-i18n>{formatSize(c.size)}</span>
                      {!c.ready && (
                        <>
                          {" · "}
                          <span>Lancez le jeu une fois ici pour pouvoir la remettre</span>
                        </>
                      )}
                    </p>
                  </div>
                  <Button icon="reset" disabled={busy || playing || !c.ready} onClick={() => setTaking(c)}>
                    Remettre
                  </Button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {!!data?.syncConflicts && (
        <p className="mt-2 text-[0.8rem] font-semibold text-ink-soft">
          Copies en conflit créées par votre outil de synchronisation, ignorées : <span data-no-i18n>{data.syncConflicts}</span>
        </p>
      )}

      <div className="mt-5 flex items-baseline justify-between gap-3">
        <h3 className="text-[0.8rem] font-extrabold tracking-wide text-ink-soft uppercase">Copies gardées par iBox</h3>
        {!!data?.copies.length && !android && (
          <button type="button" data-focusable className="ibox-focusable rounded-lg px-2 text-[0.8rem] font-bold text-accent-text" onClick={() => void savesApi.reveal(gameId)}>
            Voir les copies
          </button>
        )}
      </div>
      {data && data.copies.length === 0 ? (
        <p className="mt-2 text-[0.88rem] font-semibold text-ink-soft">Aucune copie pour l'instant.</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2" data-nav-group="saves-copies">
          {data?.copies.map((c, i) => {
            const shared = sharedKind(c);
            return (
              <li key={c.id} className="flex items-center gap-3 rounded-2xl bg-cream-deep/60 px-4 py-3">
                <Icon name={c.reason === "beforeRestore" ? "history" : "copy"} className="shrink-0 text-accent-text" />
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-ink">
                    <span>{relativeDay(c.date)}</span> <span data-no-i18n>{clock(c.date)}</span>
                    {i === 0 && <span className="ml-2 text-[0.75rem] font-bold text-accent-text">La plus récente</span>}
                    {shared && <SharedBadge shape={shared} />}
                  </p>
                  <p className="text-[0.8rem] font-semibold text-ink-soft">
                    <span>{REASONS[c.reason]}</span>
                    {c.device && (
                      <>
                        {" · "}
                        <span data-no-i18n>{c.device}</span>
                      </>
                    )}
                    {" · "}
                    <span data-no-i18n>{formatSize(c.size)}</span>
                  </p>
                </div>
                <Button icon="reset" disabled={busy || playing || c.reason === "legacy"} onClick={() => setRestoring(c)}>
                  Remettre
                </Button>
                <Button variant="ghost" tone="red" icon="trash" disabled={busy} onClick={() => setDeleting(c)}>
                  Supprimer
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-5 flex flex-wrap gap-2 border-t border-ink/8 pt-4" data-nav-group="saves-actions">
        <Button
          variant="primary"
          icon="download"
          autoFocusScreen
          disabled={busy || !data?.items.length}
          onClick={() => void run(() => savesApi.backup(gameId), "Copie faite.")}
        >
          Faire une copie maintenant
        </Button>
        <Button icon="plus" disabled={busy} onClick={() => void pick(false)}>
          Ajouter un fichier
        </Button>
        <Button icon="folder" disabled={busy} onClick={() => void pick(true)}>
          Ajouter un dossier
        </Button>
      </div>

      {settings && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-cream-deep/40 px-4 py-3">
          <div className="flex items-center gap-3">
            <Switch label="Copie automatique à la fin d'une partie" checked={settings.auto} disabled={busy} onChange={(auto) => void setSettings({ ...settings, auto })} />
            <span className="text-[0.88rem] font-bold text-ink">Copie automatique à la fin d'une partie</span>
          </div>
          <div className="flex items-center gap-2" data-nav-group="saves-keep">
            <span className="text-[0.88rem] font-bold text-ink">Copies gardées</span>
            <Button className="!h-9 !w-9 !px-0" icon="minus" aria-label="Moins de copies" disabled={busy || settings.keep <= 1} onClick={() => void setSettings({ ...settings, keep: settings.keep - 1 })} />
            <span className="w-6 text-center font-extrabold text-ink" data-no-i18n>
              {settings.keep}
            </span>
            <Button className="!h-9 !w-9 !px-0" icon="plus" aria-label="Plus de copies" disabled={busy || settings.keep >= 20} onClick={() => void setSettings({ ...settings, keep: settings.keep + 1 })} />
          </div>
          <p className="w-full text-[0.75rem] font-semibold text-ink-faint">
            Pour chaque jeu. Les copies faites avant une restauration sont gardées à part (3 au plus).
          </p>
        </div>
      )}
      {msg && (
        <p className={`mt-3 text-[0.85rem] font-bold ${msg.ok ? "text-[#1F8A57]" : "text-peach-deep"}`} data-no-i18n={msg.ok ? undefined : true}>
          {msg.text}
        </p>
      )}

      {restoring && (
        <Modal title="Remettre cette copie ?" subtitle={`${REASONS[restoring.reason]}`} width="32rem" layer={95} onClose={() => setRestoring(null)}>
          <p className="text-[0.92rem] font-semibold text-ink-soft">
            La sauvegarde actuelle est d'abord copiée : vous pourrez revenir en arrière avec « Avant une restauration ».
          </p>
          {sharedKind(restoring) === "card" && (
            <p className="mt-3 flex gap-2 rounded-xl bg-peach/20 px-3 py-2 text-[0.88rem] font-bold text-peach-deep">
              <Icon name="alert" className="mt-0.5 shrink-0" />
              Carte mémoire partagée : remet aussi les sauvegardes des autres jeux de cette carte.
            </p>
          )}
          {sharedKind(restoring) === "disk" && (
            <p className="mt-3 flex gap-2 rounded-xl bg-peach/20 px-3 py-2 text-[0.88rem] font-bold text-peach-deep">
              <Icon name="alert" className="mt-0.5 shrink-0" />
              Disque de la console : remet aussi les sauvegardes de tous les autres jeux de cette console.
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={() => setRestoring(null)}>Annuler</Button>
            <Button
              variant="primary"
              icon="reset"
              autoFocusScreen
              disabled={busy}
              onClick={() => {
                const c = restoring;
                setRestoring(null);
                void run(() => savesApi.restore(gameId, c.id), "Sauvegarde remise.");
              }}
            >
              Remettre
            </Button>
          </div>
        </Modal>
      )}
      {taking && (
        <Modal title="Remettre cette copie ?" subtitle={taking.device} width="32rem" layer={95} onClose={() => setTaking(null)}>
          <p className="text-[0.92rem] font-semibold text-ink-soft">
            La sauvegarde actuelle est d'abord copiée : vous pourrez revenir en arrière avec « Avant une restauration ».
          </p>
          {sharedKind(taking) === "card" && (
            <p className="mt-3 flex gap-2 rounded-xl bg-peach/20 px-3 py-2 text-[0.88rem] font-bold text-peach-deep">
              <Icon name="alert" className="mt-0.5 shrink-0" />
              Carte mémoire partagée : remet aussi les sauvegardes des autres jeux de cette carte.
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={() => setTaking(null)}>Annuler</Button>
            <Button
              variant="primary"
              icon="reset"
              autoFocusScreen
              disabled={busy}
              onClick={() => {
                const c = taking;
                setTaking(null);
                void run(() => savesApi.syncApply(gameId, c.id), "Sauvegarde remise.");
              }}
            >
              Remettre
            </Button>
          </div>
        </Modal>
      )}
      {deleting && (
        <Modal title="Supprimer cette copie ?" subtitle={REASONS[deleting.reason]} width="30rem" layer={95} onClose={() => setDeleting(null)}>
          <p className="text-[0.92rem] font-semibold text-ink-soft">La copie sera effacée du dossier d'iBox. La sauvegarde du jeu n'est pas touchée.</p>
          <div className="mt-5 flex justify-end gap-2">
            <Button autoFocusScreen onClick={() => setDeleting(null)}>
              Annuler
            </Button>
            <Button
              variant="primary"
              tone="red"
              icon="trash"
              disabled={busy}
              onClick={() => {
                const c = deleting;
                setDeleting(null);
                void run(() => savesApi.remove(gameId, c.id), "Copie supprimée.");
              }}
            >
              Supprimer
            </Button>
          </div>
        </Modal>
      )}
    </Modal>
  );
}
