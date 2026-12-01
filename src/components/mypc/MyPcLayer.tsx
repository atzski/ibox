import { useEffect } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { GuestView } from "@/components/remoteplay/RemotePlayOnline";
import { attachMyPc, leavePc, myPcApi, myPcBackend, useMyPc } from "@/services/myPc";
import { useLauncher } from "@/services/launcher";
import { useLibrary } from "@/services/library";
import { sound } from "@/services/sound";
import { notify } from "@/services/notifications";
import { tr } from "@/i18n";

/**
 * Couche globale « Depuis mon PC » de la fenêtre principale : sur le PC, la demande d'appairage
 * à accepter et le lancement du jeu choisi depuis l'appareil ; sur l'appareil, la partie en
 * plein écran (même vue que Remote Play, signalisation par le réseau local).
 */
export function MyPcLayer() {
  const prompt = useMyPc((s) => s.prompt);
  const join = useMyPc((s) => s.join);
  const ended = useMyPc((s) => s.ended);

  useEffect(
    () =>
      attachMyPc(
        (gameId) => {
          // le jeu choisi sur l'appareil se lance ici comme avec le bouton Jouer
          const game = useLibrary.getState().games.find((g) => g.dbId === gameId);
          void useLauncher.getState().play(gameId, game?.title ?? "");
        },
        // appareil du même compte iNetbox : autorisé sans code, mais jamais en silence
        (device) => notify({ title: tr("Depuis mon PC"), body: tr(`${device} peut maintenant jouer sur ce PC (même compte iNetbox).`), icon: "gamepad", tone: "info" }),
      ),
    [],
  );

  useEffect(() => {
    if (prompt) sound.play("open");
  }, [prompt]);

  const decide = (accept: boolean) => {
    if (!prompt) return;
    void myPcApi.pairDecide(prompt.id, accept).catch(() => undefined);
    useMyPc.setState({ prompt: null });
  };

  return (
    <>
      {prompt && (
        <Modal title={tr(`${prompt.device} veut jouer sur ce PC`)} onClose={() => decide(false)} width="32rem">
          <p className="text-[0.95rem] font-semibold text-ink-soft">Vérifiez que l'appareil affiche exactement ce code :</p>
          <p data-no-i18n className="my-5 text-center font-mono text-[2.6rem] font-extrabold tracking-[0.18em] text-ink">
            {prompt.code}
          </p>
          <p className="mb-4 text-[0.86rem] font-semibold text-ink-soft">
            Une fois autorisé, cet appareil pourra utiliser ce PC comme si vous étiez devant : clavier, souris et manette. Vous pourrez le retirer à tout moment dans Consoles › PC.
          </p>
          <div className="flex justify-end gap-2.5">
            <Button icon="close" onClick={() => decide(false)}>
              Refuser
            </Button>
            <Button variant="primary" icon="check" autoFocusScreen onClick={() => decide(true)}>
              Le code est le même : autoriser
            </Button>
          </div>
        </Modal>
      )}
      {join && <GuestView join={join} onLeave={leavePc} backend={myPcBackend} endedReason={ended} />}
    </>
  );
}
