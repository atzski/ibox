import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { sound } from "@/services/sound";

/** En-tête d'une étape de l'assistant : icône, titre, phrase d'explication, contenu. */
export function Step({ icon, title, lead, children }: { icon: IconName; title: string; lead: string; children?: ReactNode }) {
  return (
    <div>
      <Icon name={icon} size={36} className="text-ink" />
      <h2 id="ibox-wizard-step" className="mt-4 font-display text-[1.9rem] leading-tight font-semibold text-ink">{title}</h2>
      <p className="mt-2 max-w-[40rem] text-[1rem] font-semibold text-ink-soft">{lead}</p>
      {children && <div className="mt-6">{children}</div>}
    </div>
  );
}

/** Pastille d'état (autorisé, à faire, facultatif…). */
export function Chip({ tone, children }: { tone: "ok" | "todo" | "muted"; children: ReactNode }) {
  const cls = tone === "ok" ? "bg-mint text-ink" : tone === "todo" ? "bg-peach-soft text-peach-deep" : "bg-cream-deep text-ink-soft";
  return <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-[0.72rem] font-extrabold ${cls}`}>{tone === "ok" && <Icon name="check" size="1em" />}{children}</span>;
}

/**
 * Grande carte à choisir (un parmi plusieurs) : à la manette comme au toucher. `art` : dessin au
 * dessus du titre.
 */
export function ChoiceCard({
  selected,
  onSelect,
  title,
  note,
  art,
  autofocus,
}: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  note: string;
  art?: ReactNode;
  autofocus?: boolean;
}) {
  return (
    <button
      data-focusable
      data-autofocus={autofocus || undefined}
      role="radio"
      aria-checked={selected}
      onClick={() => {
        sound.play("select");
        onSelect();
      }}
      className={`ibox-focusable relative flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-[1.4rem] px-4 py-3 text-center transition-colors [--ring-radius:1.4rem] ${selected ? "bg-[var(--brand)] text-[var(--brand-on)] shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line)]" : "bg-cream-deep/70 text-ink"}`}
    >
      {selected && (
        <span className="absolute top-3 right-3 grid size-7 place-items-center rounded-full bg-white text-ink">
          <Icon name="check" size="1em" />
        </span>
      )}
      {art}
      <span className="font-display text-[1.15rem] leading-tight font-semibold">{title}</span>
      <span className={`text-[0.85rem] font-semibold ${selected ? "opacity-85" : "text-ink-soft"}`}>{note}</span>
    </button>
  );
}
