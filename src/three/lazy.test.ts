import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// WebGL présent : sinon la 3D reste coupée quel que soit le réglage
vi.mock("@/services/webgl", () => ({ webglInfo: () => ({ available: true, renderer: "test", webgl2: true }) }));

import { useSettings } from "@/services/settings";
import { useJacket3D } from "./lazy";

/**
 * Rendu simulé d'un hook : un faux distributeur React compte chaque hook appelé (ordre et nombre),
 * comme React le vérifie d'un rendu à l'autre. Un hook sauté selon l'état fait varier le compte.
 */
function renderHook<T>(hook: () => T): { value: T; hooks: string[] } {
  const internals = (React as unknown as Record<string, { H: unknown }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const hooks: string[] = [];
  const dispatcher = new Proxy(
    {},
    {
      get: (_t, name: string) => (...args: unknown[]) => {
        hooks.push(name);
        switch (name) {
          case "useSyncExternalStore":
            return (args[1] as () => unknown)();
          case "useMemo":
            return (args[0] as () => unknown)();
          case "useCallback":
            return args[0];
          case "useRef":
            return { current: args[0] };
          case "useState": {
            const v = typeof args[0] === "function" ? (args[0] as () => unknown)() : args[0];
            return [v, () => undefined];
          }
          case "useReducer":
            return [args[2] ? (args[2] as (a: unknown) => unknown)(args[1]) : args[1], () => undefined];
          case "useContext":
            return (args[0] as { _currentValue: unknown })._currentValue;
          default:
            return undefined;
        }
      },
    },
  );
  const previous = internals.H;
  internals.H = dispatcher;
  try {
    return { value: hook(), hooks };
  } finally {
    internals.H = previous;
  }
}

describe("réglage 3D basculé pendant qu'iBox tourne", () => {
  const initial = useSettings.getState().threeD;
  afterEach(() => useSettings.setState({ threeD: initial }));

  it("useJacket3D appelle les mêmes hooks, 3D coupée ou allumée, dans les deux sens", () => {
    useSettings.setState({ threeD: "off" });
    const off = renderHook(useJacket3D);
    useSettings.setState({ threeD: "on" });
    const on = renderHook(useJacket3D);
    useSettings.setState({ threeD: "off" });
    const offAgain = renderHook(useJacket3D);

    expect(off.value).toBe(false);
    expect(on.value).toBe(true);
    expect(offAgain.value).toBe(false);
    expect(on.hooks).toEqual(off.hooks);
    expect(offAgain.hooks).toEqual(on.hooks);
  });
});
