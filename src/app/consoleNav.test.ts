import { describe, expect, it } from "vitest";
import { brandLabel, currentItem, placeOf, placeOnBrand, shown, START_PLACE, stepConsoles, type ConsolePlace, type ConsoleRow } from "./consoleNav";

const rows: ConsoleRow<string>[] = [
  { name: "Nintendo", items: ["switch", "wii", "gc"] },
  { name: "Sony", items: ["ps2", "psp"] },
  { name: "iBox Platforms", items: ["platforms"], direct: true },
];

const move = (place: ConsolePlace, key: Parameters<typeof stepConsoles>[2]) => {
  const step = stepConsoles(rows, place, key);
  if (step.type !== "move") throw new Error(`attendu move, reçu ${step.type}`);
  return step.place;
};

describe("colonnes de l'onglet Consoles", () => {
  it("haut / bas changent de marque, avec une butée aux bords", () => {
    expect(stepConsoles(rows, START_PLACE, "up").type).toBe("limit");
    const sony = move(START_PLACE, "down");
    expect(sony.brand).toBe(1);
    expect(shown(rows, sony)).toEqual({ kind: "brand", row: rows[1] });
  });

  it("droite ou A entrent dans les consoles, gauche ou B en ressortent", () => {
    const inside = move(START_PLACE, "right");
    expect(inside.column).toBe("consoles");
    expect(move(START_PLACE, "accept").column).toBe("consoles");
    expect(move(inside, "left").column).toBe("brands");
    expect(move(inside, "back").column).toBe("brands");
    expect(stepConsoles(rows, inside, "right").type).toBe("limit");
  });

  it("A sur une console l'ouvre ; B dans les marques laisse le retour habituel", () => {
    const inside = move(START_PLACE, "right");
    expect(stepConsoles(rows, inside, "accept").type).toBe("open");
    expect(stepConsoles(rows, START_PLACE, "back").type).toBe("pass");
  });

  it("chaque marque retient sa console", () => {
    let p = move(START_PLACE, "right");
    p = move(p, "down");
    p = move(p, "down");
    expect(currentItem(rows, p)).toBe("gc");
    expect(stepConsoles(rows, p, "down").type).toBe("limit");
    p = move(move(p, "left"), "down");
    expect(currentItem(rows, p)).toBe("ps2");
    p = move(p, "up");
    expect(currentItem(rows, p)).toBe("gc");
  });

  it("iBox Platforms : pas de seconde colonne, A l'ouvre", () => {
    const last = move(move(START_PLACE, "down"), "down");
    expect(shown(rows, last)).toEqual({ kind: "item", item: "platforms", row: rows[2] });
    expect(stepConsoles(rows, last, "right").type).toBe("limit");
    expect(stepConsoles(rows, last, "accept").type).toBe("open");
  });

  it("un toucher place la croix sur la console ou la marque", () => {
    const p = placeOf(rows, START_PLACE, (x) => x === "psp");
    expect(p).toMatchObject({ column: "consoles", brand: 1 });
    expect(currentItem(rows, p!)).toBe("psp");
    expect(placeOf(rows, START_PLACE, (x) => x === "platforms")?.column).toBe("brands");
    expect(placeOnBrand(rows, p!, 9).brand).toBe(2);
  });

  it("le PC et Android vont dans « Autres »", () => {
    expect(brandLabel("Windows")).toBe("Autres");
    expect(brandLabel("Google")).toBe("Autres");
    expect(brandLabel("Sega")).toBe("Sega");
  });
});

describe("grille des consoles (cases presque carrées)", () => {
  const grid: ConsoleRow<number>[] = [{ name: "Nintendo", items: [0, 1, 2, 3, 4] }];
  const at = (pick: number): ConsolePlace => ({ column: "consoles", brand: 0, picks: { Nintendo: pick } });
  const go = (pick: number, key: Parameters<typeof stepConsoles>[2]) => {
    const step = stepConsoles(grid, at(pick), key, 3);
    return step.type === "move" ? (step.place.column === "brands" ? "marques" : step.place.picks.Nintendo) : step.type;
  };

  it("gauche et droite vont de case en case dans la rangée", () => {
    expect(go(0, "right")).toBe(1);
    expect(go(2, "right")).toBe("limit");
    expect(go(4, "right")).toBe("limit");
    expect(go(4, "left")).toBe(3);
  });

  it("gauche sur la première colonne revient aux marques", () => {
    expect(go(0, "left")).toBe("marques");
    expect(go(3, "left")).toBe("marques");
    expect(go(1, "back")).toBe("marques");
  });

  it("haut et bas changent de rangée ; la rangée du bas incomplète reçoit la dernière case", () => {
    expect(go(0, "down")).toBe(3);
    expect(go(2, "down")).toBe(4);
    expect(go(4, "down")).toBe("limit");
    expect(go(4, "up")).toBe(1);
    expect(go(1, "up")).toBe("limit");
  });
});
