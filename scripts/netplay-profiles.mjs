// Profils de jeu du jeu en ligne servis par iNetbox, signés (docs/ONLINE-MULTIPLAYER.md §7.5).
//
//   node scripts/netplay-profiles.mjs keygen <dossier hors du dépôt>
//       crée la clé de publication (ibox-netplay-profiles.key, PKCS#8) et affiche sa clé publique,
//       à recopier dans PUBLISHER_KEYS (src-tauri/src/netplay/signed_profiles.rs).
//   node scripts/netplay-profiles.mjs sign --key <fichier .key> [--in <profils.json>] [--out <enveloppe>]
//       signe le fichier de profils (par défaut src-tauri/resources/netplay-profiles.json) vers
//       services/inetbox/netplay-profiles.signed.json, servi par GET /v1/netplay/profiles.
//   node scripts/netplay-profiles.mjs verify --pub <clé publique> [--file <enveloppe>]
//
// Aucune dépendance : node:crypto. La clé privée ne doit jamais entrer dans le dépôt ni dans le coffre.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const CONTEXT = "ibox-netplay-profiles/1";
export const FORMAT = 1;
export const MAX_BYTES = 256 * 1024;
const MAX_PLAYERS = 16;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_IN = join(root, "src-tauri", "resources", "netplay-profiles.json");
const DEFAULT_OUT = join(root, "services", "inetbox", "netplay-profiles.signed.json");
const KEY_FILE = "ibox-netplay-profiles.key";

const signedBytes = (body) => Buffer.from(`${CONTEXT}\n${body}`, "utf8");

/** Clé publique brute en base64url (43 caractères), format d'iBox. */
export function publicKeyB64(key) {
  return createPublicKey(key).export({ format: "jwk" }).x;
}

function publicFromB64(b64) {
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: b64 }, format: "jwk" });
}

/** Mêmes règles que `profiles::validate` côté iBox ; rend la liste des défauts. */
export function check(profiles) {
  const flaws = [];
  const isCores = (c) => Array.isArray(c) && c.length <= 8 && c.every((x) => typeof x === "string" && /^[A-Za-z0-9_]{1,64}$/.test(x));
  const isMax = (m) => Number.isInteger(m) && m >= 2 && m <= MAX_PLAYERS;
  const isNote = (n) => n === undefined || n === null || (typeof n === "string" && [...n].length <= 300);
  const isSupport = (s) => ["ok", "discouraged", "unsupported"].includes(s);
  const profile = (where, p) => {
    if (!p || !isSupport(p.netplay)) flaws.push(`${where} : netplay`);
    if (!p || !isMax(p.maxPlayers)) flaws.push(`${where} : maxPlayers`);
    if (!p || !isCores(p.cores)) flaws.push(`${where} : cores`);
    if (p && !isNote(p.note)) flaws.push(`${where} : note`);
  };
  if (profiles?.v !== 1) flaws.push("v doit valoir 1");
  if (!Number.isSafeInteger(profiles?.version) || profiles.version < 1) flaws.push("version : entier positif attendu");
  profile("default", profiles?.default);
  const platforms = Object.entries(profiles?.platforms ?? {});
  if (platforms.length === 0) flaws.push("platforms vide");
  for (const [id, p] of platforms) profile(`platforms.${id}`, p);
  for (const [id, p] of Object.entries(profiles?.dolphin ?? {})) profile(`dolphin.${id}`, p);
  for (const [crc, o] of Object.entries(profiles?.games ?? {})) {
    if (!/^[0-9A-F]{8}$/.test(crc)) flaws.push(`games.${crc} : CRC en 8 chiffres hexadécimaux majuscules`);
    if (o.netplay !== undefined && !isSupport(o.netplay)) flaws.push(`games.${crc} : netplay`);
    if (o.maxPlayers !== undefined && !isMax(o.maxPlayers)) flaws.push(`games.${crc} : maxPlayers`);
    if (o.cores !== undefined && !isCores(o.cores)) flaws.push(`games.${crc} : cores`);
    if (!isNote(o.note)) flaws.push(`games.${crc} : note`);
  }
  return flaws;
}

/** Enveloppe signée du texte `profilesText` (JSON relu puis écrit sans espaces). */
export function signProfiles(profilesText, privateKey) {
  const profiles = JSON.parse(profilesText);
  const flaws = check(profiles);
  if (flaws.length) throw new Error(`Profils invalides :\n- ${flaws.join("\n- ")}`);
  const body = JSON.stringify(profiles);
  const signature = sign(null, signedBytes(body), createPrivateKey(privateKey)).toString("base64url");
  const envelope = { format: FORMAT, body, signature };
  if (Buffer.byteLength(JSON.stringify(envelope)) > MAX_BYTES) throw new Error("Enveloppe trop grande (256 Ko au plus).");
  return envelope;
}

/** Vérifie une enveloppe contre une clé publique base64url ; rend les profils ou lève une erreur. */
export function verifyEnvelope(envelope, publicB64) {
  if (envelope?.format !== FORMAT || typeof envelope.body !== "string") throw new Error("Enveloppe mal formée.");
  if (typeof envelope.signature !== "string" || envelope.signature === "") throw new Error("Signature absente.");
  const ok = verify(null, signedBytes(envelope.body), publicFromB64(publicB64), Buffer.from(envelope.signature, "base64url"));
  if (!ok) throw new Error("Signature invalide.");
  return JSON.parse(envelope.body);
}

/** Dossier interdit pour une clé privée : le dépôt (ou un worktree) et le coffre Obsidian. */
export function forbiddenKeyPlace(path) {
  const p = resolve(path).toLowerCase() + sep;
  const repo = root.toLowerCase() + sep;
  const main = repo.split(`${sep}.claude${sep}worktrees${sep}`)[0];
  return p.startsWith(repo) || p.startsWith(main.endsWith(sep) ? main : main + sep) || /[\\/]coffre[\\/]/i.test(p);
}

function args(list) {
  const out = { _: [] };
  for (let i = 0; i < list.length; i++) {
    if (list[i].startsWith("--")) out[list[i].slice(2)] = list[++i];
    else out._.push(list[i]);
  }
  return out;
}

function main() {
  const a = args(process.argv.slice(2));
  const cmd = a._[0];
  if (cmd === "keygen") {
    const dir = a._[1];
    if (!dir) throw new Error("Dossier de la clé manquant.");
    if (forbiddenKeyPlace(dir)) throw new Error("La clé privée ne va ni dans le dépôt ni dans le coffre.");
    const file = join(resolve(dir), KEY_FILE);
    if (existsSync(file)) throw new Error(`${file} existe déjà : rien n'est écrasé.`);
    mkdirSync(resolve(dir), { recursive: true });
    const { privateKey } = generateKeyPairSync("ed25519");
    writeFileSync(file, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600, flag: "wx" });
    console.log(`Clé privée : ${file}`);
    console.log(`Clé publique (PUBLISHER_KEYS) : ${publicKeyB64(privateKey)}`);
    return;
  }
  if (cmd === "sign") {
    if (!a.key) throw new Error("--key <fichier .key> manquant.");
    if (forbiddenKeyPlace(a.key)) throw new Error("Clé privée trouvée dans le dépôt ou le coffre : la déplacer d'abord.");
    const input = resolve(a.in ?? DEFAULT_IN);
    const output = resolve(a.out ?? DEFAULT_OUT);
    const key = readFileSync(a.key, "utf8");
    const envelope = signProfiles(readFileSync(input, "utf8"), key);
    const version = JSON.parse(envelope.body).version;
    if (existsSync(output)) {
      const previous = JSON.parse(JSON.parse(readFileSync(output, "utf8")).body).version;
      if (!(version > previous)) throw new Error(`version ${version} : elle doit dépasser celle déjà signée (${previous}).`);
    }
    const pub = publicKeyB64(key);
    verifyEnvelope(envelope, pub);
    writeFileSync(output, `${JSON.stringify(envelope, null, 1)}\n`);
    console.log(`Profils version ${version} signés : ${output}`);
    console.log(`Clé publique de signature : ${pub} (doit figurer dans PUBLISHER_KEYS)`);
    return;
  }
  if (cmd === "verify") {
    if (!a.pub) throw new Error("--pub <clé publique> manquant.");
    const file = resolve(a.file ?? DEFAULT_OUT);
    const profiles = verifyEnvelope(JSON.parse(readFileSync(file, "utf8")), a.pub);
    console.log(`Signature valide, profils version ${profiles.version}.`);
    return;
  }
  console.log("Usage : keygen <dossier> | sign --key <fichier> [--in] [--out] | verify --pub <clé> [--file]");
  process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
