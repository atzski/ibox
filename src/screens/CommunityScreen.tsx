import { SPRING, TWEEN } from "@/motion/tokens";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Comments, ReactionBar } from "@/components/community/Reactions";
import { BlockDialog, ConfirmDialog, ModerationPanel, ReportDialog, SuspensionNotice } from "@/components/community/Moderation";
import { MentionField, mentionIds, RichText, useKnownPeople, type Picked } from "@/components/community/Mentions";
import { Bouge, Quartier, SectionTitle } from "@/components/community/Quartier";
import { captureHome, HomeComposer, useHomeCapture, WallCard } from "@/components/community/Wall";
import { ImportHomeDialog } from "@/components/home/HomeShareDialog";
import { useHomeLayout } from "@/components/home/HomeTiles";
import { takePendingShare } from "@/services/links";
import { useReducedMotion, useScreenChrome } from "@/app/shellState";
import { useHomeTab } from "@/app/homeTab";
import { Button, Segmented } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { Modal } from "@/components/ui/Modal";
import { relativeDay } from "@/domain/text";
import { captures, community, formatBytes, moderation, NO_MODERATION, useHomeDraft, useModeration, quotaFull, quotaText, useCaptureUrl, type LocalCapture, type ReactionKey, type SharedCapture, type ShareQuota } from "@/services/community";
import { openCommunityHome, type OpenedHome } from "@/services/homeShareIO";
import { useInetbox } from "@/services/inetbox";
import { isTauri } from "@/services/native";
import { fetchActivity, fetchProfiles, friendFacts, happenings, momentOfTheWeek, type Activity, type FriendProfile, type Happening } from "@/services/quartier";
import type { FriendsTarget } from "@/services/social";
import { sound } from "@/services/sound";
import { useSettings } from "@/services/settings";
import { DEFAULT_KEYS } from "@/services/shortcuts";
import { capabilities, useCapability } from "@/services/capabilities";
import { Shortcut } from "@/components/ui/Shortcut";
import { PostComposer } from "@/components/community/PostComposer";

type Tab = "feed" | "mine" | "moderation";

/**
 * iBox Community en un seul écran : le quartier (maisons des amis), « Ça bouge » (parties, partages,
 * succès) et le mur (moments et accueils partagés). « Mes captures » et la modération à part.
 */
export function CommunityScreen() {
  useScreenChrome({
    title: "iBox Community",
    hints: [
      { keys: ["↑", "↓", "←", "→"], label: "Naviguer" },
      { keys: ["Entrée"], label: "Ouvrir" },
      { keys: ["Pg↑", "Pg↓"], label: "Défiler vite" },
      { keys: ["Échap"], label: "Retour" },
    ],
  });
  return <CommunityBody />;
}

/**
 * Contenu de la Communauté : seul (écran `community`), ou dans l'onglet Communauté de l'accueil
 * (`embedded` : la page de l'accueil défile déjà et garde ses propres aides ; le fond est celui de l'accueil).
 */
export function CommunityBody({ embedded = false }: { embedded?: boolean }) {
  const [tab, setTab] = useState<Tab>("feed");
  // Android : rien n'est capturé sur l'appareil, seul le fil de la communauté reste
  const local = useCapability("localCaptures");
  const { role, open: waiting } = useModeration();
  const shown: Tab = tab === "moderation" && !role ? "feed" : tab;
  // rôle et suspension suivent le compte connecté ; le fil les relit
  const account = useInetbox((s) => s.user?.id);
  useEffect(() => () => useModeration.setState(NO_MODERATION), [account]);
  // outil de publication : vide (choix de la capture) ou ouvert sur une capture précise
  const [compose, setCompose] = useState<{ start: LocalCapture | null } | null>(null);
  const [posted, setPosted] = useState(0);
  return (
    <div className={embedded ? "px-[3rem] pb-10" : "h-full overflow-y-auto px-[3rem] pb-10"}>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-5">
        <div className="flex min-w-0 items-center gap-3.5">
          <motion.span aria-hidden initial={{ opacity: 0, scale: 0.6, rotate: -14 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} transition={SPRING.pop}
            // l'icône de l'onglet iBox Community, en couleur (dégradé vert), sur une touche de la barre
            className="ibox-community-badge ibox-frame grid size-14 shrink-0 place-items-center rounded-2xl">
            <BrandIcon name="community" size="2.3rem" />
          </motion.span>
          <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={SPRING.smooth}
            className="font-display text-ink text-[2.3rem] leading-tight font-semibold">iBox Community</motion.h1>
        </div>
        {(local || role) && <Segmented<Tab>
          label="iBox Community"
          value={shown}
          onChange={(v) => { sound.play("tab"); setTab(v); }}
          options={[
            { value: "feed", label: "Le quartier", icon: "community" },
            ...(local ? [{ value: "mine" as const, label: "Mes captures", icon: "front" as const }] : []),
            ...(role ? [{ value: "moderation" as const, label: waiting > 0 ? `Modération (${waiting})` : "Modération", icon: "alert" as const }] : []),
          ]}
        />}
      </div>
      <SuspensionNotice />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={shown} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={TWEEN.fast} className="mt-5">
          {shown === "feed"
            ? <Neighborhood version={posted} embedded={embedded} onMoment={local ? () => { sound.play("open"); setCompose({ start: null }); } : undefined} onPosted={() => setPosted((n) => n + 1)} />
            : shown === "mine" ? <Mine onCompose={(c) => setCompose({ start: c })} /> : <ModerationPanel />}
        </motion.div>
      </AnimatePresence>
      {compose && (
        <PostComposer start={compose.start} onClose={() => setCompose(null)}
          onPosted={() => { setCompose(null); setTab("feed"); setPosted((n) => n + 1); }} />
      )}
      {posted > 0 && <Burst key={posted} />}
    </div>
  );
}

/**
 * Comment capturer (C5) : le raccourci réel de l'overlay et la durée réelle des clips, lus dans
 * les réglages, jamais écrits en dur.
 */
function OverlayLine() {
  const enabled = useSettings((s) => s.captureHotkey !== false);
  const keys = useSettings((s) => s.captureKeys ?? DEFAULT_KEYS.capture);
  const chip = "flex items-center gap-2 rounded-full bg-[var(--ibox-white)] px-3.5 py-1.5 text-[0.88rem] font-bold text-ink shadow-xs ring-1 ring-ink/5";
  if (!enabled) return <span className={chip}><Icon name="image" size="1.1em" />Le raccourci de l’overlay est désactivé : Paramètres › Système › Overlay et clips.</span>;
  return (
    <span className={chip}>
      <Icon name="image" size="1.1em" className="text-accent-text" />
      Capturer un moment
      <Shortcut combo={keys} />
    </span>
  );
}

interface Wall { items: SharedCapture[]; quota: ShareQuota | null; layoutQuota: ShareQuota | null }
const NO_ACTIVITY: Activity = { items: [], achievements: [] };
/** Tirage pseudo-aléatoire répétable : les infos sur les amis restent les mêmes tant que l'écran est ouvert. */
const seeded = (seed: number) => { let x = Math.floor(seed * 233280); return () => (x = (x * 9301 + 49297) % 233280) / 233280; };

/** Le quartier, « Ça bouge » et le mur, l'un sous l'autre. */
function Neighborhood({ version, embedded, onMoment, onPosted }: { version: number; embedded: boolean; onMoment?: () => void; onPosted: () => void }) {
  const user = useInetbox((s) => s.user);
  const blocks = useInetbox((s) => s.blocks);
  const friends = useInetbox((s) => s.friends);
  const { supported, role } = useModeration();
  const [dialog, setDialog] = useState<"report" | "block" | "hide" | "remove" | null>(null);
  const [wall, setWall] = useState<Wall | null>(null);
  const [activity, setActivity] = useState<Activity>(NO_ACTIVITY);
  // infos sur les amis pour « Ça bouge » : quelques fiches lues au hasard, une info tirée par ami
  const [profiles, setProfiles] = useState<Record<string, FriendProfile>>({});
  const [seed] = useState(() => Math.random());
  const someFriends = useMemo(() => {
    const next = seeded(seed);
    return friends.map((f) => ({ id: f.id, r: next() })).sort((a, b) => a.r - b.r).map((f) => f.id).slice(0, 6).join(",");
  }, [friends, seed]);
  useEffect(() => {
    if (!user || !someFriends) return;
    let alive = true;
    fetchProfiles(someFriends.split(",")).then((p) => alive && setProfiles(p), () => undefined);
    return () => { alive = false; };
  }, [user, someFriends]);
  const facts = useMemo(() => friendFacts(friends, profiles, activity, Date.now(), seeded(seed + 0.5)), [friends, profiles, activity, seed]);
  // un auteur bloqué quitte le mur aussitôt, sans relire le serveur
  const items = wall?.items.filter((x) => !blocks.some((b) => b.id === x.authorId)) ?? null;
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = items?.find((x) => x.id === openId) ?? null;
  // accueil à essayer : sa description reçue puis ouverte comme un fichier `.ibxhome`
  const { layout } = useHomeLayout();
  const [trying, setTrying] = useState<string | null>(null);
  const [opened, setOpened] = useState<OpenedHome | null>(null);
  const [tryError, setTryError] = useState<string | null>(null);
  const draft = useHomeDraft((s) => s.draft);
  const capture = useHomeCapture();
  // partager son accueil : sur PC (photo de la fenêtre), depuis l'onglet de l'accueil
  const canShareHome = embedded && isTauri() && capabilities().capture;
  const patch = (id: string, change: Partial<SharedCapture>) =>
    setWall((w) => (w ? { ...w, items: w.items.map((x) => (x.id === id ? { ...x, ...change } : x)) } : w));
  // réaction affichée tout de suite, puis corrigée par la réponse du serveur
  const react = (item: SharedCapture, key: ReactionKey | null) => {
    const counts = { ...(item.reactions ?? {}) };
    if (item.myReaction) counts[item.myReaction] = Math.max(0, (counts[item.myReaction] ?? 1) - 1);
    if (key) counts[key] = (counts[key] ?? 0) + 1;
    patch(item.id, { reactions: counts, myReaction: key });
    community.react(item.id, key).then((s) => patch(item.id, s)).catch(() => patch(item.id, { reactions: item.reactions, myReaction: item.myReaction }));
  };
  const load = useCallback(() => {
    if (!user) return;
    setError(null);
    community.wall().then(setWall).catch((e) => setError((e as { message?: string }).message ?? "Mur indisponible."));
    fetchActivity().then(setActivity).catch(() => undefined);
    // `version` : une publication vient de partir, le mur se relit
  }, [user, version]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);
  // arrivée depuis une mention : la publication s'ouvre d'elle-même
  useEffect(() => {
    const pending = takePendingShare();
    if (pending) setOpenId(pending);
    const onShare = (e: Event) => setOpenId((e as CustomEvent<string>).detail);
    window.addEventListener("ibox:community-share", onShare);
    return () => window.removeEventListener("ibox:community-share", onShare);
  }, []);
  const people = useKnownPeople(items?.map((it) => ({ id: it.authorId, name: it.authorName, avatar: it.avatar })) ?? []);
  const tryHome = async (item: SharedCapture) => {
    if (trying) return;
    sound.play("open");
    setTrying(item.id);
    setTryError(null);
    try {
      setOpened(await openCommunityHome(item.id, await community.layout(item.id)));
    } catch (e) {
      setTryError((e as { message?: string }).message ?? "Cet accueil ne s’ouvre pas.");
    } finally {
      setTrying(null);
    }
  };
  const onHappening = (h: Happening) => {
    if (h.kind === "moment" || h.kind === "home") setOpenId(h.shareId);
    else window.dispatchEvent(new CustomEvent<FriendsTarget>("ibox:open-friends", { detail: { view: "profile", friendId: h.whoId } }));
  };

  if (!user) {
    return (
      <Empty icon="globe" title="Connectez-vous à iNetbox" body="Retrouvez vos amis, leurs parties et leurs plus beaux moments.">
        <Button variant="primary" icon="user" onClick={() => useInetbox.getState().show()}>Se connecter</Button>
      </Empty>
    );
  }
  const now = Date.now();
  const featured = items ? momentOfTheWeek(items, now) : null;
  const ordered = items && featured ? [items.find((x) => x.id === featured)!, ...items.filter((x) => x.id !== featured)] : items;
  const quartier = new Set(friends.map((f) => f.id));
  return (
    <>
      <Quartier />
      <Bouge items={items ? happenings(activity, items, quartier, now, 24, facts) : []} onOpen={onHappening} />
      <section className="mt-7">
        <div className="mx-1 mb-2 flex flex-wrap items-center gap-2.5">
          <SectionTitle icon="wall" fam="play">Le mur</SectionTitle>
          <span className="flex-1" />
          {canShareHome && <Button icon="homes" disabled={capture.busy || quotaFull(wall?.layoutQuota ?? null, now)} onClick={() => void captureHome()}>Partager mon accueil</Button>}
          {onMoment && <Button icon="camera" disabled={quotaFull(wall?.quota ?? null, now)} onClick={onMoment}>Partager un moment</Button>}
        </div>
        {(capture.error || tryError) && <p className="mx-1 mb-2 text-[0.88rem] font-extrabold text-peach-deep">{capture.error ?? tryError}</p>}
        {error ? (
          <Empty icon="reset" title="Mur indisponible" body={error}><Button icon="reset" onClick={load}>Réessayer</Button></Empty>
        ) : !ordered ? (
          <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-7">
            {[0, 1, 2].map((i) => <div key={i} className="ibox-shimmer h-[17rem] rounded-[1.1rem]" />)}
          </div>
        ) : ordered.length === 0 ? (
          <Empty icon="sparkle" title="Le mur est encore vide" body="Les moments et les accueils partagés apparaîtront ici." />
        ) : (
          <div className="flex flex-wrap items-start justify-center gap-x-10 gap-y-11 px-4 pt-6 pb-8" data-nav-group="community-feed">
            {ordered.map((it, i) => (
              <WallCard key={it.id} item={it} index={i} people={people} featured={it.id === featured} trying={trying === it.id}
                onOpen={() => setOpenId(it.id)} onReact={(k) => react(it, k)} onTry={() => void tryHome(it)} />
            ))}
          </div>
        )}
      </section>
      {open && (
        <Viewer source={{ shared: open.id }} title={open.kind === "layout" ? open.caption || "Accueil" : open.game ?? "Capture"} subtitle={`${open.authorName} · ${relativeDay(new Date(open.createdAt).toISOString())}`}
          caption={open.kind === "layout" ? undefined : open.caption} onClose={() => setOpenId(null)}
          after={<Comments shareId={open.id} onCount={(n) => patch(open.id, { commentCount: n })} />}>
          <div className="flex-1"><ReactionBar summary={{ reactions: open.reactions ?? {}, myReaction: open.myReaction ?? null }} onReact={(k) => react(open, k)} /></div>
          {open.kind === "layout" && !open.mine && (
            <Button tone="green" icon="tryHome" disabled={!!trying} onClick={() => { const it = open; setOpenId(null); void tryHome(it); }}>Essayer</Button>
          )}
          {open.mine && (
            <Button icon="x" onClick={async () => {
              await community.remove(open.id).catch(() => undefined);
              setOpenId(null);
              load();
            }}>Retirer le partage</Button>
          )}
          {!open.mine && supported && <Button icon="alert" onClick={() => setDialog("report")}>Signaler</Button>}
          {!open.mine && <Button icon="lock" onClick={() => setDialog("block")}>Bloquer l’auteur</Button>}
          {!open.mine && role && <Button icon="minus" onClick={() => setDialog("hide")}>Masquer</Button>}
          {!open.mine && role && <Button icon="trash" onClick={() => setDialog("remove")}>Supprimer</Button>}
          {open.hidden && <p className="w-full text-[0.88rem] font-bold text-peach-deep">Masquée par la modération : vous seul la voyez encore.</p>}
        </Viewer>
      )}
      {open && dialog === "report" && <ReportDialog target="share" id={open.id} onClose={() => setDialog(null)} />}
      {open && dialog === "block" && <BlockDialog player={{ id: open.authorId, name: open.authorName }} onClose={() => setDialog(null)} />}
      {open && (dialog === "hide" || dialog === "remove") && (
        <ConfirmDialog onClose={() => setDialog(null)}
          title={dialog === "hide" ? "Masquer cette image ?" : "Supprimer définitivement ?"}
          label={dialog === "hide" ? "Masquer" : "Supprimer"}
          body={dialog === "hide" ? "Elle quitte le fil de tous les joueurs. Vous pourrez la restaurer pendant 30 jours." : "Le contenu est effacé du serveur et ne pourra pas être restauré."}
          run={async () => { await moderation.act("share", open.id, dialog); setOpenId(null); setDialog(null); load(); }} />
      )}
      {draft && <HomeComposer quota={wall?.layoutQuota ?? null} onClose={() => undefined} onPosted={onPosted} />}
      {opened && (
        <ImportHomeDialog opened={opened} layout={layout} onCancel={() => setOpened(null)}
          onDone={() => { setOpened(null); useHomeTab.getState().set("home"); }} />
      )}
    </>
  );
}

function Mine({ onCompose }: { onCompose: (capture: LocalCapture) => void }) {
  const captureKeys = useSettings((s) => s.captureKeys ?? DEFAULT_KEYS.capture);
  const user = useInetbox((s) => s.user);
  const [items, setItems] = useState<LocalCapture[] | null>(null);
  const [open, setOpen] = useState<LocalCapture | null>(null);
  const [caption, setCaption] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [celebrate, setCelebrate] = useState(0);
  const picked = useRef<Picked>(new Map());
  // trois publications par jour : relues sur iNetbox à chaque ouverture d'une capture
  const [quota, setQuota] = useState<ShareQuota | null>(null);
  const loadQuota = useCallback(() => { if (user) community.quota().then(setQuota).catch(() => undefined); }, [user]);
  const load = useCallback(() => void captures.list().then(setItems).catch(() => setItems([])), []);
  useEffect(load, [load]);
  const full = quotaFull(quota, Date.now());
  const quotaLine = quotaText(quota, Date.now());

  if (!isTauri()) return <Empty icon="lock" title="Disponible dans l’application Windows" body="Les captures en jeu passent par l’overlay d’iBox." />;
  if (!items) return <p className="mt-8 text-center font-bold text-ink-soft">Chargement…</p>;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-[1.3rem] font-semibold text-ink">Sur ce PC <span className="text-[1rem] text-ink-soft">({items.length})</span></h2>
        <div className="flex flex-wrap items-center gap-2.5">
          <OverlayLine />
          <Button icon="folder" onClick={() => void captures.folder()}>Ouvrir le dossier</Button>
        </div>
      </div>
      {items.length === 0 ? (
        <Empty icon="front" title="Aucune capture pour l’instant" body={!capabilities().capture ? "Sur Steam Deck, les captures se font avec Steam (bouton Steam + R1)." : `Appuyez sur ${captureKeys} au bon moment, en jeu ou non.`} />
      ) : (
        <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4" data-nav-group="community-mine">
          {items.map((it, i) => <LocalCard key={it.name} item={it} index={i} onOpen={() => { setOpen(it); setCaption(""); setStatus(null); picked.current = new Map(); loadQuota(); }} />)}
        </div>
      )}
      {open && (
        <Viewer source={{ local: open.name }} title={open.game ?? "Capture"} subtitle={`${open.kind === "clip" ? "Clip" : "Capture d’écran"} · ${formatBytes(open.size)}`} onClose={() => setOpen(null)}>
          {open.kind === "clip" ? (
            <p className="flex flex-1 items-center gap-2 text-[0.88rem] font-semibold text-ink-soft">
              <Icon name="lock" size="1rem" />
              Les clips vidéo restent sur ce PC : la Communauté n’accepte que les images pour le moment.
            </p>
          ) : user ? (
            <form className="flex flex-1 items-center gap-2" onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setStatus(null);
              try {
                await captures.share(open.name, caption, mentionIds(caption, picked.current));
                sound.play("select");
                setStatus("Partagé avec la communauté !");
                setCelebrate((n) => n + 1);
                loadQuota();
              } catch (err) {
                const e = err as { code?: string; message?: string; retryAfterSeconds?: number };
                if (e.code === "DAILY_SHARE_LIMIT") {
                  // la limite est atteinte (sur ce PC ou un autre) : le bouton se grise jusqu'à la place suivante
                  setQuota((q) => ({ limit: q?.limit ?? 3, used: q?.limit ?? 3, resetAt: Date.now() + (e.retryAfterSeconds ?? 3600) * 1000 }));
                } else {
                  setStatus(e.message ?? "Le partage a échoué.");
                }
              } finally {
                setBusy(false);
              }
            }}>
              <div className="flex h-11 min-w-0 flex-1 items-center rounded-full bg-cream-deep px-4 transition-shadow focus-within:shadow-[0_0_0_3px_rgba(74,91,234,0.25)]">
                <MentionField value={caption} onChange={setCaption} onPick={(f) => picked.current.set(f.id, f.displayName)} maxLength={200}
                  placeholder="Un mot sur ce moment… (@ pour identifier un ami)" label="Légende" />
              </div>
              <Button type="submit" variant="primary" icon="globe" disabled={busy || full || status === "Partagé avec la communauté !"}>{busy ? "Envoi…" : status === "Partagé avec la communauté !" ? "Partagé" : "Partager"}</Button>
            </form>
          ) : (
            <Button icon="user" onClick={() => useInetbox.getState().show()}>Se connecter</Button>
          )}
          {open.kind !== "clip" && <Button icon="marker" onClick={() => { const c = open; setOpen(null); onCompose(c); }}>Dessiner dessus</Button>}
          <Button icon="x" onClick={async () => {
            await captures.remove(open.name).catch(() => undefined);
            setOpen(null);
            load();
          }}>Supprimer</Button>
          {user && open.kind !== "clip" && quotaLine && (
            <p className={`w-full text-[0.85rem] font-bold ${full ? "text-peach-deep" : "text-ink-soft"}`}>{quotaLine}</p>
          )}
          <AnimatePresence>
            {status && (
              <motion.p key={status} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                className={`w-full text-[0.9rem] font-extrabold ${status === "Partagé avec la communauté !" ? "text-mint-deep" : "text-peach-deep"}`}>
                {status}
              </motion.p>
            )}
          </AnimatePresence>
          {celebrate > 0 && <Burst key={celebrate} />}
        </Viewer>
      )}
    </>
  );
}

function LocalCard({ item, index, onOpen }: { item: LocalCapture; index: number; onOpen: () => void }) {
  // vidéo : pas de chargement dans la grille (fichiers lourds), lecture dans la visionneuse
  const video = item.name.endsWith(".mp4");
  const url = useCaptureUrl(video ? null : { local: item.name });
  return (
    <motion.button
      data-focusable
      onClick={() => { sound.play("open"); onOpen(); }}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 8) * 0.03 }}
      className="ibox-focusable ibox-lift overflow-hidden rounded-[1.2rem] bg-white text-left shadow-[0_12px_26px_-20px_rgba(30,40,70,0.55)] [--ring-radius:1.2rem]"
    >
      <div className="relative aspect-video bg-ink/10">
        {url && <img src={url} alt="" loading="lazy" className="size-full object-cover" />}
        {video && (
          <div className="grid size-full place-items-center bg-[var(--ibox-night)] text-white/85">
            <span className="grid size-12 place-items-center rounded-full bg-white/15"><Icon name="play" size="1.4rem" /></span>
          </div>
        )}
        {item.kind === "clip" && <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[0.7rem] font-extrabold text-white"><Icon name="play" size="0.8em" /> Clip</span>}
      </div>
      <div className="px-3 py-2">
        <div data-no-i18n className="truncate text-[0.86rem] font-bold text-ink">{item.game ?? "iBox"}</div>
        <div className="text-[0.74rem] font-semibold text-ink-soft">{relativeDay(new Date(item.at).toISOString())}</div>
      </div>
    </motion.button>
  );
}

function CaptionLine({ caption }: { caption: string }) {
  const people = useKnownPeople();
  return <p data-no-i18n className="mt-3 text-[0.95rem] font-semibold text-ink"><RichText text={caption} people={people} /></p>;
}

function Viewer({ source, title, subtitle, caption, onClose, children, after }: {
  source: { local: string } | { shared: string; thumb?: boolean }; title: string; subtitle: string; caption?: string; onClose: () => void; children?: React.ReactNode; after?: React.ReactNode;
}) {
  const url = useCaptureUrl(source);
  return (
    <Modal title={title} subtitle={subtitle} width="min(70rem, 94vw)" onClose={onClose}>
      <div className="overflow-hidden rounded-2xl bg-black">
        {url && "local" in source && source.local.endsWith(".mp4") ? (
          <video src={url} controls autoPlay playsInline className="mx-auto max-h-[52vh] w-auto" />
        ) : url ? (
          <motion.img src={url} alt="" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={TWEEN.base} className="mx-auto max-h-[52vh] w-auto object-contain" />
        ) : (
          <div className="ibox-shimmer aspect-video opacity-30" />
        )}
      </div>
      {caption && <CaptionLine caption={caption} />}
      {children && <div className="mt-4 flex flex-wrap items-center gap-2">{children}</div>}
      {after}
    </Modal>
  );
}

/** Pluie de dessins iBox (cotillons, étoiles, coeurs…) au moment du partage (une seconde et demie). */
function Burst() {
  const reduced = useReducedMotion();
  if (reduced) return null;
  const bits: IconName[] = ["party", "sparkle", "gamepad", "star", "heartFull", "flame", "party", "sparkle", "trophy", "star", "heartFull", "party"];
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[90] overflow-hidden">
      {bits.map((b, i) => {
        const angle = (i / bits.length) * Math.PI * 2;
        return (
          <motion.span key={i} className="absolute top-1/2 left-1/2"
            initial={{ x: 0, y: 0, scale: 0.3, opacity: 1 }}
            animate={{ x: Math.cos(angle) * (220 + (i % 3) * 70), y: Math.sin(angle) * (160 + (i % 2) * 60) + 120, scale: 1.1, opacity: 0, rotate: (i % 2 ? 1 : -1) * 120 }}
            transition={{ duration: 1.4, ease: [0.2, 0.7, 0.3, 1] }}>
            <Icon name={b} size={34} />
          </motion.span>
        );
      })}
    </div>
  );
}

function Empty({ icon, title, body, children }: { icon: Parameters<typeof Icon>[0]["name"]; title: string; body: string; children?: React.ReactNode }) {
  return (
    <div className="mt-8 flex flex-col items-center rounded-[1.8rem] bg-white px-6 py-12 text-center shadow-[var(--shadow-slab)]">
      <span className="grid size-16 place-items-center rounded-full bg-cream-deep text-ink-soft"><Icon name={icon} size="1.8rem" /></span>
      <h3 className="mt-4 font-display text-[1.35rem] font-semibold text-ink">{title}</h3>
      <p className="mt-1 max-w-[30rem] text-[0.92rem] font-semibold text-ink-soft">{body}</p>
      {children && <div className="mt-5 flex gap-2">{children}</div>}
    </div>
  );
}
