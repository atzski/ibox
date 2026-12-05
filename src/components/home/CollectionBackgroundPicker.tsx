import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Modal } from "@/components/ui/Modal";
import { Button, Segmented } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { useSettings, type CollectionBackground, type HomeBackground } from "@/services/settings";
import { useLibrary } from "@/services/library";
import { usePlatformArtStore } from "@/services/platformArt";
import { hasMedia } from "@/art/useMediaUrl";
import { PLATFORMS } from "@/domain/platforms";
import { matchesQuery } from "@/domain/text";
import { collectionWallpaperApi } from "@/services/wallpaper";
import { isTauri } from "@/services/native";
import { sound } from "@/services/sound";
import { platformOnDevice } from "@/services/capabilities";
import { FileTab, GameHero, GRID, PlatformHero, Tile, type Pic } from "./HomeBackgroundPicker";
import { humanError } from "@/services/humanError";

type Tab = "gallery" | "file";
const RANDOM: CollectionBackground = { type: "random" };

/**
 * Image de la case « Ma collection » (style Étagères) : au hasard parmi vos jeux, une image de la
 * galerie (vos jeux, vos consoles et la galerie en ligne SteamGridDB, cherchés d'un seul champ) ou
 * une image du PC. Rangée à part du fond de l'accueil (`collection_wallpaper_*`).
 */
export function CollectionBackgroundPicker({ onClose }: { onClose: () => void }) {
  const stored = useSettings((s) => s.collectionBackground);
  const current = stored ?? RANDOM;
  const set = useSettings((s) => s.set);
  const [tab, setTab] = useState<Tab>(current.type === "file" ? "file" : "gallery");
  const choose = (bg: HomeBackground | null) => {
    if (bg?.type === "preset") return;
    sound.play("view");
    set("collectionBackground", bg ?? RANDOM);
  };
  return (
    <Modal
      title="Image de Ma collection"
      subtitle="L’image derrière les étagères de la case Ma collection."
      onClose={onClose}
      width="min(64rem, 92vw)"
      headerAction={current.type !== "random" ? <Button size="md" icon="reset" cue={null} onClick={() => choose(RANDOM)}>Au hasard</Button> : undefined}
    >
      <div className="mb-4">
        <Segmented<Tab>
          label="Origine de l’image"
          value={tab}
          onChange={setTab}
          options={[
            { value: "gallery", label: "Galerie", icon: "sparkle" },
            { value: "file", label: "Votre image", icon: "folder" },
          ]}
        />
      </div>
      <div className="max-h-[62vh] overflow-y-auto pr-1">
        {tab === "gallery" ? <Gallery current={current} choose={choose} /> : <FileTab current={current} choose={choose} target={collectionWallpaperApi} />}
      </div>
    </Modal>
  );
}

/** Tout en un : au hasard, vos consoles, vos jeux et la galerie en ligne, d'un seul champ de recherche. */
function Gallery({ current, choose }: { current: CollectionBackground; choose: (bg: HomeBackground) => void }) {
  const games = useLibrary((s) => s.realGames);
  const rows = usePlatformArtStore((a) => a.rows);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(24);
  const heroes = useMemo(
    () => games.filter((g) => hasMedia(g, "hero")).sort((a, b) => (b.playSeconds ?? 0) - (a.playSeconds ?? 0) || a.sortTitle.localeCompare(b.sortTitle)),
    [games],
  );
  const platforms = PLATFORMS.filter((p) => platformOnDevice(p.id) && rows.some((r) => r.platformId === p.id && r.slot === "platform_hero"));
  const shownPlatforms = platforms.filter((p) => matchesQuery(`${p.name} ${p.shortName}`, query));
  const shownGames = heroes.filter((g) => matchesQuery(g.title, query));
  const random = current.type === "random";
  return (
    <>
      <input
        data-focusable
        data-autofocus
        aria-label="Chercher une image"
        placeholder="Chercher un jeu ou une console : Zelda, Mario Kart, PlayStation…"
        value={query}
        maxLength={100}
        onChange={(e) => { setQuery(e.target.value); setLimit(24); }}
        className="ibox-focusable mb-4 w-full rounded-full bg-cream-deep px-4 py-2 font-semibold"
      />
      {!query && (
        <button
          data-focusable
          aria-pressed={random}
          onClick={() => choose({ type: "random" })}
          className={`ibox-focusable group relative mb-5 flex w-full items-center gap-4 overflow-hidden rounded-xl p-4 text-left shadow-xs [--ring-radius:12px] ${random ? "ring-4 ring-[var(--accent-deep)]" : "ring-1 ring-black/5"}`}
          style={{ background: "linear-gradient(120deg, var(--ibox-sky-soft), var(--ibox-lavender-soft) 55%, var(--ibox-peach-soft))" }}
        >
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-white/80 text-[var(--accent-deep)] shadow-sm transition-transform duration-500 group-hover:rotate-180">
            <Icon name="reset" size="1.4em" />
          </span>
          <span className="min-w-0">
            <span className="block font-display text-[1.1rem] font-semibold text-ink">Au hasard</span>
            <span className="block text-[0.86rem] font-semibold text-ink-soft">Un autre de vos jeux à chaque retour sur l’accueil.</span>
          </span>
          {random && <span className="ml-auto grid size-6 shrink-0 place-items-center rounded-full bg-[var(--accent-deep)] text-white"><Icon name="check" size="0.85em" /></span>}
        </button>
      )}
      {shownPlatforms.length > 0 && (
        <section className="mb-5">
          <h3 className="mb-2 text-[0.75rem] font-extrabold text-ink-soft">Consoles</h3>
          <div className={GRID}>
            {shownPlatforms.map((p) => (
              <Tile key={p.id} active={current.type === "platform" && current.platformId === p.id} label={p.shortName} onClick={() => choose({ type: "platform", platformId: p.id })}>
                <PlatformHero platformId={p.id} />
              </Tile>
            ))}
          </div>
        </section>
      )}
      {shownGames.length > 0 && (
        <section className="mb-5">
          <h3 className="mb-2 text-[0.75rem] font-extrabold text-ink-soft">{`Vos jeux · ${shownGames.length}`}</h3>
          <div className={GRID}>
            {shownGames.slice(0, limit).map((g) => (
              <Tile key={g.id} active={current.type === "game" && current.gameId === g.id} label={g.title} onClick={() => choose({ type: "game", gameId: g.id })}>
                <GameHero game={g} />
              </Tile>
            ))}
          </div>
          {shownGames.length > limit && <div className="mt-3"><Button onClick={() => setLimit((n) => n + 24)}>Afficher plus</Button></div>}
        </section>
      )}
      <Online query={query} choose={choose} />
    </>
  );
}

/** Galerie en ligne (SteamGridDB) : cherchée avec le même champ, dès qu'on s'arrête d'écrire. */
function Online({ query, choose }: { query: string; choose: (bg: HomeBackground) => void }) {
  const [hits, setHits] = useState<{ id: number; name: string }[]>();
  const [game, setGame] = useState<{ id: number; name: string } | null>(null);
  const [pics, setPics] = useState<Pic[]>();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setGame(null);
    setPics(undefined);
    setHits(undefined);
    setError("");
    const q = query.trim();
    if (q.length < 2 || !isTauri()) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      setBusy("search");
      invoke<{ id: number; name: string }[]>("avatar_steam_search", { query: q })
        .then((h) => alive && setHits(h), (e) => alive && setError(humanError(e)))
        .finally(() => alive && setBusy(null));
    }, 500);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query]);
  const open = async (hit: { id: number; name: string }) => {
    setGame(hit);
    setBusy("images");
    setError("");
    try { setPics(await invoke<Pic[]>("collection_sgdb_images", { id: hit.id, kind: "hero" })); }
    catch (e) { setError(humanError(e)); }
    finally { setBusy(null); }
  };
  const pick = async (pic: Pic) => {
    setBusy(pic.url);
    setError("");
    try {
      await collectionWallpaperApi.fromUrl(pic.url);
      choose({ type: "file", stamp: Date.now(), label: game?.name });
    } catch (e) {
      sound.play("error");
      setError(humanError(e));
    } finally {
      setBusy(null);
    }
  };
  if (!isTauri()) return null;
  return (
    <section className="mb-5">
      <h3 className="mb-2 text-[0.75rem] font-extrabold text-ink-soft">En ligne</h3>
      {query.trim().length < 2 && <p className="text-[0.88rem] text-ink-soft">Écrivez le nom d’un jeu pour voir des milliers d’illustrations de la communauté.</p>}
      {error && <p role="alert" className="mb-3 text-peach-deep">{/clé|key/i.test(error) ? "Ajoutez la clé gratuite de la galerie en ligne dans Paramètres › Vous › Services connectés pour l'utiliser." : error}</p>}
      {busy === "search" && <p className="text-ink-soft">Recherche…</p>}
      {hits && !game && (
        <div className="flex flex-wrap gap-2">
          {hits.map((h) => <Button key={h.id} onClick={() => void open(h)}>{h.name}</Button>)}
          {hits.length === 0 && <p className="text-ink-soft">Aucun jeu trouvé.</p>}
        </div>
      )}
      {game && (
        <>
          <div className="mb-3 flex items-center gap-2">
            <Button size="md" icon="back" onClick={() => { setGame(null); setPics(undefined); }}>Résultats</Button>
            <span className="font-display text-[1.05rem] font-semibold text-ink" data-no-i18n>{game.name}</span>
          </div>
          {busy === "images" && <p className="text-ink-soft">Chargement des illustrations…</p>}
          <div className={GRID}>
            {pics?.map((p) => (
              <Tile key={p.url} active={false} label={busy === p.url ? "Téléchargement…" : undefined} title="Utiliser cette image" onClick={() => void pick(p)}>
                <img src={p.thumb} alt="" loading="lazy" className="h-full w-full object-cover" />
              </Tile>
            ))}
          </div>
          {pics?.length === 0 && <p className="text-ink-soft">Pas d’illustration pour ce jeu.</p>}
        </>
      )}
    </section>
  );
}
