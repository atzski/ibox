import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import { getPlatform } from "@/domain/platforms";
import { nextgenApi, useNextgen, type XboxDevice } from "@/services/nextgen";
import { useLauncher } from "@/services/launcher";
import { saved } from "@/services/saved";
import { sound } from "@/services/sound";
import { tr } from "@/i18n";
import { humanError } from "@/services/humanError";

/** Monté une fois (App.tsx) : tout lancement passe par `useLauncher.play`, qui demande l'avertissement. */
export function NextgenWarningHost() {
  const pending = useLauncher((s) => s.pendingWarning);
  if (!pending) return null;
  const { acceptWarning, cancelWarning } = useLauncher.getState();
  return <NextgenWarning platformId={pending.platformId} onAccept={acceptWarning} onClose={cancelWarning} />;
}

/**
 * Avertissement sobre, une seule fois par console : émulateur expérimental, code du jeu exécuté
 * sur le PC sans isolation, iBox ne fournit ni jeux ni clés ni logiciel système.
 */
export function NextgenWarning({ platformId, onAccept, onClose }: { platformId: string; onAccept: () => void; onClose: () => void }) {
  const name = getPlatform(platformId)?.name ?? platformId;
  const accept = onAccept;
  return (
    <Modal title={tr(`Avant votre premier jeu ${name}`)} onClose={onClose} width="34rem">
      <ul className="flex flex-col gap-3 text-[0.92rem] leading-relaxed font-semibold text-ink-soft">
        <li className="flex gap-2.5">
          <Icon name="alert" className="mt-1 shrink-0 text-peach-deep" />
          <span>L'émulateur est expérimental : bugs, lenteurs et plantages sont possibles.</span>
        </li>
        <li className="flex gap-2.5">
          <Icon name="alert" className="mt-1 shrink-0 text-peach-deep" />
          <span>Le code du jeu s'exécute directement sur ce PC, sans isolation : n'utilisez que vos propres copies.</span>
        </li>
        <li className="flex gap-2.5">
          <Icon name="alert" className="mt-1 shrink-0 text-peach-deep" />
          <span>iBox lit vos jeux, mais ne fournit ni jeux, ni clés, ni logiciel système.</span>
        </li>
      </ul>
      <div className="mt-6 flex justify-end gap-2.5">
        <Button variant="ghost" onClick={onClose}>
          Annuler
        </Button>
        <Button variant="primary" icon="play" autoFocusScreen onClick={accept}>
          J'ai compris, jouer
        </Button>
      </div>
    </Modal>
  );
}

/** « Se comporter comme une Series S / Series X » (XSEmu, par jeu, écrit dans son xcl.toml). */
export function XboxDeviceChoice({ gameId }: { gameId: number }) {
  const [device, setDevice] = useState<XboxDevice | null>(null);
  const [error, setError] = useState<string | null>(null);
  // la carte graphique est interrogée ici, hors du fil principal : le lancement (commande
  // synchrone) trouve ensuite le résultat déjà calculé
  useEffect(() => useNextgen.getState().loadGpu(), []);
  useEffect(() => {
    let live = true;
    void nextgenApi.xboxDevice(gameId).then((d) => live && setDevice(d), () => undefined);
    return () => {
      live = false;
    };
  }, [gameId]);
  if (!device) return null;
  const seriesS = device.seriesS ?? device.defaultSeriesS;
  const theme = getPlatform("xboxseries")?.theme;
  const pick = (s: boolean) => {
    if (s === seriesS) return;
    setError(null);
    void nextgenApi.setXboxDevice(gameId, s).then(
      () => {
        setDevice({ ...device, seriesS: s });
        saved();
      },
      (e) => {
        sound.play("error");
        setError(humanError(e));
      },
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-2 pl-2 text-[0.82rem] font-semibold text-ink-soft" data-nav-group="xbox-device">
      <span>Se comporter comme une</span>
      {[false, true].map((s) => (
        <button
          key={String(s)}
          data-focusable
          aria-pressed={s === seriesS}
          onClick={() => pick(s)}
          className={`ibox-focusable rounded-full px-2.5 py-0.5 font-bold [--ring-radius:999px] ${s === seriesS ? "" : "text-ink-soft hover:text-ink"}`}
          // pastille aux couleurs de la console, lisible en thème clair comme sombre
          style={s === seriesS ? { background: theme?.soft, color: theme?.deep } : undefined}
        >
          {s ? "Series S" : "Series X"}
        </button>
      ))}
      {device.seriesS == null && <span className="text-ink-faint">{device.defaultSeriesS ? "(conseillé pour votre carte graphique)" : "(par défaut)"}</span>}
      {error && <span className="text-peach-deep">{error}</span>}
    </div>
  );
}
