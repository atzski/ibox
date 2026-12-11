import { describe, expect, it } from "vitest";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene } from "three";
import { PointerGesture, TAP_MAX_MS, TAP_SLOP_MOUSE, TAP_SLOP_TOUCH, ownerOf, pickOwner } from "./pointerIntent";

describe("PointerGesture : clic ou glisser", () => {
  it("un appui court sans bouger est un clic, à la souris comme au doigt", () => {
    for (const type of ["mouse", "touch"]) {
      const g = new PointerGesture();
      g.down(100, 100, 0, type);
      expect(g.move(102, 101)).toBe("pending");
      expect(g.up(102, 101, 150)).toBe("tap");
    }
  });

  it("au-delà du seuil, c'est un glisser jusqu'au relâchement, même revenu au point de départ", () => {
    const g = new PointerGesture();
    g.down(100, 100, 0, "mouse");
    expect(g.move(100 + TAP_SLOP_MOUSE + 1, 100)).toBe("drag");
    expect(g.move(100, 100)).toBe("drag");
    expect(g.up(100, 100, 120)).toBe("drag");
  });

  it("le doigt tremble : un petit écart reste un clic au doigt, pas à la souris", () => {
    const touch = new PointerGesture();
    touch.down(0, 0, 0, "touch");
    expect(touch.move(TAP_SLOP_TOUCH - 1, 0)).toBe("pending");
    expect(touch.up(TAP_SLOP_TOUCH - 1, 0, 100)).toBe("tap");
    const mouse = new PointerGesture();
    mouse.down(0, 0, 0, "mouse");
    expect(mouse.up(TAP_SLOP_TOUCH - 1, 0, 100)).toBe("drag");
  });

  it("un appui long n'est pas un clic", () => {
    const g = new PointerGesture();
    g.down(0, 0, 0, "touch");
    expect(g.up(0, 0, TAP_MAX_MS + 1)).toBe("drag");
  });
});

describe("pickOwner : chaque objet sait à qui il appartient", () => {
  // carnet à gauche, disque à droite, coque du boîtier derrière les deux
  function scene() {
    const s = new Scene();
    const shell = new Mesh(new BoxGeometry(4, 3, 0.1), new MeshBasicMaterial());
    shell.position.z = -0.5;
    const booklet = new Group();
    booklet.userData.owner = "manual";
    const page = new Mesh(new BoxGeometry(1.2, 1.6, 0.05), new MeshBasicMaterial());
    booklet.add(page);
    booklet.position.x = -1;
    const disc = new Mesh(new BoxGeometry(1.2, 1.2, 0.05), new MeshBasicMaterial());
    disc.userData.owner = "disc";
    disc.position.x = 1;
    s.add(shell, booklet, disc);
    const camera = new PerspectiveCamera(40, 1, 0.1, 50);
    camera.position.z = 6;
    camera.updateMatrixWorld();
    return { s, camera, booklet, page, disc, shell };
  }
  const rect = { left: 0, top: 0, width: 400, height: 400 };
  // x écran du centre de l'objet placé en x (monde) à z = 0
  const screenX = (worldX: number) => 200 + (worldX / (6 * Math.tan((20 * Math.PI) / 180))) * 200;

  it("le carnet, le disque, la coque", () => {
    const { s, camera, page, shell } = scene();
    expect(ownerOf(page)).toBe("manual");
    expect(ownerOf(shell)).toBe("case");
    expect(pickOwner(s, camera, rect, screenX(-1), 200)).toBe("manual");
    expect(pickOwner(s, camera, rect, screenX(1), 200)).toBe("disc");
    expect(pickOwner(s, camera, rect, 200, 200)).toBe("case");
    expect(pickOwner(s, camera, rect, 2, 2)).toBe(null);
  });

  it("un objet caché ne prend pas le clic", () => {
    const { s, camera, booklet } = scene();
    booklet.visible = false;
    expect(pickOwner(s, camera, rect, screenX(-1), 200)).toBe("case");
  });

  it("le carnet inactif (boîtier fermé) appartient au boîtier", () => {
    const { s, camera, booklet } = scene();
    delete booklet.userData.owner;
    expect(pickOwner(s, camera, rect, screenX(-1), 200)).toBe("case");
  });
});
