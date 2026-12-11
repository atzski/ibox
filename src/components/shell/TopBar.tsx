import { EASE, SPRING, TWEEN } from "@/motion/tokens";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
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
import { useSecondScreen, useSplitLayout } from "@/services/secondScreen";
import { usePlatform } from "@/services/platform";
import { WifiIndicator } from "./WifiIndicator";
import { knownDevice } from "@/services/deviceProfile";

// Profil de l'accueil ↔ retour et titre : au même endroit, les deux textes ne se croisent pas
// (« ParamètresJoueur » pendant le fondu) ; l'un part vite, l'autre arrive juste après.
const SWAP_OUT = { duration: 0.1, ease: EASE.in };
const SWAP_IN = { ...TWEEN.fast, delay: 0.08 };

/**
 * Repli de la barre quand la place manque (docs/design/optimisation-espace.md, docs/ANDROID.md §53.4) :
 * on mesure la vraie place, pas l'appareil, sur toutes les plateformes. Niveau 0 : tout ; 1 : sans le
 * pseudo (l'avatar seul) ; 2 : sans le crayon (menu rapide), le « % » de la pile ni les lettres Q / E
 * des onglets ; 3 : touches compactes (celles d'Android) ; 4 : sans la pile ni la musique en cours ;
 * 5 : onglets et espaces resserrés. Les règles sont dans styles/global.css (`header[data-fold]`).
 */
const FOLDS = 5;
function useBarFit(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      let n = 0;
      el.dataset.fold = "0";
      // 4 px de marge : l'anneau de focus (pseudo-élément) de la dernière touche dépasse de 2 px et
      // compte dans `scrollWidth` ; sans elle, la barre se repliait au maximum sans raison
      while (n < FOLDS && el.scrollWidth > el.clientWidth + 4) el.dataset.fold = String(++n);
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(fit);
    };
    fit();
    const ro = new ResizeObserver(later);
    ro.observe(el);
    const mo = new MutationObserver(later);
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [ref]);
}

/**
 * Hauteur réelle de la barre (animée, compacte sur Android) dans `--ibox-topbar-h` : l'accueil
 * remonte dessous et y défile derrière le verre de la barre (docs/ANDROID.md §43.29).
 */
function useBarHeight(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const put = () => root.style.setProperty("--ibox-topbar-h", `${el.getBoundingClientRect().height}px`);
    put();
    const ro = new ResizeObserver(put);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
}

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
  // accueil sur l'écran du bas : ses onglets y sont ; accueil en haut : la barre habituelle (§34)
  const where = useSplitLayout();
  const split = where === "bottom";
  const { back, go } = useNav();
  const title = useShell((s) => s.title);
  const profile = useSettings((s) => s.profileName.trim() || "Joueur");
  const now = useClock();
  const bar = useRef<HTMLElement>(null);
  useBarFit(bar);
  const isHome = route.name === "home";
  // l'avatar ouvre le centre de contrôle (profil, joueurs, raccourcis, son) ; en mode Console il
  // remplace aussi le changement de joueur et les boutons Réduire et Éteindre de la barre
  const consoleMode = useConsoleMode();
  // Android (atzski, 10/12, docs/ANDROID.md §53) : barre compacte (touches et icônes plus petites,
  // barre plus basse : règles `header[data-compact]` de global.css). À droite : Wi-Fi, pile, heure,
  // amis (logo), notifications et Paramètres ; ni Réduire ni Éteindre (on quitte par le Home de la
  // console). Le pseudo seulement sur la Thor à deux écrans, et seulement s'il tient (`useBarFit`)
  const android = usePlatform((p) => p.android === true);
  const twoScreens = usePlatform((p) => knownDevice(p.device?.name)?.screens === 2);
  const bottomSeen = useSecondScreen((s) => !!s.status?.available);
  const showName = !android || twoScreens || bottomSeen;
  // grille de jaquettes en défilement : seuls Retour, le titre et Accueil restent
  const immersive = useShell((s) => s.immersive) && !isHome;
  // deux écrans, menu en bas : Paramètres et la fenêtre sont en bas ; en haut, sur l'illustration du
  // jeu, il ne reste que le joueur, l'activité et l'heure, en clair
  const bare = where === "bottom" && isHome;
  useBarHeight(bar);

  const clock12h = useSettings((s) => s.clock12h === true);
  const time = now.toLocaleTimeString(clock12h ? "en-US" : "fr-FR", { hour: "2-digit", minute: "2-digit", hour12: clock12h });

  return (
    <motion.header
      ref={bar}
      // barre compacte partout (atzski, 11/12, docs/ANDROID.md §43.30) : Windows et Steam Deck prennent
      // les tailles d'Android ; le bureau garde Réduire, Éteindre et le crayon (souris)
      data-compact
      // habillage : un écran sans focus initial déclaré ne s'ouvre pas sur « Retour »
      data-nav-chrome
      initial={false}
      animate={{ height: immersive ? "3rem" : "3.6rem" }}
      transition={SPRING.smooth}
      className="relative z-20 flex shrink-0 items-center gap-4 px-[3rem]"
      style={bare ? ({ "--ibox-ink": "#fff", "--color-ink": "#fff", textShadow: "0 2px 8px rgba(0,0,0,0.5)" } as CSSProperties) : undefined}
    >
      {/* barre nue sur l'illustration plein écran (deux écrans) : un voile en dégradé, sans bord, garde
          la lecture sur une image claire ; l'illustration passe sous la barre (`--ibox-bar-h`) */}
      {bare && <span aria-hidden className="ibox-topbar-veil pointer-events-none absolute inset-x-0 top-0 -z-10 h-[175%]" />}
      {/* accueil : les cases défilent sous la barre, derrière un verre flou fixe (un seul flou, §43.29) */}
      {isHome && !bare && <span aria-hidden className="ibox-topbar-glass" />}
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
              className={`ibox-bar-profile ibox-focusable ibox-lift flex h-[3.125rem] items-center gap-3 rounded-full pl-0 [--ring-radius:999px] hover:bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] ${showName ? "pr-5" : ""}`}
            >
              {/* photo plus grande que la barre : elle déborde un peu en haut et en bas sans la grandir */}
              <Avatar size={36} fluid className="shrink-0" />
              {showName && <span data-no-i18n className="ibox-bar-name max-w-[14rem] truncate font-display text-[1.45rem] leading-none font-bold text-ink">{profile}</span>}
            </button>
            {/* menu en bas (deux écrans) : les onglets et la personnalisation y sont */}
            {!split && <HomeTabs />}
            {/* Android : le crayon passe par le menu rapide, la barre garde la place pour l'essentiel */}
            {!split && !android && <CustomizeHomeButton />}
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
          animate={immersive ? { opacity: 0, y: -14 } : { opacity: 1, y: 0 }}
          transition={SPRING.smooth}
          style={{ pointerEvents: immersive ? "none" : undefined }}
          inert={immersive}
          className="ibox-topbar-status flex items-center gap-[1.1rem] pr-[0.9rem]"
        >
        <NowPlayingPill />
        {/* pile et heure : une même ligne, dans la police de l'heure (Cal Sans) ; la pile à la taille du
            pseudo, l'heure un cran au-dessus */}
        <WifiIndicator />
        <BatteryIndicator />
        {/* 12 h : « 04:28 PM » ne passe jamais sur deux lignes quand le titre de la fiche serre la barre */}
        <div className="ibox-topbar-clock font-clock text-[1.65rem] leading-none tracking-[0.01em] whitespace-nowrap text-ink tabular-nums">{time}</div>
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
          animate={immersive ? { opacity: 0, y: -14 } : { opacity: 1, y: 0 }}
          transition={{ ...SPRING.smooth, delay: immersive ? 0 : 0.05 }}
          style={{ pointerEvents: immersive ? "none" : undefined }}
          inert={immersive}
          className="flex items-center gap-[0.4rem]"
        >
        <PlayersIndicator />
        <UpdateChip />
        {/* amis, notifications et Paramètres dans une seule pilule, comme les onglets (§43.29) */}
        <div className="ibox-tray-tools ibox-frame flex items-center">
        <FriendsButton />
        <NotificationsButton />
        {route.name !== "settings" && !split && (
          <button
            data-focusable
            aria-label="Paramètres"
            onClick={() => {
              sound.play("settings");
              go({ name: "settings" });
            }}
            className="ibox-focusable ibox-key grid h-[3.125rem] w-[3.125rem] place-items-center"
          >
            <BrandIcon name="settings" size="1.45rem" />
          </button>
        )}
        </div>
        {!consoleMode && !bare && !android && <MinimizeButton />}
        {!consoleMode && !bare && !android && <PowerButton />}
        </motion.div>
      </div>
    </motion.header>
  );
}
