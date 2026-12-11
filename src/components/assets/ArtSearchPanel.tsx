import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { sound } from "@/services/sound";
import { roundSquare } from "@/art/roundSquare";
import { humanError } from "@/services/humanError";
import {
  artSearchApi,
  defaultTarget,
  isMissingKey,
  otherKinds,
  recentArt,
  shapeOf,
  tabOf,
  TAB_LABEL,
  toPic,
  typesFor,
  type ArtPic,
  type ArtWant,
  type CatalogHits,
  type CatalogTarget,
  type IconPage,
  type OtherHit,
} from "@/services/artSearch";

/**
 * Recherche d'images unique, pensée pour la souris comme pour la manette :
 * un champ, une rangée de résultats (jeux, consoles, licences), des onglets de famille
 * (Icônes, Logos, Jaquettes…) et une seule grille. Les images du catalogue d'illustrations
 * viennent d'abord, celles des autres sources suivent dans la même grille.
 * Aperçus entiers sur fond sombre : un logo blanc se voit, rien n'est rogné.
 */
export function ArtSearchPanel({
  want,
  onPicked,
  initialQuery = "",
  placeholder,
  compact = false,
  query,
  browse = false,
  onPreview,
  franchise = false,
}: {
  want: ArtWant;
  onPicked: (pic: ArtPic) => void | Promise<void>;
  initialQuery?: string;
  placeholder?: string;
  /** hauteur de grille réduite (dans un éditeur déjà chargé) */
  compact?: boolean;
  /** champ tenu par l'écran parent : le panneau n'a pas le sien et cherche dès qu'on s'arrête d'écrire */
  query?: string;
  /** avant toute recherche, montrer toutes les icônes de licence à parcourir */
  browse?: boolean;
  /** image survolée ou sélectionnée à la manette (null : plus rien), pour un aperçu en direct */
  onPreview?: (pic: ArtPic | null) => void;
  /** icônes de franchise du catalogue seulement : ni jeux, ni consoles, ni autres sources */
  franchise?: boolean;
}) {
  const [recent] = useState(() => recentArt.list().filter((p) => !franchise || p.type === "collection_icon"));
  const [q, setQ] = useState(initialQuery);
  const [hits, setHits] = useState<CatalogHits | null>(null);
  const [target, setTarget] = useState<CatalogTarget | null>(null);
  const [groups, setGroups] = useState<{ type: string; pics: ArtPic[] }[]>([]);
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [others, setOthers] = useState<OtherHit[] | null>(null);
  const [other, setOther] = useState<OtherHit | null>(null);
  const [otherPics, setOtherPics] = useState<ArtPic[]>([]);
  const [searching, setSearching] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<string | null>(null);
  const [icons, setIcons] = useState<IconPage | null>(null);
  const ask = useRef(0);
  const otherAsk = useRef(0);
  const kinds = franchise ? [] : otherKinds(want);
  const kind = kinds.length > 0;
  const [otherNote, setOtherNote] = useState<string | null>(null);

  const openTarget = async (t: CatalogTarget, n = ask.current) => {
    setTarget(t);
    setGroups([]);
    setTab(null);
    setLoading(true);
    for (const type of typesFor(t.kind, want)) {
      try {
        const g = await artSearchApi.images(t, type);
        if (n !== ask.current) return;
        if (g) setGroups((old) => [...old, { type, pics: g.items.map(toPic) }]);
      } catch (e) {
        if (n === ask.current) setNote(humanError(e));
        break;
      }
    }
    if (n === ask.current) setLoading(false);
  };

  const openLicences = async (list: CatalogHits["licences"], n: number) => {
    setGroups([]);
    setTab(null);
    setLoading(true);
    for (const l of list.slice(0, 24)) {
      try {
        const g = await artSearchApi.images({ kind: "licence", id: l.id, name: l.name }, "collection_icon");
        if (n !== ask.current) return;
        if (g && g.items.length > 0) setGroups((old) => [...old, { type: "collection_icon", pics: g.items.map(toPic) }]);
      } catch (e) {
        if (n === ask.current) setNote(humanError(e));
        break;
      }
    }
    if (n === ask.current) setLoading(false);
  };

  const openOther = async (h: OtherHit) => {
    if (!kind) return;
    const n = ++otherAsk.current;
    setOther(h);
    setOtherPics([]);
    setOtherNote(null);
    // chaque famille s'ajoute dès qu'elle arrive ; une panne s'affiche en petit, sans rien bloquer
    for (const k of kinds) {
      try {
        const pics = await artSearchApi.otherImages(h.id, k);
        if (n !== otherAsk.current) return;
        setOtherPics((old) => [...old, ...pics.map((p) => ({ ...p, type: k }))]);
      } catch (e) {
        if (n === otherAsk.current) setOtherNote(humanError(e));
        return;
      }
    }
  };

  /** Images des autres sources pour un nom (le jeu choisi, sinon le texte cherché). */
  const findOthers = async (name: string) => {
    if (!kind) return;
    const n = ++otherAsk.current;
    try {
      const h = await artSearchApi.others(name);
      if (n !== otherAsk.current) return;
      setOthers(h);
      if (h[0]) await openOther(h[0]);
      else { setOther(null); setOtherPics([]); }
    } catch (e) {
      if (n === otherAsk.current) { setOthers([]); setOtherNote(humanError(e)); }
    }
  };

  const search = async (text = q) => {
    const words = text.trim();
    if (words.length < 2) return;
    const n = ++ask.current;
    setSearching(true);
    setError(null);
    setNote(null);
    setHits(null);
    setTarget(null);
    setGroups([]);
    setTab(null);
    setOthers(null);
    setOther(null);
    setOtherPics([]);
    const catalog = artSearchApi.catalog(words).then(
      async (h) => {
        if (n !== ask.current) return;
        if (franchise) {
          setHits({ ...h, games: [], platforms: [], licences: [] });
          await openLicences(h.licences, n);
          return;
        }
        setHits(h);
        const t = defaultTarget(h, want);
        if (t) await openTarget(t, n);
      },
      (e) => { if (n === ask.current) setNote(isMissingKey(e) ? "Clé des illustrations absente : Paramètres › Vous › Services connectés." : humanError(e)); },
    );
    await Promise.allSettled([catalog, findOthers(words)]);
    if (n === ask.current) setSearching(false);
  };

  const choose = (t: CatalogTarget) => {
    sound.play("select");
    const n = ++ask.current;
    void openTarget(t, n);
    // même jeu chez les autres sources
    if (t.kind === "game") void findOthers(t.name);
  };

  useEffect(() => {
    if (query === undefined && initialQuery.trim().length >= 2) void search(initialQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (query === undefined) return;
    if (query.trim().length < 2) {
      ask.current++;
      otherAsk.current++;
      setHits(null); setGroups([]); setOthers(null); setOtherPics([]); setNote(null); setTarget(null); setOther(null); setTab(null);
      return;
    }
    const timer = window.setTimeout(() => void search(query), 500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const idle = !hits && !others && !note && !searching;
  useEffect(() => {
    if (!browse || !idle || icons) return;
    artSearchApi.browseIcons(0).then(setIcons, () => setIcons({ icons: [], nextOffset: null }));
  }, [browse, idle, icons]);

  const pick = async (p: ArtPic) => {
    if (picking) return;
    setPicking(true);
    setError(null);
    try {
      sound.play("select");
      await onPicked(p);
      recentArt.push(p);
    } catch (e) {
      sound.play("error");
      setError(humanError(e));
    }
    setPicking(false);
  };

  // onglets : familles du catalogue dans l'ordre utile, puis celle des autres sources ; dans chacun,
  // le catalogue d'abord, les autres sources ensuite
  const tabs = useMemo(() => {
    const out: { key: string; pics: ArtPic[] }[] = [];
    const slot = (key: string) => out.find((t) => t.key === key) ?? (out.push({ key, pics: [] }), out[out.length - 1]);
    for (const g of groups) slot(tabOf(g.type)).pics.push(...g.pics);
    for (const p of otherPics) slot(tabOf(p.type ?? "")).pics.push(p);
    return out.filter((t) => t.pics.length > 0);
  }, [groups, otherPics]);
  const current = tabs.find((t) => t.key === tab) ?? tabs[0];

  // résultats : ceux du catalogue ; s'il n'a rien, ceux des autres sources
  const catalogChips = hits ? [...hits.games, ...hits.platforms, ...hits.licences].length : 0;
  const nothing = !searching && !loading && (hits !== null || note !== null) && (!kind || others !== null) && tabs.length === 0;
  const height = compact ? "max-h-[20rem]" : "max-h-[30rem]";

  return (
    <div className="flex flex-col gap-2 rounded-2xl bg-cream-deep/60 p-3">
      {/* pas de <form> : la recherche vit souvent dans le formulaire d'un éditeur */}
      {query === undefined && (
        <div className="flex gap-2">
          <input
            data-focusable
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }}
            placeholder={placeholder ?? "Jeu, console ou licence"}
            aria-label="Chercher des images"
            className="ibox-focusable h-10 min-w-0 flex-1 rounded-full bg-white px-4 font-bold text-ink [--ring-radius:999px]"
          />
          <Button type="button" icon="search" aria-label="Chercher" disabled={searching || q.trim().length < 2} onClick={() => void search()} />
        </div>
      )}

      {(catalogChips > 0 || (others && others.length > 1)) && (
        <div className="flex max-h-[5.6rem] flex-wrap gap-1.5 overflow-y-auto p-0.5" role="list" aria-label="Résultats">
          {hits?.games.map((g) => (
            <Hit key={`g${g.id}`} active={target?.kind === "game" && target.id === g.id} thumb={g.thumb} fallback="gamepad" onClick={() => choose({ kind: "game", id: g.id, name: g.name })}>
              {g.name}{g.year ? <span className="ml-1 font-semibold text-ink-faint">{g.year}</span> : null}
            </Hit>
          ))}
          {hits?.platforms.map((p) => (
            <Hit key={`p${p.id}`} active={target?.kind === "platform" && target.id === p.id} thumb={p.thumb} fallback="gamepad" onClick={() => choose({ kind: "platform", id: p.id, name: p.name })}>{p.name}</Hit>
          ))}
          {hits?.licences.map((l) => (
            <Hit key={`l${l.id}`} active={target?.kind === "licence" && target.id === l.id} thumb={l.iconUrl} fallback="sparkle" onClick={() => choose({ kind: "licence", id: l.id, name: l.name })}>{l.name}</Hit>
          ))}
          {catalogChips === 0 && others?.slice(0, 12).map((h) => (
            <Hit key={`o${h.id}`} active={other?.id === h.id} fallback="gamepad" onClick={() => { sound.play("select"); void openOther(h); }}>{h.name}</Hit>
          ))}
        </div>
      )}

      {tabs.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Famille d'images">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" data-focusable aria-selected={current?.key === t.key}
              onClick={() => { sound.play("select"); setTab(t.key); }}
              className={`ibox-focusable h-8 rounded-full px-3 text-[0.8rem] font-extrabold [--ring-radius:999px] ${current?.key === t.key ? "bg-ink text-white" : "bg-white text-ink-soft"}`}>
              {TAB_LABEL[t.key] ?? t.key}
              <span data-no-i18n className="ml-1.5 opacity-60">{t.pics.length}</span>
            </button>
          ))}
        </div>
      )}

      {note && <p className="text-[0.78rem] font-semibold text-ink-soft">{note}</p>}
      {otherNote && <p className="text-[0.78rem] font-semibold text-ink-soft">{otherNote}</p>}
      {error && <p role="alert" className="text-[0.8rem] font-bold text-peach-deep">{error}</p>}

      <div className={`min-h-0 overflow-y-auto pr-1 ${height}`}>
        {current && <PicGrid pics={current.pics} disabled={picking} onPick={(p) => void pick(p)} onPreview={onPreview} />}
        {(searching || loading) && !current && <Waiting />}
        {nothing && <p className="py-6 text-center text-[0.85rem] font-semibold text-ink-soft">Aucune image trouvée.</p>}
        {idle && recent.length > 0 && (
          <div className="mb-3">
            <div className="mb-1.5 flex items-center gap-1.5 text-[0.75rem] font-extrabold text-ink-soft"><Icon name="history" size="1em" />Récentes</div>
            <PicGrid pics={recent} disabled={picking} onPick={(p) => void pick(p)} onPreview={onPreview} />
          </div>
        )}
        {browse && idle && icons && (
          <>
            <PicGrid pics={icons.icons.map((p) => ({ ...p, type: "collection_icon" }))} disabled={picking} onPick={(p) => void pick(p)} onPreview={onPreview} />
            {icons.nextOffset != null && (
              <div className="mt-2 flex justify-center">
                <Button type="button" size="md" icon="plus" onClick={() => {
                  const at = icons.nextOffset!;
                  artSearchApi.browseIcons(at).then((page) => setIcons((old) => ({
                    icons: [...(old?.icons ?? []), ...page.icons.filter((i) => !old?.icons.some((o) => o.url === i.url))],
                    nextOffset: page.nextOffset,
                  })), () => undefined);
                }}>Plus</Button>
              </div>
            )}
          </>
        )}
        {browse && idle && !icons && <Waiting />}
      </div>
    </div>
  );
}

function Waiting() {
  return (
    <div role="status" aria-label="Chargement…" className="grid grid-cols-[repeat(auto-fill,minmax(4.75rem,1fr))] gap-2">
      {Array.from({ length: 8 }, (_, i) => <span key={i} className="aspect-square animate-pulse rounded-[12%] bg-ink/8" />)}
    </div>
  );
}

/** Un résultat : petite image et nom, sur une seule ligne qui défile. */
function Hit({ active, thumb, fallback, onClick, children }: { active: boolean; thumb?: string | null; fallback: IconName; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="listitem" data-focusable aria-pressed={active} onClick={onClick}
      className={`ibox-focusable flex h-10 shrink-0 items-center gap-2 rounded-full py-1 pr-3 pl-1.5 text-[0.8rem] font-bold [--ring-radius:999px] ${active ? "bg-ink text-white" : "bg-white text-ink"}`}>
      <span className="grid size-8 shrink-0 place-items-center">
        {thumb ? <img src={thumb} alt="" loading="lazy" onLoad={roundSquare} className="max-h-8 max-w-8 object-contain" /> : <Icon name={fallback} size={14} />}
      </span>
      <span data-no-i18n className="max-w-[13rem] truncate">{children}</span>
    </button>
  );
}

/** Grille d'aperçus : image entière, centrée, sur fond sombre (logos blancs visibles, rien de rogné). */
function PicGrid({ pics, disabled, onPick, onPreview }: { pics: ArtPic[]; disabled: boolean; onPick: (p: ArtPic) => void; onPreview?: (p: ArtPic | null) => void }) {
  const shape = shapeOf(pics[0]?.type);
  const cols = shape === "wide" ? "grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]" : shape === "logo" ? "grid-cols-[repeat(auto-fill,minmax(8rem,1fr))]" : "grid-cols-[repeat(auto-fill,minmax(4.75rem,1fr))]";
  const box = shape === "wide" ? "aspect-video" : shape === "logo" ? "aspect-[2/1]" : shape === "tall" ? "aspect-[3/4]" : "aspect-square";
  // fond sombre pour les logos seulement (souvent blancs) ; les icônes et jaquettes posées telles quelles
  const back = shape === "logo" ? "bg-[#2b3342]/85" : "";
  return (
    <div className={`grid gap-2 ${cols}`} onPointerLeave={() => onPreview?.(null)}>
      {pics.map((p) => (
        <button key={p.url} type="button" data-focusable disabled={disabled} onClick={() => onPick(p)} aria-label="Utiliser cette image"
          onPointerEnter={() => onPreview?.(p)} onFocus={() => onPreview?.(p)} onBlur={() => onPreview?.(null)}
          className={`ibox-focusable group grid place-items-center rounded-xl p-1 transition-[transform,background-color] duration-150 [--ring-radius:0.75rem] hover:scale-[1.04] hover:bg-ink/8 ${back} ${box}`}>
          <img src={p.thumb} alt="" loading="lazy" draggable={false} onLoad={roundSquare} className="max-h-full max-w-full object-contain drop-shadow-[0_2px_4px_rgba(10,20,40,0.18)]" />
        </button>
      ))}
    </div>
  );
}
