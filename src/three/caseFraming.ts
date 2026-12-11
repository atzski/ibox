import { Box3, Matrix4, Vector3, type Mesh, type Object3D } from "three";

/**
 * Cadrage du boîtier tourné : le boîtier ne sort jamais du canevas, quel que soit l'angle.
 * On prend les huit coins de sa boîte englobante dans son propre repère (serrée, le boîtier y est
 * droit), on les tourne avec lui, puis on calcule la distance de caméra qui les garde tous dans le
 * champ, avec une marge. Au repos, si le cadrage habituel suffit, il ne change pas.
 */

const inv = new Matrix4();
const rel = new Matrix4();
const local = new Box3();
const part = new Box3();

/** Les huit coins du boîtier (repère monde), d'après la boîte serrée dans le repère de `root`. */
export function orientedCorners(root: Object3D, out: Vector3[]): Vector3[] {
  root.updateMatrixWorld(true);
  inv.copy(root.matrixWorld).invert();
  local.makeEmpty();
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || !mesh.geometry || !visible(o, root)) return;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    rel.multiplyMatrices(inv, mesh.matrixWorld);
    part.copy(mesh.geometry.boundingBox!).applyMatrix4(rel);
    local.union(part);
  });
  if (local.isEmpty()) {
    out.length = 0;
    return out;
  }
  // les vecteurs du tableau sont réutilisés d'une image à l'autre
  for (let i = 0; i < 8; i++) {
    const v = out[i] ?? (out[i] = new Vector3());
    v.set(i & 1 ? local.max.x : local.min.x, i & 2 ? local.max.y : local.min.y, i & 4 ? local.max.z : local.min.z).applyMatrix4(root.matrixWorld);
  }
  out.length = 8;
  return out;
}

function visible(o: Object3D, root: Object3D): boolean {
  for (let p: Object3D | null = o; p && p !== root; p = p.parent) if (!p.visible) return false;
  return true;
}

/**
 * Distance de caméra (sur l'axe z, regard vers −z, hauteur `camY`) qui garde tous les points dans
 * le champ : demi-angle vertical `halfTan` (tan(fov/2)), rapport largeur/hauteur `aspect`, et une
 * marge (`margin` < 1 : part du champ utilisable).
 */
export function fitDistance(points: readonly Vector3[], halfTan: number, aspect: number, camY = 0, margin = 0.92): number {
  const ty = halfTan * margin;
  const tx = halfTan * Math.max(0.3, aspect) * margin;
  let d = 0;
  for (const p of points) {
    d = Math.max(d, p.z + Math.abs(p.x) / tx, p.z + Math.abs(p.y - camY) / ty);
  }
  return d;
}
