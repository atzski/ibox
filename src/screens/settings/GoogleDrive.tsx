import { useEffect, useRef, useState } from "react";
import { savesApi, type SyncStatus } from "@/services/extras";
import { Button } from "@/components/ui/Button";
import { relativeDay } from "@/domain/text";
import { Row } from "./ui";

/**
 * Connexion à Google Drive (sauvegardes de jeu, src-tauri/src/saves/drive.rs) : se connecter,
 * synchroniser, se déconnecter, dernière synchronisation. La même ligne dans Vous › Services
 * connectés et dans Système › Stockage et sauvegardes. Absente hors de l'application (aperçu web).
 * `onChange` : appelé après chaque action, pour que la page qui l'accueille relise ses réglages.
 */
export function GoogleDriveRow({ onChange }: { onChange?: () => void }) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [busy, setBusy] = useState<"connect" | "sync" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);
  useEffect(() => {
    savesApi.syncStatus().then(setStatus, () => setStatus(null));
    // première synchronisation finie en arrière-plan : état à jour
    let off: (() => void) | undefined;
    let alive = true;
    void savesApi
      .onDrive(() => savesApi.syncStatus().then(setStatus, () => undefined))
      .then((f) => (alive ? (off = f) : f()), () => undefined);
    return () => {
      alive = false;
      off?.();
    };
  }, []);
  if (!status) return null;
  const drive = status.drive;
  const act = async (kind: "connect" | "sync" | "disconnect") => {
    setError(null);
    cancelled.current = false;
    if (kind !== "disconnect") setBusy(kind);
    try {
      setStatus(await (kind === "connect" ? savesApi.driveConnect() : kind === "sync" ? savesApi.driveSync() : savesApi.driveDisconnect()));
    } catch (e) {
      if (!cancelled.current) setError(e instanceof Error ? e.message : String(e));
      savesApi.syncStatus().then(setStatus, () => undefined);
    } finally {
      setBusy(null);
      onChange?.();
    }
  };
  return (
    <>
      <Row
        label="Google Drive"
        note="iBox range ses copies dans un dossier caché de votre Google Drive, propre à iBox : il ne voit rien d'autre de votre Drive. Connectez le même compte Google dans iBox sur vos autres appareils ; la sauvegarde la plus récente vous est proposée avant de lancer le jeu."
      >
        <div className="flex flex-wrap items-center justify-end gap-2">
          {!drive?.available ? (
            <span className="text-[0.82rem] font-bold text-ink-soft">Pas disponible dans cette version d'iBox</span>
          ) : busy === "connect" ? (
            <>
              <span className="text-[0.82rem] font-bold text-ink-soft">Terminez la connexion dans votre navigateur…</span>
              <Button
                variant="ghost"
                icon="x"
                onClick={() => {
                  cancelled.current = true;
                  void savesApi.driveCancel();
                }}
              >
                Annuler
              </Button>
            </>
          ) : drive.connected ? (
            <>
              <Button icon="reset" disabled={busy !== null} onClick={() => void act("sync")}>
                {busy === "sync" ? "Synchronisation…" : "Synchroniser"}
              </Button>
              <Button variant="ghost" icon="x" disabled={busy !== null} onClick={() => void act("disconnect")}>
                Déconnecter
              </Button>
            </>
          ) : (
            <Button icon="globe" onClick={() => void act("connect")}>
              Se connecter à Google Drive
            </Button>
          )}
        </div>
      </Row>
      {drive?.connected && (
        <p className="px-1 text-[0.82rem] font-semibold text-ink-soft">
          {drive.lastSync ? (
            <>
              <span>Dernière synchronisation :</span> <span>{relativeDay(drive.lastSync)}</span>{" "}
              <span data-no-i18n>{new Date(drive.lastSync).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>
            </>
          ) : (
            "Pas encore synchronisé"
          )}
        </p>
      )}
      {(error || (drive?.connected && drive.error)) && (
        <p className="px-1 text-[0.85rem] font-bold text-peach-deep" data-no-i18n>
          {error ?? drive.error}
        </p>
      )}
    </>
  );
}
