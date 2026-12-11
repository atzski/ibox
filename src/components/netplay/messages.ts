/**
 * Online Multiplayer : textes des codes d'échec (§10 de `docs/ONLINE-MULTIPLAYER.md`), action
 * proposée pour chacun, libellés des statuts, des étapes et de la route. Tout part de la `LobbyView`
 * ou du `Problem` reçus du natif : rien n'est recalculé.
 *
 * Les phrases sont construites en entier (une seule chaîne) pour que la traduction de la page
 * reconnaisse leur gabarit (`src/i18n/en.ts` : « Il vous manque le cœur {0} utilisé par {1}. »).
 */
import { tr } from "@/i18n";
import type { Code, Engine, LobbyView, Problem, StepId, ViewMember } from "@/services/netplay/types";
import { engineGuide, engineName, isLan, viaInetbox } from "./engines";
import { usePlatform } from "@/services/platform";

export interface MessageContext {
  /** Nom de l'hôte du salon (sinon « l'hôte »). */
  host?: string | null;
  /** Titre du jeu (sinon « ce jeu »). */
  game?: string | null;
  maxPlayers?: number | null;
  /** Le problème est celui de cet iBox en hôte (création du salon), pas une différence avec l'hôte. */
  asHost?: boolean;
  /** Émulateur du salon (RetroArch si absent). */
  engine?: Engine;
}

/** « snes9x_libretro » → « snes9x » (nom du fichier de cœur, seul renseignement transmis). */
export function coreName(file: string | null | undefined): string {
  return (file ?? "").replace(/\.(dll|so|dylib)$/i, "").replace(/_libretro(_android)?$/i, "");
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Message français (traduit à l'affichage) d'un `Problem`. */
export function problemText(p: Problem, ctx: MessageContext = {}): string {
  const host = ctx.host || tr("l’hôte");
  const game = ctx.game || tr("ce jeu");
  const e = p.expected ?? "";
  const a = p.actual ?? "";
  switch (p.code) {
    case "RA_MISSING":
      return "RetroArch n’est pas installé dans iBox.";
    case "RA_TOO_OLD":
      return a ? `RetroArch ${e || "1.17.0"} ou plus récent est nécessaire pour jouer en ligne (vous avez ${a}).` : `RetroArch ${e || "1.17.0"} ou plus récent est nécessaire pour jouer en ligne.`;
    case "CORE_MISSING":
      if (ctx.asHost) {
        return coreName(p.expected)
          ? `Le cœur ${coreName(p.expected)} choisi pour cette console n’est pas installé dans RetroArch.`
          : "Aucun cœur n’est choisi pour cette console dans RetroArch.";
      }
      return coreName(p.expected) ? `Il vous manque le cœur ${coreName(p.expected)} utilisé par ${host}.` : `Il vous manque le cœur utilisé par ${host}.`;
    case "GAME_NOT_FOUND":
      return `${game} n’est pas dans votre bibliothèque.`;
    case "GAME_DIFFERENT":
      return `Vous avez une autre version de ${game} que celle de ${host}.`;
    case "DOLPHIN_MISSING":
      return "Dolphin n’est pas installé dans iBox.";
    case "DOLPHIN_VERSION_DIFFERS":
      return e && a ? `Dolphin exige la même version chez tous les joueurs : ${host} a la ${e}, vous la ${a}.` : `Dolphin exige la même version chez tous les joueurs que chez ${host}.`;
    case "PPSSPP_MISSING":
      return "PPSSPP n’est pas installé dans iBox.";
    case "PPSSPP_TOO_OLD":
      return a ? `PPSSPP ${e || "1.20.1"} ou plus récent est nécessaire pour jouer en ligne (vous avez ${a}).` : `PPSSPP ${e || "1.20.1"} ou plus récent est nécessaire pour jouer en ligne.`;
    case "PPSSPP_VERSION_DIFFERS":
      return e && a ? `PPSSPP doit être de la même série chez tous les joueurs : ${host} a la ${e}, vous la ${a}.` : `PPSSPP doit être de la même série chez tous les joueurs que chez ${host}.`;
    case "PPSSPP_PORTS_BUSY":
      return "Les ports 27312 et 27313 de ce PC sont déjà pris : fermez l’autre PPSSPP ou serveur ad hoc ouvert, puis réessayez.";
    case "TUNNEL_LOST":
      return `La connexion par iNetbox s’est coupée : la partie en ligne s’arrête dans ${engineName(viaInetbox(ctx.engine) ? ctx.engine : "dolphin")}.`;
    case "EMU_MISSING":
      return `${e || engineName(ctx.engine)} n’est pas installé dans iBox.`;
    case "EMU_VERSION_DIFFERS":
      return e && a ? `${engineName(ctx.engine)} exige la même version chez tous les joueurs : ${host} a la ${e}, vous la ${a}.` : `${engineName(ctx.engine)} exige la même version chez tous les joueurs que chez ${host}.`;
    case "EMU_PORT_BUSY":
      return e ? `Le port ${e} de ce PC est déjà pris : fermez l’autre ${a || engineName(ctx.engine)} ouvert, puis réessayez.` : `Un port nécessaire à ${engineName(ctx.engine)} est déjà pris sur ce PC : fermez l’autre partie ouverte, puis réessayez.`;
    case "LAN_PORT_BUSY":
      return "Le réseau local ne peut pas s’ouvrir : un autre programme utilise déjà le port 34523 sur ce PC.";
    case "NETPLAY_UNSUPPORTED":
      return `Ce jeu ne peut pas se jouer en ligne avec ${engineName(ctx.engine)}.`;
    case "NETPLAY_DISCOURAGED":
      if (ctx.engine === "dolphin") return "Le jeu en ligne Wii de Dolphin est expérimental : des décalages sont possibles.";
      if (ctx.engine === "eden" || ctx.engine === "melonds") return `Le jeu en ligne de ${engineName(ctx.engine)} est expérimental : la connexion peut échouer ou se couper.`;
      return `Ce jeu se joue mal en ligne avec ${engineName(ctx.engine)} : des décalages sont possibles.`;
    case "LOBBY_FULL":
      return ctx.maxPlayers ? `La partie est complète (${ctx.maxPlayers} joueurs).` : "La partie est complète.";
    case "LOBBY_GONE":
      return "Ce salon n’existe plus.";
    case "CORE_VERSION_DIFFERS":
      return e && a ? `Vos versions du cœur diffèrent (${e} et ${a}) : des décalages peuvent apparaître.` : "Vos versions du cœur diffèrent : des décalages peuvent apparaître.";
    case "RA_VERSION_DIFFERS":
      return e && a ? `Vos versions de RetroArch diffèrent (${e} et ${a}).` : "Vos versions de RetroArch diffèrent.";
    case "NO_ROUTE":
      return "Impossible d’ouvrir la partie à vos amis : votre box refuse l’ouverture automatique et le relais public ne répond pas.";
    case "HOST_UNREACHABLE":
      // NAT symétrique chez l'invité : le perçage UDP ne pouvait guère réussir (§18.3)
      if (a === "nat") return `Impossible de joindre la partie de ${host} : votre box change d’adresse publique selon le destinataire (NAT symétrique), ce qui bloque la connexion directe, et le relais ne répond pas. Essayez un autre réseau, par exemple le partage de connexion d’un téléphone.`;
      return `Impossible de joindre la partie de ${host}, ni directement ni par le relais.`;
    case "HOST_LAUNCH_FAILED":
      return "Le jeu n’a pas démarré chez vous.";
    case "GUEST_LAUNCH_FAILED":
      return "Le jeu n’a pas démarré.";
    case "CONNECT_TIMEOUT":
      return "Votre jeu s’est ouvert mais n’a pas rejoint la partie.";
    case "CORE_REFUSED":
      return "RetroArch a refusé la connexion : cœurs différents.";
    case "PLATFORM_REFUSED":
      // iBox Android : émulateur pas encore jouable en ligne depuis la console (docs/ANDROID.md §40)
      if (e === "android") {
        if (p.actual === "flycast-private") return "Flycast garde ses réglages dans un dossier privé : dans les réglages de Flycast, placez son dossier de données dans le stockage interne (par exemple un dossier Flycast), puis réessayez.";
        if (ctx.asHost) return "Ce jeu ne s’ouvre pas encore en ligne depuis Android : pour l’instant, seuls les jeux lancés par RetroArch, et les jeux PSP lancés par PPSSPP, le peuvent.";
        if (ctx.engine === "dolphin") return "Dolphin pour Android n’a pas de jeu en ligne : rejoignez ce salon depuis un PC ou un Steam Deck.";
        if (ctx.engine === "retroarch") return "RetroArch pour Android ne sait pas encore rejoindre une partie : rejoignez ce salon depuis un PC ou un Steam Deck.";
        return "Cet émulateur ne joue pas encore en ligne depuis Android : rejoignez ce salon depuis un PC ou un Steam Deck.";
      }
      return "Ce cœur ne permet pas de jouer entre Windows et Steam Deck.";
    case "KEY_CHANGED":
      return `L’appareil de ${host} a changé : demandez-lui confirmation avant de rejoindre.`;
    case "TICKET_INVALID":
      return "Invitation invalide ou expirée.";
    case "HOST_LEFT":
      return `${cap(host)} a terminé la partie.`;
    case "DESYNC":
      return "Décalage détecté, RetroArch resynchronise.";
    case "INETBOX_DOWN":
      // le serveur répond mais ne connaît pas encore cette demande (actual « outdated », voir netplay/api.rs)
      if (a === "outdated") return "Le service en ligne d’iBox n’a pas encore cette fonction : il doit être mis à jour. Réessayez plus tard.";
      return "Le service en ligne d’iBox ne répond pas ; une partie déjà lancée continue.";
  }
}

/** Indication supplémentaire sous le message, quand l'action ne peut pas se faire depuis iBox. */
export function problemHint(code: Code, ctx: MessageContext = {}): string | null {
  switch (code) {
    case "CORE_MISSING":
      if (ctx.asHost) return "iBox peut le télécharger depuis le serveur officiel de libretro et le choisir pour cette console.";
      return "iBox n’a pas pu l’installer tout seul : vérifiez votre connexion, puis quittez et rejoignez le salon. Sinon, dans RetroArch : « Mise à jour en ligne », puis « Téléchargeur de cœurs ».";
    case "NO_ROUTE":
      return "Vous pouvez aussi ouvrir un port TCP vers ce PC dans les réglages de votre box, puis réessayer.";
    case "KEY_CHANGED":
      return "Comparez le code de sécurité de vos deux appareils dans iBox (fiche de l’ami) avant de continuer.";
    case "DOLPHIN_VERSION_DIFFERS":
      return "Mettez Dolphin à jour des deux côtés depuis la fiche de la console, puis revenez dans le salon.";
    case "PPSSPP_VERSION_DIFFERS":
      return "Mettez PPSSPP à jour des deux côtés depuis la fiche de la console, puis revenez dans le salon.";
    case "EMU_VERSION_DIFFERS":
      return `Mettez ${engineName(ctx.engine)} à jour des deux côtés depuis la fiche de la console, puis revenez dans le salon.`;
    case "LAN_PORT_BUSY":
      return "Fermez XLink Kai ou l’autre partie en réseau local ouverte sur ce PC, puis réessayez.";
    default:
      return null;
  }
}

/** Action proposée à côté d'un message (§10). */
export type ActionId = "installCore" | "installRetroarch" | "updateRetroarch" | "installDolphin" | "updateDolphin" | "installPpsspp" | "updatePpsspp" | "installEmu" | "updateEmu" | "chooseGame" | "watch" | "retryStart" | "rejoin" | "trySolo" | "leave" | "retry";

export function problemAction(code: Code, role: "host" | "guest" | null): ActionId | null {
  switch (code) {
    case "RA_MISSING":
      return "installRetroarch";
    case "RA_TOO_OLD":
      return "updateRetroarch";
    case "DOLPHIN_MISSING":
      return "installDolphin";
    case "DOLPHIN_VERSION_DIFFERS":
      return "updateDolphin";
    case "PPSSPP_MISSING":
      return "installPpsspp";
    case "PPSSPP_TOO_OLD":
    case "PPSSPP_VERSION_DIFFERS":
      return "updatePpsspp";
    case "EMU_MISSING":
      return "installEmu";
    case "EMU_VERSION_DIFFERS":
      return "updateEmu";
    case "PPSSPP_PORTS_BUSY":
      return role === "guest" ? "rejoin" : "retryStart";
    case "TUNNEL_LOST":
    case "LAN_PORT_BUSY":
    case "EMU_PORT_BUSY":
      return role === "guest" ? "rejoin" : "retryStart";
    case "CORE_MISSING":
      return role === "host" ? "installCore" : null;
    case "GAME_NOT_FOUND":
    case "GAME_DIFFERENT":
      return role === "host" ? null : "chooseGame";
    case "LOBBY_FULL":
      return "watch";
    case "NO_ROUTE":
      return "retryStart";
    case "HOST_UNREACHABLE":
    case "CONNECT_TIMEOUT":
      return "rejoin";
    case "HOST_LAUNCH_FAILED":
    case "GUEST_LAUNCH_FAILED":
      return "trySolo";
    case "HOST_LEFT":
      return "leave";
    case "INETBOX_DOWN":
      return "retry";
    default:
      return null;
  }
}

export const ACTION_LABEL: Record<ActionId, string> = {
  installCore: "Installer le cœur",
  installRetroarch: "Installer RetroArch",
  updateRetroarch: "Mettre à jour RetroArch",
  installDolphin: "Installer Dolphin",
  updateDolphin: "Mettre à jour Dolphin",
  installPpsspp: "Installer PPSSPP",
  updatePpsspp: "Mettre à jour PPSSPP",
  installEmu: "Installer l’émulateur",
  updateEmu: "Mettre à jour l’émulateur",
  chooseGame: "Choisir le jeu…",
  watch: "Regarder",
  retryStart: "Réessayer",
  rejoin: "Revenir dans la partie",
  trySolo: "Essayer seul",
  leave: "Quitter le salon",
  retry: "Réessayer",
};

export type Tone = "ok" | "warn" | "bad" | "busy" | "idle";

/** Couleur des pastilles, lisible en clair comme en sombre (jamais de blanc pur). */
export const TONE_COLOR: Record<Tone, string> = {
  ok: "#3FBF7A",
  warn: "#F0A030",
  bad: "#E5484D",
  busy: "#E8B923",
  idle: "#8A8F9C",
};

const BLOCK_LABEL: Partial<Record<Code, string>> = {
  GAME_NOT_FOUND: "Jeu introuvable",
  GAME_DIFFERENT: "Autre version du jeu",
  CORE_MISSING: "Cœur manquant",
  RA_MISSING: "RetroArch absent",
  RA_TOO_OLD: "RetroArch trop ancien",
  DOLPHIN_MISSING: "Dolphin absent",
  DOLPHIN_VERSION_DIFFERS: "Autre version de Dolphin",
  PPSSPP_MISSING: "PPSSPP absent",
  PPSSPP_TOO_OLD: "PPSSPP trop ancien",
  PPSSPP_VERSION_DIFFERS: "Autre version de PPSSPP",
  PPSSPP_PORTS_BUSY: "Ports occupés",
  EMU_MISSING: "Émulateur absent",
  EMU_VERSION_DIFFERS: "Autre version de l’émulateur",
  EMU_PORT_BUSY: "Port occupé",
  NETPLAY_UNSUPPORTED: "Jeu non compatible",
};

/** Statut d'un membre en un mot et une couleur (§9.2), d'après sa phase et son statut reçus. */
export function memberStatus(m: ViewMember): { label: string; tone: Tone } {
  if (m.phase === "left") return { label: "Parti", tone: "idle" };
  if (m.phase === "failed") return { label: "Échec", tone: "bad" };
  if (m.phase === "playing" || m.connected) return { label: "En jeu", tone: "ok" };
  if (m.phase === "probing" || m.phase === "launched") return { label: "Connexion à la partie…", tone: "busy" };
  if (m.phase === "joined") return { label: "Vérification…", tone: "idle" };
  if (m.status === "blocked") {
    const first = m.problems.find((p) => BLOCK_LABEL[p.code]);
    return { label: first ? BLOCK_LABEL[first.code]! : "Bloqué", tone: "bad" };
  }
  if (m.status === "warning") {
    const differs = m.problems.some((p) => p.code === "CORE_VERSION_DIFFERS" || p.code === "RA_VERSION_DIFFERS");
    return { label: differs ? "Version différente" : "Prêt", tone: "warn" };
  }
  return { label: "Prêt", tone: "ok" };
}

/** Libellé d'une étape du lancement (§9.4). */
export function stepLabel(id: StepId, view: Pick<LobbyView, "role"> & { engine?: Engine; lan?: boolean }, host: string): string {
  const tunnel = viaInetbox(view.engine);
  switch (id) {
    case "open":
      if (tunnel && isLan(view)) return "Ouverture du réseau local par iNetbox";
      return tunnel ? "Ouverture de la connexion par iNetbox" : "Ouverture du port";
    case "probe":
      return tunnel ? "Connexion par iNetbox" : `Recherche de la partie de ${host}`;
    case "launch":
      return view.role === "host" ? "Lancement du jeu chez vous" : "Lancement du jeu";
    case "connect":
      return view.role === "host" ? "Connexion des joueurs" : `Connexion à la partie de ${host}`;
  }
}

const cityName = (server: string) => server.split(/[-_ ]/).map(cap).join(" ");

/** Ligne de connexion après le lancement (§9.2). */
export function routeText(route: LobbyView["route"]): string | null {
  if (!route) return null;
  if (route.kind === "relay") return route.relayServer ? `Par le relais public de libretro (${cityName(route.relayServer)})` : "Par le relais public de libretro";
  if (route.kind === "tunnel") return "Par iNetbox : votre adresse n’est montrée à personne";
  if (route.kind === "lan") return route.rttMs !== null ? `Réseau local, ${Math.round(route.rttMs)} ms` : "Réseau local";
  if (route.kind === "udp") {
    const ms = route.rttMs !== null ? Math.round(route.rttMs) : null;
    if (route.udp === "lan") return ms !== null ? `Réseau local (UDP), ${ms} ms` : "Réseau local (UDP)";
    if (route.udp === "ipv6") return ms !== null ? `Connexion directe UDP (IPv6), ${ms} ms` : "Connexion directe UDP (IPv6)";
    return ms !== null ? `Connexion directe UDP, NAT percé, ${ms} ms` : "Connexion directe UDP, NAT percé";
  }
  return route.rttMs !== null ? `Connexion directe, ${Math.round(route.rttMs)} ms` : "Connexion directe";
}

/** Contexte des messages d'un salon : nom de l'hôte, titre du jeu, nombre de places, émulateur. */
export function lobbyContext(view: LobbyView): MessageContext {
  return { host: view.members.find((m) => m.isHost)?.name ?? null, game: view.game.title, maxPlayers: view.maxPlayers, engine: view.engine };
}

/**
 * Salon Dolphin : ce qu'il reste à faire dans la fenêtre de Dolphin (il n'a aucun argument pour héberger ou
 * rejoindre, iBox ne fait que préremplir). `null` quand il n'y a rien à faire.
 */
export function dolphinGuide(view: LobbyView): string | null {
  if (view.engine !== "dolphin" || view.state !== "playing") return null;
  const me = view.members.find((m) => m.isMe);
  if (!me) return null;
  // réseau local : chacun a son jeu lancé, le mode LAN se choisit dans le jeu
  if (view.lan) {
    const launched = view.role === "host" ? view.steps.some((s) => s.id === "launch" && s.state === "done") : me.phase === "launched" || me.phase === "playing";
    return launched ? "Dans le jeu, choisissez le mode LAN (réseau local) : les consoles des autres joueurs du salon y apparaissent." : null;
  }
  if (view.role === "host") {
    return view.steps.some((s) => s.id === "launch" && s.state === "done")
      ? "Dans Dolphin : clic droit sur le jeu, puis « Héberger avec NetPlay ». Quand tous les joueurs sont là, « Démarrer »."
      : null;
  }
  if (me.connected || me.phase !== "launched") return null;
  return "Dans Dolphin : Outils › Démarrer NetPlay, puis « Connecter ». L’adresse est déjà remplie ; la partie commence quand l’hôte la démarre.";
}

/**
 * Salon PPSSPP : le seul geste est dans le jeu, son mode multijoueur local (ad hoc) ; PPSSPP est déjà réglé
 * par iBox. Montré à chacun dès que son jeu est lancé, `null` sinon.
 */
export function ppssppGuide(view: LobbyView): string | null {
  if (view.engine !== "ppsspp" || view.state !== "playing") return null;
  const me = view.members.find((m) => m.isMe);
  if (!me) return null;
  const launched = view.role === "host" ? view.steps.some((s) => s.id === "launch" && s.state === "done") : me.phase === "launched" || me.phase === "playing";
  return launched
    ? "Dans le jeu, ouvrez le mode multijoueur local (ad hoc), comme sur une vraie PSP : les autres joueurs du salon y apparaissent. Rien à régler dans PPSSPP."
    : null;
}

/**
 * Salon Flycast, xemu, Azahar, Eden ou melonDS (`engines.ts`) : le geste qui reste dans l'émulateur ou dans le jeu,
 * montré à chacun dès que son jeu est lancé ; `null` sinon (Flycast se connecte seul).
 */
export function emuGuide(view: LobbyView): string | null {
  // invité RetroArch sur Android (essai, docs/ANDROID.md §40.7) : salon à choisir dans le menu de RetroArch
  if (view.engine === "retroarch" && view.role !== "host" && view.state === "playing" && usePlatform.getState().android) {
    const me = view.members.find((m) => m.isMe);
    return me && (me.phase === "launched" || me.phase === "playing")
      ? "Dans RetroArch : Menu principal › Jeu en ligne › Rafraîchir la liste des hôtes LAN, choisissez le salon, puis validez le mot de passe sans rien taper : iBox le fournit."
      : null;
  }
  if (!viaInetbox(view.engine) || view.engine === "dolphin" || view.engine === "ppsspp" || view.state !== "playing") return null;
  const me = view.members.find((m) => m.isMe);
  if (!me) return null;
  const launched = view.role === "host" ? view.steps.some((s) => s.id === "launch" && s.state === "done") : me.phase === "launched" || me.phase === "playing";
  return launched ? engineGuide(view.engine, view.role, view.joinPort) : null;
}
