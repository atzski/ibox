/**
 * Mémoire du focus, commune à toutes les racines de navigation (`data-nav-root`).
 *
 * - Chaque racine retient son dernier élément choisi (`remember`) : quand une fenêtre se ferme,
 *   le focus revient sur l'élément qui l'avait ouverte, et l'appui suivant part de lui.
 * - Un écran quitté retient son élément par une clé (`focusKey`) et sa place à l'écran
 *   (`placeOf`) : au retour, l'écran remonté retrouve le même élément au même endroit.
 *
 * Aucune dépendance vers la navigation ou les écrans : `navigation.ts` et `InputController.ts`
 * s'en servent tous les deux.
 */

/** Dernier élément choisi de chaque racine de navigation. */
const byRoot = new WeakMap<HTMLElement, HTMLElement>();

/** Racines de navigation encore actives : une fenêtre qui se retire n'en est plus une. */
export const ROOT_SELECTOR = "[data-nav-root]:not([inert])";

export function rootOf(el: Element | null): HTMLElement | null {
  return el?.closest<HTMLElement>("[data-nav-root]") ?? null;
}

/** Retient `el` comme dernier élément choisi de sa racine. */
export function remember(el: HTMLElement): void {
  const root = rootOf(el);
  if (root && el.matches("[data-focusable]")) byRoot.set(root, el);
}

/** Dernier élément choisi de `root`, s'il est encore dans la page. */
export function rememberedIn(root: HTMLElement | null): HTMLElement | null {
  if (!root) return null;
  const el = byRoot.get(root);
  return el && el.isConnected && root.contains(el) ? el : null;
}

/** Écran principal (sous les fenêtres) : l'élément choisi, même quand une fenêtre est ouverte par-dessus. */
export function mainFocus(): HTMLElement | null {
  const main = document.querySelector<HTMLElement>("[data-nav-main]");
  if (!main) return null;
  const active = document.activeElement as HTMLElement | null;
  if (active && active !== document.body && main.contains(active) && active.matches("[data-focusable]")) return active;
  return rememberedIn(main);
}

/** Portée qui identifie un élément sans `data-focus-id` : sa case, son groupe… */
const SCOPE = "[data-focus-id],[data-tile-box],[data-nav-group]";

function scopeKey(scope: HTMLElement | null): string {
  if (!scope) return "root";
  if (scope.dataset.focusId) return `f=${scope.dataset.focusId}`;
  if (scope.dataset.tileBox) return `t=${scope.dataset.tileBox}`;
  return `g=${scope.dataset.navGroup}`;
}

function scopeSelector(key: string): string | null {
  const [kind, value] = [key.slice(0, 2), key.slice(2)];
  if (kind === "f=") return `[data-focus-id="${CSS.escape(value)}"]`;
  if (kind === "t=") return `[data-tile-box="${CSS.escape(value)}"]`;
  if (kind === "g=") return `[data-nav-group="${CSS.escape(value)}"]`;
  return null;
}

/**
 * Clé stable d'un élément, qui le retrouve après un nouveau montage de l'écran : son
 * `data-focus-id`, sinon sa portée (case de l'accueil, groupe) et son rang dans cette portée.
 */
export function focusKey(el: HTMLElement): string {
  if (el.dataset.focusId) return el.dataset.focusId;
  const root = rootOf(el);
  const scope = el.parentElement?.closest<HTMLElement>(SCOPE) ?? null;
  const within = scope && root?.contains(scope) ? scope : null;
  const list = Array.from((within ?? root ?? document.body).querySelectorAll<HTMLElement>("[data-focusable]"));
  return `@${scopeKey(within)}#${list.indexOf(el)}`;
}

/** Élément d'une racine désigné par `focusKey` (null s'il n'est pas, ou plus, dans la page). */
export function findByKey(root: HTMLElement, key: string): HTMLElement | null {
  if (!key.startsWith("@")) return root.querySelector<HTMLElement>(`[data-focus-id="${CSS.escape(key)}"]`);
  const at = key.lastIndexOf("#");
  const scope = key.slice(1, at);
  const index = Number(key.slice(at + 1));
  const selector = scope === "root" ? null : scopeSelector(scope);
  const box = selector ? root.querySelector<HTMLElement>(selector) : root;
  if (!box || !(index >= 0)) return null;
  return box.querySelectorAll<HTMLElement>("[data-focusable]")[index] ?? null;
}

const scrolls = (n: HTMLElement, axis: "x" | "y") => {
  const style = getComputedStyle(n);
  return axis === "y"
    ? /(auto|scroll)/.test(style.overflowY) && n.scrollHeight > n.clientHeight + 1
    : /(auto|scroll)/.test(style.overflowX) && n.scrollWidth > n.clientWidth + 1;
};

/** Conteneur qui défile autour de `el` sur cet axe (jusqu'à sa racine de navigation). */
export function scrollParent(el: HTMLElement, axis: "x" | "y"): HTMLElement | null {
  const stop = rootOf(el);
  for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
    if (scrolls(n, axis)) return n;
    if (n === stop) break;
  }
  return null;
}

/** Position de `el` dans le contenu de `box` (sans les transformations des animations en cours). */
function offsetIn(el: HTMLElement, box: HTMLElement): { x: number; y: number } {
  // décalages de mise en page jusqu'au dernier parent de positionnement dans `box` (l'élément
  // choisi est soulevé, agrandi : sa transformation ne doit pas compter)
  let x = 0;
  let y = 0;
  let n: HTMLElement = el;
  for (;;) {
    const parent = n.offsetParent as HTMLElement | null;
    if (parent === box) return { x: x + n.offsetLeft, y: y + n.offsetTop };
    if (!parent || !box.contains(parent)) break;
    x += n.offsetLeft;
    y += n.offsetTop;
    n = parent;
  }
  // `box` n'est pas un parent de positionnement : le reste de l'écart est mesuré à l'écran
  const a = n.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  return { x: x + a.left - b.left + box.scrollLeft, y: y + a.top - b.top + box.scrollTop };
}

/** Place d'un élément à l'écran : sa distance au bord de ses conteneurs qui défilent. */
export interface FocusPlace {
  key: string;
  /** distance au haut du conteneur vertical (absent : rien ne défilait) */
  y?: number;
  /** distance au bord gauche du conteneur horizontal (rangée, carrousel) */
  x?: number;
}

export function placeOf(el: HTMLElement): FocusPlace {
  const place: FocusPlace = { key: focusKey(el) };
  const v = scrollParent(el, "y");
  if (v) place.y = offsetIn(el, v).y - v.scrollTop;
  const h = scrollParent(el, "x");
  if (h) place.x = offsetIn(el, h).x - h.scrollLeft;
  return place;
}

/**
 * Remet les conteneurs de `el` comme dans `place`. Renvoie faux si un conteneur n'a pas encore
 * assez de contenu pour revenir à sa place (un écran qui finit de se monter) : réessayer.
 */
export function restorePlace(el: HTMLElement, place: FocusPlace): boolean {
  let done = true;
  const settle = (axis: "x" | "y", want: number | undefined) => {
    if (want === undefined) return;
    const box = scrollParent(el, axis);
    if (!box) return;
    const target = Math.max(0, offsetIn(el, box)[axis] - want);
    if (axis === "y") box.scrollTop = target;
    else box.scrollLeft = target;
    const got = axis === "y" ? box.scrollTop : box.scrollLeft;
    if (Math.abs(got - target) > 2) done = false;
  };
  settle("y", place.y);
  settle("x", place.x);
  return done;
}
