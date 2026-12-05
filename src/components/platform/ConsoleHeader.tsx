import { SPRING } from "@/motion/tokens";
import { motion } from "motion/react";
import type { ReactNode } from "react";
import type { Platform } from "@/domain/types";
import { Icon } from "@/components/ui/Icon";
import { PlatformGlyph } from "./PlatformGlyph";
import { usePlatformArt } from "@/services/platformArt";
import { useReducedMotion } from "@/app/shellState";
import { trimStyle, useImageInfo } from "@/art/imageTone";

/**
 * En-tête d'une page de console : une carte blanche, l'icône, le nom (ou le logo s'il est foncé,
 * lisible sur le blanc) et les compteurs à gauche, les actions à droite. Avec une illustration
 * panoramique (iiDB), elle s'affiche nette dans un cadre à droite, sans voile ni dégradé.
 */
export function ConsoleHeader({
  platform,
  total,
  shown,
  children,
  compact = false,
}: {
  platform?: Platform;
  total: number;
  /** Jeux affichés par un filtre (recherche, favoris) : « 1 jeu sur 5 ». */
  shown?: number;
  children?: ReactNode;
  compact?: boolean;
}) {
  const id = platform?.id ?? "";
  const hero = usePlatformArt(id, "platform_hero");
  const logo = usePlatformArt(id, "platform_logo");
  const icon = usePlatformArt(id, "platform_icon");
  const logoInfo = useImageInfo(logo);
  const reduced = useReducedMotion();
  const title = platform ? platform.shortName : "Toute la collection";
  const count =
    shown !== undefined && shown !== total ? `${shown} jeu${shown > 1 ? "x" : ""} sur ${total}` : `${total} jeu${total > 1 ? "x" : ""}`;
  // un logo clair serait invisible sur le blanc : on garde alors le nom
  const showLogo = !!logo && logoInfo.tone === "dark";

  const badge = icon ? (
    <img src={icon} alt="" draggable={false} className={`${compact ? "size-12" : "size-16"} shrink-0 object-contain`} />
  ) : (
    <span className={`grid ${compact ? "size-12 rounded-[1.1rem]" : "size-16 rounded-[1.4rem]"} shrink-0 place-items-center bg-cream-deep text-ink`}>
      {platform ? <PlatformGlyph glyph={platform.glyph} size={compact ? 30 : 40} /> : <Icon name="grid" size={compact ? "1.5rem" : "2rem"} />}
    </span>
  );

  if (compact) {
    return (
      <div className="flex items-center justify-between gap-5 rounded-[1.75rem] bg-white px-5 py-3 shadow-[var(--shadow-slab)]">
        <div className="flex min-w-0 items-center gap-4">
          {badge}
          <div className="min-w-0 text-ink">
            <h1 className="truncate text-xl font-bold">{platform?.name ?? title}</h1>
            <p className="text-sm font-semibold text-ink-soft">{count}</p>
          </div>
        </div>
        <div className="shrink-0">{children}</div>
      </div>
    );
  }

  const name = showLogo ? (
    <h1 className="m-0">
      <img src={logo!} alt={title} draggable={false} style={trimStyle(logoInfo)} className="block max-h-[3.4rem] max-w-[22rem] object-contain object-left" />
    </h1>
  ) : (
    <h1 className="text-[2.3rem] leading-none font-semibold text-ink">{title}</h1>
  );
  const meta = (
    <div className="mt-1.5 text-[0.95rem] font-bold text-ink-soft">
      {count}
      {platform && ` · ${platform.manufacturer} · ${platform.year}`}
    </div>
  );

  if (!platform || !hero) {
    return (
      <div className="flex items-end justify-between gap-6 pt-1">
        <motion.div key={id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex items-center gap-4">
          {badge}
          <div>
            {name}
            {meta}
          </div>
        </motion.div>
        {children}
      </div>
    );
  }

  return (
    <motion.div
      key={id}
      initial={{ opacity: 0, y: reduced ? 0 : 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING.gentle}
      className="mt-1 flex h-[9.5rem] items-center gap-6 rounded-[1.75rem] bg-white py-3 pr-3 pl-7 shadow-[var(--shadow-slab)]"
    >
      <div className="flex min-w-0 flex-1 items-center gap-4">
        {badge}
        <div className="min-w-0">
          {name}
          {meta}
        </div>
      </div>
      <div className="shrink-0">{children}</div>
      <img src={hero} alt="" draggable={false} className="h-full w-[42%] shrink-0 rounded-[1.25rem] object-cover object-[center_40%]" />
    </motion.div>
  );
}
