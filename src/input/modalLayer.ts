/**
 * Couche modale commune (assistant, choix du profil, centre de contrôle, personnalisation,
 * amis, notifications, fenêtres) :
 * - la racine de navigation la plus haute est la seule atteignable : l'interface principale
 *   (`[data-nav-main]`) devient `inert` tant qu'une couche est ouverte par-dessus ;
 * - Tab et Maj+Tab tournent dans la couche, sans jamais en sortir ;
 * - à la fermeture, `InputController.syncLayers` rend le focus à l'élément choisi avant.
 *
 * Les couches elles-mêmes portent `role="dialog"`, `aria-modal="true"` et un nom
 * (`aria-labelledby` ou `aria-label`).
 */

/** Marque posée par la couche : `inert` retiré seulement s'il vient d'elle. */
const MARK = "data-inert-by-layer";

/** Pose ou retire `inert` sur l'interface principale selon la racine active. */
export function syncMainInert(top: HTMLElement | null): void {
  const main = document.querySelector<HTMLElement>("[data-nav-main]");
  if (!main) return;
  const covered = !!top && top !== main && !main.contains(top);
  // seulement si l'état change : une écriture identique relancerait l'observateur des couches
  if (covered && !main.hasAttribute("inert")) {
    main.setAttribute("inert", "");
    main.setAttribute(MARK, "");
  } else if (!covered && main.hasAttribute(MARK)) {
    main.removeAttribute("inert");
    main.removeAttribute(MARK);
  }
}

const TABBABLE = [
  "a[href]",
  "button",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "[tabindex]",
  "[contenteditable=true]",
  "[data-focusable]",
].join(",");

/** Éléments atteignables au Tab dans la couche, dans l'ordre du document. */
export function tabStops(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) => {
    if ((el as HTMLButtonElement).disabled) return false;
    if (el.tabIndex < 0) return false;
    if (el.closest("[hidden],[inert],[aria-hidden='true']")) return false;
    // affiché (ni lui ni un parent en `display: none` ou `visibility: hidden`)
    if (typeof el.checkVisibility === "function" && !el.checkVisibility({ visibilityProperty: true })) return false;
    return true;
  });
}

/** Prochain arrêt du Tab dans la couche, en boucle ; le premier (ou le dernier) si le focus est dehors. */
export function nextTabStop(root: HTMLElement, active: Element | null, back: boolean): HTMLElement | null {
  const stops = tabStops(root);
  if (!stops.length) return null;
  const i = active ? stops.indexOf(active as HTMLElement) : -1;
  if (i < 0) return back ? stops[stops.length - 1] : stops[0];
  return stops[(i + (back ? stops.length - 1 : 1)) % stops.length];
}

/**
 * Tab dans une couche par-dessus l'interface : le focus reste dedans.
 * Renvoie vrai si la touche a été prise en charge.
 */
export function trapTab(root: HTMLElement | null, e: Pick<KeyboardEvent, "key" | "shiftKey" | "preventDefault">): boolean {
  if (e.key !== "Tab" || !root || root.hasAttribute("data-nav-main")) return false;
  const next = nextTabStop(root, document.activeElement, e.shiftKey);
  e.preventDefault();
  next?.focus();
  return true;
}
