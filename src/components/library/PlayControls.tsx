import { useSettings } from "@/services/settings";
import { launchState, pcApi, sourceInfo } from "@/services/pc";
import { useEffect, useState } from "react";
import { usePlatform } from "@/services/platform";
import { useAndroidEmulators } from "@/services/androidEmulators";
import { sound } from "@/services/sound";
import type { Game } from "@/domain/types";
import { useLauncher, launcherApi } from "@/services/launcher";
import { useLibrary } from "@/services/library";
import { useNav } from "@/app/navigation";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { useIconTip } from "@/components/ui/IconBar";
import { ChooseEmulatorModal } from "./EmulatorsPanel";
import { RemotePlayGameDialog } from "@/components/remoteplay/RemotePlayOnline";
import { NetplayButton } from "@/components/netplay/NetplayButton";
import { isTauri } from "@/services/native";
import { consoleInfo } from "@/domain/platformCatalog";
import { useCapability } from "@/services/capabilities";
import { RecommendBadge, useCurrentCompat, useRecommendation } from "./Recommend";
import { XboxDeviceChoice } from "./NextgenNotes";
import { humanError } from "@/services/humanError";
import { AndroidEmulatorChooser } from "@/components/android/AndroidConsolesPanel";

/**
 * « Remote Play » : inviter un ami iNetbox sur ce jeu, sans passer par les paramètres. Touche ronde
 * à côté de « Jouer » (comme le favori), son nom dans une bulle au survol : Jouer, Remote Play et
 * favori tiennent sur une seule rangée.
 */
export function RemotePlayButton({ game, onLaunch }: { game: Game; onLaunch?: () => void }) {
  const [open, setOpen] = useState(false);
  // inviter demande d'héberger la partie : sans hôte (Android, Steam Deck), pas de bouton
  const remotePlay = useCapability("remotePlayHost");
  const { ref, bind, hide, bubble } = useIconTip<HTMLButtonElement>(<><span>Remote Play</span><span> · </span><span>Jouer à distance avec un ami</span></>);
  if (!isTauri() || game.dbId === undefined || !remotePlay) return null;
  return (
    <>
      <Button ref={ref} size="lg" aria-label="Remote Play" className="!w-14 !flex-none !px-0" {...bind} onClick={() => { hide(); setOpen(true); }}>
        <Icon name="globe" size="1.35em" />
        {bubble}
      </Button>
      {open && <RemotePlayGameDialog gameTitle={game.title} onLaunch={onLaunch} onClose={() => setOpen(false)} />}
    </>
  );
}

/** État du bouton « Jouer » d'un jeu, avec la raison quand il est indisponible. */
export function usePlayState(game: Game) {
  const { emulators, platformMap, phase, current } = useLauncher();
  // Android : émulateur Android choisi pour la console (services/androidEmulators.ts)
  const android = usePlatform((p) => !!p.android);
  const consoleEmulator = useAndroidEmulators((s) => s.effective[game.platformId] ?? null);
  // émulateur choisi pour ce jeu (fiche du jeu), sinon celui de la console
  const ownEmulator = useAndroidEmulators((s) => (game.dbId !== undefined ? s.games[String(game.dbId)] : undefined) ?? null);
  const androidEmulator = consoleEmulator ? (ownEmulator ?? consoleEmulator) : null;
  const androidLoaded = useAndroidEmulators((s) => s.loaded);
  useEffect(() => {
    if (android && !androidLoaded) void useAndroidEmulators.getState().load();
  }, [android, androidLoaded]);
  const emulatorId = game.emulatorId ?? platformMap[game.platformId] ?? null;
  const emulator = emulators.find((e) => e.id === emulatorId) ?? null;
  const busy = phase === "animating" || phase === "starting" || phase === "running";
  const thisOne = current?.gameId === game.dbId;
  let reason: string | null = null;
  if (game.dbId === undefined) reason = "Jeu de démonstration";
  else if (game.missing) reason = "Fichier introuvable";
  else if (busy && !thisOne) reason = "Un jeu est déjà en cours";
  if (android) {
    return { emulator: androidEmulator ? { name: androidEmulator } : null, emulatorId: null, reason, busy, thisOne, configured: !!androidEmulator, perGame: !!ownEmulator && !!consoleEmulator };
  }
  return { emulator, emulatorId, reason, busy, thisOne, configured: !!emulator, perGame: game.emulatorId != null };
}

/**
 * « Installer » : la boutique ouvre sa propre fenêtre d'installation (iBox ne
 * télécharge rien). Au retour dans iBox, la bibliothèque est relue.
 */
export function InstallButton({
  installId,
  source,
  size = "lg",
  variant = "primary",
}: {
  installId: number;
  source: string;
  size?: "md" | "lg";
  variant?: "primary" | "secondary";
}) {
  const [state, setState] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const install = async () => {
    try {
      const by = await pcApi.install(installId);
      sound.play("open");
      setState({ tone: "ok", text: `${by} s'ouvre : l'installation se fait dans ${by}. iBox se met à jour à votre retour.` });
    } catch (e) {
      sound.play("error");
      setState({ tone: "error", text: humanError(e) });
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <Button variant={variant === "primary" ? "primary" : "soft"} size={size} icon="download" autoFocusScreen={variant === "primary"} onClick={() => void install()}>
        {size === "lg" ? "Installer" : `Installer via ${sourceInfo(source).short}`}
      </Button>
      {state && (
        <span className={`max-w-[22rem] pl-2 text-[0.78rem] font-bold ${state.tone === "ok" ? "text-[var(--accent-deep)]" : "text-peach-deep"}`}>
          {state.text}
        </span>
      )}
    </div>
  );
}

/**
 * Bouton « Jouer » et choix de l'émulateur de ce jeu.
 * `beforeLaunch` permet à la fiche de refermer le boîtier 3D pendant l'animation.
 */
export function PlayControls({ game, beforeLaunch, row }: { game: Game; beforeLaunch?: () => void; /** Jouer et Remote Play côte à côte (fiche PC). */ row?: boolean }) {
  const play = useLauncher((s) => s.play);
  const load = useLauncher((s) => s.load);
  const emulators = useLauncher((s) => s.emulators);
  const platformMap = useLauncher((s) => s.platformMap);
  const reload = useLibrary((s) => s.reload);
  const go = useNav((s) => s.go);
  const { emulator, reason, busy, thisOne, configured, perGame } = usePlayState(game);
  const [choosing, setChoosing] = useState(false);
  const managedEmulator = emulators.find((e) => e.id === (game.emulatorId ?? platformMap[game.platformId])) ?? null;
  const rec = useRecommendation(game, managedEmulator, perGame);
  const compat = useCurrentCompat(game, managedEmulator);
  // Android : pas d'installation d'émulateur pour PC, l'émulateur se choisit dans Paramètres › Consoles
  const pcEmulators = useCapability("pcEmulators");
  const android = usePlatform((p) => !!p.android);
  const installable = (pcEmulators || android) && !!consoleInfo(game.platformId)?.recommended;
  const consoleEmu = emulators.find((e) => e.id === platformMap[game.platformId]);
  // jeu Steam installé : mise à jour en attente ? (relu à l'ouverture de la fiche)
  const steamApp = game.platformId === "pc" ? launchState(game).install : null;
  const steamAppId = steamApp?.source === "steam" && steamApp.installed ? steamApp.externalId : null;
  const [updatePending, setUpdatePending] = useState(false);
  useEffect(() => {
    setUpdatePending(false);
    if (!steamAppId) return;
    let live = true;
    void pcApi.steamUpdatePending(steamAppId).then((v) => live && setUpdatePending(v), () => undefined);
    return () => { live = false; };
  }, [steamAppId]);

  const launch = () => {
    beforeLaunch?.();
    void play(game.dbId!, game.title);
  };

  // Application Android : ouverte par Android, sans émulateur
  if (game.platformId === "android") {
    const why = game.missing ? "Application désinstallée" : reason;
    return (
      <div className={row ? "flex flex-wrap items-start gap-3" : "flex flex-col gap-2"}>
        {why ? (
          <Button variant="primary" size="lg" icon="play" disabled title={why}>
            {why}
          </Button>
        ) : (
          <Button variant="primary" size="lg" icon="play" autoFocusScreen={!busy} disabled={busy} onClick={launch}>
            {thisOne && busy ? "En cours…" : "Jouer"}
          </Button>
        )}
      </div>
    );
  }

  // Jeu PC : lancé par sa propre méthode (exécutable, boutique), sans émulateur
  if (game.platformId === "pc") {
    const { install, action, reason: pcReason } = launchState(game);
    const why = (action === "install" && reason === "Un jeu est déjà en cours" ? null : reason) ?? pcReason;
    // Steam a une mise à jour en attente : « Mettre à jour » à la place de « Jouer » (Steam la
    // fait au lancement, puis lance le jeu)
    const update = updatePending && action === "play" && install?.source === "steam";
    return (
      // Jouer en grand, Remote Play à côté (même rangée que les consoles)
      <div className={row ? "flex flex-wrap items-start gap-3" : "flex flex-wrap items-start gap-2 [&>*:first-child]:flex-1"}>
        {why ? (
          <Button variant="primary" size="lg" icon={action === "install" ? "download" : "play"} disabled title={why}>
            {why}
          </Button>
        ) : action === "install" && install ? (
          <InstallButton installId={install.id} source={install.source} />
        ) : (
          <Button variant="primary" size="lg" icon={update ? "download" : "play"} autoFocusScreen={!busy} disabled={busy} onClick={launch} title={update ? "Steam a une mise à jour pour ce jeu : elle se fait au lancement" : undefined}>
            {thisOne && busy ? "En cours…" : install?.source === "rsi" ? "Ouvrir RSI Launcher" : update ? "Mettre à jour" : "Jouer"}
          </Button>
        )}
        {action !== "install" && <RemotePlayButton game={game} onLaunch={why ? undefined : launch} />}
        {/* magasin du jeu : un simple lien, dans le client de la boutique */}
        {install?.source === "steam" && (
          // sur sa propre ligne, aligné sur le bord gauche du bouton Jouer
          <div className="basis-full">
            <button
              data-focusable
              onClick={() => { sound.play("select"); void pcApi.openStore(install.id).catch(() => undefined); }}
              className="ibox-focusable -ml-1 rounded-full px-1 py-0.5 text-left text-[0.82rem] font-bold text-accent-text underline-offset-2 hover:underline [--ring-radius:999px]"
            >
              Voir dans le magasin Steam
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {/* Jouer en grand, Remote Play à côté : les deux façons de lancer le jeu */}
      {/* passe à la ligne s'il manque de place : « Installer l'émulateur » est plus long que « Jouer »,
          et Remote Play débordait sous l'étoile du favori */}
      <div className="flex flex-wrap items-start gap-2 [&>*:first-child]:flex-1">
      {reason ? (
        <Button variant="primary" size="lg" icon="play" disabled title={reason}>
          {reason}
        </Button>
      ) : !configured ? (
        // parcours iBox Platforms : la fiche de la console propose l'émulateur recommandé (l'explication
        // en bulle : la ligne « Aucun émulateur… Changer » dessous dit déjà où on en est)
        <div className="flex flex-col gap-1.5">
          <Button
            variant="primary"
            size="lg"
            icon={installable ? "download" : "gear"}
            title={installable ? "Votre jeu est presque prêt : installez l'émulateur recommandé pour cette console." : undefined}
            autoFocusScreen
            onClick={() => go(consoleInfo(game.platformId) && (pcEmulators || android) ? { name: "platform", platformId: game.platformId } : { name: "settings", category: "consoles" as const })}
          >
            {installable ? "Installer l'émulateur" : "Configurer un émulateur"}
          </Button>
        </div>
      ) : (
        // sélection de départ de la fiche : un second appui sur A lance le jeu
        <Button variant="primary" size="lg" icon="play" autoFocusScreen={!busy} disabled={busy} onClick={launch}>
          {thisOne && busy ? "En cours…" : "Jouer"}
        </Button>
      )}
      <RemotePlayButton game={game} onLaunch={reason || !configured ? undefined : launch} />
      {/* Online Multiplayer : jeux lancés par RetroArch seulement */}
      <NetplayButton game={game} emulator={emulator && "profileId" in emulator ? emulator : null} />
      </div>
      {game.dbId !== undefined && (
        <div className="flex items-center gap-2 pl-2 text-[0.82rem] font-semibold text-ink-soft">
          {emulator ? (
            <span>
              avec <span className="font-bold text-ink">{emulator.name}</span>
              {perGame ? " (choisi pour ce jeu)" : ""}
              {/* état de compatibilité de l'émulateur actuel, quand sa liste le connaît */}
              {compat && <span className="text-ink-faint"> · {compat}</span>}
            </span>
          ) : (
            <span>Aucun émulateur pour cette console</span>
          )}
          {rec && <RecommendBadge game={game} rec={rec} />}
          <button
            data-focusable
            // Android : choix pour ce jeu parmi les émulateurs installés (AndroidEmulatorChooser) ;
            // aucun d'installé : la fiche de la console dans iBox Platforms
            onClick={() => (android && !emulator && consoleInfo(game.platformId) ? go({ name: "platform", platformId: game.platformId }) : setChoosing(true))}
            className="ibox-focusable rounded-full px-2 py-0.5 font-bold text-accent-text underline-offset-2 hover:underline [--ring-radius:999px]"
          >
            Changer
          </button>
        </div>
      )}
      {game.platformId === "xboxseries" && managedEmulator?.profileId === "xsemu" && game.dbId !== undefined && <XboxDeviceChoice gameId={game.dbId} />}
      {choosing && android && game.dbId !== undefined && (
        <AndroidEmulatorChooser
          platform={game.platformId}
          game={{ id: game.dbId, title: game.title }}
          onClose={() => setChoosing(false)}
          onChanged={() => void useAndroidEmulators.getState().load()}
        />
      )}
      {choosing && !android && game.dbId !== undefined && (
        <ChooseEmulatorModal
          title="Émulateur de ce jeu"
          platform={game.platformId}
          emulators={emulators}
          alternatives={useSettings.getState().emulatorAlternatives?.[game.platformId]}
          value={game.emulatorId ?? null}
          noneLabel={consoleEmu ? `Celui de la console (${consoleEmu.name})` : "Celui de la console"}
          onClose={() => setChoosing(false)}
          onChoose={(id) => {
            void launcherApi
              .setGame(game.dbId!, id)
              .then(() => Promise.all([reload(), load()]));
          }}
        />
      )}
    </div>
  );
}
