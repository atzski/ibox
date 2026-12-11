/**
 * Panneaux de la barre du haut ouverts à la manette sans y monter (docs/design/touches-manette.md) :
 * Start maintenu → Notifications, Select maintenu → Amis. La touche de la barre écoute ; un écran sans
 * barre ne répond pas et l'appel rend `false` (son « limite »).
 */
export type BarPanel = "friends" | "notifications";

const EVENT = "ibox:bar-panel";

type Detail = { panel: BarPanel; main: boolean };

/** Demande d'ouvrir (ou de refermer) un panneau ; `main` : rien d'autre n'est ouvert par-dessus. */
export function requestBarPanel(panel: BarPanel, main: boolean): boolean {
  const ev = new CustomEvent<Detail>(EVENT, { detail: { panel, main }, cancelable: true });
  return !window.dispatchEvent(ev);
}

/**
 * Branche une touche de la barre : `open()` dit si son panneau est ouvert, `toggle()` fait ce que
 * ferait un clic. Ouvert, il se referme toujours ; fermé, il ne s'ouvre que sur l'écran principal.
 */
export function listenBarPanel(panel: BarPanel, button: () => HTMLElement | null, open: () => boolean, toggle: () => void): () => void {
  const on = (e: Event) => {
    const { detail } = e as CustomEvent<Detail>;
    if (e.defaultPrevented || detail.panel !== panel) return;
    const el = button();
    // touche absente ou cachée (barre repliée hors de l'écran, autre écran)
    if (!el || !el.isConnected || el.getClientRects().length === 0) return;
    if (!open() && !detail.main) return;
    e.preventDefault();
    toggle();
  };
  window.addEventListener(EVENT, on);
  return () => window.removeEventListener(EVENT, on);
}
