import { Icon } from "@/components/ui/Icon";
import type { ConsolePlace } from "@/components/second/model";
import { cx } from "../context";
import { PLACES } from "../places";

/**
 * Lieu encore vide (lot 0 de docs/ANDROID-INTERFACE.md §4.2) : son icône et trois cases à viser,
 * de quoi éprouver la croix, la mémoire du focus et la légende. Chaque lot le remplace par l'écran.
 */
export function PlaceStub({ place }: { place: ConsolePlace }) {
  const p = PLACES[place];
  return (
    <div className="ibx-c-stub">
      <span className="ibx-c-stub-icon" aria-hidden>
        <Icon name={p.icon} size="3rem" />
      </span>
      <h1 className="ibx-c-stub-title">{p.label}</h1>
      <div className="ibx-c-stub-row" data-nav-group={`stub-${place}`}>
        {[1, 2, 3].map((n) => (
          <button
            key={n}
            type="button"
            data-focusable
            data-focus-id={`stub-${place}-${n}`}
            aria-label={p.label}
            className="ibx-c-stub-tile ibox-focusable"
            {...cx({ kind: "place", place })}
          >
            <Icon name={p.icon} size="1.6rem" />
          </button>
        ))}
      </div>
    </div>
  );
}
