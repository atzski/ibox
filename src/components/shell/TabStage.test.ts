import { describe, expect, it } from "vitest";
import { tabDirection } from "./TabStage";

describe("tabDirection", () => {
  it("glisse dans l'ordre des onglets", () => {
    expect(tabDirection("home", "consoles")).toBe(1);
    expect(tabDirection("home", "achievements")).toBe(1);
    expect(tabDirection("achievements", "community")).toBe(-1);
    expect(tabDirection("consoles", "home")).toBe(-1);
  });
});
