import { useEffect, useRef, useState, type ReactNode } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Modal, MODAL_ACTIONS } from "@/components/ui/Modal";
import { Icon, type IconName } from "@/components/ui/Icon";
import { input } from "@/input/InputController";
import { useReducedMotion } from "@/app/shellState";
import { sound } from "@/services/sound";
import { SPRING } from "@/motion/tokens";
import { useGamepad } from "@/input/gamepad";
import { useSettings } from "@/services/settings";
import { padKeyName } from "@/components/shell/PadGlyph";

export interface CustomizeTab {
  key: string;
  label: string;
  icon: IconName;
  content: ReactNode;
}

/**
 * Fenêtre « Personnaliser » commune aux cases de l'accueil (Média, Console…) : l'aperçu en grand
 * en haut, qui suit ce qu'on survole avant même de choisir ; des onglets courts (Image, Taille,
 * Orientation, Nom…) qu'on change avec LB / RB à la manette (Q / E au clavier) ; les actions en bas.
 */
export function CustomizeSheet({ title, preview, tabs, initialTab, tab: shown, onTab, actions, onClose, width = "44rem" }: {
  title: string;
  preview: ReactNode;
  tabs: CustomizeTab[];
  initialTab?: string;
  /** onglet piloté par l'éditeur (ex. : le jeu choisi mène à Apparence) ; sinon la fenêtre le garde */
  tab?: string;
  onTab?: (key: string) => void;
  actions: ReactNode;
  onClose: () => void;
  width?: string;
}) {
  const reduced = useReducedMotion();
  const [own, setOwn] = useState(() => initialTab ?? tabs[0]?.key);
  const tab = shown ?? own;
  const setTab = (key: string) => { setOwn(key); onTab?.(key); };
  const index = Math.max(0, tabs.findIndex((t) => t.key === tab));
  const current = tabs[index];
  const go = (key: string) => {
    if (key === tab) return;
    sound.play("select");
    setTab(key);
  };
  // LB / RB (Q / E) changent d'onglet tant que cette fenêtre est au premier plan
  const body = useRef<HTMLDivElement>(null);
  const step = useRef<(d: -1 | 1) => void>(() => undefined);
  step.current = (d) => {
    const next = tabs[(index + d + tabs.length) % tabs.length];
    if (next) go(next.key);
  };
  useEffect(() => (tabs.length > 1 ? input.onWindowTab(() => body.current, (d) => { step.current(d); return "quiet"; }) : undefined), [tabs.length]);
  // noms des gâchettes de la manette détectée, comme le menu rapide et la barre d'aide (L1 / R1 sur la Thor)
  const { family } = useGamepad();
  const side = useSettings((s) => s.gamepadConfirm);
  return (
    <Modal title={title} onClose={onClose} width={width}>
      <div ref={body} className="flex flex-col gap-3">
        <div className="grid min-h-44 place-items-center rounded-2xl bg-cream-deep p-3">{preview}</div>
        {tabs.length > 1 && (
          <div role="tablist" aria-label="Personnaliser" className="flex items-center gap-1.5">
            <span aria-hidden className="rounded-md bg-ink/8 px-1.5 py-0.5 text-[0.65rem] font-extrabold text-ink-faint [html[data-input=pointer]_&]:hidden" data-no-i18n>{padKeyName("lb", family, side)}</span>
            {tabs.map((t) => (
              <button key={t.key} type="button" role="tab" data-focusable aria-selected={t.key === current?.key} onClick={() => go(t.key)}
                className={`ibox-focusable flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[0.82rem] font-extrabold transition-colors [--ring-radius:999px] ${t.key === current?.key ? "bg-ink text-white" : "bg-cream-deep text-ink-soft"}`}>
                <Icon name={t.icon} size="1.05em" />{t.label}
              </button>
            ))}
            <span aria-hidden className="rounded-md bg-ink/8 px-1.5 py-0.5 text-[0.65rem] font-extrabold text-ink-faint [html[data-input=pointer]_&]:hidden" data-no-i18n>{padKeyName("rb", family, side)}</span>
          </div>
        )}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={current?.key}
            role="tabpanel"
            initial={reduced ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? undefined : { opacity: 0, y: -4 }}
            transition={{ ...SPRING.snappy, opacity: { duration: 0.12 } }}
            className="min-h-[12rem]"
          >
            {current?.content}
          </motion.div>
        </AnimatePresence>
        <div className={MODAL_ACTIONS}>{actions}</div>
      </div>
    </Modal>
  );
}
