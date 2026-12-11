import { SPRING, TWEEN } from "@/motion/tokens";
import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Icon, type IconName } from "@/components/ui/Icon";
import { PadGlyph, type PadKey } from "@/components/shell/PadGlyph";
import { confirmButton, type ConfirmSide, type PadFamily } from "@/input/gamepad";
import { getPlatform } from "@/domain/platforms";
import { consoleControls, hasTouchScreen, type ControlRow } from "@/domain/consoleControls";
import { formatPlayTime } from "@/services/launcher";
import { useSettings } from "@/services/settings";
import { useCapability } from "@/services/capabilities";
import { sound } from "@/services/sound";

export interface IngameState {
  gameId: number;
  title: string;
  platformId: string;
  sessionSeconds: number;
  totalSeconds: number;
  /** Famille de la manette qui a ouvert le menu. */
  pad?: PadFamily;
  /** RetroArch : états sauvegardés et chargés depuis le menu. */
  states?: boolean;
}

type ActionId = "resume" | "ibox" | "save" | "load" | "controls" | "capture" | "clip" | "quit" | "acceptJoin" | "refuseJoin";
type Busy = "idle" | "busy" | "done" | "error";

interface Action {
  id: ActionId;
  icon: IconName;
  label: string;
  disabled?: boolean;
  danger?: boolean;
}

/**
 * Menu en jeu (bouton Guide, `ingame/`) : le jeu est en pause derrière, son image figée en fond.
 * Reprendre, états de RetroArch, commandes de la console, capture de l'instant, clip des
 * dernières secondes, quitter. Seul overlay en jeu d'iBox (l'overlay de capture est retiré). Les
 * directions et les boutons arrivent du natif (`ingame://input`) par position, avec la famille de
 * la manette : A valide sur une manette Xbox, ✕ sur une PlayStation, A (à droite) sur une
 * Nintendo, selon le réglage « Bouton qui valide ». Clavier et souris marchent aussi.
 */
export function IngameMenu({ game, preview, hasShot, clip }: { game: IngameState; preview: string | null; hasShot: boolean; clip: { seconds: number } | null }) {
  const [focus, setFocus] = useState(0);
  const [armed, setArmed] = useState<"quit" | "load" | null>(null);
  const [shot, setShot] = useState<Busy>("idle");
  const [clipped, setClipped] = useState<Busy>("idle");
  const [saveState, setSaveState] = useState<Busy>("idle");
  const [leaving, setLeaving] = useState(false);
  const [family, setFamily] = useState<PadFamily>(game.pad ?? "xbox");
  const side = useSettings((s) => s.gamepadConfirm);
  const canCapture = useCapability("capture");
  const platform = getPlatform(game.platformId);
  const controls = consoleControls(game.platformId);
  // partie en ligne hébergée : demande à rejoindre en attente (« Demander à rejoindre »), à accepter sans quitter le jeu
  const [joinRequest, setJoinRequest] = useState<{ id: string; fromName: string } | null>(null);
  useEffect(() => {
    const pick = (list: { incoming: { id: string; fromName: string }[] } | null) => setJoinRequest(list?.incoming[0] ?? null);
    void invoke<{ incoming: { id: string; fromName: string }[] }>("netplay_join_requests").then(pick, () => undefined);
    const off = listen<{ incoming: { id: string; fromName: string }[] }>("netplay://requests", (e) => pick(e.payload));
    return () => void off.then((f) => f(), () => undefined);
  }, []);

  const actions: Action[] = [
    { id: "resume", icon: "play", label: "Reprendre" },
    // reprise rapide : le jeu reste en pause, Home dans iBox l'y remet
    { id: "ibox", icon: "home", label: "Retour sur iBox" },
  ];
  if (joinRequest) {
    actions.push(
      { id: "acceptJoin", icon: "friends", label: `Laisser entrer ${joinRequest.fromName}` },
      { id: "refuseJoin", icon: "x", label: `Refuser ${joinRequest.fromName}` },
    );
  }
  if (game.states) {
    actions.push({
      id: "save",
      icon: saveState === "done" ? "check" : "download",
      label: saveState === "done" ? "État sauvegardé" : saveState === "busy" ? "Sauvegarde…" : saveState === "error" ? "RetroArch n'a pas répondu" : "Sauvegarder l'état",
      disabled: saveState === "busy",
    });
    actions.push(
      armed === "load"
        ? { id: "load", icon: "history", label: "Confirmer : charger", danger: true }
        : { id: "load", icon: "history", label: "Charger l'état" },
    );
  }
  if (controls) actions.push({ id: "controls", icon: "gamepad", label: "Commandes" });
  // Linux : pas de capture d'iBox (Steam fait les siennes) ; ni capture ni clip dans le menu
  if (canCapture) {
    actions.push({
      id: "capture",
      icon: shot === "done" ? "check" : "camera",
      label: shot === "done" ? "Capture gardée" : shot === "busy" ? "Enregistrement…" : shot === "error" ? "Capture impossible" : "Garder une capture",
      disabled: !hasShot || shot === "busy" || shot === "done",
    });
  }
  // clips activés (Réglages › Système) : les dernières secondes avant la pause
  if (clip && canCapture) {
    actions.push({
      id: "clip",
      icon: clipped === "done" ? "check" : "video",
      label: clipped === "done" ? "Clip gardé" : clipped === "busy" ? "Enregistrement…" : clipped === "error" ? "Clip impossible" : "Garder un clip",
      disabled: clip.seconds < 1 || clipped === "busy" || clipped === "done",
    });
  }
  actions.push(
    armed === "quit"
      ? { id: "quit", icon: "power", label: "Confirmer : quitter", danger: true }
      : { id: "quit", icon: "power", label: "Quitter le jeu" },
  );
  const current = actions[Math.min(focus, actions.length - 1)];

  const leave = useCallback(
    (command: "ingame_resume" | "ingame_quit" | "ingame_load_state" | "ingame_to_ibox") => {
      if (leaving) return;
      setLeaving(true);
      sound.play(command === "ingame_quit" ? "power" : "back");
      window.setTimeout(() => void invoke(command).catch(() => undefined), 160);
    },
    [leaving],
  );

  const activate = useCallback(
    (a: Action) => {
      if (a.disabled) return;
      switch (a.id) {
        case "resume":
          return leave("ingame_resume");
        case "ibox":
          return leave("ingame_to_ibox");
        case "quit":
        case "load":
          // deux appuis : ces actions font perdre la partie en cours
          if (armed !== a.id) {
            sound.play("select");
            return setArmed(a.id);
          }
          return leave(a.id === "quit" ? "ingame_quit" : "ingame_load_state");
        case "controls":
          return sound.play("select");
        case "acceptJoin":
        case "refuseJoin": {
          if (!joinRequest) return;
          const accept = a.id === "acceptJoin";
          sound.play(accept ? "confirm" : "back");
          setJoinRequest(null);
          return void invoke("netplay_answer_request", { requestId: joinRequest.id, accept }).catch(() => sound.play("error"));
        }
        case "save":
          setSaveState("busy");
          return void invoke("ingame_save_state").then(
            () => {
              sound.play("save");
              setSaveState("done");
            },
            () => {
              sound.play("error");
              setSaveState("error");
            },
          );
        case "clip":
          setClipped("busy");
          return void invoke("overlay_save_clip").then(
            () => {
              sound.play("save");
              setClipped("done");
            },
            () => {
              sound.play("error");
              setClipped("error");
            },
          );
        case "capture":
          setShot("busy");
          return void invoke("overlay_save_shot").then(
            () => {
              sound.play("save");
              setShot("done");
            },
            () => {
              sound.play("error");
              setShot("error");
            },
          );
      }
    },
    [armed, leave, joinRequest],
  );

  const move = useCallback(
    (delta: number) => {
      setFocus((f) => {
        const next = Math.max(0, Math.min(actions.length - 1, f + delta));
        if (next !== f) sound.play("move");
        return next;
      });
      setArmed(null);
    },
    [actions.length],
  );

  // signe de vie : sans lui, iBox reprend le jeu de lui-même (la page ne bloque jamais une partie)
  useEffect(() => {
    void invoke("ingame_alive").catch(() => undefined);
    const id = window.setInterval(() => void invoke("ingame_alive").catch(() => undefined), 1000);
    return () => window.clearInterval(id);
  }, []);

  // manette (par le natif, boutons par position) et clavier
  useEffect(() => {
    const on = (key: string, from: PadFamily) => {
      const confirm = confirmButton(from, side);
      if (key === "up" || key === "left") move(-1);
      else if (key === "down" || key === "right") move(1);
      else if (key === confirm) activate(current);
      else if (key === "south" || key === "east" || key === "home") leave("ingame_resume");
    };
    const off = listen<{ key: string; family: PadFamily }>("ingame://input", (e) => {
      setFamily(e.payload.family);
      on(e.payload.key, e.payload.family);
    });
    const onKey = (e: KeyboardEvent) => {
      const map: Record<string, string> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Escape: "back" };
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        activate(current);
      } else if (map[e.key]) {
        e.preventDefault();
        if (map[e.key] === "back") leave("ingame_resume");
        else on(map[e.key], family);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      void off.then((f) => f());
    };
  });

  return (
    <motion.div
      // ibox-on-dark : « white » reste du vrai blanc en thème sombre (le menu est toujours sur fond sombre)
      className="ibox-on-dark fixed inset-0 overflow-hidden text-white select-none"
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      transition={{ duration: leaving ? 0.16 : 0.22, ease: leaving ? TWEEN.exit.ease : undefined }}
    >
      {/* le jeu, figé, flouté derrière le menu */}
      {preview && <img src={preview} alt="" className="absolute inset-0 size-full scale-110 object-cover blur-[28px] saturate-[1.15]" draggable={false} />}
      <div className="absolute inset-0 bg-[linear-gradient(110deg,rgba(10,12,22,0.92)_0%,rgba(10,12,22,0.72)_45%,rgba(10,12,22,0.55)_100%)]" />

      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={SPRING.smooth}
        className="relative mx-auto flex h-full w-[min(78rem,92vw)] flex-col justify-center gap-7"
      >
        <header className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/14 px-3 py-1 text-[0.82rem] font-extrabold">
              <Icon name="pause" size="0.95em" />
              En pause
            </span>
            {platform && <span className="rounded-full bg-white/8 px-3 py-1 text-[0.82rem] font-bold text-white/75">{platform.name}</span>}
          </div>
          <h1 data-no-i18n className="truncate font-display text-[clamp(2rem,3.4vw,3.2rem)] leading-tight font-semibold">
            {game.title}
          </h1>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-[1rem] font-semibold text-white/65">
            <span>
              <span>Cette partie</span> <span data-no-i18n>{formatPlayTime(game.sessionSeconds)}</span>
            </span>
            {game.totalSeconds > 0 && (
              <span>
                <span>Au total</span> <span data-no-i18n>{formatPlayTime(game.totalSeconds + game.sessionSeconds)}</span>
              </span>
            )}
          </p>
        </header>

        <div className="grid grid-cols-[1.55fr_1fr] items-start gap-8">
          <div className="relative aspect-video overflow-hidden rounded-[1.6rem] bg-black/40 shadow-[0_40px_90px_-40px_rgba(0,0,0,0.9)] ring-1 ring-white/12">
            {preview ? (
              <img src={preview} alt="" className="size-full object-cover" draggable={false} />
            ) : (
              <div className="grid size-full place-items-center text-white/40">
                <Icon name="pause" size="3rem" />
              </div>
            )}
            <AnimatePresence>
              {current.id === "controls" && controls && (
                <motion.div
                  key="controls"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  className="absolute inset-0"
                >
                  <ControlsPanel rows={controls} family={family} side={side} touch={hasTouchScreen(game.platformId)} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <nav className="flex flex-col gap-2.5" aria-label="Menu en jeu">
            {actions.map((a, i) => {
              const on = current.id === a.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  aria-disabled={a.disabled || undefined}
                  onMouseEnter={() => setFocus(i)}
                  onClick={() => {
                    setFocus(i);
                    activate(a);
                  }}
                  className={`flex items-center gap-4 rounded-[1.2rem] px-5 py-3 text-left transition-[background-color,box-shadow,transform] duration-150 ${
                    on
                      ? a.danger
                        ? "scale-[1.02] bg-[#E8433A] shadow-[0_18px_40px_-18px_rgba(232,67,58,0.9)]"
                        : "scale-[1.02] bg-white text-[#16182a] shadow-[0_18px_40px_-18px_rgba(0,0,0,0.8)]"
                      : "bg-white/8 hover:bg-white/12"
                  } ${a.disabled && !on ? "opacity-45" : ""}`}
                >
                  <span className={`grid size-10 shrink-0 place-items-center rounded-full ${on && !a.danger ? "bg-[#16182a]/8" : "bg-white/12"}`}>
                    <Icon name={a.icon} size="1.2rem" />
                  </span>
                  <span className="min-w-0 truncate text-[1.06rem] font-extrabold">{a.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </motion.div>

      <footer className="absolute right-[4vw] bottom-[4vh] flex items-center gap-6 text-[0.9rem] font-extrabold text-white/80">
        <Hint k="confirm" label="Choisir" family={family} side={side} />
        <Hint k="back" label="Reprendre" family={family} side={side} />
      </footer>
    </motion.div>
  );
}

/** Boutons des consoles PlayStation : dessinés (les symboles de la police sont trop petits). */
const PS_FACES: Record<string, PadKey> = { "✕": "south", "○": "east", "□": "west", "△": "north" };

/** Boutons de la console sur la manette du joueur, par position (ce que font les émulateurs). */
function ControlsPanel({ rows, family, side, touch }: { rows: ControlRow[]; family: PadFamily; side: ConfirmSide; touch: boolean }) {
  // lu colonne par colonne, « Ce menu » compris
  const perColumn = Math.ceil((rows.length + 1) / 2);
  return (
    <div className="flex size-full flex-col gap-4 bg-[#11131f] p-6">
      <div className="text-[0.82rem] font-extrabold tracking-wide text-white/55">Commandes</div>
      <div className="grid flex-1 grid-flow-col grid-cols-2 content-center gap-x-6 gap-y-3" style={{ gridTemplateRows: `repeat(${perColumn}, auto)` }}>
        {rows.map((r) => (
          <div key={`${r.key}-${r.label}`} className="flex min-w-0 items-center gap-3">
            <span className="flex w-[4.5rem] shrink-0 justify-end">
              <PadGlyph k={r.key} family={family} side={side} size={30} />
            </span>
            {PS_FACES[r.label] ? (
              <PadGlyph k={PS_FACES[r.label]} family="playstation" side="south" size={30} />
            ) : (
              <span className="truncate text-[1rem] font-extrabold">{r.label}</span>
            )}
          </div>
        ))}
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex w-[4.5rem] shrink-0 justify-end">
            <PadGlyph k="guide" family={family} side={side} size={30} />
          </span>
          <span className="truncate text-[1rem] font-extrabold">Ce menu</span>
        </div>
      </div>
      <p className="text-[0.8rem] leading-snug font-semibold text-white/55">
        {touch && (
          <>
            <span>Écran tactile : la souris.</span>{" "}
          </>
        )}
        <span>Disposition par défaut de l'émulateur : si vous l'avez changée dans ses réglages, la vôtre compte.</span>
      </p>
    </div>
  );
}

function Hint({ k, label, family, side }: { k: PadKey; label: string; family: PadFamily; side: ConfirmSide }) {
  return (
    <span className="flex items-center gap-2">
      <PadGlyph k={k} family={family} side={side} size={26} />
      {label}
    </span>
  );
}
