import { useEffect, useState } from "react";
import { CONSOLE_PLACES } from "@/components/second/model";
import { Avatar } from "@/components/profile/Avatar";
import { Icon } from "@/components/ui/Icon";
import { PadGlyph } from "@/components/shell/PadGlyph";
import { useSettings } from "@/services/settings";
import { usePower } from "@/services/power";
import { sound } from "@/services/sound";
import { placeOf, useConsoleNav, useConsoleRoute } from "./nav";
import { PLACES } from "./places";

/**
 * Barre d'état de l'écran du haut : joueur, les quatre lieux (le lieu actif porte son nom, les
 * autres leur icône seule), batterie et heure. Les lieux se touchent aussi du doigt ; à la
 * manette, L1 / R1 (rappelés à côté).
 */
export function StatusBar() {
  const place = placeOf(useConsoleRoute());
  const name = useSettings((s) => s.profileName);
  const avatar = useSettings((s) => s.profileAvatar);
  const side = useSettings((s) => s.gamepadConfirm);
  return (
    <header className="ibx-c-status">
      <Avatar size={34} choice={avatar} name={name} />
      <nav className="ibx-c-tabs" aria-label="Lieux">
        {CONSOLE_PLACES.map((p) => {
          const on = p === place;
          return (
            <button
              key={p}
              type="button"
              data-silent
              aria-label={PLACES[p].label}
              aria-current={on ? "page" : undefined}
              className={`ibx-c-tab${on ? " is-on" : ""}`}
              onClick={() => {
                if (on) return;
                sound.play(PLACES[p].cue);
                useConsoleNav.getState().place(p);
              }}
            >
              <Icon name={PLACES[p].icon} size="1.15rem" />
            </button>
          );
        })}
        <span className="ibx-c-tabs-keys" aria-hidden>
          <PadGlyph k="lb" family="generic" side={side} size={18} />
          <PadGlyph k="rb" family="generic" side={side} size={18} />
        </span>
      </nav>
      <span className="ibx-c-grow" />
      <div className="ibx-c-sys">
        <Battery />
        <Clock />
      </div>
    </header>
  );
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  return <span className="ibx-c-clock">{now.toLocaleTimeString(document.documentElement.lang || "fr", { hour: "2-digit", minute: "2-digit" })}</span>;
}

/** Batterie de la console (Android : `DeviceState.kt` → `services/power.ts`) ; rien sur secteur sans batterie. */
function Battery() {
  const percent = usePower((s) => s.percent);
  if (percent === null || percent < 0) return null;
  const w = Math.max(1, Math.round((percent / 100) * 10));
  return (
    <span className="ibx-c-battery" aria-label={`${percent} %`}>
      <svg viewBox="0 0 24 24" width="1.2rem" height="1.2rem" aria-hidden fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <rect x="2.5" y="7.5" width="17" height="9" rx="2.2" />
        <path d="M21.5 10.5v3" />
        <rect x="4.6" y="9.6" width={w} height="4.8" rx="1" fill="currentColor" stroke="none" />
      </svg>
      {percent <= 20 && <span>{percent}</span>}
    </span>
  );
}
