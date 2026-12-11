// Onglet « Salons » d'iBox Community contre un iNetbox local : outil de développement, jamais
// embarqué dans l'application (rien ne l'importe ; configuration Vite à part). Le natif (Tauri) est
// remplacé par `backend.ts`, qui parle à iNetbox comme le fait `src-tauri/src/netplay/api.rs`.
//
//   cd services/inetbox && npm run dev        (iNetbox local sur le port 4318)
//   npx vite --config dev/salons/vite.config.mjs
//   puis http://localhost:1448/        (?theme=dark : thème sombre)
import { fileURLToPath } from "node:url";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const ROOT = here("../../");
const PORT = Number(process.env.PORT || 1448);
// dossier `node_modules` réellement utilisé (une copie du dépôt peut s'appuyer sur celui du dépôt principal)
const MODULES = dirname(dirname(realpathSync(createRequire(import.meta.url).resolve("react/package.json"))));

/** Sert la page à la racine (le `index.html` du dépôt est celui d'iBox). */
function page() {
  return {
    name: "salons",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = (req.url || "").split("?")[0];
        if (url !== "/" && url !== "/index.html") return next();
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(await server.transformIndexHtml(req.url, readFileSync(here("./index.html"), "utf8")));
      });
    },
  };
}

export default {
  root: ROOT,
  publicDir: false,
  // cache à part : `node_modules` peut être partagé entre plusieurs copies du dépôt
  cacheDir: join(tmpdir(), "ibox-salons-vite"),
  plugins: [page(), react(), tailwindcss()],
  resolve: {
    alias: [
      // le natif (Tauri) est remplacé par la page : voir backend.ts
      { find: "@tauri-apps/api/core", replacement: here("./backend.ts") },
      { find: "@tauri-apps/api/event", replacement: here("./backend.ts") },
      { find: /^@\//, replacement: join(ROOT, "src") + "/" },
    ],
  },
  clearScreen: false,
  server: { port: PORT, strictPort: true, fs: { allow: [ROOT, MODULES] }, watch: { ignored: ["**/src-tauri/target/**"] },
    // iNetbox local, même origine que la page
    proxy: { "/v1": `http://localhost:${process.env.INETBOX_PORT || 4318}` } },
};
