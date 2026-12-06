import type { ReactNode } from "react";
import { Avatar } from "./Avatar";
import { getPlatform, requirePlatform } from "@/domain/platforms";
import type { Game } from "@/domain/types";
import type { AvatarChoice } from "@/services/settings";
import { useLibrary } from "@/services/library";
import { CoverImage } from "@/components/game/CoverImage";
import type { FeaturedGame } from "@/services/inetbox";

/**
 * Anneau en verre autour de la photo de profil (aperçu, carte publique) : reflet clair en haut,
 * fond légèrement dépoli, ombre douce. Remplace les couleurs d'accent d'avant la 1.0.60.
 */
export const GLASS_RING =
  "rounded-full bg-white/30 p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.85),inset_0_-1px_0_rgba(255,255,255,0.25),0_10px_28px_-10px_rgba(20,25,45,0.55)] ring-1 ring-white/70 backdrop-blur-md";

/** Fond d'une carte de profil sans bannière : dégradé doux, le même pour tous. */
export const PROFILE_SKY = "linear-gradient(125deg, var(--ibox-lavender-soft), var(--ibox-sky-soft) 55%, var(--ibox-peach-soft))";

/**
 * Jaquette d'un jeu favori dans un cadre 3:4 commun : la boîte entière, centrée, sur un fond
 * flou tiré d'elle-même ; les boîtes larges (3DS, DS, Game Boy…) ou très hautes ne laissent
 * ni vide ni coupe.
 */
export function FavoriteCover({ game, cover }: { game?: Game; cover?: string }) {
  if (cover) {
    return (
      // l'image remplit la case (rognée au besoin) : pas de bandes floues sur les côtés
      <div className="relative h-full w-full overflow-hidden bg-cream-deep">
        <img src={cover} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
      </div>
    );
  }
  if (!game) return null;
  const wide = requirePlatform(game.platformId).layout.coverAspect >= 3 / 4;
  return (
    <div className="relative grid h-full w-full place-items-center overflow-hidden bg-cream-deep">
      <div aria-hidden className="absolute inset-0 scale-125 opacity-70 blur-xl">
        <CoverImage game={game} sheen={false} rounded="" className="!aspect-auto h-full w-full" />
      </div>
      <CoverImage game={game} rounded="" className={`shadow-md ${wide ? "w-full" : "h-full"}`} />
    </div>
  );
}

/**
 * Carte de joueur : bannière, photo, nom, statut, bio et jeux favoris.
 * Sert à l'aperçu du profil public et au profil d'un ami.
 */
export function PlayerCard({ name, avatar, bio, banner, games, status, actions }: {
  name: string; avatar: AvatarChoice | null; bio?: string;
  /** Ancienne couleur d'accent (avant la 1.0.60) : encore envoyée par iNetbox, plus affichée. */
  accent?: string | null;
  banner?: string | null; games?: FeaturedGame[];
  status?: ReactNode; actions?: ReactNode;
}) {
  const library = useLibrary((s) => s.realGames);
  return (
    <div
      className="relative isolate overflow-hidden rounded-[1.8rem] text-center shadow-[0_18px_40px_-22px_rgba(30,40,70,0.55)] ring-1 ring-ink/10"
    >
      {/* fond en verre : la bannière continue sous toute la carte, très floue, sous un voile de la
          couleur des cartes (le texte reste lisible quelle que soit l'image) */}
      <div aria-hidden className="absolute inset-0 -z-10 overflow-hidden" style={{ background: PROFILE_SKY }}>
        {banner && <img src={banner} alt="" className="absolute inset-0 h-full w-full scale-125 object-cover blur-2xl saturate-150" />}
        <span className="absolute inset-0 bg-[color-mix(in_srgb,var(--ibox-cream-deep)_68%,transparent)]" />
      </div>
      {/* bannière nette, qui se fond dans le verre vers le bas */}
      <div aria-hidden className="relative h-40 overflow-hidden [mask-image:linear-gradient(180deg,#000_55%,transparent)]" style={{ background: banner ? undefined : PROFILE_SKY }}>
        {banner && <img src={banner} alt="" className="h-full w-full scale-105 object-cover" />}
        <span className="absolute inset-0 bg-[radial-gradient(120%_80%_at_50%_0%,transparent_40%,rgba(10,15,30,0.35))]" />
      </div>
      <div className="relative px-5 pb-6">
        {/* photo dans son anneau de verre */}
        <span className={`relative mx-auto -mt-16 inline-block ${GLASS_RING}`}>
          <Avatar size={108} choice={avatar} name={name} />
        </span>
        <h3 data-no-i18n className="mt-2 break-words font-display text-[1.9rem] leading-tight text-ink">{name}</h3>
        {status && (
          <p className="mx-auto mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1 text-[0.82rem] font-bold text-ink-soft shadow-xs">
            <span className="size-2 rounded-full bg-[#5DBB8E]" />
            {status}
          </p>
        )}
        {bio && (
          <p data-no-i18n className="relative mx-auto mt-3 max-w-[22rem] break-words rounded-2xl bg-white/75 px-4 py-2.5 text-[0.92rem] text-ink shadow-xs">
            <span aria-hidden className="absolute -top-2 left-4 font-display text-[2rem] leading-none" style={{ color: "var(--accent-deep)" }}>“</span>
            {bio}
          </p>
        )}
        {actions}
        {!!games?.length && (
          <div className="mt-5 text-left">
            <h4 className="mb-2 flex items-center gap-2 text-[0.7rem] font-extrabold text-ink-soft">
              <span className="h-px flex-1 bg-ink/10" />Jeux favoris<span className="h-px flex-1 bg-ink/10" />
            </h4>
            <div className="grid grid-cols-3 gap-2.5">
              {games.slice(0, 6).map((game, index) => {
                const owned = library.find((g) => g.platformId === game.platformId && g.title.toLowerCase() === game.title.toLowerCase());
                const platform = getPlatform(game.platformId);
                return (
                  <div key={index} className="group overflow-hidden rounded-[0.7rem] bg-white shadow-[0_6px_16px_-8px_rgba(20,25,45,0.45)] ring-1 ring-ink/5" title={game.title}>
                    <div className="relative aspect-[3/4] overflow-hidden">
                      {game.cover || owned ? <FavoriteCover game={owned} cover={game.cover} /> : (
                        <div className="flex h-full items-end p-2" style={{ background: `linear-gradient(150deg, ${platform?.theme.primary ?? "#88CBF5"}, ${platform?.theme.deep ?? "#344459"})` }}>
                          <span data-no-i18n className="line-clamp-3 font-display text-[0.85rem] leading-tight text-white drop-shadow">{game.title}</span>
                        </div>
                      )}
                    </div>
                    <div className="px-2 py-1.5">
                      <span data-no-i18n className="block truncate text-[0.72rem] font-bold text-ink">{game.title}</span>
                      <span className="block truncate text-[0.66rem] text-ink-soft">{platform?.shortName ?? platform?.name}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
