import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { relativeDay } from "@/domain/text";
import { formatSize, savesApi, type SyncChoice, type SyncOffer } from "@/services/extras";
import { conflictView } from "@/domain/saveConflict";
import { notifyState } from "@/services/notifications";
import { useLauncher } from "@/services/launcher";

const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

function When({ iso }: { iso: string | null }) {
  if (!iso) return null;
  // date dans le futur (horloge décalée) : « aujourd'hui » serait faux, la date complète est montrée
  if (Date.parse(iso) > Date.now() + 10 * 60_000) {
    return <span data-no-i18n>{new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>;
  }
  return (
    <>
      <span>{relativeDay(iso)}</span> <span data-no-i18n>{clock(iso)}</span>
    </>
  );
}

/**
 * Première copie de sauvegarde sans synchronisation : un seul conseil, pour retrouver ses
 * sauvegardes sur ses autres appareils (Paramètres › Bibliothèque).
 */
function useSyncTip() {
  useEffect(() => {
    let off: (() => void) | undefined;
    let alive = true;
    void savesApi
      .onChanged(() => {
        savesApi.syncStatus().then(
          (s) => {
            if (s.dir || s.drive.connected) return;
            notifyState("saves-sync-tip", "1", {
              icon: "cloud",
              tone: "info",
              title: "Sauvegarde copiée",
              body: "Retrouvez vos sauvegardes sur votre Steam Deck ou votre autre PC : activez la synchronisation dans Paramètres › Bibliothèque.",
              link: { kind: "settings", category: "library" },
            });
          },
          () => undefined,
        );
      })
      .then((f) => (alive ? (off = f) : f()));
    return () => {
      alive = false;
      off?.();
    };
  }, []);
}

/** Monté une fois dans l'application : question posée avant de jouer (services/launcher.ts). */
export function SaveSyncHost() {
  const pending = useLauncher((s) => s.pendingSync);
  useSyncTip();
  if (!pending) return null;
  return <SaveSyncPrompt key={pending.offer.remote.id} gameId={pending.gameId} title={pending.title} offer={pending.offer} />;
}

/** Une colonne : la sauvegarde d'un appareil (image du jeu, appareil, date, taille). */
function Side({ label, device, date, size, capture, newest, empty }: { label: string; device: string; date: string | null; size: number | null; capture: string | null; newest: boolean; empty?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-[0.75rem] font-extrabold tracking-wide text-ink-soft uppercase">
        <span>{label}</span>
        {newest && <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-[0.7rem] text-accent-text normal-case">La plus récente</span>}
      </p>
      <div className="grid aspect-video place-items-center overflow-hidden rounded-xl bg-cream-deep/70">
        {capture ? <img src={capture} alt="" className="h-full w-full object-cover" draggable={false} /> : <Icon name="image" className="text-[1.6rem] text-ink-soft/60" />}
      </div>
      <p className="truncate font-extrabold text-ink" data-no-i18n>
        {device}
      </p>
      {empty ? (
        <p className="text-[0.82rem] font-semibold text-ink-soft">Aucune sauvegarde pour l'instant</p>
      ) : (
        <p className="text-[0.82rem] font-semibold text-ink-soft">
          <When iso={date} />
          {size !== null && (
            <>
              {" · "}
              <span data-no-i18n>{formatSize(size)}</span>
            </>
          )}
        </p>
      )}
    </div>
  );
}

/**
 * Sauvegarde venue d'un autre appareil par le dossier de synchronisation (lot 2,
 * docs/SAUVEGARDES.md §5) : plus récente que celle d'ici, ou conflit (les deux ont changé, ou
 * la copie distante est datée du futur). Deux colonnes, cet appareil et l'autre ; trois choix en
 * conflit : garder celle-ci, prendre l'autre (celle d'ici part d'abord dans les copies « Avant
 * une restauration »), garder les deux (l'autre rangée dans l'historique). Rien n'est écrasé
 * sans copie. À la manette : le choix qui ne perd rien a le focus.
 */
export function SaveSyncPrompt({ gameId, title, offer }: { gameId: number; title: string; offer: SyncOffer }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { answerSync, cancelSync } = useLauncher.getState();
  const r = offer.remote;
  const shared = r.items.some((i) => i.shape !== "game");
  const v = conflictView(offer);
  const answer = async (choice: SyncChoice) => {
    setBusy(true);
    setError(null);
    try {
      await answerSync(choice);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const has = (c: SyncChoice) => v.choices.includes(c);

  return (
    <Modal title={v.conflict ? "Deux sauvegardes différentes" : "Sauvegarde plus récente"} subtitle={title} width="min(44rem, 100%)" locked={busy} onClose={cancelSync}>
      <p className="text-[0.92rem] font-semibold text-ink-soft">
        {offer.kind === "conflict"
          ? "Ce jeu a été sauvegardé ici et sur un autre appareil depuis votre dernière synchronisation. Choisissez celle avec laquelle jouer : rien n'est effacé."
          : v.conflict
            ? "Une sauvegarde de ce jeu vient d'un autre appareil. Choisissez celle avec laquelle jouer : rien n'est effacé."
            : "Une sauvegarde plus récente de ce jeu vient d'un autre appareil. Remettez-la pour reprendre où vous en étiez."}
      </p>
      {offer.clockAhead && (
        <p className="mt-3 flex gap-2 rounded-xl bg-peach/20 px-3 py-2 text-[0.88rem] font-bold text-peach-deep" role="alert">
          <Icon name="clock" className="mt-0.5 shrink-0" />
          L'autre copie est datée du futur : l'horloge d'un des deux appareils est sans doute décalée. Sa date ne dit donc pas laquelle est la plus récente. Vérifiez l'appareil et l'image avant de choisir.
        </p>
      )}
      <div className="mt-4 grid gap-4 rounded-2xl bg-cream-deep/40 p-3 sm:grid-cols-2" data-nav-group="save-conflict">
        <div className="flex flex-col gap-3">
          <Side
            label="Cet appareil"
            device={offer.device}
            date={offer.local?.modified ?? null}
            size={offer.local?.size ?? null}
            capture={offer.local?.capture ?? null}
            newest={v.newest === "local"}
            empty={!offer.local}
          />
          {has("keep") && (
            <Button className="w-full" disabled={busy} autoFocusScreen={v.focus === "keep"} onClick={() => void answer("keep")}>
              {v.conflict ? "Garder celle-ci" : "Jouer avec celle d'ici"}
            </Button>
          )}
        </div>
        <div className="flex flex-col gap-3">
          <Side label="Autre appareil" device={r.device} date={r.date} size={r.size} capture={offer.remoteCapture} newest={v.newest === "remote"} />
          {has("take") && (
            <Button className="w-full" icon="reset" variant={v.conflict ? "soft" : "primary"} disabled={busy} autoFocusScreen={v.focus === "take"} onClick={() => void answer("take")}>
              {v.conflict ? "Prendre l'autre" : "Remettre et jouer"}
            </Button>
          )}
        </div>
      </div>
      {has("take") && offer.local && (
        <p className="mt-2 text-[0.8rem] font-semibold text-ink-soft">Avant de prendre l'autre, celle d'ici est copiée (« Avant une restauration ») : vous pourrez la remettre depuis Sauvegardes.</p>
      )}
      {shared && (
        <p className="mt-3 flex gap-2 rounded-xl bg-peach/20 px-3 py-2 text-[0.88rem] font-bold text-peach-deep">
          <Icon name="alert" className="mt-0.5 shrink-0" />
          Carte mémoire partagée : remet aussi les sauvegardes des autres jeux de cette carte.
        </p>
      )}
      {!r.ready && (
        <p className="mt-3 text-[0.85rem] font-semibold text-ink-soft">
          iBox ne sait pas encore où ranger cette sauvegarde sur cet appareil : lancez le jeu une fois ici, puis elle vous sera reproposée.
        </p>
      )}
      {error && (
        <p className="mt-3 text-[0.85rem] font-bold text-peach-deep" data-no-i18n>
          {error}
        </p>
      )}
      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={cancelSync}>
          Annuler
        </Button>
        {has("both") && (
          <Button variant="primary" icon="copy" autoFocusScreen={v.focus === "both"} disabled={busy} onClick={() => void answer("both")}>
            Garder les deux
          </Button>
        )}
        {!r.ready && (
          <Button variant="primary" icon="play" autoFocusScreen disabled={busy} onClick={() => {
              cancelSync();
              void useLauncher.getState().play(gameId, title, true);
            }}
          >
            Jouer
          </Button>
        )}
      </div>
      {has("both") && <p className="mt-2 text-right text-[0.8rem] font-semibold text-ink-soft">Garder les deux : celle d'ici reste en place, l'autre est rangée dans les copies de ce jeu.</p>}
    </Modal>
  );
}
