import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { EASE } from "@/motion/tokens";
import { input } from "@/input/InputController";
import { useShell, type Hint } from "@/app/shellState";
import { useGamepad } from "@/input/gamepad";
import { useSettings } from "@/services/settings";
import { PadGlyph, type PadKey } from "./PadGlyph";
import { useCapability } from "@/services/capabilities";
import { useCommands } from "@/input/commands";
import { useConsoleMode } from "@/services/interactionMode";

/** Touche clavier (telle qu'écrite dans les indications) → bouton de la manette. */
const PAD_OF: Record<string, PadKey> = {
  Entrée: "confirm",
  "Échap": "back",
  Q: "lb",
  E: "rb",
  X: "west",
  F: "north",
  "Pg↑": "lt",
  "Pg↓": "rt",
  "Début": "l3",
  Fin: "r3",
  F1: "start",
  "/": "select",
  // Select et Start maintenus : Amis et Notifications de la barre du haut
  F2: "select",
  F3: "start",
  // recul de la grille de jaquettes : stick droit vers la gauche ou la droite
  "−": "rsH",
  "+": "rsH",
};

const ARROWS = ["↑", "↓", "←", "→"];
/** Touches dont le bouton se maintient à la manette (« maintenu » suit son dessin). */
export const HELD_KEYS = new Set(["F2", "F3"]);

/** Aide affichée tant qu'une fenêtre est ouverte par-dessus l'écran : ce qui y vaut toujours. */
export const OVERLAY_HINTS: Hint[] = [
  { keys: ["↑", "↓", "←", "→"], label: "Naviguer" },
  { keys: ["Entrée"], label: "Valider" },
  { keys: ["Échap"], label: "Retour" },
];

/** Boutons de manette d'une indication (la croix remplace les flèches). */
export function padKeysOf(keys: string[]): PadKey[] {
  const v = keys.some((k) => k === "↑" || k === "↓");
  const h = keys.some((k) => k === "←" || k === "→");
  const out: PadKey[] = [];
  for (const k of keys) {
    const pad: PadKey | undefined = ARROWS.includes(k) ? (v && h ? "dpad" : v ? "dpadV" : "dpadH") : PAD_OF[k];
    if (pad && !out.includes(pad)) out.push(pad);
  }
  return out;
}

/** Ce que A et B font partout : à la manette, la règle, pas une information (touches-manette.md §3.2). */
const OBVIOUS: Record<string, readonly string[]> = {
  Entrée: ["Valider", "Ouvrir", "Choisir", "Découvrir"],
  "Échap": ["Retour", "Fermer"],
};
/** Indications d'écran à la manette, au plus. */
export const MAX_PAD_HINTS = 3;

/**
 * Aide à la manette : sans les flèches (la croix va de soi), sans A « Valider » ni B « Retour », sans
 * les touches réservées au clavier, trois indications au plus.
 */
export function padHints(raw: Hint[]): Hint[] {
  return raw
    .filter((h) => !h.keys.every((k) => ARROWS.includes(k)))
    .filter((h) => !(h.keys.length === 1 && OBVIOUS[h.keys[0]]?.includes(h.label)))
    .filter((h) => padKeysOf(h.keys).length > 0)
    .slice(0, MAX_PAD_HINTS);
}

/**
 * Barre d'indications de commandes (en bas à droite), comme sur une console.
 * Les touches du clavier sont remplacées par les vrais boutons de la manette
 * (couleurs et symboles de sa famille) dès qu'elle est utilisée, et reviennent
 * au premier mouvement de souris. À la manette, seulement ce qui n'est pas évident (`padHints`).
 */
export function HintBar() {
  const raw = useShell((s) => s.hints);
  const { active: used, connected, family } = useGamepad();
  // mode Console : la manette branchée (celle du Deck, de l'Ally…) donne les boutons, même après
  // un geste de souris ou de pavé tactile ; en mode Bureau, seulement quand elle sert
  const consoleMode = useConsoleMode();
  const active = used || (consoleMode && connected);
  const side = useSettings((s) => s.gamepadConfirm);
  const keyboard = useCapability("keyboard");
  const searching = useCommands((c) => c.search);
  const menu = useCommands((c) => c.menu);
  // Une fenêtre par-dessus l'écran (modale, menu rapide, panneau Amis…) : les commandes de l'écran
  // (« X Jouer », « F Favori ») n'y valent plus. Le focus y entre à l'ouverture et en sort à la
  // fermeture : on relit la racine de navigation à chaque déplacement du focus.
  const [overlay, setOverlay] = useState(false);
  useEffect(() => {
    let id = 0;
    const sync = () => {
      cancelAnimationFrame(id);
      id = requestAnimationFrame(() => setOverlay(!input.isMainRoot()));
    };
    sync();
    window.addEventListener("focusin", sync);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("focusin", sync);
    };
  }, [menu, searching]);
  // Android au doigt : pas de touches de clavier à rappeler, la barre laisse sa place à l'écran
  if (!keyboard && !active) return <footer aria-hidden className="h-2 shrink-0" />;
  // Android : la fenêtre de recherche, plus petite que l'écran, a sa propre aide ; celle de la
  // page restait visible dessous, avec d'autres commandes (D17)
  if (!keyboard && searching) return <footer aria-hidden className="h-[3.25rem] shrink-0" />;
  // à la manette : une fenêtre par-dessus n'a que A et B, rien à rappeler ; un écran, ses touches propres
  const hints: Hint[] = active ? (overlay ? [] : padHints(raw)) : overlay ? OVERLAY_HINTS : raw;
  return (
    <footer className="pointer-events-none relative z-20 flex h-[3.25rem] shrink-0 items-center justify-end gap-6 px-[3rem]">
      <AnimatePresence mode="popLayout" initial={false}>
        {hints.map((h) => (
          <motion.div
            key={h.label + h.keys.join() + (active ? family : "")}
            // pas de glissement (`layout`) : quand la liste change d'ordre (bibliothèque qui ajoute
            // « X Jouer »), les indications gardées traversaient les autres et les textes se croisaient
            // en changeant d'écran, toute la rangée change : les indications sortantes restent un
            // instant à leur place ; elles partent vite et les nouvelles n'apparaissent qu'ensuite
            // (deux textes croisés au même endroit étaient illisibles)
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: EASE.out, delay: 0.08 } }}
            exit={{ opacity: 0, y: 6, transition: { duration: 0.1, ease: EASE.in } }}
            className="flex items-center gap-2 text-[0.82rem] font-bold text-ink-soft"
          >
            {active
              ? padKeysOf(h.keys).map((k) => <PadGlyph key={k} k={k} family={family} side={side} />)
              : h.keys.map((k) => (
                  <kbd
                    key={k}
                    className="inline-grid h-7 min-w-7 place-items-center rounded-lg bg-white px-2 font-body text-[0.75rem] font-extrabold text-ink shadow-[0_2px_0_rgba(52,68,89,0.12)]"
                  >
                    {k}
                  </kbd>
                ))}
            {active && h.keys.some((k) => HELD_KEYS.has(k)) && <span className="text-[0.7rem] font-extrabold text-ink-soft">maintenu</span>}
            {/* halo du fond : lisible sur l'illustration d'une fiche comme sur le crème */}
            <span className="text-ink [text-shadow:0_0_6px_var(--glass-halo),0_0_14px_var(--glass-halo)]">{h.label}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </footer>
  );
}
