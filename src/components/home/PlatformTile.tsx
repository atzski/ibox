import { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button, Segmented } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { CustomizeSheet } from "@/components/assets/CustomizeSheet";
import { ArtSearchPanel } from "@/components/assets/ArtSearchPanel";
import { useNav } from "@/app/navigation";
import { PLATFORMS, getPlatform } from "@/domain/platforms";
import { capabilities, platformOnDevice } from "@/services/capabilities";
import { emulatorsApi } from "@/services/emulators";
import { humanError } from "@/services/humanError";
import { useLauncher } from "@/services/launcher";
import { usePlatformArt } from "@/services/platformArt";
import { sound } from "@/services/sound";
import { roundSquare } from "@/art/roundSquare";
import "@/components/consoles/consoles.css";
import { defaultSize, MAX_IMAGE, newTileId, type Tile } from "@/services/homeTiles";
import type { ArtPic } from "@/services/artSearch";

/**
 * Case « Console ou émulateur » de l'accueil (1.0.65). Par défaut, l'image de la console de
 * l'onglet Consoles (icône du catalogue d'illustrations, sinon son logo) ; on la personnalise
 * avec la recherche commune (catalogue en tête, autres sources dessous) ou une image de l'appareil.
 * Une console ouvre sa bibliothèque ; un émulateur s'ouvre (Windows et Linux).
 */
export function PlatformTile({ tile, editing }: { tile: Tile; editing?: boolean }) {
  const view = usePlatformTileView(tile);
  return (
    <button
      data-focusable={editing ? undefined : true}
      tabIndex={editing ? -1 : undefined}
      onClick={() => view.open()}
      aria-label={view.label}
      className="ibox-focusable ibox-lift group flex h-full w-full flex-col items-center justify-center gap-2 rounded-tile [--ring-radius:var(--radius-tile)]"
    >
      <span className="grid min-h-0 w-full flex-1 place-items-center [container-type:size]">
        <PlatformFace src={view.src} color={view.color} label={view.label} />
      </span>
      {tile.config?.showName !== false && <span data-no-i18n className="font-game max-w-full truncate px-1 text-[1rem] text-ink">{view.label}</span>}
    </button>
  );
}

/** Ce que montre et ouvre une case Console : partagé par l'accueil en grille, en chaînes et sur Android. */
export function usePlatformTileView(tile: Tile) {
  const go = useNav((s) => s.go);
  const pid = tile.config?.platformId;
  const emuId = tile.config?.emulatorId;
  const platform = pid ? getPlatform(pid) : undefined;
  const emulator = useLauncher((s) => (emuId !== undefined ? s.emulators.find((e) => e.id === emuId) : undefined));
  const icon = usePlatformArt(pid ?? "", "platform_icon");
  const logo = usePlatformArt(pid ?? "", "platform_logo");
  const label = platform?.name ?? emulator?.name ?? tile.config?.label ?? "";
  return {
    label,
    src: tile.config?.image ?? icon ?? logo ?? null,
    color: platform?.theme.primary ?? "var(--accent)",
    open: () => {
      sound.play("enter");
      if (platform) go({ name: "library", platformId: platform.id });
      else if (emuId !== undefined) void emulatorsApi.openEmulator(emuId).catch(() => sound.play("error"));
    },
  };
}

/** L'image entière, sans plaque derrière (les icônes de console ont déjà leur forme) ; sans image, une plaque neutre avec son nom (pas de carte de couleur, §55). */
export function PlatformFace({ src, label }: { src: string | null; color?: string; label: string }) {
  if (src) {
    return (
      <span className="relative grid aspect-square w-[min(100cqw,100cqh)] place-items-center">
        <img src={src} alt="" draggable={false} onLoad={roundSquare} className="max-h-full max-w-full object-contain drop-shadow-[0_4px_6px_rgba(40,20,30,0.25)]" />
      </span>
    );
  }
  return (
    <span className="relative grid aspect-square w-[min(100cqw,100cqh)] place-items-center">
      <span data-no-i18n className="ibx-icon is-plain font-game">{label || <Icon name="gamepad" />}</span>
    </span>
  );
}

/** Image en ligne → petite image embarquée (WebP 512 px au plus) : la case reste belle hors ligne et dans un accueil partagé. */
async function embed(pic: ArtPic): Promise<string> {
  let buffer: ArrayBuffer | null = null;
  for (const url of [pic.url, pic.thumb]) {
    try { buffer = await invoke<ArrayBuffer>("image_fetch", { url }); break; } catch { /* suivant */ }
  }
  if (!buffer) throw new Error("Image indisponible.");
  const bitmap = await createImageBitmap(new Blob([buffer]));
  try {
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const g = canvas.getContext("2d")!;
    // réduction lissée au mieux : liserés fins des icônes nets, sans escalier
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let data = canvas.toDataURL("image/webp", 0.95);
    if (data.length >= MAX_IMAGE) data = canvas.toDataURL("image/webp", 0.85);
    if (data.length >= MAX_IMAGE) throw new Error("Image trop lourde.");
    return data;
  } finally { bitmap.close(); }
}

/** Ajout ou modification d'une case Console : la console (ou l'émulateur), puis son image. */
export function PlatformTileEditor({ tile, onClose, onSave }: { tile: Tile | null; onClose: () => void; onSave: (t: Tile) => void }) {
  const emulators = useLauncher((s) => s.emulators);
  const desktop = capabilities().desktopWindow;
  const [what, setWhat] = useState<"platform" | "emulator">(tile?.config?.emulatorId !== undefined ? "emulator" : "platform");
  const [platformId, setPlatformId] = useState<string | undefined>(tile?.config?.platformId);
  const [emulatorId, setEmulatorId] = useState<number | undefined>(tile?.config?.emulatorId);
  const [image, setImage] = useState<string | undefined>(tile?.config?.image);
  const [showName, setShowName] = useState(tile?.config?.showName !== false);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const platforms = useMemo(() => PLATFORMS.filter((p) => platformOnDevice(p.id)), []);
  const emulator = emulators.find((e) => e.id === emulatorId);
  const name = what === "platform" ? getPlatform(platformId ?? "")?.name : emulator?.name;
  const preview = usePlatformTileView({ id: "preview", type: "platform", size: "S", config: { platformId: what === "platform" ? platformId : undefined, emulatorId: what === "emulator" ? emulatorId : undefined, image } });
  const ready = what === "platform" ? !!platformId : emulatorId !== undefined;

  const save = () => {
    if (!ready) return;
    const config = what === "platform"
      ? { platformId, image, showName, label: name }
      : { emulatorId, image, showName, label: name };
    onSave({ ...(tile ?? { id: newTileId(), type: "platform" as const, size: defaultSize("platform") }), config });
  };

  const choice = (
    <div className="flex flex-col gap-3">
      {desktop && emulators.length > 0 && (
        <Segmented label="Type de case" value={what} onChange={(v) => { setWhat(v); setImage(undefined); }}
          options={[{ value: "platform", label: "Console", icon: "gamepad" }, { value: "emulator", label: "Émulateur", icon: "apps" }]} />
      )}
      <div className="flex max-h-56 flex-wrap gap-2 overflow-y-auto p-0.5">
        {what === "platform"
          ? platforms.map((p) => (
              <button key={p.id} type="button" data-focusable aria-pressed={platformId === p.id} onClick={() => { setPlatformId(p.id); setImage(undefined); }}
                className={`ibox-focusable rounded-xl px-3 py-2 text-[0.85rem] font-bold [--ring-radius:0.75rem] ${platformId === p.id ? "bg-ink text-white" : "bg-cream-deep text-ink-soft"}`}>
                <span data-no-i18n>{p.shortName}</span>
              </button>
            ))
          : emulators.map((e) => (
              <button key={e.id} type="button" data-focusable aria-pressed={emulatorId === e.id} onClick={() => { setEmulatorId(e.id); setImage(undefined); }}
                className={`ibox-focusable rounded-xl px-3 py-2 text-[0.85rem] font-bold [--ring-radius:0.75rem] ${emulatorId === e.id ? "bg-ink text-white" : "bg-cream-deep text-ink-soft"}`}>
                <span data-no-i18n>{e.name}</span>
              </button>
            ))}
      </div>
    </div>
  );
  const picture = ready ? (
    <div className="flex flex-col gap-2">
      {image && <div><Button size="md" icon="reset" onClick={() => setImage(undefined)}>Par défaut</Button></div>}
      <ArtSearchPanel
        key={`${what}:${platformId ?? emulatorId}`}
        want="platform"
        compact
        initialQuery={name ?? ""}
        placeholder="Console ou jeu"
        onPreview={(p) => setHover(p?.thumb ?? null)}
        onPicked={async (p) => { setError(null); setHover(null); setImage(await embed(p)); }}
      />
      {error && <p role="alert" className="text-[0.82rem] font-bold text-peach-deep">{error}</p>}
    </div>
  ) : <p className="py-8 text-center text-[0.9rem] font-semibold text-ink-soft">Choisissez d’abord une console.</p>;
  const label = (
    <div className="flex flex-wrap gap-2">
      <Button icon="eye" variant={showName ? "primary" : undefined} aria-pressed={showName} onClick={() => setShowName(true)}>Nom affiché</Button>
      <Button icon="eyeOff" variant={!showName ? "primary" : undefined} aria-pressed={!showName} onClick={() => setShowName(false)}>Sans nom</Button>
    </div>
  );

  return (
    <CustomizeSheet
      title={tile ? "Modifier la console" : "Ajouter une console"}
      onClose={onClose}
      width="46rem"
      initialTab={tile ? "image" : "console"}
      preview={
        <div className="flex flex-col items-center gap-1.5">
          <span className="grid size-32 place-items-center [container-type:size]"><PlatformFace src={hover ?? (ready ? preview.src : null)} color={preview.color} label={preview.label} /></span>
          {showName && ready && <span data-no-i18n className="font-game max-w-[14rem] truncate text-[1rem] text-ink">{preview.label}</span>}
        </div>
      }
      tabs={[
        { key: "console", label: what === "emulator" ? "Émulateur" : "Console", icon: "gamepad", content: choice },
        { key: "image", label: "Image", icon: "image", content: picture },
        { key: "name", label: "Nom", icon: "edit", content: label },
      ]}
      actions={
        <>
          <Button cue="back" onClick={onClose}>Annuler</Button>
          <Button variant="primary" icon="check" disabled={!ready} onClick={() => { try { save(); } catch (e) { setError(humanError(e)); } }}>
            {tile ? "Enregistrer" : "Ajouter"}
          </Button>
        </>
      }
    />
  );
}
