import { useId, type CSSProperties } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { sound } from "@/services/sound";
import { SPRING } from "@/motion/tokens";
import "./floatTabs.css";

/**
 * Onglets d'iBox Community en logos flottants, sous le grand titre (docs/ANDROID.md §47) : les mêmes
 * que sur l'écran du bas de la Thor, sans carte ni pastille. Le logo choisi grossit dans une lueur de
 * sa couleur, un trait glisse sous son nom. Sur toutes les plateformes (Windows, Steam Deck, Android).
 */
export function FloatTabs<T extends string>({ value, options, onChange, label, small = false }: {
  value: T;
  options: { value: T; label: string; icon: IconName; tint: string; count?: number }[];
  onChange: (v: T) => void;
  label: string;
  /** Petits logos (panneau Amis d'Android, docs/ANDROID.md §53). */
  small?: boolean;
}) {
  const bar = useId();
  const reduced = useReducedMotion();
  return (
    <div role="radiogroup" aria-label={label} className={`ibox-ftabs${small ? " is-sm" : ""}`}>
      {options.map((o, k) => {
        const active = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={active} data-focusable
            className={`ibox-ftab ibox-focusable${active ? " is-on" : ""}`}
            style={{ "--tint": o.tint, "--d": `${-k * 1.7}s` } as CSSProperties}
            onClick={() => { if (!active) { sound.play("tab"); onChange(o.value); } }}>
            <span className="ibox-ftab-float" aria-hidden>
              <span className="ibox-ftab-glow" />
              <span className="ibox-ftab-logo"><Icon name={o.icon} size={small ? "1.7rem" : "2.6rem"} /></span>
              {!!o.count && <span className="ibox-ftab-count">{o.count}</span>}
            </span>
            <span className="ibox-ftab-name">{o.label}</span>
            {active && <motion.span aria-hidden layoutId={bar} className="ibox-ftab-bar" transition={reduced ? { duration: 0 } : SPRING.snappy} />}
          </button>
        );
      })}
    </div>
  );
}
