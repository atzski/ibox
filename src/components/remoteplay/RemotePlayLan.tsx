import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import { notify } from "@/services/notifications";
import { useCapability } from "@/services/capabilities";
import { tr } from "@/i18n";
import {
  attachRemotePlayLan,
  cancelJoin,
  confirmJoin,
  lanApi,
  lanBackend,
  leaveLan,
  requestJoin,
  useRemotePlayLan,
  type LanHost,
  type LanRequest,
  type LanState,
} from "@/services/remotePlayLan";
import type { GuestProfile } from "@/services/remotePlay";
import { GuestView } from "./RemotePlayOnline";

/**
 * Remote Play en réseau local (docs/REMOTE-PLAY.md §18). Hôte (Windows) : « Sur ce réseau » dans la
 * fenêtre Remote Play de la fiche d'un jeu, et la demande à accepter devant le PC. Appareil
 * (Windows, Linux, Android) : les parties ouvertes du réseau dans Paramètres › Remote Play, le code
 * à comparer, puis la vue de jeu.
 */

const PROFILE_LABEL: Record<GuestProfile, string> = { spectator: "Spectateur", player: "Joueur", collaborator: "Collaborateur" };
const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : String((e as { message?: string })?.message ?? e));

/** Carte de l'hôte : partie ouverte ou fermée aux appareils du réseau local. */
export function LanOpenCard({ onOpen }: { onOpen: () => void }) {
  const state = useRemotePlayLan((s) => s.state);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    lanApi.state().then((st) => useRemotePlayLan.setState({ state: st }), () => undefined);
  }, []);
  const close = () => {
    setBusy(true);
    lanApi
      .close()
      .then((st) => useRemotePlayLan.setState({ state: st }), () => undefined)
      .finally(() => setBusy(false));
  };
  return <LanCardView state={state} busy={busy} onOpen={onOpen} onClose={close} />;
}

/** Vue de la carte (sans état natif : aussi pour les tests). */
export function LanCardView({ state, busy, onOpen, onClose }: { state: LanState | null; busy: boolean; onOpen: () => void; onClose: () => void }) {
  const open = !!state?.open;
  return (
    <div className="space-y-2 rounded-2xl bg-cream-deep p-3">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#14A38B] text-white shadow-sm">
          <Icon name="home" size="1.3rem" className="text-white" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-bold text-ink">Sur ce réseau</p>
          <p className="text-[0.8rem] font-semibold text-ink-soft">
            {open && state?.profile
              ? tr(`Ouverte · ${tr(PROFILE_LABEL[state.profile])} · ${state.source ?? tr("Écran")}`)
              : "Une console, un Steam Deck ou un autre PC de la maison rejoint la partie, sans compte ni Internet."}
          </p>
        </div>
        {open ? (
          <Button icon="close" disabled={busy} onClick={onClose}>
            Fermer
          </Button>
        ) : (
          <Button variant="primary" icon="chevronRight" onClick={onOpen}>
            Ouvrir
          </Button>
        )}
      </div>
      {open && (
        <p className="text-[0.78rem] font-semibold text-ink-soft">
          Sur l'appareil : Paramètres › Remote Play › Sur ce réseau. Vous acceptez chaque demande ici, après avoir comparé le code.
          {state?.address && (
            <>
              {" "}
              {tr("Adresse si la recherche échoue :")} <b data-no-i18n className="font-mono text-ink">{state.address}</b>
            </>
          )}
        </p>
      )}
    </div>
  );
}

/** Appareil : parties ouvertes sur le réseau local, recherchées toutes les 4 s tant que la liste est visible. */
export function LanHosts() {
  const [hosts, setHosts] = useState<LanHost[] | null>(null);
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const error = useRemotePlayLan((s) => s.error);
  const inSession = useRemotePlayLan((s) => !!s.join || !!s.request);

  useEffect(() => {
    let alive = true;
    let timer = 0;
    const look = () =>
      lanApi.discover().then(
        (h) => {
          if (!alive) return;
          setHosts(h);
          timer = window.setTimeout(look, 4000);
        },
        () => alive && (timer = window.setTimeout(look, 4000)),
      );
    void look();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, []);

  const join = (addr: string, watch: boolean) => {
    setBusy(addr);
    requestJoin(addr, watch)
      .catch(() => undefined)
      .finally(() => setBusy(null));
  };

  return (
    <div className="space-y-3">
      {hosts === null ? (
        <p className="text-[0.85rem] font-semibold text-ink-soft">Recherche des parties ouvertes…</p>
      ) : hosts.length === 0 ? (
        <p className="text-[0.85rem] font-semibold text-ink-soft">
          Aucune partie ouverte sur ce réseau. Sur le PC : fiche du jeu › Remote Play › Sur ce réseau › Ouvrir.
        </p>
      ) : (
        <div className="grid gap-2">
          {hosts.map((h) => (
            <div key={h.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-cream-deep p-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#14A38B] text-white">
                <Icon name="tv" size="1.25rem" className="text-white" />
              </span>
              <span className="min-w-0 flex-1">
                <span data-no-i18n className="block truncate font-bold text-ink">
                  {h.name}
                </span>
                <span className="block truncate text-[0.8rem] font-semibold text-ink-soft">
                  {h.game ? <span data-no-i18n>{h.game}</span> : tr("Écran partagé")}
                  {" · "}
                  {h.seats > 0 ? (h.seats === 1 ? tr("1 place") : tr(`${h.seats} places`)) : tr("Complète")}
                </span>
              </span>
              <span className="flex shrink-0 gap-2">
                {h.mode === "play" && (
                  <Button variant="primary" icon="gamepad" disabled={!!busy || inSession || h.seats === 0} onClick={() => join(h.addr, false)}>
                    {busy === h.addr ? "Connexion…" : "Rejoindre"}
                  </Button>
                )}
                <Button icon="eye" disabled={!!busy || inSession || h.seats === 0} onClick={() => join(h.addr, true)}>
                  Regarder
                </Button>
              </span>
            </div>
          ))}
        </div>
      )}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (manual.trim()) join(manual.trim(), false);
        }}
      >
        <input
          data-focusable
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          placeholder={tr("Adresse IP du PC (ex. 192.168.1.20)")}
          className="ibox-focusable min-w-0 flex-1 rounded-xl bg-white px-3 py-2 text-ink"
          inputMode="decimal"
        />
        <Button type="submit" disabled={!manual.trim() || !!busy || inSession}>
          Rejoindre
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-[0.85rem] font-semibold text-peach-deep">
          {error}
        </p>
      )}
    </div>
  );
}

/** Couche globale : demande à accepter (hôte), code à comparer et vue de jeu (appareil). */
export function RemotePlayLanLayer() {
  const prompt = useRemotePlayLan((s) => s.prompt);
  const request = useRemotePlayLan((s) => s.request);
  const join = useRemotePlayLan((s) => s.join);
  const ended = useRemotePlayLan((s) => s.ended);
  const host = useCapability("remotePlayHost");

  useEffect(() => attachRemotePlayLan(), []);

  const decide = (accept: boolean) => {
    if (!prompt) return;
    void lanApi.decide(prompt.id, accept).catch(() => undefined);
    useRemotePlayLan.setState({ prompt: null });
    if (accept) notify({ title: "Remote Play", body: tr(`${prompt.device} rejoint la partie.`), icon: "remote", tone: "info" });
  };

  return (
    <>
      {host && prompt && (
        <Modal title={tr(`${prompt.device} veut rejoindre la partie`)} subtitle={tr("Remote Play · sur ce réseau")} layer={96} onClose={() => decide(false)} width="32rem">
          <p className="text-[0.95rem] font-semibold text-ink-soft">Vérifiez que l'appareil affiche exactement ce code :</p>
          <p data-no-i18n className="my-5 text-center font-mono text-[2.6rem] font-extrabold tracking-[0.18em] text-ink">
            {prompt.code}
          </p>
          <p className="mb-4 text-[0.86rem] font-semibold text-ink-soft">
            {prompt.watch
              ? "Il regardera votre écran partagé, sans aucune commande."
              : "Il jouera avec sa manette, avec les droits choisis à l'ouverture. Vous pouvez tout arrêter à tout moment."}
          </p>
          <div className="flex justify-end gap-2.5">
            <Button icon="close" onClick={() => decide(false)}>
              Refuser
            </Button>
            <Button variant="primary" icon="check" autoFocusScreen onClick={() => decide(true)}>
              Le code est le même : accepter
            </Button>
          </div>
        </Modal>
      )}
      {request && !join && (
        <Modal title={tr(`Rejoindre ${request.hostName}`)} subtitle={tr("Remote Play · sur ce réseau")} layer={96} onClose={cancelJoin} width="30rem">
          <JoinCodeView request={request} />
        </Modal>
      )}
      {join && <GuestView join={join} onLeave={leaveLan} backend={lanBackend} endedReason={ended} />}
    </>
  );
}

/** Code à comparer sur l'appareil, puis attente de l'accord du PC. */
export function JoinCodeView({ request }: { request: LanRequest }) {
  return (
    <>
      <p className="text-[0.95rem] font-semibold text-ink-soft">
        {request.stage === "compare" ? "Le PC affiche un code. Est-ce exactement celui-ci ?" : tr(`En attente de l'accord sur ${request.hostName}…`)}
      </p>
      <p data-no-i18n className="my-5 text-center font-mono text-[2.6rem] font-extrabold tracking-[0.18em] text-ink">
        {request.code}
      </p>
      <div className="flex justify-end gap-2.5">
        {request.stage === "compare" ? (
          <>
            <Button icon="close" onClick={() => void confirmJoin(false)}>
              Il est différent
            </Button>
            <Button variant="primary" icon="check" autoFocusScreen onClick={() => void confirmJoin(true).catch((e) => useRemotePlayLan.setState({ error: errText(e) }))}>
              Le code est le même
            </Button>
          </>
        ) : (
          <Button icon="close" autoFocusScreen onClick={cancelJoin}>
            Annuler
          </Button>
        )}
      </div>
    </>
  );
}
