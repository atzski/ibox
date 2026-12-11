import { useEffect, useRef, useState } from "react";
import { Popover } from "@/components/ui/Popover";
import { Button } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { useLauncher } from "@/services/launcher";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";
import { androidEmulatorsApi, type AndroidGameChoice, type AndroidOptionDetail } from "@/services/androidEmulators";
import { companionInstalled, dualApi, useDualMatch, useDualProjects, type Companion, type DualMatch } from "@/services/dualProjects";
import type { Game } from "@/domain/types";

/**
 * Pastille « 2 écrans » de la fiche (docs/ANDROID.md §52) : un jeu qui a un projet 2 écrans vérifié
 * utilisable sur cet appareil. Thor : compagnon Eden Duo (Switch) ou émulateur qui sort le second
 * écran ; PC avec deux moniteurs : GamePad Wii U sur le second (DS et 3DS : « Écrans », à côté).
 */
export function DualScreenKey({ game }: { game: Game }) {
  const load = useDualProjects((s) => s.load);
  const loaded = useDualProjects((s) => !!s.overview);
  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);
  const match = useDualMatch(game);
  if (!match || game.dbId === undefined) return null;
  // DS et 3DS sur PC : la pastille « Écrans » (disposition) propose déjà le second écran
  if (match.kind === "native" && match.where === "pc" && match.entry.platform !== "wiiu") return null;
  return <Key game={game} gameId={game.dbId} match={match} />;
}

type Step = { icon: IconName; label: string; sub?: string; done: boolean };

function Key({ game, gameId, match }: { game: Game; gameId: number; match: DualMatch }) {
  const pill = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const overview = useDualProjects((s) => s.overview);
  const phase = useLauncher((s) => s.phase);
  const [choice, setChoice] = useState<AndroidGameChoice | null>(null);
  const [detail, setDetail] = useState<AndroidOptionDetail | null>(null);
  const [variant, setVariant] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const layouts = useSettings((s) => s.screenLayouts);

  const android = match.kind === "companion" || match.where === "android";
  const emulatorKey = match.kind === "companion" ? match.source.emulator : match.entry.android;
  useEffect(() => {
    if (!android) return;
    let alive = true;
    void androidEmulatorsApi.game(gameId).then((c) => alive && setChoice(c), () => undefined);
    void androidEmulatorsApi.platform(game.platformId).then(
      (p) => alive && setDetail(p.options.find((o) => o.emulator === emulatorKey) ?? null),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [android, gameId, game.platformId, emulatorKey, phase === "idle", open]);

  // ---------------------------------------------------------------- PC : GamePad Wii U
  if (!android) {
    const on = layouts?.[String(gameId)] === "two";
    return (
      <button
        type="button"
        data-focusable
        aria-pressed={on}
        title="GamePad sur le second écran"
        onClick={() => {
          sound.play("toggle");
          const s = useSettings.getState();
          s.set("screenLayouts", { ...(s.screenLayouts ?? {}), [String(gameId)]: on ? "single" : "two" });
        }}
        className="ibox-focusable ibox-key flex h-10 items-center gap-2 rounded-full! px-3.5 text-[0.86rem] font-bold text-ink [--ring-radius:999px]"
      >
        <Icon name="tv" size="1.05em" />
        <span>GamePad</span>
        <Icon name={on ? "check" : "plus"} size="0.95em" className={on ? "text-[var(--tone-green-ink)]" : "text-ink-soft"} />
      </button>
    );
  }

  // ---------------------------------------------------------------- Thor
  const effectiveKey = choice?.options.find((o) => o.label === choice.effective)?.emulator;
  const installedEmu = !!detail?.component;
  const companions: Companion[] = match.kind === "companion" ? match.companions : [];
  const c = companions[Math.min(variant, companions.length - 1)];
  const downloaded = !!c && !!overview?.downloaded.includes(c.file);
  const installed = companionInstalled(overview, game.serial);
  const usesIt = effectiveKey === emulatorKey;

  const steps: Step[] = [
    { icon: "gamepad", label: match.kind === "companion" ? "Eden Duo" : match.entry.project, sub: installedEmu ? (usesIt ? undefined : "pas choisi pour ce jeu") : "à installer", done: installedEmu && usesIt },
  ];
  if (c) {
    if (c.gameVersion) steps.push({ icon: "disc", label: `Jeu en ${c.gameVersion}`, done: true });
    steps.push({ icon: "download", label: "Compagnon", sub: installed ? `v${c.version}` : downloaded ? "dans Download/iBox/Compagnons" : `${Math.max(1, Math.round(c.size / 1e5) / 10)} Mo`, done: installed });
  }
  const ready = steps.every((s) => s.done);
  const project = match.kind === "companion" ? match.source : match.entry;
  const repo = match.kind === "companion" ? match.source.repo : match.entry.repo;

  const run = async (f: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await f();
    } catch (e) {
      sound.play("error");
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const openPage = (url: string) => run(() => androidEmulatorsApi.open(url));
  const install = () => {
    const src = match.kind === "native" ? null : detail?.sources.find((s) => s.kind === "obtainium") ?? detail?.sources.find((s) => s.kind === "github");
    void openPage(src?.url ?? `https://github.com/${match.kind === "companion" ? match.source.emulatorRepo : match.entry.repo}/releases`);
  };
  const choose = () =>
    run(async () => {
      const label = choice?.options.find((o) => o.emulator === emulatorKey)?.label;
      if (!label) throw new Error("Émulateur introuvable.");
      await androidEmulatorsApi.gameChoose(gameId, label);
      setChoice(await androidEmulatorsApi.game(gameId));
      sound.play("select");
    });
  const download = () =>
    run(async () => {
      await dualApi.download(c!.file);
      await useDualProjects.getState().load();
      sound.play("select");
    });
  const openEmu = () =>
    run(async () => {
      await dualApi.openEmulator();
      setOpened(true);
    });
  const mark = (value: boolean) =>
    run(async () => {
      await dualApi.mark(c!.titleId, value ? `${c!.name}-${c!.version}` : null);
      await useDualProjects.getState().load();
      sound.play(value ? "select" : "back");
    });

  // prochaine action, une seule à la fois
  let next: { icon: IconName; label: string; act: () => void } | null = null;
  if (!installedEmu) next = { icon: "download", label: "Installer", act: install };
  else if (!usesIt) next = { icon: "gamepad", label: "Jouer avec", act: () => void choose() };
  else if (c && !installed && !downloaded) next = { icon: "download", label: "Télécharger", act: () => void download() };
  else if (c && !installed && !opened) next = { icon: "open", label: "Ouvrir Eden Duo", act: () => void openEmu() };
  else if (c && !installed) next = { icon: "check", label: "C'est installé", act: () => void mark(true) };

  return (
    <section aria-label="2 écrans" className="min-w-0">
      <button
        ref={pill}
        type="button"
        data-focusable
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          sound.play("open");
          setOpen(true);
        }}
        className="ibox-focusable ibox-key flex h-10 max-w-full items-center gap-2 rounded-full! px-3.5 text-[0.86rem] font-bold text-ink [--ring-radius:999px]"
      >
        <Icon name="tv" size="1.05em" />
        <span>2 écrans</span>
        <Icon name={ready ? "check" : "chevronRight"} size="0.95em" className={ready ? "text-[var(--tone-green-ink)]" : "text-ink-soft"} />
      </button>
      {open && (
        <Popover anchor={pill} title="2 écrans" width="24rem" onClose={() => { setOpen(false); setError(null); }}>
          <div className="flex flex-col gap-2">
            {companions.length > 1 && (
              <div className="flex flex-wrap gap-1.5" data-nav-group="dual-variants">
                {companions.map((v, i) => (
                  <button
                    key={v.file}
                    type="button"
                    data-focusable
                    aria-pressed={i === variant}
                    onClick={() => setVariant(i)}
                    className={`ibox-focusable ibox-chip rounded-full px-3 py-1 text-[0.78rem] font-bold [--ring-radius:999px] ${i === variant ? "ring-2 ring-[var(--ibox-ink)]" : ""}`}
                  >
                    {v.name.replace(/([a-z])([A-Z])/g, "$1 $2")}
                  </button>
                ))}
              </div>
            )}
            <ul className="flex flex-col gap-1.5">
              {steps.map((s) => (
                <li key={s.label} className="flex items-center gap-2.5 rounded-xl bg-white/80 px-3 py-2 ring-1 ring-[var(--ibox-line)]">
                  <Icon name={s.icon} size="1.05em" className="shrink-0 text-ink-soft" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[0.86rem] font-extrabold text-ink">{s.label}</span>
                    {s.sub && <span className="block truncate text-[0.74rem] font-semibold text-ink-soft">{s.sub}</span>}
                  </span>
                  <span className={`grid size-6 shrink-0 place-items-center rounded-full ${s.done ? "bg-[var(--tone-green)] text-[var(--tone-green-on,#fff)]" : "bg-[var(--ibox-line)] text-ink-soft"}`}>
                    <Icon name={s.done ? "check" : "minus"} size="0.8em" />
                  </span>
                </li>
              ))}
            </ul>
            {opened && !installed && c && (
              <p className="flex items-center gap-1.5 text-[0.76rem] font-bold text-ink-soft">
                <Icon name="manual" size="1em" className="shrink-0" />
                {"Appui long sur le jeu › Add-ons › Install › Dual screen mods › Download/iBox/Compagnons"}
              </p>
            )}
            {error && <p role="alert" className="text-[0.8rem] font-bold text-[var(--tone-red-ink)]">{error}</p>}
            <div className="flex flex-wrap items-center gap-2 [&>button]:!h-9 [&>button]:!px-3.5 [&>button]:!text-[0.85rem]">
              {next && (
                <Button tone="orange" icon={next.icon} disabled={busy} onClick={next.act}>
                  {next.label}
                </Button>
              )}
              {installed && (
                <Button variant="ghost" icon="x" disabled={busy} onClick={() => void mark(false)}>
                  Retirer
                </Button>
              )}
              <Button variant="ghost" tone="blue" icon="globe" disabled={busy} onClick={() => void openPage(`https://github.com/${repo}`)}>
                Projet
              </Button>
            </div>
            <p className="text-[0.7rem] font-semibold text-ink-soft">{`${project.author} · ${project.license}`}</p>
          </div>
        </Popover>
      )}
    </section>
  );
}

/**
 * Repère « 2 » posé sur Jouer (fiche du haut) : le jeu a un projet 2 écrans prêt sur cet appareil
 * (compagnon marqué installé, ou émulateur qui sort le second écran). Le détail est dans la fiche du bas.
 */
export function DualPlayMark({ game }: { game: Pick<Game, "platformId" | "serial"> }) {
  const load = useDualProjects((s) => s.load);
  const overview = useDualProjects((s) => s.overview);
  useEffect(() => {
    if (!overview) void load();
  }, [overview, load]);
  const match = useDualMatch(game);
  if (!match) return null;
  if (match.kind === "companion" && !companionInstalled(overview, game.serial)) return null;
  return (
    <span
      role="img"
      aria-label="2 écrans"
      title="2 écrans"
      className="pointer-events-none absolute -right-1.5 -top-1.5 z-10 grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-[11px] font-bold leading-none text-on-accent shadow"
    >
      2
    </span>
  );
}
