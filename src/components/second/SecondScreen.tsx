import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { BottomConsoles } from "@/components/consoles/BottomConsoles";
import { TileArt, type AppTileId } from "@/components/ui/TileArt";
import { AnimatePresence, motion, MotionConfig } from "motion/react";
import { SPRING, TWEEN, stagger } from "@/motion/tokens";
import { sound, type SoundCue } from "@/services/sound";
import { Icon, type IconName } from "@/components/ui/Icon";
import { BrandIcon, type BrandIconName } from "@/components/ui/BrandIcon";
import { applyAppTheme, effectiveTheme } from "@/theme/appThemes";
import { useSettings } from "@/services/settings";
import {
  applyKey,
  ingameActions,
  isTransient,
  parseControl,
  type IngameAction,
  type IngameControl,
  type IngameReply,
  keyboardRows,
  perfItems,
  playTime,
  sessionTime,
  viewOf,
  type PlayPanel,
  type SecondAchievements,
  type SecondCommand,
  type SecondDevice,
  type SecondGame,
  type SecondRevs,
  type SecondSplit,
  type SecondState,
  type SplitTabId,
  type ShortcutTarget,
} from "./model";
import { BOTTOM_SEARCH, handleTransient } from "./remote";
import { SecondRemoteView } from "@/components/remoteplay/SecondRemoteView";
import { CUSTOMIZE_HOME } from "@/app/homeTab";
import { useBack } from "@/input/useInput";
import { Backdrop } from "@/components/shell/Backdrop";
import { SplitDirect } from "./SplitDirect";
import "./second.css";

// la vraie grille de l'accueil (deux écrans, accueil en bas) : chargée à la demande
const BottomHome = lazy(() => import("./BottomHome"));
const BottomSheet = lazy(() => import("./BottomSheet"));
const BottomPlatforms = lazy(() => import("./BottomPlatforms").then((m) => ({ default: m.BottomPlatforms })));

/**
 * Écran du bas des consoles à deux écrans (AYN Thor). Page servie par la fenêtre principale
 * (`?screen=second`), sans IPC : l'état arrive par `window.__iboxSecond`, les touchers repartent
 * par `IboxSecond.send` (plugin `ibox-android`, `SecondScreen.kt`). Tout se pilote au doigt ; la
 * manette reste sur l'écran du haut. Conception : docs/ANDROID.md, « Second écran ».
 */

interface Bridge {
  send(json: string): void;
  state(): string;
  /** État de la console (`DeviceState.snapshot`, JSON) : absent des anciennes versions du pont. */
  device?(): string;
  /** Menu en jeu : partie et commandes de RetroArch (`GameControl.snapshot`, JSON, §36). */
  control?(): string;
}
declare global {
  interface Window {
    IboxSecond?: Bridge;
    __iboxSecond?: (state: SecondState) => void;
  }
}

function send(cmd: SecondCommand, cue?: SoundCue) {
  if (cue) sound.play(cue);
  window.IboxSecond?.send(JSON.stringify(cmd));
}

/** Envoi des touchers : le pont natif. */
export const SecondSend = createContext<(cmd: SecondCommand, cue?: SoundCue) => void>(send);

const LANG_RELOAD = "ibox.second.langReload";

function useSecondState(): SecondState | null {
  const [state, setState] = useState<SecondState | null>(() => {
    try {
      return JSON.parse(window.IboxSecond?.state() ?? "null") as SecondState | null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    window.__iboxSecond = (s) => {
      // réponse à un appel relayé, touche de la manette, réponse du menu en jeu : pas un état
      if (isTransient(s)) {
        if ("__ingame" in s) return void window.dispatchEvent(new CustomEvent<IngameReply>(INGAME_EVENT, { detail: s.__ingame }));
        return void handleTransient(s);
      }
      // Langue changée en haut : la traduction ne se change qu'au chargement (i18n), la page se
      // recharge donc comme la fenêtre principale ; une seule fois par langue demandée.
      if (s.lang !== document.documentElement.lang && sessionStorage.getItem(LANG_RELOAD) !== s.lang) {
        sessionStorage.setItem(LANG_RELOAD, s.lang);
        window.location.reload();
        return;
      }
      if (s.lang === document.documentElement.lang) sessionStorage.removeItem(LANG_RELOAD);
      setState(s);
    };
    send({ type: "ready" });
    return () => {
      window.__iboxSecond = undefined;
    };
  }, []);
  return state;
}

/** Minute courante (durée de la partie). */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

export function SecondScreen() {
  const state = useSecondState();
  const appTheme = useSettings(effectiveTheme);

  useEffect(() => {
    if (!state) return;
    document.documentElement.dataset.theme = state.dark ? "dark" : "light";
    document.documentElement.dataset.motion = state.reduced ? "reduced" : "full";
    applyAppTheme(appTheme);
  }, [state?.dark, state?.reduced, appTheme, state]);

  // intro, assistant, « Qui joue ? » (en haut) : le bas attend, sobre, le logo seul ; l'accueil
  // n'arrive qu'une fois le profil choisi, en fondu (§43)
  if (!state || state.setup || state.gate) {
    return (
      <div className="ibx2 is-waiting">
        <motion.div className="ibx2-wait" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={TWEEN.slow}>
          <div className="ibx2-wait-inner">
            <img src="/logo.svg" alt="" className="ibx2-wait-logo" />
            {state?.setup && <p className="ibx2-wait-text">Suivez l'assistant sur l'écran du haut.</p>}
          </div>
        </motion.div>
      </div>
    );
  }

  const view = viewOf(state);
  return (
    <MotionConfig reducedMotion={state.reduced ? "always" : "never"}>
      <div className="ibx2" style={state.game ? (gameVars(state.game.tint) as CSSProperties) : undefined}>
        {/* le fond de l'accueil couvre toute la page, barres comprises, avec le même rendu qu'en
            haut (§43) ; gardé d'une vue à l'autre (pas de fondu au changement d'onglet) */}
        {(view.kind === "nav" || view.kind === "shortcuts" || view.kind === "platforms") && <PageBackdrop away={view.kind === "nav" && view.split?.focus === "shelf"} />}
        {view.kind !== "nav" && view.kind !== "remote" && view.kind !== "sheet" && view.kind !== "platforms" && <TopBar state={state} shortcuts={view.kind === "shortcuts"} />}
        {/* `initial` : la première vue, après l'attente, arrive elle aussi en douceur */}
        <AnimatePresence mode="wait">
          <motion.main
            key={view.kind + (view.kind === "card" ? state.game?.id : view.kind === "sheet" ? view.sheet.gameId : "")}
            className="ibx2-body"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10, transition: TWEEN.exit }}
            transition={SPRING.smooth}
          >
            {view.kind === "nav" && <NavView split={view.split} revs={state.revs} />}
            {view.kind === "card" && state.game && <GameCardView game={state.game} launching={state.phase === "launching"} />}
            {view.kind === "sheet" && (
              <Suspense fallback={<div className="ibx2-nav-elsewhere" aria-busy />}>
                <BottomSheet sheet={view.sheet} />
              </Suspense>
            )}
            {view.kind === "platforms" && (
              <Suspense fallback={null}>
                <BottomPlatforms platforms={view.platforms} lang={state.lang} />
              </Suspense>
            )}
            {view.kind === "shortcuts" && <ShortcutsView state={state} />}
            {view.kind === "play" && <PlayView state={state} panels={view.panels} />}
            {view.kind === "remote" && <SecondRemoteView remote={view.remote} lang={state.lang} send={send} />}
          </motion.main>
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}

/**
 * Fond de l'accueil sous toute la page du bas (§43.10), onglet Consoles compris
 * (docs/design/consoles-cases.md). `away` : le haut a la main, un voile sombre uniforme couvre
 * le fond pour que les cases, l'anneau de la case montrée et les titres restent nets (§43.11).
 */
function PageBackdrop({ away }: { away: boolean }) {
  return <div className={`ibx2-page-backdrop${away ? " is-away" : ""}`} aria-hidden><Backdrop home /></div>;
}

/**
 * Couleurs du jeu : dégradé du fond, et touche principale aux couleurs de la console, comme la fiche
 * du jeu en haut (`theme/platformTheme.ts`, `--accent-key`).
 */
function gameVars([primary, deep]: [string, string]): Record<string, string> {
  return {
    "--ibx2-a": primary,
    "--ibx2-b": deep,
    "--accent-key": deep,
    "--accent-key-on": "#ffffff",
    "--accent-key-gradient": `linear-gradient(180deg, color-mix(in oklab, ${deep} 68%, #ffffff) 0%, ${deep} 60%, color-mix(in oklab, ${deep} 86%, #000000) 100%)`,
  };
}

// ——— Barre du haut ———

function TopBar({ state, shortcuts }: { state: SecondState; shortcuts: boolean }) {
  const now = useNow();
  const playing = state.phase === "playing";
  return (
    <header className="ibx2-top">
      <img src="/logo.svg" alt="iBox" className="ibx2-logo" />
      <span className="ibox-frame ibx2-context">
        {playing ? (
          <>
            <span className="ibx2-live" aria-hidden />
            <span>En jeu</span>
            {state.session?.startedAt && <span className="ibx2-faint">· {sessionTime(state.session.startedAt, now)}</span>}
          </>
        ) : state.phase === "launching" ? (
          <span>Lancement…</span>
        ) : (
          <span>{shortcuts ? "Raccourcis" : "Jeu choisi"}</span>
        )}
      </span>
      {playing && (
        <Tap className="ibox-btn ibox-btn-primary ibx2-return" onTap={() => send({ type: "return" }, "home")} label="Revenir à iBox">
          <Icon name="home" size="1.1em" />
          <span>Revenir à iBox</span>
        </Tap>
      )}
    </header>
  );
}

// ——— Fiche du jeu choisi ———

function GameCardView({ game, launching }: { game: SecondGame; launching: boolean }) {
  const last = game.lastPlayedAt ? new Date(game.lastPlayedAt) : null;
  return (
    <div className="ibx2-card">
      <div className="ibx2-cover-wrap">
        {game.cover ? <img className="ibx2-cover" src={game.cover} alt="" /> : <div className="ibx2-cover ibx2-cover-empty"><Icon name="disc" size="2.4em" /></div>}
      </div>
      <div className="ibx2-info">
        <span className="ibx2-platform">{game.platform}</span>
        <h1 className="ibx2-title" data-raw>{game.title}</h1>
        <p className="ibx2-meta">{[game.year, game.developer, game.genre].filter(Boolean).join(" · ")}</p>
        <div className="ibx2-stats">
          <Stat icon="clock" label="Temps de jeu" value={playTime(game.playSeconds)} />
          <Stat icon="play" label="Parties" value={String(game.playCount ?? 0)} />
          {last && <Stat icon="history" label="Dernière partie" value={last.toLocaleDateString(document.documentElement.lang || "fr", { day: "numeric", month: "short" })} />}
        </div>
        {game.summary && <p className="ibx2-summary" data-raw>{game.summary}</p>}
        <div className="ibx2-actions">
          <Tap className="ibox-btn ibox-btn-primary ibx2-btn ibx2-btn-primary" onTap={() => send({ type: "game", action: "play" })} label="Jouer" disabled={launching}>
            <Icon name="play" size="1.1em" />
            <span>{launching ? "Lancement…" : "Jouer"}</span>
          </Tap>
          <Tap className="ibox-btn ibox-btn-soft ibx2-btn" onTap={() => send({ type: "game", action: "open" }, "open")} label="Fiche du jeu">
            <Icon name="front" size="1.1em" />
            <span>Fiche</span>
          </Tap>
          <Tap className="ibox-btn ibox-btn-soft tone-yellow ibx2-btn ibx2-btn-round" onTap={() => send({ type: "game", action: "favorite" }, game.favorite ? "unfavorite" : "favorite")} label={game.favorite ? "Retirer des favoris" : "Ajouter aux favoris"} pressed={game.favorite}>
            <Icon name="star" size="1.15em" />
          </Tap>
        </div>
      </div>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  return (
    <div className="ibx2-stat">
      <Icon name={icon} size="1em" />
      <span className="ibx2-stat-label">{label}</span>
      <span className="ibx2-stat-value">{value}</span>
    </div>
  );
}

// ——— Raccourcis ———

const SHORTCUTS: { target: ShortcutTarget; label: string; icon: IconName; tone: string; cue: SoundCue }[] = [
  { target: "search", label: "Rechercher", icon: "search", tone: "blue", cue: "search" },
  { target: "collections", label: "Collections", icon: "shelf", tone: "purple", cue: "open" },
  { target: "friends", label: "Amis", icon: "smile", tone: "green", cue: "friends" },
  { target: "library", label: "Tous les jeux", icon: "grid", tone: "orange", cue: "open" },
  { target: "achievements", label: "Succès", icon: "trophy", tone: "yellow", cue: "open" },
  { target: "settings", label: "Paramètres", icon: "gear", tone: "teal", cue: "settings" },
];

function ShortcutsView({ state }: { state: SecondState }) {
  return (
    <div className="ibx2-shortcuts">
      <div className="ibx2-tiles">
        {SHORTCUTS.map((s, i) => (
          <motion.div key={s.target} initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={{ ...SPRING.pop, delay: stagger(i) }}>
            <Tap className={`ibox-key ibx2-tile tone-${s.tone}`} onTap={() => send({ type: "open", target: s.target }, s.cue)} label={s.label}>
              <span className="ibx2-tile-icon"><Icon name={s.icon} size="1.5em" /></span>
              <span className="ibx2-tile-label">{s.label}</span>
              {s.target === "friends" && state.friendsOnline > 0 && <span className="ibx2-badge">{state.friendsOnline}</span>}
              {s.target === "library" && state.libraryCount > 0 && <span className="ibx2-tile-hint">{state.libraryCount > 1 ? `${state.libraryCount} jeux` : "1 jeu"}</span>}
            </Tap>
          </motion.div>
        ))}
      </div>
      {state.collections.length > 0 && (
        <div className="ibx2-collections">
          {state.collections.slice(0, 8).map((c) => (
            <Tap key={c.id} className="ibox-chip ibx2-collection" onTap={() => send({ type: "collection", id: c.id }, "open")} label={c.name}>
              <span className="ibx2-dot" style={{ background: c.color }} />
              <span data-raw>{c.name}</span>
              <span className="ibx2-faint">{c.count}</span>
            </Tap>
          ))}
        </div>
      )}
    </div>
  );
}

// ——— Menu d'iBox (préférence « nav ») : onglets et accueil en bas, jeux en haut ———

const NAV_TABS: { id: SplitTabId; icon: BrandIconName; label: string }[] = [
  { id: "home", icon: "home", label: "Accueil" },
  { id: "consoles", icon: "consoles", label: "Consoles" },
  { id: "community", icon: "community", label: "iBox Community" },
  { id: "achievements", icon: "achievements", label: "Succès" },
];

/**
 * Menu d'iBox sur l'écran du bas : les onglets, puis l'accueil lui-même (la vraie grille d'iBox,
 * `BottomHome`) ou les cases des autres onglets. Rien de ce que montre l'écran du haut n'est répété
 * ici (heure, batterie, amis : dans la barre du haut).
 */
/**
 * Recherche de l'accueil du bas (§43) : le champ et le clavier ici, sur l'écran qu'on pilote ; les
 * jeux trouvés s'affichent en haut au fur et à mesure, en étagère 3D. Entrée (ou Valider sur le
 * clavier de la manette) passe la croix sur l'étagère du haut ; B ou la flèche la ferme.
 */
function BottomSearch({ result, onClose }: { result: { query: string; count: number } | null; onClose: () => void }) {
  const send = useContext(SecondSend);
  const [query, setQuery] = useState(result?.query ?? "");
  const field = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const close = () => {
    window.clearTimeout(timer.current);
    send({ type: "split", action: "search", query: null });
    sound.play("back");
    onClose();
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useBack(() => {
    closeRef.current();
    return "quiet";
  });
  // à l'ouverture : le champ est choisi et le clavier d'iBox s'ouvre (la page du bas n'a pas celui du système)
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const id = window.setTimeout(() => window.dispatchEvent(new CustomEvent("ibox:pad-keyboard", { detail: el })), 60);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const type = (next: string) => {
    setQuery(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => send({ type: "split", action: "search", query: next }), 90);
  };
  const submit = () => {
    window.clearTimeout(timer.current);
    if (!query.trim()) return sound.play("limit");
    send({ type: "split", action: "search", query, submit: true });
  };
  const shown = result && result.query === query && query.trim() ? result.count : null;
  return (
    <header className="ibx2-nav-head ibx2-search-head">
      <Tap className="ibx2-nav-tool" label="Fermer la recherche" onTap={close}>
        <Icon name="back" size="1.05em" />
      </Tap>
      <label className="ibx2-search">
        <Icon name="search" size="1.05em" />
        <input
          ref={field}
          data-focusable
          className="ibox-focusable"
          type="search"
          enterKeyHint="search"
          value={query}
          maxLength={60}
          placeholder="Rechercher un jeu"
          aria-label="Rechercher un jeu"
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            submit();
          }}
        />
        {shown !== null && <span className="ibx2-search-count">{shown === 0 ? "Aucun jeu" : shown === 1 ? "1 jeu" : `${shown} jeux`}</span>}
      </label>
      <Tap className="ibx2-nav-tool is-go" label="Voir les jeux en haut" onTap={submit} disabled={!shown}>
        <Icon name="chevronUp" size="1.05em" />
      </Tap>
    </header>
  );
}

export function NavView({ split, revs }: { split: SecondSplit; revs?: SecondRevs }) {
  const send = useContext(SecondSend);
  const home = split.tab === "home";
  // personnalisation de l'accueil : ici, sur l'écran où il se trouve (outils, ajout, fond, profils)
  const [editing, setEditing] = useState(false);
  const edit = (on: boolean) => {
    setEditing(on);
    send({ type: "split", action: "edit", on });
  };
  useEffect(() => {
    if (!home) setEditing(false);
  }, [home]);
  // menu rapide ou Paramètres (en haut) : la personnalisation s'ouvre ici (`customizeBottomHome`)
  const editRef = useRef(edit);
  editRef.current = edit;
  useEffect(() => {
    const open = () => editRef.current(true);
    window.addEventListener(CUSTOMIZE_HOME, open);
    return () => window.removeEventListener(CUSTOMIZE_HOME, open);
  }, []);
  // recherche (§43) : menée ici, au doigt ou au clavier de la manette ; les jeux trouvés sont en haut
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    if (!home) setSearching(false);
  }, [home]);
  useEffect(() => {
    const open = () => setSearching(true);
    window.addEventListener(BOTTOM_SEARCH, open);
    return () => window.removeEventListener(BOTTOM_SEARCH, open);
  }, []);
  // Consoles : toucher montre la case en haut, encore l'ouvre. Community et Succès gardent leur
  // page en haut : un toucher l'ouvre sur la case
  const grid = split.tab === "consoles";
  // la croix choisit en haut : la case choisie reste visible quand la grille défile
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    gridRef.current?.children[split.sel]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [split.sel, split.tab]);
  return (
    <div className="ibx2-nav">
      {/* en personnalisation, la barre de l'accueil (Ajouter… Terminé) prend sa place */}
      {home && searching && !editing && <BottomSearch result={split.search ?? null} onClose={() => setSearching(false)} />}
      {!(home && editing) && !(home && searching) && (
        <header className="ibx2-nav-head">
          <nav className="ibx2-nav-tabs" role="tablist" aria-label="Accueil">
            {NAV_TABS.map((t) => (
              <Tap key={t.id} className="ibx2-nav-tab" pressed={t.id === split.tab} label={t.label} onTap={() => send({ type: "split", action: "tab", tab: t.id })}>
                <BrandIcon name={t.icon} tone="color" size="24px" />
              </Tap>
            ))}
          </nav>
          <span className="ibx2-nav-gap" />
          {/* une seule pilule de verre derrière les outils, comme celle des onglets (§43.27) */}
          <div className="ibx2-nav-tools">
            {home && (
              <Tap className="ibx2-nav-tool" label="Personnaliser l'accueil" onTap={() => edit(true)} cue="open">
                <Icon name="edit" size="1.05em" />
              </Tap>
            )}
            <Tap className="ibx2-nav-tool" label="Rechercher" onTap={() => (home ? (sound.play("search"), setSearching(true)) : send({ type: "open", target: "search" }, "search"))}>
              <Icon name="search" size="1.05em" />
            </Tap>
            <Tap className="ibx2-nav-tool" label="Paramètres" onTap={() => send({ type: "open", target: "settings" }, "settings")}>
              <Icon name="gear" size="1.05em" />
            </Tap>
          </div>
        </header>
      )}
      {home ? (
        <Suspense fallback={<div className="ibx2-nav-elsewhere" aria-busy />}>
          <BottomHome revs={revs} editing={editing} onEditingChange={edit} searching={searching} away={split.focus === "shelf"} shown={split.shown ?? null} />
        </Suspense>
      ) : split.tab === "consoles" ? (
        // deux colonnes, les marques puis leurs consoles (docs/ANDROID.md §46)
        <BottomConsoles split={split} send={(cmd) => send(cmd)} />
      ) : split.tab === "community" || split.tab === "achievements" ? (
        // Community et Succès : leur propre mise en page (vrais logos, amis en liste, fonds et logos des jeux)
        <SplitDirect split={split} />
      ) : split.entries.length === 0 ? (
        <div className="ibx2-nav-elsewhere">
          <span className="ibx2-faint">Aucune console pour l'instant.</span>
        </div>
      ) : (
        <div ref={gridRef} className={`ibx2-nav-grid${grid ? "" : " is-direct"}`}>
          {split.entries.map((e, i) => {
            const selected = i === split.sel;
            return (
              <div key={e.key} className="ibx2-nav-cell">
                <Tap
                  className={`ibx2-nav-tile${e.cover ? " has-cover" : ""}${e.photo ? " has-photo" : ""}${e.art ? " has-art" : ""}${selected ? " is-sel" : ""}${selected && split.focus === "shelf" ? " is-away" : ""}`}
                  style={{ "--tile": e.color } as CSSProperties}
                  label={e.label}
                  pressed={selected}
                  onTap={() => send(selected || !grid ? { type: "split", action: "activate", index: i } : { type: "split", action: "select", index: i })}
                >
                  {e.cover && <img className="ibx2-nav-cover" src={e.cover} alt="" />}
                  {e.photo && <img className="ibx2-nav-photo" src={e.photo} alt="" draggable={false} />}
                  {/* application ou raccourci d'Android : son bonbon (TileArt), sans pastille d'icône */}
                  {e.art && <span className="ibx2-nav-art"><TileArt tile={e.art as AppTileId} size="min(100cqw, 100cqh)" image={e.appIcon} fill={e.appFill} /></span>}
                  {!e.art && <span className="ibx2-nav-icon"><Icon name={e.icon as IconName} size="1.1em" /></span>}
                  <span className="ibx2-nav-label">{e.label}</span>
                  <span className="ibx2-nav-sub">{e.sub}</span>
                </Tap>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ——— Pendant une partie ———

const PANEL_LABEL: Record<PlayPanel, { label: string; icon: IconName }> = {
  menu: { label: "Menu", icon: "pause" },
  achievements: { label: "Succès", icon: "trophy" },
  manual: { label: "Manuel", icon: "manual" },
  notes: { label: "Notes", icon: "chat" },
  music: { label: "Musique", icon: "sound" },
  perf: { label: "Performances", icon: "chip" },
};

function PlayView({ state, panels }: { state: SecondState; panels: PlayPanel[] }) {
  const [panel, setPanel] = useState<PlayPanel | null>(panels[0] ?? null);
  const current = panel && panels.includes(panel) ? panel : (panels[0] ?? null);
  const game = state.game;
  return (
    <div className="ibx2-play">
      <div className="ibx2-play-head">
        {game?.cover && <img className="ibx2-mini-cover" src={game.cover} alt="" />}
        <div className="ibx2-play-title">
          <span className="ibx2-platform">{game?.platform}</span>
          <strong data-raw>{game?.title ?? "Partie en cours"}</strong>
        </div>
        {panels.length > 1 && (
          <nav className={`ibx2-tabs${panels.length > 4 ? " is-compact" : ""}`} aria-label="Panneaux">
            {panels.map((p) => (
              <Tap key={p} className="ibx2-tab" pressed={p === current} onTap={() => setPanel(p)} label={PANEL_LABEL[p].label} cue="tab">
                <Icon name={PANEL_LABEL[p].icon} size="1.05em" />
                <span>{PANEL_LABEL[p].label}</span>
              </Tap>
            ))}
          </nav>
        )}
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.section key={current ?? "none"} className={`ibx2-panel${current === "menu" ? " ibx2-panel-dark" : ""}`} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={SPRING.snappy}>
          {current === "menu" && <MenuPanel />}
          {current === "achievements" && <AchievementsPanel data={state.achievements} />}
          {current === "manual" && <ManualPanel state={state} />}
          {current === "notes" && game && <NotesPanel gameId={game.id} note={state.note} lang={state.lang} />}
          {current === "music" && state.music && <MusicPanel music={state.music} />}
          {current === "perf" && <PerfPanel state={state} />}
          {!current && <p className="ibx2-empty">Bonne partie !</p>}
        </motion.section>
      </AnimatePresence>
    </div>
  );
}

// ——— Menu en jeu (docs/ANDROID.md §36) ———

const INGAME_EVENT = "ibx2-ingame";
type Step = "busy" | "done" | "error";

/**
 * Menu en jeu de l'écran du bas : celui du PC (`overlay/IngameMenu.tsx`), même fond sombre, mêmes
 * boutons et mêmes mots, joué au doigt. Le jeu garde la manette et l'écran du haut : chaque action
 * part au natif (`SecondScreen.kt` → `GameControl.kt`), qui parle à RetroArch par ses commandes
 * réseau ou ramène iBox devant. Charger et quitter demandent un second appui, comme sur le PC.
 */
function MenuPanel() {
  const [control, setControl] = useState<IngameControl>(() => parseControl(window.IboxSecond?.control?.()));
  const [armed, setArmed] = useState<"load" | "quit" | null>(null);
  const [steps, setSteps] = useState<Partial<Record<IngameAction, Step>>>({});
  const [paused, setPaused] = useState(false);

  // l'émulateur est connu juste après le lancement : relu tant que le panneau est ouvert
  useEffect(() => {
    const t = window.setInterval(() => setControl(parseControl(window.IboxSecond?.control?.())), 2000);
    return () => window.clearInterval(t);
  }, []);

  // réponses du natif ; l'état affiché revient au repos après un instant
  useEffect(() => {
    const timers: number[] = [];
    const on = (e: Event) => {
      const r = (e as CustomEvent<IngameReply>).detail;
      if (r.action === "quit") return;
      sound.play(r.ok ? (r.action === "save" ? "save" : "confirm") : "error");
      if (r.ok && r.action === "pause") setPaused((p) => !p);
      if (r.ok && r.action === "load") setPaused(false);
      setSteps((s) => ({ ...s, [r.action]: r.ok ? "done" : "error" }));
      timers.push(window.setTimeout(() => setSteps((s) => ({ ...s, [r.action]: undefined })), 2500));
    };
    window.addEventListener(INGAME_EVENT, on);
    return () => {
      window.removeEventListener(INGAME_EVENT, on);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  // un bouton armé se désarme seul
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(null), 4000);
    return () => window.clearTimeout(t);
  }, [armed]);

  const run = (action: IngameAction) => {
    if (steps[action] === "busy") return;
    if ((action === "load" || action === "quit") && armed !== action) {
      sound.play("select");
      return setArmed(action);
    }
    setArmed(null);
    if (action === "quit") sound.play("power");
    else setSteps((s) => ({ ...s, [action]: "busy" }));
    send({ type: "ingame", action });
  };

  const rows = ingameActions(control).map((id) => menuRow(id, { armed, step: steps[id], paused }));
  return (
    <div className="ibx2-ingame">
      <div className="ibx2-ingame-head">
        <span className="ibx2-ingame-chip">
          <Icon name="pause" size="0.95em" />
          <span>Menu en jeu</span>
        </span>
      </div>
      <div className="ibx2-ingame-grid">
        {rows.map((r) => (
          <Tap
            key={r.id}
            className={`ibx2-ingame-btn${r.danger ? " is-danger" : ""}${r.lit ? " is-lit" : ""}${r.wide ? " is-wide" : ""}`}
            label={r.label}
            disabled={r.disabled}
            onTap={() => run(r.id)}
          >
            <span className="ibx2-ingame-icon"><Icon name={r.icon} size="1.15rem" /></span>
            <span className="ibx2-ingame-label">{r.label}</span>
          </Tap>
        ))}
      </div>
      <p className="ibx2-ingame-note">
        {control.retroarch
          ? "RetroArch montre l'emplacement d'état choisi sur l'écran du jeu. Les captures rejoignent Mes captures au retour."
          : control.playing
            ? "Pause et états : avec RetroArch. Les autres émulateurs ont leur propre menu ; Revenir à iBox est en haut de cet écran."
            : "Le menu se remplit dès que le jeu a démarré. Revenir à iBox : en haut de cet écran."}
      </p>
    </div>
  );
}

interface MenuRow {
  id: IngameAction;
  icon: IconName;
  label: string;
  danger?: boolean;
  /** Fond clair : action réussie (comme le bouton choisi du menu du PC). */
  lit?: boolean;
  disabled?: boolean;
  /** Toute la largeur (quitter). */
  wide?: boolean;
}

/** Bouton du menu en jeu : mêmes mots et icônes que le menu du PC. */
function menuRow(id: IngameAction, { armed, step, paused }: { armed: "load" | "quit" | null; step?: Step; paused: boolean }): MenuRow {
  const done = step === "done";
  switch (id) {
    case "pause":
      return { id, icon: paused ? "play" : "pause", label: step === "error" ? "RetroArch n'a pas répondu" : paused ? "Reprendre" : "Mettre en pause", disabled: step === "busy" };
    case "save":
      return {
        id,
        icon: done ? "check" : "download",
        label: done ? "État sauvegardé" : step === "busy" ? "Sauvegarde…" : step === "error" ? "RetroArch n'a pas répondu" : "Sauvegarder l'état",
        lit: done,
        disabled: step === "busy",
      };
    case "load":
      if (armed === "load") return { id, icon: "history", label: "Confirmer : charger", danger: true };
      return { id, icon: done ? "check" : "history", label: done ? "État chargé" : step === "error" ? "RetroArch n'a pas répondu" : "Charger l'état", lit: done, disabled: step === "busy" };
    case "slotMinus":
      return { id, icon: "chevronLeft", label: "Emplacement précédent", disabled: step === "busy" };
    case "slotPlus":
      return { id, icon: "chevronRight", label: "Emplacement suivant", disabled: step === "busy" };
    case "screenshot":
      return {
        id,
        icon: done ? "check" : "camera",
        label: done ? "Capture gardée" : step === "busy" ? "Enregistrement…" : step === "error" ? "Capture impossible" : "Garder une capture",
        lit: done,
        disabled: step === "busy",
      };
    case "quit":
      return armed === "quit" ? { id, icon: "power", label: "Confirmer : quitter", danger: true, wide: true } : { id, icon: "power", label: "Quitter le jeu", wide: true };
  }
}

/**
 * Performances pendant la partie (docs/ANDROID.md §32) : ce qu'Android laisse lire à iBox, relu
 * toutes les 5 s par le pont de la page du bas (`IboxSecond.device()`), seulement quand le
 * panneau est ouvert. Les images par seconde de l'émulateur ne sont pas lisibles depuis une autre
 * application : RetroArch les affiche lui-même si « Compteur d'images » est coché.
 */
function PerfPanel({ state }: { state: SecondState }) {
  const [device, setDevice] = useState<SecondDevice | null>(null);
  const now = useNow();
  useEffect(() => {
    const read = () => {
      try {
        const raw = window.IboxSecond?.device?.();
        setDevice(raw ? (JSON.parse(raw) as SecondDevice) : null);
      } catch {
        setDevice(null);
      }
    };
    read();
    const t = window.setInterval(read, 5_000);
    return () => window.clearInterval(t);
  }, []);
  const items = perfItems(device);
  return (
    <div className="ibx2-perf">
      <div className="ibx2-perf-grid">
        {state.session?.startedAt && (
          <div className="ibx2-perf-item">
            <span className="ibx2-perf-label">Partie</span>
            <span className="ibx2-perf-value">{sessionTime(state.session.startedAt, now)}</span>
          </div>
        )}
        {items.map((it) => (
          <div key={it.key} className={`ibx2-perf-item is-${it.tone}`}>
            <span className="ibx2-perf-label">{it.label}</span>
            <span className="ibx2-perf-value">{it.value}</span>
            {it.note && <span className="ibx2-perf-note">{it.note}</span>}
          </div>
        ))}
      </div>
      {items.length === 0 && <p className="ibx2-empty">Lecture de l'état de la console…</p>}
      <p className="ibx2-perf-hint">Images par seconde : affichées par l'émulateur lui-même (RetroArch : Paramètres d'iBox › Système › Pendant les parties).</p>
    </div>
  );
}

function AchievementsPanel({ data }: { data: SecondAchievements | null }) {
  if (!data) return <p className="ibx2-empty">Lecture des succès…</p>;
  if (!data.linked) return <p className="ibx2-empty">Reliez votre compte RetroAchievements dans Paramètres › Vous › Services connectés pour suivre vos succès en direct.</p>;
  if (!data.total) return <p className="ibx2-empty">Aucun succès RetroAchievements trouvé pour ce jeu.</p>;
  const pct = Math.round((data.earned / data.total) * 100);
  return (
    <div className="ibx2-ach">
      <div className="ibx2-progress">
        <span className="ibx2-progress-text">
          <strong>{data.earned}</strong> / {data.total} · {data.points} points
        </span>
        <span className="ibx2-bar"><motion.span className="ibx2-bar-fill" initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={SPRING.gentle} /></span>
      </div>
      <ul className="ibx2-ach-list">
        {data.list.map((a, i) => (
          <motion.li key={a.id} className={`ibx2-ach-item${a.earned ? " is-earned" : ""}${a.fresh ? " is-fresh" : ""}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.smooth, delay: stagger(i, 0.03) }}>
            {a.badge ? <img src={a.badge} alt="" className="ibx2-ach-badge" loading="lazy" /> : <span className="ibx2-ach-badge" />}
            <span className="ibx2-ach-text">
              <span className="ibx2-ach-title" data-raw>{a.title}</span>
              <span className="ibx2-ach-desc" data-raw>{a.description}</span>
            </span>
            <span className="ibx2-ach-points">{a.fresh ? "Nouveau" : `${a.points}`}</span>
          </motion.li>
        ))}
      </ul>
    </div>
  );
}

function ManualPanel({ state }: { state: SecondState }) {
  const page = state.manualPage;
  const start = useRef<number | null>(null);
  useEffect(() => {
    if (!page) send({ type: "manual", index: 0 });
  }, [page]);
  const go = (delta: number) => {
    if (!page) return;
    const index = page.index + delta;
    if (index < 0 || index >= page.count) return;
    send({ type: "manual", index }, "page");
  };
  const down = (e: ReactPointerEvent) => (start.current = e.clientX);
  const up = (e: ReactPointerEvent) => {
    if (start.current === null) return;
    const dx = e.clientX - start.current;
    start.current = null;
    if (Math.abs(dx) > 48) go(dx < 0 ? 1 : -1);
  };
  return (
    <div className="ibx2-manual">
      <Tap className="ibox-btn ibox-btn-soft ibx2-btn ibx2-btn-round" onTap={() => go(-1)} label="Page précédente" disabled={!page || page.index === 0}>
        <Icon name="chevronLeft" size="1.2em" />
      </Tap>
      <div className="ibx2-page" onPointerDown={down} onPointerUp={up}>
        {page ? <img src={page.src} alt="" draggable={false} /> : <span className="ibx2-empty">Ouverture du manuel…</span>}
        {page && <span className="ibx2-page-num">{page.index + 1} / {page.count}</span>}
      </div>
      <Tap className="ibox-btn ibox-btn-soft ibx2-btn ibx2-btn-round" onTap={() => go(1)} label="Page suivante" disabled={!page || page.index >= page.count - 1}>
        <Icon name="chevronRight" size="1.2em" />
      </Tap>
    </div>
  );
}

function NotesPanel({ gameId, note, lang }: { gameId: string; note: string; lang: string }) {
  const [text, setText] = useState(note);
  const [shift, setShift] = useState(false);
  const typed = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!typed.current) setText(note);
  }, [note]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const press = (key: string) => {
    typed.current = true;
    const next = applyKey(text, shift && key.length === 1 ? key.toUpperCase() : key);
    if (shift) setShift(false);
    setText(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => send({ type: "note", gameId, text: next }), 600);
  };
  return (
    <div className="ibx2-notes">
      <div className="ibx2-note-text" data-raw>
        {text || <span className="ibx2-faint">Un code, un chemin, où vous en êtes…</span>}
        <span className="ibx2-caret" aria-hidden />
      </div>
      <div className="ibx2-keys" role="group" aria-label="Clavier">
        {keyboardRows(lang).map((row, i) => (
          <div key={i} className="ibx2-key-row">
            {row.map((k) => (
              <button key={k} type="button" className="ibox-key ibx2-key" data-silent onPointerDown={(e) => { e.preventDefault(); sound.play("tap"); press(k); }}>
                {shift ? k.toUpperCase() : k}
              </button>
            ))}
          </div>
        ))}
        <div className="ibx2-key-row">
          <button type="button" className="ibox-key ibx2-key ibx2-key-wide" aria-pressed={shift} aria-label="Majuscule" data-silent onPointerDown={(e) => { e.preventDefault(); sound.play("tap"); setShift((v) => !v); }}>⇧</button>
          {(lang === "fr" ? ["é", "è", "à"] : [",", "."]).map((k) => (
            <button key={k} type="button" className="ibox-key ibx2-key" data-silent onPointerDown={(e) => { e.preventDefault(); sound.play("tap"); press(k); }}>{k}</button>
          ))}
          <button type="button" className="ibox-key ibx2-key ibx2-key-space" aria-label="Espace" data-silent onPointerDown={(e) => { e.preventDefault(); sound.play("tap"); press("space"); }} />
          <button type="button" className="ibox-key ibx2-key ibx2-key-wide" aria-label="Nouvelle ligne" data-silent onPointerDown={(e) => { e.preventDefault(); sound.play("tap"); press("enter"); }}>↵</button>
          <button type="button" className="ibox-key ibx2-key ibx2-key-wide" aria-label="Effacer" data-silent onPointerDown={(e) => { e.preventDefault(); sound.play("back"); press("backspace"); }}>⌫</button>
        </div>
      </div>
    </div>
  );
}

function MusicPanel({ music }: { music: NonNullable<SecondState["music"]> }) {
  return (
    <div className="ibx2-music">
      {music.artwork ? <img className="ibx2-music-art" src={music.artwork} alt="" /> : <span className="ibx2-music-art"><Icon name="sound" size="2em" /></span>}
      <div className="ibx2-music-text">
        <strong data-raw>{music.title}</strong>
        <span className="ibx2-faint" data-raw>{music.artist}</span>
      </div>
      <div className="ibx2-actions">
        <Tap className="ibox-btn ibox-btn-soft ibx2-btn ibx2-btn-round" onTap={() => send({ type: "music", action: "prev" }, "tap")} label="Titre précédent"><Icon name="chevronLeft" size="1.2em" /></Tap>
        <Tap className="ibox-btn ibox-btn-primary ibx2-btn ibx2-btn-primary" onTap={() => send({ type: "music", action: "toggle" }, "tap")} label={music.playing ? "Pause" : "Lecture"}>
          <Icon name={music.playing ? "minus" : "play"} size="1.2em" />
          <span>{music.playing ? "Pause" : "Lecture"}</span>
        </Tap>
        <Tap className="ibox-btn ibox-btn-soft ibx2-btn ibx2-btn-round" onTap={() => send({ type: "music", action: "next" }, "tap")} label="Titre suivant"><Icon name="chevronRight" size="1.2em" /></Tap>
      </div>
    </div>
  );
}

// ——— Bouton tactile ———

function Tap({ className, onTap, label, children, disabled, pressed, cue, style }: { className: string; onTap: () => void; label: string; children: ReactNode; disabled?: boolean; pressed?: boolean; cue?: SoundCue; style?: CSSProperties }) {
  return (
    <motion.button
      type="button"
      className={className}
      style={style}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      data-silent={cue ? undefined : true}
      whileTap={{ scale: 0.95 }}
      transition={SPRING.snappy}
      onClick={() => {
        if (cue) sound.play(cue);
        onTap();
      }}
    >
      {children}
    </motion.button>
  );
}
