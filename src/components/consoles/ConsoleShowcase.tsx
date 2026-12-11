import type { CSSProperties } from "react";
import { AnimatePresence, motion } from "motion/react";
import { getPlatform } from "@/domain/platforms";
import { PlatformsLogo } from "@/components/home/PlatformsLogo";
import { PadGlyph, type PadKey } from "@/components/shell/PadGlyph";
import { useGamepad } from "@/input/gamepad";
import { useSettings } from "@/services/settings";
import { Icon } from "@/components/ui/Icon";
import { ConsoleIcon } from "./ConsoleIcon";
import { useConsoleLogo } from "./logoThumb";
import "./consoles.css";

/**
 * La carte de l'onglet Consoles (docs/ANDROID.md §55) : le logo complet de la console, contenu et
 * centré sur une plaque (jamais coupé), son nombre de jeux et « Voir les jeux ». Sur une marque :
 * les icônes de ses consoles et son nom ; sur iBox Platforms : son logo et « Ouvrir ».
 * Deux écrans : l'écran du haut ; un seul écran : la droite de la page, à côté des cases.
 */
export type Shown =
  | { kind: "brand"; name: string; platformIds: string[]; games: number }
  | { kind: "console"; platformId: string; games: number }
  | { kind: "platforms" };

const gamesLabel = (n: number) => (n === 1 ? "1 jeu" : `${n} jeux`);

export function ConsoleShowcase({ shown, reduced, onOpen, onEditLogo }: {
  shown: Shown | null;
  /** Colonne qui a la croix. */
  column?: "brands" | "consoles";
  reduced: boolean;
  /** Un seul écran (ancien réglage, la carte suit sa boîte). */
  compact?: boolean;
  onOpen: () => void;
  /** Changer le logo de la console montrée (galerie iiDB). */
  onEditLogo?: (platformId: string) => void;
}) {
  const key = !shown ? "none" : shown.kind === "brand" ? `brand:${shown.name}` : shown.kind === "console" ? `console:${shown.platformId}` : "platforms";
  return (
    <div className="ibx-show">
      <AnimatePresence initial={false}>
        <motion.div
          key={key}
          className="ibx-show-slide"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1, transition: reduced ? { duration: 0.12 } : { type: "spring", stiffness: 360, damping: 32, mass: 0.8 } }}
          // l'ancien s'efface vite, sans bouger : jamais deux logos lisibles l'un sur l'autre
          exit={{ opacity: 0, transition: { duration: reduced ? 0.08 : 0.12, ease: [0.4, 0, 1, 1] } }}
        >
          {shown?.kind === "console" && <ConsoleHero platformId={shown.platformId} games={shown.games} onOpen={onOpen} onEditLogo={onEditLogo} />}
          {shown?.kind === "brand" && <BrandHero name={shown.name} platformIds={shown.platformIds} />}
          {shown?.kind === "platforms" && <PlatformsHero onOpen={onOpen} />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** Le logo complet de la console sur sa plaque (claire derrière un logo foncé). */
export function LogoPlate({ platformId, name }: { platformId: string; name: string }) {
  const logo = useConsoleLogo(platformId);
  const color = getPlatform(platformId)?.theme.primary ?? "#FF6A5C";
  return (
    <div className="ibx-show-plate ibx-cs-plate" data-tone={logo?.tone} style={{ "--cs-color": color } as CSSProperties}>
      {logo ? <img src={logo.src} alt="" draggable={false} className="ibx-show-logo" /> : <span className="ibx-show-name" data-no-i18n>{name}</span>}
    </div>
  );
}

function ConsoleHero({ platformId, games, onOpen, onEditLogo }: { platformId: string; games: number; onOpen: () => void; onEditLogo?: (platformId: string) => void }) {
  const name = getPlatform(platformId)?.name ?? platformId;
  return (
    <>
      <LogoPlate platformId={platformId} name={name} />
      <div className="ibx-show-row">
        <span className="ibx-show-count">{gamesLabel(games)}</span>
        <button type="button" tabIndex={-1} className="ibx-show-cta" disabled={!games} onClick={onOpen}>
          <PadKeyGlyph k="confirm" />
          Voir les jeux
        </button>
        {onEditLogo && (
          <button type="button" tabIndex={-1} className="ibx-show-edit" aria-label="Changer le logo" title="Changer le logo" onClick={() => onEditLogo(platformId)}>
            <Icon name="edit" size="1.05em" />
          </button>
        )}
      </div>
    </>
  );
}

function BrandHero({ name, platformIds }: { name: string; platformIds: string[] }) {
  return (
    <div className="ibx-show-plate">
      <div className="ibx-show-folder">
        {platformIds.slice(0, 4).map((id) => <span key={id}><ConsoleIcon platformId={id} px={128} /></span>)}
      </div>
      <div className="ibx-show-brand" data-no-i18n={name !== "Autres" || undefined}>{name}</div>
    </div>
  );
}

function PlatformsHero({ onOpen }: { onOpen: () => void }) {
  return (
    <>
      <div className="ibx-show-plate" data-tone="dark">
        <PlatformsLogo className="ibx-show-platforms" />
      </div>
      <div className="ibx-show-row">
        <button type="button" tabIndex={-1} className="ibx-show-cta" onClick={onOpen}>
          <PadKeyGlyph k="confirm" />
          Ouvrir
        </button>
      </div>
    </>
  );
}

/** Touche de la manette, dessinée comme sur la manette (rien sans manette). */
function PadKeyGlyph({ k }: { k: PadKey }) {
  const { connected, family } = useGamepad();
  const side = useSettings((s) => s.gamepadConfirm);
  if (!connected) return null;
  return <PadGlyph k={k} family={family} side={side} size={22} />;
}
