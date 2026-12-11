/**
 * Cases Application et Système de l'accueil (Android, docs/ANDROID.md §25) : leur dessin (le bonbon
 * de `TileArt`), leur ouverture et leur appui long, la liste d'ajout, le choix d'une application et
 * le panneau des réglages rapides. Ce qu'elles ouvrent : `services/shortcuts.ts`.
 */
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { Button } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Modal, MODAL_ACTIONS } from "@/components/ui/Modal";
import { TileArt } from "@/components/ui/TileArt";
import { sound } from "@/services/sound";
import { notify } from "@/services/notifications";
import { SYSTEM_TILES, appKey, removeTile, shortcutKeys, updateTile, type SystemTileId, type Tile } from "@/services/homeTiles";
import { useSettings } from "@/services/settings";
import { currentLayout } from "@/app/split";
import {
  OPEN_QUICK, SHORTCUT_MORE, appIcon, askMore, openTile, openSteps, probeShortcuts, quickSet, quickState,
  shortcutLabel, systemShortcut, type QuickState, type ShortcutChoice, type ShortcutProbe,
} from "@/services/homeShortcuts";

// fenêtre du logo, chargée à la demande (elle importe aussi ce fichier)
const AppAddDialog = lazy(() => import("./AppAddDialog").then((m) => ({ default: m.AppAddDialog })));

// ——— ce que l'appareil a ———

/** Ce que le natif a trouvé (applications connues, réglages du fabricant), relu au retour dans iBox. */
export const useShortcutProbe = create<{ probe: ShortcutProbe | null; load: () => void }>((set) => ({
  probe: null,
  load: () => void probeShortcuts().then((probe) => set({ probe })).catch(() => set({ probe: { installed: [], maker: null, music: false } })),
}));

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && useShortcutProbe.getState().probe) useShortcutProbe.getState().load();
  });
}

function useProbe(): ShortcutProbe | null {
  const probe = useShortcutProbe((s) => s.probe);
  useEffect(() => { if (!probe) useShortcutProbe.getState().load(); }, [probe]);
  return probe;
}

/** Raccourcis qu'on peut ajouter ici : le fabricant et Music in the Box seulement s'ils existent. */
export function availableSystemTiles(probe: ShortcutProbe | null): SystemTileId[] {
  return SYSTEM_TILES.filter((id) => (id === "maker" ? !!probe?.maker : id === "music" ? !!probe?.music : true));
}


/** Icône réelle d'une application (chargée une fois par session). */
export function useAppIcon(pkg: string | undefined): string | null {
  const [icon, setIcon] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setIcon(null);
    if (pkg) void appIcon(pkg).then((i) => { if (live) setIcon(i); });
    return () => { live = false; };
  }, [pkg]);
  return icon;
}

/** Bonbon d'une case Application ou Système, à la taille donnée. */
export function ShortcutArt({ tile, size }: { tile: Pick<Tile, "type" | "config">; size: number | string }) {
  const chosen = tile.type === "app" ? tile.config?.image : undefined;
  const icon = useAppIcon(tile.type === "app" && !chosen ? tile.config?.pkg : undefined);
  const id = tile.type === "system" && tile.config?.system ? tile.config.system : "app";
  return <TileArt tile={id} size={size} image={chosen ?? icon ?? undefined} fill={!!chosen} />;
}

export { openTile };

/** Choix de l'appui long d'une case (vide : rien à proposer). */
export function moreChoices(tile: Pick<Tile, "type" | "config">, probe: ShortcutProbe | null): ShortcutChoice[] {
  if (tile.type !== "system" || !tile.config?.system) return [];
  return (systemShortcut(tile.config.system).more ?? []).filter((c) => !c.needs || !probe || probe.installed.includes(c.needs));
}

/** Appui long (doigt, souris) ou clic droit : `onLong`. Le clic qui suit l'appui long est avalé. */
function useLongPress(onLong: (() => void) | undefined) {
  const timer = useRef<number | undefined>(undefined);
  const fired = useRef(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const clear = () => { window.clearTimeout(timer.current); start.current = null; };
  if (!onLong) return { fired, handlers: {} };
  return {
    fired,
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        fired.current = false;
        start.current = { x: e.clientX, y: e.clientY };
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => { fired.current = true; start.current = null; onLong(); }, 550);
      },
      onPointerMove: (e: React.PointerEvent) => {
        if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 12) clear();
      },
      onPointerUp: clear,
      onPointerCancel: clear,
      onPointerLeave: clear,
      onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); clear(); fired.current = true; onLong(); },
    },
  };
}


/**
 * Case Application ou Système dans la grille de l'accueil : le bonbon et son nom. Appui long : les
 * autres pages (Paramètres : Wi-Fi, Bluetooth… ; Jouer au PC : Moonlight, Steam Link).
 */
export function ShortcutTile({ tile, editing }: { tile: Tile; editing?: boolean }) {
  const probe = useProbe();
  const label = shortcutLabel(tile);
  const more = moreChoices(tile, probe);
  // Y ou appui long : la fenêtre de la case (ouvrir, autres pages, logo, retirer), sur toute case
  // Application ou Système ; sans elle, Y ne faisait rien sur une case d'application
  const ask = () => { sound.play("open"); askMore(tile); };
  const { fired, handlers } = useLongPress(!editing ? ask : undefined);
  return (
    <button
      data-focusable={editing ? undefined : true}
      tabIndex={editing ? -1 : undefined}
      aria-label={more.length || tile.type === "app" ? `${label}, appui long ou Y : plus de choix` : label}
      {...handlers}
      // Y (touche « f » de la manette d'iBox) : les mêmes choix que l'appui long
      onKeyDown={!editing ? (e) => { if (e.key.toLowerCase() === "f" && !e.ctrlKey && !e.metaKey) { e.preventDefault(); e.stopPropagation(); ask(); } } : undefined}
      onClick={() => {
        if (fired.current) { fired.current = false; return; }
        sound.play("enter");
        openTile(tile);
      }}
      className="ibox-focusable ibox-lift group flex h-full w-full flex-col items-center justify-center gap-2 rounded-tile [--ring-radius:var(--radius-tile)]"
    >
      <span className="grid min-h-0 w-full flex-1 place-items-center [container-type:size]">
        <ShortcutArt tile={tile} size="min(100cqw, 100cqh)" />
      </span>
      <span className="max-w-full truncate px-1 font-display text-[1rem] font-semibold text-ink" data-no-i18n={tile.type === "app" || undefined}>{label}</span>
    </button>
  );
}

/** Face d'une chaîne (accueils en chaînes et en icônes) : le bonbon au centre, le nom en bas. */
export function ShortcutFace({ tile }: { tile: Tile }) {
  return (
    <span className="absolute inset-0 grid place-items-center pb-[14%] [container-type:size]">
      <ShortcutArt tile={tile} size="min(52cqw, 62cqh)" />
    </span>
  );
}

// ——— fenêtres : appui long, réglages rapides ———

/** Fenêtres des cases (à poser une fois sous l'accueil) : choix de l'appui long, réglages rapides. */
export function ShortcutHost() {
  const [more, setMore] = useState<Tile | null>(null);
  const [quick, setQuick] = useState(false);
  useEffect(() => {
    const onMore = (e: Event) => setMore((e as CustomEvent<Tile>).detail);
    const onQuick = () => setQuick(true);
    window.addEventListener(SHORTCUT_MORE, onMore);
    window.addEventListener(OPEN_QUICK, onQuick);
    return () => { window.removeEventListener(SHORTCUT_MORE, onMore); window.removeEventListener(OPEN_QUICK, onQuick); };
  }, []);
  return (
    <>
      {more && <MoreDialog tile={more} onClose={() => setMore(null)} />}
      {quick && <QuickSettings onClose={() => setQuick(false)} />}
    </>
  );
}

/** Case posée de l'accueil qui correspond à `tile` (l'écran du haut n'envoie que sa sorte et ses réglages). */
function placedTile(tile: Pick<Tile, "type" | "config"> & { id?: string }): Tile | undefined {
  const tiles = currentLayout().tiles;
  if (tile.id) return tiles.find((t) => t.id === tile.id);
  if (tile.type === "app") return tiles.find((t) => t.type === "app" && appKey(t.config) === appKey(tile.config));
  return tiles.find((t) => t.type === "system" && t.config?.system === tile.config?.system);
}

function MoreDialog({ tile, onClose }: { tile: Tile; onClose: () => void }) {
  const probe = useProbe();
  const label = shortcutLabel(tile);
  const choices = moreChoices(tile, probe);
  const placed = placedTile(tile);
  const [logo, setLogo] = useState(false);
  // retirer : un second appui confirme (comme les options qui détruisent, docs/design/touches-manette.md)
  const [confirm, setConfirm] = useState(false);
  const save = (next: ReturnType<typeof currentLayout>) => useSettings.getState().set("homeLayout", next);
  if (logo && placed) {
    return (
      <Suspense fallback={null}>
        <AppAddDialog
          present={shortcutKeys(currentLayout())}
          edit={placed.config}
          onClose={onClose}
          onDone={(config) => { save(updateTile(currentLayout(), { ...placed, config })); onClose(); }}
        />
      </Suspense>
    );
  }
  return (
    <Modal title={label} onClose={onClose} width="30rem">
      <div data-nav-group="shortcut-more" className="flex flex-col gap-2">
        <ChoiceRow first art={<ShortcutArt tile={tile} size="2.4rem" />} label={label} onClick={() => { onClose(); openTile(tile); }} />
        {choices.map((c) => (
          <ChoiceRow key={c.label} label={c.label} onClick={() => { onClose(); void openSteps(c.steps, c.label).catch((e) => notify({ icon: "alert", tone: "warn", title: c.label, body: String(e instanceof Error ? e.message : e) })); }} />
        ))}
        {placed?.type === "app" && <ChoiceRow icon="image" label="Changer le logo" onClick={() => setLogo(true)} />}
        {placed && (
          <ChoiceRow
            icon="trash"
            label={confirm ? "Appuyez encore pour retirer" : "Retirer de l'accueil"}
            keepSound={confirm}
            onClick={() => {
              if (!confirm) return setConfirm(true);
              save(removeTile(currentLayout(), placed.id));
              sound.play("delete");
              onClose();
            }}
          />
        )}
      </div>
    </Modal>
  );
}

function ChoiceRow({ label, onClick, art, icon, first, keepSound }: { label: string; onClick: () => void; art?: ReactNode; icon?: IconName; first?: boolean; keepSound?: boolean }) {
  return (
    <button data-focusable data-autofocus={first || undefined} onClick={() => { if (!keepSound) sound.play("enter"); onClick(); }}
      className="ibox-focusable ibox-key flex h-14 items-center gap-3 px-4 text-left font-display text-[1.05rem] font-semibold [--ring-radius:var(--radius-key)]">
      {art ?? <Icon name={icon ?? "chevronRight"} size="1.1em" />}
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
}

/**
 * Réglages rapides : ce qu'iBox peut régler lui-même (son, luminosité si l'utilisateur l'a
 * autorisé) et, pour le reste (Wi-Fi, mode avion), les panneaux d'Android (`Settings.Panel`), qui
 * s'ouvrent par-dessus iBox. Relu au retour dans iBox.
 */
export function QuickSettings({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<QuickState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const read = () => void quickState().then(setState).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(() => {
    read();
    const back = () => { if (document.visibilityState === "visible") read(); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  const panel = (value: "panelWifi" | "panelVolume" | "panelInternet" | "battery" | "brightness" | "display", label: string) =>
    void openSteps([{ kind: "settings", value }], label).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  const set = (what: "volume" | "brightness", v: number) => {
    setState((s) => (s ? { ...s, [what]: v } : s));
    void quickSet(what, v).then(setState).catch((e) => {
      const msg = e instanceof Error ? e.message : String(e);
      if (what === "brightness") setState((s) => (s ? { ...s, canWriteBrightness: false } : s));
      else setError(msg);
    });
  };
  return (
    <Modal title="Réglages rapides" onClose={onClose} width="34rem">
      {!state && !error && <p className="py-6 text-center font-semibold text-ink-soft">Lecture des réglages…</p>}
      {error && <p role="alert" className="mb-3 text-[0.9rem] font-bold text-[var(--tone-red-ink)]">{error}</p>}
      {state && (
        <div data-nav-group="quick-settings" className="flex flex-col gap-3">
          <QuickRow icon="wifi" label="Wi-Fi" value={state.wifi === null ? "" : state.wifi ? (state.network ?? "Activé") : "Désactivé"}>
            <Button size="md" data-autofocus onClick={() => panel("panelWifi", "Wi-Fi")}>Choisir</Button>
          </QuickRow>
          <QuickRow icon="sound" label="Son">
            <input type="range" min={0} max={state.volumeMax} value={state.volume} data-focusable aria-label="Son" onChange={(e) => set("volume", Number(e.target.value))}
              className="ibox-focusable ibox-range min-w-0 flex-1 cursor-pointer [--ring-radius:999px]" style={{ background: "color-mix(in srgb, var(--ibox-ink) 18%, transparent)" }} />
            <Button size="md" variant="ghost" aria-label="Panneau du son d'Android" onClick={() => panel("panelVolume", "Son")}><Icon name="tune" /></Button>
          </QuickRow>
          <QuickRow icon="brightness" label="Luminosité">
            {state.canWriteBrightness ? (
              <input type="range" min={1} max={255} value={state.brightness} data-focusable aria-label="Luminosité" onChange={(e) => set("brightness", Number(e.target.value))}
                className="ibox-focusable ibox-range min-w-0 flex-1 cursor-pointer [--ring-radius:999px]" style={{ background: "color-mix(in srgb, var(--ibox-ink) 18%, transparent)" }} />
            ) : (
              <>
                <span className="min-w-0 flex-1 text-[0.85rem] font-semibold text-ink-soft">Android demande votre accord une fois.</span>
                <Button size="md" onClick={() => panel("brightness", "Luminosité")}>Autoriser</Button>
              </>
            )}
          </QuickRow>
          <QuickRow icon="battery" label="Batterie" value={state.battery === null ? "" : state.charging ? `${state.battery} % · en charge` : `${state.battery} %`}>
            <Button size="md" onClick={() => panel("battery", "Batterie")}>Détails</Button>
          </QuickRow>
          <QuickRow icon="airplane" label="Mode avion" value={state.airplane ? "Activé" : "Désactivé"}>
            <Button size="md" onClick={() => panel("panelInternet", "Mode avion")}>Changer</Button>
          </QuickRow>
        </div>
      )}
      <div className={MODAL_ACTIONS}><span /><Button variant="primary" onClick={onClose}>Terminé</Button></div>
    </Modal>
  );
}

function QuickRow({ icon, label, value, children }: { icon: IconName; label: string; value?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-14 items-center gap-3 rounded-[1.2rem] bg-cream-deep px-3 py-2">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-ink shadow-[inset_0_0_0_2px_var(--key-line-soft)]"><Icon name={icon} size="1.15em" /></span>
      <span className="w-[7.5rem] shrink-0">
        <span className="block font-display text-[1rem] font-semibold text-ink">{label}</span>
        {value && <span className="block truncate text-[0.8rem] font-bold text-ink-soft">{value}</span>}
      </span>
      <span className="flex min-w-0 flex-1 items-center justify-end gap-2">{children}</span>
    </div>
  );
}

// ——— ajouter ———

/** Section « Sur Android » de la liste d'ajout : une application, puis les raccourcis du système. */
export function AddShortcutSection({ present, onPickSystem }: { present: Set<string>; onPickSystem: (id: SystemTileId) => void }) {
  const probe = useProbe();
  const ids = availableSystemTiles(probe);
  return (
    <div className="mt-5">
      <div className="mb-2 font-display text-[1.05rem] font-semibold text-ink">Sur Android</div>
      <div data-nav-group="add-android" className="grid grid-cols-4 gap-3">
        {ids.map((id) => (
          <AddRow key={id} art={<TileArt tile={id} size="2.5rem" />} label={id === "maker" && probe?.maker ? probe.maker.label : systemShortcut(id).label}
            disabled={present.has(`system:${id}`)} onClick={() => { sound.play("select"); onPickSystem(id); }} noTranslate={id === "maker"} />
        ))}
      </div>
    </div>
  );
}

function AddRow({ art, label, onClick, disabled, noTranslate }: { art: ReactNode; label: string; onClick: () => void; disabled?: boolean; noTranslate?: boolean }) {
  return (
    <button data-focusable disabled={disabled} onClick={onClick}
      className="ibox-focusable ibox-lift flex items-center gap-3 rounded-[1.4rem] bg-cream-deep px-3 py-2.5 text-left [--ring-radius:1.4rem] disabled:opacity-40">
      <span className="shrink-0">{art}</span>
      <span className="min-w-0 font-display text-[0.98rem] leading-tight font-semibold text-ink" data-no-i18n={noTranslate || undefined}>{label}</span>
    </button>
  );
}
