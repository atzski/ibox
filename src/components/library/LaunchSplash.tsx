import { useEffect, useState, type CSSProperties } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useLauncher } from "@/services/launcher";
import { useGame } from "@/services/library";
import { useSettings } from "@/services/settings";
import { usePlatformArt } from "@/services/platformArt";
import { useWiiuImage } from "@/services/wiiuImages";
import { effectiveTheme } from "@/theme/appThemes";
import { getPlatform } from "@/domain/platforms";
import { consoleInfo } from "@/domain/platformCatalog";
import { getArtUrl } from "@/art/covers";
import { useMediaUrl } from "@/art/useMediaUrl";
import { Icon } from "@/components/ui/Icon";

/** Blanc écrit en dur : en thème sombre, `text-white` d'iBox devient sombre (surfaces « blanches »). */
const WHITE = { color: "#ffffff" };
const WHITE_SOFT = { color: "rgba(255, 255, 255, 0.8)" };

/** Temps laissé à l'écran une fois l'émulateur démarré (sur Android, il est déjà passé devant). */
const AFTER_START_MS = 1200;

/**
 * Écran de lancement du jeu (docs/ANDROID.md §27) : l'illustration du jeu en grand, son logo (ou
 * son titre) et sa console, le temps que l'émulateur démarre. Il ne retarde jamais le lancement :
 * le démarrage natif part en même temps (`launcher.play`, phase « starting » tout de suite), et il
 * s'efface dès que l'émulateur a démarré. Seulement les images déjà en cache (illustration, capture,
 * jaquette, logo, logo et photo de la console) ; rien n'est téléchargé.
 * Choisi au lancement (`splash`) : coupé avec les animations réduites et en mode allégé ; il
 * remplace alors l'animation du boîtier. Deux écrans : il est sur l'écran du haut, celui d'iBox.
 */
export function LaunchSplash() {
  const phase = useLauncher((s) => s.phase);
  const splash = useLauncher((s) => s.splash);
  const current = useLauncher((s) => s.current);
  const found = useGame(current ? `lib-${current.gameId}` : "");
  const [after, setAfter] = useState(false);

  useEffect(() => {
    if (phase !== "running") return setAfter(false);
    setAfter(true);
    const t = window.setTimeout(() => setAfter(false), AFTER_START_MS);
    return () => window.clearTimeout(t);
  }, [phase]);

  const show = splash && !!found && (phase === "starting" || (phase === "running" && after));
  // images lues seulement pendant qu'il est là (pas pendant toute la partie)
  const game = show ? found : undefined;
  const hero = useMediaUrl(game, "hero");
  const shot = useMediaUrl(game, "screenshot");
  const logo = useMediaUrl(game, "logo");
  const [cover, setCover] = useState<string | null>(null);
  useEffect(() => {
    setCover(null);
    if (!game) return;
    let live = true;
    void getArtUrl(game, "front").then((u) => live && setCover(u), () => undefined);
    return () => {
      live = false;
    };
  }, [game]);
  const platformId = game?.platformId ?? "";
  const platformLogo = usePlatformArt(platformId, "platform_logo");
  const padTheme = useSettings((s) => effectiveTheme(s) === "wiiu");
  // thème Wii U : l'écran de démarrage officiel du jeu, comme l'animation du boîtier
  const boot = useWiiuImage(game, "boot", padTheme && show);

  const platform = game ? getPlatform(game.platformId) : undefined;
  const info = game ? consoleInfo(game.platformId) : undefined;
  const photo = game && game.platformId !== "pc" ? info?.photo : undefined;
  const art = hero ?? shot;
  const tint = { "--c1": platform?.theme.primary ?? "#B9A6E8", "--c2": platform?.theme.deep ?? "#6A54B4" } as CSSProperties;
  const started = phase === "running";

  return (
    <AnimatePresence>
      {show && game && (
        <motion.div
          key={`splash-${game.id}`}
          role="status"
          aria-label={started ? "Bon jeu !" : `Lancement de ${game.title}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.4 } }}
          transition={{ duration: 0.2 }}
          // blanc imposé : les titres d'iBox prennent sinon l'encre du thème, illisible sur l'illustration
          style={{ ...tint, color: "#fff" }}
          className="pointer-events-none fixed inset-0 z-[60] overflow-hidden bg-[#141022]"
        >
          {/* fond aux couleurs de la console, tout de suite ; l'illustration arrive par-dessus */}
          <div className="absolute inset-0 bg-[radial-gradient(120%_90%_at_80%_10%,var(--c1),transparent_60%),radial-gradient(90%_80%_at_0%_100%,var(--c2),transparent_70%)] opacity-70" />
          {art && (
            <motion.img
              src={art}
              alt=""
              draggable={false}
              initial={{ opacity: 0, scale: 1.08 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ opacity: { duration: 0.35 }, scale: { duration: 2.6, ease: [0.22, 1, 0.36, 1] } }}
              className="absolute inset-0 size-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-[linear-gradient(to_top,rgba(14,10,26,0.9)_0%,rgba(14,10,26,0.35)_42%,transparent_70%),linear-gradient(to_right,rgba(14,10,26,0.55),transparent_55%)]" />

          {/* sans illustration : la jaquette, posée à droite, par-dessus le voile */}
          {!art && cover && (
            <motion.img
              src={cover}
              alt=""
              draggable={false}
              initial={{ opacity: 0, y: 18, rotate: -2 }}
              animate={{ opacity: 1, y: 0, rotate: -4 }}
              transition={{ type: "spring", stiffness: 160, damping: 22 }}
              className="absolute top-1/2 right-[9%] max-h-[64%] max-w-[34%] -translate-y-1/2 rounded-[0.9rem] object-contain shadow-[0_30px_60px_-20px_rgba(0,0,0,0.7)]"
            />
          )}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.08, type: "spring", stiffness: 220, damping: 26 }}
            className="absolute bottom-[8%] left-[6%] flex max-w-[60%] flex-col items-start gap-4 [filter:drop-shadow(0_3px_12px_rgba(0,0,0,0.55))]"
          >
            {logo ? (
              <img src={logo} alt="" draggable={false} className="max-h-[11rem] max-w-[min(100%,34rem)] object-contain object-left-bottom" />
            ) : (
              <h1 className="line-clamp-2 font-display text-[3rem] leading-[1.05] font-bold" style={WHITE} data-raw>{game.title}</h1>
            )}
            <div className="flex items-center gap-3">
              {photo && <img src={photo} alt="" draggable={false} className="h-12 w-auto object-contain" />}
              {platformLogo ? (
                <img src={platformLogo} alt={platform?.name ?? ""} draggable={false} className="h-8 max-w-[12rem] object-contain brightness-0 invert" />
              ) : (
                <span className="font-display text-[1.2rem] font-semibold" style={WHITE} data-raw>{platform?.name ?? game.platformId}</span>
              )}
              {game.year && <span className="text-[1rem] font-bold" style={WHITE_SOFT}>{game.year}</span>}
            </div>
            <span className="inline-flex items-center gap-2 rounded-full bg-black/45 px-4 py-1.5 text-[0.95rem] font-bold backdrop-blur-sm" style={WHITE}>
              <Icon name="play" size="0.95em" />
              {started ? `${current?.emulatorName ?? "L'émulateur"} a démarré` : "Lancement…"}
            </span>
          </motion.div>

          {boot && (
            <motion.img
              src={boot}
              alt=""
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.25, ease: "linear" }}
              className="absolute inset-0 z-[1] size-full bg-[#000000] object-contain"
            />
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
