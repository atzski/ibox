import { useEffect, useMemo, useState } from "react";
import { useSettings, type Region } from "@/services/settings";
import { Button, Segmented } from "@/components/ui/Button";
import { sound } from "@/services/sound";
import { FoldersPanel } from "@/components/library/FoldersPanel";
import { MetadataPanel } from "@/components/library/MetadataPanel";
import { ScreenScraperService } from "@/components/manual/ManualSettings";
import { EmulatorsPanel } from "@/components/library/EmulatorsPanel";
import { IidbPanel } from "@/components/assets/IidbPanel";
import { ConsolesPanel } from "@/components/extras/ConsolesPanel";
import { AndroidConsolesPanel } from "@/components/android/AndroidConsolesPanel";
import { PcSettingsPanel } from "@/components/pc/PcSettingsPanel";
import { useCapabilities } from "@/services/capabilities";
import { usePlatform } from "@/services/platform";
import { CoverImage } from "@/components/game/CoverImage";
import { countByPlatform, setGameHidden, useLibrary } from "@/services/library";
import type { Game } from "@/domain/types";
import { PLATFORMS, getPlatform } from "@/domain/platforms";
import { isHidden, sourceInfo } from "@/services/pc";
import { DuplicatesButton } from "./SystemPage";
import { savesApi, type SaveSettings, type SyncStatus } from "@/services/extras";
import { Group, RoundButton, Row, Toggle } from "./ui";
import { GoogleDriveRow } from "./GoogleDrive";
import { humanError } from "@/services/humanError";
import { androidApi } from "@/services/android";

// ——— Jeux › Sources de jeux ———

export function SourcesPage() {
  const caps = useCapabilities();
  return (
    <>
      <Group title="Dossiers de jeux" icon="folder">
        <div className="border-none">
          <FoldersPanel />
        </div>
      </Group>
      {caps.pcGames && (
        <Group title="Boutiques PC" icon="gamepad">
          <div className="border-none">
            <PcSettingsPanel />
          </div>
        </Group>
      )}
    </>
  );
}

// ——— Jeux › Bibliothèque ———

export function LibraryPage() {
  const s = useSettings();
  return (
    <>
      <Group title="Préférences" icon="globe">
        <Row label="Région préférée" note="Jaquettes et titres de vos jeux de console dans cette région, quand elle existe, même pour un jeu d'une autre région ; un changement les recherche à nouveau (vos images choisies à la main restent)">
          <Segmented<Region>
            label="Région préférée"
            value={s.preferredRegion}
            onChange={(v) => {
              if (v === s.preferredRegion) return;
              s.set("preferredRegion", v);
              // jaquettes des jeux de console reprises dans la nouvelle région (jeux PC et
              // applications Android : pas de région)
              const ids = useLibrary
                .getState()
                .realGames.filter((g) => g.dbId !== undefined && g.platformId !== "pc" && g.platformId !== "android")
                .map((g) => g.dbId as number);
              if (ids.length) void useLibrary.getState().fetchMetadata(ids, { force: true });
            }}
            options={[
              { value: "PAL", label: "Europe" },
              { value: "NTSC-U", label: "États-Unis" },
              { value: "NTSC-J", label: "Japon" },
            ]}
          />
        </Row>
        <Row label="Regrouper les doublons" note="Réunit les régions, révisions et copies d’un même jeu sur une seule fiche ; on choisit la version avant de jouer">
          <DuplicatesButton />
        </Row>
      </Group>
      <HiddenGamesGroup />
    </>
  );
}

// ——— Jeux › Consoles et émulateurs ———

export function ConsolesPage() {
  const caps = useCapabilities();
  const android = usePlatform((p) => !!p.android);
  return (
    <>
      <Group title="Réglages par console" icon="gamepad" note="Chaque console : son émulateur, le plein écran, les paramètres de lancement et où vont les sauvegardes.">
        <div className="border-none">
          {/* Android : émulateurs Android (table d'ES-DE), docs/ANDROID.md §17 */}
          {android ? <AndroidConsolesPanel /> : <ConsolesPanel />}
        </div>
      </Group>
      <PlatformsGroup />
      {caps.pcEmulators && (
        <Group title="Émulateurs installés" icon="disc">
          <div className="border-none">
            <EmulatorsPanel />
          </div>
        </Group>
      )}
    </>
  );
}

/**
 * Sauvegardes de jeu : réglages natifs (`saves/settings.json`, src-tauri/src/saves), les mêmes
 * que dans le panneau « Sauvegardes » des fiches. Absent hors de l'application (aperçu web).
 */
export function SavesGroup() {
  const android = usePlatform((p) => !!p.android);
  const [settings, setSettings] = useState<SaveSettings | null>(null);
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState<"busy" | { found: number; copied: number } | null>(null);
  const backupAll = () => {
    setAll("busy");
    setError(null);
    savesApi.backupAll().then(setAll, (e) => {
      setAll(null);
      setError(humanError(e));
    });
  };
  useEffect(() => {
    savesApi.settings().then(setSettings, () => setSettings(null));
    savesApi.syncStatus().then(setStatus, () => setStatus(null));
    // première synchronisation finie en arrière-plan : état à jour
    let off: (() => void) | undefined;
    let alive = true;
    void savesApi.onDrive(() => savesApi.syncStatus().then(setStatus, () => undefined)).then((f) => (alive ? (off = f) : f()));
    return () => {
      alive = false;
      off?.();
    };
  }, []);
  if (!settings) return null;
  const change = (next: SaveSettings) => {
    setSettings(next);
    setError(null);
    savesApi.settings(next).then(
      (saved) => {
        setSettings(saved);
        savesApi.syncStatus().then(setStatus, () => undefined);
      },
      (e) => {
        setSettings(settings);
        setError(humanError(e));
      },
    );
  };
  const choose = async () => {
    // Android : sélecteur d'iBox (un chemin de fichiers, pas une adresse content://)
    if (android) {
      const dir = await androidApi.pickPlainFolder("Dossier de synchronisation", settings.syncDir ?? null);
      if (dir) change({ ...settings, syncDir: dir });
      return;
    }
    const { open } = await import("@tauri-apps/plugin-dialog");
    const dir = await open({ directory: true, multiple: false, title: "Dossier de synchronisation" });
    if (typeof dir === "string") change({ ...settings, syncDir: dir });
  };
  const others = (status?.devices ?? []).filter((d) => d.name !== status?.device);
  return (
    <Group title="Sauvegardes de jeu" icon="disc" note="iBox copie les sauvegardes de vos jeux dans son dossier de données. Retrouvez-les, remettez-les ou ajoutez-en depuis le bouton « Sauvegardes » de chaque fiche.">
      <Row label="Copie automatique à la fin d'une partie" note="Seulement si la sauvegarde a changé pendant la partie">
        <Toggle checked={settings.auto} onChange={(auto) => change({ ...settings, auto })} label="Copie automatique à la fin d'une partie" />
      </Row>
      <Row label="Copies gardées" note="Pour chaque jeu. Les copies faites avant une restauration sont gardées à part (3 au plus).">
        <div className="flex items-center gap-2">
          <RoundButton icon="minus" label="Moins de copies" disabled={settings.keep <= 1} onClick={() => change({ ...settings, keep: settings.keep - 1 })} />
          <span className="w-7 text-center font-extrabold text-ink" data-no-i18n>
            {settings.keep}
          </span>
          <RoundButton icon="plus" label="Plus de copies" disabled={settings.keep >= 5} onClick={() => change({ ...settings, keep: settings.keep + 1 })} />
        </div>
      </Row>
      <Row label="Copier toutes les sauvegardes" note="Cherche les sauvegardes de tous vos jeux et copie celles qui ont changé. Utile avant de changer d'ordinateur, ou pour envoyer d'un coup vos sauvegardes vers vos autres appareils.">
        <div className="flex flex-wrap items-center justify-end gap-2">
          {all && all !== "busy" && (
            <span className="text-[0.82rem] font-bold text-ink-soft">
              <span data-no-i18n>{all.copied}</span> <span>{all.copied > 1 ? "copies faites" : "copie faite"}</span> <span>·</span> <span data-no-i18n>{all.found}</span>{" "}
              <span>{all.found > 1 ? "jeux avec sauvegarde" : "jeu avec sauvegarde"}</span>
            </span>
          )}
          <Button icon="copy" disabled={all === "busy"} onClick={backupAll}>
            {all === "busy" ? "Recherche…" : "Tout copier"}
          </Button>
        </div>
      </Row>
      <GoogleDriveRow
        onChange={() => {
          savesApi.settings().then(setSettings, () => undefined);
          savesApi.syncStatus().then(setStatus, () => undefined);
        }}
      />
      {!settings.drive && (
        <Row
          label="Dossier de synchronisation"
          note="Un dossier que votre propre outil synchronise (Google Drive pour ordinateur, OneDrive, Dropbox, Syncthing). iBox y dépose ses copies ; vos autres appareils avec iBox les retrouvent avant de lancer le jeu, avec le même émulateur."
        >
          <div className="flex flex-wrap items-center justify-end gap-2">
            {settings.syncDir ? (
              <>
                <span className="max-w-[16rem] truncate text-[0.82rem] font-bold text-ink-soft" title={settings.syncDir} data-no-i18n>
                  {settings.syncDir}
                </span>
                <Button icon="folder" onClick={() => void choose()}>
                  Changer
                </Button>
                <Button variant="ghost" icon="x" onClick={() => change({ ...settings, syncDir: null })}>
                  Arrêter
                </Button>
              </>
            ) : (
              <Button icon="folder" onClick={() => void choose()}>
                Choisir un dossier
              </Button>
            )}
          </div>
        </Row>
      )}
      {status?.missing && <p className="px-1 text-[0.85rem] font-bold text-peach-deep">Dossier de synchronisation introuvable : rebranchez le disque ou rouvrez votre outil de synchronisation.</p>}
      {settings.drive && status && (
        <p className="px-1 text-[0.82rem] font-semibold text-ink-soft">
          {others.length ? (
            <>
              <span>Autres appareils sur ce Google Drive :</span> <span data-no-i18n>{others.map((d) => d.name).join(", ")}</span>
            </>
          ) : (
            "Aucun autre appareil pour l'instant : connectez le même compte Google dans iBox sur votre Steam Deck ou votre autre PC."
          )}
        </p>
      )}
      {!settings.drive && settings.syncDir && status && !status.missing && (
        <p className="px-1 text-[0.82rem] font-semibold text-ink-soft">
          {others.length ? (
            <>
              <span>Autres appareils vus dans ce dossier :</span> <span data-no-i18n>{others.map((d) => d.name).join(", ")}</span>
            </>
          ) : (
            "Aucun autre appareil pour l'instant : choisissez le même dossier dans iBox sur votre Steam Deck ou votre autre PC."
          )}
        </p>
      )}
      {error && (
        <p className="px-1 text-[0.85rem] font-bold text-peach-deep" data-no-i18n>
          {error}
        </p>
      )}
    </Group>
  );
}

/**
 * Consoles affichées : une console coupée ici disparaît de toute la bibliothèque (accueil,
 * collection, recherche, onglet Consoles) ; ses jeux restent sur le disque et en base.
 * « PC » masque tous les jeux PC, boutiques comprises.
 */
function PlatformsGroup() {
  const realGames = useLibrary((l) => l.realGames);
  const hidden = useSettings((s) => s.hiddenPlatforms);
  const set = useSettings((s) => s.set);
  const off = useMemo(() => new Set(hidden ?? []), [hidden]);
  // consoles qui ont des jeux, plus celles déjà masquées (pour pouvoir les réafficher)
  const rows = useMemo(() => {
    const counts = countByPlatform(realGames.filter((g) => !isHidden(g)));
    return PLATFORMS.filter((p) => counts.has(p.id) || off.has(p.id)).map((p) => ({ p, n: counts.get(p.id) ?? 0 }));
  }, [realGames, off]);
  if (rows.length === 0) return null;
  const toggle = (id: string, show: boolean) => {
    const next = new Set(off);
    if (show) next.delete(id);
    else next.add(id);
    set("hiddenPlatforms", [...next]);
  };
  return (
    <Group title="Consoles affichées" icon="gamepad" note="Coupez une console pour masquer tous ses jeux dans iBox. Rien n’est supprimé : rallumez-la pour les retrouver.">
      {off.size > 0 && (
        <div className="mb-1 flex justify-end">
          <Button icon="reset" onClick={() => { set("hiddenPlatforms", []); sound.play("select"); }}>
            Tout afficher
          </Button>
        </div>
      )}
      <div data-nav-group="settings-platforms">
        {rows.map(({ p, n }) => (
          <Row key={p.id} label={p.name} note={n === 1 ? "1 jeu" : `${n} jeux`}>
            <Toggle checked={!off.has(p.id)} onChange={(v) => toggle(p.id, v)} label={p.name} />
          </Row>
        ))}
      </div>
    </Group>
  );
}

/** Jeux masqués depuis leur fiche (console ou PC, outils, logiciels…) : liste et réaffichage. */
function HiddenGamesGroup() {
  const realGames = useLibrary((l) => l.realGames);
  const hidden = useMemo(() => realGames.filter(isHidden).sort((a, b) => a.sortTitle.localeCompare(b.sortTitle)), [realGames]);
  const unhide = async (games: Game[]) => {
    await Promise.all(games.map((g) => setGameHidden(g, false)));
    sound.play("select");
  };
  return (
    <Group title={`Jeux masqués · ${hidden.length}`} icon="lock" note="Masqués depuis leur fiche, ils restent installés ; réaffichez-les ici.">
      <div className="border-none">
        {hidden.length === 0 ? (
          <p className="rounded-xl bg-cream-deep px-4 py-3 text-[0.9rem] font-semibold text-ink-soft">Aucun jeu masqué.</p>
        ) : (
          <>
            <div className="mb-3 flex justify-end">
              <Button icon="reset" onClick={() => void unhide(hidden)}>
                Tout réafficher
              </Button>
            </div>
            <div data-nav-group="settings-hidden" className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-3">
              {hidden.map((g) => (
                <div key={g.id} className="flex items-center gap-3 rounded-xl bg-cream-deep/70 p-2.5">
                  <div className="w-[3.2rem] shrink-0">
                    <CoverImage game={g} rounded="rounded-[0.45rem]" sheen={false} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[0.92rem] font-bold text-ink">{g.title}</div>
                    <div className="text-[0.75rem] font-semibold text-ink-soft">{g.platformId === "pc" && g.pcInstalls?.length ? g.pcInstalls.map((i) => sourceInfo(i.source).short).join(" · ") : getPlatform(g.platformId)?.name}</div>
                  </div>
                  <Button icon="reset" onClick={() => void unhide([g])}>
                    Réafficher
                  </Button>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </Group>
  );
}

// ——— Jeux › Jaquettes et informations ———

export function ImagesPage() {
  return (
    <>
      <Group title="Jaquettes et informations" icon="front">
        <div className="border-none">
          <MetadataPanel />
        </div>
      </Group>
      <Group title="Compte ScreenScraper" icon="key" note="Facultatif. Un compte gratuit sur screenscraper.fr vous donne votre propre quota : tranches, dos et manuels arrivent plus vite et plus sûrement quand le service est chargé.">
        <ScreenScraperService Row={Row} />
      </Group>
      <Group title="Illustrations des consoles" icon="database">
        <div className="border-none">
          <IidbPanel part="consoles" />
        </div>
      </Group>
    </>
  );
}
