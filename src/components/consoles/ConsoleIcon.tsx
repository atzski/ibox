import { getPlatform } from "@/domain/platforms";
import { useConsoleIcon } from "./logoThumb";
import "./consoles.css";

/**
 * Icône iiDB d'une console (docs/ANDROID.md §55) : rognée, centrée sur sa forme réelle, à la même
 * taille pour toutes les consoles. Elle remplit la boîte de son parent (carrée). Sans icône ni logo
 * (catalogue iiDB pas encore relié) : une plaque neutre et le nom court, jamais une couleur par
 * console ni une photo (les photos sont celles d'iBox Platforms).
 *
 * `src` : icône déjà préparée (écran du bas, reçue du haut) ; sinon lue ici.
 */
export function ConsoleIcon({ platformId, src, name, px = 192, className = "" }: { platformId?: string; src?: string; name?: string; px?: number; className?: string }) {
  const own = useConsoleIcon(src ? undefined : platformId, px);
  const icon = src ?? own;
  if (icon) return <img src={icon} alt="" draggable={false} decoding="async" className={`ibx-icon ${className}`} />;
  const label = name ?? (platformId ? getPlatform(platformId)?.shortName ?? platformId : "");
  return (
    <span className={`ibx-icon is-plain ${className}`}>
      <span data-no-i18n>{label}</span>
    </span>
  );
}
