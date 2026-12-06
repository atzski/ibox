/**
 * Allure commune des notifications (cartes en bas à droite, centre de notifications) : verre sombre
 * teinté, dégradé du haut (`top`) vers le bas (`bottom`), contour blanc épais. Planches :
 * `docs/design/notifications/phase1-cartes.html`, `phase2-centre.html`.
 */
export const NOTICE_TONE = {
  info: { top: "#3C95E6", bottom: "#1B3F86" },
  ok: { top: "#35B57A", bottom: "#145440" },
  warn: { top: "#EF6A55", bottom: "#8E2338" },
} as const;
/** succès : or, comme le badge */
export const ACHIEVEMENT = { top: "#F2B53A", bottom: "#93500C" };
/** notification d'iBox sans ton */
export const NOTICE_DEFAULT = { top: "#F0A93A", bottom: "#8C4A10" };

/** verre teinté : dégradé un peu transparent (le flou d'arrière-plan prend dans la fenêtre d'iBox) */
export const glass = (c: { top: string; bottom: string }, alpha = [90, 94]) =>
  `linear-gradient(170deg, color-mix(in srgb, ${c.top} ${alpha[0]}%, transparent), color-mix(in srgb, ${c.bottom} ${alpha[1]}%, transparent))`;

/** contour blanc épais, halo blanc doux, ombre portée */
export const RIM = "0 0 0 3px rgba(255,255,255,0.96), 0 0 0 4.5px rgba(255,255,255,0.28), 0 0 18px 2px rgba(255,255,255,0.22), 0 20px 36px -18px rgba(10,14,30,0.75)";
