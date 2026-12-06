import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Game } from "@/domain/types";
import { metadataApi, type Candidate } from "@/services/metadata";
import { isTauri } from "@/services/native";
import { sound } from "@/services/sound";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { CoverImage } from "@/components/game/CoverImage";
import { humanError } from "@/services/humanError";
import { Icon } from "@/components/ui/Icon";
import { useReducedMotion } from "@/app/shellState";

/** Image → jaquette de favori partageable (JPEG ≤ 16 000 caractères, comme celle de la collection). */
export async function toFavoriteCover(src: string): Promise<string> {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement("canvas");
  for (const height of [224, 160, 112]) {
    canvas.height = height;
    canvas.width = Math.max(1, Math.round(height * image.naturalWidth / image.naturalHeight));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.8, 0.6]) {
      const data = canvas.toDataURL("image/jpeg", quality);
      if (data.length <= 16000) return data;
    }
  }
  throw new Error("image trop lourde");
}

/** Vignette d'abord (rapide), sinon l'image d'origine ; téléchargée côté natif. */
async function fetchCandidate(c: Candidate): Promise<string> {
  for (const url of [...new Set([c.thumb, c.url])]) {
    try { return URL.createObjectURL(new Blob([await invoke<ArrayBuffer>("image_fetch", { url })])); } catch { /* suivant */ }
  }
  throw new Error("indisponible");
}

/**
 * Changer l'image d'un jeu favori du profil : jaquettes proposées par toutes les sources
 * (comme dans la fiche du jeu), image de l'ordinateur, ou retour à la jaquette de la collection.
 */
export function FavoriteCoverPicker({ game, current, onPick, onClose }: {
  game: Game; current?: string; onPick: (data: string | null) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState("");
  const [items, setItems] = useState<Candidate[] | null>(null);
  const [broken, setBroken] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const online = isTauri() && game.dbId !== undefined;
  const reduced = useReducedMotion();

  useEffect(() => {
    const t = setTimeout(() => setAsked(query.trim()), 500);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!online || game.dbId === undefined) return;
    let alive = true;
    setItems(null);
    setBroken([]);
    metadataApi.candidates(game.dbId, "front", asked || undefined)
      .then((p) => alive && setItems(p.items))
      .catch((e) => { if (alive) { setItems([]); setError(humanError(e)); } });
    return () => { alive = false; };
  }, [online, game.dbId, asked]);

  const pick = async (load: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    try {
      onPick(await toFavoriteCover(await load()));
      sound.play("confirm");
    } catch (e) {
      setError(`Impossible d'utiliser cette image (${humanError(e)}).`);
    } finally { setBusy(false); }
  };
  const importFile = (f: File | undefined) => {
    if (!f) return;
    void pick(async () => URL.createObjectURL(f));
  };
  const shown = (items ?? []).filter((c) => !broken.includes(c.url));

  return (
    <Modal title={`Image de ${game.title}`} onClose={onClose} width="46rem">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {online && (
            <input data-focusable data-autofocus value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="Chercher un autre titre" aria-label="Chercher un autre titre"
              className="ibox-focusable h-11 min-w-0 flex-1 rounded-full bg-cream-deep px-5 font-bold text-ink [--ring-radius:999px]" />
          )}
          <Button icon="folder" disabled={busy} onClick={() => file.current?.click()}>Importer une image</Button>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden
            onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
        {error && <p role="alert" className="text-[0.85rem] font-bold text-peach-deep">{error}</p>}
        <div data-nav-group="favorite-covers" className="grid max-h-[58vh] grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-3 overflow-y-auto p-1">
          <button type="button" data-focusable disabled={busy} onClick={() => { onPick(null); sound.play("confirm"); }}
            className={`ibox-focusable relative aspect-[3/4] overflow-hidden rounded-xl [--ring-radius:0.75rem] ${current ? "" : "ring-2 ring-[var(--accent)]"}`}>
            <CoverImage game={game} />
            <span className="absolute inset-x-1.5 bottom-1.5 rounded-full bg-white/90 px-2 py-0.5 text-center text-[0.7rem] font-bold text-ink">Jaquette de la collection</span>
          </button>
          {current && (
            <div className="relative aspect-[3/4] overflow-hidden rounded-xl ring-2 ring-[var(--accent)]">
              <img src={current} alt="" className="h-full w-full object-cover" />
              <span className="absolute inset-x-1.5 bottom-1.5 rounded-full bg-white/90 px-2 py-0.5 text-center text-[0.7rem] font-bold text-ink">Image actuelle</span>
            </div>
          )}
          {shown.map((c) => (
            <button key={c.url} type="button" data-focusable disabled={busy} onClick={() => void pick(() => fetchCandidate(c))}
              className="ibox-focusable aspect-[3/4] overflow-hidden rounded-xl bg-cream-deep/60 [--ring-radius:0.75rem]">
              <img src={c.thumb} alt="" loading="lazy" className="h-full w-full object-cover"
                onError={() => setBroken((b) => (b.includes(c.url) ? b : [...b, c.url]))} />
            </button>
          ))}
        </div>
        {/* chargement : l'icône d'actualisation tourne au milieu, sans texte */}
        {online && items === null && (
          <div role="status" aria-label="Recherche des jaquettes" className="grid min-h-[12rem] place-items-center">
            <span className="grid size-16 place-items-center rounded-full bg-cream-deep shadow-xs">
              <Icon name="sync" size="2rem" className={reduced ? "" : "animate-spin [animation-duration:1.2s]"} />
            </span>
          </div>
        )}
        {online && items !== null && shown.length === 0 && !error && <p className="text-[0.85rem] text-ink-soft">Aucune jaquette trouvée pour ce jeu.</p>}
        {!online && <p className="text-[0.85rem] text-ink-soft">Les jaquettes en ligne ne sont proposées que pour les jeux reconnus de la collection.</p>}
        {busy && <p className="text-[0.85rem] text-ink-soft">Préparation de l'image…</p>}
      </div>
    </Modal>
  );
}
