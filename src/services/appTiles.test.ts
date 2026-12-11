import { describe, expect, it } from "vitest";
import { normalizeLayout, shortcutKeys } from "./homeTiles";
import { pcAppName } from "./homeShortcuts";
import { bestLicence, logoQueries } from "@/components/home/AppAddDialog";

const layout = (tiles: unknown[]) => normalizeLayout({ version: 1, tiles }, []);

describe("cases Application (Android et PC)", () => {
  it("garde un logiciel du PC au chemin absolu d'une extension connue", () => {
    const l = layout([
      { id: "a", type: "app", size: "S", config: { path: "C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Discord.lnk", label: "Discord" } },
      { id: "b", type: "app", size: "S", config: { path: "/usr/share/applications/firefox.desktop" } },
      { id: "c", type: "app", size: "S", config: { path: "relatif/app.lnk" } },
      { id: "d", type: "app", size: "S", config: { path: "/home/deck/script.sh" } },
    ]);
    expect(l.tiles.map((t) => t.id)).toEqual(["a", "b"]);
    expect(shortcutKeys(l).has("app:/usr/share/applications/firefox.desktop")).toBe(true);
  });

  it("un logiciel n'a qu'une case", () => {
    const path = "C:\\Jeux\\Outil.exe";
    expect(layout([{ id: "a", type: "app", size: "S", config: { path } }, { id: "b", type: "app", size: "S", config: { path } }]).tiles).toHaveLength(1);
  });

  it("garde le logo choisi seulement en https", () => {
    const l = layout([
      { id: "a", type: "app", size: "S", config: { pkg: "com.discord", image: "https://assets.iisu.network/x.png" } },
      { id: "b", type: "app", size: "S", config: { pkg: "com.android.chrome", image: "javascript:alert(1)" } },
    ]);
    expect(l.tiles[0].config?.image).toBe("https://assets.iisu.network/x.png");
    expect(l.tiles[1].config?.image).toBeUndefined();
  });

  it("nom d'un logiciel d'après son chemin", () => {
    expect(pcAppName("C:\\Menu\\Google Chrome.lnk")).toBe("Google Chrome");
    expect(pcAppName("/usr/share/applications/firefox.desktop")).toBe("firefox");
  });

  it("logo proposé : la licence du catalogue qui porte le nom de l'application", () => {
    const lic = (id: number, name: string) => ({ id, name });
    expect(bestLicence("Discord", [lic(1, "Disco Elysium"), lic(2, "Discord")])?.id).toBe(2);
    expect(bestLicence("Google Chrome", [lic(3, "Chrome")])?.id).toBe(3);
    expect(bestLicence("Bloc-notes", [lic(4, "Mario")])).toBeNull();
    expect(logoQueries("Google Chrome")).toEqual(["Google Chrome", "Chrome"]);
    expect(logoQueries("Discord")).toEqual(["Discord"]);
  });
});
