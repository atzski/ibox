import { CUSTOMIZE_HOME, useHomeTab, type HomeTab } from "@/app/homeTab";
import { playHomeTabSound } from "@/services/themePack";
import { useGamepad } from "@/input/gamepad";
import { useSettings } from "@/services/settings";
import { usePower } from "@/services/power";
import { sound } from "@/services/sound";
import { Icon, type IconName } from "@/components/ui/Icon";
import { AnimatePresence, motion } from "motion/react";
import { useReducedMotion } from "@/app/shellState";
import { SPRING, TWEEN } from "@/motion/tokens";
import { PadGlyph } from "./PadGlyph";
import { useAppTheme } from "@/theme/useAppTheme";

// chaque onglet a sa couleur de facette, comme des pastilles de jouet (sur l'onglet actif, corail, elle passe au blanc)
const TABS: { id: HomeTab; icon: IconName; label: string; facet: string }[] = [
  { id: "home", icon: "homeTab", label: "Accueil", facet: "[--icon-facet:#FFC94D]" },
  { id: "consoles", icon: "consoles", label: "Consoles", facet: "[--icon-facet:#6FD6B0]" },
  { id: "community", icon: "community", label: "Communauté", facet: "[--icon-facet:#7CC4F2]" },
];

/**
 * Onglets de l'accueil en icônes (Accueil, Consoles, Communauté), encadrés des boutons qui les changent :
 * LB / RB à la manette (dessinés selon la manette branchée), Q / E au clavier.
 */
export function HomeTabs() {
  const tab = useHomeTab((s) => s.tab);
  const set = useHomeTab((s) => s.set);
  const { active, family } = useGamepad();
  const side = useSettings((s) => s.gamepadConfirm);
  const reduced = useReducedMotion();
  const key = (k: "lb" | "rb", letter: string) =>
    active ? (
      <PadGlyph k={k} family={family} side={side} size={26} />
    ) : (
      <kbd className="grid h-6 min-w-6 place-items-center rounded-md bg-cream-deep px-1 font-sans text-[0.75rem] font-extrabold text-ink-soft">{letter}</kbd>
    );
  return (
    <div className="ibox-home-tabs flex items-center gap-2 rounded-full bg-white py-1 pr-2 pl-2 shadow-[0_4px_0_light-dark(color-mix(in_srgb,var(--key-line)_12%,transparent),rgba(0,0,0,0.35))]">
      <span aria-hidden className="opacity-80">{key("lb", "Q")}</span>
      <div role="tablist" aria-label="Accueil" className="relative flex gap-1">
        {/* la pastille fraise glisse d'un onglet à l'autre : transition CSS de transformation, calculée
            par la carte graphique (en `layoutId`, elle était recalculée image par image sur le fil
            principal, et saccadait pendant que l'onglet Consoles se construit) */}
        <span
          aria-hidden
          className={`pointer-events-none absolute top-0 left-0 h-10 w-12 rounded-full bg-[var(--brand)] shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line),0_3px_0_var(--key-line)] ${reduced ? "" : "transition-transform duration-[420ms] ease-[var(--ease-spring)]"}`}
          style={{ transform: `translateX(${Math.max(0, TABS.findIndex((t) => t.id === tab)) * 3.25}rem)` }}
        />
        {TABS.map((t) => {
          const on = tab === t.id;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={on}
              aria-label={t.label}
              title={t.label}
              data-focusable
              onClick={() => { if (!on) { playHomeTabSound(t.id); set(t.id); } }}
              className={`ibox-focusable relative grid h-10 w-12 place-items-center rounded-full transition-colors duration-200 [--ring-radius:999px] ${on ? "text-[var(--brand-on)] [--icon-facet:#ffffffa0]" : `text-ink-soft hover:bg-cream-deep ${t.facet}`}`}
            >
              {/* l'icône choisie fait un petit saut en recevant la pastille */}
              <motion.span
                className="relative grid place-items-center"
                initial={false}
                animate={on && !reduced ? { scale: [1, 1.16, 1], y: [0, -2, 0] } : { scale: 1, y: 0 }}
                transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
              >
                <Icon name={t.icon} size="1.35em" />
              </motion.span>
            </button>
          );
        })}
      </div>
      <span aria-hidden className="opacity-80">{key("rb", "E")}</span>
    </div>
  );
}

/** Crayon « Personnaliser l'accueil », à côté des onglets ; s'efface pendant la personnalisation. */
export function CustomizeHomeButton() {
  // thèmes Wii et Wii U : le socle a déjà son crayon (un seul par écran)
  const home = useAppTheme().home ?? "tiles";
  const dockHome = home === "channels" || home === "pad";
  const show = useHomeTab((s) => s.canCustomize && !s.customizing) && !dockHome;
  const reduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
    {show && (
    <motion.button
      key="customize"
      initial={{ opacity: 0, scale: reduced ? 1 : 0.6 }}
      animate={{ opacity: 1, scale: 1, transition: { ...SPRING.pop, opacity: TWEEN.fast } }}
      exit={{ opacity: 0, scale: reduced ? 1 : 0.6, transition: TWEEN.exit }}
      data-focusable
      aria-label="Personnaliser l'accueil"
      title="Personnaliser l'accueil"
      onClick={() => { sound.play("open"); window.dispatchEvent(new Event(CUSTOMIZE_HOME)); }}
      className="ibox-focusable ibox-key grid h-11 w-11 place-items-center"
    >
      <Icon name="edit" size="1.25em" />
    </motion.button>
    )}
    </AnimatePresence>
  );
}

/**
 * Batterie (console portable, ordinateur portable) : une pile cerclée de prune qui se vide ; un
 * éclair quand elle charge ; fraise sous 20 %. Rien sans batterie.
 */
export function BatteryIndicator() {
  const percent = usePower((p) => p.percent);
  const onBattery = usePower((p) => p.onBattery);
  if (percent === null) return null;
  const low = onBattery && percent <= 20;
  const level = Math.max(0.06, Math.min(1, percent / 100));
  return (
    <div role="img" aria-label={`Batterie ${percent} %${onBattery ? "" : ", en charge"}`} title={`${percent} %`} className="flex items-center gap-1.5 text-ink">
      <svg width="34" height="20" viewBox="0 0 34 20" aria-hidden>
        <rect x="1.5" y="1.5" width="27" height="17" rx="5" fill="var(--ibox-white)" stroke="var(--key-line-soft)" strokeWidth="2.5" />
        <rect x="30" y="6.5" width="2.5" height="7" rx="1.2" fill="var(--key-line-soft)" />
        <rect x="4.5" y="4.5" width={21 * level} height="11" rx="2.5" fill={low ? "var(--brand)" : "var(--candy-mint)"} />
        {!onBattery && <path d="M16.5 3.5 11 11h4l-1.5 5.5L19 9h-4z" fill="var(--ibox-ink)" />}
      </svg>
      <span className="font-clock text-[1rem] tabular-nums">{percent}</span>
    </div>
  );
}
