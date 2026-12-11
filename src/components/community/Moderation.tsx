import { useCallback, useEffect, useState, type ReactNode } from "react";
import { PlayerLink } from "@/components/social/PlayerProfile";
import { Button, Segmented } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import { relativeDay } from "@/domain/text";
import {
  moderation, REPORT_REASONS, useCaptureUrl, useModeration,
  type ModerationItem, type ModerationPage, type ModerationTarget, type ReportReason,
} from "@/services/community";
import { uiLocale } from "@/i18n";
import { useInetbox } from "@/services/inetbox";
import { sound } from "@/services/sound";
import biboxUrl from "@/assets/bibox.svg";

const messageOf = (e: unknown) => (e as { message?: string }).message ?? "Action impossible pour le moment.";
const day = (at: number) => relativeDay(new Date(at).toISOString());
const FIELD = "ibox-focusable w-full rounded-2xl bg-cream-deep px-4 py-2.5 text-[0.92rem] font-semibold text-ink outline-none [--ring-radius:1rem]";

/** Signaler une image ou un commentaire : un motif, un mot facultatif. L'auteur n'en sait rien. */
export function ReportDialog({ target, id, custom, onClose }: {
  target?: ModerationTarget; id?: string;
  /** Autre chose qu'une image ou un commentaire (salon en ligne, joueur d'un salon) : titre et envoi, sans précision. */
  custom?: { title: string; send: (reason: ReportReason) => Promise<unknown> };
  onClose: () => void;
}) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      if (custom) await custom.send(reason);
      else await moderation.report(target!, id!, reason, note.trim());
      sound.play("confirm");
      setDone(true);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={custom?.title ?? (target === "share" ? "Signaler cette image" : "Signaler ce commentaire")} width="34rem" layer={95} onClose={onClose}>
      {done ? (
        <>
          <p className="text-[0.95rem] font-semibold text-ink">Merci, l’équipe de modération va regarder. Votre nom n’est pas montré.</p>
          <div className="mt-4 flex justify-end"><Button variant="primary" icon="check" onClick={onClose} autoFocus>Terminé</Button></div>
        </>
      ) : (
        <>
          <div role="radiogroup" aria-label="Motif" className="grid gap-2 sm:grid-cols-2">
            {REPORT_REASONS.map((r) => (
              <button key={r.key} type="button" role="radio" aria-checked={reason === r.key} data-focusable
                onClick={() => { sound.play("tab"); setReason(r.key); }}
                className={`ibox-focusable flex items-center gap-2 rounded-2xl px-4 py-2.5 text-left text-[0.9rem] font-bold [--ring-radius:1rem] ${reason === r.key ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-cream-deep text-ink"}`}>
                <span className="flex-1">{r.label}</span>
                {reason === r.key && <Icon name="check" size="1rem" />}
              </button>
            ))}
          </div>
          {!custom && <input data-focusable value={note} onChange={(e) => setNote(e.target.value)} maxLength={300}
            placeholder="Précision (facultatif)" aria-label="Précision (facultatif)" className={`mt-3 ${FIELD}`} />}
          {error && <p className="mt-2 text-[0.85rem] font-bold text-peach-deep">{error}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <Button icon="x" onClick={onClose}>Annuler</Button>
            <Button variant="primary" icon="alert" disabled={!reason || busy} onClick={() => void send()}>Signaler</Button>
          </div>
        </>
      )}
    </Modal>
  );
}

/** Confirmation courte : une action refusée laisse la fenêtre ouverte, avec sa raison. */
export function ConfirmDialog({ title, body, label, run, onClose }: { title: string; body: string; label: string; run: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={title} width="30rem" layer={95} onClose={onClose}>
      <p className="text-[0.95rem] font-semibold text-ink-soft">{body}</p>
      {error && <p className="mt-2 text-[0.85rem] font-bold text-peach-deep">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button icon="x" onClick={onClose} autoFocus>Annuler</Button>
        <Button variant="primary" tone="red" icon="check" disabled={busy} onClick={async () => {
          setBusy(true);
          setError(null);
          try { await run(); onClose(); } catch (e) { setError(messageOf(e)); setBusy(false); }
        }}>{label}</Button>
      </div>
    </Modal>
  );
}

export function BlockDialog({ player, onClose }: { player: { id: string; name: string }; onClose: () => void }) {
  return (
    <ConfirmDialog title={`Bloquer ${player.name} ?`} label="Bloquer" onClose={onClose}
      body="Vous ne verrez plus ses publications ni ses commentaires, et réciproquement. S’il est dans vos amis, il en sera retiré."
      run={async () => {
        if (!await useInetbox.getState().act("block", undefined, player.id)) throw { message: useInetbox.getState().error ?? undefined };
      }} />
  );
}

function SuspendDialog({ player, onDone, onClose }: { player: { id: string; name: string }; onDone: () => void; onClose: () => void }) {
  const [days, setDays] = useState<"1" | "7" | "30" | "always">("7");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Suspendre ${player.name} ?`} subtitle="Ce joueur ne pourra plus publier ni commenter dans la Communauté." width="36rem" layer={95} onClose={onClose}>
      <Segmented label="Durée" value={days} onChange={setDays} options={[
        { value: "1", label: "1 jour" }, { value: "7", label: "7 jours" }, { value: "30", label: "30 jours" }, { value: "always", label: "Définitive" },
      ]} />
      <input data-focusable value={note} onChange={(e) => setNote(e.target.value)} maxLength={300}
        placeholder="Raison, montrée au joueur" aria-label="Raison, montrée au joueur" className={`mt-3 ${FIELD}`} />
      {error && <p className="mt-2 text-[0.85rem] font-bold text-peach-deep">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button icon="x" onClick={onClose}>Annuler</Button>
        <Button variant="primary" tone="red" icon="lock" disabled={busy} onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await moderation.suspend(player.id, days === "always" ? null : (Number(days) as 1 | 7 | 30), note.trim());
            onDone();
            onClose();
          } catch (e) { setError(messageOf(e)); setBusy(false); }
        }}>Suspendre</Button>
      </div>
    </Modal>
  );
}

/** Le joueur suspendu sait jusqu'à quand, et pourquoi. */
export function SuspensionNotice() {
  const suspension = useModeration((s) => s.suspension);
  if (!suspension) return null;
  return (
    <div role="status" className="mt-6 rounded-[1.4rem] bg-peach-soft px-5 py-4 text-[0.92rem] font-bold text-peach-deep">
      <p>{suspension.until === null
        ? "Votre accès à la Communauté est suspendu définitivement."
        : `Votre accès à la Communauté est suspendu jusqu’au ${new Date(suspension.until).toLocaleDateString(uiLocale())}.`}</p>
      {suspension.note && <p data-no-i18n className="mt-1 font-semibold">{suspension.note}</p>}
    </div>
  );
}

/** Page de l'équipe : lue à l'ouverture et après chaque action, jamais en boucle (trafic du serveur). */
export function ModerationPanel() {
  const [page, setPage] = useState<ModerationPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<ModerationItem | null>(null);
  const [suspending, setSuspending] = useState<{ id: string; name: string } | null>(null);
  const friends = useInetbox((s) => s.friends);
  const me = useInetbox((s) => s.user?.id);
  const load = useCallback(() => moderation.page().then((p) => { setPage(p); setError(null); }).catch((e) => setError(messageOf(e))), []);
  useEffect(() => { void load(); }, [load]);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await work(); await load(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  if (!page) {
    return error ? (
      <div className="mt-8 text-center">
        <p className="mb-3 font-bold text-peach-deep">{error}</p>
        <Button icon="reset" onClick={() => void load()}>Réessayer</Button>
      </div>
    ) : <p className="mt-8 text-center font-bold text-ink-soft">Chargement…</p>;
  }
  const candidates = friends.filter((f) => !page.team.some((m) => m.id === f.id));
  return (
    <div data-nav-group="community-moderation">
      <div className="mt-6 flex items-center justify-between">
        <h2 className="font-display text-[1.3rem] font-semibold text-ink">À examiner</h2>
        <Button icon="reset" disabled={busy} onClick={() => void run(async () => undefined)}>Actualiser</Button>
      </div>
      {error && <p role="alert" className="mt-2 text-[0.88rem] font-bold text-peach-deep">{error}</p>}
      {page.items.length === 0 && <p className="mt-3 rounded-[1.4rem] bg-white px-5 py-8 text-center font-bold text-ink-soft">Rien à examiner.</p>}
      <div className="mt-3 grid gap-3">
        {page.items.map((it) => (
          <Item key={it.id} item={it} busy={busy} own={it.authorId === me}
            onAct={(action) => void run(() => moderation.act(it.target, it.id, action))}
            onRemove={() => setRemoving(it)}
            onSuspend={() => setSuspending({ id: it.authorId, name: it.authorName })} />
        ))}
      </div>

      <Block title="Comptes suspendus" empty={page.suspensions.length === 0 ? "Aucun compte suspendu." : undefined}>
        {page.suspensions.map((s) => (
          <Row key={s.id} name={s.name} id={s.id} detail={<>
            <span>{s.until === null ? "Suspension définitive" : `Jusqu’au ${new Date(s.until).toLocaleDateString(uiLocale())}`}</span>
            {s.note && <span data-no-i18n className="ml-2 text-ink">{s.note}</span>}
          </>}>
            <Button icon="reset" disabled={busy} onClick={() => void run(() => moderation.unsuspend(s.id))}>Lever la suspension</Button>
          </Row>
        ))}
      </Block>

      <Block title="Équipe">
        {page.team.map((m) => (
          <Row key={m.id} name={m.name} id={m.id} detail={<span>{m.role === "owner" ? "Responsable" : "Modérateur"}</span>}>
            {page.role === "owner" && m.role !== "owner" && (
              <Button icon="x" disabled={busy} onClick={() => void run(() => moderation.revoke(m.id))}>Retirer de l’équipe</Button>
            )}
          </Row>
        ))}
        {page.role === "owner" && candidates.length === 0 && (
          <p className="text-[0.85rem] font-semibold text-ink-soft">Pour nommer un modérateur, ajoutez-le d’abord en ami.</p>
        )}
        {page.role === "owner" && candidates.length > 0 && (
          <details className="rounded-2xl bg-cream-deep/70 px-4 py-2.5">
            <summary data-focusable className="ibox-focusable cursor-pointer text-[0.9rem] font-bold text-ink [--ring-radius:1rem]">Nommer un ami modérateur</summary>
            <div className="mt-2 grid gap-2">
              {candidates.map((f) => (
                <Row key={f.id} name={f.displayName} id={f.id}>
                  <Button icon="plus" disabled={busy} onClick={() => void run(() => moderation.grant(f.id))}>Nommer</Button>
                </Row>
              ))}
            </div>
          </details>
        )}
      </Block>

      {page.discord?.available && <DiscordLink linked={page.discord.linked} onChange={() => void load()} />}

      <Block title="Journal" empty={page.log.length === 0 ? "Aucune action pour l’instant." : undefined}>
        {page.log.map((l) => (
          <div key={l.id} className="flex flex-wrap items-baseline gap-x-2 text-[0.85rem] font-semibold text-ink-soft">
            <span data-no-i18n className="font-bold text-ink">{l.moderator ?? "—"}</span>
            <span>{LOG_LABELS[`${l.action}:${l.target}`] ?? l.action}</span>
            <span data-no-i18n className="text-ink">{l.subject ?? "—"}</span>
            {l.note && <span data-no-i18n>({l.note})</span>}
            <span className="ml-auto">{day(l.createdAt)}</span>
          </div>
        ))}
      </Block>

      {removing && (
        <ConfirmDialog title="Supprimer définitivement ?" label="Supprimer" onClose={() => setRemoving(null)}
          body="Le contenu est effacé du serveur et ne pourra pas être restauré."
          run={async () => { await moderation.act(removing.target, removing.id, "remove"); await load(); }} />
      )}
      {suspending && <SuspendDialog player={suspending} onDone={() => void load()} onClose={() => setSuspending(null)} />}
    </div>
  );
}

/**
 * Modération depuis Discord : chaque publication et chaque commentaire arrive aussi dans le salon
 * privé de l'équipe, avec les mêmes boutons qu'ici. Les boutons agissent au nom du compte iBox
 * relié, par un code à usage unique tapé dans /link (10 minutes).
 */
function DiscordLink({ linked, onChange }: { linked: boolean; onChange: () => void }) {
  const [code, setCode] = useState<{ code: string; expiresAt: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await work(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return (
    <Block title="Discord">
      <p className="text-[0.85rem] font-semibold text-ink-soft">
        Les nouvelles publications et les commentaires arrivent aussi dans le salon privé de l’équipe sur Discord, avec les mêmes boutons qu’ici. Reliez votre compte Discord pour qu’ils agissent à votre nom.
      </p>
      {error && <p role="alert" className="text-[0.88rem] font-bold text-peach-deep">{error}</p>}
      {code && (
        <div className="rounded-2xl bg-cream-deep/70 px-4 py-3">
          <p className="text-[0.85rem] font-semibold text-ink-soft">Sur le serveur Discord iBox Community, tapez cette commande. Elle est valable 10 minutes.</p>
          <p data-no-i18n className="mt-1 select-all font-mono text-[1.3rem] font-bold tracking-[0.12em] text-ink">/link {code.code}</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {linked && <span className="text-[0.88rem] font-bold text-ink">Compte Discord relié</span>}
        <Button icon="chat" disabled={busy} onClick={() => void run(async () => setCode(await moderation.discordCode()))}>
          {linked ? "Relier un autre compte" : "Relier Discord"}
        </Button>
        {linked && (
          <Button icon="x" disabled={busy} onClick={() => void run(async () => { await moderation.discordUnlink(); setCode(null); onChange(); })}>Retirer la liaison</Button>
        )}
      </div>
    </Block>
  );
}

/** Phrase du journal, entre le modérateur et le compte concerné. */
const LOG_LABELS: Record<string, string> = {
  "hide:share": "a masqué une image de",
  "hide:comment": "a masqué un commentaire de",
  "restore:share": "a gardé une image de",
  "restore:comment": "a gardé un commentaire de",
  "remove:share": "a supprimé une image de",
  "remove:comment": "a supprimé un commentaire de",
  "suspend:account": "a suspendu",
  "unsuspend:account": "a levé la suspension de",
  "grant:account": "a ajouté à l’équipe",
  "revoke:account": "a retiré de l’équipe",
};

function Item({ item, busy, own, onAct, onRemove, onSuspend }: {
  item: ModerationItem; busy: boolean; own: boolean; onAct: (a: "hide" | "restore") => void; onRemove: () => void; onSuspend: () => void;
}) {
  // image chargée (et gardée en cache sur ce PC) seulement si on demande à la voir
  const [shown, setShown] = useState(false);
  const url = useCaptureUrl(shown && item.target === "share" ? { shared: item.id, thumb: item.hasThumb } : null);
  return (
    <article className="flex flex-wrap gap-4 rounded-[1.4rem] bg-white p-4 shadow-[var(--shadow-slab)]">
      {item.target === "share" && (
        <div className="grid aspect-video w-[15rem] shrink-0 place-items-center overflow-hidden rounded-2xl bg-cream-deep">
          {url ? <img src={url} alt="" className="size-full object-contain" />
            : shown ? <div className="ibox-shimmer size-full" />
              : <Button icon="image" onClick={() => setShown(true)}>Voir l’image</Button>}
        </div>
      )}
      <div className="min-w-[16rem] flex-1">
        <div className="flex flex-wrap items-center gap-2 text-[0.82rem] font-bold text-ink-soft">
          <PlayerLink player={{ id: item.authorId, name: item.authorName }} className="!rounded-md hover:underline">
            <span data-no-i18n className="text-[0.95rem] text-ink">{item.authorName}</span>
          </PlayerLink>
          <span>{item.target === "share" ? "Image" : "Commentaire"}</span>
          <span>{day(item.createdAt)}</span>
          {item.hidden && (
            <span className="inline-flex items-center gap-1 rounded-full bg-peach-soft px-2.5 py-0.5 text-peach-deep">
              {item.hidden === "filter" && <img src={biboxUrl} alt="" draggable={false} className="-my-1 -ml-1 size-5" />}
              {item.hidden === "reports" ? "Masqué automatiquement" : item.hidden === "filter" ? "Masqué par Bibox" : "Masqué par l’équipe"}
            </span>
          )}
        </div>
        {(item.game || item.text) && (
          <p data-no-i18n className="mt-1 text-[0.92rem] font-semibold break-words text-ink">{[item.game, item.text].filter(Boolean).join(" · ")}</p>
        )}
        <ul className="mt-2 grid gap-1">
          {item.reports.map((r, i) => (
            <li key={i} className="flex flex-wrap gap-x-2 text-[0.85rem] font-semibold text-ink-soft">
              <span className="font-bold text-peach-deep">{REPORT_REASONS.find((x) => x.key === r.reason)?.label ?? r.reason}</span>
              {r.note && <span data-no-i18n className="break-words">{r.note}</span>}
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button icon="check" disabled={busy} onClick={() => onAct("restore")}>{item.hidden ? "Restaurer" : "Garder"}</Button>
          {item.hidden !== "moderation" && <Button icon="lock" disabled={busy} onClick={() => onAct("hide")}>Masquer</Button>}
          <Button icon="trash" disabled={busy} onClick={onRemove}>Supprimer</Button>
          {!own && <Button icon="user" disabled={busy} onClick={onSuspend}>Suspendre l’auteur</Button>}
        </div>
      </div>
    </article>
  );
}

function Block({ title, empty, children }: { title: string; empty?: string; children?: ReactNode }) {
  return (
    <section className="mt-6 rounded-[1.4rem] bg-white p-5 shadow-[var(--shadow-slab)]">
      <h3 className="font-display text-[1.1rem] font-semibold text-ink">{title}</h3>
      <div className="mt-3 grid gap-2">{empty ? <p className="text-[0.88rem] font-semibold text-ink-soft">{empty}</p> : children}</div>
    </section>
  );
}

function Row({ id, name, detail, children }: { id: string; name: string; detail?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1">
        <PlayerLink player={{ id, name }} className="!rounded-md hover:underline"><span data-no-i18n className="font-bold text-ink">{name}</span></PlayerLink>
        {detail && <div className="text-[0.82rem] font-semibold text-ink-soft">{detail}</div>}
      </div>
      {children}
    </div>
  );
}
