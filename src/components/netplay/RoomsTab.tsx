/**
 * iBox Community › Salons : les salons en ligne publics et privés ouverts depuis iBox (RetroArch, Dolphin, PPSSPP),
 * pour rejoindre une partie et rencontrer du monde. La liste se relit toutes les 10 s tant que
 * l'onglet est visible. « Vous avez ce jeu » se calcule ici, avec la bibliothèque locale : le
 * serveur ne sait rien de ce que le joueur possède.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { BlockDialog, ReportDialog } from "@/components/community/Moderation";
import { CoverImage } from "@/components/game/CoverImage";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import { getPlatform } from "@/domain/platforms";
import type { Game } from "@/domain/types";
import { useInetbox } from "@/services/inetbox";
import { useLibrary } from "@/services/library";
import { isTauri } from "@/services/native";
import { joinRoom, netplayApi, NetplayFailure, useNetplay, type Room } from "@/services/netplay";
import { gameKey } from "@/services/profileSync";
import { sound } from "@/services/sound";
import { useEngineOf } from "./NetplayButton";
import { useOnlineEngines } from "@/services/capabilities";
import type { Engine } from "@/services/netplay/types";
import { CreateRoomDialog } from "./RoomSetup";
import { FriendsInGame } from "./AskToJoin";
import { TONE_COLOR, type Tone } from "./messages";
import { engineName, isLan, requirements, viaInetbox } from "./engines";

const REFRESH_MS = 10_000;

/** Ce que le joueur a pour ce salon : le jeu, lancé par l'émulateur du salon (RetroArch, Dolphin ou PPSSPP), ou pas. */
export type RoomFit = { game: Game | null; status: "ready" | "absent" | "notRetroArch" | "notOnAndroid" };

/** Jeu de la bibliothèque qui correspond au salon (même clé que les bibliothèques partagées). `canPlay` :
 *  le jeu se lance-t-il par l'émulateur du salon ? */
export function roomFit(room: Room, games: Game[], canPlay: (g: Game, engine: Engine) => boolean, joinable: readonly Engine[] = ["retroarch", "dolphin", "ppsspp"]): RoomFit {
  const key = gameKey(room.game.platformId, room.game.title);
  const mine = games.filter((g) => g.dbId !== undefined && !g.missing && gameKey(g.platformId, g.title) === key);
  const engine = room.engine ?? "retroarch";
  // émulateur que cet appareil ne sait pas encore faire rejoindre (Android, docs/ANDROID.md §40)
  if (!joinable.includes(engine)) return { game: mine[0] ?? null, status: "notOnAndroid" };
  const ra = mine.find((g) => canPlay(g, engine));
  if (ra) return { game: ra, status: "ready" };
  return mine.length ? { game: mine[0], status: "notRetroArch" } : { game: null, status: "absent" };
}

export interface RoomFilters { platform: string | null; owned: boolean; free: boolean }

export function filterRooms(rooms: Room[], f: RoomFilters, fit: (r: Room) => RoomFit): Room[] {
  return rooms.filter((r) => (!f.platform || r.game.platformId === f.platform) && (!f.owned || fit(r).status !== "absent") && (!f.free || r.players < r.maxPlayers));
}

const FIT_LABEL: Record<RoomFit["status"], { label: string; tone: Tone }> = {
  ready: { label: "Vous avez ce jeu", tone: "ok" },
  notRetroArch: { label: "Pas par RetroArch", tone: "warn" },
  notOnAndroid: { label: "Pas encore sur Android", tone: "idle" },
  absent: { label: "Jeu absent", tone: "idle" },
};

function Pill({ label, tone, icon }: { label: string; tone?: Tone; icon?: "lock" | "friends" }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--ibox-white)] px-2.5 py-0.5 text-[0.76rem] font-bold whitespace-nowrap text-ink ring-1 ring-ink/5">
      {tone && <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: TONE_COLOR[tone] }} />}
      {icon && <Icon name={icon} size="1em" />}
      {label}
    </span>
  );
}

function Chip({ active, onClick, children, label }: { active: boolean; onClick: () => void; children: React.ReactNode; label?: string }) {
  return (
    <button type="button" data-focusable aria-pressed={active} aria-label={label} onClick={() => { sound.play("tab"); onClick(); }}
      className={`ibox-focusable inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[0.85rem] font-bold [--ring-radius:999px] ${active ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-cream-deep text-ink"}`}>
      {children}
    </button>
  );
}

/** Hôtes acceptés pour la jaquette envoyée par l'hôte (les mêmes qu'iNetbox, `COVER_HOSTS`). */
const COVER_HOSTS = ["thumbnails.libretro.com", "cdn2.steamgriddb.com", "cdn.steamgriddb.com", "art.gametdb.com", "images.launchbox-app.com", "assets.iisu.network"];

export function roomCover(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const known = COVER_HOSTS.includes(u.hostname) || (u.hostname === "raw.githubusercontent.com" && u.pathname.startsWith("/libretro-thumbnails/"));
    return u.protocol === "https:" && !u.port && !u.username && known ? u.href : null;
  } catch {
    return null;
  }
}

/** Jaquette du jeu : la sienne s'il l'a, sinon celle de l'hôte, sinon le pictogramme de la console. */
function RoomArt({ room, game }: { room: Room; game: Game | null }) {
  const platform = getPlatform(room.game.platformId);
  const cover = roomCover(room.cover);
  const [broken, setBroken] = useState<string | null>(null);
  if (game) return <span className="w-[3.2rem] shrink-0"><CoverImage game={game} thumb={96} sheen={false} rounded="rounded-[0.45rem]" /></span>;
  if (cover && broken !== cover) {
    return (
      <span className="grid h-[4.2rem] w-[3.2rem] shrink-0 place-items-center overflow-hidden rounded-[0.45rem] bg-[var(--ibox-white)] ring-1 ring-ink/5">
        <img src={cover} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable={false}
          onError={() => setBroken(cover)} className="h-full w-full object-cover" />
      </span>
    );
  }
  return (
    <span className="grid h-[4.2rem] w-[3.2rem] shrink-0 place-items-center rounded-[0.45rem] bg-[var(--ibox-white)] ring-1 ring-ink/5">
      {platform ? <PlatformGlyph glyph={platform.glyph} size={30} /> : <Icon name="gamepad" size="1.6rem" />}
    </span>
  );
}

type Dialog =
  | { kind: "password"; room: Room }
  | { kind: "info"; title: string; text: string }
  | { kind: "report"; room: Room }
  | { kind: "block"; room: Room }
  | { kind: "create" };

export function RoomsTab() {
  const user = useInetbox((s) => s.user?.id);
  const games = useLibrary((s) => s.realGames);
  const engineOf = useEngineOf("join");
  const joinable = useOnlineEngines().join;
  const busy = useNetplay((s) => s.busy);
  const current = useNetplay((s) => s.view?.lobbyId ?? null);
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<RoomFilters>({ platform: null, owned: false, free: false });
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const load = useCallback(() => {
    netplayApi.rooms().then(
      (list) => { setRooms(list); setError(null); },
      (e) => setError(e instanceof NetplayFailure && e.text ? e.text : "iNetbox est injoignable."),
    );
  }, []);
  useEffect(() => {
    if (!user || !isTauri()) return;
    load();
    const t = window.setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [user, load]);

  const fit = useMemo(() => {
    const isRetroArch = (g: Game, engine: Engine) => engineOf(g) === engine;
    const cache = new Map<string, RoomFit>();
    return (r: Room) => cache.get(r.id) ?? cache.set(r.id, roomFit(r, games, isRetroArch, joinable)).get(r.id)!;
  }, [games, engineOf, joinable]);

  if (!isTauri()) return <Notice text="Les salons en ligne se rejoignent depuis l’application iBox." />;
  if (!user) return <Notice text="Connectez-vous à iNetbox (panneau Amis) pour voir les salons en ligne." />;

  const platforms = [...new Set((rooms ?? []).map((r) => r.game.platformId))].sort();
  const shown = filterRooms(rooms ?? [], filters, fit);

  const join = async (room: Room) => {
    if (room.member || room.id === current) { useNetplay.setState({ shown: true }); return; }
    const f = fit(room);
    if (f.status === "absent") {
      setDialog({ kind: "info", title: "Jeu absent", text: `${room.game.title} n’est pas dans votre bibliothèque. En ligne, chacun joue avec sa propre copie du jeu : ajoutez-la à iBox, puis revenez.` });
      return;
    }
    if (f.status === "notOnAndroid") {
      setDialog({ kind: "info", title: "Pas encore sur Android", text: room.engine === "dolphin"
        ? "Dolphin pour Android n’a pas de jeu en ligne : ce salon se rejoint depuis un PC ou un Steam Deck."
        : room.engine === "retroarch"
          ? "RetroArch pour Android ne sait pas encore rejoindre une partie lancée par iBox : ce salon se rejoint depuis un PC ou un Steam Deck. Les salons PSP (PPSSPP) se rejoignent depuis la console."
          : "Cet émulateur ne joue pas encore en ligne depuis Android : rejoignez ce salon depuis un PC ou un Steam Deck." });
      return;
    }
    if (f.status === "notRetroArch") {
      const via = engineName(room.engine);
      setDialog(room.engine === "dolphin"
        ? { kind: "info", title: "Pas par Dolphin", text: `${room.game.title} ne se lance pas par Dolphin chez vous. Ce salon joue avec Dolphin : choisissez-le pour ce jeu ou cette console dans Paramètres › Émulateurs, puis revenez.` }
        : viaInetbox(room.engine) && room.engine !== "ppsspp"
        ? { kind: "info", title: `Pas par ${via}`, text: `${room.game.title} ne se lance pas par ${via} chez vous. Ce salon joue avec ${via} : choisissez-le pour ce jeu ou cette console dans Paramètres › Émulateurs, puis revenez.` }
        : room.engine === "ppsspp"
        ? { kind: "info", title: "Pas par PPSSPP", text: `${room.game.title} ne se lance pas par PPSSPP chez vous. Ce salon joue avec PPSSPP : choisissez-le pour ce jeu ou la PSP dans Paramètres › Émulateurs, puis revenez.` }
        : { kind: "info", title: "Pas par RetroArch", text: `${room.game.title} ne se lance pas par RetroArch chez vous. Le jeu en ligne passe par RetroArch : choisissez-le pour ce jeu ou cette console dans Paramètres › Émulateurs, puis revenez.` });
      return;
    }
    if (room.locked) { setDialog({ kind: "password", room }); return; }
    const out = await joinRoom(room);
    if (!out.ok && out.text) setDialog({ kind: "info", title: "Impossible de rejoindre", text: out.text });
    if (!out.ok) load();
  };

  return (
    <section aria-label="Salons en ligne" className="space-y-4">
      <FriendsInGame />
      <div className="flex flex-wrap items-center gap-2">
        <Chip active={filters.platform === null} onClick={() => setFilters({ ...filters, platform: null })}>Toutes les consoles</Chip>
        {platforms.map((id) => {
          const p = getPlatform(id);
          return (
            <Chip key={id} active={filters.platform === id} onClick={() => setFilters({ ...filters, platform: filters.platform === id ? null : id })}>
              {p && <PlatformGlyph glyph={p.glyph} size={18} />}
              <span data-no-i18n>{p?.shortName ?? p?.name ?? id}</span>
            </Chip>
          );
        })}
        <span aria-hidden className="mx-1 h-6 w-px bg-[var(--ibox-line)]" />
        <Chip active={filters.owned} onClick={() => setFilters({ ...filters, owned: !filters.owned })}><Icon name="check" size="1em" />Jeux que j’ai</Chip>
        <Chip active={filters.free} onClick={() => setFilters({ ...filters, free: !filters.free })}><Icon name="friends" size="1em" />Places libres</Chip>
        <Button variant="ghost" icon="sync" className="ml-auto" onClick={() => { sound.play("select"); load(); }}>Actualiser</Button>
        <Button variant="primary" tone="green" icon="plus" disabled={busy} onClick={() => setDialog({ kind: "create" })}>Créer un salon</Button>
      </div>

      {error && <p role="alert" className="rounded-2xl bg-cream-deep/70 px-4 py-3 text-[0.9rem] font-bold text-ink">{error}</p>}
      {rooms === null && !error && <Notice text="Recherche des salons…" />}
      {rooms !== null && shown.length === 0 && (
        <Notice text={rooms.length === 0
          ? "Aucun salon ouvert pour l’instant. Créez le vôtre : Créer un salon, en haut à droite."
          : "Aucun salon ne correspond à ces filtres."} />
      )}

      <ul className="grid gap-2.5 lg:grid-cols-2">
        {shown.map((room) => {
          const f = fit(room);
          const fitLabel = f.status === "notRetroArch" && viaInetbox(room.engine) ? { ...FIT_LABEL.notRetroArch, label: `Pas par ${engineName(room.engine)}` } : FIT_LABEL[f.status];
          const platform = getPlatform(room.game.platformId);
          const full = room.players >= room.maxPlayers;
          const mine = room.member || room.id === current;
          return (
            <li key={room.id} data-room={room.id} className="flex items-center gap-3 rounded-[1.4rem] bg-cream-deep/60 p-2.5 ring-1 ring-[var(--ibox-line)]">
              <RoomArt room={room} game={f.game} />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="flex min-w-0 items-center gap-1.5">
                  {room.locked && <Icon name="lock" size="1rem" className="shrink-0" />}
                  <span data-no-i18n className="truncate font-extrabold text-ink">{room.game.title}</span>
                </p>
                <p className="truncate text-[0.8rem] font-semibold text-ink-soft">
                  {room.name && <><span data-no-i18n className="font-bold text-ink">{room.name}</span> · </>}
                  <span data-no-i18n>{platform?.shortName ?? platform?.name ?? room.game.platformId}</span>
                  {viaInetbox(room.engine) && <> · <span data-no-i18n>{engineName(room.engine)}</span></>}{isLan(room) && <> · <span>Réseau local</span></>} · {`Salon de ${room.hostName}`}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <Pill icon="friends" label={`${room.players}/${room.maxPlayers}`} />
                  <Pill tone={room.state === "waiting" ? "busy" : "ok"} label={room.state === "waiting" ? "En attente" : "En partie"} />
                  {room.locked && <Pill icon="lock" label="Privé" />}
                  <Pill tone={fitLabel.tone} label={fitLabel.label} />
                  {requirements(room.engine).map((r) => <Pill key={r} label={r} />)}
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <Button variant="primary" tone="green" icon="play" disabled={busy || (full && !mine)} onClick={() => void join(room)}>
                  {mine ? "Ouvrir" : full ? "Complet" : "Rejoindre"}
                </Button>
                {!mine && (
                  <div className="flex gap-1">
                    <Button variant="ghost" icon="alert" aria-label={`Signaler le salon de ${room.hostName}`} title="Signaler" onClick={() => setDialog({ kind: "report", room })} />
                    <Button variant="ghost" icon="eyeOff" aria-label={`Bloquer ${room.hostName}`} title="Bloquer" onClick={() => setDialog({ kind: "block", room })} />
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {dialog?.kind === "info" && (
        <Modal title={dialog.title} width="30rem" layer={95} onClose={() => setDialog(null)}>
          <p className="text-[0.95rem] font-semibold text-ink">{dialog.text}</p>
          <div className="mt-4 flex justify-end"><Button variant="primary" icon="check" autoFocus onClick={() => setDialog(null)}>Compris</Button></div>
        </Modal>
      )}
      {dialog?.kind === "password" && <PasswordDialog room={dialog.room} onClose={() => setDialog(null)} />}
      {dialog?.kind === "report" && (
        <ReportDialog custom={{ title: "Signaler ce salon", send: (reason) => netplayApi.report(dialog.room.id, reason) }}
          onClose={() => { setDialog(null); setRooms((list) => list?.filter((r) => r.id !== dialog.room.id) ?? null); }} />
      )}
      {dialog?.kind === "block" && <BlockDialog player={{ id: dialog.room.hostId, name: dialog.room.hostName }} onClose={() => { setDialog(null); load(); }} />}
      {dialog?.kind === "create" && <CreateRoomDialog onClose={() => { setDialog(null); load(); }} />}
    </section>
  );
}

function Notice({ text }: { text: string }) {
  return <p className="rounded-2xl bg-cream-deep/60 px-4 py-6 text-center text-[0.95rem] font-semibold text-ink-soft">{text}</p>;
}

/** Salon privé : le mot de passe, vérifié par iNetbox. Une erreur laisse la fenêtre ouverte. */
function PasswordDialog({ room, onClose }: { room: Room; onClose: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const busy = useNetplay((s) => s.busy);
  const send = async () => {
    setError(null);
    const out = await joinRoom(room, password);
    if (out.ok || !out.text) onClose();
    else setError(out.text);
  };
  return (
    <Modal title="Salon privé" subtitle={room.game.title} width="30rem" layer={95} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (password) void send(); }} className="space-y-3">
        <p className="text-[0.9rem] font-semibold text-ink-soft">Demandez le mot de passe à {room.hostName}.</p>
        <input data-focusable type="password" autoFocus autoComplete="off" value={password} maxLength={32} onChange={(e) => setPassword(e.target.value)}
          placeholder="Mot de passe" aria-label="Mot de passe"
          className="ibox-focusable w-full rounded-2xl bg-cream-deep px-4 py-2.5 text-[0.92rem] font-semibold text-ink outline-none [--ring-radius:1rem]" />
        {error && <p role="alert" className="text-[0.85rem] font-bold text-peach-deep">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" icon="x" onClick={onClose}>Annuler</Button>
          <Button type="submit" variant="primary" tone="green" icon="play" disabled={busy || !password}>Rejoindre</Button>
        </div>
      </form>
    </Modal>
  );
}
