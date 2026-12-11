import { afterEach, describe, expect, it, vi } from "vitest";
import { fingerInput, noteKey, notePointer } from "./finger";

afterEach(() => vi.unstubAllGlobals());

describe("fingerInput : aides montrées au doigt seulement", () => {
  it("rien avant le premier appui", () => {
    expect(fingerInput()).toBe(false);
  });
  it("vrai après un toucher, faux après la souris", () => {
    notePointer("touch");
    expect(fingerInput()).toBe(true);
    notePointer("mouse");
    expect(fingerInput()).toBe(false);
  });
  it("une touche du clavier ou de la manette reprend la main", () => {
    notePointer("touch");
    noteKey();
    expect(fingerInput()).toBe(false);
    notePointer("touch");
    vi.stubGlobal("document", { documentElement: { dataset: { input: "keyboard" } } });
    expect(fingerInput()).toBe(false);
    vi.stubGlobal("document", { documentElement: { dataset: { input: "pointer" } } });
    expect(fingerInput()).toBe(true);
  });
});
