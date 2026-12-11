import { compat } from "@/theme/cssCompat";
import { SPRING } from "@/motion/tokens";
import { useSettings } from "@/services/settings";
import { motion } from "motion/react";
import { useId } from "react";
import { useInetbox, type InetFriend } from "@/services/inetbox";
import { Icon } from "@/components/ui/Icon";
import { sound } from "@/services/sound";

export const STATUS_COLOR = { online: "#5DBB8E", playing: "#5DBB8E", away: "#E8B04B", offline: "#C3C8D2", dnd: "#E0605A" } as const;

/** État affiché d'un ami : en jeu, en ligne, absent ou hors ligne. */
export function friendState(f: InetFriend, connected: boolean): { key: keyof typeof STATUS_COLOR; label: string } {
  if (!connected || f.status === "offline") return { key: "offline", label: "Hors ligne" };
  if (f.gameTitle) return { key: "playing", label: f.gameTitle };
  if (f.status === "away") return { key: "away", label: "Absent" };
  return { key: "online", label: "En ligne" };
}

/** Pastille d'état posée sur un avatar. */
export function StatusDot({ color, size = 14 }: { color: string; size?: number }) {
  return (
    <span
      className="absolute -right-0.5 -bottom-0.5 rounded-full border-[2.5px] border-white"
      style={{ width: size, height: size, background: color }}
    />
  );
}

type Presence = "online" | "dnd" | "invisible";
const PRESENCES: { v: Presence; label: string; dot: string; pill: string }[] = [
  { v: "online", label: "En ligne", dot: STATUS_COLOR.online, pill: "bg-mint-soft ring-mint-deep/40" },
  { v: "dnd", label: "Ne pas déranger", dot: STATUS_COLOR.dnd, pill: "bg-[color-mix(in_oklab,#E0605A_20%,var(--ibox-white))] ring-[#E0605A]/45" },
  { v: "invisible", label: "Invisible", dot: "currentColor", pill: "bg-white ring-ink/25" },
];

/**
 * Statut, façon console : « En ligne », « Ne pas déranger » (visible, mais
 * pop-ups et sons coupés) ou « Invisible » (vos amis ne voient ni votre
 * présence ni votre jeu). La pastille choisie se remplit.
 */
export function PresencePicker({ wide = false, small = false }: { wide?: boolean; small?: boolean }) {
  const user = useInetbox((s) => s.user);
  const busy = useInetbox((s) => s.busy);
  const act = useInetbox((s) => s.act);
  const dnd = useSettings((s) => !!s.doNotDisturb);
  const setSetting = useSettings((s) => s.set);
  const pill = useId();
  if (!user) return null;
  const visible = user.privacy.shareOnline;
  const current: Presence = !visible ? "invisible" : dnd ? "dnd" : "online";
  const set = (v: Presence) => {
    if (v === current) return;
    const show = v !== "invisible";
    if (show !== visible && busy) return;
    sound.play(v === "online" ? "on" : "off");
    setSetting("doNotDisturb", v === "dnd");
    if (show !== visible) void act("profile", { shareOnline: show });
  };
  return (
    // largeurs selon le texte (« Ne pas déranger » est plus long) : la pastille glisse d'un choix à l'autre
    <div role="radiogroup" aria-label="Mon statut" className={`relative rounded-full bg-cream-deep p-1 shadow-xs ring-1 ring-ink/15 ${wide ? "flex w-full" : "inline-flex"}`}>
      {PRESENCES.map((o) => (
        <button
          key={o.v}
          data-focusable
          role="radio"
          aria-checked={current === o.v}
          disabled={busy && (o.v === "invisible") === visible}
          title={o.v === "dnd" ? "Masque les pop-ups, coupe leurs sons et garde les notifications dans le centre iBox." : undefined}
          onClick={() => set(o.v)}
          className={`ibox-focusable relative flex ${wide ? "h-10 min-w-0 flex-[1_1_auto]" : "h-8"} items-center justify-center gap-1.5 rounded-full font-bold ${small ? "px-2 text-[0.72rem]" : "px-3 text-[0.8rem]"} whitespace-nowrap [--ring-radius:999px] ${current === o.v ? "text-ink" : "text-ink-soft"}`}
        >
          {current === o.v && <motion.span aria-hidden layoutId={pill} className={`absolute inset-0 rounded-full shadow-sm ring-1 ${o.pill}`} transition={SPRING.snappy} />}
          <span aria-hidden className="relative size-2.5 shrink-0 rounded-full border-2" style={{ borderColor: o.dot, background: current === o.v ? o.dot : undefined }} />
          <span className="relative truncate">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Tuile de réglage façon console : icône, nom court, état en clair et petit
 * interrupteur. Les trois réglages de la carte « moi » ont la même forme.
 */
export function SettingTile({ icon, label, state, on, onClick, disabled, title, tint }: {
  icon: Parameters<typeof Icon>[0]["name"]; label: string; state: string; on: boolean; onClick: () => void; disabled?: boolean; title?: string; tint: string;
}) {
  return (
    <button type="button" data-focusable role="switch" aria-checked={on} aria-label={label} title={title} disabled={disabled} onClick={onClick}
      className="ibox-focusable group relative flex min-w-0 flex-col items-start gap-1.5 rounded-[1.1rem] bg-white p-2.5 text-left shadow-xs ring-1 ring-ink/10 transition-colors [--ring-radius:1.1rem] disabled:cursor-not-allowed disabled:opacity-50"
      // teinte mêlée à la surface des cartes (et non au blanc) : claire le jour, sombre la nuit, texte toujours lisible
      style={on ? { background: compat(`color-mix(in oklab, ${tint} 18%, var(--ibox-white))`), boxShadow: compat(`inset 0 0 0 2px color-mix(in oklab, ${tint} 60%, var(--ibox-white))`) } : undefined}>
      <span className="flex w-full items-center justify-between">
        <span className="grid size-7 place-items-center rounded-lg text-[#fff] transition-colors" style={{ background: on ? tint : compat("color-mix(in oklab, var(--ibox-ink) 35%, var(--ibox-white))") }}>
          <Icon name={icon} size="0.95rem" />
        </span>
        <span aria-hidden className="relative h-4 w-7 rounded-full transition-colors" style={{ background: on ? tint : compat("color-mix(in oklab, var(--ibox-ink) 22%, var(--ibox-white))") }}>
          <motion.span className="absolute top-0.5 left-0.5 size-3 rounded-full bg-[#fff] shadow-sm" animate={{ x: on ? 12 : 0 }} transition={SPRING.snappy} />
        </span>
      </span>
      <span className="line-clamp-2 w-full text-[0.8rem] leading-tight font-bold text-ink">{label}</span>
      <span className="-mt-1 w-full truncate text-[0.7rem] font-bold text-ink-soft">{state}</span>
    </button>
  );
}

/** Interrupteur compact « montrer mon jeu ». */
export function GameShareToggle() {
  const user = useInetbox((s) => s.user);
  const busy = useInetbox((s) => s.busy);
  const act = useInetbox((s) => s.act);
  if (!user) return null;
  const on = user.privacy.shareGame;
  const disabled = busy || !user.privacy.shareOnline;
  return (
    <button
      data-focusable
      role="switch"
      aria-checked={on}
      aria-label="Montrer mon jeu à mes amis"
      title={on ? "Vos amis voient votre jeu" : "Votre jeu reste caché"}
      disabled={disabled}
      onClick={() => {
        sound.play(on ? "off" : "on");
        void act("profile", { shareGame: !on });
      }}
      className={`ibox-focusable flex h-10 items-center gap-1.5 rounded-full px-3 text-[0.8rem] font-bold shadow-xs ring-1 [--ring-radius:999px] disabled:cursor-not-allowed ${on ? "bg-mint-soft text-ink ring-mint-deep/40" : "bg-white text-ink-soft ring-ink/15"}`}
    >
      <Icon name="gamepad" size="1.1em" />
      {on ? "Partie visible" : "Partie cachée"}
    </button>
  );
}

