import { useEffect, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Modal, MODAL_ACTIONS } from "@/components/ui/Modal";
import { WifiIcon } from "@/components/ui/WifiIcon";
import { useAndroidDevice, type AndroidDeviceState } from "@/services/androidDevice";
import { androidSetupApi } from "@/services/androidSetup";
import { androidStorageApi } from "@/services/androidStorage";
import {
  SCREEN_TIMEOUTS,
  askConsolePermission,
  connectionSounds,
  nearestTimeout,
  patchPreview,
  refreshConsoleState,
  setConnectionSounds,
  signalLabel,
  timeoutLabel,
  useConsoleState,
  wifiIconLevel,
  wifiSummary,
  makerLabel,
  type ConsoleState,
} from "@/services/consoleState";
import { appIcon, installedApps, openSteps, probeShortcuts, quickSet, type InstalledApp, type ShortcutStep } from "@/services/homeShortcuts";
import { isTauri } from "@/services/native";
import { LIGHT_COLORS, lightRgb, lightTarget, probeLights, setLights, useLights } from "@/services/lights";
import { notify } from "@/services/notifications";
import { usePlatform } from "@/services/platform";
import { sound } from "@/services/sound";
import { tr } from "@/i18n";
import { SPRING } from "@/motion/tokens";
import type { SettingsCategoryId } from "./categories";
import { Group, RoundButton, Row, Toggle } from "./ui";

/**
 * Onglet Console des Paramètres (Android, docs/ANDROID.md §51, maquette
 * `docs/design/parametres-console.html`) : bande d'état en direct et six pages. iBox règle
 * lui-même le son, la luminosité et la veille ; le reste ouvre le panneau ou la page d'Android,
 * et le retour dans iBox relit l'état (`consoleState.ts`).
 */

/** Ouvre une page des Paramètres d'Android (liste de `shortcuts.rs`), la suivante si la première manque. */
function openAndroid(values: string[], label: string): void {
  const steps: ShortcutStep[] = values.map((value) => ({ kind: "settings", value }) as ShortcutStep);
  void openSteps(steps, label).catch((e) => notify({ icon: "alert", tone: "warn", title: label, body: e instanceof Error ? e.message : String(e) }));
}

const openMaker = (label: string) => void openSteps([{ kind: "maker", value: "" }], label);

/** Réglage écrit par iBox ; dans l'aperçu, l'état simulé suit. */
function write(what: "volume" | "brightness" | "brightnessAuto" | "screenTimeout", value: number, patch: Partial<ConsoleState>): void {
  const s = useConsoleState.getState();
  if (s) useConsoleState.setState({ ...s, ...patch }, true);
  patchPreview(patch);
  if (!isTauri()) return;
  void quickSet(what, value).catch(() => {
    // autorisation retirée entre-temps : l'état réel revient
    void refreshConsoleState();
  });
}

/** Appareil simulé (aperçu du navigateur, version d'essai) : son nom vient de `?device=` ou du panneau d'essai. */
const simulated = (): boolean => !isTauri() || import.meta.env.VITE_IBOX_ESSAI === "1";

/** Nom de l'appareil : celui de la plateforme (simulée ou reconnue), sinon le modèle lu par Android. */
function useDeviceName(): string | undefined {
  const platform = usePlatform((p) => p.device?.name);
  const model = useConsoleState((s) => s?.model);
  return simulated() ? platform : (model ?? platform);
}

/** Libellé des réglages du fabricant (« Réglages Retroid »), ou `null` : entrée cachée. */
function useMaker(): string | null | undefined {
  const device = useDeviceName();
  const [found, setFound] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void probeShortcuts().then((p) => live && setFound(p.maker?.label ?? null)).catch(() => live && setFound(null));
    return () => { live = false; };
  }, []);
  if (found === undefined) return undefined;
  const label = makerLabel(device, found, simulated());
  return label && tr(label);
}

/** Aperçu du navigateur : une console à 82 %, sur batterie (comme la version d'essai). */
const PREVIEW_DEVICE: AndroidDeviceState = { thermal: 0, headroom: 0.2, battery: 82, charging: false, saver: false, width: 1920, height: 1080, refresh: 120, refreshRates: [60, 120], memoryMb: 12288, lowRam: false };

function useDevice(): AndroidDeviceState | null {
  const d = useAndroidDevice();
  return d ?? (isTauri() ? null : PREVIEW_DEVICE);
}

// ——— éléments communs ———

function Pill({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[0.75rem] font-extrabold ${on ? "bg-[var(--tone-green-soft,color-mix(in_srgb,#2dd08e_22%,transparent))] text-[var(--tone-green-ink,#1f8f63)]" : "bg-cream-deep text-ink-soft"}`}>
      {children}
    </span>
  );
}

/** Grand état en tête de page : icône, titre, action ; `sub` seulement quand il faut alerter, `aria` pour les lecteurs d'écran. */
function Hero({ art, title, sub, aria, children }: { art: ReactNode; title: string; sub?: string; aria?: string; children?: ReactNode }) {
  return (
    <section aria-label={aria ?? title} className="mb-5 flex items-center gap-4 rounded-[1.75rem] bg-white px-6 py-5 shadow-[0_6px_0_light-dark(color-mix(in_srgb,var(--key-line)_8%,transparent),rgba(0,0,0,0.3))]">
      <span className="grid size-16 shrink-0 place-items-center rounded-[1.3rem] bg-cream-deep text-ink">{art}</span>
      <div className="min-w-0 flex-1">
        <div data-no-i18n className="truncate font-display text-[1.45rem] leading-tight font-semibold text-ink">{title}</div>
        {sub && <div className="truncate text-[0.88rem] font-bold text-ink-soft">{sub}</div>}
      </div>
      {children}
    </section>
  );
}

/** Niveau en barres (luminosité, son), comme le volume des effets : − / + à la manette. */
function Level({ value, max, onChange, label, disabled }: { value: number; max: number; onChange: (v: number) => void; label: string; disabled?: boolean }) {
  const ratio = max > 0 ? value / max : 0;
  const step = (d: number) => {
    const tenth = Math.max(1, max / 10);
    const next = Math.round(Math.min(max, Math.max(0, value + d * tenth)));
    if (next === value) return;
    onChange(next);
    sound.play("sliderTick", next / max);
  };
  return (
    <div className={`flex items-center gap-2 ${disabled ? "pointer-events-none opacity-45" : ""}`}>
      <RoundButton icon="minus" label={`${tr("Baisser")} ${tr(label)}`} onClick={() => step(-1)} silent />
      <div role="meter" aria-label={label} aria-valuenow={Math.round(ratio * 100)} aria-valuemin={0} aria-valuemax={100} className="flex h-8 w-36 items-end gap-[3px]">
        {Array.from({ length: 10 }, (_, i) => (
          <span key={i} className={`flex-1 rounded-full transition-colors duration-200 ${i < Math.round(ratio * 10) ? "bg-[var(--accent-key)]" : "bg-cream-deep"}`} style={{ height: `${30 + i * 7}%` }} />
        ))}
      </div>
      <RoundButton icon="plus" label={`${tr("Monter")} ${tr(label)}`} onClick={() => step(1)} silent />
      <span className="w-11 text-right text-[0.85rem] font-bold text-ink-soft tabular-nums">{Math.round(ratio * 100)} %</span>
    </div>
  );
}

function Waiting() {
  return <p className="px-2 py-6 font-semibold text-ink-soft">Lecture de la console…</p>;
}

// ——— bande d'état (haut de l'onglet) ———

/** Wi-Fi, Bluetooth, batterie et stockage en un coup d'œil ; chaque pastille ouvre sa page. */
export function ConsoleStrip({ onOpen }: { onOpen: (id: SettingsCategoryId) => void }) {
  const s = useConsoleState();
  const device = useDevice();
  const [free, setFree] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    void androidStorageApi.overview().then((o) => {
      if (!live) return;
      const total = o.volumes.reduce((sum, v) => sum + (v.free ?? 0), 0);
      setFree(o.volumes.length ? total : null);
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const bt = s?.bluetooth;
  const btCount = s ? s.bluetooth.audio.length + s.pads.filter((p) => !p.builtIn).length : 0;
  const chips: { id: SettingsCategoryId; art: ReactNode; title: string; aria: string }[] = [
    {
      id: "wifi",
      art: <WifiIcon level={wifiIconLevel(s?.wifi)} size="1.6em" />,
      title: !s ? "Wi-Fi" : s.wifi.connected ? (s.wifi.ssid ?? tr("Connecté")) : s.airplane ? tr("Mode avion") : s.wifi.enabled ? tr("Aucun réseau") : tr("Désactivé"),
      aria: !s ? "Wi-Fi" : `Wi-Fi : ${tr(wifiSummary(s.wifi, s.airplane))}${s.wifi.connected ? ` · ${tr(signalLabel(s.wifi.level))}` : ""}`,
    },
    {
      id: "bluetooth",
      art: <Icon name="bluetooth" size="1.6em" />,
      title: !bt ? "Bluetooth" : !bt.enabled ? tr("Désactivé") : btCount === 0 ? tr("Activé") : btCount === 1 ? tr("1 appareil") : `${btCount} ${tr("appareils")}`,
      aria: `Bluetooth : ${!bt ? "" : !bt.enabled ? tr("Désactivé") : [...bt.audio, ...s!.pads.filter((p) => !p.builtIn).map((p) => p.name)].join(", ") || tr("Activé")}`,
    },
    {
      id: "battery",
      art: <Icon name={device?.charging ? "batteryCharge" : device && device.battery >= 0 && device.battery <= 15 ? "batteryLow" : "battery"} size="1.6em" />,
      title: device && device.battery >= 0 ? `${device.battery} %` : tr("Batterie"),
      aria: `${tr("Batterie")} ${device && device.battery >= 0 ? `${device.battery} %` : ""} · ${device?.charging ? tr("En charge") : device?.saver ? tr("Économie d'énergie") : tr("Sur batterie")}`,
    },
    {
      id: "storage",
      art: <Icon name="database" size="1.6em" />,
      title: free === null ? tr("Stockage") : `${Math.round(free / 1e9)} ${tr("Go")}`,
      aria: free === null ? tr("Stockage") : `${tr("Stockage")} : ${Math.round(free / 1e9)} ${tr("Go")} ${tr("libres")}`,
    },
  ];
  return (
    <div className="mb-4 grid grid-cols-4 gap-3 px-1" data-nav-group="console-strip">
      {chips.map((c) => (
        <button
          key={c.id}
          data-focusable
          onClick={() => onOpen(c.id)}
          aria-label={c.aria}
          className="ibox-focusable ibox-lift flex min-w-0 items-center gap-3 rounded-[1.4rem] bg-white px-3.5 py-3 text-left [--ring-radius:1.4rem] shadow-[0_6px_0_light-dark(color-mix(in_srgb,var(--key-line)_8%,transparent),rgba(0,0,0,0.3))]"
        >
          <span className="grid size-11 shrink-0 place-items-center rounded-[0.95rem] bg-cream-deep text-ink">{c.art}</span>
          <span data-no-i18n className="min-w-0 truncate font-display text-[1.05rem] leading-tight font-semibold text-ink">{c.title}</span>
        </button>
      ))}
    </div>
  );
}

// ——— Wi-Fi ———

export function WifiPage() {
  const s = useConsoleState();
  const [sounds, setSounds] = useState(connectionSounds);
  if (!s) return <Waiting />;
  const w = s.wifi;
  return (
    <>
      <Hero
        art={
          <motion.span animate={w.connecting ? { opacity: [1, 0.45, 1] } : { opacity: 1 }} transition={w.connecting ? { duration: 1.2, repeat: Infinity } : SPRING.smooth}>
            <WifiIcon level={wifiIconLevel(w)} size="2.6em" />
          </motion.span>
        }
        title={w.connected ? (w.ssid ?? tr("Connecté")) : w.enabled ? tr("Aucun réseau") : tr("Wi-Fi désactivé")}
        aria={`Wi-Fi : ${tr(wifiSummary(w, s.airplane))}${w.connected ? ` · ${tr(signalLabel(w.level))}` : ""}`}
      >
        <Button variant="primary" data-autofocus onClick={() => openAndroid(["panelWifi"], "Wi-Fi")}>
          {w.enabled ? "Choisir un réseau" : "Allumer"}
        </Button>
      </Hero>
      <Group>
        <Row label="Mode avion" note="Coupe le Wi-Fi et le Bluetooth">
          <div className="flex items-center gap-3">
            <Pill on={s.airplane}>{s.airplane ? "Activé" : "Désactivé"}</Pill>
            <Button size="md" onClick={() => openAndroid(["panelInternet", "airplane"], "Mode avion")}>Changer</Button>
          </div>
        </Row>
        {w.connected && !w.nameAllowed && (
          <Row label="Nom du réseau" note="Android le montre si iBox a accès à la position">
            <Button size="md" onClick={() => void askConsolePermission("location").catch(() => openAndroid(["main"], "Paramètres"))}>Afficher</Button>
          </Row>
        )}
        <Row label="Sons de connexion">
          <Toggle label="Sons de connexion" checked={sounds} onChange={(v) => { setConnectionSounds(v); setSounds(v); if (v) sound.play("netOn"); }} />
        </Row>
        <Row label="Point d'accès">
          <Button size="md" onClick={() => openAndroid(["hotspot"], "Point d'accès")}>Ouvrir</Button>
        </Row>
      </Group>
    </>
  );
}

// ——— Bluetooth ———

function DeviceLine({ icon, name, children }: { icon: IconName; name: string; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-2.5">
      <span className="grid size-10 shrink-0 place-items-center rounded-[0.9rem] bg-cream-deep text-ink"><Icon name={icon} size="1.25em" /></span>
      <span data-no-i18n className="min-w-0 flex-1 truncate text-[0.98rem] font-bold text-ink">{name}</span>
      {children}
    </div>
  );
}

export function BluetoothPage() {
  const s = useConsoleState();
  if (!s) return <Waiting />;
  const bt = s.bluetooth;
  const active = new Set([...bt.audio, ...s.pads.map((p) => p.name)]);
  const others = bt.bonded.filter((d) => !active.has(d.name));
  return (
    <>
      <Hero
        art={<Icon name="bluetooth" size="2.4em" />}
        title={!bt.available ? tr("Pas de Bluetooth") : bt.enabled ? tr("Bluetooth activé") : tr("Bluetooth désactivé")}
      >
        {bt.available && (
          bt.enabled
            ? <Button variant="primary" data-autofocus onClick={() => openAndroid(["bluetooth"], "Bluetooth")}>Appairer un appareil</Button>
            : <Button variant="primary" data-autofocus onClick={() => openAndroid(["bluetoothOn", "bluetooth"], "Bluetooth")}>Allumer</Button>
        )}
      </Hero>
      <Group title="Manettes" icon="gamepad">
        {s.pads.length === 0 && <p className="py-3 text-[0.9rem] font-semibold text-ink-soft">Aucune manette branchée.</p>}
        {s.pads.map((p, i) => (
          <DeviceLine key={`${p.name}-${i}`} icon="gamepad" name={p.builtIn ? tr("Manette de la console") : p.name}>
            <Pill on>{`${tr("Joueur")} ${i + 1}`}</Pill>
          </DeviceLine>
        ))}
      </Group>
      {bt.audio.length > 0 && (
        <Group title="Son" icon="headphones">
          {bt.audio.map((name) => (
            <DeviceLine key={name} icon="headphones" name={name}><Pill on>Connecté</Pill></DeviceLine>
          ))}
        </Group>
      )}
      {bt.enabled && (
        <Group title="Appairés" icon="bluetooth">
          {!bt.allowed ? (
            <Row label="Appareils appairés" note="Android demande l'accord pour les montrer">
              <Button size="md" onClick={() => void askConsolePermission("bluetooth").catch(() => openAndroid(["bluetooth"], "Bluetooth"))}>Autoriser</Button>
            </Row>
          ) : others.length === 0 ? (
            <p className="py-3 text-[0.9rem] font-semibold text-ink-soft">Aucun autre appareil.</p>
          ) : (
            others.map((d) => (
              <DeviceLine key={d.name} icon={d.kind === "audio" ? "headphones" : d.kind === "pad" ? "gamepad" : "bluetooth"} name={d.name}>
                <Pill on={d.connected}>{d.connected ? "Connecté" : "Hors de portée"}</Pill>
              </DeviceLine>
            ))
          )}
        </Group>
      )}
    </>
  );
}

// ——— Écran et son ———

export function DeviceScreenPage() {
  const s = useConsoleState();
  if (!s) return <Waiting />;
  const current = nearestTimeout(s.screenTimeout);
  return (
    <>
      <Group>
        {!s.canWrite && (
          <Row label="Luminosité et veille" note="Android demande votre accord une fois">
            <Button size="md" variant="primary" data-autofocus onClick={() => openAndroid(["brightness"], "Luminosité")}>Autoriser</Button>
          </Row>
        )}
        <Row label="Luminosité">
          <Level label="Luminosité" value={s.brightness} max={255} disabled={!s.canWrite || s.brightnessAuto}
            onChange={(v) => write("brightness", Math.max(1, v), { brightness: Math.max(1, v) })} />
        </Row>
        <Row label="Luminosité automatique">
          <span className={s.canWrite ? "" : "pointer-events-none opacity-45"}>
            <Toggle label="Luminosité automatique" checked={s.brightnessAuto} onChange={(v) => write("brightnessAuto", v ? 1 : 0, { brightnessAuto: v })} />
          </span>
        </Row>
        <Row label="Mise en veille de l'écran">
          <div role="radiogroup" aria-label="Mise en veille de l'écran" className={`flex flex-wrap gap-1 rounded-[1rem] bg-cream-deep p-1 ${s.canWrite ? "" : "pointer-events-none opacity-45"}`}>
            {SCREEN_TIMEOUTS.map((ms) => (
              <button
                key={ms}
                data-focusable
                role="radio"
                aria-checked={ms === current}
                onClick={() => { if (ms !== current) { sound.play("select"); write("screenTimeout", ms, { screenTimeout: ms }); } }}
                className={`ibox-focusable rounded-[0.8rem] px-2.5 py-1.5 text-[0.82rem] font-extrabold [--ring-radius:0.8rem] ${ms === current ? "bg-white text-ink shadow-[0_2px_0_var(--key-line-soft)]" : "text-ink-soft"}`}
              >
                {timeoutLabel(ms)}
              </button>
            ))}
          </div>
        </Row>
      </Group>
      <Group>
        <Row label="Son de la console">
          <div className="flex items-center gap-2">
            <Level label="Son de la console" value={s.volume} max={s.volumeMax} onChange={(v) => write("volume", v, { volume: v })} />
            <RoundButton icon="tune" label="Panneau du son d'Android" onClick={() => openAndroid(["panelVolume"], "Son")} />
          </div>
        </Row>
        <Row label="Affichage d'Android">
          <Button size="md" onClick={() => openAndroid(["display"], "Affichage")}>Ouvrir</Button>
        </Row>
      </Group>
      <LightsSection />
    </>
  );
}

/**
 * Lumières des sticks (`services/lights.ts`) : réglables par iBox sur les consoles AYN qui le
 * permettent ; ailleurs, les réglages du fabricant ; sans fabricant connu, rien.
 */
function LightsSection() {
  const available = useLights((l) => l.available);
  const prefs = useLights((l) => l.prefs);
  const gameColor = useLights((l) => l.gameColor);
  const maker = useMaker();
  useEffect(() => { if (available === null) void probeLights(); }, [available]);
  if (!available) {
    return maker ? (
      <Group>
        <Row label="Lumières des sticks" note={maker}>
          <Button size="md" onClick={() => openMaker(maker)}>Ouvrir</Button>
        </Row>
      </Group>
    ) : null;
  }
  const target = lightTarget(prefs, gameColor);
  const [r, g, b] = target ? lightRgb(target, Math.max(prefs.intensity, 35)) : [0, 0, 0];
  const glow = target ? `rgb(${r} ${g} ${b})` : "transparent";
  const stick = (
    <span className="relative grid size-10 place-items-center rounded-full bg-cream-deep transition-shadow duration-300" style={{ boxShadow: target ? `0 0 0 4px ${glow}, 0 0 18px 4px ${glow}` : "0 0 0 4px var(--key-line-soft)" }}>
      <span className="size-5 rounded-full bg-[var(--ibox-ink)] opacity-70" />
    </span>
  );
  return (
    <Group title="Lumières" icon="sparkle">
      <div className="flex items-center gap-8 py-3" aria-hidden="true">{stick}{stick}</div>
      <Row label="Lumières">
        <Toggle label="Lumières" checked={prefs.on} onChange={(on) => setLights({ on })} />
      </Row>
      <Row label="Couleur">
        <div role="radiogroup" aria-label="Couleur" className={`flex flex-wrap gap-1.5 ${prefs.on ? "" : "pointer-events-none opacity-45"}`}>
          {LIGHT_COLORS.map((c) => (
            <button
              key={c.hex}
              data-focusable
              role="radio"
              aria-checked={prefs.color === c.hex}
              aria-label={c.label}
              onClick={() => { sound.play("select"); setLights({ color: c.hex }); }}
              className={`ibox-focusable size-8 rounded-full [--ring-radius:999px] ${prefs.color === c.hex ? "shadow-[0_0_0_3px_var(--ibox-ink)]" : "shadow-[inset_0_0_0_2px_var(--key-line-soft)]"}`}
              style={{ background: c.hex }}
            />
          ))}
        </div>
      </Row>
      <Row label="Intensité">
        <Level label="Intensité" value={prefs.intensity} max={100} disabled={!prefs.on} onChange={(v) => setLights({ intensity: Math.max(10, v) })} />
      </Row>
      <Row label="Suivre la console du jeu">
        <Toggle label="Suivre la console du jeu" checked={prefs.follow} onChange={(follow) => setLights({ follow })} />
      </Row>
    </Group>
  );
}

// ——— Batterie ———

function Ring({ value }: { value: number }) {
  const r = 34, len = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 84 84" className="size-full" aria-hidden="true">
      <circle cx="42" cy="42" r={r} fill="none" strokeWidth="9" className="stroke-[var(--ibox-cream-deep,#e9e1de)]" />
      <motion.circle cx="42" cy="42" r={r} fill="none" strokeWidth="9" strokeLinecap="round" transform="rotate(-90 42 42)"
        stroke={value <= 15 ? "#F2484F" : "#2DD08E"} initial={{ strokeDasharray: `0 ${len}` }} animate={{ strokeDasharray: `${(len * value) / 100} ${len}` }} transition={SPRING.smooth} />
      <text x="42" y="42" textAnchor="middle" dominantBaseline="central" className="fill-[var(--ibox-ink)] font-display text-[20px] font-semibold">{`${value} %`}</text>
    </svg>
  );
}

export function BatteryPage() {
  const d = useDevice();
  const maker = useMaker();
  const level = d && d.battery >= 0 ? d.battery : null;
  return (
    <>
      <Hero
        art={level === null ? <Icon name="battery" size="2.4em" /> : <Ring value={level} />}
        title={tr(d?.charging ? "En charge" : "Sur batterie")}
        sub={d?.thermal && d.thermal >= 2 ? tr("La console chauffe") : undefined}
      >
        <Button data-autofocus onClick={() => openAndroid(["battery"], "Batterie")}>Détails</Button>
      </Hero>
      <Group>
        <Row label="Économiseur d'énergie">
          <div className="flex items-center gap-3">
            <Pill on={!!d?.saver}>{d?.saver ? "Activé" : "Désactivé"}</Pill>
            <Button size="md" onClick={() => openAndroid(["saver", "battery"], "Économiseur d'énergie")}>Changer</Button>
          </div>
        </Row>
        {maker && (
          <Row label="Mode performance" note={maker}>
            <Button size="md" onClick={() => openMaker(maker)}>Ouvrir</Button>
          </Row>
        )}
      </Group>
    </>
  );
}

// ——— Lanceur ———

export function LauncherPage() {
  const s = useConsoleState();
  const [apps, setApps] = useState(false);
  const choose = (first: boolean) => {
    if (!isTauri()) {
      patchPreview({ home: first ? true : !useConsoleState.getState()?.home });
      notify({ icon: "home", tone: "info", title: "Aperçu : écran d'accueil", body: "Ouvrirait le choix de l'application d'accueil d'Android." });
      return;
    }
    void (first ? androidSetupApi.requestHome() : androidSetupApi.homeSettings())
      .then(() => refreshConsoleState())
      .catch((e) => notify({ icon: "alert", tone: "warn", title: "Écran d'accueil", body: e instanceof Error ? e.message : String(e) }));
  };
  if (!s) return <Waiting />;
  return (
    <>
      <Hero art={<Icon name="home" size="2.4em" />} title={tr("iBox au démarrage")} aria={tr(s.home ? "La console s'allume sur iBox" : "La console s'allume sur son lanceur")}>
        <Pill on={s.home}>{s.home ? "Actif" : "Inactif"}</Pill>
        <Button variant={s.home ? "soft" : "primary"} data-autofocus onClick={() => choose(!s.home)}>{s.home ? "Changer" : "Choisir iBox"}</Button>
      </Hero>
      <Group>
        <Row label="Applications">
          <Button size="md" onClick={() => setApps(true)}>Ouvrir</Button>
        </Row>
        <Row label="Paramètres d'Android">
          <Button size="md" onClick={() => openAndroid(["main"], "Paramètres d'Android")}>Ouvrir</Button>
        </Row>
      </Group>
      {apps && <AppsDrawer onClose={() => setApps(false)} />}
    </>
  );
}

/** Toutes les applications de la console, en grille, à la croix et A. */
export function AppsDrawer({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<InstalledApp[] | null>(null);
  useEffect(() => {
    let live = true;
    void installedApps().then((l) => live && setList(l)).catch(() => live && setList([]));
    return () => { live = false; };
  }, []);
  return (
    <Modal title="Applications" onClose={onClose} width="52rem">
      {!list && <p className="py-6 text-center font-semibold text-ink-soft">Lecture des applications…</p>}
      {list && (
        <div data-nav-group="apps-drawer" className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-3">
          {list.map((a, i) => (
            <button
              key={a.packageName}
              data-focusable
              data-autofocus={i === 0 || undefined}
              onClick={() => { sound.play("launch"); void openSteps([{ kind: "app", value: a.packageName }], a.label); }}
              className="ibox-focusable ibox-lift flex flex-col items-center gap-2 rounded-[1.3rem] px-1.5 py-2.5 [--ring-radius:1.3rem]"
            >
              <AppArt pkg={a.packageName} />
              <span data-no-i18n className="line-clamp-2 text-center text-[0.8rem] leading-tight font-bold text-ink">{a.label}</span>
            </button>
          ))}
        </div>
      )}
      <div className={MODAL_ACTIONS}><span /><Button variant="primary" onClick={onClose}>Terminé</Button></div>
    </Modal>
  );
}

function AppArt({ pkg }: { pkg: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void appIcon(pkg).then((u) => live && setSrc(u));
    return () => { live = false; };
  }, [pkg]);
  return (
    <span className="grid size-16 place-items-center overflow-hidden rounded-[1.2rem] bg-cream-deep shadow-[inset_0_0_0_3px_var(--key-line-soft)]">
      {src ? <img src={src} alt="" className="size-full object-cover" draggable={false} /> : <Icon name="apps" size="2em" />}
    </span>
  );
}

// ——— Appareil ———

export function DevicePage() {
  const s = useConsoleState();
  const maker = useMaker();
  const device = useDeviceName();
  if (!s) return <Waiting />;
  const zone = s.timeZone.replace(/_/g, " ");
  return (
    <Group>
      <Row label="Date et heure" note={`${tr(s.autoTime ? "Automatiques" : "Réglées à la main")} · ${zone}`}>
        <Button size="md" data-autofocus onClick={() => openAndroid(["date"], "Date et heure")}>Ouvrir</Button>
      </Row>
      <Row label="Ne pas déranger">
        <div className="flex items-center gap-3">
          <Pill on={s.dnd}>{s.dnd ? "Activé" : "Désactivé"}</Pill>
          <Button size="md" onClick={() => openAndroid(["dnd"], "Ne pas déranger")}>Ouvrir</Button>
        </div>
      </Row>
      <Row label="Langue du système">
        <Button size="md" onClick={() => openAndroid(["locale"], "Langue du système")}>Ouvrir</Button>
      </Row>
      <Row label="Mises à jour du système" note={`${device ?? s.model} · Android ${s.android}`}>
        <Button size="md" onClick={() => openAndroid(["update", "about"], "Mises à jour du système")}>Ouvrir</Button>
      </Row>
      {maker && (
        <Row label={maker}>
          <Button size="md" onClick={() => openMaker(maker)}>Ouvrir</Button>
        </Row>
      )}
    </Group>
  );
}
