import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { sound } from "@/services/sound";

export function Group({ title, icon, children, note }: { title?: string; icon?: IconName; note?: string; children: ReactNode }) {
  return (
    <section className="mb-5 rounded-[1.75rem] bg-white px-6 py-5 shadow-[0_6px_0_light-dark(color-mix(in_srgb,var(--key-line)_8%,transparent),rgba(0,0,0,0.3))]">
      {title && (
        <div className="mb-2 flex items-center gap-2.5">
          {icon && <Icon name={icon} size="1.25em" className="shrink-0 text-ink" />}
          <h2 className="font-display text-[1.25rem] font-semibold text-ink">{title}</h2>
        </div>
      )}
      {note && <p className="-mt-1 mb-3 text-[0.85rem] font-semibold text-ink-soft">{note}</p>}
      <div className="flex flex-col divide-y-2 divide-[var(--ibox-cream)]">{children}</div>
    </section>
  );
}

export function Row({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5">
      <div className="min-w-0">
        <div className="text-[0.98rem] font-bold text-ink">{label}</div>
        {note && <div className="text-[0.8rem] font-semibold text-ink-soft">{note}</div>}
      </div>
      {children}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      data-focusable
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => {
        sound.play(checked ? "off" : "on");
        onChange(!checked);
      }}
      className={`ibox-focusable relative h-8 w-14 shrink-0 rounded-full shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line-soft)] transition-colors duration-300 [--ring-radius:999px] ${checked ? "bg-[var(--accent-key)] [background-image:var(--accent-key-gradient,none)]" : "bg-cream-deep"}`}
    >
      {/* interrupteur bonbon : piste cerclée de prune, bille blanche qui roule */}
      <span
        className={`absolute top-[3px] left-[3px] h-[1.625rem] w-[1.625rem] rounded-full bg-white shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line-soft),0_2px_0_var(--key-line)] transition-transform duration-300 ease-[var(--ease-spring)] ${checked ? "translate-x-6" : ""}`}
      />
    </button>
  );
}

export function VolumeControl({ value, onChange, disabled, label, test }: { value: number; onChange: (v: number) => void; disabled?: boolean; label: string; test?: boolean }) {
  const step = (d: number) => {
    const next = Math.min(1, Math.max(0, +(value + d).toFixed(1)));
    onChange(next);
    // le niveau s'entend : une note plus haute à chaque cran ; le volume des effets s'écoute à son nouveau niveau
    setTimeout(() => sound.play("sliderTick", next), test ? 30 : 0);
  };
  return (
    <div className={`flex items-center gap-2 ${disabled ? "pointer-events-none opacity-45" : ""}`}>
      <RoundButton icon="minus" label={`Baisser ${label}`} onClick={() => step(-0.1)} silent />
      <div
        role="meter"
        aria-label={`Volume de ${label}`}
        aria-valuenow={Math.round(value * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="flex h-8 w-36 items-end gap-[3px]"
      >
        {Array.from({ length: 10 }, (_, i) => (
          <span
            key={i}
            className={`flex-1 rounded-full transition-colors duration-200 ${i < Math.round(value * 10) ? "bg-[var(--accent-key)]" : "bg-cream-deep"}`}
            style={{ height: `${30 + i * 7}%` }}
          />
        ))}
      </div>
      <RoundButton icon="plus" label={`Monter ${label}`} onClick={() => step(0.1)} silent />
      <span className="w-11 text-right text-[0.85rem] font-bold text-ink-soft tabular-nums">{Math.round(value * 100)} %</span>
    </div>
  );
}

export function RoundButton({ icon, label, onClick, disabled, rotate = 0, silent }: { icon: IconName; label: string; onClick: () => void; disabled?: boolean; rotate?: number; /** Le geste joue déjà son propre son. */ silent?: boolean }) {
  return (
    <button
      data-focusable
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => {
        onClick();
        if (!silent) sound.play("move");
      }}
      className="ibox-focusable ibox-key grid h-9 w-9 shrink-0 place-items-center rounded-full! [--ring-radius:999px] disabled:opacity-35"
    >
      <Icon name={icon} size="1.1em" style={{ transform: `rotate(${rotate}deg)` }} />
    </button>
  );
}
