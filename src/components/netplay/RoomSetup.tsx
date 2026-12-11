/**
 * Salons : créer un salon depuis l'onglet (choix du jeu, qui peut entrer, règles) et changer les
 * réglages d'un salon ouvert (hôte : nom, visibilité, mot de passe, places).
 */
import { useEffect, useMemo, useState } from "react";
import { CoverImage } from "@/components/game/CoverImage";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { Button, Segmented } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import { getPlatform } from "@/domain/platforms";
import type { Game } from "@/domain/types";
import { useLibrary } from "@/services/library";
import { hostGame, netplayApi, NetplayFailure, useNetplay, type LobbyView, type RoomSettings, type Visibility } from "@/services/netplay";
import { useEngineOf } from "./NetplayButton";
import { cleanOpening, FIELD, HINT, openingProblem, OpeningFields, PASSWORD_MAX, PASSWORD_MIN, ROOM_NAME_MAX, useOpening, VISIBILITY_OPTIONS } from "./Opening";

/** Règles d'un salon, rappelées à la création. */
export const ROOM_RULES = [
  "Restez correct : insultes, numéros, adresses e-mail et liens sont refusés dans le nom du salon et le tchat.",
  "Hors « Entre amis », la partie passe par le relais : votre adresse n’est jamais montrée aux autres joueurs.",
  "L’hôte peut retirer un joueur : il ne revient plus par la liste des salons.",
  "Chacun joue avec sa propre copie du jeu, lancée par RetroArch, par Dolphin pour la GameCube et la Wii, par PPSSPP pour la PSP, ou par Flycast, xemu, Azahar, Eden ou melonDS.",
  "Un salon signalé par plusieurs joueurs disparaît de la liste ; l’équipe de modération est prévenue.",
];

export function RoomRules() {
  return (
    <div className="rounded-2xl bg-cream-deep/50 px-4 py-3">
      <p className="mb-1.5 flex items-center gap-2 text-[0.88rem] font-extrabold text-ink"><Icon name="alert" size="1.1em" />Règles des salons</p>
      <ul className="list-disc space-y-1 pl-5 text-[0.8rem] font-semibold text-ink-soft">
        {ROOM_RULES.map((r) => <li key={r}>{r}</li>)}
      </ul>
    </div>
  );
}

const SHOWN = 48;

/** Jeux qui peuvent ouvrir un salon : dans la bibliothèque, présents, lancés par RetroArch. */
export function roomGames(games: Game[], isRetroArch: (g: Game) => boolean, query: string): Game[] {
  const q = query.trim().toLocaleLowerCase();
  return games
    .filter((g) => g.dbId !== undefined && !g.missing && isRetroArch(g) && (!q || g.title.toLocaleLowerCase().includes(q)))
    .sort((a, b) => a.title.localeCompare(b.title));
}

function GamePicker({ onPick }: { onPick: (g: Game) => void }) {
  const games = useLibrary((s) => s.realGames);
  const engineOf = useEngineOf("host");
  const [query, setQuery] = useState("");
  const list = useMemo(() => {
    const isRetroArch = (g: Game) => engineOf(g) !== null;
    return roomGames(games, isRetroArch, query);
  }, [games, engineOf, query]);
  return (
    <div className="space-y-3">
      <input data-focusable autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chercher un jeu" aria-label="Chercher un jeu" className={FIELD} />
      {list.length === 0 ? (
        <p className="rounded-2xl bg-cream-deep/50 px-4 py-3 text-[0.88rem] font-semibold text-ink-soft">
          {query.trim() ? "Aucun jeu ne correspond." : "Aucun jeu lancé par un émulateur du jeu en ligne dans votre bibliothèque. Le jeu en ligne passe par RetroArch, par Dolphin pour la GameCube et la Wii, par PPSSPP pour la PSP, par Flycast pour la Dreamcast, xemu pour la Xbox, Azahar pour la 3DS, Eden pour la Switch et melonDS pour la DS : choisissez-en un pour une console dans Paramètres › Émulateurs."}
        </p>
      ) : (
        <ul className="grid max-h-[22rem] grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3">
          {list.slice(0, SHOWN).map((g) => {
            const p = getPlatform(g.platformId);
            return (
              <li key={g.id}>
                <button type="button" data-focusable onClick={() => onPick(g)}
                  className="ibox-focusable flex w-full items-center gap-2.5 rounded-2xl bg-cream-deep/60 p-2 text-left [--ring-radius:1rem] hover:bg-cream-deep">
                  <span className="w-10 shrink-0"><CoverImage game={g} thumb={96} sheen={false} rounded="rounded-[0.4rem]" /></span>
                  <span className="min-w-0">
                    <span data-no-i18n className="line-clamp-2 text-[0.85rem] font-bold text-ink">{g.title}</span>
                    <span className="mt-0.5 flex items-center gap-1 text-[0.72rem] font-bold text-ink-soft">
                      {p && <PlatformGlyph glyph={p.glyph} size={14} />}
                      <span data-no-i18n>{p?.shortName ?? p?.name ?? g.platformId}</span>
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {list.length > SHOWN && <p className="text-[0.78rem] font-semibold text-ink-soft">{`${list.length - SHOWN} autres jeux : affinez la recherche.`}</p>}
    </div>
  );
}

/** Salons › Créer un salon : le jeu, puis qui peut entrer et les règles. */
export function CreateRoomDialog({ onClose }: { onClose: () => void }) {
  const busy = useNetplay((s) => s.busy);
  const current = useNetplay((s) => s.view);
  const [game, setGame] = useState<Game | null>(null);
  const [opening, setOpening] = useOpening();
  // depuis la liste des salons : public par défaut (entre amis reste possible)
  useEffect(() => { if (opening.visibility === "friends") setOpening({ ...opening, visibility: "public" }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const value = opening;
  const problem = openingProblem(value);
  const create = () => {
    if (!game) return;
    onClose();
    void hostGame(game.dbId!, game.title, game.platformId, cleanOpening(value));
  };
  return (
    <Modal title="Créer un salon" subtitle={game ? game.title : "Choisissez le jeu"} width="44rem" onClose={onClose}>
      {!game ? <GamePicker onPick={setGame} /> : (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-2xl bg-cream-deep/50 p-2.5">
            <span className="w-12 shrink-0"><CoverImage game={game} thumb={96} sheen={false} rounded="rounded-[0.45rem]" /></span>
            <span data-no-i18n className="min-w-0 flex-1 truncate text-[1rem] font-extrabold text-ink">{game.title}</span>
            <Button variant="ghost" icon="edit" onClick={() => setGame(null)}>Changer de jeu</Button>
          </div>
          <OpeningFields value={value} onChange={setOpening} />
          {problem && <p className="text-[0.82rem] font-bold text-ink-soft">{problem}</p>}
          <RoomRules />
          {current && current.state !== "closed" && <p className="text-[0.82rem] font-bold text-ink">Votre salon actuel sera fermé.</p>}
          <div className="flex justify-end gap-2">
            <Button icon="x" onClick={onClose}>Annuler</Button>
            <Button variant="primary" tone="green" icon="play" autoFocus disabled={busy || !!problem} onClick={create}>Créer le salon</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Ce qui part au natif : seulement ce qui change. `null` : rien à envoyer. */
export function settingsChange(view: Pick<LobbyView, "visibility" | "name" | "maxPlayers">, draft: { visibility: Visibility; name: string; password: string; maxPlayers: number }): RoomSettings | null {
  const out: RoomSettings = {};
  if (draft.visibility !== view.visibility) out.visibility = draft.visibility;
  const name = draft.name.trim() || null;
  if (draft.visibility !== "friends" && name !== (view.name ?? null)) out.name = name;
  const password = draft.password.trim();
  if (draft.visibility === "private" && password) out.password = password;
  if (draft.maxPlayers !== view.maxPlayers) out.maxPlayers = draft.maxPlayers;
  return Object.keys(out).length ? out : null;
}

/** Ce qui empêche d'enregistrer, sinon `null`. */
export function settingsProblem(view: Pick<LobbyView, "visibility">, draft: { visibility: Visibility; password: string }): string | null {
  const n = draft.password.trim().length;
  if (draft.visibility === "private" && view.visibility !== "private" && n < PASSWORD_MIN) return `Mot de passe de ${PASSWORD_MIN} caractères au moins.`;
  if (draft.visibility === "private" && n > 0 && n < PASSWORD_MIN) return `Mot de passe de ${PASSWORD_MIN} caractères au moins.`;
  return null;
}

/** Salon ouvert › Réglages (hôte). */
export function RoomSettingsDialog({ view, onClose }: { view: LobbyView; onClose: () => void }) {
  const [draft, setDraft] = useState({ visibility: view.visibility, name: view.name ?? "", password: "", maxPlayers: view.maxPlayers });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const capacity = Math.max(view.capacity ?? view.maxPlayers, view.maxPlayers);
  const players = view.members.filter((m) => m.phase !== "left" && m.role === "play").length;
  const least = Math.max(2, players);
  const playing = view.state !== "waiting";
  const problem = settingsProblem(view, draft);
  const change = settingsChange(view, draft);
  const save = async () => {
    if (!change) { onClose(); return; }
    setSaving(true);
    try {
      await netplayApi.roomSettings(change);
      onClose();
    } catch (e) {
      setError(e instanceof NetplayFailure && e.text ? e.text : "Réglages non enregistrés.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title="Réglages du salon" subtitle={view.game.title} width="38rem" onClose={onClose}>
      <div className="space-y-4">
        <div className="space-y-2.5">
          {playing ? (
            <p className="text-[0.82rem] font-semibold text-ink-soft">La visibilité se change entre deux parties.</p>
          ) : (
            <>
              <Segmented<Visibility> label="Qui peut entrer" value={draft.visibility} options={VISIBILITY_OPTIONS} onChange={(visibility) => setDraft({ ...draft, visibility })} />
              <p className="text-[0.8rem] font-semibold text-ink-soft">{HINT[draft.visibility]}</p>
            </>
          )}
          {draft.visibility !== "friends" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <input data-focusable value={draft.name} maxLength={ROOM_NAME_MAX} onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="Nom du salon (facultatif)" aria-label="Nom du salon (facultatif)" className={FIELD} />
              {draft.visibility === "private" && (
                <input data-focusable type="password" autoComplete="new-password" value={draft.password} maxLength={PASSWORD_MAX}
                  onChange={(e) => setDraft({ ...draft, password: e.target.value })}
                  placeholder={view.visibility === "private" ? "Nouveau mot de passe (facultatif)" : "Mot de passe"}
                  aria-label={view.visibility === "private" ? "Nouveau mot de passe (facultatif)" : "Mot de passe"} className={FIELD} />
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-cream-deep/50 px-4 py-2.5">
          <span className="text-[0.92rem] font-bold text-ink">Places</span>
          <div className="flex items-center gap-2">
            <Button variant="soft" icon="minus" aria-label="Une place de moins" disabled={draft.maxPlayers <= least} onClick={() => setDraft({ ...draft, maxPlayers: draft.maxPlayers - 1 })} />
            <span data-no-i18n aria-live="polite" className="w-8 text-center text-[1.1rem] font-extrabold text-ink tabular-nums">{draft.maxPlayers}</span>
            <Button variant="soft" icon="plus" aria-label="Une place de plus" disabled={draft.maxPlayers >= capacity} onClick={() => setDraft({ ...draft, maxPlayers: draft.maxPlayers + 1 })} />
          </div>
          <span className="w-full text-[0.78rem] font-semibold text-ink-soft">{`Ce jeu se joue à ${capacity} au plus.`}</span>
        </div>

        {problem && <p className="text-[0.82rem] font-bold text-ink-soft">{problem}</p>}
        {error && <p role="alert" className="text-[0.85rem] font-bold text-ink">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button icon="x" onClick={onClose}>Annuler</Button>
          <Button variant="primary" icon="check" disabled={saving || !!problem} onClick={() => void save()}>Enregistrer</Button>
        </div>
      </div>
    </Modal>
  );
}
