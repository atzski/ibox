import { useId, useState, type ReactNode } from "react";
import { Avatar } from "@/components/profile/Avatar";
import { Icon, type IconName } from "@/components/ui/Icon";
import { artFamily, familyColors, type Family } from "@/components/ui/iconArt";
import { ago } from "@/components/social/FriendViews";
import { useReducedMotion } from "@/app/shellState";
import { useInetbox, type InetFriend } from "@/services/inetbox";
import { HOUSE_LINE_MAX, houseOrder, houseState, setHouseLine, type FactIcon, type Happening, type HouseState } from "@/services/quartier";
import type { FriendsTarget } from "@/services/social";
import { sound } from "@/services/sound";

/**
 * Le quartier d'iBox Community : une maison par ami (et la sienne) qui flotte doucement, colorée
 * selon son état, avec sa phrase ou son jeu au-dessus. Dessins dans la DA des icônes (`iconArt.tsx`) :
 * trait en dégradé de la famille, intérieur blanc, relief. Maquette : `docs/design/communaute/`.
 */
const STATE_FAMILY: Record<HouseState, Family> = { online: "green", game: "play", offline: "nav" };
const DOT: Record<HouseState, string> = { online: "#2DD08E", game: "#FF6B45", offline: "#A29CD6" };
const CLOUD = { face: ["#FFFFFF", "#EAF2FF", "#C9DCF2"], depth: ["#B4CBE6", "#8EA9CF"] } as const;
const W = 64;
const H = 78;

const stroke = (st: string, w: number, fill = "none") => ({ stroke: st, strokeWidth: w, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, fill });

function Grad({ id, stops }: { id: string; stops: readonly string[] }) {
  return (
    <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={W * 0.2} y1={H * 0.12} x2={W * 0.8} y2={H * 0.92}>
      {stops.map((c, i) => <stop key={i} offset={i / (stops.length - 1)} style={{ stopColor: c }} />)}
    </linearGradient>
  );
}

/** Relief décalé puis face en dégradé, comme `paintArt`. */
function paint(face: string, depth: string, off: number, draw: (st: string, fi: string) => ReactNode) {
  return (
    <>
      <g transform={`translate(${off} ${off * 2})`}>{draw(depth, depth)}</g>
      {draw(face, "#fff")}
    </>
  );
}

/** Maison d'un joueur : verte en ligne (fenêtre allumée), orange en jeu (cheminée qui fume), lilas hors ligne (fenêtre éteinte). */
export function House({ state, size = 112 }: { state: HouseState; size?: number }) {
  const uid = useId().replace(/:/g, "");
  const fam = familyColors(STATE_FAMILY[state]);
  const gold = familyColors("gold");
  const [f, d, gf, lit, cf, cd] = ["f", "d", "g", "l", "cf", "cd"].map((k) => `ibox-house-${uid}-${k}`);
  const lightOn = state !== "offline";
  const body = (st: string, fi: string) => (
    <>
      <rect x="41" y="12" width="9" height="18" rx="2.6" style={stroke(st, 4, fi)} />
      <rect x="11" y="33" width="42" height="40" rx="8" style={stroke(st, 4.4, fi)} />
      <path d="M7.5 37.5 32 14.5l24.5 23z" style={stroke(st, 4.6, st)} />
    </>
  );
  const puff = (cx: number, cy: number, r: number) => paint(`url(#${cf})`, `url(#${cd})`, 0.8, (st, fi) => <circle cx={cx} cy={cy} r={r} style={stroke(st, 2.6, fi)} />);
  return (
    <svg aria-hidden width={size} height={Math.round((size * (H + 14)) / W)} viewBox={`0 -12 ${W} ${H + 14}`} overflow="visible" className="block">
      <defs>
        <Grad id={f} stops={fam.face} />
        <Grad id={d} stops={fam.depth} />
        <Grad id={gf} stops={gold.face} />
        <Grad id={cf} stops={CLOUD.face} />
        <Grad id={cd} stops={CLOUD.depth} />
        <linearGradient id={lit} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FFF7C9" /><stop offset="1" stopColor="#FFD66B" /></linearGradient>
      </defs>
      {state === "game" && (
        <>
          <g className="ibox-smoke">{puff(46, 4, 4.6)}</g>
          <g className="ibox-smoke late">{puff(49, -1, 5.4)}</g>
        </>
      )}
      {paint(`url(#${f})`, `url(#${d})`, 1.4, body)}
      {/* trait de lumière sur le pan gauche du toit */}
      <path d="M15.6 32.6 28.6 20.4" stroke="rgba(255,255,255,.7)" strokeWidth="2.6" strokeLinecap="round" fill="none" />
      {lightOn ? (
        <>
          <rect className="ibox-glow" x="21.5" y="41" width="21" height="17" rx="5" style={stroke(`url(#${gf})`, 3.2, `url(#${lit})`)} />
          <path d="M32 42.5v14M23 49.5h18" style={stroke("rgba(245,112,30,.45)", 2)} />
        </>
      ) : (
        <>
          <rect x="21.5" y="41" width="21" height="17" rx="5" style={stroke(`url(#${f})`, 3.2, "#4A4478")} />
          <path d="M32 42.5v14M23 49.5h18" style={stroke(`url(#${f})`, 2.4)} />
        </>
      )}
      <path d="M26.5 73v-6.5a5.5 5.5 0 0 1 11 0V73z" fill={`url(#${f})`} />
      <circle cx="34.6" cy="68.6" r="1.2" fill="#fff" />
    </svg>
  );
}

const openFriends = (target: FriendsTarget) => window.dispatchEvent(new CustomEvent<FriendsTarget>("ibox:open-friends", { detail: target }));

const bubble = "absolute bottom-[calc(100%-0.9rem)] left-1/2 z-[3] flex w-max max-w-[7.5rem] -translate-x-1/2 items-center gap-1.5 rounded-[0.9rem] px-3 py-1.5 text-center font-display text-[0.8rem] leading-[1.15] font-semibold "
  + "after:absolute after:-bottom-[5px] after:left-1/2 after:size-[11px] after:-translate-x-1/2 after:rotate-45 after:rounded-[2px]";
const clamp2 = "line-clamp-2 [overflow-wrap:anywhere]";

function NameChip({ name, avatar, state, children }: { name: string; avatar?: InetFriend["avatar"]; state?: HouseState; children?: ReactNode }) {
  return (
    <span className="absolute -bottom-[2.55rem] z-[3] flex max-w-[7.25rem] items-center gap-1.5 rounded-full bg-white py-0.5 pr-3 pl-0.5 font-display text-[0.84rem] font-semibold text-ink shadow-[0_3px_0_rgba(74,46,55,0.14)]">
      {avatar !== undefined && <Avatar size={22} name={name} choice={avatar ?? null} />}
      <span data-no-i18n className="min-w-0 truncate">{name}</span>
      {state && <i aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: DOT[state] }} />}
      {children}
    </span>
  );
}

const STATE_LABEL: Record<HouseState, string> = { online: "En ligne", game: "En jeu", offline: "Hors ligne" };

/** Chaque maison flotte à son rythme (tiré de l'identifiant), avec son ombre qui respire au sol. */
const bob = (seed: string) => {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { ["--float-s" as string]: `${4.6 + (h % 7) * 0.35}s`, ["--float-delay" as string]: `-${(h % 13) * 0.4}s` };
};
function Floating({ seed, children }: { seed: string; children: ReactNode }) {
  const style = bob(seed);
  return (
    <>
      <span className="ibox-house-bob relative flex flex-col items-center" style={style}>{children}</span>
      <i aria-hidden className="ibox-house-shadow pointer-events-none absolute -bottom-2 left-1/2 h-3 w-[4.5rem] -translate-x-1/2 rounded-[50%] bg-[radial-gradient(closest-side,rgba(20,10,30,.42),transparent)]" style={style} />
    </>
  );
}

/** Maison d'un ami : son jeu en cours, sinon sa phrase ; un clic ouvre son profil. */
function FriendHouse({ friend }: { friend: InetFriend }) {
  const state = houseState(friend);
  const line = friend.houseLine?.trim();
  return (
    <div className="group relative flex w-[7.5rem] shrink-0 flex-col items-center">
      <Floating seed={friend.id}>
      {state === "game" && friend.gameTitle ? (
        <span title={friend.gameTitle} className={`${bubble} bg-[linear-gradient(135deg,#FFC63F,#FF6B45_55%,#E8306E)] pl-1 text-white shadow-[0_3px_0_#B21F55] after:bg-[#F04F5A] [--ico-depth:rgba(120,20,40,.3)] [--ico-face:#fff] [--ico-fill:rgba(255,255,255,.25)]`}>
          <Icon name="gamepad" size={22} className="shrink-0" /><span data-no-i18n className={clamp2}>{friend.gameTitle}</span>
        </span>
      ) : line ? (
        <span title={line} className={`${bubble} bg-white text-ink shadow-[0_3px_0_rgba(74,46,55,0.14)] after:bg-white`}><span data-no-i18n className={clamp2}>{line}</span></span>
      ) : null}
      <button type="button" data-focusable aria-label={`${friend.displayName} · ${STATE_LABEL[state]}`}
        onClick={() => { sound.play("open"); openFriends({ view: "profile", friendId: friend.id }); }}
        className="ibox-focusable rounded-2xl transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] group-hover:-translate-y-2.5 group-hover:-rotate-[1.5deg] [--ring-radius:1rem]">
        <House state={state} size={84} />
      </button>
      </Floating>
      <NameChip name={friend.displayName} avatar={friend.avatar} state={state} />
    </div>
  );
}

/** Sa propre maison : sa phrase, modifiable d'un clic sur le crayon. */
function MyHouse() {
  const user = useInetbox((s) => s.user);
  const busy = useInetbox((s) => s.busy);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  if (!user) return null;
  // serveur plus ancien (sans phrase) : la maison reste, sans crayon
  const editable = user.houseLine !== undefined;
  const line = user.houseLine?.trim() ?? "";
  const save = async () => {
    setEditing(false);
    if (draft.trim() !== line) await setHouseLine(draft);
  };
  return (
    <div className="group relative flex w-[7.5rem] shrink-0 flex-col items-center">
      <Floating seed={user.id}>
      {editing ? (
        <form className={`${bubble} max-w-[13rem] bg-white p-1 shadow-[0_3px_0_rgba(74,46,55,0.14)]`} onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input autoFocus value={draft} maxLength={HOUSE_LINE_MAX} onChange={(e) => setDraft(e.target.value)} aria-label="Votre phrase"
            placeholder="Votre phrase" onBlur={() => void save()} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setEditing(false); } }}
            className="h-7 w-[12rem] rounded-lg bg-cream-deep px-2 text-[0.82rem] font-semibold text-ink outline-none" />
        </form>
      ) : editable ? (
        <button type="button" data-focusable disabled={busy} title={line || undefined} onClick={() => { setDraft(line); setEditing(true); }}
          className={`${bubble} ibox-focusable pr-1.5 ${line ? "bg-white text-ink shadow-[0_3px_0_rgba(74,46,55,0.14)] after:bg-white" : "border-2 border-dashed border-ink-soft/60 bg-transparent text-ink-soft after:hidden"} [--ring-radius:0.9rem]`}>
          <span data-no-i18n={line ? true : undefined} className={clamp2}>{line || "Votre phrase"}</span>
          <Icon name="edit" size={20} className="shrink-0" />
        </button>
      ) : null}
      <span className="transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] group-hover:-translate-y-2.5 group-hover:-rotate-[1.5deg]"><House state="online" size={84} /></span>
      </Floating>
      <NameChip name={user.displayName} avatar={user.avatar} state="online" />
    </div>
  );
}

/** Titre de section écrit dans le dégradé de son icône, avec le même relief (comme les dessins d'iBox). */
export function SectionTitle({ icon, fam, children }: { icon: IconName; fam: Family; children: ReactNode }) {
  const c = familyColors(fam);
  return (
    <h2 className="flex min-w-0 items-center gap-2.5 font-display text-[1.65rem] leading-tight font-semibold">
      <Icon name={icon} size={38} className="shrink-0" />
      <span className="min-w-0 truncate bg-clip-text pb-0.5 text-transparent"
        style={{ backgroundImage: `linear-gradient(135deg, ${c.face[0]} 0%, ${c.face[1]} 45%, ${c.face[2]} 100%)`, filter: `drop-shadow(1px 2px 0 ${c.depth[1]})` }}>
        {children}
      </span>
    </h2>
  );
}

/** Le quartier : sa maison, celles des amis (en jeu, en ligne, puis hors ligne) et une maison pour inviter. */
export function Quartier() {
  const friends = useInetbox((s) => s.friends);
  const ordered = houseOrder(friends);
  return (
    // verre flou à contour blanc (assombri au bord intérieur), posé sur le fond de l'accueil
    <section className="ibox-glass-panel relative overflow-hidden rounded-[1.75rem] px-5 pt-4">
      <div className="relative mx-1 flex flex-wrap items-center gap-2.5">
        <SectionTitle icon="community" fam="green">Le quartier</SectionTitle>
      </div>
      <div className="no-scrollbar relative -mt-2 overflow-x-auto overflow-y-hidden pt-2 [mask-image:linear-gradient(90deg,transparent,#000_1.5rem,#000_calc(100%-1.5rem),transparent)]" data-nav-group="community-houses">
        <div className="w-max min-w-full">
          <div className="relative z-[2] flex h-[10.25rem] items-end gap-1.5 px-5">
            <MyHouse />
            {ordered.map((f) => <FriendHouse key={f.id} friend={f} />)}
            <div className="relative flex w-[7.5rem] shrink-0 flex-col items-center opacity-85">
              <button type="button" data-focusable aria-label="Inviter un ami" onClick={() => { sound.play("open"); openFriends({ view: "add" }); }}
                className="ibox-focusable rounded-2xl transition-transform hover:-translate-y-1.5 [--ring-radius:1rem]">
                <svg aria-hidden width="72" height="104" viewBox="0 -12 64 92">
                  <path d="M11 37 32 16l21 21v31a5 5 0 0 1-5 5H16a5 5 0 0 1-5-5z" fill="none" stroke="currentColor" className="text-ink-soft/70" strokeWidth="3" strokeDasharray="6 6" strokeLinejoin="round" />
                  <path d="M32 44v16M24 52h16" stroke="#2DD08E" strokeWidth="4.6" strokeLinecap="round" />
                </svg>
              </button>
              <span className="absolute -bottom-[2.55rem] z-[3] rounded-full bg-white px-3 py-0.5 font-display text-[0.84rem] font-semibold text-ink-soft shadow-[0_3px_0_rgba(74,46,55,0.14)]">Inviter</span>
            </div>
          </div>
          <div className="h-[3rem]" />
        </div>
      </div>
    </section>
  );
}

const FACT_ICON: Record<FactIcon, IconName> = { quote: "chat", shelf: "shelf", star: "star", trophy: "trophy", gamepad: "gamepad", online: "community" };
const iconOf = (h: Happening): IconName =>
  h.kind === "fact" ? FACT_ICON[h.icon] : h.kind === "play" ? "gamepad" : h.kind === "achievement" ? "trophy" : h.kind === "moment" ? "camera" : "homes";

/** Contour en dégradé de la famille de l'icône (bordure transparente peinte par-dessous). */
const ring = (fam: Family, w = "padding-box") => {
  const c = familyColors(fam);
  return { background: `linear-gradient(var(--ibox-white),var(--ibox-white)) ${w}, linear-gradient(140deg,${c.face[0]},${c.face[1]} 50%,${c.face[2]}) border-box`, boxShadow: `0 4px 0 ${c.depth[1]}` };
};

function HappeningCard({ item, playing, onOpen, hidden }: { item: Happening; playing: boolean; onOpen: (h: Happening) => void; hidden?: boolean }) {
  const icon = iconOf(item);
  const fam = artFamily(icon);
  const quote = item.kind === "fact" && item.icon === "quote";
  const what = item.kind === "fact" ? item.what
    : item.kind === "play" ? (playing ? "joue à" : "a joué à")
    : item.kind === "achievement" ? "a débloqué"
    : item.kind === "home" ? "a partagé son accueil"
    : item.game ? "a partagé un moment de" : "a partagé un moment";
  const subject = item.kind === "fact" ? item.subject : item.kind === "achievement" ? item.title : item.game;
  return (
    <button type="button" aria-hidden={hidden || undefined} tabIndex={hidden ? -1 : undefined} data-focusable={hidden ? undefined : true}
      onClick={() => { sound.play("open"); onOpen(item); }} style={ring(fam)}
      className="ibox-focusable flex h-[5.6rem] w-[16rem] shrink-0 items-center gap-3 rounded-[1.4rem] border-[2.5px] border-transparent px-3.5 text-left transition-transform hover:-translate-y-0.5 [--ring-radius:1.4rem]">
      {/* la photo du joueur d'abord ; ce qui s'est passé en petit badge dans le coin */}
      <span className="relative block size-[54px] shrink-0">
        <span className="block overflow-hidden rounded-full shadow-[0_0_0_2.5px_rgba(255,255,255,.85),0_3px_8px_-3px_rgba(0,0,0,.5)]"><Avatar size={54} name={item.who} choice={item.avatar} /></span>
        <span style={{ ...ring(fam), boxShadow: `0 2px 0 ${familyColors(fam).depth[1]}` }} className="absolute -right-1 -bottom-0.5 grid size-[22px] place-items-center rounded-full border-2 border-transparent"><Icon name={icon} size={14} /></span>
      </span>
      <span className="min-w-0 flex-1">
        <b data-no-i18n className="block truncate font-display text-[0.94rem] leading-tight font-semibold text-ink">{item.who}</b>
        {quote ? (
          <span data-no-i18n className="mt-0.5 line-clamp-2 font-display text-[0.86rem] leading-snug font-semibold text-ink [overflow-wrap:anywhere]">« {subject} »</span>
        ) : (
          <span className="mt-0.5 line-clamp-2 text-[0.84rem] leading-snug font-bold text-ink-soft [overflow-wrap:anywhere]">
            {what}{subject ? <> <em data-no-i18n className="font-extrabold text-ink not-italic">{subject}</em></> : null}
          </span>
        )}
        {item.kind !== "fact" && (
          <small className="mt-0.5 flex min-w-0 items-center gap-1 font-display text-[0.74rem] font-semibold whitespace-nowrap text-ink-soft/80">
            <span className="shrink-0">{item.kind === "play" && playing ? "maintenant" : ago(item.at)}</span>
            {item.kind === "achievement" && (
              <span className="min-w-0 shrink-0 rounded-full bg-cream-deep px-1.5 text-[0.68rem]">{item.source === "steam" ? "Steam" : "RetroAchievements"}</span>
            )}
            {item.kind === "achievement" && <span data-no-i18n className="min-w-0 truncate">{item.game}</span>}
          </small>
        )}
      </span>
    </button>
  );
}

/** « Ça bouge » : parties, partages, succès et infos du quartier, en défilement continu (en pause au survol). */
export function Bouge({ items, onOpen }: { items: Happening[]; onOpen: (h: Happening) => void }) {
  const reduced = useReducedMotion();
  const friends = useInetbox((s) => s.friends);
  if (!items.length) return null;
  const isPlaying = (h: Happening) => h.kind === "play" && friends.some((f) => f.id === h.whoId && f.status !== "offline" && f.gameTitle === h.game);
  const loop = !reduced && items.length >= 4;
  const cards = (hidden: boolean) => items.map((h) => <HappeningCard key={`${hidden ? "b" : "a"}${h.id}`} item={h} playing={isPlaying(h)} onOpen={onOpen} hidden={hidden} />);
  return (
    <section className="mt-7">
      <div className="mx-1 mb-3"><SectionTitle icon="megaphone" fam="pink">Ça bouge</SectionTitle></div>
      <div className={`ibox-ticker-host pt-1 pb-3 ${loop ? "overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_4%,#000_96%,transparent)]" : "no-scrollbar overflow-x-auto"}`} data-nav-group="community-happenings">
        <div className={`flex w-max gap-3.5 ${loop ? "ibox-ticker" : "px-1"}`} style={loop ? { ["--ticker-s" as string]: `${items.length * 8}s` } : undefined}>
          {cards(false)}
          {loop && cards(true)}
        </div>
      </div>
    </section>
  );
}
