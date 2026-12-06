import { useEffect, useState } from "react";
import type { Game } from "@/domain/types";
import { isTauri } from "@/services/native";
import { humanError } from "@/services/humanError";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";

/**
 * Mises à jour et DLC Wii U et Switch trouvés dans les fichiers du joueur et rattachés au jeu
 * par le scan (`src-tauri/src/scanner/addons.rs`), avec leur installation dans Cemu ou Eden
 * (`src-tauri/src/game_addons.rs`). iBox ne télécharge jamais rien.
 */

interface AddonView {
  path: string;
  kind: "update" | "dlc";
  format: "wiiu_folder" | "wiiu_encrypted" | "switch_package";
  titleId: string;
  version?: number | null;
  installed: boolean;
  installable: boolean;
}

interface GameAddonsState {
  addons: AddonView[];
  included: { kind: "update" | "dlc"; version?: number | null }[];
  emulator?: "cemu" | "eden" | null;
  emulatorName?: string | null;
  blocked?: "no_emulator" | "unsupported" | "cemu_mlc" | "eden_config" | "missing_files" | null;
}

const PLATFORMS = new Set(["wiiu", "switch", "switch2"]);
const EMULATORS = { cemu: "Cemu", eden: "Eden" } as const;

const BLOCKED: Record<NonNullable<GameAddonsState["blocked"]>, string> = {
  no_emulator: "Choisissez l’émulateur de ce jeu pour installer ces contenus.",
  unsupported: "iBox sait les installer dans Cemu (Wii U) et Eden (Switch).",
  cemu_mlc: "Lancez Cemu une fois pour qu’il crée son dossier mlc01, puis réessayez.",
  eden_config: "Lancez Eden une fois pour qu’il crée ses réglages, puis réessayez.",
  missing_files: "Certains de ces fichiers sont introuvables : disque débranché ?",
};

/** Version lisible : Wii U « v208 », Switch « v65536 » (nombre tel que l'écrit la console). */
const versionText = (v?: number | null) => (v ? `v${v}` : "");

async function call(cmd: string, gameId: number): Promise<GameAddonsState> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<GameAddonsState>(cmd, { gameId });
}

export function GameAddons({ game }: { game: Game }) {
  const gameId = game.dbId;
  const shown = isTauri() && gameId !== undefined && PLATFORMS.has(game.platformId) && !game.missing;
  const [state, setState] = useState<GameAddonsState | null>(null);
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!shown) return;
    let alive = true;
    setState(null);
    setDone(false);
    setError(null);
    call("game_addons", gameId!).then((s) => alive && setState(s)).catch(() => alive && setState(null));
    return () => {
      alive = false;
    };
  }, [shown, gameId]);

  if (!shown || !state || (state.addons.length === 0 && state.included.length === 0)) return null;

  const install = async () => {
    setBusy(true);
    setError(null);
    setPercent(null);
    const { listen } = await import("@tauri-apps/api/event");
    const off = await listen<{ gameId: number; done: number; total: number }>("game-addons://progress", (e) => {
      if (e.payload.gameId === gameId && e.payload.total > 0) setPercent(Math.floor((e.payload.done * 100) / e.payload.total));
    });
    try {
      setState(await call("install_game_addons", gameId!));
      setDone(true);
    } catch (e) {
      setError(humanError(e));
    } finally {
      off();
      setBusy(false);
      setPercent(null);
    }
  };

  const emulator = state.emulator ? EMULATORS[state.emulator] : null;
  const waiting = state.addons.filter((a) => a.installable && !a.installed);
  const encrypted = state.addons.some((a) => a.format === "wiiu_encrypted" && !a.installed);

  return (
    <div role="note" className="mt-4 rounded-lg bg-[var(--accent-soft)] px-4 py-3 text-[0.88rem] text-accent-text">
      <div className="flex items-center gap-2 font-semibold">
        <Icon name="update" className="shrink-0" />
        <span>Mises à jour et DLC trouvés dans vos fichiers</span>
      </div>
      <ul className="mt-2 grid gap-1">
        {state.included.map((a, i) => (
          <li key={`inclus-${i}`} className="flex items-baseline gap-2">
            <span className="font-semibold">{a.kind === "update" ? "Mise à jour" : "DLC"}</span>
            <span data-no-i18n className="tabular-nums opacity-75">{versionText(a.version)}</span>
            <span className="ml-auto opacity-75">Inclus dans le jeu</span>
          </li>
        ))}
        {state.addons.map((a) => (
          <li key={a.path} className="flex items-baseline gap-2" title={a.path}>
            <span className="font-semibold">{a.kind === "update" ? "Mise à jour" : "DLC"}</span>
            <span data-no-i18n className="tabular-nums opacity-75">{versionText(a.version)}</span>
            <span className="ml-auto inline-flex items-center gap-1 opacity-75">
              {a.installed && <Icon name="check" size="0.9em" />}
              {a.installed ? "Installé" : a.format === "wiiu_encrypted" ? "À installer depuis Cemu" : "Pas encore installé"}
            </span>
          </li>
        ))}
      </ul>
      {emulator && waiting.length > 0 && !state.blocked && (
        <Button className="mt-3" icon="download" disabled={busy} onClick={() => void install()}>
          {busy ? (percent !== null ? `Copie… ${percent} %` : "Installation…") : `Installer dans ${emulator}`}
        </Button>
      )}
      {state.blocked && state.addons.some((a) => !a.installed) && (
        <p className="mt-2 opacity-85">{BLOCKED[state.blocked]}</p>
      )}
      {encrypted && <p className="mt-2 opacity-85">Format chiffré : installez-le depuis Cemu (Fichier › Installer un jeu, une mise à jour ou un DLC).</p>}
      {done && state.emulator === "eden" && <p className="mt-2 opacity-85">Eden les chargera au prochain lancement du jeu.</p>}
      {error && <p className="mt-2 font-semibold text-peach-deep">{error}</p>}
    </div>
  );
}
