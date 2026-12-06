import { encodeImage } from "@/art/encode";
import { saved } from "@/services/saved";
import { BannerFromGame } from "./BannerFromGame";
import { FavoriteCoverPicker } from "./FavoriteCoverPicker";
import { SteamAvatarPicker } from "./SteamAvatarPicker";
import { isTauri } from "@/services/native";
import { useMediaUrl } from "@/art/useMediaUrl";
import { CoverImage } from "@/components/game/CoverImage";
import { matchesQuery } from "@/domain/text";
import { requirePlatform } from "@/domain/platforms";
import type { Game } from "@/domain/types";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { useSettings, type AvatarChoice } from "@/services/settings";
import { useLibrary } from "@/services/library";
import { sound } from "@/services/sound";
import { riotCatalog, RIOT_PORTRAITS, type RiotCatalog } from "@/services/avatarProviders";
import { FavoriteCover, GLASS_RING, PlayerCard, PROFILE_SKY } from "./PlayerCard";
import { Avatar } from "./Avatar";

/** Les trois jeux favoris montrés sur le profil public. */
const MAX_FAVORITES = 3;

/**
 * Personnaliser le profil : à gauche, la carte telle que vos amis la voient, mise à jour en
 * direct ; à droite, la photo, le nom et la description, la bannière et les jeux favoris
 * (jaquettes visibles). Photo : styles iBox, jaquette d'un jeu, icône de console (iiDB) ou image
 * de l'ordinateur (réduite à 256 px et gardée localement).
 */
export function ProfileModal({ onClose }: { onClose: () => void }) {
  const settings = useSettings.getState();
  const [name, setName] = useState(settings.profileName);
  const [avatar, setAvatar] = useState(settings.profileAvatar);
  const [bio, setBio] = useState(settings.profileBio ?? "");
  const [favorites, setFavorites] = useState(settings.avatarFavorites ?? []);
  const games = useLibrary((s) => s.realGames);
  const [selectedGames, setSelectedGames] = useState(settings.profileFeaturedGames ?? (settings.profileGame ? [settings.profileGame] : []));
  const [covers, setCovers] = useState<Record<string, string>>(settings.profileFavoriteCovers ?? {});
  const [coverFor, setCoverFor] = useState<Game | null>(null);
  const [banner, setBanner] = useState(settings.profileBannerImage);
  const [bannerError, setBannerError] = useState("");
  const [bannerGame, setBannerGame] = useState(false);
  const bannerInput = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState(false);
  const [pickingGame, setPickingGame] = useState(false);
  const favorite = avatar !== null && favorites.some((item) => JSON.stringify(item) === JSON.stringify(avatar));
  // le premier jeu favori est celui mis en avant (logo sur la bannière de l'accueil du profil)
  const game = selectedGames[0] ?? "";
  const shown = selectedGames.flatMap((id) => games.filter((item) => item.id === id).map((item) => covers[id] ? { title: item.title, platformId: item.platformId, cover: covers[id] } : item));
  const save = () => {
    useSettings.setState({ profileName: name.trim() || "Joueur", profileAvatar: avatar, profileBio: bio.trim(),
      avatarFavorites: favorites, profileGame: game, profileFeaturedGames: selectedGames, profileBannerImage: banner,
      profileFavoriteCovers: Object.fromEntries(Object.entries(covers).filter(([id]) => selectedGames.includes(id))) });
    saved();
    onClose();
    const selected = games.find((item) => item.id === game);
    if (selected?.dbId !== undefined && !selected.media?.some((media) => media.kind === "logo" && media.slot === 0)) {
      void useLibrary.getState().fetchMetadata([selected.dbId]);
    }
  };
  const choose = (c: AvatarChoice | null) => {
    setAvatar(c);
    sound.play("select");
  };
  const importBanner = async (file: File) => {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 224;
      const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      canvas.getContext("2d")!.drawImage(image, (640 - width) / 2, (224 - height) / 2, width, height);
      let data = canvas.toDataURL("image/jpeg", 0.78);
      if (data.length > 96000) data = canvas.toDataURL("image/jpeg", 0.48);
      if (data.length > 96000) throw new Error();
      setBanner(data);
      setBannerError("");
    } catch { setBannerError("Impossible de charger cette bannière."); }
    finally { URL.revokeObjectURL(url); }
  };

  return (
    <Modal title="Personnaliser le profil" subtitle="À gauche, votre profil tel que vos amis le voient." onClose={onClose} width="min(62rem, 94vw)">
      <div className="grid items-start gap-6 md:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]">
        {/* la carte publique, en direct */}
        <div className="md:sticky md:top-0">
          <PlayerCard name={name.trim() || "Joueur"} avatar={avatar} bio={bio.trim()} banner={banner} games={shown} />
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Section title="Vous">
            <div className="flex items-center gap-4">
              <button
                data-focusable
                aria-label="Changer de photo de profil"
                title="Changer de photo de profil"
                onClick={() => { sound.play("open"); setPhotos(true); }}
                className={`ibox-focusable group relative shrink-0 [--ring-radius:999px] ${GLASS_RING}`}
                style={{ background: PROFILE_SKY }}
              >
                <Avatar size={84} choice={avatar} name={name} />
                <span className="absolute -right-1 -bottom-1 grid size-8 place-items-center rounded-full bg-white text-ink shadow-[0_3px_0_var(--key-line)] ring-1 ring-ink/10 transition-transform group-hover:scale-110">
                  <Icon name="edit" size="0.95em" />
                </span>
              </button>
              <div className="grid min-w-0 flex-1 gap-3">
                <label className="grid gap-1">
                  <span className="text-[0.75rem] font-extrabold text-ink-soft">Nom affiché</span>
                  <input id="profile-name" data-focusable value={name} maxLength={24} onChange={(e) => setName(e.target.value)}
                    className="ibox-focusable h-11 w-full rounded-full bg-cream-deep px-4 text-[1rem] font-bold text-ink outline-none" />
                </label>
                <label className="grid gap-1">
                  <span className="text-[0.75rem] font-extrabold text-ink-soft">Description</span>
                  <input data-focusable maxLength={120} value={bio} placeholder="Une phrase sur vous" onChange={(e) => setBio(e.target.value)}
                    className="ibox-focusable h-11 w-full rounded-full bg-cream-deep px-4 font-semibold text-ink outline-none" />
                </label>
              </div>
            </div>
          </Section>

          <Section title="Bannière">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative h-20 w-44 shrink-0 overflow-hidden rounded-xl shadow-xs ring-1 ring-ink/10" style={{ background: PROFILE_SKY }}>
                {banner && <img src={banner} alt="" className="h-full w-full object-cover" />}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button icon="front" onClick={() => setBannerGame(true)}>Image d'un jeu</Button>
                <Button icon="folder" onClick={() => bannerInput.current?.click()}>Importer</Button>
                {banner && <Button variant="ghost" icon="x" onClick={() => setBanner(undefined)}>Retirer</Button>}
              </div>
              <input ref={bannerInput} hidden type="file" accept="image/*" onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void importBanner(file);
              }} />
            </div>
            {bannerError && <p role="alert" className="mt-2 text-peach-deep">{bannerError}</p>}
          </Section>

          <Section title={`Jeux favoris · ${selectedGames.length}/${MAX_FAVORITES}`}>
            <div data-nav-group="profile-favorites" className="grid max-w-[22rem] grid-cols-3 gap-3 pt-1">
              {Array.from({ length: MAX_FAVORITES }, (_, i) => {
                const id = selectedGames[i];
                const item = id ? games.find((g) => g.id === id) : undefined;
                if (!id) {
                  return (
                    <button key={`empty-${i}`} data-focusable onClick={() => { sound.play("open"); setPickingGame(true); }}
                      className="ibox-focusable grid aspect-[3/4] h-full place-items-center rounded-[0.7rem] border-2 border-dashed border-ink/20 text-ink-soft transition-colors hover:border-[var(--accent-deep)] hover:text-ink [--ring-radius:0.7rem]">
                      <span className="flex flex-col items-center gap-1.5 text-[0.85rem] font-bold">
                        <Icon name="plus" size="1.6em" />
                        Ajouter
                      </span>
                    </button>
                  );
                }
                return (
                  // même tuile que la carte de joueur : jaquette, puis titre dans la carte ; boutons posés dans les coins
                  <div key={id} className="group relative overflow-hidden rounded-[0.7rem] bg-white shadow-[0_6px_16px_-8px_rgba(20,25,45,0.45)] ring-1 ring-ink/10">
                    <div className="aspect-[3/4] overflow-hidden">
                      {covers[id] || item ? <FavoriteCover game={item} cover={covers[id]} /> : <div className="grid h-full place-items-center bg-cream-deep p-2 text-center text-[0.8rem] font-bold text-ink-soft">Jeu indisponible</div>}
                    </div>
                    <span data-no-i18n className="block truncate px-2 py-1.5 text-[0.72rem] font-bold text-ink" title={item?.title}>{item?.title ?? ""}</span>
                    {item && (
                      <button data-focusable aria-label="Changer l'image" title="Changer l'image"
                        onClick={() => { sound.play("open"); setCoverFor(item); }}
                        className="ibox-focusable absolute top-1.5 left-1.5 grid size-7 place-items-center rounded-full bg-white/90 text-ink shadow-[0_2px_6px_rgba(20,25,45,0.35)] [--ring-radius:999px]">
                        <Icon name="edit" size="0.85em" />
                      </button>
                    )}
                    <button data-focusable aria-label="Retirer des favoris" title="Retirer des favoris"
                      onClick={() => { sound.play("delete"); setSelectedGames(selectedGames.filter((g) => g !== id)); }}
                      className="ibox-focusable absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-full bg-white/90 text-ink shadow-[0_2px_6px_rgba(20,25,45,0.35)] [--ring-radius:999px]">
                      <Icon name="x" size="0.85em" />
                    </button>
                  </div>
                );
              })}
            </div>
          </Section>
        </div>
      </div>

      {pickingGame && <FeaturedGamePicker games={games.filter((item) => !selectedGames.includes(item.id))} selected="" onClose={() => setPickingGame(false)}
        onChoose={(id) => { if (id && selectedGames.length < MAX_FAVORITES) setSelectedGames([...selectedGames, id]); setPickingGame(false); }} />}
      {coverFor && <FavoriteCoverPicker game={coverFor} current={covers[coverFor.id]} onClose={() => setCoverFor(null)}
        onPick={(data) => {
          const id = coverFor.id;
          setCovers((c) => { const next = { ...c }; if (data) next[id] = data; else delete next[id]; return next; });
          setCoverFor(null);
        }} />}
      {bannerGame && <BannerFromGame onClose={() => setBannerGame(false)} onPick={(data) => { setBanner(data); setBannerError(""); setBannerGame(false); }} />}
      {photos && (
        <Modal title="Photos de profil" headerAction={<Button variant="primary" onClick={() => setPhotos(false)}>Terminer</Button>} width="min(52rem, 90vw)" onClose={() => setPhotos(false)}>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Avatar size={56} choice={avatar} name={name} />
            {avatar && <Button icon="star" disabled={!favorite && favorites.length >= 32}
              onClick={() => setFavorites(favorite ? favorites.filter((item) => JSON.stringify(item) !== JSON.stringify(avatar)) : [...favorites, avatar])}>
              {favorite ? "Retirer des favoris" : "Ajouter aux favoris"}
            </Button>}
            <ImportChoice onChoose={choose} />
          </div>
          {isTauri() && <SteamAvatarPicker games={games} onChoose={(dataUrl) => choose({ type: "image", dataUrl })}
            riotPortraits={<RiotChoices current={avatar} onChoose={choose} />} />}
          <div data-nav-group="profile-photos" className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-3">
            {favorites.map((item, i) => <Choice key={i} label={`Avatar favori ${i + 1}`} active={JSON.stringify(item) === JSON.stringify(avatar)}
              onClick={() => choose(item)}><Avatar size={56} choice={item} /></Choice>)}
          </div>
        </Modal>
      )}
      <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-ink/10 pt-4">
        <Button onClick={onClose}>Annuler</Button>
        <Button variant="primary" onClick={save}>Enregistrer</Button>
      </div>
    </Modal>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2.5 text-[0.75rem] font-extrabold text-ink-soft">{title}</h3>
      {children}
    </section>
  );
}

/** Bannière du profil (Réglages › Profil) : photo dans son anneau de verre, nom, description, logo du jeu mis en avant. */
export function ProfilePreview({ name, avatar, bio, game, banner }: {
  name: string; avatar: AvatarChoice | null; bio?: string; game?: string; banner?: string | null;
}) {
  const featured = useLibrary((s) => s.realGames.find((g) => g.id === game));
  const sceneryHero = useMediaUrl(featured, "hero");
  const pictured = !!banner || !!sceneryHero;
  return (
    // fond toujours clair : encre claire de surface, sinon le nom s'écrivait en clair sur clair en mode sombre
    <div className="ibox-light-surface relative isolate flex min-h-44 items-center gap-5 overflow-hidden rounded-[1.75rem] px-6 py-5 text-ink" style={{ background: PROFILE_SKY }}>
      {banner ? (
        <img src={banner} alt="" aria-hidden draggable={false} className="absolute inset-0 -z-10 h-full w-full object-cover" />
      ) : featured && <BannerScenery key={featured.id} game={featured} />}
      <div className={GLASS_RING}>
        <Avatar size={90} name={name} choice={avatar} />
      </div>
      {/* sur une image, le nom se pose sur une étiquette guimauve pleine : lisible sans voile */}
      <div className={`min-w-0 ${pictured ? "rounded-2xl bg-[#fff4f1] px-4 py-3 shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line),0_4px_0_var(--key-line)]" : ""}`}>
        <h2 data-no-i18n className="break-words font-display text-3xl font-semibold">{name.trim() || "Joueur"}</h2>
        {bio && <p data-no-i18n className="mt-1 break-words text-sm font-semibold">{bio}</p>}
      </div>
      {featured && <FeaturedLogo key={featured.id} game={featured} />}
    </div>
  );
}

/** Illustration du jeu en fond de bannière, nette, sans voile. */
function BannerScenery({ game }: { game: Game }) {
  const hero = useMediaUrl(game, "hero");
  if (!hero) return null;
  return <img src={hero} alt="" aria-hidden draggable={false} className="ibox-kenburns absolute inset-0 -z-10 h-full w-full object-cover" />;
}

function FeaturedLogo({ game }: { game: Game }) {
  const logo = useMediaUrl(game, "logo");
  return (
    <div className="ml-auto w-[32%] max-w-64 shrink-0 px-3 py-2 text-center">
      {logo ? <img src={logo} alt={game.title} className="mx-auto max-h-24 w-full object-contain drop-shadow-[0_2px_4px_rgba(0,0,0,0.3)]" />
        : <span className="break-words text-sm font-bold">{game.title}</span>}
    </div>
  );
}

function RiotChoices({ current, onChoose }: { current: AvatarChoice | null; onChoose: (c: AvatarChoice) => void }) {
  const [catalog, setCatalog] = useState<RiotCatalog>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void riotCatalog(controller.signal).then((data) => {
      if (!controller.signal.aborted) setCatalog(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Ces portraits sont momentanément indisponibles.");
    });
    return () => controller.abort();
  }, []);
  if (!catalog) return <p className="col-span-full text-sm text-ink-soft">{error || "Chargement des portraits…"}</p>;
  return RIOT_PORTRAITS.map(([id, name]) => {
    const choice = { type: "riot-champion", version: catalog.version, id } as const;
    return <Choice key={id} label={name} active={current?.type === "riot-champion" && current.id === id}
      onClick={() => onChoose(choice)}><Avatar size={56} name={name} choice={choice} /></Choice>;
  });
}

function FeaturedGamePicker({ games, selected, onChoose, onClose }: {
  games: Game[]; selected: string; onChoose: (id: string) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(48);
  const results = games.filter((game) => matchesQuery(game.title, query)).sort((a, b) => a.sortTitle.localeCompare(b.sortTitle));
  return (
    <Modal title="Jeu mis en avant" width="min(62rem, 92vw)" onClose={onClose}>
      <div className="sticky top-0 z-10 mb-4 flex flex-wrap gap-2 bg-white py-2">
        <input data-focusable data-autofocus aria-label="Rechercher dans la collection" placeholder="Rechercher dans la collection"
          value={query} onChange={(e) => { setQuery(e.target.value); setLimit(48); }}
          className="ibox-focusable min-w-48 flex-1 rounded-lg bg-cream-deep px-4 py-2" />
        {selected && <Button onClick={() => onChoose("")}>Retirer le jeu mis en avant</Button>}
      </div>
      <div data-nav-group="profile-games" className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-3">
        {results.slice(0, limit).map((game) => (
          <button key={game.id} data-focusable aria-pressed={selected === game.id} onClick={() => onChoose(game.id)}
            className="ibox-focusable ibox-lift grid content-start gap-2 rounded-xl bg-cream-deep p-2 text-left aria-pressed:ring-2 aria-pressed:ring-[var(--accent)]">
            <CoverImage game={game} />
            <span className="text-sm font-bold">{game.title}</span>
            <span className="text-xs text-ink-soft">{requirePlatform(game.platformId).shortName}</span>
          </button>
        ))}
      </div>
      {!results.length && <p>Aucun jeu trouvé.</p>}
      {results.length > limit && <div className="mt-4"><Button onClick={() => setLimit(limit + 48)}>Afficher plus de jeux</Button></div>}
    </Modal>
  );
}

function Choice({ active, onClick, children, label }: { active: boolean; onClick: () => void; children: React.ReactNode; label?: string }) {
  return (
    <button
      data-focusable
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={`ibox-focusable ibox-lift grid place-items-center rounded-full p-1 [--ring-radius:999px] ${active ? "bg-[var(--accent)]" : ""}`}
    >
      {children}
    </button>
  );
}

/** Image de l'ordinateur, recadrée au centre et réduite à 256 px (gardée dans les réglages). */
function ImportChoice({ onChoose }: { onChoose: (c: AvatarChoice) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const load = (file: File) => {
    setError(null);
    if (file.size > 20 * 1024 * 1024) return setError("Image trop volumineuse (20 Mo maximum).");
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const c = document.createElement("canvas");
      c.width = 256;
      c.height = 256;
      const ctx = c.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(url);
        return setError("Image illisible.");
      }
      ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
      URL.revokeObjectURL(url);
      onChoose({ type: "image", dataUrl: encodeImage(c, 0.9, 48000) });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setError("Ce fichier n'est pas une image lisible (PNG, JPEG, WebP, GIF).");
    };
    img.src = url;
  };
  return (
    <div className="flex flex-col items-start gap-3">
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
      <Button variant="primary" icon="folder" onClick={() => input.current?.click()}>
        Choisir une image…
      </Button>
      {error && <p className="text-[0.82rem] font-bold text-peach-deep">{error}</p>}
    </div>
  );
}
