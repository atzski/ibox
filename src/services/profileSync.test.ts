import { describe, expect, it } from "vitest";
import { cardOf, cardSettings, customized, planCardSync, type RemoteCard } from "./profileSync";

describe("carte de joueur suivie par le compte", () => {
  it("la modification la plus récente gagne", () => {
    expect(planCardSync({ remote: 2000, local: 1000, linked: true, customized: true })).toBe("pull");
    expect(planCardSync({ remote: 1000, local: 2000, linked: true, customized: true })).toBe("push");
    expect(planCardSync({ remote: 1000, local: 1000, linked: true, customized: true })).toBe("none");
  });

  it("compte sans carte : celle de l'appareil devient la sienne", () => {
    expect(planCardSync({ remote: null, linked: false, customized: true })).toBe("push");
    expect(planCardSync({ remote: null, linked: false, customized: false })).toBe("push");
  });

  it("première connexion : on demande seulement si l'appareil a déjà sa propre carte", () => {
    expect(planCardSync({ remote: 5000, local: 9000, linked: false, customized: true })).toBe("ask");
    expect(planCardSync({ remote: 5000, linked: false, customized: false })).toBe("pull");
  });

  it("le joueur par défaut n'a pas de carte à garder", () => {
    expect(customized({ profileName: "Joueur", profileAvatar: null })).toBe(false);
    expect(customized({ profileName: "Gé", profileAvatar: null })).toBe(true);
    expect(customized({ profileName: "Joueur", profileAvatar: null, profileCardUpdatedAt: 1 })).toBe(true);
  });

  it("champs envoyés bornés comme le serveur les accepte", () => {
    expect(cardOf({ profileName: "  " + "x".repeat(30), profilePlatform: "../x", profileBannerPosition: 140, profileBadge: "star" }))
      .toEqual({ name: "x".repeat(24), bannerPosition: 100, badge: "star" });
  });

  it("reprise : favoris retrouvés par titre et console, les absents ignorés", () => {
    const remote: RemoteCard = {
      card: { name: "Gé", badge: "star", platform: "n64", bannerPosition: 30 },
      avatar: { type: "image", dataUrl: "data:image/jpeg;base64,AAAA" }, bio: "Salut", accent: "#ff0000", banner: null,
      featuredGames: [{ title: "Super Mario 64", platformId: "n64" }, { title: "Absent", platformId: "ps1" }],
      profileUpdatedAt: 4000,
    };
    const games = [{ id: "g1", title: "Super Mario 64 ", platformId: "n64" }, { id: "g2", title: "Zelda", platformId: "n64" }];
    const next = cardSettings(remote, games);
    expect(next.profileName).toBe("Gé");
    expect(next.profileFeaturedGames).toEqual(["g1"]);
    expect(next.profileBadge).toBe("star");
    expect(next.profileCardUpdatedAt).toBe(4000);
    expect(next.profileAvatar).toEqual(remote.avatar);
  });
});
