import { describe, expect, it } from "vitest";
import { shelfMove, shelfRows } from "./shelfKeys";

describe("touches verticales de l'étagère (schéma §55)", () => {
  it("bibliothèque : Haut et Bas changent de rangée, les gâchettes sautent", () => {
    const rows = shelfRows({});
    expect(rows).toBe("arrows");
    expect(shelfMove("ArrowUp", rows)).toBe("rowPrev");
    expect(shelfMove("ArrowDown", rows)).toBe("rowNext");
    expect(shelfMove("PageUp", rows)).toBe("jumpBack");
    expect(shelfMove("PageDown", rows)).toBe("jumpForward");
  });

  it("case Ma collection et étagère du haut de la Thor : Haut et Bas quittent, LT et RT changent de console", () => {
    for (const rows of [shelfRows({ steer: true }), shelfRows({ bare: true })]) {
      expect(rows).toBe("triggers");
      expect(shelfMove("ArrowUp", rows)).toBe("leaveUp");
      expect(shelfMove("ArrowDown", rows)).toBe("leaveDown");
      expect(shelfMove("PageUp", rows)).toBe("rowPrev");
      expect(shelfMove("PageDown", rows)).toBe("rowNext");
    }
  });

  it("Gauche, Droite et les autres touches ne sont pas des changements de rangée", () => {
    for (const k of ["ArrowLeft", "ArrowRight", "Enter", "f"]) {
      expect(shelfMove(k, "triggers")).toBeNull();
      expect(shelfMove(k, "arrows")).toBeNull();
    }
  });
});
