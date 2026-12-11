import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useSettings } from "@/services/settings";
import { useLibrary } from "@/services/library";
import { saved } from "@/services/saved";
import { sound } from "@/services/sound";
import { usePlatform } from "@/services/platform";
import { useCapabilities } from "@/services/capabilities";
import { isTauri } from "@/services/native";
import { metadataApi, type MetadataStatus } from "@/services/metadata";
import { pcApi, type PcConnector } from "@/services/pc";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { IidbPanel } from "@/components/assets/IidbPanel";
import { SteamKey } from "@/components/pc/PcSettingsPanel";
import { ScreenScraperService } from "@/components/manual/ManualSettings";
import { RetroAchievementsKey } from "./SystemPage";
import { Group, Row, Toggle } from "./ui";
import { GoogleDriveRow } from "./GoogleDrive";
import { humanError } from "@/services/humanError";
import { keyNote, useKeyStorage } from "@/services/keyStorage";

// ——— Vous › Services connectés ———

/**
 * Tous les comptes et clés que l'on relie à iBox, réunis en une page : chaque fonction qui en a
 * besoin (succès, jaquettes, manuels, stickers…) renvoie ici. Les clés vont dans le coffre du
 * système, jamais dans les réglages, et ne sont jamais réaffichées.
 */
export function ServicesPage() {
  const s = useSettings();
  const caps = useCapabilities();
  const android = usePlatform((p) => !!p.android);
  const keys = useKeyStorage();
  return (
    <>
      <Group title="RetroAchievements" icon="trophy" note="Succès des jeux rétro : votre pseudo et votre clé Web API, sur retroachievements.org › Paramètres.">
        <Row label="Compte RetroAchievements" note={keyNote(keys)}>
          <RetroAchievementsKey />
        </Row>
        {isTauri() && (
          <Row
            label="Connecter mes émulateurs"
            note={
              // Android : seuls RetroArch et les émulateurs rangés dans le stockage partagé sont accessibles (docs/ANDROID.md §28)
              android
                ? "Ce sont les émulateurs qui débloquent les succès. Votre mot de passe sert une seule fois et n'est pas gardé : iBox passe le jeton de connexion à RetroArch à chaque lancement, et l'écrit dans PPSSPP quand son dossier PSP est dans la mémoire du téléphone."
                : "Ce sont les émulateurs qui débloquent les succès. Votre mot de passe sert une seule fois et n'est pas gardé : iBox range le jeton de connexion et l'écrit dans DuckStation, PCSX2, Dolphin, PPSSPP et RetroArch au lancement d'un jeu, sauf s'ils sont déjà connectés."
            }
          >
            <RetroAchievementsEmulators />
          </Row>
        )}
      </Group>
      {!android && (
        <Group title="Discord" icon="chat">
          <Row label="Afficher mon activité sur Discord" note="Vos amis Discord voient le jeu auquel vous jouez et l'écran d'iBox où vous êtes. Discord doit être ouvert sur cet appareil.">
            <Toggle checked={s.discordPresence === true} onChange={(v) => s.set("discordPresence", v)} label="Afficher mon activité sur Discord" />
          </Row>
        </Group>
      )}
      {/* Android aussi : même ligne que dans Stockage et sauvegardes (docs/ANDROID.md §29, §38) */}
      {isTauri() && (
        <Group title="Google Drive" icon="globe" note="Les sauvegardes de vos jeux, retrouvées sur vos autres appareils avec iBox. Réglages des copies dans Système › Stockage et sauvegardes.">
          <GoogleDriveRow />
        </Group>
      )}
      {caps.pcGames && <SteamService />}
      <Group title="SteamGridDB" icon="front" note="Jaquettes et logos de la communauté, y compris pour la Switch. Clé gratuite sur steamgriddb.com › Préférences › API.">
        <SteamGridDbKey />
      </Group>
      <Group title="iiDB" icon="database">
        <div className="border-none">
          <IidbPanel part="account" />
        </div>
      </Group>
      <Group title="ScreenScraper" icon="manual" note="Facultatif. Un compte gratuit sur screenscraper.fr vous donne votre propre quota : tranches, dos et manuels arrivent plus vite et plus sûrement quand le service est chargé.">
        <ScreenScraperService Row={Row} />
      </Group>
      <GiphyKey />
    </>
  );
}

/** Steam : clé API Web (jeux possédés, Famille Steam), seulement si Steam est sur ce PC. */
function SteamService() {
  const [steam, setSteam] = useState<PcConnector | null | undefined>(undefined);
  const syncPc = useLibrary((l) => l.syncPc);
  const reload = useCallback(() => {
    if (!isTauri()) return setSteam(null);
    void pcApi.connectors().then((list) => setSteam(list.find((c) => c.id === "steam") ?? null), () => setSteam(null));
  }, []);
  useEffect(reload, [reload]);
  return (
    <Group title="Steam" icon="gamepad" note="Facultatif : la clé API Web Steam ajoute les jeux possédés mais non installés, et ceux de la Famille Steam.">
      {steam === undefined ? null : steam?.present && steam.hasKey !== null ? (
        <div className="border-none">
          <SteamKey has={!!steam.hasKey} onChange={() => { reload(); void syncPc(); }} />
        </div>
      ) : (
        <Row label="Steam introuvable" note="Steam n'a pas été trouvé sur ce PC : choisissez son dossier dans Jeux › Sources de jeux.">
          <span />
        </Row>
      )}
    </Group>
  );
}

/** Clé SteamGridDB : vérifiée puis rangée dans le coffre ; les jeux encore sans jaquette sont relancés. */
function SteamGridDbKey() {
  const native = useLibrary((l) => l.native);
  const fetchMetadata = useLibrary((l) => l.fetchMetadata);
  const keys = useKeyStorage();
  const [status, setStatus] = useState<MetadataStatus | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const refresh = useCallback(() => {
    if (native) void metadataApi.status().then(setStatus).catch(() => undefined);
  }, [native]);
  useEffect(refresh, [refresh]);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      setMessage({ tone: "ok", text: ok });
      refresh();
      return true;
    } catch (e) {
      sound.play("error");
      setMessage({ tone: "error", text: humanError(e) });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    const ok = await run(async () => {
      await metadataApi.setKey("steamgriddb", key);
      setKey("");
    }, keys === "windows" ? "Clé vérifiée et enregistrée dans le Gestionnaire d'identifiants Windows." : keys === "system" ? "Clé vérifiée et enregistrée dans le trousseau du système." : "Clé vérifiée et enregistrée sur cet appareil.");
    if (!ok) return;
    saved();
    // les jeux encore sans jaquette sont relancés aussitôt (jaquette, fond, logo)
    const missing = useLibrary
      .getState()
      .games.filter((g) => g.dbId !== undefined && !(g.media ?? []).some((m) => m.kind === "front" || m.kind === "full"))
      .map((g) => g.dbId!);
    if (missing.length) void fetchMetadata(missing);
  };
  if (!native) {
    return (
      <Row label="Clé SteamGridDB" note="Disponible dans l'application Windows.">
        <span />
      </Row>
    );
  }
  return (
    <>
      <Row label="Clé SteamGridDB" note={status?.steamgriddbKey ? (keys === "windows" ? "Clé enregistrée (coffre Windows)" : keys === "system" ? "Clé enregistrée (trousseau du système)" : "Clé enregistrée sur cet appareil") : undefined}>
        {status?.steamgriddbKey ? (
          <Button cue="back" disabled={busy} onClick={() => void run(() => metadataApi.deleteKey("steamgriddb"), "Clé supprimée.")}>
            Supprimer
          </Button>
        ) : (
          <div className="flex items-center gap-2">
            <input
              data-focusable
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && key.trim()) { e.preventDefault(); void save(); } }}
              placeholder="Clé API SteamGridDB"
              aria-label="Clé API SteamGridDB"
              className="ibox-focusable h-11 w-[16rem] rounded-full bg-cream-deep px-4 font-mono text-[0.85rem] text-ink [--ring-radius:999px]"
            />
            <Button variant="primary" icon="key" disabled={!key.trim() || busy} onClick={() => void save()}>
              {busy ? "Vérification…" : "Enregistrer"}
            </Button>
          </div>
        )}
      </Row>
      {message && <p role="status" className={`pb-3 text-[0.85rem] font-bold ${message.tone === "ok" ? "text-mint-deep" : "text-peach-deep"}`}>{message.text}</p>}
    </>
  );
}

/**
 * Stickers animés des décorations de l'accueil (GIPHY) : la famille « Animés » n'apparaît dans la
 * fenêtre de décoration qu'une fois la clé enregistrée.
 */
function GiphyKey() {
  const native = useLibrary((l) => l.native);
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { invoke<boolean>("giphy_key_status").then(setHasKey, () => setHasKey(false)); }, []);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await invoke("provider_key_set", { provider: "giphy", key });
      setKey("");
      setHasKey(true);
      saved();
    } catch (e) {
      setError(humanError(e));
      sound.play("error");
    } finally { setBusy(false); }
  };
  return (
    <Group title="GIPHY" icon="smile" note="Des personnages animés à poser sur l'accueil, avec une clé GIPHY gratuite : sur developers.giphy.com, connectez-vous, « Create an API Key », choisissez « API », puis collez la clé ici.">
      <Row label="Clé GIPHY" note={!native ? "Disponible dans l'application Windows." : hasKey ? "Clé enregistrée : les stickers animés sont proposés dans les décorations." : undefined}>
        <div className="flex items-center gap-2">
          {hasKey && <Icon name="check" size="1.1em" className="text-mint-deep" />}
          <input
            data-focusable
            type="password"
            value={key}
            disabled={!native || busy}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && key.trim().length >= 16) { e.preventDefault(); void save(); } }}
            placeholder={hasKey ? "Remplacer la clé" : "Clé API GIPHY"}
            aria-label="Clé API GIPHY"
            className="ibox-focusable h-11 w-[16rem] rounded-full bg-cream-deep px-4 font-bold text-ink [--ring-radius:999px] disabled:opacity-50"
          />
          <Button icon="key" disabled={!native || busy || key.trim().length < 16} onClick={() => void save()}>Enregistrer</Button>
        </div>
      </Row>
      {error && <p role="alert" className="pb-3 text-[0.85rem] font-bold text-peach-deep">{error}</p>}
    </Group>
  );
}

/** Connexion des émulateurs à RetroAchievements (`ra_login.rs`) : mot de passe envoyé une fois. */
export function RetroAchievementsEmulators() {
  const [user, setUser] = useState<string | null>();
  const [username, setUsername] = useState(() => useSettings.getState().raUsername ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  useEffect(() => {
    void invoke<string | null>("ra_emulators_status").then(setUser, () => setUser(null));
  }, []);
  if (user === undefined) return null;
  if (user) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">
          Émulateurs connectés : <b data-no-i18n>{user}</b>
        </span>
        <Button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await invoke("ra_emulators_logout");
              setUser(null);
              setResult("Jeton oublié. Les émulateurs déjà connectés le restent.");
            } catch (e) {
              setResult(humanError(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          Oublier
        </Button>
        {result && <span role="status">{result}</span>}
      </div>
    );
  }
  return (
    <form
      className="flex flex-wrap gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setResult("");
        try {
          const name = await invoke<string>("ra_emulators_login", { username: username.trim(), password });
          setPassword("");
          setUser(name);
          setResult("");
          saved();
        } catch (err) {
          setResult(humanError(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <input data-focusable aria-label="Pseudo RetroAchievements" placeholder="Pseudo RetroAchievements" maxLength={32} autoComplete="username" value={username}
        onChange={(e) => setUsername(e.target.value)} className="ibox-focusable rounded-full bg-cream-deep px-3 py-2" />
      <input data-focusable type="password" aria-label="Mot de passe RetroAchievements" placeholder="Mot de passe" autoComplete="current-password" value={password}
        onChange={(e) => setPassword(e.target.value)} className="ibox-focusable rounded-full bg-cream-deep px-3 py-2" />
      <Button type="submit" variant="primary" disabled={busy || !username.trim() || !password}>
        Connecter
      </Button>
      {result && <span role="status">{result}</span>}
    </form>
  );
}
