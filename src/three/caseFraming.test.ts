import { describe, expect, it } from "vitest";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Vector3 } from "three";
import { fitDistance, orientedCorners } from "./caseFraming";

// boîtier GameCube : 1,36 de large, 1,91 de haut, 0,2 d'épaisseur
function caseAt(yaw: number, pitch: number) {
  const root = new Group();
  root.add(new Mesh(new BoxGeometry(1.36, 1.91, 0.2), new MeshBasicMaterial()));
  root.rotation.set(pitch, yaw, 0);
  return root;
}

/** Tous les coins dans le champ d'une caméra placée à `dist` (projection réelle). */
function allInside(corners: Vector3[], dist: number, aspect: number) {
  const cam = new PerspectiveCamera(26, aspect, 0.1, 50);
  cam.position.set(0, 0, dist);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  return corners.every((c) => {
    const p = c.clone().project(cam);
    return Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && p.z < 1;
  });
}

describe("cadrage du boîtier tourné", () => {
  const halfTan = Math.tan((26 * Math.PI) / 360);
  const aspect = 1.9; // fiche du haut de la Thor : case large et basse

  it("huit coins, tournés avec le boîtier", () => {
    const corners = orientedCorners(caseAt(Math.PI / 2, 0), []);
    expect(corners).toHaveLength(8);
    // tourné d'un quart de tour, l'épaisseur est sur x et la largeur sur z
    expect(Math.max(...corners.map((c) => Math.abs(c.x)))).toBeCloseTo(0.1, 5);
    expect(Math.max(...corners.map((c) => Math.abs(c.z)))).toBeCloseTo(0.68, 5);
  });

  it("à tous les angles, la distance calculée garde le boîtier entier dans le champ", () => {
    for (let yaw = 0; yaw < Math.PI * 2; yaw += Math.PI / 12) {
      for (const pitch of [-0.9, -0.45, 0, 0.45, 0.9]) {
        const corners = orientedCorners(caseAt(yaw, pitch), []);
        const d = fitDistance(corners, halfTan, aspect, 0, 0.95);
        expect(allInside(corners, d, aspect)).toBe(true);
      }
    }
  });

  it("tourné ou penché, il faut reculer davantage qu'au repos de face", () => {
    const rest = fitDistance(orientedCorners(caseAt(0, 0), []), halfTan, aspect);
    const tilted = fitDistance(orientedCorners(caseAt(0.6, 0.7), []), halfTan, aspect);
    expect(tilted).toBeGreaterThan(rest);
  });

  it("un objet caché ne compte pas", () => {
    const root = caseAt(0, 0);
    const far = new Mesh(new BoxGeometry(10, 10, 10), new MeshBasicMaterial());
    far.visible = false;
    root.add(far);
    const corners = orientedCorners(root, []);
    expect(Math.max(...corners.map((c) => Math.abs(c.x)))).toBeCloseTo(0.68, 5);
  });
});
