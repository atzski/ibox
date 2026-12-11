// Banc de fluidité d'iBox Android (docs/design/fluidite-android.md). Même méthode que
// scripts/bench-design.mjs (docs/HANDHELD.md §4) : build de mesure servi en local, Chrome sans
// fenêtre piloté par le protocole DevTools, processeur bridé, AYN Thor simulée (`?device=thor`,
// écran du haut 960 × 540 à densité 2, écran du bas 620 × 540 dans un second onglet).
//   VITE_IBOX_BENCH=1 npx vite build --minify false --outDir <dossier>
//   node scripts/bench-android.mjs --dist <dossier> --label avant --out avant.json
// Options : --cpu 4 [--shots <dossier>] [--games 400] [--settings '{...}'] [--css "<règles>"] [--profile <scénario>] [--only a,b]
// En plus de bench-design : temps de démarrage, surface repeinte par seconde (`paintMpx`, mégapixels
// physiques : ce que le GPU d'une Thor refait à chaque image), couches composées (`layers`), nœuds
// du DOM, images décodées plus grandes que leur affichage. Le GPU ne se bride pas : la surface
// repeinte et les couches sont l'indicateur à suivre pour l'Adreno, le fil principal pour le reste.
import { createServer } from "node:http";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, extname } from "node:path";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "1"]] : acc), []));
const dist = args.dist;
const CPU = +(args.cpu ?? 4);
const DPR = 2;
const TOP = { w: 960, h: 540 }, BOTTOM = { w: 620, h: 540 };
const only = args.only ? new Set(args.only.split(",")) : null;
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

const profileDir = await mkdtemp(join(tmpdir(), "ibox-bench-android-"));
const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", [
  `--remote-debugging-port=${dbg}`, `--user-data-dir=${profileDir}`, "--headless=new", "--enable-precise-memory-info", "--no-first-run", "--disable-extensions",
  "--autoplay-policy=no-user-gesture-required", `--window-size=${TOP.w},${TOP.h}`, "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ver;
for (let i = 0; i < 50 && !ver; i++) { await sleep(200); ver = await fetch(`http://127.0.0.1:${dbg}/json/version`).then((r) => r.json()).catch(() => null); }

/** Un onglet piloté (écran du haut ou du bas). */
async function openTab() {
  const tgt = await fetch(`http://127.0.0.1:${dbg}/json/new?about:blank`, { method: "PUT" }).then((r) => r.json());
  const ws = new WebSocket(tgt.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let seq = 0; const pending = new Map();
  const t = { trace: [], traceDone: null };
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); return; }
    if (d.method === "Tracing.dataCollected") t.trace.push(...d.params.value);
    else if (d.method === "Tracing.tracingComplete") t.traceDone?.();
  };
  t.send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); }).then((d) => { if (d.error) throw new Error(method + ": " + d.error.message); return d.result; });
  t.eval = async (expr) => { const r = await t.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; };
  t.close = () => ws.close();
  return t;
}

const settings = { setupDone: true, askProfileOnStart: false, soundEnabled: false, ambienceEnabled: false, fullscreen: false, libraryView: "grid", autoFetchMetadata: false, notificationsEnabled: false, lastSeenVersion: "99.0.0", ...(args.settings ? JSON.parse(args.settings) : {}) };
const recorder = `(() => {
  if (!sessionStorage.getItem("bench-seeded")) { try { localStorage.setItem("ibox.settings", JSON.stringify({ state: ${JSON.stringify(settings)}, version: 6 })); sessionStorage.setItem("bench-seeded", "1"); } catch {} }
  const B = window.__bench = { frames: [], lt: [], t0: performance.now() };
  const loop = (t) => { B.frames.push(t); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => B.lt.push([e.startTime, e.duration]))).observe({ type: "longtask", buffered: true }); } catch {}
  B.reset = () => { B.frames = []; B.lt = []; };
  B.read = () => {
    const f = B.frames; const iv = []; for (let i = 1; i < f.length; i++) iv.push(f[i] - f[i - 1]);
    const span = f.length > 1 ? (f[f.length - 1] - f[0]) / 1000 : 1; const s = [...iv].sort((a, b) => a - b);
    return { fps: +(iv.length / span).toFixed(1), p95: +(s[Math.floor(s.length * 0.95)] ?? 0).toFixed(1), worst: +(s[s.length - 1] ?? 0).toFixed(0),
      over16: iv.filter((x) => x > 16.8).length, over33: iv.filter((x) => x > 33.4).length,
      longtasks: B.lt.length, longMs: Math.round(B.lt.reduce((a, b) => a + b[1], 0)), heapMB: +((performance.memory?.usedJSHeapSize ?? 0) / 1048576).toFixed(1) };
  };
})();`;

async function prepare(t, size) {
  await t.send("Page.enable");
  await t.send("Runtime.enable");
  await t.send("Performance.enable");
  await t.send("Emulation.setDeviceMetricsOverride", { width: size.w, height: size.h, deviceScaleFactor: DPR, mobile: true });
  await t.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await t.send("Emulation.setCPUThrottlingRate", { rate: CPU });
  await t.send("Page.addScriptToEvaluateOnNewDocument", { source: recorder });
  if (args.css) await t.send("Page.addScriptToEvaluateOnNewDocument", { source: `document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = ${JSON.stringify(args.css)}; document.head.appendChild(s); });` });
}

const metrics = async (t) => Object.fromEntries((await t.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
const topSelf = (p) => {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const self = new Map();
  p.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (p.timeDeltas[i] ?? 0)));
  const agg = new Map();
  for (const [id, us] of self) {
    const f = byId.get(id).callFrame;
    const k = `${f.functionName || "(anonyme)"} ${f.url.split("/").pop()}:${f.lineNumber + 1}`;
    agg.set(k, (agg.get(k) ?? 0) + us);
  }
  return [...agg].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, us]) => `${(us / 1000).toFixed(0).padStart(6)} ms  ${k}`);
};
/** Repeints (événements Paint : surface en mégapixels physiques par seconde), rastérisation, décodage d'images. */
const VIEW = TOP.w * TOP.h * DPR * DPR;
const paintStats = (events, wall) => {
  let area = 0, paints = 0, rasterUs = 0, decodeUs = 0, layerUs = 0;
  for (const e of events) {
    if (e.name === "Paint" && e.ph === "X") {
      paints++;
      const q = e.args?.data?.clip;
      if (q && q.length >= 8) { const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]]; area += Math.min(VIEW, (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))); }
    } else if (e.name === "RasterTask" && e.dur) rasterUs += e.dur;
    else if ((e.name === "Decode Image" || e.name === "ImageDecodeTask") && e.dur) decodeUs += e.dur;
    else if ((e.name === "UpdateLayerTree" || e.name === "Layerize" || e.name === "PrePaint") && e.dur) layerUs += e.dur;
  }
  // clip en pixels physiques (la densité est déjà comptée)
  return { paintMpx: +(area / 1e6 / wall).toFixed(1), paints, rasterMs: Math.round(rasterUs / 1000), decodeMs: Math.round(decodeUs / 1000), layerMs: Math.round(layerUs / 1000) };
};
const shots = args.shots ?? null;
const shot = async (t, name) => { if (!shots) return; const { data } = await t.send("Page.captureScreenshot", { format: "png" }); await writeFile(join(shots, name + ".png"), Buffer.from(data, "base64")); };
let current = "";
/** Mesure une fenêtre de `ms` pendant laquelle `action` agit, sur l'onglet `t`. */
const measure = async (t, ms, action) => {
  const prof = args.profile && args.profile === current;
  if (prof) { await t.send("Profiler.enable"); await t.send("Profiler.setSamplingInterval", { interval: 200 }); await t.send("Profiler.start"); }
  await t.eval("__bench.reset()");
  t.trace = [];
  await t.send("Tracing.start", { categories: "devtools.timeline,disabled-by-default-devtools.timeline", transferMode: "ReportEvents" });
  const a = await metrics(t);
  const t0 = Date.now();
  if (action) await action(ms);
  const left = ms - (Date.now() - t0); if (left > 0) await sleep(left);
  const b = await metrics(t);
  const r = await t.eval("__bench.read()");
  const wall = b.Timestamp - a.Timestamp;
  r.busyPct = Math.round(((b.TaskDuration - a.TaskDuration) / wall) * 100);
  r.scriptPct = Math.round(((b.ScriptDuration - a.ScriptDuration) / wall) * 100);
  r.stylePct = Math.round((((b.RecalcStyleDuration - a.RecalcStyleDuration) + (b.LayoutDuration - a.LayoutDuration)) / wall) * 100);
  await new Promise((ok) => { t.traceDone = ok; t.send("Tracing.end"); });
  Object.assign(r, paintStats(t.trace, wall));
  r.dom = await t.eval(`document.getElementsByTagName("*").length`);
  if (prof) { const { profile } = await t.send("Profiler.stop"); r.top = topSelf(profile); }
  return r;
};
const want = (name) => { current = name; return !only || only.has(name); };
const key = async (t, k, code = k, vk = 0) => { await t.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk }); await t.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }); };
const KEYS = { ArrowRight: 39, ArrowLeft: 37, ArrowDown: 40, ArrowUp: 38, Enter: 13, Escape: 27, F1: 112, "/": 191 };
const press = (t, k) => key(t, k, k === "/" ? "Slash" : k, KEYS[k] ?? 0);
const repeat = (every, step) => async (ms) => { const end = Date.now() + ms - every / 2; let i = 0; while (Date.now() < end) { await step(i++); await sleep(every); } };
const go = (t, route) => t.eval(`(__ibox.useNav.getState().go(${JSON.stringify(route)}), true)`);
/** Images décodées bien plus grandes que leur affichage (pixels physiques), et leur poids en mémoire. */
const imageAudit = (t) => t.eval(`(() => { const dpr = devicePixelRatio; const big = []; let n = 0, over = 0, mb = 0, waste = 0; for (const i of document.images) { if (!i.naturalWidth || !i.width) continue; n++; const need = i.width * i.height * dpr * dpr, have = i.naturalWidth * i.naturalHeight; mb += have * 4 / 1048576; if (have > need * 2.25) { over++; waste += (have - need) * 4 / 1048576; big.push(i.naturalWidth + "x" + i.naturalHeight + ">" + Math.round(i.width * dpr) + "x" + Math.round(i.height * dpr) + " " + (i.currentSrc.startsWith("data:") ? "data" : i.currentSrc.startsWith("blob:") ? "blob" : i.currentSrc.split("/").pop().slice(0, 40)) + " " + (i.className.baseVal ?? i.className).toString().slice(0, 50)); } } return { images: n, decodedMB: +mb.toFixed(1), tooBig: over, wasteMB: +waste.toFixed(1), big: big.slice(0, 6) }; })()`);

const out = { label: args.label, cpu: CPU, top: TOP, bottom: BOTTOM, dpr: DPR, settings: args.settings ?? "", css: args.css ?? "" };
const top = await openTab();
await prepare(top, TOP);

// ——— Démarrage : de la navigation à une interface utilisable, puis à la fin de l'intro ———
current = "startup";
const startProf = args.profile === "startup";
if (startProf) { await top.send("Profiler.enable"); await top.send("Profiler.setSamplingInterval", { interval: 200 }); await top.send("Profiler.start"); }
const tNav = Date.now();
await top.send("Page.navigate", { url: `http://127.0.0.1:${port}/?device=thor` });
let readyMs = null, introMs = null;
for (let i = 0; i < 300; i++) {
  await sleep(50);
  const s = await top.eval(`({ ready: !!window.__ibox && document.querySelectorAll('[data-focusable]').length > 3, intro: document.documentElement.classList.contains("ibox-intro") })`).catch(() => null);
  if (!s) continue;
  if (s.ready && readyMs === null) readyMs = Date.now() - tNav;
  if (s.ready && !s.intro && introMs === null) introMs = Date.now() - tNav;
  if (readyMs !== null && introMs !== null) break;
}
await sleep(Math.max(0, 6000 - (Date.now() - tNav)));
out.startup = { readyMs, introMs, ...(await top.eval("__bench.read()")) };
out.startup.fcpMs = await top.eval(`Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0)`);
out.startup.jsKB = await top.eval(`Math.round(performance.getEntriesByType("resource").filter((r) => r.name.endsWith(".js")).reduce((a, r) => a + (r.decodedBodySize || 0), 0) / 1024)`);
out.startup.fonts = await top.eval(`[...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family + " " + f.weight).slice(0, 30)`);
if (startProf) { const { profile } = await top.send("Profiler.stop"); out.startup.top = topSelf(profile); }

// une bibliothèque de taille réelle : jeux de démonstration + jeux de synthèse, tous sur une console
const N = +(args.games ?? 400);
await top.eval(`(() => { const L = __ibox.useLibrary; const d = __ibox.DEMO_GAMES; const extra = []; for (let i = 0; i < ${N}; i++) { const g = d[i % d.length]; extra.push({ ...g, id: "bench-" + i, platformId: "gamecube", title: g.title + " " + (i + 2), sortTitle: (g.sortTitle ?? g.title) + " " + String(i + 2).padStart(4, "0"), art: { ...g.art, palette: [...g.art.palette].reverse() } }); } L.setState({ games: [...d, ...extra] }); return true; })()`);
await sleep(4000);
out.perf = await top.eval(`({ perf: document.documentElement.dataset.perf ?? null, tier: document.documentElement.dataset.tier ?? null, platform: document.documentElement.dataset.platform ?? null })`);

// ——— Accueil de l'écran du haut ———
if (want("homeIdle")) {
  out.homeIdle = await measure(top, 3000);
  out.homeIdle.anims = await top.eval(`document.getAnimations().filter((a) => a.playState === "running").map((a) => (a.animationName || a.constructor.name) + " @ " + ((a.effect?.target?.className?.baseVal ?? a.effect?.target?.className) || a.effect?.target?.tagName || "?").toString().slice(0, 70))`);
  out.homeIdle.canvases = await top.eval(`[...document.querySelectorAll("canvas")].map((c) => c.width + "x" + c.height)`);
  out.homeIdle.img = await imageAudit(top);
}
await shot(top, "haut-accueil");
if (want("homeTabs")) out.homeTabs = await measure(top, 5600, repeat(700, (i) => top.eval(`(__ibox.useHomeTab.getState().set(${i % 2 ? '"home"' : '"consoles"'}), true)`)));
await top.eval(`(__ibox.useHomeTab.getState().set("home"), true)`);
await sleep(1200);
if (want("homeNav")) out.homeNav = await measure(top, 3000, repeat(200, (i) => press(top, i % 8 < 4 ? "ArrowRight" : "ArrowLeft")));

// ——— Écran du bas (second onglet, même origine : réglages partagés) ———
if (want("bottomIdle") || want("bottomNav")) {
  const bottom = await openTab();
  await prepare(bottom, BOTTOM);
  const tb = Date.now();
  await bottom.send("Page.navigate", { url: `http://127.0.0.1:${port}/?device=thor&screen=second` });
  let ready = null;
  for (let i = 0; i < 200 && ready === null; i++) { await sleep(50); if (await bottom.eval(`document.querySelectorAll("button, [data-focusable]").length > 2`).catch(() => false)) ready = Date.now() - tb; }
  await sleep(3000);
  current = "bottomIdle";
  if (want("bottomIdle")) {
    out.bottomIdle = await measure(bottom, 3000);
    out.bottomIdle.readyMs = ready;
    out.bottomIdle.anims = await bottom.eval(`document.getAnimations().filter((a) => a.playState === "running").map((a) => (a.animationName || a.constructor.name) + " @ " + ((a.effect?.target?.className?.baseVal ?? a.effect?.target?.className) || a.effect?.target?.tagName || "?").toString().slice(0, 70))`);
    out.bottomIdle.img = await imageAudit(bottom);
  }
  if (want("bottomNav")) out.bottomNav = await measure(bottom, 3000, repeat(200, (i) => press(bottom, i % 8 < 4 ? "ArrowDown" : "ArrowUp")));
  await shot(bottom, "bas-accueil");
  await bottom.send("Page.navigate", { url: "about:blank" });
  bottom.close();
  await top.send("Page.bringToFront");
  await sleep(800);
}

// ——— Étagère ———
if (want("shelfEnter")) out.shelfEnter = await measure(top, 2500, async () => { await go(top, { name: "library", platformId: "gamecube" }); await top.eval(`(__ibox.useSettings.getState().set("libraryView", "shelf"), true)`); });
else { await go(top, { name: "library", platformId: "gamecube" }); await top.eval(`(__ibox.useSettings.getState().set("libraryView", "shelf"), true)`); }
await sleep(1500);
await top.eval(`(document.querySelector('[data-focus-id="shelf"]')?.focus(), true)`);
await shot(top, "etagere");
if (want("shelfIdle")) { out.shelfIdle = await measure(top, 2500); out.shelfIdle.img = await imageAudit(top); }
if (want("shelfNav")) out.shelfNav = await measure(top, 4000, repeat(160, (i) => press(top, i % 16 < 12 ? "ArrowRight" : "ArrowLeft")));
await sleep(800);
if (want("shelfOpen")) { out.shelfOpen = await measure(top, 2500, () => press(top, "Enter")); out.shelfOpen.route = await top.eval(`__ibox.useNav.getState().stack.at(-1).name`); }
await go(top, { name: "home" });
await sleep(1500);

// ——— Grille ———
const toGrid = async () => { await go(top, { name: "library", platformId: "gamecube" }); await top.eval(`(__ibox.useSettings.getState().set("libraryView", "grid"), true)`); };
if (want("gridEnter")) out.gridEnter = await measure(top, 2500, toGrid);
else await toGrid();
await sleep(1500);
await shot(top, "grille");
if (want("gridIdle")) { out.gridIdle = await measure(top, 2500); out.gridIdle.img = await imageAudit(top); }
if (want("gridScroll")) out.gridScroll = await measure(top, 3000, repeat(120, () => top.eval(`(document.querySelector('[data-cover-scroll-root]')?.scrollBy(0, 160), true)`)));
await top.eval(`(document.querySelector('[data-cover-scroll-root]')?.scrollTo(0, 0), true)`);
await sleep(800);
await top.eval(`(document.querySelector('[data-focus-id^="game:"]')?.focus(), true)`);
if (want("gridNav")) out.gridNav = await measure(top, 4000, repeat(140, (i) => press(top, i % 10 < 7 ? "ArrowDown" : "ArrowRight")));
await top.eval(`(document.querySelector('[data-cover-scroll-root]')?.scrollTo(0, 0), true)`);
await sleep(1000);

// ——— Ouverture d'une fiche et retour ———
if (want("openGame")) {
  out.openGame = await measure(top, 2500, () => top.eval(`(document.querySelector('[data-focus-id^="game:"]')?.click(), true)`));
  out.openGame.route = await top.eval(`__ibox.useNav.getState().stack.at(-1).name`);
  await sleep(1000);
  await shot(top, "fiche");
  out.gameIdle = await measure(top, 2500);
  out.gameIdle.canvases = await top.eval(`[...document.querySelectorAll("canvas")].map((c) => c.width + "x" + c.height)`);
  out.backToGrid = await measure(top, 2000, () => top.eval(`(__ibox.useNav.getState().back(), true)`));
}
await sleep(800);

// ——— Paramètres ———
if (want("settingsEnter")) out.settingsEnter = await measure(top, 2000, () => go(top, { name: "settings" }));
else await go(top, { name: "settings" });
await sleep(1500);
await shot(top, "parametres");
if (want("settingsTabs")) {
  out.settingsTabs = await measure(top, 4000, repeat(400, (i) => top.eval(`(() => { const c = [...document.querySelectorAll('[data-settings-rail]')]; c[(${i} + 1) % c.length]?.click(); return true; })()`)));
  out.settingsTabs.count = await top.eval(`document.querySelectorAll('[data-settings-rail]').length`);
}
// toutes les pages, une à une : nœuds du DOM de chacune et temps d'ouverture
const pageIds = await top.eval(`(async () => { const ids = []; for (const r of [...document.querySelectorAll('[data-settings-rail]')]) { r.click(); await new Promise((ok) => setTimeout(ok, 300)); ids.push(...[...document.querySelectorAll('[data-settings-tile]')].map((t) => t.dataset.settingsTile)); } return [...new Set(ids)]; })()`);
out.settingsPages = {};
for (const id of pageIds) {
  current = "settingsPage:" + id;
  const r = await measure(top, 700, () => top.eval(`(window.dispatchEvent(new CustomEvent("ibox:settings-category", { detail: ${JSON.stringify(id)} })), true)`));
  out.settingsPages[id] = { dom: r.dom, longMs: r.longMs, worst: r.worst, busyPct: r.busyPct, paintMpx: r.paintMpx };
  await shot(top, "parametres-" + id);
}
current = "settingsCats";
if (want("settingsCats")) out.settingsCats = await measure(top, 4000, repeat(500, (i) => top.eval(`(window.dispatchEvent(new CustomEvent("ibox:settings-category", { detail: ${JSON.stringify(pageIds)}[${i} % ${pageIds.length}] })), true)`)));
if (want("settingsScroll")) out.settingsScroll = await measure(top, 3000, repeat(120, () => top.eval(`(() => { const s = [...document.querySelectorAll("main *")].find((e) => e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY)); s?.scrollBy(0, 120); return true; })()`)));
await go(top, { name: "home" });
await sleep(1500);

// ——— Recherche (touche « / ») : ouverture, frappe, fermeture ———
if (want("search")) {
  out.searchOpen = await measure(top, 1500, () => top.eval(`(__ibox.useCommands.getState().setSearch(true), true)`));
  out.searchOpen.open = await top.eval(`!!document.querySelector('[role="dialog"] input')`);
  out.searchType = await measure(top, 3000, async () => { for (const ch of "zelda mario") { await top.send("Input.insertText", { text: ch }); await sleep(180); } });
  out.searchType.results = await top.eval(`document.querySelectorAll('[role="dialog"] [data-focusable]').length`);
  await shot(top, "recherche");
  out.searchClose = await measure(top, 1200, () => top.eval(`(__ibox.useCommands.getState().setSearch(false), true)`));
  await sleep(600);
}

// ——— Menu rapide (F1) ———
if (want("quickMenu")) {
  out.quickMenuOpen = await measure(top, 1500, () => top.eval(`(__ibox.useCommands.getState().setMenu(true), true)`));
  await shot(top, "menu-rapide");
  out.quickMenuOpen.open = await top.eval(`!!document.querySelector('[data-nav-group="quick-menu"]')`);
  out.quickMenuClose = await measure(top, 1200, () => top.eval(`(__ibox.useCommands.getState().setMenu(false), true)`));
}

// ——— Allers-retours entre écrans ———
if (want("screenHops")) out.screenHops = await measure(top, 4800, repeat(400, (i) => go(top, i % 2 ? { name: "settings" } : { name: "home" })));

await writeFile(args.out, JSON.stringify(out, null, 1));
console.log(JSON.stringify(out));
top.close(); chrome.kill(); server.close();
process.exit(0);
