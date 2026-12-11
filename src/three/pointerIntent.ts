import { Raycaster, Vector2, type Camera, type Object3D } from "three";

/**
 * Clic ou glisser sur une scène 3D : un appui ne devient un glisser qu'au-delà d'un seuil de
 * mouvement (plus large au doigt, qui tremble) ; relâché sous ce seuil et assez vite, c'est un clic.
 * Tant que le seuil n'est pas franchi, rien ne tourne : un clic sur le manuel ne fait plus pivoter
 * le boîtier ni sortir le disque.
 */
export const TAP_SLOP_MOUSE = 6;
export const TAP_SLOP_TOUCH = 12;
export const TAP_MAX_MS = 500;

export type GestureKind = "pending" | "drag";

export class PointerGesture {
  private start: { x: number; y: number; t: number; slop: number } | null = null;
  private dragging = false;

  down(x: number, y: number, t: number, pointerType: string): void {
    this.start = { x, y, t, slop: pointerType === "mouse" ? TAP_SLOP_MOUSE : TAP_SLOP_TOUCH };
    this.dragging = false;
  }

  /** « drag » dès que le doigt ou la souris a franchi le seuil ; ensuite, glisser jusqu'au relâchement. */
  move(x: number, y: number): GestureKind {
    const s = this.start;
    if (!s) return "pending";
    if (!this.dragging && Math.hypot(x - s.x, y - s.y) > s.slop) this.dragging = true;
    return this.dragging ? "drag" : "pending";
  }

  /** Relâché : « tap » (clic court sans glisser), « drag », ou null sans appui en cours. */
  up(x: number, y: number, t: number): "tap" | "drag" | null {
    const s = this.start;
    this.start = null;
    if (!s) return null;
    if (this.dragging) return "drag";
    return Math.hypot(x - s.x, y - s.y) <= s.slop && t - s.t <= TAP_MAX_MS ? "tap" : "drag";
  }

  get active(): boolean {
    return this.start !== null;
  }
  get isDragging(): boolean {
    return this.dragging;
  }
}

/**
 * Propriétaire d'un objet de la scène : `userData.owner` sur lui ou le plus proche de ses parents
 * (« manual » pour le carnet, « disc » pour le disque) ; tout le reste appartient au boîtier.
 */
export type SceneOwner = "manual" | "disc" | "case";

export function ownerOf(object: Object3D): SceneOwner {
  for (let o: Object3D | null = object; o; o = o.parent) {
    const owner = o.userData?.owner as SceneOwner | undefined;
    if (owner) return owner;
  }
  return "case";
}

function shown(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

const ray = new Raycaster();
const ndc = new Vector2();

/**
 * Ce qui est sous le pointeur, au moment du clic (pas à l'appui) : le premier objet visible touché
 * par le rayon décide. `x`, `y` en coordonnées écran ; `rect` le cadre du canevas.
 */
export function pickOwner(
  scene: Object3D,
  camera: Camera,
  rect: { left: number; top: number; width: number; height: number },
  x: number,
  y: number,
): SceneOwner | null {
  const hit = pickObject(scene, camera, rect, x, y);
  return hit ? ownerOf(hit) : null;
}

/** Premier objet visible sous le point (voir pickOwner). */
export function pickObject(
  scene: Object3D,
  camera: Camera,
  rect: { left: number; top: number; width: number; height: number },
  x: number,
  y: number,
): Object3D | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  ndc.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
  scene.updateMatrixWorld();
  ray.setFromCamera(ndc, camera);
  return ray.intersectObject(scene, true).find((h) => shown(h.object))?.object ?? null;
}
