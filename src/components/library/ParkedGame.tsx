import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { SPRING } from "@/motion/tokens";
import { Icon } from "@/components/ui/Icon";
import { PadGlyph } from "@/components/shell/PadGlyph";
import { useGamepad } from "@/input/gamepad";
import { isTauri } from "@/services/native";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";

/**
 * Jeu laissé en pause par « Retour sur iBox » (menu en jeu, `ingame/`) : une carte en bas de
 * l'écran. Home (ou Alt+X) remet le jeu, comme une reprise rapide de console ; la carte le
 * fait aussi à la souris, ou ferme le jeu.
 */
export function ParkedGame() {
  const [title, setTitle] = useState<string | null>(null);
  const { family } = useGamepad();
  const side = useSettings((s) => s.gamepadConfirm);

  useEffect(() => {
    if (!isTauri()) return;
    let off: (() => void) | undefined;
    void (async () => {
      const { invoke } = await import("@tauri-apps/api/core");
      const { listen } = await import("@tauri-apps/api/event");
      off = await listen<{ title: string } | null>("ingame://parked", (e) => setTitle(e.payload?.title ?? null));
      const now = await invoke<{ title: string } | null>("ingame_parked").catch(() => null);
      setTitle(now?.title ?? null);
    })();
    return () => off?.();
  }, []);

  const unpark = (quit: boolean) => {
    sound.play(quit ? "power" : "select");
    setTitle(null);
    void import("@tauri-apps/api/core").then(({ invoke }) => invoke("ingame_unpark", { quit })).catch(() => undefined);
  };

  return (
    <AnimatePresence>
      {title !== null && (
        <motion.div
          key="parked"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 16 }}
          transition={SPRING.smooth}
          role="status"
          className="fixed bottom-[5.5rem] left-1/2 z-40 flex -translate-x-1/2 items-center gap-4 rounded-full bg-white py-2.5 pr-2.5 pl-5 shadow-[var(--shadow-slab)]"
        >
          <Icon name="pause" size="1.1em" className="text-accent-text" />
          <span className="max-w-[22rem] truncate font-display text-[1rem] font-semibold text-ink">
            <span>En pause :</span> <span data-no-i18n>{title}</span>
          </span>
          <button onClick={() => unpark(false)} className="flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-[0.9rem] font-extrabold text-white hover:opacity-90">
            <PadGlyph k="guide" family={family} side={side} size={22} />
            Reprendre
          </button>
          <button onClick={() => unpark(true)} aria-label="Quitter le jeu" title="Quitter le jeu" className="grid size-9 place-items-center rounded-full text-ink-soft hover:bg-ink/5 hover:text-ink">
            <Icon name="power" size="1.05em" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
