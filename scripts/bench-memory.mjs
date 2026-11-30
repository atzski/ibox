// Banc de mémoire : accueil, étagère 3D, fiche avec boîtier 3D, puis allers-retours (fuites).
// Même méthode que scripts/bench-design.mjs : build de mesure servi en local, Chrome sans fenêtre
// piloté par le protocole DevTools, aucune dépendance (Node 24).
//   VITE_IBOX_BENCH=1 npx vite build --outDir <dossier>
//   node scripts/bench-memory.mjs --dist <dossier> --out mem.json [--settings '{"perfPreset":"light"}'] [--loops 5] [--gpu swiftshader]
// À chaque étape, après un ramasse-miettes : tas JS, nœuds, contextes WebGL vivants, textures
// vivantes et leur taille estimée (crochets texImage2D/texStorage2D/deleteTexture), URL blob non
// révoquées, sons décodés encore référencés, et mémoire privée des processus de Chrome par type
// (navigateur, rendu, GPU), lue par Windows. Ne jamais mesurer pendant une compilation.
import { createServer } from "node:http";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, extname } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "1"]] : acc), []));
const dist = args.dist;
const W = +(args.w ?? 1280), H = +(args.h ?? 800), LOOPS = +(args.loops ?? 5);
const port = 1500 + Math.floor(Math.random() * 400), dbg = 9400 + Math.floor(Math.random() * 400);
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json", ".wasm": "application/wasm", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".jpg": "image/jpeg", ".glb": "model/gltf-binary", ".ttf": "font/ttf" };
const server = createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let f = join(dist, p);
  if (!existsSync(f) || p === "/") f = join(dist, "index.html");
  try {
    res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream" });
    res.end(await readFile(f));
  } catch { res.writeHead(404); res.end(); }
}).listen(port);

const profile = await mkdtemp(join(tmpdir(), "ibox-mem-"));
const gpu = args.gpu === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"];
const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", [
  `--remote-debugging-port=${dbg}`, `--user-data-dir=${profile}`, "--headless=new", "--enable-precise-memory-info", "--no-first-run", "--disable-extensions",
  "--autoplay-policy=no-user-gesture-required", `--window-size=${W},${H}`, "--disable-background-timer-throttling", "--disable-renderer-backgrounding", ...gpu, "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ver;
for (let i = 0; i < 50 && !ver; i++) { await sleep(200); ver = await fetch(`http://127.0.0.1:${dbg}/json/version`).then((r) => r.json()).catch(() => null); }
const tgt = await fetch(`http://127.0.0.1:${dbg}/json/new?about:blank`, { method: "PUT" }).then((r) => r.json());
const ws = new WebSocket(tgt.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0; const pending = new Map();
const events = new Map();
const on = (method, fn) => events.set(method, fn);
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } else if (d.method) events.get(d.method)?.(d.params); };
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); }).then((d) => { if (d.error) throw new Error(method + ": " + d.error.message); return d.result; });
const evalp = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; };

const settings = { setupDone: true, askProfileOnStart: false, lastSeenVersion: "9.9.9", fullscreen: false, autoFetchMetadata: false, notificationsEnabled: false, ...(args.settings ? JSON.parse(args.settings) : {}) };
// crochets posés avant tout script de la page
const hooks = `(() => {
  try { localStorage.setItem("ibox.settings", JSON.stringify({ state: ${JSON.stringify(settings)}, version: 6 })); sessionStorage.setItem("ibox.introPlayed", "1"); } catch {}
  const M = window.__mem = { tex: new Map(), ctx: new Set(), blobs: new Set(), audio: [], blobMade: 0 };
  const dims = (s) => s ? [s.videoWidth || s.naturalWidth || s.displayWidth || s.width || 0, s.videoHeight || s.naturalHeight || s.displayHeight || s.height || 0] : [0, 0];
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext].filter(Boolean)) {
    const p = C.prototype;
    const bind = p.bindTexture; p.bindTexture = function (target, t) { this.__bound = t; return bind.call(this, target, t); };
    const del = p.deleteTexture; p.deleteTexture = function (t) { M.tex.delete(t); return del.call(this, t); };
    const img = p.texImage2D; p.texImage2D = function (...a) {
      if (a[1] === 0 && this.__bound) {
        const [w, h] = a.length >= 9 ? [a[3], a[4]] : dims(a[5]);
        const bitmap = a.length < 9 && typeof ImageBitmap !== "undefined" && a[5] instanceof ImageBitmap;
        M.tex.set(this.__bound, { gl: this, bytes: w * h * 4, w, h, bitmap });
      }
      return img.apply(this, a);
    };
    const st = p.texStorage2D; if (st) p.texStorage2D = function (target, levels, fmt, w, h) {
      if (this.__bound) M.tex.set(this.__bound, { gl: this, bytes: w * h * 4 * (levels > 1 ? 1.33 : 1), w, h });
      return st.call(this, target, levels, fmt, w, h);
    };
  }
  const gc = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) { const c = gc.call(this, type, ...rest); if (c && /webgl/.test(type)) M.ctx.add(c); return c; };
  const mk = URL.createObjectURL; URL.createObjectURL = (o) => { const u = mk(o); M.blobs.add(u); M.blobMade++; return u; };
  const rv = URL.revokeObjectURL; URL.revokeObjectURL = (u) => { M.blobs.delete(u); return rv(u); };
  for (const A of [window.AudioContext, window.OfflineAudioContext].filter(Boolean)) {
    const dec = A.prototype.decodeAudioData;
    A.prototype.decodeAudioData = function (data, ...cb) { return dec.call(this, data, ...cb).then((b) => { M.audio.push(new WeakRef(b)); return b; }); };
  }
  M.read = () => {
    const live = [...M.tex.values()].filter((t) => !t.gl.isContextLost());
    const ctx = [...M.ctx].filter((c) => !c.isContextLost());
    const audio = M.audio.map((r) => r.deref()).filter(Boolean);
    const imgs = [...document.images].filter((i) => i.complete && i.naturalWidth);
    return {
      contexts: ctx.length, canvasesInDom: ctx.filter((c) => c.canvas.isConnected).length,
      textures: live.length, textureMB: +(live.reduce((n, t) => n + t.bytes, 0) / 1048576).toFixed(1),
      bitmapTextureMB: +(live.filter((t) => t.bitmap).reduce((n, t) => n + t.bytes, 0) / 1048576).toFixed(1),
      bigTextures: live.filter((t) => t.w * t.h >= 1024 * 1024).length,
      blobsAlive: M.blobs.size, blobsMade: M.blobMade,
      audioBuffers: audio.length, audioMB: +(audio.reduce((n, b) => n + b.length * b.numberOfChannels * 4, 0) / 1048576).toFixed(1),
      imgs: imgs.length, imgDecodedMB: +(imgs.reduce((n, i) => n + i.naturalWidth * i.naturalHeight * 4, 0) / 1048576).toFixed(1),
      screens: document.querySelectorAll("main > div").length,
      // détail : tailles des textures vivantes, et où sont les canevas WebGL
      sizes: Object.entries(live.reduce((a, t) => ((a[t.w + "x" + t.h] = (a[t.w + "x" + t.h] ?? 0) + 1), a), {})).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => n + "×" + k).join(" "),
      bigImgs: [...imgs].sort((a, b) => b.naturalWidth * b.naturalHeight - a.naturalWidth * a.naturalHeight).slice(0, 5).map((i) => i.naturalWidth + "x" + i.naturalHeight + " affichée " + i.clientWidth + "x" + i.clientHeight + " " + i.src.slice(0, 60)),
      where: ctx.map((c) => c.canvas.width + "x" + c.canvas.height + (c.canvas.isConnected ? " " + String(c.canvas.closest("[class]")?.className ?? "").slice(0, 50) : " (hors page)")),
    };
  };
})();`;

await send("Page.enable");
await send("Runtime.enable");
await send("Performance.enable");
await send("HeapProfiler.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send("Page.addScriptToEvaluateOnNewDocument", { source: hooks });
const metrics = async () => Object.fromEntries((await send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));

/** Mémoire privée (Mo) des processus de ce Chrome, par type (`--type=`), lue par Windows. */
function processes() {
  const ps = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${profile.split("\\").pop()}*' } | ForEach-Object { '{0}|{1}|{2}' -f $_.PrivatePageCount, $_.WorkingSetSize, $_.CommandLine }`;
  const out = execFileSync("powershell", ["-NoProfile", "-Command", ps], { encoding: "utf8" });
  const by = {};
  for (const line of out.split(/\r?\n/).filter(Boolean)) {
    const [priv, wset, cmd] = line.split("|");
    const type = /--type=([\w-]+)/.exec(cmd)?.[1] ?? "browser";
    const kind = type === "utility" ? (/--utility-sub-type=([\w.]+)/.exec(cmd)?.[1] ?? "utility").split(".").pop() : type;
    by[kind] ??= { n: 0, privateMB: 0, workingSetMB: 0, maxMB: 0 };
    by[kind].n++;
    by[kind].maxMB = Math.max(by[kind].maxMB, Math.round(+priv / 1048576));
    by[kind].privateMB += +priv / 1048576;
    by[kind].workingSetMB += +wset / 1048576;
  }
  let total = 0;
  for (const k of Object.keys(by)) { by[k].privateMB = Math.round(by[k].privateMB); by[k].workingSetMB = Math.round(by[k].workingSetMB); total += by[k].privateMB; }
  return { totalPrivateMB: total, ...by };
}

const out = { label: args.label ?? "", settings: args.settings ?? "", steps: [] };
/** Étape mesurée : ramasse-miettes, puis tas, crochets et processus. */
/**
 * --dump : vidage mémoire détaillé de Chrome (memory-infra), allocateurs de premier niveau par
 * processus (gpu, cc, skia, partition_alloc, v8, shared_image…), en Mo. Pour savoir ce que la
 * mémoire privée du processus GPU ou de la page contient vraiment.
 */
const dump = async () => {
  const chunks = [];
  on("Tracing.dataCollected", (p) => chunks.push(...p.value));
  const done = new Promise((r) => on("Tracing.tracingComplete", r));
  await send("Tracing.start", { traceConfig: { includedCategories: ["disabled-by-default-memory-infra"], excludedCategories: ["*"], memoryDumpConfig: { triggers: [] } }, transferMode: "ReportEvents" });
  await send("Tracing.requestMemoryDump", { deterministic: true, levelOfDetail: "detailed" });
  await send("Tracing.end");
  await done;
  const names = {};
  for (const e of chunks) if (e.ph === "M" && e.name === "process_name") names[e.pid] = e.args.name;
  const by = {};
  for (const e of chunks) {
    const dumps = e.ph === "v" && e.args?.dumps?.allocators;
    if (!dumps) continue;
    const proc = (names[e.pid] ?? e.pid) + "";
    for (const [name, a] of Object.entries(dumps)) {
      if (name.split("/").length > (args.dump === "2" ? 2 : 1)) continue;
      const size = parseInt(a.attrs?.size?.value ?? "0", 16) / 1048576;
      if (size < 4) continue;
      (by[proc] ??= {})[name] = +((by[proc][name] ?? 0) + size).toFixed(0);
    }
  }
  return by;
};

/**
 * --layers : calques composités de la page (chacun a ses tuiles en mémoire graphique). Nombre,
 * surface totale en mégapixels et les plus grands, avec l'élément qui les crée.
 */
const layers = async () => {
  const got = new Promise((r) => on("LayerTree.layerTreeDidChange", r));
  await send("LayerTree.enable");
  await send("DOM.getDocument", { depth: 0 });
  const { layers: list = [] } = await Promise.race([got, sleep(3000).then(() => ({}))]);
  await send("LayerTree.disable");
  const drawn = list.filter((l) => l.drawsContent);
  const top = [];
  for (const l of [...drawn].sort((a, b) => b.width * b.height - a.width * a.height).slice(0, 12)) {
    let who = "?";
    if (l.backendNodeId) {
      try {
        const { object } = await send("DOM.resolveNode", { backendNodeId: l.backendNodeId });
        const r = await send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: "function () { const e = this.nodeType === 1 ? this : this.parentElement; return e ? e.tagName.toLowerCase() + '.' + String(e.className?.baseVal ?? e.className).slice(0, 70) : '#' + this.nodeName; }", returnByValue: true });
        who = r.result.value;
      } catch { /* nœud parti */ }
    }
    top.push(`${l.width}x${l.height} ${who}`);
  }
  return { count: list.length, drawn: drawn.length, megapixels: +(drawn.reduce((n, l) => n + l.width * l.height, 0) / 1e6).toFixed(1), top };
};

/** --shot <préfixe> : capture de l'écran à l'accueil, sur l'étagère et sur la fiche (vérification du rendu). */
const shot = async (name) => {
  if (!args.shot) return;
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  await writeFile(`${args.shot}-${name}.png`, Buffer.from(data, "base64"));
};

const snap = async (name) => {
  if (name === "accueil" || name === "etagere" || name === "fiche") await shot(name);
  await send("HeapProfiler.collectGarbage");
  await sleep(600);
  const m = await metrics();
  const r = await evalp("__mem.read()");
  const step = { step: name, heapMB: +(m.JSHeapUsedSize / 1048576).toFixed(1), nodes: m.Nodes, listeners: m.JSEventListeners, ...r, proc: processes() };
  out.steps.push(step);
  if (args.layers && (name === "accueil" || name === "etagere" || name === "fiche")) {
    step.layers = await layers();
    console.log(`    calques ${step.layers.count} (${step.layers.drawn} dessinés, ${step.layers.megapixels} Mpx)`);
    for (const t of step.layers.top) console.log(`      ${t}`);
  }
  if (args.dump && (name === "accueil" || name === "etagere" || name.startsWith("repos"))) {
    step.dump = await dump();
    for (const [proc, a] of Object.entries(step.dump)) console.log(`    ${proc}: ${Object.entries(a).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  }
  if (args.detail) console.log(`    textures ${step.sizes}\n    canevas ${step.where.join(" | ")}\n    images ${step.bigImgs.join(" | ")}`);
  console.log(`${name.padEnd(22)} tas ${String(step.heapMB).padStart(6)} Mo · ${step.contexts} ctx · ${step.textures} tex ${step.textureMB} Mo · blobs ${step.blobsAlive} · audio ${step.audioMB} Mo · img ${step.imgDecodedMB} Mo · total ${step.proc.totalPrivateMB} Mo (page ${step.proc.renderer?.maxMB ?? "?"}, rendus ${step.proc.renderer?.privateMB ?? "?"}, gpu ${step.proc["gpu-process"]?.privateMB ?? "?"})`);
};
const go = (route) => evalp(`(__ibox.useNav.getState().go(${JSON.stringify(route)}), true)`);

await send("Page.navigate", { url: `http://127.0.0.1:${port}/${args.query ?? ""}` });
for (let i = 0; i < 150; i++) { await sleep(100); if (await evalp("!!window.__ibox && document.querySelectorAll('[data-focusable]').length > 3").catch(() => false)) break; }
// une bibliothèque de taille réelle : jeux de démonstration + jeux de synthèse, sur une console
const N = +(args.games ?? 400);
await evalp(`(() => { const L = __ibox.useLibrary; const d = __ibox.DEMO_GAMES; const extra = []; for (let i = 0; i < ${N}; i++) { const g = d[i % d.length]; extra.push({ ...g, id: "bench-" + i, platformId: "gamecube", title: g.title + " " + (i + 2), sortTitle: (g.sortTitle ?? g.title) + " " + String(i + 2).padStart(4, "0"), art: { ...g.art, palette: [...g.art.palette].reverse() } }); } L.setState({ games: [...d, ...extra] }); return true; })()`);
out.perf = await evalp(`({ perf: document.documentElement.dataset.perf ?? null, tier: document.documentElement.dataset.tier ?? null, gl: (() => { try { const g = document.createElement("canvas").getContext("webgl2"); const e = g.getExtension("WEBGL_debug_renderer_info"); const r = e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : "?"; g.getExtension("WEBGL_lose_context")?.loseContext(); return r; } catch { return "aucun"; } })() })`);
console.log(JSON.stringify(out.perf));
await sleep(6000);
await snap("accueil");
const ids = await evalp(`__ibox.useLibrary.getState().games.filter((g) => g.platformId === "gamecube").map((g) => g.id).slice(0, 40)`);
await go({ name: "library", platformId: "gamecube" });
await sleep(6000);
await snap("etagere");
await go({ name: "game", gameId: ids[0] });
await sleep(5000);
await snap("fiche");
await go({ name: "home" });
await sleep(4000);
await snap("retour-accueil");
for (let k = 1; k <= LOOPS; k++) {
  await go({ name: "library", platformId: "gamecube" });
  await sleep(2500);
  // l'étagère défile : de nouveaux boîtiers se peignent
  for (let j = 0; j < 6; j++) { await evalp(`(document.querySelector('[data-focus-id="shelf"]')?.focus(), true)`); await send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 }); await sleep(250); }
  await go({ name: "game", gameId: ids[k] });
  await sleep(3000);
  await go({ name: "home" });
  await sleep(2500);
  await snap(`aller-retour ${k}`);
}
await sleep(20000);
await snap("repos 20 s");
// veille de l'interface (partie en cours) : textures rendues, images oubliées (build qui l'expose)
if (await evalp(`typeof __ibox.setWindowHidden === "function"`)) {
  await evalp(`(__ibox.setWindowHidden(true), true)`);
  await sleep(3000);
  await snap("veille");
  await evalp(`(__ibox.setWindowHidden(false), true)`);
  await sleep(3000);
  await snap("reveil");
}
await writeFile(args.out, JSON.stringify(out, null, 1));
ws.close(); chrome.kill(); server.close();
process.exit(0);
