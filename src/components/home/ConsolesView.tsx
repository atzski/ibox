/**
 * Onglet Consoles de l'accueil : les marques en haut, un grand carrousel de consoles en logos,
 * et une ambiance de console derrière (l'illustration de la console choisie, adoucie).
 * Au changement de marque, les consoles partent d'un côté et les nouvelles arrivent de l'autre.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useLibrary, countByPlatform } from "@/services/library";
import { useNav } from "@/app/navigation";
import { useConsolesPlace } from "@/app/homeTab";
import { useReducedMotion } from "@/app/shellState";
import { sound } from "@/services/sound";
import { usePlatformArt } from "@/services/platformArt";
import { useImageInfo, trimStyle } from "@/art/imageTone";
import { CONSOLES, consoleInfo } from "@/domain/platformCatalog";
import { PLATFORMS, platformsByBrand } from "@/domain/platforms";
import type { Platform } from "@/domain/types";
import { platformOnDevice } from "@/services/capabilities";
import { usePerformanceMode } from "@/services/budget";
import { interfaceAsleep } from "@/services/attention";
import { Icon } from "@/components/ui/Icon";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { ArtworkPicker } from "@/components/assets/ArtworkPicker";
import "./platformsKey.css";
import { PlatformsLogo } from "./PlatformsLogo";

const CARD_SPRING = { type: "spring" as const, stiffness: 320, damping: 30, mass: 0.9 };
export function ConsolesView() {
  const games = useLibrary((s) => s.games);
  const go = useNav((s) => s.go);
  const reduced = useReducedMotion();
  const counts = useMemo(() => countByPlatform(games), [games]);
  // ordre fixe des marques ; dans une marque, les consoles de salon par année, puis les portables
  const brands = useMemo(() => platformsByBrand(PLATFORMS.filter((x) => platformOnDevice(x.id))), []);

  // marque et console choisies : gardées hors du composant, pour revenir au même endroit après
  // une console ouverte (la marque est retenue par son nom : l'ordre change au chargement)
  const brandName = useConsolesPlace((s) => s.brand);
  const setBrandName = useConsolesPlace((s) => s.setBrand);
  const picked = useConsolesPlace((s) => s.picked);
  const setPickedAt = useConsolesPlace((s) => s.setPicked);
  // au départ : la première marque (dans l'ordre fixe) qui a des jeux
  const firstWithGames = brands.findIndex((b) => b.list.some((p) => (counts.get(p.id) ?? 0) > 0));
  const brand = Math.max(0, brandName ? brands.findIndex((b) => b.name === brandName) : firstWithGames);
  const [dir, setDir] = useState(1);
  const [logos, setLogos] = useState(false);
  const [picking, setPicking] = useState<Platform | null>(null);
  const current = brands[brand];
  const index = Math.min(picked[current?.name ?? ""] ?? 0, (current?.list.length ?? 1) - 1);
  const selected = current?.list[index];

  const chooseBrand = (i: number) => {
    if (i === brand || i < 0 || i >= brands.length) return;
    setDir(i > brand ? 1 : -1);
    setBrandName(brands[i].name);
    setFlash(brands[i].name);
    sound.play("tab");
  };
  // le nom de la marque passe en grand au changement, puis s'efface
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!flash) return;
    const t = window.setTimeout(() => setFlash(null), 1400);
    return () => window.clearTimeout(t);
  }, [flash]);

  // la console choisie reste au centre du carrousel
  const rail = useRef<HTMLDivElement>(null);
  // premier centrage (montage) : sans glisser
  const centred = useRef(false);
  const pick = (i: number) => {
    if (!current) return;
    const next = Math.max(0, Math.min(current.list.length - 1, i));
    if (next === index) return;
    sound.play("move");
    setPickedAt(current.name, next);
  };
  // la molette fait défiler les consoles, un cran pour une console (la souris seule ne bouge rien)
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const indexRef = useRef(index);
  indexRef.current = index;
  useEffect(() => {
    const el = rail.current;
    if (!el) return;
    // Un geste = des évènements à moins de 200 ms d'écart. Cran de molette (50 px et plus d'un coup) :
    // une console par cran, 120 ms au moins entre deux. Geste fin (pavé tactile, molette libre) : une
    // seule console par geste, après 60 px de course ; avant, un glissé et son inertie (une rafale
    // d'une seconde) faisaient défiler huit consoles d'un coup.
    let lastEvent = 0;
    let lastStep = 0;
    let acc = 0;
    let fine = false;
    let spent = false;
    const onWheel = (e: WheelEvent) => {
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
      const d = (Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * unit;
      if (!d) return;
      e.preventDefault();
      const now = performance.now();
      if (now - lastEvent > 200) { acc = 0; fine = false; spent = false; }
      lastEvent = now;
      if (Math.abs(d) < 50) fine = true;
      if (fine) {
        if (spent) return;
        acc += d;
        if (Math.abs(acc) < 60) return;
        spent = true;
      } else if (now - lastStep < 120) return;
      lastStep = now;
      pickRef.current(indexRef.current + Math.sign(fine ? acc : d));
    };
    // glisser au doigt (écran du Deck, d'une console portable) : le rail défile librement ; à l'arrêt,
    // la console la plus proche du centre est choisie et s'y pose (sinon le carrousel restait décentré)
    let touched = false;
    const onPointerDown = (e: PointerEvent) => { if (e.pointerType !== "mouse") touched = true; };
    const onScrollEnd = () => {
      if (!touched) return;
      touched = false;
      const mid = el.scrollLeft + el.clientWidth / 2;
      let best = -1;
      let gap = Infinity;
      el.querySelectorAll<HTMLElement>("[data-console]").forEach((c, i) => {
        let left = 0;
        for (let n: HTMLElement | null = c; n && n !== el; n = n.offsetParent as HTMLElement | null) left += n.offsetLeft;
        const g = Math.abs(left + c.offsetWidth / 2 - mid);
        if (g < gap) { gap = g; best = i; }
      });
      if (best < 0) return;
      if (best !== indexRef.current) pickRef.current(best);
      else centreRef.current(selectedRef.current, "smooth");
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("scrollend", onScrollEnd);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("scrollend", onScrollEnd);
    };
  }, []);
  const centre = (id: string | undefined, behavior: ScrollBehavior) => {
    const box = rail.current;
    const el = box?.querySelector<HTMLElement>(`[data-console="${id}"]`);
    if (!box || !el) return false;
    // position finale (sans les transformations des animations en cours) : offsetLeft jusqu'au rail
    let left = 0;
    for (let n: HTMLElement | null = el; n && n !== box; n = n.offsetParent as HTMLElement | null) left += n.offsetLeft;
    box.scrollTo({ left: left + el.offsetWidth / 2 - box.clientWidth / 2, behavior });
    return true;
  };
  const centreRef = useRef(centre);
  centreRef.current = centre;
  const selectedRef = useRef(selected?.id);
  selectedRef.current = selected?.id;
  // une autre console de la même marque : le carrousel glisse jusqu'à elle
  useEffect(() => {
    if (centre(selected?.id, reduced || !centred.current ? "auto" : "smooth")) centred.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, reduced]);
  // une autre marque : ses consoles sont posées d'un coup à leur place, avant d'entrer (voir RailMounted).
  // Au montage de l'onglet (retour d'une console), le rail n'a pas encore sa référence à ce moment :
  // c'est alors l'effet ci-dessus qui centre, d'un coup. Avant, le centrage était noté comme fait :
  // l'effet glissait doucement, le focus rendu l'interrompait, la console restait au bord de l'écran.
  const onRailMounted = () => {
    if (centreRef.current(selectedRef.current, "auto")) centred.current = true;
  };

  if (!current) return null;
  return (
    <div className="relative isolate px-[3rem] pt-6 pb-6 [--console-card-h:min(16.5rem,26vh)]">
      <Ambience platform={selected} />

      {/* au changement de marque, son nom passe en grand derrière les consoles et s'efface */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-[5.5rem] -z-10 h-[calc(min(calc(16*var(--vu)),13rem)*1.15)] overflow-hidden opacity-[0.1]">
        <AnimatePresence initial={false} custom={dir}>
          {flash && (
          <motion.div
            key={flash}
            custom={dir}
            // arrive du côté de la nouvelle marque ; repart doucement (fondu long, petite
            // dérive) : remplacé par une autre marque, il glisse de l'autre côté sans couper
            variants={{
              enter: (d: number) => (reduced ? { opacity: 0 } : { opacity: 0, x: d * 220, scale: 0.96 }),
              show: {
                opacity: 1, x: 0, scale: 1,
                transition: { x: { type: "spring", stiffness: 140, damping: 24 }, scale: { type: "spring", stiffness: 140, damping: 24 }, opacity: { duration: 0.5, ease: [0.22, 1, 0.36, 1] } },
              },
              leave: (d: number) => (reduced
                ? { opacity: 0, transition: { duration: 0.4 } }
                : { opacity: 0, x: d * -140, scale: 1.03, transition: { duration: 0.9, ease: [0.45, 0, 0.25, 1] } }),
            }}
            initial="enter"
            animate="show"
            exit="leave"
            className="absolute inset-x-0 top-0 text-center font-display text-[length:min(calc(16*var(--vu)),13rem)] leading-none font-bold whitespace-nowrap text-ink will-change-[transform,opacity]"
            data-no-i18n
          >
            {flash}
          </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* les marques (la pastille fraise glisse de l'une à l'autre) et, juste à côté, la touche des logos ;
          iBox Platforms a sa grande bannière sous la console choisie */}
      <div className="flex items-center gap-3">
        <div role="tablist" aria-label="Marques" data-nav-group="console-brands" className="flex flex-wrap gap-1.5 rounded-full bg-white/70 p-1.5">
          {brands.map((b, i) => (
            <button
              key={b.name}
              role="tab"
              aria-selected={i === brand}
              data-focusable
              data-no-i18n
              onClick={() => chooseBrand(i)}
              className={`ibox-focusable relative h-11 rounded-full px-5 font-display text-[1.05rem] font-semibold transition-colors duration-200 [--ring-radius:999px] ${i === brand ? "text-[var(--brand-on)]" : "text-ink-soft hover:text-ink"}`}
            >
              {i === brand && (
                <motion.span
                  layoutId="console-brand-pill"
                  transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 32 }}
                  className="absolute inset-0 -z-0 rounded-full bg-[var(--brand)] shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line),0_3px_0_var(--key-line)]"
                />
              )}
              <span className="relative">{b.name}</span>
            </button>
          ))}
        </div>
        <button
          data-focusable
          aria-pressed={logos}
          aria-label={logos ? "Terminé" : "Changer les logos"}
          title={logos ? "Terminé" : "Changer les logos"}
          onClick={() => { sound.play(logos ? "back" : "open"); setLogos((v) => !v); }}
          className="ibox-focusable ibox-key grid size-10 place-items-center rounded-full! [--ring-radius:999px]"
        >
          <Icon name={logos ? "check" : "edit"} size="1.05em" />
        </button>
      </div>

      {/* le carrousel : la console choisie en avant, les autres en retrait. Un conteneur qui défile
          rogne tout ce qui dépasse : la marge du bas laisse place à l'ombre de la console choisie
          (sinon une bande droite et claire restait sous elle), rendue à la mise en page (`-mb-12`) */}
      <div ref={rail} data-nav-group="console-rail" className="relative -mx-[calc(3rem+var(--stage-inset))] mt-6 -mb-12 overflow-x-auto overflow-y-visible pt-8 pb-20 no-scrollbar ibox-stage-bleed">
        {/* les consoles de l'ancienne marque partent d'abord (vite), puis les nouvelles entrent déjà
            centrées : les deux rangées ne se croisent jamais dans le même défilement */}
        <AnimatePresence mode="wait" initial={false} custom={dir}>
          <motion.div
            key={current.name}
            custom={dir}
            variants={{
              enter: {},
              show: { transition: { staggerChildren: reduced ? 0 : 0.045, delayChildren: 0.02 } },
              leave: {},
            }}
            initial="enter"
            animate="show"
            exit="leave"
            className="flex w-max items-center gap-7 px-[calc(50%-var(--console-card-h)*2/3)]"
          >
            <RailMounted onMount={onRailMounted} />
            {current.list.map((p, i) => (
              <motion.div
                key={p.id}
                custom={dir}
                variants={{
                  // les consoles arrivent en cascade du côté de la nouvelle marque, en se redressant
                  enter: (d: number) => (reduced ? { opacity: 0 } : { opacity: 0, x: d * 260, y: 30, rotate: d * 7, scale: 0.82 }),
                  show: { opacity: 1, x: 0, y: 0, rotate: 0, scale: 1, transition: { type: "spring", stiffness: 260, damping: 24, mass: 0.9 } },
                  // et repartent de l'autre côté, en basculant
                  leave: (d: number) => (reduced ? { opacity: 0, transition: { duration: 0.12 } } : { opacity: 0, x: d * -140, y: 14, rotate: d * -5, scale: 0.88, transition: { duration: 0.16, ease: [0.4, 0, 1, 1] } }),
                }}
                className="shrink-0"
              >
              <ConsoleCard
                key={p.id}
                platform={p}
                count={counts.get(p.id) ?? 0}
                active={i === index}
                editing={logos}
                onFocus={() => setPickedAt(current.name, i)}
                onOpen={() => (logos ? setPicking(p) : i !== index ? pick(i) : go({ name: "library", platformId: p.id }))}
              />
              </motion.div>
            ))}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* la console choisie, en grand sous le carrousel */}
      {/* fondu enchaîné : l'ancien nom s'efface pendant que le nouveau monte, à la même place */}
      <div className="grid">
      <AnimatePresence initial={false}>
        {selected && (
          <motion.div
            key={selected.id}
            initial={{ opacity: 0, y: reduced ? 0 : 10 }}
            animate={{ opacity: 1, y: 0 }}
            // l'ancien nom part vite, le nouveau arrive juste après : jamais deux noms lisibles l'un sur l'autre
            exit={{ opacity: 0, y: reduced ? 0 : -6, transition: { duration: 0.1, ease: [0.4, 0, 1, 1] } }}
            transition={{ duration: 0.26, delay: 0.08, ease: [0.2, 0, 0, 1] }}
            className="text-center [grid-area:1/1]"
          >
            <div className="font-display text-[1.6rem] font-semibold text-ink" data-no-i18n>{selected.name}</div>
            <div className="text-[0.95rem] font-bold text-ink-soft">
              <span className="tabular-nums" data-no-i18n>{selected.year}</span>
              <span aria-hidden className="mx-2 opacity-50">·</span>
              {(counts.get(selected.id) ?? 0) > 0 ? `${counts.get(selected.id)} jeu${(counts.get(selected.id) ?? 0) > 1 ? "x" : ""}` : "Aucun jeu"}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      </div>

      {!logos && <PlatformsBanner onOpen={() => go({ name: "platforms" })} />}

      {picking && <ArtworkPicker platform={picking} slot="platform_logo" onClose={() => setPicking(null)} />}
    </div>
  );
}

/** Prévient quand la rangée d'une marque vient d'être posée (avant la première image). */
function RailMounted({ onMount }: { onMount: () => void }) {
  useLayoutEffect(() => onMount(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Une console du carrousel : un grand bonbon à sa couleur, son logo au centre. */
function ConsoleCard({ platform, count, active, editing, onFocus, onOpen }: {
  platform: Platform; count: number; active: boolean; editing: boolean; onFocus: () => void; onOpen: () => void;
}) {
  const logo = usePlatformArt(platform.id, "platform_logo");
  const icon = usePlatformArt(platform.id, "platform_icon");
  // PC : pas de photo de tour dans le carrousel, son logo ou son nom suffisent
  const photo = platform.id === "pc" ? undefined : consoleInfo(platform.id)?.photo;
  // le ternissement est un filtre : animé, il repeint la carte à chaque image. Courbe brève, et
  // d'un coup en mode allégé (la taille et la hauteur, elles, restent un ressort)
  const lite = usePerformanceMode();
  const info = useImageInfo(logo ?? icon ?? null);
  const t = platform.theme;
  const visual = logo ?? icon ?? photo;
  // le fond suit le logo : clair derrière un logo foncé, foncé derrière un logo clair
  const background = info.tone === "light"
    ? `color-mix(in oklab, ${t.deep} 82%, #2a2429)`
    : info.tone === "dark" ? t.soft : `light-dark(${t.soft}, color-mix(in oklab, ${t.primary} 26%, #2a2429))`;
  return (
    <motion.button
      data-focusable
      data-console={platform.id}
      data-focus-id={`platform:${platform.id}`}
      // au clavier et à la manette, la console qui prend le focus passe au centre ; à la souris, rien ne bouge au survol
      onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) onFocus(); }}
      onClick={() => { if (active || editing) sound.play("select"); onOpen(); }}
      aria-label={`${platform.name}, ${count ? `${count} jeu${count > 1 ? "x" : ""}` : "aucun jeu"}`}
      initial={false}
      // en retrait : plus petites et ternies (jamais transparentes, le fond ne doit pas passer au travers)
      animate={{ scale: active ? 1.12 : 0.92, y: active ? -10 : 0, filter: active || editing ? "saturate(1) brightness(1)" : count ? "saturate(0.75) brightness(0.9)" : "saturate(0.3) brightness(0.8)" }}
      transition={{ ...CARD_SPRING, filter: lite ? { duration: 0 } : { duration: 0.28, ease: [0.22, 1, 0.36, 1] } }}
      className="ibox-focusable relative grid h-[var(--console-card-h)] w-[calc(var(--console-card-h)*4/3)] shrink-0 grid-rows-[minmax(0,1fr)] overflow-hidden place-items-center rounded-[2rem] p-8 [--ring-radius:2rem]"
      style={{
        background,
        boxShadow: active
          ? "inset 0 0 0 3px var(--key-line), 0 8px 0 var(--key-line), 0 30px 50px -20px rgba(43,31,36,0.6)"
          : "inset 0 -6px 0 color-mix(in srgb, var(--key-line) 12%, transparent), 0 5px 0 color-mix(in srgb, var(--key-line) 16%, transparent)",
      }}
    >
      {visual ? (
        <img
          src={visual}
          alt=""
          draggable={false}
          style={logo || icon ? trimStyle(info) : undefined}
          className={`max-h-full h-[62%] min-h-0 w-[82%] object-contain ${logo ? "drop-shadow-[0_3px_0_color-mix(in_srgb,var(--key-line)_18%,transparent)]" : ""}`}
        />
      ) : (
        <span className="flex flex-col items-center gap-2 text-ink">
          <PlatformGlyph glyph={platform.glyph} size={64} />
          <span className="font-display text-[1.2rem] font-semibold" data-no-i18n>{platform.shortName}</span>
        </span>
      )}
      {editing && (
        <span className="absolute right-4 bottom-4 grid size-10 place-items-center rounded-full bg-white text-ink shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line-soft),0_3px_0_var(--key-line)]">
          <Icon name="edit" size="1.15em" />
        </span>
      )}
    </motion.button>
  );
}

/**
 * Ambiance : un halo à la couleur de la console choisie derrière le carrousel, et sa grande
 * illustration (quand la galerie en a une) adoucie sous un voile ; tout change en fondu.
 */
function Ambience({ platform }: { platform?: Platform }) {
  const hero = usePlatformArt(platform?.id ?? "", "platform_hero");
  const color = platform?.theme.primary ?? "var(--brand)";
  // le fondu du halo repeint toute sa largeur à chaque image (mesuré : ~40 % du temps du fil
  // principal quand on fait défiler les consoles, processeur bridé) : d'un coup en mode allégé
  const lite = usePerformanceMode();
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-24 -z-10 h-[40rem] overflow-hidden ibox-stage-fade-down">
      <AnimatePresence initial={false}>
        <motion.div
          key={platform?.id ?? "none"}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: lite ? 0 : 0.5 }}
          className="absolute inset-0"
        >
          {hero && <img src={hero} alt="" className="absolute inset-0 h-full w-full object-cover opacity-45" />}
          <div className="absolute inset-0" style={{ background: `radial-gradient(60% 55% at 50% 58%, color-mix(in srgb, ${color} 38%, transparent), transparent 70%)` }} />
        </motion.div>
      </AnimatePresence>
      {hero && <div className="absolute inset-0 bg-[color-mix(in_srgb,var(--ibox-cream)_50%,transparent)]" />}
    </div>
  );
}

/** Consoles montrées en éventail sur la bannière iBox Platforms : une par grande époque. */
const BANNER_CONSOLES = ["nes", "megadrive", "ps1", "n64", "gamecube", "ps2", "switch"];

/**
 * iBox Platforms, en grande bannière sous le carrousel : son logo, son nom et le nombre de consoles, un éventail
 * de consoles de toutes les époques et une touche « Explorer ». Elle garde le reflet de l'ancienne
 * touche (`usePlatformsJiggle`, sans secousse : une bannière large ne doit pas bouger).
 */
function PlatformsBanner({ onOpen }: { onOpen: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  usePlatformsJiggle(ref, false);
  const fan = useMemo(() => BANNER_CONSOLES.map((id) => CONSOLES.find((c) => c.id === id)).filter((c) => !!c), []);
  return (
    <button
      ref={ref}
      data-focusable
      data-focus-id="all-platforms"
      onClick={() => { sound.play("enter"); onOpen(); }}
      className="ibox-focusable ibox-platforms-key group relative mx-auto mt-8 flex w-full max-w-[56rem] items-center gap-5 rounded-[1.75rem] bg-[var(--brand)] py-3 pr-4 pl-3 text-left text-[var(--brand-on)] shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line),0_5px_0_var(--key-line)] transition-transform duration-200 ease-[var(--ease-spring)] hover:-translate-y-0.5 active:translate-y-0.5 [--ring-radius:1.75rem]"
    >
      <span className="ibox-platforms-key-logo grid size-16 shrink-0 place-items-center rounded-2xl bg-white/90">
        <PlatformsLogo className="size-12 transition-transform duration-500 ease-[var(--ease-spring)] group-hover:scale-110" />
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="font-display text-[1.45rem] font-semibold">iBox Platforms</span>
        <span className="mt-0.5 text-[0.95rem] font-bold opacity-85">{`${CONSOLES.length} consoles`}</span>
      </span>
      <span className="flex-1" />
      {/* éventail de consoles : elles se resserrent au repos, s'écartent au survol */}
      <span aria-hidden className="relative hidden h-14 w-[15rem] shrink-0 md:block">
        {fan.map((c, i) => (
          <img
            key={c.id}
            src={c.photo}
            alt=""
            draggable={false}
            loading="lazy"
            decoding="async"
            style={{ left: `${(i / (fan.length - 1)) * 78}%`, zIndex: i === Math.floor(fan.length / 2) ? 10 : 10 - Math.abs(i - Math.floor(fan.length / 2)) }}
            className="absolute top-1/2 h-12 w-16 -translate-y-1/2 object-contain drop-shadow-[0_3px_4px_rgba(0,0,0,0.25)] transition-transform duration-300 ease-[var(--ease-spring)] group-hover:-translate-y-[60%]"
          />
        ))}
      </span>
      <span className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-white/90 px-4 font-display text-[1rem] font-semibold text-[var(--brand)]">
        Explorer
        <Icon name="chevronRight" size="1.05em" className="transition-transform duration-200 group-hover:translate-x-0.5" />
      </span>
    </button>
  );
}

/**
 * « La gigotte » de la touche iBox Platforms : une petite secousse vive et souple toutes les 2 à
 * 4,5 s, au hasard (amplitude, sens et durée tirés à chaque fois), une fois sur trois avec le saut
 * du logo et un reflet. Rien au survol, au focus, en mouvement réduit, en mode allégé, ni quand
 * iBox n'est pas regardé. Au repos, aucune transformation (la touche reste nette).
 */
function usePlatformsJiggle(ref: React.RefObject<HTMLButtonElement | null>, shake = true) {
  const reduced = useReducedMotion();
  const lite = usePerformanceMode();
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced || lite) return;
    let timer = 0;
    let count = 0;
    const rand = (a: number, b: number) => a + Math.random() * (b - a);
    const quiet = () => document.hidden || interfaceAsleep() || el.matches(":hover, :focus-visible");
    const jiggle = () => {
      if (!quiet() && !shake) {
        // sans secousse : le reflet seul, de temps en temps
        if (++count % 3 === 0) {
          el.removeAttribute("data-shine");
          void el.offsetWidth;
          el.setAttribute("data-shine", "");
        }
      } else if (!quiet()) {
        const a = rand(1.6, 2.8) * (Math.random() < 0.5 ? -1 : 1);
        const lift = rand(1, 2.5);
        el.animate(
          [
            { rotate: "0deg", translate: "0 0" },
            { rotate: `${a}deg`, translate: `0 -${lift}px`, offset: 0.18 },
            { rotate: `${-a * 0.8}deg`, translate: "0 0", offset: 0.38 },
            { rotate: `${a * 0.5}deg`, translate: `0 -${lift / 2}px`, offset: 0.58 },
            { rotate: `${-a * 0.22}deg`, translate: "0 0", offset: 0.78 },
            { rotate: "0deg", translate: "0 0" },
          ],
          { duration: rand(420, 560), easing: "cubic-bezier(0.33, 0, 0.25, 1)" },
        );
        if (++count % 3 === 0) {
          el.removeAttribute("data-shine");
          void el.offsetWidth; // relance les animations CSS du reflet et du logo
          el.setAttribute("data-shine", "");
        }
      }
      timer = window.setTimeout(jiggle, rand(2000, 4500));
    };
    timer = window.setTimeout(jiggle, rand(900, 1800));
    return () => window.clearTimeout(timer);
  }, [ref, reduced, lite, shake]);
}
