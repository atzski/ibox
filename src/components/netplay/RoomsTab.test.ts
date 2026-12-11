import { describe, expect, it } from "vitest";
import type { Game } from "@/domain/types";
import type { ChatMessage, Room } from "@/services/netplay";
import { cleanOpening, openingProblem } from "./Opening";
import { filterRooms, roomCover, roomFit } from "./RoomsTab";
import { chatLine } from "./RoomChat";
import { roomGames, settingsChange, settingsProblem } from "./RoomSetup";

const game = (id: string, title: string, platformId: string, extra: Partial<Game> = {}) => ({ id, dbId: 1, title, platformId, ...extra }) as Game;
const room = (id: string, title: string, platformId: string, extra: Partial<Room> = {}): Room => ({
  id, name: null, game: { platformId, title }, hostId: "h", hostName: "Léa", players: 1, maxPlayers: 4,
  state: "waiting", locked: false, member: false, createdAt: 0, ...extra,
});

describe("Salons", () => {
  const games = [
    game("a", "Super Bomberman", "snes"),
    game("b", "Tetris", "gb", { emulatorId: 7 }),
    game("c", "Sonic", "md", { missing: true }),
  ];
  const isRetroArch = (g: Game) => g.emulatorId !== 7;

  it("pastille calculée avec la bibliothèque : même clé que les bibliothèques partagées (accents, casse)", () => {
    expect(roomFit(room("1", "SUPER BOMBERMAN", "snes"), games, isRetroArch).status).toBe("ready");
    expect(roomFit(room("1", "Super Bomberman", "snes"), games, isRetroArch).game?.id).toBe("a");
    expect(roomFit(room("2", "Tetris", "gb"), games, isRetroArch).status).toBe("notRetroArch");
    // fichier absent ou autre console : jeu absent
    expect(roomFit(room("3", "Sonic", "md"), games, isRetroArch).status).toBe("absent");
    expect(roomFit(room("4", "Super Bomberman", "nes"), games, isRetroArch).status).toBe("absent");
  });

  it("salon Dolphin : le jeu doit se lancer par Dolphin chez le joueur", () => {
    const cube = [game("m", "Mario Party 4", "gamecube", { emulatorId: 3 }), game("n", "Pikmin", "gamecube", { emulatorId: 9 })];
    const canPlay = (g: Game, engine: string) => (engine === "dolphin" ? g.emulatorId === 3 : g.emulatorId !== 3);
    expect(roomFit(room("5", "Mario Party 4", "gamecube", { engine: "dolphin" }), cube, canPlay).status).toBe("ready");
    expect(roomFit(room("6", "Pikmin", "gamecube", { engine: "dolphin" }), cube, canPlay).status).toBe("notRetroArch");
    // salon d'un iNetbox plus ancien (sans émulateur) : RetroArch
    expect(roomFit(room("7", "Mario Party 4", "gamecube"), cube, canPlay).status).toBe("notRetroArch");
  });

  it("salon PPSSPP : le jeu doit se lancer par PPSSPP chez le joueur", () => {
    const psp = [game("h", "Monster Hunter Freedom Unite", "psp", { emulatorId: 4 }), game("k", "Ridge Racer", "psp", { emulatorId: 1 })];
    const canPlay = (g: Game, engine: string) => (engine === "ppsspp" ? g.emulatorId === 4 : g.emulatorId !== 4);
    expect(roomFit(room("8", "Monster Hunter Freedom Unite", "psp", { engine: "ppsspp" }), psp, canPlay).status).toBe("ready");
    expect(roomFit(room("9", "Ridge Racer", "psp", { engine: "ppsspp" }), psp, canPlay).status).toBe("notRetroArch");
  });

  it("filtres : console, jeux que j'ai, places libres", () => {
    const rooms = [room("1", "Super Bomberman", "snes"), room("2", "Tetris", "gb", { players: 2, maxPlayers: 2 }), room("3", "Zelda", "snes")];
    const fit = (r: Room) => roomFit(r, games, isRetroArch);
    const ids = (f: Parameters<typeof filterRooms>[1]) => filterRooms(rooms, f, fit).map((r) => r.id);
    expect(ids({ platform: null, owned: false, free: false })).toEqual(["1", "2", "3"]);
    expect(ids({ platform: "snes", owned: false, free: false })).toEqual(["1", "3"]);
    // « jeux que j'ai » garde aussi un jeu qui ne passe pas par RetroArch (le bouton explique)
    expect(ids({ platform: null, owned: true, free: false })).toEqual(["1", "2"]);
    expect(ids({ platform: null, owned: true, free: true })).toEqual(["1"]);
  });

  it("ouverture : mot de passe seulement pour un salon privé, nom seulement s'il est listé", () => {
    expect(openingProblem({ visibility: "private", password: " ab " })).not.toBeNull();
    expect(openingProblem({ visibility: "private", password: "abcd" })).toBeNull();
    expect(openingProblem({ visibility: "public" })).toBeNull();
    expect(cleanOpening({ visibility: "friends", name: "x", password: "abcd" })).toEqual({ visibility: "friends" });
    expect(cleanOpening({ visibility: "public", name: "  Soirée ", password: "abcd" })).toEqual({ visibility: "public", name: "Soirée" });
    expect(cleanOpening({ visibility: "private", name: " ", password: " abcd " })).toEqual({ visibility: "private", password: "abcd" });
  });
});

describe("jaquette envoyée par l'hôte", () => {
  it("seulement depuis une source d'images connue, en https", () => {
    expect(roomCover("https://thumbnails.libretro.com/Nintendo%20-%20Super%20Nintendo%20Entertainment%20System/Named_Boxarts/a.png")).toMatch(/^https:\/\/thumbnails\.libretro\.com\//);
    expect(roomCover("https://raw.githubusercontent.com/libretro-thumbnails/x/master/Named_Boxarts/a.png")).not.toBeNull();
    expect(roomCover("https://raw.githubusercontent.com/someone/x.png")).toBeNull();
    expect(roomCover("http://thumbnails.libretro.com/a.png")).toBeNull();
    expect(roomCover("https://evil.example/a.png")).toBeNull();
    expect(roomCover("javascript:alert(1)")).toBeNull();
    expect(roomCover(undefined)).toBeNull();
  });
});

describe("créer un salon depuis l'onglet", () => {
  it("propose les jeux présents, lancés par RetroArch, triés, filtrés par la recherche", () => {
    const games = [game("a", "Tetris", "gb"), game("b", "Contra", "nes"), game("c", "Zelda", "nes", { missing: true }), game("d", "Halo", "pc"), game("e", "Mario", "nes", { dbId: undefined })];
    const ra = (g: Game) => g.platformId !== "pc";
    expect(roomGames(games, ra, "").map((g) => g.title)).toEqual(["Contra", "Tetris"]);
    expect(roomGames(games, ra, "  tet ").map((g) => g.title)).toEqual(["Tetris"]);
  });
});

describe("réglages du salon", () => {
  const view = { visibility: "public" as const, name: "Soirée", maxPlayers: 4 };
  const draft = { visibility: "public" as const, name: "Soirée", password: "", maxPlayers: 4 };
  it("n'envoie que ce qui change", () => {
    expect(settingsChange(view, draft)).toBeNull();
    expect(settingsChange(view, { ...draft, name: "  " })).toEqual({ name: null });
    expect(settingsChange(view, { ...draft, maxPlayers: 2 })).toEqual({ maxPlayers: 2 });
    expect(settingsChange(view, { ...draft, visibility: "private", password: " abcd " })).toEqual({ visibility: "private", password: "abcd" });
    // entre amis : ni nom ni mot de passe
    expect(settingsChange(view, { ...draft, visibility: "friends", name: "x", password: "abcd" })).toEqual({ visibility: "friends" });
  });
  it("exige un mot de passe en passant en privé, garde l'ancien sinon", () => {
    expect(settingsProblem(view, { visibility: "private", password: "" })).toMatch(/Mot de passe/);
    expect(settingsProblem({ visibility: "private" }, { visibility: "private", password: "" })).toBeNull();
    expect(settingsProblem({ visibility: "private" }, { visibility: "private", password: "ab" })).toMatch(/Mot de passe/);
  });
});

describe("tchat", () => {
  const msg = (extra: Partial<ChatMessage>): ChatMessage => ({ id: "m", accountId: "a", name: "Léa", at: 0, text: null, quick: null, ...extra });
  it("montre le texte, ou la phrase toute faite traduite chez soi", () => {
    expect(chatLine(msg({ text: "Salut" }))).toBe("Salut");
    expect(chatLine(msg({ quick: "gg" }))).toBe("Bien joué !");
    expect(chatLine(msg({ quick: "inconnue" }))).toBe("");
  });
});
