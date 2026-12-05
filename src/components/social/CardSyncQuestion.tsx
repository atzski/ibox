import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { answerCardQuestion, useCardQuestion } from "@/services/social";

/**
 * Première connexion d'un appareil qui a déjà sa propre carte de joueur à un
 * compte qui en a une aussi : laquelle garder (`services/profileSync.ts`).
 */
export function CardSyncQuestion() {
  const account = useCardQuestion((s) => s.account);
  if (account === null) return null;
  return (
    <Modal title="Carte de joueur" subtitle={account} width="30rem" layer={95} onClose={() => useCardQuestion.setState({ account: null })}>
      <p className="text-ink">Ce compte a déjà une carte de joueur, faite sur un autre appareil.</p>
      <p className="mt-2 text-sm text-ink-soft">La carte gardée devient celle du compte sur tous vos appareils.</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button onClick={() => void answerCardQuestion(false)}>Garder celle-ci</Button>
        <Button variant="primary" autoFocus onClick={() => void answerCardQuestion(true)}>Reprendre celle du compte</Button>
      </div>
    </Modal>
  );
}
