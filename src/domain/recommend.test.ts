import { describe, expect, it } from "vitest";
import { gameKey, hardwareAllows, monthOf, packageOfProfile, recommend, reportFor, type CompatList, type RecPackage, type RecommendInput } from "./recommend";

const PKGS: RecPackage[] = [
  { id: "kytyps5", name: "KytyPS5", platforms: ["ps5"], games: [], automatic: true },
  { id: "sharpemu", name: "SharpEmu", platforms: ["ps5", "ps4"], games: [], automatic: true },
  { id: "shadps4", name: "shadPS4", platforms: ["ps4"], games: [], automatic: true },
  { id: "lichii", name: "Lichii", platforms: ["switch2", "switch"], games: [], automatic: true },
  { id: "fritchii", name: "Fritchii", platforms: ["switch2"], games: ["0400486024DEC000"], automatic: true },
  { id: "xsemu", name: "XSEmu", platforms: ["xboxseries"], games: [], automatic: true, windowsOnly: true },
  { id: "victory-nvidia", name: "VIctory-NVIDIA", platforms: ["xboxseries"], games: ["7952987A"], automatic: true, windowsOnly: true },
  { id: "foxhound", name: "Foxhound", platforms: ["xboxseries"], games: ["7952987A"], automatic: true, windowsOnly: true },
];

const r = (level: 0 | 1 | 2 | 3 | 4, reports = 1) => ({ level, reports });
const LISTS: CompatList[] = [
  {
    source: "kytyps5",
    fetchedAt: "2026-11-30T20:00:00Z",
    page: "https://kytyps5.github.io/",
    games: {
      PPSA00001: { windows: r(2, 2), linux: r(3), any: r(3, 3) },
      PPSA00002: { windows: r(3, 4), any: r(3, 4) },
      PPSA00003: { windows: r(3), any: r(3) },
      PPSA00004: { linux: r(1), any: r(1) },
    },
  },
  {
    source: "sharpemu",
    fetchedAt: "2026-11-29T10:00:00Z",
    page: "https://sharpemu.app/compatibility/",
    games: {
      PPSA00001: { windows: { level: 3, reports: 1, date: "2026-11-24" }, any: r(3) },
      PPSA00002: { windows: r(4), any: r(4) },
      PPSA00003: { windows: r(3), any: r(3) },
      PPSA00004: { windows: r(4), any: r(4) },
      CUSA00001: { windows: r(3), any: r(3) },
    },
  },
];

const base = (over: Partial<RecommendInput>): RecommendInput => ({
  platformId: "ps5",
  serial: "PPSA00001",
  currentPackage: "kytyps5",
  perGame: false,
  packages: PKGS,
  lists: LISTS,
  os: "windows",
  gpu: { vendor: "nvidia", rtx: true },
  ...over,
});

describe("recommandation par jeu", () => {
  it("lit l'état du système actuel, sinon tous systèmes confondus", () => {
    expect(reportFor(LISTS, "kytyps5", "ppsa00001", "windows")).toMatchObject({ level: 2, reports: 2, otherOs: false });
    expect(reportFor(LISTS, "kytyps5", "PPSA00001", "linux")).toMatchObject({ level: 3, otherOs: false });
    expect(reportFor(LISTS, "kytyps5", "PPSA00004", "windows")).toMatchObject({ level: 1, otherOs: true });
    expect(reportFor(LISTS, "kytyps5", "PPSA09999", "windows")).toBeNull();
    expect(reportFor(LISTS, "kytyps5", null, "windows")).toBeNull();
  });

  it("propose un émulateur mieux noté d'au moins un niveau, sur ce système", () => {
    const rec = recommend(base({}))!;
    expect(rec.id).toBe("better:sharpemu:3");
    expect(rec.items).toMatchObject([{ packageId: "sharpemu", kind: "better", report: { level: 3, date: "2026-11-24" } }]);
    expect(rec.current.report?.level).toBe(2);
    // sous Linux, KytyPS5 est déjà « En jeu » : rien à proposer
    expect(recommend(base({ os: "linux" }))).toBeNull();
  });

  it("reste rare : pas d'écart, égalité, aucun rapport, rapport d'un autre système", () => {
    // un niveau d'écart exactement : proposé ; égalité : rien
    expect(recommend(base({ serial: "PPSA00002" }))?.id).toBe("better:sharpemu:4");
    expect(recommend(base({ serial: "PPSA00003" }))).toBeNull();
    expect(recommend(base({ serial: "PPSA09999" }))).toBeNull();
    // l'émulateur actuel n'a de rapport que sous Linux : pas de comparaison sous Windows
    expect(recommend(base({ serial: "PPSA00004" }))).toBeNull();
    // déjà le meilleur
    expect(recommend(base({ currentPackage: "sharpemu", serial: "PPSA00002" }))).toBeNull();
    // émulateur ajouté à la main sans liste : rien à comparer
    expect(recommend(base({ currentPackage: null }))).toBeNull();
    // PS4 : shadPS4 n'a pas de liste, rien n'est proposé
    expect(recommend(base({ platformId: "ps4", serial: "CUSA00001", currentPackage: "shadps4" }))).toBeNull();
  });

  it("égalité entre deux autres : KytyPS5 d'abord", () => {
    const lists: CompatList[] = [
      { ...LISTS[0], games: { PPSA00005: { windows: r(4), any: r(4) } } },
      { ...LISTS[1], games: { PPSA00005: { windows: r(4), any: r(4) } } },
      { source: "autre", fetchedAt: null, page: "", games: { PPSA00005: { windows: r(1), any: r(1) } } },
    ];
    const pk = [...PKGS, { id: "autre", name: "Autre", platforms: ["ps5"], games: [], automatic: true }];
    const rec = recommend(base({ serial: "PPSA00005", currentPackage: "autre", packages: pk, lists }));
    // KytyPS5 et SharpEmu tous deux « Jouables » : KytyPS5, qui a le plus de rapports
    expect(rec?.id).toBe("better:kytyps5:4");
  });

  it("version spécialisée d'abord (Fritchii, GTA VI), filtrée selon la carte et le système", () => {
    const zelda = recommend(base({ platformId: "switch2", serial: "0400486024dec000", currentPackage: "lichii" }))!;
    expect(zelda.id).toBe("special:fritchii");
    expect(zelda.items[0]).toMatchObject({ packageId: "fritchii", kind: "special" });
    const gta = (gpu: RecommendInput["gpu"], os: RecommendInput["os"] = "windows") =>
      recommend(base({ platformId: "xboxseries", serial: "7952987A", currentPackage: "xsemu", gpu, os }))?.items.map((i) => i.packageId) ?? [];
    expect(gta({ vendor: "nvidia", rtx: true })).toEqual(["victory-nvidia", "foxhound"]);
    expect(gta({ vendor: "amd", rtx: false })).toEqual([]);
    // carte non lue : VIctory-NVIDIA (avec la mention RTX), jamais Foxhound
    expect(gta(null)).toEqual(["victory-nvidia"]);
    expect(gta({ vendor: "nvidia", rtx: true }, "linux")).toEqual([]);
    expect(hardwareAllows("foxhound", { vendor: "nvidia", rtx: false })).toBe(false);
  });

  it("respecte un choix fait à la main pour ce jeu", () => {
    expect(recommend(base({ perGame: true }))).toBeNull();
    expect(recommend(base({ platformId: "switch2", serial: "0400486024DEC000", currentPackage: "lichii", perGame: true }))).toBeNull();
  });

  it("version spécialisée déjà utilisée : seulement sa mise à jour", () => {
    const input = base({ platformId: "switch2", serial: "0400486024DEC000", currentPackage: "fritchii", perGame: true });
    expect(recommend(input)).toBeNull();
    const rec = recommend({ ...input, updates: { fritchii: "v6.2" } })!;
    expect(rec).toMatchObject({ id: "update:fritchii:v6.2", items: [{ packageId: "fritchii", kind: "update" }] });
  });

  it("« Ne plus proposer » écarte cette recommandation, pas une nouvelle", () => {
    expect(recommend(base({ dismissed: "better:sharpemu:3" }))).toBeNull();
    const zelda = base({ platformId: "switch2", serial: "0400486024DEC000", currentPackage: "fritchii", perGame: true, updates: { fritchii: "v6.3" }, dismissed: "update:fritchii:v6.2" });
    expect(recommend(zelda)?.id).toBe("update:fritchii:v6.3");
  });

  it("clés et dates", () => {
    expect(gameKey("ps5", "ppsa00001", 3)).toBe("ps5:PPSA00001");
    expect(gameKey("nes", null, 12)).toBe("nes:#12");
    expect(monthOf("2026-11-24")).toBe("novembre 2026");
    expect(monthOf("2026-11-30T20:00:00Z")).toBe("novembre 2026");
    expect(monthOf("2026-11-24", "en-US")).toBe("November 2026");
    expect(monthOf(null)).toBeNull();
    expect(packageOfProfile("kytyps5")).toBe("kytyps5");
    expect(packageOfProfile("dolphin")).toBeNull();
  });
});
