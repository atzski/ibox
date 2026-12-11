/**
 * « Jouer avec un ami » › En ligne : les jeux RetroArch que les deux joueurs ont (bibliothèques
 * partagées, `commonGames` d'iNetbox), puis le salon créé et l'ami invité d'un seul geste. Un salon
 * déjà ouvert par le joueur reçoit simplement l'ami.
 */
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { CoverImage } from "@/components/game/CoverImage";
import { LibraryShareToggle } from "@/components/social/FriendViews";
import { useEngineOf } from "@/components/netplay/NetplayButton";
import { getPlatform } from "@/domain/platforms";
import type { Game } from "@/domain/types";
import { useInetbox, call } from "@/services/inetbox";
import { useLibrary } from "@/services/library";
import { hostGame, netplayApi, runNetplay, useNetplay, type Opening } from "@/services/netplay";
import { cleanOpening, openingProblem, OpeningFields, useOpening } from "./Opening";
import { gameKey } from "@/services/profileSync";
import { sound } from "@/services/sound";

export type CommonOnline =
  | { state: "loading" }
  /** Le joueur ne partage pas sa bibliothèque : rien à comparer. */
  | { state: "private" }
  /** Liste impossible à lire (ami qui ne partage pas, iNetbox injoignable). */
  | { state: "failed" }
  | { state: "ready"; games: Game[] };

/** Jeux de la bibliothèque jouables en ligne : lancés par RetroArch, fichier présent. */
export function onlineCandidates(games: Game[], keys: Set<string>, isRetroArch: (g: Game) => boolean): Game[] {
  return games
    .filter((g) => g.dbId !== undefined && !g.missing && keys.has(gameKey(g.platformId, g.title)) && isRetroArch(g))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** Jeux RetroArch en commun avec un ami (chargés une fois à l'ouverture). */
export function useCommonOnline(friendId: string): CommonOnline {
  const sharing = useInetbox((s) => s.user?.privacy.shareLibrary);
  const games = useLibrary((s) => s.realGames);
  const engineOf = useEngineOf("host");
  const [keys, setKeys] = useState<Set<string> | "failed" | null>(null);
  useEffect(() => {
    if (!sharing) return;
    let live = true;
    call<{ items: string[] }>("commonGames", undefined, friendId).then(
      ({ items }) => live && setKeys(new Set(items)),
      () => live && setKeys("failed"),
    );
    return () => {
      live = false;
    };
  }, [friendId, sharing]);
  if (!sharing) return { state: "private" };
  if (keys === null) return { state: "loading" };
  if (keys === "failed") return { state: "failed" };
  const isRetroArch = (g: Game) => engineOf(g) !== null;
  return { state: "ready", games: onlineCandidates(games, keys, isRetroArch) };
}

/**
 * Crée le salon du jeu puis invite l'ami. `leave` ferme d'abord les fenêtres du panneau Amis : le
 * salon et ses messages (refus, cœur absent…) s'affichent sous ce panneau.
 */
export async function hostAndInvite(game: Game, friendId: string, leave: () => void, opening?: Opening) {
  leave();
  const view = await hostGame(game.dbId!, game.title, game.platformId, opening);
  if (!view) return;
  await runNetplay(() => netplayApi.invite(friendId), { game: game.title, platformId: game.platformId, asHost: true });
}

/** Salon déjà ouvert par le joueur : l'ami y est invité, le salon s'affiche. */
export async function inviteToLobby(friendId: string, leave: () => void) {
  leave();
  const view = useNetplay.getState().view;
  await runNetplay(() => netplayApi.invite(friendId), { game: view?.game.title, platformId: view?.game.platformId, asHost: true });
  useNetplay.setState({ shown: true });
}

/** Étape « En ligne » de la fenêtre : la liste des jeux en commun. */
export function OnlineGamePicker({ friendId, friendName, common, onRemote, leave }: { friendId: string; friendName: string; common: CommonOnline; onRemote?: () => void; leave: () => void }) {
  const busy = useNetplay((s) => s.busy);
  const [opening, setOpening] = useOpening();
  const problem = openingProblem(opening);
  if (common.state === "private") {
    return (
      <div className="space-y-3">
        <p className="text-[0.9rem] text-ink-soft">Pour trouver vos jeux en commun, iBox compare vos deux bibliothèques : activez leur partage (votre ami aussi).</p>
        <LibraryShareToggle />
      </div>
    );
  }
  if (common.state === "loading") return <p className="text-[0.9rem] text-ink-soft">Recherche de vos jeux en commun…</p>;
  if (common.state === "failed" || common.games.length === 0) {
    return (
      <div className="space-y-3">
        <p className="text-[0.9rem] text-ink-soft">
          {common.state === "failed"
            ? `Impossible de comparer vos bibliothèques : ${friendName} doit aussi partager la sienne.`
            : `Aucun jeu en commun avec ${friendName} ne se lance par un émulateur du jeu en ligne : RetroArch, Dolphin, PPSSPP, Flycast, xemu, Azahar, Eden ou melonDS.`}
        </p>
        {onRemote && (
          <Button variant="primary" icon="remote" autoFocus onClick={onRemote}>
            Remote Play à la place
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <OpeningFields value={opening} onChange={setOpening} />
      {problem && <p className="text-[0.82rem] font-bold text-ink-soft">{problem}</p>}
      <p className="text-[0.8rem] font-extrabold text-ink-soft">
        {common.games.length === 1 ? "1 jeu en commun" : `${common.games.length} jeux en commun`}
      </p>
      <div className="-mx-1 grid max-h-[50vh] gap-2 overflow-y-auto p-1 sm:grid-cols-2">
        {common.games.map((g, i) => (
          <button
            key={g.id}
            data-focusable
            autoFocus={i === 0}
            disabled={busy || !!problem}
            onClick={() => {
              sound.play("select");
              void hostAndInvite(g, friendId, leave, cleanOpening(opening));
            }}
            className="ibox-focusable group flex items-center gap-3 rounded-2xl bg-cream-deep p-2 text-left transition-colors hover:bg-white disabled:opacity-45"
          >
            <span className="w-[2.8rem] shrink-0">
              <CoverImage game={g} thumb={96} sheen={false} rounded="rounded-[0.4rem]" />
            </span>
            <span className="min-w-0 flex-1">
              <span data-no-i18n className="block truncate font-bold text-ink">{g.title}</span>
              <span className="block truncate text-[0.78rem] font-semibold text-ink-soft">{getPlatform(g.platformId)?.name}</span>
            </span>
            <Icon name="chevronRight" size="1.1rem" className="shrink-0 opacity-50 transition-opacity group-hover:opacity-100" />
          </button>
        ))}
      </div>
      <p className="text-[0.78rem] font-semibold text-ink-soft">Le salon s'ouvre et {friendName} reçoit l'invitation. iBox vérifie de son côté qu'il a le même fichier.</p>
    </div>
  );
}
