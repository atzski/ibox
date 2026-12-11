import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { useMediaUrl } from "@/art/useMediaUrl";
import { DEFAULT_SCREEN_LAYOUT, SCREEN_LAYOUTS, hasScreenChoice, isScreenLayout, layoutRects, type Rect, type ScreenLayoutId } from "@/domain/dualScreen";
import { launcherApi, useLauncher } from "@/services/launcher";
import { useLibrary } from "@/services/library";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";
import { dualApi, useDualProjects } from "@/services/dualProjects";
import type { Game } from "@/domain/types";

const pct = (r: Rect) => ({ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });

/** Écran du jeu sans image : un petit monde (ciel, soleil, collines), lisible dans les deux thèmes. */
const WORLD = [
  "radial-gradient(circle at 76% 30%, #fff4c4 0 8%, transparent 8.5%)",
  "radial-gradient(70% 55% at 88% 112%, #3f9e57 98%, transparent 100%)",
  "radial-gradient(85% 60% at 18% 118%, #5cc46b 98%, transparent 100%)",
  "linear-gradient(180deg, #7fc8f8 0%, #c9ecff 78%)",
].join(", ");

/**
 * Aperçu d'une disposition : la télé (cadre 16:9) avec l'écran du jeu, qui montre une image du
 * jeu, et l'écran tactile, plus sobre, aux vraies proportions de la console.
 */
function Preview({ layout, platformId, image, chosen }: { layout: ScreenLayoutId; platformId: string; image: string | null; chosen: boolean }) {
  const { top, bottom } = layoutRects(layout, platformId);
  return (
    <div className="relative aspect-video overflow-hidden rounded-[0.85rem] bg-[#101116] ring-1 ring-black/10 dark:ring-white/10">
      <div className="absolute overflow-hidden rounded-[3px]" style={{ ...pct(top), background: WORLD }}>
        {image && <img src={image} alt="" className="h-full w-full object-cover" draggable={false} />}
      </div>
      {bottom && (
        <div
          className="absolute grid place-items-center rounded-[3px] bg-[#e9e6ef]"
          style={{ ...pct(bottom), backgroundImage: "radial-gradient(rgba(40,36,60,0.14) 1px, transparent 1.2px)", backgroundSize: "6px 6px" }}
        >
          {/* le stylet posé sur l'écran tactile */}
          <span className="aspect-square h-[24%] min-h-1.5 rounded-full border-2 border-[#6b6680]/70" />
        </div>
      )}
      {chosen && (
        <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 rounded-full bg-[#ffffff] px-2 py-0.5 text-[0.7rem] font-extrabold text-[#2a2733] shadow-[0_4px_10px_-4px_rgba(0,0,0,0.5)]">
          <Icon name="check" size="0.95em" />
          Choix actuel
        </span>
      )}
    </div>
  );
}

function useScreenImage(game: Game | undefined): string | null {
  const shot = useMediaUrl(game, "screenshot");
  const title = useMediaUrl(game, "title");
  const hero = useMediaUrl(game, "hero");
  const front = useMediaUrl(game, "front");
  return shot ?? title ?? hero ?? front;
}

/**
 * Choix de la disposition des deux écrans d'un jeu DS ou 3DS. Posé au premier lancement
 * (`onPick` lance alors le jeu) ou depuis la fiche du jeu. Le choix actuel est marqué et a le
 * focus ; sans choix, le grand écran de jeu (le plus lisible sur une télé).
 */
export function ScreenLayoutChooser({
  gameId,
  title,
  platformId,
  current,
  onPick,
  onClose,
  playing,
}: {
  gameId: number;
  title: string;
  platformId: string;
  current: string | undefined;
  onPick: (layout: ScreenLayoutId) => void;
  onClose: () => void;
  /** Question posée avant de jouer : le choix lance le jeu. */
  playing: boolean;
}) {
  const game = useLibrary((s) => s.games.find((g) => g.dbId === gameId) ?? s.realGames.find((g) => g.dbId === gameId));
  const image = useScreenImage(game);
  const focus = isScreenLayout(current) ? current : DEFAULT_SCREEN_LAYOUT;
  // « Second écran » : seulement avec un second moniteur branché (projets 2 écrans)
  const monitors = useDualProjects((s) => s.monitors);
  useEffect(() => {
    void dualApi.monitors().then((n) => useDualProjects.setState({ monitors: n }), () => undefined);
  }, []);
  return (
    <Modal title="Disposition des écrans" subtitle={title} width="min(66rem, 100%)" onClose={onClose}>
      <p className="text-[0.92rem] font-semibold text-ink-soft">
        {playing
          ? "Comment afficher les deux écrans de ce jeu ? iBox s'en souviendra : vous pourrez changer depuis la fiche du jeu."
          : "iBox applique ce choix à chaque lancement de ce jeu."}
      </p>
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4" data-nav-group="screen-layouts">
        {SCREEN_LAYOUTS.filter((l) => l.id !== "two" || monitors > 1 || current === "two").map((l) => {
          const chosen = l.id === current;
          return (
            <button
              key={l.id}
              type="button"
              data-focusable
              data-autofocus={l.id === focus || undefined}
              onClick={() => {
                sound.play("select");
                onPick(l.id);
              }}
              className="ibox-focusable ibox-lift flex flex-col gap-2.5 rounded-[1.25rem] bg-white p-2.5 text-left shadow-[0_10px_22px_-18px_rgba(30,40,70,0.55)] [--ring-radius:1.25rem]"
            >
              <Preview layout={l.id} platformId={platformId} image={image} chosen={chosen} />
              <span className="min-w-0 px-1 pb-0.5">
                <span className="block font-extrabold text-ink">{l.label}</span>
                <span className="block text-[0.82rem] leading-snug font-semibold text-ink-soft">{l.hint}</span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-5 flex justify-end">
        <Button variant="ghost" onClick={onClose}>
          {playing ? "Annuler" : "Fermer"}
        </Button>
      </div>
    </Modal>
  );
}

/**
 * Pastille de la fiche d'un jeu DS ou 3DS (lancé par melonDS ou Azahar) : la disposition retenue,
 * qui se change dans la même fenêtre que la question du premier lancement.
 */
export function ScreenLayoutKey({ gameId, title, platformId }: { gameId: number; title: string; platformId: string }) {
  const [supported, setSupported] = useState(false);
  const [open, setOpen] = useState(false);
  const current = useSettings((s) => s.screenLayouts?.[String(gameId)]);
  const phase = useLauncher((s) => s.phase);
  useEffect(() => {
    if (platformId !== "ds" && platformId !== "3ds") return setSupported(false);
    let alive = true;
    // l'émulateur du jeu peut changer (réglages) : relu à chaque retour sur la fiche
    void launcherApi.plan(gameId).then(
      (p) => alive && setSupported(hasScreenChoice(p.profileId)),
      () => alive && setSupported(false),
    );
    return () => {
      alive = false;
    };
  }, [gameId, platformId, phase === "idle"]);
  if (!supported) return null;
  const label = SCREEN_LAYOUTS.find((l) => l.id === current)?.label;
  return (
    <>
      <button
        type="button"
        data-focusable
        aria-haspopup="dialog"
        onClick={() => {
          sound.play("toggle");
          setOpen(true);
        }}
        className="ibox-focusable ibox-key flex h-10 max-w-full min-w-0 items-center gap-2 rounded-full! px-3.5 text-left text-[0.86rem] font-bold text-ink [--ring-radius:999px]"
      >
        <span className="min-w-0 truncate">{label ? `Écrans : ${label}` : "Écrans : à choisir"}</span>
        <Icon name="chevronUp" size="0.95em" className="shrink-0 text-ink-soft" />
      </button>
      {open && (
        <ScreenLayoutChooser
          gameId={gameId}
          title={title}
          platformId={platformId}
          current={current}
          onPick={(layout) => {
            const s = useSettings.getState();
            s.set("screenLayouts", { ...(s.screenLayouts ?? {}), [String(gameId)]: layout });
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
          playing={false}
        />
      )}
    </>
  );
}

/** Monté une fois dans l'application : question posée avant le premier lancement (services/launcher.ts). */
export function ScreenLayoutHost() {
  const pending = useLauncher((s) => s.pendingScreens);
  const current = useSettings((s) => (pending ? s.screenLayouts?.[String(pending.gameId)] : undefined));
  if (!pending) return null;
  const { answerScreens, cancelScreens } = useLauncher.getState();
  return (
    <ScreenLayoutChooser
      key={pending.gameId}
      gameId={pending.gameId}
      title={pending.title}
      platformId={pending.platformId}
      current={current}
      onPick={answerScreens}
      onClose={cancelScreens}
      playing
    />
  );
}
