// Mode clair ou sombre posé avant le premier rendu (même règle que useIsDark, app/shellState.ts) :
// sans lui, une page en mode sombre (ou thème PS3) s'ouvre un instant sur le fond crème clair.
(function () {
  try {
    var raw = localStorage.getItem("ibox.settings");
    var s = raw ? JSON.parse(raw).state || {} : {};
    var granted = !!s.themePack && (s.themePackTheme === undefined || s.themePackTheme === s.appTheme);
    var forcedDark = granted && s.appTheme === "ps3";
    var forcedLight = !forcedDark && !!s.themePack && s.themePackDark !== true;
    var pref = s.theme || "system";
    var system = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    var dark = forcedDark || (!forcedLight && (pref === "dark" || (pref === "system" && system)));
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  } catch (e) {
    /* réglages illisibles : l'application tranchera */
  }
})();
// Intro d'iBox (src/intro/intro.ts) : fond sombre posé avant tout rendu, pour que l'intro
// prenne la suite sans éclair clair. Seulement dans la fenêtre principale, une fois par
// lancement (un rechargement de la page ne la rejoue pas).
(function () {
  try {
    var meta = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.metadata;
    var label = meta && meta.currentWindow && meta.currentWindow.label;
    if (label && label !== "main") return;
    if (new URLSearchParams(location.search).get("screen")) return;
    if (sessionStorage.getItem("ibox.introPlayed")) return;
    document.documentElement.classList.add("ibox-intro");
  } catch (e) {
    /* pas d'intro */
  }
})();
