/**
 * Online Multiplayer : ce que font les boutons du salon et des messages. Chaque action appelle la
 * commande du contrat (`services/netplay`) ; les échecs vont dans la fenêtre de message.
 */
import { useNav } from "@/app/navigation";
import { launcherApi, useLauncher } from "@/services/launcher";
import { netplayApi, runNetplay, useNetplay, type LobbyView, type Role } from "@/services/netplay";
import { lobbyContext, type ActionId } from "./messages";

/** Ce dont les actions ont besoin de l'écran (fenêtres de choix ouvertes par le salon). */
export interface ActionUi {
  chooseGame: () => void;
}

/** Titre, hôte et console du salon en cours, pour le message d'un échec. */
const ctx = () => {
  const v = useNetplay.getState().view;
  return v ? { game: v.game.title, host: lobbyContext(v).host ?? undefined, platformId: v.game.platformId } : {};
};

export const lobbyActions = {
  start: () => runNetplay(() => netplayApi.start(), ctx()),
  rejoin: () => runNetplay(() => netplayApi.rejoin(), ctx()),
  trySolo: () => runNetplay(() => netplayApi.trySolo(), ctx()),
  setRole: (role: Role) => runNetplay(() => netplayApi.setRole(role), ctx()),
  chooseGame: (gameId: number) => runNetplay(() => netplayApi.chooseGame(gameId), ctx()),
  kick: (accountId: string) => runNetplay(() => netplayApi.kick(accountId), ctx()),
  /** Quitter le salon (hôte : le fermer). La vue disparaît tout de suite, l'événement suit. */
  leave: () => {
    useNetplay.setState({ view: null, shown: false, failure: null });
    return netplayApi.leave().catch(() => undefined);
  },
};

/** Action proposée par un message (§10). `platformId` : console du jeu, pour installer l'émulateur. */
export function runAction(id: ActionId, ui: ActionUi, view: LobbyView | null, platformId?: string) {
  const shown = useNetplay.getState().failure;
  const retry = shown?.retry;
  useNetplay.setState({ failure: null });
  switch (id) {
    case "installCore": {
      // hôte : le cœur manquant s'installe (serveur de libretro), puis la création du salon reprend
      const gameId = shown?.gameId;
      if (gameId === undefined) return;
      const { failure: _f, retry: _r, ...context } = shown!;
      void runNetplay(async () => {
        await launcherApi.coreInstall(gameId);
        void useLauncher.getState().load();
        return retry ? retry() : undefined;
      }, context).then((v) => {
        if (v) useNetplay.setState({ shown: true });
      });
      return;
    }
    case "installRetroarch":
    case "updateRetroarch":
    case "installDolphin":
    case "updateDolphin":
    case "installPpsspp":
    case "updatePpsspp":
    case "installEmu":
    case "updateEmu": {
      // la fiche de la console propose d'installer ou de mettre à jour son émulateur
      const pid = view?.game.platformId ?? platformId;
      useNav.getState().go(pid ? { name: "platform", platformId: pid } : { name: "settings", category: "consoles" });
      useNetplay.setState({ shown: false });
      return;
    }
    case "chooseGame":
      ui.chooseGame();
      return;
    case "watch":
      void lobbyActions.setRole("watch");
      return;
    case "retryStart":
      void lobbyActions.start();
      return;
    case "rejoin":
      void lobbyActions.rejoin();
      return;
    case "trySolo":
      void lobbyActions.trySolo();
      return;
    case "leave":
      void lobbyActions.leave();
      return;
    case "retry": {
      if (retry) void runNetplay(retry);
      else void netplayApi.state().then((v) => useNetplay.setState({ view: v }), () => undefined);
      return;
    }
  }
}
