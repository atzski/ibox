import { describe, expect, it, vi } from "vitest";

vi.mock("./crashLog", () => ({ logUiError: vi.fn() }));
const { humanError, ERR_GENERIC, ERR_NETWORK, ERR_WEB_ONLY, ERR_DENIED, ERR_REFUSED } = await import("./humanError");
const { logUiError } = await import("./crashLog");

describe("humanError : une seule présentation des erreurs", () => {
  it("aperçu web sans Tauri : pas de « TypeError » mais « Disponible dans l'application Windows »", () => {
    expect(humanError(new TypeError("Cannot read properties of undefined (reading 'invoke')"))).toBe(ERR_WEB_ONLY);
  });

  it("réseau, clé refusée et erreurs système connues deviennent une phrase", () => {
    expect(humanError("error sending request for url (https://example.org)")).toBe(ERR_NETWORK);
    expect(humanError(new Error("HTTP 401 Unauthorized"))).toBe(ERR_REFUSED);
    expect(humanError("Accès refusé (os error 5)")).toBe(ERR_DENIED);
  });

  it("un message du natif déjà en français passe tel quel", () => {
    expect(humanError("Ce dossier n'existe plus.")).toBe("Ce dossier n'existe plus.");
    expect(humanError({ message: "Jeu introuvable." })).toBe("Jeu introuvable.");
  });

  it("une erreur technique inconnue n'est jamais montrée : texte générique, détail au journal", () => {
    expect(humanError(new RangeError("Maximum call stack size exceeded"), "test")).toBe(ERR_GENERIC);
    expect(humanError(undefined)).toBe(ERR_GENERIC);
    expect(logUiError).toHaveBeenCalledWith("test", expect.any(RangeError));
  });
});
