import { describe, expect, it } from "vitest";
import { pendingPermissions, permissionChanges, type PluginView } from "./plugins";

const base: PluginView = {
  id: "demo",
  name: "Demo",
  description: "",
  author: { name: "atzski" },
  permissions: ["overlay", "hotkey"],
  installed: null,
  available: { version: "1.1.0", notes: "", size: 0, compatible: true, permissions: ["overlay", "hotkey", "clips"] },
  update: true,
};

describe("permissions des plugins", () => {
  it("une première installation montre tout ce que le catalogue annonce", () => {
    expect(permissionChanges(base)).toEqual({ kept: [], added: ["overlay", "hotkey", "clips"] });
  });

  it("une mise à jour montre à part les permissions nouvelles", () => {
    const p = { ...base, installed: { version: "1.0.0", enabled: true, granted: ["overlay", "hotkey"] } };
    expect(permissionChanges(p)).toEqual({ kept: ["overlay", "hotkey"], added: ["clips"] });
  });

  it("une permission demandée mais pas accordée reste en attente", () => {
    const p = { ...base, permissions: ["overlay", "hotkey", "clips"], installed: { version: "1.1.0", enabled: true, granted: ["overlay", "hotkey"] } };
    expect(pendingPermissions(p)).toEqual(["clips"]);
    expect(pendingPermissions({ ...p, installed: { ...p.installed, granted: p.permissions } })).toEqual([]);
    expect(pendingPermissions(base)).toEqual([]);
  });
});
