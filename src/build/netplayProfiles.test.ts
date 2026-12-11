import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Script de signature des profils du jeu en ligne (docs/ONLINE-MULTIPLAYER.md §7.5). */
interface Envelope { format: number; body: string; signature: string }
interface Script {
  check(p: unknown): string[];
  signProfiles(text: string, key: string): Envelope;
  verifyEnvelope(e: unknown, pub: string): { version: number };
  publicKeyB64(key: string): string;
  forbiddenKeyPlace(path: string): boolean;
}
const SCRIPT = "../../scripts/netplay-profiles.mjs";
const load = () => import(/* @vite-ignore */ SCRIPT) as Promise<Script>;

const profiles = readFileSync("src-tauri/resources/netplay-profiles.json", "utf8");
const pem = () => generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }).toString();

describe("profils du jeu en ligne signés", () => {
  it("le fichier embarqué suit les règles", async () => {
    const s = await load();
    expect(s.check(JSON.parse(profiles))).toEqual([]);
    expect(s.check({ ...JSON.parse(profiles), version: 0 })).not.toEqual([]);
  });

  it("signature valide, falsifiée, absente", async () => {
    const s = await load();
    const key = pem();
    const pub = s.publicKeyB64(key);
    const env = s.signProfiles(profiles, key);
    expect(s.verifyEnvelope(env, pub).version).toBe(JSON.parse(profiles).version);
    expect(() => s.verifyEnvelope({ ...env, body: env.body.replace('"maxPlayers":4', '"maxPlayers":8') }, pub)).toThrow("Signature invalide.");
    expect(() => s.verifyEnvelope(env, s.publicKeyB64(pem()))).toThrow("Signature invalide.");
    expect(() => s.verifyEnvelope({ ...env, signature: "" }, pub)).toThrow("Signature absente.");
  });

  it("refuse des profils invalides et une clé rangée dans le dépôt", async () => {
    const s = await load();
    const bad = JSON.stringify({ ...JSON.parse(profiles), games: { abc: {} } });
    expect(() => s.signProfiles(bad, pem())).toThrow(/CRC/);
    expect(s.forbiddenKeyPlace("src-tauri")).toBe(true);
  });

  it("l'enveloppe d'exemple vérifiée par iBox vient de ce script", async () => {
    const s = await load();
    const env = JSON.parse(readFileSync("docs/online-multiplayer/fixtures/netplay-profiles-signed.json", "utf8"));
    const pub = readFileSync("docs/online-multiplayer/fixtures/netplay-profiles-test-key.pub.txt", "utf8").trim();
    expect(s.verifyEnvelope(env, pub).version).toBeGreaterThanOrEqual(1);
  });
});
