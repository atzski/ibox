/**
 * Émulateurs du jeu en ligne au-delà de RetroArch, Dolphin et PPSSPP (`docs/online-multiplayer/EMULATEURS.md`) :
 * nom affiché, consoles portées, ce qu'il faut avoir de pareil que l'hôte et le geste qui reste dans l'émulateur.
 * Le natif (`src-tauri/src/netplay/engines.rs`) fait foi pour la vérification ; ici, seulement l'affichage.
 */
import type { Engine } from "@/services/netplay/types";
import { usePlatform } from "@/services/platform";

/** Nom d'affichage de chaque émulateur (noms propres, pas traduits). */
export const ENGINE_NAME: Record<Engine, string> = {
  retroarch: "RetroArch",
  dolphin: "Dolphin",
  ppsspp: "PPSSPP",
  flycast: "Flycast",
  xemu: "xemu",
  azahar: "Azahar",
  eden: "Eden",
  melonds: "melonDS",
};

export function engineName(engine: Engine | null | undefined): string {
  return ENGINE_NAME[engine ?? "retroarch"];
}

/** Émulateurs ajoutés par ce chantier : profil d'émulateur iBox → consoles jouées en ligne. */
export const EXTRA_ENGINES: Record<string, { engine: Engine; platforms: readonly string[] }> = {
  flycast: { engine: "flycast", platforms: ["dreamcast", "arcade"] },
  xemu: { engine: "xemu", platforms: ["xbox"] },
  azahar: { engine: "azahar", platforms: ["3ds"] },
  eden: { engine: "eden", platforms: ["switch"] },
  melonds: { engine: "melonds", platforms: ["ds"] },
};

/** Émulateur ajouté qui porte ce jeu, d'après le profil choisi pour sa console ; `null` sinon. */
export function extraEngine(profileId: string | null | undefined, platformId: string): Engine | null {
  const e = profileId ? EXTRA_ENGINES[profileId] : undefined;
  return e && e.platforms.includes(platformId) ? e.engine : null;
}

/** La partie passe par iNetbox (tunnel ou réseau local virtuel) plutôt que par le netplay de RetroArch. */
export function viaInetbox(engine: Engine | null | undefined): boolean {
  return !!engine && engine !== "retroarch";
}

/** Le salon est un réseau local virtuel (chaque console voit les autres comme sur un même réseau). */
export function isLan(view: { engine?: Engine; lan?: boolean }): boolean {
  return !!view.lan || view.engine === "xemu";
}

/** Ce que chaque joueur doit avoir de pareil que l'hôte, en courtes étiquettes (affichées dans Salons). */
export function requirements(engine: Engine | null | undefined): string[] {
  switch (engine ?? "retroarch") {
    case "retroarch":
      return ["Même ROM", "Même cœur"];
    case "dolphin":
      return ["Même version de Dolphin", "Même ROM"];
    case "ppsspp":
      return ["Même série de PPSSPP", "Même jeu"];
    case "flycast":
      return ["Même version de Flycast", "Même ROM", "2 joueurs"];
    case "xemu":
      return ["Même jeu", "Mode System Link"];
    case "azahar":
      return ["Même jeu", "Azahar récent"];
    case "eden":
      return ["Même jeu", "Expérimental"];
    case "melonds":
      return ["Même ROM", "Même version de melonDS", "Expérimental"];
    default:
      return [];
  }
}

/**
 * Le geste qui reste dans l'émulateur une fois le jeu lancé ; `null` quand il n'y a rien à faire (Flycast se connecte
 * seul). `port` : port local de la salle Azahar ou Eden, montré par la vue du salon.
 */
export function engineGuide(engine: Engine, role: "host" | "guest", port: number | null | undefined): string | null {
  switch (engine) {
    case "xemu":
      return "Dans le jeu, choisissez le mode System Link (réseau local) : les consoles des autres joueurs du salon y apparaissent. Rien à régler dans xemu.";
    case "azahar":
    case "eden": {
      const where = engine === "azahar" ? "Azahar" : "Eden";
      // Android : préférences de l'émulateur privées, rien n'est prérempli (docs/ANDROID.md §40.6)
      if (port && usePlatform.getState().android && role === "host") return `Dans Azahar, pendant la partie : menu › Multijoueur › Créer une salle, port ${port} (laissez-le), sans mot de passe, puis « Créer ». Ensuite, le mode sans fil local du jeu.`;
      if (port && usePlatform.getState().android) return `Dans ${where}, pendant la partie : menu › Multijoueur › Rejoindre une salle, adresse 127.0.0.1, port ${port}, puis « Rejoindre ». Ensuite, le mode sans fil local du jeu.`;
      return port
        ? `Dans ${where} : Multijoueur › Connexion directe, adresse 127.0.0.1, port ${port} (déjà rempli), puis « Connecter ». Ensuite, le mode sans fil local du jeu.`
        : `Dans ${where} : Multijoueur › Connexion directe, adresse 127.0.0.1 (déjà remplie), puis « Connecter ». Ensuite, le mode sans fil local du jeu.`;
    }
    case "melonds":
      return role === "host"
        ? "Dans melonDS : Multijoueur › Héberger une partie LAN, puis le mode sans fil du jeu."
        : "Dans melonDS : Multijoueur › Rejoindre une partie LAN, adresse 127.0.0.1, puis le mode sans fil du jeu.";
    default:
      return null;
  }
}
