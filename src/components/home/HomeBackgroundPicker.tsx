import { useMemo, useState, type ReactNode } from "react";
import { usePlatform } from "@/services/platform";
import { invoke } from "@tauri-apps/api/core";
import { Modal } from "@/components/ui/Modal";
import { Button, Segmented } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { useSettings, type HomeBackground, type HomeBlur } from "@/services/settings";
import { useLibrary } from "@/services/library";
import { usePlatformArt, usePlatformArtStore } from "@/services/platformArt";
import { hasMedia, useMediaUrl } from "@/art/useMediaUrl";
import { PLATFORMS } from "@/domain/platforms";
import { matchesQuery } from "@/domain/text";
import { HOME_BLUR, HOME_PRESETS, type HomePreset } from "@/services/homeBackgrounds";
import { homeWallpaperApi } from "@/services/wallpaper";
import { isTauri } from "@/services/native";
import { sound } from "@/services/sound";
import type { Game } from "@/domain/types";
import { platformOnDevice } from "@/services/capabilities";
import { useAppTheme } from "@/theme/useAppTheme";
import { humanError } from "@/services/humanError";

type Tab = "presets" | "games" | "online" | "file";
const RANDOM: HomeBackground = { type: "random" };
export interface Pic { url: string; thumb: string }

/**
 * Galerie des fonds de l'accueil : motifs iBox, illustrations de vos jeux et consoles,
 * galerie en ligne (SteamGridDB, des milliers de jeux) et image du PC.
 * Le fond choisi ne s'applique qu'à l'accueil.
 */
export function HomeBackgroundPicker({ onClose }: { onClose: () => void }) {
  // jamais choisi = « jeu au hasard » (comportement par défaut) ; constante : un nouvel objet
  // renvoyé par le sélecteur provoquerait une boucle de rendus
  const stored = useSettings((s) => s.homeBackground);
  const current = stored === undefined ? RANDOM : stored;
  const set = useSettings((s) => s.set);
  const blur = useSettings((s) => s.homeBackgroundBlur ?? "light");
  // netteté : seulement pour une image (la vôtre, un jeu, une console), pas pour les motifs iBox
  // (un jeu sans grande illustration n'a pas d'image de fond : rien à rendre net ou flou)
  const gameHasHero = useLibrary((s) => current?.type === "game" && s.realGames.some((g) => g.id === current.gameId && hasMedia(g, "hero")));
  const image = current?.type === "file" || current?.type === "platform" || gameHasHero;
  // thème PS3 : les vagues d'abord, sauf si un jeu ou une console est déjà choisi
  const xmb = useAppTheme().home === "xmb";
  const [tab, setTab] = useState<Tab>(current?.type === "game" || current?.type === "platform" || (current?.type === "random" && !xmb) ? "games" : current?.type === "file" ? "file" : "presets");

  const choose = (bg: HomeBackground | null) => {
    sound.play("view");
    set("homeBackground", bg);
  };

  return (
    <Modal
      title="Fond de l’accueil"
      subtitle="Seul l’écran d’accueil change ; les autres écrans gardent leur fond."
      onClose={onClose}
      width="min(64rem, 92vw)"
      headerAction={current ? <Button size="md" icon="reset" cue={null} onClick={() => choose(null)}>Ambiance iBox</Button> : undefined}
    >
      <div className="mb-4">
        <Segmented<Tab>
          label="Origine du fond"
          value={tab}
          onChange={setTab}
          options={[
            { value: "presets", label: "Motifs iBox", icon: "sparkle" },
            { value: "games", label: "Vos jeux", icon: "gamepad" },
            { value: "online", label: "Galerie en ligne", icon: "globe" },
            { value: "file", label: "Votre image", icon: "folder" },
          ]}
        />
      </div>
      <div className="max-h-[62vh] overflow-y-auto pr-1">
        {tab === "presets" && <PresetsTab current={current} choose={choose} />}
        {tab === "games" && <GamesTab current={current} choose={choose} />}
        {tab === "online" && <OnlineTab choose={choose} />}
        {tab === "file" && <FileTab current={current} choose={choose} />}
      </div>
      {image && (
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t-2 border-[var(--ibox-cream)] pt-4">
          <span className="font-display text-[1.05rem] font-semibold text-ink">Netteté de l’image</span>
          <Segmented<HomeBlur>
            label="Netteté de l’image"
            value={blur}
            onChange={(v) => { sound.play("select"); set("homeBackgroundBlur", v); }}
            options={HOME_BLUR.map(({ value, label }) => ({ value, label }))}
          />
        </div>
      )}
    </Modal>
  );
}

export function Tile({ active, label, title, onClick, children }: { active: boolean; label?: string; title?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      data-focusable
      onClick={onClick}
      aria-pressed={active}
      title={title ?? label}
      aria-label={title ?? label}
      className={`ibox-focusable group relative aspect-video overflow-hidden rounded-xl bg-cream-deep text-left shadow-xs [--ring-radius:12px] ${active ? "ring-4 ring-[var(--accent-deep)]" : "ring-1 ring-black/5"}`}
    >
      <div className="absolute inset-0 transition-transform duration-300 group-hover:scale-105">{children}</div>
      {label && <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/55 to-transparent px-2.5 pt-5 pb-1.5 text-[0.8rem] font-bold text-[#ffffff]">{label}</span>}
      {active && <span className="absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-[var(--accent-deep)] text-white"><Icon name="check" size="0.85em" /></span>}
    </button>
  );
}

export const GRID = "grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3";

export function PresetSwatch({ preset }: { preset: HomePreset }) {
  return (
    <div className="relative h-full w-full" style={{ background: preset.background, backgroundSize: preset.pattern ? undefined : preset.size }}>
      {preset.pattern && <div className="absolute inset-0" style={{ backgroundImage: preset.pattern, backgroundSize: preset.size }} />}
    </div>
  );
}

function PresetsTab({ current, choose }: { current: HomeBackground | null; choose: (bg: HomeBackground) => void }) {
  // la vague dynamique n'existe que dans le thème PS3
  const xmb = useAppTheme().home === "xmb";
  const groups = [...new Set(HOME_PRESETS.filter((p) => xmb || p.wave === undefined).map((p) => p.group))];
  return (
    <>
      {groups.map((g) => (
        <section key={g} className="mb-5">
          <h3 className="mb-2 text-[0.75rem] font-extrabold text-ink-soft">{g}</h3>
          <div className={GRID}>
            {HOME_PRESETS.filter((p) => p.group === g).map((p) => (
              <Tile key={p.id} active={current?.type === "preset" && current.id === p.id} label={p.name} onClick={() => choose({ type: "preset", id: p.id })}>
                <PresetSwatch preset={p} />
              </Tile>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

export function GameHero({ game }: { game: Game }) {
  const url = useMediaUrl(game, "hero");
  return url ? <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" /> : null;
}

export function PlatformHero({ platformId }: { platformId: string }) {
  const url = usePlatformArt(platformId, "platform_hero");
  return url ? <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" /> : null;
}

/** Où ranger l'image choisie : fond de l'accueil ou case Ma collection. */
type WallpaperTarget = Pick<typeof homeWallpaperApi, "chooseFile" | "fromUrl" | "clear">;

function GamesTab({ current, choose }: { current: HomeBackground | null; choose: (bg: HomeBackground) => void }) {
  const games = useLibrary((s) => s.realGames);
  const rows = usePlatformArtStore((a) => a.rows);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(30);
  const heroes = useMemo(
    () => games.filter((g) => hasMedia(g, "hero")).sort((a, b) => (b.playSeconds ?? 0) - (a.playSeconds ?? 0) || a.sortTitle.localeCompare(b.sortTitle)),
    [games],
  );
  const shown = heroes.filter((g) => matchesQuery(g.title, query));
  const platforms = PLATFORMS.filter((p) => platformOnDevice(p.id) && rows.some((r) => r.platformId === p.id && r.slot === "platform_hero"));
  const random = current?.type === "random";
  return (
    <>
      {!query && (
        <section className="mb-5">
          <button
            data-focusable
            aria-pressed={random}
            onClick={() => choose({ type: "random" })}
            className={`ibox-focusable group relative flex w-full items-center gap-4 overflow-hidden rounded-xl p-4 text-left shadow-xs [--ring-radius:12px] ${random ? "ring-4 ring-[var(--accent-deep)]" : "ring-1 ring-black/5"}`}
            style={{ background: "linear-gradient(120deg, var(--ibox-sky-soft), var(--ibox-lavender-soft) 55%, var(--ibox-peach-soft))" }}
          >
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-white/80 text-[var(--accent-deep)] shadow-sm transition-transform duration-500 group-hover:rotate-180">
              <Icon name="reset" size="1.4em" />
            </span>
            <span className="min-w-0">
              <span className="block font-display text-[1.1rem] font-semibold text-ink">Un de vos jeux, au hasard</span>
              <span className="block text-[0.86rem] font-semibold text-ink-soft">{/* une seule phrase (un seul nœud de texte) : la traduction la reconnaît entière */}
                {heroes.length > 0
                  ? `Fond d’écran aux couleurs d’iBox ; la case « Ma collection » met en avant un autre de vos jeux à chaque retour sur l’accueil (${heroes.length} illustrations).`
                  : "Fond d’écran aux couleurs d’iBox ; la case « Ma collection » met en avant un autre de vos jeux à chaque retour sur l’accueil."}</span>
            </span>
            {random && <span className="ml-auto grid size-6 shrink-0 place-items-center rounded-full bg-[var(--accent-deep)] text-white"><Icon name="check" size="0.85em" /></span>}
          </button>
        </section>
      )}
      {platforms.length > 0 && !query && (
        <section className="mb-5">
          <h3 className="mb-2 text-[0.75rem] font-extrabold text-ink-soft">Consoles</h3>
          <div className={GRID}>
            {platforms.map((p) => (
              <Tile key={p.id} active={current?.type === "platform" && current.platformId === p.id} label={p.shortName} onClick={() => choose({ type: "platform", platformId: p.id })}>
                <PlatformHero platformId={p.id} />
              </Tile>
            ))}
          </div>
        </section>
      )}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-[0.75rem] font-extrabold text-ink-soft">Illustrations de vos jeux · {heroes.length}</h3>
        <input data-focusable aria-label="Rechercher un jeu" placeholder="Rechercher un jeu" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(30); }}
          className="ibox-focusable w-64 rounded-full bg-cream-deep px-4 py-2 text-[0.9rem] font-semibold" />
      </div>
      <div className={GRID}>
        {shown.slice(0, limit).map((g) => (
          <Tile key={g.id} active={current?.type === "game" && current.gameId === g.id} label={g.title} onClick={() => choose({ type: "game", gameId: g.id })}>
            <GameHero game={g} />
          </Tile>
        ))}
      </div>
      {shown.length === 0 && <p className="py-4 text-ink-soft">Aucune illustration. Essayez la galerie en ligne.</p>}
      {shown.length > limit && <div className="mt-3"><Button onClick={() => setLimit((n) => n + 30)}>Afficher plus</Button></div>}
    </>
  );
}

function OnlineTab({ choose }: { choose: (bg: HomeBackground) => void }) {
  const android = usePlatform((p) => !!p.android);
  const games = useLibrary((s) => s.realGames);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<{ id: number; name: string }[]>();
  const [game, setGame] = useState<{ id: number; name: string } | null>(null);
  const [pics, setPics] = useState<Pic[]>();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const suggestions = useMemo(
    () => [...games].filter((g) => g.platformId !== "pc").sort((a, b) => (b.playSeconds ?? 0) - (a.playSeconds ?? 0)).slice(0, 8).map((g) => g.title.replace(/\s*[([].*$/, "")),
    [games],
  );

  const search = async (q = query) => {
    if (q.trim().length < 2 || !isTauri()) return;
    setQuery(q);
    setBusy("search");
    setError("");
    setGame(null);
    setPics(undefined);
    try { setHits(await invoke<{ id: number; name: string }[]>("avatar_steam_search", { query: q })); }
    catch (e) { setError(humanError(e)); }
    finally { setBusy(null); }
  };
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
      await homeWallpaperApi.fromUrl(pic.url);
      choose({ type: "file", stamp: Date.now(), label: game?.name });
    } catch (e) {
      sound.play("error");
      setError(humanError(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <p className="mb-3 text-[0.88rem] text-ink-soft">
        {android
          ? "Des milliers d’illustrations de jeux, partagées par une communauté de fans. L’image choisie est téléchargée une fois puis gardée sur cet appareil."
          : "Des milliers d’illustrations de jeux, partagées par une communauté de fans. L’image choisie est téléchargée une fois puis gardée sur ce PC."}
      </p>
      <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <input data-focusable data-autofocus aria-label="Chercher un jeu" placeholder="Chercher un jeu : Zelda, Mario Kart, Pokémon…" value={query} maxLength={100}
          onChange={(e) => setQuery(e.target.value)} className="ibox-focusable flex-1 rounded-full bg-cream-deep px-4 py-2 font-semibold" />
        <Button icon="search" type="submit" disabled={busy !== null || query.trim().length < 2}>Chercher</Button>
      </form>
      {!hits && suggestions.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {suggestions.map((s) => <Button key={s} size="md" onClick={() => void search(s)}>{s}</Button>)}
        </div>
      )}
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
            <span className="font-display text-[1.05rem] font-semibold text-ink">{game.name}</span>
          </div>
          {busy === "images" && <p className="text-ink-soft">Chargement des illustrations…</p>}
          <div className={GRID}>
            {pics?.map((p) => (
              <Tile key={p.url} active={false} label={busy === p.url ? "Téléchargement…" : undefined} title="Utiliser ce fond" onClick={() => void pick(p)}>
                <img src={p.thumb} alt="" loading="lazy" className="h-full w-full object-cover" />
              </Tile>
            ))}
          </div>
          {pics?.length === 0 && <p className="text-ink-soft">Pas d’illustration pour ce jeu.</p>}
        </>
      )}
    </>
  );
}

export function FileTab({ current, choose, target = homeWallpaperApi }: { current: HomeBackground | null; choose: (bg: HomeBackground | null) => void; target?: WallpaperTarget }) {
  const android = usePlatform((p) => !!p.android);
  const [error, setError] = useState("");
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-[0.9rem] text-ink-soft">{android ? "Une image de votre appareil (PNG, JPEG, WebP ou GIF). iBox en garde une copie ; l’original n’est pas touché." : "Une image de votre PC (PNG, JPEG, WebP ou GIF). iBox en garde une copie ; l’original n’est pas touché."}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" icon="folder" onClick={async () => {
          setError("");
          try { if (await target.chooseFile()) choose({ type: "file", stamp: Date.now() }); }
          catch (e) { setError(humanError(e)); }
        }}>Choisir une image…</Button>
        {current?.type === "file" && (
          <Button icon="x" onClick={async () => { await target.clear().catch(() => undefined); choose(null); }}>Retirer l’image</Button>
        )}
      </div>
      {current?.type === "file" && <p className="text-[0.85rem] font-bold text-ink-soft">Image actuelle{current.label ? ` : ${current.label}` : ""}.</p>}
      {error && <p role="alert" className="text-peach-deep">{error}</p>}
    </div>
  );
}
