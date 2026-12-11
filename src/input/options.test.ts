import { afterEach, describe, expect, it } from "vitest";
import { closeOptions, mergeOptions, openOptions, registerScreenOptions, screenOptions, useOptions, type OptionItem } from "./options";

const item = (id: string): OptionItem => ({ id, label: id, run: () => undefined });
const anchor = {} as HTMLElement;
afterEach(() => closeOptions());

describe("menu Y (options de l'élément, docs/design/touches-manette.md)", () => {
  it("met les options de l'élément avant celles de l'écran, sans doublon", () => {
    expect(mergeOptions([item("favorite"), item("view")], [item("view"), item("draw")]).map((o) => o.id)).toEqual(["favorite", "view", "draw"]);
  });

  it("l'écran inscrit en dernier a la main ; le retirer rend la main au précédent", () => {
    const offA = registerScreenOptions(() => [item("a")]);
    const offB = registerScreenOptions(() => [item("b")]);
    expect(screenOptions().map((o) => o.id)).toEqual(["b"]);
    offB();
    expect(screenOptions().map((o) => o.id)).toEqual(["a"]);
    offA();
    expect(screenOptions()).toEqual([]);
  });

  it("ne s'ouvre pas sans rien à proposer, s'ouvre avec les options de l'écran seules", () => {
    expect(openOptions(anchor, "Options")).toBe(false);
    expect(useOptions.getState().open).toBeNull();
    const off = registerScreenOptions(() => [item("view")]);
    expect(openOptions(anchor, "Options")).toBe(true);
    expect(useOptions.getState().open?.items.map((o) => o.id)).toEqual(["view"]);
    off();
  });

  it("jamais sans élément contre lequel se poser", () => {
    expect(openOptions(null, "Options", [item("favorite")])).toBe(false);
  });
});
