/**
 * Profil de l'appareil (docs/ANDROID.md §19) : une seule réponse à « sur quoi tourne iBox ? », lue
 * par toute l'interface console au lieu de signaux éparpillés. Réunit ce qui existait déjà :
 *
 * 1. le système (`platform_info` : Android ou non) ;
 * 2. les écrans (`SecondScreen.kt` : écran de présentation trouvé, utilisé ou non) ;
 * 3. le format de l'écran principal (rapport largeur / hauteur de la fenêtre) ;
 * 4. le modèle (`android_chip.rs` : fabricant et modèle), comparé aux fiches connues ;
 * 5. la puissance (palier de `services/budget.ts`).
 *
 * Le profil suit les changements en direct : écran du bas branché, éteint ou rendu à un émulateur,
 * fenêtre redimensionnée (dock HDMI). Posé sur `<html>` en `data-screens` et `data-form` pour le CSS.
 *
 * Développement (`?console=1`) : `?screens=2` simule un second écran, `?form=classic` un écran 4:3
 * (la fenêtre du navigateur garde sa taille).
 */
import { useEffect, useState } from "react";
import { usePlatform, type PlatformInfo } from "./platform";
import { useSecondScreen, type SecondStatus } from "./secondScreen";
import { usePerfTier } from "./budget";
import type { PerfTier } from "./device";

/** Format de l'écran principal : 16:9 et plus large, 4:3 à 3:2, presque carré (1240×1080). */
export type ScreenForm = "wide" | "classic" | "square";

export interface KnownDevice {
  id: string;
  name: string;
  /** Nombre d'écrans intégrés. */
  screens: 1 | 2;
}

/**
 * Consoles connues dont un détail ne se devine pas : surtout le second écran, pour savoir qu'il
 * existe même quand Android ne le montre pas (éteint dans les réglages du système). Le format, lui,
 * se mesure toujours : la table ne le donne pas.
 */
export const KNOWN_DEVICES: readonly (KnownDevice & { match: RegExp })[] = [
  { id: "ayn-thor", name: "AYN Thor", screens: 2, match: /\bthor\b/i },
  { id: "ayaneo-pocket-ds", name: "AYANEO Pocket DS", screens: 2, match: /pocket\s*ds\b/i },
];

export function knownDevice(model: string | null | undefined): KnownDevice | null {
  if (!model) return null;
  const hit = KNOWN_DEVICES.find((d) => d.match.test(model));
  return hit ? { id: hit.id, name: hit.name, screens: hit.screens } : null;
}

/** Format d'après les dimensions (dans un sens ou dans l'autre). */
export function formOf(width: number, height: number): ScreenForm {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  if (short <= 0) return "wide";
  const ratio = long / short;
  if (ratio >= 1.6) return "wide"; // 16:10, 16:9 et plus large
  if (ratio >= 1.25) return "classic"; // 4:3, 3:2
  return "square"; // 1240×1080 (Retroid Pocket Classic), 1:1
}

export interface DeviceProfile {
  android: boolean;
  /** Écrans dont iBox se sert : 2 quand l'écran du bas est actif. */
  screens: 1 | 2;
  /** Un second écran existe (trouvé par Android, ou fiche connue) mais iBox ne s'en sert pas. */
  secondIdle: boolean;
  form: ScreenForm;
  model: string | null;
  known: KnownDevice | null;
  tier: PerfTier;
}

export interface ProfileSignals {
  platform: Pick<PlatformInfo, "android" | "device">;
  second: Pick<SecondStatus, "available" | "active" | "enabled" | "on"> | null;
  width: number;
  height: number;
  tier: PerfTier;
  /** Simulation de développement (`?screens=`, `?form=`). */
  simulate?: { screens?: 1 | 2; form?: ScreenForm };
}

export function deviceProfile(s: ProfileSignals): DeviceProfile {
  const android = !!s.platform.android;
  const model = s.platform.device?.name ?? null;
  const known = android ? knownDevice(model) : null;
  // éteint (bouton de la console) : comme un seul écran
  const active = !!s.second?.active && s.second.on !== false;
  const screens: 1 | 2 = s.simulate?.screens ?? (active ? 2 : 1);
  const exists = !!s.second?.available || known?.screens === 2;
  return {
    android,
    screens,
    secondIdle: screens === 1 && exists,
    form: s.simulate?.form ?? formOf(s.width, s.height),
    model,
    known,
    tier: s.tier,
  };
}

function simulation(): ProfileSignals["simulate"] {
  if (!import.meta.env.DEV) return undefined;
  const q = new URLSearchParams(location.search);
  const screens = q.get("screens");
  const form = q.get("form");
  const out: NonNullable<ProfileSignals["simulate"]> = {};
  if (screens === "1" || screens === "2") out.screens = Number(screens) as 1 | 2;
  if (form === "wide" || form === "classic" || form === "square") out.form = form;
  return screens || form ? out : undefined;
}

function useWindowSize(): { width: number; height: number } {
  const read = () => ({ width: window.innerWidth, height: window.innerHeight });
  const [size, setSize] = useState(read);
  useEffect(() => {
    const on = () => setSize(read());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return size;
}

/** Profil de l'appareil, suivi en direct (composants). */
export function useDeviceProfile(): DeviceProfile {
  const platform = usePlatform();
  const second = useSecondScreen((s) => s.status);
  const tier = usePerfTier();
  const { width, height } = useWindowSize();
  return deviceProfile({ platform, second, width, height, tier, simulate: simulation() });
}

/** Pose le profil sur `<html>` (`data-screens`, `data-form`) tant que le composant est monté. */
export function useDeviceProfileAttributes(): DeviceProfile {
  const p = useDeviceProfile();
  useEffect(() => {
    const el = document.documentElement;
    el.dataset.screens = String(p.screens);
    el.dataset.form = p.form;
  }, [p.screens, p.form]);
  useEffect(() => () => {
    delete document.documentElement.dataset.screens;
    delete document.documentElement.dataset.form;
  }, []);
  return p;
}
