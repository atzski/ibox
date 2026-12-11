/**
 * Version d'essai Android sur PC : panneau de la simulation (`essai-panneau`). Choix de
 * l'appareil, de la densité et du zoom ; fin d'une partie simulée ; assistant de premier lancement.
 */
import { useEffect, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { DENSITIES, DEVICES, essaiPrefs, pageSizes, saveEssaiPrefs, type EssaiPrefs } from "./devices";
import { closeWithMain } from "./sim";
import { INSTALLED_EMULATORS } from "./emulators";

interface Running {
  gameId: number;
  title: string;
  emulatorName: string;
}

const ZOOMS = [0, 0.75, 1, 1.25, 1.5];

export function EssaiPanel() {
  const [prefs, setPrefs] = useState<EssaiPrefs>(essaiPrefs);
  const [running, setRunning] = useState<Running | null>(null);
  const [power, setPowerState] = useState({ off: false, unplugged: false });
  const setPower = (patch: Partial<typeof power>) => {
    setPowerState({ ...power, ...patch });
    void emitTo("main", "essai://second-power", patch);
  };

  useEffect(() => {
    closeWithMain();
    document.documentElement.dataset.theme = "dark";
    void invoke<Running | null>("launch_status").then(setRunning, () => undefined);
    const offs = [listen<Running>("launch://started", (e) => setRunning(e.payload)), listen("launch://ended", () => setRunning(null))];
    return () => offs.forEach((off) => void off.then((f) => f()));
  }, []);

  const change = (patch: Partial<EssaiPrefs>) => {
    const next = { ...prefs, ...patch };
    saveEssaiPrefs(next);
    setPrefs(next);
    void emitTo("main", "essai://reload", null);
  };

  const sizes = pageSizes(prefs);
  const C = { bg: "#0c1017", ink: "#f1f2f5", soft: "#9aa0ab", faint: "#6c727d", card: "rgba(255,255,255,0.06)", on: "rgba(255,255,255,0.16)" };
  const choice = (on: boolean): CSSProperties => ({ display: "block", width: "100%", textAlign: "left", padding: "8px 12px", borderRadius: 10, fontSize: 14, color: on ? C.ink : C.soft, background: on ? C.on : "transparent", border: 0, cursor: "pointer" });
  const h2: CSSProperties = { margin: "0 0 6px", fontSize: 11, fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase", color: C.faint };
  const small: CSSProperties = { fontSize: 12, color: C.soft, margin: "4px 0 0" };

  return (
    <div style={{ minHeight: "100vh", overflowY: "auto", background: C.bg, color: C.ink, padding: 16, fontFamily: "system-ui, sans-serif" }}>
      <h1 style={{ fontSize: 16, fontWeight: 600, margin: 0 }}>Simulation Android</h1>
      <p style={small}>
        Le vrai iBox Android, sur le PC. Données, connexion et clés à part de ton iBox installé. Aucun émulateur ne s'ouvre : une partie lancée reste
        « en cours » jusqu'au bouton ci-dessous.
      </p>

      <section style={{ marginTop: 16 }}>
        <h2 style={h2}>Partie</h2>
        {running ? (
          <div style={{ background: C.card, borderRadius: 10, padding: 12, fontSize: 14 }}>
            <div style={{ fontWeight: 600 }}>{running.title}</div>
            <div style={small}>dans {running.emulatorName} (simulé)</div>
            <button className="ibox-btn ibox-btn-primary" style={{ marginTop: 8, width: "100%" }} onClick={() => void invoke("essai_game_end")}>
              Terminer la partie (retour dans iBox)
            </button>
          </div>
        ) : (
          <p style={small}>Aucune partie. Lance un jeu dans iBox pour voir l'écran du bas pendant la partie.</p>
        )}
      </section>

      <section style={{ marginTop: 16 }}>
        <h2 style={h2}>Appareil</h2>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {DEVICES.map((d) => (
            <button key={d.id} style={choice(prefs.device === d.id)} onClick={() => change({ device: d.id })}>
              {d.name}
            </button>
          ))}
        </div>
        <p style={small}>
          Page : {sizes.top.width} × {sizes.top.height}
          {sizes.bottom ? ` en haut, ${sizes.bottom.width} × ${sizes.bottom.height} en bas` : ""}
        </p>
      </section>

      {["thor", "rp5", "odin2", "phone"].includes(prefs.device) ? (
        <section style={{ marginTop: 16 }}>
          <h2 style={h2}>Taille d'affichage d'Android</h2>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {DENSITIES.map((d) => (
              <button key={d.value} style={choice(prefs.density === d.value)} onClick={() => change({ density: d.value })}>
                {d.label}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <section style={{ marginTop: 16 }}>
        <h2 style={h2}>Zoom sur le PC</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {ZOOMS.map((z) => (
            <button key={z} style={{ ...choice(prefs.zoom === z), width: "auto" }} onClick={() => change({ zoom: z })}>
              {z === 0 ? "Ajusté" : `${Math.round(z * 100)} %`}
            </button>
          ))}
        </div>
      </section>

      {sizes.bottom && (
        <section style={{ marginTop: 16 }}>
          <h2 style={h2}>Écran du bas</h2>
          <button style={choice(power.off)} onClick={() => setPower({ off: !power.off })}>
            {power.off ? "Rallumer l'écran du bas" : "Éteindre l'écran du bas (bouton de la console)"}
          </button>
          <button style={choice(power.unplugged)} onClick={() => setPower({ unplugged: !power.unplugged })}>
            {power.unplugged ? "Rebrancher l'écran du bas" : "Débrancher l'écran du bas"}
          </button>
          <p style={small}>Le menu doit revenir sur l'écran du haut, puis repartir en bas.</p>
        </section>
      )}

      <section style={{ marginTop: 16 }}>
        <h2 style={h2}>Premier lancement</h2>
        <button className="ibox-btn ibox-btn-soft" style={{ width: "100%" }} onClick={() => void emitTo("main", "essai://setup", null)}>
          Revoir l'assistant de premier lancement
        </button>
      </section>

      <section style={{ marginTop: 16 }}>
        <h2 style={h2}>Émulateurs « installés »</h2>
        <p style={small}>{INSTALLED_EMULATORS.join(", ")}.</p>
      </section>
    </div>
  );
}
