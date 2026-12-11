import { useNav, useRoute, type Route } from "@/app/navigation";
import { useCommands } from "@/input/commands";
import { requestDraw } from "@/app/draw";
import { useGamepad, type ConfirmSide, type PadFamily } from "@/input/gamepad";
import { Modal } from "@/components/ui/Modal";
import { Icon, type IconName } from "@/components/ui/Icon";
import { QuickSearch } from "@/components/extras/QuickSearch";
import { useLibrary } from "@/services/library";
import { useSettings } from "@/services/settings";
import { normalizeBlocks } from "@/services/homeLayout";
import { sound } from "@/services/sound";
import { PadGlyph, type PadKey } from "./PadGlyph";
import { PadKeyboard } from "./PadKeyboard";
import { useCapabilities, useCapability, type Capability } from "@/services/capabilities";
import { customizeBottomHome, swapScreens, useSplitLayout } from "@/services/secondScreen";
import { CUSTOMIZE_HOME, useHomeTab } from "@/app/homeTab";

/**
 * Toutes les commandes d'iBox : bouton(s) de manette, touche(s) clavier, effet ; `hold` : bouton maintenu
 * (docs/design/touches-manette.md).
 */
export const CONTROLS: { pad: PadKey[]; keys: string; label: string; hold?: boolean }[] = [
  { pad: ["dpad", "ls"], keys: "Flèches", label: "Naviguer" },
  { pad: ["confirm"], keys: "Entrée", label: "Valider" },
  { pad: ["back"], keys: "Échap", label: "Retour" },
  { pad: ["back"], keys: "H", label: "Accueil", hold: true },
  { pad: ["west"], keys: "X", label: "Jouer" },
  { pad: ["north"], keys: "F", label: "Options" },
  { pad: ["lb", "rb"], keys: "Q / E", label: "Onglet précédent / suivant" },
  { pad: ["lt", "rt"], keys: "Pg↑ / Pg↓", label: "Page par page" },
  { pad: ["l3", "r3"], keys: "Début / Fin", label: "Début / fin de la liste" },
  { pad: ["rs"], keys: "Molette", label: "Défiler, tourner le boîtier" },
  { pad: ["rsH"], keys: "− / +", label: "Jaquettes : reculer / avancer" },
  { pad: ["start"], keys: "F1", label: "Menu rapide" },
  { pad: ["start"], keys: "F3", label: "Notifications", hold: true },
  { pad: ["select"], keys: "/", label: "Recherche" },
  { pad: ["select"], keys: "F2", label: "Amis", hold: true },
];

/** Aide-mémoire des commandes, avec les boutons de la manette branchée. */
export function ControlsSheet({ family, side, compact = false }: { family: PadFamily; side: ConfirmSide; compact?: boolean }) {
  // Android : ni clavier ni souris, les touches ne sont pas rappelées
  const keyboard = useCapability("keyboard");
  return (
    <div className={`grid gap-1.5 ${compact ? "" : "sm:grid-cols-2"}`}>
      {CONTROLS.map((c) => (
        <div key={c.keys + c.label} className="flex items-center gap-3 rounded-xl bg-cream-deep/60 px-3 py-2">
          {/* au moins 4,6 rem, plus si les touches sont larges (L1 R1 se chevauchaient à 640 × 480) */}
          <span className="flex min-w-[4.6rem] shrink-0 items-center gap-1">
            {c.pad.map((k) => <PadGlyph key={k} k={k} family={family} side={side} size={compact ? 24 : 28} />)}
            {c.hold && <span className="text-[0.66rem] font-extrabold text-ink-soft">maintenu</span>}
          </span>
          <span className="min-w-0 flex-1 text-[0.86rem] font-semibold text-ink">{c.label}</span>
          {keyboard && <kbd className="shrink-0 rounded-md bg-white px-2 py-0.5 font-body text-[0.7rem] font-extrabold text-ink-soft shadow-xs">{c.keys}</kbd>}
        </div>
      ))}
    </div>
  );
}

const DESTINATIONS: { label: string; icon: IconName; route?: Route; action?: "search" | "draw"; needs?: Capability }[] = [
  { label: "Accueil", icon: "home", route: { name: "home" } },
  { label: "Toute la collection", icon: "shelf", route: { name: "library", platformId: "all" } },
  { label: "iBox Platforms", icon: "gamepad", route: { name: "platforms" }, needs: "platforms" },
  { label: "Succès", icon: "trophy", route: { name: "achievements" } },
  { label: "iBox Community", icon: "community", route: { name: "community" } },
  { label: "SmartConfig", icon: "tune", route: { name: "smartconfig" }, needs: "smartConfig" },
  { label: "Au hasard", icon: "dice", action: "draw" },
  { label: "Recherche", icon: "search", action: "search" },
  // onglet Console des Paramètres (Android : Wi-Fi, Bluetooth, écran, batterie ; docs/ANDROID.md §51)
  { label: "Console", icon: "handheld", route: { name: "settings", tab: "console" }, needs: "consoleSettings" },
  { label: "Paramètres", icon: "gear", route: { name: "settings" } },
];

/** Menu rapide (Start / F1) : aller partout en deux appuis, et l'aide des commandes. */
function QuickMenu({ onClose }: { onClose: () => void }) {
  const caps = useCapabilities();
  const { family } = useGamepad();
  const side = useSettings((s) => s.gamepadConfirm);
  const route = useRoute();
  const split = useSplitLayout();
  const open = (d: (typeof DESTINATIONS)[number]) => {
    // le tirage joue ses propres sons en arrivant sur l'étagère
    if (d.action === "draw") {
      onClose();
      return requestDraw();
    }
    sound.play(d.action === "search" ? "search" : d.route?.name === "home" ? "home" : d.route?.name === "settings" ? "settings" : "enter");
    if (d.action === "search") return useCommands.getState().setSearch(true);
    onClose();
    if (!d.route) return;
    const nav = useNav.getState();
    if (d.route.name === "home") nav.home();
    else if (d.route.name !== route.name) nav.go(d.route);
  };
  return (
    // sans clavier (Android), la manette est la seule façon de fermer
    // moins de mots : « Start ou B pour fermer » retiré, la croix et la barre d'aide le disent
    <Modal title="Menu" width="58rem" onClose={onClose}>
      {/* ibox-quick-menu : deux colonnes de destinations sur un écran bas (styles/android.css) */}
      <div className="ibox-quick-menu grid grid-cols-[16rem_minmax(0,1fr)] gap-6">
        <nav data-nav-group="quick-menu" aria-label="Aller à" className="flex flex-col gap-1.5">
          {DESTINATIONS.filter((d) => !d.needs || caps[d.needs]).map((d, i) => {
            const here = d.route?.name === route.name;
            return (
              <button key={d.label} data-focusable data-autofocus={i === 0 || undefined} onClick={() => open(d)}
                className={`ibox-focusable flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left font-bold [--ring-radius:1rem] ${here ? "bg-cream-deep text-ink" : "text-ink-soft hover:bg-cream-deep/60"}`}>
                <span className="grid size-9 place-items-center rounded-xl bg-white text-ink shadow-xs"><Icon name={d.icon} size="1.1em" /></span>
                <span className="flex-1">{d.label}</span>
                {here && <span className="text-[0.72rem] font-extrabold text-ink-faint">ici</span>}
              </button>
            );
          })}
          {/* Personnaliser l'accueil, à la manette aussi : sur l'écran où il se trouve (§39) */}
          <button data-focusable onClick={() => { sound.play("open"); onClose(); customizeHome(); }}
            className="ibox-focusable mt-1 flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left font-bold text-ink-soft [--ring-radius:1rem] hover:bg-cream-deep/60">
            <span className="grid size-9 place-items-center rounded-xl bg-white text-ink shadow-xs"><Icon name="edit" size="1.1em" /></span>
            <span className="min-w-0 flex-1 truncate">Personnaliser l'accueil</span>
          </button>
          {/* deux écrans, menu d'iBox (AYN Thor) : l'accueil passe sur l'autre écran (§34) */}
          {split !== "off" && (
            <button data-focusable onClick={() => { sound.play("open"); onClose(); swapScreens(); }}
              className="ibox-focusable mt-1 flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left font-bold text-ink-soft [--ring-radius:1rem] hover:bg-cream-deep/60">
              <span className="grid size-9 place-items-center rounded-xl bg-white text-ink shadow-xs"><Icon name="sync" size="1.1em" /></span>
              <span className="min-w-0 flex-1 truncate">{split === "top" ? "Accueil sur l'écran du bas" : "Accueil sur l'écran du haut"}</span>
            </button>
          )}
        </nav>
        {/* ibox-quick-controls : sur un écran bas, l'aide défile et se fond en bas au lieu d'être coupée net */}
        <section aria-label="Commandes" className="ibox-quick-controls">
          <ControlsSheet family={family} side={side} compact />
        </section>
      </div>
    </Modal>
  );
}

/** Fenêtres globales : menu rapide, recherche, clavier virtuel de la manette. */
export function CommandsHost() {
  const { menu, search, setMenu, setSearch } = useCommands();
  const games = useLibrary((s) => s.games);
  return (
    <>
      {menu && <QuickMenu onClose={() => setMenu(false)} />}
      {search && (
        <QuickSearch
          games={games}
          onClose={() => setSearch(false)}
          onCollection={(id) => {
            setSearch(false);
            const s = useSettings.getState();
            s.set("homeBlocks", normalizeBlocks(s.homeBlocks).map((b) => (b.id === "collections" ? { ...b, visible: true } : b)));
            const nav = useNav.getState();
            const away = nav.stack.length > 1;
            if (away) nav.home();
            window.setTimeout(() => window.dispatchEvent(new CustomEvent("ibox:open-collection", { detail: id })), away ? 650 : 16);
          }}
        />
      )}
      <PadKeyboard />
    </>
  );
}

/** Personnaliser l'accueil depuis n'importe quel écran : en bas s'il y est, sinon l'accueil s'ouvre en personnalisation. */
function customizeHome() {
  if (customizeBottomHome()) return;
  useHomeTab.getState().set("home");
  useNav.getState().home();
  // l'accueil (gardé en vie ou remonté) écoute l'événement une fois affiché
  window.setTimeout(() => window.dispatchEvent(new CustomEvent(CUSTOMIZE_HOME)), 250);
}