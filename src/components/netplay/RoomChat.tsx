/**
 * Tchat du salon : texte libre (filtré par Bibox côté iNetbox) et phrases toutes faites, envoyées
 * d'une touche à la manette. Rien n'est gardé : les messages disparaissent avec le salon. L'auteur
 * ou l'hôte efface un message ; chacun peut masquer les messages d'un joueur, ou le signaler dans
 * un salon ouvert à des inconnus.
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { QUICK_PHRASES, type ChatMessage, type LobbyView, type QuickPhrase } from "@/services/netplay/types";

export const CHAT_TEXT_MAX = 300;

export const QUICK_LABEL: Record<QuickPhrase, string> = {
  ready: "Prêt !",
  again: "On en refait une ?",
  gg: "Bien joué !",
  coming: "J’arrive",
  wait: "Attendez-moi",
  thanks: "Merci !",
};

/** Texte affiché d'un message : le sien, ou la phrase toute faite traduite chez soi. */
export function chatLine(m: ChatMessage): string {
  if (m.text) return m.text;
  return m.quick && m.quick in QUICK_LABEL ? QUICK_LABEL[m.quick as QuickPhrase] : "";
}

/** Joueurs masqués pendant la session (tous salons confondus). */
const muted = new Set<string>();

export type ChatSend = (message: { text: string } | { quick: QuickPhrase }) => Promise<string | null>;

export function RoomChat({ view, onSend, onDelete, onReport }: {
  view: LobbyView;
  /** Rend le texte de l'erreur, ou `null` si le message est parti. */
  onSend: ChatSend;
  onDelete: (id: string) => void;
  onReport?: (m: ChatMessage) => void;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [hidden, setHidden] = useState(() => new Set(muted));
  const list = useRef<HTMLOListElement>(null);
  const me = view.members.find((m) => m.isMe)?.accountId ?? null;
  const host = view.role === "host";
  const all = view.chat ?? [];
  const messages = all.filter((m) => !hidden.has(m.accountId));
  const closed = view.state === "closed";

  // toujours le dernier message en vue
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, messages.at(-1)?.id]);

  const send = async (message: { text: string } | { quick: QuickPhrase }) => {
    setSending(true);
    const failure = await onSend(message);
    setSending(false);
    setError(failure);
    if (!failure && "text" in message) setDraft("");
  };
  const mute = (accountId: string, on: boolean) => {
    if (on) muted.add(accountId);
    else muted.delete(accountId);
    setHidden(new Set(muted));
  };
  const masked = [...hidden].filter((id) => all.some((m) => m.accountId === id)).length;

  return (
    <section aria-label="Tchat du salon" className="space-y-2.5 rounded-3xl bg-cream-deep/40 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-[1rem] font-extrabold text-ink">
          <Icon name="chat" size="1.2em" />
          Tchat
        </h4>
        {masked > 0 && (
          <Button variant="ghost" icon="eye" onClick={() => { for (const id of [...hidden]) mute(id, false); }}>
            Réafficher les messages masqués
          </Button>
        )}
      </div>

      <ol ref={list} aria-live="polite" className="max-h-[15rem] min-h-[4.5rem] space-y-1.5 overflow-y-auto pr-1">
        {messages.length === 0 && (
          <li className="px-1 py-2 text-[0.85rem] font-semibold text-ink-soft">Aucun message pour l’instant. Dites bonjour !</li>
        )}
        {messages.map((m) => {
          const mine = m.accountId === me;
          const fromHost = m.accountId === view.members.find((x) => x.isHost)?.accountId;
          return (
            <li key={m.id} data-message={m.id} className={`group flex items-start gap-2 rounded-2xl px-3 py-1.5 ${mine ? "bg-[var(--accent-soft)]" : "bg-[var(--ibox-white)]"}`}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2 text-[0.78rem] font-bold text-ink-soft">
                  <span data-no-i18n className="text-ink">{m.name}</span>
                  {fromHost && <span>Hôte</span>}
                  <span data-no-i18n className="tabular-nums">{new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                </p>
                {m.text
                  ? <p data-no-i18n className="text-[0.92rem] font-semibold break-words whitespace-pre-wrap text-ink">{m.text}</p>
                  : <p className="text-[0.92rem] font-bold text-ink">{chatLine(m)}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-0.5 opacity-70 group-focus-within:opacity-100 group-hover:opacity-100">
                {(mine || host) && !closed && <Button variant="ghost" icon="trash" title="Effacer" aria-label="Effacer ce message" onClick={() => onDelete(m.id)} />}
                {!mine && <Button variant="ghost" icon="eyeOff" title="Masquer ses messages" aria-label={`Masquer les messages de ${m.name}`} onClick={() => mute(m.accountId, true)} />}
                {!mine && onReport && <Button variant="ghost" icon="alert" title="Signaler" aria-label={`Signaler ${m.name}`} onClick={() => onReport(m)} />}
              </div>
            </li>
          );
        })}
      </ol>

      {!closed && (
        <>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Phrases toutes faites">
            {QUICK_PHRASES.map((q) => (
              <Button key={q} variant="soft" disabled={sending} onClick={() => void send({ quick: q })}>{QUICK_LABEL[q]}</Button>
            ))}
          </div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const text = draft.trim(); if (text) void send({ text }); }}>
            <input data-focusable value={draft} maxLength={CHAT_TEXT_MAX} onChange={(e) => setDraft(e.target.value)}
              placeholder="Écrire un message…" aria-label="Écrire un message"
              className="ibox-focusable min-w-0 flex-1 rounded-2xl bg-[var(--ibox-white)] px-4 py-2.5 text-[0.92rem] font-semibold text-ink outline-none [--ring-radius:1rem]" />
            <Button type="submit" variant="primary" icon="chat" disabled={sending || !draft.trim()}>Envoyer</Button>
          </form>
          {error && <p role="alert" className="text-[0.82rem] font-bold text-ink">{error}</p>}
          <p className="text-[0.75rem] font-semibold text-ink-soft">Messages filtrés par Bibox et effacés à la fermeture du salon. Ne donnez jamais vos coordonnées.</p>
        </>
      )}
    </section>
  );
}
