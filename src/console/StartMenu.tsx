import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { input } from "@/input/InputController";
import { SPRING, TWEEN } from "@/motion/tokens";
import { requestDraw } from "@/app/draw";
import { useLauncher } from "@/services/launcher";
import { isTauri, quitApp } from "@/services/native";
import { perfTier } from "@/services/performance";
import { threeDNow } from "@/services/render3d";
import { useSettings, type LibrarySort } from "@/services/settings";
import { sound, type SoundCue } from "@/services/sound";
import type { Tone } from "@/components/ui/Button";
import { useConsoleNav } from "./nav";
import { consoleToast, PLACES } from "./places";

interface Item {
  id: string;
  icon: IconName;
  label: string;
  tone: Tone;
  cue: SoundCue | null;
  run: () => void | "keep";
}

const SORTS: { id: LibrarySort; icon: IconName; label: string }[] = [
  { id: "alpha", icon: "sortAlpha", label: "A à Z" },
  { id: "played", icon: "history", label: "Derniers joués" },
  { id: "added", icon: "plus", label: "Derniers ajoutés" },
];

/**
 * Menu Start de l'interface console (docs/ANDROID-INTERFACE.md §2.2) : les quatre lieux, puis
 * au hasard, vue, tri, quitter ; des icônes avec un mot. B ou Start le ferme.
 */
export function StartMenu({ onClose }: { onClose: () => void }) {
  const [quitting, setQuitting] = useState(false);
  const nav = useConsoleNav.getState;

  useEffect(() => {
    const off = input.onBack(() => {
      if (quitting) setQuitting(false);
      else onClose();
      return true;
    });
    return off;
  }, [quitting, onClose]);
  useEffect(() => {
    const id = requestAnimationFrame(() => input.focusInitial());
    return () => cancelAnimationFrame(id);
  }, [quitting]);

  const place = (p: keyof typeof PLACES): Item => ({ id: p, icon: PLACES[p].icon, label: PLACES[p].label, tone: p === "settings" ? "orange" : "blue", cue: PLACES[p].cue, run: () => nav().place(p) });
  const items: Item[] = [
    place("home"),
    place("library"),
    place("search"),
    {
      id: "draw", icon: "dice", label: "Au hasard", tone: "purple", cue: null,
      run: () => {
        nav().place("library");
        requestDraw();
      },
    },
    {
      id: "view", icon: "grid", label: "Vue", tone: "purple", cue: "toggle",
      run: () => {
        const on = threeDNow(perfTier());
        useSettings.getState().set("threeD", on ? "off" : "on");
        consoleToast(on ? "grid" : "shelf", on ? "Jaquettes" : "Étagère 3D");
      },
    },
    {
      id: "sort", icon: "sortAlpha", label: "Tri", tone: "teal", cue: "toggle",
      run: () => {
        const cur = useSettings.getState().librarySort;
        const next = SORTS[(SORTS.findIndex((s) => s.id === cur) + 1) % SORTS.length];
        useSettings.getState().set("librarySort", next.id);
        consoleToast(next.icon, next.label);
      },
    },
    place("settings"),
    {
      id: "quit", icon: "power", label: "Quitter", tone: "red", cue: "power",
      run: () => {
        if (!useSettings.getState().confirmQuit && useLauncher.getState().phase !== "running") return quit();
        setQuitting(true);
        return "keep";
      },
    },
  ];

  return (
    <motion.div
      className="ibx-c-menu"
      data-nav-root
      role="dialog"
      aria-label="Menu"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: TWEEN.exit }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div className="ibx-c-menu-panel" initial={{ scale: 0.94, y: 10 }} animate={{ scale: 1, y: 0 }} transition={SPRING.smooth}>
        {quitting ? (
          <div className="ibx-c-menu-confirm">
            <button type="button" data-focusable data-silent data-autofocus className="ibx-c-menu-item ibox-focusable ibox-chip tone-blue" onClick={() => { sound.play("back"); setQuitting(false); }}>
              <Icon name="back" size="2rem" />
              <span>Rester</span>
            </button>
            <button type="button" data-focusable data-silent className="ibx-c-menu-item ibox-focusable ibox-chip tone-red" onClick={quit}>
              <Icon name="power" size="2rem" />
              <span>Quitter</span>
            </button>
          </div>
        ) : (
          items.map((it, i) => (
            <button
              key={it.id}
              type="button"
              data-focusable
              data-silent
              data-autofocus={i === 0 ? true : undefined}
              className={`ibx-c-menu-item ibox-focusable ibox-chip tone-${it.tone}`}
              onClick={() => {
                if (it.cue) sound.play(it.cue);
                if (it.run() !== "keep") onClose();
              }}
            >
              <Icon name={it.icon} size="2rem" />
              <span>{it.label}</span>
            </button>
          ))
        )}
      </motion.div>
    </motion.div>
  );
}

function quit(): void {
  sound.play("close");
  if (isTauri()) window.setTimeout(() => void quitApp(), 400);
}
