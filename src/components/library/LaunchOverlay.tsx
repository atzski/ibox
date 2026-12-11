import { SPRING } from "@/motion/tokens";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { isTauri } from "@/services/native";
import { launcherApi, useLauncher } from "@/services/launcher";
import { useGame } from "@/services/library";
import { useNav } from "@/app/navigation";
import { getArtUrl } from "@/art/covers";
import { CoverImage } from "@/components/game/CoverImage";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { input } from "@/input/InputController";
import { consoleInfo } from "@/domain/platformCatalog";
import { usePlatform } from "@/services/platform";
import { useSettings } from "@/services/settings";
import { effectiveTheme } from "@/theme/appThemes";
import { useWiiuImage } from "@/services/wiiuImages";

/**
 * Transition de lancement : la jaquette s'avance, le disque en sort et tourne,
 * puis l'émulateur démarre. Désactivable (Paramètres › Animation de lancement)
 * et absente en mode « animations réduites ». Affiche aussi les erreurs.
 * Thème Wii U : l'écran de démarrage officiel d'un jeu Wii U prend toute la place, en fondu (0,25 s).
 */
export function LaunchOverlay() {
  const { phase, current, error, dismiss } = useLauncher();
  const game = useGame(current ? `lib-${current.gameId}` : "");
  const go = useNav((s) => s.go);
  const [disc, setDisc] = useState<string | null>(null);
  const [celebrate, setCelebrate] = useState(false);
  const wasAnimated = useLauncherWasAnimated();
  // aucun émulateur associé et une fiche iBox Platforms existe : parcours d'installation
  const noEmulator = !!error && error.startsWith("Aucun émulateur") && !!game && !!consoleInfo(game.platformId)?.recommended;
  // RetroArch sans le cœur de cette console : iBox l'installe tout seul (serveur officiel de libretro),
  // puis relance le jeu ; le bouton ne sert qu'à réessayer après un échec (réseau coupé…)
  const [core, setCore] = useState<{ name: string; installing: boolean; error: string | null } | null>(null);
  const errorGame = phase === "error" ? current?.gameId : undefined;
  const installCore = (name: string) => {
    if (!current) return;
    const { gameId, title } = current;
    setCore({ name, installing: true, error: null });
    launcherApi.coreInstall(gameId).then(
      () => {
        void useLauncher.getState().load();
        dismiss();
        void useLauncher.getState().play(gameId, title);
      },
      (e) => setCore({ name, installing: false, error: e instanceof Error ? e.message : String(e) }),
    );
  };
  const autoTried = useRef<number | null>(null);
  useEffect(() => {
    setCore(null);
    if (errorGame === undefined || !isTauri()) return;
    let live = true;
    void launcherApi.coreNeed(errorGame).then(
      (name) => {
        if (!live || !name) return;
        // une seule tentative automatique par jeu : un échec laisse le bouton « Réessayer »
        if (autoTried.current !== errorGame) {
          autoTried.current = errorGame;
          installCore(name);
        } else setCore({ name, installing: false, error: null });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errorGame]);

  // retour d'un jeu : l'élément choisi avant le lancement reprend le focus. Sans lui (bouton
  // désactivé pendant le lancement, fenêtre rendue par le système), plus rien n'était sélectionné
  // et le premier appui de la croix ne servait qu'à le retrouver (D16, docs/ANDROID-RECETTE.md)
  const chosen = useRef<string | undefined>(undefined);
  const played = useRef(false);
  useEffect(() => {
    const el = document.activeElement as HTMLElement | null;
    if (phase === "animating" || phase === "starting") {
      if (el && el !== document.body) chosen.current = el.dataset.focusId ?? chosen.current;
      played.current = true;
      return;
    }
    if (phase !== "idle" || !played.current) return;
    const refocus = () => {
      const active = document.activeElement;
      if (!active || active === document.body) input.focusInitial(chosen.current);
    };
    refocus();
    // la fenêtre revient parfois après la fin de la partie : on recommence à son retour
    window.addEventListener("focus", refocus);
    const stop = window.setTimeout(() => {
      played.current = false;
      window.removeEventListener("focus", refocus);
    }, 15_000);
    return () => {
      window.clearTimeout(stop);
      window.removeEventListener("focus", refocus);
    };
  }, [phase]);

  // Échap / Retour ferme le message d'erreur
  useEffect(() => {
    if (phase !== "error") return;
    const off = input.onBack(() => {
      dismiss();
      return true;
    });
    requestAnimationFrame(() => input.focusInitial());
    return off;
  }, [phase, dismiss]);

  useEffect(() => {
    setDisc(null);
    if (game) void getArtUrl(game, "disc").then(setDisc).catch(() => undefined);
  }, [game]);

  // « Bon jeu ! » brièvement après le démarrage, si l'animation était affichée
  useEffect(() => {
    if (phase !== "running") return;
    setCelebrate(true);
    const id = window.setTimeout(() => setCelebrate(false), 1400);
    return () => window.clearTimeout(id);
  }, [phase]);

  const animating = phase === "animating" || phase === "starting" || (phase === "running" && celebrate);
  const showLaunch = animating && !!game && wasAnimated;
  const padTheme = useSettings((s) => effectiveTheme(s) === "wiiu");
  const boot = useWiiuImage(game, "boot", padTheme && showLaunch);

  return (
    <AnimatePresence>
      {showLaunch && game && (
        <motion.div
          key="launch"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.5 } }}
          className="fixed inset-0 z-[60] grid place-items-center bg-[color-mix(in_oklab,var(--ibox-cream)_94%,transparent)]"
        >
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
          <div className="relative flex flex-col items-center">
            <div className="relative h-[22rem] w-[30rem]">
              {/* disque qui sort de derrière la jaquette */}
              {disc && (
                <motion.img
                  src={disc}
                  alt=""
                  className="absolute top-[2.5rem] left-1/2 h-[17rem] w-[17rem] rounded-full shadow-lg"
                  initial={{ x: "-50%", opacity: 0, rotate: 0 }}
                  animate={{ x: "8%", opacity: 1, rotate: 360 }}
                  transition={{ x: { delay: 0.35, ...SPRING.gentle }, opacity: { delay: 0.35 }, rotate: { duration: 2.4, repeat: Infinity, ease: "linear" } }}
                />
              )}
              <motion.div
                className="absolute top-0 left-1/2 w-[15rem]"
                initial={{ x: "-50%", y: 30, scale: 0.85, rotateY: 0 }}
                animate={{ x: "-95%", y: 0, scale: 1, rotateY: 10 }}
                transition={SPRING.gentle}
                style={{ perspective: 900 }}
              >
                <CoverImage game={game} className="shadow-lg" rounded="rounded-[0.9rem]" />
              </motion.div>
            </div>
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 }} className="mt-6 text-center">
              <div className="font-display text-[2rem] font-semibold text-ink">{phase === "running" ? "Bon jeu !" : game.title}</div>
              <div className="mt-1 text-[1rem] font-bold text-ink-soft">
                {phase === "running" ? `${current?.emulatorName ?? "L'émulateur"} a démarré` : "Lancement…"}
              </div>
            </motion.div>
          </div>
        </motion.div>
      )}

      {phase === "error" && error && (
        <motion.div
          key="error"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          role="alertdialog"
          aria-label="Lancement impossible"
          className="fixed inset-0 z-[60] grid place-items-center bg-[color-mix(in_oklab,var(--ibox-ink)_35%,transparent)] p-8"
        >
          <motion.div
            data-nav-root
            initial={{ y: 20, scale: 0.96 }}
            animate={{ y: 0, scale: 1 }}
            className="w-[34rem] rounded-xl bg-white p-7 shadow-[var(--shadow-slab)]"
          >
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-2xl bg-peach-soft text-peach-deep">
                <Icon name="lock" size="1.3em" />
              </span>
              <h2 className="text-[1.4rem] font-semibold text-ink">{core && !core.error ? "Préparation du jeu" : "Le jeu n'a pas pu démarrer"}</h2>
            </div>
            {core ? (
              <div className="mt-4 space-y-2">
                <p className="text-[0.98rem] leading-relaxed font-semibold text-ink-soft">
                  {`iBox installe le cœur ${core.name} de RetroArch, le programme qui fait tourner les jeux de cette console, depuis le serveur officiel de libretro (quelques Mo), puis lance le jeu.`}
                </p>
                {core.error && (
                  <p role="alert" className="text-[0.9rem] font-bold text-ink">
                    {core.error}
                  </p>
                )}
              </div>
            ) : noEmulator && game ? (
              <p className="mt-4 text-[0.98rem] leading-relaxed font-semibold text-ink-soft">
                Votre jeu est presque prêt. Installez l'émulateur recommandé pour cette console : iBox l'associera tout seul, puis revenez jouer.
              </p>
            ) : (
              <p className="mt-4 text-[0.98rem] leading-relaxed font-semibold text-ink-soft">{error}</p>
            )}
            <div className="mt-6 flex justify-end gap-3">
              <Button
                icon="gear"
                onClick={() => {
                  dismiss();
                  // Android : les émulateurs se règlent sur la fiche de la console (iBox Platforms)
                  if (usePlatform.getState().android && game && consoleInfo(game.platformId)) go({ name: "platform", platformId: game.platformId });
                  else go({ name: "settings", category: "consoles" });
                }}
              >
                Paramètres des émulateurs
              </Button>
              {core ? (
                <Button variant="primary" icon="download" autoFocusScreen disabled={core.installing} onClick={() => installCore(core.name)}>
                  {core.installing ? `Installation de ${core.name}…` : "Réessayer"}
                </Button>
              ) : noEmulator && game ? (
                <Button
                  variant="primary"
                  icon="download"
                  autoFocusScreen
                  onClick={() => {
                    dismiss();
                    go({ name: "platform", platformId: game.platformId });
                  }}
                >
                  Voir l'émulateur recommandé
                </Button>
              ) : (
                <Button variant="primary" autoFocusScreen onClick={dismiss}>
                  Fermer
                </Button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** L'animation n'est montrée que si elle a été demandée (réglage + mouvements). */
function useLauncherWasAnimated(): boolean {
  const [animated, setAnimated] = useState(false);
  const phase = useLauncher((s) => s.phase);
  useEffect(() => {
    if (phase === "animating") setAnimated(true);
    if (phase === "idle" || phase === "error") setAnimated(false);
  }, [phase]);
  return animated || phase === "animating";
}
