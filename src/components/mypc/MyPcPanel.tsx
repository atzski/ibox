import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Icon } from "@/components/ui/Icon";
import { Group, Row, Toggle } from "@/screens/settings/ui";
import { getPlatform } from "@/domain/platforms";
import { sound } from "@/services/sound";
import { usePlatform } from "@/services/platform";
import { isTauri } from "@/services/native";
import { dropCover, myPcApi, playOnPc, resetCovers, useMyPc, wantCover, type LinkView, type MyPcConfig, type PcGame, type PcView } from "@/services/myPc";
import { tr, uiLocale } from "@/i18n";

/**
 * Fiche PC › « Depuis mon PC » (docs/PC-STREAM.md) : sur le PC de jeu, le rendre joignable par
 * ses appareils ; sur un appareil (Steam Deck, autre PC), trouver ses PC, s'appairer, voir leurs
 * jeux et y jouer. Le nom « Remote Play » reste au jeu entre amis : il n'apparaît pas ici.
 */
const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : String((e as { message?: string })?.message ?? e));

/** Qualité de l'image : plafond du débit (le débit réel suit le réseau). */
const QUALITY: { kbps: number | null; label: string; note: string }[] = [
  { kbps: 15_000, label: "Économe", note: "Wi-Fi chargé ou ancien" },
  { kbps: null, label: "Équilibrée", note: "Conseillée" },
  { kbps: 80_000, label: "Maximale", note: "PC câblé, Wi-Fi 6" },
];

export function MyPcPanel() {
  const android = usePlatform((p) => !!p.android);
  const [config, setConfig] = useState<MyPcConfig | null>(null);
  useEffect(() => {
    void myPcApi.config().then(setConfig, () => undefined);
    if (!isTauri()) return;
    let off: (() => void) | null = null;
    let gone = false;
    void import("@tauri-apps/api/event")
      .then(({ listen }) => listen("mypc-config", () => void myPcApi.config().then(setConfig, () => undefined)))
      .then((u) => (gone ? u() : (off = u)))
      .catch(() => undefined);
    return () => {
      gone = true;
      off?.();
    };
  }, []);
  if (android) {
    return <p className="max-w-[36rem] text-[0.92rem] font-semibold text-ink-soft">« Depuis mon PC » n'est pas encore disponible sur Android : utilisez un Steam Deck ou un autre PC.</p>;
  }
  return (
    <div className="flex max-w-[38rem] flex-col">
      <DevicesBlock />
      {config?.canHost && <HostBlock config={config} onChange={setConfig} />}
    </div>
  );
}

// ——— Ce PC, joignable par ses propres appareils ———

function HostBlock({ config, onChange }: { config: MyPcConfig; onChange: (c: MyPcConfig) => void }) {
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(config.name);
  useEffect(() => setName(config.name), [config.name]);
  const save = (patch: Partial<MyPcConfig>) => {
    if (busy) return;
    const next = { ...config, ...patch };
    setBusy(true);
    myPcApi
      .setConfig({ enabled: next.enabled, name: next.name, lockAtEnd: next.lockAtEnd, maxKbps: next.maxKbps, monitor: next.monitor, matchResolution: next.matchResolution, hideScreen: next.hideScreen })
      .then(onChange, (e) => onChange({ ...config, error: errText(e) }))
      .finally(() => setBusy(false));
  };
  const shown = config.name || config.defaultName;
  const live = config.enabled && config.listening !== null;
  return (
    <Group title="Ce PC" icon="gamepad" note="Le jeu tourne ici ; l'image et le son partent vers l'appareil, la manette, le clavier et la souris reviennent ici.">
      <Row label="Jouer depuis mes autres appareils" note={live ? tr(`Visible sur le réseau local sous le nom ${shown}`) : "Désactivé : ce PC n'est pas visible sur le réseau."}>
        <Toggle checked={config.enabled} label="Jouer depuis mes autres appareils" onChange={(v) => save({ enabled: v })} />
      </Row>
      {config.error && <p className="py-2 text-[0.84rem] font-semibold text-[#B4232C]">{config.error}</p>}
      {config.enabled && (
        <>
          <Row label="Nom de ce PC" note={config.address ? tr(`Adresse sur le réseau : ${config.address}`) : undefined}>
            <input
              data-focusable
              value={name}
              maxLength={60}
              placeholder={config.defaultName}
              aria-label={tr("Nom de ce PC")}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => name.trim() !== config.name && save({ name: name.trim() })}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              className="ibox-focusable h-10 w-[12rem] rounded-full bg-cream-deep px-4 text-[0.9rem] font-semibold text-ink outline-none"
            />
          </Row>
          <Row label="Qualité de l'image" note={QUALITY.find((q) => q.kbps === config.maxKbps)?.note ?? "Conseillée"}>
            <div data-nav-group="mypc-quality" className="flex gap-1.5">
              {QUALITY.map((q) => (
                <Button key={q.label} variant={config.maxKbps === q.kbps ? "primary" : "soft"} onClick={() => save({ maxKbps: q.kbps })}>
                  {q.label}
                </Button>
              ))}
            </div>
          </Row>
          <Row label="Adapter l'écran du PC à l'appareil" note="Le temps de la partie, l'écran passe à la forme de l'appareil (16:10 pour un Steam Deck) : l'image le remplit, sans bandes noires.">
            <Toggle checked={config.matchResolution} label="Adapter l'écran du PC à l'appareil" onChange={(v) => save({ matchResolution: v })} />
          </Row>
          <Row label="Masquer l'écran du PC pendant la partie" note="Un écran noir couvre le PC ; l'appareil, lui, voit le jeu.">
            <Toggle checked={config.hideScreen} label="Masquer l'écran du PC pendant la partie" onChange={(v) => save({ hideScreen: v })} />
          </Row>
          <Row label="Verrouiller ce PC à la fin de la partie" note="Quand l'appareil quitte le PC : personne ne trouve votre session ouverte en passant devant l'écran.">
            <Toggle checked={config.lockAtEnd} label="Verrouiller ce PC à la fin de la partie" onChange={(v) => save({ lockAtEnd: v })} />
          </Row>
          {config.monitors.length > 1 && (
            <div className="py-3.5">
              <div className="text-[0.98rem] font-bold text-ink">Écran partagé</div>
              <div className="text-[0.8rem] font-semibold text-ink-soft">Les jeux s'ouvrent en général sur l'écran principal.</div>
              <div data-nav-group="mypc-monitors" className="mt-2 flex flex-wrap gap-2">
                {config.monitors.map((m, i) => {
                  const on = config.monitor ? config.monitor === m.device : m.primary;
                  return (
                    <Button key={m.device} variant={on ? "primary" : "soft"} onClick={() => save({ monitor: m.primary ? null : m.device })}>
                      {m.primary ? tr(`Écran ${i + 1} (principal) · ${m.width} × ${m.height}`) : tr(`Écran ${i + 1} · ${m.width} × ${m.height}`)}
                    </Button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="py-3.5">
            <div className="text-[0.98rem] font-bold text-ink">Appareils autorisés</div>
            {config.devices.length === 0 ? (
              <p className="text-[0.8rem] font-semibold text-ink-soft">
                Aucun pour l'instant. Sur l'appareil, ouvrez iBox › Consoles › PC : ce PC y apparaît. Un code s'affiche alors des deux côtés : acceptez ici s'il est le même.
              </p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1.5">
                {config.devices.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 rounded-xl bg-cream-deep/60 py-1.5 pr-1.5 pl-3.5">
                    <Icon name="gamepad" size="1.1em" className="shrink-0 text-ink-soft" />
                    <span className="min-w-0 flex-1">
                      <span data-no-i18n className="block truncate text-[0.92rem] font-bold text-ink">
                        {d.name}
                      </span>
                      {d.lastSeen && <span className="block text-[0.74rem] font-semibold text-ink-faint">{tr(`Vu le ${new Date(d.lastSeen).toLocaleDateString(uiLocale())}`)}</span>}
                    </span>
                    <Button variant="ghost" tone="red" icon="trash" onClick={() => void myPcApi.revoke(d.id).then(onChange, () => undefined)}>
                      Retirer
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="py-3 text-[0.78rem] font-semibold text-ink-faint">
            Pendant une partie, un bandeau reste affiché sur ce PC, avec l'arrêt d'urgence. Windows peut demander d'autoriser iBox sur les réseaux privés : acceptez pour être trouvé.
          </p>
        </>
      )}
    </Group>
  );
}

// ——— Cet appareil : ses PC, l'appairage, leurs jeux ———

type Step = { kind: "list" } | { kind: "pair"; link: LinkView; code: string | null; waiting: boolean } | { kind: "games"; link: LinkView };

function DevicesBlock() {
  const [pcs, setPcs] = useState<PcView[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [step, setStep] = useState<Step>({ kind: "list" });
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [waking, setWaking] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const searchingRef = useRef(false);

  /** `quiet` : recherche de fond (pas d'indicateur, erreurs ignorées). */
  const search = useCallback((quiet = false) => {
    if (searchingRef.current) return Promise.resolve<PcView[] | null>(null);
    searchingRef.current = true;
    if (!quiet) {
      setSearching(true);
      setError(null);
    }
    return myPcApi
      .discover()
      .then(
        (list) => {
          setPcs(list);
          return list;
        },
        (e) => {
          if (!quiet) setError(errText(e));
          return null;
        },
      )
      .finally(() => {
        searchingRef.current = false;
        setSearching(false);
      });
  }, []);

  // liste tenue à jour toute seule tant qu'elle est à l'écran (un PC qui s'allume apparaît)
  useEffect(() => {
    if (step.kind !== "list") return;
    void search();
    const t = window.setInterval(() => document.visibilityState === "visible" && void search(true), 6000);
    return () => window.clearInterval(t);
  }, [step.kind, search]);
  useEffect(() => () => void myPcApi.disconnect().catch(() => undefined), []);

  /** `pc` : PC déjà appairé (sa clé est vérifiée), ou `null` pour une adresse saisie. */
  const open = (addr: string, pc: PcView | null) => {
    setBusyId(pc?.id ?? addr);
    setError(null);
    setNote(null);
    myPcApi
      .connect(addr, pc?.paired ? pc.id : null)
      .then(
        (link) => {
          sound.play("open");
          resetCovers();
          if (link.paired) {
            setStep({ kind: "games", link });
            return;
          }
          setStep({ kind: "pair", link, code: null, waiting: false });
          // même compte iNetbox des deux côtés : appairé sans code ; sinon, code à comparer
          return myPcApi
            .pairAccount()
            .catch(() => null)
            .then((auto) => {
              if (auto) {
                sound.play("success");
                setStep({ kind: "games", link: auto });
                return;
              }
              return myPcApi.pairBegin().then(
                (code) => setStep({ kind: "pair", link, code, waiting: false }),
                (e) => {
                  setStep({ kind: "list" });
                  setError(errText(e));
                },
              );
            });
        },
        (e) => setError(errText(e)),
      )
      .finally(() => setBusyId(null));
  };

  const confirm = (same: boolean) => {
    if (step.kind !== "pair") return;
    const link = step.link;
    if (!step.code) {
      // fermé pendant la préparation du code : on se déconnecte simplement
      void myPcApi.disconnect().catch(() => undefined);
      setStep({ kind: "list" });
      return;
    }
    setStep({ ...step, waiting: true });
    myPcApi.pairConfirm(same).then(
      (l) => {
        sound.play("success");
        setStep({ kind: "games", link: l });
      },
      (e) => {
        setStep({ kind: "list" });
        setError(same ? errText(e) : tr(`Appairage annulé avec ${link.name}.`));
      },
    );
  };

  /** Réveil : le PC met en général 10 à 40 s à revenir ; on le cherche pendant une minute. */
  const wake = (pc: PcView) => {
    setBusyId(pc.id);
    setError(null);
    myPcApi
      .wake(pc.id)
      .then(
        () => {
          setWaking(pc.id);
          setNote(tr(`Signal de réveil envoyé à ${pc.name}. Recherche dans quelques secondes…`));
          const started = Date.now();
          const look = () =>
            void search(true).then((list) => {
              if (list?.some((p) => p.id === pc.id && p.online)) {
                setWaking(null);
                setNote(tr(`${pc.name} est allumé.`));
              } else if (Date.now() - started < 60_000) window.setTimeout(look, 4000);
              else {
                setWaking(null);
                setNote(tr(`${pc.name} ne répond pas. Le réveil à distance doit être autorisé dans le BIOS et la carte réseau du PC.`));
              }
            });
          window.setTimeout(look, 4000);
        },
        (e) => setError(errText(e)),
      )
      .finally(() => setBusyId(null));
  };

  if (step.kind === "games") {
    return (
      <PcGames
        link={step.link}
        onBack={() => {
          void myPcApi.disconnect().catch(() => undefined);
          setStep({ kind: "list" });
        }}
      />
    );
  }

  return (
    <Group title="Mes PC" icon="play" note="Vos PC de la maison qui ont activé « Jouer depuis mes autres appareils ». Les jeux tournent sur le PC ; cet appareil affiche l'image et envoie vos commandes.">
      <div className="flex flex-col gap-1.5 py-3">
        {pcs === null && <p className="text-[0.86rem] font-semibold text-ink-soft">Recherche de vos PC…</p>}
        {pcs?.length === 0 && <p className="text-[0.86rem] font-semibold text-ink-soft">Aucun PC trouvé sur ce réseau. Vérifiez qu'iBox y est ouvert et que l'option est activée.</p>}
        {pcs?.map((pc) => (
          <div key={pc.id} className="flex items-center gap-3 rounded-xl bg-cream-deep/60 py-2 pr-2 pl-4">
            <span className={`size-2.5 shrink-0 rounded-full ${pc.online ? "bg-mint-deep" : waking === pc.id ? "animate-pulse bg-[#F5A524]" : "bg-ink/25"}`} />
            <div className="min-w-0 flex-1">
              <p data-no-i18n className="truncate text-[0.98rem] font-bold text-ink">
                {pc.name}
              </p>
              <p className="text-[0.78rem] font-semibold text-ink-faint">
                {pc.online ? (pc.paired ? "Allumé · appairé" : "Allumé · pas encore appairé") : waking === pc.id ? "Réveil en cours…" : "Éteint ou en veille"}
              </p>
            </div>
            {pc.online && pc.addr ? (
              <Button variant="primary" icon={pc.paired ? "play" : "key"} disabled={busyId !== null} onClick={() => open(pc.addr!, pc)}>
                {busyId === pc.id ? "Connexion…" : pc.paired ? "Ouvrir" : "Appairer"}
              </Button>
            ) : pc.canWake ? (
              <Button icon="power" disabled={busyId !== null || waking === pc.id} onClick={() => wake(pc)}>
                Réveiller
              </Button>
            ) : null}
            {pc.paired && !pc.online && (
              <Button variant="ghost" icon="trash" aria-label={tr(`Oublier ${pc.name}`)} onClick={() => void myPcApi.forget(pc.id).then(() => search(), () => undefined)}>
                Oublier
              </Button>
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 py-3">
        <Button icon="search" disabled={searching} onClick={() => void search()}>
          {searching ? "Recherche…" : "Chercher mes PC"}
        </Button>
        <input
          data-focusable
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          placeholder={tr("Adresse IP du PC")}
          aria-label={tr("Adresse IP du PC")}
          className="ibox-focusable h-10 w-[11rem] rounded-full bg-cream-deep px-4 text-[0.88rem] font-semibold text-ink outline-none"
          onKeyDown={(e) => {
            if (e.key === "Enter" && manual.trim()) open(manual.trim(), null);
          }}
        />
        <Button variant="ghost" icon="plus" disabled={!manual.trim() || busyId !== null} onClick={() => open(manual.trim(), null)}>
          Ajouter
        </Button>
      </div>
      {note && <p className="pb-2 text-[0.84rem] font-semibold text-ink-soft">{note}</p>}
      {error && <p className="pb-2 text-[0.84rem] font-semibold text-[#B4232C]">{error}</p>}
      {step.kind === "pair" && <PairDialog name={step.link.name} code={step.code} waiting={step.waiting} onAnswer={confirm} />}
    </Group>
  );
}

/** Appareil : le code à comparer avec celui affiché sur le PC. */
function PairDialog({ name, code, waiting, onAnswer }: { name: string; code: string | null; waiting: boolean; onAnswer: (same: boolean) => void }) {
  return (
    <Modal title={tr(`Appairer avec ${name}`)} onClose={() => onAnswer(false)} width="30rem">
      {!code ? (
        <p className="text-[0.95rem] font-semibold text-ink-soft">Préparation du code…</p>
      ) : (
        <>
          <p className="text-[0.95rem] font-semibold text-ink-soft">Le même code doit s'afficher sur le PC. Comparez-les :</p>
          <p data-no-i18n className="my-5 text-center font-mono text-[2.6rem] font-extrabold tracking-[0.18em] text-ink">
            {code}
          </p>
          {waiting ? (
            <p className="text-center text-[0.9rem] font-bold text-ink-soft">Acceptez maintenant sur le PC…</p>
          ) : (
            <div className="flex justify-center gap-2.5">
              <Button variant="primary" icon="check" autoFocusScreen onClick={() => onAnswer(true)}>
                Le code est le même
              </Button>
              <Button icon="close" onClick={() => onAnswer(false)}>
                Il est différent
              </Button>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

/** Les jeux du PC, prêts à lancer. */
function PcGames({ link, onBack }: { link: LinkView; onBack: () => void }) {
  const [games, setGames] = useState<PcGame[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [starting, setStarting] = useState<number | "desktop" | null>(null);
  const load = useCallback(() => {
    setError(null);
    myPcApi.games().then(setGames, (e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (games ?? [])
      .filter((g) => !q || g.title.toLowerCase().includes(q))
      .sort((a, b) => (b.lastPlayed ?? "").localeCompare(a.lastPlayed ?? "") || Number(b.favorite) - Number(a.favorite) || a.title.localeCompare(b.title))
      .slice(0, 120);
  }, [games, query]);
  const start = (id: number | null) => {
    if (starting !== null) return;
    setStarting(id ?? "desktop");
    setError(null);
    sound.play("launch");
    playOnPc(id)
      .catch((e) => setError(errText(e)))
      .finally(() => setStarting(null));
  };
  const total = games?.length ?? 0;
  return (
    <Group title={tr(`Jeux de ${link.name}`)} icon="shelf" note={games ? (total > 1 ? tr(`${total} jeux sur ce PC`) : total === 1 ? "1 jeu sur ce PC" : undefined) : undefined}>
      <div className="flex flex-wrap items-center gap-2 py-3">
        <Button variant="ghost" icon="back" onClick={onBack}>
          Mes PC
        </Button>
        <input
          data-focusable
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr("Chercher un jeu")}
          aria-label={tr("Chercher un jeu")}
          className="ibox-focusable h-10 min-w-0 flex-1 rounded-full bg-cream-deep px-4 text-[0.88rem] font-semibold text-ink outline-none"
        />
        <Button icon="grid" disabled={starting !== null} onClick={() => start(null)}>
          {starting === "desktop" ? "Ouverture…" : "Bureau du PC"}
        </Button>
      </div>
      {error && (
        <div className="flex items-center gap-3 pb-2">
          <p className="min-w-0 flex-1 text-[0.84rem] font-semibold text-[#B4232C]">{error}</p>
          {!games && (
            <Button icon="reset" onClick={load}>
              Réessayer
            </Button>
          )}
        </div>
      )}
      {!games && !error && <p className="py-3 text-[0.88rem] font-semibold text-ink-soft">Lecture de la bibliothèque du PC…</p>}
      {games && games.length === 0 && <p className="py-3 text-[0.88rem] font-semibold text-ink-soft">Aucun jeu dans la bibliothèque de ce PC.</p>}
      {games && games.length > 0 && list.length === 0 && <p className="py-3 text-[0.88rem] font-semibold text-ink-soft">Aucun jeu ne correspond.</p>}
      <div data-nav-group="mypc-games" className="grid grid-cols-[repeat(auto-fill,minmax(6.4rem,1fr))] gap-3 py-3">
        {list.map((g) => (
          <PcGameTile key={g.id} game={g} busy={starting === g.id} disabled={starting !== null} onPlay={() => start(g.id)} />
        ))}
      </div>
      {games && list.length === 120 && <p className="pb-3 text-[0.78rem] font-semibold text-ink-faint">Cherchez un jeu pour voir les autres.</p>}
    </Group>
  );
}

function PcGameTile({ game, busy, disabled, onPlay }: { game: PcGame; busy: boolean; disabled: boolean; onPlay: () => void }) {
  const cover = useMyPc((s) => s.covers[game.id]);
  const ref = useRef<HTMLButtonElement>(null);
  const platform = getPlatform(game.platform);
  // jaquette demandée quand la tuile approche de l'écran, abandonnée si elle en sort avant
  useEffect(() => {
    const el = ref.current;
    if (!el || !game.hasCover || cover !== undefined) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) wantCover(game.id);
        else dropCover(game.id);
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [game.id, game.hasCover, cover]);
  return (
    <button
      ref={ref}
      data-focusable
      disabled={disabled}
      onClick={onPlay}
      aria-label={game.title}
      title={game.title}
      className="ibox-focusable ibox-lift group relative flex aspect-[2/3] flex-col overflow-hidden rounded-lg bg-cream-deep text-left [--ring-radius:var(--radius-md)] disabled:cursor-default"
      // sans jaquette : la couleur de sa console, le titre lisible au centre
      style={cover ? undefined : { background: platform ? `linear-gradient(160deg, ${platform.theme.primary}, ${platform.theme.deep})` : undefined }}
    >
      {cover ? (
        <img src={cover} alt="" draggable={false} className="h-full w-full object-cover" />
      ) : (
        <span data-no-i18n className={`flex h-full w-full items-center justify-center p-2.5 text-center text-[0.82rem] leading-tight font-extrabold ${platform ? "text-[#F4F4F6] [text-shadow:0_1px_3px_rgba(0,0,0,0.45)]" : "text-ink"}`}>
          {game.title}
        </span>
      )}
      <span data-no-i18n className="absolute top-1.5 left-1.5 rounded-full bg-black/55 px-1.5 py-0.5 text-[0.62rem] font-bold text-[#F4F4F6]">
        {platform?.shortName ?? game.platform}
      </span>
      {game.favorite && (
        <span aria-hidden className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-black/55 text-[#FFD45C]">
          <Icon name="star" size="0.7rem" />
        </span>
      )}
      {busy && (
        <span className="absolute inset-0 grid place-items-center bg-black/55 text-[0.8rem] font-bold text-[#F4F4F6]">
          <span>Lancement…</span>
        </span>
      )}
    </button>
  );
}
