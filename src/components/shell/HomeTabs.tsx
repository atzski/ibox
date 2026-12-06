import { CUSTOMIZE_HOME, useHomeTab, type HomeTab } from "@/app/homeTab";
import { playHomeTabSound } from "@/services/themePack";
import { useGamepad } from "@/input/gamepad";
import { useSettings } from "@/services/settings";
import { usePower } from "@/services/power";
import { sound } from "@/services/sound";
import { BrandIcon, type BrandIconName } from "@/components/ui/BrandIcon";
import { AnimatePresence, motion } from "motion/react";
import { useReducedMotion } from "@/app/shellState";
import { SPRING, TWEEN } from "@/motion/tokens";
import { PadGlyph } from "./PadGlyph";
import { useAppTheme } from "@/theme/useAppTheme";

// icônes de la DA iBox : chacune son dégradé, gardé aussi sur l'onglet choisi
const TABS: { id: HomeTab; icon: BrandIconName; label: string }[] = [
  { id: "home", icon: "home", label: "Accueil" },
  { id: "consoles", icon: "consoles", label: "Consoles" },
  { id: "community", icon: "community", label: "iBox Community" },
  { id: "achievements", icon: "achievements", label: "Succès" },
];

/**
 * Onglets de l'accueil en icônes (Accueil, Consoles, iBox Community, Succès), encadrés des boutons qui les changent :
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
    // cadre des touches de la barre (filet blanc la nuit, comme la musique et les amis), à leur hauteur
    <div className="ibox-home-tabs ibox-frame flex h-[3.125rem] items-center gap-2 px-2 py-[0.3rem]">
      <span aria-hidden className="opacity-80">{key("lb", "Q")}</span>
      <div role="tablist" aria-label="Accueil" className="relative flex h-full gap-1">
        {/* la pastille glisse d'un onglet à l'autre : transition CSS de transformation, calculée
            par la carte graphique (en `layoutId`, elle était recalculée image par image sur le fil
            principal, et saccadait pendant que l'onglet Consoles se construit). Pastille douce cernée
            du filet des touches : les icônes y gardent leurs couleurs */}
        <span
          aria-hidden
          className={`pointer-events-none absolute top-0 left-0 h-full w-[3.5rem] rounded-full bg-[var(--accent-soft)] shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line-soft)] ${reduced ? "" : "transition-transform duration-[420ms] ease-[var(--ease-spring)]"}`}
          style={{ transform: `translateX(${Math.max(0, TABS.findIndex((t) => t.id === tab)) * 3.75}rem)` }}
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
              className={`ibox-focusable relative grid h-full w-[3.5rem] place-items-center rounded-full transition-colors duration-200 [--ring-radius:999px] ${on ? "" : "hover:bg-cream-deep"}`}
            >
              {/* l'icône choisie fait un petit saut en recevant la pastille */}
              <motion.span
                className="relative grid place-items-center"
                initial={false}
                animate={on && !reduced ? { scale: [1, 1.16, 1], y: [0, -2, 0] } : { scale: 1, y: 0 }}
                transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
              >
                <BrandIcon name={t.icon} tone="color" size="1.9rem" />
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
      className="ibox-focusable ibox-key grid h-[3.125rem] w-[3.125rem] place-items-center"
    >
      <BrandIcon name="edit" size="2.1rem" />
    </motion.button>
    )}
    </AnimatePresence>
  );
}

/**
 * Batterie (console portable, ordinateur portable) : une pile dans la DA des icônes qui se vide ; un
 * éclair or quand elle charge ; corail sous 20 %. Rien sans batterie.
 */
export function BatteryIndicator() {
  const percent = usePower((p) => p.percent);
  const onBattery = usePower((p) => p.onBattery);
  if (percent === null) return null;
  const low = onBattery && percent <= 20;
  const level = Math.max(0.06, Math.min(1, percent / 100));
  return (
    <div role="img" aria-label={`Batterie ${percent} %${onBattery ? "" : ", en charge"}`} title={`${percent} %`} className="flex items-center gap-1.5 text-ink">
      {/* pile dans la DA des icônes : contour épais lavande en relief, niveau en dégradé (vert, corail si faible), éclair or en charge */}
      <svg width="36" height="22" viewBox="0 0 36 22" aria-hidden>
        <defs>
          <linearGradient id="ibox-batt-line" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#B9B3E6" /><stop offset="1" stopColor="#6B64A3" /></linearGradient>
          <linearGradient id="ibox-batt-ok" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#B6EE5A" /><stop offset="1" stopColor="#0FA0A6" /></linearGradient>
          <linearGradient id="ibox-batt-low" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FF9F7A" /><stop offset="1" stopColor="#C21F45" /></linearGradient>
        </defs>
        <g transform="translate(0.6 1.2)" fill="none" stroke="#4A4478" strokeWidth="3" opacity="0.55">
          <rect x="2" y="2" width="26" height="16" rx="5.5" />
          <path d="M31.5 7.5v5" strokeLinecap="round" />
        </g>
        <rect x="2" y="2" width="26" height="16" rx="5.5" fill="#FFFFFF" stroke="url(#ibox-batt-line)" strokeWidth="3" />
        <path d="M31.5 7.5v5" stroke="url(#ibox-batt-line)" strokeWidth="3" strokeLinecap="round" />
        <rect x="5.5" y="5.5" width={19 * level} height="9" rx="2.5" fill={low ? "url(#ibox-batt-low)" : "url(#ibox-batt-ok)"} />
        {!onBattery && <path d="M16.6 2.8 11 11.4h4.2l-1.6 6.2 6-8.8h-4.3z" fill="#FFB521" stroke="#BF4B17" strokeWidth="1.1" strokeLinejoin="round" />}
      </svg>
      <span className="font-clock text-[1rem] tabular-nums">{percent}</span>
    </div>
  );
}
