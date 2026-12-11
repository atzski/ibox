import { saved } from "@/services/saved";
import { SPRING, TWEEN } from "@/motion/tokens";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { input } from "@/input/InputController";
import { useNavRoot } from "@/input/useInput";
import { Avatar } from "@/components/profile/Avatar";
import { ProfileModal } from "@/components/profile/ProfileModal";
import { FoldersPanel } from "@/components/library/FoldersPanel";
import { EmulatorsPanel } from "@/components/library/EmulatorsPanel";
import { Button } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { useSettings } from "@/services/settings";
import { offeredLanguages } from "@/i18n/languages";
import { useLibrary } from "@/services/library";
import { useSession } from "@/services/profiles";
import { pcApi } from "@/services/pc";
import { metadataApi } from "@/services/metadata";
import { HELP, shellApi } from "@/services/shell";
import { isTauri } from "@/services/native";
import { keysLead, useKeyStorage } from "@/services/keyStorage";
import { sound } from "@/services/sound";
import { usePlatform } from "@/services/platform";
import { ANDROID_STEPS, closeSetupWizard, type StepId } from "@/services/androidSetup";
import { Step } from "./wizardUi";
import { ButtonsStep, ConsolesStep, HomeStep, PermissionsStep, ScreensStep, StorageStep } from "./AndroidSetupSteps";



const ALL_STEPS: { id: StepId; label: string }[] = [
  { id: "welcome", label: "Bienvenue" },
  { id: "profile", label: "Profil" },
  { id: "games", label: "Jeux" },
  { id: "emulators", label: "Émulateurs" },
  { id: "pc", label: "PC" },
  { id: "keys", label: "Clés" },
  { id: "achievements", label: "Succès" },
  { id: "saves", label: "Sauvegardes" },
  { id: "background", label: "Windows" },
  { id: "done", label: "Prêt" },
];

/**
 * Première configuration d'iBox, en quelques étapes simples : profil,
 * dossiers de jeux, émulateurs, jeux PC, clés gratuites facultatives (avec le
 * chemin exact pour les obtenir), Google Drive pour les sauvegardes de jeu, comportement dans Windows. Tout est modifiable
 * ensuite dans les Paramètres ; chaque étape peut être passée.
 */
export function SetupWizard({ only = null }: { only?: StepId | null } = {}) {
  const navRoot = useNavRoot();
  // Linux (Steam Deck) : pas d'étape « iBox et Windows » (ni zone de notification, ni démarrage automatique)
  const linux = usePlatform((p) => p.os === "linux");
  // Android : ni émulateurs pour PC, ni jeux PC, ni clés (pas de coffre), ni étape Windows
  const android = usePlatform((p) => p.android === true);
  const all = android ? ANDROID_STEPS : linux ? ALL_STEPS.filter((s) => s.id !== "background") : ALL_STEPS;
  // une seule étape, ouverte depuis les Paramètres : sans « Bienvenue » ni « Prêt »
  const single = only ? all.filter((s) => s.id === only) : [];
  const STEPS = single.length > 0 ? single : all;
  const [i, setI] = useState(0);
  const [dir, setDir] = useState(1);
  const step = STEPS[i];
  const go = (n: number) => {
    sound.play(n > i ? "select" : "back");
    setDir(n > i ? 1 : -1);
    setI(Math.max(0, Math.min(STEPS.length - 1, n)));
  };
  const finish = () => {
    sound.play("success");
    closeSetupWizard();
    useSettings.getState().set("setupDone", true);
    useSession.getState().choose();
    // première actualisation : les jeux des dossiers ajoutés, puis leurs jaquettes
    if (useLibrary.getState().folders.length > 0) void useLibrary.getState().startScan();
  };

  // écran au premier plan : la manette et le clavier y restent, « Retour » ne le ferme pas
  useEffect(() => {
    const id = requestAnimationFrame(() => input.focusInitial());
    // une étape seule se ferme avec Retour ; l'assistant entier, non
    const off = input.onBack(() => {
      if (single.length > 0) closeSetupWizard();
      return true;
    });
    return () => {
      cancelAnimationFrame(id);
      off();
    };
  }, []);

  return createPortal(
    <motion.div
      className="ibox-wizard fixed inset-0 z-40 grid place-items-center bg-cream p-8"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ibox-wizard-step"
      {...navRoot}
    >
      <div className="flex h-[min(46rem,92vh)] w-[min(60rem,94vw)] flex-col overflow-hidden rounded-[2rem] bg-white shadow-[var(--shadow-slab)]">
        {/* progression */}
        <div className="flex items-center gap-2 px-8 pt-7" aria-label={`Étape ${i + 1} sur ${STEPS.length}`}>
          {STEPS.map((s, n) => (
            <div key={s.id} className="flex min-w-0 flex-1 flex-col gap-1.5">
              <div className="h-1.5 overflow-hidden rounded-full bg-ink/8">
                <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300" style={{ width: n <= i ? "100%" : "0%" }} />
              </div>
              <span className={`truncate text-[0.7rem] font-extrabold ${n === i ? "text-ink" : "text-ink-faint"} ${STEPS.length > 8 && n !== i ? "max-[900px]:invisible" : ""}`}>{s.label}</span>
            </div>
          ))}
        </div>

        <div className="relative min-h-0 flex-1 overflow-y-auto px-10 py-8">
          <AnimatePresence mode="wait" custom={dir} initial={false}>
            <motion.div
              key={step.id}
              custom={dir}
              initial={{ opacity: 0, x: dir * 28 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: dir * -20, transition: TWEEN.exit }}
              transition={SPRING.smooth}
            >
              {step.id === "welcome" && <Welcome />}
              {step.id === "profile" && <ProfileStep />}
              {step.id === "buttons" && <ButtonsStep />}
              {step.id === "screens" && <ScreensStep />}
              {step.id === "permissions" && <PermissionsStep />}
              {step.id === "home" && <HomeStep />}
              {step.id === "consoles" && <ConsolesStep />}
              {step.id === "storage" && <StorageStep />}
              {step.id === "games" && (
                <Step
                  icon="folder"
                  title="Où sont vos jeux ?"
                  lead={
                    android
                      ? "Le dossier des jeux d'iBox y est déjà si vous l'avez créé. Ajoutez les autres dossiers qui contiennent des jeux : iBox les lit sans jamais les déplacer ni les modifier."
                      : "Ajoutez les dossiers qui contiennent vos jeux de console. iBox les lit sans jamais les déplacer ni les modifier."
                  }
                >
                  <FoldersPanel />
                </Step>
              )}
              {step.id === "emulators" && (
                <Step icon="gamepad" title="Vos émulateurs" lead="iBox cherche les émulateurs déjà installés sur ce PC ; ajoutez-en d'autres si besoin. La fiche de chaque console propose aussi d'en installer, seulement si vous le demandez.">
                  <EmulatorsPanel />
                </Step>
              )}
              {step.id === "pc" && <PcStep />}
              {step.id === "keys" && <KeysStep />}
              {step.id === "achievements" && <AchievementsStep />}
              {step.id === "saves" && <SavesStep />}
              {step.id === "background" && <BackgroundStep />}
              {step.id === "done" && <Done />}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-ink/8 px-8 py-5">
          {single.length > 0 ? (
            <>
              <span />
              <Button variant="primary" size="lg" icon="check" onClick={closeSetupWizard} data-autofocus>
                Terminé
              </Button>
            </>
          ) : (
            <>
              {i > 0 ? (
                <Button icon="back" cue="back" onClick={() => go(i - 1)}>
                  Retour
                </Button>
              ) : (
                <Button variant="ghost" cue="back" onClick={finish}>
                  Passer la configuration
                </Button>
              )}
              {step.id === "done" ? (
                <Button variant="primary" size="lg" icon="play" onClick={finish}>
                  C'est parti
                </Button>
              ) : (
                <Button variant="primary" size="lg" onClick={() => go(i + 1)} data-autofocus>
                  {i === 0 ? "Commencer" : "Continuer"}
                  <Icon name="chevronRight" />
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </motion.div>,
    document.body,
  );
}

/** Langue de l'interface, choisie dès l'accueil (la fenêtre se recharge dans la langue choisie). */
function LanguagePicker() {
  const lang = useSettings((st) => st.language ?? "en");
  const choose = (v: string) => {
    if (v === lang) return;
    sound.play("select");
    useSettings.getState().set("language", v);
    window.setTimeout(() => window.location.reload(), 150);
  };
  return (
    <div data-no-i18n role="radiogroup" aria-label="Langue · Language" className="flex gap-1 rounded-full bg-cream-deep p-1" data-nav-group="setup-language">
      {offeredLanguages(lang).map(({ code: v, name: label }) => (
        <button
          key={v}
          data-focusable
          role="radio"
          aria-checked={lang === v}
          onClick={() => choose(v)}
          className={`ibox-focusable rounded-full px-5 py-2 text-[0.95rem] font-bold transition-colors [--ring-radius:999px] ${lang === v ? "bg-[var(--brand)] text-[var(--brand-on)] shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line)]" : "text-ink-soft hover:text-ink"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Welcome() {
  // Android : ni jeux PC ni émulateurs détectés sur l'appareil
  const android = usePlatform((p) => p.android === true);
  return (
    <div className="flex flex-col items-center pt-2 text-center">
      <LanguagePicker />
      {/* espacements bornés par la hauteur : la page tient sans défiler sur un Deck (mode Console) */}
      <div className="ibox-welcome-gap h-[min(1.25rem,1.5vh)]" />
      <motion.img src="/logo.svg" alt="" width={96} height={96} className="size-[min(6rem,9vh)]" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={SPRING.pop} />
      <h2 id="ibox-wizard-step" className="mt-[min(1.5rem,2.5vh)] font-display text-[2.6rem] font-semibold text-ink">Bienvenue dans iBox</h2>
      {android ? (
        <p className="mt-3 max-w-[34rem] text-[1.05rem] font-semibold text-ink-soft">
          Tous vos jeux de console, réunis dans une seule bibliothèque. Quelques étapes pour tout mettre en place — chacune peut être passée et
          modifiée plus tard dans les Paramètres.
        </p>
      ) : (
        <p className="mt-3 max-w-[34rem] text-[1.05rem] font-semibold text-ink-soft">
          Tous vos jeux, consoles et PC, réunis dans une seule bibliothèque. Quelques étapes pour tout mettre en place — chacune peut être passée et
          modifiée plus tard dans les Paramètres.
        </p>
      )}
      <div className={`mt-[min(2rem,2.5vh)] grid w-full max-w-[38rem] ${android ? "grid-cols-2" : "grid-cols-3"} gap-3 text-left`}>
        {(
          [
            ["folder", "Vos dossiers", "lus, jamais modifiés"],
            ...(android ? [] : [["gamepad", "Vos émulateurs", "détectés sur ce PC"]]),
            ["front", "Les jaquettes", "récupérées automatiquement"],
          ] as [IconName, string, string][]
        ).map(([icon, a, b]) => (
          <div key={a} className="flex flex-col items-center px-2 text-center">
            <Icon name={icon} size={30} className="text-ink" />
            <p className="mt-2 font-bold text-ink">{a}</p>
            <p className="text-[0.85rem] font-semibold text-ink-soft">{b}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function ProfileStep() {
  const s = useSettings();
  const [editing, setEditing] = useState(false);
  // Android et Linux n'ont pas l'étape « iBox et Windows » : le choix « Qui joue ? » vient ici
  const noBackgroundStep = usePlatform((p) => p.android === true || p.os === "linux");
  return (
    <Step icon="user" title="Votre profil" lead="Votre nom et votre avatar apparaissent sur l'accueil et, si vous utilisez iNetbox, chez vos amis.">
      <div className="flex items-center gap-6">
        <Avatar size={96} choice={s.profileAvatar} name={s.profileName} />
        <div className="min-w-0 flex-1">
          <label className="text-[0.75rem] font-extrabold text-ink-soft" htmlFor="setup-name">
            Nom du joueur
          </label>
          <input
            id="setup-name"
            data-focusable
            value={s.profileName}
            maxLength={24}
            onChange={(e) => s.set("profileName", e.target.value)}
            className="ibox-focusable mt-1 h-12 w-full rounded-full bg-cream-deep px-5 text-[1.1rem] font-bold text-ink [--ring-radius:999px]"
          />
          <div className="mt-3">
            <Button icon="sparkle" onClick={() => setEditing(true)}>
              Choisir un avatar et une couleur
            </Button>
          </div>
        </div>
      </div>
      {noBackgroundStep && (
        <div className="mt-4">
          <Switch checked={s.askProfileOnStart} onChange={(v) => s.set("askProfileOnStart", v)} label="Demander « Qui joue ? » au démarrage" note="Choix du profil à chaque ouverture d'iBox." />
        </div>
      )}
      {editing && <ProfileModal onClose={() => setEditing(false)} />}
    </Step>
  );
}

/** Une clé facultative : à quoi elle sert, comment l'obtenir, où la coller. */
function KeyCard({
  title,
  what,
  steps,
  help,
  placeholder,
  save,
}: {
  title: string;
  what: string;
  steps: string[];
  help: (typeof HELP)[keyof typeof HELP];
  placeholder: string;
  save: (key: string) => Promise<string>;
}) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div className="py-5 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-3">
        <p className="font-display text-[1.15rem] font-semibold text-ink">{title}</p>
        <span className="rounded-full bg-cream-deep px-3 py-1 text-[0.72rem] font-extrabold text-ink-soft">Facultatif</span>
      </div>
      <p className="mt-1 text-[0.9rem] font-semibold text-ink-soft">{what}</p>
      <ol className="mt-3 flex flex-col gap-1.5">
        {steps.map((t, n) => (
          <li key={n} className="flex gap-3 text-[0.9rem] font-semibold text-ink">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-cream-deep text-[0.75rem] font-extrabold text-ink">{n + 1}</span>
            <span>{t}</span>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button icon="globe" disabled={!isTauri()} onClick={() => void shellApi.openHelp(help)}>
          Ouvrir la page
        </Button>
        <input
          data-focusable
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="ibox-focusable h-11 min-w-[14rem] flex-1 rounded-full bg-cream-deep px-4 font-mono text-[0.85rem] text-ink [--ring-radius:999px]"
        />
        <Button
          variant="primary"
          icon="key"
          disabled={!key.trim() || busy || !isTauri()}
          onClick={async () => {
            setBusy(true);
            setMsg(null);
            try {
              const text = await save(key.trim());
              setKey("");
              setMsg({ ok: true, text });
              saved();
            } catch (e) {
              setMsg({ ok: false, text: humanError(e) });
              sound.play("error");
            } finally {
              setBusy(false);
            }
          }}
        >
          Enregistrer
        </Button>
      </div>
      {msg && <p className={`mt-2 text-[0.85rem] font-bold ${msg.ok ? "text-[var(--ibox-mint-deep)]" : "text-peach-deep"}`}>{msg.text}</p>}
    </div>
  );
}

import { GoogleDriveRow } from "@/screens/settings/GoogleDrive";
import { RetroAchievementsKey } from "@/screens/settings/SystemPage";
import { RetroAchievementsEmulators } from "@/screens/settings/ServicesPage";
import { artApi } from "@/services/platformArt";
import { humanError } from "@/services/humanError";

function PcStep() {
  const linux = usePlatform((p) => p.os === "linux");
  return (
    <Step
      icon="gamepad"
      title="Vos jeux PC"
      lead={
        linux
          ? "Les jeux installés avec Steam, Heroic (Epic, GOG, Amazon) et Lutris sont trouvés tout seuls. Une clé Steam gratuite ajoute aussi les jeux que vous possédez."
          : "Les jeux installés de Steam, Epic, GOG, EA, Ubisoft, Xbox, Battle.net, Rockstar, Riot et itch.io sont trouvés tout seuls. Une clé Steam gratuite ajoute aussi les jeux que vous possédez — elle reste dans le coffre de Windows, jamais en clair."
      }
    >
      <div className="flex flex-col divide-y-2 divide-[var(--ibox-cream)]">
        <KeyCard
          title="Clé API Web Steam"
          what="Ajoute aussi vos jeux Steam possédés mais non installés (et ceux de la Famille Steam)."
          steps={[
            "Ouvrez la page Steam (connectez-vous à votre compte).",
            "Nom de domaine : tapez « localhost », acceptez les conditions, puis « Enregistrer ».",
            "Copiez la clé affichée et collez-la ici.",
            "Dans Steam › Profil › Modifier › Confidentialité, mettez « Détails des jeux » sur Public.",
          ]}
          help={HELP.steamKey}
          placeholder="Clé API Web Steam"
          save={async (k) => {
            const n = await pcApi.setSteamKey(k);
            return `Clé vérifiée par Steam : ${n} jeu${n > 1 ? "x" : ""} possédé${n > 1 ? "s" : ""}.`;
          }}
        />
      </div>
    </Step>
  );
}

/** Clés gratuites des sources d'images et des stickers (Windows et Steam Deck). */
/**
 * Succès RetroAchievements : le compte (pseudo et clé Web API, pour afficher les succès) puis la
 * connexion des émulateurs (mot de passe envoyé une fois), qui débloquent les succès tout seuls en jeu.
 */
function AchievementsStep() {
  return (
    <Step
      icon="trophy"
      title="Succès automatiques"
      lead="Avec un compte RetroAchievements gratuit, vos jeux rétro débloquent des succès pendant que vous jouez. Facultatif, modifiable dans Paramètres › Vous › Services connectés."
    >
      <div className="flex flex-col gap-6">
        <div>
          <p className="font-bold text-ink">1. Votre compte</p>
          <p className="mb-2 text-[0.88rem] font-semibold text-ink-soft">Votre pseudo et votre clé Web API (retroachievements.org › Paramètres) : vos succès s'affichent dans les fiches de jeux.</p>
          <RetroAchievementsKey />
        </div>
        {isTauri() && (
          <div>
            <p className="font-bold text-ink">2. Connecter mes émulateurs</p>
            <p className="mb-2 text-[0.88rem] font-semibold text-ink-soft">Ce sont les émulateurs qui débloquent les succès. Votre mot de passe sert une seule fois et n'est pas gardé : iBox connecte DuckStation, PCSX2, Dolphin, PPSSPP et RetroArch au lancement d'un jeu.</p>
            <RetroAchievementsEmulators />
          </div>
        )}
      </div>
    </Step>
  );
}

/** Google Drive (facultatif) : la même ligne que dans Paramètres › Vous › Services connectés. */
function SavesStep() {
  return (
    <Step
      icon="database"
      title="Vos sauvegardes de jeu"
      lead="iBox copie les sauvegardes de vos jeux à la fin de chaque partie. Connectez Google Drive pour les retrouver sur vos autres appareils avec iBox : iBox n'utilise qu'un dossier caché qui lui est propre et ne voit rien d'autre de votre Drive. Facultatif."
    >
      <GoogleDriveRow />
    </Step>
  );
}

function KeysStep() {
  const keys = useKeyStorage();
  return (
    <Step
      icon="key"
      title="Images et stickers"
      lead={keysLead(keys)}
    >
      <div className="flex flex-col divide-y-2 divide-[var(--ibox-cream)]">
        <KeyCard
          title="Clé API iiDB"
          what="Illustre vos consoles et vos jeux."
          steps={["Connectez-vous à iiDB puis copiez votre clé API."]}
          help={HELP.iidbKey}
          placeholder="Clé API iiDB"
          save={async (key) => { await artApi.connect(key); return "Clé enregistrée."; }}
        />
        <KeyCard
          title="Clé SteamGridDB"
          what="Jaquettes, logos et fonds en plus pour tous vos jeux, surtout utiles pour les jeux PC et les consoles récentes."
          steps={["Ouvrez la page SteamGridDB et connectez-vous (avec Steam, c'est le plus simple).", "Cliquez sur « Generate API Key ».", "Copiez la clé et collez-la ici."]}
          help={HELP.steamgriddbKey}
          placeholder="Clé SteamGridDB"
          save={async (k) => {
            await metadataApi.setKey("steamgriddb", k);
            return "Clé enregistrée.";
          }}
        />
        <KeyCard
          title="Clé API GIPHY"
          what="Des personnages animés (stickers) à poser sur votre accueil, dans Personnaliser › Ajouter › Média."
          steps={["Ouvrez la page GIPHY for Developers et connectez-vous (ou créez un compte gratuit).", "Cliquez sur « Create an API Key », choisissez « API » puis donnez un nom à l'application.", "Copiez la clé et collez-la ici."]}
          help={HELP.giphyKey}
          placeholder="Clé API GIPHY"
          save={async (k) => {
            const { invoke } = await import("@tauri-apps/api/core");
            await invoke("provider_key_set", { provider: "giphy", key: k });
            return "Clé vérifiée par GIPHY : les stickers animés sont proposés dans les médias de l'accueil.";
          }}
        />
      </div>
    </Step>
  );
}

function Switch({ checked, onChange, label, note }: { checked: boolean; onChange: (v: boolean) => void; label: string; note: string }) {
  return (
    <button
      data-focusable
      role="switch"
      aria-checked={checked}
      onClick={() => {
        sound.play(checked ? "off" : "check");
        onChange(!checked);
      }}
      className="ibox-focusable flex w-full items-center gap-4 rounded-2xl px-2 py-3.5 text-left [--ring-radius:1rem]"
    >
      <div className="min-w-0 flex-1">
        <p className="font-bold text-ink">{label}</p>
        <p className="text-[0.88rem] font-semibold text-ink-soft">{note}</p>
      </div>
      <span className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${checked ? "bg-[var(--brand)]" : "bg-ink/15"}`}>
        <motion.span className="absolute top-1 size-5 rounded-full bg-white shadow" animate={{ left: checked ? 26 : 4 }} transition={SPRING.snappy} />
      </span>
    </button>
  );
}

function AutostartSwitch() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    void shellApi.autostartGet().then((v) => setOn(!!v), () => undefined);
  }, []);
  return (
    <Switch
      checked={on}
      onChange={(v) => {
        setOn(v);
        useSettings.getState().set("autostartOffered", true);
        void shellApi.autostartSet(v).then((r) => setOn(!!r), () => setOn(!v));
      }}
      label="Lancer avec Windows"
      note="iBox s'allume en arrière-plan à l'ouverture de session, sans fenêtre : il est prêt dès que vous l'ouvrez."
    />
  );
}

function BackgroundStep() {
  const s = useSettings();
  return (
    <Step icon="power" title="iBox et Windows" lead="Comme un lanceur de jeux : iBox s'efface pendant que vous jouez et reste disponible dans la zone de notification.">
      <div className="flex flex-col divide-y-2 divide-[var(--ibox-cream)]">
        <Switch checked={s.hideOnLaunch} onChange={(v) => s.set("hideOnLaunch", v)} label="S'effacer pendant le jeu" note="La fenêtre se masque au lancement d'un jeu et revient quand vous le quittez." />
        <Switch checked={s.keepInTray} onChange={(v) => s.set("keepInTray", v)} label="Rester en arrière-plan" note="Fermer la fenêtre garde iBox près de l'horloge. Clic droit sur l'icône : Jeux, Social, Quitter." />
        <AutostartSwitch />
        <Switch checked={s.askProfileOnStart} onChange={(v) => s.set("askProfileOnStart", v)} label="Demander « Qui joue ? » au démarrage" note="Choix du profil à chaque ouverture d'iBox." />
      </div>
    </Step>
  );
}

function Done() {
  const folders = useLibrary((s) => s.folders.length);
  return (
    <div className="flex flex-col items-center pt-8 text-center">
      <motion.span
        className="grid size-24 place-items-center rounded-full bg-[var(--brand)] text-[var(--brand-on)] shadow-[inset_0_0_0_3px_var(--key-line),0_6px_0_var(--key-line)]"
        initial={{ scale: 0.6 }}
        animate={{ scale: 1 }}
        transition={SPRING.pop}
      >
        <Icon name="check" size={48} />
      </motion.span>
      <h2 id="ibox-wizard-step" className="mt-6 font-display text-[2.4rem] font-semibold text-ink">Tout est prêt</h2>
      <p className="mt-3 max-w-[32rem] text-[1.05rem] font-semibold text-ink-soft">
        {folders > 0
          ? "iBox va lire vos dossiers et récupérer les jaquettes de vos jeux. Vous pouvez commencer à jouer pendant ce temps."
          : "Ajoutez vos dossiers de jeux quand vous voulez, dans Paramètres › Jeux › Sources de jeux."}
      </p>
    </div>
  );
}
