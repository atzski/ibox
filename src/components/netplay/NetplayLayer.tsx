/**
 * Online Multiplayer : couche de la fenêtre principale. Salon en plein écran (ou réduit en pastille),
 * invitation reçue (Rejoindre / Refuser, §9.3), inviter des amis, choisir le jeu à la main, et
 * fenêtre de message pour les échecs hors du salon (§10).
 */
import { useEffect, useMemo, useState } from "react";
import { Avatar } from "@/components/profile/Avatar";
import { BlockDialog, ReportDialog } from "@/components/community/Moderation";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useCapability } from "@/services/capabilities";
import { useInetbox, type InetFriend } from "@/services/inetbox";
import { useLibrary } from "@/services/library";
import { declineInvite, joinInvite, netplayApi, NetplayFailure, useNetplay, type Invite, type LobbyView, type ViewMember } from "@/services/netplay";
import { lobbyActions, runAction } from "./actions";
import { LobbyPanel, ProblemBox, type LobbyHandlers } from "./NetplayLobby";
import { lobbyContext } from "./messages";
import { engineName } from "./engines";
import { RoomSettingsDialog } from "./RoomSetup";

const STATUS_TEXT = { online: "En ligne", away: "Absent", offline: "Hors ligne" } as const;
const statusRank = (f: InetFriend) => (f.status === "online" ? 0 : f.status === "away" ? 1 : 2);

/** « Inviter des amis » (hôte) : amis triés, en ligne d'abord ; ceux déjà dans le salon n'y sont pas. */
function FriendsPicker({ view, onClose }: { view: LobbyView; onClose: () => void }) {
  const friends = useInetbox((s) => s.friends);
  const [sent, setSent] = useState<Record<string, "busy" | "sent" | string>>({});
  const inLobby = new Set(view.members.filter((m) => m.phase !== "left").map((m) => m.accountId));
  const list = [...friends].filter((f) => !inLobby.has(f.id)).sort((a, b) => statusRank(a) - statusRank(b) || a.displayName.localeCompare(b.displayName));
  const invite = (f: InetFriend) => {
    setSent((s) => ({ ...s, [f.id]: "busy" }));
    netplayApi.invite(f.id).then(
      () => setSent((s) => ({ ...s, [f.id]: "sent" })),
      (e) => setSent((s) => ({ ...s, [f.id]: e instanceof NetplayFailure && e.text ? e.text : "Invitation impossible." })),
    );
  };
  return (
    <Modal title="Inviter des amis" subtitle={view.game.title} onClose={onClose} layer={60}>
      {list.length === 0 ? (
        <p className="text-[0.9rem] text-ink-soft">Aucun ami à inviter. Ajoutez des amis depuis le panneau Amis.</p>
      ) : (
        <ul className="space-y-2">
          {list.map((f) => {
            const state = sent[f.id];
            return (
              <li key={f.id} className="flex items-center gap-3 rounded-2xl bg-cream-deep/60 px-3 py-2">
                <Avatar size={36} choice={f.avatar ?? null} name={f.displayName} />
                <div className="min-w-0 flex-1">
                  <p data-no-i18n className="truncate font-bold text-ink">{f.displayName}</p>
                  <p className="text-[0.78rem] font-semibold text-ink-soft">{STATUS_TEXT[f.status]}</p>
                  {state && state !== "busy" && state !== "sent" && <p role="alert" className="text-[0.78rem] font-semibold text-[#E5484D]">{state}</p>}
                </div>
                <Button icon={state === "sent" ? "check" : "plus"} disabled={state === "busy" || state === "sent"} onClick={() => invite(f)}>
                  {state === "sent" ? "Invitation envoyée" : "Inviter"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}

/** Invité : choisir à la main le jeu de sa bibliothèque (même console) ; le natif vérifie l'empreinte. */
function GamePicker({ view, onClose }: { view: LobbyView; onClose: () => void }) {
  const games = useLibrary((s) => s.realGames);
  const list = useMemo(
    () => games.filter((g) => g.platformId === view.game.platformId && g.dbId !== undefined && !g.missing).sort((a, b) => a.title.localeCompare(b.title)),
    [games, view.game.platformId],
  );
  return (
    <Modal title="Choisir le jeu" subtitle={`Le fichier doit être celui de ${lobbyContext(view).host ?? "l’hôte"}`} onClose={onClose} layer={60}>
      {list.length === 0 ? (
        <p className="text-[0.9rem] text-ink-soft">Aucun jeu de cette console dans votre bibliothèque.</p>
      ) : (
        <ul className="space-y-1.5">
          {list.map((g) => (
            <li key={g.dbId}>
              <button
                data-focusable
                className="ibox-focusable w-full rounded-2xl bg-cream-deep/60 px-4 py-2.5 text-left font-bold text-ink"
                onClick={() => {
                  onClose();
                  void lobbyActions.chooseGame(g.dbId!);
                }}
              >
                <span data-no-i18n>{g.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

/** Invitation reçue (§9.3). */
function IncomingDialog({ invite }: { invite: Invite }) {
  const busy = useNetplay((s) => s.busy);
  return (
    <Modal title={`${invite.fromName} vous invite`} subtitle="Jouer en ligne" onClose={() => useNetplay.setState({ invite: null })}>
      <div className="space-y-4">
        <p className="text-ink">{`à jouer à ${invite.game.title} en ligne.`}</p>
        <p className="text-[0.85rem] text-ink-soft">{`${invite.players} sur ${invite.maxPlayers} joueurs`}</p>
        <p className="text-[0.85rem] text-ink-soft">iBox cherche le jeu dans votre bibliothèque et vérifie l’émulateur avant de vous faire entrer. Rien n’est téléchargé.</p>
        <div className="flex justify-end gap-2">
          <Button icon="close" disabled={busy} onClick={() => void declineInvite(invite)}>
            Refuser
          </Button>
          <Button variant="primary" icon="check" disabled={busy} onClick={() => void joinInvite(invite)} autoFocus>
            Rejoindre
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** Échec hors du salon (création refusée, salon disparu…), ou d'une action du salon. */
function FailureDialog({ view }: { view: LobbyView | null }) {
  const shown = useNetplay((s) => s.failure);
  const busy = useNetplay((s) => s.busy);
  const [choosing, setChoosing] = useState(false);
  if (!shown) return null;
  const close = () => useNetplay.setState({ failure: null });
  const ctx = view ? lobbyContext(view) : { game: shown.game, host: shown.host };
  return (
    <>
      <Modal title="Jouer en ligne" subtitle={shown.game ?? view?.game.title} onClose={close} layer={60}>
        <div className="space-y-4">
          {shown.failure.problem ? (
            <ProblemBox
              problem={shown.failure.problem}
              ctx={{ ...ctx, game: ctx.game ?? shown.game, host: ctx.host ?? shown.host, asHost: !view && shown.asHost }}
              role={view?.role ?? (shown.asHost ? "host" : null)}
              busy={busy}
              onAction={(id) => runAction(id, { chooseGame: () => setChoosing(true) }, view, shown.platformId)}
            />
          ) : (
            <p role="alert" className="text-[0.92rem] font-bold text-ink">
              {shown.failure.text}
            </p>
          )}
          <div className="flex justify-end">
            <Button onClick={close} autoFocus>
              Fermer
            </Button>
          </div>
        </div>
      </Modal>
      {choosing && view && <GamePicker view={view} onClose={() => setChoosing(false)} />}
    </>
  );
}

function LobbyWindow({ view }: { view: LobbyView }) {
  const busy = useNetplay((s) => s.busy);
  const [inviting, setInviting] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [reporting, setReporting] = useState<ViewMember | null>(null);
  const [blocking, setBlocking] = useState<ViewMember | null>(null);
  const [setting, setSetting] = useState(false);
  const handlers: LobbyHandlers = {
    settings: () => setSetting(true),
    say: (message) => netplayApi.chatSend(message).then(() => null, (e) => (e instanceof NetplayFailure && e.text ? e.text : "Message non envoyé.")),
    unsay: (id) => void netplayApi.chatDelete(id).catch(() => undefined),
    report: (m) => setReporting(m),
    block: (m) => setBlocking(m),
    invite: () => setInviting(true),
    start: () => void lobbyActions.start(),
    setRole: (role) => void lobbyActions.setRole(role),
    rejoin: () => void lobbyActions.rejoin(),
    trySolo: () => void lobbyActions.trySolo(),
    kick: (id) => void lobbyActions.kick(id),
    leave: () => void lobbyActions.leave(),
    action: (id) => runAction(id, { chooseGame: () => setChoosing(true) }, view),
  };
  return (
    <>
      {/* fermer réduit le salon en pastille : seul « Quitter le salon » le quitte */}
      <Modal title="Jouer en ligne" subtitle={view.engine === "dolphin" && view.lan ? "Avec Dolphin, en réseau local · Online Multiplayer" : `Avec ${engineName(view.engine)} · Online Multiplayer`} width="min(64rem, 100%)" onClose={() => useNetplay.setState({ shown: false })}>
        <LobbyPanel view={view} handlers={handlers} busy={busy} />
      </Modal>
      {setting && <RoomSettingsDialog view={view} onClose={() => setSetting(false)} />}
      {inviting && <FriendsPicker view={view} onClose={() => setInviting(false)} />}
      {choosing && <GamePicker view={view} onClose={() => setChoosing(false)} />}
      {reporting && (
        <ReportDialog custom={{ title: `Signaler ${reporting.name}`, send: (reason) => netplayApi.report(view.lobbyId, reason, reporting.accountId) }}
          onClose={() => setReporting(null)} />
      )}
      {blocking && <BlockDialog player={{ id: blocking.accountId, name: blocking.name }} onClose={() => setBlocking(null)} />}
    </>
  );
}

/** Salon, invitations et échecs du jeu en ligne ; rien là où il n'existe pas (Android, §35). */
export function NetplayLayer() {
  return useCapability("netplay") ? <Layer /> : null;
}

function Layer() {
  const view = useNetplay((s) => s.view);
  const shown = useNetplay((s) => s.shown);
  const invite = useNetplay((s) => s.invite);
  const invites = useNetplay((s) => s.invites);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!invites.length) return;
    const t = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, [invites.length]);
  const pending = !view ? (invites.find((i) => i.expiresAt > now) ?? null) : null;
  return (
    <>
      {view && shown && <LobbyWindow view={view} />}
      {invite && <IncomingDialog invite={invite} />}
      <FailureDialog view={view} />
      {/* salon réduit : toujours une pastille pour y revenir */}
      {view && !shown && (
        <div role="status" className="fixed bottom-4 left-1/2 z-[70] flex -translate-x-1/2 items-center gap-3 rounded-full bg-cream py-1.5 pr-1.5 pl-4 text-ink shadow-xl ring-1 ring-[var(--ibox-line)]">
          <span className="text-[0.9rem] font-semibold">
            Salon en ligne · <b data-no-i18n>{view.game.title}</b>
          </span>
          <Button variant="primary" onClick={() => useNetplay.setState({ shown: true })}>
            Ouvrir
          </Button>
        </div>
      )}
      {/* rappel visible même si les notifications sont coupées */}
      {!invite && pending && (
        <div role="status" className="fixed bottom-4 left-1/2 z-[70] flex -translate-x-1/2 items-center gap-3 rounded-full bg-cream py-1.5 pr-1.5 pl-4 text-ink shadow-xl ring-1 ring-[var(--ibox-line)]">
          <span className="text-[0.9rem] font-semibold">
            Invitation à jouer en ligne de <b data-no-i18n>{pending.fromName}</b>
          </span>
          <Button variant="primary" onClick={() => useNetplay.setState({ invite: pending })}>
            Répondre
          </Button>
        </div>
      )}
    </>
  );
}
