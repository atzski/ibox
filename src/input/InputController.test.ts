import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/sound", () => ({ sound: { play: () => undefined } }));

const { input } = await import("./InputController");
const options = await import("./options");

// racine principale seule à l'écran (pas de DOM sous Node : juste ce que lit `isMainRoot`)
const main = { hasAttribute: (name: string) => name === "data-nav-main" };
beforeEach(() => {
  vi.stubGlobal("document", { querySelectorAll: () => [main] });
});
afterEach(() => vi.unstubAllGlobals());

describe("pile du Retour", () => {
  it("le dernier gestionnaire enregistré répond d'abord", () => {
    const calls: string[] = [];
    const offScreen = input.onBack(() => (calls.push("écran"), true));
    const offDialog = input.onBack(() => (calls.push("fenêtre"), true));
    input.dispatch("back");
    offDialog();
    input.dispatch("back");
    offScreen();
    expect(calls).toEqual(["fenêtre", "écran"]);
  });

  it("un gestionnaire qui ne traite pas le Retour le laisse au suivant", () => {
    const calls: string[] = [];
    const a = input.onBack(() => (calls.push("a"), true));
    const b = input.onBack(() => (calls.push("b"), false));
    input.dispatch("back");
    a();
    b();
    expect(calls).toEqual(["b", "a"]);
  });

  it("réenregistré après une fenêtre, un gestionnaire passe au-dessus d'elle (d'où useBack)", () => {
    // ce que faisait la personnalisation de l'accueil à chaque rendu : le Retour de la fenêtre
    // « Ajouter » fermait toute la personnalisation
    const calls: string[] = [];
    let offEditor = input.onBack(() => (calls.push("personnalisation"), true));
    const offDialog = input.onBack(() => (calls.push("Ajouter"), "quiet"));
    offEditor();
    offEditor = input.onBack(() => (calls.push("personnalisation"), true));
    input.dispatch("back");
    offEditor();
    offDialog();
    expect(calls).toEqual(["personnalisation"]);
  });
});

describe("pile des onglets (LB / RB)", () => {
  it("retirer le dernier rend la main au précédent", () => {
    const calls: string[] = [];
    const offHome = input.onTab(() => void calls.push("accueil"));
    const offOther = input.onTab(() => void calls.push("autre"));
    input.dispatch("tabNext");
    offOther();
    input.dispatch("tabNext");
    offHome();
    expect(input.dispatch("tabNext")).toBe(false);
    expect(calls).toEqual(["autre", "accueil"]);
  });

  it("retirer un gestionnaire qui n'est plus le dernier ne coupe pas celui du dessus", () => {
    const calls: string[] = [];
    const offOld = input.onTab(() => void calls.push("ancien"));
    const offNew = input.onTab(() => void calls.push("nouveau"));
    offOld();
    input.dispatch("tabPrev");
    offNew();
    expect(calls).toEqual(["nouveau"]);
  });
});

describe("Y : options de l'écran (docs/design/touches-manette.md)", () => {
  it("ouvre le menu avec les options de l'écran quand l'élément choisi ne l'a pas pris", () => {
    vi.stubGlobal("HTMLElement", class {});
    const off = options.registerScreenOptions(() => [{ id: "view", label: "Voir en grille", run: () => undefined }]);
    expect(input.dispatch("options")).toBe(true);
    expect(options.useOptions.getState().open?.items.map((o) => o.id)).toEqual(["view"]);
    off();
    options.closeOptions();
  });

  it("sans option : la touche est prise (butée), aucun menu", () => {
    vi.stubGlobal("HTMLElement", class {});
    expect(input.dispatch("options")).toBe(true);
    expect(options.useOptions.getState().open).toBeNull();
  });
});

describe("Accueil (B maintenu, bouton central)", () => {
  it("revient à l'onglet Accueil quand on est déjà sur l'écran d'accueil", async () => {
    const { useHomeTab } = await import("@/app/homeTab");
    useHomeTab.setState({ tab: "community", customizing: false });
    expect(input.dispatch("home")).toBe(true);
    expect(useHomeTab.getState().tab).toBe("home");
  });

  it("ferme l'écran ouvert et rend l'onglet Accueil", async () => {
    const { useHomeTab } = await import("@/app/homeTab");
    const { useNav } = await import("@/app/navigation");
    useHomeTab.setState({ tab: "consoles" });
    useNav.setState({ stack: [{ name: "home" }, { name: "library", platformId: "all" }] });
    input.dispatch("home");
    expect(useNav.getState().stack).toEqual([{ name: "home" }]);
    expect(useHomeTab.getState().tab).toBe("home");
  });
});

describe("Amis et Notifications (Select / Start maintenus, F2 / F3)", () => {
  it("demande le panneau à la barre ; sans barre, la touche est prise (butée)", async () => {
    const bar = await import("./barPanels");
    const asked: string[] = [];
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    target.addEventListener("ibox:bar-panel", (e) => {
      asked.push((e as CustomEvent<{ panel: string; main: boolean }>).detail.panel);
      e.preventDefault();
    });
    expect(input.dispatch("friends")).toBe(true);
    expect(input.dispatch("notifications")).toBe(true);
    expect(asked).toEqual(["friends", "notifications"]);
    // sans écouteur : personne ne répond
    vi.stubGlobal("window", new EventTarget());
    expect(bar.requestBarPanel("friends", true)).toBe(false);
    expect(input.dispatch("friends")).toBe(true);
  });
});
