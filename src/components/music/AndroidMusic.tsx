import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import { sound } from "@/services/sound";
import { useNowPlaying } from "@/services/nowPlaying";
import { music as box, type Track } from "@/services/musicBox";
import { OPEN_MUSIC, androidMusic, showYouTubeMusic } from "@/services/musicAndroid";

/**
 * Music in the Box sur Android (docs/ANDROID.md §30) : une fenêtre d'iBox, pas le panneau
 * flottant du PC. Titre en cours et commandes, recherche d'un titre, et YouTube Music lui-même
 * (plein écran) pour se connecter ou choisir une playlist. À poser une fois (App).
 */
export function AndroidMusicHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_MUSIC, onOpen);
    return () => window.removeEventListener(OPEN_MUSIC, onOpen);
  }, []);
  if (!open || !androidMusic()) return null;
  return <AndroidMusic onClose={() => setOpen(false)} />;
}

/** Erreurs du pont lisibles : la page se charge encore, ou YouTube Music ne répond pas. */
function reason(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (/pont-absent|lecteur-absent|pas ouvert/.test(text)) return "YouTube Music se charge encore. Réessayez dans un instant.";
  return "YouTube Music ne répond pas. Ouvrez-le pour vérifier la connexion.";
}

function AndroidMusic({ onClose }: { onClose: () => void }) {
  const now = useNowPlaying((s) => s.state?.now ?? null);
  const control = useNowPlaying((s) => s.control);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Track[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // la page YouTube Music se charge (cachée) dès l'ouverture : la recherche sera prête
  useEffect(() => void showYouTubeMusic(false).catch(() => undefined), []);

  const search = async () => {
    const q = query.trim();
    if (q.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      setHits(await box.search(q));
    } catch (e) {
      setError(reason(e));
    } finally {
      setBusy(false);
    }
  };

  const play = async (t: Track) => {
    sound.play("enter");
    setError(null);
    try {
      await box.play({ videoId: t.videoId });
      await control("play").catch(() => undefined);
    } catch (e) {
      setError(reason(e));
    }
  };

  return (
    <Modal title="Music in the Box" subtitle="Votre musique pendant que vous jouez" onClose={onClose} width="40rem">
      <div data-nav-group="android-music" className="flex flex-col gap-4">
        {now ? (
          <div className="flex items-center gap-3">
            <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl bg-cream-deep text-ink-soft">
              {now.artwork ? <img src={now.artwork} alt="" draggable={false} className="size-full object-cover" /> : <Icon name="note" size="1.6em" />}
            </span>
            {/* titre et artiste viennent du lecteur : jamais traduits */}
            <span data-no-i18n className="min-w-0 flex-1 leading-tight">
              <span className="block truncate font-display text-[1.05rem] font-bold text-ink">{now.title}</span>
              {now.artist && <span className="block truncate text-[0.88rem] font-semibold text-ink-soft">{now.artist}</span>}
            </span>
            <Button size="md" variant="soft" icon="prev" aria-label="Titre précédent" onClick={() => void control("prev")} />
            <Button size="md" data-autofocus icon={now.playing ? "pause" : "play"} aria-label={now.playing ? "Pause" : "Lecture"} onClick={() => void control("toggle")} />
            <Button size="md" variant="soft" icon="next" aria-label="Titre suivant" onClick={() => void control("next")} />
          </div>
        ) : (
          <p className="text-[0.9rem] font-semibold text-ink-soft">Rien ne joue. Cherchez un titre, ou ouvrez YouTube Music pour retrouver vos playlists.</p>
        )}

        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
          <input data-focusable data-autofocus={now ? undefined : true} aria-label="Chercher un titre" placeholder="Chercher un titre ou un artiste" value={query} maxLength={100}
            onChange={(e) => setQuery(e.target.value)} className="ibox-focusable min-w-0 flex-1 rounded-full bg-cream-deep px-4 py-2 font-semibold" />
          <Button icon="search" type="submit" disabled={busy || query.trim().length < 2}>Chercher</Button>
        </form>

        {error && <p role="alert" className="text-[0.88rem] font-semibold text-ink-soft">{error}</p>}

        {hits && (
          // la liste se règle sur la hauteur de l'écran : sur la Thor (540 points), la fenêtre tient sans défiler
          <div className="flex max-h-[min(18rem,calc(100vh-24rem))] min-h-[7rem] flex-col gap-1.5 overflow-y-auto">
            {hits.length === 0 && <p className="text-[0.88rem] font-semibold text-ink-soft">Aucun titre trouvé.</p>}
            {hits.slice(0, 20).map((t) => (
              <button key={t.videoId} data-focusable onClick={() => void play(t)}
                className="ibox-focusable ibox-key flex h-14 shrink-0 items-center gap-3 px-3 text-left [--ring-radius:var(--radius-key)]">
                <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-cream-deep text-ink-soft">
                  {t.thumbnail ? <img src={t.thumbnail} alt="" draggable={false} className="size-full object-cover" /> : <Icon name="note" />}
                </span>
                <span data-no-i18n className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate font-semibold text-ink">{t.title}</span>
                  <span className="block truncate text-[0.8rem] text-ink-soft">{t.artist}</span>
                </span>
                <Icon name="play" />
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 border-t border-[var(--ibox-line)] pt-3">
          <Button variant="soft" icon="play" onClick={() => void showYouTubeMusic(true).catch((e) => setError(reason(e)))}>Ouvrir YouTube Music</Button>
          <span className="min-w-0 flex-1 text-[0.8rem] text-ink-soft">Pour vous connecter ou choisir une playlist. B ou Retour revient à iBox.</span>
        </div>
      </div>
    </Modal>
  );
}
