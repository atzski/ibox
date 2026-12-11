/**
 * « Jouer en ligne » (§9.1) : touche ronde à côté de « Jouer » sur la fiche d'un jeu console lancé
 * par RetroArch, d'un jeu GameCube ou Wii lancé par Dolphin, ou d'un jeu PSP lancé par PPSSPP. Crée le salon et l'ouvre ; un refus (cœur absent, jeu non compatible…) s'affiche
 * avec son action dans la fenêtre de message de la couche.
 */
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { useIconTip } from "@/components/ui/IconBar";
import type { Game } from "@/domain/types";
import { isTauri } from "@/services/native";
import { useCapability, useOnlineEngines } from "@/services/capabilities";
import { androidEngine, androidOptionOf, useAndroidEmulators } from "@/services/androidEmulators";
import { useLauncher } from "@/services/launcher";
import { usePlatform } from "@/services/platform";
import { netplayApi, useNetplay } from "@/services/netplay";
import type { Engine } from "@/services/netplay/types";
import { OpenLobbyDialog } from "./Opening";
import { engineName, extraEngine } from "./engines";

/** Le jeu se lance-t-il par RetroArch (profil d'émulateur « retroarch ») ? */
export const launchedByRetroArch = (emulator: { profileId?: string } | null | undefined) => emulator?.profileId === "retroarch";

/** Consoles jouées en ligne par le netplay de Dolphin (la Wii en expérimental). */
export const DOLPHIN_PLATFORMS = ["gamecube", "wii"];

/** Émulateur qui porte la partie en ligne de ce jeu : RetroArch, Dolphin (GameCube, Wii), PPSSPP (PSP), Flycast, xemu, Azahar, Eden, melonDS (`engines.ts`), sinon aucun. */
export function onlineEngine(emulator: { profileId?: string } | null | undefined, platformId: string): Engine | null {
  if (launchedByRetroArch(emulator)) return "retroarch";
  if (emulator?.profileId === "dolphin" && DOLPHIN_PLATFORMS.includes(platformId)) return "dolphin";
  if (emulator?.profileId === "ppsspp" && platformId === "psp") return "ppsspp";
  return extraEngine(emulator?.profileId, platformId);
}

/**
 * Émulateur du jeu en ligne de chaque jeu sur cet appareil, s'il permet `role` (ouvrir un salon,
 * rejoindre) : PC, émulateur de la fiche ou de la console ; Android, émulateur Android choisi
 * (docs/ANDROID.md §40). Null : pas en ligne d'ici.
 */
export function useEngineOf(role: "host" | "join"): (g: Game) => Engine | null {
  const android = usePlatform((p) => !!p.android);
  const allowed = useOnlineEngines()[role];
  const emulators = useLauncher((s) => s.emulators);
  const platformMap = useLauncher((s) => s.platformMap);
  const options = useAndroidEmulators((s) => s.options);
  const effectiveLabels = useAndroidEmulators((s) => s.effectiveLabels);
  const gameLabels = useAndroidEmulators((s) => s.gameLabels);
  return useCallback(
    (g: Game) => {
      let engine: Engine | null;
      if (android) {
        const o = androidOptionOf({ options, effectiveLabels, gameLabels }, g.dbId, g.platformId);
        engine = o ? androidEngine(o, g.platformId) : null;
      } else {
        engine = onlineEngine(emulators.find((e) => e.id === (g.emulatorId ?? platformMap[g.platformId])), g.platformId);
      }
      return engine && allowed.includes(engine) ? engine : null;
    },
    [android, allowed, emulators, platformMap, options, effectiveLabels, gameLabels],
  );
}

/** Émulateurs sans salon mais avec des serveurs recréés pour certains jeux (`servers.rs`) : profil → console. */
const SERVERS_ONLY: Record<string, string> = { rpcs3: "ps3", pcsx2: "ps2" };

/** Le jeu n'a pas de salon mais a des serveurs recréés (RPCN pour RPCS3, PS Rewired pour PCSX2). */
function useServersOnly(game: Game, profileId: string | undefined, skip: boolean): boolean {
  const candidate = !skip && game.dbId !== undefined && !!profileId && SERVERS_ONLY[profileId] === game.platformId;
  const [found, setFound] = useState(false);
  useEffect(() => {
    setFound(false);
    if (!candidate || !isTauri()) return;
    let alive = true;
    netplayApi.serversSupport(game.dbId!).then((i) => { if (alive) setFound(!!i); }).catch(() => {});
    return () => { alive = false; };
  }, [candidate, game.dbId]);
  return candidate && found;
}

export function NetplayButton({ game, emulator }: { game: Game; emulator: { profileId?: string } | null }) {
  const busy = useNetplay((s) => s.busy);
  const lobby = useNetplay((s) => s.view);
  const [choosing, setChoosing] = useState(false);
  const online = useCapability("netplay");
  const android = usePlatform((p) => !!p.android);
  const engineOf = useEngineOf("host");
  const allowed = useOnlineEngines().host;
  // PC : l'émulateur montré par la fiche ; Android : celui qui ouvrira le jeu
  const fromSheet = onlineEngine(emulator, game.platformId);
  const engine = android ? engineOf(game) : fromSheet && allowed.includes(fromSheet) ? fromSheet : null;
  // PS3 par RPCS3, PS2 par PCSX2 : pas de salon, seulement les serveurs recréés du jeu (`servers.rs`)
  const serversOnly = useServersOnly(game, emulator?.profileId, android || !!engine);
  const serversTip = emulator?.profileId === "pcsx2" ? "Sur les serveurs de PS Rewired, par PCSX2" : "Sur les serveurs RPCN, par RPCS3";
  const { ref, bind, hide, bubble } = useIconTip<HTMLButtonElement>(<><span>Jouer en ligne</span><span> · </span><span>{serversOnly ? serversTip : `Avec vos amis ou en public, par ${engineName(engine)}`}</span></>);
  if (!online || !isTauri() || game.dbId === undefined || game.missing || (!engine && !serversOnly)) return null;
  const open = () => {
    hide();
    // salon déjà ouvert pour ce jeu : on le remontre au lieu d'en créer un autre
    if (lobby && lobby.game.gameId === game.dbId && !serversOnly) useNetplay.setState({ shown: true });
    // sinon : entre amis, public ou privé, puis le salon s'ouvre
    else setChoosing(true);
  };
  return (
    <>
    <Button ref={ref} size="lg" aria-label="Jouer en ligne" className="!w-14 !flex-none !px-0" disabled={busy} {...bind} onClick={open}>
      <Icon name="friends" size="1.35em" />
      {bubble}
    </Button>
    {choosing && <OpenLobbyDialog game={game} serversOnly={serversOnly} onClose={() => setChoosing(false)} />}
    </>
  );
}
