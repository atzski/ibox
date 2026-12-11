import { motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ConsoleInfo } from "@/domain/platformCatalog";
import { useNav } from "@/app/navigation";
import { useScreenChrome } from "@/app/shellState";
import { SPRING } from "@/motion/tokens";
import { useBack, useTab } from "@/input/useInput";
import { sound } from "@/services/sound";
import { usePlatform } from "@/services/platform";
import { packageOf, useEmulators, type ConsoleStatus } from "@/services/emulators";
import { androidEmulatorsApi, onAndroidResumed, type AndroidPlatformDetail, type AndroidSource } from "@/services/androidEmulators";
import { AmbienceHalo } from "./ConsoleStage";
import { ConsoleShelf } from "./ConsoleShelf";
import { StatusPill } from "./StatusPill";
import { hasNextgenBlocks } from "./NextgenSections";
import { PLATFORM_FILTERS, platformsButtons, stepButtons, toggleFilter, usePlatformsSplit } from "./platformsSplit";
import type { PlatformsButton } from "@/components/second/model";

type Hand = "top" | "tools" | "bottom";

/** Ordre de préférence des sources Android pour « Installer » : Android confirme toujours. */
const SOURCE_ORDER: AndroidSource["kind"][] = ["play", "obtainium", "github", "site", "search"];

/**
 * iBox Platforms sur deux écrans, accueil en bas (docs/ANDROID.md §54). L'écran du haut montre les
 * consoles en grand, l'écran du bas la frise puis les infos de la console choisie
 * (`second/BottomPlatforms.tsx`). Tout l'état vit ici et part en bas (`usePlatformsSplit`) ; la
 * manette reste en haut, la croix « passe » en bas (fil de lumière du côté de la charnière).
 *
 * Un seul écran : `PlatformsScreen` garde sa galerie, rien ne change.
 */
export function SplitPlatforms({
  list,
  active,
  reduced,
  counts,
  filter,
  setFilter,
  status,
  select,
  step,
}: {
  list: ConsoleInfo[];
  active: ConsoleInfo | undefined;
  reduced: boolean;
  counts: Map<string, number>;
  filter: number;
  setFilter: (i: number) => void;
  status: (c: ConsoleInfo) => ConsoleStatus;
  select: (c: ConsoleInfo) => void;
  step: (d: number) => void;
}) {
  const go = useNav((s) => s.go);
  const [detail, setDetail] = useState(false);
  const [hand, setHand] = useState<Hand>("top");
  const [focus, setFocus] = useState(0);
  const capture = useRef<HTMLDivElement>(null);
  const install = useInstall(active, detail, active ? status(active) : "setup");
  const count = active ? (counts.get(active.id) ?? 0) : 0;
  const buttons = useMemo(() => platformsButtons({ ask: install.ask, count: active?.support === "full" ? count : 0 }), [install.ask, count, active?.support]);

  useScreenChrome({
    title: "iBox Platforms",
    hints: detail
      ? [{ keys: ["↑", "↓"], label: "Écran" }, { keys: ["Entrée"], label: "Valider" }, { keys: ["Échap"], label: "Frise" }]
      : [{ keys: ["←", "→"], label: "Parcourir" }, { keys: ["Entrée"], label: "Infos" }, { keys: ["Échap"], label: "Retour" }],
  });

  const openDetail = useCallback(() => {
    if (!active) return;
    sound.play("select");
    setDetail(true);
    setHand("bottom");
    setFocus(0);
  }, [active]);
  const closeDetail = useCallback(() => {
    sound.play("back");
    setDetail(false);
    setHand("top");
  }, []);

  const press = useCallback(
    (b: PlatformsButton) => {
      if (!active) return;
      if (b === "no") return closeDetail();
      sound.play("select");
      if (b === "yes") return install.run();
      if (b === "collection") return go({ name: "library", platformId: active.id });
      go({ name: "platform", platformId: active.id });
    },
    [active, closeDetail, go, install],
  );

  // la croix revient toujours sur un bouton qui existe (installation finie : Oui et Non partent)
  const at = Math.min(focus, buttons.length - 1);

  // l'état part en bas
  useEffect(() => {
    usePlatformsSplit.setState({
      state: active
        ? {
            ids: list.map((c) => c.id),
            active: active.id,
            detail,
            hand,
            filter,
            focus: hand === "tools" ? focus : at,
            count,
            status: status(active),
            emulator: install.emulator,
            ask: install.ask,
            progress: install.progress,
            buttons,
          }
        : null,
    });
  });
  useEffect(() => () => usePlatformsSplit.setState({ state: null, run: null }), []);

  // touchers de l'écran du bas
  const run = useRef<(cmd: Parameters<NonNullable<ReturnType<typeof usePlatformsSplit.getState>["run"]>>[0]) => void>(() => undefined);
  run.current = (cmd) => {
    switch (cmd.action) {
      case "select": {
        const c = list.find((x) => x.id === cmd.id);
        if (!c) return;
        if (c.id === active?.id && !detail) return openDetail();
        select(c);
        if (detail) setHand("bottom");
        return;
      }
      case "press":
        setHand("bottom");
        setFocus(Math.max(0, buttons.indexOf(cmd.button)));
        return press(cmd.button);
      case "filter":
        sound.play("toggle");
        setFilter(toggleFilter(filter, cmd.index));
        setFocus(cmd.index);
        return;
      case "back":
        return closeDetail();
    }
  };
  useEffect(() => {
    usePlatformsSplit.setState({ run: (cmd) => run.current(cmd) });
  }, []);

  // la croix reste sur la zone de capture (elle ne quitte jamais l'écran du haut)
  useEffect(() => {
    const el = capture.current;
    if (el && document.activeElement !== el && !document.querySelector('[aria-modal="true"]')) el.focus({ preventScroll: true });
  });

  useBack(() => {
    if (detail) {
      closeDetail();
      return true;
    }
    if (hand === "tools") {
      setHand("top");
      sound.play("back");
      return true;
    }
    return false;
  });
  // LB / RB : console précédente ou suivante (six d'un coup sur la frise)
  useTab((d) => step(detail ? d : d * 6));

  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    let used = true;
    if (!detail && hand === "top") {
      if (k === "ArrowLeft" || k === "ArrowRight") step(k === "ArrowLeft" ? -1 : 1);
      else if (k === "PageUp" || k === "PageDown") step(k === "PageUp" ? -6 : 6);
      else if (k === "Home" || k === "End") step(k === "Home" ? -list.length : list.length);
      else if (k === "Enter") openDetail();
      else if (k === "ArrowDown") {
        setHand("tools");
        setFocus(filter);
        sound.play("move");
      } else if (k !== "ArrowUp") used = false;
    } else if (hand === "tools") {
      if (k === "ArrowLeft" || k === "ArrowRight") {
        const next = Math.min(PLATFORM_FILTERS.length - 1, Math.max(0, focus + (k === "ArrowLeft" ? -1 : 1)));
        if (next !== focus) sound.play("move");
        setFocus(next);
      } else if (k === "Enter") {
        sound.play("toggle");
        setFilter(toggleFilter(filter, focus));
      } else if (k === "ArrowUp") {
        setHand("top");
        sound.play("move");
      } else if (k !== "ArrowDown") used = false;
    } else if (hand === "top") {
      // infos ouvertes, croix sur la console : ← → changent de console sans fermer les infos
      if (k === "ArrowLeft" || k === "ArrowRight") step(k === "ArrowLeft" ? -1 : 1);
      else if (k === "ArrowDown" || k === "Enter") {
        setHand("bottom");
        setFocus(0);
        sound.play("move");
      } else if (k !== "ArrowUp") used = false;
    } else {
      if (k === "ArrowLeft" || k === "ArrowRight" || k === "ArrowUp" || k === "ArrowDown") {
        const next = stepButtons(buttons, at, k === "ArrowLeft" ? "left" : k === "ArrowRight" ? "right" : k === "ArrowUp" ? "up" : "down");
        if (next === null) setHand("top");
        else if (next !== at) setFocus(next);
        if (next !== at) sound.play("move");
      } else if (k === "Enter") press(buttons[at]);
      else used = false;
    }
    if (used) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const accent = active?.ambience.accent ?? "#fff";

  return (
    <div className="relative isolate -mx-[var(--stage-inset)] flex h-full flex-col overflow-hidden px-[var(--stage-inset)]">
      {active && <AmbienceHalo info={active} center="50% 46%" intensity={detail ? 1.25 : 1} />}
      {/* la croix : une zone sans dessin qui reçoit les touches de la manette et du clavier */}
      <div
        ref={capture}
        tabIndex={-1}
        data-focusable
        data-autofocus
        data-nav-capture="xy"
        aria-label={active ? `${active.name}, iBox Platforms` : "iBox Platforms"}
        onKeyDown={onKey}
        className="pointer-events-none absolute inset-0 outline-none"
      />

      {active ? (
        <>
          <motion.div
            className="relative min-h-0 flex-1"
            initial={false}
            animate={detail ? { scale: 1.18, y: "6%" } : { scale: 1, y: "0%" }}
            transition={reduced ? { duration: 0.15 } : SPRING.gentle}
            style={{ transformOrigin: "50% 70%" }}
          >
            <div className="absolute inset-x-0 top-[2%] bottom-0">
              <ConsoleShelf
                list={list}
                activeId={active.id}
                reduced={reduced}
                solo={detail}
                onSelect={(c) => {
                  select(c);
                  setHand(detail ? "bottom" : "top");
                }}
                onOpen={() => (detail ? setHand("bottom") : openDetail())}
              />
            </div>
          </motion.div>
          <motion.div
            className="relative flex shrink-0 flex-col items-center pt-1 pb-7 text-center"
            initial={false}
            animate={{ y: detail ? 6 : 0 }}
            transition={reduced ? { duration: 0.15 } : SPRING.gentle}
          >
            <h1 data-no-i18n className="font-display text-[length:clamp(2rem,calc(3.6*var(--vu)),3.2rem)] leading-none font-semibold text-ink">
              {active.name}
            </h1>
            {/* l'état est dans les infos du bas quand elles sont ouvertes : pas en double */}
            <motion.div className="mt-3" initial={false} animate={{ opacity: detail ? 0 : 1 }} transition={{ duration: 0.2 }}>
              <StatusPill status={status(active)} />
            </motion.div>
          </motion.div>
        </>
      ) : (
        <div className="grid flex-1 place-items-center text-center">
          <div>
            <div className="font-display text-[1.6rem] font-semibold text-ink">Aucune console ne correspond</div>
            <p className="mt-1 font-semibold text-ink-soft">Essayez un autre filtre.</p>
          </div>
        </div>
      )}

      {/* main de la manette : un fil de lumière du côté de la charnière */}
      <HandLine on={hand === "top"} color={accent} side="bottom" />
    </div>
  );
}

/** Fil de lumière sur le bord de l'écran qui a la croix (deux écrans, §54). */
export function HandLine({ on, color, side }: { on: boolean; color: string; side: "top" | "bottom" }) {
  return (
    <motion.div
      aria-hidden
      initial={false}
      animate={{ opacity: on ? 1 : 0, scaleX: on ? 1 : 0.4 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      style={{ background: `linear-gradient(90deg, transparent, ${color}, transparent)`, [side]: 0 }}
      className="pointer-events-none absolute right-[12%] left-[12%] z-30 h-[3px] rounded-full"
    />
  );
}

/**
 * Émulateur de la console et installation proposée. Android : émulateurs de la table d'ES-DE
 * (`android_platform`), « Oui » ouvre la source de l'émulateur conseillé (Play Store d'abord),
 * Android demande la confirmation. Ailleurs : paquet recommandé d'iBox Platforms.
 */
function useInstall(info: ConsoleInfo | undefined, detail: boolean, status: ConsoleStatus) {
  const android = usePlatform((p) => !!p.android);
  const overview = useEmulators((s) => s.overview);
  const progressOf = useEmulators((s) => (info?.recommended ? s.progress[info.recommended] : undefined));
  const installPkg = useEmulators((s) => s.install);
  const [detailOf, setDetailOf] = useState<AndroidPlatformDetail | null>(null);
  const id = info?.id;

  const reload = useCallback(() => {
    if (!android || !id || id === "pc" || hasNextgenBlocks(id)) return;
    androidEmulatorsApi.platform(id).then(setDetailOf, () => setDetailOf(null));
  }, [android, id]);
  useEffect(() => {
    if (!detail) return;
    reload();
    // retour du Play Store : ce qui est installé a pu changer
    let off: (() => void) | null = null;
    let stopped = false;
    void onAndroidResumed(reload).then((f) => (stopped ? f() : (off = f)));
    return () => {
      stopped = true;
      off?.();
    };
  }, [detail, reload]);

  if (!info || info.id === "pc") return { emulator: null, ask: false, progress: null, run: () => undefined };

  if (android) {
    const d = detailOf?.platform === info.id ? detailOf : null;
    if (!d || hasNextgenBlocks(info.id)) return { emulator: null, ask: false, progress: null, run: () => undefined };
    const opts = d.options;
    const current = opts.find((o) => o.label === d.effective) ?? opts.find((o) => o.component) ?? null;
    const missing = opts.find((o) => !o.component && o.sources.length > 0) ?? null;
    const name = (o: { emulator: string; name: string }) => (o.emulator === "RETROARCH" ? "RetroArch" : o.name);
    const ask = !current && !!missing;
    const source = missing ? [...missing.sources].sort((a, b) => SOURCE_ORDER.indexOf(a.kind) - SOURCE_ORDER.indexOf(b.kind))[0] : null;
    return {
      emulator: current ? name(current) : missing ? name(missing) : null,
      ask,
      progress: null,
      run: () => {
        if (source) androidEmulatorsApi.open(source.url).catch((e) => {
          sound.play("error");
          console.warn("iBox Platforms : source de l'émulateur", e);
        });
      },
    };
  }

  const rec = packageOf(overview, info.recommended);
  const ask = status === "not-installed" && !!rec && !rec.requires;
  const progress = status === "installing" && progressOf?.total ? Math.min(1, progressOf.received / progressOf.total) : status === "installing" ? 0 : null;
  return {
    emulator: rec?.name ?? null,
    ask,
    progress,
    run: () => {
      if (rec) void installPkg(rec.id);
    },
  };
}
