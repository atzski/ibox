import { pickNext, type NavDirection } from "./spatial";
import { useCommands } from "./commands";
import { scrollerOf } from "./gamepad";
import { useNav } from "@/app/navigation";
import { backToHomeTab, useHomeTab } from "@/app/homeTab";
import { sound } from "@/services/sound";
import { isConsoleMode } from "@/services/interactionMode";
import { syncMainInert, trapTab } from "./modalLayer";
import { openOptions } from "./options";
import { requestBarPanel } from "./barPanels";
import { findByKey, remember, rememberedIn, restorePlace, ROOT_SELECTOR, type FocusPlace } from "./focusMemory";

/**
 * Actions abstraites. Le clavier et la manette produisent exactement les mêmes,
 * quel que soit le nom des boutons de chaque modèle.
 *  - `pagePrev` / `pageNext` : une page plus haut / plus bas (Page préc. / suiv., gâchettes)
 *  - `first` / `last` : début / fin de la liste (Début / Fin, clic des sticks)
 *  - `menu` : menu rapide (F1, Start) ; `search` : recherche (/, Select) ; `home` : accueil
 *  - `options` : options de l'écran (F, Y), quand l'élément choisi n'a pas pris la touche lui-même
 *  - `friends` / `notifications` : panneau Amis ou Notifications de la barre du haut (F2 / F3,
 *    Select / Start maintenus)
 */
export type InputAction =
  | NavDirection | "confirm" | "back" | "tabPrev" | "tabNext"
  | "pagePrev" | "pageNext" | "first" | "last" | "menu" | "search" | "home" | "options" | "friends" | "notifications";

/**
 * Conventions DOM (lisibles dans le JSX) :
 *  - `data-focusable`           : élément atteignable par la navigation spatiale
 *  - `data-autofocus`           : focus initial d'un écran
 *  - `data-nav-root`            : racine de l'écran actif
 *  - `data-nav-capture="x"|"xy"`: l'élément consomme lui-même ces directions
 *                                 (carrousel 3D, visionneuse de boîtier…)
 *  - `data-nav-group`           : mémorise le dernier élément focalisé du groupe
 *  - `data-nav-contain="up down"`: sur un groupe, directions qui n'en sortent pas (le focus reste)
 *  - `data-nav-left="sélecteur"` (ou right, up, down) : sur un groupe, où aller quand il n'a plus
 *                                 rien dans cette direction (page de réglages → rail des catégories)
 *  - `data-nav-chrome`          : habillage (barre du haut, bouton Fermer) ; jamais le focus
 *                                 initial tant que l'écran a autre chose à proposer
 *  - `data-autofocus="fallback"`: focus initial de secours, si le `data-autofocus` normal est absent
 *                                 ou désactivé
 */
/** `"quiet"` : action traitée, l'écran joue lui-même son propre son. */
type BackHandler = () => boolean | "quiet";
type TabHandler = (delta: -1 | 1) => void | "quiet";

const KEYMAP: Record<string, InputAction> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Escape: "back",
  Backspace: "back",
  q: "tabPrev",
  Q: "tabPrev",
  e: "tabNext",
  E: "tabNext",
  PageUp: "pagePrev",
  PageDown: "pageNext",
  Home: "first",
  End: "last",
  F1: "menu",
  "/": "search",
  f: "options",
  F: "options",
  BrowserHome: "home",
  F2: "friends",
  F3: "notifications",
  // Accueil au clavier (Début est pris par « début de la liste »)
  h: "home",
  H: "home",
};

/** Saut horizontal d'une page dans une rangée (étagères de l'accueil, consoles…). */
const ROW_PAGE = 6;

class InputControllerImpl {
  private backHandlers: BackHandler[] = [];
  private tabHandlers: TabHandler[] = [];
  /** Onglets d'une fenêtre (CustomizeSheet…) : actifs seulement quand cette fenêtre est au premier plan. */
  private windowTabs: { inside: () => HTMLElement | null; handler: TabHandler }[] = [];
  private groupMemory = new Map<string, HTMLElement>();

  /**
   * Le dernier gestionnaire enregistré est prioritaire (modales, sous-vues). Un composant doit
   * l'enregistrer une fois (`useBack`) : réenregistré à chaque rendu, il passait au-dessus des
   * fenêtres ouvertes après lui et leur volait le Retour.
   */
  onBack(handler: BackHandler): () => void {
    this.backHandlers.push(handler);
    return () => {
      this.backHandlers = this.backHandlers.filter((h) => h !== handler);
    };
  }

  /** Comme `onBack` : une pile, le dernier enregistré a la main ; le retirer rend la main au précédent. */
  onTab(handler: TabHandler): () => void {
    this.tabHandlers.push(handler);
    return () => {
      this.tabHandlers = this.tabHandlers.filter((h) => h !== handler);
    };
  }

  /** Onglets propres à une fenêtre : LB / RB (Q / E) les changent tant qu'elle est la racine active. */
  onWindowTab(inside: () => HTMLElement | null, handler: TabHandler): () => void {
    const entry = { inside, handler };
    this.windowTabs.push(entry);
    return () => {
      this.windowTabs = this.windowTabs.filter((e) => e !== entry);
    };
  }

  /**
   * Racine de navigation active : la dernière de la page. Une fenêtre qui se retire (animation de
   * sortie) est `inert` ou n'a plus `data-nav-root` : la manette revient aussitôt à ce qu'il y a dessous.
   */
  root(): HTMLElement | null {
    const roots = document.querySelectorAll<HTMLElement>(ROOT_SELECTOR);
    return roots[roots.length - 1] ?? null;
  }

  /** Élément à reprendre quand plus rien de l'écran actif n'a le focus : le dernier choisi. */
  private resume(items: HTMLElement[]): HTMLElement | null {
    const el = rememberedIn(this.root());
    return el && items.includes(el) ? el : null;
  }

  /** Racine active connue (fenêtres qui s'ouvrent ou se ferment). */
  private top: HTMLElement | null = null;

  /**
   * La racine active a changé. Fenêtre fermée (l'ancienne racine n'est plus là) : le focus revient
   * sur l'élément choisi avant elle, sans défilement ; la fenêtre qui s'ouvre place elle-même le sien.
   */
  private syncLayers(): void {
    const top = this.root();
    // une couche par-dessus : l'interface principale n'est plus atteignable (souris, Tab, lecteur d'écran)
    syncMainInert(top);
    const before = this.top;
    if (top === before) return;
    this.top = top;
    const closed = !!before && !(before.isConnected && before.matches(ROOT_SELECTOR));
    if (!closed || !top) return;
    const active = document.activeElement;
    if (active && active !== document.body && top.contains(active)) return;
    const el = rememberedIn(top);
    if (el && this.focusables().includes(el)) this.focus(el, { scroll: false });
  }

  focusables(): HTMLElement[] {
    const root = this.root();
    if (!root) return [];
    // `data-nav-inner` : un lien à l'intérieur d'un élément (nom d'artiste dans une ligne) ; il
    // garde l'activation (OK, Entrée) mais n'est pas une destination des flèches
    return Array.from(root.querySelectorAll<HTMLElement>("[data-focusable]:not([data-nav-inner])")).filter(
      // `inert` : écran qui s'efface sous un autre (étagère gardée sous la fiche)
      (el) => !(el as HTMLButtonElement).disabled && el.offsetParent !== null && el.getAttribute("aria-hidden") !== "true" && !el.closest("[inert]"),
    );
  }

  /** `scroll: false` : focus rendu à un élément déjà à sa place (fenêtre fermée, retour) ; rien ne défile. */
  focus(el: HTMLElement, opts: { sound?: boolean; instant?: boolean; scroll?: boolean } = {}): void {
    el.focus({ preventScroll: true });
    if (opts.scroll !== false) el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: opts.instant || document.documentElement.dataset.motion === "reduced" ? "instant" : "smooth" });
    const group = el.closest<HTMLElement>("[data-nav-group]")?.dataset.navGroup;
    if (group) this.groupMemory.set(group, el);
    remember(el);
    if (opts.sound) sound.play("move");
  }

  /**
   * Retour sur un écran : l'élément quitté (`place`), remis au même endroit de l'écran (défilement
   * vertical et rangée horizontale), sans glissement. Réessaie quelques images tant que l'écran
   * n'est pas monté ou pas assez long ; faute de le retrouver, focus initial.
   */
  restore(place: FocusPlace, tries = 40): void {
    const seq = ++this.initialSeq;
    const step = (left: number) => {
      if (seq !== this.initialSeq) return;
      const root = this.root();
      const el = root ? findByKey(root, place.key) : null;
      const usable = el && this.focusables().includes(el) ? el : null;
      if (usable) {
        const settled = restorePlace(usable, place);
        if (document.activeElement !== usable) this.focus(usable, { scroll: false });
        if (settled || left <= 0) return;
      } else if (left <= 0) {
        return this.focusInitial();
      }
      requestAnimationFrame(() => {
        // l'utilisateur a déjà bougé : on ne lui reprend pas la main
        const active = document.activeElement;
        if (usable && active !== usable && active !== document.body) return;
        step(left - 1);
      });
    };
    step(tries);
  }

  /**
   * Focus initial d'un écran : élément mémorisé, sinon `data-autofocus`, sinon le premier.
   * `top` (accueil) : l'écran repart en haut ; un élément mémorisé ou `data-autofocus` plus bas
   * que le premier écran est laissé pour le premier élément visible (sinon la page défilait
   * jusqu'à lui et l'accueil revenait au milieu).
   */
  focusInitial(preferId?: string, opts: { top?: boolean; avoid?: Element } = {}, tries = 30): void {
    const seq = ++this.initialSeq;
    // écran dont le contenu arrive juste après (profils de « Qui joue ? », liste chargée) : rien
    // n'était sélectionné ; on réessaie quelques images tant que rien ne l'est
    const retry = () => {
      if (tries <= 0) return;
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (seq === this.initialSeq && (!active || active === document.body)) this.focusInitial(preferId, opts, tries - 1);
      });
    };
    const root = this.root();
    if (!root) return retry();
    // seulement des éléments qu'on peut vraiment sélectionner : un bouton désactivé (« Reprendre »
    // d'un jeu qui ne se lance pas) refuse le focus et laissait l'écran sans rien de sélectionné
    const all = this.focusables();
    // `avoid` : le champ qu'on vient de quitter (Échap) ; le focus initial ne doit pas y retomber
    const usable = opts.avoid && all.length > 1 ? all.filter((e) => e !== opts.avoid) : all;
    const remembered = preferId ? usable.find((e) => e.dataset.focusId === preferId) ?? null : null;
    const auto = pickInitial(usable.map((e) => ({ autofocus: e.getAttribute("data-autofocus"), chrome: !!e.closest("[data-nav-chrome]") })));
    let el = remembered ?? (auto >= 0 ? usable[auto] : undefined);
    if (opts.top) {
      for (const s of root.querySelectorAll<HTMLElement>("*")) {
        if (s.scrollTop > 0) s.scrollTop = 0;
      }
      if (root.scrollTop > 0) root.scrollTop = 0;
      const firstScreen = (e: HTMLElement | null | undefined): e is HTMLElement => {
        if (!e || e.offsetParent === null) return false;
        const r = e.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= window.innerHeight;
      };
      el = [remembered, el, ...usable.filter((e) => !e.closest("[data-nav-chrome]")), ...usable].find(firstScreen) ?? el;
    }
    if (el) this.focus(el, { instant: true });
    if (document.activeElement !== el) retry();
  }

  /** Dernier `focusInitial` demandé : un essai suivant d'un appel plus ancien s'arrête. */
  private initialSeq = 0;

  /** L'écran principal est au premier plan (aucune fenêtre modale par-dessus). */
  isMainRoot(): boolean {
    return !!this.root()?.hasAttribute("data-nav-main");
  }

  dispatch(action: InputAction): boolean {
    switch (action) {
      case "menu": {
        const { menu, setMenu, control, setControl } = useCommands.getState();
        // mode Console : la touche Menu (≡) ouvre le centre de contrôle ; le menu rapide s'y trouve
        if (control) setControl(false);
        else if (isConsoleMode() && !menu) {
          if (!this.isMainRoot()) return false;
          setControl(true);
        } else if (menu) setMenu(false);
        else if (this.isMainRoot()) setMenu(true);
        else return false;
        return true;
      }
      case "search": {
        const { menu, search, setSearch } = useCommands.getState();
        if (search) setSearch(false);
        else if (menu || this.isMainRoot()) setSearch(true);
        else return false;
        return true;
      }
      case "home": {
        const commands = useCommands.getState();
        if (!commands.menu && !commands.control && !this.isMainRoot()) return false;
        commands.setMenu(false);
        commands.setControl(false);
        if (useNav.getState().stack.length > 1) {
          sound.play("home");
          useNav.getState().home();
          // l'accueil, c'est aussi son premier onglet
          if (useHomeTab.getState().tab !== "home") useHomeTab.getState().set("home");
        } else backToHomeTab();
        return true;
      }
      case "options": {
        // l'élément choisi (jaquette, case, étagère) ouvre lui-même ses options ; ici, celles de l'écran
        if (!this.isMainRoot()) return false;
        const active = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : this.root();
        if (openOptions(active, "Options")) return true;
        sound.play("limit");
        return true;
      }
      case "friends":
      case "notifications":
        // la touche de la barre s'en charge (son compris) ; sans barre à l'écran : butée
        if (!requestBarPanel(action, this.isMainRoot())) sound.play("limit");
        return true;
      case "pagePrev":
      case "pageNext":
        return this.page(action === "pagePrev" ? -1 : 1);
      case "first":
      case "last":
        return this.edge(action === "first" ? -1 : 1);
      case "back":
        for (let i = this.backHandlers.length - 1; i >= 0; i--) {
          const handled = this.backHandlers[i]();
          if (handled) {
            if (handled !== "quiet") sound.play("back");
            return true;
          }
        }
        return false;
      case "tabPrev":
      case "tabNext":
        // une fenêtre ouverte par-dessus garde la main : l'écran derrière ne change pas d'onglet
        if (!this.isMainRoot()) {
          // fenêtre au premier plan qui a ses propres onglets
          const root = this.root();
          const own = [...this.windowTabs].reverse().find((e) => { const el = e.inside(); return !!el && !!root && (root === el || root.contains(el) || el.contains(root)); });
          if (!own) return false;
          if (own.handler(action === "tabPrev" ? -1 : 1) !== "quiet") sound.play("tab");
          return true;
        }
        const tab = this.tabHandlers[this.tabHandlers.length - 1];
        if (!tab) return false;
        if (tab(action === "tabPrev" ? -1 : 1) !== "quiet") sound.play("tab");
        return true;
      case "confirm": {
        const el = document.activeElement as HTMLElement | null;
        if (el && el.matches("[data-focusable]")) {
          el.click();
          return true;
        }
        return false;
      }
      default:
        return this.move(action);
    }
  }

  move(dir: NavDirection): boolean {
    const items = this.focusables();
    if (items.length === 0) return false;
    let active = document.activeElement as HTMLElement | null;
    if (!active || !items.includes(active)) {
      // plus rien de sélectionné (fenêtre refermée, élément retiré) : l'appui part du dernier
      // élément choisi de l'écran, pas du haut de la page
      active = this.resume(items);
      if (!active) {
        this.focusInitial();
        return true;
      }
    }
    const others = items.filter((el) => el !== active);
    // D'abord dans le même groupe (une grille qui défile) : sinon un élément visible
    // ailleurs à l'écran « volerait » le déplacement vers une rangée hors champ.
    // Puis dans les groupes parents, du plus proche au plus large (une grille dans
    // une page de réglages : on reste dans la page avant de rejoindre le menu).
    let target: HTMLElement | null = null;
    /** Sortie déclarée empruntée : l'élément mémorisé du groupe d'arrivée doit la respecter. */
    let via: string | null = null;
    for (let g = active.closest<HTMLElement>("[data-nav-group]"); g && !target; g = g.parentElement?.closest<HTMLElement>("[data-nav-group]") ?? null) {
      const inGroup = others.filter((el) => g!.contains(el));
      const i = inGroup.length ? pickNext(toRect(active), inGroup.map(toRect), dir) : -1;
      if (i >= 0) {
        target = inGroup[i];
        break;
      }
      // rien dans le groupe : sa sortie déclarée dans cette direction, sinon il retient le focus
      const exit = g.getAttribute(`data-nav-${dir}`);
      const linked = exit ? others.find((el) => el.matches(exit)) : undefined;
      if (linked) {
        target = linked;
        via = exit;
        break;
      }
      if ((g.dataset.navContain ?? "").split(" ").includes(dir)) return false;
    }
    if (!target) {
      const idx = pickNext(toRect(active), others.map(toRect), dir, { overlapFirst: true });
      if (idx < 0) return false;
      target = others[idx];
    }
    // En entrant dans un groupe, on retrouve l'élément mémorisé
    const group = target.closest<HTMLElement>("[data-nav-group]")?.dataset.navGroup;
    const activeGroup = active.closest<HTMLElement>("[data-nav-group]")?.dataset.navGroup;
    if (group && group !== activeGroup) {
      const remembered = this.groupMemory.get(group);
      // (catégorie changée avec LB / RB depuis la page : le rail mémorisait encore l'ancienne)
      if (remembered && remembered.isConnected && items.includes(remembered) && (!via || remembered.matches(via))) target = remembered;
    }
    this.focus(target, { sound: true });
    return true;
  }

  /** Éléments du même groupe que l'élément actif (la liste qu'on parcourt). */
  private pool(active: HTMLElement, items: HTMLElement[]): HTMLElement[] {
    const group = active.closest<HTMLElement>("[data-nav-group]");
    return group ? items.filter((el) => group.contains(el)) : items;
  }

  /**
   * Défilement rapide : saute d'une page dans la liste (même colonne si c'est une
   * grille) ; dans une rangée horizontale, saute plusieurs éléments d'un coup.
   */
  page(sign: -1 | 1): boolean {
    const items = this.focusables();
    let active = document.activeElement as HTMLElement | null;
    if (!active || !items.includes(active)) {
      if (!items.length) return false;
      active = this.resume(items);
      if (!active) {
        this.focusInitial();
        return true;
      }
    }
    const pool = this.pool(active, items);
    const a = toRect(active);
    const acx = a.x + a.w / 2;
    const acy = a.y + a.h / 2;
    const center = (el: HTMLElement) => {
      const r = toRect(el);
      return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    };
    const ahead = pool.filter((el) => el !== active && (sign > 0 ? center(el).y > acy + a.h * 0.4 : center(el).y < acy - a.h * 0.4));
    let target: HTMLElement | undefined;
    if (ahead.length) {
      const scroller = scrollerOf(active);
      const pageH = Math.max(160, (scroller?.clientHeight ?? window.innerHeight) * 0.8);
      const ty = acy + sign * pageH;
      let best = Infinity;
      for (const el of ahead) {
        const c = center(el);
        // ne dépasse pas la page visée si une rangée plus proche existe ; reste dans la colonne
        const overshoot = sign > 0 ? Math.max(0, c.y - ty) : Math.max(0, ty - c.y);
        const score = Math.abs(c.y - ty) + overshoot + Math.abs(c.x - acx) * 0.6;
        if (score < best) {
          best = score;
          target = el;
        }
      }
    } else {
      const sameRow = pool.every((el) => {
        const r = toRect(el);
        return r.y < a.y + a.h && r.y + r.h > a.y;
      });
      const i = pool.indexOf(active);
      const j = sameRow ? Math.max(0, Math.min(pool.length - 1, i + sign * ROW_PAGE)) : sign > 0 ? pool.length - 1 : 0;
      target = pool[j];
    }
    // déjà au bout de la liste
    if (!target || target === active) return true;
    this.focus(target, { sound: true });
    return true;
  }

  /** Début / fin de la liste. */
  edge(sign: -1 | 1): boolean {
    const items = this.focusables();
    const focused = document.activeElement as HTMLElement | null;
    if (!items.length) return false;
    const active = focused && items.includes(focused) ? focused : this.resume(items);
    const pool = active && items.includes(active) ? this.pool(active, items) : items;
    const target = sign < 0 ? pool[0] : pool[pool.length - 1];
    if (!target || target === active) return true;
    this.focus(target, { sound: true });
    return true;
  }

  /** Branche le clavier. Renvoie la fonction de nettoyage. */
  attachKeyboard(): () => void {
    const html = document.documentElement;
    html.dataset.input = "pointer";

    const onKey = (e: KeyboardEvent) => {
      // déjà traitée par un élément (étagère 3D, clavier virtuel…)
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA");

      if (e.key === "Tab" || e.key.startsWith("Arrow")) html.dataset.input = "keyboard";
      // Tab ne quitte jamais la couche ouverte (assistant, fenêtre, panneau)
      if (trapTab(this.root(), e)) return;

      const action = KEYMAP[e.key];
      if (!action) return;

      // touches venues de la manette (non « fiables ») : pas de saisie possible, on navigue normalement
      if (typing && e.isTrusted) {
        // Dans un champ texte : seules ↑ ↓ et Échap quittent le champ
        if (action === "back" && e.key === "Escape") {
          target!.blur();
          this.focusInitial(undefined, { avoid: target! });
          e.preventDefault();
          return;
        }
        if (action !== "up" && action !== "down") return;
      }

      // Les éléments « capturants » gèrent eux-mêmes certaines directions
      const capture = target?.closest<HTMLElement>("[data-nav-capture]")?.dataset.navCapture ?? "";
      if ((action === "left" || action === "right") && capture.includes("x")) return;
      if ((action === "up" || action === "down") && capture.includes("y")) return;

      if (this.dispatch(action)) {
        e.preventDefault();
        html.dataset.input = "keyboard";
      }
    };

    const onPointer = () => {
      if (html.dataset.input !== "pointer") html.dataset.input = "pointer";
    };

    // tout élément choisi (clavier, manette, souris) devient le dernier choisi de sa racine
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement) remember(e.target);
    };
    // fenêtres qui s'ouvrent et se ferment : vérifié une image au plus après le changement
    let layerFrame = 0;
    const layers = new MutationObserver(() => {
      if (layerFrame) return;
      layerFrame = requestAnimationFrame(() => {
        layerFrame = 0;
        this.syncLayers();
      });
    });
    this.top = this.root();
    syncMainInert(this.top);
    layers.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-nav-root", "inert"] });

    window.addEventListener("keydown", onKey);
    window.addEventListener("focusin", onFocusIn);
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("pointerdown", onPointer, { passive: true });
    return () => {
      layers.disconnect();
      cancelAnimationFrame(layerFrame);
      window.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("pointerdown", onPointer);
    };
  }
}

/**
 * Focus initial parmi les éléments sélectionnables d'un écran (dans l'ordre du DOM) :
 * `data-autofocus`, sinon `data-autofocus="fallback"`, sinon le premier qui n'est pas de
 * l'habillage (barre du haut, bouton Fermer), sinon le premier. Renvoie -1 si la liste est vide.
 */
export function pickInitial(items: { autofocus: string | null; chrome: boolean }[]): number {
  const tries: ((i: (typeof items)[number]) => boolean)[] = [
    (i) => i.autofocus !== null && i.autofocus !== "fallback",
    (i) => i.autofocus === "fallback",
    (i) => !i.chrome,
    () => true,
  ];
  for (const test of tries) {
    const at = items.findIndex(test);
    if (at >= 0) return at;
  }
  return -1;
}

function toRect(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

export const input = new InputControllerImpl();
