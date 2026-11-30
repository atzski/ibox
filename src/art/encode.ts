/**
 * Encode un canevas d'image personnelle (avatar) en gardant sa transparence : WebP (compact,
 * avec alpha) ; PNG si le moteur n'encode pas le WebP (WebKitGTK). Le JPEG remplaçait le fond
 * transparent d'un sprite par du noir : seulement en dernier recours, si rien d'autre ne tient
 * dans `max` caractères (limite du profil iNetbox).
 */
export function encodeImage(canvas: HTMLCanvasElement, quality: number, max = Infinity): string {
  for (const q of [quality, 0.75, 0.55]) {
    const webp = canvas.toDataURL("image/webp", q);
    if (!webp.startsWith("data:image/webp")) break;
    if (webp.length <= max) return webp;
  }
  const png = canvas.toDataURL("image/png");
  return png.length <= max ? png : canvas.toDataURL("image/jpeg", quality);
}
