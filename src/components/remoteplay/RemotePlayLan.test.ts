import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LanRequest } from "@/services/remotePlayLan";
import { JoinCodeView, LanCardView } from "./RemotePlayLan";

/** Remote Play en réseau local (docs/REMOTE-PLAY.md §18) : ce que voient l'hôte et l'appareil. */
const noop = () => undefined;

describe("Sur ce réseau", () => {
  it("carte de l'hôte : fermée, puis ouverte avec l'adresse de secours", () => {
    const closed = renderToStaticMarkup(createElement(LanCardView, { state: null, busy: false, onOpen: noop, onClose: noop }));
    expect(closed).toContain("Sur ce réseau");
    expect(closed).toContain("Ouvrir");
    const state = { open: true, profile: "player" as const, source: "Écran", address: "192.168.1.20:47633" };
    const open = renderToStaticMarkup(createElement(LanCardView, { state, busy: false, onOpen: noop, onClose: noop }));
    // textes passés par `tr` : traduits (langue des tests : anglais) ; le reste l'est par la page
    expect(open).toContain("Open · Player · ");
    expect(open).toContain("192.168.1.20:47633");
    expect(open).toContain("Fermer");
  });

  it("appareil : le code à comparer, puis l'attente de l'accord du PC", () => {
    const request: LanRequest = { addr: "192.168.1.20", hostName: "Bureau-2", code: "123 456", watch: false, stage: "compare" };
    const compare = renderToStaticMarkup(createElement(JoinCodeView, { request }));
    expect(compare).toContain("123 456");
    expect(compare).toContain("Le code est le même");
    expect(compare).toContain("Il est différent");
    const waiting = renderToStaticMarkup(createElement(JoinCodeView, { request: { ...request, stage: "confirming" } }));
    expect(waiting).toContain("Bureau-2");
    expect(waiting).toContain("Annuler");
    expect(waiting).not.toContain("Il est différent");
  });
});
