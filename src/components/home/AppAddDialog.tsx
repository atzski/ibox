/**
 * « Ajouter une application » à l'accueil (docs/ANDROID.md §41) : la liste des applications
 * installées (Android) ou des logiciels du PC (menu Démarrer, applications du bureau Linux), puis
 * son logo : celui du catalogue d'illustrations est proposé d'office, l'icône de l'application
 * reste au choix, et la recherche d'images unique (`ArtSearchPanel`) en trouve un autre.
 * La même fenêtre change le logo d'une case déjà posée (« Modifier »).
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArtSearchPanel } from "@/components/assets/ArtSearchPanel";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Modal, MODAL_ACTIONS } from "@/components/ui/Modal";
import { TileArt } from "@/components/ui/TileArt";
import { artSearchApi, isMissingKey, type CatalogLicence } from "@/services/artSearch";
import { capabilities } from "@/services/capabilities";
import { installedApps, pcApps } from "@/services/homeShortcuts";
import { PC_APP_PATH, appKey, type TileConfig } from "@/services/homeTiles";
import { sound } from "@/services/sound";
import { useAppIcon } from "./ShortcutTile";

/** Une application de la liste : un paquet Android ou un logiciel du PC. */
interface Pickable { label: string; pkg?: string; path?: string }

export type AppTileConfig = Pick<TileConfig, "pkg" | "path" | "label" | "image">;

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");

/** Licence du catalogue qui porte le nom de l'application (`null` : aucune assez proche). */
export function bestLicence(label: string, licences: CatalogLicence[]): CatalogLicence | null {
  const want = norm(label);
  if (!want) return null;
  let best: CatalogLicence | null = null;
  let score = 0;
  for (const l of licences) {
    const n = norm(l.name);
    const s = n === want ? 3 : n && (want.startsWith(n) || n.startsWith(want)) ? 2 : n.length >= 4 && want.includes(n) ? 1 : 0;
    if (s > score) { best = l; score = s; }
  }
  return best;
}

/** Recherches à essayer : le nom, puis sans le nom de l'éditeur (« Google Chrome » → « Chrome »). */
export function logoQueries(label: string): string[] {
  const words = label.trim().split(/\s+/);
  return words.length > 1 ? [label.trim(), words.slice(1).join(" ")] : [label.trim()];
}

export function AppAddDialog({ present, edit, onClose, onDone }: {
  present: Set<string>;
  /** case déjà posée : on change seulement son logo */
  edit?: AppTileConfig;
  onClose: () => void;
  onDone: (config: AppTileConfig) => void;
}) {
  const [picked, setPicked] = useState<Pickable | null>(edit ? { label: edit.label ?? "", pkg: edit.pkg, path: edit.path } : null);
  return picked ? (
    <LogoStep app={picked} initial={edit?.image} editing={!!edit} onBack={edit ? undefined : () => setPicked(null)} onClose={onClose}
      onDone={(image) => onDone({ ...(picked.pkg ? { pkg: picked.pkg } : { path: picked.path }), label: picked.label, ...(image ? { image } : {}) })} />
  ) : (
    <ListStep present={present} onClose={onClose} onPick={(a) => setPicked(a)} />
  );
}

// ——— 1. l'application ———

function ListStep({ present, onClose, onPick }: { present: Set<string>; onClose: () => void; onPick: (a: Pickable) => void }) {
  const android = capabilities().androidApps;
  const [apps, setApps] = useState<Pickable[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    const load = android
      ? installedApps().then((l) => l.map((a) => ({ label: a.label, pkg: a.packageName })))
      : pcApps().then((l) => l.map((a) => ({ label: a.label, path: a.path })));
    void load.then(setApps).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [android]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (apps ?? []).filter((a) => !q || a.label.toLowerCase().includes(q) || (a.pkg ?? "").includes(q));
  }, [apps, query]);
  // PC : un programme ou un raccourci qui n'est pas dans le menu Démarrer
  const browse = async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const file = await open({ multiple: false, directory: false, filters: [{ name: "Logiciels", extensions: ["exe", "lnk", "url", "desktop", "AppImage"] }] }).catch(() => null);
    if (typeof file !== "string") return;
    if (!PC_APP_PATH.test(file)) { setError("Choisissez un programme (.exe), un raccourci (.lnk, .url) ou une application Linux (.desktop, .AppImage)."); return; }
    const name = file.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") ?? file;
    onPick({ label: name, path: file });
  };
  const search = android ? "Rechercher une application" : "Rechercher un logiciel";
  return (
    <Modal title={android ? "Ajouter une application" : "Ajouter un logiciel"} subtitle="Elle s'ouvre depuis l'accueil, comme un jeu." onClose={onClose} width="44rem">
      <div className="relative">
        <Icon name="search" className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-ink-soft" />
        <input data-focusable value={query} onChange={(e) => setQuery(e.target.value)} placeholder={search} autoComplete="off" aria-label={search}
          className="ibox-focusable h-12 w-full rounded-2xl bg-cream-deep pr-4 pl-11 font-bold text-ink outline-none [--ring-radius:1rem]" />
      </div>
      {error && <p role="alert" className="mt-3 text-[0.9rem] font-bold text-[var(--tone-red-ink)]">{error}</p>}
      {!apps && !error && <p className="py-6 text-center font-semibold text-ink-soft">Lecture des applications…</p>}
      <div data-nav-group="app-picker" className="mt-3 grid max-h-[min(18rem,45vh)] grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-3 overflow-y-auto p-2">
        {shown.map((a, i) => (
          <AppChoice key={a.pkg ?? a.path} app={a} first={i === 0} taken={present.has(`app:${appKey(a)}`)} onPick={() => onPick(a)} />
        ))}
        {apps && !shown.length && <p className="col-span-full py-6 text-center font-semibold text-ink-soft">Aucune application ne correspond.</p>}
      </div>
      <div className={MODAL_ACTIONS}>
        <Button variant="ghost" onClick={onClose}>Annuler</Button>
        {!android ? <Button variant="ghost" icon="folder" onClick={() => void browse()}>Choisir un fichier…</Button> : <span />}
      </div>
    </Modal>
  );
}

function AppChoice({ app, taken, first, onPick }: { app: Pickable; taken: boolean; first: boolean; onPick: () => void }) {
  const icon = useAppIcon(app.pkg);
  return (
    <button data-focusable data-autofocus={first || undefined} disabled={taken} title={app.label} onClick={() => { sound.play("select"); onPick(); }}
      className="ibox-focusable ibox-lift flex flex-col items-center gap-1.5 rounded-[1.2rem] p-2 [--ring-radius:1.2rem] disabled:opacity-40">
      <TileArt tile="app" size="3.6rem" image={icon ?? undefined} />
      <span className="line-clamp-2 text-center text-[0.82rem] leading-tight font-bold text-ink" data-no-i18n>{app.label}</span>
    </button>
  );
}

// ——— 2. son logo ———

/** Logos proposés : ceux de la licence du catalogue qui porte le nom de l'application. */
function useProposedLogos(label: string) {
  const [state, setState] = useState<{ logos: string[]; licence: string | null; error: string | null; done: boolean }>({ logos: [], licence: null, error: null, done: false });
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        for (const q of logoQueries(label)) {
          const hits = await artSearchApi.catalog(q);
          const lic = bestLicence(label, hits.licences) ?? bestLicence(q, hits.licences);
          if (!lic) continue;
          const group = await artSearchApi.images({ kind: "licence", id: lic.id, name: lic.name }, "collection_icon").catch(() => null);
          const urls = [...new Set([lic.iconUrl, ...(group?.items ?? []).map((a) => a.url)].filter((u): u is string => !!u && u.startsWith("https://")))];
          if (live) setState({ logos: urls.slice(0, 12), licence: lic.name, error: null, done: true });
          return;
        }
        if (live) setState({ logos: [], licence: null, error: null, done: true });
      } catch (e) {
        if (live) setState({
          logos: [], licence: null, done: true,
          error: isMissingKey(e) ? "Ajoutez la clé des illustrations (Paramètres › Vous › Services connectés) pour avoir les logos du catalogue."
            : "Catalogue d'illustrations injoignable pour l'instant : gardez son icône, ou changez de logo plus tard (Personnaliser › Modifier).",
        });
      }
    })();
    return () => { live = false; };
  }, [label]);
  return state;
}

function LogoStep({ app, initial, editing, onBack, onClose, onDone }: {
  app: Pickable; initial?: string; editing: boolean; onBack?: () => void; onClose: () => void; onDone: (image: string | undefined) => void;
}) {
  const proposed = useProposedLogos(app.label);
  const icon = useAppIcon(app.pkg);
  // `undefined` : rien de choisi encore (le premier logo proposé l'emporte) ; `null` : l'icône de l'application
  const [choice, setChoice] = useState<string | null | undefined>(initial);
  const [searching, setSearching] = useState(false);
  const image = choice === undefined ? proposed.logos[0] : choice ?? undefined;
  const logos = image && !proposed.logos.includes(image) ? [image, ...proposed.logos] : proposed.logos;
  return (
    <Modal title={app.label} subtitle="Choisissez le logo de sa case." onClose={onClose} width="44rem">
      <div className="flex items-center gap-5">
        <div className="flex w-[7.5rem] shrink-0 flex-col items-center gap-2">
          <TileArt tile="app" size="6.5rem" image={image ?? icon ?? undefined} fill={!!image} />
          <span className="max-w-full truncate font-display text-[0.95rem] font-semibold text-ink" data-no-i18n>{app.label}</span>
        </div>
        <p className="min-w-0 text-[0.92rem] font-semibold text-ink-soft">
          {!proposed.done ? "Recherche du logo dans le catalogue…"
            : proposed.licence ? "Logo trouvé dans le catalogue d'illustrations. Choisissez-en un autre si vous préférez."
              : proposed.error ?? "Pas de logo à ce nom dans le catalogue : gardez son icône ou cherchez-en un."}
        </p>
      </div>
      {searching ? (
        <div className="mt-4">
          <ArtSearchPanel want="icon" initialQuery={app.label} compact onPicked={(pic) => { setChoice(pic.url); setSearching(false); }} />
        </div>
      ) : (
        <div data-nav-group="app-logo" className="mt-4 grid max-h-[min(15rem,40vh)] grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-3 overflow-y-auto p-2">
          <LogoChoice label="Son icône" selected={!image} first={!image} onPick={() => setChoice(null)} art={<TileArt tile="app" size="4.2rem" image={icon ?? undefined} />} />
          {logos.map((url) => (
            <LogoChoice key={url} label="Logo" hideLabel selected={image === url} first={image === url} onPick={() => setChoice(url)} art={<TileArt tile="app" size="4.2rem" image={url} fill />} />
          ))}
          <button data-focusable onClick={() => { sound.play("open"); setSearching(true); }}
            className="ibox-focusable ibox-lift flex flex-col items-center justify-center gap-1.5 rounded-[1.2rem] p-2 [--ring-radius:1.2rem]">
            <span className="grid size-[4.2rem] place-items-center rounded-[22%] bg-cream-deep text-ink"><Icon name="search" size="1.6rem" /></span>
            <span className="text-center text-[0.82rem] leading-tight font-bold text-ink">Chercher un autre logo</span>
          </button>
        </div>
      )}
      <div className={MODAL_ACTIONS}>
        {searching ? <Button variant="ghost" onClick={() => setSearching(false)}>Retour</Button>
          : onBack ? <Button variant="ghost" onClick={onBack}>Retour</Button>
            : <Button variant="ghost" onClick={onClose}>Annuler</Button>}
        <Button variant="primary" onClick={() => { sound.play("enter"); onDone(image); }}>{editing ? "Enregistrer" : "Ajouter à l'accueil"}</Button>
      </div>
    </Modal>
  );
}

function LogoChoice({ label, art, selected, first, hideLabel, onPick }: { label: string; art: ReactNode; selected: boolean; first: boolean; hideLabel?: boolean; onPick: () => void }) {
  return (
    <button data-focusable data-autofocus={first || undefined} aria-pressed={selected} aria-label={label} onClick={() => { sound.play("select"); onPick(); }}
      className={`ibox-focusable ibox-lift flex flex-col items-center gap-1.5 rounded-[1.2rem] p-2 [--ring-radius:1.2rem] ${selected ? "bg-cream-deep ring-3 ring-[var(--accent)]" : ""}`}>
      {art}
      {!hideLabel && <span className="text-center text-[0.82rem] leading-tight font-bold text-ink">{label}</span>}
    </button>
  );
}
