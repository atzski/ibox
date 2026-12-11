/**
 * Ouverture d'un salon en ligne : entre amis (sur invitation), public (listé dans iBox Community ›
 * Salons) ou privé (listé avec un cadenas, mot de passe). Hors « entre amis », la partie passe par le
 * relais de RetroArch : l'adresse de l'hôte n'est jamais montrée à des inconnus.
 */
import { useEffect, useState } from "react";
import { Button, Segmented } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import type { Game } from "@/domain/types";
import { hostGame, netplayApi, NetplayFailure, useNetplay, type Opening, type ServersInfo, type Visibility } from "@/services/netplay";

export const ROOM_NAME_MAX = 40;
export const PASSWORD_MIN = 4;
export const PASSWORD_MAX = 32;

export const VISIBILITY_OPTIONS: { value: Visibility; label: string; icon: IconName }[] = [
  { value: "friends", label: "Entre amis", icon: "friends" },
  { value: "public", label: "Public", icon: "globe" },
  { value: "private", label: "Privé", icon: "lock" },
];

export const HINT: Record<Visibility, string> = {
  friends: "Seuls les amis que vous invitez peuvent entrer.",
  public: "Visible dans iBox Community › Salons : tout le monde peut entrer. La partie passe par le relais, votre adresse n’est jamais montrée.",
  private: "Visible dans les Salons avec un cadenas : il faut le mot de passe pour entrer. La partie passe par le relais, votre adresse n’est jamais montrée.",
};

/** Dernier choix de la session : le suivant part de là. */
let last: Opening = { visibility: "friends" };

/** Ce qui empêche d'ouvrir le salon (mot de passe trop court), sinon `null`. */
export function openingProblem(o: Opening): string | null {
  if (o.visibility !== "private") return null;
  const n = (o.password ?? "").trim().length;
  return n < PASSWORD_MIN ? `Mot de passe de ${PASSWORD_MIN} caractères au moins.` : null;
}

/** Ce qui part au natif : nom et mot de passe seulement quand ils servent. */
export function cleanOpening(o: Opening): Opening {
  const name = o.visibility === "friends" ? "" : (o.name ?? "").trim();
  const password = o.visibility === "private" ? (o.password ?? "").trim() : "";
  return { visibility: o.visibility, ...(name ? { name } : {}), ...(password ? { password } : {}) };
}

export function useOpening() {
  const [opening, setOpening] = useState<Opening>(last);
  return [opening, (o: Opening) => { last = { visibility: o.visibility, name: o.name }; setOpening(o); }] as const;
}

export const FIELD = "ibox-focusable w-full rounded-2xl bg-cream-deep px-4 py-2.5 text-[0.92rem] font-semibold text-ink outline-none [--ring-radius:1rem]";

/** Visibilité, puis nom (salons listés) et mot de passe (salon privé). */
export function OpeningFields({ value, onChange }: { value: Opening; onChange: (o: Opening) => void }) {
  return (
    <div className="space-y-2.5">
      <Segmented<Visibility> label="Qui peut entrer" value={value.visibility} options={VISIBILITY_OPTIONS} onChange={(visibility) => onChange({ ...value, visibility })} />
      <p className="text-[0.8rem] font-semibold text-ink-soft">{HINT[value.visibility]}</p>
      {value.visibility !== "friends" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <input data-focusable value={value.name ?? ""} maxLength={ROOM_NAME_MAX} onChange={(e) => onChange({ ...value, name: e.target.value })}
            placeholder="Nom du salon (facultatif)" aria-label="Nom du salon (facultatif)" className={FIELD} />
          {value.visibility === "private" && (
            <input data-focusable type="password" autoComplete="new-password" value={value.password ?? ""} maxLength={PASSWORD_MAX}
              onChange={(e) => onChange({ ...value, password: e.target.value })} placeholder="Mot de passe" aria-label="Mot de passe" className={FIELD} />
          )}
        </div>
      )}
    </div>
  );
}

type GameMode = "netplay" | "lan" | "servers";
const MODE_OPTIONS: { value: GameMode; label: string; icon: IconName }[] = [
  { value: "netplay", label: "Netplay", icon: "gamepad" },
  { value: "lan", label: "Réseau local", icon: "sync" },
];

/** Explication du mode choisi pour un jeu GameCube à mode LAN (`max` : consoles reliées au plus). */
export function modeHint(mode: GameMode, max: number, platformId = "gamecube"): string {
  if (mode === "lan") return `Chacun lance son jeu ; dans le jeu, choisissez le mode LAN. Jusqu’à ${max} consoles, reliées par iNetbox.`;
  return platformId === "psp"
    ? "Salon iBox : vos amis et vous jouez ensemble en mode multijoueur local (ad hoc), relié par iNetbox."
    : "Netplay de Dolphin : l’hôte démarre la partie, jusqu’à 4 joueurs.";
}

const SERVERS_OPTION = { value: "servers" as GameMode, label: "Serveurs du jeu", icon: "globe" as IconName };

/** Explication du mode « serveurs recréés » (`servers.rs`). */
export function serversHint(info: ServersInfo): string {
  if (info.service === "xbox-insignia") {
    return "Serveurs Insignia, qui remplacent le Xbox Live d’origine (plus de 200 jeux, liste sur insignia.live). Une seule fois : créez un compte gratuit sur insignia.live et suivez son guide pour la Xbox d’origine, dont le disque de configuration à lancer dans xemu. Ensuite, iBox active le réseau de xemu pour la partie : connectez-vous depuis le menu Xbox Live du jeu.";
  }
  if (info.service === "ds-wfc") {
    return "Serveurs WiiLink WFC, qui remplacent la Nintendo Wi-Fi Connection. iBox règle la connexion 1 du DS émulé pour cette partie : dans le jeu, ouvrez simplement le mode Nintendo WFC. La première fois, le jeu vous crée un code ami.";
  }
  if (info.service === "dcnet") {
    return "Serveurs DCNet de Flycast, gratuits et sans compte. Connectez-vous depuis le menu en ligne du jeu, comme avec le modem de la vraie console ; certains jeux demandent de créer un nom et un mot de passe la première fois. iBox active DCNet pour cette partie seulement.";
  }
  if (info.service === "wiimmfi") {
    return info.firstTime
      ? "Serveurs Wiimmfi, qui remplacent ceux de Nintendo. La première fois, iBox prépare une copie du jeu réglée pour Wiimmfi (quelques minutes, plusieurs Go) ; votre image d’origine ne change pas. Entrez ensuite dans le menu en ligne du jeu."
      : "Serveurs Wiimmfi, qui remplacent ceux de Nintendo. iBox lance la copie du jeu réglée pour Wiimmfi ; entrez dans le menu en ligne du jeu.";
  }
  if (info.service === "ps2-rewired") {
    return "Serveurs recréés par PS Rewired. Dans le jeu, créez une configuration réseau automatique (DHCP), puis entrez dans son menu en ligne, comme sur la vraie console. iBox règle l’adaptateur réseau de PCSX2 pour cette partie, puis remet vos réglages.";
  }
  if (info.service === "rpcn") {
    return info.listedAs
      ? `Serveurs RPCN de RPCS3, avec votre compte ${info.listedAs}. Chacun rejoint la partie depuis le menu en ligne du jeu, comme sur la vraie console. iBox active RPCN pour cette partie, puis remet vos réglages.`
      : "Serveurs RPCN de RPCS3. Chacun rejoint la partie depuis le menu en ligne du jeu, comme sur la vraie console. iBox active RPCN pour cette partie, puis remet vos réglages.";
  }
  return info.credits
    ? `Serveurs recréés par ${info.credits}. Chacun rejoint la partie depuis le menu en ligne du jeu, comme sur la vraie console. iBox règle PPSSPP pour cette partie, puis remet vos réglages.`
    : "Serveurs recréés par des bénévoles. Chacun rejoint la partie depuis le menu en ligne du jeu, comme sur la vraie console. iBox règle PPSSPP pour cette partie, puis remet vos réglages.";
}

/** Ce qui empêche de jouer sur les serveurs recréés, sinon `null`. */
export function serversProblem(info: ServersInfo): string | null {
  const p = info.problem;
  if (!p) return null;
  const emu = info.service === "rpcn" ? "RPCS3" : info.service === "ps2-rewired" ? "PCSX2" : info.service === "wiimmfi" ? "Dolphin" : info.service === "dcnet" ? "Flycast" : info.service === "ds-wfc" ? "melonDS" : info.service === "xbox-insignia" ? "xemu" : "PPSSPP";
  if (p.code === "EMU_TOO_OLD") {
    return p.actual
      ? `${emu} ${p.expected ?? "1.19"} ou plus récent est nécessaire pour les serveurs en ligne (vous avez ${p.actual}). Mettez-le à jour depuis la fiche de la console.`
      : `${emu} ${p.expected ?? "1.19"} ou plus récent est nécessaire pour les serveurs en ligne. Mettez-le à jour depuis la fiche de la console.`;
  }
  if (p.code === "RPCN_ACCOUNT") {
    return "Il faut un compte RPCN gratuit, créé une seule fois dans RPCS3 : Configuration › RPCN › Créer un compte. RPCN envoie un jeton par e-mail, à coller dans la même fenêtre. Revenez ensuite.";
  }
  if (p.code === "EXTERNAL_FIRMWARE") {
    return "melonDS utilise ici un firmware DS externe, qu’iBox ne modifie pas. Dans le jeu : Réglages Nintendo WFC › Connexion 1 › DNS automatique : Non, puis DNS primaire et secondaire 5.161.56.11, et testez la connexion. Ce réglage reste pour les parties suivantes.";
  }
  if (p.code === "TOOL_MISSING") return "Image RVZ : il faut DolphinTool, livré avec Dolphin, pour préparer la copie Wiimmfi. Mettez Dolphin à jour, ou utilisez une image ISO ou WBFS.";
  if (p.code === "CONFIG_MISSING") return `Lancez ${emu} une fois pour qu’il crée sa configuration, puis revenez.`;
  return `${emu} n’est pas installé dans iBox.`;
}

/** Serveurs recréés de ce jeu, s'il en a. */
function useServersSupport(game: Game): ServersInfo | null {
  const [info, setInfo] = useState<ServersInfo | null>(null);
  useEffect(() => {
    if (game.dbId === undefined) return;
    let alive = true;
    netplayApi.serversSupport(game.dbId).then((i) => { if (alive) setInfo(i ?? null); }).catch(() => {});
    return () => { alive = false; };
  }, [game.dbId]);
  return info;
}

/** Consoles reliées au plus si ce jeu GameCube a un mode réseau local, sinon `null`. */
function useLanSupport(game: Game): number | null {
  const [max, setMax] = useState<number | null>(null);
  useEffect(() => {
    if (game.platformId !== "gamecube" || game.dbId === undefined) return;
    let alive = true;
    netplayApi.lanSupport(game.dbId).then((n) => { if (alive) setMax(n ?? null); }).catch(() => {});
    return () => { alive = false; };
  }, [game.dbId, game.platformId]);
  return max;
}

/** Fiche d'un jeu › Jouer en ligne : qui peut entrer (et, pour un jeu à mode LAN, netplay ou réseau local), puis le salon s'ouvre. */
export function OpenLobbyDialog({ game, serversOnly = false, onClose }: { game: Game; serversOnly?: boolean; onClose: () => void }) {
  const busy = useNetplay((s) => s.busy);
  const [opening, setOpening] = useOpening();
  const lanMax = useLanSupport(game);
  const servers = useServersSupport(game);
  const [mode, setMode] = useState<GameMode>(serversOnly ? "servers" : "netplay");
  const [failed, setFailed] = useState<string | null>(null);
  const onServers = mode === "servers" && servers !== null;
  const problem = onServers ? serversProblem(servers) : openingProblem(opening);
  const modes = serversOnly ? [SERVERS_OPTION] : [...(lanMax !== null ? MODE_OPTIONS : [MODE_OPTIONS[0]]), ...(servers ? [SERVERS_OPTION] : [])];
  const open = () => {
    if (onServers) {
      netplayApi.serversPlay(game.dbId!).then(onClose, (e) => setFailed(e instanceof NetplayFailure && e.text ? e.text : "Le jeu n’a pas pu se lancer."));
      return;
    }
    onClose();
    void hostGame(game.dbId!, game.title, game.platformId, { ...cleanOpening(opening), ...(lanMax && mode === "lan" ? { lan: true } : {}) });
  };
  return (
    <Modal title={serversOnly ? "Jouer en ligne" : "Ouvrir un salon en ligne"} subtitle={game.title} width="36rem" onClose={onClose}>
      {(modes.length > 1 || onServers) && (
        <div className="mb-4 space-y-2.5">
          {modes.length > 1 && <Segmented<GameMode> label="Mode de jeu" value={mode} options={modes} onChange={(m) => { setFailed(null); setMode(m); }} />}
          <p className="text-[0.8rem] font-semibold text-ink-soft">{onServers ? serversHint(servers) : modeHint(mode, lanMax ?? 4, game.platformId)}</p>
        </div>
      )}
      {!onServers && !serversOnly && <OpeningFields value={opening} onChange={setOpening} />}
      {problem && <p className="mt-2 text-[0.82rem] font-bold text-ink-soft">{problem}</p>}
      {failed && <p role="alert" className="mt-2 text-[0.82rem] font-bold text-ink-soft">{failed}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <Button icon="x" onClick={onClose}>Annuler</Button>
        <Button variant="primary" tone="green" icon="play" autoFocus disabled={busy || !!problem || (serversOnly && !servers)} onClick={open}>
          {onServers ? "Jouer en ligne" : "Ouvrir le salon"}
        </Button>
      </div>
    </Modal>
  );
}

/** Pastille de la visibilité d'un salon (salon ouvert, liste). */
export function VisibilityBadge({ visibility }: { visibility: Visibility }) {
  const o = VISIBILITY_OPTIONS.find((x) => x.value === visibility)!;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-cream-deep/70 px-2.5 py-0.5 text-[0.78rem] font-bold text-ink">
      <Icon name={o.icon} size="1em" />
      {o.label}
    </span>
  );
}
