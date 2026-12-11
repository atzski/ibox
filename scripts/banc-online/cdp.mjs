// Pilotage d'un iBox d'essai du banc par DevTools (docs/online-multiplayer/BANC.md, checklist).
//   node cdp.mjs <port> eval "<expression asynchrone>"   -> résultat en JSON
//   node cdp.mjs <port> shot <sortie.png>
// Dans l'expression, `invoke(cmd, args)` appelle une commande Tauri de l'iBox (même chemin que l'interface).
import { writeFileSync } from "node:fs";

const [port, cmd, arg] = process.argv.slice(2);

function open(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0;
    const waiting = new Map();
    ws.onopen = () => resolve({
      send(method, params = {}) {
        return new Promise((ok, ko) => { waiting.set(++id, { ok, ko }); ws.send(JSON.stringify({ id, method, params })); });
      },
      close() { ws.close(); },
    });
    ws.onerror = () => reject(new Error("connexion DevTools impossible"));
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      const w = msg.id && waiting.get(msg.id);
      if (w) { waiting.delete(msg.id); msg.error ? w.ko(new Error(msg.error.message)) : w.ok(msg.result); }
    };
  });
}

async function evaluate(c, expression) {
  const r = await c.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === "page");
let c = null;
for (const t of targets) {
  const k = await open(t.webSocketDebuggerUrl);
  const label = await evaluate(k, "window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label ?? ''").catch(() => "");
  if (label === "main") { c = k; break; }
  k.close();
}
if (!c) throw new Error("fenêtre principale introuvable");
if (cmd === "eval") {
  const body = `(async () => { const invoke = (c, a) => window.__TAURI_INTERNALS__.invoke(c, a ?? {}); try { return await (${arg}); } catch (e) { return { erreur: e instanceof Error ? e.message : e }; } })()`;
  try {
    console.log(JSON.stringify(await evaluate(c, body), null, 1));
  } catch (e) {
    console.log(JSON.stringify({ erreur: String(e.message ?? e) }));
  }
} else if (cmd === "shot") {
  const shot = await c.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(arg, Buffer.from(shot.data, "base64"));
}
c.close();
