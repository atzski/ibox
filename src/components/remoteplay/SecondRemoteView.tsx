import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { SPRING } from "@/motion/tokens";
import { sound, type SoundCue } from "@/services/sound";
import { Icon, type IconName } from "@/components/ui/Icon";
import { applyKey, keyboardRows, type SecondCommand, type SecondRemote } from "@/components/second/model";
import "./secondRemote.css";

/**
 * Écran du bas de la Thor pendant une session d'invité (docs/ANDROID.md §37) : l'image de l'hôte
 * reste seule en haut ; ici, la latence en grand, le menu de la session, quitter, et la discussion
 * avec l'ami qui héberge (messages rapides ou clavier tactile). Page du bas : aucune dépendance au
 * reste d'iBox, les touchers repartent par `send`.
 */

type Panel = "session" | "chat";

/** Réponses d'un toucher, sans clavier. */
const QUICK = ["J'arrive !", "Bien joué !", "Pause ?", "Encore une ?", "Ça rame un peu"];

export function SecondRemoteView({ remote, lang, send }: { remote: SecondRemote; lang: string; send: (cmd: SecondCommand, cue?: SoundCue) => void }) {
  const chat = remote.chat;
  const [panel, setPanel] = useState<Panel>("session");
  // messages de l'hôte arrivés pendant que la session est affichée : pastille sur l'onglet
  const [seen, setSeen] = useState(0);
  const fromHost = chat?.filter((m) => !m.mine).length ?? 0;
  useEffect(() => {
    if (panel === "chat") setSeen(fromHost);
  }, [panel, fromHost]);
  const unread = panel === "chat" ? 0 : Math.max(0, fromHost - seen);
  const first = useRef(true);
  useEffect(() => {
    // pas de son pour les anciens messages chargés à l'ouverture
    if (first.current) {
      first.current = false;
      setSeen(fromHost);
      return;
    }
    if (unread > 0) sound.play("message");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromHost]);

  const current: Panel = chat ? panel : "session";
  return (
    <div className="ibx2-play">
      <div className="ibx2-play-head">
        <span className="ibx2rp-dot" style={{ background: remote.color, boxShadow: `0 0 10px ${remote.color}` }} />
        <div className="ibx2-play-title">
          <span className="ibx2-platform">{remote.mypc ? "Depuis mon PC" : "Remote Play"}</span>
          <strong data-raw>{remote.host}</strong>
        </div>
        {chat && (
          <nav className="ibx2-tabs" aria-label="Panneaux">
            <Tab icon="gamepad" label="Session" pressed={current === "session"} onTap={() => setPanel("session")} />
            <Tab icon="chat" label="Discussion" pressed={current === "chat"} onTap={() => setPanel("chat")} badge={unread} />
          </nav>
        )}
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.section key={current} className="ibx2-panel" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={SPRING.snappy}>
          {current === "session" ? <SessionPanel remote={remote} send={send} /> : <ChatPanel chat={chat ?? []} lang={lang} send={send} />}
        </motion.section>
      </AnimatePresence>
    </div>
  );
}

function SessionPanel({ remote, send }: { remote: SecondRemote; send: (cmd: SecondCommand, cue?: SoundCue) => void }) {
  // quitter demande un second toucher (l'écran du bas se touche facilement en jouant)
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!confirm) return;
    const t = window.setTimeout(() => setConfirm(false), 4000);
    return () => window.clearTimeout(t);
  }, [confirm]);
  const latency = remote.latencyMs === null ? null : Math.round(remote.latencyMs);
  return (
    <div className="ibx2rp-session">
      <div className="ibx2rp-latency">
        <span className="ibx2rp-latency-value" style={{ color: remote.color }} data-raw>
          {latency === null ? "—" : latency}
          <small> ms</small>
        </span>
        <span className="ibx2rp-latency-label">Latence de l'image</span>
        <span className="ibx2rp-quality">{remote.quality}</span>
      </div>
      <div className="ibx2rp-grid">
        <Info label="Images/s" value={remote.fps === null ? "—" : String(Math.round(remote.fps))} />
        <Info label="Débit" value={remote.bitrateKbps === null ? "—" : `${(remote.bitrateKbps / 1000).toFixed(1)} Mbit/s`} />
        <Info label={remote.play ? "Manette" : "Mode"} value={remote.play ? (remote.pad ? remote.pad.replace(/\s*\(.*\)\s*$/, "") : "Aucune") : "Spectateur"} raw={remote.play && !!remote.pad} />
      </div>
      {remote.ended ? (
        <p className="ibx2-empty">Session terminée.</p>
      ) : (
        <div className="ibx2-actions">
          <Tap className="ibox-btn ibox-btn-primary ibx2-btn ibx2-btn-primary" label={remote.menu ? "Reprendre" : "Menu de la session"} onTap={() => send({ type: "remote", action: "menu" }, "open")}>
            <Icon name={remote.menu ? "play" : "grid"} size="1.15em" />
            <span>{remote.menu ? "Reprendre" : "Menu de la session"}</span>
          </Tap>
          <Tap
            className={`ibox-btn ibx2-btn ${confirm ? "ibx2rp-quit-confirm" : "ibox-btn-soft"}`}
            label={confirm ? "Toucher encore pour quitter" : "Quitter la session"}
            onTap={() => {
              if (!confirm) {
                sound.play("tap");
                return setConfirm(true);
              }
              send({ type: "remote", action: "leave" }, "back");
            }}
          >
            <Icon name="power" size="1.1em" />
            <span>{confirm ? "Toucher encore pour quitter" : remote.mypc ? "Revenir aux jeux du PC" : "Quitter la session"}</span>
          </Tap>
        </div>
      )}
    </div>
  );
}

function ChatPanel({ chat, lang, send }: { chat: NonNullable<SecondRemote["chat"]>; lang: string; send: (cmd: SecondCommand, cue?: SoundCue) => void }) {
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState("");
  const [shift, setShift] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [chat, typing]);
  const say = (body: string) => {
    if (!body.trim()) return;
    send({ type: "remote", action: "say", text: body }, "tap");
    setText("");
    setTyping(false);
  };
  const press = (key: string) => {
    if (key === "enter") return say(text);
    if (key === "close") return setTyping(false);
    setText((t) => applyKey(t, shift && key.length === 1 ? key.toUpperCase() : key));
    if (shift) setShift(false);
  };
  const key = (k: string, children: ReactNode, cls = "", cue: SoundCue = "tap", label?: string) => (
    <button key={k} type="button" className={`ibox-key ibx2-key ${cls}`} aria-label={label} aria-pressed={k === "shift" ? shift : undefined} data-silent onPointerDown={(e) => { e.preventDefault(); sound.play(cue); if (k === "shift") setShift((v) => !v); else press(k); }}>
      {children}
    </button>
  );
  return (
    <div className="ibx2rp-chat">
      <div ref={list} className="ibx2rp-messages">
        {chat.length === 0 ? (
          <p className="ibx2-empty">Un mot pour votre ami, sans quitter la partie.</p>
        ) : (
          chat.map((m) => (
            <div key={m.id} className={`ibx2rp-msg ${m.mine ? "ibx2rp-mine" : ""} ${m.pending ? "ibx2rp-pending" : ""} ${m.failed ? "ibx2rp-failed" : ""}`} data-raw>
              {m.body}
            </div>
          ))
        )}
        {chat.some((m) => m.failed) && <p className="ibx2rp-error">Message non envoyé.</p>}
      </div>
      {typing ? (
        <>
          <div className="ibx2rp-input" data-raw>
            {text || <span className="ibx2-faint">Votre message…</span>}
            <span className="ibx2-caret" aria-hidden />
          </div>
          <div className="ibx2-keys" role="group" aria-label="Clavier">
            {keyboardRows(lang).map((row, i) => (
              <div key={i} className="ibx2-key-row">
                {row.map((k) => key(k, shift ? k.toUpperCase() : k))}
              </div>
            ))}
            <div className="ibx2-key-row">
              {key("shift", "⇧", "ibx2-key-wide", "tap", "Majuscule")}
              {key("close", <Icon name="arrowDown" size="1.1em" />, "ibx2-key-wide", "back", "Fermer le clavier")}
              {key("space", null, "ibx2-key-space", "tap", "Espace")}
              {key("backspace", "⌫", "ibx2-key-wide", "back", "Effacer")}
              {key("enter", <Icon name="chevronRight" size="1.1em" />, "ibx2-key-wide ibx2rp-send", "tap", "Envoyer")}
            </div>
          </div>
        </>
      ) : (
        <div className="ibx2rp-quick">
          {QUICK.map((q) => (
            <Tap key={q} className="ibox-btn ibox-btn-soft ibx2rp-chip" label={q} onTap={() => say(q)}>
              {q}
            </Tap>
          ))}
          <Tap className="ibox-btn ibox-btn-primary ibx2rp-chip" label="Écrire" onTap={() => setTyping(true)} cue="open">
            <Icon name="edit" size="1em" />
            <span>Écrire</span>
          </Tap>
        </div>
      )}
    </div>
  );
}

function Info({ label, value, raw }: { label: string; value: string; raw?: boolean }) {
  return (
    <div className="ibx2rp-info">
      <span className="ibx2-stat-label">{label}</span>
      <strong {...(raw ? { "data-raw": true } : {})}>{value}</strong>
    </div>
  );
}

function Tab({ icon, label, pressed, onTap, badge = 0 }: { icon: IconName; label: string; pressed: boolean; onTap: () => void; badge?: number }) {
  return (
    <Tap className="ibx2-tab" pressed={pressed} onTap={onTap} label={label} cue="tab">
      <Icon name={icon} size="1.05em" />
      <span>{label}</span>
      {badge > 0 && <span className="ibx2rp-badge" data-raw>{badge}</span>}
    </Tap>
  );
}

function Tap({ className, onTap, label, children, pressed, cue }: { className: string; onTap: () => void; label: string; children: ReactNode; pressed?: boolean; cue?: SoundCue }) {
  return (
    <motion.button
      type="button"
      className={className}
      aria-label={label}
      aria-pressed={pressed}
      data-silent={cue ? undefined : true}
      whileTap={{ scale: 0.95 }}
      transition={SPRING.snappy}
      onClick={() => {
        if (cue) sound.play(cue);
        onTap();
      }}
    >
      {children}
    </motion.button>
  );
}
