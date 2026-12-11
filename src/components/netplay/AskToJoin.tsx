/**
 * « Demander à rejoindre » (docs/ONLINE-MULTIPLAYER.md, section du même nom) : depuis la présence d'un ami en partie en
 * ligne (panneau Amis, profil, Salons d'iBox Community), demander à entrer dans son salon. L'hôte
 * accepte ou refuse ; accepté, on entre comme par son invitation (`applyRequests` dans le service).
 *
 * Le bouton prend la forme de l'endroit où il s'affiche (`children` reçoit son état) : petite pastille
 * du panneau Amis, bouton du profil, ligne des Salons.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { useCapability } from "@/services/capabilities";
import { answerRequest, askToJoin, friendLobbyOf, NetplayFailure, useNetplay, watchFriendLobbies, type FriendLobby, type JoinRequest } from "@/services/netplay";

export interface AskState {
  icon: IconName;
  label: string;
  disabled: boolean;
  onClick: () => void;
}

/** Salon où joue cet ami (relu toutes les 15 s tant qu'il est affiché), ou rien. */
export function useFriendLobby(friendId: string | null | undefined): FriendLobby | null {
  useEffect(() => (friendId ? watchFriendLobbies() : undefined), [friendId]);
  return useNetplay((s) => (friendId ? friendLobbyOf(s.friendLobbies, friendId) : null));
}

/** État du bouton pour ce salon : demander, annuler la demande, ouvrir le salon, ou complet. */
export function askState(lobby: FriendLobby, busy: boolean, act: (fn: () => Promise<string | null>) => void): AskState {
  if (lobby.member) {
    return { icon: "open", label: "Ouvrir le salon", disabled: false, onClick: () => useNetplay.setState({ shown: true }) };
  }
  const request = lobby.request;
  if (request?.status === "pending") {
    return { icon: "x", label: "Annuler la demande", disabled: busy, onClick: () => act(() => answerRequest(request.id, false)) };
  }
  if (lobby.players >= lobby.maxPlayers) return { icon: "lock", label: "Partie complète", disabled: true, onClick: () => undefined };
  return { icon: "friends", label: "Demander à rejoindre", disabled: busy, onClick: () => act(() => askToJoin(lobby)) };
}

export function AskToJoin({ friendId, children }: { friendId: string; children: (state: AskState, lobby: FriendLobby) => ReactNode }) {
  // sans jeu en ligne sur l'appareil (Android pour l'instant) : ni bouton ni relève des salons
  const online = useCapability("netplay");
  const lobby = useFriendLobby(online ? friendId : null);
  const [busy, setBusy] = useState(false);
  if (!lobby || !online) return null;
  const act = (fn: () => Promise<string | null>) => {
    setBusy(true);
    void fn().then((text) => {
      setBusy(false);
      // refus d'iNetbox (complet, renvoyé, trop de demandes) : fenêtre de message habituelle
      if (text) useNetplay.setState({ failure: { failure: new NetplayFailure(null, text), game: lobby.game.title, host: lobby.hostName } });
    });
  };
  return <>{children(askState(lobby, busy, act), lobby)}</>;
}

/** Demandes reçues par l'hôte pour ce salon (`lobbyId`), relues dans le service. */
export function JoinRequestsList({ lobbyId }: { lobbyId?: string }) {
  const all = useNetplay((s) => s.requests.incoming);
  const [error, setError] = useState<string | null>(null);
  const incoming = lobbyId ? all.filter((q) => q.lobbyId === lobbyId) : all;
  return <JoinRequestsView incoming={incoming} error={error} onAnswer={(id, accept) => void answerRequest(id, accept).then(setError)} />;
}

/** Demandes reçues : nom, accepter, refuser (rien s'il n'y en a pas). */
export function JoinRequestsView({ incoming, error, onAnswer }: { incoming: JoinRequest[]; error: string | null; onAnswer: (id: string, accept: boolean) => void }) {
  if (!incoming.length && !error) return null;
  return (
    <div role="status" data-join-requests className="rounded-2xl bg-white/90 p-3 shadow-xs">
      {incoming.map((q) => (
        <div key={q.id} className="flex flex-wrap items-center gap-2 py-1">
          <p className="min-w-0 flex-1 text-[0.88rem] font-bold text-ink">
            <span data-no-i18n>{q.fromName}</span> demande à rejoindre la partie.
          </p>
          <button data-focusable className="ibox-focusable h-9 rounded-full bg-[var(--brand)] px-3.5 text-[0.82rem] font-bold text-[var(--brand-on)] [--ring-radius:999px]" onClick={() => onAnswer(q.id, true)}>
            Accepter
          </button>
          <button data-focusable className="ibox-focusable h-9 rounded-full bg-cream-deep px-3.5 text-[0.82rem] font-bold text-ink [--ring-radius:999px]" onClick={() => onAnswer(q.id, false)}>
            Refuser
          </button>
        </div>
      ))}
      {error && <p className="pt-1 text-[0.8rem] font-semibold text-[var(--tone-red)]">{error}</p>}
    </div>
  );
}

/** iBox Community › Salons : parties en ligne des amis, avec « Demander à rejoindre » (rien s'il n'y en a pas). */
export function FriendsInGame() {
  const online = useCapability("netplay");
  useEffect(() => (online ? watchFriendLobbies() : undefined), [online]);
  const lobbies = useNetplay((s) => s.friendLobbies);
  if (!online || !lobbies.length) return null;
  return (
    <section aria-label="Amis en partie" data-friends-in-game className="space-y-2">
      <h3 className="text-[0.78rem] font-extrabold text-ink-soft">Amis en partie</h3>
      <ul className="grid gap-2 lg:grid-cols-2">
        {lobbies.map((l) => (
          <li key={l.lobbyId} className="flex flex-wrap items-center gap-3 rounded-2xl bg-white/90 px-3 py-2.5 shadow-xs">
            <div className="min-w-0 flex-1">
              <p data-no-i18n className="truncate text-[0.95rem] font-bold text-ink">{l.game.title}</p>
              <p className="truncate text-[0.8rem] font-semibold text-ink-soft">
                {`Salon de ${l.hostName}`} · {`${l.players} sur ${l.maxPlayers} joueurs`}
              </p>
            </div>
            <AskToJoin friendId={l.hostId}>
              {(a) => (
                <button data-focusable disabled={a.disabled} onClick={a.onClick}
                  className="ibox-focusable inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--brand)] px-3.5 text-[0.82rem] font-bold text-[var(--brand-on)] [--ring-radius:999px] disabled:opacity-50">
                  <Icon name={a.icon} size="1em" />
                  {a.label}
                </button>
              )}
            </AskToJoin>
          </li>
        ))}
      </ul>
    </section>
  );
}
