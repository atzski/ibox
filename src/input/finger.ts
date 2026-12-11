/**
 * Le doigt est-il l'entrée du moment ? Vrai seulement si le dernier appui était tactile et que ni
 * le clavier ni la manette n'ont repris la main depuis (touche pressée, ou html[data-input] passé
 * à « keyboard »). Sert aux aides « Touchez… » : jamais montrées à la manette, au clavier ni à la souris.
 */
let lastTouch = false;

export function notePointer(pointerType: string) {
  lastTouch = pointerType === "touch";
}
export function noteKey() {
  lastTouch = false;
}

if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", (e) => notePointer(e.pointerType), { capture: true, passive: true });
  window.addEventListener("keydown", noteKey, { capture: true, passive: true });
}

export function fingerInput(): boolean {
  if (!lastTouch) return false;
  return typeof document === "undefined" || document.documentElement.dataset.input !== "keyboard";
}
