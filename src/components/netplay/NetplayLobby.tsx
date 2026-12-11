/**
 * Online Multiplayer : le salon (§9.2), les étapes du lancement (§9.4), la fin (§9.5) et les
 * messages d'échec avec leur action (§10). N'affiche que la `LobbyView` reçue du natif.
 *
 * `LobbyPanel` est le contenu seul (sans fenêtre ni portail) : la couche `NetplayLayer` le pose dans
 * une fenêtre plein écran navigable à la manette, les essais le rendent tel quel.
 */
import { Avatar } from "@/components/profile/Avatar";
import { JoinRequestsList } from "./AskToJoin";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { useInetbox } from "@/services/inetbox";
import type { LobbyView, Problem, StepState, ViewMember } from "@/services/netplay/types";
import { isBlocking } from "@/services/netplay/types";
import {
  ACTION_LABEL,
  lobbyContext,
  memberStatus,
  problemAction,
  problemHint,
  problemText,
  routeText,
  stepLabel,
  dolphinGuide,
  ppssppGuide,
  emuGuide,
  TONE_COLOR,
  type ActionId,
  type MessageContext,
  type Tone,
} from "./messages";
import { VisibilityBadge } from "./Opening";
import { RoomChat, type ChatSend } from "./RoomChat";

/** Ce que les boutons du salon déclenchent (branché sur `actions.ts` par la couche, simulé par les essais). */
export interface LobbyHandlers {
  invite: () => void;
  start: () => void;
  setRole: (role: "play" | "watch") => void;
  rejoin: () => void;
  trySolo: () => void;
  kick: (accountId: string) => void;
  /** Salon public ou privé : signaler ou bloquer un autre joueur. */
  report?: (m: ViewMember) => void;
  block?: (m: ViewMember) => void;
  leave: () => void;
  action: (id: ActionId) => void;
  /** Hôte : réglages du salon (nom, visibilité, mot de passe, places). */
  settings?: () => void;
  /** Tchat du salon (absent : pas de tchat, par exemple dans les essais). */
  say?: ChatSend;
  unsay?: (messageId: string) => void;
}

function Pill({ label, tone }: { label: string; tone: Tone }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-cream-deep/70 px-2.5 py-0.5 text-[0.78rem] font-bold text-ink">
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: TONE_COLOR[tone] }} />
      {label}
    </span>
  );
}

/** Un message du §10, avec son indication et son action. */
export function ProblemBox({ problem, ctx, role, onAction, busy }: { problem: Problem; ctx: MessageContext; role: "host" | "guest" | null; onAction: (id: ActionId) => void; busy?: boolean }) {
  const blocking = isBlocking(problem.code);
  const action = problemAction(problem.code, role);
  const hint = problemHint(problem.code, ctx);
  return (
    <div
      role={blocking ? "alert" : "status"}
      data-code={problem.code}
      className="flex flex-wrap items-center gap-3 rounded-2xl bg-cream-deep/60 px-4 py-3"
      style={{ boxShadow: `inset 4px 0 0 ${blocking ? TONE_COLOR.bad : TONE_COLOR.warn}` }}
    >
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-[0.92rem] font-bold text-ink">{problemText(problem, ctx)}</p>
        {hint && <p className="text-[0.8rem] font-semibold text-ink-soft">{hint}</p>}
      </div>
      {action && (
        <Button variant={blocking ? "primary" : "soft"} disabled={busy} onClick={() => onAction(action)}>
          {ACTION_LABEL[action]}
        </Button>
      )}
    </div>
  );
}

const STEP_TONE: Record<StepState, Tone> = { pending: "idle", running: "busy", done: "ok", failed: "bad" };
const STEP_STATE: Record<StepState, string> = { pending: "En attente", running: "En cours…", done: "Fait", failed: "Échec" };

function Steps({ view, host }: { view: LobbyView; host: string }) {
  if (!view.steps.length) return null;
  return (
    <ol aria-label="Étapes du lancement" className="space-y-1.5">
      {view.steps.map((s) => (
        <li key={s.id} data-step={s.id} data-state={s.state} className="flex items-center gap-3 rounded-xl bg-cream-deep/40 px-3 py-1.5">
          <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full" style={{ background: TONE_COLOR[STEP_TONE[s.state]] }}>
            {s.state === "done" ? <Icon name="check" size="0.85em" /> : s.state === "failed" ? <Icon name="x" size="0.85em" /> : null}
          </span>
          <span className={`flex-1 text-[0.88rem] font-semibold ${s.state === "pending" ? "text-ink-soft" : "text-ink"}`}>{stepLabel(s.id, view, host)}</span>
          <span className="text-[0.78rem] font-bold text-ink-soft">{STEP_STATE[s.state]}</span>
        </li>
      ))}
    </ol>
  );
}

function MemberCard({ m, host, onKick, busy, onReport, onBlock }: { m: ViewMember; host: boolean; onKick: (id: string) => void; busy?: boolean; onReport?: (m: ViewMember) => void; onBlock?: (m: ViewMember) => void }) {
  const friend = useInetbox((s) => s.friends.find((f) => f.id === m.accountId));
  const me = useInetbox((s) => (m.isMe ? s.user : null));
  const status = memberStatus(m);
  return (
    <li data-slot={m.slot} data-account={m.accountId} className="flex items-center gap-3 rounded-2xl bg-cream-deep/60 px-3 py-2.5">
      <span className="w-5 shrink-0 text-center text-[0.8rem] font-extrabold text-ink-soft tabular-nums">{m.slot}</span>
      <Avatar size={40} choice={friend?.avatar ?? me?.avatar ?? null} name={m.name} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 text-[0.95rem] font-extrabold text-ink">
          <span data-no-i18n className="truncate">{m.name}</span>
          {m.isMe && <span className="text-[0.75rem] font-bold text-ink-soft">vous</span>}
          {m.isHost && <span className="text-[0.75rem] font-bold text-ink-soft">Hôte</span>}
          {m.role === "watch" && <span className="text-[0.75rem] font-bold text-ink-soft">Spectateur</span>}
        </p>
        <div className="mt-1">
          <Pill label={status.label} tone={status.tone} />
        </div>
      </div>
      {host && !m.isHost && (
        <Button variant="ghost" icon="close" disabled={busy} onClick={() => onKick(m.accountId)} aria-label={`Retirer ${m.name} du salon`}>
          Retirer
        </Button>
      )}
      {!m.isMe && onReport && <Button variant="ghost" icon="alert" title="Signaler" aria-label={`Signaler ${m.name}`} onClick={() => onReport(m)} />}
      {!m.isMe && onBlock && <Button variant="ghost" icon="eyeOff" title="Bloquer" aria-label={`Bloquer ${m.name}`} onClick={() => onBlock(m)} />}
    </li>
  );
}

function EmptySlot({ slot }: { slot: number }) {
  return (
    <li data-slot={slot} className="flex items-center gap-3 rounded-2xl border-2 border-dashed border-[var(--ibox-line)] px-3 py-2.5">
      <span className="w-5 shrink-0 text-center text-[0.8rem] font-extrabold text-ink-soft tabular-nums">{slot}</span>
      <span className="text-[0.88rem] font-semibold text-ink-soft">Place libre</span>
    </li>
  );
}

const STATE_LABEL: Record<LobbyView["state"], { label: string; tone: Tone }> = {
  waiting: { label: "En attente des joueurs", tone: "busy" },
  playing: { label: "Partie en cours", tone: "ok" },
  closed: { label: "Partie terminée", tone: "idle" },
};

/** Le salon : en-tête du jeu, places, route, étapes, messages et boutons. */
export function LobbyPanel({ view, handlers, busy = false }: { view: LobbyView; handlers: LobbyHandlers; busy?: boolean }) {
  const ctx = lobbyContext(view);
  const hostName = ctx.host ?? "";
  const isHost = view.role === "host";
  const me = view.members.find((m) => m.isMe) ?? null;
  const players = view.members.filter((m) => m.phase !== "left");
  const slots = Array.from({ length: Math.max(view.maxPlayers, ...players.map((m) => m.slot)) }, (_, i) => i + 1);
  // lancer : dès qu'un invité est prêt (les autres restent dans le salon)
  const canStart = isHost && view.state === "waiting" && players.some((m) => !m.isHost && m.phase === "ready" && m.status !== "blocked");
  // cœur de l'hôte en cours d'installation : son absence n'est pas encore un problème à montrer
  const myProblems = (me?.problems ?? []).filter((p) => (!view.error || p.code !== view.error.code) && !(view.installing && p.code === "CORE_MISSING"));
  const closed = view.state === "closed";
  const route = routeText(view.route);
  const guide = dolphinGuide(view) ?? ppssppGuide(view) ?? emuGuide(view);
  const state = STATE_LABEL[view.state];

  return (
    <div className="space-y-5" data-lobby={view.lobbyId}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 data-no-i18n className="font-display text-[1.5rem] leading-tight font-semibold text-ink">{view.game.title}</h3>
          <p className="mt-1 text-[0.88rem] font-semibold text-ink-soft">
            {view.name && <><span data-no-i18n className="font-bold text-ink">{view.name}</span> · </>}
            {isHost ? "Votre salon" : `Salon de ${hostName}`} · {`${players.length} sur ${view.maxPlayers} joueurs`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <VisibilityBadge visibility={view.visibility ?? "friends"} />
          <Pill label={state.label} tone={state.tone} />
          {isHost && !closed && handlers.settings && <Button variant="soft" icon="gear" disabled={busy} onClick={handlers.settings}>Réglages</Button>}
        </div>
      </header>

      {view.error && <ProblemBox problem={view.error} ctx={ctx} role={view.role} onAction={handlers.action} busy={busy} />}
      {isHost && !closed && <JoinRequestsList lobbyId={view.lobbyId} />}
      {closed && !view.error && (
        <div role="status" className="rounded-2xl bg-cream-deep/60 px-4 py-3 text-[0.95rem] font-bold text-ink">
          Partie terminée
        </div>
      )}

      <ul aria-label="Joueurs du salon" className="grid gap-2 md:grid-cols-2">
        {slots.map((slot) => {
          const m = players.find((x) => x.slot === slot);
          const open = view.visibility !== "friends" && !closed;
          return m ? <MemberCard key={slot} m={m} host={isHost && !closed} onKick={handlers.kick} busy={busy} onReport={open ? handlers.report : undefined} onBlock={open ? handlers.block : undefined} /> : <EmptySlot key={slot} slot={slot} />;
        })}
      </ul>

      {handlers.say && handlers.unsay && (
        <RoomChat view={view} onSend={handlers.say} onDelete={handlers.unsay}
          onReport={view.visibility !== "friends" && handlers.report ? (msg) => handlers.report!(view.members.find((m) => m.accountId === msg.accountId) ?? ({ accountId: msg.accountId, name: msg.name } as ViewMember)) : undefined} />
      )}

      {route && (
        <p data-route={view.route?.kind} className="flex items-center gap-2 text-[0.88rem] font-bold text-ink">
          <Icon name="globe" size="1.1em" />
          {route}
        </p>
      )}

      <Steps view={view} host={hostName} />

      {guide && (
        <p role="status" data-dolphin-guide className="flex items-start gap-3 rounded-2xl bg-[var(--accent-soft)] px-4 py-3 text-[0.9rem] font-bold text-[var(--accent-text)]">
          <Icon name="gamepad" size="1.2em" className="mt-0.5 shrink-0" />
          {guide}
        </p>
      )}

      {view.installing && (
        <p role="status" data-installing className="flex items-center gap-3 rounded-2xl bg-cream-deep/60 px-4 py-3 text-[0.9rem] font-bold text-ink">
          <span aria-hidden className="h-3 w-3 shrink-0 animate-pulse rounded-full" style={{ background: TONE_COLOR.busy }} />
          {`Installation du cœur ${view.installing} pour jouer avec ${hostName}…`}
        </p>
      )}

      {myProblems.length > 0 && (
        <div className="space-y-2">
          {myProblems.map((p) => (
            <ProblemBox key={p.code} problem={p} ctx={ctx} role={view.role} onAction={handlers.action} busy={busy} />
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <Button icon="back" onClick={handlers.leave}>
          {closed ? "Fermer" : isHost ? "Fermer le salon" : "Quitter le salon"}
        </Button>
        {!closed && (
          <div className="flex flex-wrap items-center gap-2">
            {!isHost && (
              // jouer ou regarder : deux touches, celle choisie en avant
              <div role="radiogroup" aria-label="Participation" className="flex gap-1.5">
                {(["play", "watch"] as const).map((r) => (
                  <Button
                    key={r}
                    role="radio"
                    aria-checked={view.myRole === r}
                    variant={view.myRole === r ? "primary" : "soft"}
                    icon={r === "play" ? "gamepad" : "eye"}
                    disabled={busy}
                    onClick={() => view.myRole !== r && handlers.setRole(r)}
                  >
                    {r === "play" ? "Jouer" : "Regarder"}
                  </Button>
                ))}
              </div>
            )}
            {view.state !== "playing" && (
              <Button icon="play" disabled={busy} onClick={handlers.trySolo} title="Lance le jeu seul, avec le même cœur et la même configuration, pour vérifier qu’il démarre">
                Essayer seul
              </Button>
            )}
            {isHost && (
              <Button icon="friends" disabled={busy} onClick={handlers.invite}>
                Inviter des amis
              </Button>
            )}
            {!isHost && view.state === "playing" && me?.phase === "failed" && (
              <Button variant="primary" icon="sync" disabled={busy} onClick={handlers.rejoin}>
                Revenir dans la partie
              </Button>
            )}
            {isHost && view.state === "waiting" && (
              <Button variant="primary" icon="play" disabled={busy || !canStart} onClick={handlers.start} autoFocus={canStart} title={canStart ? undefined : "Il faut au moins un invité prêt"}>
                Lancer
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
