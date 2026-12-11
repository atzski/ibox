import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { PlatformsLogo } from "@/components/home/PlatformsLogo";
import { Icon } from "@/components/ui/Icon";
import { ConsoleIcon } from "./ConsoleIcon";
import { TILE_LOOKS, type ConsoleTileLook } from "./tileLook";
import "./consoles.css";

/**
 * Onglet Consoles (docs/ANDROID.md §55, maquette docs/design/consoles-refonte.html) : à gauche la
 * colonne des marques, chacune en case presque carrée qui montre ses consoles en dossier (deux sur
 * deux, iBox Platforms à part) ; à droite les consoles de la marque choisie, en cases presque carrées
 * où seule l'icône iiDB parle, avec un petit compteur de jeux.
 *
 * Deux niveaux, comme iiSU : la croix sur les marques, les consoles attendent en retrait ; la croix
 * dans les consoles, la colonne des marques s'efface en partie et recule. Seuls transform et opacity
 * s'animent (120 Hz). Les tailles suivent la boîte : Thor, RP4, RG405M, téléphone, Deck ou Windows.
 *
 * Purement visuel : l'écran du bas le dessine d'après l'état reçu du haut (deux écrans), la page
 * d'un seul écran d'après sa propre place. Les touches et les sons sont tenus par l'appelant.
 */
export interface ColumnBrand {
  name: string;
  consoles: number;
  games: number;
  direct?: boolean;
  /** Consoles de la marque, les plus fournies d'abord (dossier) : lues ici (un écran). */
  platformIds?: string[];
  /** Les mêmes, déjà préparées (écran du bas, reçues du haut). */
  icons?: string[];
}

export interface ColumnConsole {
  key: string;
  label: string;
  /** « 11 jeux » */
  sub: string;
  /** Nombre de jeux (compteur de la case). */
  count?: number;
  color: string;
  /** Nom court (case sans icône). */
  short?: string;
  /** Icône déjà préparée (écran du bas). */
  icon?: string;
  /** Un seul écran : l'icône est lue ici (`logos`). */
  platformId?: string;
  /** Aucun jeu : case plus terne. */
  empty?: boolean;
}

/** Tailles des cases d'après la boîte : tout tient en hauteur, rien n'est coupé. */
function measure(w: number, h: number, cols: number, items: number, brands: number) {
  const u = Math.max(9, Math.min(20, Math.min(w, h) / 24));
  const gap = u * 0.85;
  // les marques tiennent dans la hauteur (le crayon dessous) ; au-delà de six, la colonne défile
  const n = Math.max(1, Math.min(6, brands));
  const brand = Math.max(46, Math.min(124, w * 0.17, (h - u * 2.6 - gap * n) / (n * 0.92 + 0.12)));
  const areaW = w - brand * 1.16 - u * 1.3;
  const rows = Math.max(1, Math.min(3, Math.ceil(items / cols)));
  const byW = (areaW - gap * (cols - 1)) / (cols + 0.2);
  const byH = (h - gap * (rows - 1)) / (rows * 0.92 + 0.2);
  const tile = Math.max(44, Math.min(200, byW, byH));
  return { u, gap, brand, tile };
}

export function ConsoleColumns({
  brands, brand, column, items, pick, cols, away = false, reduced = false, logos = false, look = "auto", editing = false, title = false, onEdit, onLook, onBrand, onItem,
}: {
  brands: ColumnBrand[];
  brand: number;
  column: "brands" | "consoles";
  /** Consoles de la marque choisie. */
  items: ColumnConsole[];
  /** Console choisie dans la marque. */
  pick: number;
  /** Colonnes de la grille (mêmes que celles de la navigation). */
  cols: number;
  /** La croix est partie sur l'étagère des jeux (écran du haut) : le choix reste marqué, en retrait. */
  away?: boolean;
  reduced?: boolean;
  /** Lire les icônes ici (page d'un seul écran) plutôt que les recevoir. */
  logos?: boolean;
  /** Fond des cases (`tileLook.ts`). */
  look?: ConsoleTileLook;
  /** Choix du fond ouvert (crayon). */
  editing?: boolean;
  /** Format étroit (pas de carte à côté) : le nom de la marque au-dessus des consoles. */
  title?: boolean;
  /** Crayon : ouvre ou ferme le choix du fond ; absent, pas de crayon. */
  onEdit?: () => void;
  onLook?: (look: ConsoleTileLook) => void;
  onBrand: (index: number) => void;
  onItem: (index: number) => void;
}) {
  const current = brands[brand];
  const direct = !!current?.direct;
  const level = away ? "away" : direct ? "brands" : column;

  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const m = size ? measure(size.w, size.h - (title ? 28 : 0), cols, items.length, brands.length) : null;

  // la case choisie reste visible quand une colonne défile
  const railRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    railRef.current?.querySelector<HTMLElement>(".is-sel")?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [brand, reduced]);
  useEffect(() => {
    gridRef.current?.querySelector<HTMLElement>(".is-sel")?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [pick, brand, reduced]);

  const platformsAt = brands.findIndex((b) => b.direct);
  const vars = m ? ({ "--u": `${m.u}px`, "--gap": `${m.gap}px`, "--brand": `${m.brand}px`, "--tile": `${m.tile}px`, "--cols": cols } as CSSProperties) : undefined;

  return (
    <div ref={box} className="ibx-cb" data-level={level} data-look={look} style={vars}>
      {m && (
        <>
          <div ref={railRef} className="ibx-cb-rail" role="listbox" aria-label="Marques">
            {brands.map((b, i) => (
              <BrandTile key={b.name} b={b} sel={i === brand} apart={i === platformsAt && i > 0} read={logos} onTap={() => onBrand(i)} />
            ))}
            {/* crayon : sous les marques, hors des cases */}
            {onEdit && !direct && (
              <button type="button" tabIndex={-1} className={`ibx-cb-pen${editing ? " is-on" : ""}`} aria-label="Fond des cases" aria-pressed={editing} title="Fond des cases" onClick={onEdit}>
                <Icon name={editing ? "check" : "edit"} size="1em" />
              </button>
            )}
          </div>
          <div className="ibx-cb-area">
            {editing && !direct && (
              // le choix du fond : un échantillon par fond ; gauche / droite à la manette
              <div className="ibx-cb-looks" role="radiogroup" aria-label="Fond des cases">
                {TILE_LOOKS.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    tabIndex={-1}
                    role="radio"
                    aria-checked={l.id === look}
                    className={`ibx-look-swatch${l.id === look ? " is-on" : ""}`}
                    data-look={l.id}
                    style={{ "--cs-color": items[pick]?.color ?? "#FF6A5C" } as CSSProperties}
                    onClick={() => onLook?.(l.id)}
                  >
                    <span className="ibx-cb-face" />
                    <span className="ibx-look-name">{l.label}</span>
                  </button>
                ))}
              </div>
            )}
            {title && current && !direct && <div className="ibx-cb-title" data-no-i18n={current.name !== "Autres" || undefined}>{current.name}</div>}
            {!direct && (
              <div ref={gridRef} key={current?.name ?? "none"} className="ibx-cb-grid" role="listbox" aria-label={current?.name ?? "Consoles"}>
                {items.map((c, i) => (
                  <ConsoleTile key={c.key} c={c} sel={i === pick} active={i === pick && level === "consoles"} reduced={reduced} read={logos} onTap={() => onItem(i)} />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Une marque : ses consoles en dossier ; iBox Platforms, son logo. */
function BrandTile({ b, sel, apart, read, onTap }: { b: ColumnBrand; sel: boolean; apart: boolean; read: boolean; onTap: () => void }) {
  const icons = (b.icons ?? []).slice(0, 4);
  const ids = read ? (b.platformIds ?? []).slice(0, 4) : [];
  const n = Math.max(icons.length, ids.length);
  return (
    <button
      type="button"
      tabIndex={-1}
      role="option"
      aria-selected={sel}
      aria-label={b.direct ? b.name : `${b.name}, ${b.consoles === 1 ? "1 console" : `${b.consoles} consoles`}`}
      className={`ibx-cb-brand${sel ? " is-sel" : ""}${apart ? " is-apart" : ""}`}
      onClick={onTap}
    >
      <span className="ibx-cb-face" />
      {b.direct ? (
        <PlatformsLogo className="ibx-cb-platforms" />
      ) : (
        <span className="ibx-cb-folder" data-n={n === 1 ? 1 : undefined}>
          {icons.length
            ? icons.map((src, i) => <span key={i}><ConsoleIcon src={src} /></span>)
            : ids.map((id) => <span key={id}><ConsoleIcon platformId={id} px={96} /></span>)}
        </span>
      )}
    </button>
  );
}

/** Une console : case presque carrée, son icône seule et son nombre de jeux. */
function ConsoleTile({ c, sel, active, reduced, read, onTap }: {
  c: ColumnConsole; sel: boolean; active: boolean; reduced: boolean; read: boolean; onTap: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      role="option"
      aria-selected={sel}
      aria-label={`${c.label}, ${c.sub}`}
      className={`ibx-cb-tile${sel ? " is-sel" : ""}${c.empty ? " is-empty" : ""}`}
      style={{ "--cs-color": c.color } as CSSProperties}
      onClick={onTap}
    >
      <span className="ibx-cb-face" />
      <span className="ibx-cb-icon">
        <ConsoleIcon platformId={read ? c.platformId : undefined} src={c.icon} name={c.short ?? c.label} />
      </span>
      {c.count !== undefined && <span className="ibx-cb-count" aria-hidden>{c.count}</span>}
      {/* reflet qui traverse la case quand elle prend la croix */}
      {active && !reduced && <span key={c.key} className="ibx-cb-glint" aria-hidden />}
    </button>
  );
}
