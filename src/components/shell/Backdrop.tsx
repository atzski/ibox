import { XmbBackdrop } from "@/components/home/XmbBackdrop";
import { useXmb } from "@/components/home/xmb";
import { useNav } from "@/app/navigation";
import { EASE } from "@/motion/tokens";
import { useSettings } from "@/services/settings";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useIsDark, useReducedMotion, useShell } from "@/app/shellState";
import type { Game } from "@/domain/types";
import { getArtUrl, getPalette } from "@/art/covers";
import { AmbientShapes } from "./AmbientShapes";
import { metadataApi } from "@/services/metadata";
import { isTauri } from "@/services/native";
import { usePlatformArt } from "@/services/platformArt";
import { useLibrary } from "@/services/library";
import { useWallpaperUrl } from "@/services/wallpaper";
import { homeBlurPx, presetById, type HomePreset } from "@/services/homeBackgrounds";
import { usePerformanceMode } from "@/services/performance";
import { useSoftenedImage } from "@/art/soften";
import { backdropLevel, backdropOpacity } from "@/theme/backdropMix";
import { usePackImage } from "@/services/themePack";
import { useAppTheme } from "@/theme/useAppTheme";
import { useScreenBackground } from "@/services/screenBackground";

/**
 * Arrière-plan vivant : fond crème, halos pastel qui dérivent lentement et
 * changent de teinte selon la console ou le jeu. Quand un jeu est sélectionné,
 * son fond (ou sa jaquette, très floutée) remplit l'écran en fondu, avec un
 * lent mouvement de caméra et une légère parallaxe à la souris.
 */
/**
 * Halo de couleur flouté du décor. Changement de teinte (console, jeu, heure) : la nouvelle couleur
 * se fond par-dessus l'ancienne (opacité, animation du navigateur), au lieu d'animer la couleur
 * image par image, ce qui repeignait et refloutait ces très grandes surfaces sur le fil principal
 * pendant 1,1 s à chaque changement d'écran.
 */
function Halo({ className, color, opacity }: { className: string; color: string; opacity: number }) {
  const [layers, setLayers] = useState(() => [{ color, id: 0 }]);
  const top = layers[layers.length - 1];
  if (top.color !== color) setLayers([...layers.slice(-1), { color, id: top.id + 1 }]);
  useEffect(() => {
    if (layers.length < 2) return;
    const t = window.setTimeout(() => setLayers((l) => l.slice(-1)), 1150);
    return () => window.clearTimeout(t);
  }, [layers]);
  return (
    <div className={className} style={{ opacity, transition: "opacity 1.1s cubic-bezier(0.22, 1, 0.36, 1)" }}>
      {layers.map((l, i) => (
        <div key={l.id} className={`absolute inset-0 rounded-full ${i > 0 ? "ibox-halo-in" : ""}`} style={{ backgroundColor: l.color }} />
      ))}
    </div>
  );
}

export function Backdrop({ home = false }: { home?: boolean }) {
  const homeKind = useAppTheme().home;
  const padHome = homeKind === "pad";
  const xmb = homeKind === "xmb";
  const packImage = usePackImage("background");
  const packBackground = home && padHome ? packImage : undefined;
  const platform = useShell((s) => s.ambientPlatform);
  const tint = useShell((s) => s.ambientTint);
  const game = useShell((s) => s.ambientGame);
  // deux écrans (docs/ANDROID.md §43) : chaque écran montre le fond choisi pour lui (ou pour les
  // deux), le même rendu en haut et en bas ; plus de jeu tiré tout seul en fond de l'accueil
  const { side, background: homeSetting, own } = useScreenBackground();
  const twoScreenHome = home && side !== null;
  const stage = useShell((s) => s.ambientStage);
  const dark = useIsDark();
  // fond immobile si les animations sont réduites ou si l'utilisateur le préfère
  // (deux lignes : un hook derrière `||` n'est plus appelé quand le mouvement réduit s'allume, et React plante)
  const animated = useSettings((s) => s.animatedBackground !== false);
  const reduced = useReducedMotion() || !animated;
  // accueil, une collection choisie : son image de fond passe devant le fond de l'accueil (§43.24)
  const collectionArt = useShell((s) => (home ? s.ambientArt : null));
  // La nuit, les halos se font plus discrets pour garder un fond reposant
  const k = dark ? 0.45 : 1;

  // Teintes du jeu sélectionné (palette de sa jaquette)
  const [gameTint, setGameTint] = useState<[string, string] | null>(null);
  useEffect(() => {
    let alive = true;
    if (!game) {
      setGameTint(null);
      return;
    }
    const t = setTimeout(() => void getPalette(game).then((p) => alive && setGameTint([p[1], p[0]])), SETTLE_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [game]);

  const globalStyle = useSettings((s) => s.backgroundStyle ?? "ambient");
  const globalImage = useSettings((s) => s.customBackground);
  // « au hasard » (ou jamais choisi) : le jeu tiré s'affiche dans la case « Ma collection » ;
  // le fond de l'écran garde alors l'ambiance habituelle
  // vague dynamique du thème PS3 : dessinée par `XmbBackdrop`, sans effet dans les autres thèmes
  const wave = homeSetting?.type === "preset" ? presetById(homeSetting.id)?.wave : undefined;
  const homeImage = homeSetting?.type === "random" || wave !== undefined ? null : homeSetting;
  const onHome = home && !!homeImage;
  const bgStyle = onHome ? "image" : globalStyle;
  const custom = onHome ? homeImage : globalImage;
  const preset = onHome && homeImage?.type === "preset" ? presetById(homeImage.id) : undefined;
  // netteté choisie pour l'image de fond de l'accueil (fenêtre « Fond de l'accueil »)
  const homeBlur = homeBlurPx(useSettings((s) => s.homeBackgroundBlur));
  const customGame = useShellGame(bgStyle === "image" && custom?.type === "game" ? custom.gameId : null);
  const customPlatformHero = usePlatformArt(bgStyle === "image" && custom?.type === "platform" ? custom.platformId : "", "platform_hero");
  const wallpaper = useWallpaperUrl(
    bgStyle === "image" && custom?.type === "file" ? custom.stamp : null,
    onHome ? "home_wallpaper_read" : "wallpaper_read",
    onHome && own && side ? side : undefined,
  );
  const fixedImage = bgStyle === "image" ? (wallpaper ?? customPlatformHero) : null;
  // thème PS3 : la croix et les fiches partagent la même image (`xmbLayer`), posée une seule fois : ouvrir
  // un jeu la rend nette sans la recharger ni la déplacer
  const xmbGame = useXmb((s) => s.game);
  const sheetId = useNav((s) => { const r = s.stack[s.stack.length - 1]; return r?.name === "game" ? r.gameId : null; });
  const onSheet = xmb && !home && sheetId !== null && bgStyle === "ambient";
  const sheetGame = xmbGame?.id === sheetId ? xmbGame : stage && game?.id === sheetId ? game : null;
  const shownGame = bgStyle === "calm" || ((onSheet || (xmb && home) || twoScreenHome) && bgStyle === "ambient") ? null : bgStyle === "image" ? customGame : game;
  const layer = useBackdropLayer(shownGame);
  // croix : lu une fois le défilement posé (tenir la direction n'en charge pas un par ligne)
  const xmbLayer = useBackdropLayer(xmb && home ? xmbGame : onSheet ? sheetGame : null, home ? 240 : SETTLE_MS);
  // une image en fond (fond choisi, motif, illustration ou jaquette d'un jeu) : rien par-dessus,
  // ni bulles ni trame de points ; ces décors ne restent que sur le fond de couleurs
  const plain = !xmb && !packBackground && !preset && !fixedImage && !(shownGame && layer);

  // sans console ni jeu : le ciel suit l'heure (matin pêche, jour ciel, soir lavande, nuit bleu profond)
  const sky = useSkyOfTheDay();
  const a = gameTint?.[0] ?? tint?.[0] ?? platform?.theme.primary ?? sky[0];
  const b = gameTint?.[1] ?? tint?.[1] ?? (platform ? platform.theme.soft : sky[1]);
  const c = platform ? platform.theme.primary : sky[2];

  // Parallaxe douce : l'image suit un peu le pointeur. Transition CSS de transformation (carte
  // graphique), relancée au plus une fois par image : le ressort de motion réécrivait la
  // transformation de tout le décor à chaque image sur le fil principal, pendant les transitions
  const parallax = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = parallax.current;
    if (reduced || !el) return;
    let frame = 0;
    let x = 0;
    let y = 0;
    const apply = () => {
      frame = 0;
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    };
    const onMove = (e: PointerEvent) => {
      x = (e.clientX / window.innerWidth - 0.5) * -18;
      y = (e.clientY / window.innerHeight - 0.5) * -12;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
      el.style.transform = "";
    };
  }, [reduced]);

  // Paramètres › Apparence › Visibilité des fonds : dose de l'image face au voile crème
  const level = backdropLevel(useSettings((s) => s.backdropVisibility));

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden bg-cream">
      {/* décor de couleurs de la palette choisie */}
      <div className="absolute inset-0" style={{ background: "var(--ibox-backdrop, none)" }} />
      <Halo className="ibox-drift-a absolute -top-[22vh] -left-[12vw] h-[70vh] w-[60vw] rounded-full blur-[90px]" color={a} opacity={0.32 * k} />
      <Halo className="ibox-drift-b absolute -right-[10vw] -bottom-[25vh] h-[75vh] w-[55vw] rounded-full blur-[100px]" color={b} opacity={0.4 * k} />
      <Halo className="ibox-drift-c absolute top-[30vh] left-[38vw] h-[40vh] w-[30vw] rounded-full blur-[110px]" color={c} opacity={0.18 * k} />
      {/* thème PS3 : la vague ; un fond choisi passe par-dessus */}
      {xmb && <XmbBackdrop home={home} reduced={reduced} wave={wave} />}
      {/* fond du pack (accueil en icônes) : tout l'écran, barres comprises ; un fond choisi passe par-dessus */}
      {packBackground && <img src={packBackground} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />}

      <AnimatePresence initial={false}>
        {preset && !collectionArt && <PresetBackdrop key={`preset|${preset.id}`} preset={preset} reduced={reduced} dark={dark} level={level} slow={xmb} />}
      </AnimatePresence>

      <div ref={parallax} className="absolute -inset-[3%] transition-transform duration-[1200ms] ease-[cubic-bezier(0.22,1,0.36,1)]">
        <AnimatePresence initial={false}>
          {collectionArt ? (
            <GameBackdrop slow={xmb} key={`c|${collectionArt}`} src={collectionArt} hero stage={false} dark={dark} reduced={reduced} soft={home} level={level} blurPx={onHome ? homeBlur : undefined} />
          ) : preset ? null : fixedImage ? (
            <GameBackdrop slow={xmb} key={`p|${fixedImage}`} src={fixedImage} hero stage={stage || onHome} dark={dark} reduced={reduced} vivid={onHome} soft={home} level={level} blurPx={onHome ? homeBlur : undefined} />
          ) : (
            shownGame && layer && <GameBackdrop slow={xmb} ambient={bgStyle !== "image"} key={layer.key} src={layer.src} hero={layer.hero} stage={stage} dark={dark} reduced={reduced} soft={home} level={level} blurPx={onHome && layer.hero ? homeBlur : undefined} />
          )}
        </AnimatePresence>
      </div>

      {/* thème PS3 : l'illustration du jeu se fond dans la vague ou le fond choisi ; sur sa fiche, sa version
          nette se révèle au même endroit */}
      <div className="ibox-xmb-scene absolute inset-0" data-sheet={onSheet ? "" : undefined} style={{ "--sheet": backdropOpacity("sheet", level, dark) } as CSSProperties}>
      <AnimatePresence initial={false}>
        {xmbLayer && (
          <motion.div
            key={xmbLayer.key}
            className="absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            // l'ancienne ne s'efface qu'une fois la nouvelle posée par-dessus
            exit={{ opacity: 0, transition: { duration: reduced ? 0 : 1, delay: reduced ? 0 : 0.35, ease: EASE.inOut } }}
            transition={{ duration: reduced ? 0 : 1.2, ease: EASE.inOut }}
          >
            <img src={xmbLayer.src} alt="" draggable={false} data-cover={xmbLayer.hero ? undefined : ""} className="ibox-xmb-picture" />
            {xmbLayer.hero && <img src={xmbLayer.src} alt="" draggable={false} className="ibox-xmb-sharp" />}
          </motion.div>
        )}
      </AnimatePresence>
      </div>

      {/* fond de couleurs seul : petites formes et trame de points très légère ; retirées (et plus
          animées) dès qu'une image fait le fond */}
      <AnimatePresence initial={false}>
        {plain && (
          <motion.div key="decor" className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : 0.7, ease: EASE.out }}>
            <AmbientShapes />
            <div className="absolute inset-0 bg-[radial-gradient(var(--ibox-dots)_1px,transparent_1.2px)] [background-size:28px_28px] [mask-image:linear-gradient(to_bottom,black,transparent_75%)]" />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Teintes du fond selon l'heure de la journée, mises à jour toutes les 10 minutes. */
function useSkyOfTheDay(): [string, string, string] {
  const [h, setH] = useState(() => new Date().getHours());
  useEffect(() => {
    const id = window.setInterval(() => setH(new Date().getHours()), 10 * 60 * 1000);
    return () => window.clearInterval(id);
  }, []);
  if (h >= 6 && h < 11) return ["#F6C9A8", "#F9E1C8", "#F2B8C6"]; // matin
  if (h >= 11 && h < 17) return ["#8CCDF1", "#B9A6E8", "#F5C4AC"]; // jour
  if (h >= 17 && h < 21) return ["#C3A6E8", "#F2B8C6", "#F6C9A8"]; // soir
  return ["#7F95D9", "#A79BE0", "#6FA6C9"]; // nuit
}

/** Jeu choisi comme fond fixe (Paramètres › Thèmes et fonds). */
function useShellGame(id: string | null): Game | null {
  return useLibrary((l) => (id ? (l.realGames.find((g) => g.id === id) ?? null) : null));
}

/** Attente avant de changer de fond : on ne charge pas un fond par jaquette survolée. */
const SETTLE_MS = 90;

interface Layer {
  key: string;
  src: string;
  hero: boolean;
}

/**
 * Fond du jeu sélectionné : son illustration large, sinon sa jaquette. L'image
 * est lue et décodée **avant** d'être montrée, pour un vrai fondu enchaîné avec
 * l'ancienne (qui reste affichée jusque-là) ; changement seulement quand la
 * sélection se pose.
 */
function useBackdropLayer(game: Game | null, settle = SETTLE_MS): Layer | null {
  const [layer, setLayer] = useState<Layer | null>(null);
  const made = useRef<string[]>([]);
  // changer d'attente (accueil, fiche) ne relit pas l'image déjà montrée
  const wait = useRef(settle);
  wait.current = settle;
  useEffect(() => {
    // plus de jeu en fond : son image est oubliée, sinon elle réapparaît à l'ouverture du jeu
    // suivant, le temps que la sienne soit lue
    if (!game) return setLayer(null);
    let alive = true;
    const t = setTimeout(async () => {
      let src: string | null = null;
      let hero = false;
      const ref = (game.media ?? []).find((m) => m.kind === "hero" && m.slot === 0);
      if (ref && game.dbId !== undefined && isTauri()) {
        try {
          src = URL.createObjectURL(new Blob([await metadataApi.read(game.dbId, "hero", 0)]));
          made.current.push(src);
          hero = true;
        } catch {
          src = null;
        }
      }
      if (!src) src = await getArtUrl(game, "front").catch(() => null);
      if (!src || !alive) return;
      const img = new Image();
      img.src = src;
      await img.decode().catch(() => undefined);
      if (!alive) return;
      setLayer({ key: `${game.id}|${ref?.addedAt ?? ""}`, src, hero });
      // libère les anciennes images, une fois leur fondu terminé
      const old = made.current.filter((u) => u !== src);
      made.current = made.current.filter((u) => u === src);
      setTimeout(() => old.forEach((u) => URL.revokeObjectURL(u)), 2000);
    }, wait.current);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [game]);
  return game ? layer : null;
}

/** Image d'ambiance d'un jeu (déjà décodée). */
/** Motif iBox de l'accueil : plein écran, qui glisse doucement. */
function PresetBackdrop({ preset, reduced, dark, level, slow = false }: { preset: HomePreset; reduced: boolean; dark: boolean; level: number; /** fondu plus long (thème PS3) */ slow?: boolean }) {
  return (
    <motion.div
      className="absolute inset-0"
      initial={{ opacity: 0 }}
      // motif clair la nuit : nettement atténué pour ne pas éblouir
      animate={{ opacity: backdropOpacity("pattern", level, false) * (dark && !preset.dark ? 0.6 : 1) }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduced ? 0 : slow ? 1.4 : 0.8, ease: slow ? EASE.inOut : EASE.out }}
    >
      <div
        className={`absolute inset-0 ${preset.drift && !preset.pattern && !reduced ? "ibox-pattern-drift" : ""}`}
        style={{ background: preset.background, backgroundSize: preset.pattern ? undefined : preset.size }}
      />
      {preset.pattern && (
        <div
          className={`absolute inset-0 ${preset.drift && !reduced ? "ibox-pattern-drift" : ""}`}
          style={{ backgroundImage: preset.pattern, backgroundSize: preset.size, backgroundRepeat: "repeat" }}
        />
      )}
    </motion.div>
  );
}

function GameBackdrop({ slow = false, ambient = false, src, hero, stage, dark, reduced, level, vivid = false, soft = false, blurPx }: { /** fondu plus long (thème PS3) */ slow?: boolean; /** jeu mis en avant, pas un fond choisi : un thème peut le cacher */ ambient?: boolean; src: string; hero: boolean; stage: boolean; dark: boolean; reduced: boolean; level: number; vivid?: boolean; soft?: boolean; /** flou imposé (netteté choisie pour l'accueil) */ blurPx?: number }) {
  // Fond large : net sur la fiche, adouci ailleurs. Jaquette : simple halo coloré.
  // Fond choisi pour l'accueil : bien visible, presque sans voile.
  // accueil : le grand fond n'est qu'à peine adouci, pour qu'on en profite derrière les cases
  const blur = blurPx ?? (hero ? (soft ? 2 : stage ? 0 : 10) : 60);
  // fiche d'un jeu : l'illustration est le décor, bien visible sous le verre (réglage « Visibilité des fonds »)
  const opacity = backdropOpacity(vivid ? "fixed" : hero ? (stage ? "sheet" : "ambient") : "cover", level, dark);
  // mode performance : l'image est adoucie une fois (bitmap réduit, saturation comprise) au lieu
  // d'un filtre de flou recalculé à chaque image du mouvement de caméra ; à défaut, le filtre reste
  const lite = usePerformanceMode() && blur > 0;
  const softened = useSoftenedImage(lite ? src : null, blur, 1.15);
  const baked = lite && typeof softened === "string";

  return (
    <motion.div data-ambient-game={ambient ? "" : undefined}
      className="absolute inset-0"
      initial={{ opacity: 0 }}
      animate={{ opacity }}
      // fondu enchaîné : l'image suivante se pose par-dessus, celle-ci ne s'efface qu'ensuite
      // (les deux en même temps assombrissaient l'écran au milieu du fondu)
      // (attente courte : en parcourant vite la bibliothèque, les images floues ne s'empilent pas).
      // Sortie lente et douce : au retour d'une fiche, son image s'efface pendant que l'écran
      // précédent revient, au lieu de disparaître d'un coup
      exit={{ opacity: 0, transition: { duration: reduced ? 0 : slow ? 1 : 0.85, delay: reduced ? 0 : slow ? 0.35 : 0.08, ease: EASE.inOut } }}
      transition={{ duration: reduced ? 0 : slow ? 1.2 : 0.65, ease: slow ? EASE.inOut : EASE.out }}
    >
      <div className="h-full w-full" style={{ transform: hero ? (blur ? "scale(1.04)" : undefined) : "scale(1.25)" }}>
        {(!lite || softened !== undefined) && <img
          src={baked ? softened : src}
          alt=""
          draggable={false}
          className={`h-full w-full object-cover ${reduced ? "" : "ibox-kenburns"}`}
          style={{
            // même filtre des deux côtés (flou 0 au lieu d'aucun) : le passage net ↔ flou (fiche, retour)
            // se fond au lieu de sauter
            filter: baked ? undefined : `blur(${blur}px) saturate(${blur ? 1.15 : 1.05})`,
            transition: reduced ? undefined : "filter 700ms cubic-bezier(0.22, 1, 0.36, 1)",
            maskImage: vivid
              ? "linear-gradient(to bottom, black 0%, black 70%, rgba(0,0,0,0.55) 100%)"
              : hero && stage
              ? // fiche : l'illustration couvre tout l'écran, à peine fondue tout en bas
                "linear-gradient(to bottom, black 0%, black 62%, rgba(0,0,0,0.4) 100%)"
              : hero
              ? "linear-gradient(to bottom, black 0%, black 35%, transparent 92%)"
              : "radial-gradient(ellipse at 60% 40%, black 0%, transparent 75%)",
          }}
        />}
      </div>
    </motion.div>
  );
}
