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
    for (var key in seed) localStorage.setItem(key, seed[key]);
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
        if (hit.f) return fetch(base + hit.f).then(function (r) { if (!r.ok) throw "absent"; return r.arrayBuffer(); });
        return JSON.parse(JSON.stringify(hit.j));
      });
    },
  };
})();
