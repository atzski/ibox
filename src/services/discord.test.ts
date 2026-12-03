import { describe, expect, it } from "vitest";
import { activityOf, type Moment } from "./discord";

const base: Moment = {
  route: { name: "home" },
  playing: null,
  storeGame: false,
  remote: false,
  asleep: false,
  opened: 1000,
  game: (id) => (id === "lib-1" ? { title: "Lumen Grove", platformId: "gamecube" } : undefined),
};

describe("présence Discord", () => {
  it("dit le jeu, sa console et depuis quand, même si iBox est caché", () => {
    const playing = { title: "Lumen Grove", platformId: "gamecube", since: 5000 };
    expect(activityOf({ ...base, playing, asleep: true })).toEqual({ details: "Playing Lumen Grove", state: "on Nintendo GameCube", start: 5000 });
  });
  it("laisse Discord annoncer les jeux PC", () => {
    expect(activityOf({ ...base, playing: { title: "X", platformId: "pc", since: 1 } })).toBeNull();
    expect(activityOf({ ...base, storeGame: true })).toBeNull();
  });
  it("dit l'écran ouvert, et rien quand personne ne regarde", () => {
    expect(activityOf(base)).toEqual({ details: "On the home screen", start: 1000 });
    expect(activityOf({ ...base, route: { name: "game", gameId: "lib-1" } })).toMatchObject({ details: "Choosing a game", state: "Lumen Grove" });
    expect(activityOf({ ...base, route: { name: "library", platformId: "all" } })?.state).toBeUndefined();
    expect(activityOf({ ...base, asleep: true })).toBeNull();
  });
});
