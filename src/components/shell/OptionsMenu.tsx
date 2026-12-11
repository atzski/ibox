import { useEffect, useRef, useState } from "react";
import { Popover } from "@/components/ui/Popover";
import { Icon } from "@/components/ui/Icon";
import { closeOptions, useOptions, type OptionItem } from "@/input/options";
import { sound } from "@/services/sound";

/**
 * Menu Y (`input/options.ts`) : posé contre l'élément choisi, une option par ligne, la première
 * sélectionnée. Une option qui détruit passe à « Confirmer : … » au premier appui (désarmée après 4 s).
 */
export function OptionsMenu() {
  const open = useOptions((s) => s.open);
  if (!open || open.items.length === 0) return null;
  return <Menu key={open.items.map((i) => i.id).join()} anchor={open.anchor} title={open.title} items={open.items} />;
}

export interface PinRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Au-delà, l'élément est trop haut pour qu'un menu tienne au-dessus ou en dessous : il se pose au milieu. */
const TALL = 160;

/**
 * Repère contre lequel le menu se pose : l'élément choisi ramené dans l'écran. Un élément très grand
 * (scène du haut de la Thor, étagère, boîtier de la fiche, grande case) donne un repère plat en son
 * milieu, sinon le menu se plaçait hors de l'écran, sans hauteur : « un menu vide » (essai du 10/12).
 */
export function menuPin(r: PinRect, viewport: { width: number; height: number }, menuWidth: number): PinRect {
  const left = Math.max(0, Math.min(r.left, viewport.width));
  const right = Math.max(left, Math.min(r.left + r.width, viewport.width));
  const top = Math.max(0, Math.min(r.top, viewport.height));
  const bottom = Math.max(top, Math.min(r.top + r.height, viewport.height));
  if (bottom - top <= TALL) return { left, top, width: right - left, height: bottom - top };
  const cx = (left + right) / 2;
  return { left: Math.max(0, cx - menuWidth / 2), top: Math.round((top + bottom) / 2 - 40), width: 0, height: 0 };
}

function Menu({ anchor, title, items }: { anchor: HTMLElement; title: string; items: OptionItem[] }) {
  const pinRef = useRef<HTMLDivElement | null>(null);
  const [pin] = useState(() => {
    const r = anchor.isConnected ? anchor.getBoundingClientRect() : { left: window.innerWidth / 2, top: window.innerHeight / 2, width: 0, height: 0 };
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return menuPin(r, { width: window.innerWidth, height: window.innerHeight }, Math.min(18 * rem, window.innerWidth - 24));
  });
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(null), 4000);
    return () => window.clearTimeout(t);
  }, [armed]);
  const choose = (item: OptionItem) => {
    if (item.danger && armed !== item.id) {
      sound.play("tap");
      setArmed(item.id);
      return;
    }
    closeOptions();
    item.run();
  };
  return (
    <>
      {/* repère invisible de placement ; le focus revient à l'élément choisi (`returnTo`) */}
      <div ref={pinRef} aria-hidden className="pointer-events-none fixed" style={pin} />
      <Popover anchor={pinRef} returnTo={anchor} title={title} onClose={closeOptions} width="17rem">
        {/* une liste de lignes, comme le menu d'options d'une console : pt-2.5 et px-1 laissent la
            place à l'anneau du focus (3,5 px à 3 px du bord), que la zone qui défile rognait (essai 11/12) */}
        <ul className="flex flex-col gap-1 px-1 pt-2.5 pb-1" data-nav-group="options-menu" data-nav-contain="left right">
          {items.map((item, i) => {
            const confirm = !!item.danger && armed === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  data-focusable
                  data-autofocus={i === 0 || undefined}
                  data-option={item.id}
                  data-armed={confirm || undefined}
                  onClick={() => {
                    if (!(item.danger && armed !== item.id)) sound.play("select");
                    choose(item);
                  }}
                  className={`ibox-focusable ibox-option-row flex h-11 w-full items-center gap-3 rounded-xl px-3 text-left font-display text-[0.98rem] font-semibold [--ring-radius:0.75rem] ${
                    confirm ? "bg-[var(--tone-red)] text-[#fff]" : item.danger ? "text-[var(--tone-red-ink)]" : "text-ink"
                  }`}
                >
                  {item.icon && (
                    <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-lg ${confirm ? "bg-white/20" : "bg-ink/6"}`}>
                      <Icon name={item.icon} size="1.05rem" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">{confirm ? `Confirmer : ${item.label.toLowerCase()}` : item.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </Popover>
    </>
  );
}
