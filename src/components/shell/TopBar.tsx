import { EASE, SPRING, TWEEN } from "@/motion/tokens";
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Icon } from "@/components/ui/Icon";
import { NotificationsButton, UpdateChip } from "./NotificationsButton";
import { PlayersIndicator } from "./Players";
import { FriendsButton } from "./FriendsButton";
import { Avatar } from "@/components/profile/Avatar";
import { MinimizeButton, PowerButton } from "./PowerButton";
import { NowPlayingPill } from "./NowPlayingPill";
import { BatteryIndicator, CustomizeHomeButton, HomeTabs } from "./HomeTabs";
import { useNav, useRoute } from "@/app/navigation";
import { useShell } from "@/app/shellState";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";
import { useConsoleMode } from "@/services/interactionMode";
import { useCommands } from "@/input/commands";
import { BrandIcon } from "@/components/ui/BrandIcon";

// Profil de l'accueil ↔ retour et titre : au même endroit, les deux textes ne se croisent pas
// (« ParamètresJoueur » pendant le fondu) ; l'un part vite, l'autre arrive juste après.
const SWAP_OUT = { duration: 0.1, ease: EASE.in };
const SWAP_IN = { ...TWEEN.fast, delay: 0.08 };

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/**
 * Barre supérieure commune. À gauche : la photo de profil (accueil) ou le
 * retour et le titre de l'écran. À droite : l'heure, l'accueil, les
 * notifications, les paramètres et le bouton OFF.
 */
export function TopBar() {
  const route = useRoute();
  const { back, go } = useNav();
  const title = useShell((s) => s.title);
  const profile = useSettings((s) => s.profileName.trim() || "Joueur");
  const now = useClock();
  const isHome = route.name === "home";
  // l'avatar ouvre le centre de contrôle (profil, joueurs, raccourcis, son) ; en mode Console il
  // remplace aussi le changement de joueur et les boutons Réduire et Éteindre de la barre
  const consoleMode = useConsoleMode();
  // grille de jaquettes en défilement : seuls Retour, le titre et Accueil restent
  const immersive = useShell((s) => s.immersive) && !isHome;

  const clock12h = useSettings((s) => s.clock12h === true);
  const time = now.toLocaleTimeString(clock12h ? "en-US" : "fr-FR", { hour: "2-digit", minute: "2-digit", hour12: clock12h });

  return (
    <motion.header
      // habillage : un écran sans focus initial déclaré ne s'ouvre pas sur « Retour »
      data-nav-chrome
      initial={false}
      animate={{ height: immersive ? "3.6rem" : "5.25rem" }}
      transition={SPRING.smooth}
      className="relative z-20 flex shrink-0 items-center gap-4 px-[3rem]"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {isHome ? (
          <motion.div
            key="brand"
            initial={{ opacity: 0, x: -12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -12, transition: SWAP_OUT }}
            transition={{ ...SPRING.smooth, opacity: SWAP_IN }}
            className="flex items-center gap-3"
          >
            {/* photo et pseudo à la hauteur des autres touches de la barre (3,125rem) ; changer de
                joueur passe par le centre de contrôle */}
            <button
              data-focusable
              onClick={() => {
                sound.play("open");
                useCommands.getState().setControl(true);
              }}
              aria-label={`${profile} — centre de contrôle`}
              title="Centre de contrôle"
              className="ibox-focusable ibox-lift flex h-[3.125rem] items-center gap-3 rounded-full pr-5 pl-0 [--ring-radius:999px] hover:bg-[color-mix(in_srgb,var(--accent)_16%,transparent)]"
            >
              {/* photo plus grande que la barre : elle déborde un peu en haut et en bas sans la grandir */}
              <Avatar size={64} className="-my-[0.45rem] shrink-0" />
              <span data-no-i18n className="max-w-[14rem] truncate font-display text-[1.45rem] leading-none font-bold text-ink">{profile}</span>
            </button>
            <HomeTabs />
            <CustomizeHomeButton />
          </motion.div>
        ) : (
          <motion.div
            key="crumb"
            initial={{ opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 12, transition: SWAP_OUT }}
            transition={{ ...SPRING.smooth, opacity: SWAP_IN }}
            className="flex min-w-0 items-center gap-3"
          >
            <button
              data-focusable
              onClick={() => {
                sound.play("back");
                back();
              }}
              aria-label="Retour"
              className="ibox-focusable ibox-key grid h-[3.125rem] w-[3.125rem] shrink-0 place-items-center"
            >
              <Icon name="back" size="1.9rem" />
            </button>
            <div className="truncate font-display text-[1.25rem] font-semibold text-ink">{title}</div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* rangé par fonction : activité et heure, navigation, social et application, fenêtre */}
      <div className="ibox-tray ml-auto">
        <motion.div
          initial={false}
          animate={immersive ? { opacity: 0, y: -14, filter: "blur(4px)" } : { opacity: 1, y: 0, filter: "blur(0px)" }}
          transition={SPRING.smooth}
          style={{ pointerEvents: immersive ? "none" : undefined }}
          inert={immersive}
          className="flex items-center gap-1"
        >
        <NowPlayingPill />
        <BatteryIndicator />
        {/* l'heure en grand, dans la police de la marque (Cal Sans) */}
        <div className="ibox-topbar-clock mr-2 ml-[0.85rem] font-clock text-[1.7rem] leading-none tracking-[0.01em] text-ink tabular-nums">{time}</div>
        </motion.div>
        {!isHome && (
          <button
            data-focusable
            aria-label="Accueil"
            onClick={() => {
              sound.play("home");
              useNav.getState().home();
            }}
            className="ibox-focusable ibox-key grid h-[3.125rem] w-[3.125rem] place-items-center"
          >
            <Icon name="home" size="1.9rem" />
          </button>
        )}
        <motion.div
          initial={false}
          animate={immersive ? { opacity: 0, y: -14, filter: "blur(4px)" } : { opacity: 1, y: 0, filter: "blur(0px)" }}
          transition={{ ...SPRING.smooth, delay: immersive ? 0 : 0.05 }}
          style={{ pointerEvents: immersive ? "none" : undefined }}
          inert={immersive}
          className="flex items-center gap-1"
        >
        <PlayersIndicator />
        <UpdateChip />
        <FriendsButton />
        <NotificationsButton />
        {route.name !== "settings" && (
          <button
            data-focusable
            aria-label="Paramètres"
            onClick={() => {
              sound.play("settings");
              go({ name: "settings" });
            }}
            className="ibox-focusable ibox-key grid h-[3.125rem] w-[3.125rem] place-items-center"
          >
            <BrandIcon name="settings" size="2.1rem" />
          </button>
        )}
        {!consoleMode && <MinimizeButton />}
        {!consoleMode && <PowerButton />}
        </motion.div>
      </div>
    </motion.header>
  );
}
