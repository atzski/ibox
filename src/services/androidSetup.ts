/**
 * Assistant de premier démarrage sur Android (docs/ANDROID.md §24) : écran d'accueil de la
 * console, installation d'applications, arborescence d'iBox sur le stockage choisi.
 * Rust : `src-tauri/src/android_setup.rs` ; Kotlin : `SetupPlugin.kt`.
 */
import { create } from "zustand";

export interface SetupStatus {
  sdk: number;
  /** Rôle « Accueil » d'Android 10+ (sinon, la page « Application d'accueil »). */
  homeRole: boolean;
  /** iBox est l'écran d'accueil de la console. */
  home: boolean;
  /** iBox peut ouvrir l'installeur d'Android. */
  installApps: boolean;
}

export type TreeKind = "roms" | "bios" | "media" | "saves" | "console";

export interface TreeEntry {
  kind: TreeKind;
  platform?: string;
  path: string;
  /** Existait déjà : repris tel quel. */
  exists: boolean;
}

export interface TreePlan {
  root: string;
  entries: TreeEntry[];
  created: number;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new Error(typeof e === "string" ? e : e instanceof Error ? e.message : "Erreur inattendue.");
  }
}

export const androidSetupApi = {
  status: () => call<SetupStatus>("android_setup_status"),
  /** Dialogue « application d'accueil » d'Android ; répond au retour dans iBox. */
  requestHome: () => call<SetupStatus>("android_setup_home"),
  homeSettings: () => call<SetupStatus>("android_setup_home_settings"),
  /** Page « Installer des applis inconnues » pour iBox. */
  requestInstall: () => call<SetupStatus>("android_setup_install"),
  treePlan: (root: string, consoles: string[]) => call<TreePlan>("android_setup_tree_plan", { root, consoles }),
  makeTree: (root: string, consoles: string[]) => call<TreePlan>("android_setup_tree", { root, consoles }),
};

/** Dossier d'une entrée du plan. */
export const treePath = (plan: TreePlan | null, kind: TreeKind) => plan?.entries.find((e) => e.kind === kind)?.path ?? null;

/** Étapes de l'assistant (`components/start/SetupWizard.tsx`). */
export type StepId =
  | "welcome"
  | "profile"
  | "screens"
  | "buttons"
  | "permissions"
  | "home"
  | "consoles"
  | "storage"
  | "games"
  | "emulators"
  | "pc"
  | "keys"
  | "achievements"
  | "saves"
  | "background"
  | "done";

/**
 * Android (docs/ANDROID.md §24) : la console préparée de A à Z. Les boutons d'abord (A valide-t-il
 * en bas ou à droite ?), puis les écrans, le profil, les autorisations, l'écran d'accueil, les
 * consoles et leurs émulateurs, les dossiers d'iBox et enfin les autres dossiers de jeux.
 */
export const ANDROID_STEPS: { id: StepId; label: string }[] = [
  { id: "welcome", label: "Bienvenue" },
  { id: "buttons", label: "Boutons" },
  { id: "screens", label: "Écrans" },
  { id: "profile", label: "Profil" },
  { id: "permissions", label: "Autorisations" },
  { id: "home", label: "Accueil" },
  { id: "consoles", label: "Consoles" },
  { id: "storage", label: "Dossiers" },
  { id: "games", label: "Jeux" },
  { id: "done", label: "Prêt" },
];

/** Étapes qu'on peut refaire seules depuis les Paramètres (Android). */
export const ANDROID_SINGLE_STEPS = ANDROID_STEPS.filter((s) => s.id !== "welcome" && s.id !== "done");

/**
 * Assistant ouvert depuis les Paramètres : en entier (`step` null) ou une seule étape. Le premier
 * démarrage, lui, passe par `setupDone` (réglages).
 */
export const useSetupWizard = create<{ open: boolean; step: StepId | null }>(() => ({ open: false, step: null }));

export function openSetupWizard(step: StepId | null = null) {
  useSetupWizard.setState({ open: true, step });
}

export function closeSetupWizard() {
  useSetupWizard.setState({ open: false, step: null });
}
