/**
 * Onglet Consoles d'iBox Android (docs/ANDROID.md §46) : deux colonnes, les marques puis les
 * consoles de la marque choisie. Règles pures, partagées par l'écran du haut (deux écrans : la
 * croix arrive en haut et pilote les colonnes du bas) et par la page d'un seul écran.
 *
 * - colonne des marques : haut / bas changent de marque, droite ou A entrent dans ses consoles ;
 * - colonne des consoles : haut / bas changent de console, gauche ou B reviennent aux marques ;
 * - chaque marque retient sa dernière console (on revient là où on était) ;
 * - une rangée « directe » (iBox Platforms) n'a pas de colonne : A l'ouvre, droite ne fait rien.
 */

/** Une rangée de la colonne des marques et ce qu'elle contient. */
export interface ConsoleRow<T> {
  /** Nom de la marque (sert aussi de clé à la console retenue). */
  name: string;
  items: T[];
  /** Rangée sans seconde colonne (iBox Platforms) : son seul élément s'ouvre directement. */
  direct?: boolean;
}

export type ConsoleColumn = "brands" | "consoles";

export interface ConsolePlace {
  column: ConsoleColumn;
  /** Rangée choisie dans la colonne des marques. */
  brand: number;
  /** Console retenue pour chaque marque (par son nom). */
  picks: Record<string, number>;
}

export const START_PLACE: ConsolePlace = { column: "brands", brand: 0, picks: {} };

const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));

/** Rangée choisie (bornée). */
export function brandIndex<T>(rows: ConsoleRow<T>[], place: ConsolePlace): number {
  return clamp(place.brand, rows.length - 1);
}

/** Console retenue dans une rangée (bornée). */
export function pickIndex<T>(rows: ConsoleRow<T>[], place: ConsolePlace, brand = brandIndex(rows, place)): number {
  const row = rows[brand];
  if (!row) return 0;
  return clamp(place.picks[row.name] ?? 0, row.items.length - 1);
}

/** Élément montré : la console choisie, ou le seul élément d'une rangée directe. */
export function currentItem<T>(rows: ConsoleRow<T>[], place: ConsolePlace): T | undefined {
  const row = rows[brandIndex(rows, place)];
  return row?.items[pickIndex(rows, place)];
}

/** Ce que montre l'écran du logo : une marque (colonne des marques), une console, ou rien. */
export function shown<T>(rows: ConsoleRow<T>[], place: ConsolePlace): { kind: "brand"; row: ConsoleRow<T> } | { kind: "item"; item: T; row: ConsoleRow<T> } | null {
  const row = rows[brandIndex(rows, place)];
  if (!row) return null;
  const item = row.items[pickIndex(rows, place)];
  if (row.direct && item !== undefined) return { kind: "item", item, row };
  if (place.column === "brands") return { kind: "brand", row };
  return item === undefined ? { kind: "brand", row } : { kind: "item", item, row };
}

export type ConsoleKey = "up" | "down" | "left" | "right" | "accept" | "back";

/**
 * Résultat d'une touche :
 * - `move` : nouvelle place (son de déplacement) ;
 * - `open` : ouvrir l'élément montré (console : ses jeux ; rangée directe : sa page) ;
 * - `limit` : rien à faire (bord, son de butée) ;
 * - `pass` : la touche n'est pas pour les colonnes (B dans la colonne des marques : retour habituel).
 */
export type ConsoleStep =
  | { type: "move"; place: ConsolePlace; sound: "move" | "enter" | "back" }
  | { type: "open" }
  | { type: "limit" }
  | { type: "pass" };

/** Colonnes de la grille des consoles, partout (deux écrans comme un seul). */
export const CONSOLE_GRID_COLS = 3;

/**
 * `cols` : les consoles forment une grille (docs/design/consoles-cases.md) ; gauche et droite
 * vont de case en case, haut et bas d'une rangée à l'autre, gauche sur la première colonne revient
 * aux marques. Avec `cols` = 1, une simple liste.
 */
export function stepConsoles<T>(rows: ConsoleRow<T>[], place: ConsolePlace, key: ConsoleKey, cols = 1): ConsoleStep {
  if (!rows.length) return key === "back" ? { type: "pass" } : { type: "limit" };
  const brand = brandIndex(rows, place);
  const row = rows[brand];
  const at = { ...place, brand };
  if (place.column === "brands" || row.direct) {
    switch (key) {
      case "up":
      case "down": {
        const next = brand + (key === "up" ? -1 : 1);
        if (next < 0 || next >= rows.length) return { type: "limit" };
        return { type: "move", place: { ...at, column: "brands", brand: next }, sound: "move" };
      }
      case "right":
      case "accept":
        if (row.direct) return key === "accept" && row.items.length ? { type: "open" } : { type: "limit" };
        if (!row.items.length) return { type: "limit" };
        return { type: "move", place: { ...at, column: "consoles" }, sound: "enter" };
      case "left":
        return { type: "limit" };
      case "back":
        return { type: "pass" };
    }
  }
  const pick = pickIndex(rows, at);
  const width = Math.max(1, cols);
  const col = pick % width;
  const to = (next: number): ConsoleStep => ({ type: "move", place: { ...at, picks: { ...at.picks, [row.name]: next } }, sound: "move" });
  const last = row.items.length - 1;
  switch (key) {
    case "up":
      return pick - width >= 0 ? to(pick - width) : { type: "limit" };
    case "down": {
      if (pick + width <= last) return to(pick + width);
      // rangée du bas incomplète : on descend sur sa dernière case
      const rowStart = pick - col;
      return rowStart + width <= last ? to(last) : { type: "limit" };
    }
    case "left":
      if (col > 0) return to(pick - 1);
      return { type: "move", place: { ...at, column: "brands" }, sound: "back" };
    case "back":
      return { type: "move", place: { ...at, column: "brands" }, sound: "back" };
    case "right":
      return col < width - 1 && pick < last ? to(pick + 1) : { type: "limit" };
    case "accept":
      return { type: "open" };
  }
}

/** Place d'un élément (toucher, retour d'une page) : sa rangée, et sa colonne si elle en a une. */
export function placeOf<T>(rows: ConsoleRow<T>[], place: ConsolePlace, match: (item: T) => boolean): ConsolePlace | null {
  for (let b = 0; b < rows.length; b++) {
    const i = rows[b].items.findIndex(match);
    if (i < 0) continue;
    return { column: rows[b].direct ? "brands" : "consoles", brand: b, picks: { ...place.picks, [rows[b].name]: i } };
  }
  return null;
}

/** Place sur une rangée de la colonne des marques (toucher d'une marque). */
export function placeOnBrand<T>(rows: ConsoleRow<T>[], place: ConsolePlace, brand: number): ConsolePlace {
  return { ...place, column: "brands", brand: clamp(brand, rows.length - 1) };
}

/** Nom de la marque dans la colonne : PC et Android, seuls de leur fabricant, vont dans « Autres ». */
export function brandLabel(manufacturer: string): string {
  return manufacturer === "Windows" || manufacturer === "Google" || !manufacturer ? "Autres" : manufacturer;
}
