import { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { getPlatform } from "@/domain/platforms";
import { consoleInfo } from "@/domain/platformCatalog";
import { useNav } from "@/app/navigation";
import { useLibrary } from "@/services/library";
import { androidEmulatorsApi, onAndroidResumed, useAndroidEmulators, type AndroidEmulatorUpdate, type AndroidGameChoice, type AndroidPlatformDetail } from "@/services/androidEmulators";
import { sound } from "@/services/sound";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import { input } from "@/input/InputController";
import { AndroidBiosPanel, RetroArchCoreHint } from "./AndroidBiosPanel";
import { humanError } from "@/services/humanError";

interface Row {
  platform: string;
  installed: number;
  effective: string | null;
  preferred: boolean;
}

/**
 * Paramètres › Consoles sur Android (docs/ANDROID.md §17) : pour chaque console, l'émulateur
 * utilisé (choisi par vous ou par iBox), à changer à la manette ou au toucher ; ce qui manque
 * renvoie à la fiche de la console dans iBox Platforms (installation, BIOS).
 */
export function AndroidConsolesPanel() {
  const games = useLibrary((s) => s.realGames);
  const go = useNav((s) => s.go);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(() => {
    androidEmulatorsApi
      .all()
      .then((all) =>
        setRows(
          all
            .filter((p) => p.options.length > 0)
            .map((p) => ({
              platform: p.platform,
              installed: p.options.filter((o) => o.component).length,
              effective: p.options.find((o) => o.label === p.effective)?.name ?? null,
              preferred: !!p.preferred,
            })),
        ),
      )
      .catch((e: Error) => setError(e.message));
    void useAndroidEmulators.getState().load();
  }, []);
  useEffect(() => {
    load();
    let off: (() => void) | null = null;
    let stopped = false;
    void onAndroidResumed(load).then((f) => (stopped ? f() : (off = f)));
    return () => {
      stopped = true;
      off?.();
    };
  }, [load]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of games) m.set(g.platformId, (m.get(g.platformId) ?? 0) + 1);
    return m;
  }, [games]);

  if (error) return <p className="rounded-lg bg-peach-soft px-4 py-3 text-[0.9rem] font-bold text-peach-deep">{error}</p>;
  if (!rows) return <p className="text-[0.92rem] font-semibold text-ink-soft">Recherche des émulateurs installés…</p>;

  const known = rows.filter((r) => getPlatform(r.platform));
  // consoles qui ont des jeux, ou un émulateur choisi par l'utilisateur ; les autres sous « Autres consoles »
  const used = known.filter((r) => (counts.get(r.platform) ?? 0) > 0 || r.preferred);
  const rest = known.filter((r) => !used.includes(r));

  const card = (r: Row, i: number) => {
    const p = getPlatform(r.platform)!;
    const n = counts.get(r.platform) ?? 0;
    return (
      <motion.div
        key={r.platform}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: Math.min(i, 10) * 0.03 }}
        className="flex flex-col gap-3 rounded-2xl bg-cream-deep/60 p-4"
      >
        <div className="flex items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl text-white" style={{ background: p.theme.primary }}>
            <PlatformGlyph glyph={p.glyph} size={22} strokeWidth={2.6} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-[1.1rem] font-semibold text-ink">{p.name}</p>
            <p className="text-[0.8rem] font-bold text-ink-soft">{n > 0 ? `${n} jeu${n > 1 ? "x" : ""}` : "Aucun jeu pour l'instant"}</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-xl bg-white/60 px-3 py-2.5">
          <Icon name="gamepad" className="shrink-0 text-accent-text" />
          <div className="min-w-0 flex-1">
            <p className="text-[0.7rem] font-extrabold text-ink-soft">{r.preferred ? "Émulateur, choisi par vous" : "Émulateur, choisi par iBox"}</p>
            {r.effective ? (
              <p data-no-i18n className="truncate font-bold text-ink">
                {r.effective}
              </p>
            ) : (
              <p className="truncate font-bold text-peach-deep">Aucun émulateur installé</p>
            )}
          </div>
          {r.installed > 0 ? (
            <Button onClick={() => setChoosing(r.platform)}>Changer</Button>
          ) : (
            consoleInfo(r.platform) && (
              <Button icon="download" onClick={() => go({ name: "platform", platformId: r.platform })}>
                Installer
              </Button>
            )
          )}
        </div>
      </motion.div>
    );
  };

  return (
    <div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(21rem,1fr))] gap-3" data-nav-group="android-consoles">
        {used.map((r, i) => card(r, i))}
        {showAll && rest.map((r, i) => card(r, used.length + i))}
      </div>
      {rest.length > 0 && (
        <div className="mt-3">
          <Button icon={showAll ? "minus" : "plus"} onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Masquer les autres consoles" : `Autres consoles (${rest.length})`}
          </Button>
        </div>
      )}
      <AndroidEmulatorUpdates />
      {choosing && (
        <AndroidEmulatorChooser
          platform={choosing}
          onClose={() => setChoosing(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}

/**
 * Mises à jour des émulateurs suivis sur GitHub (à la manière d'Obtainium) : vérifiées à la
 * demande, proposées avec le fichier APK ou la page des versions. Android demande toujours
 * l'accord du joueur pour installer.
 */
function AndroidEmulatorUpdates() {
  const [list, setList] = useState<AndroidEmulatorUpdate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      setList(await androidEmulatorsApi.updates());
      sound.play("select");
    } catch (e) {
      setError(humanError(e));
    } finally {
      setBusy(false);
    }
  };

  const fresh = list?.filter((u) => u.newer) ?? [];
  return (
    <section className="mt-6 flex flex-col gap-3 rounded-2xl bg-cream-deep/60 p-4" data-nav-group="android-emulator-updates">
      <div className="flex flex-wrap items-center gap-3">
        <Icon name="download" className="shrink-0 text-accent-text" />
        <div className="min-w-0 flex-1">
          <p className="font-display text-[1.1rem] font-semibold text-ink">Mises à jour des émulateurs</p>
          <p className="text-[0.82rem] font-semibold text-ink-soft">
            {list === null
              ? "iBox compare vos émulateurs à leur dernière version publiée sur GitHub."
              : fresh.length > 0
                ? fresh.length > 1
                  ? `${fresh.length} mises à jour disponibles`
                  : "1 mise à jour disponible"
                : list.length > 0
                  ? "Vos émulateurs suivis sont à jour."
                  : "Aucun émulateur installé n'est suivi sur GitHub (ceux du Play Store se mettent à jour par le Play Store)."}
          </p>
        </div>
        <Button icon="sync" disabled={busy} onClick={() => void check()}>
          {busy ? "Vérification…" : list ? "Vérifier à nouveau" : "Vérifier"}
        </Button>
      </div>
      {error && <p className="rounded-lg bg-peach-soft px-4 py-2 text-[0.88rem] font-bold text-peach-deep">{error}</p>}
      {list?.map((u) => (
        <div key={u.package} className="flex flex-wrap items-center gap-3 rounded-xl bg-white/60 px-3 py-2.5">
          <Icon name={u.newer ? "update" : u.error ? "alert" : "check"} className={u.newer ? "text-accent-text" : u.error ? "text-peach-deep" : "text-mint-deep"} />
          <div className="min-w-0 flex-1">
            <p data-no-i18n className="truncate font-bold text-ink">
              {u.name}
            </p>
            <p className="text-[0.8rem] font-semibold text-ink-soft">
              {u.error ?? `Installée : ${u.installed ?? "inconnue"} · publiée : ${u.latest ?? "inconnue"}`}
            </p>
          </div>
          {(u.newer || u.newer === null) && !u.error && (
            <Button icon="download" variant={u.newer ? "primary" : undefined} onClick={() => void androidEmulatorsApi.open(u.apk ?? u.page).catch((e) => setError(humanError(e)))}>
              {u.apk ? "Télécharger" : "Voir les versions"}
            </Button>
          )}
        </div>
      ))}
      {fresh.length > 0 && (
        <p className="text-[0.8rem] font-semibold text-ink-soft">Android demande votre accord avant d'installer. Une application installée depuis le Play Store se met à jour par le Play Store.</p>
      )}
    </section>
  );
}

/**
 * Émulateur par défaut d'une console : installés, choix automatique, BIOS, renvoi vers Platforms.
 * Avec `game` : émulateur de ce jeu seulement (fiche du jeu), « celui de la console » par défaut.
 */
export function AndroidEmulatorChooser({ platform, game, onClose, onChanged }: { platform: string; game?: { id: number; title: string }; onClose: () => void; onChanged: () => void }) {
  const go = useNav((s) => s.go);
  const [detail, setDetail] = useState<AndroidPlatformDetail | null>(null);
  const [own, setOwn] = useState<AndroidGameChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const p = getPlatform(platform);
  const name = p?.shortName ?? platform;
  const gameId = game?.id;

  const reload = useCallback(() => {
    androidEmulatorsApi.platform(platform).then(setDetail, (e: Error) => setError(e.message));
    if (gameId !== undefined) androidEmulatorsApi.game(gameId).then(setOwn, (e: Error) => setError(e.message));
  }, [platform, gameId]);
  useEffect(reload, [reload]);
  // la liste arrive après l'ouverture : le focus va sur l'option active
  useEffect(() => {
    if (detail) requestAnimationFrame(() => input.focusInitial());
  }, [detail]);

  const choose = async (label: string | null) => {
    try {
      await (gameId !== undefined ? androidEmulatorsApi.gameChoose(gameId, label) : androidEmulatorsApi.choose(platform, label));
      sound.play("select");
      reload();
      onChanged();
    } catch (e) {
      setError(humanError(e));
    }
  };

  // émulateurs autonomes d'abord, puis les cœurs de RetroArch (ordre d'ES-DE dans chaque groupe)
  const installed = [...(detail?.options.filter((o) => o.component) ?? [])].sort((a, b) => Number(b.standalone) - Number(a.standalone));
  const missing = new Set(detail?.options.filter((o) => !o.component).map((o) => o.emulator) ?? []);
  // choix en cours : celui du jeu (fiche du jeu) ou celui de la console
  const preferred = game ? (own?.preferred ?? null) : (detail?.preferred ?? null);
  const effective = game ? (own?.effective ?? null) : (detail?.effective ?? null);
  const current = detail?.options.find((o) => o.label === effective) ?? null;
  const consoleName = detail?.options.find((o) => o.label === own?.console)?.name ?? null;

  return (
    <Modal title={game ? "Émulateur de ce jeu" : `Émulateur ${name}`} subtitle={game ? game.title : current ? current.name : undefined} onClose={onClose} width="44rem">
      {error && <p className="mb-3 rounded-lg bg-peach-soft px-4 py-2 text-[0.88rem] font-bold text-peach-deep">{error}</p>}
      {!detail || (game && !own) ? (
        <p className="text-[0.92rem] font-semibold text-ink-soft">Recherche des émulateurs installés…</p>
      ) : (
        <div className="flex max-h-[62vh] flex-col gap-4 overflow-y-auto pr-1">
          <div data-nav-group={`android-choose-${platform}`} className="flex flex-col gap-2">
            <button
              data-focusable
              data-autofocus={!preferred || undefined}
              onClick={() => void choose(null)}
              className="ibox-focusable flex items-center gap-3 rounded-xl bg-white/70 px-4 py-3 text-left ring-1 ring-ink/6 [--ring-radius:var(--radius-lg)]"
            >
              <Icon name={preferred ? "sparkle" : "check"} className={preferred ? "text-ink-faint" : "text-mint-deep"} />
              {game ? (
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-ink">Celui de la console</span>
                  <span className="block text-[0.82rem] font-semibold text-ink-soft">{consoleName ? `Aujourd'hui : ${consoleName}` : "Le même que les autres jeux de cette console."}</span>
                </span>
              ) : (
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-ink">Automatique</span>
                  <span className="block text-[0.82rem] font-semibold text-ink-soft">iBox prend l'émulateur autonome installé, RetroArch en dernier.</span>
                </span>
              )}
            </button>
            {installed.map((o) => {
              const active = !!preferred && o.label === effective;
              return (
                <button
                  key={o.label}
                  data-focusable
                  data-autofocus={active || undefined}
                  onClick={() => void choose(o.label)}
                  className="ibox-focusable flex flex-col gap-0.5 rounded-xl bg-white/70 px-4 py-3 text-left ring-1 ring-ink/6 [--ring-radius:var(--radius-lg)]"
                >
                  <span className="flex items-center gap-3">
                    <Icon name={active ? "check" : "gamepad"} className={active ? "text-mint-deep" : "text-ink-faint"} />
                    <span data-no-i18n className="min-w-0 flex-1 truncate font-bold text-ink">
                      {o.name}
                    </span>
                    <span className="text-[0.78rem] font-bold text-ink-soft">{o.standalone ? "autonome" : "cœur RetroArch"}</span>
                  </span>
                  {o.core &&
                    (active ? (
                      <RetroArchCoreHint core={o.core} label={o.label} ready={o.coreReady} />
                    ) : (
                      <span data-no-i18n className="pl-9 font-mono text-[0.74rem] text-ink-faint">
                        {o.core}
                      </span>
                    ))}
                </button>
              );
            })}
          </div>
          <AndroidBiosPanel detail={detail} consoleName={name} onChanged={reload} />
          {consoleInfo(platform) && (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[0.88rem] font-semibold text-ink-soft">{`${missing.size} autre${missing.size > 1 ? "s" : ""} émulateur${missing.size > 1 ? "s" : ""} pour cette console`}</span>
              <Button
                icon="download"
                onClick={() => {
                  onClose();
                  go({ name: "platform", platformId: platform });
                }}
              >
                Installer dans iBox Platforms
              </Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
