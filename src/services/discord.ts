/**
 * Présence Discord : ce qu'on fait dans iBox, décrit en anglais quelle que soit la langue choisie
 * (la même phrase est lue par tous les amis). Le natif (`discord.rs`) ne fait que la transmettre.
 *
 * Jeu PC en cours : rien, Discord le reconnaît déjà lui-même. iBox réduit, caché ou derrière une
 * application plein écran : rien non plus.
 */
import { useRemoteLatency } from "@/components/extras/PerfOverlay";
import { useNav, type Route } from "@/app/navigation";
import { getPlatform } from "@/domain/platforms";
import type { PlatformId } from "@/domain/types";
import { useAttention } from "./attention";
import { useLauncher } from "./launcher";
import { useLibrary } from "./library";
import { isTauri } from "./native";
import { usePlatform } from "./platform";
import { useSettings } from "./settings";

export interface Activity {
  details: string;
  state?: string;
  /** Début, en millisecondes depuis 1970. */
  start: number;
}

export interface Moment {
  route: Route;
  /** Jeu en cours lancé par iBox. */
  playing: { title: string; platformId?: string; since: number } | null;
  /** Jeu PC suivi par iBox (boutique, ou ouvert hors d'iBox). */
  storeGame: boolean;
  /** Invité dans la partie d'un ami. */
  remote: boolean;
  /** Personne ne regarde iBox. */
  asleep: boolean;
  /** Ouverture d'iBox. */
  opened: number;
  game: (id: string) => { title: string; platformId: string } | undefined;
}

const consoleName = (id: string | undefined) => (id ? getPlatform(id as PlatformId)?.name : undefined);

/** Écran affiché, en une phrase. */
function screen(route: Route, game: Moment["game"]): Pick<Activity, "details" | "state"> {
  switch (route.name) {
    case "platforms":
      return { details: "Browsing consoles" };
    case "platform":
      return { details: "Setting up a console", state: consoleName(route.platformId) };
    case "library":
      return { details: "Browsing the game library", state: consoleName(route.platformId) };
    case "game": {
      const g = game(route.gameId);
      return { details: "Choosing a game", state: g?.title };
    }
    case "settings":
      return { details: "Changing settings" };
    case "achievements":
      return { details: "Checking achievements", state: route.gameId ? game(route.gameId)?.title : undefined };
    case "community":
      return { details: "Browsing the community" };
    case "smartconfig":
      return { details: "Tuning game settings" };
    default:
      return { details: "On the home screen" };
  }
}

/** Ce que Discord doit montrer, ou rien. */
export function activityOf(m: Moment): Activity | null {
  if (m.playing) {
    if (m.playing.platformId === "pc") return null;
    const on = consoleName(m.playing.platformId);
    return { details: `Playing ${m.playing.title}`, state: on && `on ${on}`, start: m.playing.since };
  }
  if (m.storeGame) return null;
  if (m.remote) return { details: "Playing with a friend", state: "Remote Play", start: m.opened };
  if (m.asleep) return null;
  return { ...screen(m.route, m.game), start: m.opened };
}

/** Suit l'application et prévient Discord quand la phrase change ; renvoie la fonction d'arrêt. */
export function attachDiscord(): () => void {
  if (!isTauri()) return () => undefined;
  const opened = Date.now();
  let sent = "null";
  const refresh = () => {
    const on = useSettings.getState().discordPresence === true && !usePlatform.getState().android;
    if (!on && sent === "null") return;
    const { phase, current, storeGame } = useLauncher.getState();
    // toutes les versions d'un jeu, pas seulement sa fiche principale
    const games = useLibrary.getState().realGames;
    const game = (id: string) => games.find((g) => g.id === id);
    const stack = useNav.getState().stack;
    const activity = on
      ? activityOf({
          route: stack[stack.length - 1],
          playing: phase === "running" && current ? { title: current.title, platformId: game(`lib-${current.gameId}`)?.platformId, since: current.startedAt ?? opened } : null,
          storeGame: storeGame !== null,
          remote: useRemoteLatency.getState().latency !== null,
          asleep: useAttention.getState().asleep,
          opened,
          game,
        })
      : null;
    const key = JSON.stringify(activity);
    if (key === sent) return;
    sent = key;
    void import("@tauri-apps/api/core").then(({ invoke }) => invoke("discord_presence", { activity })).catch(() => undefined);
  };
  const offs = [useSettings, useNav, useLauncher, useLibrary, useAttention, useRemoteLatency].map((store) => store.subscribe(refresh));
  refresh();
  return () => offs.forEach((off) => off());
}
