import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { getPlatform } from "@/domain/platforms";
import { PressAPrompt, usePressA } from "@/components/shell/PressA";
import { androidApi, type StorageStatus } from "@/services/android";
import { androidEmulatorsApi, onAndroidResumed } from "@/services/androidEmulators";
import { openNotificationSettings, refreshNotifyStatus, requestNotifications, type NotifyStatus } from "@/services/androidNotify";
import { androidSetupApi, treePath, type SetupStatus, type TreePlan } from "@/services/androidSetup";
import { humanError } from "@/services/humanError";
import { isTauri } from "@/services/native";
import { useLibrary } from "@/services/library";
import { setSecondPrefs, secondScreenApi, useSecondPrefs, useSecondScreen } from "@/services/secondScreen";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";
import { Chip, ChoiceCard, Step } from "./wizardUi";

/**
 * Étapes de l'assistant propres à Android (docs/ANDROID.md §24) : écrans, boutons, autorisations,
 * écran d'accueil, consoles et émulateurs, dossiers d'iBox. Chacune se refait seule depuis
 * Paramètres › Système › Assistant de configuration.
 */

/** Relit `cb` au retour d'iBox au premier plan (page d'Android, Play Store, émulateur…). */
function useResumed(cb: () => void) {
  useEffect(() => {
    let off: (() => void) | null = null;
    let stopped = false;
    void onAndroidResumed(cb)
      .then((f) => (stopped ? f() : (off = f)))
      .catch(() => undefined);
    return () => {
      stopped = true;
      off?.();
    };
  }, [cb]);
}

/** Aperçu dans le navigateur : rien à demander à Android. */
function PreviewNote() {
  if (isTauri()) return null;
  return <p className="mt-3 rounded-lg bg-cream-deep px-4 py-2 text-[0.85rem] font-bold text-ink-soft">Aperçu : cette étape se règle dans iBox, sur la console.</p>;
}

function ErrorLine({ text }: { text: string | null }) {
  if (!text) return null;
  return <p className="mt-3 rounded-lg bg-peach-soft px-4 py-2 text-[0.88rem] font-bold text-peach-deep">{text}</p>;
}

// ——— Vos écrans ———

/** Deux écrans dessinés, celui qui porte le menu en couleur. */
function ScreensArt({ two, menu }: { two: boolean; menu?: "top" | "bottom" }) {
  return (
    <svg width="44" height="44" viewBox="0 0 64 64" aria-hidden className="opacity-90">
      <rect x="10" y={two ? 4 : 16} width="44" height="26" rx="5" fill="none" stroke="currentColor" strokeWidth="3" />
      {menu === "top" && <rect x="15" y="9" width="34" height="5" rx="2.5" fill="currentColor" />}
      {two && <rect x="14" y="36" width="36" height="24" rx="5" fill="none" stroke="currentColor" strokeWidth="3" />}
      {two && menu === "bottom" && (
        <>
          <rect x="19" y="41" width="26" height="5" rx="2.5" fill="currentColor" />
          <rect x="19" y="50" width="16" height="5" rx="2.5" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

export function ScreensStep() {
  const prefs = useSecondPrefs();
  const status = useSecondScreen((s) => s.status);
  useEffect(() => {
    void secondScreenApi.status().then((st) => useSecondScreen.setState({ status: st }), () => undefined);
  }, []);
  const found = status?.available ? status.displays.find((d) => d.target) : undefined;
  // l'accueil sur l'écran du bas (par défaut sur la Thor) ou du haut : le même réglage que
  // Paramètres › Affichage › Écran du bas et le menu rapide (`menuOnTop`, docs/ANDROID.md §34.4, §41)
  const bottom = prefs.menu === "nav" && !prefs.menuOnTop;
  return (
    <Step
      icon="tv"
      title="Vos écrans"
      lead={
        found
          ? `Second écran trouvé : ${found.name}. Choisissez comment iBox s'en sert.`
          : "Aucun second écran trouvé pour l'instant. Sur une console à deux écrans comme l'AYN Thor, iBox se sert de celui du bas dès qu'il est allumé."
      }
    >
      <p className="mb-2 text-[0.8rem] font-extrabold text-ink-soft">Nombre d'écrans</p>
      <div role="radiogroup" aria-label="Nombre d'écrans" data-nav-group="setup-screens" className="flex gap-3">
        <ChoiceCard selected={!prefs.enabled} onSelect={() => setSecondPrefs({ enabled: false })} title="Un écran" note="Tout iBox sur l'écran principal" art={<ScreensArt two={false} menu="top" />} />
        <ChoiceCard selected={prefs.enabled} onSelect={() => setSecondPrefs({ enabled: true })} title="Deux écrans" note="iBox se sert aussi de l'écran du bas" art={<ScreensArt two menu={bottom ? "bottom" : "top"} />} autofocus />
      </div>
      {prefs.enabled && (
        <>
          <p className="mt-3 mb-2 text-[0.8rem] font-extrabold text-ink-soft">Écran de l'accueil</p>
          <div role="radiogroup" aria-label="Écran de l'accueil" data-nav-group="setup-menu" className="flex gap-3">
            <ChoiceCard selected={bottom} onSelect={() => setSecondPrefs({ menu: "nav", menuOnTop: false })} title="Écran du bas" note="Onglets et accueil sur l'écran tactile du bas, les jeux et l'étagère en haut" art={<ScreensArt two menu="bottom" />} />
            <ChoiceCard selected={!bottom} onSelect={() => setSecondPrefs({ menu: "nav", menuOnTop: true })} title="Écran du haut" note="L'accueil en haut ; l'écran du bas montre la fiche du jeu choisi" art={<ScreensArt two menu="top" />} />
          </div>
        </>
      )}
      <p className="mt-4 text-[0.85rem] font-semibold text-ink-soft">Modifiable à tout moment : menu rapide (Start) ou Paramètres › Affichage › Écran d'accueil.</p>
    </Step>
  );
}

// ——— Vos boutons ———

/**
 * Un appui sur A suffit (docs/design/touches-manette.md §3.1) : iBox sait alors quel bouton valide,
 * même quand le réglage du fabricant (AYN, Retroid…) a échangé les codes des lettres. Demander
 * « A en bas ou à droite ? » ne suffisait pas : la position ne dit pas quel code le bouton envoie.
 */
export function ButtonsStep() {
  const { done, again } = usePressA(true);
  return (
    <Step icon="gamepad" title="Vos boutons" lead="A valide, B revient en arrière, partout dans iBox.">
      <div className="rounded-2xl bg-cream-deep/60 px-5 py-4">
        <PressAPrompt done={done} again={again} />
      </div>
      <p className="mt-4 text-[0.85rem] font-semibold text-ink-soft">Modifiable dans Paramètres › Manette.</p>
    </Step>
  );
}

// ——— Autorisations ———

function PermissionCard({ icon, title, why, state, action, onAction, optional }: { icon: IconName; title: string; why: string; state: boolean | null; action: string; onAction: () => void; optional?: boolean }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl bg-cream-deep/60 px-4 py-3.5">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/70 text-ink">
        <Icon name={icon} size={22} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-bold text-ink">{title}</p>
          {state === true ? <Chip tone="ok">Autorisé</Chip> : state === false ? <Chip tone={optional ? "muted" : "todo"}>{optional ? "Facultatif" : "À autoriser"}</Chip> : null}
        </div>
        <p className="text-[0.85rem] font-semibold text-ink-soft">{why}</p>
      </div>
      {state !== true && (
        <Button variant={optional ? "soft" : "primary"} onClick={onAction} disabled={state === null}>
          {action}
        </Button>
      )}
    </div>
  );
}

export function PermissionsStep() {
  const [storage, setStorage] = useState<StorageStatus | null>(null);
  const [notify, setNotify] = useState<NotifyStatus | null>(null);
  const [setup, setSetup] = useState<SetupStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!isTauri()) return;
    void androidApi.storage().then(setStorage, () => undefined);
    void refreshNotifyStatus().then((s) => s && setNotify(s));
    void androidSetupApi.status().then(setSetup, () => undefined);
  }, []);
  useEffect(load, [load]);
  useResumed(load);
  const run = (p: Promise<unknown>) => p.catch((e) => setError(humanError(e))).finally(load);
  return (
    <Step icon="lock" title="Autorisations" lead="Android demande votre accord pour certaines choses. Voici ce dont iBox a besoin, et pourquoi. Chaque page d'Android s'ouvre puis revient ici.">
      <div className="flex flex-col gap-3" data-nav-group="setup-permissions">
        <PermissionCard
          icon="folder"
          title="Accès aux fichiers"
          why="Lire vos jeux et vos BIOS sur la mémoire interne et la carte SD, créer les dossiers d'iBox. iBox ne modifie jamais vos jeux."
          state={storage ? storage.allFiles : null}
          action="Autoriser"
          onAction={() => void run(androidApi.requestStorage())}
        />
        <PermissionCard
          icon="megaphone"
          title="Notifications"
          why="Succès débloqués, messages d'amis et « Partie en cours » pendant que vous jouez, pour revenir à iBox d'un geste."
          state={notify ? notify.granted : null}
          action="Autoriser"
          optional
          onAction={() => void run(notify?.canAsk === false ? openNotificationSettings() : requestNotifications())}
        />
        <PermissionCard
          icon="update"
          title="Installer des applications"
          why="Installer les mises à jour d'iBox et les émulateurs téléchargés hors du Play Store. Android vous demande toujours de confirmer."
          state={setup ? setup.installApps : null}
          action="Autoriser"
          optional
          onAction={() => void run(androidSetupApi.requestInstall())}
        />
      </div>
      <PreviewNote />
      <ErrorLine text={error} />
    </Step>
  );
}

// ——— Écran d'accueil ———

export function HomeStep() {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    if (isTauri()) void androidSetupApi.status().then(setStatus, (e) => setError(humanError(e)));
  }, []);
  useEffect(load, [load]);
  useResumed(load);
  const run = (p: Promise<SetupStatus>) => {
    setError(null);
    void p.then(setStatus, (e) => setError(humanError(e)));
  };
  return (
    <Step icon="home" title="Écran d'accueil de la console" lead="iBox peut remplacer l'accueil d'Android : la console s'allume sur vos jeux et le bouton Accueil ramène toujours à iBox. Facultatif.">
      <div className="flex flex-col gap-3 rounded-2xl bg-cream-deep/60 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <Icon name="home" size={26} className="text-ink" />
          <p className="min-w-0 flex-1 font-bold text-ink">{status?.home ? "iBox est l'écran d'accueil" : "L'accueil d'Android est utilisé"}</p>
          {status && <Chip tone={status.home ? "ok" : "muted"}>{status.home ? "Activé" : "Facultatif"}</Chip>}
        </div>
        <div className="flex flex-wrap gap-2" data-nav-group="setup-home">
          {status?.home ? (
            <Button icon="gear" onClick={() => run(androidSetupApi.homeSettings())}>
              Changer dans Android
            </Button>
          ) : (
            <Button variant="primary" icon="home" disabled={!status} onClick={() => run(androidSetupApi.requestHome())}>
              Faire d'iBox l'écran d'accueil
            </Button>
          )}
        </div>
      </div>
      <ul className="mt-4 flex flex-col gap-1.5 text-[0.88rem] font-semibold text-ink-soft">
        <li>Vos applications Android restent dans iBox (console « Android » et case Applications).</li>
        <li>Pour revenir à l'accueil d'origine : Paramètres d'Android › Applications › Application d'accueil.</li>
      </ul>
      <PreviewNote />
      <ErrorLine text={error} />
    </Step>
  );
}

// ——— Consoles et émulateurs ———

interface ConsoleRow {
  platform: string;
  emulator: string | null;
}

export function ConsolesStep() {
  const chosen = useSettings((s) => s.setupConsoles);
  const [rows, setRows] = useState<ConsoleRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!isTauri()) return;
    androidEmulatorsApi
      .all()
      .then((all) => {
        const list = all
          .filter((p) => p.options.length > 0 && getPlatform(p.platform))
          .map((p) => ({ platform: p.platform, emulator: p.options.find((o) => o.label === p.effective)?.name ?? null }));
        setRows(list);
        // première fois : les consoles dont un émulateur est déjà installé
        if (!useSettings.getState().setupConsoles) useSettings.getState().set("setupConsoles", list.filter((r) => r.emulator).map((r) => r.platform));
      })
      .catch((e) => setError(humanError(e)));
  }, []);
  useEffect(load, [load]);
  useResumed(load);
  const selected = useMemo(() => new Set(chosen ?? []), [chosen]);
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    sound.play(next.has(id) ? "check" : "off");
    useSettings.getState().set("setupConsoles", [...next]);
  };
  const install = async (platform: string) => {
    setError(null);
    try {
      const detail = await androidEmulatorsApi.platform(platform);
      // l'émulateur autonome conseillé d'abord (ordre d'ES-DE), RetroArch sinon
      const missing = detail.options.filter((o) => !o.component && o.sources.length > 0);
      const pick = missing.find((o) => o.standalone) ?? missing[0];
      if (!pick) return setError("Aucune page d'installation connue pour cette console.");
      await androidEmulatorsApi.open(pick.sources[0].url);
    } catch (e) {
      setError(humanError(e));
    }
  };
  return (
    <Step icon="consoles" title="Vos consoles" lead="Cochez les consoles dont vous avez des jeux : iBox leur prépare un dossier et vous dit quel émulateur installer. Le Play Store ou la page de l'émulateur s'ouvre, puis revient ici.">
      {!rows && !error && isTauri() && <p className="text-[0.92rem] font-semibold text-ink-soft">Recherche des émulateurs installés…</p>}
      {rows && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-2" data-nav-group="setup-consoles">
          {rows.map((r) => {
            const p = getPlatform(r.platform)!;
            const on = selected.has(r.platform);
            return (
              <div key={r.platform} className={`flex items-center gap-2 rounded-2xl p-2 pr-3 ${on ? "bg-white shadow-[inset_0_0_0_2px_var(--brand)]" : "bg-cream-deep/60"}`}>
                <button
                  data-focusable
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => toggle(r.platform)}
                  className="ibox-focusable flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1 text-left [--ring-radius:0.8rem]"
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl text-white" style={{ background: p.theme.primary }}>
                    <PlatformGlyph glyph={p.glyph} size={20} strokeWidth={2.6} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-ink">{p.shortName ?? p.name}</span>
                    {r.emulator ? (
                      <span data-no-i18n className="block truncate text-[0.78rem] font-bold text-mint-deep">
                        {r.emulator}
                      </span>
                    ) : (
                      <span className="block truncate text-[0.78rem] font-bold text-ink-faint">Aucun émulateur</span>
                    )}
                  </span>
                  <span className={`grid size-6 shrink-0 place-items-center rounded-md ${on ? "bg-[var(--brand)] text-[var(--brand-on)]" : "bg-white/80"}`}>{on && <Icon name="check" size="0.9em" />}</span>
                </button>
                {on && !r.emulator && (
                  <Button icon="download" onClick={() => void install(r.platform)}>
                    Installer
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
      <PreviewNote />
      <ErrorLine text={error} />
      <p className="mt-4 text-[0.85rem] font-semibold text-ink-soft">Choix de l'émulateur et BIOS : Paramètres › Consoles, ou la fiche de la console dans iBox Platforms.</p>
    </Step>
  );
}

// ——— Dossiers d'iBox ———

const KIND_LABEL: Record<string, string> = { roms: "Jeux (Roms)", bios: "BIOS", media: "Médias", saves: "Sauvegardes" };

const lastSegment = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export function StorageStep() {
  const consoles = useSettings((s) => s.setupConsoles) ?? [];
  const savedRoot = useSettings((s) => s.setupRoot);
  const [storage, setStorage] = useState<StorageStatus | null>(null);
  const [root, setRoot] = useState<string | null>(savedRoot ?? null);
  const [plan, setPlan] = useState<TreePlan | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const volumes = storage?.volumes.filter((v) => v.mounted) ?? [];

  useEffect(() => {
    if (!isTauri()) return;
    void androidApi.storage().then(
      (s) => {
        setStorage(s);
        // carte SD d'abord : c'est là que les jeux vont d'habitude
        const vols = s.volumes.filter((v) => v.mounted);
        setRoot((r) => r ?? (vols.find((v) => v.removable) ?? vols[0])?.path ?? null);
      },
      (e) => setError(humanError(e)),
    );
  }, []);
  const consoleKey = consoles.join(",");
  useEffect(() => {
    if (!root) return;
    setDone(null);
    void androidSetupApi.treePlan(root, consoleKey ? consoleKey.split(",") : []).then(setPlan, (e) => setError(humanError(e)));
  }, [root, consoleKey]);

  const other = async () => {
    try {
      const { browseFolder } = await import("@/components/android/FolderBrowser");
      await androidApi.ensureFiles();
      const path = await browseFolder({ title: "Dossier d'iBox", purpose: "roms", start: root });
      if (path) setRoot(path);
    } catch (e) {
      setError(humanError(e));
    }
  };

  const create = async () => {
    if (!root) return;
    setBusy(true);
    setError(null);
    try {
      await androidApi.ensureFiles();
      const made = await androidSetupApi.makeTree(root, consoles);
      // `exists` décrit l'état d'avant la création : tout existe maintenant
      setPlan({ ...made, entries: made.entries.map((e) => ({ ...e, exists: true })) });
      useSettings.getState().set("setupRoot", root);
      const roms = treePath(made, "roms");
      const bios = treePath(made, "bios");
      const lib = useLibrary.getState();
      if (roms && !lib.folders.some((f) => f.path === roms)) await lib.addFolder(roms);
      if (bios) await androidEmulatorsApi.setBiosFolder(null, bios);
      const kept = made.entries.length - made.created;
      setDone(`Dossiers créés : ${made.created}. Repris tels quels : ${kept}. Le dossier des jeux est dans vos sources, celui des BIOS sert à toutes les consoles.`);
      sound.play("success");
    } catch (e) {
      setError(humanError(e));
      sound.play("error");
    } finally {
      setBusy(false);
    }
  };

  const top = plan?.entries.filter((e) => e.kind !== "console") ?? [];
  const perConsole = plan?.entries.filter((e) => e.kind === "console") ?? [];
  const toCreate = plan?.entries.filter((e) => !e.exists).length ?? 0;

  return (
    <Step icon="folder" title="Les dossiers d'iBox" lead="Un rangement simple pour vos jeux, BIOS, médias et sauvegardes, avec un dossier par console cochée. Ce qui existe déjà est repris, rien n'est remplacé ni effacé.">
      <p className="mb-2 text-[0.8rem] font-extrabold text-ink-soft">Où ?</p>
      <div role="radiogroup" aria-label="Stockage" data-nav-group="setup-storage" className="flex flex-wrap gap-2">
        {volumes.map((v) => (
          <button
            key={v.path}
            data-focusable
            role="radio"
            aria-checked={root === v.path}
            onClick={() => setRoot(v.path)}
            className={`ibox-focusable flex items-center gap-2 rounded-full px-4 py-2.5 font-bold [--ring-radius:999px] ${root === v.path ? "bg-[var(--brand)] text-[var(--brand-on)]" : "bg-cream-deep text-ink"}`}
          >
            <Icon name={v.removable ? "disc" : "database"} />
            <span>{v.primary ? "Mémoire interne" : v.label}</span>
          </button>
        ))}
        <Button icon="folder" onClick={() => void other()}>
          Autre dossier…
        </Button>
      </div>
      {root && (
        <p data-no-i18n className="mt-2 truncate font-mono text-[0.78rem] text-ink-faint">
          {plan?.root ?? root}
        </p>
      )}
      {plan && (
        <div className="mt-4 rounded-2xl bg-cream-deep/60 p-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {top.map((e) => (
              <div key={e.kind} className="flex flex-col gap-1 rounded-xl bg-white/70 px-3 py-2">
                <span className="text-[0.75rem] font-extrabold text-ink-soft">{KIND_LABEL[e.kind]}</span>
                <span data-no-i18n className="truncate font-bold text-ink">
                  {lastSegment(e.path)}
                </span>
                <span className={`text-[0.72rem] font-extrabold ${e.exists ? "text-mint-deep" : "text-ink-faint"}`}>{e.exists ? "Existe, repris" : "À créer"}</span>
              </div>
            ))}
          </div>
          {perConsole.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {perConsole.map((e) => (
                <span key={e.path} data-no-i18n className={`rounded-full px-2.5 py-1 font-mono text-[0.74rem] font-bold ${e.exists ? "bg-mint text-ink" : "bg-white/80 text-ink-soft"}`}>
                  {`${lastSegment(treePath(plan, "roms") ?? "Roms")}/${lastSegment(e.path)}`}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button variant="primary" icon="folder" disabled={!plan || busy} onClick={() => void create()}>
          {toCreate > 0 ? "Créer les dossiers" : "Utiliser ces dossiers"}
        </Button>
        {done && <p className="min-w-0 flex-1 text-[0.85rem] font-bold text-mint-deep">{done}</p>}
      </div>
      <PreviewNote />
      <ErrorLine text={error} />
    </Step>
  );
}
