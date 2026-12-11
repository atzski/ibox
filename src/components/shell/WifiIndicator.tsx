import { useEffect, useState } from "react";
import { WifiIcon } from "@/components/ui/WifiIcon";
import { useConsoleState, wifiIconLevel } from "@/services/consoleState";
import { usePlatform } from "@/services/platform";

/**
 * Le Wi-Fi dans la barre du haut, sur Android seulement (docs/design/optimisation-espace.md §6,
 * docs/ANDROID.md §51). Une seule icône Wi-Fi dans iBox : `WifiIcon`, ici en variante `ink` (encre de
 * l'heure). source : consoleState (réseau et force du signal en direct) ; tant qu'aucun état n'est arrivé,
 * repli sur `navigator.onLine` (4 barres, ou barrée hors ligne).
 */
export function WifiIndicator() {
  const android = usePlatform((p) => p.android === true);
  const wifi = useConsoleState((s) => s?.wifi);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  // bureau (Windows, Steam Deck) : seulement quand une info réseau existe (§43.30), jamais quatre barres
  // supposées sur un PC relié par câble
  if (!android && !wifi) return null;
  const level = wifi ? wifiIconLevel(wifi) : online ? 4 : null;
  const connected = wifi ? wifi.connected : online;
  const label = connected ? "Wi-Fi connecté" : wifi && !wifi.enabled ? "Wi-Fi désactivé" : "Hors ligne";
  return (
    <div role="img" aria-label={label} title={wifi?.connected && wifi.ssid ? wifi.ssid : label} className="ibox-topbar-wifi flex items-center leading-none text-ink">
      <WifiIcon level={level} ink size="1.15rem" />
    </div>
  );
}
