/**
 * Qui change de rangée (de console) sur une étagère : docs/design/touches-manette.md, schéma §55.
 *
 * - `arrows` (bibliothèque) : Haut et Bas changent de rangée, puis quittent l'étagère au bout ;
 *   les gâchettes (Page préc. / suiv.) sautent de huit boîtiers.
 * - `triggers` (case Ma collection de l'accueil, étagère du haut de la Thor) : l'étagère est une case
 *   parmi d'autres, Haut et Bas la quittent toujours ; LT et RT changent de rangée.
 */
export type ShelfRows = "arrows" | "triggers";

export function shelfRows(o: { steer?: boolean; bare?: boolean }): ShelfRows {
  return o.steer || o.bare ? "triggers" : "arrows";
}

export type ShelfMove = "rowPrev" | "rowNext" | "leaveUp" | "leaveDown" | "jumpBack" | "jumpForward";

/** Ce que fait une touche verticale ou une gâchette ; `null` : une autre touche. */
export function shelfMove(key: string, rows: ShelfRows): ShelfMove | null {
  const free = rows === "triggers";
  switch (key) {
    case "ArrowUp":
      return free ? "leaveUp" : "rowPrev";
    case "ArrowDown":
      return free ? "leaveDown" : "rowNext";
    case "PageUp":
      return free ? "rowPrev" : "jumpBack";
    case "PageDown":
      return free ? "rowNext" : "jumpForward";
    default:
      return null;
  }
}
