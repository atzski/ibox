import { describe, expect, it } from "vitest";
import { useCollectionStyles } from "@/services/extras";
import { promoteDecorTiles } from "./HomeTiles";
import type { HomeLayout } from "@/services/homeTiles";

describe("cases Média nées en case Collection", () => {
  it("une collection devenue décoration passe en case Média, le reste ne bouge pas", () => {
    useCollectionStyles.setState({ styles: { 7: { decor: true }, 8: {} } } as never);
    const layout = { tiles: [
      { id: "a", type: "collection", size: "M", config: { collectionId: 7 } },
      { id: "b", type: "collection", size: "M", config: { collectionId: 8 } },
      { id: "c", type: "image", size: "M", config: { collectionId: 9 } },
    ] } as unknown as HomeLayout;
    const next = promoteDecorTiles(layout);
    expect(next.tiles.map((t) => t.type)).toEqual(["image", "collection", "image"]);
    expect(promoteDecorTiles(next)).toBe(next);
  });
});
