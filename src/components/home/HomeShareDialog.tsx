/**
 * « Profils » de la personnalisation de l'accueil : les profils d'accueil gardés par iBox
 * (HomeProfilesSection.tsx), puis exporter son accueil dans un fichier
 * `.ibxhome`, en importer un, revenir à l'accueil d'avant un import (services/homeShareIO.ts).
 * Tout est manuel : un fichier écrit dans un dossier du PC, qu'on envoie par ses propres moyens.
 *
 * Son état vit ici, pas dans `useHomeEditor`, comme la galerie des fonds : ouvrir la fenêtre ne
 * refait pas le rendu de l'éditeur, dont le Retour resterait sinon prioritaire sur celui de la fenêtre.
 */
import { useEffect, useState } from "react";
import { tr } from "@/i18n";
import { Button } from "@/components/ui/Button";
import { Modal, MODAL_ACTIONS } from "@/components/ui/Modal";
import { Switch } from "@/components/ui/Switch";
import {
  applyGameChoices, chooseShareFolder, exportHome, gameChoicesSummary, homeBackups, homeBefore, openHome, restoreHome, revealExport, shareFolder,
  type GameChoicesReport, type GameChoicesSummary, type OpenedHome,
} from "@/services/homeShareIO";
import { formatBytes } from "@/services/metadata";
import type { HomeBefore } from "@/services/homeShare";
import { importAsProfile } from "@/services/homeProfiles";
import { HomeProfilesSection } from "./HomeProfilesSection";
import type { HomeLayout } from "@/services/homeTiles";
import { saved } from "@/services/saved";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";
import { humanError } from "@/services/humanError";
import { useCapability } from "@/services/capabilities";

const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path;

export function HomeShareKey({ layout, onReplaced, short }: {
  /** l'accueil à l'écran (brouillon de la personnalisation compris) */
  layout: HomeLayout;
  /** l'accueil vient d'être remplacé (import ou retour) : la personnalisation en cours n'a plus lieu d'être */
  onReplaced: () => void;
  /** classe du nom quand la barre est étroite (icône seule) */
  short?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" icon="user" aria-label="Profils" title="Profils" onClick={() => { sound.play("open"); setOpen(true); }}><span className={short}>Profils</span></Button>
      {open && <HomeShareDialog layout={layout} onClose={() => setOpen(false)} onReplaced={() => { setOpen(false); onReplaced(); }} />}
    </>
  );
}

function HomeShareDialog({ layout, onClose, onReplaced }: { layout: HomeLayout; onClose: () => void; onReplaced: () => void }) {
  const profile = useSettings((s) => s.profileName);
  // Android : pas de gestionnaire de fichiers à ouvrir, le chemin du fichier est montré en entier
  const reveal = useCapability("fileManager");
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [exported, setExported] = useState<string | null>(null);
  const [opened, setOpened] = useState<OpenedHome | null>(null);
  const [before, setBefore] = useState<HomeBefore | null>(null);
  const [backups, setBackups] = useState<{ folder: string; count: number }>({ folder: "", count: 0 });
  const [confirmBack, setConfirmBack] = useState(false);
  const [choices, setChoices] = useState<GameChoicesSummary | null>(null);
  const [withGames, setWithGames] = useState(false);
  const [busy, setBusy] = useState(false);
  /** une action de la liste des profils est en cours */
  const [profileBusy, setProfileBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    shareFolder().then((f) => live && setFolder(f), () => undefined);
    homeBefore().then((b) => live && setBefore(b), () => undefined);
    homeBackups().then((b) => live && setBackups(b), () => undefined);
    gameChoicesSummary().then((c) => live && setChoices(c), () => undefined);
    return () => { live = false; };
  }, []);

  /** Une action à la fois ; son erreur s'affiche dans la fenêtre. */
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await work(); }
    catch (e) { sound.play("error"); setError(humanError(e)); }
    finally { setBusy(false); }
  };

  if (opened) return <ImportHomeDialog opened={opened} layout={layout} onCancel={() => setOpened(null)} onDone={onReplaced} />;

  if (confirmBack && before) {
    return (
      <Modal title="Revenir à votre accueil d'avant ?" onClose={() => setConfirmBack(false)} width="32rem" locked={busy}>
        <p className="text-[0.95rem] font-semibold text-ink-soft">
          Votre accueil d'avant l'import reprend sa place, avec son fond. Les collections et les médias apportés par l'accueil importé sont retirés ; vos jeux et vos propres collections ne sont pas touchés.
        </p>
        {error && <p role="alert" className="mt-2 text-[0.9rem] font-bold text-peach-deep">{error}</p>}
        <div className={MODAL_ACTIONS}>
          <Button variant="ghost" autoFocusScreen disabled={busy} onClick={() => setConfirmBack(false)}>Garder l'accueil importé</Button>
          <Button variant="primary" disabled={busy} cue={null} onClick={() => void run(async () => { await restoreHome(); saved("Accueil rétabli"); onReplaced(); })}>Revenir à mon accueil</Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Profils d'accueil" onClose={onClose} width="38rem" locked={busy || profileBusy}>
      <HomeProfilesSection layout={layout} onReplaced={onReplaced} onBusy={setProfileBusy} />

      <h3 className="mt-6 font-display text-[1.05rem] font-semibold text-ink">Exporter mon accueil</h3>
      <p className="mt-1 text-[0.88rem] font-semibold text-ink-soft">
        Un fichier .ibxhome reprend vos cases avec leurs places et leurs tailles, vos collections, vos médias (images et GIF), le fond de l'accueil et l’image des étagères de Ma collection, l'apparence d'iBox (palette, mode clair ou sombre, nom du pack de thème, affichage de la bibliothèque) et votre musique des menus. Vos jeux n'y sont pas : seulement leurs titres, pour les retrouver chez la personne qui le reçoit.
      </p>
      <div className="mt-3 flex flex-col gap-2">
        <input data-focusable aria-label="Nom de l'accueil" value={name} maxLength={60} onChange={(e) => { setName(e.target.value); setExported(null); }} placeholder={`Accueil de ${profile}`}
          className="ibox-focusable h-11 w-full rounded-2xl bg-cream-deep px-4 font-semibold text-ink outline-none [--ring-radius:1rem]" />
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate rounded-2xl bg-cream-deep px-4 py-2.5 text-[0.85rem] font-semibold text-ink-soft" title={folder} data-no-i18n>{folder || "…"}</p>
          <Button size="md" icon="folder" disabled={busy} onClick={() => void run(async () => { const f = await chooseShareFolder(folder); if (f) { setFolder(f); setExported(null); } })}>Changer…</Button>
        </div>
        {!!choices?.games && (
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-cream-deep px-4 py-3">
            <span className="min-w-0">
              <span className="block text-[0.92rem] font-bold text-ink">Joindre mes jaquettes et manuels choisis</span>
              <span className="block text-[0.82rem] font-semibold text-ink-soft">
                {choices.bytes > 0
                  ? `${choices.games} jeux : ${choices.images} images, ${choices.manuals} manuels (fichiers joints : ${formatBytes(choices.bytes)})`
                  : `${choices.games} jeux : ${choices.images} images, ${choices.manuals} manuels`}
              </span>
            </span>
            <Switch checked={withGames} onChange={(v) => { setWithGames(v); setExported(null); }} label="Joindre mes jaquettes et manuels choisis" disabled={busy} />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" icon="download" disabled={busy || !folder} cue={null}
            onClick={() => void run(async () => { setExported(await exportHome(layout, name.trim() || tr(`Accueil de ${profile}`), folder, withGames && !!choices?.games)); saved("Accueil exporté"); })}>
            Exporter
          </Button>
          {exported && reveal && (
            <>
              <Button size="md" icon="open" onClick={() => void run(() => revealExport(exported))}>Montrer le fichier</Button>
              <span className="min-w-0 truncate text-[0.85rem] font-bold text-ink-soft" data-no-i18n>{fileName(exported)}</span>
            </>
          )}
          {exported && !reveal && <span className="min-w-0 flex-1 text-[0.82rem] font-bold break-all text-ink-soft" data-no-i18n>{exported}</span>}
        </div>
        {!reveal && (
          <p className="text-[0.82rem] font-semibold text-ink-soft">
            Pour l'emporter sur un PC : branchez la console en USB et copiez le fichier, puis ouvrez-le dans iBox › Personnaliser l'accueil › Profils › Importer.
          </p>
        )}
      </div>

      <h3 className="mt-6 font-display text-[1.05rem] font-semibold text-ink">Importer un accueil</h3>
      <p className="mt-1 text-[0.88rem] font-semibold text-ink-soft">
        {reveal
          ? "Choisissez un fichier .ibxhome reçu. Vous verrez ce qu'il contient avant de remplacer votre accueil."
          : "Choisissez un fichier .ibxhome reçu (venu d'un PC : copiez-le en USB dans Documents › iBox › Home). Vous verrez ce qu'il contient avant de remplacer votre accueil."}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button icon="folder" disabled={busy} onClick={() => void run(async () => { const o = await openHome(); if (o) setOpened(o); })}>Choisir un fichier…</Button>
        {before && <Button variant="ghost" icon="reset" disabled={busy} onClick={() => { setError(""); setConfirmBack(true); }}>Revenir à mon accueil d'avant</Button>}
      </div>
      {backups.count > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-[0.85rem] font-semibold text-ink-soft">iBox sauvegarde votre accueil avant chaque import et garde les 5 dernières sauvegardes.</p>
          <Button size="md" icon="history" disabled={busy} onClick={() => void run(async () => { const o = await openHome(backups.folder); if (o) setOpened(o); })}>Mes sauvegardes…</Button>
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-[0.9rem] font-bold text-peach-deep">{error}</p>}
    </Modal>
  );
}

/**
 * « Importer cet accueil ? » : résumé, choix (apparence, musique, jaquettes), puis import en profil
 * d'accueil (l'accueil actuel est gardé dans les profils). Pour un fichier `.ibxhome` comme pour un
 * accueil essayé depuis le mur d'iBox Community.
 */
export function ImportHomeDialog({ opened, layout, onCancel, onDone }: { opened: OpenedHome; layout: HomeLayout; onCancel: () => void; onDone: () => void }) {
  // ce que l'import remplace en plus de l'accueil
  const [takeLook, setTakeLook] = useState(true);
  const [takeMusic, setTakeMusic] = useState(true);
  // images et manuels choisis à la main pour chaque jeu
  const [takeGames, setTakeGames] = useState(true);
  const [replaceGames, setReplaceGames] = useState(false);
  const [gamesReport, setGamesReport] = useState<GameChoicesReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await work(); }
    catch (e) { sound.play("error"); setError(humanError(e)); }
    finally { setBusy(false); }
  };

  if (gamesReport) {
    const r = gamesReport;
    return (
      <Modal title="Accueil importé" onClose={onDone} width="32rem">
        <ul className="flex flex-col gap-1.5 text-[0.95rem] font-semibold text-ink">
          <li>{`Jeux mis à jour : ${r.games}`}</li>
          {r.images > 0 && <li>{`Images appliquées : ${r.images}`}</li>}
          {r.manuals > 0 && <li>{`Manuels appliqués : ${r.manuals}`}</li>}
          {r.kept > 0 && <li>{`Gardés parce que vous aviez déjà fait votre choix : ${r.kept}`}</li>}
          {r.failed > 0 && <li>{`Introuvables ou illisibles : ${r.failed}`}</li>}
        </ul>
        <div className={MODAL_ACTIONS}>
          <Button variant="primary" autoFocusScreen onClick={onDone}>OK</Button>
        </div>
      </Modal>
    );
  }

  {
    const { share, summary } = opened.plan;
    const games = opened.games;
    return (
      <Modal title="Importer cet accueil ?" onClose={onCancel} width="34rem" locked={busy}>
        <p className="font-display text-[1.2rem] font-semibold text-ink" data-no-i18n>{share.name}</p>
        {share.author && <p className="text-[0.9rem] font-semibold text-ink-soft">{`Partagé par ${share.author}`}</p>}
        {/* une ligne = un seul nœud de texte (la traduction se fait par nœud) */}
        <ul className="mt-3 flex flex-col gap-1.5 text-[0.95rem] font-semibold text-ink">
          <li>{`Cases : ${summary.tiles}`}</li>
          {summary.media > 0 && <li>{`Médias (images et GIF) : ${summary.media}`}</li>}
          {summary.collections > 0 && <li>{`Collections : ${summary.collections}`}</li>}
          {summary.games > 0 && <li>{`Cases Jeu : ${summary.gamesFound} sur ${summary.games} dans votre bibliothèque`}</li>}
          {summary.background && <li>Fond de l'accueil : inclus</li>}
          {summary.shelf && <li>Image des étagères de Ma collection : incluse</li>}
          {summary.look && <li>Apparence d'iBox : incluse</li>}
          {summary.pack === null && <li>Thème : par défaut</li>}
          {summary.pack && (summary.pack.installed
            ? <li>{`Pack de thème : ${summary.pack.name}`}</li>
            : <li>{`Pack de thème : ${summary.pack.name} (absent de votre iBox : votre thème reste)`}</li>)}
          {summary.music !== undefined && (summary.music
            ? <li>{`Musique des menus : ${summary.music}`}</li>
            : <li>Musique des menus : incluse</li>)}
          {games && <li>{`Jaquettes et manuels choisis : ${games.targets.length} jeux sur ${games.total} dans votre bibliothèque`}</li>}
        </ul>
        {(summary.look || summary.music !== undefined || !!games?.targets.length) && (
          <div className="mt-3 flex flex-col gap-2 rounded-2xl bg-cream-deep px-4 py-3">
            {summary.look && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[0.92rem] font-bold text-ink">Prendre aussi son apparence et son thème</span>
                <Switch checked={takeLook} onChange={setTakeLook} label="Prendre aussi son apparence et son thème" disabled={busy} />
              </div>
            )}
            {summary.music !== undefined && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[0.92rem] font-bold text-ink">Prendre aussi sa musique des menus</span>
                <Switch checked={takeMusic} onChange={setTakeMusic} label="Prendre aussi sa musique des menus" disabled={busy} />
              </div>
            )}
            {!!games?.targets.length && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[0.92rem] font-bold text-ink">Prendre aussi ses jaquettes et manuels choisis</span>
                <Switch checked={takeGames} onChange={setTakeGames} label="Prendre aussi ses jaquettes et manuels choisis" disabled={busy} />
              </div>
            )}
            {!!games?.targets.length && takeGames && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[0.92rem] font-bold text-ink">Remplacer aussi ceux que j'ai déjà choisis</span>
                <Switch checked={replaceGames} onChange={setReplaceGames} label="Remplacer aussi ceux que j'ai déjà choisis" disabled={busy} />
              </div>
            )}
          </div>
        )}
        {summary.missing.length > 0 && (
          <p className="mt-3 text-[0.88rem] font-semibold text-ink-soft">
            {"Les cases des jeux que vous n'avez pas restent vides, à leur place. Elles se remplissent si vous ajoutez le jeu : "}
            <span data-no-i18n>{summary.missing.slice(0, 6).join(", ")}{summary.missing.length > 6 ? "…" : ""}</span>
          </p>
        )}
        {summary.reused > 0 && (
          <p className="mt-2 text-[0.88rem] font-semibold text-ink-soft">
            {summary.reused > 1
              ? `${summary.reused} collections portent le nom de collections que vous avez déjà : les vôtres sont gardées telles quelles.`
              : "Une collection porte le nom d'une collection que vous avez déjà : la vôtre est gardée telle quelle."}
          </p>
        )}
        <p className="mt-2 text-[0.88rem] font-semibold text-ink-soft">Votre accueil actuel et celui-ci sont gardés dans vos profils : passez de l'un à l'autre quand vous voulez.</p>
        {error && <p role="alert" className="mt-2 text-[0.9rem] font-bold text-peach-deep">{error}</p>}
        <div className={MODAL_ACTIONS}>
          <Button variant="ghost" autoFocusScreen disabled={busy} onClick={onCancel}>Annuler</Button>
          <Button variant="primary" icon="check" disabled={busy} cue={null} onClick={() => void run(async () => {
            await importAsProfile(opened, layout, { look: takeLook, music: takeMusic });
            saved("Accueil importé");
            if (!takeGames || !games?.targets.length) { onDone(); return; }
            // l'accueil est déjà importé : une erreur ici n'annule rien, elle s'affiche dans le bilan
            const report = await applyGameChoices(opened, replaceGames).catch(() => ({ games: 0, images: 0, manuals: 0, kept: 0, failed: games.images + games.manuals }));
            if (report) setGamesReport(report); else onDone();
          })}>
            {busy ? "Import en cours…" : "Remplacer mon accueil"}
          </Button>
        </div>
      </Modal>
    );
  }

}
