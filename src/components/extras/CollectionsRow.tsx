import { DECOR_SCALE_EVENT, IMAGE_FILL, TURN_STEP, decorScale, imageFill, normalizeTurn, scaleDecorTiles, turnedWidth, type ImageScale, type ImageTurn } from "@/services/homeTiles";
import { useSettings } from "@/services/settings";
import { compat } from "@/theme/cssCompat";
import { saved } from "@/services/saved";
import { SPRING, TWEEN } from "@/motion/tokens";
import type React from "react";
import { useEffect, useMemo, useState, type FormEvent, useRef } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, Reorder, motion, useDragControls } from "motion/react";
import type { Game } from "@/domain/types";
import { ShelfView } from "@/three/lazy";

import { MODAL_ACTIONS, Modal } from "@/components/ui/Modal";
import { Button, Segmented } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { CoverImage } from "@/components/game/CoverImage";
import { useLibrary } from "@/services/library";
import { COLLECTION_COLORS, useCollections, useCollectionStyles, matchesSmartRule, type SmartRule, type Collection, type CollectionStyle } from "@/services/extras";
import { hasMedia, useMediaUrl } from "@/art/useMediaUrl";
import { invoke } from "@tauri-apps/api/core";
import { useReducedMotion, useIsDark, useScreenActive } from "@/app/shellState";
import { openedFromCollection, takeCollectionReturn } from "./collectionReturn";
import { useNav } from "@/app/navigation";
import { input } from "@/input/InputController";
import { useBack, useNavRoot } from "@/input/useInput";
import { PLATFORMS } from "@/domain/platforms";
import { sound } from "@/services/sound";
import { POKEMON, SHOWDOWN, pokemonImages } from "@/content/decorations";
import { platformOnDevice } from "@/services/capabilities";
import { humanError } from "@/services/humanError";

/**
 * Collections sur l'accueil en cases : chaque collection (ou décoration) est une case
 * (`CollectionTile`), et un seul hôte (`CollectionsHost`, monté par l'accueil) ouvre son étagère,
 * son éditeur ou celui d'une décoration. On les ouvre de partout par événement.
 */
const OPEN = "ibox:open-collection";
const EDIT = "ibox:edit-collection";
const DECOR = "ibox:edit-decor";
export const openCollection = (id: number) => window.dispatchEvent(new CustomEvent(OPEN, { detail: id }));
/** `null` : nouvelle collection. */
export const editCollection = (id: number | null) => window.dispatchEvent(new CustomEvent(EDIT, { detail: id }));
/** `null` : nouvelle décoration (image, GIF, Pokémon). */
export const editDecor = (id: number | null) => window.dispatchEvent(new CustomEvent(DECOR, { detail: id }));

/** Jeux d'une collection, dans son ordre (règle automatique ou liste, puis ordre choisi). */
export function useCollectionGames(): (c: Collection) => Game[] {
  const games = useLibrary((s) => s.realGames);
  const styles = useCollectionStyles((s) => s.styles);
  const byDb = useMemo(() => new Map(games.map((g) => [g.dbId, g])), [games]);
  return (c: Collection) => {
    const rule = styles[c.id]?.rule;
    const items = rule ? games.filter((g) => matchesSmartRule(rule, g)) : c.gameIds.map((id) => byDb.get(id)).filter((g): g is Game => !!g);
    const order = styles[c.id]?.gameOrder;
    if (!order?.length) return items;
    const positions = new Map(order.map((id, index) => [id, index]));
    return [...items].sort((a, b) => (positions.get(a.dbId!) ?? Infinity) - (positions.get(b.dbId!) ?? Infinity));
  };
}

/** Une case collection ou décoration de l'accueil ; `editing` : mode personnalisation (pas d'ouverture). */
export function CollectionTile({ collectionId, editing, scale, small }: { collectionId: number; editing?: boolean; scale?: ImageScale; /** case Média plus petite que celle d'origine (1 × 1, 1 × 2…) */ small?: boolean }) {
  const collection = useCollections((s) => s.list.find((c) => c.id === collectionId));
  const decor = useCollectionStyles((s) => !!s.styles[collectionId]?.decor);
  const gamesOf = useCollectionGames();
  if (!collection) return null;
  return decor ? (
    <DecorCard fill size={scale} small={small} collection={collection} onEdit={editing ? undefined : () => editDecor(collection.id)} />
  ) : (
    <CollectionCard
      fill
      scale={scale}
      collection={collection}
      items={gamesOf(collection)}
      onOpen={editing ? undefined : () => { sound.play("select"); openCollection(collection.id); }}
      onEdit={editing ? undefined : () => editCollection(collection.id)}
    />
  );
}

/** Étagère d'une collection ouverte, éditeurs de collection et de décoration. */
export function CollectionsHost() {
  const { list, load } = useCollections();
  const [open, setOpen] = useState<Collection | null>(null);
  const [editing, setEditing] = useState<Collection | "new" | null>(null);
  const [decorating, setDecorating] = useState<Collection | "new" | null>(null);
  const gamesOf = useCollectionGames();
  useEffect(() => void load().catch(() => undefined), [load]);
  useEffect(() => {
    const find = (id: unknown) => useCollections.getState().list.find((c) => c.id === id);
    const onOpen = (e: Event) => { const c = find((e as CustomEvent<number>).detail); if (c) setOpen(c); };
    const onEdit = (e: Event) => { const id = (e as CustomEvent<number | null>).detail; setEditing(id === null ? "new" : find(id) ?? null); };
    const onDecor = (e: Event) => { const id = (e as CustomEvent<number | null>).detail; setDecorating(id === null ? "new" : find(id) ?? null); };
    window.addEventListener(OPEN, onOpen);
    window.addEventListener(EDIT, onEdit);
    window.addEventListener(DECOR, onDecor);
    return () => {
      window.removeEventListener(OPEN, onOpen);
      window.removeEventListener(EDIT, onEdit);
      window.removeEventListener(DECOR, onDecor);
    };
  }, []);
  // retour (B, Échap) d'une fiche ouverte depuis une collection : la collection se rouvre et
  // son étagère ramène le boîtier du jeu
  const active = useScreenActive();
  const [returnGameId, setReturnGameId] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!active) return;
    const back = takeCollectionReturn();
    if (!back || useNav.getState().popped?.name !== "game") return;
    const collection = useCollections.getState().list.find((c) => c.id === back.collectionId);
    if (!collection) return;
    setReturnGameId(back.gameId);
    setOpen(collection);
  }, [active]);
  const current = open ? list.find((x) => x.id === open.id) ?? open : null;
  return (
    <>
      {editing && <CollectionEditor collection={editing === "new" ? null : editing} games={editing === "new" ? [] : gamesOf(editing)} onClose={() => setEditing(null)} />}
      {decorating && <DecorEditor decor={decorating === "new" ? null : decorating} onClose={() => setDecorating(null)} />}
      <AnimatePresence>{current && <CollectionShelf key={current.id} collection={current} games={gamesOf(current)} returnGameId={returnGameId} onClose={() => { setOpen(null); setReturnGameId(undefined); }} />}</AnimatePresence>
    </>
  );
}

export function GameLogo({ game, className, decoding }: { game?: Game; className?: string; decoding?: "sync" }) {
  const url = useMediaUrl(game ?? ({ media: [] } as unknown as Game), "logo");
  if (!game || !url) return null;
  return <img src={url} alt="" decoding={decoding} draggable={false} className={`object-contain drop-shadow-[0_3px_8px_rgba(0,0,0,0.45)] ${className ?? ""}`} />;
}
export function GameHero({ game, className, decoding }: { game?: Game; className?: string; decoding?: "sync" }) {
  const url = useMediaUrl(game ?? ({ media: [] } as unknown as Game), "hero");
  if (!game || !url) return null;
  return <img src={url} alt="" decoding={decoding} draggable={false} className={`object-cover ${className ?? ""}`} />;
}
/** Image personnalisée d'une collection (fichier local), en URL blob. */
export function useCollectionArt(id: number, kind: "logo" | "hero" | "icon", stamp?: number) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!stamp) return setUrl(null);
    let live = true;
    let made: string | null = null;
    invoke<ArrayBuffer>("collection_art_get", { id, kind }).then((b) => {
      if (!live) return;
      made = URL.createObjectURL(new Blob([b]));
      setUrl(made);
    }, () => live && setUrl(null));
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [id, kind, stamp]);
  return url;
}
const LOGO_H = { s: "h-10", m: "h-14", l: "h-20" } as const;
export const SHADE = { none: 0, light: 25, medium: 45, strong: 70 } as const;

/** Texte lisible sur la couleur d'une collection. */
function inkOn(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#ffffff";
  const n = parseInt(m[1], 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.62 ? "#2b3445" : "#ffffff";
}
export function styleFor(style: CollectionStyle | undefined, items: Game[]) {
  const pick = (id: number | undefined, kind: "logo" | "hero") => items.find((g) => g.dbId === id && hasMedia(g, kind));
  return {
    logo: pick(style?.logoGameId, "logo"),
    hero: pick(style?.heroGameId, "hero") ?? items.find((g) => hasMedia(g, "hero")),
    look: style?.look ?? "fan",
  };
}

/** Carte d'une collection : fond d'un jeu, logo choisi, jaquettes en éventail. */
const cardDetails = "translate-y-1 opacity-0 transition-[opacity,translate] duration-300 ease-out group-hover/collection:translate-y-0 group-hover/collection:opacity-100 group-has-[:focus-visible]/collection:translate-y-0 group-has-[:focus-visible]/collection:opacity-100 motion-reduce:translate-y-0 motion-reduce:transition-none";
const editReveal = `${cardDetails} pointer-events-none group-hover/collection:pointer-events-auto group-has-[:focus-visible]/collection:pointer-events-auto`;

function CollectionCard({ collection: c, items, onOpen, onEdit, draft, images, fill, scale }: { collection: Collection; items: Game[]; onOpen?: () => void; onEdit?: () => void; draft?: CollectionStyle; images?: Partial<Record<"logo" | "hero" | "icon", Pic | null>>; fill?: boolean; /** case Média de l'accueil : taille de l'icône (Petit, Moyen, Grand) */ scale?: ImageScale }) {
  const savedStyle = useCollectionStyles((st) => st.styles[c.id]);
  const style = draft ?? savedStyle;
  const { logo, hero, look } = styleFor(style, items);
  const savedLogo = useCollectionArt(c.id, "logo", style?.logoStamp);
  const logoUrl = images?.logo?.thumb ?? savedLogo;
  const savedHero = useCollectionArt(c.id, "hero", style?.heroStamp);
  const heroUrl = images?.hero?.thumb ?? savedHero;
  const savedIcon = useCollectionArt(c.id, "icon", style?.iconStamp);
  const iconUrl = images?.icon?.thumb ?? savedIcon;
  // « sans couleur » : ni fond ni teinte, l'accueil se voit derrière ; les pastilles passent en blanc
  const noColor = !!style?.noColor;
  const chip = noColor ? { background: "var(--ibox-white)", color: "var(--ibox-ink)" } : { background: c.color, color: inkOn(c.color) };
  if (style?.iconStamp || images?.icon) {
    // icône de licence seule : la carte prend sa forme carrée
    return (
      <>
        <button
          data-focusable={draft ? undefined : true}
          tabIndex={draft ? -1 : undefined}
          onClick={onOpen}
          onContextMenu={(e) => { e.preventDefault(); onEdit?.(); }}
          aria-label={`${c.name}, ${items.length} jeu${items.length > 1 ? "x" : ""}`}
          title={c.name}
          className={`group ibox-focusable ibox-lift relative ${scale ? "grid place-items-center" : "block"} ${fill ? "size-full" : "size-[12.5rem]"} [--ring-radius:1.6rem]`}
        >
          {iconUrl && <img src={iconUrl} alt="" draggable={false} style={scale ? { width: `${IMAGE_FILL[scale] * 100}%`, height: `${IMAGE_FILL[scale] * 100}%` } : undefined} className={`${scale ? "" : "h-full w-full "}object-contain drop-shadow-[0_8px_14px_rgba(10,20,40,0.35)] transition-transform duration-500 group-hover:scale-105`} />}
          <span className={`${cardDetails} absolute right-2.5 bottom-2.5 rounded-full px-2 py-0.5 text-[0.72rem] font-bold shadow-sm ring-2 ring-white/70`} style={chip}>{items.length}</span>
        </button>
        <button
          data-focusable={draft ? undefined : true}
          tabIndex={draft ? -1 : undefined}
          aria-label={`Modifier ${c.name}`}
          onClick={onEdit}
          className={`${editReveal} ibox-focusable absolute top-2.5 left-2.5 z-10 grid size-8 place-items-center rounded-full shadow-sm ring-2 ring-white/70 [--ring-radius:999px]`}
          style={chip}
        >
          <Icon name="gear" size={15} />
        </button>
      </>
    );
  }
  const covers = items.slice(0, look === "grid" ? 6 : 5);
  const shade = SHADE[style?.shade ?? (noColor ? "none" : "medium")];
  const logoH = LOGO_H[style?.logoSize ?? "m"];
  return (
    <>
      <button
        data-focusable={draft ? undefined : true}
          tabIndex={draft ? -1 : undefined}
        onClick={onOpen}
        onContextMenu={(e) => { e.preventDefault(); onEdit?.(); }}
        className={`group ibox-focusable ibox-lift relative flex ${fill ? "h-full w-full" : "h-[12.5rem] w-[19rem]"} flex-col justify-end overflow-hidden rounded-[1.6rem] text-left ${noColor ? "" : "shadow-md"} [--ring-radius:1.6rem]`}
        style={noColor ? undefined : { background: compat(`linear-gradient(150deg, ${c.color}, color-mix(in oklab, ${c.color} 60%, #1b2030))`) }}
      >
        {heroUrl ? (
          // fond choisi : toujours affiché, quel que soit le style de carte
          <img src={heroUrl} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />
        ) : look !== "grid" && look !== "plain" && (hero && <GameHero game={hero} className={`absolute inset-0 h-full w-full transition-transform duration-500 group-hover:scale-105 ${look === "hero" ? "opacity-100" : "opacity-45 mix-blend-luminosity"}`} />)}
        {shade > 0 && <span aria-hidden className="absolute inset-0" style={{ background: noColor ? `linear-gradient(180deg, transparent 20%, rgba(11, 15, 29, ${shade / 100}) 100%)` : compat(`linear-gradient(180deg, transparent 20%, color-mix(in oklab, ${c.color} ${100 - shade}%, #0b0f1d) 100%)`) }} />}
        {look === "grid" ? (
          // au plus 5rem par jaquette : dans une case large (taille libre) la mosaïque ne déborde pas en bas
          <span className="absolute inset-x-3 top-3 grid grid-cols-[repeat(6,minmax(0,5rem))] gap-1.5">
            {covers.map((g) => <span key={g.id} className="aspect-[3/4] overflow-hidden rounded-md shadow-sm ring-1 ring-[#ffffff80]"><CoverImage game={g} className="size-full" /></span>)}
          </span>
        ) : look === "fan" ? (
          <span className="absolute top-4 right-4 flex">
            {covers.map((g, i) => (
              <span
                key={g.id}
                className="-ml-6 h-[6.2rem] w-[4.5rem] overflow-hidden rounded-lg shadow-lg ring-2 ring-[#ffffffd9] transition-transform duration-300 group-hover:-translate-y-1"
                style={{ zIndex: 10 - i, transform: `rotate(${(i - (covers.length - 1) / 2) * 7}deg) translateY(${Math.abs(i - (covers.length - 1) / 2) * 5}px)` }}
              >
                <CoverImage game={g} className="size-full" />
              </span>
            ))}
          </span>
        ) : null}
        <span className="relative flex items-end gap-3 p-4">
          <span className="min-w-0 flex-1">
            {logoUrl ? <img src={logoUrl} alt="" draggable={false} className={`mb-1 ${logoH} max-w-[12rem] object-contain object-left drop-shadow-[0_3px_8px_rgba(0,0,0,0.45)]`} />
              : logo ? <GameLogo game={logo} className={`mb-1 ${logoH} max-w-[12rem] object-left`} /> : null}
            {/* sans couleur : le nom se pose sur l'accueil lui-même. Sans dégradé, il prend la couleur du
                texte de l'accueil, cerné de la couleur du fond (lisible en clair comme en sombre, et sur
                une image) ; avec un dégradé sombre, il reste blanc, l'ombre plus marquée */}
            {!style?.hideName && <span data-no-i18n className={`block truncate font-display text-[1.3rem] ${!noColor ? "text-[#ffffff] drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)]" : shade > 0 ? "text-[#ffffff] [text-shadow:0_1px_2px_rgba(0,0,0,0.75),0_2px_10px_rgba(0,0,0,0.5)]" : "text-ink [text-shadow:0_0_2px_var(--ibox-cream),0_0_6px_var(--ibox-cream),0_0_12px_var(--ibox-cream)]"}`}>{c.name}</span>}
          </span>
          <span className={`${cardDetails} shrink-0 rounded-full px-2.5 py-1 text-[0.78rem] font-bold shadow-sm ring-2 ring-white/70`} style={chip}>
            {`${items.length} jeu${items.length > 1 ? "x" : ""}`}
          </span>
        </span>
      </button>
      <button
        data-focusable={draft ? undefined : true}
          tabIndex={draft ? -1 : undefined}
        aria-label={`Modifier ${c.name}`}
        onClick={onEdit}
        className={`${editReveal} ibox-focusable absolute top-2.5 left-2.5 z-10 grid size-8 place-items-center rounded-full shadow-sm ring-2 ring-white/70 [--ring-radius:999px]`}
          style={chip}
      >
        <Icon name="gear" size={15} />
      </button>
    </>
  );
}

function CollectionEditor({ collection, games, onClose }: { collection: Collection | null; games: Game[]; onClose: () => void }) {
  const { create, update, remove, list } = useCollections();
  const { styles, setStyle } = useCollectionStyles();
  const [style, setLocalStyle] = useState<CollectionStyle>(collection ? (styles[collection.id] ?? {}) : {});
  const all = useLibrary((s) => s.realGames);
  const displayedGames = style.rule ? all.filter((game) => matchesSmartRule(style.rule!, game)) : games;
  const logos = displayedGames.filter((g) => hasMedia(g, "logo"));
  const heroes = displayedGames.filter((g) => hasMedia(g, "hero"));
  const [name, setName] = useState(collection?.name ?? "");
  const [color, setColor] = useState(collection?.color ?? COLLECTION_COLORS[list.length % COLLECTION_COLORS.length]);
  const [images, setImages] = useState<Partial<Record<"logo" | "hero" | "icon", Pic | null>>>({});
  // une vraie couleur choisie remplace « Transparent »
  const pickColor = (c: string) => { setColor(c); setLocalStyle((old) => (old.noColor ? { ...old, noColor: undefined } : old)); };
  // aperçus des fichiers importés : libérés quand l'image est remplacée ou la fenêtre fermée
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const now = new Set(Object.values(images).flatMap((p) => (p?.file ? [p.thumb] : [])));
    for (const u of previews.current) if (!now.has(u)) URL.revokeObjectURL(u);
    previews.current = now;
  }, [images]);
  useEffect(() => () => { for (const u of previews.current) URL.revokeObjectURL(u); }, []);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const createdId = useRef<number>(undefined);
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"look" | "content" | "icon">(style.iconStamp ? "icon" : "look");
  const [searching, setSearching] = useState<"logo" | "hero" | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (confirm || deleting || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    try {
      if (style.rule && ["genre", "platform"].includes(style.rule.kind) && !style.rule.value.trim()) {
        setError("Précisez le critère de la collection.");
        return;
      }
      const existingId = collection?.id ?? createdId.current;
      const id = existingId ?? await create(name, color);
      createdId.current = id;
      if (existingId !== undefined) await update(id, name, color);
      const next = { ...style };
      for (const kind of ["icon", "logo", "hero"] as const) {
        const image = images[kind];
        if (!image) continue;
        // fichier du PC : gardé tel quel (un GIF reste animé)
        if (image.file) await invoke("collection_art_import", new Uint8Array(await image.file.arrayBuffer()), { headers: { "x-id": String(id), "x-kind": kind } });
        else {
          // image d'origine, sinon sa version allégée (fichiers très lourds)
          try { await invoke("collection_art_set", { id, kind, url: image.url }); }
          catch (err) { if (!image.thumb || image.thumb === image.url) throw err; await invoke("collection_art_set", { id, kind, url: image.thumb }); }
        }
        next[`${kind}Stamp`] = Date.now();
      }
      setStyle(id, next);
      saved();
      onClose();
    } catch (err) {
      setError(humanError(err));
    } finally { submitting.current = false; setSaving(false); }
  };
  const iconMode = Boolean(style.iconStamp || images.icon);
  const clearIcon = () => { setImages((old) => ({ ...old, icon: null })); setLocalStyle({ ...style, iconStamp: undefined }); };
  const hasLogo = Boolean(style.logoGameId || style.logoStamp || images.logo);
  const rules: { kind: SmartRule["kind"] | ""; label: string; icon: IconName }[] = [
    { kind: "", label: "À la main", icon: "gamepad" },
    { kind: "unplayed", label: "Jamais lancés", icon: "play" },
    { kind: "multiplayer", label: "Multijoueur", icon: "user" },
    { kind: "genre", label: "Par genre", icon: "tune" },
    { kind: "platform", label: "Par console", icon: "disc" },
  ];
  return (
    <Modal title={collection ? "Modifier la collection" : "Nouvelle collection"} onClose={() => { if (!saving) onClose(); }} width="62rem">
      <form onSubmit={save} className="grid grid-cols-[20rem_minmax(0,1fr)] items-start gap-6">
        {/* à gauche : l'aperçu en direct et le nom, toujours visibles pendant les réglages */}
        <div className="sticky top-0 z-20 flex flex-col gap-3">
          <div className="grid min-h-[14.5rem] place-items-center rounded-2xl bg-cream-deep p-3">
            <div inert className="group/collection relative max-w-full">
              <CollectionCard collection={{ id: collection?.id ?? 0, name: name || "Nouvelle collection", color, gameIds: [] }} items={displayedGames} draft={style} images={images} />
            </div>
          </div>
          <div className="flex gap-2">
            <input
              data-focusable
              data-autofocus
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nom (ex. À finir)"
              aria-label="Nom de la collection"
              className="ibox-focusable h-12 min-w-0 flex-1 rounded-full bg-cream-deep px-5 font-bold text-ink [--ring-radius:999px]"
            />
            <button type="button" data-focusable aria-pressed={!style.hideName} aria-label={style.hideName ? "Afficher le nom" : "Masquer le nom"} title={style.hideName ? "Afficher le nom" : "Masquer le nom"} onClick={() => setLocalStyle({ ...style, hideName: !style.hideName })} className="ibox-focusable grid size-12 shrink-0 place-items-center rounded-full bg-cream-deep text-ink [--ring-radius:999px]">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>{style.hideName && <path d="M3 3l18 18"/>}</svg>
            </button>
          </div>
        </div>

        {/* à droite : les réglages */}
        <div className="flex min-w-0 flex-col gap-5">
          <Segmented
            label="Sections de la collection"
            value={tab}
            onChange={setTab}
            options={[
              { value: "look", label: "Apparence", icon: "sparkle" },
              { value: "content", label: "Contenu", icon: "gamepad" },
              { value: "icon", label: "Icône", icon: "star" },
            ]}
          />

        {tab === "content" && (
          <EditorSection label="Jeux">
            <ChipRow>
              {rules.map((r) => (
                <Chip key={r.kind} active={(style.rule?.kind ?? "") === r.kind} onClick={() => setLocalStyle({ ...style, rule: r.kind ? { kind: r.kind, value: "" } : undefined })}>
                  <Icon name={r.icon} size={16} /><span className="ml-1.5">{r.label}</span>
                </Chip>
              ))}
            </ChipRow>
            {style.rule?.kind === "genre" && (
              <div className="flex flex-wrap gap-2">
                <input data-focusable aria-label="Genre" placeholder="Ex. RPG" className="ibox-focusable h-10 min-w-0 flex-1 rounded-full bg-white px-4 font-bold text-ink [--ring-radius:999px]" value={style.rule.value}
                  onChange={(event) => setLocalStyle({ ...style, rule: { ...style.rule, kind: "genre", value: event.target.value } })} />
                <select data-focusable aria-label="Boutique du genre" className="ibox-focusable h-10 rounded-full bg-white px-4 font-bold text-ink [--ring-radius:999px]"
                  value={style.rule.source ?? ""} onChange={(event) => setLocalStyle({ ...style, rule: { ...style.rule!, source: event.target.value } })}>
                  <option value="">Toutes les boutiques</option><option value="steam">Steam</option>
                </select>
              </div>
            )}
            {style.rule?.kind === "platform" && (
              <select data-focusable aria-label="Console ou boutique" className="ibox-focusable h-10 rounded-full bg-white px-4 font-bold text-ink [--ring-radius:999px]" value={style.rule.value}
                onChange={(event) => setLocalStyle({ ...style, rule: { kind: "platform", value: event.target.value } })}>
                <option value="">Choisir…</option><option value="steam">Steam</option>
                {PLATFORMS.filter((p) => platformOnDevice(p.id)).map((platform) => <option key={platform.id} value={platform.id}>{platform.name}</option>)}
              </select>
            )}
          </EditorSection>
        )}

        {tab === "look" && iconMode && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 font-bold text-ink"><Icon name="star" size="1.1em" />Icône de licence</span>
            <Button type="button" icon="x" onClick={clearIcon}>Retirer l’icône</Button>
          </div>
        )}

        {tab === "look" && !iconMode && (
          <>
            <EditorSection label="Style">
              <ChipRow>
                {(["fan", "hero", "grid", "plain"] as const).map((k) => (
                  <Chip key={k} active={(style.look ?? "fan") === k} onClick={() => setLocalStyle({ ...style, look: k })}>
                    {k === "fan" ? "Éventail" : k === "hero" ? "Grande image" : k === "grid" ? "Mosaïque" : "Sans jaquettes"}
                  </Chip>
                ))}
              </ChipRow>
            </EditorSection>
            <EditorSection label="Couleur">
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Couleur">
                {COLLECTION_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    data-focusable
                    role="radio"
                    aria-checked={c === color && !style.noColor}
                    aria-label={c}
                    onClick={() => pickColor(c)}
                    className={`ibox-focusable size-8 rounded-full transition-transform [--ring-radius:999px] ${c === color && !style.noColor ? "scale-110 ring-[3px] ring-white" : ""}`}
                    style={{ background: c }}
                  />
                ))}
                {/* sans couleur : un damier, comme dans les logiciels de dessin */}
                <button
                  type="button"
                  data-focusable
                  role="radio"
                  aria-checked={!!style.noColor}
                  aria-label="Transparent"
                  title="Transparent"
                  onClick={() => setLocalStyle({ ...style, noColor: true })}
                  className={`ibox-focusable size-8 rounded-full shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--ibox-ink)_28%,transparent)] transition-transform [--ring-radius:999px] ${style.noColor ? "scale-110 ring-[3px] ring-white" : ""}`}
                  style={{ background: "repeating-conic-gradient(#d6cfd2 0 25%, #ffffff 0 50%) 50% / 12px 12px" }}
                />
                <label className="ibox-focusable relative grid size-8 cursor-pointer place-items-center rounded-full bg-[conic-gradient(red,yellow,lime,cyan,blue,magenta,red)] [--ring-radius:999px]" title="Couleur libre">
                  <input type="color" value={color} onChange={(e) => pickColor(e.target.value)} aria-label="Couleur libre" className="absolute inset-0 cursor-pointer opacity-0" />
                </label>
              </div>
              {style.noColor && <p className="text-[0.78rem] font-semibold text-ink-soft">Transparent : la carte n’a plus de fond, l’accueil se voit derrière. Idéal avec une image détourée en fond.</p>}
            </EditorSection>
            <EditorSection label="Logo">
              <ChipRow>
                <Chip active={!hasLogo} onClick={() => { setImages((old) => ({ ...old, logo: null })); setLocalStyle({ ...style, logoGameId: undefined, logoStamp: undefined }); }}>Aucun</Chip>
                {collection && style.logoStamp && !images.logo && <Chip active onClick={() => undefined}><CustomPreview id={collection.id} kind="logo" stamp={style.logoStamp} /></Chip>}
                {images.logo && <Chip active onClick={() => undefined}><span className="block h-9 w-24 rounded-md bg-[#2b3445] p-1"><img src={images.logo.thumb} alt="" className="h-full w-full object-contain" /></span></Chip>}
                {logos.map((g) => (
                  <Chip key={g.id} active={!style.logoStamp && !images.logo && style.logoGameId === g.dbId} onClick={() => { setImages((old) => ({ ...old, logo: null })); setLocalStyle({ ...style, logoGameId: g.dbId, logoStamp: undefined }); }} title={g.title}>
                    <span className="block h-9 w-24 rounded-md bg-[#2b3445] p-1"><GameLogo game={g} className="h-full w-full" /></span>
                  </Chip>
                ))}
                <ImportChip onPicked={(image) => { setImages((old) => ({ ...old, logo: image })); setSearching(null); }} />
                <SearchChip open={searching === "logo"} onClick={() => setSearching(searching === "logo" ? null : "logo")} />
              </ChipRow>
              {searching === "logo" && <ArtSearch kind="logo" onPicked={(image) => { setImages((old) => ({ ...old, logo: image })); setSearching(null); }} />}
              {hasLogo && (
                <SubRow label="Taille">
                  {(["s", "m", "l"] as const).map((k) => (
                    <Chip key={k} active={(style.logoSize ?? "m") === k} onClick={() => setLocalStyle({ ...style, logoSize: k })}>{k === "s" ? "Petit" : k === "m" ? "Moyen" : "Grand"}</Chip>
                  ))}
                </SubRow>
              )}
            </EditorSection>
            <EditorSection label="Fond">
              <ChipRow>
                <Chip active={!style.heroGameId && !style.heroStamp && !images.hero} onClick={() => { setImages((old) => ({ ...old, hero: null })); setLocalStyle({ ...style, heroGameId: undefined, heroStamp: undefined }); }}>Automatique</Chip>
                {collection && style.heroStamp && !images.hero && <Chip active onClick={() => undefined}><CustomPreview id={collection.id} kind="hero" stamp={style.heroStamp} /></Chip>}
                {images.hero && <Chip active onClick={() => undefined}><span className="block h-9 w-20 overflow-hidden rounded-md"><img src={images.hero.thumb} alt="" className="h-full w-full object-cover" /></span></Chip>}
                {heroes.map((g) => (
                  <Chip key={g.id} active={!style.heroStamp && !images.hero && style.heroGameId === g.dbId} onClick={() => { setImages((old) => ({ ...old, hero: null })); setLocalStyle({ ...style, heroGameId: g.dbId, heroStamp: undefined }); }} title={g.title}>
                    <span className="block h-9 w-20 overflow-hidden rounded-md"><GameHero game={g} className="h-full w-full" /></span>
                  </Chip>
                ))}
                <ImportChip onPicked={(image) => { setImages((old) => ({ ...old, hero: image })); setSearching(null); }} />
                <SearchChip open={searching === "hero"} onClick={() => setSearching(searching === "hero" ? null : "hero")} />
              </ChipRow>
              <p className="mt-1.5 text-[0.78rem] font-semibold text-ink-soft">Votre image ou un GIF animé : il s’anime sur la carte de la collection.</p>
              {searching === "hero" && <ArtSearch kind="hero" onPicked={(image) => { setImages((old) => ({ ...old, hero: image })); setSearching(null); }} />}
              <SubRow label="Dégradé">
                {(["none", "light", "medium", "strong"] as const).map((k) => (
                  <Chip key={k} active={(style.shade ?? (style.noColor ? "none" : "medium")) === k} onClick={() => setLocalStyle({ ...style, shade: k })}>{k === "none" ? "Aucun" : k === "light" ? "Léger" : k === "medium" ? "Moyen" : "Fort"}</Chip>
                ))}
              </SubRow>
            </EditorSection>
          </>
        )}

        {tab === "icon" && (
          <EditorSection label="Icône de licence">
            <ChipRow>
              <Chip active={!iconMode} onClick={clearIcon}>Aucune</Chip>
              {collection && style.iconStamp && !images.icon && <Chip active onClick={() => undefined}><CustomPreview id={collection.id} kind="icon" stamp={style.iconStamp} /></Chip>}
              {images.icon && <Chip active onClick={() => undefined}><span className="block size-9"><img src={images.icon.thumb} alt="" className="h-full w-full object-contain" /></span></Chip>}
            </ChipRow>
            <IconSearch onPicked={(image) => setImages((old) => ({ ...old, icon: image }))} />
          </EditorSection>
        )}

        {error && <p role="alert" className="text-[0.85rem] font-bold text-peach-deep">{error}</p>}
        <div className={MODAL_ACTIONS}>
          {collection ? (
            confirm ? (
              <Button
                type="button"
                icon="x"
                cue="back"
                disabled={deleting}
                onClick={async () => {
                  setDeleting(true);
                  setError(null);
                  try {
                    await remove(collection.id);
                    onClose();
                  } catch (err) {
                    setError(humanError(err));
                    setDeleting(false);
                  }
                }}
              >
                Confirmer (les jeux restent)
              </Button>
            ) : (
              <Button type="button" icon="trash" cue="back" onClick={() => setConfirm(true)}>
                Supprimer
              </Button>
            )
          ) : (
            <span />
          )}
          <Button variant="primary" type="submit" icon="check" disabled={!name.trim() || confirm || saving}>
            Enregistrer
          </Button>
        </div>
        </div>
      </form>
    </Modal>
  );
}

/** Un réglage de l'éditeur : un titre, puis ses choix (sans carte ni couleur propre). */
function EditorSection({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="font-display text-[1.05rem] font-semibold text-ink">{label}</h3>
      {children}
    </section>
  );
}
function ChipRow({ children }: { children: React.ReactNode }) {
  return <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto p-0.5">{children}</div>;
}
function SubRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="mr-1 text-[0.72rem] font-bold text-ink-soft">{label}</span>
      {children}
    </div>
  );
}
/** Image ou GIF animé du PC (fond, logo) : gardé tel quel, animation comprise. */
function ImportChip({ onPicked }: { onPicked: (image: Pic) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) { sound.play("select"); onPicked({ url: "", thumb: URL.createObjectURL(file), file }); }
      }} />
      <Chip active={false} onClick={() => input.current?.click()} title="Image ou GIF animé de votre PC">
        <Icon name="folder" size={16} /><span className="ml-1.5">Importer…</span>
      </Chip>
    </>
  );
}
function SearchChip({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <Chip active={open} onClick={onClick} title={open ? "Fermer la recherche" : "Chercher en ligne"}>
      <Icon name={open ? "x" : "search"} size={16} /><span className="ml-1.5">{open ? "Fermer la recherche" : "Chercher en ligne"}</span>
    </Chip>
  );
}
function Chip({ active, onClick, title, children }: { active: boolean; onClick: () => void; title?: string; children: React.ReactNode }) {
  return (
    <button type="button" data-focusable title={title} aria-pressed={active} onClick={onClick}
      className={`ibox-focusable flex min-h-10 items-center rounded-xl px-2.5 text-[0.85rem] font-bold [--ring-radius:0.75rem] ${active ? "bg-[var(--accent-soft)] text-ink ring-2 ring-[var(--accent)]" : "bg-cream-deep text-ink-soft"}`}>
      {children}
    </button>
  );
}

/** La collection sur l'étagère 3D, par-dessus l'accueil. */
function CollectionShelf({ collection, games, returnGameId, onClose }: { collection: Collection; games: Game[]; returnGameId?: string; onClose: () => void }) {
  const smart = useCollectionStyles((state) => !!state.styles[collection.id]?.rule);
  const reduced = useReducedMotion();
  const dark = useIsDark();
  const go = useNav((s) => s.go);
  const [editing, setEditing] = useState(false);
  const [ordering, setOrdering] = useState(false);
  // Retour : enregistré une fois (il suivait `onClose`, recréé à chaque rendu de l'accueil :
  // il repassait au-dessus de « Modifier les jeux » et le focus repartait au début de l'étagère)
  useBack(() => {
    onClose();
    return true;
  }, !editing && !ordering);
  useEffect(() => {
    const id = requestAnimationFrame(() => input.focusInitial());
    return () => cancelAnimationFrame(id);
  }, []);
  // en sortie (fondu), l'étagère n'est plus une racine de navigation : la manette revient à
  // l'accueil, sur la collection qui l'avait ouverte
  const navRoot = useNavRoot();
  return createPortal(
    <motion.div
      {...navRoot}
      role="dialog"
      aria-modal="true"
      aria-label={collection.name}
      // écran plus large que le 21:9 : l'étagère garde la largeur de la scène de l'interface
      className="fixed inset-0 z-40 flex flex-col bg-cream p-6 px-[calc(var(--stage-inset)+1.5rem)]"
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={TWEEN.fast}
    >
      <div className="flex items-center gap-4 pb-4 text-ink">
        <button
          data-focusable
          aria-label="Fermer"
          onClick={onClose}
          className="ibox-focusable ibox-key grid size-11 shrink-0 place-items-center"
        >
          <Icon name="back" size="1.4em" />
        </button>
        <ShelfTitle collection={collection} games={games} />
        <span className="text-[0.95rem] font-bold text-ink-soft">
          {`${games.length} jeu${games.length > 1 ? "x" : ""}`}
        </span>
        <span className="flex-1" />
        {games.length > 1 && (
          <button data-focusable onClick={() => { sound.play("open"); setOrdering(true); }} className="ibox-focusable ibox-key flex h-11 items-center gap-2 px-4 text-[0.95rem] text-ink">
            <Icon name="sortAlpha" size="1.1em" />
            Ordre des jeux
          </button>
        )}
        {!smart && <button
          data-focusable
          onClick={() => { sound.play("open"); setEditing(true); }}
          className="ibox-focusable ibox-key flex h-11 items-center gap-2 px-4 text-[0.95rem] text-ink"
        >
          <Icon name="plus" size="1.1em" />
          Modifier les jeux
        </button>}
      </div>
      {editing && <GamesEditor collection={collection} onClose={() => setEditing(false)} />}
      {ordering && <OrderEditor collection={collection} games={games} onClose={() => setOrdering(false)} />}
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-[1.75rem] bg-white shadow-[var(--shadow-slab)]">
        {games.length === 0 ? (
          <div className="grid h-full place-items-center text-[1rem] font-bold text-ink-soft">{smart ? "Aucun jeu ne correspond au critère." : "Collection vide : ajoutez des jeux avec « Modifier les jeux »."}</div>
        ) : <ShelfView
          games={games}
          mixed
          returnGameId={returnGameId}
          reduced={reduced}
          dark={dark}
          onOpen={(g) => {
            openedFromCollection(collection.id, g.id);
            onClose();
            // LB / RB sur la fiche : les jeux de la collection, dans son ordre
            go({ name: "game", gameId: g.id, siblings: games.map((x) => x.id) });
          }}
        />}
      </div>
    </motion.div>,
    document.body,
  );
}

function ShelfTitle({ collection, games }: { collection: Collection; games: Game[] }) {
  const style = useCollectionStyles((st) => st.styles[collection.id]);
  const { logo } = styleFor(style, games);
  return logo ? (
    <span className="flex min-w-0 items-center gap-3">
      <GameLogo game={logo} className="h-12 max-w-[14rem]" />
      <h2 data-no-i18n className="truncate font-display text-[1.4rem] font-semibold text-ink-soft">{collection.name}</h2>
    </span>
  ) : (
    <h2 data-no-i18n className="truncate font-display text-[1.8rem] font-semibold text-ink">{collection.name}</h2>
  );
}

function CustomPreview({ id, kind, stamp }: { id: number; kind: "logo" | "hero" | "icon"; stamp: number }) {
  const url = useCollectionArt(id, kind, stamp);
  return (
    <span className={`block h-9 overflow-hidden rounded-md ${kind === "logo" ? "w-24 bg-[#2b3445] p-1" : kind === "icon" ? "w-9 !overflow-visible" : "w-20"}`}>
      {url && <img src={url} alt="" className={`h-full w-full ${kind === "hero" ? "object-cover" : "object-contain"}`} />}
    </span>
  );
}

interface Found { id: number; name: string; year?: number | null }
/** Image choisie : en ligne (`url`), ou fichier du PC (`file`, GIF animé compris), avec son aperçu. */
interface Pic { url: string; thumb: string; file?: File }
/** Recherche d'un logo (iiDB ou SteamGridDB) ou d'un fond (SteamGridDB) pour une collection ; à l'écran, jamais le nom du service. */
function ArtSearch({ kind, onPicked }: { kind: "logo" | "hero"; onPicked: (image: Pic) => void }) {
  const [source, setSource] = useState<"iidb" | "sgdb">(kind === "logo" ? "iidb" : "sgdb");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const [pics, setPics] = useState<Pic[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async <T,>(f: () => Promise<T>) => {
    setBusy(true);
    setError(null);
    try { return await f(); } catch (e) { setError(humanError(e)); } finally { setBusy(false); }
  };
  const search = () => run(async () => {
    setPics(null);
    const r = source === "iidb"
      ? await invoke<Found[]>("collection_iidb_search", { q })
      : (await invoke<{ id: number; name: string }[]>("avatar_steam_search", { query: q }));
    setFound(r);
  });
  const open = (f: Found) => run(async () => {
    const r = source === "iidb"
      ? (await invoke<{ url: string; thumbnail_url?: string | null }[]>("collection_iidb_logos", { parentId: f.id })).map((a) => ({ url: a.url, thumb: a.thumbnail_url ?? a.url }))
      : await invoke<Pic[]>("collection_sgdb_images", { id: f.id, kind });
    setPics(r);
  });
  const pick = (p: Pic) => run(async () => {
    sound.play("select");
    onPicked(p);
  });
  return (
    <div className="rounded-2xl bg-cream-deep/60 p-3">
      {kind === "logo" && (
        <div className="mb-2 flex gap-2">
          {(["iidb", "sgdb"] as const).map((k) => (
            <Chip key={k} active={source === k} onClick={() => { setSource(k); setFound(null); setPics(null); }}>{k === "iidb" ? "Logos de licences" : "Logos de jeux"}</Chip>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <input
          data-focusable
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }}
          placeholder={kind === "logo" ? "Licence ou jeu (ex. Zelda, Mario)" : "Jeu (ex. Hollow Knight)"}
          aria-label={kind === "logo" ? "Chercher un logo" : "Chercher un fond"}
          className="ibox-focusable h-10 min-w-0 flex-1 rounded-full bg-white px-4 font-bold text-ink [--ring-radius:999px]"
        />
        <Button type="button" icon="search" disabled={busy || q.trim().length < 2} onClick={() => void search()}>Chercher</Button>
      </div>
      {error && <p role="alert" className="mt-2 text-[0.8rem] font-bold text-peach-deep">{error}</p>}
      {found && !pics && (
        <div className="mt-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
          {found.length === 0 && <p className="text-[0.85rem] text-ink-soft">Aucun résultat.</p>}
          {found.map((f) => (
            <Chip key={f.id} active={false} onClick={() => void open(f)}>
              <span data-no-i18n>{f.name}{f.year ? ` (${f.year})` : ""}</span>
            </Chip>
          ))}
        </div>
      )}
      {pics && (
        <div className="mt-2">
          <button type="button" data-focusable onClick={() => setPics(null)} className="ibox-focusable mb-1.5 text-[0.8rem] font-bold text-accent-text">← Résultats</button>
          {pics.length === 0 ? <p className="text-[0.85rem] text-ink-soft">Aucune image pour ce jeu.</p> : (
            <div className={`grid max-h-48 gap-2 overflow-y-auto ${kind === "logo" ? "grid-cols-3" : "grid-cols-2"}`}>
              {pics.map((p) => (
                <button key={p.url} type="button" data-focusable disabled={busy} onClick={() => void pick(p)}
                  className={`ibox-focusable overflow-hidden rounded-lg [--ring-radius:0.5rem] ${kind === "logo" ? "h-16 bg-[#2b3445] p-1.5" : "aspect-[96/31]"}`}>
                  <img src={p.thumb} alt="" loading="lazy" className={`h-full w-full ${kind === "logo" ? "object-contain" : "object-cover"}`} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface Licence { id: number; name: string; iconUrl?: string | null; games?: number | null }
interface IconPage { icons: Pic[]; nextOffset: number | null }

function IconSearch({ onPicked }: { onPicked: (image: Pic) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Licence[] | null>(null);
  const [pics, setPics] = useState<Pic[] | null>(null);
  const [catalogue, setCatalogue] = useState<IconPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await f(); } catch (e) { setError(humanError(e)); } finally { setBusy(false); }
  };
  const search = () => {
    if (busy || !q.trim()) return;
    void run(async () => {
      const results = await invoke<Licence[]>("collection_iidb_collections", { q });
      setCatalogue(null);
      setPics(null);
      setFound(results);
    });
  };
  const browse = (offset: number) => run(async () => {
    const page = await invoke<IconPage>("collection_iidb_browse", { offset });
    setCatalogue((previous) => ({
      icons: offset && previous ? [...previous.icons, ...page.icons.filter((icon) => !previous.icons.some((p) => p.url === icon.url))] : page.icons,
      nextOffset: page.nextOffset,
    }));
  });
  const open = (l: Licence) => run(async () => {
    const r = await invoke<{ url: string; thumbnail_url?: string | null }[]>("collection_iidb_icons", { collectionId: l.id });
    setPics(r.map((a) => ({ url: a.url, thumb: a.thumbnail_url ?? a.url })));
  });
  const pick = (p: Pic) => run(async () => {
    sound.play("select");
    onPicked(p);
  });
  const visibleIcons = catalogue?.icons ?? pics;
  const nextOffset = catalogue?.nextOffset;
  return (
    <div className="rounded-2xl bg-cream-deep/60 p-3">
      <div className="flex flex-wrap gap-2">
        <input
          data-focusable
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }}
          placeholder="Licence (ex. Mario, Pokémon, Zelda)"
          aria-label="Chercher une icône de licence"
          className="ibox-focusable h-10 min-w-0 flex-1 rounded-full bg-white px-4 font-bold text-ink [--ring-radius:999px]"
        />
        <Button type="button" icon="search" disabled={busy || !q.trim()} onClick={search}>Chercher</Button>
        <Button type="button" icon="grid" disabled={busy} onClick={() => catalogue ? setCatalogue(null) : void browse(0)}>
          {catalogue ? "Fermer le catalogue" : "Parcourir toutes les icônes"}
        </Button>
      </div>
      {busy && <p role="status" className="mt-2 text-[0.8rem] text-ink-soft">Chargement…</p>}
      {error && <p role="alert" className="mt-2 text-[0.8rem] font-bold text-peach-deep">{error}</p>}
      {!catalogue && found && !pics && (
        <div className="mt-2 grid max-h-52 grid-cols-4 gap-2 overflow-y-auto">
          {found.length === 0 && <p className="col-span-4 text-[0.85rem] text-ink-soft">Aucun résultat.</p>}
          {found.map((l) => (
            <button key={l.id} type="button" data-focusable disabled={busy} onClick={() => void open(l)} title={l.name}
              className="ibox-focusable flex flex-col items-center gap-1 rounded-xl bg-white p-1.5 [--ring-radius:0.75rem]">
              {l.iconUrl ? <img src={l.iconUrl} alt="" loading="lazy" className="aspect-square w-full object-contain" /> : <span className="grid aspect-square w-full place-items-center rounded-lg bg-cream-deep"><Icon name="grid" /></span>}
              <span data-no-i18n className="w-full truncate text-center text-[0.72rem] font-bold text-ink">{l.name}</span>
            </button>
          ))}
        </div>
      )}
      {visibleIcons && (
        <div className="mt-2">
          {!catalogue && <button type="button" data-focusable disabled={busy} onClick={() => setPics(null)} className="ibox-focusable mb-1.5 text-[0.8rem] font-bold text-accent-text">← Résultats</button>}
          {visibleIcons.length === 0 ? <p className="text-[0.85rem] text-ink-soft">{catalogue ? "Aucun résultat." : "Aucune icône pour cette licence."}</p> : (
            <div className="grid max-h-52 grid-cols-5 gap-2 overflow-y-auto">
              {visibleIcons.map((p) => (
                <button key={p.url} type="button" data-focusable disabled={busy} onClick={() => void pick(p)}
                  aria-label="Utiliser cette icône"
                  className="ibox-focusable aspect-square [--ring-radius:0.75rem]">
                  <img src={p.thumb} alt="" loading="lazy" className="h-full w-full object-contain" />
                </button>
              ))}
            </div>
          )}
          {nextOffset != null && (
            <div className="mt-2">
              <Button type="button" disabled={busy} onClick={() => void browse(nextOffset)}>Afficher plus d’icônes</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function OrderEditor({ collection, games, onClose }: { collection: Collection; games: Game[]; onClose: () => void }) {
  const setStyle = useCollectionStyles((s) => s.setStyle);
  return (
    <GamesOrderModal
      games={games}
      onClose={onClose}
      onSave={(ordered) => setStyle(collection.id, { ...useCollectionStyles.getState().styles[collection.id], gameOrder: ordered.map((g) => g.dbId!).filter((id) => id !== undefined) })}
    />
  );
}

/**
 * Un jeu de la liste d'ordre. À la souris, toute la rangée se saisit ; au doigt, seule la
 * poignée (le reste de la rangée fait défiler la liste). Les flèches restent pour le clavier
 * et la manette.
 */
function OrderRow({ game, first, last, onMove }: { game: Game; first: boolean; last: boolean; onMove: (delta: -1 | 1) => void }) {
  const controls = useDragControls();
  const reduced = useReducedMotion();
  const [held, setHeld] = useState(false);
  return (
    <Reorder.Item
      as="div"
      value={game}
      dragListener={false}
      dragControls={controls}
      transition={reduced ? { duration: 0 } : SPRING.snappy}
      whileDrag={{ scale: 1.02, boxShadow: "0 10px 24px -8px rgba(0,0,0,0.45)" }}
      onDragStart={() => { setHeld(true); sound.play("open"); }}
      onDragEnd={() => { setHeld(false); sound.play("select"); }}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse" && e.button === 0 && !(e.target as HTMLElement).closest("button")) controls.start(e);
      }}
      className={`relative flex items-center gap-2 rounded-xl bg-cream-deep p-2 select-none ${held ? "cursor-grabbing" : "cursor-grab"}`}
    >
      <span
        aria-hidden
        onPointerDown={(e) => { if (e.pointerType !== "mouse") controls.start(e); }}
        className="grid size-8 shrink-0 touch-none place-items-center text-ink-soft"
      >
        <Icon name="grip" size="1.1em" />
      </span>
      <span data-no-i18n className="min-w-0 flex-1 truncate font-bold">{game.title}</span>
      <button type="button" data-focusable disabled={first} aria-label={`Monter « ${game.title} »`} onClick={() => onMove(-1)} className="ibox-focusable rounded-full bg-white px-3 py-1 disabled:opacity-30">↑</button>
      <button type="button" data-focusable disabled={last} aria-label={`Descendre « ${game.title} »`} onClick={() => onMove(1)} className="ibox-focusable rounded-full bg-white px-3 py-1 disabled:opacity-30">↓</button>
    </Reorder.Item>
  );
}

/** Fenêtre « Ordre des jeux » : glisser un jeu, ou ↑ ↓ (collections, favoris de l'accueil). */
export function GamesOrderModal({ games, onSave, onClose, title = "Ordre des jeux" }: { games: Game[]; onSave: (ordered: Game[]) => void; onClose: () => void; title?: string }) {
  const [ordered, setOrdered] = useState(games);
  const move = (index: number, delta: number) => setOrdered((old) => {
    const next = [...old];
    const target = index + delta;
    if (target < 0 || target >= next.length) return old;
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  });
  return <Modal title={title} subtitle="Glissez un jeu pour le déplacer, ou utilisez les flèches." onClose={onClose} width="38rem">
    {/* la zone qui défile porte layoutScroll : les rangées se mesurent juste, et la liste défile
        toute seule quand on approche un jeu du bord */}
    <motion.div layoutScroll className="max-h-[60vh] overflow-y-auto">
      <Reorder.Group as="div" axis="y" values={ordered} onReorder={setOrdered} className="flex flex-col gap-2">
        {ordered.map((game, index) => (
          <OrderRow key={game.id} game={game} first={index === 0} last={index === ordered.length - 1} onMove={(delta) => move(index, delta)} />
        ))}
      </Reorder.Group>
    </motion.div>
    <div className={`${MODAL_ACTIONS} !justify-end`}><Button variant="primary" icon="check" onClick={() => { onSave(ordered); saved(); onClose(); }}>Enregistrer</Button></div>
  </Modal>;
}

/** Ajouter ou retirer des jeux, directement depuis la collection ouverte. */
function GamesEditor({ collection, onClose }: { collection: Collection; onClose: () => void }) {
  const all = useLibrary((s) => s.realGames);
  const setGame = useCollections((s) => s.setGame);
  const [q, setQ] = useState("");
  const [onlyIn, setOnlyIn] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const members = new Set(collection.gameIds);
  const needle = q.trim().toLowerCase();
  const shown = all
    .filter((g) => g.dbId !== undefined && (!onlyIn || members.has(g.dbId)) && (!needle || g.title.toLowerCase().includes(needle)))
    .sort((a, b) => Number(members.has(b.dbId!)) - Number(members.has(a.dbId!)) || a.title.localeCompare(b.title))
    .slice(0, 300);
  const toggle = async (g: Game) => {
    const id = g.dbId!;
    setBusy(id);
    try {
      await setGame(collection.id, id, !members.has(id));
      sound.play(members.has(id) ? "back" : "select");
    } finally { setBusy(null); }
  };
  return (
    <Modal title={`Jeux de « ${collection.name} »`} onClose={onClose} width="44rem">
      <div className="flex flex-col gap-3">
        <div className="flex gap-2">
          <input
            data-focusable
            data-autofocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Chercher un jeu"
            aria-label="Chercher un jeu"
            className="ibox-focusable h-11 min-w-0 flex-1 rounded-full bg-cream-deep px-5 font-bold text-ink [--ring-radius:999px]"
          />
          <Button type="button" icon={onlyIn ? "check" : "grid"} onClick={() => setOnlyIn((v) => !v)}>{onlyIn ? "Dans la collection" : "Tous les jeux"}</Button>
        </div>
        <p className="text-[0.82rem] font-bold text-ink-soft">{`${members.size} jeu${members.size > 1 ? "x" : ""} dans la collection · cliquez pour ajouter ou retirer`}</p>
        <div className="grid max-h-[55vh] grid-cols-[repeat(auto-fill,minmax(6.2rem,1fr))] gap-3 overflow-y-auto p-1">
          {shown.map((g) => {
            const inside = members.has(g.dbId!);
            return (
              <button
                key={g.id}
                type="button"
                data-focusable
                aria-pressed={inside}
                disabled={busy === g.dbId}
                onClick={() => void toggle(g)}
                title={g.title}
                className={`ibox-focusable relative flex flex-col gap-1 rounded-xl p-1 text-left [--ring-radius:0.75rem] ${inside ? "bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]" : "bg-cream-deep/60 opacity-75 hover:opacity-100"}`}
              >
                <span className="flex aspect-[3/4] items-end justify-center"><CoverImage game={g} rounded="rounded-lg" className="w-full shadow-sm" /></span>
                <span data-no-i18n className="truncate text-[0.72rem] font-bold text-ink">{g.title}</span>
                <span className={`absolute top-2 right-2 grid size-6 place-items-center rounded-full shadow-sm ${inside ? "bg-[var(--accent)] text-white" : "bg-white/90 text-ink-soft"}`}>
                  <Icon name={inside ? "check" : "plus"} size="0.8em" />
                </span>
              </button>
            );
          })}
        </div>
        <div className={`${MODAL_ACTIONS} !justify-end`}>
          <Button variant="primary" icon="check" onClick={onClose}>Terminé</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Décoration de l'accueil : une image ou un GIF seul, détouré, sans cadre. */
/** Place occupée par l'image dans sa case : une incrustation discrète, jamais envahissante. */
const DECOR_SCALE = { s: 0.5, m: 0.68, l: 0.86 } as const;
type DecorSize = keyof typeof DECOR_SCALE;

function DecorCard({ collection: c, onEdit, preview, fill, size, small, turn: draftTurn }: {
  collection: Collection; onEdit?: () => void; preview?: string | null; fill?: boolean; size?: DecorSize;
  /** case plus petite que la case d'origine (1 × 1, 1 × 2…) : l'image y prend plus de place */
  small?: boolean;
  /** orientation en cours de réglage (fenêtre « Modifier le média ») ; sinon celle enregistrée */
  turn?: ImageTurn;
}) {
  const stamp = useCollectionStyles((st) => st.styles[c.id]?.iconStamp);
  const savedSize = useCollectionStyles((st) => st.styles[c.id]?.decorSize);
  const savedTurn = useCollectionStyles((st) => st.styles[c.id]?.decorTurn);
  const savedFlipX = useCollectionStyles((st) => st.styles[c.id]?.decorFlipX);
  const savedFlipY = useCollectionStyles((st) => st.styles[c.id]?.decorFlipY);
  const o: ImageTurn = draftTurn ?? { turn: savedTurn, flipX: savedFlipX, flipY: savedFlipY };
  const deg = o.turn ?? 0;
  // dans une case de l'accueil : Petit, Moyen, Grand règlent la part de la case occupée par l'image
  const part = fill ? imageFill(size ?? savedSize ?? "m", small) : DECOR_SCALE[size ?? savedSize ?? "m"];
  const scale = `${fill ? Math.round(part * 100) : part * 100}%`;
  const saved = useCollectionArt(c.id, "icon", preview === undefined ? stamp : undefined);
  const url = preview === undefined ? saved : preview;
  // petit sprite (pixel art) : agrandi net, au plus 4 fois sa taille (sinon il envahit la case)
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const natural = nat ? Math.max(nat.w, nat.h) : 0;
  const pixel = natural > 0 && natural <= 160;
  // penchée ou couchée : l'image rapetisse juste assez pour tenir dans sa part de la case, quel que
  // soit l'angle (largeur en unités de conteneur : la case) ; droite ou tête en bas, rien ne change
  const leaning = normalizeTurn(deg) % 180 !== 0;
  const box: React.CSSProperties = leaning
    ? { width: turnedWidth(deg, nat ? nat.w / nat.h : 1, part, part), height: "auto", aspectRatio: nat ? `${nat.w} / ${nat.h}` : "1", ...(pixel && nat ? { maxWidth: nat.w * 4 } : {}) }
    : { width: scale, height: scale, ...(pixel ? { maxWidth: natural * 4, maxHeight: natural * 4 } : {}) };
  const live = !!onEdit;
  return (
    <>
      <motion.button
        type="button"
        data-focusable={live ? true : undefined}
        tabIndex={live ? undefined : -1}
        aria-label={c.name}
        title={live ? c.name : undefined}
        whileTap={{ scale: 0.9, rotate: -4 }}
        onClick={() => live && sound.play("select")}
        onContextMenu={(e) => { e.preventDefault(); onEdit?.(); }}
        className={`group ibox-focusable relative flex ${fill ? "size-full" : "size-[12.5rem]"} items-center justify-center [--ring-radius:1.6rem] ${leaning ? "[container-type:size]" : ""}`}
      >
        {url ? (
          // l'ombre est portée par un calque qui ne tourne pas : elle tombe toujours vers le bas, même
          // image retournée ; plus courte dans une petite case
          <span className={`absolute inset-0 flex items-center justify-center ${small ? "drop-shadow-[0_4px_6px_rgba(10,20,40,0.28)]" : "drop-shadow-[0_8px_12px_rgba(10,20,40,0.28)]"}`}>
            <img
              src={url}
              alt=""
              draggable={false}
              // petit sprite (pixel art) : agrandi net, sans flou
              onLoad={(e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; if (w > 0 && h > 0) setNat({ w, h }); }}
              style={{
                ...box,
                imageRendering: pixel ? "pixelated" : undefined,
                // le miroir d'abord (transform), puis le survol (scale), puis la rotation (rotate) :
                // l'image tourne dans le sens de la touche, retournée ou non
                rotate: deg ? `${deg}deg` : undefined,
                transform: o.flipX || o.flipY ? `scale(${o.flipX ? -1 : 1}, ${o.flipY ? -1 : 1})` : undefined,
              }}
              className="object-contain transition-[scale,rotate] duration-300 group-hover:scale-105"
            />
          </span>
        ) : (
          <span className="grid size-full place-items-center rounded-[1.6rem] border-2 border-dashed border-ink/20 text-ink-soft"><Icon name="sparkle" size="2.4rem" /></span>
        )}
      </motion.button>
      {onEdit && (
        <button
          data-focusable
          aria-label={`Modifier ${c.name}`}
          onClick={onEdit}
          className={`${editReveal} ibox-focusable absolute top-2.5 left-2.5 z-10 grid size-8 place-items-center rounded-full bg-white text-ink shadow-sm ring-2 ring-white/70 [--ring-radius:999px]`}
        >
          <Icon name="gear" size={15} />
        </button>
      )}
    </>
  );
}

const pokemonId = (name: string) => {
  const raw = name.trim().toLowerCase();
  const known = POKEMON.find(([fr, en]) => fr.toLowerCase() === raw || en === raw);
  return known ? known[1] : raw.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[\s.'’:]/g, "");
};

function PokemonPicker({ onPicked }: { onPicked: (url: string) => void }) {
  const [q, setQ] = useState("");
  const [id, setId] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const choose = (value: string) => { setMissing([]); setId(pokemonId(value)); };
  const variants = id ? pokemonImages(id, POKEMON.find((p) => p[1] === id)?.[2]) : [];
  const visible = variants.filter((v) => !missing.includes(v.url));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <input
          data-focusable
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && q.trim()) { e.preventDefault(); choose(q); } }}
          placeholder="Pokémon (ex. Pikachu, Évoli, Lucario)"
          aria-label="Chercher un Pokémon"
          className="ibox-focusable h-10 min-w-0 flex-1 rounded-full bg-white px-4 font-bold text-ink [--ring-radius:999px]"
        />
        <Button type="button" icon="search" disabled={!q.trim()} onClick={() => choose(q)}>Chercher</Button>
      </div>
      {id ? (
        <div>
          <button type="button" data-focusable onClick={() => setId(null)} className="ibox-focusable mb-1.5 text-[0.8rem] font-bold text-accent-text">← Populaires</button>
          {visible.length === 0 ? <p className="text-[0.85rem] text-ink-soft">{`Aucune image pour « ${q || id} ». Essayez son nom anglais.`}</p> : (
            <div className="grid max-h-60 grid-cols-4 gap-2 overflow-y-auto p-0.5">
              {visible.map((v) => (
                <button key={v.url} type="button" data-focusable title={v.label} aria-label={v.label} onClick={() => { sound.play("select"); onPicked(v.url); }}
                  className="ibox-focusable grid aspect-square place-items-center overflow-hidden rounded-xl bg-white p-2 [--ring-radius:0.75rem]">
                  <img src={v.url} alt="" loading="lazy" onError={() => setMissing((m) => [...m, v.url])} className={`max-h-24 max-w-full object-contain ${v.pixel ? "[image-rendering:pixelated]" : ""}`} />
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="grid max-h-52 grid-cols-5 gap-2 overflow-y-auto p-0.5">
          {POKEMON.map(([fr, en]) => (
            <button key={en} type="button" data-focusable title={fr} onClick={() => { setQ(fr); choose(en); }}
              className="ibox-focusable flex flex-col items-center gap-0.5 rounded-xl bg-white p-1.5 [--ring-radius:0.75rem]">
              <span className="grid h-14 w-full place-items-center overflow-hidden"><img src={`${SHOWDOWN}/gen5ani/${en}.gif`} alt="" loading="lazy" className="max-h-14 max-w-full object-contain [image-rendering:pixelated]" /></span>
              <span data-no-i18n className="w-full truncate text-center text-[0.7rem] font-bold text-ink">{fr}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Recherches proposées : des personnages de jeux qui rendent bien en sticker. */
const GIPHY_IDEAS = ["Kirby", "Mario", "Yoshi", "Sonic", "Pac-Man", "Link Zelda", "Pikachu", "Donkey Kong", "Mega Man", "Minecraft", "Among Us", "Pixel art"];

/**
 * Stickers GIPHY : GIF animés détourés, tout public, avec la clé du joueur (Paramètres › Accueil).
 * Sert aussi aux GIF posés sur une publication de la Communauté (`columns` : grille plus étroite).
 */
export function GiphyPicker({ onPicked, columns = 6, fieldClassName = "bg-white" }: { onPicked: (url: string) => void; columns?: number; fieldClassName?: string }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ url: string; thumb: string }[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const asked = useRef("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await f(); } catch (e) { setError(humanError(e)); } finally { setBusy(false); }
  };
  type GiphyPage = { stickers: { url: string; thumb: string }[]; next: number | null };
  const search = (text: string) => {
    if (busy || !text.trim()) return;
    setQ(text);
    asked.current = text;
    void run(async () => {
      const page = await invoke<GiphyPage>("decor_giphy_search", { q: text, offset: 0 });
      setFound(page.stickers);
      setNext(page.next);
    });
  };
  /** Page suivante quand on approche du bas de la grille. */
  const loadMore = async () => {
    if (more || busy || next === null || !found) return;
    const text = asked.current;
    setMore(true);
    try {
      const page = await invoke<GiphyPage>("decor_giphy_search", { q: text, offset: next });
      if (asked.current !== text) return;
      setFound((cur) => {
        const seen = new Set(cur?.map((st) => st.url));
        return [...(cur ?? []), ...page.stickers.filter((st) => !seen.has(st.url))];
      });
      setNext(page.next);
    } catch { setNext(null); } finally { setMore(false); }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <input
          data-focusable
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            // champ vidé : on retrouve les suggestions
            if (!e.target.value.trim()) { asked.current = ""; setFound(null); setNext(null); }
          }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); search(q); } }}
          placeholder="Personnage ou jeu (ex. Kirby, Sonic, Pac-Man)"
          aria-label="Chercher un sticker"
          className={`ibox-focusable h-10 min-w-0 flex-1 rounded-full px-4 font-bold text-ink [--ring-radius:999px] ${fieldClassName}`}
        />
        <Button type="button" icon="search" disabled={busy || !q.trim()} onClick={() => search(q)}>Chercher</Button>
      </div>
      {!found && <div className="flex flex-wrap gap-1.5">
        {GIPHY_IDEAS.map((idea) => <Chip key={idea} active={q === idea} onClick={() => search(idea)}><span data-no-i18n>{idea}</span></Chip>)}
      </div>}
      {busy && <p role="status" className="text-[0.8rem] text-ink-soft">Chargement…</p>}
      {error && <p role="alert" className="text-[0.8rem] font-bold text-peach-deep">{error}</p>}
      {found && (found.length === 0 ? <p className="text-[0.85rem] text-ink-soft">Aucun sticker trouvé.</p> : (
        <div
          className="grid max-h-[22rem] content-start gap-2 overflow-y-auto p-0.5"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          onScroll={(e) => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 240) void loadMore(); }}
        >
          {found.map((st) => (
            <button key={st.url} type="button" data-focusable aria-label="Utiliser ce sticker" onClick={() => { sound.play("select"); onPicked(st.url); }}
              className="ibox-focusable h-20 overflow-hidden rounded-xl bg-[#2b3445] p-1.5 [--ring-radius:0.75rem]">
              <img src={st.thumb} alt="" loading="lazy" className="size-full object-contain" />
            </button>
          ))}
          {more && <p role="status" className="col-span-full py-2 text-center text-[0.8rem] text-ink-soft">Chargement…</p>}
        </div>
      ))}
    </div>
  );
}

export type DecorPick = { kind: "url"; url: string; thumb: string } | { kind: "file"; file: File; thumb: string };

type ImageFamily = "pokemon" | "anime" | "icons" | "file";
const FAMILIES: [ImageFamily, string, IconName][] = [["pokemon", "Pokémon", "sparkle"], ["anime", "Animés", "play"], ["icons", "Icônes de jeux", "gamepad"], ["file", "Depuis le PC", "folder"]];

/**
 * Le sélecteur d'images commun (décorations, cases de l'accueil) : des familles de visuels, jamais
 * le nom d'un service. Seule exception : la mention exigée sous les stickers animés.
 */
export function ImagePicker({ onPicked }: { onPicked: (pick: DecorPick) => void }) {
  const [family, setFamily] = useState<ImageFamily>("pokemon");
  const fileInput = useRef<HTMLInputElement>(null);
  // les stickers animés ne s'affichent qu'une fois la clé réglée (Paramètres › Accueil)
  const [animated, setAnimated] = useState(false);
  useEffect(() => { invoke<boolean>("giphy_key_status").then(setAnimated, () => setAnimated(false)); }, []);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Famille d'images">
        {FAMILIES.filter(([k]) => k !== "anime" || animated).map(([k, label, icon]) => (
          <Chip key={k} active={family === k} onClick={() => setFamily(k)}><Icon name={icon} size="1em" />{label}</Chip>
        ))}
      </div>
      <div className="rounded-2xl bg-cream-deep/60 p-3">
        {family === "pokemon" && <PokemonPicker onPicked={(url) => onPicked({ kind: "url", url, thumb: url })} />}
        {family === "anime" && animated && (
          <>
            <GiphyPicker onPicked={(url) => onPicked({ kind: "url", url, thumb: url })} />
            <p className="mt-2 text-right text-[0.68rem] font-bold text-ink-faint" data-no-i18n>Powered by GIPHY</p>
          </>
        )}
        {family === "icons" && <IconSearch onPicked={(p) => onPicked({ kind: "url", url: p.url, thumb: p.thumb })} />}
        {family === "file" && (
          <div className="flex flex-col items-start gap-2">
            <input ref={fileInput} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) onPicked({ kind: "file", file, thumb: URL.createObjectURL(file) });
            }} />
            <Button type="button" icon="folder" onClick={() => fileInput.current?.click()}>Choisir une image ou un GIF…</Button>
            <p className="text-[0.8rem] text-ink-soft">PNG ou WebP transparents et GIF animés rendent le mieux.</p>
          </div>
        )}
      </div>
    </div>
  );
}

/** Ajouter ou modifier une décoration : icône iiDB, Pokémon animé ou image / GIF du PC. */
function DecorEditor({ decor, onClose }: { decor: Collection | null; onClose: () => void }) {
  const { create, remove, list } = useCollections();
  const setStyle = useCollectionStyles((s) => s.setStyle);
  // la taille que montre l'accueil : celle de la case (Petit, Moyen, Grand de la personnalisation)
  const [size, setSize] = useState<DecorSize>(() => (decor ? decorScale(useSettings.getState().homeLayout, decor.id, useCollectionStyles.getState().styles[decor.id]?.decorSize) : "m"));
  // la taille va aussi sur les cases de cette décoration : la leur passait avant, la fenêtre
  // semblait sans effet une fois la taille réglée depuis l'accueil
  const applySize = (id: number) => {
    const st = useSettings.getState();
    if (st.homeLayout) {
      const next = scaleDecorTiles(st.homeLayout, id, size);
      if (next !== st.homeLayout) st.set("homeLayout", next);
    }
    window.dispatchEvent(new CustomEvent(DECOR_SCALE_EVENT, { detail: { id, scale: size } }));
  };
  const [pick, setPick] = useState<DecorPick | null>(null);
  // orientation : l'angle n'est pas borné pendant le réglage (la rotation s'anime toujours dans le
  // sens de la touche, sans repartir en arrière à 360°), il l'est à l'enregistrement
  const [start] = useState(() => (decor ? useCollectionStyles.getState().styles[decor.id] : undefined));
  const [turn, setTurn] = useState(start?.decorTurn ?? 0);
  const [flipX, setFlipX] = useState(!!start?.decorFlipX);
  const [flipY, setFlipY] = useState(!!start?.decorFlipY);
  const angle = normalizeTurn(turn);
  const look = { decorTurn: angle || undefined, decorFlipX: flipX || undefined, decorFlipY: flipY || undefined };
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => { if (pick?.kind === "file") URL.revokeObjectURL(pick.thumb); }, [pick]);
  const preview = pick?.thumb ?? (decor ? undefined : null);
  const save = async () => {
    if (!pick && decor) {
      setStyle(decor.id, { ...useCollectionStyles.getState().styles[decor.id], decorSize: size, ...look });
      applySize(decor.id);
      saved();
      return onClose();
    }
    if (!pick) return;
    setSaving(true);
    setError(null);
    let created: number | undefined;
    try {
      const id = decor?.id ?? (created = await create("Décoration", COLLECTION_COLORS[list.length % COLLECTION_COLORS.length]));
      if (pick.kind === "url") await invoke("collection_art_set", { id, kind: "icon", url: pick.url });
      else await invoke("collection_art_import", new Uint8Array(await pick.file.arrayBuffer()), { headers: { "x-id": String(id), "x-kind": "icon" } });
      setStyle(id, { ...useCollectionStyles.getState().styles[id], decor: true, iconStamp: Date.now(), decorSize: size, ...look });
      applySize(id);
      saved();
      onClose();
    } catch (err) {
      if (created !== undefined) await remove(created).catch(() => undefined);
      setError(humanError(err));
      sound.play("error");
    } finally { setSaving(false); }
  };
  return (
    <Modal title={decor ? "Modifier le média" : "Ajouter un média"} onClose={() => { if (!saving) onClose(); }} width="38rem">
      <div className="flex flex-col gap-4">
        <div className="grid justify-items-center rounded-2xl bg-cream-deep p-3">
          <div inert className="group/collection relative">
            <DecorCard collection={decor ?? { id: 0, name: "Décoration", color: COLLECTION_COLORS[0], gameIds: [] }} preview={preview} size={size} turn={{ turn, flipX, flipY }} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[0.72rem] font-bold text-ink-soft">Taille</span>
          {(["s", "m", "l"] as const).map((k) => (
            <Chip key={k} active={size === k} onClick={() => setSize(k)}>{k === "s" ? "Petite" : k === "m" ? "Moyenne" : "Grande"}</Chip>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[0.72rem] font-bold text-ink-soft">Rotation</span>
          <Chip active={false} title="Tourner vers la gauche" onClick={() => setTurn((t) => t - TURN_STEP)}><Icon name="turnLeft" size="1.2em" /></Chip>
          <Chip active={false} title="Tourner vers la droite" onClick={() => setTurn((t) => t + TURN_STEP)}><Icon name="turnRight" size="1.2em" /></Chip>
          <Chip active={false} onClick={() => setTurn((t) => t + 90)}>Quart de tour</Chip>
          <span data-no-i18n className="min-w-[2.6rem] text-[0.85rem] font-bold text-ink tabular-nums">{angle}°</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[0.72rem] font-bold text-ink-soft">Miroir</span>
          <Chip active={flipX} onClick={() => setFlipX((v) => !v)}><Icon name="flip" size="1.2em" /><span className="ml-1.5">Gauche ↔ droite</span></Chip>
          <Chip active={flipY} onClick={() => setFlipY((v) => !v)}><Icon name="flip" size="1.2em" className="rotate-90" /><span className="ml-1.5">Haut ↔ bas</span></Chip>
          {(angle !== 0 || flipX || flipY) && <Chip active={false} onClick={() => { setTurn(0); setFlipX(false); setFlipY(false); }}>Image d’origine</Chip>}
        </div>
        <ImagePicker onPicked={setPick} />
        {error && <p role="alert" className="text-[0.85rem] font-bold text-peach-deep">{error}</p>}
        <div className={MODAL_ACTIONS}>
          {decor ? (
            confirm ? (
              <Button type="button" icon="trash" cue="back" disabled={saving} onClick={async () => {
                setSaving(true);
                try { await remove(decor.id); onClose(); } catch (err) { setError(humanError(err)); setSaving(false); }
              }}>Confirmer la suppression</Button>
            ) : <Button type="button" icon="trash" cue="back" onClick={() => setConfirm(true)}>Retirer</Button>
          ) : <span />}
          <Button variant="primary" type="button" icon="check" disabled={saving || (!pick && !decor)} onClick={() => void save()}>
            {decor ? "Enregistrer" : "Ajouter"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
