import { describe, expect, it } from "vitest";
import { ShaderChunk } from "three";
import { patchChunk } from "./sharedSoftShadows";

describe("ombres douces partagées", () => {
  it("injecte PCSS une seule fois dans le morceau de shader de three.js", () => {
    const patched = patchChunk(ShaderChunk.shadowmap_pars_fragment, { size: 22, samples: 12, focus: 0.6 });
    expect(patched).not.toBeNull();
    expect(patched!.match(/vec3 randRGB\(/g)).toHaveLength(1);
    expect(patched).toContain("PCSS( shadowMap, shadowCoord )");
  });
});
