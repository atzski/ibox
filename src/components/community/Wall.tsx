import { useEffect, useId, useState, type CSSProperties } from "react";
import { create } from "zustand";
import { motion } from "motion/react";
import { SPRING, TWEEN } from "@/motion/tokens";
import { Avatar } from "@/components/profile/Avatar";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { artFamily, familyColors, type Family } from "@/components/ui/iconArt";
import { Modal } from "@/components/ui/Modal";
import { REACTION_ICON } from "@/components/community/Reactions";
import { RichText } from "@/components/community/Mentions";
import { PlayerLink, type PlayerTarget } from "@/components/social/PlayerProfile";
import { useHomeLayout } from "@/components/home/HomeTiles";
import { useHomeTab } from "@/app/homeTab";
import { getPlatform } from "@/domain/platforms";
import { community, layoutQuotaText, takeHomeShot, quotaFull, useCaptureUrl, useHomeDraft, type ReactionKey, type SharedCapture, type ShareQuota } from "@/services/community";
import { ownedGames, parseShare } from "@/services/homeShare";
import { describeWallHome, wallCheck, wallReportLines, type WallReport } from "@/services/homeShareIO";
import { useLibrary } from "@/services/library";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";

/**
 * Le mur d'iBox Community : moments (images) et accueils partagés mêlés, posés comme des photos
 * scotchées (maquette `docs/design/communaute/`). Une pastille dans le coin dit lequel est lequel,
 * les réactions sont des autocollants sur le bord ; un accueil s'essaie en un clic.
 */
const FAMILIES: Family[] = ["green", "blue", "play", "gold", "violet", "pink", "red"];
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);

/** Contour en dégradé d'une famille : intérieur de la surface, bordure peinte par le dégradé, tranche dessous. */
function rim(fam: Family, inner = "var(--ibox-white)"): CSSProperties {
  const c = familyColors(fam);
  return {
    background: `linear-gradient(${inner},${inner}) padding-box, linear-gradient(140deg,${c.face[0]},${c.face[1]} 50%,${c.face[2]}) border-box`,
    boxShadow: `0 3px 0 ${c.depth[1]}`,
  };
}

/** Morceau de scotch doré qui tient la photo au mur. */
function Tape() {
  const uid = useId().replace(/:/g, "");
  const gold = familyColors("gold");
  const d = "M5 5h76l-3 4 3 4-3 4 3 4H5l3-4-3-4 3-4z";
  return (
    <svg aria-hidden viewBox="0 0 86 26" className="pointer-events-none absolute -top-[15px] left-1/2 z-[2] h-[26px] w-[86px] -translate-x-1/2 -rotate-[4deg]">
      <defs>
        <linearGradient id={`t${uid}f`} x1="0" y1="0" x2="1" y2="1">{gold.face.map((c, i) => <stop key={i} offset={i / 2} style={{ stopColor: c }} />)}</linearGradient>
        <linearGradient id={`t${uid}d`} x1="0" y1="0" x2="1" y2="1">{gold.depth.map((c, i) => <stop key={i} offset={i} style={{ stopColor: c }} />)}</linearGradient>
      </defs>
      <path d={d} transform="translate(.8 1.6)" fill={`url(#t${uid}d)`} stroke={`url(#t${uid}d)`} strokeWidth="2.4" strokeLinejoin="round" />
      <path d={d} fill="#FFF6C8" fillOpacity=".92" stroke={`url(#t${uid}f)`} strokeWidth="2.4" strokeLinejoin="round" />
    </svg>
  );
}

/** « 11 de vos jeux sur 14 » : la description de l'accueil est lue une fois, puis gardée en mémoire. */
function useOwned(id: string): { owned: number; total: number } | null {
  const games = useLibrary((s) => s.games);
  const [manifest, setManifest] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    community.layout(id).then((m) => alive && setManifest(m), () => undefined);
    return () => { alive = false; };
  }, [id]);
  if (!manifest) return null;
  try {
    return ownedGames(parseShare(manifest), games);
  } catch {
    return null;
  }
}

function OwnedChip({ id }: { id: string }) {
  const owned = useOwned(id);
  if (!owned || owned.total === 0) return null;
  const all = owned.owned === owned.total;
  const text = all ? "Tous ses jeux sont chez vous" : `${owned.owned} de vos jeux sur ${owned.total}`;
  return (
    <span title={text} className={`min-w-0 truncate rounded-full px-2.5 font-display text-[0.82rem] leading-[1.9rem] font-semibold text-ink ${owned.owned * 2 >= owned.total ? "bg-[rgba(45,208,142,0.2)]" : "bg-[rgba(255,181,33,0.25)]"}`}>
      {text}
    </span>
  );
}

const STICKER_TILT = [6, -5, 4, -7];

/** Réactions en autocollants sur le bord droit de la photo ; un clic pose ou retire la sienne. */
function Stickers({ item, onReact, onMore }: { item: SharedCapture; onReact: (key: ReactionKey | null) => void; onMore: () => void }) {
  const list = (Object.entries(item.reactions ?? {}) as [ReactionKey, number][]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
  return (
    <div className="absolute top-4 -right-4 z-[2] flex flex-col items-end gap-1">
      {list.map(([key, n], i) => {
        const mine = item.myReaction === key;
        const fam = artFamily(REACTION_ICON[key]);
        const tint = mine ? `color-mix(in srgb, ${familyColors(fam).face[0]} 40%, var(--ibox-white))` : undefined;
        return (
          <motion.button key={key} type="button" data-focusable whileTap={{ scale: 0.9 }} aria-pressed={mine}
            onClick={() => { sound.play("select"); onReact(mine ? null : key); }}
            style={{ ...rim(fam, tint), rotate: `${STICKER_TILT[i % 4]}deg` }}
            className="ibox-focusable inline-flex h-9 items-center gap-0.5 rounded-full border-[3px] border-transparent pr-2.5 pl-1 font-display text-[0.84rem] font-semibold text-ink tabular-nums [--ring-radius:999px]">
            <Icon name={REACTION_ICON[key]} size={22} />{n}
          </motion.button>
        );
      })}
      {list.length < 3 && (
        <button type="button" data-focusable title="Réagir" aria-label="Réagir" onClick={() => { sound.play("open"); onMore(); }}
          style={{ rotate: `${STICKER_TILT[list.length % 4]}deg` }}
          className="ibox-focusable grid size-9 place-items-center rounded-full border-[3px] border-dashed border-ink-soft/45 bg-[var(--ibox-white)] text-ink-soft opacity-90 hover:opacity-100 [--ring-radius:999px]">
          <Icon name="smile" size={20} />
        </button>
      )}
    </div>
  );
}

export function WallCard({ item, index, people, featured, trying, onOpen, onReact, onTry }: {
  item: SharedCapture; index: number; people: PlayerTarget[]; featured?: boolean; trying?: boolean;
  onOpen: () => void; onReact: (key: ReactionKey | null) => void; onTry: () => void;
}) {
  const home = item.kind === "layout";
  const url = useCaptureUrl({ shared: item.id, thumb: !!item.hasThumb && !featured });
  const platform = item.platformId ? getPlatform(item.platformId) : undefined;
  const author = { id: item.authorId, name: item.authorName, avatar: item.avatar };
  const comments = item.commentCount ?? 0;
  const fam = FAMILIES[Math.abs(hash(item.authorId)) % FAMILIES.length];
  const h = Math.abs(hash(item.id));
  const tilt = ((h % 9) - 4) * 0.55;
  // tailles proches mais pas toutes égales, comme des photos posées au mur ; la photo de la semaine un peu plus grande
  const width = featured ? "23rem" : ["15.5rem", "17rem", "16.25rem", "18rem"][h % 4];
  const depth = familyColors(fam).depth[1];
  const game = item.game ? `${item.game}${platform ? ` · ${platform.shortName}` : ""}` : null;
  const open = () => { sound.play("open"); onOpen(); };
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.smooth, delay: Math.min(index, 8) * 0.05 }}
      style={{
        ...rim(fam), width, maxWidth: "100%",
        boxShadow: undefined, ["--d" as string]: depth,
        ["--tilt" as string]: `${tilt}deg`, ["--float-s" as string]: `${5.5 + (h % 5) * 0.6}s`, ["--float-delay" as string]: `-${(h % 7) * 0.8}s`,
      }}
      className="ibox-postit group relative flex shrink-0 flex-col rounded-[1rem] border-[3px] border-transparent px-2 pt-2 pb-2.5 shadow-[0_4px_0_var(--d),0_18px_26px_-18px_rgba(20,10,30,.6)] hover:shadow-[0_6px_0_var(--d),0_26px_34px_-18px_rgba(20,10,30,.7)]"
    >
      <Tape />
      <span title={home ? "Accueil" : "Moment"} style={rim(fam)}
        className="absolute -top-3.5 -left-3.5 z-[2] grid size-10 -rotate-[8deg] place-items-center rounded-full border-[3px] border-transparent">
        <Icon name={home ? "homes" : "camera"} size={24} />
      </span>
      <button type="button" data-focusable onClick={open} className="ibox-focusable block text-left [--ring-radius:0.7rem]">
        <span className={`relative block overflow-hidden rounded-[0.6rem] bg-ink/10 ${featured || h % 3 ? "aspect-[16/10]" : "aspect-[3/2]"}`}>
          {url ? <motion.img src={url} alt="" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={TWEEN.base} className="size-full object-cover" /> : <span className="ibox-shimmer block size-full" />}
          {featured && (
            <span className="absolute top-2.5 left-2.5 inline-flex h-[2.1rem] items-center gap-1.5 rounded-full bg-[linear-gradient(180deg,#FFF09A,#FFC93F)] pr-3.5 pl-1 font-display text-[0.88rem] font-semibold text-[#6B3A0E] shadow-[inset_0_0_0_2.5px_#E39A1C,0_3px_0_#BF4B17]">
              <Icon name="star" size={26} />Moment de la semaine
            </span>
          )}
          {item.kind === "clip" && <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[0.7rem] font-extrabold text-white"><Icon name="play" size="0.8em" /> Clip</span>}
          {item.hidden && <span className="absolute right-2 bottom-2 rounded-full bg-peach-soft px-2.5 py-0.5 text-[0.72rem] font-extrabold text-peach-deep">Masquée par la modération</span>}
        </span>
        {item.caption && (
          <span data-no-i18n className="mx-0.5 mt-2 line-clamp-2 font-display text-[0.92rem] leading-snug font-semibold text-ink [overflow-wrap:anywhere]">
            {home ? item.caption : <RichText text={item.caption} people={people} />}
          </span>
        )}
      </button>
      <div className="mt-2 flex min-w-0 items-center gap-2 pr-5 text-[0.82rem] font-extrabold text-ink-soft">
        <PlayerLink player={author} className="shrink-0"><Avatar size={30} choice={item.avatar} name={item.authorName} /></PlayerLink>
        <PlayerLink player={author} className="min-w-0 truncate !rounded-md hover:underline"><span data-no-i18n>{item.authorName}</span></PlayerLink>
        {!home && game && <span data-no-i18n title={game} className="ml-auto max-w-[60%] min-w-0 truncate rounded-full bg-cream-deep px-2.5 py-0.5 font-display text-[0.76rem] font-semibold text-ink">{game}</span>}
      </div>
      {(comments > 0 || home) && (
        <div className="mt-2.5 flex min-w-0 items-center gap-2 pr-5">
          {home && <OwnedChip id={item.id} />}
          {comments > 0 && (
            <button type="button" data-focusable onClick={open} title="Commentaires"
              className="ibox-focusable inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[0.75rem_0.75rem_0.75rem_0.25rem] bg-cream-deep pr-3 pl-1.5 font-display text-[0.84rem] font-semibold text-ink [--ring-radius:0.75rem]">
              <Icon name="chat" size={22} /><span className="tabular-nums">{comments}</span>
            </button>
          )}
          {home && !item.mine && (
            <Button tone="green" icon="tryHome" disabled={trying} onClick={onTry} className="ml-auto !h-9 !px-3 !text-[0.88rem]">{trying ? "Ouverture…" : "Essayer"}</Button>
          )}
        </div>
      )}
      <Stickers item={item} onReact={onReact} onMore={open} />
    </motion.div>
  );
}

// ——— partager son accueil ———

/** Photo de l'accueil en cours : l'onglet Accueil s'affiche le temps de la prise, puis iBox Community revient. */
export const useHomeCapture = create<{ busy: boolean; error: string | null }>(() => ({ busy: false, error: null }));

export async function captureHome() {
  if (useHomeCapture.getState().busy) return;
  sound.play("open");
  // photo déjà prise en passant par l'accueil : la fenêtre de partage s'ouvre sur place
  const ready = takeHomeShot();
  if (ready) {
    useHomeCapture.setState({ error: null });
    useHomeDraft.getState().set(ready);
    return;
  }
  useHomeCapture.setState({ busy: true, error: null });
  useHomeTab.getState().set("home");
  try {
    // le temps que l'accueil glisse à sa place et que ses images s'affichent
    await new Promise((r) => setTimeout(r, 1100));
    useHomeDraft.getState().set(await community.homeSnapshot());
  } catch (e) {
    useHomeCapture.setState({ error: typeof e === "string" ? e : (e as { message?: string }).message ?? "La photo de l’accueil a échoué." });
  } finally {
    useHomeCapture.setState({ busy: false });
    useHomeTab.getState().set("community");
  }
}

/** Fenêtre « Partager mon accueil » : la photo prise, un nom, et ce qu'il reste à partager aujourd'hui. */
export function HomeComposer({ quota, onClose, onPosted }: { quota: ShareQuota | null; onClose: () => void; onPosted: () => void }) {
  const draft = useHomeDraft((s) => s.draft);
  const profileName = useSettings((s) => s.profileName);
  const { layout, ready } = useHomeLayout();
  const [title, setTitle] = useState(() => `Accueil de ${profileName}`.slice(0, 60));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [full, setFull] = useState(() => quotaFull(quota, Date.now()));
  // ce qui ne partira pas (images trop lourdes), dit avant l'envoi
  const [report, setReport] = useState<WallReport | null>(null);
  useEffect(() => {
    if (!ready || !draft) return;
    let alive = true;
    void wallCheck(layout, "").then((r) => alive && setReport(r));
    return () => { alive = false; };
  }, [ready, layout, draft]);
  if (!draft) return null;
  const line = layoutQuotaText(quota, Date.now());
  const close = () => { useHomeDraft.getState().set(null); onClose(); };
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const name = title.trim();
      const { manifest, games, files, tiles } = await describeWallHome(layout, name);
      await community.shareLayout(name, manifest, games, draft, files, tiles);
      sound.play("select");
      useHomeDraft.getState().set(null);
      onPosted();
    } catch (e) {
      const err = e as { code?: string; message?: string };
      if (err.code === "DAILY_LAYOUT_LIMIT") setFull(true);
      setError(err.message ?? "Le partage a échoué.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Partager mon accueil" width="min(44rem, 94vw)" onClose={close} locked={busy}>
      <img src={draft.url} alt="" className="w-full rounded-2xl bg-black/10 object-contain" />
      <form className="mt-4 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (title.trim()) void send(); }}>
        <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} aria-label="Nom de l’accueil" placeholder="Nom de l’accueil"
          className="h-11 min-w-0 flex-1 rounded-full bg-cream-deep px-4 text-[0.95rem] font-semibold text-ink outline-none focus:shadow-[0_0_0_3px_rgba(74,91,234,0.25)]" />
        <Button type="submit" variant="primary" icon="homes" disabled={busy || full || !ready || !title.trim()}>{busy ? "Envoi…" : "Partager"}</Button>
      </form>
      {line && <p className={`mt-2 text-[0.85rem] font-bold ${full ? "text-peach-deep" : "text-ink-soft"}`}>{line}</p>}
      {wallReportLines(report).map((w) => <p key={w} className="mt-1.5 text-[0.85rem] font-bold text-peach-deep">{w}</p>)}
      {error && !full && <p className="mt-2 text-[0.88rem] font-extrabold text-peach-deep">{error}</p>}
    </Modal>
  );
}
