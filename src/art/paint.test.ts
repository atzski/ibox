import { describe, expect, it } from "vitest";
import { wrapText, type Ctx } from "./paint";

// chaque caractère mesure 10 px
const ctx = { measureText: (text: string) => ({ width: Array.from(text).length * 10 }) } as Ctx;

describe("découpe des textes peints sur les jaquettes", () => {
  it("japonais : coupe entre deux caractères, sans rien perdre", () => {
    const text = "森に光を取り戻しましょう。夜明けまでに大樹を目指します。";
    const lines = wrapText(ctx, text, 80);
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.join("")).toBe(text);
    // une ponctuation fermante peut dépasser d'un caractère, jamais plus
    expect(lines.every((line) => ctx.measureText(line).width <= 90)).toBe(true);
  });
  it("japonais : une ligne ne commence jamais par une ponctuation fermante", () => {
    const lines = wrapText(ctx, "あいうえおかきく。けこ", 80);
    expect(lines[0]).toBe("あいうえおかきく。");
    expect(lines.some((line) => /^[。、」]/.test(line))).toBe(false);
  });
  it("langues à espaces : les mots restent entiers", () => {
    expect(wrapText(ctx, "Reacenda a floresta", 100)).toEqual(["Reacenda a", "floresta"]);
  });
});
