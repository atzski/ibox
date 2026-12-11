import { afterEach, describe, expect, it, vi } from "vitest";
import type { Game } from "@/domain/types";
import type { CaseSpec } from "./cases/caseSpecs";
import { flyJacket, registerJacket, useJacketStage, type StageJacket } from "./jacketStage";
import { flightPending, holdFlightHost, landFlight, returnFlightPending, startFlight, STALE_MS, useFlight } from "./handoff";

const game = (title: string) => ({ id: "g1", platformId: "gc", title }) as unknown as Game;

describe("jaquettes de l'accueil", () => {
  it("un jeu relu garde son boîtier : même entrée, jamais retirée ni comptée hors écran", () => {
    const el = {} as HTMLElement;
    const seen: string[] = [];
    const off = useJacketStage.subscribe((s) => seen.push(`${s.jackets.map((j) => j.key).join()}/${s.onScreen}`));
    const h = registerJacket({ game: game("A"), el, host: null, setLive: () => undefined });
    const [entry] = useJacketStage.getState().jackets;
    seen.length = 0;

    const relu = game("A");
    h.update(relu);
    h.update(relu);
    const now = useJacketStage.getState();
    expect(now.jackets).toHaveLength(1);
    expect(now.jackets[0]).toBe(entry);
    expect(now.jackets[0].game).toBe(relu);
    // une seule mise à jour (le même objet ne redessine rien), et la scène n'a jamais été vide
    expect(seen).toEqual([`${entry.key}/1`]);

    h.release();
    off();
    expect(useJacketStage.getState().jackets).toHaveLength(0);
  });
});

describe("ouvrir un jeu depuis sa jaquette, puis revenir", () => {
  const pose = { cx: 100, cy: 100, h: 200, yaw: 0, pitch: 0 };
  const spec = { height: 1.9, width: 1.4 } as unknown as CaseSpec;
  // `requestAnimationFrame` (atterrissage) n'existe pas sous Node
  globalThis.requestAnimationFrame ??= ((cb: FrameRequestCallback) => setTimeout(() => cb(0), 0)) as unknown as typeof requestAnimationFrame;
  const posed = () => {
    const h = registerJacket({ game: game("A"), el: {} as HTMLElement, host: null, setLive: () => undefined });
    const j = useJacketStage.getState().jackets.at(-1) as StageJacket;
    j.pose = pose;
    j.spec = spec;
    return h;
  };
  afterEach(() => {
    useFlight.setState({ game: null, spec: null, from: null, to: null, landed: false, back: false, at: 0 });
    vi.restoreAllMocks();
  });

  it("écran du bas (pas de couche de vol) : aucun vol ne part, la case garde sa jaquette", () => {
    const h = posed();
    expect(flyJacket("g1")).toBe(false);
    // la scène ne cache le boîtier que pendant un vol : il reste visible, à l'aller comme au retour
    expect(flightPending("g1")).toBe(false);
    expect(useJacketStage.getState().jackets).toHaveLength(1);
    h.release();
  });

  it("écran du haut ou seul : aller, atterrissage, retour, et la case est toujours là", () => {
    const off = holdFlightHost();
    const h = posed();
    expect(flyJacket("g1")).toBe(true);
    expect(flightPending("g1")).toBe(true);
    landFlight(); // la fiche reprend le boîtier
    expect(flightPending("g1")).toBe(false);
    // retour : le boîtier revient se poser dans sa case, puis elle le montre de nouveau
    expect(startFlight(game("A"), spec, pose, true)).toBe(true);
    expect(returnFlightPending("g1")).toBe(true);
    landFlight();
    expect(returnFlightPending("g1")).toBe(false);
    expect(flightPending("g1")).toBe(false);
    expect(useJacketStage.getState().jackets).toHaveLength(1);
    h.release();
    off();
  });

  it("un vol jamais posé n'est plus en cours après quelques secondes : la jaquette revient", () => {
    const off = holdFlightHost();
    const h = posed();
    const t0 = performance.now();
    const now = vi.spyOn(performance, "now").mockReturnValue(t0);
    expect(flyJacket("g1")).toBe(true);
    expect(flightPending("g1")).toBe(true);
    now.mockReturnValue(t0 + STALE_MS + 1);
    expect(flightPending("g1")).toBe(false);
    h.release();
    off();
  });
});
