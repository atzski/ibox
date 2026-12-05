import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { EMULATOR_TEXT } from "@/domain/emulatorTexts";
import type { ConsoleInfo } from "@/domain/platformCatalog";
import { LISTED } from "@/domain/recommend";
import { useNav } from "@/app/navigation";
import { emulatorsApi, formatBytes, installedOf, packageOf, useEmulators } from "@/services/emulators";
import { useLauncher } from "@/services/launcher";
import { useLibrary } from "@/services/library";
import { listSummary, useNextgen } from "@/services/nextgen";
import { usePlatform } from "@/services/platform";
import { sound } from "@/services/sound";
import { tr } from "@/i18n";
import { humanError } from "@/services/humanError";

/**
 * PS5 et Xbox Series X|S : blocs « Depuis ma console » et « Dans le cloud » de la fiche, et
 * compléments de « Votre collection » (docs/NEXTGEN.md §3.4). Le nom « Remote Play » est réservé
 * au jeu à distance entre amis d'iBox : il n'apparaît jamais ici.
 */

const COMPANION: Record<string, { pkg: string; text: string }> = {
  ps5: { pkg: "chiaki-ng", text: "Jouez sur ce PC aux jeux de votre PS5, diffusés depuis la console." },
  xboxseries: { pkg: "greenlight", text: "Jouez sur ce PC aux jeux de votre Xbox, diffusés depuis la console." },
};

export function hasNextgenBlocks(id: string): boolean {
  return id in COMPANION;
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-6">
      <h3 className="mb-2 text-[0.98rem] font-extrabold text-ink">{title}</h3>
      {children}
    </div>
  );
}

/** Depuis ma console : chiaki-ng (PS5) ou Greenlight (Xbox), installés et ouverts par iBox. */
export function FromConsole({ info }: { info: ConsoleInfo }) {
  const c = COMPANION[info.id];
  const overview = useEmulators((s) => s.overview);
  const progress = useEmulators((s) => (c ? s.progress[c.pkg] : undefined));
  const emulators = useLauncher((s) => s.emulators);
  const [error, setError] = useState<string | null>(null);
  if (!c) return null;
  const pkg = packageOf(overview, c.pkg);
  const installed = installedOf(overview, c.pkg);
  const registered = emulators.find((e) => e.packageId === c.pkg);
  const running = !!progress && !["done", "error", "cancelled"].includes(progress.stage);
  return (
    <Block title="Depuis ma console">
      <p className="max-w-[36rem] text-[0.9rem] leading-relaxed font-semibold text-ink-soft">{c.text}</p>
      {pkg && <p className="mt-1 max-w-[36rem] text-[0.8rem] font-semibold text-ink-faint">{EMULATOR_TEXT[pkg.id]?.why}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        {running ? (
          <span className="text-[0.84rem] font-bold text-ink-soft">
            {progress!.stage === "downloading" && progress!.total
              ? tr(`Téléchargement de ${pkg?.name ?? c.pkg} : ${formatBytes(progress!.received)} sur ${formatBytes(progress!.total)}`)
              : tr(`Installation de ${pkg?.name ?? c.pkg}…`)}
          </span>
        ) : installed && registered ? (
          <Button
            icon="open"
            onClick={() => {
              setError(null);
              sound.play("open");
              void emulatorsApi.openEmulator(registered.id).catch((e) => setError(humanError(e)));
            }}
          >
            {tr(`Ouvrir ${pkg?.name ?? c.pkg}`)}
          </Button>
        ) : pkg?.automatic ? (
          <Button icon="download" onClick={() => void useEmulators.getState().install(c.pkg)}>
            {tr(`Installer ${pkg.name}`)}
          </Button>
        ) : null}
        {pkg && (
          <button
            data-focusable
            className="ibox-focusable rounded-full px-1 text-[0.82rem] font-bold text-accent-text underline-offset-2 hover:underline [--ring-radius:999px]"
            onClick={() => void emulatorsApi.openUrl(pkg.homepage).catch(() => undefined)}
          >
            Site officiel
          </button>
        )}
      </div>
      {progress?.stage === "error" && <p className="mt-2 text-[0.8rem] font-bold text-peach-deep">{progress.message}</p>}
      {error && <p className="mt-2 text-[0.8rem] font-bold text-peach-deep">{error}</p>}
    </Block>
  );
}

/** Dans le cloud (Xbox seulement) : Xbox Cloud Gaming dans le navigateur. */
export function CloudBlock({ info }: { info: ConsoleInfo }) {
  if (info.id !== "xboxseries") return null;
  return (
    <Block title="Dans le cloud">
      <p className="max-w-[36rem] text-[0.9rem] leading-relaxed font-semibold text-ink-soft">
        Xbox Cloud Gaming fait tourner les jeux sur les serveurs de Microsoft. Abonnement Game Pass Ultimate requis.
      </p>
      <div className="mt-3">
        <Button icon="globe" onClick={() => void emulatorsApi.openUrl("https://www.xbox.com/play").catch(() => undefined)}>
          Ouvrir Xbox Cloud Gaming
        </Button>
      </div>
    </Block>
  );
}

/** Xbox Series sous Linux ou Android : pas proposé, dit clairement. */
export function NotOnThisSystem({ info }: { info: ConsoleInfo }) {
  const linux = usePlatform((p) => p.os === "linux" && !p.android);
  if (info.id !== "xboxseries" || !linux) return null;
  return (
    <p className="mb-4 max-w-[36rem] rounded-2xl bg-cream-deep/70 px-4 py-3 text-[0.9rem] leading-relaxed font-semibold text-ink-soft">
      Les jeux Xbox Series ne se lancent que sous Windows : XSEmu n'existe pas pour Linux ni pour le Steam Deck.
    </p>
  );
}

/** Compléments de « Votre collection » : compatibilité, formats non lisibles, jeux Xbox sur PC. */
export function CollectionExtras({ info }: { info: ConsoleInfo }) {
  const lists = useNextgen((s) => s.lists);
  const unreadable = useNextgen((s) => s.unreadable);
  const os = usePlatform((p) => (p.os === "linux" ? "linux" : "windows"));
  const games = useLibrary((s) => s.games);
  const go = useNav((s) => s.go);
  const overview = useEmulators((s) => s.overview);
  const listed = LISTED[info.id];
  useEffect(() => {
    if (listed) useNextgen.getState().loadLists();
    useNextgen.getState().loadUnreadable();
  }, [listed]);
  const prefix = info.id === "ps4" ? "CUSA" : "PPSA";
  const summaries = (listed ?? []).map((id) => ({ id, s: listSummary(lists.find((l) => l.source === id), os, prefix), list: lists.find((l) => l.source === id) })).filter((x) => x.s);
  const mine = unreadable.filter((u) => u.platformId === info.id);
  const total = mine.reduce((n, u) => n + u.count, 0);
  const pcXbox = useMemo(() => (info.id === "xboxseries" ? games.filter((g) => g.platformId === "pc" && g.pcInstalls?.some((i) => i.source === "xbox")).length : 0), [games, info.id]);
  if (!summaries.length && !total && info.id !== "xboxseries") return null;
  const consoleName = info.id === "ps5" ? "PS5" : info.id === "ps4" ? "PS4" : "Xbox";
  const exts = mine.map((u) => u.ext).join(", ");
  return (
    <div className="mt-4 flex flex-col gap-2 text-[0.86rem] font-semibold text-ink-soft">
      {summaries.map(({ id, s, list }) => (
        <p key={id}>
          <span>{s!.inGame > 1 ? tr(`${s!.inGame} jeux « En jeu » sur ${s!.tested} testés`) : tr(`${s!.inGame} jeu « En jeu » sur ${s!.tested} testés`)}</span>
          <span> · </span>
          <button
            data-focusable
            className="ibox-focusable rounded-full px-1 font-bold text-accent-text underline-offset-2 hover:underline [--ring-radius:999px]"
            onClick={() => void emulatorsApi.openUrl(list!.page).catch(() => undefined)}
          >
            {tr(`liste officielle de ${packageOf(overview, id)?.name ?? id}`)}
          </button>
        </p>
      ))}
      {total > 0 && (
        <p className="max-w-[36rem] rounded-2xl bg-peach-soft/60 px-3.5 py-2.5 text-peach-deep">
          {info.id === "xboxseries"
            ? total > 1
              ? tr(`${total} fichiers Xbox dans un format que XSEmu ne lit pas (${exts}) : il faut le jeu extrait en dossier.`)
              : tr(`1 fichier Xbox dans un format que XSEmu ne lit pas (${exts}) : il faut le jeu extrait en dossier.`)
            : total > 1
              ? tr(`${total} fichiers ${consoleName} dans un format que KytyPS5 ne lit pas (${exts}) : extrayez-les en dossier ou convertissez-les en .zar.`)
              : tr(`1 fichier ${consoleName} dans un format que KytyPS5 ne lit pas (${exts}) : extrayez-le en dossier ou convertissez-le en .zar.`)}
        </p>
      )}
      {info.id === "xboxseries" && (
        <p>
          <span>{pcXbox > 0 ? tr(`Vos jeux Xbox sur PC (${pcXbox}) sont dans la bibliothèque PC.`) : "Vos jeux Xbox sur PC apparaissent dans la bibliothèque PC."}</span>{" "}
          <button
            data-focusable
            className="ibox-focusable rounded-full px-1 font-bold text-accent-text underline-offset-2 hover:underline [--ring-radius:999px]"
            onClick={() => go({ name: "library", platformId: "pc" })}
          >
            Voir les jeux PC
          </button>
        </p>
      )}
    </div>
  );
}
