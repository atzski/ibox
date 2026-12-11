import { DUR, SPRING, TWEEN } from "@/motion/tokens";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { input } from "@/input/InputController";
import { Icon } from "./Icon";
import { sound } from "@/services/sound";
import { coverScenes } from "@/services/scenePause";

/**
 * Rangée de validation d'une fenêtre (Enregistrer, Ajouter, Terminé) : collée au bas de la
 * fenêtre pendant le défilement, toujours visible sans remonter ni descendre.
 */
export const MODAL_ACTIONS =
  // sans bande ni ombre : seuls les boutons restent posés au-dessus du contenu qui défile ; la zone
  // vide entre eux laisse passer les clics vers ce qui est dessous
  "pointer-events-none sticky -bottom-7 z-10 -mx-7 -mb-7 mt-2 flex flex-wrap items-center justify-between gap-2 px-7 pt-3 pb-6 [&>*]:pointer-events-auto";

/**
 * Fenêtre modale navigable au clavier et à la manette :
 * - devient la racine de navigation (le focus ne s'échappe pas) ;
 * - Échap / Retour la ferme ;
 * - le focus revient à l'élément d'origine à la fermeture ;
 * - elle se retire en douceur : la demande de fermeture joue la sortie, puis prévient le parent
 *   (un parent qui la démonte lui-même la retire aussitôt, comme avant). Pendant la sortie elle
 *   n'est plus une racine de navigation : la manette revient tout de suite à l'écran dessous ;
 * - un parent qui la garde après `onClose` (il change seulement son contenu) la retrouve ouverte :
 *   avant, elle restait invisible et sans clics, mais gardait la manette et le Retour.
 */
export function Modal({
  title,
  subtitle,
  headerAction,
  onClose,
  children,
  width = "36rem",
  layer,
  locked = false,
}: {
  title: string;
  subtitle?: string;
  headerAction?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  width?: string;
  /** Au-dessus d'un panneau déjà ouvert (ex. le panneau Social, z-70). */
  layer?: number;
  /** Ne se ferme pas (opération en cours) : ni Échap, ni Retour, ni clic à côté, pas de croix. */
  locked?: boolean;
}) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // une fenêtre qui pose une question (titre en « ? ») s'ouvre sur une quinte en suspens et se referme sans rien faire en « annuler »
  const asking = useRef(false);
  asking.current = title.trim().endsWith("?");
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const [closing, setClosing] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(true);
  const requestClose = useCallback(() => {
    if (timer.current !== undefined || lockedRef.current) return;
    setClosing(true);
    sound.play(asking.current ? "cancel" : "close");
    timer.current = window.setTimeout(() => {
      closeRef.current();
      // toujours là après onClose (même fenêtre, autre contenu) : elle redevient utilisable
      if (!mounted.current) return;
      timer.current = undefined;
      setClosing(false);
    }, DUR.exit * 1000);
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    sound.play(asking.current ? "ask" : "open");
    const off = input.onBack(() => {
      requestClose();
      return "quiet";
    });
    const id = requestAnimationFrame(() => input.focusInitial());
    return () => {
      off();
      cancelAnimationFrame(id);
      // (la fenêtre principale le fait déjà pour toutes ses racines : ceci sert aux autres fenêtres,
      // et seulement si rien d'autre n'a pris le focus entre-temps, une autre fenêtre par exemple)
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (previous?.isConnected && previous !== document.body && (!active || active === document.body)) input.focus(previous, { scroll: false });
      });
    };
  }, [requestClose]);

  // sous le voile, l'étagère et les jaquettes 3D gardent leur dernière image (rien ne bouge derrière)
  useEffect(() => coverScenes(), []);

  return createPortal(
    <motion.div
      data-nav-root={closing ? undefined : ""}
      inert={closing || undefined}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      initial={{ opacity: 0 }}
      animate={{ opacity: closing ? 0 : 1 }}
      transition={closing ? TWEEN.exit : TWEEN.base}
      style={layer ? { zIndex: layer, pointerEvents: closing ? "none" : undefined } : closing ? { pointerEvents: "none" } : undefined}
      // voile : l'encre le jour ; la nuit, un noir (l'encre y est claire et délavait l'écran, audit 10/12)
      // en bas, la hauteur de la barre d'aide (3,25rem) : la fenêtre ne la recouvre jamais ; en haut, moins
      // de marge pour garder presque la même hauteur utile
      className="fixed inset-0 z-50 grid place-items-center bg-[light-dark(color-mix(in_oklab,var(--ibox-ink)_22%,transparent),rgba(0,0,0,0.42))] p-8 pt-5 pb-[3.25rem] backdrop-blur-[3px]"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.97 }}
        animate={closing ? { opacity: 0, y: 8, scale: 0.985 } : { opacity: 1, y: 0, scale: 1 }}
        transition={closing ? TWEEN.exit : { ...SPRING.smooth, opacity: TWEEN.fast }}
        className="flex max-h-full flex-col overflow-hidden rounded-[2rem] bg-white shadow-[0_8px_0_light-dark(color-mix(in_srgb,var(--key-line)_18%,transparent),rgba(0,0,0,0.45))]"
        style={{ width }}
      >
        {/* bandeau d'en-tête aux couleurs du thème (console active ou palette) */}
        <div className="flex items-center gap-4 px-7 pt-6 pb-1">
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-[1.6rem] font-semibold text-ink">{title}</h2>
            {subtitle && <p className="mt-1 text-[0.9rem] font-semibold text-ink-soft">{subtitle}</p>}
          </div>
          {headerAction}
          {!locked && <button
            data-focusable
            data-nav-chrome
            aria-label="Fermer"
            onClick={requestClose}
            className="ibox-focusable ibox-key grid h-11 w-11 shrink-0 place-items-center rounded-full! [--ring-radius:999px]"
          >
            <Icon name="plus" className="rotate-45" />
          </button>}
        </div>
        {/* l'écart sous l'en-tête est dans le défilement : une touche choisie en haut du contenu
            (saut de 2 px, ×1,04, anneau à 3 px) y a sa place au lieu d'être rognée par le bord */}
        <div className="min-h-0 overflow-y-auto px-7 pt-3 pb-7">{children}</div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
