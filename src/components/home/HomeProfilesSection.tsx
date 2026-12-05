/**
 * Profils d'accueil, en tête de la fenêtre « Profils » de la personnalisation (avec l'export et
 * l'import, HomeShareDialog.tsx) : les accueils gardés par iBox (le sien, ceux importés d'autres
 * joueurs), pour passer de l'un à l'autre ou en supprimer (services/homeProfiles.ts).
 */
import { useEffect, useState } from "react";
import { tr } from "@/i18n";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { deleteProfile, listProfiles, sameFile, saveProfile, switchProfile, type HomeProfile } from "@/services/homeProfiles";
import type { HomeLayout } from "@/services/homeTiles";
import { humanError } from "@/services/humanError";
import { saved } from "@/services/saved";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";

export function HomeProfilesSection({ layout, onReplaced, onBusy }: {
  /** l'accueil à l'écran (brouillon de la personnalisation compris) */
  layout: HomeLayout;
  /** l'accueil vient d'être remplacé par un autre profil */
  onReplaced: () => void;
  /** une action est en cours : la fenêtre ne se ferme pas */
  onBusy: (busy: boolean) => void;
}) {
  const active = useSettings((s) => s.homeProfileActive);
  const [profiles, setProfiles] = useState<HomeProfile[] | null>(null);
  const [name, setName] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const reload = () => listProfiles().then(setProfiles, (e) => { setProfiles([]); setError(humanError(e)); });
  useEffect(() => { void reload(); }, []);

  /** Une action à la fois ; son erreur s'affiche sous la liste. */
  const run = async (what: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    onBusy(true);
    setError("");
    try { await work(); }
    catch (e) { sound.play("error"); setError(humanError(e)); }
    finally { setBusy(null); onBusy(false); }
  };

  return (
    <section>
      <h3 className="font-display text-[1.05rem] font-semibold text-ink">Mes profils</h3>
      <p className="mt-1 text-[0.88rem] font-semibold text-ink-soft">
        iBox garde ici vos accueils : le vôtre et ceux que vous importez. Passez de l'un à l'autre en un clic : l'accueil que vous quittez est enregistré avec ses modifications.
      </p>
      <div className="mt-3 flex flex-col gap-2">
        {profiles === null && <p className="text-[0.9rem] font-semibold text-ink-soft">Chargement…</p>}
        {profiles?.length === 0 && (
          <p className="rounded-2xl bg-cream-deep px-4 py-3 text-[0.88rem] font-semibold text-ink-soft">Aucun profil pour l'instant. Enregistrez votre accueil ci-dessous, ou importez celui d'un autre joueur : il sera gardé ici.</p>
        )}
        {profiles?.map((p) => {
          const current = sameFile(p.path, active);
          if (removing === p.path) {
            return (
              <div key={p.path} className="flex items-center gap-2 rounded-2xl bg-cream-deep py-2 pr-2 pl-4">
                <p className="min-w-0 flex-1 text-[0.88rem] font-bold text-ink">Supprimer ce profil ? L'accueil affiché ne change pas.</p>
                <Button size="md" variant="ghost" autoFocusScreen disabled={!!busy} onClick={() => setRemoving(null)}>Annuler</Button>
                <Button size="md" variant="primary" tone="red" icon="trash" disabled={!!busy} cue={null}
                  onClick={() => void run("delete", async () => { await deleteProfile(p); setRemoving(null); saved("Profil supprimé"); await reload(); })}>
                  Supprimer
                </Button>
              </div>
            );
          }
          return (
            <div key={p.path} className="flex items-center gap-3 rounded-2xl bg-cream-deep py-2 pr-2 pl-4">
              <Icon name={current ? "check" : "home"} size="1.1rem" className={current ? "text-mint-deep" : "text-ink-soft"} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-[1rem] font-semibold text-ink" data-no-i18n>{p.name}</div>
                <div className="truncate text-[0.8rem] font-semibold text-ink-soft">
                  {current ? "Accueil affiché" : p.author ? `Partagé par ${p.author}` : "Accueil gardé"}
                </div>
              </div>
              <Button size="md" variant={current ? "ghost" : "primary"} disabled={current || !!busy} cue={null}
                onClick={() => void run(p.path, async () => { await switchProfile(p, layout); saved("Profil d'accueil appliqué"); onReplaced(); })}>
                {busy === p.path ? "Changement…" : current ? "Affiché" : "Utiliser"}
              </Button>
              <Button size="md" variant="ghost" icon="trash" aria-label={tr("Supprimer ce profil")} disabled={!!busy} onClick={() => { setError(""); setRemoving(p.path); }} />
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <input data-focusable aria-label="Nom du profil" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder={tr("Mon accueil")}
          className="ibox-focusable h-11 min-w-0 flex-1 rounded-2xl bg-cream-deep px-4 font-semibold text-ink outline-none [--ring-radius:1rem]" />
        <Button variant="primary" icon="plus" disabled={!!busy} cue={null}
          onClick={() => void run("save", async () => { await saveProfile(layout, name.trim() || tr("Mon accueil")); setName(""); saved("Profil enregistré"); await reload(); })}>
          Enregistrer cet accueil
        </Button>
      </div>
      {error && <p role="alert" className="mt-2 text-[0.9rem] font-bold text-peach-deep">{error}</p>}
    </section>
  );
}
