import type { Game } from "@/domain/types";
import type { OptionItem } from "@/input/options";
import { useLibrary } from "@/services/library";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";

/** Option Favori d'un jeu (menu Y) : l'état est relu à l'ouverture du menu. */
export function favoriteOption(game: Game): OptionItem {
  const favorite = useSettings.getState().favorites.includes(game.id);
  return {
    id: "favorite",
    label: favorite ? "Retirer des favoris" : "Ajouter aux favoris",
    icon: "star",
    run: () => {
      sound.play(favorite ? "unfavorite" : "favorite");
      void useLibrary.getState().toggleFavorite(game);
    },
  };
}
