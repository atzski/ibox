import { useEffect, useRef } from "react";
import { input } from "@/input/InputController";

/**
 * Visée de l'interface console (docs/ANDROID-INTERFACE.md §2.3, §2.6). La croix passe par le
 * contrôleur d'entrées d'iBox (`input/InputController.ts` : focus réel, sons, répétition, groupes) ;
 * ce module ajoute ce qui est propre à la couche : boutons X (fiche) et L1 / R1 confiés à l'écran,
 * focus rendu à l'affichage, et le toucher « viser puis agir » des jeux.
 */

type Handler<T> = (arg: T) => boolean | void;

/** Gestionnaires de l'écran affiché (le dernier monté l'emporte). */
const screenTab: Handler<-1 | 1>[] = [];
const screenDetail: Handler<void>[] = [];

function useRegistered<T>(list: Handler<T>[], handler: Handler<T> | null): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const h: Handler<T> = (arg) => ref.current?.(arg);
    list.push(h);
    return () => {
      const i = list.indexOf(h);
      if (i >= 0) list.splice(i, 1);
    };
  }, [list]);
}

/** L1 / R1 dans l'écran (console sur l'étagère, jeu voisin sur la fiche). Rendre `false` laisse changer de lieu. */
export const useConsoleTab = (handler: Handler<-1 | 1> | null): void => useRegistered(screenTab, handler);

/** X : fiche complète de ce qui est visé. */
export const useConsoleDetail = (handler: Handler<void> | null): void => useRegistered(screenDetail, handler);

/** Appelé par la coquille : vrai si l'écran a traité L1 / R1. */
export const runScreenTab = (delta: -1 | 1): boolean => screenTab.length > 0 && screenTab[screenTab.length - 1](delta) !== false;

/** Appelé par la coquille : vrai si l'écran a traité X. */
export const runScreenDetail = (): boolean => screenDetail.length > 0 && screenDetail[screenDetail.length - 1]() !== false;

/** Focus rendu une fois l'écran affiché : élément mémorisé, sinon `data-autofocus`, sinon le premier. */
export function useFocusOnShow(rememberedId: string | undefined): void {
  useEffect(() => {
    const id = requestAnimationFrame(() => input.focusInitial(rememberedId));
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

let lastPointer: string = "mouse";
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", (e) => void (lastPointer = e.pointerType), { capture: true, passive: true });
}

/**
 * Toucher « viser puis agir » (décision 3 de docs/ANDROID-INTERFACE.md §4.4) : au doigt, un
 * premier toucher sur un jeu le vise seulement ; le suivant le lance. À appeler au début du
 * `onClick` d'un élément qui lance un jeu : vrai si le toucher n'a fait que viser.
 */
export function aimFirst(el: HTMLElement): boolean {
  if (lastPointer !== "touch" || document.activeElement === el) return false;
  input.focus(el, { sound: true });
  return true;
}
