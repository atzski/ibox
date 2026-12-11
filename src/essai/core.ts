/**
 * Version d'essai Android sur PC : remplace `@tauri-apps/api/core` dans tout le code d'iBox
 * (vite.config.ts, `essaiCore`). Tout passe au vrai cœur, sauf ce qu'une AYN Thor ferait et que
 * le PC n'a pas : l'écran du bas et les événements du plugin Android (`sim.ts`).
 */
export * from "@tauri-apps/api/core";
import { addPluginListener as realAddPluginListener, invoke as realInvoke, type InvokeArgs, type InvokeOptions, type PluginListener } from "@tauri-apps/api/core";
import { simulate, simulatedListener } from "./sim";

export async function invoke<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  const sim = simulate(cmd, args);
  if (sim) return (await sim) as T;
  return realInvoke<T>(cmd, args, options);
}

export async function addPluginListener<T>(plugin: string, event: string, cb: (payload: T) => void): Promise<PluginListener> {
  const sim = simulatedListener(plugin, event, cb as (payload: unknown) => void);
  if (sim) return sim as unknown as PluginListener;
  return realAddPluginListener(plugin, event, cb);
}
