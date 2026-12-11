import { useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { consoleHistory, consoleInfo, type ConsoleInfo } from "@/domain/platformCatalog";
import { getPlatform } from "@/domain/platforms";
import type { ConsoleStatus } from "@/services/emulators";
import { StatusPill } from "@/components/platforms/StatusPill";
import { PLATFORM_FILTERS } from "@/components/platforms/platformsSplit";
import { Icon } from "@/components/ui/Icon";
import { SecondSend } from "./SecondScreen";
import type { PlatformsButton, SecondPlatforms } from "./model";
import "./platforms.css";

/** Pas de la frise (largeur d'une console et son espace), en rem : aéré, cinq consoles à l'écran. */
const STEP_REM = 11.7;

const LABEL: Record<PlatformsButton, string> = { yes: "Oui", no: "Non", collection: "Voir la collection", sheet: "Fiche complète" };

/**
 * iBox Platforms sur l'écran du bas (deux écrans, docs/ANDROID.md §54). La frise sert à naviguer ;
 * la console choisie montre ses infos : année, fabricant, jeux, émulateur et son état, et
 * « Installer … ? Oui / Non ». Le haut garde les consoles en grand et le nom : rien en double.
 * L'état vient du haut (`SplitPlatforms`), la croix aussi : `hand` et `focus` disent où elle est.
 */
export function BottomPlatforms({ platforms, lang }: { platforms: SecondPlatforms; lang: string }) {
  const send = useContext(SecondSend);
  const list = useMemo(() => platforms.ids.map((id) => consoleInfo(id)).filter((c): c is ConsoleInfo => !!c), [platforms.ids]);
  const info = consoleInfo(platforms.active);
  if (!info) return null;
  const style = { "--pf-glow": info.ambience.glow, "--pf-accent": info.ambience.accent } as CSSProperties;
  return (
    <div className={`ibx2p${platforms.detail ? " is-detail" : ""}`} style={style}>
      <div className="ibx2p-halo" aria-hidden />
      <HandLine on={platforms.hand !== "top"} />
      <Timeline platforms={platforms} list={list} send={send} />
      <Infos platforms={platforms} info={info} lang={lang} send={send} />
    </div>
  );
}

function HandLine({ on }: { on: boolean }) {
  return <div aria-hidden className={`ibx2p-hand${on ? " is-on" : ""}`} />;
}

type Send = (cmd: import("./model").SecondCommand, cue?: import("@/services/sound").SoundCue) => void;

function Timeline({ platforms, list, send }: { platforms: SecondPlatforms; list: ConsoleInfo[]; send: Send }) {
  const index = Math.max(0, list.findIndex((c) => c.id === platforms.active));
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? index;
  const active = list[shown];
  const tools = useRef<HTMLDivElement>(null);
  const toolsHand = platforms.hand === "tools";

  // filtres à la manette : le filtre choisi reste visible
  useEffect(() => {
    if (!toolsHand) return;
    tools.current?.querySelector<HTMLElement>(`[data-i="${platforms.focus}"]`)?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [toolsHand, platforms.focus]);

  return (
    <section className="ibx2p-view ibx2p-timeline" aria-hidden={platforms.detail}>
      <div ref={tools} className="ibx2p-filters no-scrollbar">
        {PLATFORM_FILTERS.map((f, i) => (
          <button
            key={f.label}
            data-i={i}
            aria-pressed={i === platforms.filter}
            className={`ibx2p-chip${toolsHand && i === platforms.focus ? " is-pad" : ""}`}
            onClick={() => send({ type: "platforms", action: "filter", index: i })}
          >
            {i === 0 && <Icon name="tune" size="1em" />}
            {f.label}
          </button>
        ))}
      </div>

      {active && (
        <div className="ibx2p-decade" aria-hidden data-no-i18n>
          {Math.floor(active.year / 10) * 10}
        </div>
      )}

      <div className="ibx2p-track">
        <div className="ibx2p-line" aria-hidden />
        <div className="ibx2p-cursor" aria-hidden />
        <div className="ibx2p-rail" style={{ transform: `translateX(calc(${-shown * STEP_REM}rem - 4.2rem))` }}>
          {list.map((c, i) => {
            const era = i === 0 || Math.floor(c.year / 10) !== Math.floor(list[i - 1].year / 10);
            return (
              <button
                key={c.id}
                className={`ibx2p-item${i === shown ? " is-on" : ""}`}
                aria-label={`${c.name}, ${c.year}`}
                onClick={() => send({ type: "platforms", action: "select", id: c.id }, i === index ? undefined : "move")}
              >
                {era && <span className="ibx2p-era" data-no-i18n>{Math.floor(c.year / 10) * 10}</span>}
                <span className="ibx2p-photo"><img src={c.photo} alt="" loading="lazy" decoding="async" draggable={false} /></span>
                <span className="ibx2p-dot" aria-hidden />
                <span className="ibx2p-year" data-no-i18n>{c.year}</span>
                <span className="ibx2p-name" data-no-i18n>{shortName(c)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {list.length > 1 && (
        <Scrubber
          count={list.length}
          index={shown}
          onMove={(i) => {
            setDrag(i);
            if (list[i] && list[i].id !== platforms.active) send({ type: "platforms", action: "select", id: list[i].id }, "move");
          }}
          onDone={() => setDrag(null)}
        />
      )}
    </section>
  );
}

/** Défilement rapide au doigt : toute la frise d'un bord à l'autre. */
function Scrubber({ count, index, onMove, onDone }: { count: number; index: number; onMove: (i: number) => void; onDone: () => void }) {
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const last = count - 1;
  const at = (x: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (x - r.left) / r.width)) * last);
  };
  const f = last > 0 ? index / last : 0;
  return (
    <div
      ref={track}
      className="ibx2p-scrub"
      role="slider"
      aria-label="Défilement rapide des consoles"
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={index}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
        onMove(at(e.clientX));
      }}
      onPointerMove={(e) => dragging.current && onMove(at(e.clientX))}
      onPointerUp={() => {
        dragging.current = false;
        onDone();
      }}
      onPointerCancel={() => {
        dragging.current = false;
        onDone();
      }}
    >
      <span className="ibx2p-scrub-track" />
      <span className="ibx2p-scrub-fill" style={{ transform: `scaleX(${f})` }} />
      <span className="ibx2p-scrub-knob" style={{ left: `${f * 100}%` }} />
    </div>
  );
}

function Infos({ platforms, info, lang, send }: { platforms: SecondPlatforms; info: ConsoleInfo; lang: string; send: Send }) {
  const pad = platforms.hand === "bottom";
  const button = (b: PlatformsButton, i: number) => (
    <button
      key={b}
      className={`ibx2p-btn${b === "yes" ? " is-main" : ""}${pad && platforms.focus === i ? " is-pad" : ""}`}
      onClick={() => send({ type: "platforms", action: "press", button: b })}
    >
      {b === "collection" && <Icon name="shelf" size="1.1em" />}
      {LABEL[b]}
    </button>
  );
  const ask = platforms.buttons.filter((b) => b === "yes" || b === "no");
  const more = platforms.buttons.filter((b) => b !== "yes" && b !== "no");
  const offset = ask.length;
  const status = platforms.status as ConsoleStatus;
  return (
    <section className="ibx2p-view ibx2p-infos" aria-hidden={!platforms.detail}>
      <button className="ibx2p-back" aria-label="Revenir à la frise" onClick={() => send({ type: "platforms", action: "back" }, "back")}>
        <Icon name="chevronLeft" size="1.2em" />
      </button>
      <div className="ibx2p-facts">
        <div className="ibx2p-fact">
          <b data-no-i18n>{info.year}</b>
          <span>
            {info.manufacturer}
            {info.generation ? <> · {`${info.generation}${info.generation === 1 ? "re" : "e"} génération`}</> : null}
          </span>
        </div>
        {info.support === "full" && (
          <div className="ibx2p-fact">
            <b data-no-i18n>{platforms.count}</b>
            <span>{platforms.count > 1 ? "jeux dans la bibliothèque" : "jeu dans la bibliothèque"}</span>
          </div>
        )}
      </div>

      <div className="ibx2p-card">
        <div className="ibx2p-card-head">
          {platforms.emulator && <span className="ibx2p-emu" data-no-i18n>{platforms.emulator}</span>}
          <StatusPill status={status} className="ibx2p-pill" />
        </div>
        {platforms.ask && platforms.emulator && (
          <>
            <p className="ibx2p-ask">Installer {platforms.emulator} ?</p>
            <div className="ibx2p-row">{ask.map((b, i) => button(b, i))}</div>
          </>
        )}
        {platforms.progress !== null && (
          <div className="ibx2p-progress" aria-hidden>
            <i style={{ transform: `scaleX(${platforms.progress})` }} />
          </div>
        )}
      </div>

      <div className="ibx2p-row ibx2p-more">{more.map((b, i) => button(b, i + offset))}</div>
      <p className="ibx2p-history" data-no-i18n>{consoleHistory(info, lang)}</p>
    </section>
  );
}

/** Nom court de la frise : celui du registre de la bibliothèque, sinon le nom sans constructeur. */
function shortName(c: ConsoleInfo): string {
  const extra: Record<string, string> = { ps4: "PS4", vita: "PS Vita", arcade: "Arcade" };
  return getPlatform(c.id)?.shortName ?? extra[c.id] ?? c.name;
}
