import { saved } from "@/services/saved";
import { syncRaProgress } from "@/services/achievementProgress";
import { useEffect, useMemo, useState } from "react";
import { shellApi, type UpdateInfo, HELP } from "@/services/shell";
import { buildDiagnostic } from "@/services/diagnostic";
import { runDeviceDiagnostic, SHELF_SECONDS, PAD_SECONDS } from "@/services/deviceDiagnostic";
import { LegalModal } from "@/components/extras/LegalModal";
import { useSettings } from "@/services/settings";
import { Button, Segmented } from "@/components/ui/Button";
import { getAppInfo, type AppInfo } from "@/services/native";
import { BackupsPanel } from "@/components/library/BackupsPanel";
import { duplicateGroups } from "@/components/game/Versions";
import { notesIn, useUpdater } from "@/services/updater";
import { useLibrary } from "@/services/library";
import { CLIP_SECONDS_CHOICES } from "@/services/community";
import { useNotifications } from "@/services/notifications";
import { usePlatform } from "@/services/platform";
import { useCapabilities } from "@/services/capabilities";
import { Group, Row, Toggle } from "./ui";
import { IngameGroup } from "./IngameGroup";
import { ShortcutField } from "@/components/ui/ShortcutField";
import { DEFAULT_KEYS, useShortcuts } from "@/services/shortcuts";

// ——— Système ———

/** Volume des sources d'un clip (1 : tel quel). */
const CLIP_VOLUMES = ["0.5", "0.75", "1", "1.5", "2"].map((v) => ({ value: v, label: `${Math.round(Number(v) * 100)} %` }));

export function SystemPage() {
  const s = useSettings();
  const captureTaken = useShortcuts((x) => x.captureTaken);
  const platform = usePlatform();
  const linux = platform.os === "linux";
  const caps = useCapabilities();
  const notifClear = useNotifications((n) => n.clear);
  const notifCount = useNotifications((n) => n.items.length);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [legal, setLegal] = useState(false);
  useEffect(() => {
    void getAppInfo().then(setInfo);
  }, []);
  return (
    <>
      <Group title={caps.desktopWindow ? "Fenêtre" : "Éteindre"} icon={caps.desktopWindow ? "grid" : "power"}>
        {caps.desktopWindow && (
          <Row label="Plein écran" note="Au démarrage d'iBox · F11 pour basculer à tout moment">
            <Toggle checked={s.fullscreen} onChange={(v) => s.set("fullscreen", v)} label="Plein écran" />
          </Row>
        )}
        <Row label="Confirmer avant de quitter" note="Bouton OFF">
          <Toggle checked={s.confirmQuit !== false} onChange={(v) => s.set("confirmQuit", v)} label="Confirmer avant de quitter" />
        </Row>
      </Group>
      {/* Mode Jeu du Steam Deck et Android : ni zone de notification, ni fenêtre masquée (le système gère le premier plan) */}
      {caps.tray && (
        <Group title="Arrière-plan" icon="power">
          <Row label="S'effacer pendant le jeu" note="La fenêtre se masque au lancement d'un jeu et revient à la fin de la partie">
            <Toggle checked={s.hideOnLaunch} onChange={(v) => s.set("hideOnLaunch", v)} label="S'effacer pendant le jeu" />
          </Row>
          <Row label="Rester en arrière-plan" note="Fermer la fenêtre garde iBox dans la zone de notification (clic droit : Jeux, Social, Quitter)">
            <Toggle checked={s.keepInTray} onChange={(v) => s.set("keepInTray", v)} label="Rester en arrière-plan" />
          </Row>
        </Group>
      )}
      {!platform.android && (
        <Group title="Discord" icon="globe">
          <Row label="Afficher mon activité sur Discord" note="Vos amis Discord voient le jeu auquel vous jouez et l'écran d'iBox où vous êtes. Discord doit être ouvert sur cet appareil.">
            <Toggle checked={s.discordPresence === true} onChange={(v) => s.set("discordPresence", v)} label="Afficher mon activité sur Discord" />
          </Row>
        </Group>
      )}
      <Group title="Démarrage" icon="user">
        <Row label="Demander « Qui joue ? »" note="Choix du profil à chaque ouverture d'iBox">
          <Toggle checked={s.askProfileOnStart} onChange={(v) => s.set("askProfileOnStart", v)} label="Demander qui joue au démarrage" />
        </Row>
        {caps.autostart && <AutostartRows />}
        {caps.steamShortcut && (
          <Row label="Ajouter iBox à Steam" note="iBox apparaît dans votre bibliothèque Steam comme jeu non-Steam, avec ses illustrations, lançable depuis le Mode Jeu. Fermez d'abord Steam (Mode Bureau).">
            <AddToSteamButton />
          </Row>
        )}
        <Row label="Assistant de configuration" note={platform.android ? "Langue, profil et dossiers de jeux" : linux ? "Dossiers, émulateurs, jeux PC et clés gratuites" : "Dossiers, émulateurs, jeux PC, clés gratuites et comportement dans Windows"}>
          <Button icon="sparkle" onClick={() => s.set("setupDone", false)}>
            Relancer
          </Button>
        </Row>
      </Group>
      {caps.autoUpdate && (
        <Group title="Mises à jour" icon="download">
          <div className="border-none">
            <UpdatesPanel />
          </div>
        </Group>
      )}
      <Group title="Diagnostic" icon="search">
        <Row
          label="Afficher les performances"
          note={
            caps.remotePlay
              ? "Un petit panneau en haut à droite : images par seconde et temps d'image, processeur, GPU, mémoire, et pendant Remote Play le ping, le décodage et le débit."
              : "Un petit panneau en haut à droite : images par seconde et temps d'image, processeur, GPU et mémoire."
          }
        >
          <Toggle checked={s.perfOverlay === true} onChange={(v) => s.set("perfOverlay", v)} label="Afficher les performances" />
        </Row>
      </Group>
      <Group title="Aide" icon="sparkle">
        {caps.fileManager && (
          <Row label="Rapport de problème" note="Crée sur ce PC un fichier qui décrit votre installation (sans clé ni mot de passe) à joindre à votre message">
            <DiagnosticButton />
          </Row>
        )}
        {(platform.android || import.meta.env.DEV) && (
          <Row label="Diagnostic de l'appareil" note={`Mesure l'étagère 3D pendant ${SHELF_SECONDS} s, puis essaie la manette deux fois ${PAD_SECONDS} s (Gamepad API, puis relais natif d'Android) ; le rapport est enregistré dans Download, à renvoyer.`}>
            <Button icon="chip" onClick={() => void runDeviceDiagnostic()}>Lancer le diagnostic</Button>
          </Row>
        )}
      </Group>
      <Group title="Notifications" icon="clock">
        <Row label="Notifications" note="Nouveaux jeux, actualisation, images récupérées, erreurs">
          <Toggle checked={s.notificationsEnabled !== false} onChange={(v) => s.set("notificationsEnabled", v)} label="Notifications" />
        </Row>
        <Row label="Clé RetroAchievements" note={linux ? "Enregistrez votre clé Web API dans le coffre du système." : "Enregistrez votre clé Web API dans le coffre Windows."}>
          <RetroAchievementsKey />
        </Row>
        <Row label="Historique" note={`${notifCount} notification${notifCount > 1 ? "s" : ""} gardée${notifCount > 1 ? "s" : ""}`}>
          <Button cue="back" icon="x" disabled={notifCount === 0} onClick={notifClear}>
            Effacer
          </Button>
        </Row>
      </Group>
      {caps.systemNotifications && <IngameGroup />}
      {/* Steam Deck : Steam fait déjà captures et enregistrements, et les raccourcis globaux n’existent pas sous gamescope */}
      {caps.capture && (
      <Group title="Overlay en jeu" icon="gamepad">
        <Row label="Overlay de capture" note="À tout moment, son raccourci ouvre l’overlay iBox pour capturer l’écran (clips et Communauté en partie).">
          <Toggle checked={s.captureHotkey !== false} onChange={(v) => s.set("captureHotkey", v)} label="Overlay de capture" />
        </Row>
        {s.captureHotkey !== false && (
          <Row label="Raccourci de l’overlay" note="Choisissez une combinaison qu’aucun de vos jeux n’utilise.">
            <ShortcutField label="Raccourci de l’overlay" value={s.captureKeys ?? DEFAULT_KEYS.capture} defaultValue={DEFAULT_KEYS.capture} taken={captureTaken} onChange={(v) => s.set("captureKeys", v)} />
          </Row>
        )}
        <Row label="Clips vidéo" note="Pendant une partie, iBox garde en mémoire les dernières secondes (vidéo MP4 avec le son). Rien n’est écrit sans votre demande, et les clips restent sur ce PC.">
          <Toggle checked={s.captureClips !== false} onChange={(v) => s.set("captureClips", v)} label="Clips" />
        </Row>
        {s.captureClips !== false && (
          <>
            <Row label="Durée d’un clip" note="Les dernières secondes gardées quand vous enregistrez un clip (2 minutes au plus ; plus c’est long, plus iBox tient de mémoire pendant la partie).">
              <Segmented<string>
                label="Durée d’un clip"
                value={String(s.clipSeconds ?? 15)}
                onChange={(v) => s.set("clipSeconds", Number(v))}
                options={CLIP_SECONDS_CHOICES.map((n) => ({ value: String(n), label: n >= 60 ? `${n / 60} min` : `${n} s` }))}
              />
            </Row>
            <Row label="Qualité du clip" note="Plus la qualité est haute, plus le fichier est lourd. La carte graphique encode l’image, sans ralentir le jeu sur un PC récent.">
              <Segmented<"low" | "medium" | "high" | "max">
                label="Qualité du clip"
                value={s.clipQuality ?? "medium"}
                onChange={(v) => s.set("clipQuality", v)}
                options={[
                  { value: "low", label: "Légère (480p)" },
                  { value: "medium", label: "Standard (720p)" },
                  { value: "high", label: "Haute (1080p 60)" },
                  { value: "max", label: "Maximale (1440p 60)" },
                ]}
              />
            </Row>
            <Row label="Aussi hors des parties" note="La mémoire des dernières secondes tourne aussi sur le bureau (un moment drôle, une vidéo…). Rien n’est écrit sans votre demande.">
              <Toggle checked={s.clipEverywhere === true} onChange={(v) => s.set("clipEverywhere", v)} label="Aussi hors des parties" />
            </Row>
            <Row label="Son de Windows" note="Tout ce que le PC joue : le jeu, mais aussi la musique, les appels ou les autres applications.">
              <Toggle checked={s.clipSystemAudio !== false} onChange={(v) => s.set("clipSystemAudio", v)} label="Son de Windows" />
            </Row>
            <Row label="Micro" note="Votre voix, par le micro par défaut de Windows, mélangée au son du clip.">
              <Toggle checked={s.clipMicrophone === true} onChange={(v) => s.set("clipMicrophone", v)} label="Micro" />
            </Row>
            {/* volumes appliqués aux prochains clips (réglage fin au curseur dans iClips › Réglages) */}
            {s.clipSystemAudio !== false && (
              <Row label="Volume du son de Windows" note="Appliqué aux prochains clips. Réglage fin dans iClips, Réglages.">
                <Segmented<string> label="Volume du son de Windows" value={String(s.clipSystemVolume ?? 1)} onChange={(v) => s.set("clipSystemVolume", Number(v))} options={CLIP_VOLUMES} />
              </Row>
            )}
            {s.clipMicrophone === true && (
              <Row label="Volume du micro" note="Appliqué aux prochains clips. Réglage fin dans iClips, Réglages.">
                <Segmented<string> label="Volume du micro" value={String(s.clipMicVolume ?? 1)} onChange={(v) => s.set("clipMicVolume", Number(v))} options={CLIP_VOLUMES} />
              </Row>
            )}
          </>
        )}
      </Group>
      )}
      <Group title="Sauvegardes de la bibliothèque" icon="database">
        <div className="border-none">
          <BackupsPanel />
        </div>
      </Group>
      <Group title="À propos" icon="globe">
        <div className="flex items-start gap-4 border-none">
          <img src="/logo.svg" width={56} height={56} alt="" className="shrink-0" />
          <div className="min-w-0">
            <div className="font-display text-[1.4rem] font-semibold text-ink">iBox</div>
            {info && <p className="text-[0.85rem] font-semibold text-ink-soft">{`Version ${info.version}`}</p>}
            <p className="mt-2 text-[0.9rem] text-ink-soft">
              {platform.android ? "Retrouvez vos jeux de console dans une seule bibliothèque sur Android." : linux ? "Retrouvez vos jeux PC et console dans une seule bibliothèque sur Steam Deck." : "Retrouvez vos jeux PC et console dans une seule bibliothèque sur Windows."}
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-4 rounded-2xl border-none bg-[linear-gradient(135deg,#FFF1CC,#FFE1DA)] p-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-white text-[1.6rem] shadow-sm" aria-hidden>☕</span>
          <div className="min-w-0 flex-1">
            <p className="font-display text-[1.1rem] text-[#3a2a1a]">Soutenir iBox</p>
            <p className="text-[0.85rem] text-[#5a4632]">iBox est gratuit et le restera. Si l'application vous plaît, un café aide à financer son développement.</p>
          </div>
          <Button variant="primary" icon="sparkle" onClick={() => void shellApi.openHelp(HELP.support)}>Offrir un café</Button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-4 rounded-2xl border-none bg-[linear-gradient(135deg,#E3E6FF,#D6DBFF)] p-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-[#5865F2] text-[1.3rem] font-bold text-white shadow-sm" aria-hidden>D</span>
          <div className="min-w-0 flex-1">
            <p className="font-display text-[1.1rem] text-[#1e2150]">Communauté iBox</p>
            <p className="text-[0.85rem] text-[#3b3f6e]">Rejoignez le serveur Discord : aide, nouvelles versions, état d'iNetbox et idées pour iBox.</p>
          </div>
          <Button variant="primary" icon="globe" onClick={() => void shellApi.openHelp(HELP.discord)}>Rejoindre le Discord</Button>
        </div>
        <div className="flex flex-wrap gap-2 border-none pt-4">
          <Button icon="lock" onClick={() => setLegal(true)}>
            Mentions légales et confidentialité
          </Button>
        </div>
        {legal && <LegalModal onClose={() => setLegal(false)} />}
      </Group>
    </>
  );
}

export function DownloadPopupsToggle() {
  const on = useSettings((st) => st.downloadPopups !== false);
  const set = useSettings((st) => st.set);
  return <Toggle checked={on} onChange={(v) => set("downloadPopups", v)} label="Notifications de téléchargement" />;
}

export function FriendAlertsToggle() {
  const on = useSettings((st) => st.friendAlerts !== false);
  const set = useSettings((st) => st.set);
  return <Toggle checked={on} onChange={(v) => set("friendAlerts", v)} label="Notifications d'activité des amis" />;
}

/** « Lancer avec Windows » et, une fois activé, le choix entre la fenêtre et la zone de notification. */
function AutostartRows() {
  const [on, setOn] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void shellApi.autostartGet().then((v) => setOn(!!v), () => setOn(false));
    void shellApi.autostartWindowGet().then((v) => setOpen(!!v), () => setOpen(false));
  }, []);
  const apply = async (change: () => Promise<void>) => {
    setError(null);
    try {
      await change();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <>
      <Row
        label="Lancer avec Windows"
        note={
          on && open
            ? "iBox s'ouvre en plein écran à l'ouverture de session"
            : "iBox s'allume en arrière-plan à l'ouverture de session, sans fenêtre ni musique, et attend dans la zone de notification"
        }
      >
        <div className="flex items-center gap-3">
          {error && <span className="text-[0.8rem] font-bold text-peach-deep">{error}</span>}
          <Toggle
            checked={on}
            onChange={(v) =>
              void apply(async () => {
                useSettings.getState().set("autostartOffered", true);
                setOn((await shellApi.autostartSet(v)) ?? false);
              })
            }
            label="Lancer avec Windows"
          />
        </div>
      </Row>
      {on && (
        <Row label="Ouvrir en plein écran au démarrage" note="Au démarrage du PC, iBox s'ouvre directement en plein écran au lieu d'attendre dans la zone de notification">
          <Toggle checked={open} onChange={(v) => void apply(async () => setOpen((await shellApi.autostartWindowSet(v)) ?? false))} label="Ouvrir en plein écran au démarrage" />
        </Row>
      )}
    </>
  );
}

export function DuplicatesButton() {
  const games = useLibrary((s) => s.realGames);
  const count = useMemo(() => duplicateGroups(games).length, [games]);
  return (
    <Button icon="copy" onClick={() => window.dispatchEvent(new Event("ibox:open-duplicates"))}>
      {count ? `${count} à regrouper` : "Vérifier"}
    </Button>
  );
}

function UpdatesPanel() {
  const language = useSettings((st) => st.language ?? "en");
  const { available, notes, installing, progress, error, check, install } = useUpdater();
  // Android : APK vérifié par sa somme SHA-256, puis installeur d'Android (l'utilisateur confirme)
  const android = usePlatform((p) => p.android);
  const [state, setState] = useState<{ busy: boolean; info?: UpdateInfo; error?: string }>({ busy: false });
  const lookup = async () => {
    setState({ busy: true });
    try {
      await check();
      setState({ busy: false, info: (await shellApi.checkUpdate()) ?? undefined });
    } catch (e) {
      setState({ busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  };
  // la recherche automatique a peut-être déjà trouvé une version
  useEffect(() => { void lookup(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const info = state.info;
  const version = available ?? info?.available ?? undefined;
  const percent = progress?.stage === "downloading" && progress.total
    ? Math.min(100, Math.floor(progress.received * 100 / progress.total))
    : undefined;
  const status = progress?.stage === "downloading"
    ? percent === undefined ? "Téléchargement de la mise à jour…" : `Téléchargement de la mise à jour… ${percent} %`
    : progress?.stage === "verifying" ? (android ? "Vérification du fichier…" : "Vérification de la signature…")
    : progress?.stage === "installing" ? (android ? "Confirmez l’installation dans la fenêtre d’Android…" : "Installation et redémarrage d’iBox…")
    : "Préparation de la mise à jour…";
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1 text-[0.92rem] font-semibold text-ink-soft">
        {state.busy && !info
            ? "Recherche d’une mise à jour…"
            : info && !info.configured
              ? `Version ${info.current}. Les mises à jour automatiques seront actives dans les versions publiées d'iBox.`
              : version
                ? `Nouvelle version ${version} disponible${info ? ` (vous avez la ${info.current})` : ""}.`
                : info ? `iBox est à jour (version ${info.current}). iBox vérifie tout seul toutes les 30 minutes.` : "Vérifiez si une nouvelle version d'iBox est disponible."}
        {notesIn(notes ?? info?.notes, language) && version && <p data-no-i18n className="mt-1 whitespace-pre-line text-ink">{notesIn(notes ?? info?.notes, language)}</p>}
        {installing && <p role="status" className="mt-2">{status}</p>}
        {installing && progress?.stage === "downloading" && (
          <progress className="mt-1 w-full" aria-label="Téléchargement de la mise à jour" max={100} value={percent} />
        )}
        {(error ?? state.error) && <p role="alert" className="mt-2 text-peach-deep">{error ?? state.error}</p>}
      </div>
      {version ? (
        <div className="flex flex-col items-end gap-2">
          <Button variant="primary" icon="download" disabled={installing} onClick={() => void install()}>
            {installing ? "Mise à jour en cours…" : error ? "Réessayer l’installation" : android ? "Installer" : "Installer et redémarrer"}
          </Button>
          {error && !installing && !android && (
            <Button icon="globe" onClick={() => void shellApi.openHelp(HELP.releases)}>Télécharger l’installeur</Button>
          )}
        </div>
      ) : (
        <Button icon="reset" disabled={state.busy} onClick={() => void lookup()}>
          {state.busy ? "Vérification…" : state.error ? "Réessayer la recherche" : "Rechercher"}
        </Button>
      )}
    </div>
  );
}

function DiagnosticButton() {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex items-center gap-3">
      {msg && <span className="max-w-[18rem] truncate text-[0.8rem] font-bold text-ink-soft" title={msg}>{msg}</span>}
      <Button
        icon="download"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const path = await shellApi.saveDiagnostic(await buildDiagnostic());
            setMsg(path ? "Rapport créé et affiché dans l'Explorateur." : "Disponible dans l'application Windows.");
          } catch (e) {
            setMsg(e instanceof Error ? e.message : String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        Créer le rapport
      </Button>
    </div>
  );
}

function RetroAchievementsKey() {
  const [username, setUsername] = useState(() => useSettings.getState().raUsername ?? localStorage.getItem("ibox.raUsername") ?? "");
  const [key, setKey] = useState("");
  const [result, setResult] = useState("");
  const [connected, setConnected] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void import("@tauri-apps/api/core").then(({ invoke }) => invoke<boolean>("achievements_ra_connected"))
      .then(setConnected, (error) => setResult(String(error)));
  }, []);
  return <div className="flex flex-wrap gap-2">
    <input data-focusable aria-label="Pseudo RetroAchievements" placeholder="Pseudo RetroAchievements" maxLength={32} value={username}
      onChange={(e) => setUsername(e.target.value)} className="ibox-focusable rounded-full bg-cream-deep px-3 py-2" />
    <input data-focusable type="password" disabled={connected !== false || busy} placeholder={connected ? "Clé enregistrée" : "Clé Web API"} aria-label="Clé RetroAchievements" value={key} onChange={(e) => setKey(e.target.value)}
      className="ibox-focusable rounded-full bg-cream-deep px-3 py-2" />
    <Button onClick={() => void shellApi.openHelp(HELP.raKey)}>Obtenir la clé</Button>
    <Button disabled={busy || connected === undefined || !username.trim() || (!connected && !key.trim())} onClick={async () => {
      setBusy(true);
      try {
        if (key.trim()) {
          const { invoke } = await import("@tauri-apps/api/core");
          await invoke("achievements_ra_key", { key });
          setConnected(true);
          setKey("");
        }
        await syncRaProgress(username.trim(), true);
        useSettings.getState().set("raUsername", username.trim());
        setKey("");
        setResult("Progression synchronisée.");
        if (!connected) saved();
      } catch (error) { setResult(String(error)); }
      finally { setBusy(false); }
    }}>{connected ? "Synchroniser" : "Enregistrer et synchroniser"}</Button>
    {connected && <Button disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("achievements_ra_disconnect");
        useSettings.getState().set("raUsername", undefined);
        localStorage.removeItem("ibox.raUsername");
        setConnected(false);
        setResult("Clé retirée.");
      } catch (error) { setResult(String(error)); }
      finally { setBusy(false); }
    }}>Déconnecter</Button>}
    {result && <span role="status">{result}</span>}
  </div>;
}

/** Steam Deck : raccourci non-Steam vers l'AppImage d'iBox (`shortcuts.vdf`). */
function AddToSteamButton() {
  const [state, setState] = useState<{ busy: boolean; message: string | null; ok: boolean }>({ busy: false, message: null, ok: false });
  const add = async () => {
    setState({ busy: true, message: null, ok: false });
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      // illustrations dans la langue d'iBox (sous-titre de la grille et de la capsule)
      const r = await invoke<{ added: boolean }>("steam_add_ibox", { lang: useSettings.getState().language ?? "en" });
      setState({ busy: false, ok: true, message: r.added ? "Ajouté : relancez Steam pour voir iBox dans votre bibliothèque." : "iBox est déjà dans votre bibliothèque Steam : illustrations mises à jour." });
    } catch (e) {
      setState({ busy: false, ok: false, message: String(e) });
    }
  };
  return (
    <span className="flex flex-col items-end gap-1">
      <Button icon="plus" onClick={() => void add()} disabled={state.busy}>
        {state.busy ? "Ajout…" : "Ajouter"}
      </Button>
      {state.message && <span className={`max-w-[22rem] text-right text-[0.8rem] font-bold ${state.ok ? "text-[#2FA36B]" : "text-[#D14B4B]"}`}>{state.message}</span>}
    </span>
  );
}
