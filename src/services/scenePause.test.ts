import { beforeEach, describe, expect, it } from "vitest";
import { coverScenes, scenesHeld, useScenePause } from "./scenePause";

describe("pause des scènes 3D", () => {
  beforeEach(() => useScenePause.setState({ paused: false, covers: 0 }));

  it("s'arrête tant qu'une fenêtre couvre l'écran, et repart à la dernière fermée", () => {
    const a = coverScenes();
    const b = coverScenes();
    expect(scenesHeld(useScenePause.getState())).toBe(true);
    a();
    a(); // une fermeture rappelée ne compte qu'une fois
    expect(scenesHeld(useScenePause.getState())).toBe(true);
    b();
    expect(scenesHeld(useScenePause.getState())).toBe(false);
  });

  it("Remote Play et les fenêtres ne se défont pas l'un l'autre", () => {
    const close = coverScenes();
    useScenePause.setState({ paused: true });
    close();
    expect(scenesHeld(useScenePause.getState())).toBe(true);
    useScenePause.setState({ paused: false });
    expect(scenesHeld(useScenePause.getState())).toBe(false);
  });
});
