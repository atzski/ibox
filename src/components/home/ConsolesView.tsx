import { ConsolesPage } from "@/components/consoles/ConsolesPage";

/**
 * Onglet Consoles de l'accueil, le même sur Windows, le Steam Deck et Android : la colonne des
 * marques, les consoles en cases presque carrées et la carte du logo, sur le fond de l'accueil
 * (docs/design/consoles-cases.md). Sur la Thor à deux écrans, la grille est en bas et la carte en
 * haut (`SplitConsoles`, `BottomConsoles`).
 */
export function ConsolesView() {
  return <ConsolesPage />;
}
