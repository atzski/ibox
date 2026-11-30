import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/sound", () => ({ sound: { play: () => undefined } }));

const { input } = await import("./InputController");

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
