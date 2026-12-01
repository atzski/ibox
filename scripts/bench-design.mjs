// Banc de mesure du nouveau design (accueil en cases, onglet Consoles, cascade de la bibliothèque,
// jaquette qui vole, fondu entre écrans, Réglages, personnalisation). Même méthode que
// scripts/bench-handheld.mjs (docs/HANDHELD.md §4) : build de mesure servi en local, Chrome sans
// fenêtre piloté par le protocole DevTools, processeur bridé. Aucune dépendance (Node 24).
//   VITE_IBOX_BENCH=1 npx vite build --outDir <dossier>
//   node scripts/bench-design.mjs --dist <dossier> --label deck --cpu 4 --query "?device=deck" --out deck.json
// Options : --w 1280 --h 800 --dpr 1 --cpu 4 [--games 400] [--settings '{"perfPreset":"light"}'] [--css "<règles>"] [--profile <scénario>]
// Lire : images au-delà de 33 ms (`over33`), pire image (`worst`), tâches longues (`longMs`) et
// temps du fil principal (`busyPct`). Chrome sans fenêtre suit un écran rapide : comparer les coûts.
// Ne jamais mesurer pendant une compilation.
import { createServer } from "node:http";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, extname } from "node:path";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "1"]] : acc), []));
const dist = args.dist;
const W = +(args.w ?? 1280), H = +(args.h ?? 800), DPR = +(args.dpr ?? 1), CPU = +(args.cpu ?? 1);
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

const profile = await mkdtemp(join(tmpdir(), "ibox-bench-"));
const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", [
  `--remote-debugging-port=${dbg}`, `--user-data-dir=${profile}`, "--headless=new", "--enable-precise-memory-info", "--no-first-run", "--disable-extensions",
  "--autoplay-policy=no-user-gesture-required", `--window-size=${W},${H}`, "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ver;
for (let i = 0; i < 50 && !ver; i++) { await sleep(200); ver = await fetch(`http://127.0.0.1:${dbg}/json/version`).then((r) => r.json()).catch(() => null); }
const tgt = await fetch(`http://127.0.0.1:${dbg}/json/new?about:blank`, { method: "PUT" }).then((r) => r.json());
const ws = new WebSocket(tgt.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0; const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); }).then((d) => { if (d.error) throw new Error(method + ": " + d.error.message); return d.result; });
const evalp = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; };

const settings = { setupDone: true, askProfileOnStart: false, soundEnabled: false, ambienceEnabled: false, fullscreen: false, libraryView: "grid", autoFetchMetadata: false, notificationsEnabled: false, ...(args.settings ? JSON.parse(args.settings) : {}) };
const recorder = `(() => {
  try { localStorage.setItem("ibox.settings", JSON.stringify({ state: ${JSON.stringify(settings)}, version: 6 })); } catch {}
  const B = window.__bench = { frames: [], lt: [] };
  const loop = (t) => { B.frames.push(t); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => B.lt.push([e.startTime, e.duration]))).observe({ type: "longtask", buffered: true }); } catch {}
  B.reset = () => { B.frames = []; B.lt = []; };
  B.read = () => {
    const f = B.frames; const iv = []; for (let i = 1; i < f.length; i++) iv.push(f[i] - f[i - 1]);
    const span = f.length > 1 ? (f[f.length - 1] - f[0]) / 1000 : 1; const s = [...iv].sort((a, b) => a - b);
    return { fps: +(iv.length / span).toFixed(1), p95: +(s[Math.floor(s.length * 0.95)] ?? 0).toFixed(1), worst: +(s[s.length - 1] ?? 0).toFixed(0), over33: iv.filter((x) => x > 33.4).length,
      longtasks: B.lt.length, longMs: Math.round(B.lt.reduce((a, b) => a + b[1], 0)), heapMB: +((performance.memory?.usedJSHeapSize ?? 0) / 1048576).toFixed(1) };
  };
})();`;

await send("Page.enable");
await send("Runtime.enable");
await send("Performance.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: DPR, mobile: false });
await send("Page.addScriptToEvaluateOnNewDocument", { source: recorder });
// --css "<règles>" : feuille ajoutée à la page (retirer un élément pour mesurer ce qu'il coûte)
if (args.css) await send("Page.addScriptToEvaluateOnNewDocument", { source: `document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = ${JSON.stringify(args.css)}; document.head.appendChild(s); });` });
const metrics = async () => Object.fromEntries((await send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
// --profile <scénario> : profil du processeur pendant ce scénario (build sans minification
// conseillé : `--minify false`), les 20 fonctions les plus coûteuses (temps propre)
const profiled = args.profile ?? null;
let current = "";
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
/** Mesure une fenêtre de `ms` pendant laquelle `action` agit. */
const measure = async (ms, action) => {
  const prof = profiled && profiled === current;
  if (prof) { await send("Profiler.enable"); await send("Profiler.setSamplingInterval", { interval: 200 }); await send("Profiler.start"); }
  await evalp("__bench.reset()");
  const a = await metrics();
  const t0 = Date.now();
  if (action) await action(ms);
  const left = ms - (Date.now() - t0); if (left > 0) await sleep(left);
  const b = await metrics();
  const r = await evalp("__bench.read()");
  const wall = b.Timestamp - a.Timestamp;
  r.busyPct = Math.round(((b.TaskDuration - a.TaskDuration) / wall) * 100);
  r.scriptPct = Math.round(((b.ScriptDuration - a.ScriptDuration) / wall) * 100);
  r.stylePct = Math.round((((b.RecalcStyleDuration - a.RecalcStyleDuration) + (b.LayoutDuration - a.LayoutDuration)) / wall) * 100);
  if (prof) { const { profile } = await send("Profiler.stop"); r.top = topSelf(profile); }
  return r;
};
/** Nomme le scénario mesuré ensuite (pour `--profile`). */
const scenario = (name) => { current = name; };
/** Clic réel (souris du protocole) au centre du premier élément visé. */
const click = async (selector) => {
  const box = await evalp(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!box) return false;
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
  return true;
};
const go = (route) => evalp(`(__ibox.useNav.getState().go(${JSON.stringify(route)}), true)`);
/** Répète `step` toutes les `every` ms pendant la fenêtre. */
const repeat = (every, step) => async (ms) => { const end = Date.now() + ms - every / 2; let i = 0; while (Date.now() < end) { await step(i++); await sleep(every); } };

const out = { label: args.label, w: W, h: H, dpr: DPR, cpu: CPU, query: args.query ?? "", settings: args.settings ?? "" };
await send("Emulation.setCPUThrottlingRate", { rate: CPU });
await send("Page.navigate", { url: `http://127.0.0.1:${port}/${args.query ?? ""}` });
for (let i = 0; i < 150; i++) { await sleep(100); if (await evalp("!!window.__ibox && document.querySelectorAll('[data-focusable]').length > 3").catch(() => false)) break; }
// une bibliothèque de taille réelle : jeux de démonstration + jeux de synthèse, tous sur une console
const N = +(args.games ?? 400);
await evalp(`(() => { const L = __ibox.useLibrary; const d = __ibox.DEMO_GAMES; const extra = []; for (let i = 0; i < ${N}; i++) { const g = d[i % d.length]; extra.push({ ...g, id: "bench-" + i, platformId: "gamecube", title: g.title + " " + (i + 2), sortTitle: (g.sortTitle ?? g.title) + " " + String(i + 2).padStart(4, "0"), art: { ...g.art, palette: [...g.art.palette].reverse() } }); } L.setState({ games: [...d, ...extra] }); return true; })()`);
await sleep(5000);
out.perf = await evalp(`({ perf: document.documentElement.dataset.perf ?? null, tier: document.documentElement.dataset.tier ?? null })`);

scenario("homeIdle"); out.homeIdle = await measure(3000);
// animations qui tournent au repos (chacune fait travailler le compositeur à chaque image)
out.idleAnims = await evalp(`document.getAnimations().filter((a) => a.playState === "running").map((a) => (a.animationName || a.constructor.name) + " @ " + ((a.effect?.target?.className?.baseVal ?? a.effect?.target?.className) || a.effect?.target?.tagName || "?").toString().slice(0, 90))`);
out.canvases = await evalp(`[...document.querySelectorAll("canvas")].map((c) => c.width + "x" + c.height + " " + (c.closest("[class]")?.className ?? "").toString().slice(0, 60))`);
scenario("homeTabs"); out.homeTabs = await measure(5600, repeat(700, (i) => evalp(`(__ibox.useHomeTab.getState().set(${i % 2 ? '"home"' : '"consoles"'}), true)`)));
await evalp(`(__ibox.useHomeTab.getState().set("consoles"), true)`);
await sleep(1500);
scenario("consoleBrands"); out.consoleBrands = await measure(4800, repeat(600, (i) => evalp(`(() => { const t = [...document.querySelectorAll('[data-nav-group="console-brands"] [role=tab]')]; t[(${i} + 1) % t.length]?.click(); return true; })()`)));
scenario("consoleWheel"); out.consoleWheel = await measure(3000, repeat(250, () => evalp(`(document.querySelector('[data-nav-group="console-rail"]')?.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true })), true)`)));
await evalp(`(__ibox.useHomeTab.getState().set("home"), true)`);
await sleep(1500);
scenario("homeEditIdle"); out.homeEditIdle = await measure(3000, async () => { await evalp(`(window.dispatchEvent(new Event("ibox:customize-home")), true)`); });
await evalp(`(document.querySelectorAll('button').forEach((b) => { if (/^(Annuler|Cancel)$/.test(b.textContent.trim())) b.click(); }), true)`);
await sleep(1500);

// accueil avec une case Jeu (boîtier 3D) : ouverture de sa fiche, puis retour sur l'accueil
await evalp(`(() => { const s = __ibox.useSettings.getState(); const l = s.homeLayout ?? { version: 1, hiddenCollections: [], tiles: [] }; if (!l.tiles.some((t) => t.type === "game")) s.set("homeLayout", { ...l, tiles: [{ id: "bench-game", type: "game", size: "M", config: { gameId: __ibox.DEMO_GAMES[0].id } }, ...l.tiles] }); return true; })()`);
await sleep(2500);
await go({ name: "game", gameId: (await evalp(`__ibox.DEMO_GAMES[0].id`)) });
await sleep(2500);
scenario("homeFromGame"); out.homeFromGame = await measure(2500, () => evalp(`(__ibox.useNav.getState().back(), true)`));
await sleep(1000);

// étagère (plate en mode allégé) : arrivée puis ouverture d'une fiche au clavier
scenario("shelfEnter"); out.shelfEnter = await measure(2500, () => go({ name: "library", platformId: "gamecube" }));
await sleep(1000);
scenario("shelfOpen"); out.shelfOpen = await measure(2500, async () => { await evalp(`(document.querySelector('[data-focus-id="shelf"]')?.focus(), true)`); await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }); });
out.afterShelfOpen = await evalp(`__ibox.useNav.getState().stack.at(-1).name`);
await go({ name: "home" });
await sleep(1500);

// bibliothèque en grille : arrivée (cascade) puis ouverture d'une fiche (vol de la jaquette, fondu)
out.layers_avantBiblio = await evalp(`[...document.querySelectorAll("main > div")].map((d) => (d.getAttribute("aria-hidden") ? "sortant" : "actif") + ":" + (d.querySelector("canvas") ? "3d" : "-") + ":" + (d.querySelector("[data-nav-group]")?.dataset.navGroup ?? "?")).join(" | ")`);
// (entrer dans une console remet l'étagère : on passe en grille comme avec la touche de vue)
scenario("libraryEnter"); out.libraryEnter = await measure(2500, async () => { await go({ name: "library", platformId: "gamecube" }); await evalp(`(__ibox.useSettings.getState().set("libraryView", "grid"), true)`); });
await sleep(1500);
scenario("libraryScroll"); out.libraryScroll = await measure(3000, repeat(120, () => evalp(`(document.querySelector('[data-cover-scroll-root]')?.scrollBy(0, 160), true)`)));
await evalp(`(document.querySelector('[data-cover-scroll-root]')?.scrollTo(0, 0), true)`);
await sleep(1200);
// la jaquette vole-t-elle (ouverture et retour) ? délai avant son apparition, ou « aucun »
const watchFlight = () => evalp(`(window.__flight = new Promise((ok) => { const t0 = performance.now(); const look = () => { const g = [...document.querySelectorAll("img")].find((i) => getComputedStyle(i).position === "fixed" && getComputedStyle(i).zIndex === "250"); if (g) ok(Math.round(performance.now() - t0) + " ms"); else if (performance.now() - t0 > 1500) ok("aucun"); else requestAnimationFrame(look); }; look(); }), true)`);
await watchFlight();
scenario("openGame"); out.openGame = await measure(2500, () => click('[data-focus-id^="game:"]'));
out.afterOpen = await evalp(`__ibox.useNav.getState().stack.at(-1).name`);
out.flightIn = await evalp(`window.__flight`);
await sleep(1500);
await watchFlight();
scenario("backToLibrary"); out.backToLibrary = await measure(2000, () => evalp(`(__ibox.useNav.getState().back(), true)`));
out.flightBack = await evalp(`window.__flight`);
await sleep(1000);

// Réglages : une catégorie toutes les 500 ms
await go({ name: "settings" });
await sleep(2000);
out.layers_avantReglages = await evalp(`[...document.querySelectorAll("main > div")].map((d) => (d.getAttribute("aria-hidden") ? "sortant" : "actif") + ":" + (d.querySelector("canvas") ? "3d" : "-") + ":" + (d.querySelector("[data-nav-group]")?.dataset.navGroup ?? "?")).join(" | ")`);
scenario("settingsCats"); out.settingsCats = await measure(4000, repeat(500, (i) => evalp(`(() => { const c = [...document.querySelectorAll('[data-category]')]; c[(${i} + 1) % c.length]?.click(); return true; })()`)));
// allers-retours entre écrans (fondu enchaîné)
scenario("screenHops"); out.screenHops = await measure(4800, repeat(400, (i) => go(i % 2 ? { name: "settings" } : { name: "home" })));

out.layers_fin = await evalp(`[...document.querySelectorAll("main > div")].map((d) => (d.getAttribute("aria-hidden") ? "sortant" : "actif") + ":" + (d.querySelector("canvas") ? "3d" : "-") + ":" + (d.querySelector("[data-nav-group]")?.dataset.navGroup ?? "?")).join(" | ")`);
await writeFile(args.out, JSON.stringify(out, null, 1));
console.log(JSON.stringify(out));
ws.close(); chrome.kill(); server.close();
process.exit(0);
