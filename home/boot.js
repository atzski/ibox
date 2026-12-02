// Démo « Collections » du site : exécuté avant la vraie application iBox (site/home, compilée
// depuis le code de l'application par vite.config.mjs). Pose un faux socle natif qui REJOUE les
// réponses enregistrées dans la vraie iBox (pack.mjs) : l'accueil est dessiné par le vrai code,
// avec les vraies données du profil choisi. Rien n'est envoyé nulle part.
//   home/index.html?p=<profil>&lang=fr|en
(function () {
  var q = new URLSearchParams(location.search);
  var id = (q.get("p") || "starz").replace(/[^a-z0-9-]/gi, "");
  var lang = q.get("lang") === "en" ? "en" : "fr";
  var base = "p/" + id + "/";

  // ni intro ni écran d'accueil du premier lancement : la démo s'ouvre sur l'accueil du profil
  try { sessionStorage.setItem("ibox.introPlayed", "1"); } catch (e) { /* stockage refusé */ }

  // réglages du profil : lus d'un coup, avant que l'application ne lise les siens
  var seed = {};
  try {
    var x = new XMLHttpRequest();
    x.open("GET", base + "seed.json", false);
    x.send();
    if (x.status === 200) seed = JSON.parse(x.responseText);
  } catch (e) { /* profil absent : l'application démarre vide */ }
  try {
    for (var i = localStorage.length - 1; i >= 0; i--) { var k = localStorage.key(i); if (k && k.indexOf("ibox.") === 0) localStorage.removeItem(k); }
    if (seed["ibox.settings"]) {
      var st = JSON.parse(seed["ibox.settings"]);
      st.state.language = lang;
      // le son suit le bouton du site (mêmes sons, volume bas)
      st.state.soundEnabled = localStorage.getItem("ibox-sound") !== "0";
      st.state.soundVolume = 0.32;
      seed["ibox.settings"] = JSON.stringify(st);
    }
    // pas de musique d'ambiance dans la vitrine, quel que soit le profil (réglage général et réglages par profil)
    for (var key in seed) localStorage.setItem(key, String(seed[key]).replace(/"ambienceEnabled":true/g, '"ambienceEnabled":false'));
  } catch (e) { /* stockage refusé */ }

  var replay = fetch(base + "replay.json").then(function (r) { return r.json(); }).catch(function () { return {}; });
  var stable = function (v) {
    if (Array.isArray(v)) return v.map(stable);
    if (v && typeof v === "object") { var o = {}; Object.keys(v).sort().forEach(function (k) { o[k] = stable(v[k]); }); return o; }
    return v;
  };
  // réponses neutres des commandes retirées de l'enregistrement (chemins, comptes, réglages du PC)
  var NEUTRAL = { folders_list: [], emulators_list: [], emulators_overview: [], manual_list: [], iso_queue: [], remote_play_invites: [],
    shell_behavior_set: null, shell_visible: true, shell_tray_labels: null, shortcuts_set: null, toast_enabled: null, capture_settings: null, portable_settings: null,
    mypc_pair_prompt: null, music_state: null, update_check: null, platform_emulators: {} };
  var cb = 1;
  var busy = 0, last = Date.now(); // images servies en cours, et dernière activité
  // ce que l'accueil attend encore, au-delà des images du socle : téléchargements (modèles 3D des boîtiers)
  // et jaquettes des boîtiers peintes dans un worker (art/paintWorker.ts de l'application)
  var rawFetch = window.fetch;
  window.fetch = function () {
    busy++; last = Date.now();
    return rawFetch.apply(this, arguments).finally(function () { busy--; last = Date.now(); });
  };
  var painting = {};
  // jaquettes déjà peintes (peint.mjs) : la vraie application les peint dans un worker, plusieurs
  // secondes pour un grand profil ; la démo sert le résultat enregistré, et laisse peindre ce qui manque.
  // Clé : la demande entière (jeu, faces, textes dans la langue de la page), sans son numéro ni ses images.
  var paintKey = function (m) {
    var s = JSON.stringify(stable({ game: m.game, key: m.key, faces: m.faces, text: m.text, encode: !!m.encode }));
    var a = 0x811c9dc5, b = 0x5bd1e995;
    for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 0x9e3779b1); }
    return (a >>> 0).toString(36) + (b >>> 0).toString(36) + "-" + lang;
  };
  window.__iboxPaintKey = paintKey; // pour peint.mjs
  // sur une connexion lente ou économe, les télécharger coûte plus que les peindre (même règle que main.js)
  var conn = navigator.connection;
  var slow = !!conn && (conn.saveData || (conn.downlink > 0 && conn.downlink < 8));
  var baked = q.get("peint") === "0" || slow ? Promise.resolve({}) : fetch(base + "peint/index.json").then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; });
  var RawWorker = window.Worker;
  if (RawWorker) {
    window.Worker = function (url, opts) {
      var w = new RawWorker(url, opts);
      // le worker charge ses polices avant de peindre : rien ne lui est encore demandé, mais tout l'attend
      var starting = true;
      var started = function () { if (starting) { starting = false; busy--; last = Date.now(); } };
      busy++;
      w.addEventListener("error", started);
      setTimeout(started, 8000); // l'application abandonne le worker au bout de 8 s (art/covers.ts)
      var post = w.postMessage;
      var reply = function (data) { w.dispatchEvent(new MessageEvent("message", { data: data })); };
      w.postMessage = function (m) {
        if (!m || m.type !== "paint") return post.apply(w, arguments);
        if (!painting[m.id]) { painting[m.id] = 1; busy++; last = Date.now(); }
        var args = arguments;
        var send = function () { try { post.apply(w, args); } catch (e) { reply({ type: "error", id: m.id, message: String(e) }); } };
        baked.then(function (all) {
          var k = paintKey(m), n = all[k];
          if (!n) return send();
          var files = [];
          for (var i = 0; i < n; i++) files.push(rawFetch(base + "peint/" + k + "-" + i + ".webp").then(function (r) { if (!r.ok) throw "absent"; return r.blob(); }));
          Promise.all(files)
            .then(function (blobs) { return m.encode ? blobs : Promise.all(blobs.map(function (b) { return createImageBitmap(b, { premultiplyAlpha: "none" }); })); })
            .then(function (out) { reply(m.encode ? { type: "encoded", id: m.id, blobs: out } : { type: "done", id: m.id, bitmaps: out }); }, send);
        });
      };
      w.addEventListener("message", function (e) {
        var d = e.data;
        if (d && d.type === "ready") started();
        if (d && (d.type === "done" || d.type === "encoded" || d.type === "error") && painting[d.id]) { delete painting[d.id]; busy--; last = Date.now(); }
      });
      return w;
    };
    window.Worker.prototype = RawWorker.prototype;
  }
  var refuse = function (cmd) { return Promise.reject("Commande non disponible dans la démo : " + cmd); };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    plugins: {},
    transformCallback: function (fn) { var n = cb++; window["_" + n] = fn; return n; },
    unregisterCallback: function (n) { delete window["_" + n]; },
    convertFileSrc: function (p) { return p; },
    invoke: function (cmd, args) {
      if (cmd === "plugin:event|listen") return Promise.resolve(cb++);
      if (cmd === "plugin:event|unlisten" || cmd === "plugin:event|emit" || cmd === "plugin:event|emit_to") return Promise.resolve(null);
      var key = cmd + " " + JSON.stringify(stable(args && !(args instanceof Uint8Array) ? args : {}));
      return replay.then(function (all) {
        var hit = all[key];
        if (!hit) {
          if (Object.prototype.hasOwnProperty.call(NEUTRAL, cmd)) return JSON.parse(JSON.stringify(NEUTRAL[cmd]));
          // fenêtre : jamais en plein écran, jamais réduite ; tout le reste est refusé (comme hors de Windows)
          if (cmd.indexOf("plugin:window|is_") === 0) return false;
          if (cmd.indexOf("plugin:window|") === 0) return null;
          return refuse(cmd);
        }
        if (hit.e !== undefined) return Promise.reject(hit.e);
        if (hit.f) {
          busy++; last = Date.now();
          return fetch(base + hit.f).then(function (r) { if (!r.ok) throw "absent"; return r.arrayBuffer(); }).finally(function () { busy--; last = Date.now(); });
        }
        return JSON.parse(JSON.stringify(hit.j));
      });
    },
  };

  // vitrine en lecture seule : on regarde, on survole, on fait défiler, mais rien ne se clique ni ne se
  // modifie (profil, cases de l'accueil, réglages). Les gestes sont arrêtés avant d'atteindre l'application.
  var stop = function (e) { e.stopImmediatePropagation(); if (e.cancelable && e.type !== "pointerdown" && e.type !== "touchstart") e.preventDefault(); };
  ["click", "dblclick", "auxclick", "mousedown", "mouseup", "pointerdown", "pointerup", "contextmenu", "dragstart", "drop", "submit", "input", "change"].forEach(function (t) { window.addEventListener(t, stop, true); });
  // clavier : seulement le défilement
  var SCROLL = { ArrowUp: 1, ArrowDown: 1, PageUp: 1, PageDown: 1, Home: 1, End: 1 };
  ["keydown", "keyup", "keypress"].forEach(function (t) { window.addEventListener(t, function (e) { if (!SCROLL[e.key] || e.altKey || e.ctrlKey || e.metaKey) stop(e); }, true); });
  // l'application ne se donne jamais le focus : un cadre préparé en arrière-plan le volerait à la page
  // (survol des avatars interrompu, clavier envoyé dans un cadre caché) ; un clic dans le cadre le donne normalement
  HTMLElement.prototype.focus = function () {};
  SVGElement.prototype.focus = function () {};
  window.focus = function () {};
  // ni manette (iBox se pilote entièrement à la manette)
  try { Object.defineProperty(navigator, "getGamepads", { value: function () { return []; } }); } catch (e) { /* navigateur ancien */ }
  // vitrine : il ne reste que l'accueil (profil, heure, cases) ; tous les boutons d'action disparaissent
  // (touches de la barre du haut, onglets Accueil / Consoles, bouton de changement d'utilisateur, « Modifier »
  // de chaque case, barre du thème Wii, aides de la manette), et rien n'a l'air cliquable
  var css = document.createElement("style");
  css.textContent = [
    "*, *::before, *::after { cursor: default !important; }",
    ".ibox-key, .ibox-dock-button, .ibox-stage > footer, [data-vitrine-cache] { visibility: hidden !important; pointer-events: none !important; }",
    '[aria-label^="Modifier "], [aria-label^="Edit "] { display: none !important; }',
  ].join("\n");
  (document.head || document.documentElement).appendChild(css);
  var hide = function () {
    var nav = document.querySelector('button[aria-label="Accueil"], button[aria-label="Home"]');
    var pill = nav && nav.parentElement && nav.parentElement.closest(".rounded-full");
    if (pill && !pill.hasAttribute("data-vitrine-cache")) pill.setAttribute("data-vitrine-cache", "");
    document.querySelectorAll('button[aria-label="Changer d’utilisateur"], button[aria-label="Changer d\'utilisateur"], button[aria-label="Switch user"]').forEach(function (b) { if (!b.hasAttribute("data-vitrine-cache")) b.setAttribute("data-vitrine-cache", ""); });
  };
  new MutationObserver(hide).observe(document.documentElement, { childList: true, subtree: true });

  // dans le site : dire au cadre que l'accueil est dessiné (images visibles chargées), pour l'afficher
  // aussitôt plutôt qu'au bout d'un délai fixe
  if (window.parent !== window) {
    var t0 = Date.now();
    var watch = setInterval(function () {
      var root = document.getElementById("root");
      var seen = Array.prototype.filter.call(document.images, function (i) { var r = i.getBoundingClientRect(); return r.width > 20 && r.bottom > 0 && r.top < innerHeight; });
      // dessiné : images à l'écran chargées et plus rien en cours depuis 200 ms (les jaquettes des boîtiers 3D
      // n'ont pas de balise image : sans cette attente, ils apparaîtraient gris)
      var drawn = root && root.children.length && seen.length > 2 && busy === 0 && Date.now() - last > 200 && seen.every(function (i) { return i.complete && i.naturalWidth > 0; });
      if (!drawn && Date.now() - t0 < 8000) return;
      clearInterval(watch);
      requestAnimationFrame(function () { window.parent.postMessage({ demo: "ready", p: id }, location.origin); });
    }, 60);
  }
})();
