import { useEffect, useState } from "react";
import { remotePlayApi } from "@/services/remotePlay";
import { attachRemotePlayOnline, useRemotePlayOnline } from "@/services/remotePlayOnline";
import { tr } from "@/i18n";

/**
 * Fenêtre « mypc-screen » : cache noir posé sur l'écran du PC pendant une partie « Depuis mon PC »
 * (réglage « Masquer l'écran du PC »). Exclue de la capture par le natif : l'appareil voit le jeu,
 * la personne devant le PC ne voit que ce cache, avec le raccourci d'arrêt d'urgence. Transparente
 * aux clics : la souris de l'appareil atteint le jeu dessous.
 */
export function MyPcScreen() {
  const status = useRemotePlayOnline((s) => s.status);
  const [hotkey, setHotkey] = useState("Ctrl+Alt+Shift+F12");
  useEffect(() => {
    document.documentElement.style.background = "#000";
    document.body.style.background = "#000";
    const off = attachRemotePlayOnline();
    remotePlayApi.config().then((c) => setHotkey(c.stopHotkey), () => undefined);
    return off;
  }, []);
  return (
    <div className="flex h-screen w-screen cursor-none flex-col items-center justify-center gap-3 bg-[#000] text-[#F4F4F6] select-none">
      <span aria-hidden className="size-3 animate-pulse rounded-full bg-[#FF4D5E]" />
      <p className="text-[1.3rem] font-bold opacity-80">{status?.peerName ? tr(`Partie en cours depuis ${status.peerName}`) : "Partie en cours depuis un autre appareil"}</p>
      <p className="text-[0.95rem] font-semibold opacity-50">{tr(`Arrêt d'urgence : ${hotkey}`)}</p>
    </div>
  );
}
