import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent, type Variants } from "motion/react";
import { HOME_TABS, type HomeTab } from "@/app/homeTab";
import { useReducedMotion } from "@/app/shellState";
import { tf } from "@/motion/tokens";

/**
 * Passage d'un onglet de l'accueil à l'autre (Accueil, Consoles, iBox Community, Succès), le même sur
 * Windows, Steam Deck et Android, et sur l'écran du haut de la Thor (docs/ANDROID.md §44).
 *
 * Un « axe partagé » court, dans l'ordre des onglets : la page quittée s'efface vite en reculant à
 * peine, la nouvelle arrive du côté de l'onglet choisi et se pose sans rebond. Les deux ne se croisent
 * presque pas (pas de double image trouble), et le mouvement est assez court pour rester calme.
 *
 * Coût : uniquement `transform` (translation seule) et `opacity`, confiés au navigateur
 * (`tf`, animation native calculée par la carte graphique). Pas d'échelle : une échelle animée fait
 * rastériser toute la couche à chaque taille (voir `tf`), pas de flou. La page qui part est inerte
 * dès le premier instant (manette, clavier, doigt ne visent que la nouvelle).
 */

/** Distances et durées : glissé court, sortie rapide, entrée posée. */
const ENTER_X = 44;
const LEAVE_X = 18;
const OUT = [0.4, 0, 1, 1] as const;
const SETTLE = [0.16, 1, 0.3, 1] as const;

export const tabVariants: Variants = {
  enter: ({ d, reduced }: TabCustom) => (reduced ? { opacity: 0 } : { opacity: 0, transform: tf(d * ENTER_X, 0) }),
  show: ({ reduced }: TabCustom) =>
    reduced
      ? { opacity: 1, transition: { duration: 0.16, ease: "linear" } }
      : {
          opacity: 1,
          transform: tf(),
          transitionEnd: { transform: "none" },
          transition: {
            transform: { duration: 0.46, ease: SETTLE },
            opacity: { duration: 0.26, ease: "linear", delay: 0.06 },
          },
        },
  leave: ({ d, reduced }: TabCustom) =>
    reduced
      ? { opacity: 0, transition: { duration: 0.1, ease: "linear" } }
      : { opacity: 0, transform: [tf(), tf(d * -LEAVE_X, 0)], transition: { duration: 0.14, ease: OUT } },
};

type TabCustom = { d: 1 | -1; reduced: boolean };

/** Sens du glissement d'une page à l'autre : vers la droite si l'onglet choisi est à droite. */
export function tabDirection(from: HomeTab, to: HomeTab): 1 | -1 {
  return HOME_TABS.indexOf(to) >= HOME_TABS.indexOf(from) ? 1 : -1;
}

/**
 * Scène des onglets : `page` change, l'ancienne page part, la nouvelle arrive (`tabVariants`).
 * `className` va sur chaque page (une page qui doit remplir la hauteur passe `h-full`).
 */
export function TabStage({ page, className, children }: { page: HomeTab; className?: string; children: ReactNode }) {
  const reduced = useReducedMotion();
  // page montée : elle suit `page` avec deux images de retard. La page quittée commence à partir
  // (animation native, déjà sur la carte graphique) avant que la nouvelle se construise : monter
  // Consoles ou Community occupe le fil principal 100 à 300 ms sur une console, et dans la même image
  // la sortie n'aurait jamais été vue (la page aurait disparu d'un coup, puis l'autre aurait glissé)
  const [shown, setShown] = useState(page);
  useEffect(() => {
    if (shown === page) return;
    let a = 0;
    let b = 0;
    const go = () => setShown(page);
    a = requestAnimationFrame(() => { b = requestAnimationFrame(go); });
    // fenêtre cachée : pas d'images, on passe quand même
    const late = window.setTimeout(go, 120);
    return () => { cancelAnimationFrame(a); cancelAnimationFrame(b); window.clearTimeout(late); };
  }, [page, shown]);
  const last = useRef(page);
  const dir = useRef<1 | -1>(1);
  if (last.current !== page) {
    dir.current = tabDirection(last.current, page);
    last.current = page;
  }
  const custom: TabCustom = { d: dir.current, reduced };
  return (
    <AnimatePresence mode="popLayout" initial={false} custom={custom}>
      {shown === page && (
        <TabPage key={page} custom={custom} className={className}>
          {children}
        </TabPage>
      )}
    </AnimatePresence>
  );
}

function TabPage({ custom, className, children }: { custom: TabCustom; className?: string; children: ReactNode }) {
  const present = useIsPresent();
  return (
    <motion.div
      custom={custom}
      variants={tabVariants}
      initial="enter"
      animate="show"
      exit="leave"
      className={className}
      inert={!present}
      aria-hidden={present ? undefined : true}
      style={present ? undefined : { pointerEvents: "none" }}
    >
      {children}
    </motion.div>
  );
}
