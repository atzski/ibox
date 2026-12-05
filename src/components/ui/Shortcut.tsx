import { useGamepad } from "@/input/gamepad";
import { useSettings } from "@/services/settings";
import { useConsoleMode } from "@/services/interactionMode";
import { comboParts } from "@/services/shortcuts";
import { PadGlyph, type PadKey } from "@/components/shell/PadGlyph";

/**
 * Vrai quand les commandes s'affichent en boutons de manette : comme la barre d'aide, dès que la
 * manette sert, ou en mode Console tant qu'une manette est branchée.
 */
export function usePadGlyphs(): boolean {
  const { active, connected } = useGamepad();
  const consoleMode = useConsoleMode();
  return active || (consoleMode && connected);
}

/**
 * Un raccourci tel qu'il se fait sur l'appareil du joueur, lu dans les réglages par l'appelant :
 * touches du clavier (`combo`, « Alt+X ») ou, quand la manette sert et qu'une combinaison existe
 * (`pad`), les boutons dessinés de la manette branchée. Un seul composant, jamais de texte figé.
 */
export function Shortcut({ combo, pad, size = "md" }: { combo?: string; pad?: PadKey[]; size?: "sm" | "md" }) {
  const glyphs = usePadGlyphs();
  const family = useGamepad((s) => s.family);
  const side = useSettings((s) => s.gamepadConfirm);
  if (glyphs && pad?.length) {
    return (
      <span className="inline-flex items-center gap-1 align-middle">
        {pad.map((k) => <PadGlyph key={k} k={k} family={family} side={side} size={size === "sm" ? 22 : 26} />)}
      </span>
    );
  }
  const parts = combo ? comboParts(combo) : [];
  if (!parts.length) return null;
  const kbd = size === "sm"
    ? "inline-grid h-6 min-w-6 place-items-center rounded-md bg-cream-deep px-1.5 font-body text-[0.75rem] font-extrabold text-ink"
    : "rounded-md bg-cream-deep px-1.5 py-0.5 font-body font-extrabold text-ink";
  return (
    <span className="inline-flex items-center gap-1 align-baseline whitespace-nowrap" aria-label={parts.join(" + ")}>
      {parts.map((k, i) => (
        <span key={`${k}-${i}`} className="inline-flex items-center gap-1">
          {i > 0 && <span aria-hidden className="text-ink-soft">+</span>}
          {/* une lettre seule n'est jamais traduite ; « Échap », « Espace » le sont */}
          <kbd className={kbd} data-no-i18n={k.length <= 1 || undefined}>{k}</kbd>
        </span>
      ))}
    </span>
  );
}
