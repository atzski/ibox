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
