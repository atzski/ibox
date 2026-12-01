import type { WebGLRenderer } from "three";

/**
 * Réglages communs des rendus 3D. En production, Three.js ne relit pas le
 * journal de compilation de chaque shader : cette lecture forçait le
 * navigateur à finir la compilation sur-le-champ (≈ 140 ms de gel à
 * l'ouverture d'une fiche) au lieu de la mener en parallèle.
 */
export function tuneRenderer(gl: WebGLRenderer, scene = "3d"): void {
  gl.debug.checkShaderErrors = import.meta.env.DEV;
  watchContextLoss(gl.domElement, scene);
}

/**
 * Contexte WebGL perdu (pilote réinitialisé, mémoire graphique reprise par le système, onglet
 * GPU tué) : Three.js ne sait pas tout recharger, la scène est remontée ou laisse sa place à la
 * vue 2D (`services/render3d.ts`). Chaque canevas 3D d'iBox passe par `tuneRenderer`.
 */
export function watchContextLoss(canvas: HTMLCanvasElement, scene = "3d"): void {
  if (canvas.dataset.lossWatch) return;
  canvas.dataset.lossWatch = scene;
  canvas.addEventListener(
    "webglcontextlost",
    (e) => {
      // sans `preventDefault`, le navigateur ne rendrait jamais le contexte
      e.preventDefault();
      // Canevas retiré de la page : c'est React Three Fiber qui libère son contexte au démontage
      // (`forceContextLoss` : fiche fermée, réglage passé en jaquettes), pas une panne. Comptée,
      // cette libération coupait la 3D à la deuxième fiche fermée (1.0.29).
      if (!canvas.isConnected) return;
      // un canevas sans contexte s'affiche en rectangle opaque (noir sous WebView2) jusqu'à ce que
      // la scène soit recréée (~2 s) : sur l'accueil, il recouvrait toutes les cases (1.0.45)
      if (canvas.style) canvas.style.visibility = "hidden";
      // trace pour comprendre la cause : quelle scène, quelle taille, combien de canevas 3D vivants
      const live = typeof document === "undefined" ? 0 : document.querySelectorAll("canvas[data-loss-watch]").length;
      void import("@/services/crashLog").then((m) =>
        m.logUiError(`webgl-lost:${scene}`, new Error(`${canvas.width}x${canvas.height} (dpr ${window.devicePixelRatio}), ${live} canevas 3D`)),
      );
      void import("@/services/render3d").then((m) => m.reportContextLost());
    },
    { once: true },
  );
}

/**
 * Position d'un canevas à l'écran, relue au plus toutes les `every` images :
 * `getBoundingClientRect` à chaque image force un recalcul de mise en page.
 */
export function cachedRect(every = 8) {
  let rect: DOMRect | null = null;
  let n = 0;
  return (el: HTMLElement): DOMRect => {
    if (!rect || n++ % every === 0) rect = el.getBoundingClientRect();
    return rect;
  };
}
