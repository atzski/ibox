import { useEffect, useState } from "react";
import { motion } from "motion/react";
import type { Game } from "@/domain/types";
import { metadataApi, type Candidate, type CandidatesPage, type MediaKind } from "@/services/metadata";
import { consoleTag, coverAspect, coverShaped, formatChoices, formatName, hasFormat, hasFullScans, otherFormats } from "@/domain/coverFormats";
import { hasDisc, splitByFit } from "@/domain/coverFit";
import { useLibrary } from "@/services/library";
import { Modal } from "@/components/ui/Modal";
import { Button, Segmented } from "@/components/ui/Button";
import { sound } from "@/services/sound";
import { useSettings } from "@/services/settings";
import { CoverImage } from "@/components/game/CoverImage";
import { isDefaultBand, pcStores, PC_BAND_STORES, PC_STORE_NAMES, type PcBand, type PcBandMedia } from "@/domain/pcBand";
import { humanError } from "@/services/humanError";

// le scan complet (dos, tranche et face d'un seul tenant) n'a plus d'onglet : presque aucune source n'en a (1.0.65)
const KINDS: { value: MediaKind; label: string }[] = [
  { value: "front", label: "Jaquette" },
  { value: "title", label: "Écran-titre" },
  { value: "logo", label: "Logo" },
  { value: "hero", label: "Fond" },
  { value: "back", label: "Dos" },
  { value: "spine", label: "Tranche" },
  { value: "disc", label: "Disque" },
];

/** Images dont la source ne dit pas la taille, mesurées avant d'afficher les propositions. */
const MEASURED_FIRST = 40;
/** Attente maximale de ces mesures : passé ce délai, les propositions s'affichent telles quelles. */
const MEASURE_WAIT_MS = 2200;
/** Nouvel essai tant que la base des vraies boîtes se télécharge. */
const PENDING_RETRY_MS = 6000;

/**
 * Choix des images d'un jeu : propositions des sources (jamais appliquées
 * sans votre clic), import d'une image personnelle, retour à l'habillage.
 *
 * Les propositions arrivent de la plus adaptée à la moins adaptée (`metadata/formats.rs`).
 * Pour les images qui dépendent de la boîte, la fenêtre montre d'abord celles qui en ont
 * les proportions, puis à part celles d'un autre format (`domain/coverFit.ts`).
 */
export function MediaModal({ game, onClose, initialKind = "front" }: { game: Game; onClose: () => void; initialKind?: MediaKind }) {
  const reload = useLibrary((s) => s.reload);
  const fetchMetadata = useLibrary((s) => s.fetchMetadata);
  const metaRunning = useLibrary((s) => s.meta.running);
  const [kind, setKind] = useState<MediaKind>(initialKind);
  const [page, setPage] = useState<CandidatesPage | null>(null);
  const candidates = page?.items ?? null;
  // format des jaquettes : la console dont on veut la boîte (celle du jeu par défaut)
  const [format, setFormat] = useState<string>(game.platformId);
  const [moreFormats, setMoreFormats] = useState(false);
  // consoles où ce jeu a de vraies boîtes (iiDB, LaunchBox, image trouvée par iBox), gardées d'un format à l'autre
  const [seen, setSeen] = useState<string[]>([]);
  // vignettes que la source n'a pas pu servir (scan absent, adresse devinée) : retirées et non comptées
  const [broken, setBroken] = useState<string[]>([]);
  // proportions (largeur / hauteur) des images dont la source ne dit pas la taille
  const [measured, setMeasured] = useState<Record<string, number>>({});
  // liste dont la mesure a assez duré : elle s'affiche telle quelle
  const [gaveUp, setGaveUp] = useState<CandidatesPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  // Recherche libre sur SteamGridDB : autre nom, ou lien collé d'une page du site
  const [draft, setDraft] = useState("");
  const [link, setLink] = useState("");
  const [query, setQuery] = useState("");
  const searchable = kind !== "title";
  const formatted = hasFormat(kind);
  // console sans disque (cartouche, carte de jeu) : rien à chercher, iBox dessine le support
  const noDisc = kind === "disc" && !hasDisc(format);
  const choices = formatChoices(game.platformId, seen.map((console) => ({ provider: "box", console })), format);
  const shown = candidates?.filter((c) => !broken.includes(c.url)) ?? null;
  // d'abord les recommandées (bonne console, proportions de la boîte), puis toutes les autres
  const groups = shown ? (formatted ? splitByFit(shown, format, kind, measured) : { fit: shown, other: [], near: 0 }) : null;
  // les premières images sans taille annoncée sont mesurées avant d'être montrées
  const toMeasure = formatted && page ? page.items.filter((c) => !(c.width && c.height)).slice(0, MEASURED_FIRST) : [];
  const measuring = gaveUp !== page && toMeasure.some((c) => measured[c.url] === undefined && !broken.includes(c.url));
  const waiting = loading || measuring;
  // sources qui n'ont pas répondu (les autres propositions restent)
  const silent = page?.notes.join(" · ") ?? "";
  // jaquette et dos : vignettes à la forme de la boîte choisie (DS plus large que haute, Switch étroite…)
  const aspect = coverShaped(kind) ? { aspectRatio: String(coverAspect(format)) } : undefined;
  // forme des vignettes : fonds très larges, logos plutôt larges, jaquettes verticales, tranches fines, galettes rondes
  const shape =
    kind === "hero" ? "aspect-[31/10]" : kind === "full" ? "aspect-[2/1.4]" : kind === "logo" ? "aspect-[4/3]" : kind === "spine" ? "aspect-[1/5]" : kind === "disc" ? "aspect-square" : "aspect-[3/4]";
  const cols = kind === "hero" || kind === "full" ? "grid-cols-2" : kind === "spine" ? "grid-cols-8" : "grid-cols-4";
  const sourcesHint =
    kind === "back" || kind === "spine" || kind === "full"
      ? "vraies boîtes scannées, ou une jaquette de la galerie en ligne pour habiller le dos en attendant"
      : kind === "disc"
      ? "vraies galettes scannées"
      : null;

  const current = (game.media ?? []).find((m) => m.kind === kind && m.slot === 0);
  const dbId = game.dbId!;

  // Aperçu de l'image actuelle
  useEffect(() => {
    let url: string | null = null;
    let alive = true;
    setPreview(null);
    if (current) {
      metadataApi
        .read(dbId, kind)
        .then((bytes) => {
          if (!alive) return;
          url = URL.createObjectURL(new Blob([bytes]));
          setPreview(url);
        })
        .catch(() => undefined);
    }
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [dbId, kind, current?.addedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Propositions des sources
  useEffect(() => {
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    setPage(null);
    setError(null);
    setBroken([]);
    setMeasured({});
    if (noDisc) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const ask = () => metadataApi.candidates(dbId, kind, searchable ? query : undefined, formatted ? format : undefined, coverShaped(kind) ? coverAspect(format) : undefined);
    const show = (p: CandidatesPage) => {
      if (!alive) return;
      setPage(p);
      const found = formatChoices(p.format, p.items, p.format).slice(1);
      if (found.length) setSeen((s) => [...new Set([...s, ...found])]);
      // la base des vraies boîtes se télécharge : les propositions se complètent toutes seules
      if (p.pending) retry = setTimeout(() => void ask().then(show).catch(() => undefined), PENDING_RETRY_MS);
    };
    ask()
      .then(show)
      .catch((e) => alive && setError(humanError(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
      clearTimeout(retry);
    };
  }, [dbId, kind, query, searchable, formatted, format, noDisc]);

  // Mesure des images sans taille annoncée (les premières), pour les ranger par format
  // avant de les montrer ; le navigateur les garde, la vignette s'affiche ensuite aussitôt.
  useEffect(() => {
    if (!page || !formatted) return;
    const todo = page.items.filter((c) => !(c.width && c.height)).slice(0, MEASURED_FIRST);
    if (todo.length === 0) return;
    let alive = true;
    const lost = (url: string) => setBroken((b) => (b.includes(url) ? b : [...b, url]));
    for (const c of todo) {
      const img = new Image();
      img.onload = () => {
        if (!alive) return;
        if (img.naturalWidth > 0 && img.naturalHeight > 0) setMeasured((m) => ({ ...m, [c.url]: img.naturalWidth / img.naturalHeight }));
        else lost(c.url);
      };
      // scan absent chez la source (adresse devinée) : la proposition disparaît
      img.onerror = () => alive && lost(c.url);
      img.src = c.thumb;
    }
    const timer = setTimeout(() => alive && setGaveUp(page), MEASURE_WAIT_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [page, formatted]);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
      await reload();
      sound.play("select");
    } catch (e) {
      sound.play("error");
      setError(humanError(e));
    } finally {
      setBusy(null);
    }
  };

  // Une proposition : vignette à la forme de la boîte, origine, console si elle diffère
  const card = (c: Candidate, i: number) => {
    const auto = c.url === page?.autoUrl;
    const isCurrent = c.url === page?.currentUrl;
    const tag = consoleTag(c, format);
    const label = auto ? (tag ? `Trouvée par iBox · ${tag}` : "Trouvée par iBox") : tag ? `${tag} · ${c.label}` : c.label;
    return (
      <motion.button
        key={c.url}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: Math.min(i, 12) * 0.03 }}
        data-focusable
        data-autofocus={i === 0 || undefined}
        disabled={!!busy}
        onClick={() => void run(c.url, () => metadataApi.apply(dbId, kind, c))}
        aria-current={isCurrent || undefined}
        className="ibox-focusable group flex flex-col overflow-hidden rounded-lg bg-cream-deep text-left disabled:opacity-60 [--ring-radius:var(--radius-lg)]"
        title={label}
      >
        {/* pas de fond plein sous la vignette : une image transparente (galette, logo) reste détourée */}
        <span className={`relative grid ${shape} place-items-center overflow-hidden`} style={aspect}>
          {/* scintillement tant que la vignette arrive, puis fondu */}
          <span className="ibox-shimmer absolute inset-0" />
          <img
            src={c.thumb}
            alt=""
            // les images sans taille annoncée sont déjà chargées (mesure) ; les autres à la demande
            loading={c.width && c.height ? "lazy" : undefined}
            onLoad={(e) => {
              const img = e.currentTarget;
              img.classList.remove("opacity-0");
              img.previousElementSibling?.remove();
              // image pas encore mesurée (au-delà des premières) : elle rejoint son groupe
              if (formatted && !(c.width && c.height) && measured[c.url] === undefined && img.naturalWidth > 0 && img.naturalHeight > 0) {
                setMeasured((m) => ({ ...m, [c.url]: img.naturalWidth / img.naturalHeight }));
              }
            }}
            // scan absent chez la source (adresse devinée) : la proposition disparaît et n'est plus comptée
            onError={() => setBroken((b) => (b.includes(c.url) ? b : [...b, c.url]))}
            // en absolu : une hauteur en % dans une grille sans rangée fixe vaut « auto », et une image
            // plus haute que la vignette y était rognée au lieu d'être montrée entière
            className="absolute inset-0 h-full w-full object-contain opacity-0 transition-[opacity,transform] duration-300 group-hover:scale-105"
          />
          {busy === c.url && <span className="ibox-shimmer absolute inset-0 opacity-70" />}
          {isCurrent && (
            <span className="absolute top-1.5 left-1.5 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[0.65rem] font-extrabold text-[#ffffff]">Actuelle</span>
          )}
          {/* boîte reconstituée ou création de fan : dite, pour ne pas la prendre pour un vrai scan */}
          {c.variant && (
            <span className="absolute bottom-1.5 left-1.5 rounded-full bg-[#14161b]/70 px-2 py-0.5 text-[0.62rem] font-extrabold text-[#ffffff]">
              {c.variant === "fanart" ? "Création de fan" : "Reconstituée"}
            </span>
          )}
        </span>
        <span className={`px-2 py-1.5 text-[0.72rem] leading-tight font-bold line-clamp-2 ${auto ? "text-accent-text" : "text-ink"}`}>{label}</span>
      </motion.button>
    );
  };

  return (
    <Modal title="Images du jeu" subtitle={game.title} onClose={onClose} width="56rem">
      <div className="no-scrollbar -mx-1 overflow-x-auto px-1 pb-1">
        <Segmented<MediaKind> label="Type d'image" value={kind} onChange={setKind} options={KINDS.map(({ value, label }) => ({ value, label }))} />
      </div>
      {formatted && (
        <div className="mt-3">
          <div className="flex items-center gap-3">
            <span className="shrink-0 text-[0.75rem] font-extrabold text-ink-soft">Boîte</span>
            <div className="no-scrollbar -mx-1 min-w-0 overflow-x-auto px-1 pb-1">
              <Segmented<string>
                label="Format de la boîte"
                value={format}
                onChange={(f) => {
                  setFormat(f);
                  setMoreFormats(false);
                }}
                options={choices.map((id) => ({ value: id, label: id === game.platformId ? `${formatName(id)} · ce jeu` : formatName(id) }))}
              />
            </div>
            <button
              data-focusable
              aria-expanded={moreFormats}
              onClick={() => setMoreFormats((v) => !v)}
              className="ibox-focusable shrink-0 rounded-full px-2 text-[0.75rem] font-bold text-accent-text [--ring-radius:999px]"
            >
              {moreFormats ? "Fermer" : "Autre console…"}
            </button>
          </div>
          {moreFormats && (
            <div className="mt-2 flex flex-wrap gap-2" data-nav-group="media-formats">
              {otherFormats(choices).map((id) => (
                <button
                  key={id}
                  data-focusable
                  onClick={() => {
                    sound.play("tab");
                    setFormat(id);
                    setMoreFormats(false);
                  }}
                  className="ibox-focusable shrink-0 rounded-full bg-cream-deep px-3 py-1.5 text-[0.8rem] font-bold text-ink hover:bg-ink/10 [--ring-radius:999px]"
                >
                  {formatName(id)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mt-5 grid grid-cols-[13rem_minmax(0,1fr)] gap-6">
        {/* Image actuelle */}
        <div>
          <div className="text-[0.75rem] font-extrabold text-ink-soft">Actuelle</div>
          {/* tranche (1:5) : colonne étroite plutôt qu'une bande de 65 rem de haut */}
          <div className={`mx-auto mt-2 grid ${kind === "spine" ? "w-[4.8rem]" : ""} ${shape} place-items-center overflow-hidden rounded-lg bg-cream-deep`} style={aspect}>
            {preview ? (
              <img src={preview} alt="" className="h-full w-full object-contain" />
            ) : (
              <span className="px-4 text-center text-[0.85rem] font-semibold text-ink-soft">
                {current ? "Chargement…" : "Habillage généré par iBox"}
              </span>
            )}
          </div>
          {current?.width && current.height ? (
            <div className="mt-2 text-[0.8rem] font-bold text-ink-soft">
              {current.width}×{current.height}
            </div>
          ) : null}
          <div className="mt-3 flex flex-col gap-2">
            <Button
              icon="folder"
              disabled={!!busy}
              onClick={() =>
                void run("import", async () => {
                  const path = await metadataApi.pickImage();
                  if (path) await metadataApi.importFile(dbId, kind, path);
                })
              }
            >
              Importer une image…
            </Button>
            {/* lien direct vers une image : utile pour le dos, la tranche, un scan… */}
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const url = link.trim();
                if (!url) return;
                void run("link", async () => {
                  await metadataApi.importUrl(dbId, kind, url);
                  setLink("");
                });
              }}
            >
              <input
                data-focusable
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="Lien direct d'une image (https://…)"
                aria-label="Lien direct d'une image"
                className="ibox-focusable h-10 w-full rounded-full bg-cream-deep px-4 text-[0.82rem] font-semibold text-ink placeholder:text-ink-soft [--ring-radius:999px]"
              />
              <Button icon="open" type="submit" disabled={!link.trim() || !!busy}>
                {busy === "link" ? "Téléchargement…" : "Appliquer le lien"}
              </Button>
            </form>
            {current && (
              <Button icon="reset" cue="back" disabled={!!busy} onClick={() => void run("remove", () => metadataApi.remove(dbId, kind))}>
                Retirer
              </Button>
            )}
          </div>
        </div>

        {/* Propositions */}
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[0.75rem] font-extrabold text-ink-soft">
              Propositions{shown && shown.length > 0 ? ` · ${shown.length}` : ""}
            </div>
            {query && (
              <button
                data-focusable
                onClick={() => {
                  setDraft("");
                  setQuery("");
                }}
                className="ibox-focusable rounded-full px-2 text-[0.75rem] font-bold text-accent-text [--ring-radius:999px]"
              >
                Revenir au titre du jeu
              </button>
            )}
          </div>
          {searchable && !noDisc && (
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setQuery(draft);
              }}
            >
              <input
                data-focusable
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={kind === "spine" || kind === "full" || kind === "disc" ? "Autre nom du jeu" : "Autre nom, ou lien d'une page de la galerie en ligne"}
                aria-label="Chercher d'autres images"
                className="ibox-focusable h-10 min-w-0 flex-1 rounded-full bg-cream-deep px-4 text-[0.88rem] font-semibold text-ink placeholder:text-ink-soft [--ring-radius:999px]"
              />
              <Button icon="search" type="submit" disabled={!draft.trim()}>
                Chercher
              </Button>
            </form>
          )}
          {sourcesHint && !noDisc && !(kind === "full" && !hasFullScans(format)) && <p className="mt-2 text-[0.8rem] font-semibold text-ink-soft">Propositions : {sourcesHint}.</p>}
          {page?.pending && (
            <p className="mt-2 rounded-lg bg-cream-deep px-4 py-2.5 text-[0.8rem] font-semibold text-ink-soft" role="status">
              iBox télécharge la base des vraies boîtes (une fois par mois). Les propositions se complètent toutes seules.
            </p>
          )}
          {waiting ? (
            <div className={`mt-2 grid ${cols} gap-3`}>
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className={`ibox-shimmer ${shape} rounded-lg`} style={aspect} />
              ))}
            </div>
          ) : groups && shown && shown.length > 0 ? (
            <div className="mt-2 max-h-[26rem] overflow-y-auto p-1" data-nav-group="media-candidates">
              {formatted && groups.fit.length > 0 && <div className="mb-2 text-[0.75rem] font-extrabold text-ink-soft">Recommandées{` · ${groups.fit.length}`}</div>}
              {groups.fit.length > 0 ? (
                <div className={`grid ${cols} gap-3`}>{groups.fit.map((c, i) => card(c, i))}</div>
              ) : (
                // repli : rien aux proportions de la boîte, les images d'un autre format sont dites telles
                <p className="mb-3 rounded-lg bg-cream-deep px-4 py-2.5 text-[0.8rem] font-semibold text-ink-soft">
                  {groups.near > 0
                    ? "Aucune image de cette console au bon format pour ce jeu. Les premières viennent d'ailleurs, mais ont les proportions attendues."
                    : coverShaped(kind)
                    ? "Aucune image aux proportions de cette boîte pour ce jeu. Celles-ci viennent d'un autre format : iBox les pose entières, sans les déformer."
                    : "Aucune image aux proportions attendues pour ce jeu. iBox recadre celles-ci, sans les déformer."}
                </p>
              )}
              {groups.other.length > 0 && (
                <>
                  {groups.fit.length > 0 && (
                    <div className="mt-4 mb-2">
                      <div className="text-[0.75rem] font-extrabold text-ink-soft">Autres images{` · ${groups.other.length}`}</div>
                      <p className="text-[0.75rem] font-semibold text-ink-soft">
                        {coverShaped(kind)
                          ? "Boîtes d'une autre région ou d'une autre console, grilles PC : iBox les pose entières, sans les déformer."
                          : "Leurs proportions ne sont pas celles attendues : iBox les recadre, sans les déformer."}
                      </p>
                    </div>
                  )}
                  <div className={`grid ${cols} gap-3`}>{groups.other.map((c, i) => card(c, groups.fit.length + i))}</div>
                </>
              )}
            </div>
          ) : (
            !error && !page?.pending && (
              <p className="mt-2 rounded-lg bg-cream-deep px-4 py-3 text-[0.9rem] font-semibold text-ink-soft">
                {noDisc
                  ? "Cette console n'a pas de disque : iBox dessine sa cartouche ou sa carte de jeu, il n'y a rien à choisir ici."
                  : candidates && candidates.length > 0
                  ? "Les images proposées n'ont pas pu être chargées depuis leur source. Réessayez plus tard, cherchez un autre nom ou importez votre propre image."
                  : kind === "full" && !hasFullScans(format) && !query
                  ? "Aucune source libre n'a de scan complet pour cette console : la face, le dos et la tranche se choisissent chacun dans leur onglet."
                  : formatted && format !== game.platformId && !query
                  ? "Aucune image de cette console pour ce jeu. Essayez un autre nom, une autre console, ou importez votre propre image."
                  : kind === "back" || kind === "spine" || kind === "full" || kind === "disc"
                  ? "Pas encore de vraie image pour ce jeu. Cherchez un autre nom, importez votre propre image ou collez un lien : elle restera jusqu'à ce que vous la retiriez."
                  : searchable
                  ? "Aucune proposition pour ce nom. Essayez un autre nom, ou collez le lien de la page du jeu dans la galerie en ligne (par ex. steamgriddb.com/game/…)."
                  : "Aucune source libre ne propose ce type d'image pour cette console. Importez votre propre image."}
              </p>
            )
          )}
          {silent && shown && shown.length > 0 && (
            <p className="mt-2 text-[0.75rem] font-semibold text-ink-soft">Sans réponse : {silent}</p>
          )}
          {error && (
            <div role="alert" className="mt-3 rounded-lg bg-peach-soft px-4 py-3 text-[0.88rem] font-bold text-peach-deep">
              {error}
            </div>
          )}
        </div>
      </div>

      {game.platformId === "pc" && kind === "front" && <PcBandEditor game={game} />}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-ink/8 pt-4">
        <Button
          icon="reset"
          disabled={metaRunning}
          onClick={() => {
            void fetchMetadata([dbId], { force: true });
            onClose();
          }}
        >
          Tout rechercher à nouveau
        </Button>
      </div>
    </Modal>
  );
}

const MEDIA_OPTIONS: { value: PcBandMedia; label: string }[] = [
  { value: "dvd", label: "DVD-ROM" },
  { value: "cd", label: "CD-ROM" },
  { value: "bluray", label: "Blu-ray" },
  { value: "none", label: "Aucun" },
];

/**
 * Bandeau noir du boîtier PC (« PC · DVD-ROM · STEAM ») : affiché ou retiré, support et boutique.
 * Réglage par jeu, mémorisé dans les réglages ; l'aperçu se repeint aussitôt.
 */
function PcBandEditor({ game }: { game: Game }) {
  const live = useLibrary((s) => s.realGames.find((g) => g.id === game.id)) ?? game;
  const bands = useSettings((s) => s.pcBands);
  const setSetting = useSettings((s) => s.set);
  const band = bands?.[game.id] ?? {};
  const put = (patch: Partial<PcBand>) => {
    const next = { ...band, ...patch };
    const all = { ...bands };
    if (isDefaultBand(next)) delete all[game.id];
    else all[game.id] = next;
    setSetting("pcBands", all);
    sound.play("tab");
  };
  const own = pcStores(live)[0];
  const stores = [
    { value: "auto", label: own ? `Automatique (${own})` : "Automatique" },
    ...PC_BAND_STORES.map((id) => ({ value: id, label: PC_STORE_NAMES[id] })),
    { value: "none", label: "Aucune" },
  ];
  const chip = (active: boolean) =>
    `ibox-focusable shrink-0 rounded-full px-3 py-1.5 text-[0.8rem] font-bold [--ring-radius:999px] ${active ? "bg-[var(--accent)] text-[#ffffff]" : "bg-cream-deep text-ink hover:bg-ink/10"}`;
  return (
    <section className="mt-5 grid grid-cols-[9.5rem_minmax(0,1fr)] gap-5 rounded-lg bg-cream-deep/60 p-4" aria-label="Bandeau du boîtier">
      {/* aperçu : la face posée sur le boîtier 3D, repeinte à chaque choix */}
      <div className="self-start">
        <CoverImage game={live} face="caseFront" sheen={false} className="w-full shadow-[var(--shadow-slab)]" />
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <div>
          <div className="font-display text-[1rem] font-semibold text-ink">Bandeau du boîtier</div>
          <p className="text-[0.8rem] font-semibold text-ink-soft">Le bandeau noir en haut de la jaquette sur le boîtier 3D : PC, support et boutique.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Segmented<"shown" | "hidden">
            label="Bandeau"
            value={band.hidden ? "hidden" : "shown"}
            onChange={(v) => put({ hidden: v === "hidden" })}
            options={[{ value: "shown", label: "Affiché" }, { value: "hidden", label: "Retiré" }]}
          />
        </div>
        {!band.hidden && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <span className="w-20 shrink-0 text-[0.75rem] font-extrabold text-ink-soft">Support</span>
              <Segmented<PcBandMedia> label="Support" value={band.media ?? "dvd"} onChange={(media) => put({ media })} options={MEDIA_OPTIONS} />
            </div>
            <div className="flex items-start gap-3">
              <span className="w-20 shrink-0 pt-1.5 text-[0.75rem] font-extrabold text-ink-soft">Boutique</span>
              <div className="flex flex-wrap gap-2" data-nav-group="media-band-store" role="radiogroup" aria-label="Boutique">
                {stores.map((s) => (
                  <button key={s.value} data-focusable role="radio" aria-checked={(band.store ?? "auto") === s.value} onClick={() => put({ store: s.value })} className={chip((band.store ?? "auto") === s.value)}>
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
