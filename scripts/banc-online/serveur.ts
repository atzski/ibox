/**
 * Banc d'essai du jeu en ligne (docs/online-multiplayer/BANC.md) : iNetbox et iRelay en local,
 * sur ce PC seul, avec des comptes de test amis entre eux.
 *
 * Lancement (depuis services/inetbox, où tsx est installé) :
 *   node --import tsx ../../scripts/banc-online/serveur.ts [--port 4390] [--comptes 2] [--sans-relais] [--sortie fichier.json]
 *
 * Imprime une ligne JSON sur la sortie standard :
 *   { "base": "http://127.0.0.1:4390", "relay": {id,udp,ws} | null, "accounts": [{username,password,id,token,friendCode}] }
 * puis tient les serveurs jusqu'à la fermeture de l'entrée standard (ou Ctrl+C).
 * La base est en mémoire : rien n'est écrit, chaque lancement repart de zéro.
 */
import { writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { buildApp } from '../../services/inetbox/src/app.js';
import { migrate, openDatabase } from '../../services/inetbox/src/db.js';
import { startRelay } from '../../services/inetbox/src/relay/server.js';
import { parseKeys } from '../../services/inetbox/src/relay/ticket.js';
import { TICKET_TTL } from '../../services/inetbox/src/relay/routes.js';

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const flag = (name: string) => args.includes(name);
const port = Number(opt('--port') ?? 0);
const count = Math.min(Math.max(Number(opt('--comptes') ?? 2), 0), 8);
const withRelay = !flag('--sans-relais');
const out = opt('--sortie');
// mot de passe de test, propre au banc (jamais un vrai compte)
const password = 'banc-online-essai-42!';

const keys = parseKeys(`k1:${randomBytes(32).toString('base64url')}`);
const relay = withRelay ? await startRelay({ id: 'banc', keys, udpHost: '127.0.0.1', httpHost: '127.0.0.1', udpPort: 0, httpPort: 0 }) : null;
const server = relay ? { id: 'banc', udp: `127.0.0.1:${relay.udpPort}`, ws: `ws://127.0.0.1:${relay.httpPort}/v1/relay` } : null;

const db = await openDatabase();
await migrate(db);
const app = await buildApp(db, { logger: false, relay: server ? { servers: [server], keys, ttlSec: TICKET_TTL } : null });
await app.listen({ host: '127.0.0.1', port });
const address = app.server.address();
const base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : port}`;

async function call(method: string, path: string, token?: string, body?: object) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} : ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

type Account = { username: string; password: string; id: string; token: string; friendCode: string };
const accounts: Account[] = [];
for (let n = 1; n <= count; n++) {
  const username = `banc${n}`;
  const r = await call('POST', '/v1/auth/register', undefined, { username, displayName: `Banc ${n}`, password });
  accounts.push({ username, password, id: r.user.id, token: r.token, friendCode: r.user.friendCode });
}
// les deux premiers comptes sont amis ; les suivants restent des inconnus (salons publics)
if (accounts.length >= 2) {
  const [a, b] = accounts;
  await call('POST', '/v1/friend-requests', a.token, { friendCode: b.friendCode });
  await call('POST', `/v1/friend-requests/${a.id}/accept`, b.token);
}

const info = { base, relay: server, accounts };
if (out) writeFileSync(out, JSON.stringify(info, null, 2));
console.log(JSON.stringify(info));

let closing = false;
const stop = async () => {
  if (closing) return;
  closing = true;
  await app.close();
  await relay?.close();
  // base en mémoire : la fin du processus suffit (fermer PGlite ici lève une erreur sans conséquence)
  process.exit(0);
};
process.stdin.resume();
process.stdin.on('end', stop);
process.stdin.on('close', stop);
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
