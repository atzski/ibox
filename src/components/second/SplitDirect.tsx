import { useContext, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { motion } from "motion/react";
import { SPRING } from "@/motion/tokens";
import { Icon, type IconName } from "@/components/ui/Icon";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { usePerformanceMode } from "@/services/budget";
import type { SecondSplit, SecondSplitEntry } from "./model";
import { SecondSend } from "./SecondScreen";
// styles : second.css, bloc « Community et Succès (community-succes) »

/**
 * Écran du bas, onglets iBox Community et Succès (docs/ANDROID.md §47) : la page reste en haut, ces
 * cases la pilotent d'un toucher. Community : les trois entrées avec leurs vrais logos (Le quartier,
 * Salons, Amis), puis les amis en ligne en liste (photo, état, jeu). Succès : la salle des trophées,
 * puis tous les jeux qui ont des succès, chacun avec le fond et le logo choisis sur sa fiche.
 */
export function SplitDirect({ split }: { split: SecondSplit }) {
  const list = useRef<HTMLDivElement>(null);
  // interface allégée (palier bas) : les logos de Community ne flottent pas
  const lite = usePerformanceMode();
  // la case choisie en haut reste visible quand la liste défile
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${split.sel}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [split.sel, split.tab]);
  return (
    <div ref={list} className={`ibx2-dx${lite ? " is-lite" : ""}`}>
      {split.tab === "community" ? <Community split={split} /> : <Achievements split={split} />}
    </div>
  );
}

function useActivate() {
  const send = useContext(SecondSend);
  return (index: number) => send({ type: "split", action: "activate", index });
}

/** Bouton du bas : léger enfoncement au toucher, rien d'autre. */
function Press({ i, sel, className, label, style, children }: { i: number; sel: number; className: string; label: string; style?: CSSProperties; children: ReactNode }) {
  const activate = useActivate();
  return (
    <motion.button type="button" data-i={i} data-silent className={`${className}${i === sel ? " is-sel" : ""}`} style={style}
      aria-label={label} aria-pressed={i === sel} whileTap={{ scale: 0.96 }} transition={SPRING.snappy} onClick={() => activate(i)}>
      {children}
    </motion.button>
  );
}

// ——— iBox Community ———

/** Vrais logos d'iBox Community (ceux des titres et des onglets de la page du haut). */
const SECTION_LOGO: Record<string, IconName> = {
  "community:feed": "community",
  "community:rooms": "gamepad",
  "community:friends": "friends",
};

function Community({ split }: { split: SecondSplit }) {
  const indexed = split.entries.map((e, i) => ({ e, i }));
  const sections = indexed.filter(({ e }) => e.kind === "communityTab" || e.kind === "friends");
  const friends = indexed.filter(({ e }) => e.kind === "friend");
  const net = split.entries.find((e) => e.kind === "friends")?.net;
  return (
    <>
      <div className="ibx2-dx-sections" style={{ gridTemplateColumns: `repeat(${sections.length}, minmax(0, 1fr))` }}>
        {sections.map(({ e, i }, k) => (
          <Press key={e.key} i={i} sel={split.sel} className="ibx2-dx-section" label={e.sub ? `${e.label}, ${e.sub}` : e.label} style={{ "--tile": e.color, "--d": `${-k * 1.7}s` } as CSSProperties}>
            <span className="ibx2-dx-float" aria-hidden>
              <span className="ibx2-dx-glow" />
              <span className="ibx2-dx-logo"><Icon name={SECTION_LOGO[e.key] ?? (e.icon as IconName)} size="3.4rem" /></span>
              {/* amis en ligne : un chiffre sur le logo, pas une phrase */}
              {e.kind === "friends" && !net && friends.length > 0 && <span className="ibx2-dx-count">{friends.length}</span>}
            </span>
            <span className="ibx2-dx-ground" aria-hidden />
            {/* pas de petite phrase sous le nom (la case la garde pour les lecteurs d'écran) */}
            <span className="ibx2-dx-name">{e.label}</span>
          </Press>
        ))}
      </div>
      {net ? (
        <div className="ibx2-dx-note">
          <Icon name={net === "offline" ? "globe" : "user"} size="1.6rem" />
          <span className="ibx2-dx-note-title">{net === "offline" ? "Vous êtes hors ligne" : "Pas encore connecté"}</span>
          <span className="ibx2-faint">
            {net === "offline"
              ? "Connectez la console au Wi-Fi."
              : "Connectez-vous à iNetbox, en haut."}
          </span>
        </div>
      ) : friends.length === 0 ? (
        <div className="ibx2-dx-note is-quiet">
          <span className="ibx2-faint">Aucun ami en ligne pour l'instant.</span>
        </div>
      ) : (
        <>
          <h3 className="ibx2-dx-head">En ligne</h3>
          <div className="ibx2-dx-friends">
            {friends.map(({ e, i }) => (
              <Press key={e.key} i={i} sel={split.sel} className="ibx2-dx-friend" label={e.label}>
                <FriendFace entry={e} />
                <span className="ibx2-dx-friend-text">
                  <span className="ibx2-dx-friend-name" data-raw>{e.label}</span>
                  <span className={`ibx2-dx-friend-sub${e.presence === "playing" ? " is-playing" : ""}`}>
                    {e.presence === "playing" && <Icon name="play" size="0.85em" />}
                    <span data-raw={e.presence === "playing" || undefined}>{e.sub}</span>
                  </span>
                </span>
              </Press>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function FriendFace({ entry }: { entry: SecondSplitEntry }) {
  const a = entry.avatar;
  return (
    <span className="ibx2-dx-face" style={{ "--tile": entry.color } as CSSProperties}>
      {a?.image ? <img src={a.image} alt="" draggable={false} />
        : a?.from ? <span className="ibx2-dx-face-preset" style={{ background: `linear-gradient(140deg, ${a.from}, ${a.to})` }}><Icon name={(a.icon ?? "user") as IconName} size="1.1rem" /></span>
        : <span className="ibx2-dx-face-initial" data-raw>{entry.label.slice(0, 1).toUpperCase()}</span>}
      <span className={`ibx2-dx-dot is-${entry.presence ?? "online"}`} />
    </span>
  );
}

// ——— Succès ———

function Achievements({ split }: { split: SecondSplit }) {
  const indexed = split.entries.map((e, i) => ({ e, i }));
  const hub = indexed.find(({ e }) => e.kind === "raHub");
  const games = indexed.filter(({ e }) => e.kind === "raGame");
  return (
    <>
      {hub && (
        <Press i={hub.i} sel={split.sel} className="ibx2-dx-hub" label={hub.e.label}>
          <span className="ibx2-dx-hub-logo"><BrandIcon name="achievements" size="3rem" /></span>
          <span className="ibx2-dx-hub-text">
            <span className="ibx2-dx-name">{hub.e.label}</span>
            {hub.e.sub && <span className="ibx2-dx-sub">{hub.e.sub}</span>}
          </span>
          <Icon name="chevronRight" size="1.1rem" className="ibx2-dx-hub-go" />
        </Press>
      )}
      {games.length > 0 && (
        <div className="ibx2-dx-games">
          {games.map(({ e, i }) => {
            const [count, ...rest] = e.sub.split(" · ");
            const counted = e.progress !== undefined;
            return (
              <Press key={e.key} i={i} sel={split.sel} className={`ibx2-dx-game${e.cover ? " has-art" : ""}`} label={e.label} style={{ "--tile": e.color } as CSSProperties}>
                {e.cover && <img className="ibx2-dx-game-art" src={e.cover} alt="" draggable={false} />}
                {!e.logo && <span className="ibx2-dx-game-title" data-raw>{e.label}</span>}
                <span className="ibx2-dx-game-foot">
                  <span className="ibx2-dx-game-meta">
                    <span data-raw>{counted ? rest.join(" · ") : e.sub}</span>
                    {counted && <b>{count}</b>}
                  </span>
                  {counted && (
                    <span className="ibx2-dx-bar"><span className={e.progress! >= 1 ? "is-done" : ""} style={{ width: `${Math.max(4, e.progress! * 100)}%` }} /></span>
                  )}
                </span>
              </Press>
            );
          })}
        </div>
      )}
    </>
  );
}
