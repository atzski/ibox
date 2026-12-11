import { saved } from "@/services/saved";
import { ANDROID_SINGLE_STEPS, openSetupWizard } from "@/services/androidSetup";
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
import { StorageGroup } from "@/components/library/StorageGroup";
import { AndroidStorage } from "@/components/android/AndroidStorage";
import { duplicateGroups } from "@/components/game/Versions";
import { notesIn, useUpdater } from "@/services/updater";
import { useLibrary } from "@/services/library";
import { CLIP_SECONDS_CHOICES } from "@/services/community";
import { displayOf, NOTICE_CATEGORIES, useNotifications, type NoticeCategory, type NoticeDisplay } from "@/services/notifications";
import { usePlatform } from "@/services/platform";
import { useCapabilities } from "@/services/capabilities";
import { reloadForLanguage } from "@/services/profiles";
import { offeredLanguages } from "@/i18n/languages";
import { tr } from "@/i18n";
import { setScPref, useSmartConfigPrefs } from "@/services/smartconfig";
import { Group, Row, Toggle } from "./ui";
import { SavesGroup } from "./LibraryPage";
import { IngameGroup } from "./IngameGroup";
import { ShortcutField } from "@/components/ui/ShortcutField";
import { DEFAULT_KEYS, useShortcuts } from "@/services/shortcuts";
import { Icon } from "@/components/ui/Icon";
import { humanError } from "@/services/humanError";

// ——— Vous › Notifications ———

/** Familles de notifications, dans Paramètres › Notifications › Affichage. */
const CATEGORY_LABEL: Record<NoticeCategory, { label: string; note: string }> = {
  tasks: { label: "Tâches de fond", note: "Jaquettes, images, jingles, émulateurs" },
  games: { label: "Parties", note: "En jeu, session terminée" },
  friends: { label: "Amis et invitations", note: "Activité, messages, invitations" },
  achievements: { label: "Succès", note: "RetroAchievements" },
  library: { label: "Bibliothèque", note: "Nouveaux jeux, doublons" },
  system: { label: "iBox", note: "Erreurs, mises à jour" },
};
const DISPLAY_CHOICES: { value: NoticeDisplay; label: string; icon: import("@/components/ui/Icon").IconName }[] = [
  { value: "screen", label: "Écran", icon: "eye" },
  { value: "center", label: "Centre", icon: "history" },
  { value: "off", label: "Coupé", icon: "eyeOff" },
];

export function NotificationsPage() {
  const s = useSettings();
  const caps = useCapabilities();
  const sc = useSmartConfigPrefs();
  const notifClear = useNotifications((n) => n.clear);
  const notifCount = useNotifications((n) => n.items.length);
  // les trois annonces SmartConfig (optimisation appliquée, réglages restaurés, recommandation) vont ensemble
  const scNotify = sc.notifyApplied || sc.notifyRestored || sc.notifyAvailable;
  const setScNotify = (v: boolean) => {
    setScPref("notifyApplied", v);
    setScPref("notifyRestored", v);
    setScPref("notifyAvailable", v);
  };
  return (
    <>
      <Group title="Annonces" icon="clock">
        <Row label="Ne pas déranger" note="Masque les pop-ups, coupe leurs sons et garde les notifications dans le centre iBox">
          <Toggle checked={!!s.doNotDisturb} onChange={(v) => s.set("doNotDisturb", v)} label="Ne pas déranger" />
        </Row>
        <Row label="Notifications d'iBox" note="Nouveaux jeux, actualisation, images récupérées, erreurs">
          <Toggle checked={s.notificationsEnabled !== false} onChange={(v) => s.set("notificationsEnabled", v)} label="Notifications" />
        </Row>
        <Row label="Activité des amis" note="Quand un ami se connecte ou lance un jeu (les invitations à jouer sont toujours annoncées)">
          <Toggle checked={s.friendAlerts !== false} onChange={(v) => s.set("friendAlerts", v)} label="Notifications d'activité des amis" />
        </Row>
        {caps.smartConfig && (
          <>
            <Row label="Optimisations SmartConfig" note="Optimisation appliquée, réglages d'origine restaurés, recommandation disponible ; une seule fois par événement">
              <Toggle checked={scNotify} onChange={setScNotify} label="Optimisations SmartConfig" />
            </Row>
          </>
        )}
      </Group>
      <Group title="Affichage" icon="eye">
        {NOTICE_CATEGORIES.map((c) => (
          <Row key={c} label={CATEGORY_LABEL[c].label} note={CATEGORY_LABEL[c].note}>
            <Segmented<NoticeDisplay>
              label={CATEGORY_LABEL[c].label}
              value={displayOf(c, s)}
              options={DISPLAY_CHOICES}
              onChange={(v) => s.set("noticeDisplay", { ...s.noticeDisplay, [c]: v })}
            />
          </Row>
        ))}
      </Group>
      <Group title="Historique" icon="history">
        <Row label="Notifications gardées" note={`${notifCount} notification${notifCount > 1 ? "s" : ""} gardée${notifCount > 1 ? "s" : ""}`}>
          <Button cue="back" icon="x" disabled={notifCount === 0} onClick={notifClear}>
            Effacer
          </Button>
        </Row>
      </Group>
    </>
  );
}

// ——— Système › En jeu ———

export function InGamePage() {
  const s = useSettings();
  const caps = useCapabilities();
  const ingameTaken = useShortcuts((x) => x.ingameTaken);
  return (
    <>
      <Group title="Pendant une partie" icon="play">
        {/* Mode Jeu du Steam Deck et Android : ni fenêtre masquée (le système gère le premier plan) */}
        {caps.tray && (
          <Row label="S'effacer pendant le jeu" note="La fenêtre se masque au lancement d'un jeu et revient à la fin de la partie">
            <Toggle checked={s.hideOnLaunch} onChange={(v) => s.set("hideOnLaunch", v)} label="S'effacer pendant le jeu" />
          </Row>
        )}
        <Row
          label="Panneau des performances"
          note={
            caps.remotePlay
              ? "Un petit panneau en haut à droite : images par seconde, processeur, GPU, mémoire, et pendant Remote Play le ping et le débit."
              : "Un petit panneau en haut à droite : images par seconde, processeur, GPU et mémoire."
          }
        >
          <Toggle checked={s.perfOverlay === true} onChange={(v) => s.set("perfOverlay", v)} label="Panneau des performances" />
        </Row>
      </Group>
      {caps.systemNotifications && <IngameGroup />}
      {/* Linux et Steam Deck : menu en jeu sans capture ni clip (Steam les fait déjà), sans raccourci
          global (absent sous gamescope et Wayland), et aussi L3 + R3 (le bouton Steam reste à Steam) */}
      {caps.ingameMenu && (
        <Group title={caps.capture ? "Menu en jeu et clips" : "Menu en jeu"} icon="gamepad">
          <Row
            label="Menu en jeu"
            note={
              caps.capture
                ? "Un appui bref sur le bouton Guide, PS ou Home de la manette met le jeu en pause et ouvre le menu d'iBox : reprendre, sauvegarder l'état (RetroArch), voir les commandes, garder une capture ou un clip, quitter le jeu. Pour les jeux lancés avec un émulateur, jamais les jeux PC."
                : "Un appui bref sur le bouton Guide, PS ou Home de la manette, ou sur les deux sticks à la fois (L3 + R3), met le jeu en pause et ouvre le menu d'iBox : reprendre, sauvegarder ou charger l'état (RetroArch), voir les commandes, revenir à iBox, quitter le jeu. Quand Steam est ouvert, il garde le bouton Steam : utilisez L3 + R3. Pour les jeux lancés avec un émulateur."
            }
          >
            <Toggle checked={s.ingameMenu !== false} onChange={(v) => s.set("ingameMenu", v)} label="Menu en jeu" />
          </Row>
          {s.ingameMenu !== false && caps.globalShortcuts && (
            <Row label="Raccourci du menu en jeu" note="Le même menu au clavier. Choisissez une combinaison qu’aucun de vos jeux n’utilise.">
              <ShortcutField label="Raccourci du menu en jeu" value={s.ingameKeys ?? DEFAULT_KEYS.ingame} defaultValue={DEFAULT_KEYS.ingame} taken={ingameTaken} onChange={(v) => s.set("ingameKeys", v)} />
            </Row>
          )}
          {caps.capture && (
            <>
              <Row label="Clips vidéo" note="iBox garde en mémoire les dernières secondes de la partie, à garder depuis le menu en jeu. Rien n’est écrit sans votre demande, et les clips restent sur ce PC.">
            <Toggle checked={s.captureClips !== false} onChange={(v) => s.set("captureClips", v)} label="Clips" />
          </Row>
          {s.captureClips !== false && (
            <>
              <Row label="Durée d’un clip" note="Plus c’est long, plus iBox tient de mémoire pendant la partie.">
                <Segmented<string>
                  label="Durée d’un clip"
                  value={String(s.clipSeconds ?? 15)}
                  onChange={(v) => s.set("clipSeconds", Number(v))}
                  options={CLIP_SECONDS_CHOICES.map((n) => ({ value: String(n), label: n >= 60 ? `${n / 60} min` : `${n} s` }))}
                />
              </Row>
              <Row label="Qualité du clip" note="Plus la qualité est haute, plus le fichier est lourd.">
                <Segmented<"low" | "medium" | "high" | "max">
                  label="Qualité du clip"
                  value={s.clipQuality ?? "medium"}
                  onChange={(v) => s.set("clipQuality", v)}
                  options={[
                    { value: "low", label: "480p" },
                    { value: "medium", label: "720p" },
                    { value: "high", label: "1080p 60" },
                    { value: "max", label: "1440p 60" },
                  ]}
                />
              </Row>
              <Row label="Son de Windows" note="Tout ce que le PC joue : le jeu, mais aussi la musique ou les appels.">
                <Toggle checked={s.clipSystemAudio !== false} onChange={(v) => s.set("clipSystemAudio", v)} label="Son de Windows" />
              </Row>
              <Row label="Micro" note="Votre voix, par le micro par défaut de Windows.">
                <Toggle checked={s.clipMicrophone === true} onChange={(v) => s.set("clipMicrophone", v)} label="Micro" />
              </Row>
            </>
          )}
            </>
          )}
        </Group>
      )}
    </>
  );
}

// ——— Système › Langue et heure ———

export function LanguagePage() {
  const s = useSettings();
  return (
    <Group title="Langue et heure" icon="globe">
      <Row label="Langue de l'interface">
        {/* langues du registre `src/i18n/` ; leurs noms s'écrivent dans leur propre langue */}
        <Segmented<string>
          label="Langue"
          value={s.language ?? "en"}
          onChange={(v) => {
            if (v === (s.language ?? "en")) return;
            s.set("language", v);
            // on repart toujours du texte d'origine : la fenêtre se recharge
            reloadForLanguage();
          }}
          options={offeredLanguages(s.language).map((l) => ({ value: l.code, label: l.name }))}
        />
      </Row>
      <Row label="Format de l'heure">
        <Segmented<string>
          label="Format de l'heure"
          value={s.clock12h ? "12" : "24"}
          onChange={(v) => s.set("clock12h", v === "12")}
          options={[
            { value: "24", label: "24 h" },
            { value: "12", label: "12 h" },
          ]}
        />
      </Row>
    </Group>
  );
}

// ——— Système › Démarrage et mises à jour ———

export function StartupPage() {
  const s = useSettings();
  const caps = useCapabilities();
  return (
    <>
      <Group title="Démarrage et arrêt" icon="power">
        {caps.autostart && <AutostartRows />}
        {caps.tray && (
          <Row label="Rester en arrière-plan" note="Fermer la fenêtre garde iBox dans la zone de notification (clic droit : Jeux, Social, Quitter)">
            <Toggle checked={s.keepInTray} onChange={(v) => s.set("keepInTray", v)} label="Rester en arrière-plan" />
          </Row>
        )}
        <Row label="Confirmer avant de quitter" note="Bouton OFF">
          <Toggle checked={s.confirmQuit !== false} onChange={(v) => s.set("confirmQuit", v)} label="Confirmer avant de quitter" />
        </Row>
        {caps.steamShortcut && (
          <Row label="Ajouter iBox à Steam" note="iBox apparaît dans votre bibliothèque Steam comme jeu non-Steam, lançable depuis le Mode Jeu. Fermez d'abord Steam (Mode Bureau).">
            <AddToSteamButton />
          </Row>
        )}
      </Group>
      {caps.autoUpdate && (
        <Group title="Mises à jour" icon="download">
          <div className="border-none">
            <UpdatesPanel />
          </div>
        </Group>
      )}
    </>
  );
}

// ——— Système › Stockage et sauvegardes ———

export function StoragePage() {
  const caps = useCapabilities();
  const platform = usePlatform();
  return (
    <>
      {/* Windows et Linux : un dossier au choix ; Android garde le stockage privé de l'application */}
      {caps.fileManager && <StorageGroup />}
      {/* Android : place des stockages, déplacement vers la carte SD, reprise d'ES-DE */}
      {platform.android && <AndroidStorage />}
      <SavesGroup />
      <Group title="Sauvegardes de la bibliothèque" icon="database">
        <div className="border-none">
          <BackupsPanel />
        </div>
      </Group>
    </>
  );
}

// ——— Système › Aide et à propos ———

export function HelpPage() {
  const s = useSettings();
  const platform = usePlatform();
  const linux = platform.os === "linux";
  const caps = useCapabilities();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [legal, setLegal] = useState(false);
  useEffect(() => {
    void getAppInfo().then(setInfo);
  }, []);
  return (
    <>
      <Group title="Aide" icon="sparkle">
        {(caps.fileManager || platform.android) && (
          <Row
            label="Rapport de problème"
            note={
              platform.android
                ? "Crée dans le dossier Download de l'appareil un fichier qui décrit votre installation (sans clé ni mot de passe) à joindre à votre message"
                : "Crée sur ce PC un fichier qui décrit votre installation (sans clé ni mot de passe) à joindre à votre message"
            }
          >
            <DiagnosticButton android={!!platform.android} />
          </Row>
        )}
        {(platform.android || import.meta.env.DEV) && (
          <Row label="Diagnostic de l'appareil" note={`Mesure l'étagère 3D pendant ${SHELF_SECONDS} s, puis essaie la manette deux fois ${PAD_SECONDS} s (Gamepad API, puis relais natif d'Android) ; le rapport est enregistré dans Download, à renvoyer.`}>
            <Button icon="chip" onClick={() => void runDeviceDiagnostic()}>Lancer le diagnostic</Button>
          </Row>
        )}
        <Row label="Assistant de configuration" note={platform.android ? "Boutons, écrans, autorisations, écran d'accueil, consoles et dossiers d'iBox" : linux ? "Dossiers, émulateurs, jeux PC et clés gratuites" : "Dossiers, émulateurs, jeux PC, clés gratuites et comportement dans Windows"}>
          <Button icon="sparkle" onClick={() => s.set("setupDone", false)}>
            Relancer
          </Button>
        </Row>
        {platform.android && (
          <Row label="Refaire une étape" note="Une seule étape de l'assistant, sans repasser par les autres">
            <div className="flex flex-wrap justify-end gap-2" data-nav-group="setup-single-steps">
              {ANDROID_SINGLE_STEPS.map((st) => (
                <Button key={st.id} onClick={() => openSetupWizard(st.id)}>
                  {st.label}
                </Button>
              ))}
            </div>
          </Row>
        )}
      </Group>
      <Group title="À propos" icon="globe">
        <div className="flex items-start gap-4 border-none">
          <img src="/logo.svg" width={56} height={56} alt="" className="shrink-0" />
          <div className="min-w-0">
            <div className="font-display text-[1.4rem] font-semibold text-ink">iBox</div>
            {info && <p className="text-[0.85rem] font-semibold text-ink-soft">{`Version ${info.version}`}</p>}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-4 rounded-2xl border-none bg-[linear-gradient(135deg,#FFF1CC,#FFE1DA)] p-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-[#ffffff] text-[#b25a26] shadow-sm" aria-hidden><Icon name="cup" size="1.7rem" /></span>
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
      setError(humanError(e));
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
      setState({ busy: false, error: humanError(e) });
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

function DiagnosticButton({ android }: { android: boolean }) {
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
            setMsg(!path ? "Disponible dans l'application Windows." : android ? `${tr("Rapport créé :")} ${path}` : "Rapport créé et affiché dans l'Explorateur.");
          } catch (e) {
            setMsg(humanError(e));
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

export function RetroAchievementsKey() {
  const [username, setUsername] = useState(() => useSettings.getState().raUsername ?? localStorage.getItem("ibox.raUsername") ?? "");
  const [key, setKey] = useState("");
  const [result, setResult] = useState("");
  const [connected, setConnected] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void import("@tauri-apps/api/core").then(({ invoke }) => invoke<boolean>("achievements_ra_connected"))
      .then(setConnected, (error) => setResult(humanError(error)));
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
      } catch (error) { setResult(humanError(error)); }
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
      } catch (error) { setResult(humanError(error)); }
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
      setState({ busy: false, ok: false, message: humanError(e) });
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
