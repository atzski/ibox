/**
 * L1 / R1 dans la bibliothèque : la console voisine, dans l'ordre des pastilles (« Toutes les
 * consoles » d'abord), en boucle (docs/design/touches-manette.md §3). La vue (grille, étagère) est
 * passée au menu Y.
 */
export function neighborPlatform(order: readonly string[], current: string, delta: -1 | 1): string | null {
  const list = ["all", ...order.filter((id) => id !== "all")];
  if (list.length < 2) return null;
  const at = list.indexOf(current);
  if (at < 0) return list[delta > 0 ? 0 : list.length - 1];
  return list[(at + delta + list.length) % list.length];
}
