import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, extname, dirname } from "node:path";
import type { Plugin } from "vite";
import { addCssFallbacks } from "./src/build/cssFallbacks.ts";

const host = process.env.TAURI_DEV_HOST;

/**
 * `node_modules` réellement utilisé, même hors du projet : un worktree (`.claude/worktrees/…`)
 * lit celui du dépôt principal, que Vite refusait de servir (police japonaise en 403).
 */
function nodeModulesRoot(): string[] {
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    if (existsSync(join(dir, "node_modules", "vite"))) return [join(dir, "node_modules")];
    if (dirname(dir) === dir) return [];
  }
}

/**
 * Ressources de pdf.js (lecteur de manuels) servies sous /pdfjs/ : polices
 * standard, tables CMap, décodeurs WebAssembly (JPEG 2000, JBIG2) et profils
 * ICC. Lues directement dans node_modules : rien à recopier à la main.
 */
function pdfjsAssets(): Plugin {
  const root = fileURLToPath(new URL("./node_modules/pdfjs-dist/", import.meta.url));
  const dirs = ["cmaps", "standard_fonts", "wasm", "iccs"];
  const files = () =>
    dirs.flatMap((d) =>
      existsSync(join(root, d)) ? readdirSync(join(root, d)).filter((f) => statSync(join(root, d, f)).isFile()).map((f) => `${d}/${f}`) : [],
    );
  const types: Record<string, string> = { ".wasm": "application/wasm", ".js": "text/javascript", ".pfb": "application/octet-stream", ".ttf": "font/ttf", ".icc": "application/octet-stream" };
  return {
    name: "ibox-pdfjs-assets",
    configureServer(server) {
      server.middlewares.use("/pdfjs/", (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? "").split("?")[0]).replace(/^\/+/, "");
        if (!dirs.some((d) => rel.startsWith(`${d}/`)) || rel.includes("..")) return next();
        const file = join(root, rel);
        if (!existsSync(file)) return next();
        res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const f of files()) this.emitFile({ type: "asset", fileName: `pdfjs/${f}`, source: readFileSync(join(root, f)) });
    },
  };
}

/**
 * Replis pour les WebView anciennes (Android, Chrome 100 et plus) ajoutés au CSS final :
 * `src/build/cssFallbacks.ts`. Construction seulement ; rendu inchangé sur un moteur récent.
 */
function webviewFallbacks(): Plugin {
  return {
    name: "ibox-webview-fallbacks",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type === "asset" && file.fileName.endsWith(".css")) file.source = addCssFallbacks(String(file.source));
      }
    },
  };
}

/**
 * Version d'essai Android sur PC (`VITE_IBOX_ESSAI=1`, scripts/essai-android.ps1) : les appels
 * au cœur passent par `src/essai/core.ts`, qui simule l'écran du bas et les événements du plugin
 * Android. Sans la variable, rien ne change.
 */
function essaiCore(): Plugin {
  const shim = fileURLToPath(new URL("./src/essai/core.ts", import.meta.url));
  return {
    name: "ibox-essai-core",
    enforce: "pre",
    resolveId(source, importer) {
      if (source !== "@tauri-apps/api/core" || !importer || importer.replace(/\\/g, "/").endsWith("src/essai/core.ts")) return null;
      return shim;
    },
  };
}

// Configuration Vite pensée pour Tauri : port fixe, pas d'effacement de console,
// et le dossier src-tauri ignoré par le watcher.
export default defineConfig({
  plugins: [react(), tailwindcss(), pdfjsAssets(), webviewFallbacks(), ...(process.env.VITE_IBOX_ESSAI === "1" ? [essaiCore()] : [])],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
    fs: { allow: [process.cwd(), ...nodeModulesRoot()] },
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1600,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
