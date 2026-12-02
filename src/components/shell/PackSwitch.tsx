import { AnimatePresence, motion } from "motion/react";
import { usePackSwitch } from "@/services/themePack";
import { useReducedMotion } from "@/app/shellState";

/**
 * Transition d'un changement de pack (`switchPack`, services/themePack.ts) : un rideau clair part de
 * la carte choisie et couvre l'écran, l'aperçu du pack s'y pose avec son nom pendant que le pack
 * s'applique dessous (le logo du pack seul, s'il en a un), puis le rideau s'efface sur l'accueil. Monté une fois (`App.tsx`).
 */
export function PackSwitch() {
  const { phase, name, preview, logo, x, y } = usePackSwitch();
  const reduced = useReducedMotion();
  const open = phase !== "idle";
  const revealing = phase === "reveal";
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="pack-switch"
          aria-live="polite"
          className="pointer-events-auto fixed inset-0 z-[600] grid place-items-center bg-[#f4f6f8]"
          initial={reduced ? { opacity: 0 } : { clipPath: `circle(0px at ${x}px ${y}px)` }}
          animate={reduced ? { opacity: revealing ? 0 : 1 } : { clipPath: `circle(150% at ${x}px ${y}px)`, opacity: revealing ? 0 : 1 }}
          exit={{ opacity: 0 }}
          transition={reduced ? { duration: 0.15 } : { clipPath: { duration: 0.52, ease: [0.65, 0, 0.35, 1] }, opacity: { duration: 0.5, ease: [0.22, 1, 0.36, 1] } }}
        >
          {/* fines rayures, comme un écran d'accueil qui s'allume */}
          {!logo && <div aria-hidden className="absolute inset-0 bg-[repeating-linear-gradient(0deg,rgba(58,67,76,0.045)_0_2px,transparent_2px_6px)]" />}
          <motion.div
            className="relative flex flex-col items-center gap-5"
            initial={reduced ? false : { scale: 0.86, opacity: 0, y: 14 }}
            animate={revealing ? { scale: reduced ? 1 : 1.08, opacity: 0, y: 0 } : { scale: 1, opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 26, mass: 0.9, delay: revealing || reduced ? 0 : 0.18 }}
          >
            {logo ? <img src={logo} alt={name} draggable={false} className="max-h-[12rem] w-[26rem] max-w-[60vw] object-contain" /> : <>
            <div className="relative h-[11rem] w-[22rem] overflow-hidden rounded-[2rem] bg-white shadow-[0_0_0_3px_#c6cdd4,0_18px_40px_-14px_rgba(58,67,76,0.35)]">
              {preview ? (
                <img src={preview} alt="" draggable={false} className="size-full object-cover" />
              ) : (
                <div className="relative size-full bg-[#fff4f1]">
                  {/* en absolu : une hauteur en % ne se résout pas dans une case de grille (le logo débordait vers le bas) */}
                  <img src="/logo.svg" alt="" draggable={false} className="absolute top-1/2 left-1/2 h-[62%] w-auto -translate-x-1/2 -translate-y-1/2" />
                </div>
              )}
              {!reduced && !revealing && <span aria-hidden className="ibox-pack-switch-ring absolute inset-0 rounded-[2rem]" />}
            </div>
            <span data-no-i18n className="font-display text-[1.6rem] font-bold text-[#3a434c]">{name}</span>
            </>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
